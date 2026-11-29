/**
 * app/main/triage-ipc.js
 * Pont IPC Backend pour WikiM Triage Studio.
 * Gère les requêtes Supabase multi-comptes (Officiel & Hub), la migration locale -> Cloud,
 * et la persistance atomique des Meta-Tags et règles de Smart Routing.
 */
const { ipcMain, BrowserWindow, session } = require('electron');
const path = require('path');
const fs = require('fs');
const {
    SUPABASE_REF,
    SUPABASE_ANON_KEY,
    extractSupabaseAuthFromPartition,
    getStealthUserAgent
} = require('./session-manager');

const GAME_SB_URL = `https://${SUPABASE_REF}.supabase.co/rest/v1`;
const HUB_SB_URL = 'https://mlofooobbcxrmovcvmss.supabase.co/rest/v1';
const HUB_SB_KEY = 'sb_publishable_FEF71b8c2vcH3ZT6HqVvfQ_BKfGx4ru';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_TRIAGE_CONFIG = {
    updatedAt: new Date().toISOString(),
    targetTriTagNames: ['tri', 'à trier', 'a trier'],
    metaTags: [],
    routingRules: [],
    ignoredWords: []
};

class TriageBackendManager {
    constructor(localDb) {
        this.localDb = localDb;
        this.triageWindow = null;
        this.configPath = path.join(this.localDb.baseDir, 'triage_config.json');
        this.config = this._loadConfig();
        this._inventoryInFlight = null;
    }

    _loadConfig() {
        if (fs.existsSync(this.configPath)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
                // Purge automatique des anciens exemples pré-codés en dur s'ils sont encore présents
                if (Array.isArray(parsed.metaTags)) {
                    parsed.metaTags = parsed.metaTags.filter(
                        m => !['meta_vehicules', 'meta_armes', 'meta_marseille'].includes(m.id)
                    );
                }
                if (Array.isArray(parsed.routingRules)) {
                    parsed.routingRules = parsed.routingRules.filter(
                        r => !['route_askaat', 'route_nono'].includes(r.id)
                    );
                }
                if (!Array.isArray(parsed.ignoredWords)) {
                    parsed.ignoredWords = [];
                }
                const merged = { ...DEFAULT_TRIAGE_CONFIG, ...parsed };
                this._saveConfig(merged);
                return merged;
            } catch (e) {
                console.warn('[TriageIPC] Erreur lecture triage_config.json, fallback par défaut:', e);
            }
        }
        this._saveConfig(DEFAULT_TRIAGE_CONFIG);
        return DEFAULT_TRIAGE_CONFIG;
    }

    _saveConfig(newConfig) {
        this.config = { ...newConfig, updatedAt: new Date().toISOString() };
        this.localDb._atomicWriteJson(this.configPath, this.config);
        return this.config;
    }

    openStudioWindow(parentWindow = null) {
        if (this.triageWindow && !this.triageWindow.isDestroyed()) {
            if (this.triageWindow.isMinimized()) this.triageWindow.restore();
            this.triageWindow.focus();
            return this.triageWindow;
        }

        console.log('[TriageIPC] Création de la fenêtre Triage Studio...');
        this.triageWindow = new BrowserWindow({
            width: 1540,
            height: 940,
            minWidth: 1180,
            minHeight: 740,
            title: 'WikiM Triage Studio — Organisation Multi-Comptes & Smart Routing',
            backgroundColor: '#020617',
            autoHideMenuBar: true,
            webPreferences: {
                preload: path.join(__dirname, '../triage-studio/triage-preload.js'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false
            }
        });

        const htmlPath = path.join(__dirname, '../triage-studio/triage-studio.html');
        this.triageWindow.loadFile(htmlPath).catch(err => {
            console.error('[TriageIPC] Erreur chargement triage-studio.html :', err);
        });

        // Événements natifs de garde-fou Focus / Blur / Minimize pour interrompre la file de prix
        const notifyBlur = (reason) => {
            if (this.triageWindow && !this.triageWindow.isDestroyed()) {
                this.triageWindow.webContents.send('triage:window-focus-changed', { focused: false, reason });
            }
        };

        this.triageWindow.on('blur', () => notifyBlur('blur'));
        this.triageWindow.on('minimize', () => notifyBlur('minimize'));
        this.triageWindow.on('hide', () => notifyBlur('hide'));
        this.triageWindow.on('focus', () => {
            if (this.triageWindow && !this.triageWindow.isDestroyed()) {
                this.triageWindow.webContents.send('triage:window-focus-changed', { focused: true, reason: 'focus' });
            }
        });

        this.triageWindow.on('closed', () => {
            this.triageWindow = null;
        });

        return this.triageWindow;
    }

    /**
     * Récupère les jetons JWT actifs pour tous les comptes enregistrés dans accounts.json
     */
    async resolveAllAccountsWithAuth() {
        const accounts = this.localDb.getAccounts();
        const enriched = [];

        for (const acc of accounts) {
            const partitionName = `persist:account_${acc.id}`;
            const accSession = session.fromPartition(partitionName, { cache: true });
            const auth = await extractSupabaseAuthFromPartition(accSession);

            if (auth && auth.username && auth.userId) {
                this.localDb.updateAccountMetadata(acc.id, {
                    username: auth.username,
                    userId: auth.userId
                });
            }

            const username = auth?.username || acc.username || acc.label;
            const localCol = username ? this.localDb.collectionsCache.get(username.toLowerCase()) : null;

            enriched.push({
                id: acc.id,
                label: acc.label,
                username: username,
                userId: auth?.userId || acc.userId || null,
                role: acc.role,
                color: acc.color,
                hasValidToken: Boolean(auth?.token),
                tokenExp: auth?.exp || null,
                localCardCount: localCol?.cards?.length || 0
            });
        }
        return enriched;
    }

    async _getAccountAuth(accountId) {
        const partitionName = `persist:account_${accountId}`;
        const accSession = session.fromPartition(partitionName, { cache: true });
        const auth = await extractSupabaseAuthFromPartition(accSession);
        if (!auth || !auth.token) {
            throw new Error(`Session Supabase expirée ou absente pour le compte ${accountId}. Connectez-vous une fois dans le Cockpit.`);
        }
        return { auth, accSession };
    }

    /**
     * Requête générique vers le Supabase officiel du jeu avec le JWT du compte ciblé
     */
    async supabaseGameRequest(accountId, method, endpointPath, body = null, extraHeaders = {}) {
        const meta = await this.supabaseGameRequestWithMeta(accountId, method, endpointPath, body, extraHeaders);
        return meta.data;
    }

    /**
     * Requête vers le Supabase officiel avec retour des métadonnées (en-têtes HTTP, content-range count=exact).
     */
    async supabaseGameRequestWithMeta(accountId, method, endpointPath, body = null, extraHeaders = {}) {
        const { auth } = await this._getAccountAuth(accountId);
        const url = `${GAME_SB_URL}${endpointPath}`;
        const headers = {
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${auth.token}`,
            'Content-Type': 'application/json',
            'Content-Profile': 'public',
            'Prefer': 'return=representation',
            ...extraHeaders
        };

        const res = await fetch(url, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined
        });

        if (res.status === 204) return { data: null, count: null, headers: res.headers };
        const text = await res.text();
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}: ${text}`);
        }
        const data = text ? JSON.parse(text) : null;
        let count = null;
        const contentRange = res.headers.get('content-range');
        if (contentRange && contentRange.includes('/')) {
            const totalStr = contentRange.split('/')[1];
            if (totalStr !== '*' && !isNaN(parseInt(totalStr, 10))) {
                count = parseInt(totalStr, 10);
            }
        }
        return { data, count, headers: res.headers };
    }

    /**
     * Synchronisation ultra-rapide (< 1s) uniquement de la table `/rest/v1/tags`
     * pour tous les comptes connectés (sans charger les user_cards).
     */
    async syncAllAccountsTagsOnly(accountIds = []) {
        const allAccounts = await this.resolveAllAccountsWithAuth();
        const targetAccounts = accountIds.length > 0
            ? allAccounts.filter(a => accountIds.includes(a.id))
            : allAccounts;

        const tagsByAccount = {};

        await Promise.all(targetAccounts.map(async (acc) => {
            let tags = [];
            let error = null;

            if (acc.hasValidToken && acc.userId) {
                try {
                    const res = await this.supabaseGameRequest(
                        acc.id,
                        'GET',
                        `/tags?select=id,name,color,user_id&user_id=eq.${acc.userId}&order=name.asc`
                    );
                    tags = Array.isArray(res) ? res : [];
                } catch (err) {
                    error = err.message;
                }
            } else {
                error = 'JWT absent ou expiré';
            }

            // Fallback automatique sur les collections locales du disque dur si Supabase est indisponible
            if (tags.length === 0 && acc.username) {
                const localRec = this.localDb.collectionsCache.get(acc.username.toLowerCase());
                if (localRec && Array.isArray(localRec.cards)) {
                    const tagMap = new Map();
                    for (const c of localRec.cards) {
                        if (Array.isArray(c.tags)) {
                            for (const t of c.tags) {
                                const tName = typeof t === 'string' ? t : (t && t.name);
                                const tColor = (t && t.color) || '#6366f1';
                                if (tName && !tagMap.has(tName.toLowerCase())) {
                                    tagMap.set(tName.toLowerCase(), {
                                        id: (t && t.id) || `local_${acc.id}_${tName}`,
                                        name: tName,
                                        color: tColor,
                                        user_id: acc.userId
                                    });
                                }
                            }
                        }
                    }
                    if (tagMap.size > 0) {
                        tags = Array.from(tagMap.values());
                    }
                }
            }

            tagsByAccount[acc.id] = {
                account: acc,
                tags,
                error
            };
        }));

        return {
            ok: true,
            tagsByAccount,
            syncedAt: new Date().toISOString()
        };
    }

    /**
     * Charge l'inventaire complet (Supabase user_cards + cards + tags + fallback local) pour une liste de comptes
     */
    async fetchAccountsInventory(accountIds = [], onProgress = null, force = false) {
        if (this._inventoryInFlight) {
            return await this._inventoryInFlight;
        }

        this._inventoryInFlight = this._doFetchAccountsInventory(accountIds, onProgress, force);
        try {
            return await this._inventoryInFlight;
        } finally {
            this._inventoryInFlight = null;
        }
    }

    async _doFetchAccountsInventory(accountIds = [], onProgress = null, force = false) {
        const allAccounts = await this.resolveAllAccountsWithAuth();
        const targetAccounts = accountIds.length > 0
            ? allAccounts.filter(a => accountIds.includes(a.id))
            : allAccounts;

        if (typeof onProgress === 'function') {
            onProgress({
                accountIndex: 0,
                totalAccounts: targetAccounts.length,
                accountUsername: '',
                cardsLoaded: 0,
                percent: 0,
                stage: 'init',
                message: `Initialisation de la synchronisation (${targetAccounts.length} compte(s))...`
            });
        }

        // 1. Récupération des données de synergie depuis le Hub Cloud (mlofooobbcxrmovcvmss)
        let hubCollections = [];
        try {
            const hubRes = await fetch(`${HUB_SB_URL}/user_collections?select=account_username,card_id,rarity,copies_count,is_shiny&limit=10000`, {
                headers: {
                    'apikey': HUB_SB_KEY,
                    'Authorization': `Bearer ${HUB_SB_KEY}`,
                    'Accept': 'application/json'
                }
            });
            if (hubRes.ok) {
                hubCollections = await hubRes.json();
            }
        } catch (e) {
            console.warn('[TriageIPC] Hub Supabase injoignable, utilisation du cache local pour la synergie:', e.message);
        }

        const resultsByAccount = {};
        const totalAccounts = targetAccounts.length;

        for (let accIdx = 0; accIdx < totalAccounts; accIdx++) {
            const acc = targetAccounts[accIdx];
            const accIndex = accIdx + 1;
            const uName = acc.username || acc.label;
            const basePct = Math.round((accIdx / totalAccounts) * 100);

            if (typeof onProgress === 'function') {
                onProgress({
                    accountIndex: accIndex,
                    totalAccounts,
                    accountUsername: uName,
                    cardsLoaded: 0,
                    percent: basePct,
                    stage: 'account_start',
                    message: `Compte ${accIndex}/${totalAccounts} : [${uName}]...`
                });
            }

            const accountEntry = {
                account: acc,
                tags: [],
                cards: [],
                orphans: [],
                unreplicatedLocalTagsCount: 0,
                error: null
            };

            const localRecord = acc.username ? this.localDb.collectionsCache.get(acc.username.toLowerCase()) : null;
            const localCardsMap = new Map();
            if (localRecord && Array.isArray(localRecord.cards)) {
                for (const lc of localRecord.cards) {
                    const uId = lc.userCardId || lc.id;
                    if (uId) localCardsMap.set(String(uId), lc);
                }
            }

            // Si le cache local est présent et qu'on ne force pas le rechargement réseau, utilisation immédiate (0ms de latence)
            if (!force && localCardsMap.size > 0) {
                accountEntry.cards = Array.from(localCardsMap.values()).map(lc => ({
                    userCardId: lc.userCardId || lc.id,
                    cardId: lc.card_id || lc.id,
                    accountId: acc.id,
                    accountUsername: acc.username || acc.label,
                    accountColor: acc.color,
                    title: lc.title || 'Sans titre',
                    rarity: (lc.rarity || 'C').toUpperCase(),
                    category: lc.category || '',
                    summary: lc.category || '',
                    q_score: Number(lc.q_score ?? 0),
                    content_length: Number(lc.content_length ?? 0),
                    atk: Number(lc.atk ?? 0),
                    def: Number(lc.def ?? 0),
                    is_shiny: Boolean(lc.is_shiny),
                    obtained_at: lc.obtained_at || null,
                    image_url: lc.image_url || lc.imageUrl || '',
                    tags: (lc.tags || []).map(t => typeof t === 'object' ? t : { id: t, name: t, color: '#6366f1' }),
                    localOnlyTags: [],
                    isOrphan: false,
                    fromLocalCache: true
                }));
                accountEntry.tags = Array.isArray(localRecord.tags) ? localRecord.tags : [];
            } else if (acc.hasValidToken && acc.userId) {
                try {
                    // A. Récupération des tags du compte
                    const tags = await this.supabaseGameRequest(
                        acc.id,
                        'GET',
                        `/tags?select=id,name,color,user_id&user_id=eq.${acc.userId}`
                    );
                    accountEntry.tags = Array.isArray(tags) ? tags : [];
                    const tagMap = new Map(accountEntry.tags.map(t => [t.id, t]));

                    // B. Récupération paginée des user_cards avec jointure relationnelle sur `cards` et `user_card_tags`
                    const PAGE_SIZE = 1000;
                    let offset = 0;
                    let totalUserCards = null;
                    const remoteCards = [];
                    const remoteUserCardIds = new Set();

                    while (offset < 50000) {
                        // Tri déterministe composite `obtained_at.desc,id.desc` pour éviter tout saut/doublon de cartes sur les limites de pages
                        const { data: rows, count } = await this.supabaseGameRequestWithMeta(
                            acc.id,
                            'GET',
                            `/user_cards?select=id,card_id,is_shiny,obtained_at,card:card_id(id,wikipedia_title,rarity,category,summary,q_score,content_length,atk,def,image_url),user_card_tags(tag_id)&user_id=eq.${acc.userId}&order=obtained_at.desc,id.desc&limit=${PAGE_SIZE}&offset=${offset}`,
                            null,
                            { 'Prefer': 'count=exact' }
                        );
                        if (typeof count === 'number' && totalUserCards === null) {
                            totalUserCards = count;
                        }
                        if (!Array.isArray(rows) || rows.length === 0) break;

                        for (const r of rows) {
                            remoteUserCardIds.add(String(r.id));
                            const cObj = r.card || {};
                            const cardTagIds = (r.user_card_tags || []).map(t => t.tag_id).filter(Boolean);
                            const cardTags = cardTagIds.map(tid => tagMap.get(tid)).filter(Boolean);

                            // Vérification des tags locaux non encore répliqués sur Supabase
                            const localMatch = localCardsMap.get(String(r.id));
                            const localOnlyTags = [];
                            if (localMatch && Array.isArray(localMatch.tags)) {
                                for (const lt of localMatch.tags) {
                                    const ltName = typeof lt === 'string' ? lt : lt.name;
                                    if (ltName && !cardTags.some(ct => ct.name.toLowerCase() === ltName.toLowerCase())) {
                                        localOnlyTags.push(ltName);
                                    }
                                }
                            }
                            if (localOnlyTags.length > 0) accountEntry.unreplicatedLocalTagsCount++;

                            remoteCards.push({
                                userCardId: r.id,
                                cardId: r.card_id || cObj.id,
                                accountId: acc.id,
                                accountUsername: acc.username || acc.label,
                                accountColor: acc.color,
                                title: cObj.wikipedia_title || localMatch?.title || 'Sans titre',
                                rarity: (cObj.rarity || localMatch?.rarity || 'C').toUpperCase(),
                                category: cObj.category || localMatch?.category || '',
                                summary: cObj.summary || cObj.category || localMatch?.category || '',
                                q_score: Number(cObj.q_score ?? 0),
                                content_length: Number(cObj.content_length ?? 0),
                                atk: Number(cObj.atk ?? localMatch?.atk ?? 0),
                                def: Number(cObj.def ?? localMatch?.def ?? 0),
                                is_shiny: Boolean(r.is_shiny),
                                obtained_at: r.obtained_at,
                                image_url: cObj.image_url || '',
                                tags: cardTags,
                                localOnlyTags,
                                isOrphan: false
                            });
                        }

                        if (typeof onProgress === 'function') {
                            const accPortion = (1 / totalAccounts) * 100;
                            const knownTotal = (totalUserCards && totalUserCards > 0) ? totalUserCards : (remoteCards.length + 100);
                            const ratio = Math.min(1, remoteCards.length / knownTotal);
                            const currentPct = Math.min(99, Math.round(basePct + ratio * accPortion));
                            const totalMsg = totalUserCards ? ` / ${totalUserCards.toLocaleString('fr-FR')}` : '';
                            onProgress({
                                accountIndex: accIndex,
                                totalAccounts,
                                accountUsername: uName,
                                cardsLoaded: remoteCards.length,
                                percent: currentPct,
                                stage: 'fetching_cards',
                                message: `Compte ${accIndex}/${totalAccounts} : [${uName}] • ${remoteCards.length.toLocaleString('fr-FR')}${totalMsg} cartes chargées...`
                            });
                        }

                        if (rows.length < PAGE_SIZE) break;
                        offset += PAGE_SIZE;
                        // Délai de courtoisie anti-saturation Supabase (100ms + jitter aléatoire)
                        await new Promise(r => setTimeout(r, 100 + Math.floor(Math.random() * 80)));
                    }

                    // C. Détection des cartes fantômes / orphelines (présentes dans local-db mais disparues de Supabase)
                    for (const [localUId, lc] of localCardsMap.entries()) {
                        if (!remoteUserCardIds.has(localUId)) {
                            accountEntry.orphans.push({
                                userCardId: localUId,
                                cardId: lc.card_id || lc.id,
                                accountId: acc.id,
                                accountUsername: acc.username || acc.label,
                                accountColor: acc.color,
                                title: lc.title || 'Carte Fantôme',
                                rarity: (lc.rarity || 'C').toUpperCase(),
                                category: lc.category || '',
                                summary: lc.category || '',
                                q_score: 0,
                                content_length: 0,
                                atk: Number(lc.atk ?? 0),
                                def: Number(lc.def ?? 0),
                                is_shiny: Boolean(lc.is_shiny),
                                tags: [],
                                localOnlyTags: Array.isArray(lc.tags) ? lc.tags : [],
                                isOrphan: true
                            });
                        }
                    }

                    accountEntry.cards = remoteCards;
                    // Mise à jour du cache disque local avec la vérité terrain (remplacement propre pour purger les fantômes)
                    if (acc.username && remoteCards.length > 0) {
                        this.localDb.saveAccountCollection(acc.username, acc.userId, remoteCards, true);
                    }
                } catch (err) {
                    accountEntry.error = err.message;
                }
            }

            // Fallback sur le cache local si le compte n'est pas connecté ou en cas d'erreur réseau
            if (accountEntry.cards.length === 0 && localCardsMap.size > 0) {
                accountEntry.cards = Array.from(localCardsMap.values()).map(lc => ({
                    userCardId: lc.userCardId || lc.id,
                    cardId: lc.card_id || lc.id,
                    accountId: acc.id,
                    accountUsername: acc.username || acc.label,
                    accountColor: acc.color,
                    title: lc.title || 'Sans titre',
                    rarity: (lc.rarity || 'C').toUpperCase(),
                    category: lc.category || '',
                    summary: lc.category || '',
                    q_score: 0,
                    content_length: 0,
                    atk: Number(lc.atk ?? 0),
                    def: Number(lc.def ?? 0),
                    is_shiny: Boolean(lc.is_shiny),
                    tags: (lc.tags || []).map(t => typeof t === 'object' ? t : { id: t, name: t, color: '#6366f1' }),
                    localOnlyTags: [],
                    isOrphan: false,
                    fromLocalFallback: true
                }));
            }

            resultsByAccount[acc.id] = accountEntry;

            if (typeof onProgress === 'function') {
                const stepDonePct = Math.round(((accIdx + 1) / totalAccounts) * 100);
                onProgress({
                    accountIndex: accIndex,
                    totalAccounts,
                    accountUsername: uName,
                    cardsLoaded: accountEntry.cards.length,
                    percent: stepDonePct,
                    stage: 'account_done',
                    message: `Compte ${accIndex}/${totalAccounts} : [${uName}] prêt (${accountEntry.cards.length.toLocaleString('fr-FR')} cartes).`
                });
            }
        }

        if (typeof onProgress === 'function') {
            onProgress({
                accountIndex: totalAccounts,
                totalAccounts,
                accountUsername: '',
                cardsLoaded: 0,
                percent: 100,
                stage: 'done',
                message: `Synchronisation Supabase achevée !`
            });
        }

        return {
            accountsData: resultsByAccount,
            hubCollections,
            prices: this.localDb.getPrices(),
            config: this.config
        };
    }

    /**
     * S'assure qu'un tag portant `tagName` existe sur le compte cible, ou le crée dans `/rest/v1/tags`
     */
    async ensureAccountTag(accountId, tagName, tagColor = '#6366f1') {
        const { auth } = await this._getAccountAuth(accountId);
        const existingTags = await this.supabaseGameRequest(
            accountId,
            'GET',
            `/tags?select=id,name,color&user_id=eq.${auth.userId}`
        );
        const cleanName = String(tagName).trim();
        const found = (existingTags || []).find(t => t.name.trim().toLowerCase() === cleanName.toLowerCase());
        if (found) return found;

        const created = await this.supabaseGameRequest(accountId, 'POST', '/tags', {
            user_id: auth.userId,
            name: cleanName,
            color: tagColor
        });
        return Array.isArray(created) ? created[0] : created;
    }

    /**
     * Application par lots de 100 paires max sur `/rest/v1/user_card_tags` avec bisection anti-403 RLS
     */
    async applyAccountTagsBatch(accountId, pairsToAdd = [], pairsToRemove = []) {
        const BATCH_SIZE = 100;
        let addedCount = 0;
        let removedCount = 0;
        let rejectedCount = 0;

        // 1. Ajouts avec bisection récursive en cas de 403 RLS
        const validAdds = pairsToAdd
            .map(p => ({ user_card_id: p.user_card_id || p.userCardId, tag_id: p.tag_id || p.tagId }))
            .filter(p => UUID_REGEX.test(p.user_card_id) && UUID_REGEX.test(p.tag_id));

        const pathAdd = '/user_card_tags?on_conflict=user_card_id%2Ctag_id&columns=%22user_card_id%22%2C%22tag_id%22';
        const extraHeaders = { 'Prefer': 'resolution=ignore-duplicates, count=exact' };

        const sendChunkWithBisection = async (chunk) => {
            if (!chunk || chunk.length === 0) return 0;
            try {
                await this.supabaseGameRequest(accountId, 'POST', pathAdd, chunk, extraHeaders);
                return chunk.length;
            } catch (err) {
                const msg = String(err.message || '');
                if (msg.includes('403') || msg.includes('42501')) {
                    if (chunk.length === 1) {
                        rejectedCount++;
                        return 0;
                    }
                    const mid = Math.floor(chunk.length / 2);
                    const left = await sendChunkWithBisection(chunk.slice(0, mid));
                    const right = await sendChunkWithBisection(chunk.slice(mid));
                    return left + right;
                }
                throw err;
            }
        };

        for (let i = 0; i < validAdds.length; i += BATCH_SIZE) {
            const batch = validAdds.slice(i, i + BATCH_SIZE);
            addedCount += await sendChunkWithBisection(batch);
            if (i + BATCH_SIZE < validAdds.length) {
                await new Promise(r => setTimeout(r, 80));
            }
        }

        // 2. Suppressions par lots de 100
        const byTagRemove = new Map();
        for (const p of pairsToRemove) {
            const uId = p.user_card_id || p.userCardId;
            const tId = p.tag_id || p.tagId;
            if (!UUID_REGEX.test(uId) || !UUID_REGEX.test(tId)) continue;
            if (!byTagRemove.has(tId)) byTagRemove.set(tId, []);
            byTagRemove.get(tId).push(uId);
        }

        for (const [tagId, uIds] of byTagRemove.entries()) {
            for (let i = 0; i < uIds.length; i += BATCH_SIZE) {
                const chunk = uIds.slice(i, i + BATCH_SIZE);
                const delPath = `/user_card_tags?user_card_id=in.(${chunk.join(',')})&tag_id=eq.${tagId}`;
                await this.supabaseGameRequest(accountId, 'DELETE', delPath);
                removedCount += chunk.length;
                if (i + BATCH_SIZE < uIds.length) {
                    await new Promise(r => setTimeout(r, 80));
                }
            }
        }

        return { ok: true, addedCount, removedCount, rejectedCount };
    }

    /**
     * Réconcilie / Migre les tags locaux et l'inventaire local vers Supabase Officiel + Supabase Hub
     */
    async migrateLocalToSupabase(accountId) {
        const accounts = await this.resolveAllAccountsWithAuth();
        const acc = accounts.find(a => a.id === accountId);
        if (!acc || !acc.username) throw new Error('Compte introuvable.');

        const localRecord = this.localDb.collectionsCache.get(acc.username.toLowerCase());
        if (!localRecord || !Array.isArray(localRecord.cards) || localRecord.cards.length === 0) {
            return { ok: true, syncedHubCards: 0, migratedTags: 0 };
        }

        // 1. Synchronisation vers Supabase Hub (user_collections) par lots de 100
        await fetch(`${HUB_SB_URL}/accounts?on_conflict=username`, {
            method: 'POST',
            headers: {
                'apikey': HUB_SB_KEY,
                'Authorization': `Bearer ${HUB_SB_KEY}`,
                'Content-Type': 'application/json',
                'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify({ username: acc.username, updated_at: new Date().toISOString() })
        });

        // Regroupement par (card_id, rarity, is_shiny) pour compter les copies
        const groupedHub = new Map();
        for (const c of localRecord.cards) {
            const cid = String(c.card_id || c.id);
            const r = String(c.rarity || 'C').toUpperCase();
            const s = Boolean(c.is_shiny);
            const key = `${cid}_${r}_${s}`;
            if (!groupedHub.has(key)) {
                groupedHub.set(key, {
                    account_username: acc.username,
                    card_id: cid,
                    title: String(c.title || ''),
                    rarity: r,
                    copies_count: 0,
                    is_shiny: s,
                    category: String(c.category || ''),
                    updated_at: new Date().toISOString()
                });
            }
            groupedHub.get(key).copies_count += Number(c.count || 1);
        }

        const hubRows = Array.from(groupedHub.values());
        for (let i = 0; i < hubRows.length; i += 100) {
            const chunk = hubRows.slice(i, i + 100);
            await fetch(`${HUB_SB_URL}/user_collections?on_conflict=account_username,card_id,rarity,is_shiny`, {
                method: 'POST',
                headers: {
                    'apikey': HUB_SB_KEY,
                    'Authorization': `Bearer ${HUB_SB_KEY}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'resolution=merge-duplicates,return=minimal'
                },
                body: JSON.stringify(chunk)
            });
        }

        // 2. Migration des tags locaux vers `/rest/v1/user_card_tags` si le compte a un token actif
        let migratedTags = 0;
        if (acc.hasValidToken) {
            const pairs = [];
            const tagCacheByName = new Map();

            for (const c of localRecord.cards) {
                if (!Array.isArray(c.tags) || c.tags.length === 0) continue;
                for (const rawTag of c.tags) {
                    const tName = typeof rawTag === 'string' ? rawTag : rawTag.name;
                    if (!tName) continue;
                    const lower = tName.trim().toLowerCase();
                    if (!tagCacheByName.has(lower)) {
                        const ensured = await this.ensureAccountTag(accountId, tName, rawTag.color || '#6366f1');
                        tagCacheByName.set(lower, ensured.id);
                    }
                    pairs.push({
                        user_card_id: c.userCardId || c.id,
                        tag_id: tagCacheByName.get(lower)
                    });
                }
            }

            if (pairs.length > 0) {
                const res = await this.applyAccountTagsBatch(accountId, pairs, []);
                migratedTags = res.addedCount;
            }
        }

        return { ok: true, syncedHubCards: hubRows.length, migratedTags };
    }

    /**
     * Interroge le prix du marché d'une carte via la session isolée d'un compte actif
     */
    async fetchSingleCardMarketPrice(accountId, cardId, cardTitle) {
        const { accSession } = await this._getAccountAuth(accountId);
        const allCookies = await accSession.cookies.get({ domain: 'wiki-masters.com' });
        const cookieHeader = allCookies.map(c => `${c.name}=${c.value}`).join('; ');

        const res = await fetch(`https://wiki-masters.com/api/marketplace/cards/${encodeURIComponent(cardId)}/sales?scope=summary`, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'User-Agent': getStealthUserAgent(),
                'Cookie': cookieHeader
            }
        });

        if (res.status === 429) {
            return { rateLimited: true, status: 429 };
        }
        if (!res.ok) {
            return { rateLimited: false, status: res.status, summary: 'EMPTY' };
        }

        const data = await res.json();
        const summary = (data && data.summary && Object.keys(data.summary).length > 0) ? data.summary : 'EMPTY';
        this.localDb.upsertPrice(data?.wikipedia_title || cardTitle, summary, cardId);

        return {
            rateLimited: false,
            status: 200,
            summary,
            title: data?.wikipedia_title || cardTitle
        };
    }

    registerIpcHandlers() {
        ipcMain.handle('triage:open-window', () => {
            this.openStudioWindow();
            return { ok: true };
        });

        ipcMain.handle('triage:get-init-state', async () => {
            const accounts = await this.resolveAllAccountsWithAuth();
            return {
                accounts,
                config: this.config,
                pricesCount: Object.keys(this.localDb.getPrices() || {}).length
            };
        });

        ipcMain.handle('triage:load-inventory', async (event, { accountIds, force = false } = {}) => {
            return await this.fetchAccountsInventory(accountIds, (prog) => {
                try {
                    if (event.sender && !event.sender.isDestroyed()) {
                        event.sender.send('triage:load-progress', prog);
                    }
                } catch (e) {}
            }, Boolean(force));
        });

        ipcMain.handle('triage:sync-account-tags', async (_e, { accountIds } = {}) => {
            return await this.syncAllAccountsTagsOnly(accountIds || []);
        });

        ipcMain.handle('triage:save-config', async (_e, newConfig) => {
            return this._saveConfig(newConfig);
        });

        ipcMain.handle('triage:ensure-tag', async (_e, { accountId, tagName, tagColor }) => {
            return await this.ensureAccountTag(accountId, tagName, tagColor);
        });

        ipcMain.handle('triage:apply-batch', async (_e, { operationsByAccount }) => {
            // operationsByAccount: { [accountId]: { toAdd: [...], toRemove: [...] } }
            const report = {};
            for (const [accountId, ops] of Object.entries(operationsByAccount || {})) {
                report[accountId] = await this.applyAccountTagsBatch(
                    accountId,
                    ops.toAdd || [],
                    ops.toRemove || []
                );
            }
            return report;
        });

        ipcMain.handle('triage:migrate-account', async (_e, { accountId }) => {
            return await this.migrateLocalToSupabase(accountId);
        });

        ipcMain.handle('triage:purge-orphans', async (_e, { accountUsername, orphanUserCardIds }) => {
            if (!accountUsername) return { ok: false };
            const key = accountUsername.toLowerCase();
            const record = this.localDb.collectionsCache.get(key);
            if (!record || !Array.isArray(record.cards)) return { ok: true, removed: 0 };

            const orphanSet = new Set(orphanUserCardIds.map(String));
            const before = record.cards.length;
            record.cards = record.cards.filter(c => !orphanSet.has(String(c.userCardId || c.id)));
            const safeFilename = accountUsername.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
            this.localDb._atomicWriteJson(path.join(this.localDb.collectionsDir, safeFilename), record);
            return { ok: true, removed: before - record.cards.length };
        });

        ipcMain.handle('triage:fetch-market-price', async (_e, { accountId, cardId, cardTitle }) => {
            return await this.fetchSingleCardMarketPrice(accountId, cardId, cardTitle);
        });

        // ==================== ENDPOINTS MARCHÉ & SNIPER DESK NATIF ====================
        ipcMain.handle('triage:fetch-market-auctions', async (_e, { accountId, page = 1, limit = 50, sort = 'ending_soon', mine = 1, q = '' } = {}) => {
            return await this.fetchMarketplaceAuctions(accountId, { page, limit, sort, mine, q });
        });

        ipcMain.handle('triage:place-market-bid', async (_e, { accountId, auctionId, amount }) => {
            return await this.placeMarketplaceBid(accountId, auctionId, amount);
        });

        ipcMain.handle('triage:create-market-auction', async (_e, { accountId, userCardId, baseAmount, durationHours = 3 }) => {
            return await this.createMarketplaceAuction(accountId, { userCardId, baseAmount, durationHours });
        });

        ipcMain.handle('triage:fetch-card-history', async (_e, { accountId, cardId, limit = 10 }) => {
            return await this.fetchCardSalesHistory(accountId, cardId, limit);
        });
    }

    /**
     * Interroge l'API officielle /api/marketplace avec gestion de session et cookies de compte
     */
    async fetchMarketplaceAuctions(accountId, { page = 1, limit = 50, sort = 'ending_soon', mine = 1, q = '' } = {}) {
        try {
            let cookieHeader = '';
            if (accountId) {
                try {
                    const { accSession } = await this._getAccountAuth(accountId);
                    if (accSession) {
                        const allCookies = await accSession.cookies.get({ domain: 'wiki-masters.com' });
                        cookieHeader = allCookies.map(c => `${c.name}=${c.value}`).join('; ');
                    }
                } catch (_) {}
            }

            const queryParams = new URLSearchParams();
            queryParams.set('page', String(page));
            queryParams.set('limit', String(limit));
            queryParams.set('sort', sort);
            if (mine) queryParams.set('mine', '1');
            if (q) queryParams.set('q', q);

            const url = `https://www.wiki-masters.com/api/marketplace?${queryParams.toString()}`;
            const headers = {
                'Accept': 'application/json',
                'User-Agent': getStealthUserAgent(),
                'Referer': 'https://www.wiki-masters.com/marketplace'
            };
            if (cookieHeader) headers['Cookie'] = cookieHeader;

            const res = await fetch(url, { method: 'GET', headers });
            if (!res.ok) {
                return { ok: false, status: res.status, auctions: [], selling: [], bidding: [], history: [] };
            }
            const data = await res.json();
            return {
                ok: true,
                status: 200,
                auctions: Array.isArray(data.auctions) ? data.auctions : [],
                selling: Array.isArray(data.selling) ? data.selling : [],
                bidding: Array.isArray(data.bidding) ? data.bidding : [],
                history: Array.isArray(data.history) ? data.history : [],
                page: data.page || page,
                limit: data.limit || limit,
                hasMore: Boolean(data.hasMore)
            };
        } catch (err) {
            return { ok: false, error: err.message, auctions: [], selling: [], bidding: [], history: [] };
        }
    }

    /**
     * Envoie une enchère sur une enchère du marché
     */
    async placeMarketplaceBid(accountId, auctionId, amount) {
        try {
            let cookieHeader = '';
            if (accountId) {
                const { accSession } = await this._getAccountAuth(accountId);
                if (accSession) {
                    const allCookies = await accSession.cookies.get({ domain: 'wiki-masters.com' });
                    cookieHeader = allCookies.map(c => `${c.name}=${c.value}`).join('; ');
                }
            }

            const res = await fetch(`https://www.wiki-masters.com/api/marketplace/${encodeURIComponent(auctionId)}/bid`, {
                method: 'POST',
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'User-Agent': getStealthUserAgent(),
                    'Referer': 'https://www.wiki-masters.com/marketplace',
                    'Cookie': cookieHeader
                },
                body: JSON.stringify({ amount: Number(amount) })
            });

            const data = await res.json().catch(() => null);
            return {
                ok: res.ok,
                status: res.status,
                data,
                error: data?.error || (res.ok ? null : `HTTP ${res.status}`)
            };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    }

    /**
     * Crée une vente aux enchères sur le marché
     */
    async createMarketplaceAuction(accountId, { userCardId, baseAmount, durationHours = 3 }) {
        try {
            let cookieHeader = '';
            if (accountId) {
                const { accSession } = await this._getAccountAuth(accountId);
                if (accSession) {
                    const allCookies = await accSession.cookies.get({ domain: 'wiki-masters.com' });
                    cookieHeader = allCookies.map(c => `${c.name}=${c.value}`).join('; ');
                }
            }

            const res = await fetch('https://www.wiki-masters.com/api/marketplace', {
                method: 'POST',
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'User-Agent': getStealthUserAgent(),
                    'Referer': 'https://www.wiki-masters.com/marketplace',
                    'Cookie': cookieHeader
                },
                body: JSON.stringify({
                    user_card_id: userCardId,
                    base_amount: Number(baseAmount),
                    duration_hours: Number(durationHours)
                })
            });

            const data = await res.json().catch(() => null);
            return {
                ok: res.ok,
                status: res.status,
                data,
                error: data?.error || (res.ok ? null : `HTTP ${res.status}`)
            };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    }

    /**
     * Récupère l'historique des ventes conclues (Bypass Pro Supabase TD-04)
     */
    async fetchCardSalesHistory(accountId, cardId, limit = 10) {
        try {
            const res = await this.supabaseGameRequest(
                accountId,
                'GET',
                `/auctions?status=eq.settled_sold&card_id=eq.${encodeURIComponent(cardId)}&order=settled_at.desc&limit=${limit}&select=id,card_id,base_amount,final_price,settled_at,seller_id,winner_id,seller:profiles!seller_id(username,avatar_url),winner:profiles!winner_id(username,avatar_url)`
            );
            return { ok: true, history: Array.isArray(res) ? res : [] };
        } catch (err) {
            return { ok: false, error: err.message, history: [] };
        }
    }
}

module.exports = { TriageBackendManager };