// ============================================================================
// Aether Service : Moteur d'Auto-Tagging Multi-Comptes (AND/OR + Routage)
// Fichier : Aether/src/services/auto-tagger.js
// ============================================================================

const fs = require('fs');
const path = require('path');

const RARITY_RANK = {
    'C': 1,
    'PC': 2,
    'R': 3,
    'SR': 4,
    'UR': 5,
    'L': 6,
    'L+': 7
};

function createEmptyConfig() {
    return {
        version: 1,
        updatedAt: new Date().toISOString(),
        tagGroups: [],
        accountRoutes: [],
        rules: []
    };
}

function normalizeConditionNode(node) {
    if (!node || typeof node !== 'object') {
        return {
            type: 'group',
            logic: 'AND',
            children: [{ type: 'condition', field: 'title', operator: 'contains', value: '' }]
        };
    }

    if (node.type === 'group' || Array.isArray(node.children)) {
        const logic = String(node.logic || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
        const children = Array.isArray(node.children)
            ? node.children.map(normalizeConditionNode)
            : [];
        return {
            type: 'group',
            logic,
            children: children.length > 0
                ? children
                : [{ type: 'condition', field: 'title', operator: 'contains', value: '' }]
        };
    }

    return {
        type: 'condition',
        field: String(node.field || 'title'),
        operator: String(node.operator || 'contains'),
        value: node.value !== undefined && node.value !== null ? node.value : ''
    };
}

function normalizeConfig(raw) {
    const base = createEmptyConfig();
    if (!raw || typeof raw !== 'object') return base;

    const tagGroups = Array.isArray(raw.tagGroups)
        ? raw.tagGroups.filter(g => g && g.id).map(g => ({
            id: String(g.id),
            name: String(g.name || 'Groupe').trim(),
            color: String(g.color || '#F2683A'),
            bindings: g.bindings && typeof g.bindings === 'object' ? { ...g.bindings } : {}
        }))
        : [];

    const accountRoutes = Array.isArray(raw.accountRoutes)
        ? raw.accountRoutes.filter(r => r && r.id).map(r => ({
            id: String(r.id),
            name: String(r.name || 'Route').trim(),
            enabled: r.enabled !== false,
            targetAccountId: String(r.targetAccountId || ''),
            parentBindings: r.parentBindings && typeof r.parentBindings === 'object' ? { ...r.parentBindings } : {},
            subRules: Array.isArray(r.subRules)
                ? r.subRules.filter(sr => sr && sr.id).map(sr => ({
                    id: String(sr.id),
                    name: String(sr.name || 'Sous-règle').trim(),
                    enabled: sr.enabled !== false,
                    targetTagId: String(sr.targetTagId || ''),
                    rootGroup: normalizeConditionNode(sr.rootGroup)
                }))
                : []
        }))
        : [];

    const rules = Array.isArray(raw.rules)
        ? raw.rules.filter(r => r && r.id).map(r => ({
            id: String(r.id),
            name: String(r.name || 'Règle').trim(),
            enabled: r.enabled !== false,
            tagGroupId: String(r.tagGroupId || ''),
            rootGroup: normalizeConditionNode(r.rootGroup)
        }))
        : [];

    return {
        version: 1,
        updatedAt: raw.updatedAt || new Date().toISOString(),
        tagGroups,
        accountRoutes,
        rules
    };
}

function splitListValues(val) {
    return String(val ?? '')
        .split(';')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
}

const _regexCache = new Map();
const NESTED_QUANTIFIER_RE = /\([^)]*[+*{][^)]*\)\s*[+*{]/;

function getSafeRegex(pattern) {
    const clean = String(pattern || '').trim();
    if (!clean || clean.length > 200 || NESTED_QUANTIFIER_RE.test(clean)) {
        return null;
    }
    if (_regexCache.has(clean)) {
        return _regexCache.get(clean);
    }
    try {
        const re = new RegExp(clean, 'i');
        if (_regexCache.size >= 200) {
            const oldestKey = _regexCache.keys().next().value;
            if (oldestKey !== undefined) _regexCache.delete(oldestKey);
        }
        _regexCache.set(clean, re);
        return re;
    } catch (_) {
        return null;
    }
}

function evaluateCondition(cond, card) {
    const field = cond.field;
    const op = cond.operator;
    const rawVal = cond.value;

    if (field === 'title' || field === 'category' || field === 'description') {
        const hay = String(
            field === 'title'
                ? (card.title || card.wikipedia_title || '')
                : field === 'category'
                    ? (card.category || '')
                    : (card.description || card.summary || '')
        );
        const hayLow = hay.toLowerCase();
        const terms = splitListValues(rawVal);

        if (op === 'contains') {
            if (terms.length === 0) return false;
            return terms.some(t => hayLow.includes(t));
        }
        if (op === 'not_contains') {
            if (terms.length === 0) return true;
            return !terms.some(t => hayLow.includes(t));
        }
        if (op === '=' || op === 'equals') {
            return terms.some(t => hayLow === t);
        }
        if (op === '!=' || op === 'not_equals') {
            return !terms.some(t => hayLow === t);
        }
        if (op === 'regex') {
            const re = getSafeRegex(rawVal);
            return re ? re.test(hay) : false;
        }
        return false;
    }

    if (field === 'rarity') {
        const cardRarity = String(card.rarity || 'C').toUpperCase();
        const targetRarity = String(rawVal || 'C').toUpperCase();
        const cRank = RARITY_RANK[cardRarity] || 1;
        const tRank = RARITY_RANK[targetRarity] || 1;

        if (op === '=' || op === 'equals') return cardRarity === targetRarity;
        if (op === '!=' || op === 'not_equals') return cardRarity !== targetRarity;
        if (op === '>') return cRank > tRank;
        if (op === '>=') return cRank >= tRank;
        if (op === '<') return cRank < tRank;
        if (op === '<=') return cRank <= tRank;
        return false;
    }

    if (field === 'is_duplicate' || field === 'is_shiny') {
        const actual = field === 'is_duplicate' ? Boolean(card.is_duplicate) : Boolean(card.is_shiny);
        const expected = String(rawVal).toLowerCase() === 'true' || rawVal === true || rawVal === 1 || rawVal === '1';
        return op === '!=' ? actual !== expected : actual === expected;
    }

    if (field === 'price' || field === 'attack' || field === 'defense') {
        if (field === 'price' && card.price_source !== 'market') {
            return false;
        }
        const actual = field === 'price'
            ? Number(card.market_price ?? card.estimated_wb ?? 0)
            : field === 'attack'
                ? Number(card.attack ?? card.atk ?? 0)
                : Number(card.defense ?? card.def ?? 0);
        if (field === 'price' && (!Number.isFinite(actual) || actual <= 0)) {
            return false;
        }
        const target = Number(rawVal);
        if (!Number.isFinite(target)) return false;

        if (op === '>') return actual > target;
        if (op === '>=') return actual >= target;
        if (op === '<') return actual < target;
        if (op === '<=') return actual <= target;
        if (op === '=' || op === 'equals') return actual === target;
        if (op === '!=' || op === 'not_equals') return actual !== target;
        return false;
    }

    return false;
}

function evaluateNode(node, card) {
    if (!node) return false;
    if (node.type === 'group' || Array.isArray(node.children)) {
        const children = Array.isArray(node.children) ? node.children : [];
        if (children.length === 0) return false;
        const isOr = String(node.logic || 'AND').toUpperCase() === 'OR';
        return isOr
            ? children.some(ch => evaluateNode(ch, card))
            : children.every(ch => evaluateNode(ch, card));
    }
    return evaluateCondition(node, card);
}

class AutoTaggerService {
    constructor({ configPath, sqliteStore = null, pricesCache = null } = {}) {
        this.configPath = configPath;
        this.sqliteStore = sqliteStore;
        this.pricesCache = pricesCache;
        this.config = this._loadFromDisk();
    }

    _loadFromDisk() {
        if (!this.configPath) return createEmptyConfig();
        try {
            if (fs.existsSync(this.configPath)) {
                const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
                return normalizeConfig(raw);
            }
        } catch (err) {
            console.warn('[AutoTagger] Lecture config échouée, init par défaut :', err.message);
        }
        return createEmptyConfig();
    }

    getConfig() {
        return this.config;
    }

    saveConfig(nextConfig) {
        const normalized = normalizeConfig(nextConfig);
        normalized.updatedAt = new Date().toISOString();
        this.config = normalized;

        if (this.configPath) {
            const dir = path.dirname(this.configPath);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            const tmpPath = `${this.configPath}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
            fs.renameSync(tmpPath, this.configPath);
        }

        return this.config;
    }

    _resolveCardPrice(card) {
        const cardId = String(card.card_id || card.id || '').trim();
        const title = String(card.title || card.wikipedia_title || '').trim();
        const rarity = String(card.rarity || 'C').toUpperCase();

        if (this.sqliteStore && typeof this.sqliteStore.getMarketPrice === 'function') {
            const cached = this.sqliteStore.getMarketPrice(cardId, rarity);
            if (cached) {
                if (cached.has_sales && Number(cached.avg_price || 0) > 0) {
                    return { price: Math.round(Number(cached.avg_price)), price_source: 'market' };
                }
                return { price: 0, price_source: 'no_sales' };
            }
        }

        if (card.price_source === 'market' && Number(card.estimated_wb || 0) > 0) {
            return { price: Math.round(Number(card.estimated_wb)), price_source: 'market' };
        }
        if (card.price_source === 'no_sales') {
            return { price: 0, price_source: 'no_sales' };
        }

        if (this.pricesCache && cardId) {
            const byComposite = Number(this.pricesCache[`${cardId}::${rarity}`] || 0);
            if (byComposite > 0) return { price: Math.round(byComposite), price_source: 'market' };
            const byTitle = title ? this.pricesCache[title] : null;
            if (byTitle && typeof byTitle === 'object') {
                const p = Number(byTitle[rarity] || 0);
                if (p > 0) return { price: Math.round(p), price_source: 'market' };
            }
        }

        return { price: null, price_source: 'estimated' };
    }

    /**
     * Évalue les règles (standards + routes de compte) sur un lot de cartes en mode DRY-RUN.
     * Retourne pour chaque carte les tags proposés et les raisons (règles matchées).
     */
    evaluateCards(cards = [], { mainAccountId = 'main' } = {}) {
        const list = Array.isArray(cards) ? cards : [];
        const cfg = this.config;
        const groupMap = new Map(cfg.tagGroups.map(g => [g.id, g]));

        // Pré-calcul des doublons (lookup O(N) direct sans enrichissement DOM)
        let invCountByAccCard = new Map();
        if (this.sqliteStore && typeof this.sqliteStore.getAccountCardCounts === 'function') {
            try {
                invCountByAccCard = this.sqliteStore.getAccountCardCounts();
            } catch (_) {}
        } else if (this.sqliteStore && typeof this.sqliteStore.getCollection === 'function') {
            try {
                const allInv = this.sqliteStore.getCollection({ accountId: 'ALL', includeAlts: true, mainAccountId });
                for (const row of allInv) {
                    const key = `${row.account_id}::${row.card_id}`;
                    invCountByAccCard.set(key, (invCountByAccCard.get(key) || 0) + 1);
                }
            } catch (_) {}
        }

        const seenInBatch = new Map();
        const results = [];
        let totalSuggested = 0;

        for (let idx = 0; idx < list.length; idx++) {
            const raw = list[idx];
            const accountId = String(raw.account_id || raw.sourceAccountId || mainAccountId);
            const cardId = String(raw.card_id || raw.id || '');
            const userCardId = String(raw.user_card_id || raw.id || '');
            const batchKey = `${accountId}::${cardId}`;
            const seenCount = (seenInBatch.get(batchKey) || 0) + 1;
            seenInBatch.set(batchKey, seenCount);

            const ownedCopies = Number(raw.owned_copies_count || raw._dupCount || 0);
            const invCount = invCountByAccCard.get(batchKey) || 0;
            const isDuplicate = Boolean(raw.isDuplicate || raw.is_duplicate || ownedCopies > 1 || invCount > 1 || seenCount > 1);
            const resolved = this._resolveCardPrice(raw);
            const estimatedWb = resolved.price ?? 0;

            const evalCard = {
                ...raw,
                account_id: accountId,
                card_id: cardId,
                user_card_id: userCardId,
                title: raw.title || raw.wikipedia_title || 'Carte',
                rarity: String(raw.rarity || 'C').toUpperCase(),
                category: raw.category || '',
                description: raw.description || raw.summary || '',
                attack: Number(raw.attack ?? raw.atk ?? 0),
                defense: Number(raw.defense ?? raw.def ?? 0),
                is_shiny: Boolean(raw.is_shiny),
                is_duplicate: isDuplicate,
                estimated_wb: estimatedWb,
                market_price: resolved.price,
                price_source: resolved.price_source
            };

            const suggestedTagIds = new Set();
            const matchedReasons = [];

            // 1. Règles standards (liées à un Groupe de tags multi-comptes)
            for (const rule of cfg.rules) {
                if (!rule.enabled || !rule.tagGroupId) continue;
                const grp = groupMap.get(rule.tagGroupId);
                if (!grp) continue;
                const resolvedTagId = grp.bindings?.[accountId];
                if (!resolvedTagId) continue;

                if (evaluateNode(rule.rootGroup, evalCard)) {
                    suggestedTagIds.add(resolvedTagId);
                    matchedReasons.push(`Règle: ${rule.name}`);
                }
            }

            // 2. Routes de compte (Compte cible → sous-tags détaillés | Alts → tag parent unique)
            for (const route of cfg.accountRoutes) {
                if (!route.enabled) continue;
                const activeSubs = (route.subRules || []).filter(sr => sr.enabled);
                if (activeSubs.length === 0) continue;

                if (accountId === route.targetAccountId) {
                    for (const sub of activeSubs) {
                        if (!sub.targetTagId) continue;
                        if (evaluateNode(sub.rootGroup, evalCard)) {
                            suggestedTagIds.add(sub.targetTagId);
                            matchedReasons.push(`${route.name} → ${sub.name}`);
                        }
                    }
                } else {
                    const parentTagId = route.parentBindings?.[accountId];
                    if (!parentTagId) continue;
                    const matchedSub = activeSubs.find(sub => evaluateNode(sub.rootGroup, evalCard));
                    if (matchedSub) {
                        suggestedTagIds.add(parentTagId);
                        matchedReasons.push(`Route ${route.name} (${matchedSub.name})`);
                    }
                }
            }

            const tagIdsArr = Array.from(suggestedTagIds);
            totalSuggested += tagIdsArr.length;

            results.push({
                index: idx,
                accountId,
                card_id: cardId,
                user_card_id: userCardId,
                estimated_wb: estimatedWb,
                market_price: resolved.price,
                price_source: resolved.price_source,
                is_duplicate: isDuplicate,
                suggestedTagIds: tagIdsArr,
                matchedReasons
            });
        }

        return {
            results,
            totalCards: list.length,
            totalSuggested
        };
    }
}

module.exports = {
    AutoTaggerService,
    evaluateNode,
    evaluateCondition,
    normalizeConfig,
    normalizeConditionNode,
    RARITY_RANK
};
