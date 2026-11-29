// ============================================================
// WikiM - Store: Inventory & Duplicate Aggregator (SRP: Inventory Model)
// ============================================================
(function(W) {
    'use strict';

    class WikiMInventoryStore {
        constructor() {
            this._inventory = [];
            this._titleCounts = new Map();
            this._crossAccountDuplicates = new Map();
        }

        setInventory(cards = [], accountsData = null) {
            this._inventory = Array.isArray(cards) ? cards : [];
            this._recomputeTitleCounts();
            if (accountsData) {
                this._recomputeCrossAccountDuplicates(accountsData);
            }
            if (W.WikiM?.store?.state) {
                W.WikiM.store.state.set('inventoryMap', this.getInventoryMap());
            }
        }

        _recomputeTitleCounts() {
            this._titleCounts.clear();
            for (const card of this._inventory) {
                if (card && card.title) {
                    const count = this._titleCounts.get(card.title) || 0;
                    this._titleCounts.set(card.title, count + 1);
                }
            }
        }

        _recomputeCrossAccountDuplicates(accountsData) {
            this._crossAccountDuplicates.clear();
            if (!accountsData || typeof accountsData !== 'object') return;

            for (const [accountId, accData] of Object.entries(accountsData)) {
                const cards = accData?.cards || [];
                const distinctTitles = new Set();
                for (const c of cards) {
                    if (c && c.title && !c.isOrphan) distinctTitles.add(c.title);
                }
                for (const title of distinctTitles) {
                    const set = this._crossAccountDuplicates.get(title) || new Set();
                    set.add(accountId);
                    this._crossAccountDuplicates.set(title, set);
                }
            }
        }

        getInventory() {
            return this._inventory;
        }

        getTitleCount(title) {
            return this._titleCounts.get(title) || 0;
        }

        isCrossDuplicate(title) {
            const accSet = this._crossAccountDuplicates.get(title);
            return !!(accSet && accSet.size > 1);
        }

        getInventoryMap() {
            const map = {};
            for (const card of this._inventory) {
                if (card && card.title) {
                    map[card.title] = (map[card.title] || 0) + 1;
                }
            }
            return map;
        }

        filterCards(criteria = {}) {
            const { rarity, tag, mode, searchQuery } = criteria;
            const q = (searchQuery || '').trim().toLowerCase();

            return this._inventory.filter(card => {
                if (!card) return false;

                // Filtre rareté
                if (rarity && rarity !== 'ALL' && card.rarity !== rarity) return false;

                // Filtre tag
                if (tag && tag !== 'ALL') {
                    const hasTag = (card.tags || []).some(t => {
                        const name = typeof t === 'string' ? t : t?.name;
                        return name === tag;
                    });
                    if (!hasTag) return false;
                }

                // Filtre mode
                if (mode === 'duplicates') {
                    if (this.getTitleCount(card.title) <= 1 && (card.count || 1) <= 1) return false;
                } else if (mode === 'cross_duplicates') {
                    if (!this.isCrossDuplicate(card.title)) return false;
                } else if (mode === 'single') {
                    if (this.getTitleCount(card.title) > 1 || (card.count || 1) > 1) return false;
                } else if (mode === 'shiny') {
                    if (!card.is_shiny && !card.shiny) return false;
                } else if (mode === 'untagged') {
                    if (card.tags && card.tags.length > 0) return false;
                }

                // Filtre recherche
                if (q) {
                    const titleMatch = (card.title || '').toLowerCase().includes(q);
                    const descMatch = (card.category || card.summary || card.description || '').toLowerCase().includes(q);
                    const tagMatch = (card.tags || []).some(t => {
                        const name = typeof t === 'string' ? t : t?.name;
                        return name && name.toLowerCase().includes(q);
                    });
                    if (!titleMatch && !descMatch && !tagMatch) return false;
                }

                return true;
            });
        }
    }

    const inventoryStore = new WikiMInventoryStore();

    W.WikiM = W.WikiM || {};
    W.WikiM.store = W.WikiM.store || {};
    W.WikiM.store.inventory = inventoryStore;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
