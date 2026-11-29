/**
 * app/triage-studio/triage-engine.js
 * Moteur algorithmique de WikiM Triage Studio :
 * 1. NLP & Fréquence lexicale (filtrage strict des stopwords français + ignoredWords)
 * 2. Tri multi-critères (Rareté C < PC < R < SR < SSR, q_score, content_length, atk/def, prix)
 * 3. Résolution Meta-Tags, Smart Routing & Préparation des Smart Trades 50/50
 * 4. File d'attente de prix cadencée (>= 2000ms) avec arrêt d'urgence sur perte de focus (Anti-Ban 429)
 */
(function(global) {
    'use strict';

    const RARITY_RANK = {
        'C': 1,
        'PC': 2,
        'R': 3,
        'SR': 4,
        'SSR': 5,
        'UR': 5,
        'L': 6
    };

    const FRENCH_STOPWORDS = new Set([
        'mais', 'ou', 'et', 'donc', 'or', 'ni', 'car', 'que', 'qu', 'quand', 'comme', 'si', 'lorsque', 'puisque', 'quoique',
        'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'au', 'aux', 'ce', 'cet', 'cette', 'ces', 'mon', 'ton', 'son',
        'ma', 'ta', 'sa', 'mes', 'tes', 'ses', 'notre', 'votre', 'leur', 'nos', 'vos', 'leurs', 'quel', 'quelle', 'quels', 'quelles',
        'dans', 'par', 'pour', 'en', 'vers', 'avec', 'sans', 'sous', 'sur', 'chez', 'entre', 'jusque', 'jusqu', 'contre',
        'depuis', 'pendant', 'avant', 'apres', 'après', 'devant', 'derriere', 'derrière', 'selon', 'malgre', 'malgré', 'parmi',
        'je', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ils', 'elles', 'me', 'te', 'se', 'lui', 'leur', 'eux', 'moi', 'toi',
        'soi', 'qui', 'quoi', 'dont', 'où', 'lequel', 'laquelle', 'lesquels', 'lesquelles', 'celui', 'celle', 'ceux', 'celles',
        'ceci', 'cela', 'ça', 'tout', 'tous', 'toute', 'toutes', 'autre', 'autres', 'meme', 'même', 'memes', 'mêmes',
        'est', 'sont', 'etait', 'était', 'etaient', 'étaient', 'ete', 'été', 'etre', 'être', 'avoir', 'ont', 'avait', 'avaient',
        'fait', 'faire', 'faisant', 'peut', 'peuvent', 'doit', 'situe', 'situé', 'situee', 'située', 'appele', 'appelé',
        'connu', 'connue', 'nee', 'née', 'ne', 'né', 'mort', 'morte', 'ans', 'annee', 'année', 'annees', 'années',
        'plus', 'moins', 'tres', 'très', 'bien', 'mal', 'peu', 'beaucoup', 'aussi', 'ainsi', 'alors', 'encore', 'toujours',
        'jamais', 'souvent', 'parfois', 'fois', 'non', 'oui', 'pas', 'point', 'rien', 'personne', 'aucun', 'aucune', 'nul',
        'chaque', 'plusieurs', 'certains', 'certaines', 'tel', 'telle', 'tels', 'telles', 'comme', 'comment', 'pourquoi',
        'premier', 'premiere', 'première', 'deuxieme', 'deuxième', 'second', 'seconde', 'dernier', 'derniere', 'dernière',
        'grand', 'grande', 'grands', 'grandes', 'petit', 'petite', 'petits', 'petites', 'nouveau', 'nouvelle', 'nouveaux',
        'haut', 'haute', 'bas', 'basse', 'nord', 'sud', 'est', 'ouest', 'centre', 'partie', 'debut', 'début', 'fin',
        'cours', 'lors', 'notamment', 'egalement', 'également', 'cependant', 'toutefois', 'neanmoins', 'néanmoins', 'environ'
    ]);

    /**
     * Normalise un mot et retire les élisions françaises + les mots ignorés personnalisés
     */
    function tokenizeFrenchText(rawText, ignoredSet = null) {
        if (!rawText) return [];
        const cleaned = String(rawText)
            .toLowerCase()
            .replace(/\b(?:l|d|qu|n|s|c|j|m|t)['’]/g, ' ')
            .replace(/[^a-z0-9àâäéèêëîïôöùûüçœæ-]/gi, ' ');

        const rawTokens = cleaned.split(/\s+/);
        const validTokens = [];

        for (const tok of rawTokens) {
            const word = tok.replace(/^-+|-+$/g, '');
            if (word.length < 3) continue;
            if (/^\d+$/.test(word)) continue;
            if (FRENCH_STOPWORDS.has(word)) continue;
            if (ignoredSet && ignoredSet.has(word)) continue;
            validTokens.push(word);
        }
        return validTokens;
    }

    /**
     * Extrait les clusters thématiques dominants en excluant les mots ignorés (ignoredWords)
     */
    function analyzeLexicalOccurrences(cards, topLimit = 45, ignoredWords = []) {
        const wordStats = new Map();
        const ignoredSet = new Set((ignoredWords || []).map(w => String(w).trim().toLowerCase()).filter(Boolean));

        for (const card of cards) {
            const uid = `${card.accountId}_${card.userCardId}`;
            const combinedText = `${card.title || ''} ${card.category || ''} ${card.summary || ''}`;
            const tokens = new Set(tokenizeFrenchText(combinedText, ignoredSet));

            for (const token of tokens) {
                if (!wordStats.has(token)) {
                    wordStats.set(token, { token, count: 0, cardUids: new Set() });
                }
                const entry = wordStats.get(token);
                entry.count++;
                entry.cardUids.add(uid);
            }
        }

        return Array.from(wordStats.values())
            .filter(w => w.count >= 2)
            .sort((a, b) => b.count - a.count || a.token.localeCompare(b.token, 'fr'))
            .slice(0, topLimit);
    }

    /**
     * Vérifie si une carte possède déjà un tag (ou un Meta-Tag / règle de routing) lié à un mot NLP donné
     */
    function cardHasTagLinkedToToken(card, token, config = {}) {
        if (!card || !Array.isArray(card.tags) || card.tags.length === 0) return false;
        const cleanTok = String(token || '').trim().toLowerCase();
        if (!cleanTok) return false;

        const metaTags = config.metaTags || [];
        const routingRules = config.routingRules || [];

        for (const tag of card.tags) {
            const tName = String(tag.name || '').trim().toLowerCase();
            if (!tName) continue;

            // 1. Correspondance directe ou partielle avec le nom du tag (hors tag de tri générique)
            if (tName === cleanTok || (tName.length >= 3 && (tName.includes(cleanTok) || cleanTok.includes(tName)))) {
                return true;
            }

            // 2. Correspondance via un Meta-Tag
            const mt = resolveMetaTagForLocalTag(tName, metaTags);
            if (mt) {
                if (mt.masterName.toLowerCase().includes(cleanTok) || cleanTok.includes(mt.masterName.toLowerCase())) {
                    return true;
                }
                if ((mt.aliases || []).some(a => a.toLowerCase().includes(cleanTok) || cleanTok.includes(a.toLowerCase()))) {
                    return true;
                }
            }

            // 3. Correspondance via une règle de Smart Routing (ex: la carte a déjà "📦 Pour Nono" qui cible ce mot)
            for (const rule of routingRules) {
                if (rule.consolidatedTagName && rule.consolidatedTagName.trim().toLowerCase() === tName) {
                    if ((rule.keywords || []).some(kw => kw.toLowerCase().includes(cleanTok) || cleanTok.includes(kw.toLowerCase()))) {
                        return true;
                    }
                    if ((rule.themes || []).some(th => th.toLowerCase().includes(cleanTok) || cleanTok.includes(th.toLowerCase()))) {
                        return true;
                    }
                }
            }
        }

        return false;
    }

    function getCachedCardPrice(card, pricesMap) {
        if (!card || !pricesMap) return null;
        const rarity = (card.rarity || 'C').toUpperCase();
        const byUuid = pricesMap[card.cardId];
        const byTitle = pricesMap[String(card.title || '').trim()];
        const entry = (byUuid && typeof byUuid === 'object') ? byUuid : ((byTitle && typeof byTitle === 'object') ? byTitle : null);

        if (!entry) return null;
        const val = entry[rarity];
        if (typeof val === 'number') return val;
        if (val && typeof val.average === 'number') return val.average;
        if (val && typeof val.price === 'number') return val.price;
        return null;
    }

    function computeSynergy5xMap(allCards, hubCollections = []) {
        const byCardId = new Map();

        const registerCopy = (cardId, accountName, count = 1) => {
            if (!cardId || !accountName) return;
            if (!byCardId.has(cardId)) {
                byCardId.set(cardId, { totalCopies: 0, byAccount: {} });
            }
            const item = byCardId.get(cardId);
            item.totalCopies += count;
            item.byAccount[accountName] = (item.byAccount[accountName] || 0) + count;
        };

        if (Array.isArray(hubCollections) && hubCollections.length > 0) {
            for (const row of hubCollections) {
                registerCopy(String(row.card_id), row.account_username, Number(row.copies_count || 1));
            }
        } else {
            for (const c of allCards) {
                if (!c.isOrphan) {
                    registerCopy(String(c.cardId), c.accountUsername, 1);
                }
            }
        }

        return byCardId;
    }

    // ============================================================
    // NORMALISATION & RÉSOLUTION HIÉRARCHIQUE DES META-TAGS
    // ============================================================

    /**
     * Normalise tout nœud Meta-Tag (ancien format plat ou nouveau format MetaTagNode)
     */
    function normalizeMetaTagNode(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const name = String(raw.name || raw.masterName || 'Groupe Sans Nom').trim();
        const bindings = (raw.accountTagBindings && typeof raw.accountTagBindings === 'object')
            ? { ...raw.accountTagBindings }
            : {};

        // Récupération de tous les noms de tags liés tous comptes confondus + anciens aliases
        const flatAliases = new Set(Array.isArray(raw.aliases) ? raw.aliases : []);
        flatAliases.add(name);
        for (const tagList of Object.values(bindings)) {
            if (Array.isArray(tagList)) {
                tagList.forEach(t => { if (t) flatAliases.add(String(t).trim()); });
            }
        }

        return {
            id: String(raw.id || ('meta_' + Date.now())),
            name,
            masterName: name, // rétrocompatibilité UI
            color: raw.color || '#6366f1',
            parentId: raw.parentId || null,
            isSuperGroup: Boolean(raw.isSuperGroup),
            priority: Number(raw.priority) || 10, // 20 = Haute (Écrase les autres), 10 = Normale, 0 = Faible
            removeSubCategoryTags: Boolean(raw.removeSubCategoryTags), // Si true, supprime les tags des sous-dossiers enfants pour ne garder que le tag parent
            accountTagBindings: bindings,
            aliases: Array.from(flatAliases),
            canvasPos: (raw.canvasPos && typeof raw.canvasPos.x === 'number' && typeof raw.canvasPos.y === 'number')
                ? { x: Math.round(raw.canvasPos.x), y: Math.round(raw.canvasPos.y) }
                : null,
            isCollapsed: Boolean(raw.isCollapsed),
            globalDistribution: {
                enabled: Boolean(raw.globalDistribution?.enabled),
                tagName: String(raw.globalDistribution?.tagName || name).trim(),
                targetAccountIds: Array.isArray(raw.globalDistribution?.targetAccountIds)
                    ? raw.globalDistribution.targetAccountIds
                    : []
            },
            routingExceptions: {
                enabled: Boolean(raw.routingExceptions?.enabled),
                targetCollectorAccount: String(raw.routingExceptions?.targetCollectorAccount || '').trim(),
                consolidatedTagName: String(
                    raw.routingExceptions?.consolidatedTagName ||
                    (raw.routingExceptions?.targetCollectorAccount ? `📦 Pour ${raw.routingExceptions.targetCollectorAccount}` : '')
                ).trim(),
                subCriteria: Array.isArray(raw.routingExceptions?.subCriteria)
                    ? raw.routingExceptions.subCriteria.map(s => String(s).trim()).filter(Boolean)
                    : [],
                action: raw.routingExceptions?.action === 'ROUTE_TO_COLLECTOR' ? 'ROUTE_TO_COLLECTOR' : 'KEEP_LOCAL'
            }
        };
    }

    /**
     * Construit un Map id -> MetaTagNode normalisé et résout la chaîne d'ancêtres (Enfant -> Parent -> Racine)
     */
    function buildMetaHierarchyMap(metaTags = []) {
        const map = new Map();
        for (const raw of (metaTags || [])) {
            const node = normalizeMetaTagNode(raw);
            if (node) map.set(node.id, node);
        }
        return map;
    }

    function getNodeAncestryChain(nodeId, hierarchyMap) {
        const chain = [];
        const visited = new Set();
        let current = hierarchyMap.get(nodeId);
        while (current && !visited.has(current.id)) {
            visited.add(current.id);
            chain.push(current);
            current = current.parentId ? hierarchyMap.get(current.parentId) : null;
        }
        return chain; // [Enfant, Parent, Super-Groupe Racine]
    }

    /**
     * Résout à quel MetaTagNode appartient un tag local d'un compte donné
     */
    function resolveMetaTagForLocalTag(tagName, metaTags = [], accountId = null) {
        const clean = String(tagName || '').trim().toLowerCase();
        if (!clean) return null;

        const nodes = (metaTags || []).map(normalizeMetaTagNode).filter(Boolean);

        // 1. Priorité aux nœuds enfants (plus spécifiques) ayant un binding explicite sur ce compte
        const sortedNodes = [...nodes].sort((a, b) => (b.parentId ? 1 : 0) - (a.parentId ? 1 : 0));

        for (const node of sortedNodes) {
            if (accountId && Array.isArray(node.accountTagBindings[accountId])) {
                if (node.accountTagBindings[accountId].some(t => String(t).trim().toLowerCase() === clean)) {
                    return node;
                }
            }
            if (node.name.toLowerCase() === clean) return node;
            if ((node.aliases || []).some(a => a.trim().toLowerCase() === clean)) return node;
        }
        return null;
    }

    function hasTriTag(card, targetTriTagNames = ['tri', 'à trier', 'a trier']) {
        const targets = new Set(targetTriTagNames.map(t => t.toLowerCase().trim()));
        return (card.tags || []).some(t => targets.has(String(t.name || '').toLowerCase().trim()));
    }

    function escapeRegexTerm(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /**
     * Évalue un terme textuel selon les règles de WikiM :
     * - Terme commençant par '*' : recherche partielle (Vert - includes)
     * - Terme normal : recherche par mot complet délimité par frontières Unicode (Bleu)
     */
    function matchRuleTerm(text, rawTerm) {
        if (!text || !rawTerm) return false;
        const isPartial = rawTerm.startsWith('*');
        const term = (isPartial ? rawTerm.slice(1) : rawTerm).trim().toLowerCase();
        if (!term) return false;
        const lowerText = String(text).toLowerCase();

        if (isPartial) {
            return lowerText.includes(term);
        } else {
            try {
                const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegexTerm(term)}(?![\\p{L}\\p{N}_])`, 'u');
                return pattern.test(lowerText);
            } catch (e) {
                const fallback = new RegExp(`(?<![a-zA-Z0-9\\u00C0-\\u017F_])${escapeRegexTerm(term)}(?![a-zA-Z0-9\\u00C0-\\u017F_])`, 'i');
                return fallback.test(lowerText);
            }
        }
    }

    /**
     * Évalue un critère (mot complet, mot partiel avec '*' ou référence à un tag existant)
     */
    function matchCardCriterion(card, rawCrit) {
        if (!card || !rawCrit) return false;
        const crit = String(rawCrit).trim();
        if (!crit) return false;

        // 1. Détection étiquette Tag Existant (ex: "tag:Ciné", "[Ciné]" ou "#Ciné")
        let tagNameTarget = null;
        if (crit.toLowerCase().startsWith('tag:')) {
            tagNameTarget = crit.slice(4).trim().toLowerCase();
        } else if (crit.startsWith('[') && crit.endsWith(']')) {
            tagNameTarget = crit.slice(1, -1).trim().toLowerCase();
        } else if (crit.startsWith('#')) {
            tagNameTarget = crit.slice(1).trim().toLowerCase();
        }

        const cardTagNames = (card.tags || []).map(t => String(t.name || '').trim().toLowerCase());
        if (tagNameTarget) {
            return cardTagNames.includes(tagNameTarget);
        }

        // Si le critère correspond directement à un tag possédé par la carte
        if (cardTagNames.includes(crit.toLowerCase())) {
            return true;
        }

        // 2. Évaluation textuelle sur titre, catégorie, résumé
        const hay = `${card.title || ''} ${card.category || ''} ${card.summary || ''}`;
        return matchRuleTerm(hay, crit);
    }

    /**
     * Évalue une carte vis-à-vis d'un MetaTagNode (via ses tags liés ou ses sous-critères lexicaux/tags)
     */
    function doesCardMatchMetaNode(card, node) {
        const cardTagNames = (card.tags || []).map(t => String(t.name || '').trim().toLowerCase());

        // 1. Match par binding de tag du compte
        const accBindings = node.accountTagBindings?.[card.accountId] || [];
        if (accBindings.some(b => cardTagNames.includes(String(b).trim().toLowerCase()))) {
            return `Tag lié "${accBindings[0]}"`;
        }

        // 2. Match par alias du nœud dans les tags de la carte
        if ((node.aliases || []).some(a => cardTagNames.includes(String(a).trim().toLowerCase()))) {
            return `Groupe "${node.name}"`;
        }

        // 3. Match par sous-critères (mots complets, partiels '*' ou tags existants)
        const criteria = node.routingExceptions?.subCriteria || [];
        for (const crit of criteria) {
            if (matchCardCriterion(card, crit)) {
                return `Critère "${crit}" (${node.name})`;
            }
        }

        return null;
    }

    /**
     * Génère le plan Dry-Run de Smart Routing avec Évaluation Hiérarchique Bottom-Up :
     * 1. Évalue d'abord les nœuds enfants (ex: "Militaire" sous "Humain") avant les Super-Groupes parents.
     * 2. Si l'enfant matche et a `routingExceptions.action === 'ROUTE_TO_COLLECTOR'` -> Redirige vers le collectionneur (ex: 📦 Pour Nono).
     * 3. Si l'enfant ou le parent a `action === 'KEEP_LOCAL'` -> Garde localement (et applique son globalDistribution.tagName si activé).
     * 4. Évalue ensuite les règles de routing classiques (`config.routingRules`).
     */
    function generateSmartRoutingPlan(cards, config, removeTriTagOnRoute = true) {
        const hierarchyMap = buildMetaHierarchyMap(config.metaTags || []);
        const allNodes = Array.from(hierarchyMap.values());
        // Tri d'arbitrage :
        // 1. Priorité explicite de l'utilisateur (priority: 20 > 10 > 0)
        // 2. Si même priorité, profondeur d'arbre décroissante (les sous-groupes enfants avant les Super-Groupes)
        allNodes.sort((a, b) => {
            const prioDiff = (Number(b.priority) || 10) - (Number(a.priority) || 10);
            if (prioDiff !== 0) return prioDiff;
            const depthA = getNodeAncestryChain(a.id, hierarchyMap).length;
            const depthB = getNodeAncestryChain(b.id, hierarchyMap).length;
            return depthB - depthA;
        });

        const routingRules = (config.routingRules || []).filter(r => r.enabled !== false);
        const triNames = new Set((config.targetTriTagNames || ['tri']).map(s => s.toLowerCase().trim()));
        const plan = [];

        for (const card of cards) {
            if (card.isOrphan) continue;

            // --- GARDE-FOU UNIVERSEL 1 : Le tag "⭐ Gardé" protège la carte de toute redirection ---
            const hasGardeTag = (card.tags || []).some(t => {
                const norm = String(t.name || '').trim().toLowerCase();
                return norm.includes('⭐') || norm.includes('garde') || norm.includes('gardé') || norm === 'keep';
            });
            if (hasGardeTag) {
                // Carte intouchable : conservée sur son compte propriétaire quoi qu'il arrive
                continue;
            }

            let handledByHierarchy = false;

            // --- ÉTAPE 1 : ÉVALUATION DE L'ARBRE DES META-TAGS (ENFANT -> PARENT) ---
            for (const node of allNodes) {
                const matchLabel = doesCardMatchMetaNode(card, node);
                if (!matchLabel) continue;

                // Remonte la chaîne [Enfant -> Parent -> Super-Groupe] pour trouver la règle active la plus spécifique
                const chain = getNodeAncestryChain(node.id, hierarchyMap);
                const activeExceptionNode = chain.find(n => n.routingExceptions?.enabled);

                if (activeExceptionNode) {
                    const exc = activeExceptionNode.routingExceptions;
                    if (exc.action === 'ROUTE_TO_COLLECTOR' && exc.targetCollectorAccount) {
                        const isCollector = card.accountUsername.trim().toLowerCase() === exc.targetCollectorAccount.toLowerCase();
                        const targetTagName = isCollector
                            ? activeExceptionNode.name
                            : (exc.consolidatedTagName || `📦 Pour ${exc.targetCollectorAccount}`);
                        const targetColor = activeExceptionNode.color || '#f59e0b';

                        const alreadyHas = (card.tags || []).some(t => t.name.trim().toLowerCase() === targetTagName.toLowerCase());
                        const triTagObj = removeTriTagOnRoute
                            ? (card.tags || []).find(t => triNames.has(t.name.trim().toLowerCase()))
                            : null;

                        if (!alreadyHas || triTagObj) {
                            plan.push({
                                id: `${card.accountId}_${card.userCardId}_meta_${activeExceptionNode.id}`,
                                enabled: true,
                                card,
                                collectorUsername: exc.targetCollectorAccount,
                                isCollectorAccount: isCollector,
                                tagToApplyName: alreadyHas ? null : targetTagName,
                                tagToApplyColor: targetColor,
                                tagToRemoveObj: triTagObj || null,
                                matchedReason: `Exception Hiérarchique [${chain.map(c => c.name).reverse().join(' > ')}] : ${matchLabel}`
                            });
                        }

                        // Nettoyage des sous-tags rattachés si le parent actif demande la suppression des sous-catégories
                        if (activeExceptionNode.removeSubCategoryTags) {
                            const subDescendantIds = new Set();
                            for (const n of allNodes) {
                                const ancIds = getNodeAncestryChain(n.id, hierarchyMap).map(a => a.id);
                                if (ancIds.includes(activeExceptionNode.id) && n.id !== activeExceptionNode.id) {
                                    subDescendantIds.add(n.id);
                                }
                            }
                            // Si la carte possède des tags correspondant à ces sous-nœuds, on planifie leur retrait
                            for (const t of (card.tags || [])) {
                                const tNorm = String(t.name || '').trim().toLowerCase();
                                for (const subId of subDescendantIds) {
                                    const subNode = hierarchyMap.get(subId);
                                    if (!subNode) continue;
                                    const subAliases = (subNode.aliases || []).map(a => a.trim().toLowerCase());
                                    const subBound = (subNode.accountTagBindings?.[card.accountId] || []).map(b => b.trim().toLowerCase());
                                    if (subAliases.includes(tNorm) || subBound.includes(tNorm) || subNode.name.trim().toLowerCase() === tNorm) {
                                        plan.push({
                                            id: `${card.accountId}_${card.userCardId}_removesub_${subId}_${t.id || t.name}`,
                                            enabled: true,
                                            card,
                                            collectorUsername: exc.targetCollectorAccount,
                                            isCollectorAccount: isCollector,
                                            tagToApplyName: null,
                                            tagToApplyColor: null,
                                            tagToRemoveObj: t,
                                            matchedReason: `Fusion vers parent [${activeExceptionNode.name}] : retrait du sous-tag "${t.name}"`
                                        });
                                    }
                                }
                            }
                        }

                        handledByHierarchy = true;
                        break;
                    } else if (exc.action === 'KEEP_LOCAL') {
                        // La carte est explicitement conservée localement par ce nœud ou son parent (ex: Humain -> Acteur)
                        if (node.globalDistribution?.enabled && node.globalDistribution.targetAccountIds.includes(card.accountId)) {
                            const distTag = node.globalDistribution.tagName || node.name;
                            const alreadyHas = (card.tags || []).some(t => t.name.trim().toLowerCase() === distTag.toLowerCase());
                            const triTagObj = removeTriTagOnRoute
                                ? (card.tags || []).find(t => triNames.has(t.name.trim().toLowerCase()))
                                : null;
                            if (!alreadyHas || triTagObj) {
                                plan.push({
                                    id: `${card.accountId}_${card.userCardId}_keep_${node.id}`,
                                    enabled: true,
                                    card,
                                    collectorUsername: card.accountUsername,
                                    isCollectorAccount: true,
                                    tagToApplyName: alreadyHas ? null : distTag,
                                    tagToApplyColor: node.color || '#10b981',
                                    tagToRemoveObj: triTagObj || null,
                                    matchedReason: `Conserver Local [${chain.map(c => c.name).reverse().join(' > ')}]`
                                });
                            }

                            // Nettoyage des sous-tags si le nœud conservé localement l'exige
                            if (node.removeSubCategoryTags) {
                                const subDescendantIds = new Set();
                                for (const n of allNodes) {
                                    const ancIds = getNodeAncestryChain(n.id, hierarchyMap).map(a => a.id);
                                    if (ancIds.includes(node.id) && n.id !== node.id) {
                                        subDescendantIds.add(n.id);
                                    }
                                }
                                for (const t of (card.tags || [])) {
                                    const tNorm = String(t.name || '').trim().toLowerCase();
                                    for (const subId of subDescendantIds) {
                                        const subNode = hierarchyMap.get(subId);
                                        if (!subNode) continue;
                                        const subAliases = (subNode.aliases || []).map(a => a.trim().toLowerCase());
                                        const subBound = (subNode.accountTagBindings?.[card.accountId] || []).map(b => b.trim().toLowerCase());
                                        if (subAliases.includes(tNorm) || subBound.includes(tNorm) || subNode.name.trim().toLowerCase() === tNorm) {
                                            plan.push({
                                                id: `${card.accountId}_${card.userCardId}_removesub_${subId}_${t.id || t.name}`,
                                                enabled: true,
                                                card,
                                                collectorUsername: card.accountUsername,
                                                isCollectorAccount: true,
                                                tagToApplyName: null,
                                                tagToApplyColor: null,
                                                tagToRemoveObj: t,
                                                matchedReason: `Fusion vers parent [${node.name}] : retrait du sous-tag "${t.name}"`
                                            });
                                        }
                                    }
                                }
                            }
                        }
                        handledByHierarchy = true;
                        break;
                    }
                }
            }

            if (handledByHierarchy) continue;

            // --- ÉTAPE 2 : RÈGLES DE SMART ROUTING CLASSIQUES ---
            const hay = `${card.title || ''} ${card.category || ''} ${card.summary || ''}`.toLowerCase();
            const cardMetaNames = new Set();
            for (const t of (card.tags || [])) {
                const resolved = resolveMetaTagForLocalTag(t.name, allNodes, card.accountId);
                if (resolved) {
                    getNodeAncestryChain(resolved.id, hierarchyMap).forEach(anc => cardMetaNames.add(anc.name));
                }
            }

            for (const rule of routingRules) {
                let matchedReason = null;
                let matchedTheme = (rule.themes && rule.themes[0]) || rule.consolidatedTagName;

                for (const theme of (rule.themes || [])) {
                    if (cardMetaNames.has(theme)) {
                        matchedReason = `Groupe "${theme}"`;
                        matchedTheme = theme;
                        break;
                    }
                }

                if (!matchedReason && Array.isArray(rule.keywords)) {
                    for (const kw of rule.keywords) {
                        if (!kw || !kw.trim()) continue;
                        if (matchCardCriterion(card, kw)) {
                            matchedReason = `Critère "${kw}"`;
                            break;
                        }
                    }
                }

                if (!matchedReason) continue;

                const isCollectorAccount = card.accountUsername.trim().toLowerCase() === rule.collectorUsername.trim().toLowerCase();
                const targetTagName = isCollectorAccount ? matchedTheme : rule.consolidatedTagName;
                const targetTagColor = rule.consolidatedTagColor || '#f59e0b';

                const alreadyHasTargetTag = (card.tags || []).some(
                    t => t.name.trim().toLowerCase() === targetTagName.trim().toLowerCase()
                );

                const triTagObj = removeTriTagOnRoute
                    ? (card.tags || []).find(t => triNames.has(t.name.trim().toLowerCase()))
                    : null;

                if (!alreadyHasTargetTag || triTagObj) {
                    plan.push({
                        id: `${card.accountId}_${card.userCardId}_${rule.id}`,
                        enabled: true,
                        card,
                        collectorUsername: rule.collectorUsername,
                        isCollectorAccount,
                        tagToApplyName: alreadyHasTargetTag ? null : targetTagName,
                        tagToApplyColor: targetTagColor,
                        tagToRemoveObj: triTagObj || null,
                        matchedReason
                    });
                    break;
                }
            }
        }

        return plan;
    }

    /**
     * Génère les lots d'échanges Smart Trades 50/50 (limite officielle de 50 cartes par trade)
     * pour chaque compte collectionneur configuré.
     * Associe jusqu'à 50 cartes taguées (ex: "📦 Pour Nono") d'un compte secondaire
     * avec un nombre équivalent de cartes "poubelles / doublons C-PC" du compte collectionneur.
     */
    function generateSmartTradeBatches50x50(allCards, config = {}) {
        const MAX_CARDS_PER_TRADE = 50;
        const routingRules = (config.routingRules || []).filter(r => r.enabled !== false);
        const batches = [];

        // Pré-calcul des doublons / cartes fodder (poubelles) par compte collectionneur
        const buildCollectorFodderPool = (collectorUsername) => {
            const collectorCards = allCards.filter(
                c => !c.isOrphan && c.accountUsername.trim().toLowerCase() === collectorUsername.trim().toLowerCase()
            );

            // Compte les exemplaires par cardId sur ce compte collectionneur
            const countByCardId = new Map();
            for (const c of collectorCards) {
                countByCardId.set(c.cardId, (countByCardId.get(c.cardId) || 0) + 1);
            }

            // Priorise les vrais doublons (copies > 1) non-shiny de basse rareté (C, PC), puis les C sans tag
            const candidates = collectorCards.filter(c => !c.is_shiny);
            candidates.sort((a, b) => {
                const aDup = (countByCardId.get(a.cardId) || 1) > 1 ? 0 : 1;
                const bDup = (countByCardId.get(b.cardId) || 1) > 1 ? 0 : 1;
                if (aDup !== bDup) return aDup - bDup;
                const rDiff = (RARITY_RANK[a.rarity] || 1) - (RARITY_RANK[b.rarity] || 1);
                if (rDiff !== 0) return rDiff;
                return (a.tags?.length || 0) - (b.tags?.length || 0);
            });

            return candidates;
        };

        for (const rule of routingRules) {
            const collectorUser = rule.collectorUsername.trim();
            const targetTagLower = (rule.consolidatedTagName || '').trim().toLowerCase();
            if (!collectorUser || !targetTagLower) continue;

            const fodderPool = buildCollectorFodderPool(collectorUser);
            let fodderCursor = 0;

            // Regroupe par compte secondaire émetteur toutes les cartes portant le tag consolidé (ex: "📦 Pour Nono")
            const senderMap = new Map(); // senderUsername -> { accountId, accountUsername, cards: [] }

            for (const card of allCards) {
                if (card.isOrphan) continue;
                if (card.accountUsername.trim().toLowerCase() === collectorUser.toLowerCase()) continue;

                const hasRoutingTag = (card.tags || []).some(
                    t => String(t.name || '').trim().toLowerCase() === targetTagLower
                );
                if (!hasRoutingTag) continue;

                if (!senderMap.has(card.accountUsername)) {
                    senderMap.set(card.accountUsername, {
                        senderAccountId: card.accountId,
                        senderUsername: card.accountUsername,
                        cards: []
                    });
                }
                senderMap.get(card.accountUsername).cards.push(card);
            }

            // Découpage en lots stricts de 50 cartes max
            for (const sender of senderMap.values()) {
                const totalSenderCards = sender.cards.length;
                const totalLots = Math.ceil(totalSenderCards / MAX_CARDS_PER_TRADE);

                for (let i = 0; i < totalSenderCards; i += MAX_CARDS_PER_TRADE) {
                    const offeredChunk = sender.cards.slice(i, i + MAX_CARDS_PER_TRADE);
                    const neededFodderCount = offeredChunk.length;
                    const counterFodderChunk = fodderPool.slice(fodderCursor, fodderCursor + neededFodderCount);
                    fodderCursor += counterFodderCount.length;

                    const lotIndex = Math.floor(i / MAX_CARDS_PER_TRADE) + 1;
                    batches.push({
                        batchId: `trade_${sender.senderUsername}_to_${collectorUser}_lot${lotIndex}`,
                        ruleId: rule.id,
                        consolidatedTagName: rule.consolidatedTagName,
                        consolidatedTagColor: rule.consolidatedTagColor || '#f59e0b',
                        senderAccountId: sender.senderAccountId,
                        senderUsername: sender.senderUsername,
                        receiverUsername: collectorUser,
                        lotNumber: lotIndex,
                        totalLotsForPair: totalLots,
                        offeredCards: offeredChunk,
                        requestedFodderCards: counterFodderChunk,
                        isBalanced50: offeredChunk.length === counterFodderChunk.length,
                        status: 'READY_FOR_EXECUTION'
                    });
                }
            }
        }

        return batches;
    }

    /**
     * Gestionnaire de File d'Attente de Prix avec Garde-Fou Focus / Blur strict (Anti-Ban 429)
     */
    class SafePriceQueueController {
        constructor({ fetchPriceFn, onProgress, onFocusPause, onLog }) {
            this.fetchPriceFn = fetchPriceFn;
            this.onProgress = onProgress;
            this.onFocusPause = onFocusPause;
            this.onLog = onLog;

            this.queue = [];
            this.isRunning = false;
            this.isPausedByFocus = false;
            this.aborted = false;
            this.loadedCount = 0;
            this.totalCount = 0;
            this.minDelayMs = 2200;
            this.jitterMs = 550;

            this._bindWindowGuards();
        }

        _bindWindowGuards() {
            const triggerEmergencyPause = (source) => {
                if (this.isRunning && !this.isPausedByFocus && !this.aborted) {
                    this.isPausedByFocus = true;
                    this.onLog?.(`⚠️ [GARDE-FOU ANTI-BAN] Fenêtre hors focus (${source}) : file de prix mise en pause immédiate.`);
                    this.onFocusPause?.(source);
                }
            };

            window.addEventListener('blur', () => triggerEmergencyPause('window.blur'));
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) triggerEmergencyPause('visibilitychange:hidden');
            });

            if (window.wmTriageAPI && typeof window.wmTriageAPI.onWindowFocusChanged === 'function') {
                window.wmTriageAPI.onWindowFocusChanged(({ focused, reason }) => {
                    if (!focused) triggerEmergencyPause(`electron:${reason}`);
                });
            }
        }

        start(cardsToQuery, pricesMap) {
            if (this.isRunning) return;

            const seenCardIds = new Set();
            this.queue = [];

            for (const c of cardsToQuery) {
                if (!c.cardId || seenCardIds.has(c.cardId)) continue;
                if (getCachedCardPrice(c, pricesMap) === null && pricesMap[c.cardId] !== 'EMPTY') {
                    seenCardIds.add(c.cardId);
                    this.queue.push(c);
                }
            }

            if (this.queue.length === 0) {
                this.onLog?.('ℹ️ Tous les prix des cartes affichées sont déjà présents dans prices.json.');
                return;
            }

            this.isRunning = true;
            this.isPausedByFocus = false;
            this.aborted = false;
            this.loadedCount = 0;
            this.totalCount = this.queue.length;

            this.onLog?.(`💰 Démarrage de la file de prix sécurisée : ${this.totalCount} cartes (cadence >= ${this.minDelayMs}ms).`);
            this._processLoop(pricesMap);
        }

        terminateDefinitely(reason = 'Arrêt de sécurité confirmé') {
            this.aborted = true;
            this.isRunning = false;
            this.isPausedByFocus = false;
            this.queue = [];
            this.onLog?.(`🛑 File de prix coupée définitivement (${reason}). Aucune requête en arrière-plan.`);
            this.onProgress?.({
                running: false,
                paused: false,
                loaded: this.loadedCount,
                total: this.totalCount,
                currentTitle: null
            });
        }

        async _processLoop(pricesMap) {
            while (this.queue.length > 0 && !this.aborted) {
                if (this.isPausedByFocus) {
                    await new Promise(r => setTimeout(r, 250));
                    continue;
                }

                const card = this.queue.shift();
                if (!card) break;

                this.onProgress?.({
                    running: true,
                    paused: false,
                    loaded: this.loadedCount,
                    total: this.totalCount,
                    currentTitle: card.title
                });

                try {
                    const t0 = performance.now();
                    const res = await this.fetchPriceFn(card.accountId, card.cardId, card.title);
                    const elapsed = Math.round(performance.now() - t0);

                    if (res?.rateLimited || res?.status === 429) {
                        this.onLog?.(`🚨 HTTP 429 détecté sur "${card.title}" (${elapsed}ms) -> Coupure immédiate de la file par sécurité !`);
                        this.terminateDefinitely('HTTP 429 reçu');
                        return;
                    }

                    if (res && res.summary) {
                        pricesMap[card.cardId] = res.summary;
                        pricesMap[card.title] = res.summary;
                        this.onLog?.(`✅ Prix chargé : "${card.title}" (${elapsed}ms)`);
                    }
                } catch (err) {
                    this.onLog?.(`⚠️ Erreur prix sur "${card.title}" : ${err.message}`);
                }

                this.loadedCount++;
                this.onProgress?.({
                    running: true,
                    paused: this.isPausedByFocus,
                    loaded: this.loadedCount,
                    total: this.totalCount,
                    currentTitle: card.title
                });

                if (this.queue.length > 0 && !this.aborted) {
                    const waitMs = Math.max(2000, this.minDelayMs + Math.round(Math.random() * this.jitterMs));
                    const step = 100;
                    let waited = 0;
                    while (waited < waitMs && !this.aborted) {
                        if (this.isPausedByFocus) break;
                        await new Promise(r => setTimeout(r, step));
                        waited += step;
                    }
                }
            }

            if (!this.aborted) {
                this.isRunning = false;
                this.onLog?.(`🏁 File de prix terminée (${this.loadedCount}/${this.totalCount} cartes traitées).`);
                this.onProgress?.({
                    running: false,
                    paused: false,
                    loaded: this.loadedCount,
                    total: this.totalCount,
                    currentTitle: null
                });
            }
        }
    }

    /**
     * Génère un plan de tag pour un lot de cartes selon une règle / nœud hiérarchique spécifique
     * @param {Array} cards - Cartes sélectionnées
     * @param {string} nodeId - ID du MetaTagNode sélectionné
     * @param {object} config - Configuration du studio
     * @param {object} options - { removeTri: boolean, forceKeepLocal: boolean }
     */
    function generateBatchTagPlanByRule(cards, nodeId, config, options = {}) {
        const hierarchyMap = buildMetaHierarchyMap(config.metaTags || []);
        const node = hierarchyMap.get(nodeId);
        if (!node) return [];

        const triNames = new Set((config.targetTriTagNames || ['tri', 'à trier', 'a trier']).map(s => s.toLowerCase().trim()));
        const chain = getNodeAncestryChain(node.id, hierarchyMap);
        const activeExceptionNode = chain.find(n => n.routingExceptions?.enabled) || node;
        const exc = activeExceptionNode.routingExceptions || {};

        const plan = [];
        for (const card of cards) {
            if (card.isOrphan) continue;

            const isGarde = (card.tags || []).some(t => {
                const norm = String(t.name || '').trim().toLowerCase();
                return norm === '⭐' || norm.includes('⭐') || norm === 'garde' || norm === 'gardé';
            });

            // Détermination du tag à appliquer selon le compte et le statut
            let targetTagName = node.name;
            let targetColor = node.color || '#6366f1';
            let routingTagToRemove = null;

            // Si la carte est marquée ⭐, elle reste STRICTEMENT sur son compte (KEEP_LOCAL forcé)
            if (isGarde || options.forceKeepLocal || exc.action === 'KEEP_LOCAL') {
                const accBinding = node.accountTagBindings?.[card.accountId]?.[0];
                targetTagName = accBinding || node.name;
                routingTagToRemove = (card.tags || []).find(t => String(t.name || '').startsWith('📦 Pour '));
            } else if (exc.action === 'ROUTE_TO_COLLECTOR' && exc.targetCollectorAccount) {
                const isCollector = String(card.accountUsername || '').trim().toLowerCase() === exc.targetCollectorAccount.toLowerCase();
                if (isCollector) {
                    targetTagName = node.name;
                } else {
                    targetTagName = exc.consolidatedTagName || `📦 Pour ${exc.targetCollectorAccount}`;
                }
            }

            const triTagObj = options.removeTri
                ? (card.tags || []).find(t => triNames.has(String(t.name || '').trim().toLowerCase()))
                : null;

            const alreadyHas = (card.tags || []).some(t => String(t.name || '').trim().toLowerCase() === targetTagName.toLowerCase());

            // Nettoyage éventuel des sous-tags si removeSubCategoryTags est actif
            const subTagsToRemove = [];
            if (activeExceptionNode.removeSubCategoryTags) {
                const subDescendantIds = new Set();
                for (const [nid] of hierarchyMap.entries()) {
                    const ancIds = getNodeAncestryChain(nid, hierarchyMap).map(a => a.id);
                    if (ancIds.includes(activeExceptionNode.id) && nid !== activeExceptionNode.id) {
                        subDescendantIds.add(nid);
                    }
                }
                for (const t of (card.tags || [])) {
                    const tNorm = String(t.name || '').trim().toLowerCase();
                    for (const subId of subDescendantIds) {
                        const subNode = hierarchyMap.get(subId);
                        if (!subNode) continue;
                        const subAliases = (subNode.aliases || []).map(a => a.trim().toLowerCase());
                        const subBound = (subNode.accountTagBindings?.[card.accountId] || []).map(b => b.trim().toLowerCase());
                        if (subAliases.includes(tNorm) || subBound.includes(tNorm) || subNode.name.trim().toLowerCase() === tNorm) {
                            subTagsToRemove.push(t);
                        }
                    }
                }
            }

            if (!alreadyHas || triTagObj || routingTagToRemove || subTagsToRemove.length > 0) {
                plan.push({
                    enabled: true,
                    card,
                    tagToApplyName: alreadyHas ? null : targetTagName,
                    tagToApplyColor: targetColor,
                    tagToRemoveObj: triTagObj || routingTagToRemove || (subTagsToRemove[0] || null),
                    matchedReason: `Règle de lot [${node.name}] (${card.accountUsername})`
                });
            }
        }
        return plan;
    }

    global.WMTriageEngine = {
        RARITY_RANK,
        FRENCH_STOPWORDS,
        tokenizeFrenchText,
        analyzeLexicalOccurrences,
        cardHasTagLinkedToToken,
        getCachedCardPrice,
        computeSynergy5xMap,
        normalizeMetaTagNode,
        buildMetaHierarchyMap,
        getNodeAncestryChain,
        resolveMetaTagForLocalTag,
        hasTriTag,
        matchRuleTerm,
        matchCardCriterion,
        generateSmartRoutingPlan,
        generateBatchTagPlanByRule,
        generateSmartTradeBatches50x50,
        SafePriceQueueController
    };
})(window);