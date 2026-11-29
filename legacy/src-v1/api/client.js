// ============================================================
// WikiM - API: Wiki-Masters Unified HTTP Client (SRP: Game API)
// ============================================================
(function(W) {
    'use strict';

    class WikiMHttpClient {
        constructor() {
            this.baseUrl = window.location.origin || 'https://wiki-masters.com';
        }

        async request(endpoint, options = {}) {
            const method = (options.method || 'GET').toUpperCase();
            const url = endpoint.startsWith('http') ? endpoint : `${this.baseUrl}${endpoint}`;
            const headers = {
                'Accept': 'application/json, text/plain, */*',
                'X-Requested-With': 'XMLHttpRequest',
                ...(options.headers || {})
            };

            if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
                headers['Content-Type'] = 'application/json';
            }

            const sendRequest = async () => {
                const gmXhr = (typeof GM_xmlhttpRequest !== 'undefined') ? GM_xmlhttpRequest : null;

                if (gmXhr) {
                    return new Promise((resolve, reject) => {
                        gmXhr({
                            method,
                            url,
                            headers,
                            data: (options.body && typeof options.body === 'object') ? JSON.stringify(options.body) : options.body,
                            onload: (res) => {
                                let data = null;
                                try { data = res.responseText ? JSON.parse(res.responseText) : null; }
                                catch (e) { data = res.responseText; }

                                // Interception anti-bot Cloudflare Turnstile / 403
                                if (W.WikiM?.services?.botGuard) {
                                    W.WikiM.services.botGuard.checkResponse(res.status, data);
                                }

                                if (res.status >= 200 && res.status < 300) {
                                    resolve(data);
                                } else {
                                    const err = new Error(`HTTP ${res.status}: ${res.statusText || 'Request failed'}`);
                                    err.status = res.status;
                                    err.data = data;
                                    reject(err);
                                }
                            },
                            onerror: (err) => reject(new Error(err?.error || 'Erreur réseau GM_xhr')),
                            ontimeout: () => reject(new Error('Timeout GM_xhr sur ' + endpoint))
                        });
                    });
                } else {
                    const fetchOpts = {
                        method,
                        headers,
                        credentials: 'same-origin',
                        body: (options.body && typeof options.body === 'object') ? JSON.stringify(options.body) : options.body
                    };
                    const res = await fetch(url, fetchOpts);
                    let data = null;
                    try { data = await res.json(); }
                    catch (e) { data = await res.text(); }

                    if (W.WikiM?.services?.botGuard) {
                        W.WikiM.services.botGuard.checkResponse(res.status, data);
                    }

                    if (!res.ok) {
                        const err = new Error(`HTTP ${res.status}: ${res.statusText}`);
                        err.status = res.status;
                        err.data = data;
                        throw err;
                    }
                    return data;
                }
            };

            // Utiliser la file d'attente résiliente si demandée
            if (options.useQueue !== false && W.WikiM?.services?.queue) {
                return W.WikiM.services.queue.enqueue(sendRequest, options.priority || 0);
            }

            return sendRequest();
        }

        // --- Raccourcis pour les routes officielles ---
        openPack(packType = 'standard') {
            return this.request('/api/packs/open', {
                method: 'POST',
                body: { pack_type: packType },
                priority: 10
            });
        }

        bulkDiscardCards(userCardIds = []) {
            if (!Array.isArray(userCardIds) || userCardIds.length === 0) {
                return Promise.resolve({ success: true, count: 0 });
            }
            return this.request('/api/user-cards/bulk-discard', {
                method: 'POST',
                body: { card_ids: userCardIds },
                priority: 5
            });
        }

        validateHumanCheck(payload = {}) {
            return this.request('/api/human-check', {
                method: 'POST',
                body: payload,
                useQueue: false // validation prioritaire hors file d'attente
            });
        }
    }

    const apiClient = new WikiMHttpClient();

    W.WikiM = W.WikiM || {};
    W.WikiM.api = W.WikiM.api || {};
    W.WikiM.api.client = apiClient;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
