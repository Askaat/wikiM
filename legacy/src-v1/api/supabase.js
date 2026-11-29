// ============================================================
// WikiM - API: PostgREST Supabase Dedicated Client (SRP: Supabase)
// ============================================================
(function(W) {
    'use strict';

    const SUPABASE_REF = 'cyrxjeppjqsxxjayfrur';
    const SUPABASE_URL = `https://${SUPABASE_REF}.supabase.co/rest/v1`;
    const SUPABASE_APIKEY_FALLBACK = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg';

    class WikiMSupabaseClient {
        constructor() {
            this.url = SUPABASE_URL;
            this.ref = SUPABASE_REF;
            this.fallbackKey = SUPABASE_APIKEY_FALLBACK;
        }

        getAuth() {
            const storeAuth = W.WikiM?.store?.state?.get('auth');
            const token = storeAuth?.token || W.wmAuth?.token || '';
            const apikey = storeAuth?.apikey || W.wmAuth?.apikey || this.fallbackKey;
            return {
                token: typeof token === 'string' ? token.replace(/^Bearer\s+/i, '').trim() : '',
                apikey
            };
        }

        async request(path, options = {}) {
            const { token, apikey } = this.getAuth();
            if (!token && typeof W.extractTokenFromCookies === 'function') {
                W.extractTokenFromCookies();
            }

            const method = (options.method || 'GET').toUpperCase();
            const fullUrl = path.startsWith('http') ? path : `${this.url}${path.startsWith('/') ? path : '/' + path}`;

            const headers = {
                'apikey': apikey,
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'Content-Profile': 'public',
                'Prefer': options.prefer || 'return=representation',
                ...(options.headers || {})
            };

            const send = () => {
                const gmXhr = (typeof GM_xmlhttpRequest !== 'undefined') ? GM_xmlhttpRequest : null;
                if (gmXhr) {
                    return new Promise((resolve, reject) => {
                        gmXhr({
                            method,
                            url: fullUrl,
                            headers,
                            data: (options.body && typeof options.body === 'object') ? JSON.stringify(options.body) : options.body,
                            onload: (res) => {
                                if (res.status === 204) {
                                    resolve(null);
                                } else if (res.status >= 200 && res.status < 300) {
                                    try { resolve(res.responseText ? JSON.parse(res.responseText) : null); }
                                    catch (e) { resolve(null); }
                                } else if (res.status === 401) {
                                    if (typeof W.extractTokenFromCookies === 'function') {
                                        W.extractTokenFromCookies();
                                    }
                                    reject(new Error(`HTTP 401: Non autorisé / JWT expiré`));
                                } else {
                                    reject(new Error(`HTTP ${res.status}: ${res.responseText}`));
                                }
                            },
                            onerror: () => reject(new Error('Erreur réseau Supabase')),
                            ontimeout: () => reject(new Error('Timeout Supabase sur ' + path))
                        });
                    });
                } else {
                    return fetch(fullUrl, {
                        method,
                        headers,
                        body: (options.body && typeof options.body === 'object') ? JSON.stringify(options.body) : options.body
                    }).then(async res => {
                        if (res.status === 204) return null;
                        if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
                        return res.json();
                    });
                }
            };

            if (options.retry !== false && typeof W.withRetry === 'function') {
                return W.withRetry(send, {
                    label: `Supabase ${method} ${path.split('?')[0]}`,
                    retries: options.retries || 3,
                    baseDelay: 1000
                });
            }

            return send();
        }

        async fetchUserCardsPaginated(userId, limit = 1000, offset = 0) {
            if (!userId) throw new Error('userId requis pour charger les cartes');
            const selectFields = 'id,user_id,card_id,obtained_at,is_favorite,tags,card:card_id(id,title,description,category,rarity,attack,defense,image_url)';
            const path = `/user_cards?select=${encodeURIComponent(selectFields)}&user_id=eq.${encodeURIComponent(userId)}&order=obtained_at.desc,id.desc&limit=${limit}&offset=${offset}`;
            return this.request(path, { prefer: 'count=exact' });
        }
    }

    const supabaseClient = new WikiMSupabaseClient();

    W.WikiM = W.WikiM || {};
    W.WikiM.api = W.WikiM.api || {};
    W.WikiM.api.supabase = supabaseClient;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
