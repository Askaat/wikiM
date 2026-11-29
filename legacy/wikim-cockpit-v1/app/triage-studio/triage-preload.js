/**
 * app/triage-studio/triage-preload.js
 * Pont sécurisé ContextBridge entre le processus principal Electron et WikiM Triage Studio.
 * Expose wmTriageAPI dans le contexte renderer de triage-studio.html.
 *
 * Sécurité :
 *  - contextIsolation: true  → le renderer ne peut pas accéder à Node.js directement
 *  - sandbox: false          → nécessaire pour que le preload accède à ipcRenderer
 *  - Toutes les fonctions retournent des Promises sérialisables (pas d'objets Electron natifs)
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wmTriageAPI', {

    // ── Initialisation ──────────────────────────────────────────────────────────
    /**
     * Charge l'état initial : liste des comptes avec auth, config Meta-Tags,
     * nombre de prix en cache local.
     * @returns {Promise<{ accounts, config, pricesCount }>}
     */
    getInitState: () => ipcRenderer.invoke('triage:get-init-state'),

    // ── Inventaire Supabase ──────────────────────────────────────────────────────
    /**
     * Charge l'inventaire complet (user_cards + tags + orphelins) pour les comptes
     * sélectionnés (ou tous si accountIds est vide).
     * @param {string[]} accountIds
     * @returns {Promise<{ accountsData, hubCollections, prices, config }>}
     */
    loadInventory: (accountIds) => ipcRenderer.invoke('triage:load-inventory', { accountIds }),

    /**
     * Charge uniquement et immédiatement la liste des tags Supabase (/rest/v1/tags)
     * de tous les comptes sans scanner les cartes.
     * @param {string[]} [accountIds]
     * @returns {Promise<{ ok: boolean, tagsByAccount: object, syncedAt: string }>}
     */
    syncAccountTags: (accountIds = []) =>
        ipcRenderer.invoke('triage:sync-account-tags', { accountIds }),

    // ── Configuration Meta-Tags & Smart Routing ──────────────────────────────────
    /**
     * Persiste la configuration complète (metaTags, routingRules, targetTriTagNames)
     * dans userData/storage/triage_config.json de manière atomique.
     * @param {object} newConfig
     */
    saveConfig: (newConfig) => ipcRenderer.invoke('triage:save-config', newConfig),

    // ── Tags Supabase ────────────────────────────────────────────────────────────
    /**
     * Crée le tag s'il n'existe pas encore pour ce compte, sinon retourne l'existant.
     * @param {string} accountId
     * @param {string} tagName
     * @param {string} tagColor - hex color
     * @returns {Promise<{ id, name, color }>}
     */
    ensureTag: (accountId, tagName, tagColor) =>
        ipcRenderer.invoke('triage:ensure-tag', { accountId, tagName, tagColor }),

    /**
     * Applique des ajouts / suppressions de tags par lots (100 paires max par lot)
     * avec bisection anti-403 RLS intégrée.
     * @param {{ [accountId]: { toAdd: Array<{userCardId,tagId}>, toRemove: Array } }} operationsByAccount
     * @returns {Promise<{ [accountId]: { addedCount, removedCount, rejectedCount } }>}
     */
    applyBatch: (operationsByAccount) =>
        ipcRenderer.invoke('triage:apply-batch', { operationsByAccount }),

    // ── Migration & Maintenance ──────────────────────────────────────────────────
    /**
     * Synchronise la collection locale (local-db) vers Supabase Hub + Supabase Officiel.
     * À utiliser si certains tags n'ont pas encore été répliqués côté serveur.
     * @param {string} accountId
     * @returns {Promise<{ ok, syncedHubCards, migratedTags }>}
     */
    migrateAccount: (accountId) =>
        ipcRenderer.invoke('triage:migrate-account', { accountId }),

    /**
     * Retire les cartes fantômes (présentes en local mais inexistantes sur Supabase)
     * du cache disque local d'un compte.
     * @param {string} accountUsername
     * @param {string[]} orphanUserCardIds
     * @returns {Promise<{ ok, removed }>}
     */
    purgeOrphans: (accountUsername, orphanUserCardIds) =>
        ipcRenderer.invoke('triage:purge-orphans', { accountUsername, orphanUserCardIds }),

    // ── File de Prix (Anti-Ban) ──────────────────────────────────────────────────
    /**
     * Interroge le marché pour UNE carte via la session isolée du compte.
     * La cadence (>= 2000ms) et l'interruption sur perte de focus sont gérées
     * côté renderer par SafePriceQueueController (triage-engine.js).
     * @param {string} accountId
     * @param {string} cardId - UUID de la carte
     * @param {string} cardTitle - titre pour le cache local prices.json
     * @returns {Promise<{ rateLimited, status, summary, title }>}
     */
    fetchMarketPrice: (accountId, cardId, cardTitle) =>
        ipcRenderer.invoke('triage:fetch-market-price', { accountId, cardId, cardTitle }),

    // ── Listeners entrants ───────────────────────────────────────────────────────
    /**
     * Événement déclenché par la fenêtre native Electron (blur/focus/minimize)
     * pour interrompre la file de prix.
     * @param {function({ focused: boolean, reason: string }): void} callback
     * @returns {function} - fonction de désinscription
     */
    onWindowFocusChanged: (callback) => {
        const handler = (_event, payload) => callback(payload);
        ipcRenderer.on('triage:window-focus-changed', handler);
        return () => ipcRenderer.removeListener('triage:window-focus-changed', handler);
    },

    /**
     * Progression en temps réel de la synchronisation d'inventaire Supabase
     * @param {function({ accountIndex, totalAccounts, accountUsername, cardsLoaded, percent, stage, message }): void} callback
     * @returns {function} - fonction de désinscription
     */
    onLoadProgress: (callback) => {
        const handler = (_event, payload) => callback(payload);
        ipcRenderer.on('triage:load-progress', handler);
        return () => ipcRenderer.removeListener('triage:load-progress', handler);
    },

    /**
     * Notification en temps réel quand un compte du Cockpit principal obtient
     * un nouveau JWT Supabase (connexion détectée via cookie).
     * Utile pour rafraîchir l'état des comptes dans le Studio sans recharger.
     * @param {function({ accountId, username, userId }): void} callback
     * @returns {function} - fonction de désinscription
     */
    onAccountAuthUpdated: (callback) => {
        const handler = (_event, payload) => callback(payload);
        ipcRenderer.on('triage:account-auth-updated', handler);
        return () => ipcRenderer.removeListener('triage:account-auth-updated', handler);
    }
});
