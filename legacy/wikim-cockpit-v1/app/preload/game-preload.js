/**
 * DESKTOP/app/preload/game-preload.js
 * Pont IPC + Synchronisation bidirectionnelle entre IndexedDB (src/db.js) et le disque dur du PC.
 */
const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('__WIKIM_ELECTRON__', {
    getBootstrapBundle: () => ipcRenderer.invoke('game:get-bootstrap-bundle'),
    gmXmlHttpRequest: (opts) => ipcRenderer.invoke('game:gm-xhr', opts),
    logToCockpit: (message, level = 'info') => ipcRenderer.send('game:log-to-cockpit', { message, level }),
    reportState: (stateObj) => ipcRenderer.send('game:state-report', stateObj),
    sharePrice: (pricePayload) => ipcRenderer.send('game:share-price', pricePayload),
    syncCollectionToDisk: (cards) => ipcRenderer.send('game:sync-collection-to-disk', { cards }),
    
    syncAllAccountsTags: (accountIds = []) => ipcRenderer.invoke('triage:sync-account-tags', { accountIds }),
    ensureAccountTag: (accountId, tagName, tagColor) => ipcRenderer.invoke('triage:ensure-tag', { accountId, tagName, tagColor }),
    applyMultiAccountTagsBatch: (operationsByAccount) => ipcRenderer.invoke('triage:apply-batch', { operationsByAccount }),
    loadMultiAccountsInventory: (accountIds = []) => ipcRenderer.invoke('triage:load-inventory', { accountIds }),
    
    sendHeadlessBulkResult: (resultPayload) => ipcRenderer.send('game:headless-bulk-result', resultPayload),
    getSavedBulkSessions: () => ipcRenderer.invoke('game:get-saved-bulk-sessions'),
    saveBulkSessions: (sessions) => ipcRenderer.invoke('game:save-bulk-sessions', { sessions }),
    addBulkSession: (session) => ipcRenderer.invoke('game:add-bulk-session', { session }),
    deleteBulkSession: (sessionId) => ipcRenderer.invoke('game:delete-bulk-session', { sessionId }),
    clearBulkSessions: () => ipcRenderer.invoke('game:clear-bulk-sessions'),

    onRpcProfileSynced: (cb) => {
        const handler = (_, d) => cb(d);
        ipcRenderer.on('wikim:rpc-profile-synced', handler);
        return () => ipcRenderer.removeListener('wikim:rpc-profile-synced', handler);
    },
    onPriceBroadcast: (cb) => {
        const handler = (_, d) => cb(d);
        ipcRenderer.on('wikim:price-broadcast', handler);
        return () => ipcRenderer.removeListener('wikim:price-broadcast', handler);
    },
    onCockpitCommand: (cb) => {
        const handler = (_, d) => cb(d);
        ipcRenderer.on('wikim:cockpit-command', handler);
        return () => ipcRenderer.removeListener('wikim:cockpit-command', handler);
    },
    onAltsListUpdated: (cb) => {
        const handler = (_, d) => cb(d);
        ipcRenderer.on('wikim:alts-list-updated', handler);
        return () => ipcRenderer.removeListener('wikim:alts-list-updated', handler);
    },
    onAltCollectionSynced: (cb) => {
        const handler = (_, d) => cb(d);
        ipcRenderer.on('wikim:alt-collection-synced', handler);
        return () => ipcRenderer.removeListener('wikim:alt-collection-synced', handler);
    }
});

async function bootstrapMainWorldScripts() {
    try {
        const bundle = await ipcRenderer.invoke('game:get-bootstrap-bundle');
        const serializedBundle = JSON.stringify(bundle);

        const mainWorldBootstrapCode = `
        (function(bundle) {
            'use strict';
            if (window.__WIKIM_DESKTOP_INJECTED__) return;
            window.__WIKIM_DESKTOP_INJECTED__ = true;

            try {
                if (navigator.webdriver) {
                    Object.defineProperty(navigator, 'webdriver', { get: () => false });
                }
            } catch (e) {}

            const bridge = window.__WIKIM_ELECTRON__;
            window.WM_ELECTRON_ACCOUNT_ID = bundle.accountId;
            window.WM_ELECTRON_ACCOUNT_NAME = bundle.myUsername;
            window.WM_ELECTRON_ACCOUNT_COLOR = bundle.accountColor || '#6366f1';

            const updateLocalAltsList = (altNames) => {
                try {
                    const existing = JSON.parse(localStorage.getItem('wmAltAccounts') || '[]');
                    for (const name of (altNames || [])) {
                        if (name && !existing.some(e => e.toLowerCase() === name.toLowerCase())) {
                            existing.push(name);
                        }
                    }
                    localStorage.setItem('wmAltAccounts', JSON.stringify(existing));
                } catch (e) {}
            };
            updateLocalAltsList(bundle.otherAccountIds);
            bridge.onAltsListUpdated(updateLocalAltsList);

            window.unsafeWindow = window;

            window.GM_addStyle = function(cssText) {
                const inject = () => {
                    const style = document.createElement('style');
                    style.textContent = cssText;
                    (document.head || document.documentElement).appendChild(style);
                    return style;
                };
                if (document.head || document.documentElement) return inject();
                document.addEventListener('DOMContentLoaded', inject, { once: true });
            };

            window.GM_xmlhttpRequest = function(details) {
                bridge.gmXmlHttpRequest({
                    method: details.method || 'GET',
                    url: details.url,
                    headers: details.headers || {},
                    data: details.data
                }).then(res => {
                    if (res && res.ok) {
                        if (typeof details.onload === 'function') details.onload(res);
                    } else if (typeof details.onerror === 'function') {
                        details.onerror(new Error(res?.error || 'GM_xhr error'));
                    }
                }).catch(err => {
                    if (typeof details.onerror === 'function') details.onerror(err);
                });
            };

            const runModules = () => {
                window.wmPrices = Object.assign(window.wmPrices || {}, bundle.sharedPrices || {});

                for (const mod of bundle.modules) {
                    try {
                        const fn = new Function('GM_xmlhttpRequest', 'GM_addStyle', 'unsafeWindow', mod.code + '\\n//# sourceURL=wikim://' + mod.path);
                        fn(window.GM_xmlhttpRequest, window.GM_addStyle, window);
                    } catch (err) {
                        bridge.logToCockpit('❌ Erreur module ' + mod.path + ': ' + err.message, 'error');
                    }
                }

                // Suppression définitive du vieux bouton flottant violet
                window.GM_addStyle('#wm-toggle-btn, #wm-floating-toggle, .wm-floating-toggle { display: none !important; }');

                const origLogToPanel = window.logToPanel;
                window.logToPanel = function(msg) {
                    if (typeof origLogToPanel === 'function') {
                        try { origLogToPanel.apply(this, arguments); } catch (e) {}
                    }
                    bridge.logToCockpit(msg, 'info');
                };

                const origSavePrice = window.wmSavePriceToCache;
                if (typeof origSavePrice === 'function') {
                    window.wmSavePriceToCache = function(title, summary, uuid) {
                        const r = origSavePrice.apply(this, arguments);
                        try { bridge.sharePrice({ title, summary, uuid }); } catch (e) {}
                        return r;
                    };
                }

                bridge.onPriceBroadcast(({ title, summary, uuid }) => {
                    window.wmPrices = window.wmPrices || {};
                    if (title) window.wmPrices[title] = summary;
                    if (uuid) window.wmPrices[uuid] = summary;
                    if (typeof window.renderPricesOnAllCards === 'function') {
                        try { window.renderPricesOnAllCards(); } catch (e) {}
                    }
                });

                const origIngest = window.ingestCollectionData;
                if (typeof origIngest === 'function') {
                    window.ingestCollectionData = function(collectionArray) {
                        const res = origIngest.apply(this, arguments);
                        if (Array.isArray(collectionArray) && collectionArray.length > 0) {
                            try { bridge.syncCollectionToDisk(collectionArray); } catch (e) {}
                        }
                        return res;
                    };
                }

                if (window.wmIDB && typeof window.wmIDB.getAll === 'function') {
                    window.wmIDB.getAll(window.wmIDB.stores.COLLECTION).then(myLocalCards => {
                        if (Array.isArray(myLocalCards) && myLocalCards.length > 0) {
                            bridge.syncCollectionToDisk(myLocalCards);
                        }
                    }).catch(() => {});

                    const otherCols = bundle.otherCollections || {};
                    for (const [altUser, altCards] of Object.entries(otherCols)) {
                        if (Array.isArray(altCards) && altCards.length > 0) {
                            window.wmIDB.bulkPut(window.wmIDB.stores.ALTS_COLLECTIONS, altCards).catch(() => {});
                        }
                    }
                }

                bridge.onAltCollectionSynced(({ accountUsername, cards }) => {
                    if (window.wmIDB && Array.isArray(cards) && cards.length > 0) {
                        window.wmIDB.bulkPut(window.wmIDB.stores.ALTS_COLLECTIONS, cards).catch(() => {});
                    }
                });

                bridge.onCockpitCommand(async ({ action, payload }) => {
                    if (action === 'OPEN_MARKET_HUB') {
                        if (typeof window.openMarketplaceMultiHubModal === 'function') {
                            window.openMarketplaceMultiHubModal(payload?.tab || 'market');
                        }
                    } else if (action === 'TOGGLE_WIKIM_HUB') {
                        if (typeof window.openMarketplaceMultiHubModal === 'function') {
                            window.openMarketplaceMultiHubModal('config');
                        }
                    } else if (action === 'OPEN_TAG_PREVIEW') {
                        if (typeof window.openTagPreviewModal === 'function') {
                            window.openTagPreviewModal();
                        }
                    } else if (action === 'OPEN_WIKIM_SETTINGS') {
                        if (typeof window.openMarketplaceMultiHubModal === 'function') {
                            window.openMarketplaceMultiHubModal('config');
                        }
                    } else if (action === 'OPEN_TINDER_MODE') {
                        if (typeof window.openTinderDeckModal === 'function') {
                            window.openTinderDeckModal(payload?.cards || null);
                        }
                    } else if (action === 'OPEN_GLOBAL_MULTI_SUMMARY') {
                        if (typeof window.openGlobalMultiAccountSummaryModal === 'function') {
                            window.openGlobalMultiAccountSummaryModal(payload);
                        }
                    } else if (action === 'OPEN_SMART_TRADE_WITH_PARTNER') {
                        if (typeof window.openMarketplaceMultiHubModal === 'function') {
                            window.openMarketplaceMultiHubModal('trade');
                        }
                    } else if (action === 'START_BULK_OPENER') {
                        if (typeof window.openMarketplaceMultiHubModal === 'function') {
                            window.openMarketplaceMultiHubModal('bulk');
                        }
                    } else if (action === 'EXECUTE_HEADLESS_BULK_OPEN') {
                        if (typeof window.executeAccountBulkOpenForGlobal === 'function') {
                            const res = await window.executeAccountBulkOpenForGlobal(payload);
                            bridge.sendHeadlessBulkResult(res);
                        } else {
                            bridge.sendHeadlessBulkResult({
                                jobId: payload?.jobId,
                                ok: false,
                                openedPacks: 0,
                                cards: [],
                                error: 'Module bulk_opener non chargé'
                            });
                        }
                    } else if (action === 'TRIGGER_HUMAN_CHECK') {
                        if (typeof window.triggerAutonomousTurnstile === 'function') {
                            window.triggerAutonomousTurnstile({ proactive: true }).then(ok => {
                                if (ok) {
                                    bridge.logToCockpit('🛡️ Pré-validation Turnstile validée ! (~20 min de clémence serveur)', 'info');
                                } else {
                                    bridge.logToCockpit('🛡️ Pré-validation Turnstile fermée.', 'warn');
                                }
                            });
                        } else {
                            bridge.logToCockpit('❌ Module Turnstile non disponible sur cette vue.', 'error');
                        }
                    }
                });

                setInterval(() => {
                    const auth = window.wmAuth || {};
                    const turnstileModal = document.getElementById('wm-turnstile-modal-overlay');
                    const latestBal = Array.isArray(window.wmBalanceHistory) && window.wmBalanceHistory.length > 0
                        ? window.wmBalanceHistory[window.wmBalanceHistory.length - 1]?.amount
                        : null;
                    const storedCheckAt = Number(localStorage.getItem('wmLastHumanCheckAt') || 0) || null;

                    bridge.reportState({
                        token: auth.token || null,
                        apikey: auth.apikey || null,
                        userId: auth.userId || window.wmUserId || null,
                        username: auth.username || window.wmUsername || null,
                        balance: typeof latestBal === 'number' ? latestBal : undefined,
                        antiBotRequired: Boolean(turnstileModal),
                        lastHumanCheckAt: window.wmLastHumanCheckAt || storedCheckAt
                    });
                }, 1500);
            };

            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', runModules, { once: true });
            } else {
                runModules();
            }
        })(${serializedBundle});
        `;

        webFrame.executeJavaScript(mainWorldBootstrapCode);
    } catch (err) {
        console.error('[GamePreload] Erreur bootstrap:', err);
    }
}

bootstrapMainWorldScripts();