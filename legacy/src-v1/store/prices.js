// ============================================================
// WikiM - Store: Prices Cache & Expiration (SRP: Market Quotes)
// ============================================================
(function(W) {
    'use strict';

    const WM_PRICE_DATA_KEY = 'wmPriceData';
    const WM_PRICE_TS_KEY = 'wmPriceTs';
    const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h

    class WikiMPricesStore {
        constructor() {
            this._prices = {};
            this._timestamps = {};
            this._loadFromStorage();
        }

        _loadFromStorage() {
            try {
                const dataRaw = localStorage.getItem(WM_PRICE_DATA_KEY);
                const tsRaw = localStorage.getItem(WM_PRICE_TS_KEY);
                this._prices = dataRaw ? JSON.parse(dataRaw) : {};
                this._timestamps = tsRaw ? JSON.parse(tsRaw) : {};
            } catch (e) {
                this._prices = {};
                this._timestamps = {};
            }
        }

        _saveToStorage() {
            try {
                localStorage.setItem(WM_PRICE_DATA_KEY, JSON.stringify(this._prices));
                localStorage.setItem(WM_PRICE_TS_KEY, JSON.stringify(this._timestamps));
            } catch (e) {}
        }

        getPrice(cardTitle, rarity = null) {
            if (!cardTitle) return null;
            const quote = this._prices[cardTitle];
            if (!quote || quote === 'EMPTY' || quote === 'ERROR') return null;
            if (rarity && typeof quote === 'object') {
                return quote[rarity] ?? null;
            }
            return quote;
        }

        setPrice(cardTitle, quoteSummary) {
            if (!cardTitle) return;
            this._prices[cardTitle] = quoteSummary;
            this._timestamps[cardTitle] = Date.now();
            this._saveToStorage();

            // Mettre à jour le store réactif global
            if (W.WikiM?.store?.state) {
                W.WikiM.store.state.set('prices', { ...this._prices });
            }
        }

        isExpired(cardTitle, maxAgeMs = DEFAULT_CACHE_TTL_MS) {
            const ts = this._timestamps[cardTitle];
            if (!ts) return true;
            return (Date.now() - ts) > maxAgeMs;
        }

        getAllPrices() {
            return { ...this._prices };
        }

        clear() {
            this._prices = {};
            this._timestamps = {};
            localStorage.removeItem(WM_PRICE_DATA_KEY);
            localStorage.removeItem(WM_PRICE_TS_KEY);
            if (W.WikiM?.store?.state) {
                W.WikiM.store.state.set('prices', {});
            }
        }
    }

    const pricesStore = new WikiMPricesStore();

    W.WikiM = W.WikiM || {};
    W.WikiM.store = W.WikiM.store || {};
    W.WikiM.store.prices = pricesStore;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
