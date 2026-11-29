/**
 * DESKTOP/app/preload/cockpit-preload.js
 * Pont IPC unifié exposant cockpitAPI et wmTriageAPI à l'interface BetterDiscord du Cockpit.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cockpitAPI', {
    updateViewportBounds: (bounds) => ipcRenderer.send('cockpit:update-viewport-bounds', bounds),
    setModalVisibility: (visible) => ipcRenderer.send('cockpit:set-modal-visibility', visible),
    addAccount: (label, role) => ipcRenderer.invoke('cockpit:add-account', { label, role }),
    removeAccount: (accountId) => ipcRenderer.invoke('cockpit:remove-account', accountId),
    switchAccount: (accountId) => ipcRenderer.invoke('cockpit:switch-account', accountId),
    setLayoutMode: (mode, splitIds = null) => ipcRenderer.invoke('cockpit:set-layout-mode', { mode, splitIds }),
    navigateActive: (pathOrUrl) => ipcRenderer.invoke('cockpit:navigate-active', pathOrUrl),
    syncAllPacks: () => ipcRenderer.invoke('cockpit:sync-all-packs'),
    triggerAccountAction: (accountId, action, payload = {}) =>
        ipcRenderer.invoke('cockpit:trigger-action-on-account', { accountId, action, payload }),
    triggerGlobalBulkOpen: () => ipcRenderer.invoke('cockpit:global-bulk-open'),
    compareInventoriesFastPath: (accountA, accountB, options) =>
        ipcRenderer.invoke('game:compare-inventories-fastpath', { accountA, accountB, options }),
    openTriageStudio: () => ipcRenderer.invoke('cockpit:open-triage-studio'),
    openDevTools: (target) => ipcRenderer.invoke('cockpit:open-devtools', target),

    onAccountsUpdated: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('cockpit:accounts-updated', handler);
        return () => ipcRenderer.removeListener('cockpit:accounts-updated', handler);
    },
    onLogEntry: (callback) => {
        const handler = (_, entry) => callback(entry);
        ipcRenderer.on('cockpit:log-entry', handler);
        return () => ipcRenderer.removeListener('cockpit:log-entry', handler);
    },
    onGlobalShortcut: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('cockpit:global-shortcut', handler);
        return () => ipcRenderer.removeListener('cockpit:global-shortcut', handler);
    },
    onGlobalBulkProgress: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('cockpit:global-bulk-progress', handler);
        return () => ipcRenderer.removeListener('cockpit:global-bulk-progress', handler);
    }
});

// Exposition directe du backend Triage & Inventaires Multi-Comptes aux onglets du Cockpit
contextBridge.exposeInMainWorld('wmTriageAPI', {
    getInitState: () => ipcRenderer.invoke('triage:get-init-state'),
    loadInventory: (accountIds = [], force = false) => ipcRenderer.invoke('triage:load-inventory', { accountIds, force }),
    syncAccountTags: (accountIds = []) => ipcRenderer.invoke('triage:sync-account-tags', { accountIds }),
    saveConfig: (newConfig) => ipcRenderer.invoke('triage:save-config', newConfig),
    ensureTag: (accountId, tagName, tagColor) => ipcRenderer.invoke('triage:ensure-tag', { accountId, tagName, tagColor }),
    applyBatch: (operationsByAccount) => ipcRenderer.invoke('triage:apply-batch', { operationsByAccount }),
    migrateAccount: (accountId) => ipcRenderer.invoke('triage:migrate-account', { accountId }),
    purgeOrphans: (accountUsername, orphanUserCardIds) =>
        ipcRenderer.invoke('triage:purge-orphans', { accountUsername, orphanUserCardIds }),
    fetchMarketPrice: (accountId, cardId, cardTitle) =>
        ipcRenderer.invoke('triage:fetch-market-price', { accountId, cardId, cardTitle }),
    // Endpoints Marché & Sniper Desk Natif
    fetchMarketAuctions: (params) => ipcRenderer.invoke('triage:fetch-market-auctions', params),
    placeMarketBid: (params) => ipcRenderer.invoke('triage:place-market-bid', params),
    createMarketAuction: (params) => ipcRenderer.invoke('triage:create-market-auction', params),
    fetchCardSalesHistory: (params) => ipcRenderer.invoke('triage:fetch-card-history', params),
    fetchAllAccountsAuctions: () => ipcRenderer.invoke('triage:fetch-all-auctions'),
    createAccountAuction: (payload) => ipcRenderer.invoke('triage:create-auction', payload),
    onLoadProgress: (callback) => {
        const handler = (_e, p) => callback(p);
        ipcRenderer.on('triage:load-progress', handler);
        return () => ipcRenderer.removeListener('triage:load-progress', handler);
    }
});

// Exposition du Hub de Trade Local Wi-Fi (Bourse Café & Multi-Comptes)
contextBridge.exposeInMainWorld('lanAPI', {
    getStatus: () => ipcRenderer.invoke('lan:get-status'),
    startServer: () => ipcRenderer.invoke('lan:start-server'),
    stopServer: () => ipcRenderer.invoke('lan:stop-server'),
    getProposals: () => ipcRenderer.invoke('lan:get-proposals'),
    acceptProposal: (proposalId) => ipcRenderer.invoke('lan:accept-proposal', proposalId),
    onTradeProposal: (callback) => {
        const handler = (_, proposal) => callback(proposal);
        ipcRenderer.on('lan:trade-proposal', handler);
        return () => ipcRenderer.removeListener('lan:trade-proposal', handler);
    },
    onColleagueConnected: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('lan:colleague-connected', handler);
        return () => ipcRenderer.removeListener('lan:colleague-connected', handler);
    }
}); 