// ============================================================================
// Aether Services : Smart Trade Optimizer (Win-Win Matching & 100-Card Splitter)
// Fichier : src/services/trade-optimizer.js
// ============================================================================

const DEFAULT_RARITY_PRICES = { 'L+': 2500, 'L': 800, 'UR': 250, 'SR': 80, 'R': 25, 'PC': 10, 'C': 5 };

class TradeOptimizer {
    constructor(getPricesFn = () => ({})) {
        this.getPrices = getPricesFn;
    }

    getCardPrice(card) {
        if (typeof card.price === 'number' && card.price > 0) return Math.round(card.price);
        const prices = this.getPrices();
        const title = (card.title || card.card?.title || '').trim();
        const rarity = card.rarity || card.card?.rarity || 'C';
        const entry = prices[card.card_id] ?? prices[title];
        if (typeof entry === 'number' && entry > 0) return Math.round(entry);
        if (entry && typeof entry === 'object') {
            if (typeof entry.median === 'number' && entry.median > 0) return Math.round(entry.median);
            if (typeof entry.average === 'number' && entry.average > 0) return Math.round(entry.average);
            if (typeof entry[rarity] === 'number' && entry[rarity] > 0) return Math.round(entry[rarity]);
            if (entry[rarity] && typeof entry[rarity].average === 'number' && entry[rarity].average > 0) {
                return Math.round(entry[rarity].average);
            }
        }
        return DEFAULT_RARITY_PRICES[rarity] || 5;
    }

    /**
     * Trouve les échanges Win-Win optimaux entre l'inventaire de l'Hôte et celui d'un Ami :
     * - L'Hôte ne donne que ses doublons (copies >= 2, hors favoris) que l'Ami ne possède pas.
     * - L'Ami ne donne que ses doublons que l'Hôte ne possède pas.
     */
    computeWinWinProposal(hostCards = [], partnerCards = [], { maxItemsTotal = 100 } = {}) {
        const extractDuplicatesAndOwned = (cards) => {
            const byCardId = new Map();
            const ownedCardIds = new Set();

            for (const c of cards) {
                const cid = c.card_id || c.card?.id;
                if (!cid) continue;
                ownedCardIds.add(cid);
                if (!byCardId.has(cid)) byCardId.set(cid, []);
                byCardId.get(cid).push(c);
            }

            const surplus = [];
            for (const [cid, copies] of byCardId.entries()) {
                if (copies.length > 1) {
                    const tradeableCopies = copies.slice(1).filter(c => !c.is_favorite);
                    if (tradeableCopies.length > 0) {
                        // On propose 1 exemplaire unique de chaque doublon
                        surplus.push({
                            ...tradeableCopies[0],
                            user_card_id: tradeableCopies[0].user_card_id || tradeableCopies[0].id,
                            card_id: cid,
                            price: this.getCardPrice(tradeableCopies[0])
                        });
                    }
                }
            }
            return { ownedCardIds, surplus };
        };

        const hostData = extractDuplicatesAndOwned(hostCards);
        const partnerData = extractDuplicatesAndOwned(partnerCards);

        const maxPerSide = Math.floor(maxItemsTotal / 2); // Règle 50/50 (max 100 au total)

        const toGive = hostData.surplus
            .filter(c => !partnerData.ownedCardIds.has(c.card_id))
            .sort((a, b) => b.price - a.price)
            .slice(0, maxPerSide);

        const toReceive = partnerData.surplus
            .filter(c => !hostData.ownedCardIds.has(c.card_id))
            .sort((a, b) => b.price - a.price)
            .slice(0, maxPerSide);

        return this.evaluateAndSplitPayloads({
            hostUserId: hostCards[0]?.user_id || 'host',
            partnerUserId: partnerCards[0]?.user_id || 'partner',
            hostCardsToGive: toGive,
            partnerCardsToReceive: toReceive
        });
    }

    /**
     * Calcule la soulte en Wikibidous et découpe automatiquement en lots de 100 cartes max.
     */
    evaluateAndSplitPayloads({ hostUserId, partnerUserId, hostCardsToGive = [], partnerCardsToReceive = [] }) {
        const giveTotalWb = hostCardsToGive.reduce((s, c) => s + this.getCardPrice(c), 0);
        const receiveTotalWb = partnerCardsToReceive.reduce((s, c) => s + this.getCardPrice(c), 0);
        const netDiff = Math.round(receiveTotalWb - giveTotalWb);

        const allItems = [
            ...hostCardsToGive.map(c => ({
                user_card_id: c.user_card_id || c.id,
                card_id: c.card_id || c.card?.id,
                offered_by: hostUserId,
                _price: this.getCardPrice(c)
            })),
            ...partnerCardsToReceive.map(c => ({
                user_card_id: c.user_card_id || c.id,
                card_id: c.card_id || c.card?.id,
                offered_by: partnerUserId,
                _price: this.getCardPrice(c)
            }))
        ];

        const batches = [];
        for (let i = 0; i < allItems.length; i += 100) {
            const slice = allItems.slice(i, i + 100);
            const isFirstBatch = i === 0;

            batches.push({
                recipient_id: partnerUserId,
                items: slice.map(({ user_card_id, card_id, offered_by }) => ({
                    user_card_id,
                    card_id,
                    offered_by
                })),
                initiator_wikibidous: isFirstBatch && netDiff > 0 ? Math.abs(netDiff) : 0,
                recipient_wikibidous: isFirstBatch && netDiff < 0 ? Math.abs(netDiff) : 0
            });
        }

        return {
            giveCount: hostCardsToGive.length,
            receiveCount: partnerCardsToReceive.length,
            giveTotalWb,
            receiveTotalWb,
            netDiff,
            initiator_wikibidous: netDiff > 0 ? Math.abs(netDiff) : 0,
            recipient_wikibidous: netDiff < 0 ? Math.abs(netDiff) : 0,
            batches
        };
    }
}

module.exports = { TradeOptimizer };