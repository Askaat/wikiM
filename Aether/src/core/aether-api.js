// ============================================================================
// Aether Core : Official WikiMasters Game API Client & Turnstile Solver
// Fichier : src/core/aether-api.js
// ============================================================================

const { BrowserWindow } = require('electron');
const { EventEmitter } = require('events');
const { computePriceStatsFromBucket } = require('./price-utils');

const WIKIM_BASE_URL = 'https://www.wiki-masters.com';

class AetherApiClient extends EventEmitter {
    /**
     * @param {import('./session-store').SessionStore} sessionStore
     */
    constructor(sessionStore) {
        super();
        this.sessionStore = sessionStore;
        this._turnstileLocks = new Map();
    }

    _sanitizeErrorText(text) {
        const clean = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return clean.slice(0, 240);
    }

    async _apiRequest(accountId, endpoint, { method = 'GET', body = null, headers = {}, attempt = 0, turnstileAttempt = 0, timeoutMs = 20000 } = {}) {
        const auth = await this.sessionStore.extractAuth(accountId);
        const url = endpoint.startsWith('http') ? endpoint : `${WIKIM_BASE_URL}${endpoint}`;

        const reqHeaders = {
            'Accept': '*/*',
            'Content-Type': 'application/json',
            ...headers
        };

        if (auth?.token) {
            reqHeaders['Authorization'] = `Bearer ${auth.token}`;
        }

        const res = await this.sessionStore.partitionFetch(accountId, url, {
            method,
            headers: reqHeaders,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeoutMs)
        });

        let payload = null;
        const text = await res.text();
        try {
            payload = text ? JSON.parse(text) : {};
        } catch {
            payload = { raw: text };
        }

        // 1. Détection prioritaire de Cloudflare Turnstile / Anti-Bot (y compris sur HTTP 403, 429 ou code dédié)
        if (
            payload?.human_verification_required === true ||
            payload?.code === 'human_verification_required' ||
            ((res.status === 403 || res.status === 429) && text.includes('human'))
        ) {
            if (turnstileAttempt >= 2) {
                throw new Error('Vérification anti-bot Turnstile requise de manière répétée.');
            }
            console.warn(`[Aether-API] Défi Turnstile requis sur ${endpoint} pour ${accountId}`);
            this.emit('turnstile-required', { accountId, endpoint });
            const solved = await this.solveTurnstileAndVerify(accountId);
            if (solved) {
                // Rejoue automatiquement la requête initiale après validation humaine
                return await this._apiRequest(accountId, endpoint, {
                    method,
                    body,
                    headers,
                    attempt: 0,
                    turnstileAttempt: turnstileAttempt + 1,
                    timeoutMs
                });
            }
            throw new Error('Vérification anti-bot Turnstile requise ou annulée.');
        }

        // 2. Détection du Rate-Limit 429 avec Backoff Exponentiel & Jitter (Anti-Ban)
        if (res.status === 429) {
            if (attempt >= 3) {
                throw new Error(`[Aether-API] Rate-limit 429 persistant sur ${endpoint} après 3 tentatives. Cadence suspendue pour protéger votre compte.`);
            }

            const retryAfterHeader = res.headers.get('retry-after');
            let baseDelay = 3200 * Math.pow(2, attempt); // 3.2s, 6.4s, 12.8s
            if (retryAfterHeader) {
                const parsedSec = parseInt(retryAfterHeader, 10);
                if (!isNaN(parsedSec) && parsedSec > 0) {
                    baseDelay = Math.max(baseDelay, parsedSec * 1000);
                }
            }
            const jitter = Math.floor(Math.random() * 800) + 400; // 400 à 1200ms de variation humaine
            const totalPause = baseDelay + jitter;

            console.warn(`[Aether-API] 429 Rate-limit sur ${endpoint} (Tentative ${attempt + 1}/3). Pause de sécurité de ${totalPause}ms...`);
            await new Promise(r => setTimeout(r, totalPause));
            return await this._apiRequest(accountId, endpoint, { method, body, headers, attempt: attempt + 1, turnstileAttempt, timeoutMs });
        }

        // 3. Détection de token expiré sur l'API Next.js (HTTP 401)
        if (res.status === 401 && attempt === 0) {
            console.warn(`[Aether-API] 401 Non autorisé sur ${endpoint}. Tentative de rafraîchissement auth...`);
            const refreshed = await this.sessionStore.refreshAuth(accountId);
            if (refreshed?.token) {
                return await this._apiRequest(accountId, endpoint, { method, body, headers, attempt: 1, turnstileAttempt, timeoutMs });
            }
        }

        if (!res.ok) {
            const errMsg = this._sanitizeErrorText(payload?.error || payload?.message || text);
            throw new Error(`Aether API [${method} ${endpoint}] (${res.status}): ${errMsg}`);
        }

        return payload;
    }

    // ========================================================================
    // 1. OUVERTURE DE PAQUETS & RÉSOLUTION TURNSTILE (/api/human-check)
    // ========================================================================

    async openPack(accountId) {
        const result = await this._apiRequest(accountId, '/api/packs/open', { method: 'POST' });
        const ctx = this.sessionStore.accounts.get(accountId);
        if (ctx && typeof result.packs_remaining === 'number') {
            const prevPacks = Number(ctx.stats?.packs_remaining ?? 0);
            ctx.stats.packs_remaining = result.packs_remaining;
            if (result.packs_last_regen_at) {
                ctx.stats.packs_last_regen_at = result.packs_last_regen_at;
            } else if (result.packs_remaining < 10 && (prevPacks >= 10 || !ctx.stats.packs_last_regen_at)) {
                ctx.stats.packs_last_regen_at = new Date().toISOString();
            }
        }
        this.emit('pack-opened', { accountId, result });
        return result;
    }

    async submitHumanCheck(accountId, turnstileToken) {
        return await this._apiRequest(accountId, '/api/human-check', {
            method: 'POST',
            body: { token: turnstileToken }
        });
    }

    /**
     * Ouvre une mini-fenêtre dédiée à la résolution du widget Turnstile Cloudflare,
     * sans page 404, capture le token et valide automatiquement auprès de l'API.
     */
    async solveTurnstileAndVerify(accountId) {
        const ctx = this.sessionStore.accounts.get(accountId);
        if (!ctx) return false;

        if (this._turnstileLocks.has(accountId)) {
            return await this._turnstileLocks.get(accountId);
        }

        const lockPromise = new Promise((resolve) => {
            const solverWin = new BrowserWindow({
                width: 440,
                height: 340,
                title: `Vérification Anti-Bot Aether (${ctx.label})`,
                backgroundColor: '#070a12',
                autoHideMenuBar: true,
                alwaysOnTop: true,
                webPreferences: {
                    partition: ctx.partitionName,
                    nodeIntegration: false,
                    contextIsolation: true,
                    sandbox: true,
                    webSecurity: true
                }
            });

            solverWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

            let resolved = false;
            const finish = (ok) => {
                if (resolved) return;
                resolved = true;
                clearInterval(checkInterval);
                if (!solverWin.isDestroyed()) solverWin.close();
                resolve(ok);
            };

            const injectTurnstile = () => {
                if (solverWin.isDestroyed()) return;
                solverWin.webContents.executeJavaScript(`
                    (() => {
                        document.title = 'Vérification Cloudflare Turnstile';
                        document.body.style.margin = '0';
                        document.body.style.background = '#070a12';
                        document.body.innerHTML = \`
                            <div style="background:#070a12;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;font-family:system-ui,-apple-system,sans-serif;gap:12px;padding:20px;box-sizing:border-box;">
                                <div style="font-size:26px;">🛡️</div>
                                <h3 style="margin:0;font-size:15px;color:#fbbf24;font-weight:700;">Contrôle Anti-Bot Aether</h3>
                                <p style="margin:0;font-size:11px;color:#94a3b8;text-align:center;">Cochez la case Cloudflare ci-dessous pour valider la session :</p>
                                <div id="turnstile-box" style="margin-top:6px;"></div>
                            </div>
                        \`;
                        if (!document.getElementById('turnstile-script')) {
                            const s = document.createElement('script');
                            s.id = 'turnstile-script';
                            s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
                            s.async = true;
                            s.onload = () => {
                                if (window.turnstile && typeof window.turnstile.render === 'function') {
                                    window.turnstile.render('#turnstile-box', {
                                        sitekey: '0x4AAAAAAEW_2IAWonrk_N5i',
                                        callback: (t) => {
                                            window._aetherTurnstileToken = t;
                                        }
                                    });
                                }
                            };
                            document.head.appendChild(s);
                        }
                    })();
                `).catch(() => {});
            };

            solverWin.webContents.on('did-finish-load', injectTurnstile);

            let submitting = false;
            const checkInterval = setInterval(async () => {
                if (submitting || resolved) return;
                if (solverWin.isDestroyed()) {
                    clearInterval(checkInterval);
                    return;
                }
                try {
                    const token = await solverWin.webContents.executeJavaScript(`
                        (() => {
                            if (window._aetherTurnstileToken) return window._aetherTurnstileToken;
                            const input = document.querySelector('input[name="cf-turnstile-response"]');
                            return input && input.value ? input.value : null;
                        })();
                    `);
                    if (token) {
                        submitting = true;
                        try {
                            await this.submitHumanCheck(accountId, token);
                            finish(true);
                        } catch (submitErr) {
                            console.warn(`[Aether-API] Échec submitHumanCheck (${accountId}):`, submitErr.message);
                            finish(false);
                        }
                    }
                } catch (_) {}
            }, 350);

            solverWin.on('closed', () => {
                finish(false);
            });

            // Charge la racine officielle WikiMasters (évite toute route 404)
            solverWin.loadURL(`${WIKIM_BASE_URL}/`);
        }).finally(() => {
            this._turnstileLocks.delete(accountId);
        });

        this._turnstileLocks.set(accountId, lockPromise);
        return await lockPromise;
    }

    // ========================================================================
    // 2. RECYCLAGE / DÉFAUSSE EXPRESS PAR LOTS DE 50
    // ========================================================================

    async bulkDiscardCards(accountId, userCardIds = []) {
        const BATCH_SIZE = 50;
        const responses = [];

        for (let i = 0; i < userCardIds.length; i += BATCH_SIZE) {
            const chunk = userCardIds.slice(i, i + BATCH_SIZE);
            const res = await this._apiRequest(accountId, '/api/user-cards/bulk-discard', {
                method: 'POST',
                body: { card_ids: chunk }
            });
            responses.push(res);
        }

        return { ok: true, discardedCount: userCardIds.length, responses };
    }

    // ========================================================================
    // 3. ÉCHANGES INTELLIGENTS & AMIS
    // ========================================================================

    async getFriends(accountId) {
        return await this._apiRequest(accountId, '/api/friends', { method: 'GET' });
    }

    async getPartnerCollectionStats(accountId, username, sort = 'rarity') {
        return await this._apiRequest(
            accountId,
            `/api/profile/${encodeURIComponent(username)}/collection?page=0&stats=1&sort=${encodeURIComponent(sort)}`,
            { method: 'GET' }
        );
    }

    async createTrade(accountId, tradePayload) {
        const itemsCount = Array.isArray(tradePayload.items) ? tradePayload.items.length : 0;
        if (itemsCount > 100) {
            throw new Error(`Limite de 100 cartes par échange dépassée (${itemsCount} items).`);
        }

        return await this._apiRequest(accountId, '/api/trades', {
            method: 'POST',
            headers: {
                'x-wiki-calendar-tz': Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris'
            },
            body: tradePayload
        });
    }

    async respondToTrade(accountId, tradeId, action) {
        return await this._apiRequest(accountId, `/api/trades/${encodeURIComponent(tradeId)}`, {
            method: 'PATCH',
            headers: {
                'x-wiki-calendar-tz': Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris'
            },
            body: { action }
        });
    }

    async getTrades(accountId, { active = true } = {}) {
        const query = active ? '?active=1' : '';
        return await this._apiRequest(accountId, `/api/trades${query}`, { method: 'GET' });
    }

    // ========================================================================
    // 4. MARCHÉ, HISTORIQUE DES PRIX, CATALOGUE CARTES & VENTE EXPRESS -70%
    // ========================================================================

    async getMarketplace(accountId, { page = 1, limit = 50, sort = 'recent', mine = 1, q = '', rarities = [] } = {}) {
        const params = new URLSearchParams({
            page: String(page),
            limit: String(limit),
            sort: String(sort)
        });
        if (mine === 1 || mine === true || mine === '1') {
            params.set('mine', '1');
        }
        if (q && String(q).trim()) {
            params.set('q', String(q).trim());
        }
        if (Array.isArray(rarities)) {
            for (const r of rarities) {
                if (r && r !== 'ALL') params.append('rarity', String(r));
            }
        }
        return await this._apiRequest(accountId, `/api/marketplace?${params.toString()}`, { method: 'GET' });
    }

    async getMarketplaceMine(accountId) {
        return await this._apiRequest(accountId, '/api/marketplace/mine', { method: 'GET' });
    }

    async getAuctionDetail(accountId, auctionId) {
        return await this._apiRequest(accountId, `/api/marketplace/${encodeURIComponent(auctionId)}`, { method: 'GET' });
    }

    async repriceAuction(accountId, auctionId, newBaseAmount) {
        return await this._apiRequest(accountId, `/api/marketplace/${encodeURIComponent(auctionId)}/reprice`, {
            method: 'POST',
            body: { new_base_amount: Number(newBaseAmount) }
        });
    }

    async settleAuction(accountId, auctionId) {
        return await this._apiRequest(accountId, `/api/marketplace/${encodeURIComponent(auctionId)}/settle`, {
            method: 'POST'
        });
    }

    async cancelAuction(accountId, auctionId) {
        return await this._apiRequest(accountId, `/api/marketplace/${encodeURIComponent(auctionId)}`, {
            method: 'DELETE'
        });
    }

    async getCardPriceHistory(accountId, cardId, rarity = null) {
        const data = await this._apiRequest(
            accountId,
            `/api/marketplace/cards/${encodeURIComponent(cardId)}/price-history`,
            { method: 'GET' }
        );

        const rawByRarity = data?.by_rarity && typeof data.by_rarity === 'object' ? data.by_rarity : {};
        const normalizedByRarity = {};
        const statsByRarity = {};

        for (const [key, bucket] of Object.entries(rawByRarity)) {
            const normKey = String(key || '').trim().toUpperCase();
            if (!normKey) continue;
            normalizedByRarity[normKey] = bucket;
            statsByRarity[normKey] = computePriceStatsFromBucket(bucket);
        }

        const availableRarities = Object.keys(normalizedByRarity);
        const reqRarity = rarity ? String(rarity).trim().toUpperCase() : null;

        let resolvedRarity = null;
        let bucketStats = null;
        if (reqRarity) {
            resolvedRarity = reqRarity;
            bucketStats = statsByRarity[reqRarity] || computePriceStatsFromBucket(null);
        } else {
            resolvedRarity = availableRarities[0] || null;
            bucketStats = resolvedRarity ? statsByRarity[resolvedRarity] : computePriceStatsFromBucket(null);
        }

        return {
            cardId,
            rarity: resolvedRarity,
            computedAt: data?.computed_at || null,
            byRarity: normalizedByRarity,
            statsByRarity,
            avgPrice: bucketStats.avgPrice,
            minPrice: bucketStats.minPrice,
            maxPrice: bucketStats.maxPrice,
            volume30d: bucketStats.volume30d,
            totalVolume: bucketStats.totalVolume,
            weekly: bucketStats.weekly,
            monthly: bucketStats.monthly,
            raw: data
        };
    }

    async getCardSalesSummary(accountId, cardId, rarity = null) {
        const query = rarity ? `?rarity=${encodeURIComponent(rarity)}` : '';
        const sales = await this._apiRequest(
            accountId,
            `/api/marketplace/cards/${encodeURIComponent(cardId)}/sales${query}`,
            { method: 'GET' }
        );

        const recent = Array.isArray(sales?.recent)
            ? sales.recent
            : (Array.isArray(sales) ? sales : (sales?.sales || []));
        const summary = sales?.summary || null;

        let avgPrice = 0;
        if (recent.length > 0) {
            const validAmounts = recent
                .map(s => Number(s.final_price ?? s.amount ?? s.price ?? 0))
                .filter(n => n > 0);
            if (validAmounts.length > 0) {
                avgPrice = Math.round(validAmounts.reduce((a, b) => a + b, 0) / validAmounts.length);
            }
        }

        if (avgPrice === 0 && summary && typeof summary === 'object') {
            const pickVal = (v) => {
                if (typeof v === 'number' && v > 0) return Math.round(v);
                if (v && typeof v === 'object') {
                    const num = Number(v.average ?? v.median ?? v.avg ?? v.price ?? v.last_price ?? 0);
                    if (num > 0) return Math.round(num);
                }
                return 0;
            };
            if (rarity && summary[rarity] !== undefined) {
                avgPrice = pickVal(summary[rarity]);
            }
            if (avgPrice === 0) {
                const nums = Object.values(summary).map(pickVal).filter(n => n > 0);
                if (nums.length > 0) {
                    avgPrice = Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
                }
            }
        }

        return {
            recent,
            sales: recent,
            lastSalePrice: Number(recent[0]?.final_price ?? recent[0]?.amount ?? recent[0]?.price ?? 0),
            lastSaleAt: recent[0]?.settled_at || null,
            avgPrice,
            raw: sales
        };
    }

    async getEnrichedCardPrice(accountId, cardId, rarity = null) {
        const [hist, recentRes] = await Promise.all([
            this.getCardPriceHistory(accountId, cardId, rarity).catch(() => null),
            this.getCardSalesSummary(accountId, cardId, rarity).catch(() => null)
        ]);

        return {
            cardId,
            rarity: hist?.rarity || rarity || null,
            avgPrice: hist?.avgPrice || recentRes?.avgPrice || 0,
            minPrice: hist?.minPrice || 0,
            maxPrice: hist?.maxPrice || 0,
            lastSalePrice: recentRes?.lastSalePrice || 0,
            lastSaleAt: recentRes?.lastSaleAt || null,
            volume30d: hist?.volume30d || recentRes?.recent?.length || 0,
            totalVolume: hist?.totalVolume || 0,
            computedAt: hist?.computedAt || null,
            weekly: hist?.weekly || [],
            monthly: hist?.monthly || [],
            recent: recentRes?.recent || [],
            byRarity: hist?.byRarity || {},
            statsByRarity: hist?.statsByRarity || {}
        };
    }

    async getWikibidousBalance(accountId) {
        return await this._apiRequest(accountId, '/api/wikibidous', { method: 'GET' });
    }

    async searchGlobalCards(accountId, { q = '', page = 1, limit = 50, rarities = [] } = {}) {
        const params = new URLSearchParams({
            page: String(page),
            limit: String(limit)
        });
        if (q && String(q).trim()) params.set('q', String(q).trim());
        if (Array.isArray(rarities)) {
            for (const r of rarities) {
                if (r && r !== 'ALL') params.append('rarity', String(r));
            }
        }
        return await this._apiRequest(accountId, `/api/cards?${params.toString()}`, { method: 'GET' });
    }

    async getNotifications(accountId) {
        return await this._apiRequest(accountId, '/api/notifications', { method: 'GET' });
    }

    async placeBid(accountId, auctionId, amount) {
        return await this._apiRequest(accountId, `/api/marketplace/${encodeURIComponent(auctionId)}/bid`, {
            method: 'POST',
            body: { amount: Number(amount) }
        });
    }

    /**
     * Vente automatique à -70% du prix moyen sur 3h (Déstockage express)
     */
    async createFlashSaleMinus70(accountId, { userCardId, cardId, rarity = null, fallbackAvgPrice = 20 }) {
        const { avgPrice } = await this.getEnrichedCardPrice(accountId, cardId, rarity);
        const referencePrice = avgPrice > 0 ? avgPrice : fallbackAvgPrice;
        const baseAmount = Math.max(1, Math.round(referencePrice * 0.30));

        return await this._apiRequest(accountId, '/api/marketplace', {
            method: 'POST',
            body: {
                user_card_id: userCardId,
                starting_price: baseAmount,
                duration_hours: 3
            }
        });
    }
}

module.exports = { AetherApiClient, WIKIM_BASE_URL, computePriceStatsFromBucket };