// ============================================================================
// Aether Core : Session Store (Multi-Account Headless Chromium Partitions)
// Fichier : src/core/session-store.js
// ============================================================================

const { session, BrowserWindow } = require('electron');
const { EventEmitter } = require('events');

const SUPABASE_REF = 'cyrxjeppjqsxxjayfrur';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg';

class SessionStore extends EventEmitter {
    constructor() {
        super();
        /** @type {Map<string, Object>} accountId -> Context */
        this.accounts = new Map();
        this.mainAccountId = null;
        /** @type {Map<string, Promise<Object|null>>} */
        this._refreshLocks = new Map();
        /** @type {Set<string>} */
        this._writingCookies = new Set();
        this._autoRefreshTimer = null;
    }

    static getStealthUserAgent() {
        const chromeVersion = process.versions.chrome || '130.0.6723.92';
        return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
    }

    static getMajorChromeVersion() {
        return (process.versions.chrome || '130.0.0.0').split('.')[0];
    }

    static decodeJwtPayload(token) {
        try {
            const clean = String(token || '').replace(/^Bearer\s+/i, '').trim();
            const parts = clean.split('.');
            if (parts.length < 2) return null;
            const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            return JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
        } catch {
            return null;
        }
    }

    /**
     * Enregistre et initialise une partition isolée pour un compte (sans aucune WebView).
     */
    registerAccount(accountId, { isMain = false, label = '', username = '', userId = null } = {}) {
        if (this.accounts.has(accountId)) {
            const existing = this.accounts.get(accountId);
            if (isMain) this.mainAccountId = accountId;
            if (username) existing.username = username;
            if (userId) existing.configuredUserId = userId;
            return existing;
        }

        const partitionName = `persist:account_${accountId}`;
        const accSession = session.fromPartition(partitionName, { cache: true });
        const stealthUA = SessionStore.getStealthUserAgent();
        const majorVer = SessionStore.getMajorChromeVersion();

        accSession.setUserAgent(stealthUA);

        if (!accSession.__aetherHeadersConfigured) {
            accSession.__aetherHeadersConfigured = true;
            accSession.webRequest.onBeforeSendHeaders((details, callback) => {
                const headers = { ...details.requestHeaders };
                headers['User-Agent'] = stealthUA;

                // Client Hints Chrome stricts pour immunité Cloudflare / Turnstile
                const cleanChUa = `"Chromium";v="${majorVer}", "Google Chrome";v="${majorVer}", "Not?A_Brand";v="99"`;
                headers['sec-ch-ua'] = cleanChUa;
                headers['sec-ch-ua-mobile'] = '?0';
                headers['sec-ch-ua-platform'] = '"Windows"';

                const isWikiM = details.url.includes('wiki-masters.com');
                if (!headers['sec-fetch-dest']) headers['sec-fetch-dest'] = 'empty';
                if (!headers['sec-fetch-mode']) headers['sec-fetch-mode'] = 'cors';
                headers['sec-fetch-site'] = isWikiM ? 'same-origin' : 'cross-site';

                // Nettoyage des en-têtes trahissant un wrapper Electron
                delete headers['X-Requested-With'];
                delete headers['x-requested-with'];

                callback({ cancel: false, requestHeaders: headers });
            });
        }

        let cookieDebounce = null;
        const cookieHandler = (event, cookie, cause, removed) => {
            if (this._writingCookies.has(accountId)) return;
            if (!removed && cookie.name.startsWith('sb-') && cookie.name.includes('auth-token')) {
                clearTimeout(cookieDebounce);
                cookieDebounce = setTimeout(async () => {
                    const auth = await this.extractAuth(accountId);
                    if (auth) this.emit('auth-updated', { accountId, auth });
                }, 250);
            }
        };
        accSession.cookies.on('changed', cookieHandler);

        const accountCtx = {
            id: accountId,
            label: label || accountId,
            username: username || label || accountId,
            configuredUserId: userId || null,
            isMain: Boolean(isMain || !this.mainAccountId),
            partitionName,
            session: accSession,
            authCache: null,
            stats: { packs_remaining: 0, wikibidous_balance: 0 },
            cardsCache: [],
            cleanup: async (clearStorage = false) => {
                clearTimeout(cookieDebounce);
                accSession.cookies.removeListener('changed', cookieHandler);
                if (clearStorage) await accSession.clearStorageData();
            }
        };

        if (accountCtx.isMain) this.mainAccountId = accountId;
        this.accounts.set(accountId, accountCtx);
        return accountCtx;
    }

    /**
     * Lit et réassemble les cookies SSR Supabase bruts sans rejeter les JWT expirés.
     */
    async _readRawAuthCookies(ctx) {
        if (!ctx?.session) return null;

        let allCookies = await ctx.session.cookies.get({ url: 'https://www.wiki-masters.com' });
        if (!allCookies || allCookies.length === 0) {
            allCookies = await ctx.session.cookies.get({ domain: 'wiki-masters.com' });
        }
        if (!allCookies || allCookies.length === 0) {
            const rawAll = await ctx.session.cookies.get({});
            allCookies = rawAll.filter(c => c.name.startsWith('sb-') && c.name.includes('auth-token'));
        }

        const parts = {};
        for (const c of allCookies) {
            if (c.name.startsWith('sb-') && c.name.includes('auth-token')) {
                parts[c.name] = decodeURIComponent(c.value);
            }
        }

        const getChunkIndex = (name) => {
            const m = name.match(/\.(\d+)$/);
            return m ? parseInt(m[1], 10) : 0;
        };
        const keys = Object.keys(parts).sort((a, b) => getChunkIndex(a) - getChunkIndex(b));
        if (keys.length === 0) return null;

        const combined = keys.map(k => parts[k]).join('');
        let parsed = null;

        if (combined.startsWith('base64-')) {
            parsed = JSON.parse(Buffer.from(combined.slice(7), 'base64').toString('utf8'));
        } else {
            try {
                parsed = JSON.parse(combined);
            } catch {
                parsed = JSON.parse(Buffer.from(combined, 'base64').toString('utf8'));
            }
        }

        if (!parsed) return null;

        const accessToken = parsed.access_token || (Array.isArray(parsed) ? parsed[0] : null);
        const refreshToken = parsed.refresh_token || (Array.isArray(parsed) ? parsed[1] : null);
        const claims = accessToken ? SessionStore.decodeJwtPayload(accessToken) : null;

        return { allCookies, parsed, accessToken, refreshToken, claims };
    }

    /**
     * Extrait et réassemble les cookies SSR Supabase (sb-cyrxjeppjqsxxjayfrur-auth-token.0, .1...)
     */
    async extractAuth(accountId) {
        const ctx = this.accounts.get(accountId);
        if (!ctx) return null;

        try {
            const raw = await this._readRawAuthCookies(ctx);
            if (!raw?.accessToken) {
                ctx.authCache = null;
                return null;
            }

            const nowSec = Math.floor(Date.now() / 1000);

            // Auto-refresh proactif via mutex si le JWT expire dans moins de 120 secondes ou est déjà expiré
            if (raw.claims?.exp && (raw.claims.exp - nowSec < 120) && raw.refreshToken) {
                const refreshed = await this.refreshAuth(accountId);
                if (refreshed?.token && (!refreshed.exp || refreshed.exp > nowSec)) {
                    return refreshed;
                }
            }

            // CRITIQUE : Si le JWT est expiré et que le renouvellement n'a pas réussi, la session est morte
            if (raw.claims?.exp && raw.claims.exp <= nowSec) {
                console.warn(`[SessionStore] Session expirée pour ${accountId}. Reconnexion requise.`);
                ctx.authCache = null;
                return null;
            }

            const cookieHeader = raw.allCookies.map(c => `${c.name}=${c.value}`).join('; ');

            ctx.authCache = {
                accountId,
                token: raw.accessToken,
                refreshToken: raw.refreshToken,
                cookieHeader,
                userId: raw.claims?.sub || raw.parsed.user?.id || ctx.configuredUserId || null,
                username: raw.claims?.user_metadata?.username || raw.parsed.user?.user_metadata?.username || ctx.username || ctx.label,
                exp: raw.claims?.exp || null,
                apikey: SUPABASE_ANON_KEY
            };

            return ctx.authCache;
        } catch (e) {
            console.warn(`[SessionStore] Erreur extractAuth pour ${accountId}:`, e.message);
            ctx.authCache = null;
            return null;
        }
    }

    /**
     * Réécrit les cookies SSR d'authentification Supabase dans la session Chromium du compte
     * avec expiration persistante (400 jours) et verrou d'écriture.
     */
    async _saveAuthCookies(accountIdOrSession, accSessionOrData, maybeAuthData) {
        let accountId = typeof accountIdOrSession === 'string' ? accountIdOrSession : null;
        let accSession = accountId ? accSessionOrData : accountIdOrSession;
        let authData = accountId ? maybeAuthData : accSessionOrData;

        if (!accSession || !authData) return;
        if (accountId) this._writingCookies.add(accountId);

        try {
            const rawJson = JSON.stringify(authData);
            const b64 = `base64-${Buffer.from(rawJson, 'utf8').toString('base64')}`;
            const CHUNK_SIZE = 3100;
            const cookieBaseName = `sb-${SUPABASE_REF}-auth-token`;
            const expirationDate = Math.floor(Date.now() / 1000) + (400 * 24 * 3600);

            // Supprimer les anciens cookies auth de la session sur www et root domain
            const existing = await accSession.cookies.get({ domain: 'wiki-masters.com' });
            for (const c of existing) {
                if (c.name.startsWith(cookieBaseName)) {
                    const host = (c.domain || '').replace(/^\./, '');
                    const removeUrls = new Set([
                        'https://www.wiki-masters.com',
                        'https://wiki-masters.com',
                        ...(host ? [`https://${host}`] : [])
                    ]);
                    for (const u of removeUrls) {
                        await accSession.cookies.remove(u, c.name).catch(() => {});
                    }
                }
            }

            // Écrire les chunks mis à jour avec expirationDate persistante
            if (b64.length <= CHUNK_SIZE) {
                await accSession.cookies.set({
                    url: 'https://www.wiki-masters.com',
                    name: `${cookieBaseName}.0`,
                    value: encodeURIComponent(b64),
                    domain: '.wiki-masters.com',
                    path: '/',
                    secure: true,
                    httpOnly: false,
                    sameSite: 'lax',
                    expirationDate
                });
            } else {
                let chunkIdx = 0;
                for (let i = 0; i < b64.length; i += CHUNK_SIZE) {
                    const chunk = b64.slice(i, i + CHUNK_SIZE);
                    await accSession.cookies.set({
                        url: 'https://www.wiki-masters.com',
                        name: `${cookieBaseName}.${chunkIdx}`,
                        value: encodeURIComponent(chunk),
                        domain: '.wiki-masters.com',
                        path: '/',
                        secure: true,
                        httpOnly: false,
                        sameSite: 'lax',
                        expirationDate
                    });
                    chunkIdx++;
                }
            }

            if (typeof accSession.cookies.flushStore === 'function') {
                await accSession.cookies.flushStore().catch(() => {});
            }
        } catch (e) {
            console.warn('[SessionStore] Échec écriture cookie auth-token:', e.message);
        } finally {
            if (accountId) this._writingCookies.delete(accountId);
        }
    }

    /**
     * Force le renouvellement du JWT Supabase pour un compte (protégé par mutex par accountId).
     */
    async refreshAuth(accountId) {
        const ctx = this.accounts.get(accountId);
        if (!ctx) return null;

        if (this._refreshLocks.has(accountId)) {
            return await this._refreshLocks.get(accountId);
        }

        const refreshPromise = (async () => {
            const raw = await this._readRawAuthCookies(ctx);
            if (!raw?.refreshToken) return ctx.authCache;

            const nowSec = Math.floor(Date.now() / 1000);
            try {
                const refreshUrl = `https://${SUPABASE_REF}.supabase.co/auth/v1/token?grant_type=refresh_token`;
                const res = await ctx.session.fetch(refreshUrl, {
                    method: 'POST',
                    headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ refresh_token: raw.refreshToken })
                });

                if (res.ok) {
                    const refreshed = await res.json();
                    if (refreshed?.access_token) {
                        const accessToken = refreshed.access_token;
                        const refreshToken = refreshed.refresh_token || raw.refreshToken;
                        const claims = SessionStore.decodeJwtPayload(accessToken);

                        let updatedParsed;
                        if (Array.isArray(raw.parsed)) {
                            updatedParsed = [accessToken, refreshToken, ...raw.parsed.slice(2)];
                        } else {
                            updatedParsed = {
                                ...raw.parsed,
                                access_token: accessToken,
                                refresh_token: refreshToken,
                                token_type: refreshed.token_type || raw.parsed.token_type || 'bearer',
                                expires_at: refreshed.expires_at ?? claims?.exp ?? raw.parsed.expires_at,
                                expires_in: refreshed.expires_in ?? raw.parsed.expires_in,
                                user: refreshed.user || raw.parsed.user
                            };
                        }

                        await this._saveAuthCookies(accountId, ctx.session, updatedParsed);

                        const updatedCookies = await ctx.session.cookies.get({ url: 'https://www.wiki-masters.com' });
                        const cookieHeader = (updatedCookies || raw.allCookies).map(c => `${c.name}=${c.value}`).join('; ');

                        ctx.authCache = {
                            accountId,
                            token: accessToken,
                            refreshToken,
                            cookieHeader,
                            userId: claims?.sub || updatedParsed.user?.id || ctx.configuredUserId || ctx.authCache?.userId || null,
                            username: claims?.user_metadata?.username || updatedParsed.user?.user_metadata?.username || ctx.authCache?.username || ctx.username || ctx.label,
                            exp: claims?.exp || null,
                            apikey: SUPABASE_ANON_KEY
                        };
                        this.emit('auth-updated', { accountId, auth: ctx.authCache });
                        console.log(`[SessionStore] JWT Supabase renouvelé avec succès pour ${accountId}`);
                        return ctx.authCache;
                    }
                } else {
                    const errSnippet = await res.text().catch(() => '');
                    console.warn(`[SessionStore] Supabase refresh HTTP ${res.status} pour ${accountId}: ${errSnippet.slice(0, 200)}`);
                }
            } catch (err) {
                console.warn(`[SessionStore] Échec refreshAuth pour ${accountId}:`, err.message);
            }

            if (raw.claims?.exp && raw.claims.exp > nowSec) {
                return ctx.authCache;
            }
            ctx.authCache = null;
            return null;
        })();

        this._refreshLocks.set(accountId, refreshPromise);
        try {
            return await refreshPromise;
        } finally {
            this._refreshLocks.delete(accountId);
        }
    }

    startAutoRefreshLoop(intervalMs = 35 * 60 * 1000) {
        this.stopAutoRefreshLoop();
        this._autoRefreshTimer = setInterval(async () => {
            for (const accId of this.accounts.keys()) {
                try {
                    const raw = await this._readRawAuthCookies(this.accounts.get(accId));
                    if (raw?.refreshToken) {
                        await this.refreshAuth(accId);
                    }
                } catch (_) {}
            }
        }, intervalMs);
        if (typeof this._autoRefreshTimer.unref === 'function') {
            this._autoRefreshTimer.unref();
        }
    }

    stopAutoRefreshLoop() {
        if (this._autoRefreshTimer) {
            clearInterval(this._autoRefreshTimer);
            this._autoRefreshTimer = null;
        }
    }

    async flushAllCookies() {
        for (const ctx of this.accounts.values()) {
            if (ctx?.session?.cookies?.flushStore) {
                await ctx.session.cookies.flushStore().catch(() => {});
            }
        }
    }

    /**
     * Exécute une requête HTTP via le moteur réseau Chromium de la partition du compte
     * (transmet automatiquement les cookies HttpOnly et le fingerprint TLS Chrome).
     */
    async partitionFetch(accountId, url, options = {}) {
        const ctx = this.accounts.get(accountId) || this.registerAccount(accountId);
        return await ctx.session.fetch(url, {
            ...options,
            credentials: 'include'
        });
    }

    /**
     * Ouvre uniquement une modale éphémère d'authentification (ou de résolution Turnstile)
     * qui se détruit automatiquement dès que le cookie ou token est capturé.
     */
    async openAuthModal(accountId, parentWindow = null) {
        const ctx = this.accounts.get(accountId) || this.registerAccount(accountId);
        return new Promise((resolve) => {
            const authWin = new BrowserWindow({
                width: 520,
                height: 720,
                parent: parentWindow || undefined,
                modal: false, // Non modal pour permettre le drag et focus sans bloquer l'OS
                autoHideMenuBar: true,
                title: `Connexion Compte — ${ctx.label}`,
                backgroundColor: '#090d16',
                webPreferences: {
                    partition: ctx.partitionName,
                    nodeIntegration: false,
                    contextIsolation: true,
                    sandbox: true,
                    webSecurity: true
                }
            });

            const ALLOWED_OAUTH_HOSTS = [
                'wiki-masters.com',
                'accounts.google.com',
                'discord.com',
                'supabase.co',
                'challenges.cloudflare.com',
                'github.com',
                'appleid.apple.com',
                'login.microsoftonline.com'
            ];
            const isAllowedAuthPopup = (rawUrl) => {
                try {
                    const parsed = new URL(rawUrl);
                    if (parsed.protocol !== 'https:') return false;
                    const host = parsed.hostname.toLowerCase();
                    return ALLOWED_OAUTH_HOSTS.some(h => host === h || host.endsWith(`.${h}`));
                } catch {
                    return false;
                }
            };

            // Préserve la partition isolée si un flux OAuth (Google, Discord) ouvre une fenêtre popup autorisée
            authWin.webContents.setWindowOpenHandler(({ url }) => {
                if (!isAllowedAuthPopup(url)) {
                    return { action: 'deny' };
                }
                return {
                    action: 'allow',
                    overrideBrowserWindowOptions: {
                        parent: authWin,
                        webPreferences: {
                            partition: ctx.partitionName,
                            nodeIntegration: false,
                            contextIsolation: true,
                            sandbox: true,
                            webSecurity: true
                        }
                    }
                };
            });

            let isResolved = false;
            const finishWithAuth = (auth) => {
                if (isResolved) return;
                isResolved = true;
                this.removeListener('auth-updated', onAuth);
                if (!authWin.isDestroyed()) authWin.close();
                resolve(auth);
            };

            const checkAndResolve = async () => {
                const auth = await this.extractAuth(accountId);
                if (auth?.token) {
                    finishWithAuth(auth);
                    return true;
                }
                return false;
            };

            const onAuth = ({ accountId: detectedId, auth }) => {
                if (detectedId === accountId && auth?.token) {
                    finishWithAuth(auth);
                }
            };

            this.on('auth-updated', onAuth);

            // Vérification proactive dès qu'on navigue hors de /login
            authWin.webContents.on('did-navigate', async (_, url) => {
                if (!url.includes('/login')) {
                    setTimeout(checkAndResolve, 500);
                }
            });

            authWin.on('closed', async () => {
                this.removeListener('auth-updated', onAuth);
                if (!isResolved) {
                    isResolved = true;
                    const finalAuth = await this.extractAuth(accountId);
                    resolve(finalAuth || ctx.authCache);
                }
            });

            authWin.loadURL('https://www.wiki-masters.com/login');
        });
    }

    getMainAccount() {
        return this.accounts.get(this.mainAccountId) || Array.from(this.accounts.values())[0] || null;
    }

    getAllAccountsSummary() {
        return Array.from(this.accounts.values()).map(ctx => ({
            id: ctx.id,
            label: ctx.label,
            isMain: ctx.isMain,
            partition: ctx.partitionName,
            userId: ctx.authCache?.userId || ctx.configuredUserId || null,
            username: ctx.authCache?.username || ctx.username || ctx.label,
            authenticated: Boolean(ctx.authCache?.token),
            isAuthenticated: Boolean(ctx.authCache?.token),
            stats: ctx.stats,
            cardsCount: ctx.cardsCache.length
        }));
    }
}

module.exports = {
    SessionStore,
    SUPABASE_REF,
    SUPABASE_ANON_KEY
};