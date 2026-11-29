/**
 * app/main/session-manager.js
 * Gestion stricte des partitions Chromium, assainissement des en-têtes pour Cloudflare Turnstile,
 * et surveillance en temps réel des cookies Supabase (sb-*-auth-token).
 */
const { session } = require('electron');

const SUPABASE_REF = 'cyrxjeppjqsxxjayfrur';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg';

/**
 * Construit un User-Agent Chrome Windows réaliste basé sur la version exacte de Chromium embarquée
 * en supprimant toute mention de "Electron/x.y.z" ou du nom de l'application.
 */
function getStealthUserAgent() {
    const chromeVersion = process.versions.chrome || '130.0.6723.92';
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

function getMajorChromeVersion() {
    return (process.versions.chrome || '130.0.0.0').split('.')[0];
}

/**
 * Décode un payload JWT Base64Url sans dépendance externe
 */
function decodeJwtPayload(token) {
    try {
        const clean = String(token || '').replace(/^Bearer\s+/i, '').trim();
        const parts = clean.split('.');
        if (parts.length < 2) return null;
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const json = Buffer.from(base64, 'base64').toString('utf8');
        return JSON.parse(json);
    } catch {
        return null;
    }
}

/**
 * Extrait et réassemble les cookies découpés Supabase SSR (sb-cyrxjeppjqsxxjayfrur-auth-token.0, .1, etc.)
 * directement depuis le CookieStore natif de la partition Chromium.
 * Gère le tri numérique des chunks, les formats JSON/Base64 et le rafraîchissement proactif du JWT expiré.
 */
async function extractSupabaseAuthFromPartition(AccountSession) {
    try {
        const allCookies = await AccountSession.cookies.get({ domain: 'wiki-masters.com' });
        const parts = {};

        for (const c of allCookies) {
            if (c.name.startsWith('sb-') && c.name.includes('auth-token')) {
                parts[c.name] = decodeURIComponent(c.value);
            }
        }

        // Tri numérique strict des chunks (.0, .1, ... .9, .10) pour éviter la corruption alphabétique
        const getChunkIndex = (name) => {
            const m = name.match(/\.(\d+)$/);
            return m ? parseInt(m[1], 10) : 0;
        };
        const keys = Object.keys(parts).sort((a, b) => getChunkIndex(a) - getChunkIndex(b));
        if (keys.length === 0) return null;

        const combined = keys.map(k => parts[k]).join('');
        let parsed = null;

        if (combined.startsWith('base64-')) {
            const json = Buffer.from(combined.slice(7), 'base64').toString('utf8');
            parsed = JSON.parse(json);
        } else {
            try {
                parsed = JSON.parse(combined);
            } catch {
                const json = Buffer.from(combined, 'base64').toString('utf8');
                parsed = JSON.parse(json);
            }
        }

        if (parsed) {
            let accessToken = parsed.access_token || (Array.isArray(parsed) ? parsed[0] : null);
            let refreshToken = parsed.refresh_token || (Array.isArray(parsed) ? parsed[1] : null);

            if (accessToken) {
                let claims = decodeJwtPayload(accessToken);

                // Auto-rafraîchissement proactif si le JWT expire dans moins de 90s et qu'un refresh_token est présent
                const nowSec = Math.floor(Date.now() / 1000);
                if (claims && claims.exp && (claims.exp - nowSec < 90) && refreshToken) {
                    try {
                        const refreshUrl = `https://${SUPABASE_REF}.supabase.co/auth/v1/token?grant_type=refresh_token`;
                        const res = await AccountSession.fetch(refreshUrl, {
                            method: 'POST',
                            headers: {
                                'apikey': SUPABASE_ANON_KEY,
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify({ refresh_token: refreshToken })
                        });
                        if (res.ok) {
                            const refreshed = await res.json();
                            if (refreshed && refreshed.access_token) {
                                accessToken = refreshed.access_token;
                                refreshToken = refreshed.refresh_token || refreshToken;
                                claims = decodeJwtPayload(accessToken);
                            }
                        }
                    } catch (_) {}
                }

                return {
                    token: accessToken,
                    refreshToken: refreshToken,
                    userId: claims?.sub || parsed.user?.id || null,
                    username: claims?.user_metadata?.username || parsed.user?.user_metadata?.username || null,
                    exp: claims?.exp || null,
                    apikey: SUPABASE_ANON_KEY
                };
            }
        }
    } catch (err) {
        // Ignoré silencieusement si le cookie est en cours d'écriture partielle
    }
    return null;
}

/**
 * Initialise et durcit une partition persistante pour un compte donné
 */
function createIsolatedAccountSession(accountId, onAuthDetected) {
    const partitionName = `persist:account_${accountId}`;
    const accSession = session.fromPartition(partitionName, { cache: true });

    const stealthUA = getStealthUserAgent();
    const majorVer = getMajorChromeVersion();

    accSession.setUserAgent(stealthUA);

    // 1. Assainissement des Client Hints pour Cloudflare Turnstile (une seule fois par partition)
    if (!accSession.__wikimHeadersConfigured) {
        accSession.__wikimHeadersConfigured = true;
        accSession.webRequest.onBeforeSendHeaders((details, callback) => {
            const headers = { ...details.requestHeaders };
            headers['User-Agent'] = stealthUA;

            // Remplacement chirurgical si Chromium envoie "Not?A_Brand" avec Electron
            if (headers['sec-ch-ua'] && headers['sec-ch-ua'].includes('Electron')) {
                headers['sec-ch-ua'] = `"Chromium";v="${majorVer}", "Google Chrome";v="${majorVer}", "Not?A_Brand";v="99"`;
            }
            if (headers['Sec-CH-UA'] && headers['Sec-CH-UA'].includes('Electron')) {
                headers['Sec-CH-UA'] = `"Chromium";v="${majorVer}", "Google Chrome";v="${majorVer}", "Not?A_Brand";v="99"`;
            }

            callback({ cancel: false, requestHeaders: headers });
        });
    }

    // 2. Autorisation explicite des permissions nécessaires aux challenges Cloudflare et au presse-papier
    if (!accSession.__wikimPermissionsConfigured) {
        accSession.__wikimPermissionsConfigured = true;
        accSession.setPermissionRequestHandler((webContents, permission, callback) => {
            const allowed = ['clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen'];
            callback(allowed.includes(permission));
        });
    }

    // 3. Surveillance temps réel des cookies d'authentification Supabase (avec gestion de désinscription)
    let cookieDebounce = null;
    const cookieHandler = (event, cookie, cause, removed) => {
        if (!removed && cookie.name.startsWith('sb-') && cookie.name.includes('auth-token')) {
            clearTimeout(cookieDebounce);
            cookieDebounce = setTimeout(async () => {
                const authData = await extractSupabaseAuthFromPartition(accSession);
                if (authData && typeof onAuthDetected === 'function') {
                    onAuthDetected(accountId, authData);
                }
            }, 250);
        }
    };
    accSession.cookies.on('changed', cookieHandler);

    return {
        partitionName,
        session: accSession,
        extractAuth: () => extractSupabaseAuthFromPartition(accSession),
        cleanup: async (clearStorage = false) => {
            clearTimeout(cookieDebounce);
            try {
                accSession.cookies.removeListener('changed', cookieHandler);
            } catch (_) {}
            if (clearStorage) {
                try {
                    await accSession.clearStorageData();
                } catch (e) {
                    console.warn(`[SessionManager] Erreur clearStorageData pour ${accountId}:`, e);
                }
            }
        }
    };
}

module.exports = {
    SUPABASE_REF,
    SUPABASE_ANON_KEY,
    getStealthUserAgent,
    decodeJwtPayload,
    createIsolatedAccountSession,
    extractSupabaseAuthFromPartition  // Requis par triage-ipc.js pour résoudre les sessions
};