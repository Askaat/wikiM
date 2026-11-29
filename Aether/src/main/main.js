// ============================================================================
// Aether Main Process : 100% Native Standalone Client (Zero-WebView + SQLite WAL)
// Fichier : Aether/src/main/main.js
// ============================================================================

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

// Furtivité anti-bot : Masquage total des drapeaux d'automatisation Chromium
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

const { SessionStore } = require('../core/session-store');
const { SupabaseClient } = require('../core/supabase-client');
const { AetherApiClient } = require('../core/aether-api');
const { SqliteOfflineStore } = require('../services/sqlite-store');
const { AltCascadeManager } = require('../services/alt-cascade');
const { LanTradeServer } = require('../services/lan-server');
const { TradeOptimizer } = require('../services/trade-optimizer');
const { GachaStatsService } = require('../services/gacha-stats');
const { registerIpcHandlers } = require('./ipc-router');

let mainWindow = null;
let sqliteStore = null;
let sessionStore = null;

async function bootstrapNativeApp() {
    // 1. Initialisation du Cache Local SQLite (Fast-Path 0 ms) sous userData/aether.db
    const dbPath = path.join(app.getPath('userData'), 'aether.db');
    sqliteStore = new SqliteOfflineStore({ dbPath });

    // 2. Initialisation du Cœur Multi-Comptes avec import des profils réels
    sessionStore = new SessionStore();

    const possibleAccountsPaths = [
        path.join(app.getPath('userData'), 'storage', 'accounts.json'),
        path.join(__dirname, '..', 'data', 'accounts.json'),
        path.join(app.getPath('appData'), 'WikiM Cockpit', 'storage', 'accounts.json')
    ];

    let loadedAccounts = [];
    for (const p of possibleAccountsPaths) {
        try {
            if (fs.existsSync(p)) {
                loadedAccounts = JSON.parse(fs.readFileSync(p, 'utf8'));
                if (Array.isArray(loadedAccounts) && loadedAccounts.length > 0) break;
            }
        } catch (_) {}
    }

    if (Array.isArray(loadedAccounts) && loadedAccounts.length > 0) {
        for (const acc of loadedAccounts) {
            sessionStore.registerAccount(acc.id, {
                isMain: acc.role === 'Principal',
                label: acc.label || acc.username,
                username: acc.username,
                userId: acc.userId
            });
        }
    } else {
        sessionStore.registerAccount('main', { isMain: true, label: 'Compte Principal' });
        sessionStore.registerAccount('alt_1', { isMain: false, label: 'Alt #1' });
        sessionStore.registerAccount('alt_2', { isMain: false, label: 'Alt #2' });
    }

    sessionStore.startAutoRefreshLoop();

    // 3. Hydratation 0 ms des comptes et inventaires en mémoire depuis SQLite au démarrage
    const cachedAccountsById = new Map(sqliteStore.getAccounts().map(a => [a.id, a]));
    const mainAccountId = sessionStore.getMainAccount()?.id || 'main';

    for (const [accId, ctx] of sessionStore.accounts.entries()) {
        const cachedAcc = cachedAccountsById.get(accId);
        if (cachedAcc) {
            ctx.stats = {
                packs_remaining: Number(cachedAcc.packs_remaining || 0),
                wikibidous_balance: Number(cachedAcc.wikibidous_balance || 0)
            };
        } else {
            sqliteStore.upsertAccount({
                id: accId,
                username: ctx.label || accId,
                wikibidous_balance: 0,
                packs_remaining: 0
            });
        }

        // Pré-chargement immédiat des cartes du compte depuis SQLite
        ctx.cardsCache = sqliteStore.getCollection({
            accountId: accId,
            includeAlts: true,
            mainAccountId
        });
    }

    const supabaseClient = new SupabaseClient(sessionStore);
    const aetherApi = new AetherApiClient(sessionStore);

    // Pré-hydratation du dictionnaire de prix depuis la table market_prices de SQLite
    const pricesCache = sqliteStore.getPricesMapObject();

    // 4. Initialisation des Services Métier
    const altCascade = new AltCascadeManager({
        getPrices: () => pricesCache,
        getAccountsState: () => {
            const mainCtx = sessionStore.getMainAccount();
            const alts = Array.from(sessionStore.accounts.values()).filter(a => !a.isMain);
            return {
                mainAccount: {
                    id: mainCtx?.authCache?.userId || mainCtx?.id,
                    username: mainCtx?.authCache?.username || mainCtx?.label,
                    partition: mainCtx?.partitionName,
                    cards: mainCtx?.cardsCache || []
                },
                altAccounts: alts.map(a => ({
                    id: a.authCache?.userId || a.id,
                    username: a.authCache?.username || a.label,
                    partition: a.partitionName,
                    cards: a.cardsCache || []
                }))
            };
        },
        executeTradeRequest: async (accountCtx, payload) => {
            const accId = Array.from(sessionStore.accounts.values())
                .find(a => a.partitionName === accountCtx.partition || a.id === accountCtx.id)?.id || 'main';
            return await aetherApi.createTrade(accId, payload);
        }
    });

    const lanServer = new LanTradeServer({
        port: 4242,
        altCascadeManager: altCascade,
        uiFilePath: path.join(__dirname, '..', 'ui', 'lan-web', 'index.html'),
        getPrices: () => pricesCache,
        getFriendsList: async () => await aetherApi.getFriends(mainAccountId),
        getHostAuth: () => {
            const main = sessionStore.getMainAccount();
            return {
                apikey: main?.authCache?.apikey,
                token: main?.authCache?.token,
                userId: main?.authCache?.userId || 'host-main',
                username: main?.authCache?.username || 'Hôte Aether',
                cookieHeader: main?.authCache?.cookieHeader
            };
        },
        fetchWithHostSession: async (url, options = {}) => {
            const main = sessionStore.getMainAccount();
            if (main && sessionStore.partitionFetch) {
                return await sessionSessionFetch(sessionStore, main.id, url, options);
            }
            return await fetch(url, options);
        }
    });

    const tradeOptimizer = new TradeOptimizer(() => pricesCache);
    const gachaStats = new GachaStatsService();

    // 5. Création de la Fenêtre Native Unique (Zéro WebContentsView externe)
    mainWindow = new BrowserWindow({
        width: 1480,
        height: 920,
        minWidth: 1100,
        minHeight: 720,
        title: 'Aether',
        backgroundColor: '#070a12',
        titleBarStyle: 'hiddenInset',
        autoHideMenuBar: true,
        icon: path.join(__dirname, '..', 'ui', 'assets', 'aether-icon.png'),
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false
        }
    });

    // 6. Enregistrement du routeur IPC avec sqliteStore injecté
    registerIpcHandlers({
        mainWindow,
        sessionStore,
        supabaseClient,
        aetherApi,
        sqliteStore,
        altCascade,
        lanServer,
        tradeOptimizer,
        gachaStats,
        pricesCache
    });

    await mainWindow.loadFile(path.join(__dirname, '..', 'ui', 'app.html'));

    // Démarrage automatique du Hub Wi-Fi port 4242 en tâche de fond
    try {
        await lanServer.start();
    } catch (err) {
        console.warn('[Main] Port 4242 déjà occupé ou erreur LAN :', err.message);
    }
}

async function sessionSessionFetch(sessionStore, accountId, url, options) {
    return await sessionStore.partitionFetch(accountId, url, options);
}

app.whenReady().then(bootstrapNativeApp);

app.on('before-quit', () => {
    if (sessionStore) {
        sessionStore.stopAutoRefreshLoop();
        sessionStore.flushAllCookies().catch(() => {});
    }
    if (sqliteStore) {
        sqliteStore.close();
    }
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});