// ============================================================
// WikiM - Services: Smart Trade Optimizer (SRP: Win-Win & Wikibidous Balancing)
// ============================================================
(function(W) {
    'use strict';

    const RARITY_ORDER = ['L+', 'L', 'UR', 'SR', 'R', 'PC', 'C'];
    const MAX_CARDS_PER_SIDE = 50;
    const MAX_TOTAL_CARDS = 100;

    class SmartTradeOptimizer {
        /**
         * Analyse bilatérale entre deux inventaires.
         * Repère :
         * 1. Les doublons chez A que B ne possède PAS (A -> B)
         * 2. Les doublons chez B que A ne possède PAS (B -> A)
         */
        detectWinWinCandidates(cardsA = [], cardsB = [], options = {}) {
            const minCopiesForDuplicate = options.minCopiesForDuplicate ?? 2;

            // 1. Indexer les cartes de A par titre
            const mapA = new Map();
            for (const c of cardsA) {
                if (!c || !c.title || c.isOrphan) continue;
                const list = mapA.get(c.title) || [];
                list.push(c);
                mapA.set(c.title, list);
            }

            // 2. Indexer les cartes de B par titre
            const mapB = new Map();
            for (const c of cardsB) {
                if (!c || !c.title || c.isOrphan) continue;
                const list = mapB.get(c.title) || [];
                list.push(c);
                mapB.set(c.title, list);
            }

            // 3. Doublons chez A absents chez B (A donne à B)
            const candidatesAtoB = [];
            for (const [title, listA] of mapA.entries()) {
                const countB = mapB.has(title) ? mapB.get(title).length : 0;
                if (countB === 0 && listA.length >= minCopiesForDuplicate) {
                    // Prendre les exemplaires excédentaires (garder au moins 1 copie pour A)
                    const surplus = listA.slice(1);
                    candidatesAtoB.push(...surplus);
                }
            }

            // 4. Doublons chez B absents chez A (B donne à A)
            const candidatesBtoA = [];
            for (const [title, listB] of mapB.entries()) {
                const countA = mapA.has(title) ? mapA.get(title).length : 0;
                if (countA === 0 && listB.length >= minCopiesForDuplicate) {
                    // Prendre les exemplaires excédentaires (garder au moins 1 copie pour B)
                    const surplus = listB.slice(1);
                    candidatesBtoA.push(...surplus);
                }
            }

            return {
                candidatesAtoB,
                candidatesBtoA,
                countAtoB: candidatesAtoB.length,
                countBtoA: candidatesBtoA.length
            };
        }

        /**
         * Apparie les cartes bilatérales pour créer une proposition Win-Win équilibrée.
         * Priorité : raretés équivalentes (UR avec UR, R avec R, etc.) puis shiny avec shiny.
         */
        pairWinWinTrades(candidatesAtoB = [], candidatesBtoA = [], options = {}) {
            const maxPerSide = Math.min(options.maxPerSide || MAX_CARDS_PER_SIDE, 50);

            // Regrouper par rareté
            const groupByRarity = (cards) => {
                const groups = {};
                for (const r of RARITY_ORDER) groups[r] = [];
                for (const c of cards) {
                    const r = c.rarity || 'C';
                    if (!groups[r]) groups[r] = [];
                    groups[r].push(c);
                }
                return groups;
            };

            const groupsA = groupByRarity(candidatesAtoB);
            const groupsB = groupByRarity(candidatesBtoA);

            const selectedA = [];
            const selectedB = [];

            // Passe 1 : Appariement 1:1 à rareté identique
            for (const r of RARITY_ORDER) {
                const poolA = groupsA[r];
                const poolB = groupsB[r];

                while (poolA.length > 0 && poolB.length > 0 && selectedA.length < maxPerSide && selectedB.length < maxPerSide) {
                    selectedA.push(poolA.shift());
                    selectedB.push(poolB.shift());
                }
            }

            // Passe 2 : Si désiré, compléter les emplacements restants (jusqu'à maxPerSide)
            if (options.fillRemaining !== false) {
                for (const r of RARITY_ORDER) {
                    while (groupsA[r].length > 0 && selectedA.length < maxPerSide) {
                        selectedA.push(groupsA[r].shift());
                    }
                    while (groupsB[r].length > 0 && selectedB.length < maxPerSide) {
                        selectedB.push(groupsB[r].shift());
                    }
                }
            }

            return {
                offered: selectedA,
                requested: selectedB,
                totalCards: selectedA.length + selectedB.length
            };
        }

        /**
         * Calcule la compensation monétaire en Wikibidous selon les cotes de marché.
         */
        calculateWikibidousBalance(offeredCards = [], requestedCards = [], prices = {}) {
            const getPrice = (c) => {
                if (c.price !== undefined && c.price !== null) return Number(c.price);
                const title = c.title ? String(c.title).trim() : '';
                const pObj = prices[title] || prices[c.card_id];
                if (pObj && typeof pObj === 'object') {
                    return pObj[c.rarity] || pObj.standard || 5;
                }
                if (typeof pObj === 'number') return pObj;
                return 5; // valeur plancher par défaut
            };

            const valMe = offeredCards.reduce((sum, c) => sum + getPrice(c), 0);
            const valThem = requestedCards.reduce((sum, c) => sum + getPrice(c), 0);
            const delta = Math.round(valThem - valMe);

            let initiatorWikibidous = 0;
            let recipientWikibidous = 0;

            if (delta > 0) {
                // Je demande plus de valeur que je n'en donne -> Je compense en Wikibidous
                initiatorWikibidous = delta;
                recipientWikibidous = 0;
            } else if (delta < 0) {
                // Je donne plus de valeur que je n'en reçois -> Mon partenaire compense
                initiatorWikibidous = 0;
                recipientWikibidous = Math.abs(delta);
            }

            return {
                valMe: Math.round(valMe),
                valThem: Math.round(valThem),
                delta,
                isBalanced: delta === 0,
                initiatorWikibidous,
                recipientWikibidous
            };
        }

        /**
         * Construit le payload exact conforme à l'API POST /api/trades.
         */
        formatTradePayload(recipientId, offeredCards = [], requestedCards = [], initiatorUserId = '', options = {}) {
            if (!recipientId) throw new Error('recipientId requis pour formater un échange');

            const prices = options.prices || {};
            const balance = this.calculateWikibidousBalance(offeredCards, requestedCards, prices);

            const items = [
                ...offeredCards.map(c => ({
                    user_card_id: c.user_card_id || c.userCardId || c.id,
                    card_id: c.card_id || c.cardId,
                    offered_by: c.user_id || initiatorUserId
                })),
                ...requestedCards.map(c => ({
                    user_card_id: c.user_card_id || c.userCardId || c.id,
                    card_id: c.card_id || c.cardId,
                    offered_by: c.user_id || recipientId
                }))
            ];

            const useAutoBalance = options.autoBalanceWikibidous !== false;

            return {
                recipient_id: recipientId,
                items,
                initiator_wikibidous: useAutoBalance ? balance.initiatorWikibidous : 0,
                recipient_wikibidous: useAutoBalance ? balance.recipientWikibidous : 0,
                _meta: {
                    offeredCount: offeredCards.length,
                    requestedCount: requestedCards.length,
                    valOffered: balance.valMe,
                    valRequested: balance.valThem,
                    delta: balance.delta
                }
            };
        }
    }

    const tradeOptimizer = new SmartTradeOptimizer();

    W.WikiM = W.WikiM || {};
    W.WikiM.services = W.WikiM.services || {};
    W.WikiM.services.tradeOptimizer = tradeOptimizer;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
