/**
 * DESKTOP/app/main/main.js
 * Processus Principal Electron :
 * - Gestion dynamique des comptes (création par pseudo ou via /login, suppression, persistance disque)
 * - Switch de compte instantané sans écran noir (parking géométrique GPU + promotion Z-order)
 * - Split-Screen sélectif (choix libre des 2 comptes à afficher côte à côte)
 * - Orchestrateur Bulk Opening Multi-Comptes Global (« Tout Ouvrir Partout »)
 * - Synchronisation disque <-> IndexedDB entre tous les comptes connectés
 * - WikiM Triage Studio : fenêtre dédiée au tri intelligent multi-comptes (Ctrl+Shift+T)
 */
const { app, BaseWindow, WebContentsView, ipcMain, Menu, shell, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const { createIsolatedAccountSession, getStealthUserAgent } = require('./session-manager');
const { syncAccountProfilePacks, executeGmXmlHttpRequest } = require('./rpc-poller');
const { LocalDiskDatabase } = require('./local-db');
const { TriageBackendManager } = require('./triage-ipc');
const { LanTradeServer } = require('../../src/services/lan-server');
const { AltCascadeManager } = require('../../src/services/alt-cascade-manager');

const WIKIM_MODULES = [
    'src/state.js',
    'src/db.js',
    'src/sync.js',
    'src/styles.js',
    'src/utils.js',
    'src/services/sqlite-store.js',
    'src/services/trade-optimizer.js',
    'src/services/gacha-analytics.js',
    'src/network.js',
    'src/prices.js',
    'src/balance.js',
    'src/sniper.js',
    'src/market_hub.js',
    'src/collection.js',
    'src/trades.js',
    'src/tags.js',
    'src/bulk_opener.js',
    'src/shortcuts.js',
    'src/ui.js',
    'src/main.js'
];

app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

let baseWindow = null;
let cockpitView = null;
let localDB = null;
let triageManager = null; // WikiM Triage Studio backend manager
let rpcSyncIntervalId = null;
let lanServer = null;
let altCascadeManager = null;
const pendingBulkJobs = new Map(); // jobId -> { resolve, timeoutId, acc, accountId }

const appState = {
    layoutMode: 'single',            // 'single' | 'split'
    activeAccountId: null,           // ID du compte actif en mode single
    splitAccountIds: [null, null],   // [leftAccountId, rightAccountId] en mode split
    viewsHiddenForModal: true,       // Mode Studio Natif par défaut : les WebContentsView restent en arrière-plan (x: -20000)
    viewportBounds: { x: 264, y: 40, width: 1000, height: 650 },
    accounts: new Map(),             // accountId -> { config, sessionInfo, view, state }
    logs: [],
    globalBulkRunning: false
};

function pushGlobalLog(accountId, message, level = 'info') {
    const acc = appState.accounts.get(accountId);
    const displayTag = acc ? (acc.state.username || acc.config.label) : (accountId || 'SYSTEM');

    const entry = {
        id: Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        timestamp: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
        accountId: accountId || 'SYSTEM',
        accountLabel: displayTag,
        message: String(message || ''),
        level
    };

    appState.logs.push(entry);
    if (appState.logs.length > 500) appState.logs.shift();

    if (cockpitView && !cockpitView.webContents.isDestroyed()) {
        cockpitView.webContents.send('cockpit:log-entry', entry);
    }
}

function broadcastAccountsSummary() {
    if (!cockpitView || cockpitView.webContents.isDestroyed()) return;

    const summary = [];
    for (const [id, acc] of appState.accounts.entries()) {
        const storedCol = acc.state.username
            ? localDB.collectionsCache.get(acc.state.username.toLowerCase())
            : null;

        summary.push({
            id,
            label: acc.config.label,
            role: acc.config.role,
            color: acc.config.color,
            username: acc.state.username || null,
            userId: acc.state.userId || null,
            authenticated: Boolean(acc.state.token),
            packsRemaining: acc.state.packsRemaining,
            balance: acc.state.balance,
            cachedCardsCount: storedCol ? storedCol.cards.length : 0,
            currentUrl: acc.state.currentUrl,
            antiBotRequired: acc.state.antiBotRequired,
            lastHumanCheckAt: acc.state.lastHumanCheckAt || null
        });
    }

    cockpitView.webContents.send('cockpit:accounts-updated', {
        layoutMode: appState.layoutMode,
        activeAccountId: appState.activeAccountId,
        splitAccountIds: appState.splitAccountIds,
        accounts: summary
    });
}

/**
 * S'assure qu'une WebContentsView est bien attachée à baseWindow.contentView
 * et la promeut au premier plan (Z-order) si demandé.
 */
function ensureViewAttachedAndOrdered(view, bringToFront = false) {
    if (!baseWindow || baseWindow.isDestroyed() || !view) return;
    try {
        const children = baseWindow.contentView.children || [];
        if (!children.includes(view)) {
            baseWindow.contentView.addChildView(view);
        } else if (bringToFront && children[children.length - 1] !== view) {
            baseWindow.contentView.addChildView(view);
        }
    } catch (e) {
        try { baseWindow.contentView.addChildView(view); } catch (_) {}
    }
}

/**
 * Positionne les WebContentsView de manière atomique et fluide sans provoquer d'écran noir.
 * Au lieu de détruire la texture GPU via setVisible(false) lors des switchs rapides,
 * les vues inactives sont parquées hors-écran avec leurs dimensions exactes préservées.
 */
function applyViewsLayout() {
    if (!baseWindow || baseWindow.isDestroyed()) return;
    const { x, y, width, height } = appState.viewportBounds;
    const safeW = Math.max(100, Math.round(width));
    const safeH = Math.max(100, Math.round(height));

    if (appState.viewsHiddenForModal || width <= 10 || height <= 10 || appState.accounts.size === 0) {
        for (const acc of appState.accounts.values()) {
            acc.view.setBounds({ x: -20000, y: -20000, width: safeW, height: safeH });
            acc.view.setVisible(false);
        }
        return;
    }

    if (appState.layoutMode === 'single') {
        if (!appState.activeAccountId || !appState.accounts.has(appState.activeAccountId)) {
            appState.activeAccountId = Array.from(appState.accounts.keys())[0];
        }

        const activeAcc = appState.accounts.get(appState.activeAccountId);
        if (activeAcc) {
            ensureViewAttachedAndOrdered(activeAcc.view, true);
            activeAcc.view.setVisible(true);
            activeAcc.view.setBounds({
                x: Math.round(x),
                y: Math.round(y),
                width: safeW,
                height: safeH
            });
        }

        for (const [id, acc] of appState.accounts.entries()) {
            if (id !== appState.activeAccountId) {
                ensureViewAttachedAndOrdered(acc.view, false);
                // Parking hors-écran avec conservation de la géométrie pour éviter tout recalcul responsive/GPU
                acc.view.setBounds({
                    x: -20000,
                    y: Math.round(y),
                    width: safeW,
                    height: safeH
                });
                acc.view.setVisible(true);
            }
        }
    } else if (appState.layoutMode === 'split') {
        const allIds = Array.from(appState.accounts.keys());
        const leftId = appState.accounts.has(appState.splitAccountIds[0]) ? appState.splitAccountIds[0] : allIds[0];
        const rightId = appState.accounts.has(appState.splitAccountIds[1]) && appState.splitAccountIds[1] !== leftId
            ? appState.splitAccountIds[1]
            : (allIds.find(id => id !== leftId) || null);

        appState.splitAccountIds = [leftId, rightId];
        const halfWidth = Math.floor(safeW / 2);
        const gap = 2;

        for (const [id, acc] of appState.accounts.entries()) {
            ensureViewAttachedAndOrdered(acc.view, id === leftId || id === rightId);
            if (id === leftId && rightId) {
                acc.view.setVisible(true);
                acc.view.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(halfWidth - gap), height: safeH });
            } else if (id === rightId) {
                acc.view.setVisible(true);
                acc.view.setBounds({ x: Math.round(x + halfWidth + gap), y: Math.round(y), width: Math.round(safeW - halfWidth - gap), height: safeH });
            } else if (id === leftId && !rightId) {
                acc.view.setVisible(true);
                acc.view.setBounds({ x: Math.round(x), y: Math.round(y), width: safeW, height: safeH });
            } else {
                acc.view.setBounds({ x: -20000, y: Math.round(y), width: safeW, height: safeH });
                acc.view.setVisible(true);
            }
        }
    }
}

/**
 * Notifie toutes les vues connectées de la liste actualisée des pseudos alternatifs
 */
function broadcastKnownAltUsernames() {
    const allUsernames = [];
    for (const acc of appState.accounts.values()) {
        const name = acc.state.username || acc.config.label;
        if (name && !name.startsWith('Nouveau Compte')) {
            allUsernames.push(name);
        }
    }

    for (const [id, acc] of appState.accounts.entries()) {
        if (!acc.view.webContents.isDestroyed()) {
            const myName = acc.state.username || acc.config.label;
            const others = allUsernames.filter(u => u.toLowerCase() !== String(myName).toLowerCase());
            acc.view.webContents.send('wikim:alts-list-updated', others);
        }
    }
}

/**
 * Instancie et monte une WebContentsView isolée pour un profil de compte
 */
function mountAccountView(accountConfig, startOnLogin = false) {
    const accountId = accountConfig.id;

    const sessionInfo = createIsolatedAccountSession(accountId, (accId, authData) => {
        const acc = appState.accounts.get(accId);
        if (!acc) return;

        const wasAuth = Boolean(acc.state.token);
        acc.state.token = authData.token;
        acc.state.userId = authData.userId || acc.state.userId;
        acc.state.apikey = authData.apikey || acc.state.apikey;

        if (authData.username) {
            acc.state.username = authData.username;
            const updatedCfg = localDB.updateAccountMetadata(accId, {
                username: authData.username,
                userId: authData.userId
            });
            if (updatedCfg) acc.config.label = updatedCfg.label;
        }

        if (!wasAuth) {
            pushGlobalLog(accId, `✅ Connexion détectée : ${acc.state.username || acc.config.label}`, 'success');
            triggerAccountRpcSync(accId);
            broadcastKnownAltUsernames();
        }
        broadcastAccountsSummary();
    });

    const gameView = new WebContentsView({
        webPreferences: {
            session: sessionInfo.session,
            partition: sessionInfo.partitionName,
            preload: path.join(__dirname, '..', 'preload', 'game-preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false,
            spellcheck: false
        }
    });

    gameView.setBackgroundColor('#090d16');
    gameView.webContents.setUserAgent(getStealthUserAgent());

    const initialUrl = startOnLogin
        ? 'https://wiki-masters.com/login'
        : 'https://wiki-masters.com/pulls';

    const accRecord = {
        config: accountConfig,
        sessionInfo,
        view: gameView,
        state: {
            token: null,
            apikey: null,
            userId: accountConfig.userId || null,
            username: accountConfig.username || null,
            packsRemaining: null,
            balance: null,
            currentUrl: initialUrl,
            antiBotRequired: false,
            lastHumanCheckAt: null
        }
    };

    appState.accounts.set(accountId, accRecord);
    baseWindow.contentView.addChildView(gameView);

    gameView.webContents.setWindowOpenHandler(({ url }) => {
        if (url.includes('wikipedia.org') || !url.includes('wiki-masters.com')) {
            shell.openExternal(url);
            return { action: 'deny' };
        }
        return { action: 'allow' };
    });

    const onNav = (url) => {
        accRecord.state.currentUrl = url;
        broadcastAccountsSummary();
    };
    gameView.webContents.on('did-navigate', (_, url) => onNav(url));
    gameView.webContents.on('did-navigate-in-page', (_, url) => onNav(url));

    gameView.webContents.on('render-process-gone', (_, details) => {
        pushGlobalLog(accountId, `💥 Crash du processus (${details.reason}). Relance dans 2s...`, 'error');
        setTimeout(() => {
            if (!gameView.webContents.isDestroyed()) gameView.webContents.reload();
        }, 2000);
    });

    sessionInfo.extractAuth().then((authData) => {
        if (authData && authData.token) {
            accRecord.state.token = authData.token;
            accRecord.state.userId = authData.userId;
            accRecord.state.username = authData.username || accountConfig.username;
            accRecord.state.apikey = authData.apikey;
            if (authData.username) {
                localDB.updateAccountMetadata(accountId, { username: authData.username, userId: authData.userId });
            }
            broadcastAccountsSummary();
            triggerAccountRpcSync(accountId);
            gameView.webContents.loadURL('https://wiki-masters.com/pulls');
        } else {
            gameView.webContents.loadURL('https://wiki-masters.com/login');
        }
    });

    gameView.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return;
        const isCtrlK = (input.control || input.meta) && input.key.toLowerCase() === 'k';
        const isCtrlB = (input.control || input.meta) && input.key.toLowerCase() === 'b';
        const isCtrlTab = input.control && input.key === 'Tab';
        const isAltNav = input.alt && ['1', '2', '3', '4', 'm', 'M'].includes(input.key);

        if (isCtrlK || isCtrlB || isCtrlTab || isAltNav) {
            event.preventDefault();
            if (cockpitView && !cockpitView.webContents.isDestroyed()) {
                cockpitView.webContents.send('cockpit:global-shortcut', {
                    key: input.key,
                    control: input.control || input.meta,
                    shift: input.shift,
                    alt: input.alt
                });
            }
        }
    });

    return accRecord;
}

async function triggerAccountRpcSync(accountId) {
    const acc = appState.accounts.get(accountId);
    if (!acc) return null;

    if (!acc.state.token || !acc.state.userId) {
        const extracted = await acc.sessionInfo.extractAuth();
        if (extracted) {
            acc.state.token = extracted.token;
            acc.state.userId = extracted.userId;
            acc.state.username = extracted.username || acc.state.username;
            acc.state.apikey = extracted.apikey;
        }
    }
    if (!acc.state.token || !acc.state.userId) return null;

    try {
        const profileData = await syncAccountProfilePacks(acc.sessionInfo.session, acc.state);
        if (profileData) {
            if (typeof profileData.packs_remaining === 'number') acc.state.packsRemaining = profileData.packs_remaining;
            if (typeof profileData.wikibidous_balance === 'number') acc.state.balance = profileData.wikibidous_balance;
            if (profileData.username) {
                acc.state.username = profileData.username;
                const updated = localDB.updateAccountMetadata(accountId, {
                    username: profileData.username,
                    userId: acc.state.userId
                });
                if (updated) acc.config.label = updated.label;
            }
            broadcastAccountsSummary();
            broadcastKnownAltUsernames();
            if (!acc.view.webContents.isDestroyed()) {
                acc.view.webContents.send('wikim:rpc-profile-synced', profileData);
            }
            return profileData;
        }
    } catch (err) {
        pushGlobalLog(accountId, `⚠️ Sync RPC échouée : ${err.message}`, 'warn');
    }
    return null;
}

function findAccountByWebContents(webContents) {
    for (const [id, acc] of appState.accounts.entries()) {
        if (acc.view.webContents.id === webContents.id) return { id, acc };
    }
    return null;
}

function loadLocalWikiMModulesBundle() {
    const projectRoot = app.getAppPath();
    const loadedModules = [];
    for (const relPath of WIKIM_MODULES) {
        const fullPath = path.join(projectRoot, relPath);
        if (fs.existsSync(fullPath)) {
            loadedModules.push({ path: relPath, code: fs.readFileSync(fullPath, 'utf8') });
        } else {
            pushGlobalLog('SYSTEM', `⚠️ Module introuvable : ${fullPath}`, 'warn');
        }
    }
    return loadedModules;
}

/**
 * Exécute une ouverture de paquets sur un compte spécifique via sa WebContentsView isolée
 * et attend le rapport complet (gestion Turnstile & multi-comptes sans fuite d'écouteur IPC).
 */
function runAccountBulkOpenJob(accountId, maxPacks = 10) {
    return new Promise((resolve) => {
        const acc = appState.accounts.get(accountId);
        if (!acc || acc.view.webContents.isDestroyed()) {
            return resolve({ accountId, ok: false, cards: [], openedPacks: 0, error: 'Vue indisponible' });
        }

        const jobId = `job_${accountId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const timeoutId = setTimeout(() => {
            if (pendingBulkJobs.has(jobId)) {
                pendingBulkJobs.delete(jobId);
                resolve({
                    accountId,
                    accountLabel: acc.state.username || acc.config.label,
                    accountColor: acc.config.color || '#6366f1',
                    ok: false,
                    openedPacks: 0,
                    cards: [],
                    error: 'Timeout dépassé (5 min)'
                });
            }
        }, 5 * 60 * 1000);

        pendingBulkJobs.set(jobId, { resolve, timeoutId, acc, accountId });

        acc.view.webContents.send('wikim:cockpit-command', {
            action: 'EXECUTE_HEADLESS_BULK_OPEN',
            payload: {
                jobId,
                accountId,
                accountLabel: acc.state.username || acc.config.label,
                accountColor: acc.config.color || '#6366f1',
                count: maxPacks
            }
        });
    });
}

// ============================================================
// ENREGISTREMENT DES GESTIONNAIRES IPC
// ============================================================
function registerIpcHandlers() {
    // Réception centralisée des résultats de bulk opening (écouteur statique unique)
    ipcMain.on('game:headless-bulk-result', (event, resultPayload) => {
        if (!resultPayload || !resultPayload.jobId) return;
        const job = pendingBulkJobs.get(resultPayload.jobId);
        if (!job) return;

        pendingBulkJobs.delete(resultPayload.jobId);
        if (job.timeoutId) clearTimeout(job.timeoutId);

        job.resolve({
            accountId: job.accountId,
            accountLabel: job.acc.state.username || job.acc.config.label,
            accountColor: job.acc.config.color || '#6366f1',
            ok: Boolean(resultPayload.ok),
            openedPacks: resultPayload.openedPacks || 0,
            cards: Array.isArray(resultPayload.cards) ? resultPayload.cards : [],
            error: resultPayload.error || null
        });
    });

    // Sessions bulk sauvegardées (persistance disque localDB)
    ipcMain.handle('game:get-saved-bulk-sessions', () => {
        return localDB.getBulkSessions();
    });
    ipcMain.handle('game:save-bulk-sessions', (_, { sessions }) => {
        return localDB.saveBulkSessions(sessions);
    });
    ipcMain.handle('game:add-bulk-session', (_, { session }) => {
        return localDB.addBulkSession(session);
    });
    ipcMain.handle('game:delete-bulk-session', (_, { sessionId }) => {
        return localDB.deleteBulkSession(sessionId);
    });
    ipcMain.handle('game:clear-bulk-sessions', () => {
        return localDB.clearBulkSessions();
    });
    ipcMain.handle('game:compare-inventories-fastpath', (_, { accountA, accountB, options }) => {
        return localDB.compareInventoriesFastPath(accountA, accountB, options);
    });
    ipcMain.handle('game:get-bootstrap-bundle', (event) => {
        const match = findAccountByWebContents(event.sender);
        const accountId = match ? match.id : 'unknown';
        const myUsername = match ? (match.acc.state.username || match.acc.config.label) : '';

        const otherAccountNames = [];
        for (const [id, a] of appState.accounts.entries()) {
            if (id !== accountId) {
                const name = a.state.username || a.config.label;
                if (name && !name.startsWith('Nouveau Compte')) otherAccountNames.push(name);
            }
        }

        return {
            accountId,
            myUsername,
            accountColor: match ? (match.acc.config.color || '#6366f1') : '#6366f1',
            otherAccountIds: otherAccountNames,
            sharedPrices: localDB.getPrices(),
            otherCollections: localDB.getAllOtherCollections(myUsername),
            modules: loadLocalWikiMModulesBundle()
        };
    });

    ipcMain.handle('game:gm-xhr', async (event, reqOptions) => {
        const match = findAccountByWebContents(event.sender);
        if (!match) return { ok: false, error: 'Session introuvable' };
        return await executeGmXmlHttpRequest(match.acc.sessionInfo.session, reqOptions);
    });

    ipcMain.on('game:log-to-cockpit', (event, { message, level }) => {
        const match = findAccountByWebContents(event.sender);
        pushGlobalLog(match ? match.id : 'GAME', message, level || 'info');
    });

    ipcMain.on('game:state-report', (event, report) => {
        const match = findAccountByWebContents(event.sender);
        if (!match) return;
        const { id, acc } = match;

        const prevAntiBot = acc.state.antiBotRequired;
        if (report.token) acc.state.token = report.token;
        if (report.apikey) acc.state.apikey = report.apikey;
        if (report.userId) acc.state.userId = report.userId;
        if (report.username && acc.state.username !== report.username) {
            acc.state.username = report.username;
            const updated = localDB.updateAccountMetadata(id, { username: report.username, userId: report.userId });
            if (updated) acc.config.label = updated.label;
            broadcastKnownAltUsernames();
        }
        if (typeof report.packsRemaining === 'number') acc.state.packsRemaining = report.packsRemaining;
        if (typeof report.balance === 'number') acc.state.balance = report.balance;
        if (typeof report.antiBotRequired === 'boolean') acc.state.antiBotRequired = report.antiBotRequired;
        if (typeof report.lastHumanCheckAt === 'number') acc.state.lastHumanCheckAt = report.lastHumanCheckAt;

        // Si un challenge Turnstile apparaît pendant un Bulk Global, basculer automatiquement la vue sur ce compte
        if (!prevAntiBot && acc.state.antiBotRequired && appState.globalBulkRunning) {
            appState.activeAccountId = id;
            appState.viewsHiddenForModal = false;
            applyViewsLayout();
            pushGlobalLog(id, '🛡️ Challenge Turnstile détecté ! Compte affiché au premier plan pour validation.', 'warn');
        }

        broadcastAccountsSummary();
    });

    ipcMain.on('game:share-price', (event, { title, summary, uuid }) => {
        localDB.upsertPrice(title, summary, uuid);
        const senderMatch = findAccountByWebContents(event.sender);
        for (const [id, acc] of appState.accounts.entries()) {
            if (!senderMatch || id !== senderMatch.id) {
                if (!acc.view.webContents.isDestroyed()) {
                    acc.view.webContents.send('wikim:price-broadcast', { title, summary, uuid });
                }
            }
        }
    });

    ipcMain.on('game:sync-collection-to-disk', (event, { cards }) => {
        const match = findAccountByWebContents(event.sender);
        if (!match || !Array.isArray(cards) || cards.length === 0) return;

        const username = match.acc.state.username || match.acc.config.label;
        const userId = match.acc.state.userId;
        if (!username || username.startsWith('Nouveau Compte')) return;

        const saved = localDB.saveAccountCollection(username, userId, cards);
        if (saved) {
            broadcastAccountsSummary();
            for (const [otherId, otherAcc] of appState.accounts.entries()) {
                if (otherId !== match.id && !otherAcc.view.webContents.isDestroyed()) {
                    otherAcc.view.webContents.send('wikim:alt-collection-synced', {
                        accountUsername: username,
                        cards: saved.cards
                    });
                }
            }
        }
    });

    // --- GESTION DYNAMIQUE DES COMPTES DEPUIS LE COCKPIT ---
    ipcMain.handle('cockpit:add-account', (_, { label, role }) => {
        const newAccCfg = localDB.addAccount(label, role);
        mountAccountView(newAccCfg, true);
        appState.activeAccountId = newAccCfg.id;
        appState.layoutMode = 'single';
        applyViewsLayout();
        broadcastAccountsSummary();
        broadcastKnownAltUsernames();
        pushGlobalLog(newAccCfg.id, `➕ Nouveau profil créé ("${newAccCfg.label}"). Connectez-vous sur Wiki-Masters.`, 'info');
        return newAccCfg;
    });

    ipcMain.handle('cockpit:remove-account', async (_, accountId) => {
        const acc = appState.accounts.get(accountId);
        if (!acc) return false;

        const label = acc.state.username || acc.config.label;
        if (acc.sessionInfo && typeof acc.sessionInfo.cleanup === 'function') {
            await acc.sessionInfo.cleanup(true); // Nettoie les écouteurs de session et purge le stockage Chromium isolé
        }
        baseWindow.contentView.removeChildView(acc.view);
        acc.view.webContents.close();
        appState.accounts.delete(accountId);
        localDB.removeAccount(accountId);

        if (appState.activeAccountId === accountId) {
            appState.activeAccountId = Array.from(appState.accounts.keys())[0] || null;
        }
        applyViewsLayout();
        broadcastAccountsSummary();
        broadcastKnownAltUsernames();
        pushGlobalLog('SYSTEM', `🗑️ Compte "${label}" retiré du Cockpit (session étanche purgée).`, 'warn');
        return true;
    });

    ipcMain.on('cockpit:update-viewport-bounds', (_, bounds) => {
        if (bounds && typeof bounds.width === 'number') {
            const prev = appState.viewportBounds;
            if (
                Math.round(prev.x) === Math.round(bounds.x) &&
                Math.round(prev.y) === Math.round(bounds.y) &&
                Math.round(prev.width) === Math.round(bounds.width) &&
                Math.round(prev.height) === Math.round(bounds.height)
            ) {
                return;
            }
            appState.viewportBounds = bounds;
            applyViewsLayout();
        }
    });

    ipcMain.on('cockpit:set-modal-visibility', (_, isModalOpen) => {
        const nextState = Boolean(isModalOpen);
        if (appState.viewsHiddenForModal === nextState) return;
        appState.viewsHiddenForModal = nextState;
        applyViewsLayout();
    });

    ipcMain.handle('cockpit:switch-account', (_, accountId) => {
        const acc = appState.accounts.get(accountId);
        if (!acc) return false;

        appState.activeAccountId = accountId;
        if (appState.layoutMode !== 'single') {
            appState.layoutMode = 'single';
        }
        applyViewsLayout();
        if (!acc.view.webContents.isDestroyed()) {
            acc.view.webContents.focus();
        }
        broadcastAccountsSummary();
        return true;
    });

    ipcMain.handle('cockpit:set-layout-mode', (_, { mode, splitIds }) => {
        appState.layoutMode = mode === 'split' ? 'split' : 'single';
        if (Array.isArray(splitIds) && splitIds.length === 2) {
            appState.splitAccountIds = splitIds;
        }
        applyViewsLayout();
        broadcastAccountsSummary();
        return appState.layoutMode;
    });

    ipcMain.handle('cockpit:navigate-active', (_, targetPathOrUrl) => {
        const targets = appState.layoutMode === 'split'
            ? appState.splitAccountIds.map(id => appState.accounts.get(id)).filter(Boolean)
            : [appState.accounts.get(appState.activeAccountId)].filter(Boolean);

        for (const acc of targets) {
            const url = targetPathOrUrl.startsWith('http')
                ? targetPathOrUrl
                : `https://wiki-masters.com${targetPathOrUrl.startsWith('/') ? '' : '/'}${targetPathOrUrl}`;
            acc.view.webContents.loadURL(url);
        }
        return true;
    });

    ipcMain.handle('cockpit:sync-all-packs', async () => {
        pushGlobalLog('SYSTEM', '🔄 Synchronisation RPC des paquets sur tous les comptes...', 'info');
        for (const id of appState.accounts.keys()) {
            await triggerAccountRpcSync(id);
        }
        return true;
    });

    ipcMain.handle('cockpit:trigger-action-on-account', async (_, { accountId, action, payload }) => {
        const targetId = accountId || appState.activeAccountId;
        const acc = appState.accounts.get(targetId);
        if (!acc || acc.view.webContents.isDestroyed()) return { ok: false };

        if (action === 'TRIGGER_HUMAN_CHECK') {
            appState.activeAccountId = targetId;
            appState.viewsHiddenForModal = false;
            applyViewsLayout();
            pushGlobalLog(targetId, '🛡️ Demande de pré-validation Cloudflare Turnstile envoyée...', 'info');
        }

        acc.view.webContents.send('wikim:cockpit-command', { action, payload });
        return { ok: true };
    });

    // --- BULK OPENING MULTI-COMPTES GLOBAL (« TOUT OUVRIR PARTOUT ») ---
    ipcMain.handle('cockpit:global-bulk-open', async () => {
        if (appState.globalBulkRunning) {
            return { ok: false, error: 'Une ouverture multi-comptes est déjà en cours.' };
        }

        appState.globalBulkRunning = true;
        pushGlobalLog('SYSTEM', '🚀 Démarrage du Bulk Opening Global sur tous les comptes connectés...', 'info');

        try {
            // 1. Synchronise les paquets via RPC sur chaque compte
            for (const id of appState.accounts.keys()) {
                await triggerAccountRpcSync(id);
            }

            const eligibleAccounts = [];
            for (const [id, acc] of appState.accounts.entries()) {
                const packs = typeof acc.state.packsRemaining === 'number' ? acc.state.packsRemaining : 0;
                if (acc.state.token && packs > 0) {
                    eligibleAccounts.push({ id, acc, packs });
                }
            }

            if (eligibleAccounts.length === 0) {
                pushGlobalLog('SYSTEM', 'ℹ️ Aucun compte connecté ne possède de paquets disponibles à ouvrir.', 'warn');
                appState.globalBulkRunning = false;
                return { ok: true, results: [], totalCards: 0, totalPacks: 0 };
            }

            const results = [];
            let totalCards = 0;
            let totalPacks = 0;

            // 2. Exécution séquentielle compte par compte pour éviter tout rate-limit IP / Cloudflare
            for (let i = 0; i < eligibleAccounts.length; i++) {
                const { id, acc, packs } = eligibleAccounts[i];
                const label = acc.state.username || acc.config.label;

                if (cockpitView && !cockpitView.webContents.isDestroyed()) {
                    cockpitView.webContents.send('cockpit:global-bulk-progress', {
                        currentAccountIndex: i + 1,
                        totalAccounts: eligibleAccounts.length,
                        accountId: id,
                        accountLabel: label,
                        packsToOpen: packs
                    });
                }

                pushGlobalLog(id, `📦 Ouverture multi-comptes (${i + 1}/${eligibleAccounts.length}) : ${packs} paquet(s) sur ${label}...`, 'info');
                const res = await runAccountBulkOpenJob(id, packs);
                results.push(res);
                totalCards += res.cards.length;
                totalPacks += res.openedPacks;

                await triggerAccountRpcSync(id);
            }

            pushGlobalLog('SYSTEM', `🎉 Bulk Global terminé : ${totalPacks} paquets ouverts, ${totalCards} cartes obtenues !`, 'success');

            // 3. Ouvre la modale consolidée ou le Mode Tinder directement sur le compte actif
            const activeAcc = appState.accounts.get(appState.activeAccountId);
            if (activeAcc && !activeAcc.view.webContents.isDestroyed() && totalCards > 0) {
                activeAcc.view.webContents.send('wikim:cockpit-command', {
                    action: 'OPEN_GLOBAL_MULTI_SUMMARY',
                    payload: { results, totalCards, totalPacks }
                });
            }

            return { ok: true, results, totalCards, totalPacks };
        } catch (err) {
            pushGlobalLog('SYSTEM', `❌ Erreur Bulk Global : ${err.message}`, 'error');
            return { ok: false, error: err.message };
        } finally {
            appState.globalBulkRunning = false;
            broadcastAccountsSummary();
        }
    });

    ipcMain.handle('cockpit:open-devtools', (_, target) => {
        if (target === 'cockpit') {
            cockpitView.webContents.openDevTools({ mode: 'detach' });
        } else {
            const acc = appState.accounts.get(target || appState.activeAccountId);
            if (acc) acc.view.webContents.openDevTools({ mode: 'detach' });
        }
    });

    // --- Pont IPC pour ouvrir WikiM Triage Studio depuis le Cockpit (renderer) ---
    ipcMain.handle('cockpit:open-triage-studio', () => {
        console.log('[IPC] Requête cockpit:open-triage-studio reçue');
        if (triageManager) {
            try {
                triageManager.openStudioWindow(baseWindow);
                return { ok: true };
            } catch (err) {
                console.error('[IPC] Erreur lors de openStudioWindow :', err);
                return { ok: false, error: err.message };
            }
        }
        console.warn('[IPC] cockpit:open-triage-studio appelé avant initialisation de triageManager');
        return { ok: false, error: 'TriageManager non initialisé' };
    });

    // --- Pont IPC pour le Hub de Trade Local Wi-Fi (LAN Server) ---
    ipcMain.handle('lan:get-status', async () => {
        if (!lanServer) return { ok: false, running: false, error: 'Serveur LAN non initialisé' };
        return await lanServer.getStatus();
    });

    ipcMain.handle('lan:start-server', async () => {
        if (!lanServer) return { ok: false, error: 'Serveur LAN non initialisé' };
        return await lanServer.start();
    });

    ipcMain.handle('lan:stop-server', async () => {
        if (!lanServer) return { ok: false, error: 'Serveur LAN non initialisé' };
        await lanServer.stop();
        return { ok: true, running: false };
    });

    ipcMain.handle('lan:get-proposals', () => {
        if (!lanServer) return [];
        return Array.from(lanServer.tradeProposals.values());
    });

    ipcMain.handle('lan:accept-proposal', async (_, proposalId) => {
        if (!lanServer) throw new Error('Serveur LAN non initialisé');
        const proposal = lanServer.tradeProposals.get(proposalId);
        if (!proposal) throw new Error(`Proposition introuvable: ${proposalId}`);

        let cascadeResult = null;
        if (proposal.cascadePlan && altCascadeManager) {
            cascadeResult = await altCascadeManager.executeCascadeTradeSequence(proposal.cascadePlan);
        }

        const hostAuth = lanServer.getHostAuth();
        const mainAcc = Array.from(appState.accounts.values()).find(a => a.config.role === 'Principal') ||
            appState.accounts.get(appState.activeAccountId);

        if (!mainAcc || !mainAcc.sessionInfo) throw new Error('Aucun compte principal disponible pour envoyer le trade');

        const tradePayload = {
            recipient_id: proposal.colleague.id,
            items: [
                ...proposal.offeredCards.map(c => ({
                    user_card_id: c.user_card_id,
                    card_id: c.card_id,
                    offered_by: hostAuth.userId
                })),
                ...proposal.requestedCards.map(c => ({
                    user_card_id: c.user_card_id,
                    card_id: c.card_id,
                    offered_by: proposal.colleague.id
                }))
            ],
            initiator_wikibidous: proposal.balance.initiatorWikibidous || 0,
            recipient_wikibidous: proposal.balance.recipientWikibidous || 0
        };

        const res = await executeGmXmlHttpRequest(mainAcc.sessionInfo.session, {
            method: 'POST',
            url: 'https://www.wiki-masters.com/api/trades',
            headers: {
                'Content-Type': 'application/json',
                'Accept': '*/*',
                'apikey': hostAuth.apikey,
                'Authorization': `Bearer ${hostAuth.token}`
            },
            data: JSON.stringify(tradePayload)
        });

        if (res.status >= 200 && res.status < 300) {
            proposal.status = 'accepted';
            pushGlobalLog('SYSTEM', `🎉 Échange avec ${proposal.colleague.username} validé sur WikiMasters !`, 'success');
            return { ok: true, status: 'accepted', cascadeResult, tradeResponse: JSON.parse(res.responseText || '{}') };
        } else {
            throw new Error(`Erreur HTTP ${res.status}: ${res.responseText}`);
        }
    });
}

// ============================================================
// BOOTSTRAP DE L'APPLICATION
// ============================================================
app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    localDB = new LocalDiskDatabase();
    registerIpcHandlers();

    // --- WikiM Triage Studio : initialisation backend & IPC ---
    triageManager = new TriageBackendManager(localDB);
    triageManager.registerIpcHandlers();

    // Raccourci clavier global Ctrl+Shift+T -> Ouvrir le Studio de Tri
    globalShortcut.register('CommandOrControl+Shift+T', () => {
        if (triageManager) triageManager.openStudioWindow(baseWindow);
    });

    baseWindow = new BaseWindow({
        width: 1540,
        height: 920,
        minWidth: 1024,
        minHeight: 680,
        title: 'WikiM App Client — Multi-Account Hub',
        backgroundColor: '#090d16',
        autoHideMenuBar: true
    });
    baseWindow.maximize();

    cockpitView = new WebContentsView({
        webPreferences: {
            preload: path.join(__dirname, '..', 'preload', 'cockpit-preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });

    baseWindow.contentView.addChildView(cockpitView);

    const syncCockpitBounds = () => {
        if (!baseWindow || baseWindow.isDestroyed()) return;
        const b = baseWindow.getContentBounds();
        cockpitView.setBounds({ x: 0, y: 0, width: b.width, height: b.height });
    };
    syncCockpitBounds();
    baseWindow.on('resize', syncCockpitBounds);
    baseWindow.on('maximize', syncCockpitBounds);
    baseWindow.on('unmaximize', syncCockpitBounds);

    cockpitView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

    let savedAccounts = localDB.getAccounts();
    if (savedAccounts.length === 0) {
        savedAccounts = [localDB.addAccount('Nouveau Compte #1', 'Principal')];
    }

    for (const accCfg of savedAccounts) {
        mountAccountView(accCfg, false);
    }

    appState.activeAccountId = savedAccounts[0].id;
    if (savedAccounts.length >= 2) {
        appState.splitAccountIds = [savedAccounts[0].id, savedAccounts[1].id];
    }

    cockpitView.webContents.on('did-finish-load', () => {
        applyViewsLayout();
        broadcastAccountsSummary();
        pushGlobalLog('SYSTEM', `💾 Stockage local PC initialisé (${app.getPath('userData')})`, 'success');
    });

    rpcSyncIntervalId = setInterval(() => {
        for (const id of appState.accounts.keys()) {
            triggerAccountRpcSync(id);
        }
    }, 5 * 60 * 1000);

    // --- Initialisation du Hub de Trade Local Wi-Fi (Bourse Café & Alts) ---
    try {
        altCascadeManager = new AltCascadeManager({
            getAccountsState: () => {
                let mainAccount = null;
                const altAccounts = [];

                for (const [id, acc] of appState.accounts.entries()) {
                    const username = acc.state.username || acc.config.label;
                    const userId = acc.state.userId;
                    const cachedCol = username ? localDB.collectionsCache.get(username.toLowerCase()) : null;
                    const cards = cachedCol ? cachedCol.cards : [];

                    const accData = {
                        id: userId || id,
                        accountId: id,
                        username,
                        isMain: acc.config.role === 'Principal' || id === appState.activeAccountId,
                        partition: acc.sessionInfo ? acc.sessionInfo.partition : `persist:account_${id}`,
                        cards
                    };

                    if (accData.isMain && !mainAccount) {
                        mainAccount = accData;
                    } else {
                        altAccounts.push(accData);
                    }
                }

                if (!mainAccount && altAccounts.length > 0) {
                    mainAccount = altAccounts.shift();
                    mainAccount.isMain = true;
                }

                return {
                    mainAccount: mainAccount || { id: 'host-main', username: 'Host', isMain: true, cards: [] },
                    altAccounts
                };
            },
            getPrices: () => localDB ? localDB.getPrices() : {},
            executeTradeRequest: async ({ tradePayload, sourceAccount }) => {
                const acc = sourceAccount?.accountId ? appState.accounts.get(sourceAccount.accountId) : null;
                if (!acc || !acc.sessionInfo) throw new Error(`Compte source non trouvé: ${sourceAccount?.accountId}`);

                const apikey = acc.state.apikey || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg';
                const headers = {
                    'Content-Type': 'application/json',
                    'Accept': '*/*',
                    'apikey': apikey,
                    'Authorization': `Bearer ${acc.state.token}`
                };

                const res = await executeGmXmlHttpRequest(acc.sessionInfo.session, {
                    method: 'POST',
                    url: 'https://www.wiki-masters.com/api/trades',
                    headers,
                    data: JSON.stringify(tradePayload)
                });

                if (res.status >= 200 && res.status < 300) {
                    return JSON.parse(res.responseText || '{}');
                }
                throw new Error(`HTTP ${res.status}: ${res.responseText}`);
            }
        });

        lanServer = new LanTradeServer({
            port: 4242,
            altCascadeManager,
            uiFilePath: path.join(__dirname, '..', '..', 'src', 'ui', 'lan-web', 'index.html'),
            getHostAuth: () => {
                const activeAcc = appState.activeAccountId ? appState.accounts.get(appState.activeAccountId) : null;
                const mainAcc = Array.from(appState.accounts.values()).find(a => a.config.role === 'Principal') || activeAcc;
                return {
                    apikey: mainAcc?.state?.apikey || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg',
                    token: mainAcc?.state?.token || '',
                    userId: mainAcc?.state?.userId || 'host-main',
                    username: mainAcc?.state?.username || mainAcc?.config?.label || 'HostAether'
                };
            },
            fetchWithHostSession: async (url, options = {}) => {
                const activeAcc = appState.activeAccountId ? appState.accounts.get(appState.activeAccountId) : null;
                const mainAcc = Array.from(appState.accounts.values()).find(a => a.config.role === 'Principal') || activeAcc;
                if (mainAcc?.sessionInfo?.session) {
                    return await mainAcc.sessionInfo.session.fetch(url, options);
                }
                return await fetch(url, options);
            },
            getPrices: () => localDB ? localDB.getPrices() : {}
        });

        lanServer.on('trade-proposal-received', (proposal) => {
            pushGlobalLog('SYSTEM', `🤝 Proposition reçue de ${proposal.colleague?.username || 'Collègue'} (ID: ${proposal.id})`, 'info');
            if (cockpitView && !cockpitView.webContents.isDestroyed()) {
                cockpitView.webContents.send('lan:trade-proposal', proposal);
            }
        });

        lanServer.on('colleague-connected', ({ profile, totalCards }) => {
            pushGlobalLog('SYSTEM', `📱 Collègue connecté au Hub Wi-Fi : ${profile.username} (${totalCards} cartes)`, 'info');
            if (cockpitView && !cockpitView.webContents.isDestroyed()) {
                cockpitView.webContents.send('lan:colleague-connected', { profile, totalCards });
            }
        });

        lanServer.start().then(status => {
            pushGlobalLog('SYSTEM', `🌐 Hub de Trade Wi-Fi actif sur ${status.lanUrl}`, 'success');
        }).catch(err => {
            pushGlobalLog('SYSTEM', `⚠️ Erreur démarrage Hub LAN : ${err.message}`, 'warn');
        });
    } catch (err) {
        pushGlobalLog('SYSTEM', `⚠️ Erreur initialisation Hub LAN : ${err.message}`, 'warn');
    }
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
    if (lanServer) {
        lanServer.stop().catch(() => {});
    }
    if (rpcSyncIntervalId) {
        clearInterval(rpcSyncIntervalId);
        rpcSyncIntervalId = null;
    }
    for (const job of pendingBulkJobs.values()) {
        if (job.timeoutId) clearTimeout(job.timeoutId);
    }
    pendingBulkJobs.clear();
    globalShortcut.unregisterAll();
});