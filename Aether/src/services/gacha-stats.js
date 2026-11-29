// ============================================================================
// Aether Services : Gacha Probability Engine & Collection Completion Calculator
// Fichier : src/services/gacha-stats.js
// ============================================================================

const OFFICIAL_DROP_RATES = {
    'C': 0.62,
    'PC': 0.24,
    'R': 0.09,
    'SR': 0.035,
    'UR': 0.011,
    'L': 0.0035,
    'L+': 0.0005
};

const CARDS_PER_PACK = 5;

class GachaStatsService {
    /**
     * Calcule la probabilité d'obtenir au moins une carte d'une rareté donnée
     * en ouvrant `packCount` paquets, ainsi que l'estimation de complétion.
     */
    computeCompletionAndOdds(ownedCards = [], totalCatalogCounts = {}, availablePacks = 0) {
        const uniqueByRarity = { 'C': new Set(), 'PC': new Set(), 'R': new Set(), 'SR': new Set(), 'UR': new Set(), 'L': new Set(), 'L+': new Set() };
        let duplicateCount = 0;
        const seenCardIds = new Set();

        for (const c of ownedCards) {
            const cid = c.card_id || c.card?.id;
            const rarity = c.rarity || c.card?.rarity || 'C';
            if (!cid) continue;

            if (seenCardIds.has(cid)) {
                duplicateCount++;
            } else {
                seenCardIds.add(cid);
                if (uniqueByRarity[rarity]) uniqueByRarity[rarity].add(cid);
            }
        }

        const totalDraws = availablePacks * CARDS_PER_PACK;
        const rarityBreakdown = {};

        for (const [rarity, rate] of Object.entries(OFFICIAL_DROP_RATES)) {
            const ownedUnique = uniqueByRarity[rarity]?.size || 0;
            const catalogTotal = totalCatalogCounts[rarity] || Math.max(ownedUnique, 50);
            const missing = Math.max(0, catalogTotal - ownedUnique);

            // Probabilité d'en tirer au moins 1 sur les packs disponibles : 1 - (1 - p)^N
            const probAtLeastOne = totalDraws > 0 ? (1 - Math.pow(1 - rate, totalDraws)) : 0;

            // Coupon Collector simplifié pour estimer les paquets requis pour finir la rareté
            let expectedDrawsNeeded = 0;
            for (let k = 1; k <= missing; k++) {
                expectedDrawsNeeded += (catalogTotal / k) / rate;
            }

            rarityBreakdown[rarity] = {
                dropRatePercent: +(rate * 100).toFixed(2),
                ownedUnique,
                catalogTotal,
                completionPercent: catalogTotal > 0 ? Math.round((ownedUnique / catalogTotal) * 1000) / 10 : 0,
                probInAvailablePacks: Math.round(probAtLeastOne * 1000) / 10,
                estimatedPacksToComplete: Math.ceil(expectedDrawsNeeded / CARDS_PER_PACK)
            };
        }

        return {
            totalOwnedInstances: ownedCards.length,
            uniqueCardsCount: seenCardIds.size,
            duplicateCardsCount: duplicateCount,
            availablePacks,
            rarityBreakdown
        };
    }
}

module.exports = { GachaStatsService, OFFICIAL_DROP_RATES };