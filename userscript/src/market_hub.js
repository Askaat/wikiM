// ============================================================
// WikiM Cockpit OS — Centre de Contrôle Multi-View (5 Modules)
// Chemin : src/market_hub.js
// - Vue 1 : Marché Néon & Multi-Search Avancé (Préchargement 6 pages, Zéro Auto-Fetch Prix, 3 boutons d'action)
// - Vue 2 : Suivi Actif des Enchères (Live Outbid Tracker : Meneur 🟢 / Dépassé 🔴 + Sync mine=1)
// - Vue 3 : Bulk Opener Progressif & Économie WB (Streaming temps réel + Valorisation L > UR > SR > R > PC > C)
// - Vue 4 : Smart Trade Multi-Comptes Côte à Côte (Comparateur collections + Équilibreur WB + Offre 1-Clic)
// - Vue 5 : Hub de Configuration Centralisé (Thème Cyberpunk personnalisable, Auto-Tags, Doublons, Rate-Limit)
// ============================================================
(function(W, WikiM) {
    'use strict';

    const OS_THEME_STORAGE_KEY = 'wmCockpitOsTheme_v1';
    const TRACKED_AUCTIONS_KEY = 'wmAuctionReminders';

    const RARITY_META = {
        'L':  { order: 6, label: 'L',  name: 'Légendaire',  bg: '#ef4444', text: '#ffffff', fallbackWb: 450 },
        'UR': { order: 5, label: 'UR', name: 'Ultra Rare',  bg: '#f59e0b', text: '#090d16', fallbackWb: 120 },
        'SR': { order: 4, label: 'SR', name: 'Super Rare',  bg: '#a855f7', text: '#ffffff', fallbackWb: 25 },
        'R':  { order: 3, label: 'R',  name: 'Rare',        bg: '#3b82f6', text: '#ffffff', fallbackWb: 8 },
        'PC': { order: 2, label: 'PC', name: 'Peu Commune', bg: '#06b6d4', text: '#090d16', fallbackWb: 3 },
        'C':  { order: 1, label: 'C',  name: 'Commune',     bg: '#64748b', text: '#ffffff', fallbackWb: 1 }
    };

    const DEFAULT_THEME = {
        preset: 'cyberpunk',
        neonPurple: '#a855f7',
        neonCyan: '#06b6d4',
        neonEmerald: '#10b981',
        bgDeep: '#090d16',
        preloadPages: 6
    };

    function loadOsTheme() {
        try {
            const raw = localStorage.getItem(OS_THEME_STORAGE_KEY);
            return raw ? { ...DEFAULT_THEME, ...JSON.parse(raw) } : { ...DEFAULT_THEME };
        } catch (e) {
            return { ...DEFAULT_THEME };
        }
    }

    function saveOsTheme(patch) {
        const merged = { ...loadOsTheme(), ...(patch || {}) };
        localStorage.setItem(OS_THEME_STORAGE_KEY, JSON.stringify(merged));
        applyThemeCssVariables(merged);
        return merged;
    }

    function applyThemeCssVariables(theme = loadOsTheme()) {
        const root = document.documentElement;
        root.style.setProperty('--wm-neon-purple', theme.neonPurple || '#a855f7');
        root.style.setProperty('--wm-neon-cyan', theme.neonCyan || '#06b6d4');
        root.style.setProperty('--wm-neon-emerald', theme.neonEmerald || '#10b981');
        root.style.setProperty('--wm-os-bg', theme.bgDeep || '#090d16');
    }

    function escapeHtml(str) {
        if (typeof window.escapeHtml === 'function') return window.escapeHtml(str);
        return String(str ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    /**
     * Formule officielle de mise minimale : max(ceil(1.1 * current_bid), current_bid + 1)
     */
    function computeMinNextBid(auction) {
        if (typeof window.getMinBid === 'function') return window.getMinBid(auction);
        if (auction.current_bid === null || auction.current_bid === undefined) {
            return Number(auction.base_amount) || 1;
        }
        const cb = Number(auction.current_bid);
        return Math.max(Math.ceil(1.1 * cb), cb + 1);
    }

    /**
     * Lecture STRICTE du cache local `window.wmPrices` (Zéro requête réseau automatique)
     */
    function getStrictCachedPrice(cardId, title, rarity) {
        if (typeof window.wmGetPriceFor !== 'function') return null;
        const byUuid = cardId ? window.wmGetPriceFor(cardId, rarity) : null;
        if (typeof byUuid === 'number' && !isNaN(byUuid)) return byUuid;
        const byTitle = title ? window.wmGetPriceFor(title, rarity) : null;
        if (typeof byTitle === 'number' && !isNaN(byTitle)) return byTitle;
        return null;
    }

    // ============================================================
    // ÉTAT CENTRAL DE WIKIM COCKPIT OS
    // ============================================================
    const osState = {
        isOpen: false,
        activeTab: 'market', // 'market' | 'tracker' | 'bulk' | 'trade' | 'config'
        preloadRunning: false,
        preloadProgress: { page: 0, totalPages: 6, count: 0 },
        preloadAbortCtrl: null,

        // Registre des enchères du Marché (Module 1)
        marketAuctions: new Map(), // auctionId -> enrichedAuction
        filters: {
            keywordsRaw: '',
            rarities: new Set(), // vide = toutes
            minPrice: '',
            maxPrice: '',
            timeMode: 'gt_30s',  // 'all' | 'gt_30s' | 'gt_5m' | 'lt_2m' | 'lt_15m'
            sortBy: 'ending_soon', // 'ending_soon' | 'recent' | 'price_asc' | 'price_desc' | 'rarity_desc'
            onlyUnowned: false,
            onlyShiny: false
        },

        // Données du Live Outbid Tracker (Module 2)
        myBiddingList: [],
        mySellingList: [],
        myWonList: [],
        myHistoryList: [],
        trackerSubTab: 'active_bids', // 'active_bids' | 'selling' | 'won' | 'history'
        trackerSyncing: false,

        // Données du Bulk Opener Streaming (Module 3)
        bulkStream: {
            isRunning: false,
            stopRequested: false,
            openedPacks: 0,
            targetPacks: 10,
            pulledCards: [],
            statusText: 'Prêt à ouvrir vos paquets en streaming.'
        },

        // Données du Smart Trade Côte à Côte (Module 4)
        smartTrade: {
            leftAccount: 'MY_COLLECTION',
            rightAccount: '',
            leftSearch: '',
            rightSearch: '',
            leftRarity: 'ALL',
            rightRarity: 'ALL',
            selectedLeftIds: new Set(),
            selectedRightIds: new Set(),
            myCards: [],
            altCardsMap: new Map() // username -> cards[]
        },

        countdownIntervalId: null
    };

    // ============================================================
    // 1. SUPPRESSION DÉFINITIVE DU VIEUX BOUTON FLOTTANT VIOLET
    // ============================================================
    function suppressLegacyFloatingButton() {
        applyThemeCssVariables();
        if (document.getElementById('wm-kill-legacy-float-css')) return;
        const st = document.createElement('style');
        st.id = 'wm-kill-legacy-float-css';
        st.textContent = `
            #wm-toggle-btn, #wm-floating-toggle, .wm-floating-toggle {
                display: none !important;
                visibility: hidden !important;
                pointer-events: none !important;
            }
        `;
        (document.head || document.documentElement).appendChild(st);
    }

    // ============================================================
    // 2. FEUILLE DE STYLES CYBERPUNK / DARK NEON HAUTE PERFORMANCE
    // ============================================================
    function ensureCockpitOsStyles() {
        suppressLegacyFloatingButton();
        if (document.getElementById('wm-cockpit-os-styles')) return;

        const style = document.createElement('style');
        style.id = 'wm-cockpit-os-styles';
        style.textContent = `
            :root {
                --wm-neon-purple: #a855f7;
                --wm-neon-cyan: #06b6d4;
                --wm-neon-emerald: #10b981;
                --wm-os-bg: #090d16;
            }

            #wm-os-overlay {
                position: fixed !important;
                inset: 0 !important;
                width: 100vw !important;
                height: 100vh !important;
                background: var(--wm-os-bg, #090d16) !important;
                background-image:
                    radial-gradient(circle at 12% 10%, rgba(168, 85, 247, 0.12), transparent 35%),
                    radial-gradient(circle at 88% 15%, rgba(6, 182, 212, 0.10), transparent 38%) !important;
                z-index: 999980 !important;
                display: flex !important;
                flex-direction: column !important;
                color: #f8fafc !important;
                font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif !important;
                font-size: 12px !important;
                user-select: none;
                overflow: hidden !important;
            }
            #wm-os-overlay *, #wm-os-overlay *::before, #wm-os-overlay *::after {
                box-sizing: border-box !important;
            }

            /* --- NAVIGATION SUPÉRIEURE MULTI-VIEW --- */
            .wm-os-navbar {
                height: 58px;
                padding: 0 20px;
                background: rgba(9, 13, 22, 0.94);
                border-bottom: 1px solid rgba(168, 85, 247, 0.28);
                box-shadow: 0 4px 25px rgba(0, 0, 0, 0.6);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                flex-shrink: 0;
            }
            .wm-os-brand {
                display: flex;
                align-items: center;
                gap: 10px;
            }
            .wm-os-logo {
                width: 34px;
                height: 34px;
                border-radius: 9px;
                background: linear-gradient(135deg, var(--wm-neon-purple), var(--wm-neon-cyan));
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 17px;
                box-shadow: 0 0 16px rgba(168, 85, 247, 0.5);
            }
            .wm-os-tabs {
                display: flex;
                align-items: center;
                gap: 6px;
                background: rgba(15, 23, 42, 0.85);
                padding: 4px;
                border-radius: 11px;
                border: 1px solid rgba(148, 163, 184, 0.16);
            }
            .wm-os-tab {
                border: 1px solid transparent !important;
                background: transparent !important;
                color: #94a3b8 !important;
                padding: 7px 14px !important;
                border-radius: 8px !important;
                font-size: 12px !important;
                font-weight: 800 !important;
                cursor: pointer !important;
                display: inline-flex !important;
                align-items: center !important;
                gap: 7px !important;
                transition: all 0.15s ease !important;
                white-space: nowrap !important;
            }
            .wm-os-tab:hover {
                color: #f8fafc !important;
                background: rgba(255, 255, 255, 0.04) !important;
            }
            .wm-os-tab.is-active {
                background: linear-gradient(135deg, rgba(168, 85, 247, 0.25), rgba(6, 182, 212, 0.22)) !important;
                color: #ffffff !important;
                border-color: var(--wm-neon-cyan) !important;
                box-shadow: 0 0 15px rgba(6, 182, 212, 0.25) !important;
            }
            .wm-os-badge {
                padding: 1px 6px;
                border-radius: 999px;
                font-size: 10px;
                font-family: 'JetBrains Mono', monospace;
                font-weight: 900;
                background: rgba(168, 85, 247, 0.25);
                color: #e9d5ff;
            }
            .wm-os-badge.alert-red {
                background: #ef4444;
                color: #ffffff;
                box-shadow: 0 0 10px rgba(239, 68, 68, 0.7);
                animation: wmNeonPulse 1s infinite alternate;
            }
            @keyframes wmNeonPulse {
                from { transform: scale(1); }
                to { transform: scale(1.08); }
            }

            /* --- BOUTONS & INPUTS NÉON --- */
            .wm-os-input, .wm-os-select {
                height: 34px !important;
                background: rgba(15, 23, 42, 0.9) !important;
                border: 1px solid rgba(148, 163, 184, 0.28) !important;
                border-radius: 8px !important;
                padding: 0 11px !important;
                color: #f8fafc !important;
                font-size: 12px !important;
                outline: none !important;
                transition: border-color 0.15s, box-shadow 0.15s !important;
            }
            .wm-os-input:focus, .wm-os-select:focus {
                border-color: var(--wm-neon-cyan) !important;
                box-shadow: 0 0 12px rgba(6, 182, 212, 0.25) !important;
            }
            .wm-os-btn {
                height: 34px !important;
                padding: 0 13px !important;
                border-radius: 8px !important;
                border: 1px solid rgba(148, 163, 184, 0.25) !important;
                background: rgba(30, 41, 59, 0.85) !important;
                color: #f1f5f9 !important;
                font-size: 11.5px !important;
                font-weight: 800 !important;
                cursor: pointer !important;
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
                gap: 6px !important;
                white-space: nowrap !important;
                transition: all 0.15s ease !important;
            }
            .wm-os-btn:hover:not(:disabled) {
                border-color: var(--wm-neon-cyan) !important;
                transform: translateY(-1px);
            }
            .wm-os-btn:disabled {
                opacity: 0.45 !important;
                cursor: not-allowed !important;
            }
            .wm-os-btn.neon-purple {
                background: linear-gradient(135deg, #7e22ce, var(--wm-neon-purple)) !important;
                border-color: rgba(216, 180, 254, 0.4) !important;
                color: #ffffff !important;
                box-shadow: 0 4px 14px rgba(168, 85, 247, 0.35) !important;
            }
            .wm-os-btn.neon-cyan {
                background: linear-gradient(135deg, #0891b2, var(--wm-neon-cyan)) !important;
                border-color: rgba(165, 243, 252, 0.4) !important;
                color: #090d16 !important;
                box-shadow: 0 4px 14px rgba(6, 182, 212, 0.35) !important;
            }
            .wm-os-btn.neon-emerald {
                background: linear-gradient(135deg, #059669, var(--wm-neon-emerald)) !important;
                border-color: rgba(110, 231, 183, 0.4) !important;
                color: #ffffff !important;
                box-shadow: 0 4px 14px rgba(16, 185, 129, 0.35) !important;
            }
            .wm-os-btn.danger {
                background: rgba(220, 38, 38, 0.2) !important;
                border-color: rgba(239, 68, 68, 0.5) !important;
                color: #fca5a5 !important;
            }

            /* --- CONTENEUR DES VUES --- */
            .wm-os-view-body {
                flex: 1;
                display: flex;
                flex-direction: column;
                overflow: hidden;
                min-height: 0;
            }

            /* --- MODULE 1 : BARRE DE FILTRES CUMULABLES & GRILLE NÉON --- */
            .wm-os-filterbar {
                padding: 12px 20px;
                background: rgba(15, 23, 42, 0.82);
                border-bottom: 1px solid rgba(148, 163, 184, 0.14);
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 10px;
                flex-shrink: 0;
            }
            .wm-os-rarity-chip {
                height: 28px;
                padding: 0 10px;
                border-radius: 7px;
                font-size: 11px;
                font-weight: 900;
                cursor: pointer;
                border: 2px solid transparent;
                opacity: 0.45;
                transition: all 0.15s;
                display: inline-flex;
                align-items: center;
            }
            .wm-os-rarity-chip.is-active {
                opacity: 1;
                border-color: #ffffff;
                transform: scale(1.05);
                box-shadow: 0 0 10px rgba(255,255,255,0.3);
            }
            .wm-os-market-grid {
                flex: 1;
                padding: 16px 20px;
                overflow-y: auto;
                display: grid;
                grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
                gap: 14px;
                align-content: start;
            }
            .wm-os-auction-card {
                background: rgba(15, 23, 42, 0.85);
                border: 1px solid rgba(148, 163, 184, 0.18);
                border-top: 3px solid var(--card-r-color, #a855f7);
                border-radius: 13px;
                padding: 12px;
                display: flex;
                flex-direction: column;
                justify-content: space-between;
                gap: 10px;
                box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5);
                transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
                position: relative;
            }
            .wm-os-auction-card:hover {
                transform: translateY(-2px);
                border-color: var(--wm-neon-cyan);
                box-shadow: 0 14px 30px rgba(0, 0, 0, 0.7), 0 0 18px rgba(6, 182, 212, 0.18);
            }
            .wm-os-auction-card.is-winning {
                border-color: var(--wm-neon-emerald);
                box-shadow: inset 0 0 15px rgba(16, 185, 129, 0.12);
            }
            .wm-os-auction-card.is-outbid {
                border-color: #ef4444;
                box-shadow: inset 0 0 18px rgba(239, 68, 68, 0.16);
            }

            /* --- TIMERS --- */
            .wm-os-timer {
                font-family: 'JetBrains Mono', monospace;
                font-size: 11px;
                font-weight: 800;
                padding: 3px 8px;
                border-radius: 6px;
                white-space: nowrap;
            }
            .wm-os-timer.t-calm { background: rgba(148, 163, 184, 0.15); color: #cbd5e1; }
            .wm-os-timer.t-warn { background: rgba(245, 158, 11, 0.2); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.45); }
            .wm-os-timer.t-crit {
                background: rgba(239, 68, 68, 0.25);
                color: #fecaca;
                border: 1px solid #ef4444;
                box-shadow: 0 0 12px rgba(239, 68, 68, 0.5);
                animation: wmNeonPulse 0.8s infinite alternate;
            }

            /* --- MODULE 4 : SPLIT-SCREEN SMART TRADE --- */
            .wm-os-trade-split {
                flex: 1;
                display: grid;
                grid-template-columns: 1fr 280px 1fr;
                gap: 14px;
                padding: 14px 20px;
                overflow: hidden;
                min-height: 0;
            }
            .wm-os-trade-pane {
                background: rgba(15, 23, 42, 0.82);
                border: 1px solid rgba(148, 163, 184, 0.2);
                border-radius: 14px;
                display: flex;
                flex-direction: column;
                overflow: hidden;
            }
            .wm-os-trade-cards {
                flex: 1;
                overflow-y: auto;
                padding: 10px;
                display: grid;
                grid-template-columns: repeat(auto-fill, minmax(145px, 1fr));
                gap: 8px;
                align-content: start;
            }
            .wm-os-trade-item {
                background: rgba(30, 41, 59, 0.65);
                border: 1.5px solid rgba(148, 163, 184, 0.18);
                border-radius: 9px;
                padding: 8px;
                cursor: pointer;
                display: flex;
                flex-direction: column;
                gap: 4px;
                transition: all 0.12s;
            }
            .wm-os-trade-item:hover { border-color: var(--wm-neon-cyan); }
            .wm-os-trade-item.is-selected {
                background: rgba(16, 185, 129, 0.18);
                border-color: var(--wm-neon-emerald);
                box-shadow: 0 0 12px rgba(16, 185, 129, 0.35);
            }
        `;
        document.head.appendChild(style);
    }

    // ============================================================
    // 3. MOTEUR RÉSEAU : PRÉCHARGEMENT LOURD (6 PAGES) & SYNC MINE=1
    // ============================================================
    function enrichRawAuction(raw) {
        const card = raw.card || {};
        const rarity = (card.rarity || raw.snapshot_rarity || 'C').toUpperCase();
        const title = card.wikipedia_title || raw.snapshot_search_document || 'Sans titre';
        const cardId = card.id || raw.card_id;
        const effectiveBid = Number(raw.effective_bid ?? raw.current_bid ?? raw.base_amount ?? 1);
        const minNextBid = computeMinNextBid(raw);
        const endAtMs = new Date(raw.end_at).getTime();

        // RÈGLE STRICTE : Lecture uniquement du cache mémoire local (Zéro appel réseau automatique)
        const cachedAvg = getStrictCachedPrice(cardId, title, rarity);

        return {
            id: raw.id,
            raw,
            cardId,
            title,
            rarity,
            rarityOrder: RARITY_META[rarity]?.order || 1,
            category: card.category || '',
            imageUrl: (!card.hide_image && card.image_url) ? card.image_url : null,
            wikipediaUrl: card.wikipedia_url || `https://fr.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
            atk: card.atk ?? raw.snapshot_atk ?? 0,
            def: card.def ?? raw.snapshot_def ?? 0,
            isShiny: Boolean(raw.is_shiny || card.is_shiny),
            owned: Boolean(raw.owned),
            baseAmount: Number(raw.base_amount || 1),
            currentBid: raw.current_bid !== null ? Number(raw.current_bid) : null,
            effectiveBid,
            minNextBid,
            sellerName: raw.seller?.username || 'Anonyme',
            sellerId: raw.seller_id,
            currentBidderName: raw.current_bidder?.username || null,
            currentBidderId: raw.current_bidder_id || null,
            endAtIso: raw.end_at,
            endAtMs,
            status: raw.status || 'active',
            cachedAvg
        };
    }

    /**
     * Précharge 5 à 8 pages consécutives du marché en tâche de fond, ainsi que l'état `mine=1`.
     * Si l'utilisateur saisit des mots-clés, interroge aussi `/api/marketplace?q=<kw>`.
     */
    async function runHeavyMarketPreload(pagesToLoad = null) {
        if (osState.preloadAbortCtrl) {
            try { osState.preloadAbortCtrl.abort(); } catch (_) {}
        }
        const ctrl = new AbortController();
        osState.preloadAbortCtrl = ctrl;

        const theme = loadOsTheme();
        const totalPages = pagesToLoad || Number(theme.preloadPages) || 6;
        osState.preloadRunning = true;
        osState.preloadProgress = { page: 0, totalPages, count: osState.marketAuctions.size };
        updatePreloadBannerUI();

        try {
            const sortMode = (osState.filters.sortBy === 'recent') ? 'recent' : 'ending_soon';
            const keywords = osState.filters.keywordsRaw
                .split(/[,;]+/)
                .map(k => k.trim())
                .filter(Boolean);

            // 1. Si des mots-clés spécifiques sont saisis, on interroge chaque mot-clé (2 pages par mot-clé)
            if (keywords.length > 0) {
                let step = 0;
                const totalSteps = keywords.length * 2;
                osState.preloadProgress.totalPages = totalSteps;

                for (const kw of keywords) {
                    for (let p = 1; p <= 2; p++) {
                        if (ctrl.signal.aborted) return;
                        step++;
                        osState.preloadProgress.page = step;
                        updatePreloadBannerUI();

                        const url = `/api/marketplace?page=${p}&limit=50&sort=${sortMode}&q=${encodeURIComponent(kw)}${p === 1 ? '&mine=1' : ''}`;
                        const data = await fetchMarketJsonSafe(url, ctrl.signal);
                        if (!data) break;
                        ingestMarketApiPayload(data);
                        renderActiveOsView();
                        if (!data.hasMore) break;
                        await sleepMs(650 + Math.random() * 250);
                    }
                }
            } else {
                // 2. Préchargement Lourd Standard : 6 pages consécutives (300 enchères) + mine=1 sur la page 1
                for (let p = 1; p <= totalPages; p++) {
                    if (ctrl.signal.aborted) return;
                    osState.preloadProgress.page = p;
                    updatePreloadBannerUI();

                    const mineParam = (p === 1) ? '&mine=1' : '';
                    const url = `/api/marketplace?page=${p}&limit=50&sort=${sortMode}${mineParam}`;
                    const data = await fetchMarketJsonSafe(url, ctrl.signal);
                    if (!data) break;

                    ingestMarketApiPayload(data);
                    osState.preloadProgress.count = osState.marketAuctions.size;
                    updatePreloadBannerUI();
                    renderActiveOsView();

                    if (!data.hasMore) break;
                    if (p < totalPages) {
                        await sleepMs(850 + Math.floor(Math.random() * 600));
                    }
                }
            }
        } finally {
            if (osState.preloadAbortCtrl === ctrl) {
                osState.preloadRunning = false;
                updatePreloadBannerUI();
                renderActiveOsView();
            }
        }
    }

    async function fetchMarketJsonSafe(url, signal) {
        try {
            const res = await fetch(url, {
                method: 'GET',
                credentials: 'include',
                headers: {
                    'accept': '*/*',
                    'accept-language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7'
                },
                signal
            });
            if (res.status === 429) {
                await sleepMs(3500);
                return null;
            }
            if (!res.ok) return null;
            return await res.json();
        } catch (e) {
            return null;
        }
    }

    function ingestMarketApiPayload(data) {
        if (!data || typeof data !== 'object') return;

        if (Array.isArray(data.auctions)) {
            for (const raw of data.auctions) {
                osState.marketAuctions.set(raw.id, enrichRawAuction(raw));
            }
        }

        // Ingestion des tableaux mine=1 (bidding, selling, won, history) découverts dans requests_market_full.txt
        if (Array.isArray(data.bidding)) {
            osState.myBiddingList = data.bidding.map(enrichRawAuction);
            for (const b of osState.myBiddingList) {
                osState.marketAuctions.set(b.id, b);
            }
        }
        if (Array.isArray(data.selling)) {
            osState.mySellingList = data.selling.map(enrichRawAuction);
        }
        if (Array.isArray(data.won)) {
            osState.myWonList = data.won.map(enrichRawAuction);
        }
        if (Array.isArray(data.history)) {
            osState.myHistoryList = data.history.map(enrichRawAuction);
        }

        updateTrackerAlertBadge();
    }

    function sleepMs(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    // ============================================================
    // 4. CLIC INDIVIDUEL POUR CHARGER LE PRIX D'UNE CARTE (ON-DEMAND)
    // ============================================================
    async function fetchSingleCardPriceOnDemand(auctionId, badgeEl = null) {
        const auc = osState.marketAuctions.get(auctionId);
        if (!auc || !auc.cardId) return;

        if (badgeEl) {
            badgeEl.textContent = '⏳ Chargement...';
            badgeEl.style.color = '#38bdf8';
        }

        try {
            const res = await fetch(`/api/marketplace/cards/${auc.cardId}/sales?scope=summary`, {
                method: 'GET',
                credentials: 'include',
                headers: { 'Accept': 'application/json' }
            });

            if (res.status === 429) {
                if (badgeEl) badgeEl.textContent = '⚠️ 429 (Patientez)';
                return;
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const data = await res.json();
            const hasSales = data && Object.keys(data.summary || {}).length > 0;
            const summaryData = hasSales ? data.summary : 'EMPTY';

            if (typeof window.wmSavePriceToCache === 'function') {
                window.wmSavePriceToCache(auc.title, summaryData, auc.cardId);
            }

            // Met à jour toutes les enchères partageant ce cardId
            const resolvedPrice = getStrictCachedPrice(auc.cardId, auc.title, auc.rarity);
            for (const item of osState.marketAuctions.values()) {
                if (item.cardId === auc.cardId) {
                    item.cachedAvg = getStrictCachedPrice(item.cardId, item.title, item.rarity);
                }
            }

            if (badgeEl && badgeEl.isConnected) {
                if (resolvedPrice !== null) {
                    const diffPct = Math.round(((resolvedPrice - auc.minNextBid) / resolvedPrice) * 100);
                    badgeEl.innerHTML = `💰 Côte: <b>${Math.round(resolvedPrice)} WB</b> (${diffPct > 0 ? '+' : ''}${diffPct}%)`;
                    badgeEl.style.color = diffPct >= 15 ? '#10b981' : '#fbbf24';
                } else {
                    badgeEl.textContent = '💰 Aucune vente récente';
                    badgeEl.style.color = '#64748b';
                }
            }
        } catch (err) {
            if (badgeEl) badgeEl.textContent = '❌ Erreur prix';
        }
    }

    // ============================================================
    // 5. POP-UP DE CONFIRMATION SÉCURISÉE AVANT ENVOI DE MISE (⚡ BID MINIMUM)
    // ============================================================
    function openSecureBidConfirmModal(auction) {
        if (!auction) return;
        const minBid = auction.minNextBid;
        const cachedAvg = getStrictCachedPrice(auction.cardId, auction.title, auction.rarity);

        const existing = document.getElementById('wm-os-bid-confirm-modal');
        if (existing) existing.remove();

        const modal = document.createElement('div');
        modal.id = 'wm-os-bid-confirm-modal';
        modal.style.cssText = `
            position:fixed;inset:0;background:rgba(2,6,23,0.85);backdrop-filter:blur(10px);
            z-index:1000030;display:flex;align-items:center;justify-content:center;padding:16px;
        `;

        const rMeta = RARITY_META[auction.rarity] || RARITY_META.C;

        modal.innerHTML = `
            <div style="background:#0f172a;border:1.5px solid var(--wm-neon-emerald);border-radius:16px;padding:22px;width:95%;max-width:420px;color:#f8fafc;box-shadow:0 25px 60px rgba(0,0,0,0.9),0 0 30px rgba(16,185,129,0.2);">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                    <h3 style="margin:0;font-size:15px;font-weight:900;color:#34d399;display:flex;align-items:center;gap:8px;">
                        <span>⚡</span><span>Confirmation Sécurisée d'Enchère</span>
                    </h3>
                    <button type="button" id="wm-os-bc-close" style="background:none;border:none;color:#94a3b8;font-size:18px;cursor:pointer;">✕</button>
                </div>

                <div style="display:flex;gap:12px;align-items:center;background:rgba(2,6,23,0.65);padding:10px;border-radius:10px;border:1px solid rgba(148,163,184,0.16);margin-bottom:14px;">
                    <span style="background:${rMeta.bg};color:${rMeta.text};font-weight:900;padding:4px 9px;border-radius:6px;font-size:12px;">${auction.rarity}</span>
                    <div style="min-width:0;flex:1;">
                        <div style="font-weight:800;font-size:13.5px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(auction.title)}</div>
                        <div style="font-size:11px;color:#94a3b8;">Vendeur : @${escapeHtml(auction.sellerName)}</div>
                    </div>
                </div>

                <div style="display:flex;flex-direction:column;gap:8px;font-size:12px;margin-bottom:14px;">
                    <div style="display:flex;justify-content:space-between;">
                        <span style="color:#94a3b8;">Mise actuelle :</span>
                        <span style="font-family:monospace;font-weight:700;">${auction.currentBid !== null ? `${auction.currentBid} WB` : `Aucune (Base: ${auction.baseAmount} WB)`}</span>
                    </div>
                    <div style="display:flex;justify-content:space-between;">
                        <span style="color:#94a3b8;">Mise minimale calculée (+10%) :</span>
                        <span style="font-family:monospace;font-weight:900;color:#34d399;font-size:14px;">${minBid} WB</span>
                    </div>
                    ${cachedAvg !== null ? `
                        <div style="display:flex;justify-content:space-between;">
                            <span style="color:#94a3b8;">Prix moyen en cache :</span>
                            <span style="font-family:monospace;font-weight:800;color:#fbbf24;">${Math.round(cachedAvg)} WB</span>
                        </div>
                    ` : ''}
                </div>

                <div style="margin-bottom:16px;">
                    <label style="font-size:11px;font-weight:700;color:#cbd5e1;display:block;margin-bottom:5px;">Montant de votre mise (WB) :</label>
                    <input type="number" id="wm-os-bc-amount" class="wm-os-input" style="width:100%;font-family:monospace;font-size:15px !important;font-weight:900;" min="${minBid}" value="${minBid}">
                </div>

                <div style="display:flex;justify-content:flex-end;gap:10px;">
                    <button type="button" id="wm-os-bc-cancel" class="wm-os-btn">Annuler</button>
                    <button type="button" id="wm-os-bc-submit" class="wm-os-btn neon-emerald">⚡ Confirmer la mise (${minBid} WB)</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        const amountInp = modal.querySelector('#wm-os-bc-amount');
        const submitBtn = modal.querySelector('#wm-os-bc-submit');
        const closeModal = () => modal.remove();

        modal.querySelector('#wm-os-bc-close').onclick = closeModal;
        modal.querySelector('#wm-os-bc-cancel').onclick = closeModal;
        modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

        amountInp.addEventListener('input', () => {
            const val = Math.max(minBid, parseInt(amountInp.value, 10) || minBid);
            submitBtn.textContent = `⚡ Confirmer la mise (${val} WB)`;
        });

        submitBtn.addEventListener('click', async () => {
            const finalAmount = Math.max(minBid, parseInt(amountInp.value, 10) || minBid);
            submitBtn.disabled = true;
            submitBtn.textContent = '⏳ Envoi au serveur...';

            try {
                let res;
                if (typeof window.placeBid === 'function') {
                    res = await window.placeBid(auction.id, finalAmount);
                } else {
                    const r = await fetch(`/api/marketplace/${auction.id}/bid`, {
                        method: 'POST',
                        credentials: 'include',
                        headers: { 'Accept': '*/*', 'Content-Type': 'application/json' },
                        body: JSON.stringify({ amount: finalAmount })
                    });
                    const d = await r.json().catch(() => null);
                    res = { ok: r.ok, data: d, error: d?.error || `HTTP ${r.status}` };
                }

                if (res && res.ok) {
                    const myUserId = (window.wmAuth && window.wmAuth.userId) || window.wmUserId || 'me';
                    const myUsername = (window.wmAuth && window.wmAuth.username) || window.wmUsername || 'Moi';

                    auction.currentBid = finalAmount;
                    auction.effectiveBid = finalAmount;
                    auction.currentBidderId = myUserId;
                    auction.currentBidderName = myUsername;
                    auction.raw.current_bid = finalAmount;
                    auction.minNextBid = computeMinNextBid(auction.raw);

                    if (res.data?.auction?.end_at) {
                        auction.endAtIso = res.data.auction.end_at;
                        auction.endAtMs = new Date(res.data.auction.end_at).getTime();
                    }

                    // Ajoute automatiquement l'enchère dans la liste de suivi active
                    toggleTrackAuctionInModule2(auction, true);

                    if (typeof window.showWMToast === 'function') {
                        window.showWMToast(`✅ Mise de ${finalAmount} WB enregistrée sur "${auction.title}" !`, true);
                    }
                    closeModal();
                    renderActiveOsView();
                } else {
                    alert(`Mise refusée : ${res?.error || 'Erreur inconnue'}`);
                    submitBtn.disabled = false;
                    submitBtn.textContent = `⚡ Confirmer la mise (${finalAmount} WB)`;
                }
            } catch (err) {
                alert(`Erreur réseau : ${err.message}`);
                submitBtn.disabled = false;
            }
        });

        setTimeout(() => {
            amountInp.focus();
            amountInp.select();
        }, 20);
    }

    // ============================================================
    // 6. GESTION DU SUIVI ACTIF (MODULE 2 : LIVE OUTBID TRACKER)
    // ============================================================
    function getTrackedRemindersMap() {
        if (typeof window.getReminders === 'function') return window.getReminders();
        try { return JSON.parse(localStorage.getItem(TRACKED_AUCTIONS_KEY) || '{}'); }
        catch { return {}; }
    }

    function isAuctionTracked(auctionId) {
        const rems = getTrackedRemindersMap();
        return Boolean(rems[auctionId]);
    }

    function toggleTrackAuctionInModule2(auction, forceAdd = null) {
        if (!auction) return;
        const rems = getTrackedRemindersMap();
        const currentlyTracked = Boolean(rems[auction.id]);
        const shouldAdd = forceAdd !== null ? forceAdd : !currentlyTracked;

        if (shouldAdd) {
            if (typeof window.addReminder === 'function') {
                window.addReminder({
                    auctionId: auction.id,
                    cardTitle: auction.title,
                    endAt: auction.endAtIso,
                    triggerBefore: 60,
                    channels: { browser: true, toast: true, sound: false }
                });
            } else {
                rems[auction.id] = {
                    auctionId: auction.id,
                    cardTitle: auction.title,
                    endAt: auction.endAtIso,
                    triggerBefore: 60,
                    createdAt: Date.now()
                };
                localStorage.setItem(TRACKED_AUCTIONS_KEY, JSON.stringify(rems));
            }
        } else {
            if (typeof window.removeReminder === 'function') {
                window.removeReminder(auction.id);
            } else {
                delete rems[auction.id];
                localStorage.setItem(TRACKED_AUCTIONS_KEY, JSON.stringify(rems));
            }
        }
        updateTrackerAlertBadge();
        renderActiveOsView();
    }

    /**
     * Synchronise l'état réel de toutes les enchères suivies + les enchères `mine=1` (bidding, selling, won, history)
     */
    async function refreshLiveAuctionTracker() {
        if (osState.trackerSyncing) return;
        osState.trackerSyncing = true;
        renderActiveOsView();

        try {
            // 1. Appel de `/api/marketplace?page=1&limit=1&sort=recent&mine=1` (récupère bidding, selling, won, history d'un coup)
            const mineData = await fetchMarketJsonSafe('/api/marketplace?page=1&limit=1&sort=recent&mine=1');
            if (mineData) {
                ingestMarketApiPayload(mineData);
            }

            // 2. Interrogation contrôlée des enchères suivies manuellement qui ne sont pas dans `bidding`
            const rems = getTrackedRemindersMap();
            const biddingIds = new Set(osState.myBiddingList.map(b => b.id));
            const extraTrackedIds = Object.keys(rems).filter(id => !biddingIds.has(id));

            for (const aid of extraTrackedIds) {
                const detail = await fetchMarketJsonSafe(`/api/marketplace/${aid}`);
                if (detail && detail.auction) {
                    osState.marketAuctions.set(detail.auction.id, enrichRawAuction(detail.auction));
                }
                await sleepMs(350);
            }
        } finally {
            osState.trackerSyncing = false;
            updateTrackerAlertBadge();
            renderActiveOsView();
        }
    }

    function getConsolidatedTrackedAndBiddingList() {
        const myUserId = (window.wmAuth && window.wmAuth.userId) || window.wmUserId;
        const myUsername = ((window.wmAuth && window.wmAuth.username) || window.wmUsername || '').toLowerCase();
        const rems = getTrackedRemindersMap();
        const combinedMap = new Map();

        for (const b of osState.myBiddingList) {
            combinedMap.set(b.id, { auction: b, hadMyBid: true });
        }

        for (const aid of Object.keys(rems)) {
            if (!combinedMap.has(aid)) {
                const known = osState.marketAuctions.get(aid);
                if (known) {
                    const isMe = (myUserId && known.currentBidderId === myUserId) ||
                                 (myUsername && (known.currentBidderName || '').toLowerCase() === myUsername);
                    combinedMap.set(aid, { auction: known, hadMyBid: isMe });
                }
            }
        }

        const list = [];
        for (const { auction, hadMyBid } of combinedMap.values()) {
            const isLeader = Boolean(
                (myUserId && auction.currentBidderId === myUserId) ||
                (myUsername && (auction.currentBidderName || '').toLowerCase() === myUsername)
            );
            const state = isLeader ? 'WINNING' : (hadMyBid ? 'OUTBID' : 'WATCHING');
            list.push({ auction, state, isLeader });
        }

        list.sort((a, b) => a.auction.endAtMs - b.auction.endAtMs);
        return list;
    }

    function updateTrackerAlertBadge() {
        const badgeEl = document.getElementById('wm-os-tracker-badge');
        if (!badgeEl) return;
        const list = getConsolidatedTrackedAndBiddingList();
        const outbidCount = list.filter(x => x.state === 'OUTBID' && x.auction.endAtMs > Date.now()).length;

        if (outbidCount > 0) {
            badgeEl.textContent = `${outbidCount} DÉPASSÉ`;
            badgeEl.className = 'wm-os-badge alert-red';
        } else {
            badgeEl.textContent = String(list.length);
            badgeEl.className = 'wm-os-badge';
        }
    }

    // ============================================================
    // 7. RENDU DES 5 VUES DU CENTRE DE CONTRÔLE
    // ============================================================
    function formatTimeRemaining(endAtMs, nowMs = Date.now()) {
        const diff = endAtMs - nowMs;
        if (diff <= 0) return { text: 'Terminée', cls: 't-calm' };
        const sec = diff / 1000;
        if (sec < 120) {
            const m = Math.floor(sec / 60);
            const s = (sec % 60).toFixed(1).padStart(4, '0');
            return { text: `${m > 0 ? m + 'm ' : ''}${s}s`, cls: 't-crit' };
        }
        if (sec < 900) {
            const m = Math.floor(sec / 60);
            const s = Math.floor(sec % 60);
            return { text: `${m}m ${String(s).padStart(2, '0')}s`, cls: 't-warn' };
        }
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        return { text: `${h}h ${String(m).padStart(2, '0')}m`, cls: 't-calm' };
    }

    function updatePreloadBannerUI() {
        const statusEl = document.getElementById('wm-os-preload-status');
        if (!statusEl) return;
        const { page, totalPages } = osState.preloadProgress;
        const totalCards = osState.marketAuctions.size;
        if (osState.preloadRunning) {
            statusEl.innerHTML = `<span style="color:var(--wm-neon-cyan);">⚡ Préchargement page ${page}/${totalPages}... (${totalCards} enchères en cache)</span>`;
        } else {
            statusEl.innerHTML = `<span style="color:var(--wm-neon-emerald);">✅ ${totalCards} enchères chargées</span>`;
        }
    }

    // ------------------------------------------------------------
    // VUE 1 : MARCHÉ NÉON & MULTI-SEARCH AVANCÉ
    // ------------------------------------------------------------
    function renderView1MarketNeon(container) {
        const f = osState.filters;

        if (!container.querySelector('#wm-os-market-grid')) {
            container.innerHTML = `
                <div class="wm-os-filterbar">
                    <input type="text" id="wm-os-f-kw" class="wm-os-input" style="flex:1;min-width:220px;" placeholder="🔍 Multi-mots clés séparés par virgule (ex: Marseille, Napoléon, Espace, UR)..." value="${escapeHtml(f.keywordsRaw)}">

                    <!-- Pastilles de Rareté cumulables -->
                    <div style="display:flex;gap:4px;align-items:center;">
                        ${['L', 'UR', 'SR', 'R', 'PC', 'C'].map(r => {
                            const rm = RARITY_META[r];
                            const active = f.rarities.has(r);
                            return `<button type="button" class="wm-os-rarity-chip ${active ? 'is-active' : ''}" data-r-chip="${r}" style="background:${rm.bg};color:${rm.text};">${r}</button>`;
                        }).join('')}
                    </div>

                    <!-- Fourchette de prix WB -->
                    <div style="display:flex;align-items:center;gap:4px;">
                        <input type="number" id="wm-os-f-minp" class="wm-os-input" style="width:78px;" placeholder="Min WB" value="${escapeHtml(f.minPrice)}">
                        <span style="color:#64748b;">–</span>
                        <input type="number" id="wm-os-f-maxp" class="wm-os-input" style="width:78px;" placeholder="Max WB" value="${escapeHtml(f.maxPrice)}">
                    </div>

                    <!-- Filtre Temps restant (Anti-2s pour avoir le temps d'acheter à la volée) -->
                    <select id="wm-os-f-time" class="wm-os-select">
                        <option value="gt_30s" ${f.timeMode === 'gt_30s' ? 'selected' : ''}>⏱️ Temps > 30s (Jouable à la volée)</option>
                        <option value="gt_5m" ${f.timeMode === 'gt_5m' ? 'selected' : ''}>⏱️ Temps > 5 min (Négo calme)</option>
                        <option value="lt_15m" ${f.timeMode === 'lt_15m' ? 'selected' : ''}>🔥 Fin < 15 min</option>
                        <option value="lt_2m" ${f.timeMode === 'lt_2m' ? 'selected' : ''}>🚨 Snipe < 2 min</option>
                        <option value="all" ${f.timeMode === 'all' ? 'selected' : ''}>🌐 Toutes les échéances</option>
                    </select>

                    <!-- Tri -->
                    <select id="wm-os-f-sort" class="wm-os-select">
                        <option value="ending_soon" ${f.sortBy === 'ending_soon' ? 'selected' : ''}>⏳ Tri : Fin imminente</option>
                        <option value="recent" ${f.sortBy === 'recent' ? 'selected' : ''}>🆕 Tri : Récemment listées</option>
                        <option value="price_asc" ${f.sortBy === 'price_asc' ? 'selected' : ''}>🪙 Prix croissant</option>
                        <option value="price_desc" ${f.sortBy === 'price_desc' ? 'selected' : ''}>💰 Prix décroissant</option>
                        <option value="rarity_desc" ${f.sortBy === 'rarity_desc' ? 'selected' : ''}>💎 Rareté (L → C)</option>
                    </select>

                    <label style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:#cbd5e1;cursor:pointer;">
                        <input type="checkbox" id="wm-os-f-unowned" ${f.onlyUnowned ? 'checked' : ''} style="accent-color:var(--wm-neon-cyan);">
                        <span>Manquantes</span>
                    </label>

                    <button type="button" id="wm-os-f-preload-btn" class="wm-os-btn neon-purple" title="Précharger 6 pages consécutives du marché">
                        🚀 Scanner 6 Pages
                    </button>
                </div>

                <div style="padding:6px 20px;background:rgba(9,13,22,0.9);border-bottom:1px solid rgba(148,163,184,0.1);display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#94a3b8;">
                    <span id="wm-os-market-filter-count">0 enchères affichées</span>
                    <span>💡 <b>Économie d'API active :</b> Les prix moyens affichés proviennent du cache local. Cliquez sur une carte pour charger sa côte réelle.</span>
                </div>

                <div id="wm-os-market-grid" class="wm-os-market-grid"></div>
            `;

            let kwDebounce = null;
            container.querySelector('#wm-os-f-kw').addEventListener('input', (e) => {
                f.keywordsRaw = e.target.value;
                populateMarketGridCards();
                clearTimeout(kwDebounce);
                kwDebounce = setTimeout(() => {
                    if (f.keywordsRaw.trim().length >= 2) runHeavyMarketPreload(2);
                }, 600);
            });

            container.querySelectorAll('[data-r-chip]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const r = btn.dataset.rChip;
                    if (f.rarities.has(r)) f.rarities.delete(r);
                    else f.rarities.add(r);
                    btn.classList.toggle('is-active', f.rarities.has(r));
                    populateMarketGridCards();
                });
            });

            container.querySelector('#wm-os-f-minp').addEventListener('input', e => { f.minPrice = e.target.value; populateMarketGridCards(); });
            container.querySelector('#wm-os-f-maxp').addEventListener('input', e => { f.maxPrice = e.target.value; populateMarketGridCards(); });
            container.querySelector('#wm-os-f-time').addEventListener('change', e => { f.timeMode = e.target.value; populateMarketGridCards(); });
            container.querySelector('#wm-os-f-sort').addEventListener('change', e => {
                const prev = f.sortBy;
                f.sortBy = e.target.value;
                if ((prev === 'recent' || f.sortBy === 'recent') && prev !== f.sortBy) {
                    runHeavyMarketPreload();
                } else {
                    populateMarketGridCards();
                }
            });
            container.querySelector('#wm-os-f-unowned').addEventListener('change', e => { f.onlyUnowned = e.target.checked; populateMarketGridCards(); });
            container.querySelector('#wm-os-f-preload-btn').addEventListener('click', () => runHeavyMarketPreload());
        }

        populateMarketGridCards();
    }

    function populateMarketGridCards() {
        const gridEl = document.getElementById('wm-os-market-grid');
        const countEl = document.getElementById('wm-os-market-filter-count');
        if (!gridEl) return;

        const f = osState.filters;
        const now = Date.now();
        const kwTokens = f.keywordsRaw.split(/[,;]+/).map(k => k.trim().toLowerCase()).filter(Boolean);
        const validRarities = new Set(['L', 'UR', 'SR', 'R', 'PC', 'C']);
        const textKws = kwTokens.filter(k => !validRarities.has(k.toUpperCase()));
        const kwRarities = new Set(kwTokens.map(k => k.toUpperCase()).filter(k => validRarities.has(k)));

        const minP = f.minPrice !== '' ? Number(f.minPrice) : null;
        const maxP = f.maxPrice !== '' ? Number(f.maxPrice) : null;

        const filtered = [];
        for (const auc of osState.marketAuctions.values()) {
            const remMs = auc.endAtMs - now;
            if (auc.status !== 'active' || remMs <= 0) continue;

            // Filtre Temps restant
            if (f.timeMode === 'gt_30s' && remMs < 30000) continue;
            if (f.timeMode === 'gt_5m' && remMs < 300000) continue;
            if (f.timeMode === 'lt_15m' && remMs > 900000) continue;
            if (f.timeMode === 'lt_2m' && remMs > 120000) continue;

            // Filtre Raretés (boutons + mots-clés)
            if (f.rarities.size > 0 && !f.rarities.has(auc.rarity)) continue;
            if (kwRarities.size > 0 && !kwRarities.has(auc.rarity)) continue;

            // Filtre Prix WB
            if (minP !== null && !isNaN(minP) && auc.effectiveBid < minP) continue;
            if (maxP !== null && !isNaN(maxP) && auc.effectiveBid > maxP) continue;

            if (f.onlyUnowned && auc.owned) continue;

            if (textKws.length > 0) {
                const hay = `${auc.title} ${auc.category} ${auc.sellerName} ${auc.raw?.snapshot_search_document || ''}`.toLowerCase();
                if (!textKws.some(kw => hay.includes(kw))) continue;
            }

            // Met à jour la lecture stricte du cache de prix
            auc.cachedAvg = getStrictCachedPrice(auc.cardId, auc.title, auc.rarity);
            filtered.push(auc);
        }

        // Tri
        filtered.sort((a, b) => {
            if (f.sortBy === 'price_asc') return a.effectiveBid - b.effectiveBid;
            if (f.sortBy === 'price_desc') return b.effectiveBid - a.effectiveBid;
            if (f.sortBy === 'rarity_desc') return (b.rarityOrder - a.rarityOrder) || (a.endAtMs - b.endAtMs);
            if (f.sortBy === 'recent') return new Date(b.raw.created_at).getTime() - new Date(a.raw.created_at).getTime();
            return a.endAtMs - b.endAtMs;
        });

        if (countEl) {
            countEl.textContent = `${filtered.length} enchère(s) affichée(s) sur ${osState.marketAuctions.size} en mémoire`;
        }

        if (filtered.length === 0) {
            gridEl.innerHTML = `
                <div style="grid-column:1/-1;padding:60px 20px;text-align:center;color:#94a3b8;">
                    ${osState.preloadRunning ? '⚡ Préchargement des pages du marché en cours...' : 'Aucune enchère ne correspond à ces filtres. Cliquez sur "🚀 Scanner 6 Pages" ou élargissez vos critères.'}
                </div>
            `;
            return;
        }

        const myUserId = (window.wmAuth && window.wmAuth.userId) || window.wmUserId;
        const sniperCfgs = typeof window.getAllSniperConfigs === 'function' ? window.getAllSniperConfigs() : {};

        gridEl.innerHTML = filtered.slice(0, 250).map(auc => {
            const rm = RARITY_META[auc.rarity] || RARITY_META.C;
            const timer = formatTimeRemaining(auc.endAtMs, now);
            const tracked = isAuctionTracked(auc.id);
            const snCfg = sniperCfgs[auc.id];
            const isSniped = Boolean(snCfg && snCfg.enabled);
            const isWinning = Boolean(myUserId && auc.currentBidderId === myUserId);

            let priceHtml = '';
            if (auc.cachedAvg !== null) {
                const diffPct = Math.round(((auc.cachedAvg - auc.minNextBid) / auc.cachedAvg) * 100);
                const col = diffPct >= 15 ? '#10b981' : '#fbbf24';
                priceHtml = `<span data-on-demand-price="${escapeHtml(auc.id)}" style="color:${col};font-size:11px;font-weight:800;cursor:pointer;" title="Provenant du cache local wmPrices">💰 Côte: <b>${Math.round(auc.cachedAvg)} WB</b> (${diffPct > 0 ? '+' : ''}${diffPct}%)</span>`;
            } else {
                priceHtml = `<span data-on-demand-price="${escapeHtml(auc.id)}" style="color:#38bdf8;font-size:10.5px;font-weight:700;cursor:pointer;text-decoration:underline dashed;" title="Cliquer pour charger le prix moyen de cette carte">🔍 Charger côte moyenne</span>`;
            }

            return `
                <div class="wm-os-auction-card ${isWinning ? 'is-winning' : ''}" data-card-auction="${escapeHtml(auc.id)}" style="--card-r-color:${rm.bg};">
                    <div style="display:flex;gap:10px;align-items:flex-start;">
                        <div style="width:46px;height:62px;border-radius:7px;background:#05070e;border:1px solid rgba(148,163,184,0.25);overflow:hidden;flex-shrink:0;display:flex;align-items:center;justify-content:center;">
                            ${auc.imageUrl ? `<img src="${escapeHtml(auc.imageUrl)}" style="width:100%;height:100%;object-fit:cover;" loading="lazy">` : `<span style="font-size:18px;">🃏</span>`}
                        </div>

                        <div style="flex:1;min-width:0;">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                                <div style="display:flex;align-items:center;gap:5px;min-width:0;">
                                    <span style="background:${rm.bg};color:${rm.text};font-size:10px;font-weight:900;padding:2px 6px;border-radius:4px;">${auc.rarity}</span>
                                    ${auc.isShiny ? `<span style="background:#f59e0b;color:#000;font-size:9px;font-weight:900;padding:1px 4px;border-radius:3px;">✨</span>` : ''}
                                    <a href="/marketplace/${escapeHtml(auc.id)}" style="font-weight:800;font-size:13px;color:#f8fafc;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(auc.title)}">${escapeHtml(auc.title)}</a>
                                </div>
                                <span class="wm-os-timer ${timer.cls}" data-os-timer="${escapeHtml(auc.id)}" data-end-ms="${auc.endAtMs}">${timer.text}</span>
                            </div>

                            <div style="font-size:10.5px;color:#94a3b8;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                👤 @${escapeHtml(auc.sellerName)} • ⚔️${auc.atk} 🛡️${auc.def}
                                ${auc.currentBidderName ? ` • 🔨 <b style="color:${isWinning ? '#34d399' : '#e2e8f0'};">${isWinning ? 'VOUS' : escapeHtml(auc.currentBidderName)}</b>` : ''}
                            </div>

                            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px;">
                                <span style="font-family:'JetBrains Mono',monospace;font-size:13.5px;font-weight:900;color:#fbbf24;">
                                    🪙 ${auc.effectiveBid.toLocaleString('fr-FR')} WB
                                </span>
                                ${priceHtml}
                            </div>
                        </div>
                    </div>

                    <!-- LES 3 BOUTONS D'ACTION DIRECTE EXIGÉS -->
                    <div style="display:grid;grid-template-columns:1fr 1fr 1.2fr;gap:6px;padding-top:8px;border-top:1px solid rgba(148,163,184,0.12);">
                        <button type="button" class="wm-os-btn ${tracked ? 'neon-cyan' : ''}" data-act-follow="${escapeHtml(auc.id)}" style="height:28px !important;padding:0 6px !important;font-size:11px !important;">
                            ${tracked ? '⭐ Suivi' : '⭐ Suivre'}
                        </button>
                        <button type="button" class="wm-os-btn ${isSniped ? 'neon-purple' : ''}" data-act-sniper="${escapeHtml(auc.id)}" style="height:28px !important;padding:0 6px !important;font-size:11px !important;">
                            🎯 ${isSniped ? `${snCfg.maxBid} WB` : 'Sniper'}
                        </button>
                        <button type="button" class="wm-os-btn neon-emerald" data-act-bidmin="${escapeHtml(auc.id)}" style="height:28px !important;padding:0 8px !important;font-size:11px !important;">
                            ⚡ Bid ${auc.minNextBid} WB
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        // Bindings sur la grille
        gridEl.querySelectorAll('[data-on-demand-price]').forEach(el => {
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                const aid = el.dataset.onDemandPrice;
                const auc = osState.marketAuctions.get(aid);
                if (typeof window.openCardPriceHistoryModal === 'function' && auc) {
                    window.openCardPriceHistoryModal({ cardId: auc.cardId, title: auc.title, rarity: auc.rarity, isShiny: auc.isShiny });
                } else {
                    fetchSingleCardPriceOnDemand(aid, el);
                }
            });
        });

        gridEl.querySelectorAll('[data-card-auction]').forEach(cardEl => {
            cardEl.addEventListener('click', (e) => {
                if (e.target.closest('button, a')) return;
                const aid = cardEl.dataset.cardAuction;
                const priceBadge = cardEl.querySelector('[data-on-demand-price]');
                fetchSingleCardPriceOnDemand(aid, priceBadge);
            });
        });

        gridEl.querySelectorAll('[data-act-follow]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const auc = osState.marketAuctions.get(btn.dataset.actFollow);
                toggleTrackAuctionInModule2(auc);
            });
        });

        gridEl.querySelectorAll('[data-act-sniper]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openOsSniperModal(btn.dataset.actSniper);
            });
        });

        gridEl.querySelectorAll('[data-act-bidmin]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const auc = osState.marketAuctions.get(btn.dataset.actBidmin);
                openSecureBidConfirmModal(auc);
            });
        });
    }

    // ------------------------------------------------------------
    // VUE 2 : SUIVI ACTIF DES ENCHÈRES (LIVE OUTBID TRACKER)
    // ------------------------------------------------------------
    function renderView2LiveTracker(container) {
        const trackedItems = getConsolidatedTrackedAndBiddingList();
        const winningCount = trackedItems.filter(x => x.state === 'WINNING').length;
        const outbidCount = trackedItems.filter(x => x.state === 'OUTBID').length;

        container.innerHTML = `
            <div class="wm-os-filterbar" style="justify-content:space-between;">
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                    <button type="button" class="wm-os-btn ${osState.trackerSubTab === 'active_bids' ? 'neon-purple' : ''}" data-trk-tab="active_bids">
                        🎯 Mes Mises & Suivis (${trackedItems.length})
                    </button>
                    <button type="button" class="wm-os-btn ${osState.trackerSubTab === 'selling' ? 'neon-purple' : ''}" data-trk-tab="selling">
                        🏷️ Mes Ventes en cours (${osState.mySellingList.length})
                    </button>
                    <button type="button" class="wm-os-btn ${osState.trackerSubTab === 'won' ? 'neon-purple' : ''}" data-trk-tab="won">
                        🏆 Enchères Gagnées (${osState.myWonList.length})
                    </button>
                    <button type="button" class="wm-os-btn ${osState.trackerSubTab === 'history' ? 'neon-purple' : ''}" data-trk-tab="history">
                        📜 Historique Ventes (${osState.myHistoryList.length})
                    </button>
                </div>

                <div style="display:flex;align-items:center;gap:12px;">
                    <span style="color:#10b981;font-weight:800;">🟢 ${winningCount} Meneur</span>
                    <span style="color:#ef4444;font-weight:800;">🔴 ${outbidCount} Dépassé (Outbid)</span>
                    <button type="button" id="wm-os-trk-refresh" class="wm-os-btn neon-cyan" ${osState.trackerSyncing ? 'disabled' : ''}>
                        ${osState.trackerSyncing ? '⏳ Actualisation...' : '🔄 Actualiser tous les statuts'}
                    </button>
                </div>
            </div>

            <div id="wm-os-tracker-list" style="flex:1;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:10px;"></div>
        `;

        container.querySelectorAll('[data-trk-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                osState.trackerSubTab = btn.dataset.trkTab;
                renderView2LiveTracker(container);
            });
        });

        container.querySelector('#wm-os-trk-refresh').addEventListener('click', refreshLiveAuctionTracker);

        const listEl = container.querySelector('#wm-os-tracker-list');
        const now = Date.now();

        if (osState.trackerSubTab === 'active_bids') {
            if (trackedItems.length === 0) {
                listEl.innerHTML = `<div style="padding:50px;text-align:center;color:#94a3b8;">Aucune enchère en suivi ou en mise active. Cliquez sur "⭐ Suivre" ou "⚡ Bid" dans le Marché Néon.</div>`;
                return;
            }

            listEl.innerHTML = trackedItems.map(({ auction: auc, state }) => {
                const rm = RARITY_META[auc.rarity] || RARITY_META.C;
                const timer = formatTimeRemaining(auc.endAtMs, now);
                const statusBadge = state === 'WINNING'
                    ? `<span style="background:rgba(16,185,129,0.2);border:1px solid #10b981;color:#34d399;padding:4px 10px;border-radius:8px;font-weight:900;font-size:11.5px;">🟢 MENEUR (WINNING)</span>`
                    : (state === 'OUTBID'
                        ? `<span style="background:rgba(239,68,68,0.25);border:1px solid #ef4444;color:#fecaca;padding:4px 10px;border-radius:8px;font-weight:900;font-size:11.5px;box-shadow:0 0 12px rgba(239,68,68,0.4);">🔴 DÉPASSÉ (OUTBID PAR @${escapeHtml(auc.currentBidderName || 'Joueur')})</span>`
                        : `<span style="background:rgba(6,182,212,0.18);border:1px solid #06b6d4;color:#67e8f9;padding:4px 10px;border-radius:8px;font-weight:800;font-size:11.5px;">👁️ EN SURVEILLANCE</span>`
                    );

                return `
                    <div style="background:rgba(15,23,42,0.88);border:1.5px solid ${state === 'OUTBID' ? '#ef4444' : (state === 'WINNING' ? '#10b981' : 'rgba(148,163,184,0.2)')};border-radius:12px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;gap:12px;min-width:240px;flex:1;">
                            <span style="background:${rm.bg};color:${rm.text};font-weight:900;padding:4px 9px;border-radius:6px;">${auc.rarity}</span>
                            <div>
                                <a href="/marketplace/${escapeHtml(auc.id)}" style="font-size:14px;font-weight:800;color:#fff;text-decoration:none;">${escapeHtml(auc.title)}</a>
                                <div style="font-size:11px;color:#94a3b8;">Vendeur: @${escapeHtml(auc.sellerName)} • Mise actuelle: <b style="color:#fbbf24;">${auc.effectiveBid} WB</b></div>
                            </div>
                        </div>

                        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                            ${statusBadge}
                            <span class="wm-os-timer ${timer.cls}" data-os-timer="${escapeHtml(auc.id)}" data-end-ms="${auc.endAtMs}">${timer.text}</span>
                            <button type="button" class="wm-os-btn neon-emerald" data-trk-rebid="${escapeHtml(auc.id)}">
                                ⚡ Reprendre la main (${auc.minNextBid} WB)
                            </button>
                            <button type="button" class="wm-os-btn neon-purple" data-trk-sniper="${escapeHtml(auc.id)}">🎯 Sniper</button>
                            <button type="button" class="wm-os-btn danger" data-trk-unfollow="${escapeHtml(auc.id)}">✕</button>
                        </div>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('[data-trk-rebid]').forEach(btn => {
                btn.addEventListener('click', () => openSecureBidConfirmModal(osState.marketAuctions.get(btn.dataset.trkRebid)));
            });
            listEl.querySelectorAll('[data-trk-sniper]').forEach(btn => {
                btn.addEventListener('click', () => openOsSniperModal(btn.dataset.trkSniper));
            });
            listEl.querySelectorAll('[data-trk-unfollow]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const auc = osState.marketAuctions.get(btn.dataset.trkUnfollow);
                    if (auc) toggleTrackAuctionInModule2(auc, false);
                });
            });
        } else {
            const sourceList = osState.trackerSubTab === 'selling'
                ? osState.mySellingList
                : (osState.trackerSubTab === 'won' ? osState.myWonList : osState.myHistoryList);

            if (sourceList.length === 0) {
                listEl.innerHTML = `<div style="padding:50px;text-align:center;color:#94a3b8;">Aucune entrée dans cette catégorie. Cliquez sur "🔄 Actualiser tous les statuts".</div>`;
                return;
            }

            listEl.innerHTML = sourceList.map(auc => {
                const rm = RARITY_META[auc.rarity] || RARITY_META.C;
                const stColor = auc.status === 'settled_sold' ? '#10b981' : (auc.status === 'active' ? '#38bdf8' : '#64748b');
                return `
                    <div style="background:rgba(15,23,42,0.82);border:1px solid rgba(148,163,184,0.18);border-radius:10px;padding:10px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;">
                        <div style="display:flex;align-items:center;gap:10px;">
                            <span style="background:${rm.bg};color:${rm.text};font-weight:900;padding:3px 8px;border-radius:5px;">${auc.rarity}</span>
                            <div>
                                <div style="font-weight:800;font-size:13px;color:#f8fafc;">${escapeHtml(auc.title)}</div>
                                <div style="font-size:11px;color:#94a3b8;">Statut: <b style="color:${stColor};">${escapeHtml(auc.status)}</b> ${auc.currentBidderName ? `• Acheteur/Meneur: @${escapeHtml(auc.currentBidderName)}` : ''}</div>
                            </div>
                        </div>
                        <div style="font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:900;color:#fbbf24;">
                            🪙 ${(auc.raw.final_price ?? auc.effectiveBid).toLocaleString('fr-FR')} WB
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    // ------------------------------------------------------------
    // VUE 3 : BULK OPENER PROGRESSIF (STREAMING) & ÉCONOMIE WB
    // ------------------------------------------------------------
    function renderView3BulkStreaming(container) {
        const bs = osState.bulkStream;

        // Calcul de valorisation par rareté décroissante (L > UR > SR > R > PC > C)
        const rarityStats = { L: { count: 0, wb: 0 }, UR: { count: 0, wb: 0 }, SR: { count: 0, wb: 0 }, R: { count: 0, wb: 0 }, PC: { count: 0, wb: 0 }, C: { count: 0, wb: 0 } };
        let totalValuationWb = 0;

        for (const c of bs.pulledCards) {
            const r = RARITY_META[c.rarity] ? c.rarity : 'C';
            const cachedVal = getStrictCachedPrice(c.cardId, c.title, r);
            const cardWb = cachedVal !== null ? cachedVal : RARITY_META[r].fallbackWb;
            rarityStats[r].count++;
            rarityStats[r].wb += cardWb;
            totalValuationWb += cardWb;
        }

        const sortedPulled = [...bs.pulledCards].sort((a, b) => {
            const rDiff = (RARITY_META[b.rarity]?.order || 1) - (RARITY_META[a.rarity]?.order || 1);
            if (rDiff !== 0) return rDiff;
            return b.obtainIndex - a.obtainIndex;
        });

        container.innerHTML = `
            <div class="wm-os-filterbar" style="justify-content:space-between;">
                <div style="display:flex;align-items:center;gap:10px;">
                    <span style="font-weight:800;color:#cbd5e1;">Nombre de packs :</span>
                    <input type="number" id="wm-os-bulk-qty" class="wm-os-input" style="width:70px;text-align:center;font-weight:900;" min="1" max="50" value="${bs.targetPacks}" ${bs.isRunning ? 'disabled' : ''}>
                    <button type="button" id="wm-os-bulk-start" class="wm-os-btn neon-emerald" ${bs.isRunning ? 'disabled' : ''}>
                        ⚡ Démarrer le Streaming d'Ouverture
                    </button>
                    ${bs.isRunning ? `<button type="button" id="wm-os-bulk-stop" class="wm-os-btn danger">⏹️ Stop</button>` : ''}
                    ${bs.pulledCards.length > 0 && !bs.isRunning ? `
                        <button type="button" id="wm-os-bulk-to-tinder" class="wm-os-btn neon-purple">🔥 Envoyer dans le Mode Tinder</button>
                    ` : ''}
                </div>

                <div style="display:flex;align-items:center;gap:14px;">
                    <span style="font-size:12px;color:#94a3b8;">${escapeHtml(bs.statusText)}</span>
                    <span style="background:rgba(16,185,129,0.18);border:1px solid var(--wm-neon-emerald);color:#34d399;padding:5px 12px;border-radius:8px;font-family:'JetBrains Mono',monospace;font-weight:900;">
                        💎 Valorisation Totale : ${Math.round(totalValuationWb).toLocaleString('fr-FR')} WB
                    </span>
                </div>
            </div>

            <!-- BARRE DE VALORISATION PAR RARETÉ DÉCROISSANTE (L > UR > SR > R > PC > C) -->
            <div style="padding:10px 20px;background:rgba(9,13,22,0.9);border-bottom:1px solid rgba(148,163,184,0.14);display:grid;grid-template-columns:repeat(6, 1fr);gap:10px;">
                ${['L', 'UR', 'SR', 'R', 'PC', 'C'].map(rKey => {
                    const rm = RARITY_META[rKey];
                    const st = rarityStats[rKey];
                    return `
                        <div style="background:rgba(15,23,42,0.85);border:1px solid ${st.count > 0 ? rm.bg : 'rgba(148,163,184,0.15)'};border-radius:9px;padding:7px 10px;display:flex;justify-content:space-between;align-items:center;">
                            <span style="background:${rm.bg};color:${rm.text};font-weight:900;padding:2px 7px;border-radius:5px;font-size:11px;">${rm.label} × ${st.count}</span>
                            <span style="font-family:monospace;font-weight:800;color:#fbbf24;font-size:11.5px;">+${Math.round(st.wb)} WB</span>
                        </div>
                    `;
                }).join('')}
            </div>

            <!-- GRILLE DE STREAMING ANIMÉE EN TEMPS RÉEL -->
            <div id="wm-os-bulk-stream-grid" class="wm-os-market-grid">
                ${sortedPulled.length === 0 ? `
                    <div style="grid-column:1/-1;padding:60px;text-align:center;color:#64748b;">
                        Lancez le streaming pour voir vos cartes s'accumuler et se valoriser en direct paquet par paquet.
                    </div>
                ` : sortedPulled.map(c => {
                    const rm = RARITY_META[c.rarity] || RARITY_META.C;
                    const cachedVal = getStrictCachedPrice(c.cardId, c.title, c.rarity);
                    const valWb = cachedVal !== null ? cachedVal : rm.fallbackWb;
                    return `
                        <div class="wm-os-auction-card" style="--card-r-color:${rm.bg};animation:wmBoFadeIn 0.25s ease-out;">
                            <div style="display:flex;gap:10px;align-items:center;">
                                <div style="width:44px;height:58px;border-radius:6px;background:#05070e;overflow:hidden;flex-shrink:0;display:flex;align-items:center;justify-content:center;">
                                    ${c.image_url ? `<img src="${escapeHtml(c.image_url)}" style="width:100%;height:100%;object-fit:cover;">` : `<span>🃏</span>`}
                                </div>
                                <div style="flex:1;min-width:0;">
                                    <div style="display:flex;justify-content:space-between;align-items:center;">
                                        <span style="background:${rm.bg};color:${rm.text};font-size:10px;font-weight:900;padding:1px 6px;border-radius:4px;">${c.rarity}</span>
                                        <span style="font-family:monospace;font-size:12px;font-weight:900;color:#34d399;">~${Math.round(valWb)} WB</span>
                                    </div>
                                    <div style="font-weight:800;font-size:13px;color:#fff;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(c.title)}</div>
                                    <div style="font-size:10.5px;color:#94a3b8;">⚔️ ${c.atk ?? 0} / 🛡️ ${c.def ?? 0} • Pack #${c.packNum}</div>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        `;

        container.querySelector('#wm-os-bulk-start')?.addEventListener('click', () => {
            const qty = Math.max(1, parseInt(container.querySelector('#wm-os-bulk-qty').value, 10) || 10);
            runProgressiveBulkOpeningStream(qty);
        });
        container.querySelector('#wm-os-bulk-stop')?.addEventListener('click', () => {
            bs.stopRequested = true;
            bs.statusText = '⏹️ Arrêt demandé...';
            renderView3BulkStreaming(container);
        });
        container.querySelector('#wm-os-bulk-to-tinder')?.addEventListener('click', () => {
            if (typeof window.openTinderDeckModal === 'function') {
                closeCockpitOs();
                window.openTinderDeckModal(bs.pulledCards);
            }
        });
    }

    async function runProgressiveBulkOpeningStream(countToOpen) {
        const bs = osState.bulkStream;
        if (bs.isRunning) return;
        bs.isRunning = true;
        bs.stopRequested = false;
        bs.targetPacks = countToOpen;
        bs.openedPacks = 0;
        bs.pulledCards = [];
        bs.statusText = `⚡ Ouverture en streaming (0 / ${countToOpen})...`;
        renderActiveOsView();

        try {
            for (let i = 1; i <= countToOpen; i++) {
                if (bs.stopRequested) break;
                bs.statusText = `📦 Ouverture du paquet ${i} / ${countToOpen}...`;
                renderActiveOsView();

                const r = await fetch('/api/packs/open', {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'accept': '*/*' }
                });
                const data = await r.json().catch(() => null);

                const isBot = (r.status === 403) ||
                              (data && (data.human_verification_required === true || data.code === 'human_verification_required' || data.error === 'human_verification_required'));
                if (isBot) {
                    bs.statusText = '🛡️ Vérification Anti-Bot requise...';
                    renderActiveOsView();
                    if (typeof window.triggerAutonomousTurnstile === 'function') {
                        const solved = await window.triggerAutonomousTurnstile();
                        if (solved) {
                            i--;
                            continue;
                        }
                    }
                    break;
                }

                if (r.status === 429) {
                    bs.statusText = '⏳ Pause Anti-429 (3.5s)...';
                    renderActiveOsView();
                    await sleepMs(3500);
                    i--;
                    continue;
                }

                if (!r.ok || !data || !Array.isArray(data.cards)) {
                    bs.statusText = `ℹ️ Fin de l'ouverture (${data?.error || 'Plus de paquets disponibles'})`;
                    break;
                }

                bs.openedPacks++;
                const copies = data.owned_copies || [];
                data.cards.forEach(rawCard => {
                    const matched = copies.find(c => c.card_id === rawCard.id);
                    bs.pulledCards.push({
                        cardId: rawCard.id,
                        userCardId: rawCard.user_card_id || matched?.id || null,
                        title: rawCard.wikipedia_title || rawCard.title || 'Carte',
                        rarity: (rawCard.rarity || 'C').toUpperCase(),
                        category: rawCard.category || '',
                        summary: rawCard.summary || '',
                        image_url: rawCard.image_url || null,
                        atk: rawCard.atk,
                        def: rawCard.def,
                        packNum: bs.openedPacks,
                        obtainIndex: bs.pulledCards.length + 1
                    });
                });

                bs.statusText = `✅ ${bs.openedPacks} / ${countToOpen} packs ouverts (${bs.pulledCards.length} cartes)`;
                renderActiveOsView();

                if (typeof data.packs_remaining === 'number' && data.packs_remaining <= 0) break;
                if (i < countToOpen && !bs.stopRequested) {
                    await sleepMs(2150 + Math.random() * 450);
                }
            }
        } finally {
            bs.isRunning = false;
            renderActiveOsView();
        }
    }

    // ------------------------------------------------------------
    // VUE 4 : SMART TRADE MULTI-COMPTES CÔTE À CÔTE
    // ------------------------------------------------------------
    async function loadSmartTradeCollectionsData() {
        const st = osState.smartTrade;
        if (window.wmIDB && typeof window.wmIDB.getAll === 'function') {
            try {
                const myCol = await window.wmIDB.getAll(window.wmIDB.stores.COLLECTION);
                if (Array.isArray(myCol)) st.myCards = myCol;

                const altsCol = await window.wmIDB.getAll(window.wmIDB.stores.ALTS_COLLECTIONS);
                st.altCardsMap.clear();
                if (Array.isArray(altsCol)) {
                    for (const item of altsCol) {
                        const accName = item.account_username || item.account || 'Alt';
                        if (!st.altCardsMap.has(accName)) st.altCardsMap.set(accName, []);
                        st.altCardsMap.get(accName).push(item);
                    }
                }
                if (!st.rightAccount && st.altCardsMap.size > 0) {
                    st.rightAccount = Array.from(st.altCardsMap.keys())[0];
                }
            } catch (e) {}
        }
    }

    function renderView4SmartTradeSplit(container) {
        const st = osState.smartTrade;
        const altNames = Array.from(st.altCardsMap.keys());
        try {
            const savedAlts = JSON.parse(localStorage.getItem('wmAltAccounts') || '[]');
            savedAlts.forEach(a => { if (a && !altNames.includes(a)) altNames.push(a); });
        } catch (_) {}

        if (!st.rightAccount && altNames.length > 0) st.rightAccount = altNames[0];

        const myName = window.WM_ELECTRON_ACCOUNT_NAME || (window.wmAuth && window.wmAuth.username) || 'Mon Compte Actif';
        const leftCardsRaw = st.myCards || [];
        const rightCardsRaw = st.altCardsMap.get(st.rightAccount) || [];

        const getCardWb = (c) => {
            const r = (c.rarity || 'C').toUpperCase();
            const cached = getStrictCachedPrice(c.card_id || c.id, c.title, r);
            return cached !== null ? cached : (RARITY_META[r]?.fallbackWb || 1);
        };

        let leftTotalWb = 0;
        leftCardsRaw.forEach(c => {
            const uid = c.userCardId || c.id;
            if (st.selectedLeftIds.has(uid)) leftTotalWb += getCardWb(c);
        });

        let rightTotalWb = 0;
        rightCardsRaw.forEach(c => {
            const uid = c.uid || c.userCardId || c.id;
            if (st.selectedRightIds.has(uid)) rightTotalWb += getCardWb(c);
        });

        const filterSide = (list, q, rFilter) => {
            const cleanQ = q.trim().toLowerCase();
            return list.filter(c => {
                const r = (c.rarity || 'C').toUpperCase();
                if (rFilter !== 'ALL' && r !== rFilter) return false;
                if (cleanQ && !(c.title || '').toLowerCase().includes(cleanQ)) return false;
                return true;
            }).slice(0, 180);
        };

        const leftFiltered = filterSide(leftCardsRaw, st.leftSearch, st.leftRarity);
        const rightFiltered = filterSide(rightCardsRaw, st.rightSearch, st.rightRarity);

        container.innerHTML = `
            <div class="wm-os-trade-split">
                <!-- PANNEAU GAUCHE : COMPTE A (ACTIF) -->
                <div class="wm-os-trade-pane">
                    <div style="padding:12px;background:rgba(9,13,22,0.9);border-bottom:1px solid rgba(148,163,184,0.15);display:flex;flex-direction:column;gap:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                            <span style="font-weight:900;font-size:13px;color:var(--wm-neon-cyan);">🟢 COMPTE A : ${escapeHtml(myName)} (${leftCardsRaw.length})</span>
                            <span style="font-family:monospace;font-weight:900;color:#34d399;">Sélection : ${st.selectedLeftIds.size} (${Math.round(leftTotalWb)} WB)</span>
                        </div>
                        <div style="display:flex;gap:6px;">
                            <input type="text" id="wm-os-tr-l-q" class="wm-os-input" style="flex:1;" placeholder="🔍 Chercher dans ${escapeHtml(myName)}..." value="${escapeHtml(st.leftSearch)}">
                            <select id="wm-os-tr-l-r" class="wm-os-select">
                                <option value="ALL">Toutes raretés</option>
                                ${['L', 'UR', 'SR', 'R', 'PC', 'C'].map(r => `<option value="${r}" ${st.leftRarity === r ? 'selected' : ''}>${r}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                    <div class="wm-os-trade-cards" id="wm-os-tr-left-list">
                        ${leftFiltered.map(c => {
                            const uid = c.userCardId || c.id;
                            const r = (c.rarity || 'C').toUpperCase();
                            const rm = RARITY_META[r] || RARITY_META.C;
                            const sel = st.selectedLeftIds.has(uid);
                            return `
                                <div class="wm-os-trade-item ${sel ? 'is-selected' : ''}" data-tr-left-id="${escapeHtml(uid)}">
                                    <div style="display:flex;justify-content:space-between;align-items:center;">
                                        <span style="background:${rm.bg};color:${rm.text};font-size:9.5px;font-weight:900;padding:1px 5px;border-radius:4px;">${r}</span>
                                        <span style="font-family:monospace;font-size:10.5px;color:#fbbf24;font-weight:800;">~${Math.round(getCardWb(c))} WB</span>
                                    </div>
                                    <div style="font-weight:700;font-size:11.5px;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>

                <!-- COLONNE CENTRALE : BALANCE D'ÉQUILIBRAGE WB & ACTION 1-CLIC -->
                <div style="background:rgba(15,23,42,0.92);border:1px solid rgba(168,85,247,0.35);border-radius:14px;padding:16px;display:flex;flex-direction:column;justify-content:space-between;align-items:center;text-align:center;">
                    <div>
                        <div style="font-size:28px;">⚖️</div>
                        <h3 style="margin:6px 0 4px;font-size:14px;font-weight:900;">Équilibreur Smart Trade</h3>
                        <p style="font-size:11px;color:#94a3b8;">Sélectionnez les cartes de chaque côté pour comparer leurs côtes moyennes WB.</p>
                    </div>

                    <div style="width:100%;display:flex;flex-direction:column;gap:10px;background:rgba(2,6,23,0.7);padding:12px;border-radius:10px;border:1px solid rgba(148,163,184,0.15);">
                        <div>
                            <div style="font-size:10px;color:#94a3b8;">VALEUR DONNÉE (${escapeHtml(myName)})</div>
                            <div style="font-family:monospace;font-size:16px;font-weight:900;color:var(--wm-neon-cyan);">${Math.round(leftTotalWb)} WB (${st.selectedLeftIds.size} cartes)</div>
                        </div>
                        <div style="height:1px;background:rgba(148,163,184,0.15);"></div>
                        <div>
                            <div style="font-size:10px;color:#94a3b8;">VALEUR REÇUE (${escapeHtml(st.rightAccount || 'Compte B')})</div>
                            <div style="font-family:monospace;font-size:16px;font-weight:900;color:var(--wm-neon-purple);">${Math.round(rightTotalWb)} WB (${st.selectedRightIds.size} cartes)</div>
                        </div>
                        <div style="height:1px;background:rgba(148,163,184,0.15);"></div>
                        <div>
                            <div style="font-size:10px;color:#94a3b8;">ÉCART D'ÉQUILIBRE</div>
                            <div style="font-family:monospace;font-size:14px;font-weight:900;color:${Math.abs(leftTotalWb - rightTotalWb) <= 25 ? '#10b981' : '#f59e0b'};">
                                ${leftTotalWb === rightTotalWb ? 'Parfaitement équilibré' : `${leftTotalWb > rightTotalWb ? '-' : '+'}${Math.abs(Math.round(rightTotalWb - leftTotalWb))} WB`}
                            </div>
                        </div>
                    </div>

                    <div style="width:100%;display:flex;flex-direction:column;gap:8px;">
                        <button type="button" id="wm-os-tr-launch-btn" class="wm-os-btn neon-emerald" style="width:100%;height:40px !important;">
                            🤝 Initier l'Offre vers @${escapeHtml(st.rightAccount || 'Partenaire')}
                        </button>
                        <button type="button" id="wm-os-tr-clear-btn" class="wm-os-btn" style="width:100%;">
                            🗑️ Vider la sélection
                        </button>
                    </div>
                </div>

                <!-- PANNEAU DROIT : COMPTE B (PARTENAIRE / ALT) -->
                <div class="wm-os-trade-pane">
                    <div style="padding:12px;background:rgba(9,13,22,0.9);border-bottom:1px solid rgba(148,163,184,0.15);display:flex;flex-direction:column;gap:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                            <select id="wm-os-tr-r-acc" class="wm-os-select" style="font-weight:800;color:var(--wm-neon-purple);flex:1;">
                                ${altNames.length === 0 ? `<option value="">-- Aucun 2e compte synchronisé --</option>` : altNames.map(a => `<option value="${escapeHtml(a)}" ${st.rightAccount === a ? 'selected' : ''}>🟣 COMPTE B : @${escapeHtml(a)}</option>`).join('')}
                            </select>
                            <span style="font-family:monospace;font-weight:900;color:#c084fc;">Sélection : ${st.selectedRightIds.size} (${Math.round(rightTotalWb)} WB)</span>
                        </div>
                        <div style="display:flex;gap:6px;">
                            <input type="text" id="wm-os-tr-r-q" class="wm-os-input" style="flex:1;" placeholder="🔍 Chercher dans @${escapeHtml(st.rightAccount)}..." value="${escapeHtml(st.rightSearch)}">
                            <select id="wm-os-tr-r-r" class="wm-os-select">
                                <option value="ALL">Toutes raretés</option>
                                ${['L', 'UR', 'SR', 'R', 'PC', 'C'].map(r => `<option value="${r}" ${st.rightRarity === r ? 'selected' : ''}>${r}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                    <div class="wm-os-trade-cards" id="wm-os-tr-right-list">
                        ${rightFiltered.length === 0 ? `<div style="grid-column:1/-1;padding:30px;text-align:center;color:#64748b;">Connectez ou scannez la collection du 2e compte pour l'afficher ici.</div>` : rightFiltered.map(c => {
                            const uid = c.uid || c.userCardId || c.id;
                            const r = (c.rarity || 'C').toUpperCase();
                            const rm = RARITY_META[r] || RARITY_META.C;
                            const sel = st.selectedRightIds.has(uid);
                            return `
                                <div class="wm-os-trade-item ${sel ? 'is-selected' : ''}" data-tr-right-id="${escapeHtml(uid)}">
                                    <div style="display:flex;justify-content:space-between;align-items:center;">
                                        <span style="background:${rm.bg};color:${rm.text};font-size:9.5px;font-weight:900;padding:1px 5px;border-radius:4px;">${r}</span>
                                        <span style="font-family:monospace;font-size:10.5px;color:#fbbf24;font-weight:800;">~${Math.round(getCardWb(c))} WB</span>
                                    </div>
                                    <div style="font-weight:700;font-size:11.5px;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            </div>
        `;

        container.querySelector('#wm-os-tr-l-q').addEventListener('input', e => { st.leftSearch = e.target.value; renderView4SmartTradeSplit(container); });
        container.querySelector('#wm-os-tr-l-r').addEventListener('change', e => { st.leftRarity = e.target.value; renderView4SmartTradeSplit(container); });
        container.querySelector('#wm-os-tr-r-q').addEventListener('input', e => { st.rightSearch = e.target.value; renderView4SmartTradeSplit(container); });
        container.querySelector('#wm-os-tr-r-r').addEventListener('change', e => { st.rightRarity = e.target.value; renderView4SmartTradeSplit(container); });
        container.querySelector('#wm-os-tr-r-acc').addEventListener('change', e => {
            st.rightAccount = e.target.value;
            st.selectedRightIds.clear();
            renderView4SmartTradeSplit(container);
        });

        container.querySelectorAll('[data-tr-left-id]').forEach(el => {
            el.addEventListener('click', () => {
                const id = el.dataset.trLeftId;
                if (st.selectedLeftIds.has(id)) st.selectedLeftIds.delete(id);
                else st.selectedLeftIds.add(id);
                renderView4SmartTradeSplit(container);
            });
        });

        container.querySelectorAll('[data-tr-right-id]').forEach(el => {
            el.addEventListener('click', () => {
                const id = el.dataset.trRightId;
                if (st.selectedRightIds.has(id)) st.selectedRightIds.delete(id);
                else st.selectedRightIds.add(id);
                renderView4SmartTradeSplit(container);
            });
        });

        container.querySelector('#wm-os-tr-clear-btn').addEventListener('click', () => {
            st.selectedLeftIds.clear();
            st.selectedRightIds.clear();
            renderView4SmartTradeSplit(container);
        });

        container.querySelector('#wm-os-tr-launch-btn').addEventListener('click', () => {
            if (typeof window.openSmartTradeEditorModal === 'function') {
                closeCockpitOs();
                window.openSmartTradeEditorModal(null).then(() => {
                    const friendSelect = document.getElementById('wm-st-input-friend');
                    if (friendSelect && st.rightAccount) {
                        friendSelect.value = st.rightAccount;
                        friendSelect.dispatchEvent(new Event('change'));
                    }
                });
            } else {
                window.location.href = `/trades`;
            }
        });
    }

    // ------------------------------------------------------------
    // VUE 5 : HUB DE CONFIGURATION CENTRALISÉ & THÈME NÉON
    // ------------------------------------------------------------
    function renderView5CleanConfigHub(container) {
        const theme = loadOsTheme();
        const settings = typeof window.getWikiMSettings === 'function' ? window.getWikiMSettings() : {};

        container.innerHTML = `
            <div style="flex:1;overflow-y:auto;padding:24px;display:grid;grid-template-columns:repeat(auto-fit, minmax(360px, 1fr));gap:18px;align-content:start;">
                <!-- CARTE 1 : PERSONNALISATION DU THÈME CYBERPUNK / NÉON -->
                <div style="background:rgba(15,23,42,0.85);border:1px solid rgba(168,85,247,0.35);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:12px;">
                    <h3 style="margin:0;font-size:14px;font-weight:900;color:var(--wm-neon-purple);">🎨 Thème Graphique & Préchargement Marché</h3>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <button type="button" class="wm-os-btn neon-purple" data-theme-preset="cyberpunk">🌌 Cyberpunk Néon</button>
                        <button type="button" class="wm-os-btn neon-cyan" data-theme-preset="matrix">🧪 Matrix Emerald</button>
                        <button type="button" class="wm-os-btn" data-theme-preset="slate">🌑 Slate Pro</button>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Accent Néon 1</label>
                            <input type="color" id="wm-os-cfg-c1" value="${escapeHtml(theme.neonPurple)}" style="width:100%;height:34px;border:none;border-radius:6px;cursor:pointer;">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Accent Néon 2</label>
                            <input type="color" id="wm-os-cfg-c2" value="${escapeHtml(theme.neonCyan)}" style="width:100%;height:34px;border:none;border-radius:6px;cursor:pointer;">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Pages Préchargées</label>
                            <input type="number" id="wm-os-cfg-pages" class="wm-os-input" style="width:100%;" min="3" max="12" value="${Number(theme.preloadPages) || 6}">
                        </div>
                    </div>
                    <button type="button" id="wm-os-cfg-save-theme" class="wm-os-btn neon-emerald">💾 Appliquer le Thème & Préchargement</button>
                </div>

                <!-- CARTE 2 : PARAMÈTRES TINDER, DOUBLONS & RATE-LIMITER -->
                <div style="background:rgba(15,23,42,0.85);border:1px solid rgba(6,182,212,0.35);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:12px;">
                    <h3 style="margin:0;font-size:14px;font-weight:900;color:var(--wm-neon-cyan);">🔥 Configuration Tinder, Doublons & Rate-Limit</h3>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Tag Swipe Droit (Gardé)</label>
                            <input type="text" id="wm-os-cfg-tright" class="wm-os-input" style="width:100%;" value="${escapeHtml(settings.tinderRightTagName || 'Gardé')}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Tag Swipe Gauche (Vente)</label>
                            <input type="text" id="wm-os-cfg-tleft" class="wm-os-input" style="width:100%;" value="${escapeHtml(settings.tinderLeftTagName || 'Vente')}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Tag Doublons Auto</label>
                            <input type="text" id="wm-os-cfg-tdup" class="wm-os-input" style="width:100%;" value="${escapeHtml(settings.duplicateTagName || 'Doublon')}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Délai Rate-Limit Prix (ms)</label>
                            <input type="number" id="wm-os-cfg-pdelay" class="wm-os-input" style="width:100%;" value="${Number(settings.priceDelayBaseMs) || 2400}">
                        </div>
                    </div>
                    <button type="button" id="wm-os-cfg-save-settings" class="wm-os-btn neon-cyan">💾 Enregistrer les Paramètres Métier</button>
                </div>

                <!-- CARTE 3 : INTÉGRATION PROPRE DE L'ÉDITEUR DE RÈGLES & AUTO-TAGS -->
                <div style="grid-column:1/-1;background:rgba(15,23,42,0.85);border:1px solid rgba(16,185,129,0.35);border-radius:14px;padding:18px;display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;">
                    <div>
                        <h3 style="margin:0;font-size:14px;font-weight:900;color:var(--wm-neon-emerald);">🏷️ Moteur d'Auto-Tagging, Défausse & Abonnements Gist</h3>
                        <p style="margin:4px 0 0;font-size:11.5px;color:#94a3b8;">Le vieux bouton flottant violet a été supprimé. Accédez directement à vos dossiers de règles, au scanner de tags ou au Mode Tinder depuis ce Hub.</p>
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button type="button" id="wm-os-open-legacy-rules" class="wm-os-btn neon-purple">🏷️ Ouvrir l'Éditeur Complet de Règles</button>
                        <button type="button" id="wm-os-open-tag-preview" class="wm-os-btn neon-cyan">🔎 Scanner Auto-Tags Collection</button>
                        <button type="button" id="wm-os-open-tinder" class="wm-os-btn neon-emerald">🔥 Ouvrir le Mode Tinder</button>
                    </div>
                </div>
            </div>
        `;

        container.querySelectorAll('[data-theme-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                const p = btn.dataset.themePreset;
                if (p === 'cyberpunk') saveOsTheme({ preset: p, neonPurple: '#a855f7', neonCyan: '#06b6d4', neonEmerald: '#10b981', bgDeep: '#090d16' });
                if (p === 'matrix') saveOsTheme({ preset: p, neonPurple: '#10b981', neonCyan: '#22c55e', neonEmerald: '#34d399', bgDeep: '#040d08' });
                if (p === 'slate') saveOsTheme({ preset: p, neonPurple: '#6366f1', neonCyan: '#38bdf8', neonEmerald: '#10b981', bgDeep: '#0f172a' });
                renderView5CleanConfigHub(container);
            });
        });

        container.querySelector('#wm-os-cfg-save-theme').addEventListener('click', () => {
            saveOsTheme({
                neonPurple: container.querySelector('#wm-os-cfg-c1').value,
                neonCyan: container.querySelector('#wm-os-cfg-c2').value,
                preloadPages: Math.max(3, Math.min(12, parseInt(container.querySelector('#wm-os-cfg-pages').value, 10) || 6))
            });
            if (typeof window.showWMToast === 'function') window.showWMToast('🎨 Thème Néon mis à jour !', true);
        });

        container.querySelector('#wm-os-cfg-save-settings').addEventListener('click', () => {
            if (typeof window.saveWikiMSettings === 'function') {
                window.saveWikiMSettings({
                    tinderRightTagName: container.querySelector('#wm-os-cfg-tright').value.trim() || 'Gardé',
                    tinderLeftTagName: container.querySelector('#wm-os-cfg-tleft').value.trim() || 'Vente',
                    duplicateTagName: container.querySelector('#wm-os-cfg-tdup').value.trim() || 'Doublon',
                    priceDelayBaseMs: Math.max(1000, parseInt(container.querySelector('#wm-os-cfg-pdelay').value, 10) || 2400)
                });
            }
            if (typeof window.showWMToast === 'function') window.showWMToast('⚙️ Paramètres enregistrés !', true);
        });

        container.querySelector('#wm-os-open-legacy-rules').addEventListener('click', () => {
            closeCockpitOs();
            const panel = document.getElementById('wm-main-panel') || document.querySelector('.wm-panel');
            if (panel) {
                panel.style.display = 'flex';
                panel.style.zIndex = '1000000';
            }
        });

        container.querySelector('#wm-os-open-tag-preview').addEventListener('click', () => {
            closeCockpitOs();
            if (typeof window.openTagPreviewModal === 'function') window.openTagPreviewModal();
        });

        container.querySelector('#wm-os-open-tinder').addEventListener('click', () => {
            closeCockpitOs();
            if (typeof window.openTinderDeckModal === 'function') window.openTinderDeckModal(null);
        });
    }

    // ============================================================
    // 8. CONFIGURATION RAPIDE SNIPER DEPUIS LE MARCHÉ OU TRACKER
    // ============================================================
    function openOsSniperModal(auctionId) {
        const auc = osState.marketAuctions.get(auctionId);
        if (!auc) return;

        const cfg = typeof window.getSniperConfigFor === 'function'
            ? window.getSniperConfigFor(auctionId)
            : { maxBid: Math.max(auc.minNextBid * 2, 100), trigger: 15, step: 2, enabled: false };

        const existing = document.getElementById('wm-os-sniper-modal');
        if (existing) existing.remove();

        const modal = document.createElement('div');
        modal.id = 'wm-os-sniper-modal';
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(2,6,23,0.85);backdrop-filter:blur(8px);z-index:1000030;display:flex;align-items:center;justify-content:center;padding:16px;';
        modal.innerHTML = `
            <div style="background:#0f172a;border:1.5px solid var(--wm-neon-purple);border-radius:16px;padding:22px;width:95%;max-width:410px;color:#f8fafc;box-shadow:0 25px 60px rgba(0,0,0,0.9);">
                <h3 style="margin:0 0 6px;font-size:15px;font-weight:900;color:#e9d5ff;">🎯 Configurer le Sniper Automatique</h3>
                <div style="font-size:12.5px;font-weight:700;color:var(--wm-neon-cyan);margin-bottom:14px;">${escapeHtml(auc.title)} (Min: ${auc.minNextBid} WB)</div>

                <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
                    <div>
                        <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Plafond de mise maximum (WB)</label>
                        <input type="number" id="wm-os-sn-max" class="wm-os-input" style="width:100%;" min="${auc.minNextBid}" value="${Math.max(auc.minNextBid, cfg.maxBid || 100)}">
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Trigger avant fin (s)</label>
                            <input type="number" id="wm-os-sn-trig" class="wm-os-input" style="width:100%;" min="3" max="600" value="${cfg.trigger || 15}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:4px;">Pas de contrôle (s)</label>
                            <input type="number" id="wm-os-sn-step" class="wm-os-input" style="width:100%;" min="1" max="30" value="${cfg.step || 2}">
                        </div>
                    </div>
                </div>

                <div style="display:flex;justify-content:space-between;gap:8px;">
                    ${cfg.enabled ? `<button type="button" id="wm-os-sn-off" class="wm-os-btn danger">🔕 Désactiver</button>` : `<span></span>`}
                    <div style="display:flex;gap:8px;">
                        <button type="button" id="wm-os-sn-cancel" class="wm-os-btn">Annuler</button>
                        <button type="button" id="wm-os-sn-save" class="wm-os-btn neon-purple">🎯 Armer le Sniper</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const close = () => modal.remove();
        modal.querySelector('#wm-os-sn-cancel').onclick = close;
        modal.addEventListener('click', e => { if (e.target === modal) close(); });

        const offBtn = modal.querySelector('#wm-os-sn-off');
        if (offBtn) {
            offBtn.onclick = () => {
                if (typeof window.setSniperConfigFor === 'function') window.setSniperConfigFor(auctionId, { enabled: false });
                close();
                renderActiveOsView();
            };
        }

        modal.querySelector('#wm-os-sn-save').onclick = () => {
            const maxBid = Math.max(auc.minNextBid, parseInt(modal.querySelector('#wm-os-sn-max').value, 10) || 100);
            const trigger = Math.max(3, parseInt(modal.querySelector('#wm-os-sn-trig').value, 10) || 15);
            const step = Math.max(1, parseInt(modal.querySelector('#wm-os-sn-step').value, 10) || 2);

            if (typeof window.setSniperConfigFor === 'function') {
                window.setSniperConfigFor(auctionId, { maxBid, trigger, step, enabled: true, endAt: auc.endAtIso });
            }
            toggleTrackAuctionInModule2(auc, true);
            close();
            renderActiveOsView();
        };
    }

    // ============================================================
    // 9. CONTRÔLEUR PRINCIPAL D'OUVERTURE / CHANGEMENT D'ONGLET
    // ============================================================
    function renderActiveOsView() {
        if (!osState.isOpen) return;
        const bodyEl = document.getElementById('wm-os-view-body');
        if (!bodyEl) return;

        document.querySelectorAll('[data-os-tab]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.osTab === osState.activeTab);
        });

        if (osState.activeTab === 'market') {
            renderView1MarketNeon(bodyEl);
        } else if (osState.activeTab === 'tracker') {
            bodyEl.innerHTML = '';
            renderView2LiveTracker(bodyEl);
        } else if (osState.activeTab === 'bulk') {
            bodyEl.innerHTML = '';
            renderView3BulkStreaming(bodyEl);
        } else if (osState.activeTab === 'trade') {
            bodyEl.innerHTML = '';
            renderView4SmartTradeSplit(bodyEl);
        } else if (osState.activeTab === 'config') {
            bodyEl.innerHTML = '';
            renderView5CleanConfigHub(bodyEl);
        }
    }

    function openMarketplaceMultiHubModal(initialTab = 'market') {
        ensureCockpitOsStyles();

        if (typeof initialTab === 'string' && ['market', 'tracker', 'bulk', 'trade', 'config'].includes(initialTab)) {
            osState.activeTab = initialTab;
        }

        const existing = document.getElementById('wm-os-overlay');
        if (existing) existing.remove();

        osState.isOpen = true;

        const overlay = document.createElement('div');
        overlay.id = 'wm-os-overlay';
        overlay.innerHTML = `
            <header class="wm-os-navbar">
                <div class="wm-os-brand">
                    <div class="wm-os-logo">⚡</div>
                    <div>
                        <div style="font-weight:900;font-size:14px;letter-spacing:-0.3px;">WikiM Cockpit OS</div>
                        <div id="wm-os-preload-status" style="font-size:10.5px;font-family:'JetBrains Mono',monospace;color:#94a3b8;">Initialisation...</div>
                    </div>
                </div>

                <!-- LES 5 VUES DE NAVIGATION -->
                <nav class="wm-os-tabs">
                    <button type="button" class="wm-os-tab" data-os-tab="market">
                        <span>🌌</span><span>1. Marché Néon</span>
                    </button>
                    <button type="button" class="wm-os-tab" data-os-tab="tracker">
                        <span>📡</span><span>2. Suivi Enchères</span>
                        <span id="wm-os-tracker-badge" class="wm-os-badge">0</span>
                    </button>
                    <button type="button" class="wm-os-tab" data-os-tab="bulk">
                        <span>📦</span><span>3. Bulk Opener WB</span>
                    </button>
                    <button type="button" class="wm-os-tab" data-os-tab="trade">
                        <span>🤝</span><span>4. Smart Trade Split</span>
                    </button>
                    <button type="button" class="wm-os-tab" data-os-tab="config">
                        <span>⚙️</span><span>5. Hub Config</span>
                    </button>
                </nav>

                <div style="display:flex;align-items:center;gap:8px;">
                    <button type="button" id="wm-os-close-btn" class="wm-os-btn danger">✕ Retour au Jeu (Esc)</button>
                </div>
            </header>

            <main id="wm-os-view-body" class="wm-os-view-body"></main>
        `;

        document.body.appendChild(overlay);

        overlay.querySelectorAll('[data-os-tab]').forEach(tabBtn => {
            tabBtn.addEventListener('click', async () => {
                osState.activeTab = tabBtn.dataset.osTab;
                const bodyEl = document.getElementById('wm-os-view-body');
                if (bodyEl) bodyEl.innerHTML = '';
                if (osState.activeTab === 'trade') {
                    await loadSmartTradeCollectionsData();
                } else if (osState.activeTab === 'tracker' && osState.myBiddingList.length === 0) {
                    refreshLiveAuctionTracker();
                }
                renderActiveOsView();
            });
        });

        overlay.querySelector('#wm-os-close-btn').addEventListener('click', closeCockpitOs);

        clearInterval(osState.countdownIntervalId);
        osState.countdownIntervalId = setInterval(() => {
            if (!osState.isOpen) return;
            const now = Date.now();
            overlay.querySelectorAll('[data-os-timer]').forEach(el => {
                const endMs = Number(el.dataset.endMs);
                if (!endMs) return;
                const t = formatTimeRemaining(endMs, now);
                if (el.textContent !== t.text) el.textContent = t.text;
                el.className = `wm-os-timer ${t.cls}`;
            });
        }, 150);

        updateTrackerAlertBadge();
        renderActiveOsView();

        // Déclenche le préchargement lourd de 6 pages si le cache d'enchères est vide ou ancien
        if (osState.marketAuctions.size < 50 && !osState.preloadRunning) {
            runHeavyMarketPreload();
        } else {
            updatePreloadBannerUI();
        }
    }

    function closeCockpitOs() {
        osState.isOpen = false;
        clearInterval(osState.countdownIntervalId);
        const overlay = document.getElementById('wm-os-overlay');
        if (overlay) overlay.remove();
    }

    window.addEventListener('keydown', (e) => {
        if (e.altKey && e.key.toLowerCase() === 'm') {
            e.preventDefault();
            if (osState.isOpen) closeCockpitOs();
            else openMarketplaceMultiHubModal('market');
        } else if (e.key === 'Escape' && osState.isOpen) {
            if (!document.getElementById('wm-os-bid-confirm-modal') && !document.getElementById('wm-os-sniper-modal')) {
                closeCockpitOs();
            }
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', suppressLegacyFloatingButton);
    } else {
        suppressLegacyFloatingButton();
    }

    window.openMarketplaceMultiHubModal = WikiM.openMarketplaceMultiHubModal = openMarketplaceMultiHubModal;
    window.openCockpitOsView = WikiM.openCockpitOsView = openMarketplaceMultiHubModal;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window, window.WikiM = window.WikiM || {});