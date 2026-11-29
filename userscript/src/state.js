// ============================================================
// WikiM - Module: State & Central Reactive Store (SRP: State & Model)
// ============================================================
(function(W, WikiM) {
    'use strict';

    // Expose les APIs GM pour le debug depuis la console
    W.wmGmXhr = (typeof GM_xmlhttpRequest !== 'undefined') ? GM_xmlhttpRequest : null;

    // ============================================================
    // ÉTAT GLOBAL & HISTORIQUE DES VERSIONS
    // ============================================================
    const WM_PATCH_NOTES = [
        {
            version: "2.2.1",
            date: "07/10/2026 - 13:00",
            changes: [
                "Ajout de la possibilité de voir les cartes de notre liste Bulk + Changement de la logique pour le bulk delete -> Bien plus rapide et moins de requêtes. Ajout possibilité chercher cartes sur des alts"
            ]
        },
        {
            version: "2.1.7",
            date: "01/10/2026 - 23:21",
            changes: [
                "Ajout du raccourci 'O' lors de l'ouverture d'un pack (Inverse de 'I', ça retourne en arrière et coche la case bulk)\nFix du bouton espace dans un tirage qui appuyait sur continuer qd on était en plein milieu du pack\nAjout des tags ajoutés automatiquement sur les cartes (ça met du temps à load)"
            ]
        },
        {
            version: "2.1.6",
            date: "30/09/2026 - 12:30",
            changes: [
                "Ajout de groupes de règles et une fonction d'export/import"
            ]
        },
        {
            version: "2.1.5",
            date: "29/09/2026 - 15:30",
            changes: [
                "Fix des routines de trade + Ajout du tag auto lors des tirages + Fix de montant fantôme lors des tirages"
            ]
        },
        {
            version: "2.1.0",
            date: "29/09/2026 - 09:50",
            changes: [
                "Ajout des routines de trade !"
            ]
        },
        {
            version: "2.0.0",
            date: "29/09/2026 - 08:45",
            changes: [
                "Ajout de l'onglet Patch Notes avec historique.",
                "Ajout des MàJ automatique via github",
                "Ajout du changement de pages avec les flèches dans la collection (des fois ça déconne un peu)",
                "Raccourci CTRL+I transformé juste en I"
            ]
        }
    ];

    // ============================================================
    // CENTRAL REACTIVE STORE (Pattern Store Réactif & Découplé)
    // ============================================================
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

        getState() { return this._state; }
        get(key) { return this._state[key]; }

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

    const store = (WikiM.store && WikiM.store.state) ? WikiM.store.state : new WikiMStateStore();
    WikiM.store = WikiM.store || {};
    WikiM.store.state = store;

    // Pont de compatibilité : connecte les propriétés window.wm* au Store pour éliminer les variables résiduelles
    function bindGlobalBridge(propName, stateKey) {
        if (Object.getOwnPropertyDescriptor(W, propName)?.configurable === false) return;
        try {
            Object.defineProperty(W, propName, {
                get() { return store.get(stateKey); },
                set(v) { store.set(stateKey, v); },
                configurable: true,
                enumerable: true
            });
        } catch (e) {
            W[propName] = store.get(stateKey);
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

    W.WM_PATCH_NOTES = WM_PATCH_NOTES;
    WikiM.WM_PATCH_NOTES = WM_PATCH_NOTES;

    // ============================================================
    // VERSIONING DU STOCKAGE LOCAL (T31)
    // ============================================================
    const WM_STORAGE_SCHEMA_VERSION = 2;
    W.WM_STORAGE_SCHEMA_VERSION = WM_STORAGE_SCHEMA_VERSION;
    WikiM.WM_STORAGE_SCHEMA_VERSION = WM_STORAGE_SCHEMA_VERSION;

    function wmInitStorageVersion() {
        const STORAGE_VER_KEY = 'wmStorageVersion';
        const currentVersion = parseInt(localStorage.getItem(STORAGE_VER_KEY), 10);

        if (!currentVersion || isNaN(currentVersion)) {
            localStorage.setItem(STORAGE_VER_KEY, String(WM_STORAGE_SCHEMA_VERSION));
            console.log(`[WM] Schéma de stockage initialisé à la version ${WM_STORAGE_SCHEMA_VERSION}`);
        } else if (currentVersion < WM_STORAGE_SCHEMA_VERSION) {
            console.log(`[WM] Migration du stockage détectée (${currentVersion} -> ${WM_STORAGE_SCHEMA_VERSION})`);
            localStorage.setItem(STORAGE_VER_KEY, String(WM_STORAGE_SCHEMA_VERSION));
        }
    }

    W.wmInitStorageVersion = WikiM.wmInitStorageVersion = wmInitStorageVersion;
})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window, window.WikiM = window.WikiM || {});
