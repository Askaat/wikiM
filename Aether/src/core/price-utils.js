// ============================================================================
// Aether Core : Shared Price Constants, Bucket Stats & Market Price Resolver
// Fichier : src/core/price-utils.js
// ============================================================================

'use strict';

const RARITY_ORDER = ['L+', 'L', 'UR', 'SR', 'R', 'PC', 'C'];

const DEFAULT_RARITY_PRICES = {
    'L+': 2500,
    'L': 800,
    'UR': 250,
    'SR': 80,
    'R': 25,
    'PC': 10,
    'C': 5
};

function computePriceStatsFromBucket(bucket) {
    const weekly = Array.isArray(bucket?.weekly) ? bucket.weekly : [];
    const monthly = Array.isArray(bucket?.monthly) ? bucket.monthly : [];

    const latestWeekly = weekly.length > 0 ? weekly[weekly.length - 1] : null;
    const latestMonthly = monthly.length > 0 ? monthly[monthly.length - 1] : null;
    const recentWeeks = weekly.slice(-4);

    const avgPrice = Math.round(Number(latestWeekly?.avg ?? latestMonthly?.avg ?? 0));
    const validMins = recentWeeks.map(w => Number(w.min || 0)).filter(n => n > 0);
    const minPrice = validMins.length > 0 ? Math.min(...validMins) : Number(latestMonthly?.min || 0);
    const maxPrice = recentWeeks.length > 0
        ? Math.max(...recentWeeks.map(w => Number(w.max || 0)), 0)
        : Number(latestMonthly?.max || 0);
    const volume30d = recentWeeks.length > 0
        ? recentWeeks.reduce((s, w) => s + Number(w.count || 0), 0)
        : Number(latestMonthly?.count || 0);
    const totalVolume = monthly.reduce((s, m) => s + Number(m.count || 0), 0);

    return { avgPrice, minPrice, maxPrice, volume30d, totalVolume, weekly, monthly };
}

function resolveCardPrice(card, prices = {}, { fallbackToDefault = true } = {}) {
    if (!card) return fallbackToDefault ? DEFAULT_RARITY_PRICES.C : 0;
    const rarity = String(card.rarity || card.card?.rarity || 'C').trim().toUpperCase() || 'C';

    if (card.price_source === 'market' && typeof card.price === 'number' && !Number.isNaN(card.price) && card.price > 0) {
        return Math.round(card.price);
    }

    const cardId = String(card.card_id || card.cardId || card.card?.id || '').trim();
    const title = String(card.title || card.wikipedia_title || card.card?.title || card.card?.wikipedia_title || '').trim();

    if (prices && typeof prices === 'object') {
        if (cardId) {
            const compositeVal = Number(prices[`${cardId}::${rarity}`] || 0);
            if (compositeVal > 0) return Math.round(compositeVal);
        }

        const entry = (cardId && prices[cardId] !== undefined ? prices[cardId] : null) ?? (title ? prices[title] : null);
        if (typeof entry === 'number' && entry > 0) {
            return Math.round(entry);
        }
        if (entry && typeof entry === 'object' && entry !== 'LOADING' && entry !== 'ERROR' && entry !== 'EMPTY') {
            const byRarity = entry[rarity];
            if (typeof byRarity === 'number' && byRarity > 0) return Math.round(byRarity);
            if (byRarity && typeof byRarity === 'object') {
                const rAvg = Number(byRarity.average ?? byRarity.avg ?? byRarity.median ?? 0);
                if (rAvg > 0) return Math.round(rAvg);
            }
            const direct = Number(entry.median ?? entry.average ?? entry.avg ?? 0);
            if (direct > 0) return Math.round(direct);
        }
    }

    if (typeof card.price === 'number' && !Number.isNaN(card.price) && card.price > 0) {
        return Math.round(card.price);
    }
    return fallbackToDefault ? (DEFAULT_RARITY_PRICES[rarity] || 5) : 0;
}

module.exports = {
    RARITY_ORDER,
    DEFAULT_RARITY_PRICES,
    computePriceStatsFromBucket,
    resolveCardPrice
};
