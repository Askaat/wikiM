// ============================================================
// WikiM - Services: Gacha Analytics & Drop Rates (SRP: Analytics & Probabilities)
// ============================================================
(function(W) {
    'use strict';

    const STORAGE_KEY_GACHA_HISTORY = 'wmGachaPullHistory';

    // Probabilités théoriques officielles et valeurs de recyclage de référence
    const THEORETICAL_RATES = {
        'C':   { rate: 0.585,  name: 'Commune',         scrapWb: 1   },
        'PC':  { rate: 0.245,  name: 'Peu Commune',     scrapWb: 2   },
        'R':   { rate: 0.115,  name: 'Rare',            scrapWb: 5   },
        'SR':  { rate: 0.038,  name: 'Super Rare',      scrapWb: 15  },
        'UR':  { rate: 0.0135, name: 'Ultra Rare',      scrapWb: 50  },
        'L':   { rate: 0.0030, name: 'Légendaire',      scrapWb: 200 },
        'L+':  { rate: 0.0005, name: 'Légendaire+',     scrapWb: 500 }
    };

    const THEORETICAL_SHINY_RATE = 0.01; // 1% (1 sur 100 cartes)

    class GachaAnalyticsTracker {
        constructor() {
            this.history = [];
            this._loadHistory();
        }

        _loadHistory() {
            try {
                const raw = localStorage.getItem(STORAGE_KEY_GACHA_HISTORY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) this.history = parsed;
                }
            } catch (e) {
                this.history = [];
            }
        }

        _saveHistory() {
            try {
                // Conserver au maximum les 1 000 derniers paquets pour ne pas saturer le stockage
                if (this.history.length > 1000) {
                    this.history = this.history.slice(-1000);
                }
                localStorage.setItem(STORAGE_KEY_GACHA_HISTORY, JSON.stringify(this.history));
            } catch (e) {}
        }

        /**
         * Enregistre un tirage de paquet complet.
         */
        recordPackPull(packCards = [], metadata = {}) {
            if (!Array.isArray(packCards) || packCards.length === 0) return null;

            const packEntry = {
                id: 'pack_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                timestamp: Date.now(),
                accountId: metadata.accountId || 'default',
                accountUsername: metadata.accountUsername || '',
                cardsCount: packCards.length,
                cards: packCards.map(c => {
                    const inner = c.card || c;
                    return {
                        id: c.userCardId || c.user_card_id || c.id,
                        card_id: c.card_id || inner.id,
                        title: inner.title || c.title || '',
                        rarity: (inner.rarity || c.rarity || 'C').toUpperCase(),
                        is_shiny: Boolean(c.is_shiny || inner.is_shiny),
                        is_duplicate: Boolean(c.isDuplicate || c.is_duplicate || (c.ownedBefore && c.ownedBefore > 0)),
                        price: Number(c.price || inner.price || 0)
                    };
                })
            };

            this.history.push(packEntry);
            this._saveHistory();
            return packEntry;
        }

        /**
         * Enregistre un lot entier de paquets (session de bulk).
         */
        recordBulkSession(cardsPulled = [], metadata = {}) {
            if (!Array.isArray(cardsPulled) || cardsPulled.length === 0) return;

            // Découper en paquets de 5 cartes
            const PACK_SIZE = 5;
            for (let i = 0; i < cardsPulled.length; i += PACK_SIZE) {
                const chunk = cardsPulled.slice(i, i + PACK_SIZE);
                this.recordPackPull(chunk, metadata);
            }
        }

        /**
         * Calcule les taux de drop réels constatés par rareté vs théoriques.
         */
        computeDropRateStats(filterAccountId = null) {
            const packs = filterAccountId
                ? this.history.filter(p => p.accountId === filterAccountId)
                : this.history;

            let totalCards = 0;
            let totalShinies = 0;
            const countsByRarity = { 'L+': 0, 'L': 0, 'UR': 0, 'SR': 0, 'R': 0, 'PC': 0, 'C': 0 };

            for (const pack of packs) {
                for (const c of pack.cards) {
                    totalCards++;
                    const r = countsByRarity[c.rarity] !== undefined ? c.rarity : 'C';
                    countsByRarity[r]++;
                    if (c.is_shiny) totalShinies++;
                }
            }

            const rarityStats = {};
            for (const [rarity, theo] of Object.entries(THEORETICAL_RATES)) {
                const count = countsByRarity[rarity] || 0;
                const empiricalRate = totalCards > 0 ? (count / totalCards) : 0;
                const theoRate = theo.rate;
                const diffPct = empiricalRate - theoRate;

                rarityStats[rarity] = {
                    name: theo.name,
                    count,
                    empiricalRatePct: Number((empiricalRate * 100).toFixed(2)),
                    theoreticalRatePct: Number((theoRate * 100).toFixed(2)),
                    diffPct: Number((diffPct * 100).toFixed(2)),
                    status: diffPct >= 0 ? 'lucky' : 'unlucky'
                };
            }

            const empiricalShinyRate = totalCards > 0 ? (totalShinies / totalCards) : 0;
            const shinyStats = {
                count: totalShinies,
                empiricalRatePct: Number((empiricalShinyRate * 100).toFixed(2)),
                theoreticalRatePct: Number((THEORETICAL_SHINY_RATE * 100).toFixed(2)),
                oneInX: empiricalShinyRate > 0 ? Math.round(1 / empiricalShinyRate) : 0,
                diffPct: Number(((empiricalShinyRate - THEORETICAL_SHINY_RATE) * 100).toFixed(2))
            };

            return {
                totalPacks: packs.length,
                totalCards,
                rarityStats,
                shinyStats
            };
        }

        /**
         * Rendement moyen en Wikibidous généré par paquet ouvert (recyclage / défausse).
         */
        computeRecycleYield(filterAccountId = null) {
            const packs = filterAccountId
                ? this.history.filter(p => p.accountId === filterAccountId)
                : this.history;

            if (packs.length === 0) {
                return {
                    totalPacks: 0,
                    totalWbGenerated: 0,
                    avgWbPerPack: 0,
                    duplicateRatePct: 0
                };
            }

            let totalWb = 0;
            let totalCards = 0;
            let totalDuplicates = 0;

            for (const pack of packs) {
                for (const c of pack.cards) {
                    totalCards++;
                    const baseScrap = THEORETICAL_RATES[c.rarity]?.scrapWb || 1;
                    const value = (c.price && c.price > baseScrap) ? c.price : baseScrap;

                    if (c.is_duplicate) {
                        totalDuplicates++;
                        totalWb += value;
                    } else {
                        // Valeur intrinsèque théorique si recyclée
                        totalWb += baseScrap;
                    }
                }
            }

            const avgWbPerPack = Number((totalWb / packs.length).toFixed(1));
            const duplicateRatePct = totalCards > 0 ? Number(((totalDuplicates / totalCards) * 100).toFixed(1)) : 0;

            return {
                totalPacks: packs.length,
                totalCards,
                totalDuplicates,
                totalWbGenerated: Math.round(totalWb),
                avgWbPerPack,
                duplicateRatePct
            };
        }

        /**
         * Estimation Coupon Collector : Nombre de paquets requis pour compléter 100% de la collection.
         * Formule : E[Packs] = N * ln(N / (N - K)) / CardsPerPack
         */
        estimatePacksToComplete(ownedUniqueCount, totalSetSize = 2000, cardsPerPack = 5) {
            const N = Math.max(1, totalSetSize);
            const K = Math.min(N - 1, Math.max(0, ownedUniqueCount));
            const remaining = N - K;

            if (remaining <= 0) {
                return {
                    owned: N,
                    totalSetSize: N,
                    remaining: 0,
                    completionPct: 100,
                    estimatedPacksRemaining: 0,
                    confidenceInterval: { min: 0, max: 0 }
                };
            }

            // Somme harmonique approximée N * ln(N / remaining)
            const harmonicRemainder = N * Math.log(N / remaining);
            const expectedCardsToDraw = harmonicRemainder;
            const expectedPacks = Math.ceil(expectedCardsToDraw / cardsPerPack);

            // Intervalle de confiance statistique à 80%
            const varianceEstimate = (Math.PI * Math.PI / 6) * (N * N) / (cardsPerPack * cardsPerPack);
            const stdDev = Math.sqrt(Math.max(0, varianceEstimate)) * 0.15;

            return {
                owned: K,
                totalSetSize: N,
                remaining,
                completionPct: Number(((K / N) * 100).toFixed(1)),
                estimatedPacksRemaining: expectedPacks,
                confidenceInterval: {
                    min: Math.max(remaining, Math.round(expectedPacks - stdDev)),
                    max: Math.round(expectedPacks + stdDev * 1.5)
                }
            };
        }

        clearHistory() {
            this.history = [];
            localStorage.removeItem(STORAGE_KEY_GACHA_HISTORY);
        }
    }

    const gachaAnalytics = new GachaAnalyticsTracker();

    W.WikiM = W.WikiM || {};
    W.WikiM.services = W.WikiM.services || {};
    W.WikiM.services.gachaAnalytics = gachaAnalytics;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { GachaAnalyticsTracker };
    }

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : (typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {})));
