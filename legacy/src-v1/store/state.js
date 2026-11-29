// ============================================================
// WikiM - Store: Reactive Central State (SRP: State & Model)
// ============================================================
(function(W) {
    'use strict';

    class WikiMStateStore {
        constructor() {
            this._state = {
                auth: { apikey: '', token: '' },
                userId: null,
                username: null,
                prices: {},
                priceTimestamps: {},
                inventoryMap: {},
                tags: {},
                fetching: new Set(),
                processedCards: new Set(),
                pendingCardTitle: null,
                isMutating: false,
                tagScanState: {
                    running: false,
                    paused: false,
                    cancelled: false,
                    phase: 'idle',
                    mode: 'full',
                    progress: { current: 0, total: 0, text: '' },
                    preview: null,
                    startedAt: 0
                }
            };
            this._listeners = new Map();
        }

        getState() {
            return this._state;
        }

        get(key) {
            return this._state[key];
        }

        set(key, value) {
            const prev = this._state[key];
            this._state[key] = value;
            this._notify(key, value, prev);
            return value;
        }

        update(key, updaterFn) {
            const prev = this._state[key];
            const updated = updaterFn(prev);
            this._state[key] = updated;
            this._notify(key, updated, prev);
            return updated;
        }

        subscribe(key, listener) {
            if (!this._listeners.has(key)) {
                this._listeners.set(key, new Set());
            }
            this._listeners.get(key).add(listener);
            return () => {
                const set = this._listeners.get(key);
                if (set) set.delete(listener);
            };
        }

        _notify(key, newValue, oldValue) {
            const set = this._listeners.get(key);
            if (set && set.size > 0) {
                for (const fn of set) {
                    try { fn(newValue, oldValue); }
                    catch (err) { console.error(`[WikiMStore] Error in listener for "${key}":`, err); }
                }
            }
        }
    }

    // Instance unique du store
    const store = new WikiMStateStore();

    // Namespace officiel WikiM
    W.WikiM = W.WikiM || {};
    W.WikiM.store = W.WikiM.store || {};
    W.WikiM.store.state = store;

    // Pont de compatibilité transparente avec les anciennes variables globales window.wm*
    function bindGlobalBridge(globalProp, stateKey) {
        if (Object.getOwnPropertyDescriptor(W, globalProp)?.configurable === false) return;
        try {
            Object.defineProperty(W, globalProp, {
                get() { return store.get(stateKey); },
                set(v) { store.set(stateKey, v); },
                configurable: true,
                enumerable: true
            });
        } catch (e) {
            // Si le getter/setter ne peut être défini, initialiser directement
            W[globalProp] = store.get(stateKey);
        }
    }

    bindGlobalBridge('wmAuth', 'auth');
    bindGlobalBridge('wmPrices', 'prices');
    bindGlobalBridge('wmInventoryMap', 'inventoryMap');
    bindGlobalBridge('wmTags', 'tags');
    bindGlobalBridge('wmUserId', 'userId');
    bindGlobalBridge('wmUsername', 'username');
    bindGlobalBridge('wmTagScanState', 'tagScanState');
    bindGlobalBridge('_wmMutating', 'isMutating');
    bindGlobalBridge('wmFetching', 'fetching');
    bindGlobalBridge('wmProcessedCards', 'processedCards');
    bindGlobalBridge('wmPendingCardTitle', 'pendingCardTitle');

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
