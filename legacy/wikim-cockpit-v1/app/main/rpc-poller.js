/**
 * app/main/rpc-poller.js
 * Exécute les appels RPC Supabase (sync_profile_packs) dans le contexte réseau isolé
 * de chaque partition et fournit le backend natif pour GM_xmlhttpRequest.
 */
const { SUPABASE_REF, SUPABASE_ANON_KEY } = require('./session-manager');

/**
 * Exécute l'appel officiel POST /rest/v1/rpc/sync_profile_packs pour un compte donné
 * en utilisant sa propre session isolée et son token JWT.
 */
async function syncAccountProfilePacks(accountSession, authState) {
    if (!authState || !authState.token || !authState.userId) {
        return null;
    }

    const url = `https://${SUPABASE_REF}.supabase.co/rest/v1/rpc/sync_profile_packs`;
    const headers = {
        'accept': '*/*',
        'accept-language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
        'apikey': authState.apikey || SUPABASE_ANON_KEY,
        'authorization': `Bearer ${authState.token.replace(/^Bearer\s+/i, '').trim()}`,
        'content-profile': 'public',
        'content-type': 'application/json',
        'x-client-info': 'supabase-ssr/0.9.0 createBrowserClient'
    };

    const response = await accountSession.fetch(url, {
        method: 'POST',
        headers,
        referrer: 'https://www.wiki-masters.com/',
        body: JSON.stringify({ user_id: authState.userId }),
        credentials: 'include'
    });

    if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${errText.slice(0, 120)}`);
    }

    const data = await response.json();
    return data; // Contient packs_remaining, wikibidous_balance, username, pity_counter, etc.
}

/**
 * Polyfill natif côté Main Process pour GM_xmlhttpRequest (utilisé par src/network.js et src/sync.js).
 * Contourne CORS tout en utilisant la pile réseau de la partition du compte appelant.
 */
async function executeGmXmlHttpRequest(accountSession, reqOptions) {
    const { method = 'GET', url, headers = {}, data } = reqOptions;

    try {
        const fetchOpts = {
            method,
            headers: { ...headers },
            credentials: 'omit'
        };

        if (data !== undefined && data !== null && method !== 'GET' && method !== 'HEAD') {
            fetchOpts.body = typeof data === 'string' ? data : JSON.stringify(data);
        }

        const res = await accountSession.fetch(url, fetchOpts);
        const responseText = await res.text();

        const rawHeaders = [];
        res.headers.forEach((val, key) => {
            rawHeaders.push(`${key}: ${val}`);
        });

        return {
            ok: true,
            status: res.status,
            statusText: res.statusText,
            responseText,
            responseHeaders: rawHeaders.join('\r\n')
        };
    } catch (err) {
        return {
            ok: false,
            error: err.message || 'Network error'
        };
    }
}

module.exports = {
    syncAccountProfilePacks,
    executeGmXmlHttpRequest
};