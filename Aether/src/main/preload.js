// ============================================================================
// Aether Preload : Strict ContextBridge (Allowlist IPC Channels)
// Fichier : src/main/preload.js
// ============================================================================

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_INVOKE_CHANNELS = new Set([
    'accounts:list',
    'accounts:login',
    'accounts:add',
    'turnstile:solve',
    'packs:sync-all',
    'packs:open',
    'collection:fetch',
    'collection:bulk-discard',
    'collection:apply-tags',
    'collection:remove-tags',
    'friends:get-main-friends',
    'friends:verify-pseudo',
    'trades:compare-local-accounts',
    'trades:execute-alt-trade',
    'trades:respond',
    'trades:list',
    'lan:status',
    'lan:cafe-matrix',
    'lan:execute-proposal',
    'market:list',
    'market:bid',
    'market:flash-sell',
    'market:price-history',
    'market:card-price-lite',
    'market:mine',
    'market:reprice',
    'market:settle',
    'market:cancel',
    'cards:search-global',
    'notifications:list',
    'wikibidous:balance',
    'tags:list',
    'tags:list-all-accounts',
    'tags:create',
    'tags:create-multi',
    'autotag:get-config',
    'autotag:save-config',
    'autotag:evaluate-cards',
    'autotag:apply-assignments'
]);

const ALLOWED_EVENT_CHANNELS = new Set([
    'hud:accounts-updated',
    'storage:collection-synced',
    'packs:pull-progress',
    'hud:lan-proposal',
    'hud:lan-colleague',
    'hud:cascade-progress'
]);

const bridgeApi = Object.freeze({
    invoke: (channel, payload) => {
        if (typeof channel !== 'string' || !ALLOWED_INVOKE_CHANNELS.has(channel)) {
            return Promise.reject(new Error(`Canal IPC non autorisé : ${String(channel)}`));
        }
        return ipcRenderer.invoke(channel, payload);
    },
    on: (channel, listener) => {
        if (typeof channel !== 'string' || !ALLOWED_EVENT_CHANNELS.has(channel) || typeof listener !== 'function') {
            throw new Error(`Écoute IPC non autorisée : ${String(channel)}`);
        }
        const wrapped = (_event, data) => listener(data);
        ipcRenderer.on(channel, wrapped);
        return () => ipcRenderer.removeListener(channel, wrapped);
    }
});

contextBridge.exposeInMainWorld('aetherBridge', bridgeApi);
contextBridge.exposeInMainWorld('wikimBridge', bridgeApi);
