// ============================================================
// WikiM - Module: Price Engine & Cache
// ============================================================
(function(W, WikiM) {
    'use strict';

    // ============================================================
    // CACHE PRIX (nouvelle structure allégée)
    // ============================================================
    const WM_PRICE_DATA_KEY = 'wmPriceData';
    const WM_PRICE_TS_KEY = 'wmPriceTs';

    window.wmPrices = {}; // { title: {L: 100, UR: 500} | "EMPTY" | "ERROR" }
    window.wmPriceTimestamps = {}; // { title: 1790198922000 }

    function wmLoadPriceCache() {
        try {
            const dataRaw = localStorage.getItem(WM_PRICE_DATA_KEY);
            const tsRaw = localStorage.getItem(WM_PRICE_TS_KEY);
            if (dataRaw) {
                const data = JSON.parse(dataRaw);
                for (const [k, v] of Object.entries(data)) window.wmPrices[k] = v;
            }
            if (tsRaw) {
                const ts = JSON.parse(tsRaw);
                for (const [k, v] of Object.entries(ts)) window.wmPriceTimestamps[k] = v;
            }
            console.log(`[WM-Price] ${Object.keys(window.wmPrices).length} prix chargés`);
            // Complète la mémoire avec les données IndexedDB en tâche de fond
            if (window.wmIDB) {
                window.wmIDB.getAll(window.wmIDB.stores.PRICES).then(items => {
                    if (Array.isArray(items)) {
                        let added = 0;
                        items.forEach(it => {
                            if (it && it.key) {
                                if (!window.wmPrices[it.key]) {
                                    window.wmPrices[it.key] = it.value;
                                    added++;
                                }
                                if (!window.wmPriceTimestamps[it.key]) {
                                    window.wmPriceTimestamps[it.key] = it.timestamp;
                                }
                            }
                        });
                        if (added > 0) {
                            console.log(`[WM-Price] 🚀 ${added} prix supplémentaires restaurés depuis IndexedDB`);
                            // Guard : ne pas re-render si un scan de prix est en cours
                            if (typeof window.renderPricesOnAllCards === 'function' && !window.wmPriceScanRunning) {
                                window.renderPricesOnAllCards();
                            }
                        }
                    }
                }).catch(() => {});
            }
        } catch (e) {
            console.warn('[WM-Price] Erreur chargement:', e);
        }
    }

    function compressPriceSummary(summary) {
        if (!summary || typeof summary !== 'object') return summary;
        const compressed = {};
        for (const [rarity, val] of Object.entries(summary)) {
            if (typeof val === 'number') {
                compressed[rarity] = val;
            } else if (val && typeof val.average === 'number') {
                compressed[rarity] = val.average;
            } else if (val && typeof val.price === 'number') {
                compressed[rarity] = val.price;
            }
        }
        return Object.keys(compressed).length > 0 ? compressed : "EMPTY";
    }

    function wmSavePriceToCache(title, data, uuid = null) {
        if (data === "LOADING" || data === "ERROR") return;

        const compressed = (typeof data === 'object' && data !== null) ? compressPriceSummary(data) : data;

        if (title) {
            const cleanTitle = String(title).trim();
            window.wmPrices[cleanTitle] = compressed;
            window.wmPriceTimestamps[cleanTitle] = Date.now();
        }

        if (uuid) {
            window.wmPrices[uuid] = compressed;
            window.wmPriceTimestamps[uuid] = Date.now();
        }

        // Sauvegarde data
        try {
            const existing = JSON.parse(localStorage.getItem(WM_PRICE_DATA_KEY) || '{}');
            if (title) existing[String(title).trim()] = compressed;
            if (uuid) existing[uuid] = compressed;
            localStorage.setItem(WM_PRICE_DATA_KEY, JSON.stringify(existing));
        } catch (e) { console.warn('[WM-Price] save data échoué:', e); }

        // Sauvegarde ts
        try {
            const existing = JSON.parse(localStorage.getItem(WM_PRICE_TS_KEY) || '{}');
            if (title) existing[String(title).trim()] = Date.now();
            if (uuid) existing[uuid] = Date.now();
            localStorage.setItem(WM_PRICE_TS_KEY, JSON.stringify(existing));
        } catch (e) { console.warn('[WM-Price] save ts échoué:', e); }

        // Sauvegarde asynchrone non-bloquante dans IndexedDB
        if (window.wmIDB) {
            const now = Date.now();
            if (title) {
                window.wmIDB.put(window.wmIDB.stores.PRICES, { key: String(title).trim(), value: compressed, timestamp: now }).catch(() => {});
            }
            if (uuid) {
                window.wmIDB.put(window.wmIDB.stores.PRICES, { key: uuid, value: compressed, timestamp: now }).catch(() => {});
            }
        }
    }

    /**
 * Renvoie le prix moyen d'une carte pour SA rareté possédée.
 * @param {string} titleOrUuid
 * @param {string} rarity
 * @returns {number|null}
 */
    function wmGetPriceFor(titleOrUuid, rarity) {
        const key = String(titleOrUuid || '').trim();
        const p = window.wmPrices[key];
        if (!p || typeof p !== 'object') return null;
        const v = p[rarity];
        if (typeof v === 'number') return v;
        if (v && typeof v.average === 'number') return v.average;
        return null;
    }

    const userCardIdCache = new Map();

    // ============================================================
    // FILE D'ATTENTE THROTTLED POUR ÉVITER LE RATE-LIMIT (429)
    // ============================================================
    const priceQueue = [];
    let isQueueProcessing = false;
    const QUEUE_DELAY_MS = 2000; // 2000ms (2s) sécurisé entre requêtes pour éviter 429
    let rateLimitBackoffUntil = 0;

    function enqueuePriceFetch(uuid, cardTitle) {
        if (!uuid) return;
        const cleanTitle = cardTitle ? String(cardTitle).trim() : '';

        // Si déjà en cache et valide (< 24h)
        const now = Date.now();
        const cached = window.wmPrices[uuid] || (cleanTitle ? window.wmPrices[cleanTitle] : null);
        const ts = window.wmPriceTimestamps[uuid] || (cleanTitle ? window.wmPriceTimestamps[cleanTitle] : 0);
        if (cached && cached !== "LOADING" && cached !== "ERROR" && (now - ts) < 259200000) {
            return;
        }

        // Si déjà dans la file ou en cours
        if (window.wmFetching.has(uuid)) return;
        if (priceQueue.some(item => item.uuid === uuid)) return;

        window.wmFetching.add(uuid);
        if (cleanTitle) window.wmPrices[cleanTitle] = "LOADING";
        window.wmPrices[uuid] = "LOADING";
        if (typeof window.renderPricesOnAllCards === 'function') {
            window.renderPricesOnAllCards();
        }

        priceQueue.push({ uuid, cardTitle: cleanTitle, attempt: 1 });
        processPriceQueue();
    }

    async function processSinglePriceItem(item) {
        const { uuid, cardTitle, attempt } = item;

        try {
            const res = await fetch(`https://www.wiki-masters.com/api/marketplace/cards/${uuid}/sales?scope=summary`, {
                credentials: "include",
                method: "GET",
                headers: { "Accept": "application/json" }
            });

            if (res.status === 429) {
                // Rate limit détecté ! Pause de 3 secondes et ré-empilement
                console.warn(`[WM-Price] ⏳ Rate-limit 429 détecté pour ${cardTitle || uuid}, mise en pause de 3s...`);
                rateLimitBackoffUntil = Date.now() + 3000;
                if (attempt < 3) {
                    priceQueue.unshift({ uuid, cardTitle, attempt: attempt + 1 });
                    processPriceQueue();
                } else {
                    window.wmPrices[uuid] = "ERROR";
                    if (cardTitle) window.wmPrices[cardTitle] = "ERROR";
                    window.wmFetching.delete(uuid);
                    if (typeof window.renderPricesOnAllCards === 'function') {
                        window.renderPricesOnAllCards();
                    }
                }
                return;
            }

            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const data = await res.json();
            const hasSales = data && Object.keys(data.summary || {}).length > 0;
            const finalData = hasSales ? data.summary : "EMPTY";
            const apiTitle = data.wikipedia_title || cardTitle;

            wmSavePriceToCache(apiTitle, finalData, uuid);
            window.wmFetching.delete(uuid);
            if (typeof window.renderPricesOnAllCards === 'function') {
                window.renderPricesOnAllCards();
            }

        } catch (e) {
            console.error(`[WM-Price] ⚠️ Échec prix pour ${cardTitle || uuid} (Essai ${attempt}/3):`, e.message);
            if (attempt < 3) {
                priceQueue.push({ uuid, cardTitle, attempt: attempt + 1 });
                processPriceQueue();
            } else {
                window.wmPrices[uuid] = "ERROR";
                if (cardTitle) window.wmPrices[cardTitle] = "ERROR";
                window.wmFetching.delete(uuid);
                if (typeof window.renderPricesOnAllCards === 'function') {
                    window.renderPricesOnAllCards();
                }
            }
        }
    }

    async function processPriceQueue() {
        if (isQueueProcessing) return;
        isQueueProcessing = true;

        while (priceQueue.length > 0) {
            const now = Date.now();
            if (now < rateLimitBackoffUntil) {
                await new Promise(r => setTimeout(r, rateLimitBackoffUntil - now));
            }

            const item = priceQueue.shift();
            if (!item) break;

            // Déclenche la requête en tâche de fond sans bloquer le dispatching
            processSinglePriceItem(item);

            // Respecte la cadence décidée entre les départs de requêtes
            await new Promise(r => setTimeout(r, QUEUE_DELAY_MS));
        }

        isQueueProcessing = false;
    }

    function fetchPricesBackground(uuid, cardTitle) {
        enqueuePriceFetch(uuid, cardTitle);
    }

    // ============================================================
    // SCANNER DE PRIX (parcours complet de la collection)
    // ============================================================
    let wmScanState = { running: false, cancelled: false };

    async function fetchAllCollectionCards(onProgress) {
        const PAGE_SIZE = 50;
        const all = [];
        const seenIds = new Set();
        let page = 0;
        const MAX_PAGES = 500;
        const MAX_FAILED_PAGES = 3; // abandonne après 3 pages consécutives en échec
        let consecutiveFailures = 0;

        while (page < MAX_PAGES) {
            if (wmScanState.cancelled || window.wmTagScanState?.cancelled) break;

            while (window.wmTagScanState?.paused && !window.wmTagScanState.cancelled) {
                await new Promise(r => setTimeout(r, 300));
            }
            if (window.wmTagScanState?.cancelled) break;
            if (wmScanState.cancelled) break;

            // ⬇️ Retry automatique sur chaque page
            let data = null;
            try {
                data = await window.withRetry(async () => {
                    const r = await fetch(`/api/my-collection?sort=rarity&page=${page}&stats=0`, {
                        credentials: 'include',
                        headers: { 'Accept': '*/*' }
                    });
                    if (!r.ok) {
                        throw new Error(`HTTP ${r.status}`);
                    }
                    return await r.json();
                }, {
                    label: `collection page ${page}`,
                    retries: 5,
                    baseDelay: 1500,
                    maxDelay: 15000,
                    shouldRetry: (err) => {
                        const msg = String(err.message);
                        // 401 = token expiré, inutile de retry
                        if (/HTTP 401/.test(msg)) return false;
                        return true;
                    }
                });
            } catch (e) {
                consecutiveFailures++;
                console.warn(`[WM-Scan] Page ${page} échouée définitivement (${consecutiveFailures}/${MAX_FAILED_PAGES}): ${e.message}`);
                if (onProgress) onProgress(`⚠️ Page ${page} échouée — retry global...`);
                // Si on a trop d'échecs consécutifs, on abandonne
                if (consecutiveFailures >= MAX_FAILED_PAGES) {
                    console.error(`[WM-Scan] Trop d'échecs consécutifs, arrêt.`);
                    if (onProgress) onProgress(`❌ Arrêt : ${consecutiveFailures} pages en échec`);
                    break;
                }
                // Sinon on attend un peu plus et on retente la MÊME page
                await new Promise(r => setTimeout(r, 3000 * consecutiveFailures));
                continue;
            }

            // Succès → reset le compteur d'échecs
            consecutiveFailures = 0;

            const items = Array.isArray(data?.collection) ? data.collection : [];
            if (items.length === 0) break;

            let newOnes = 0;
            for (const item of items) {
                const userCardId = item?.id;
                const cardId = item?.card?.id;
                const title = item?.card?.wikipedia_title || item?.wikipedia_title;
                if (!cardId || !title) continue;
                if (seenIds.has(cardId)) continue;
                seenIds.add(cardId);
                const desc = item?.card?.summary || item?.card?.description || item?.card?.extract || item?.summary || item?.description || item?.extract || '';
                all.push({
                    id: cardId,
                    userCardId: userCardId,
                    title: title,
                    rarity: item?.card?.rarity,
                    category: item?.card?.category || desc,
                    summary: desc,
                    description: desc
                });
                newOnes++;
            }

            if (onProgress) onProgress(`📄 Page ${page + 1} : ${all.length} cartes récupérées`);
            if (newOnes === 0) break;
            if (items.length < PAGE_SIZE) break;

            page++;
            await new Promise(r => setTimeout(r, 1500));
        }

        return all;
    }

    /**
 * Lance le scan complet : parcourt la collection, fetch les prix manquants/expirés.
 */
    async function runPriceScan() {
        if (wmScanState.running) return;
        wmScanState.running = true;
        wmScanState.cancelled = false;

        const btn = document.getElementById('wm-scan-prices-btn');
        const cancelBtn = document.getElementById('wm-scan-prices-cancel');
        const progress = document.getElementById('wm-scan-progress');

        if (btn) { btn.disabled = true; btn.textContent = '⏳ Scan en cours...'; }
        if (cancelBtn) cancelBtn.style.display = 'block';

        const setProgress = (txt) => { if (progress) progress.textContent = txt; };

        window.logToPanel('🔍 Démarrage du scan des prix...');
        setProgress('📥 Récupération de la collection...');

        let cards = [];
        try {
            cards = await fetchAllCollectionCards(txt => setProgress(txt));
        } catch (e) {
            window.logToPanel('❌ Erreur lors de la récupération de la collection');
            setProgress('❌ Erreur');
            wmScanState.running = false;
            if (btn) { btn.disabled = false; btn.textContent = '🔍 Scanner toute la collection'; }
            if (cancelBtn) cancelBtn.style.display = 'none';
            return;
        }

        window.logToPanel(`📦 ${cards.length} cartes dans la collection`);
        setProgress(`📦 ${cards.length} cartes — début du scan des prix...`);

        // Filtre : ne garde que celles qui ont besoin d'un fetch
        const now = Date.now();
        const toFetch = cards.filter(c => {
            const price = window.wmPrices[c.title];
            const ts = window.wmPriceTimestamps[c.title] || 0;
            const isStale = (now - ts) > 86400000;
            // Skip si prix valide et < 24h
            if (price && price !== "LOADING" && price !== "ERROR" && !isStale) return false;
            return true;
        });

        window.logToPanel(`🎯 ${toFetch.length} cartes à mettre à jour (${cards.length - toFetch.length} déjà à jour)`);

        let done = 0;
        let failed = 0;
        const DELAY_MS = 1000; // ← throttle entre chaque fetch

        for (const { id, title } of toFetch) {
            if (wmScanState.cancelled) {
                window.logToPanel('⏹️ Scan annulé par l\'utilisateur');
                break;
            }

            try {
                await window.withRetry(() => fetchPricesBackground(id, title), {
                    label: `prix "${title.slice(0, 20)}"`,
                    retries: 2,
                    baseDelay: 1500,
                    maxDelay: 5000
                });
                done++;
            } catch (e) {
                failed++;
                console.warn(`[WM-Scan] Prix échoué pour "${title}": ${e.message}`);
            }

            setProgress(`🎯 ${done + failed} / ${toFetch.length} — "${title.slice(0, 30)}"`);
            await new Promise(r => setTimeout(r, DELAY_MS));
        }

        // Fin
        const msg = `✅ Scan terminé : ${done} prix mis à jour${failed > 0 ? `, ${failed} échecs` : ''}`;
        window.logToPanel(msg);
        setProgress(msg);
        window.showWMToast(msg, failed === 0);

        wmScanState.running = false;
        wmScanState.cancelled = false;
        if (btn) { btn.disabled = false; btn.textContent = '🔍 Scanner toute la collection'; }
        if (cancelBtn) cancelBtn.style.display = 'none';
    }


    // ============================================================
    // MODAL HISTORIQUE DES VENTES & GRAPHIQUE DES PRIX (BYPASS PRO)
    // ============================================================

    const RARITY_COLORS = {
        'L': { bg: '#facc15', text: '#000', label: 'Légendaire' },
        'UR': { bg: '#a855f7', text: '#fff', label: 'Ultra Rare' },
        'SR': { bg: '#3b82f6', text: '#fff', label: 'Super Rare' },
        'R': { bg: '#10b981', text: '#fff', label: 'Rare' },
        'PC': { bg: '#06b6d4', text: '#000', label: 'Peu Commune' },
        'C': { bg: '#94a3b8', text: '#000', label: 'Commune' }
    };

    /**
     * Récupère l'historique des ventes résolues (settled_sold) pour une carte via Supabase PostgREST
     */
    async function fetchCardSalesHistory(cardId, limit = 100) {
        if (!cardId) return [];
        const path = `/rest/v1/auctions?card_id=eq.${encodeURIComponent(cardId)}&status=eq.settled_sold&select=id,final_price,base_amount,snapshot_rarity,is_shiny,settled_at,seller:seller_id(username),winner:winner_id(username)&order=settled_at.desc&limit=${limit}`;
        
        try {
            if (typeof window.supabaseRequest === 'function') {
                const data = await window.supabaseRequest('GET', path);
                if (Array.isArray(data)) return data;
            }
        } catch (e) {
            console.warn('[WM-PriceModal] supabaseRequest a échoué, essai fallback fetch...', e);
        }

        // Fallback fetch direct
        try {
            const auth = window.wmAuth || {};
            const ref = auth.ref || 'cyrxjeppjqsxxjayfrur';
            const apikey = auth.apikey || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg';
            const headers = { 'apikey': apikey, 'Accept': 'application/json' };
            if (auth.token) headers['Authorization'] = `Bearer ${auth.token}`;
            
            const res = await fetch(`https://${ref}.supabase.co${path}`, { headers });
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data)) return data;
            }
        } catch (e) {
            console.error('[WM-PriceModal] Erreur récupération ventes:', e);
        }
        return [];
    }

    /**
     * Ouvre la modale complète d'historique des prix façon WikiMasters Pro
     */
    async function openCardPriceHistoryModal(cardInfo = {}) {
        let { cardId, title, rarity, isShiny } = cardInfo;

        const existing = document.getElementById('wm-card-price-history-modal');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'wm-card-price-history-modal';
        overlay.style.cssText = `
            position: fixed; inset: 0; background: rgba(0, 0, 0, 0.78); backdrop-filter: blur(8px);
            z-index: 100060; display: flex; align-items: center; justify-content: center; padding: 20px;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            color: #f2f3f5; box-sizing: border-box;
        `;

        overlay.innerHTML = `
            <div style="background: #111214; border: 1px solid #2b2d31; border-radius: 16px; width: 100%; max-width: 660px; max-height: 90vh; overflow-y: auto; box-shadow: 0 25px 60px rgba(0,0,0,0.85); padding: 24px; position: relative; display: flex; flex-direction: column; gap: 18px;">
                <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;">
                    <div>
                        <h2 id="wm-ph-title" style="margin: 0; font-size: 22px; font-weight: 800; color: #fff; line-height: 1.2;">
                            ${escapeHtml(title || 'Carte')}
                        </h2>
                        <div id="wm-ph-badges" style="display: flex; align-items: center; gap: 8px; margin-top: 8px;">
                            <span id="wm-ph-rarity-pill" style="padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 800; text-transform: uppercase; background: #facc15; color: #000;">
                                ${escapeHtml(rarity || 'CARTE')}
                            </span>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <button type="button" id="wm-ph-btn-details" style="background: #2b2d31; color: #cbd5e1; border: none; border-radius: 8px; padding: 6px 14px; font-size: 12px; font-weight: 700; cursor: pointer;">
                            Détails
                        </button>
                        <button type="button" id="wm-ph-btn-market" style="background: #2dd4bf; color: #042f2e; border: none; border-radius: 8px; padding: 6px 14px; font-size: 12px; font-weight: 800; cursor: pointer;">
                            Marché
                        </button>
                        <button type="button" id="wm-ph-btn-close" style="background: transparent; border: none; color: #94a3b8; font-size: 22px; line-height: 1; cursor: pointer; padding: 0 4px; margin-left: 4px;">
                            ✕
                        </button>
                    </div>
                </div>

                <div id="wm-ph-content" style="display: flex; flex-direction: column; gap: 18px;">
                    <div style="text-align: center; padding: 40px 20px; color: #94a3b8; font-size: 14px;">
                        ⏳ Chargement des ventes en direct depuis Supabase...
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKeyDown); };
        const onKeyDown = (e) => { if (e.key === 'Escape') close(); };
        document.addEventListener('keydown', onKeyDown);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        overlay.querySelector('#wm-ph-btn-close').addEventListener('click', close);

        overlay.querySelector('#wm-ph-btn-market').addEventListener('click', () => {
            const queryTitle = title || '';
            close();
            if (typeof window.openMarketplaceMultiHubModal === 'function') {
                window.openMarketplaceMultiHubModal('market');
            } else {
                window.location.href = `/marketplace?q=${encodeURIComponent(queryTitle)}`;
            }
        });

        // 1. Résolution de cardId si absent
        if (!cardId && title) {
            try {
                if (typeof window.supabaseRequest === 'function') {
                    const cards = await window.supabaseRequest('GET', `/rest/v1/cards?wikipedia_title=eq.${encodeURIComponent(title)}&select=id,rarity`);
                    if (cards && cards[0]) {
                        cardId = cards[0].id;
                        if (!rarity && cards[0].rarity) rarity = cards[0].rarity;
                    }
                }
            } catch (e) {}
        }

        // Mise à jour badge rareté
        const rarityCfg = RARITY_COLORS[rarity] || { bg: '#94a3b8', text: '#000', label: rarity || 'Carte' };
        const rarityPill = overlay.querySelector('#wm-ph-rarity-pill');
        if (rarityPill) {
            rarityPill.style.background = rarityCfg.bg;
            rarityPill.style.color = rarityCfg.text;
            rarityPill.textContent = rarityCfg.label;
        }

        // 2. Fetch des ventes
        const sales = cardId ? await fetchCardSalesHistory(cardId, 100) : [];
        const contentEl = overlay.querySelector('#wm-ph-content');
        if (!contentEl) return;

        if (sales.length === 0) {
            contentEl.innerHTML = `
                <div style="background: #18191c; border: 1px solid #2b2d31; border-radius: 12px; padding: 36px 20px; text-align: center; color: #94a3b8;">
                    <div style="font-size: 32px; margin-bottom: 8px;">📭</div>
                    <div style="font-size: 15px; font-weight: 700; color: #f2f3f5;">Aucune vente enregistrée</div>
                    <div style="font-size: 12px; margin-top: 4px;">Aucune transaction terminée n'a été trouvée sur le marché pour cette carte.</div>
                </div>
            `;
            return;
        }

        // Calculs statistiques
        const prices = sales.map(s => Number(s.final_price) || 0).filter(p => p > 0);
        const totalVentes = sales.length;
        const dernierPrix = prices[0] || 0;
        const sum = prices.reduce((acc, p) => acc + p, 0);
        const moyennePrix = Math.round(sum / (prices.length || 1));
        const minPrix = Math.min(...prices);
        const maxPrix = Math.max(...prices);

        const formatWb = (val) => Number(val).toLocaleString('fr-FR');
        const formatWbBadge = (val) => `
            <span style="display:inline-flex;align-items:center;gap:4px;color:#2dd4bf;font-weight:800;">
                <span style="display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:#10b981;color:#000;font-size:9px;font-weight:900;">W</span>
                ${formatWb(val)}
            </span>
        `;

        // Construction du graphique SVG
        const chartHtml = generatePriceChartSvg(sales, moyennePrix, minPrix, maxPrix);

        // Construction des 10 dernières ventes
        const recentRows = sales.slice(0, 10).map(s => {
            const dateStr = s.settled_at ? new Date(s.settled_at).toLocaleDateString('fr-FR', {
                day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
            }) : 'Date inconnue';
            const sellerName = s.seller?.username || 'Vendeur';
            const winnerName = s.winner?.username || 'Acheteur';
            const auctionUrl = `https://www.wiki-masters.com/marketplace/${s.id}`;

            return `
                <div class="wm-ph-row" onclick="window.open('${auctionUrl}', '_blank')" style="display: flex; align-items: center; justify-content: space-between; padding: 12px 8px; border-bottom: 1px solid rgba(43, 45, 49, 0.6); cursor: pointer; transition: background 0.15s ease; border-radius: 6px;" title="Cliquer pour voir l'enchère (${sellerName} ➔ ${winnerName})">
                    <div style="display: flex; flex-direction: column; gap: 2px;">
                        <span style="color: #cbd5e1; font-size: 13px; font-weight: 500;">${escapeHtml(dateStr)}</span>
                        <span style="color: #64748b; font-size: 11px;">${escapeHtml(sellerName)} ➔ ${escapeHtml(winnerName)}</span>
                    </div>
                    <div>
                        ${formatWbBadge(s.final_price)}
                    </div>
                </div>
            `;
        }).join('');

        contentEl.innerHTML = `
            <div>
                <div style="font-size: 11px; font-weight: 800; color: #94a3b8; letter-spacing: 0.05em; text-transform: uppercase;">
                    ÉVOLUTION DES PRIX
                </div>

                <div style="display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-top: 10px;">
                    <div style="background: #18191c; border: 1px solid #2b2d31; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px;">
                        <span style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">VENTES</span>
                        <span style="font-size: 16px; font-weight: 800; color: #f2f3f5;">${totalVentes}</span>
                    </div>
                    <div style="background: #18191c; border: 1px solid #2b2d31; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px;">
                        <span style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">DERNIER</span>
                        <span style="font-size: 15px; font-weight: 800;">${formatWbBadge(dernierPrix)}</span>
                    </div>
                    <div style="background: #18191c; border: 1px solid #2b2d31; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px;">
                        <span style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">MOYENNE</span>
                        <span style="font-size: 15px; font-weight: 800;">${formatWbBadge(moyennePrix)}</span>
                    </div>
                    <div style="background: #18191c; border: 1px solid #2b2d31; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px;">
                        <span style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">MIN</span>
                        <span style="font-size: 15px; font-weight: 800;">${formatWbBadge(minPrix)}</span>
                    </div>
                    <div style="background: #18191c; border: 1px solid #2b2d31; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px;">
                        <span style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">MAX</span>
                        <span style="font-size: 15px; font-weight: 800;">${formatWbBadge(maxPrix)}</span>
                    </div>
                </div>

                <div style="margin-top: 14px; background: #141517; border: 1px solid #2b2d31; border-radius: 12px; padding: 16px 12px 10px 12px; position: relative;">
                    ${chartHtml}
                </div>
            </div>

            <div>
                <div style="font-size: 13px; font-weight: 800; color: #f2f3f5; margin-top: 6px;">
                    10 DERNIÈRES VENTES · <span style="color: ${rarityCfg.bg};">${rarityCfg.label}</span>
                </div>
                <div style="margin-top: 10px; border-top: 1px solid #2b2d31;">
                    ${recentRows}
                </div>
            </div>
        `;

        // Style hover lignes
        overlay.querySelectorAll('.wm-ph-row').forEach(r => {
            r.addEventListener('mouseenter', () => r.style.background = '#1e1f22');
            r.addEventListener('mouseleave', () => r.style.background = 'transparent');
        });
    }

    /**
     * Génère un graphique SVG interactif et fluide pour l'évolution des prix
     */
    function generatePriceChartSvg(sales, moyenne, min, max) {
        if (!sales || sales.length === 0) return '';

        // Inverser pour avoir l'ordre chronologique (du plus ancien au plus récent)
        const chronological = [...sales].reverse();
        const width = 600;
        const height = 180;
        const padX = 50;
        const padY = 25;
        const plotW = width - padX - 30;
        const plotH = height - padY * 2;

        const effectiveMin = 0;
        const effectiveMax = Math.max(max * 1.15, 100);

        const getY = (val) => height - padY - ((val - effectiveMin) / (effectiveMax - effectiveMin)) * plotH;
        const getX = (idx) => padX + (idx / Math.max(chronological.length - 1, 1)) * plotW;

        const points = chronological.map((s, idx) => ({
            x: getX(idx),
            y: getY(Number(s.final_price) || 0),
            price: Number(s.final_price) || 0,
            date: s.settled_at ? new Date(s.settled_at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '',
            rawDate: s.settled_at ? new Date(s.settled_at).toLocaleString('fr-FR') : '',
            seller: s.seller?.username || 'Inconnu',
            winner: s.winner?.username || 'Inconnu'
        }));

        const polylinePoints = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const moyY = getY(moyenne);

        // Dates clés sur l'axe X (première, médiane, dernière)
        const firstDate = points[0]?.date || '';
        const midDate = points[Math.floor(points.length / 2)]?.date || '';
        const lastDate = points[points.length - 1]?.date || '';

        // Cercles interactifs
        const circlesHtml = points.map((p, i) => `
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#2dd4bf" stroke="#111214" stroke-width="1.5" style="cursor: pointer; transition: transform 0.1s ease;">
                <title>${p.rawDate}&#10;Prix: ${p.price.toLocaleString('fr-FR')} WB&#10;Vendeur: ${p.seller}&#10;Acheteur: ${p.winner}</title>
            </circle>
        `).join('');

        return `
            <svg viewBox="0 0 ${width} ${height}" style="width: 100%; height: auto; display: block; overflow: visible;">
                <defs>
                    <linearGradient id="wmChartGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.3"/>
                        <stop offset="100%" stop-color="#2dd4bf" stop-opacity="0.0"/>
                    </linearGradient>
                </defs>

                <!-- Lignes de repère horizontales -->
                <line x1="${padX}" y1="${getY(0)}" x2="${width - 20}" y2="${getY(0)}" stroke="#2b2d31" stroke-width="1"/>
                <line x1="${padX}" y1="${getY(max)}" x2="${width - 20}" y2="${getY(max)}" stroke="#2b2d31" stroke-width="1" stroke-dasharray="3 3"/>
                <line x1="${padX}" y1="${moyY}" x2="${width - 20}" y2="${moyY}" stroke="#64748b" stroke-width="1" stroke-dasharray="4 4"/>

                <!-- Labels axe Y -->
                <text x="${padX - 8}" y="${getY(max) + 4}" fill="#64748b" font-size="10" font-weight="700" text-anchor="end">${Math.round(max)}</text>
                <text x="${padX - 8}" y="${moyY + 3}" fill="#94a3b8" font-size="10" font-weight="700" text-anchor="end">${moyenne}</text>
                <text x="${padX - 8}" y="${getY(0) + 3}" fill="#64748b" font-size="10" font-weight="700" text-anchor="end">0</text>
                <text x="${width - 15}" y="${moyY - 5}" fill="#94a3b8" font-size="9" font-weight="800" text-anchor="end">Moy ${moyenne}</text>

                <!-- Ligne de tendance cyan -->
                <polyline fill="none" stroke="#2dd4bf" stroke-width="2" points="${polylinePoints}" stroke-linecap="round" stroke-linejoin="round"/>

                <!-- Points de données -->
                ${circlesHtml}

                <!-- Labels axe X -->
                <text x="${padX}" y="${height - 4}" fill="#64748b" font-size="10" font-weight="600" text-anchor="start">${firstDate}</text>
                <text x="${padX + plotW / 2}" y="${height - 4}" fill="#64748b" font-size="10" font-weight="600" text-anchor="middle">${midDate}</text>
                <text x="${padX + plotW}" y="${height - 4}" fill="#64748b" font-size="10" font-weight="600" text-anchor="end">${lastDate}</text>
            </svg>
        `;
    }

    function escapeHtml(str) {
        if (!str) return '';
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    window.WM_PRICE_DATA_KEY = WM_PRICE_DATA_KEY;
    window.WM_PRICE_TS_KEY = WM_PRICE_TS_KEY;
    window.userCardIdCache = userCardIdCache;
    window.wmScanState = wmScanState;

    // --- Cross-module exports ---
    window.wmLoadPriceCache = WikiM.wmLoadPriceCache = wmLoadPriceCache;
    window.wmSavePriceToCache = WikiM.wmSavePriceToCache = wmSavePriceToCache;
    window.wmGetPriceFor = WikiM.wmGetPriceFor = wmGetPriceFor;
    window.fetchPricesBackground = WikiM.fetchPricesBackground = fetchPricesBackground;
    window.fetchAllCollectionCards = WikiM.fetchAllCollectionCards = fetchAllCollectionCards;
    window.runPriceScan = WikiM.runPriceScan = runPriceScan;
    window.fetchCardSalesHistory = WikiM.fetchCardSalesHistory = fetchCardSalesHistory;
    window.openCardPriceHistoryModal = WikiM.openCardPriceHistoryModal = openCardPriceHistoryModal;
})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window, window.WikiM = window.WikiM || {});
