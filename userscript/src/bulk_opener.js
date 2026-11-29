// ============================================================
// WikiM - Module: Bulk Pack Opener, Anti-Bot Turnstile,
// Duplicate Detector, Tinder Deck Mode (60 FPS + Space Commit),
// Multi-Account Summary & Settings
// Chemin : src/bulk_opener.js
// ============================================================
(function(W, WikiM) {
    'use strict';

    // Configuration officielle des couleurs de rareté
    const RARITY_CONFIG = {
        'L':  { order: 5, label: 'L',  name: 'Légendaire',   bg: '#ef4444', text: '#ffffff', border: 'rgba(239, 68, 68, 0.55)' },
        'UR': { order: 4, label: 'UR', name: 'Ultra Rare',   bg: '#f59e0b', text: '#0f172a', border: 'rgba(245, 158, 11, 0.55)' },
        'SR': { order: 3, label: 'SR', name: 'Super Rare',   bg: '#a855f7', text: '#ffffff', border: 'rgba(168, 85, 247, 0.55)' },
        'R':  { order: 2, label: 'R',  name: 'Rare',         bg: '#3b82f6', text: '#ffffff', border: 'rgba(59, 130, 246, 0.55)' },
        'PC': { order: 1, label: 'PC', name: 'Peu Commune',  bg: '#38bdf8', text: '#0f172a', border: 'rgba(56, 189, 248, 0.55)' },
        'C':  { order: 0, label: 'C',  name: 'Commune',      bg: '#94a3b8', text: '#0f172a', border: 'rgba(148, 163, 184, 0.55)' }
    };

    const openerState = {
        isRunning: false,
        isStarting: false,
        isPausedForBot: false,
        stopRequested: false,
        targetCount: 0,
        openedCount: 0,
        availablePacks: 0,
        pulledCards: [],
        humanCheckResolvers: []
    };

    window.wmOpenerState = openerState;

    // Cache mémoire des miniatures Wikipédia pour les cartes provenant d'IndexedDB
    const wikiThumbCache = new Map();

    function escapeHtml(s) {
        if (typeof window.escapeHtml === 'function') return window.escapeHtml(s);
        return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    function getSettingsSafe() {
        if (typeof window.getWikiMSettings === 'function') return window.getWikiMSettings();
        return {
            tinderRightTagName: 'Gardé',
            tinderRightTagColor: '#10b981',
            tinderLeftTagName: 'Vente',
            tinderLeftTagColor: '#f59e0b',
            duplicateTagName: 'Doublon',
            duplicateTagColor: '#dc2626',
            protectedTagNames: ['Gardé', 'Favori', 'Deck'],
            priceDelayBaseMs: 2400,
            priceDelayJitterMs: 600,
            price429PauseMs: 4500,
            tinderOnClassicPacks: false
        };
    }

    /**
     * Récupère automatiquement l'image et l'extrait Wikipédia si la carte vient d'IndexedDB sans `image_url`
     */
    async function resolveWikipediaMediaForEntry(entry) {
        if (!entry || !entry.title) return null;
        if (entry.image_url) return entry.image_url;
        if (wikiThumbCache.has(entry.title)) {
            const cached = wikiThumbCache.get(entry.title);
            entry.image_url = cached.image_url;
            if (!entry.summary && cached.extract) entry.summary = cached.extract;
            return entry.image_url;
        }
        try {
            const encoded = encodeURIComponent(entry.title.trim().replace(/ /g, '_'));
            const res = await fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encoded}`, {
                headers: { 'Accept': 'application/json' }
            });
            if (res.ok) {
                const data = await res.json();
                const imgUrl = data?.originalimage?.source || data?.thumbnail?.source || null;
                const extract = data?.extract || '';
                wikiThumbCache.set(entry.title, { image_url: imgUrl, extract });
                if (imgUrl) entry.image_url = imgUrl;
                if (!entry.summary && extract) entry.summary = extract;
                return imgUrl;
            }
        } catch (e) {}
        return null;
    }

    // ============================================================
    // 1. FEUILLE DE STYLES COMPLÈTE ET INTÉGRALE (BULK + SUMMARY + TINDER POP-UP)
    // ============================================================
    function ensureBulkOpenerStyles() {
        if (document.getElementById('wm-bulk-opener-styles')) return;
        const style = document.createElement('style');
        style.id = 'wm-bulk-opener-styles';
        style.textContent = `
            /* --- BARRE D'OUVERTURE SUR /pulls --- */
            #wm-bulk-opener-bar {
                background: rgba(15, 23, 42, 0.94);
                border: 1px solid rgba(99, 102, 241, 0.45);
                border-radius: 14px;
                padding: 12px 18px;
                margin: 12px auto;
                max-width: 680px;
                display: flex;
                flex-direction: column;
                gap: 10px;
                box-shadow: 0 12px 30px -10px rgba(0, 0, 0, 0.75), 0 0 20px rgba(99, 102, 241, 0.14);
                font-family: 'Inter', system-ui, -apple-system, sans-serif;
                color: #f8fafc;
                backdrop-filter: blur(8px);
                transition: all 0.2s ease;
            }
            .wm-bo-controls {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                flex-wrap: wrap;
            }
            .wm-bo-qty-wrap {
                display: flex;
                align-items: center;
                gap: 8px;
                background: rgba(30, 41, 59, 0.85);
                border: 1px solid rgba(148, 163, 184, 0.25);
                border-radius: 10px;
                padding: 6px 10px;
            }
            .wm-bo-qty-input {
                width: 48px;
                background: rgba(15, 23, 42, 0.9);
                border: 1px solid rgba(99, 102, 241, 0.4);
                border-radius: 6px;
                color: #f8fafc;
                font-weight: 800;
                font-size: 13px;
                text-align: center;
                padding: 4px;
                outline: none;
            }
            .wm-bo-btn-main {
                flex: 1;
                background: linear-gradient(135deg, #4f46e5, #6366f1);
                color: #ffffff;
                border: none;
                border-radius: 10px;
                padding: 10px 18px;
                font-size: 13px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 8px;
                box-shadow: 0 4px 15px rgba(79, 70, 229, 0.4);
                transition: all 0.15s ease;
                white-space: nowrap;
            }
            .wm-bo-btn-main:hover:not(:disabled) {
                filter: brightness(1.12);
                transform: translateY(-1px);
            }
            .wm-bo-btn-main:disabled {
                opacity: 0.5;
                cursor: not-allowed;
                transform: none;
            }
            .wm-bo-btn-stop {
                background: linear-gradient(135deg, #dc2626, #ef4444);
                color: #ffffff;
                border: none;
                border-radius: 10px;
                padding: 10px 16px;
                font-size: 13px;
                font-weight: 800;
                cursor: pointer;
                display: none;
                align-items: center;
                gap: 6px;
                box-shadow: 0 4px 15px rgba(220, 38, 38, 0.4);
                transition: all 0.15s ease;
            }
            .wm-bo-status-banner {
                display: none;
                flex-direction: column;
                gap: 6px;
                background: rgba(2, 6, 23, 0.65);
                border: 1px solid rgba(148, 163, 184, 0.15);
                border-radius: 8px;
                padding: 8px 12px;
                font-size: 12px;
            }
            .wm-bo-status-banner.is-antibot {
                border-color: #f59e0b;
                background: rgba(245, 158, 11, 0.12);
                color: #fcd34d;
                animation: wmPulseBorder 1.5s infinite;
            }
            @keyframes wmPulseBorder {
                0%, 100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.3); }
                50% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
            }
            .wm-bo-progress-track {
                width: 100%;
                height: 5px;
                background: rgba(30, 41, 59, 0.9);
                border-radius: 999px;
                overflow: hidden;
            }
            .wm-bo-progress-fill {
                height: 100%;
                width: 0%;
                background: linear-gradient(90deg, #6366f1, #38bdf8);
                border-radius: 999px;
                transition: width 0.25s ease;
            }

            /* --- OVERLAYS MODAUX PLEIN ÉCRAN (POP-UP Z-INDEX 999990) --- */
            #wm-bo-summary-overlay, #wm-tinder-overlay, #wm-settings-overlay, #wm-global-multi-overlay {
                position: fixed !important;
                top: 0 !important;
                left: 0 !important;
                right: 0 !important;
                bottom: 0 !important;
                width: 100vw !important;
                height: 100vh !important;
                background: rgba(2, 6, 23, 0.88) !important;
                backdrop-filter: blur(12px) !important;
                z-index: 999990 !important;
                display: flex !important;
                align-items: center !important;
                justify-content: center !important;
                padding: 16px !important;
                box-sizing: border-box !important;
                font-family: 'Inter', system-ui, -apple-system, sans-serif !important;
                animation: wmBoFadeIn 0.18s ease-out;
            }
            @keyframes wmBoFadeIn {
                from { opacity: 0; transform: scale(0.97); }
                to { opacity: 1; transform: scale(1); }
            }

            /* --- MODALE RÉCAPITULATIVE DE FIN DE TIRAGE --- */
            .wm-bo-modal {
                background: #0f172a;
                border: 1px solid rgba(99, 102, 241, 0.45);
                border-radius: 16px;
                width: 95vw;
                max-width: 1180px;
                height: 88vh;
                max-height: 88vh;
                display: flex;
                flex-direction: column;
                color: #f8fafc;
                box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.9), 0 0 35px rgba(99, 102, 241, 0.18);
                overflow: hidden;
            }
            .wm-bo-modal-header {
                padding: 16px 24px;
                background: rgba(15, 23, 42, 0.98);
                border-bottom: 1px solid rgba(148, 163, 184, 0.15);
                display: flex;
                flex-wrap: wrap;
                justify-content: space-between;
                align-items: center;
                gap: 14px;
            }
            .wm-bo-rarity-pills {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-wrap: wrap;
            }
            .wm-bo-rarity-pill {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 4px 11px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 800;
                cursor: pointer;
                user-select: none;
                border: 2px solid transparent;
                transition: all 0.15s ease;
                opacity: 0.85;
            }
            .wm-bo-rarity-pill:hover { opacity: 1; transform: translateY(-1px); }
            .wm-bo-rarity-pill.is-active {
                opacity: 1;
                border-color: #ffffff;
                box-shadow: 0 0 12px rgba(255, 255, 255, 0.35);
                transform: scale(1.05);
            }
            .wm-bo-rarity-pill.is-zero { opacity: 0.35; }
            .wm-bo-toolbar {
                padding: 12px 24px;
                background: rgba(2, 6, 23, 0.65);
                border-bottom: 1px solid rgba(148, 163, 184, 0.14);
                display: flex;
                flex-wrap: wrap;
                gap: 10px;
                align-items: center;
                justify-content: space-between;
            }
            .wm-bo-input, .wm-bo-select {
                background: rgba(30, 41, 59, 0.9);
                border: 1px solid rgba(148, 163, 184, 0.28);
                border-radius: 8px;
                padding: 8px 12px;
                color: #f8fafc;
                font-size: 12px;
                outline: none;
                transition: border-color 0.15s;
            }
            .wm-bo-input:focus, .wm-bo-select:focus { border-color: #6366f1; }
            .wm-bo-apply-tags-btn {
                background: linear-gradient(135deg, #10b981, #059669);
                color: #ffffff;
                border: none;
                border-radius: 9px;
                padding: 9px 14px;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 7px;
                box-shadow: 0 4px 14px rgba(16, 185, 129, 0.35);
                transition: all 0.15s ease;
            }
            .wm-bo-apply-tags-btn:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
            .wm-bo-dup-btn {
                background: linear-gradient(135deg, #e11d48, #be123c);
                color: #ffffff;
                border: none;
                border-radius: 9px;
                padding: 9px 14px;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                box-shadow: 0 4px 14px rgba(225, 29, 72, 0.35);
                transition: all 0.15s ease;
            }
            .wm-bo-tinder-launch-btn {
                background: linear-gradient(135deg, #ec4899, #db2777);
                color: #ffffff;
                border: none;
                border-radius: 9px;
                padding: 9px 14px;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                box-shadow: 0 4px 14px rgba(236, 72, 153, 0.35);
                transition: all 0.15s ease;
            }
            .wm-bo-bulk-delete-btn {
                background: linear-gradient(135deg, #dc2626, #b91c1c);
                color: #ffffff;
                border: none;
                border-radius: 9px;
                padding: 9px 14px;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 7px;
            }
            .wm-bo-bulk-delete-btn:disabled { opacity: 0.45; cursor: not-allowed; }
            .wm-bo-trash-btn {
                background: rgba(30, 41, 59, 0.8);
                border: 1px solid rgba(239, 68, 68, 0.35);
                color: #ef4444;
                border-radius: 7px;
                width: 26px;
                height: 26px;
                font-size: 12px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                flex-shrink: 0;
            }
            .wm-bo-trash-btn.is-active {
                background: #ef4444;
                border-color: #f87171;
                color: #ffffff;
            }
            .wm-bo-card-row.is-marked-delete {
                border-color: rgba(239, 68, 68, 0.55);
                background: rgba(69, 10, 10, 0.3);
            }
            .wm-bo-card-row.is-card-deleted {
                opacity: 0.45;
                filter: grayscale(0.8);
                pointer-events: none;
            }
            .wm-bo-tag-search-input {
                width: 100%;
                background: rgba(15, 23, 42, 0.95);
                border: 1px solid rgba(99, 102, 241, 0.45);
                border-radius: 6px;
                padding: 6px 10px;
                color: #f8fafc;
                font-size: 12px;
                outline: none;
                box-sizing: border-box;
            }
            .wm-bo-cards-list {
                padding: 16px 24px;
                overflow-y: auto;
                flex: 1;
                display: flex;
                flex-direction: column;
                gap: 10px;
            }
            .wm-bo-card-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                padding: 10px 16px;
                background: rgba(30, 41, 59, 0.55);
                border: 1px solid rgba(148, 163, 184, 0.16);
                border-radius: 12px;
                transition: all 0.15s ease;
            }
            .wm-bo-card-row:hover {
                border-color: rgba(99, 102, 241, 0.45);
                background: rgba(30, 41, 59, 0.85);
            }
            .wm-bo-card-left {
                display: flex;
                align-items: center;
                gap: 12px;
                min-width: 0;
                flex: 1;
            }
            .wm-bo-thumb {
                width: 44px;
                height: 60px;
                border-radius: 7px;
                background: rgba(15, 23, 42, 0.95);
                border: 1px solid rgba(148, 163, 184, 0.25);
                display: flex;
                align-items: center;
                justify-content: center;
                overflow: hidden;
                flex-shrink: 0;
            }
            .wm-bo-thumb img { width: 100%; height: 100%; object-fit: cover; }
            .wm-bo-rarity-badge {
                padding: 3px 7px;
                border-radius: 6px;
                font-size: 11px;
                font-weight: 900;
                letter-spacing: 0.4px;
                flex-shrink: 0;
                min-width: 28px;
                text-align: center;
            }
            .wm-bo-card-title-link {
                font-weight: 700;
                font-size: 13.5px;
                color: #f1f5f9;
                text-decoration: none;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                display: inline-block;
                max-width: 100%;
            }
            .wm-bo-card-title-link:hover { color: #38bdf8; text-decoration: underline; }
            .wm-bo-card-meta {
                font-size: 11px;
                color: #94a3b8;
                display: flex;
                flex-wrap: wrap;
                gap: 10px;
                align-items: center;
                margin-top: 3px;
            }
            .wm-bo-price-badge {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 2px 7px;
                border-radius: 5px;
                font-weight: 700;
                font-family: 'JetBrains Mono', monospace;
                font-size: 11px;
                background: rgba(245, 158, 11, 0.14);
                color: #fbbf24;
                border: 1px solid rgba(245, 158, 11, 0.3);
            }
            .wm-bo-price-badge.is-loading {
                background: rgba(56, 189, 248, 0.12);
                color: #7dd3fc;
                border-color: rgba(56, 189, 248, 0.25);
            }
            .wm-bo-price-badge.is-empty {
                background: rgba(148, 163, 184, 0.1);
                color: #64748b;
                border-color: rgba(148, 163, 184, 0.2);
            }
            .wm-bo-tags-zone {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-wrap: wrap;
                justify-content: flex-end;
                max-width: 52%;
            }
            .wm-bo-tag-chip {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 4px 10px;
                border-radius: 7px;
                font-size: 11px;
                font-weight: 800;
                color: #090d16;
                box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
                user-select: none;
            }
            .wm-bo-tag-chip.is-applied { outline: 2px solid #10b981; }
            .wm-bo-tag-remove {
                background: rgba(0, 0, 0, 0.22);
                border: none;
                color: #ffffff;
                border-radius: 50%;
                width: 15px;
                height: 15px;
                font-size: 9px;
                font-weight: 900;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
            }
            .wm-bo-tag-remove:hover { background: #ef4444; }
            .wm-bo-tag-add-wrap { position: relative; display: inline-flex; }
            .wm-bo-tag-add-btn {
                background: rgba(99, 102, 241, 0.16);
                color: #a5b4fc;
                border: 1px dashed rgba(99, 102, 241, 0.55);
                border-radius: 7px;
                width: 26px;
                height: 26px;
                font-size: 14px;
                font-weight: 800;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
            }
            .wm-bo-tag-dropdown {
                position: absolute;
                top: calc(100% + 6px);
                right: 0;
                background: #1e293b;
                border: 1px solid rgba(99, 102, 241, 0.5);
                border-radius: 10px;
                padding: 8px;
                width: 240px;
                max-height: 280px;
                z-index: 100030;
                box-shadow: 0 14px 32px rgba(0, 0, 0, 0.85);
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .wm-bo-tag-dropdown-list {
                display: flex;
                flex-direction: column;
                gap: 3px;
                max-height: 190px;
                overflow-y: auto;
            }
            .wm-bo-tag-dropdown-item {
                display: flex;
                align-items: center;
                gap: 8px;
                padding: 6px 10px;
                border-radius: 6px;
                background: transparent;
                border: none;
                color: #f1f5f9;
                font-size: 12px;
                font-weight: 600;
                text-align: left;
                cursor: pointer;
            }
            .wm-bo-tag-dropdown-item:hover { background: rgba(99, 102, 241, 0.28); }
            .wm-bo-modal-footer {
                padding: 14px 24px;
                background: rgba(15, 23, 42, 0.98);
                border-top: 1px solid rgba(148, 163, 184, 0.15);
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 12px;
                flex-wrap: wrap;
            }

            /* --- MODE TINDER PRO (POP-UP 60 FPS TCG STACK & VALIDATION ESPACE) --- */
            .wm-tinder-shell {
                width: 96vw;
                max-width: 780px;
                height: 92vh;
                max-height: 890px;
                background: radial-gradient(circle at 50% 25%, #1e293b 0%, #090d16 75%);
                border: 1px solid rgba(148, 163, 184, 0.25);
                border-radius: 24px;
                display: flex;
                flex-direction: column;
                justify-content: space-between;
                box-shadow: 0 30px 80px rgba(0, 0, 0, 0.95), 0 0 50px rgba(99, 102, 241, 0.18);
                overflow: hidden;
                color: #f8fafc;
                user-select: none;
                position: relative;
            }
            .wm-tinder-header {
                padding: 12px 22px;
                background: rgba(15, 23, 42, 0.9);
                backdrop-filter: blur(12px);
                border-bottom: 1px solid rgba(148, 163, 184, 0.14);
                display: flex;
                justify-content: space-between;
                align-items: center;
                z-index: 20;
            }
            .wm-tinder-progress-bar {
                height: 4px;
                width: 100%;
                background: rgba(30, 41, 59, 0.9);
                overflow: hidden;
            }
            .wm-tinder-progress-fill {
                height: 100%;
                background: linear-gradient(90deg, #ec4899, #6366f1, #10b981);
                transition: width 0.3s cubic-bezier(0.22, 1, 0.36, 1);
            }
            .wm-tinder-stage {
                flex: 1;
                position: relative;
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 12px 20px;
                perspective: 1400px;
                overflow: hidden;
                min-height: 430px;
            }
            .wm-tinder-card {
                width: 356px;
                max-width: 88vw;
                height: 485px;
                max-height: 55vh;
                border-radius: 20px;
                background: #0f172a;
                border: 3px solid var(--wm-rarity-color, #6366f1);
                box-shadow: 0 24px 50px -12px rgba(0, 0, 0, 0.88), 0 0 28px var(--wm-rarity-glow, rgba(99, 102, 241, 0.32));
                position: absolute;
                display: flex;
                flex-direction: column;
                justify-content: space-between;
                overflow: hidden;
                cursor: grab;
                will-change: transform, opacity;
                touch-action: none;
                transform-origin: 50% 85%;
            }
            .wm-tinder-card:active { cursor: grabbing; }
            .wm-tinder-card.is-bg-1 {
                pointer-events: none;
                z-index: 5;
                transform: translate3d(0, 18px, -50px) scale(0.93);
                opacity: 0.6;
                filter: brightness(0.65);
                transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.35s ease;
            }
            .wm-tinder-card.is-bg-2 {
                pointer-events: none;
                z-index: 4;
                transform: translate3d(0, 34px, -100px) scale(0.86);
                opacity: 0.3;
                filter: brightness(0.45);
                transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.35s ease;
            }
            .wm-tinder-card.is-active-card { z-index: 10; }
            .wm-tinder-card.is-staged-right {
                transform: translate3d(24px, -4px, 0) rotate(3.2deg);
                box-shadow: 0 25px 55px rgba(0,0,0,0.9), 0 0 38px rgba(16, 185, 129, 0.6);
                transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease;
            }
            .wm-tinder-card.is-staged-left {
                transform: translate3d(-24px, -4px, 0) rotate(-3.2deg);
                box-shadow: 0 25px 55px rgba(0,0,0,0.9), 0 0 38px rgba(245, 158, 11, 0.6);
                transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease;
            }
            .wm-tinder-card.is-staged-custom {
                transform: translate3d(0, -8px, 0) scale(1.015);
                box-shadow: 0 25px 55px rgba(0,0,0,0.9), 0 0 38px rgba(56, 189, 248, 0.6);
                transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease;
            }
            .wm-tinder-media {
                position: absolute;
                inset: 0;
                z-index: 1;
                background: radial-gradient(circle at 50% 35%, #1e293b 0%, #090d16 80%);
                overflow: hidden;
            }
            .wm-tinder-media-blur {
                position: absolute;
                inset: -25px;
                background-size: cover;
                background-position: center;
                filter: blur(20px) brightness(0.45) saturate(1.35);
                transform: scale(1.12);
            }
            .wm-tinder-media-img {
                position: relative;
                width: 100%;
                height: 64%;
                object-fit: contain;
                z-index: 2;
                padding: 46px 14px 0 14px;
                box-sizing: border-box;
                pointer-events: none;
                filter: drop-shadow(0 10px 18px rgba(0,0,0,0.65));
            }
            .wm-tinder-scrim {
                position: absolute;
                inset: 0;
                z-index: 3;
                pointer-events: none;
                background: linear-gradient(
                    180deg,
                    rgba(9,13,22,0.65) 0%,
                    rgba(9,13,22,0.05) 22%,
                    rgba(9,13,22,0.55) 50%,
                    rgba(9,13,22,0.96) 70%,
                    #090d16 100%
                );
            }
            .wm-tinder-drag-glow { position: absolute; inset: 0; z-index: 12; pointer-events: none; opacity: 0; }
            .wm-tinder-stamp {
                position: absolute;
                top: 56px;
                padding: 6px 16px;
                border-radius: 10px;
                font-size: 19px;
                font-weight: 900;
                letter-spacing: 2px;
                text-transform: uppercase;
                opacity: 0;
                pointer-events: none;
                z-index: 15;
                border: 3.5px solid currentColor;
                backdrop-filter: blur(6px);
                box-shadow: 0 8px 25px rgba(0,0,0,0.55);
            }
            .wm-tinder-stamp.right { left: 18px; color: #10b981; background: rgba(6, 78, 59, 0.72); transform: rotate(-13deg); }
            .wm-tinder-stamp.left  { right: 18px; color: #f59e0b; background: rgba(120, 53, 15, 0.72); transform: rotate(13deg); }
            .wm-tinder-stamp.up    { top: 50px; left: 50%; color: #38bdf8; background: rgba(12, 74, 110, 0.78); transform: translateX(-50%); }
            .wm-tinder-card-top {
                position: relative;
                z-index: 6;
                padding: 12px 14px;
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: 8px;
            }
            .wm-tinder-rarity-pill {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 4px 11px;
                border-radius: 999px;
                font-size: 11.5px;
                font-weight: 900;
                letter-spacing: 0.5px;
                box-shadow: 0 4px 12px rgba(0,0,0,0.6);
                border: 1px solid rgba(255,255,255,0.28);
            }
            .wm-tinder-top-right-badges {
                display: flex;
                flex-direction: column;
                align-items: flex-end;
                gap: 5px;
            }
            .wm-tinder-card-bottom {
                position: relative;
                z-index: 6;
                padding: 12px 16px 14px;
                display: flex;
                flex-direction: column;
                gap: 7px;
            }
            .wm-tinder-card-tags {
                display: flex;
                flex-wrap: wrap;
                gap: 5px;
                align-items: center;
                min-height: 24px;
            }
            .wm-tinder-tag-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 3px 9px;
                border-radius: 6px;
                font-size: 10.5px;
                font-weight: 800;
                color: #090d16;
                box-shadow: 0 2px 6px rgba(0,0,0,0.45);
                cursor: pointer;
                transition: transform 0.12s ease, filter 0.12s ease;
            }
            .wm-tinder-tag-pill:hover { transform: scale(1.06); filter: brightness(1.1); }
            .wm-tinder-tag-pill.is-staged-new { outline: 2px solid #ffffff; }
            .wm-tinder-stage-banner {
                padding: 8px 20px;
                background: rgba(15, 23, 42, 0.92);
                border-top: 1px solid rgba(148, 163, 184, 0.14);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                z-index: 20;
            }
            .wm-tinder-space-cta {
                background: linear-gradient(135deg, #4f46e5, #6366f1);
                color: #ffffff;
                border: 1px solid rgba(165, 180, 252, 0.45);
                border-radius: 999px;
                padding: 7px 18px;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 8px;
                box-shadow: 0 4px 15px rgba(79, 70, 229, 0.4);
                transition: all 0.16s ease;
            }
            .wm-tinder-space-cta.is-ready-pulse {
                background: linear-gradient(135deg, #10b981, #059669);
                border-color: #6ee7b7;
                box-shadow: 0 0 22px rgba(16, 185, 129, 0.55);
            }
            .wm-tinder-controls-bar {
                padding: 10px 22px 14px;
                background: rgba(9, 13, 22, 0.96);
                border-top: 1px solid rgba(148, 163, 184, 0.14);
                display: flex;
                flex-direction: column;
                gap: 10px;
                z-index: 20;
            }
            .wm-tinder-action-dock { display: flex; justify-content: center; align-items: center; gap: 12px; }
            .wm-tinder-dock-btn {
                flex: 1;
                max-width: 215px;
                height: 42px;
                border-radius: 999px;
                border: 1.5px solid rgba(148, 163, 184, 0.25);
                background: rgba(30, 41, 59, 0.75);
                color: #f8fafc;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 7px;
                transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), background 0.16s ease, box-shadow 0.16s ease;
            }
            .wm-tinder-dock-btn:hover { transform: translateY(-2px) scale(1.03); }
            .wm-tinder-dock-btn:active { transform: translateY(0) scale(0.96); }
            .wm-tinder-dock-btn.btn-nope { border-color: rgba(245, 158, 11, 0.55); color: #fcd34d; background: rgba(245, 158, 11, 0.12); }
            .wm-tinder-dock-btn.btn-nope:hover, .wm-tinder-dock-btn.btn-nope.is-selected { background: #f59e0b; color: #090d16; box-shadow: 0 6px 20px rgba(245, 158, 11, 0.45); }
            .wm-tinder-dock-btn.btn-super { border-color: rgba(56, 189, 248, 0.55); color: #7dd3fc; background: rgba(56, 189, 248, 0.12); }
            .wm-tinder-dock-btn.btn-super:hover, .wm-tinder-dock-btn.btn-super.is-selected { background: #38bdf8; color: #090d16; box-shadow: 0 6px 20px rgba(56, 189, 248, 0.45); }
            .wm-tinder-dock-btn.btn-like { border-color: rgba(16, 185, 129, 0.55); color: #6ee7b7; background: rgba(16, 185, 129, 0.12); }
            .wm-tinder-dock-btn.btn-like:hover, .wm-tinder-dock-btn.btn-like.is-selected { background: #10b981; color: #090d16; box-shadow: 0 6px 20px rgba(16, 185, 129, 0.45); }
            .wm-tinder-custom-drawer {
                position: absolute;
                inset: 0;
                background: rgba(9, 13, 22, 0.96);
                backdrop-filter: blur(10px);
                z-index: 30;
                display: none;
                flex-direction: column;
                padding: 18px;
                gap: 10px;
            }
        `;
        document.head.appendChild(style);
    }

    // ============================================================
    // 2. INTERCEPTEUR GLOBAL ANTI-BOT & TURNSTILE AUTONOME
    // ============================================================
    function installHumanCheckInterceptor() {
        if (window._wmHumanCheckHooked) return;
        window._wmHumanCheckHooked = true;

        const notifyHumanCheckSuccess = () => {
            if (typeof window.logToPanel === 'function') {
                window.logToPanel('🛡️ Vérification anti-bot validée ! Reprise dans 1s...');
            }
            window.dispatchEvent(new CustomEvent('wm-turnstile-success'));
            const strayModal = document.getElementById('wm-turnstile-modal-overlay');
            if (strayModal) {
                const sub = strayModal.querySelector('#wm-turnstile-subtext');
                if (sub) {
                    sub.textContent = '✅ Vérification validée avec succès !';
                    sub.style.color = '#34d399';
                }
                setTimeout(() => strayModal.remove(), 400);
            }
            const resolvers = openerState.humanCheckResolvers.splice(0);
            resolvers.forEach(resolve => {
                try { resolve(true); } catch (e) {}
            });
        };

        const targetWin = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
        const origFetch = targetWin.fetch;
        if (typeof origFetch === 'function') {
            targetWin.fetch = async function(...args) {
                const res = await origFetch.apply(this, args);
                try {
                    const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
                    if (reqUrl.includes('/api/human-check')) {
                        const clone = res.clone();
                        clone.json().then(data => {
                            if (data && data.ok === true) notifyHumanCheckSuccess();
                        }).catch(() => {});
                    }
                } catch (e) {}
                return res;
            };
        }

        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function(method, url, ...rest) {
            this._wmUrl = typeof url === 'string' ? url : String(url || '');
            return origOpen.call(this, method, url, ...rest);
        };
        XMLHttpRequest.prototype.send = function(...args) {
            if (this._wmUrl && this._wmUrl.includes('/api/human-check')) {
                this.addEventListener('load', function() {
                    try {
                        const data = JSON.parse(this.responseText);
                        if (data && data.ok === true) notifyHumanCheckSuccess();
                    } catch (e) {}
                });
            }
            return origSend.apply(this, args);
        };
    }

    function ensureTurnstileScriptLoaded() {
        return new Promise((resolve, reject) => {
            const targetWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
            if (targetWin.turnstile && typeof targetWin.turnstile.render === 'function') {
                return resolve(targetWin.turnstile);
            }
            let existingScript = document.querySelector('script[src*="turnstile"]');
            if (!existingScript) {
                existingScript = document.createElement('script');
                existingScript.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
                existingScript.async = true;
                existingScript.defer = true;
                (document.head || document.documentElement).appendChild(existingScript);
            }
            let checks = 0;
            const interval = setInterval(() => {
                checks++;
                const t = (typeof unsafeWindow !== 'undefined' && unsafeWindow.turnstile) || window.turnstile;
                if (t && typeof t.render === 'function') {
                    clearInterval(interval);
                    return resolve(t);
                }
                if (checks > 80) {
                    clearInterval(interval);
                    reject(new Error("Timeout lors du chargement de l'API Cloudflare Turnstile"));
                }
            }, 100);
        });
    }

    function getTurnstileSiteKey() {
        const elWithKey = document.querySelector('[data-sitekey]');
        if (elWithKey) {
            const key = elWithKey.getAttribute('data-sitekey');
            if (key && key.startsWith('0x4')) return key;
        }
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow._wmTurnstileSiteKey) {
            return unsafeWindow._wmTurnstileSiteKey;
        }
        return '0x4AAAAAAEW_2IAWonrk_N5i';
    }

    function triggerAutonomousTurnstile(options = {}) {
        return new Promise(async (resolve) => {
            let overlay = null;
            let widgetId = null;
            let resolved = false;
            let subtext = null;
            const isProactive = Boolean(options && options.proactive);

            const cleanup = () => {
                window.removeEventListener('wm-turnstile-success', onTurnstileSuccess);
                if (widgetId !== null) {
                    try {
                        const t = (typeof unsafeWindow !== 'undefined' && unsafeWindow.turnstile) || window.turnstile;
                        if (t && typeof t.remove === 'function') t.remove(widgetId);
                    } catch (e) {}
                    widgetId = null;
                }
                if (overlay) {
                    overlay.remove();
                    overlay = null;
                }
            };

            const onFinish = (success) => {
                if (resolved) return;
                resolved = true;
                cleanup();
                resolve(success);
            };

            const onTurnstileSuccess = () => {
                window.wmLastHumanCheckAt = Date.now();
                try { localStorage.setItem('wmLastHumanCheckAt', String(Date.now())); } catch(e) {}
                if (subtext) {
                    subtext.textContent = '✅ Vérification validée avec succès ! (~20 min de clémence)';
                    subtext.style.color = '#34d399';
                }
                setTimeout(() => onFinish(true), 600);
            };
            window.addEventListener('wm-turnstile-success', onTurnstileSuccess, { once: true });

            try {
                if (!isProactive) {
                    updateStatusBanner('🛡️ Initialisation anti-bot...', 'En attente Cloudflare', true);
                }
                const turnstile = await ensureTurnstileScriptLoaded();
                const siteKey = getTurnstileSiteKey();

                overlay = document.createElement('div');
                overlay.id = 'wm-turnstile-modal-overlay';
                overlay.style.cssText = `
                    position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                    background: rgba(15, 23, 42, 0.75); backdrop-filter: blur(6px);
                    z-index: 999999; display: flex; align-items: center; justify-content: center; padding: 16px;
                `;
                const modalTitle = isProactive ? '🛡️ Pré-validation Anti-Bot (Turnstile)' : 'Vérification Anti-Bot requise';
                const initialSubtext = isProactive ? 'Cochez la case ci-dessous pour obtenir ~20 min de clémence serveur.' : 'Résolution Cloudflare Turnstile en cours...';
                const cancelLabel = isProactive ? 'Fermer' : 'Annuler l\'ouverture';

                overlay.innerHTML = `
                    <div style="background:#1e293b;border:1px solid rgba(148,163,184,0.25);border-radius:14px;padding:24px;max-width:380px;width:100%;box-shadow:0 20px 40px rgba(0,0,0,0.5);text-align:center;display:flex;flex-direction:column;align-items:center;gap:16px;font-family:inherit;color:#f8fafc;">
                        <div style="font-size:32px;line-height:1;">🛡️</div>
                        <div>
                            <div style="font-size:16px;font-weight:800;color:#f8fafc;margin-bottom:4px;">${modalTitle}</div>
                            <div id="wm-turnstile-subtext" style="font-size:12px;color:#94a3b8;">${initialSubtext}</div>
                        </div>
                        <div id="wm-turnstile-widget-slot" style="min-height:65px;display:flex;align-items:center;justify-content:center;"></div>
                        <div style="display:flex;gap:8px;width:100%;">
                            <button type="button" id="wm-turnstile-cancel-btn" style="flex:1;background:rgba(51,65,85,0.8);border:1px solid rgba(148,163,184,0.2);color:#cbd5e1;padding:8px 12px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;">
                                ${cancelLabel}
                            </button>
                        </div>
                    </div>
                `;
                document.body.appendChild(overlay);

                const widgetSlot = overlay.querySelector('#wm-turnstile-widget-slot');
                subtext = overlay.querySelector('#wm-turnstile-subtext');
                const cancelBtn = overlay.querySelector('#wm-turnstile-cancel-btn');

                cancelBtn.addEventListener('click', () => {
                    openerState.stopRequested = true;
                    onFinish(false);
                });

                widgetId = turnstile.render(widgetSlot, {
                    sitekey: siteKey,
                    theme: 'dark',
                    callback: async function(token) {
                        if (subtext) {
                            subtext.textContent = 'Validation auprès du serveur...';
                            subtext.style.color = '#38bdf8';
                        }
                        try {
                            const resp = await fetch('https://www.wiki-masters.com/api/human-check', {
                                method: 'POST',
                                credentials: 'include',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ token: token })
                            });
                            let isOk = false;
                            try {
                                const data = await resp.json();
                                isOk = Boolean(resp.ok && (!data || data.ok === true || data.success === true || !data.error));
                            } catch (e) { isOk = resp.ok; }

                            if (isOk) {
                                window.wmLastHumanCheckAt = Date.now();
                                try { localStorage.setItem('wmLastHumanCheckAt', String(Date.now())); } catch(e) {}
                                if (subtext) {
                                    subtext.textContent = '✅ Vérification validée avec succès ! (~20 min de clémence)';
                                    subtext.style.color = '#34d399';
                                }
                                window.dispatchEvent(new CustomEvent('wm-turnstile-success'));
                                setTimeout(() => onFinish(true), 600);
                                return;
                            }
                        } catch (e) {}

                        if (!resolved && subtext) {
                            subtext.textContent = 'Échec de validation, nouvelle tentative...';
                            subtext.style.color = '#f87171';
                            setTimeout(() => {
                                try {
                                    const t = (typeof unsafeWindow !== 'undefined' && unsafeWindow.turnstile) || window.turnstile;
                                    if (t && widgetId !== null) t.reset(widgetId);
                                } catch (e) {}
                            }, 1200);
                        }
                    }
                });

                const checkStopTimer = setInterval(() => {
                    if (openerState.stopRequested && !resolved) {
                        clearInterval(checkStopTimer);
                        onFinish(false);
                    }
                }, 300);
            } catch (err) {
                onFinish(false);
            }
        });
    }

    function waitForHumanCheckSuccess() {
        return new Promise(resolve => {
            openerState.humanCheckResolvers.push(resolve);
        });
    }

    // ============================================================
    // 3. DÉTECTION & TAGGING AUTOMATIQUE DES DOUBLONS
    // ============================================================
    async function detectDuplicatesInBatch(entries, checkExistingCollection = true) {
        const ownedCountsByCardId = new Map();
        const existingUserCardIds = new Set();

        if (checkExistingCollection && window.wmIDB && typeof window.wmIDB.getAll === 'function') {
            try {
                const col = await window.wmIDB.getAll(window.wmIDB.stores.COLLECTION);
                if (Array.isArray(col)) {
                    for (const c of col) {
                        const cid = c.card_id || c.id;
                        const ucid = c.userCardId || c.id;
                        if (cid) ownedCountsByCardId.set(cid, (ownedCountsByCardId.get(cid) || 0) + 1);
                        if (ucid) existingUserCardIds.add(ucid);
                    }
                }
            } catch (e) {}
        }

        const seenInBatchByCardId = new Map();
        const duplicateEntries = [];

        for (const entry of (entries || [])) {
            const cid = entry.cardId || entry.card_id || entry.id;
            const ucid = entry.userCardId;
            if (!cid || !ucid || entry.isDeleted) continue;

            const prevBatchCount = seenInBatchByCardId.get(cid) || 0;
            seenInBatchByCardId.set(cid, prevBatchCount + 1);

            const alreadyInIdb = existingUserCardIds.has(ucid)
                ? Math.max(0, (ownedCountsByCardId.get(cid) || 1) - 1)
                : (ownedCountsByCardId.get(cid) || 0);

            const isDuplicate = (prevBatchCount >= 1) || (alreadyInIdb >= 1) || (entry.ownedCount && entry.ownedCount > 1);
            entry.isDuplicateCopy = Boolean(isDuplicate);

            if (isDuplicate) {
                duplicateEntries.push(entry);
            }
        }

        return duplicateEntries;
    }

    async function ensureConfiguredTagOnAccount(tagName, tagColor = '#dc2626') {
        if (!Array.isArray(window.wmTagsCache) || window.wmTagsCache.length === 0) {
            if (typeof window.wmFetchTags === 'function') {
                try { await window.wmFetchTags(); } catch (e) {}
            }
        }
        const cleanName = String(tagName || 'Doublon').trim();
        let found = (window.wmTagsCache || []).find(t => t.name.trim().toLowerCase() === cleanName.toLowerCase());
        if (!found && typeof window.wmCreateTag === 'function') {
            found = await window.wmCreateTag(cleanName, tagColor || '#dc2626');
            if (typeof window.logToPanel === 'function') {
                window.logToPanel(`🏷️ Tag "${cleanName}" créé automatiquement sur ce compte.`);
            }
        }
        return found || null;
    }

    async function autoTagDuplicatesInEntries(entries, applyImmediatelyToServer = false) {
        const settings = getSettingsSafe();
        const dupTag = await ensureConfiguredTagOnAccount(
            settings.duplicateTagName || 'Doublon',
            settings.duplicateTagColor || '#dc2626'
        );
        if (!dupTag) throw new Error('Impossible de récupérer ou créer le tag Doublon.');

        const duplicates = await detectDuplicatesInBatch(entries, true);
        const batchPairs = [];

        for (const entry of duplicates) {
            entry.suggestedTags = entry.suggestedTags || new Set();
            entry.appliedTags = entry.appliedTags || new Set();
            entry.suggestedTags.add(dupTag.id);

            if (applyImmediatelyToServer && entry.userCardId && !entry.appliedTags.has(dupTag.id)) {
                batchPairs.push({
                    user_card_id: entry.userCardId,
                    tag_id: dupTag.id,
                    entry
                });
            }
        }

        if (applyImmediatelyToServer && batchPairs.length > 0 && typeof window.wmApplyTagsBatch === 'function') {
            const res = await window.wmApplyTagsBatch(
                batchPairs.map(p => ({ user_card_id: p.user_card_id, tag_id: p.tag_id }))
            );
            if (res && res.ok) {
                batchPairs.forEach(p => p.entry.appliedTags.add(dupTag.id));
            }
        }

        return { tag: dupTag, duplicatesCount: duplicates.length, appliedCount: batchPairs.length };
    }

    /**
     * Applique automatiquement les étiquettes (tags) selon les règles et tags propres au compte actif
     * sur toutes les cartes obtenues lors du tirage (notamment lors du Tout Ouvrir Partout / multi-comptes).
     */
    async function applyAutoTagsForPulledCards(entries, accountMeta = null) {
        if (!Array.isArray(entries) || entries.length === 0) return { applied: 0, totalCards: 0 };

        const accLabel = accountMeta?.accountLabel || window.WM_ELECTRON_ACCOUNT_NAME || (window.wmAuth && window.wmAuth.username) || 'Compte';
        
        try {
            // 1. S'assurer que le cache des tags de CE compte est à jour depuis Supabase
            if ((!Array.isArray(window.wmTagsCache) || window.wmTagsCache.length === 0) && typeof window.wmFetchTags === 'function') {
                try { await window.wmFetchTags(); } catch (e) {}
            }

            const validTags = Array.isArray(window.wmTagsCache) ? window.wmTagsCache : [];
            const validTagIds = new Set(validTags.map(t => t.id));

            if (validTagIds.size === 0) {
                console.log(`[WM-Tags] [${accLabel}] ℹ️ Aucun tag trouvé sur Supabase pour ce compte.`);
                return { applied: 0, totalCards: entries.length };
            }

            // 2. Récupérer les règles actives propres à CE compte
            let rules = [];
            if (typeof window.getFlatRules === 'function') {
                rules = window.getFlatRules();
            } else if (typeof window.getTagGroups === 'function') {
                rules = window.getTagGroups()
                    .flatMap(g => g.rules || [])
                    .filter(r => r.enabled !== false && r.tagId);
            }

            // Filtrer strictement les règles dont le tag appartient bien au compte courant (sécurité RLS)
            const accountRules = rules.filter(r => r.tagId && validTagIds.has(r.tagId));

            if (accountRules.length === 0) {
                console.log(`[WM-Tags] [${accLabel}] ℹ️ Aucune règle d'auto-tag active pour ce compte.`);
                return { applied: 0, totalCards: entries.length };
            }

            // 3. Évaluer toutes les règles sur chaque carte et accumuler les paires à appliquer
            const pairsToApply = [];

            for (const entry of entries) {
                if (!entry.userCardId) continue;
                entry.suggestedTags = entry.suggestedTags || new Set();
                entry.appliedTags = entry.appliedTags || new Set();

                // Évaluation dynamique des règles de ce compte
                if (typeof window.evaluateAllRules === 'function') {
                    const matched = window.evaluateAllRules(entry.evalCardObj, accountRules, window.wmPrices || {});
                    for (const tid of matched) {
                        entry.suggestedTags.add(tid);
                    }
                }

                // Pour chaque tag suggéré, s'il n'est pas encore appliqué et appartient à ce compte
                for (const tagId of entry.suggestedTags) {
                    if (validTagIds.has(tagId) && !entry.appliedTags.has(tagId)) {
                        pairsToApply.push({
                            user_card_id: entry.userCardId,
                            tag_id: tagId,
                            entry
                        });
                    }
                }
            }

            if (pairsToApply.length === 0) {
                console.log(`[WM-Tags] [${accLabel}] ℹ️ Aucune étiquette supplémentaire à appliquer selon les règles.`);
                return { applied: 0, totalCards: entries.length };
            }

            if (typeof window.logToPanel === 'function') {
                window.logToPanel(`🏷️ [${accLabel}] Auto-Tag : application de ${pairsToApply.length} étiquette(s) selon ses règles...`);
            }

            // 4. Envoi par lots de 100 via wmApplyTagsBatch pour respecter Supabase et la RLS
            let appliedCount = 0;
            const CHUNK_SIZE = 100;

            for (let i = 0; i < pairsToApply.length; i += CHUNK_SIZE) {
                const chunk = pairsToApply.slice(i, i + CHUNK_SIZE);
                const apiPayload = chunk.map(p => ({ user_card_id: p.user_card_id, tag_id: p.tag_id }));

                if (typeof window.wmApplyTagsBatch === 'function') {
                    try {
                        const res = await window.wmApplyTagsBatch(apiPayload);
                        if (res && res.ok) {
                            chunk.forEach(p => p.entry.appliedTags.add(p.tag_id));
                            appliedCount += chunk.length;
                        } else {
                            console.warn(`[WM-Tags] [${accLabel}] ⚠️ Échec partiel sur un lot d'étiquettes:`, res?.error);
                        }
                    } catch (err) {
                        console.error(`[WM-Tags] [${accLabel}] ❌ Erreur application tags lot:`, err);
                    }
                }
            }

            const successMsg = `🏷️ [${accLabel}] Auto-Tag terminé : ${appliedCount} étiquette(s) appliquée(s) avec succès selon ses règles !`;
            if (typeof window.logToPanel === 'function') {
                window.logToPanel(successMsg);
            }
            console.log(`[WM-Tags] ${successMsg}`);

            return { applied: appliedCount, totalCards: entries.length };
        } catch (globalTagErr) {
            console.error(`[WM-Tags] [${accLabel}] ❌ Erreur globale lors de l'auto-tagging:`, globalTagErr);
            return { applied: 0, totalCards: entries.length, error: globalTagErr.message };
        }
    }


    // ============================================================
    // 4. DÉTECTION DU COMPTEUR DE PACKS & INJECTION SUR /pulls
    // ============================================================
    function findPackCounterContainer() {
        const candidates = Array.from(document.querySelectorAll('div.card-frame, div'));
        for (const el of candidates) {
            if (el.id === 'wm-bulk-opener-bar' || el.closest('#wm-bulk-opener-bar')) continue;
            const text = el.textContent || '';
            if (/paquets?\s+disponibles?/i.test(text) && /\d+\s*\/\s*\d+/.test(text)) {
                return el.closest('div.card-frame') || el;
            }
        }
        return null;
    }

    function readAvailablePacksFromDOM() {
        const container = findPackCounterContainer();
        if (!container) return null;
        const text = container.textContent || '';
        const match = text.match(/(\d+)\s*\/\s*(\d+)\s*paquets?\s+disponibles?/i) || text.match(/(\d+)\s*\/\s*(\d+)/);
        if (match) {
            return {
                count: parseInt(match[1], 10),
                max: parseInt(match[2], 10),
                container
            };
        }
        return null;
    }

    function updateNativePackCounterInDOM(newRemaining) {
        if (typeof newRemaining !== 'number' || isNaN(newRemaining)) return;
        const info = readAvailablePacksFromDOM();
        if (!info || !info.container) return;
        const spans = Array.from(info.container.querySelectorAll('span'));
        const slashSpan = spans.find(s => /\s*\/\s*\d+/.test(s.textContent));
        if (slashSpan && slashSpan.previousElementSibling) {
            slashSpan.previousElementSibling.textContent = String(newRemaining);
        }
    }

    const PACK_SYNC_INTERVAL_MS = 10 * 60 * 1000;
    let packSyncTimer = null;

    async function fetchAvailablePacks() {
        const auth = (window.W && window.W.wmAuth) || window.wmAuth || {};
        let userId = auth.userId || window.wmUserId;

        if (!userId && auth.token && typeof window.decodeJwt === 'function') {
            const claims = window.decodeJwt(auth.token);
            if (claims && claims.sub) userId = claims.sub;
        }

        if (userId && typeof window.supabaseRequest === 'function') {
            try {
                const data = await window.supabaseRequest('POST', '/rest/v1/rpc/sync_profile_packs', { user_id: userId });
                if (data && typeof data.packs_remaining === 'number') {
                    openerState.availablePacks = data.packs_remaining;
                    updateNativePackCounterInDOM(data.packs_remaining);
                    if (typeof data.wikibidous_balance === 'number' && typeof window.recordBalance === 'function') {
                        window.recordBalance(data.wikibidous_balance, 'passive');
                    }
                    return data.packs_remaining;
                }
            } catch (err) {}
        }

        const domInfo = readAvailablePacksFromDOM();
        if (domInfo) {
            openerState.availablePacks = domInfo.count;
            return domInfo.count;
        }
        return openerState.availablePacks;
    }

    function updateBulkOpenerUI(count = null) {
        if (openerState.isRunning || openerState.isStarting) return;
        const bar = document.getElementById('wm-bulk-opener-bar');
        if (!bar) return;

        const packCount = typeof count === 'number' ? count : openerState.availablePacks;
        openerState.availablePacks = packCount;

        const qtyInput = bar.querySelector('#wm-bo-qty-input');
        const startBtn = bar.querySelector('#wm-bo-start-btn');

        if (qtyInput && startBtn) {
            qtyInput.max = String(Math.max(1, packCount));
            if (!qtyInput.dataset.initialized || parseInt(qtyInput.value, 10) > packCount || parseInt(qtyInput.value, 10) === 0) {
                qtyInput.value = String(Math.max(1, packCount));
                qtyInput.dataset.initialized = 'true';
            }
            const selectedQty = Math.min(packCount, Math.max(1, parseInt(qtyInput.value, 10) || packCount));
            startBtn.disabled = packCount <= 0;
            startBtn.textContent = packCount > 0
                ? `⚡ Ouvrir ${selectedQty === packCount ? 'tous les paquets' : 'les paquets'} (${selectedQty})`
                : `⚡ Aucun paquet disponible (0)`;
        }
    }

    function startPackSyncTimer() {
        if (packSyncTimer) clearInterval(packSyncTimer);
        packSyncTimer = setInterval(async () => {
            if (!openerState.isRunning && !openerState.isStarting && window.location.pathname.startsWith('/pulls')) {
                const count = await fetchAvailablePacks();
                updateBulkOpenerUI(count);
            }
        }, PACK_SYNC_INTERVAL_MS);
    }

    function syncBulkOpenerBarWithDOM() {
        if (!window.location.pathname.startsWith('/pulls')) return;

        const packInfo = readAvailablePacksFromDOM();
        if (!packInfo) return;

        ensureBulkOpenerStyles();
        installHumanCheckInterceptor();

        let bar = document.getElementById('wm-bulk-opener-bar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'wm-bulk-opener-bar';
            bar.innerHTML = `
                <div class="wm-bo-controls">
                    <div class="wm-bo-qty-wrap" title="Nombre de paquets à ouvrir">
                        <span style="font-size:12px;font-weight:700;color:#cbd5e1;">Quantité :</span>
                        <input type="number" id="wm-bo-qty-input" class="wm-bo-qty-input" min="1" max="10" value="1">
                        <button type="button" id="wm-bo-qty-max-btn" style="background:rgba(99,102,241,0.25);border:1px solid rgba(99,102,241,0.5);color:#c7d2fe;border-radius:5px;font-size:10px;font-weight:800;padding:3px 6px;cursor:pointer;">MAX</button>
                    </div>

                    <button type="button" id="wm-bo-saved-sessions-btn" style="background:#1e293b;border:1px solid #475569;color:#cbd5e1;border-radius:8px;font-size:11px;font-weight:700;padding:8px 10px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;" title="Consulter et réouvrir les sessions de tirage sauvegardées">
                        📂 Tirages <span id="wm-bo-saved-count-badge" style="background:#4f46e5;color:#fff;border-radius:10px;padding:1px 6px;font-size:10px;display:none;font-weight:800;">0</span>
                    </button>

                    <button type="button" id="wm-bo-tinder-direct-btn" style="background:rgba(236,72,153,0.18);border:1px solid rgba(236,72,153,0.45);color:#f472b6;border-radius:8px;font-size:11px;font-weight:800;padding:8px 10px;cursor:pointer;" title="Ouvrir le Mode Tinder sur votre dernier tirage ou votre collection">
                        🔥 Tinder
                    </button>

                    <button type="button" id="wm-bo-settings-direct-btn" style="background:#1e293b;border:1px solid #475569;color:#cbd5e1;border-radius:8px;font-size:11px;font-weight:700;padding:8px 10px;cursor:pointer;" title="Paramètres WikiM">
                        ⚙️
                    </button>

                    <button type="button" id="wm-bo-start-btn" class="wm-bo-btn-main">
                        ⚡ Ouvrir tous les paquets (0)
                    </button>

                    <button type="button" id="wm-bo-stop-btn" class="wm-bo-btn-stop">
                        ⏹️ Arrêter
                    </button>
                </div>

                <div id="wm-bo-status-banner" class="wm-bo-status-banner">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                        <span id="wm-bo-status-text" style="font-weight:700;">Prêt</span>
                        <span id="wm-bo-status-counter" style="font-family:monospace;color:#94a3b8;font-size:11px;">0 / 0</span>
                    </div>
                    <div class="wm-bo-progress-track">
                        <div id="wm-bo-progress-fill" class="wm-bo-progress-fill"></div>
                    </div>
                </div>
            `;

            const targetContainer = packInfo.container;
            if (targetContainer.parentElement) {
                targetContainer.insertAdjacentElement('afterend', bar);
            } else {
                document.body.appendChild(bar);
            }

            fetchAvailablePacks().then(count => updateBulkOpenerUI(count));
            startPackSyncTimer();

            const qtyInput = bar.querySelector('#wm-bo-qty-input');
            const maxBtn = bar.querySelector('#wm-bo-qty-max-btn');
            const startBtn = bar.querySelector('#wm-bo-start-btn');
            const stopBtn = bar.querySelector('#wm-bo-stop-btn');

            qtyInput.addEventListener('input', () => {
                let val = parseInt(qtyInput.value, 10);
                const maxAllowed = Math.max(1, openerState.availablePacks);
                if (isNaN(val) || val < 1) val = 1;
                if (val > maxAllowed) val = maxAllowed;
                if (!openerState.isRunning) {
                    startBtn.textContent = `⚡ Ouvrir ${val === openerState.availablePacks ? 'tous les paquets' : 'les paquets'} (${val})`;
                }
            });

            maxBtn.addEventListener('click', async () => {
                if (openerState.isRunning || openerState.isStarting) return;
                maxBtn.disabled = true;
                maxBtn.textContent = '⏳';
                try {
                    const count = await fetchAvailablePacks();
                    if (typeof count === 'number') {
                        updateBulkOpenerUI(count);
                        qtyInput.value = String(Math.max(1, count));
                        qtyInput.dispatchEvent(new Event('input'));
                    }
                } finally {
                    maxBtn.disabled = false;
                    maxBtn.textContent = 'MAX';
                }
            });

            bar.querySelector('#wm-bo-saved-sessions-btn').addEventListener('click', openSavedBulkSessionsModal);
            bar.querySelector('#wm-bo-tinder-direct-btn').addEventListener('click', () => openTinderDeckModal(null));
            bar.querySelector('#wm-bo-settings-direct-btn').addEventListener('click', openWikiMSettingsModal);
            updateSavedSessionsButtonBadge();

            startBtn.addEventListener('click', async () => {
                if (openerState.isRunning || openerState.isStarting) return;
                const qty = parseInt(qtyInput.value, 10) || openerState.availablePacks || 10;
                await startBulkPackOpening(qty);
            });

            stopBtn.addEventListener('click', () => {
                if (!openerState.isRunning) return;
                openerState.stopRequested = true;
                stopBtn.disabled = true;
                stopBtn.textContent = '⏳ Arrêt...';
                updateStatusBanner('⏹️ Arrêt demandé par l\'utilisateur...', `${openerState.openedCount} / ${openerState.targetCount}`, false);
                const resolvers = openerState.humanCheckResolvers.splice(0);
                resolvers.forEach(r => { try { r(false); } catch (e) {} });
            });
        }

        if (!openerState.isRunning && !openerState.isStarting) {
            updateBulkOpenerUI(packInfo.count);
        }
    }

    function updateStatusBanner(text, counterText, isAntiBot = false, progressPct = null) {
        const banner = document.getElementById('wm-bo-status-banner');
        const textEl = document.getElementById('wm-bo-status-text');
        const counterEl = document.getElementById('wm-bo-status-counter');
        const fillEl = document.getElementById('wm-bo-progress-fill');
        if (!banner) return;
        banner.style.display = 'flex';
        banner.classList.toggle('is-antibot', Boolean(isAntiBot));
        if (textEl && text !== null) textEl.textContent = text;
        if (counterEl && counterText !== null) counterEl.textContent = counterText;
        if (fillEl && progressPct !== null) {
            fillEl.style.width = `${Math.min(100, Math.max(0, progressPct))}%`;
        }
    }

    // ============================================================
    // 5. SÉQUENCE D'OUVERTURE SÉQUENTIELLE & HEADLESS MULTI-COMPTES
    // ============================================================
    function getRandomPackDelayMs() {
        const base = 2100 + Math.random() * 500;
        const jitter = (Math.random() * 400) - 200;
        return Math.max(1800, Math.round(base + jitter));
    }

    async function sleepInterruptible(ms) {
        const step = 100;
        let elapsed = 0;
        while (elapsed < ms) {
            if (openerState.stopRequested) return;
            await new Promise(r => setTimeout(r, Math.min(step, ms - elapsed)));
            elapsed += step;
        }
    }

    function normalizePulledCardEntry(rawCard, ownedCopies, obtainIndex, accountMeta = null) {
        const cardId = rawCard.id || rawCard.card_id;
        const matchedEntries = Array.isArray(ownedCopies)
            ? ownedCopies.filter(c => c.card_id === cardId || c.id === rawCard.user_card_id)
            : [];
        const matchedCopy = matchedEntries[0] || null;
        const userCardId = rawCard.user_card_id || matchedCopy?.id || null;
        const title = rawCard.wikipedia_title || rawCard.title || 'Sans titre';
        const rarity = (rawCard.rarity || 'C').toUpperCase();
        const desc = rawCard.summary || rawCard.description || rawCard.extract || '';
        const category = rawCard.category || desc;

        if (cardId && userCardId && window.wmCardIdToUserCardId instanceof Map) {
            window.wmCardIdToUserCardId.set(cardId, userCardId);
        }

        const evalCardObj = {
            id: cardId,
            userCardId: userCardId,
            title: title,
            rarity: rarity,
            category: category,
            summary: desc,
            description: desc
        };

        const rules = typeof window.getTagGroups === 'function'
            ? window.getTagGroups().flatMap(g => g.rules || []).filter(r => r.enabled !== false && r.tagId)
            : [];

        const suggestedSet = typeof window.evaluateAllRules === 'function'
            ? window.evaluateAllRules(evalCardObj, rules, window.wmPrices || {})
            : new Set();

        return {
            uid: `pull_${obtainIndex}_${userCardId || cardId}_${Math.random().toString(36).slice(2, 6)}`,
            obtainIndex,
            cardId,
            userCardId,
            title,
            wikipedia_url: rawCard.wikipedia_url || `https://fr.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
            image_url: rawCard.image_url || null,
            rarity,
            category: rawCard.category || null,
            summary: desc,
            atk: rawCard.atk,
            def: rawCard.def,
            is_shiny: Boolean(matchedCopy?.is_shiny || rawCard.is_shiny),
            ownedCount: matchedEntries.length,
            accountId: accountMeta?.accountId || window.WM_ELECTRON_ACCOUNT_ID || 'local',
            accountLabel: accountMeta?.accountLabel || window.WM_ELECTRON_ACCOUNT_NAME || 'Compte Actif',
            accountColor: accountMeta?.accountColor || window.WM_ELECTRON_ACCOUNT_COLOR || '#6366f1',
            evalCardObj,
            suggestedTags: new Set(suggestedSet),
            removedAutoTags: new Set(),
            appliedTags: new Set(),
            isDuplicateCopy: false,
            isMarkedForDelete: false,
            isDeleted: false
        };
    }

    async function executeCorePackOpeningLoop(requestedCount, options = {}) {
        const accountMeta = options.accountMeta || null;

        if (openerState.isRunning) {
            return { ok: false, openedPacks: 0, cards: [], error: 'Ouverture déjà en cours sur ce compte' };
        }

        openerState.isRunning = true;
        openerState.isStarting = true;
        window._wmBulkOpeningActive = true;
        if (window.WikiM) window.WikiM.isBulkOpening = true;

        const startBtn = document.getElementById('wm-bo-start-btn');
        const stopBtn = document.getElementById('wm-bo-stop-btn');
        const qtyInput = document.getElementById('wm-bo-qty-input');

        if (startBtn) {
            startBtn.disabled = true;
            startBtn.textContent = '⏳ Vérification des paquets...';
        }
        if (qtyInput) qtyInput.disabled = true;

        try {
            if ((!Array.isArray(window.wmTagsCache) || window.wmTagsCache.length === 0) && typeof window.wmFetchTags === 'function') {
                try { await window.wmFetchTags(); } catch (e) {}
            }

            let realPacks = await fetchAvailablePacks();
            let totalToOpen = Math.max(1, Number(requestedCount) || 10);
            if (typeof realPacks === 'number' && realPacks > 0 && totalToOpen > realPacks) {
                totalToOpen = realPacks;
            } else if (typeof realPacks === 'number' && realPacks <= 0) {
                updateStatusBanner('❌ Aucun paquet disponible à ouvrir.', '0 paquet', false, 0);
                return { ok: true, openedPacks: 0, cards: [] };
            }

            openerState.isPausedForBot = false;
            openerState.stopRequested = false;
            openerState.targetCount = totalToOpen;
            openerState.openedCount = 0;
            openerState.pulledCards = [];

            if (stopBtn) {
                stopBtn.style.display = 'inline-flex';
                stopBtn.disabled = false;
                stopBtn.textContent = '⏹️ Arrêter';
            }

            if (typeof window.logToPanel === 'function') {
                window.logToPanel(`⚡ Démarrage du Bulk Pack Opener (${totalToOpen} paquet(s))...`);
            }

            openerState.isStarting = false;
            let currentPackIndex = 1;
            let networkRetryCount = 0;

            let consecutive429Count = 0;

            while (currentPackIndex <= totalToOpen && !openerState.stopRequested) {
                const pctBefore = Math.round(((currentPackIndex - 1) / totalToOpen) * 100);
                updateStatusBanner(
                    `📦 Ouverture du paquet ${currentPackIndex} / ${totalToOpen}...`,
                    `${openerState.openedCount} / ${totalToOpen} (${openerState.pulledCards.length} cartes)`,
                    false,
                    pctBefore
                );

                let response = null;
                let data = null;

                try {
                    response = await fetch("https://www.wiki-masters.com/api/packs/open", {
                        method: "POST",
                        mode: "cors",
                        credentials: "include",
                        referrer: "https://www.wiki-masters.com/pulls",
                        headers: {
                            "accept": "*/*",
                            "accept-language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7"
                        },
                        body: null
                    });
                    try { data = await response.json(); } catch (_) { data = null; }
                } catch (networkErr) {
                    networkRetryCount++;
                    if (networkRetryCount >= 3) break;
                    await sleepInterruptible(2000);
                    continue;
                }

                const isBotCheck = (response && response.status === 403) ||
                                  (data && (data.human_verification_required === true ||
                                            data.code === 'human_verification_required' ||
                                            data.error === 'human_verification_required'));

                if (isBotCheck) {
                    openerState.isPausedForBot = true;
                    updateStatusBanner('⏳ Vérification anti-bot requise...', `Paquet ${currentPackIndex} suspendu`, true);

                    const checkConfirmed = await Promise.race([
                        triggerAutonomousTurnstile(),
                        waitForHumanCheckSuccess()
                    ]);
                    openerState.isPausedForBot = false;

                    const leftoverModal = document.getElementById('wm-turnstile-modal-overlay');
                    if (leftoverModal) leftoverModal.remove();

                    if (!checkConfirmed || openerState.stopRequested) break;
                    await sleepInterruptible(1000);
                    continue;
                }

                if (response && response.status === 429) {
                    consecutive429Count++;
                    const backoff = Math.min(30000, 3500 * Math.pow(1.8, consecutive429Count - 1));
                    const jitter = Math.floor(Math.random() * 500);
                    const waitMs = Math.round(backoff + jitter);
                    updateStatusBanner(`⏳ Rate-limit serveur (429), pause exponentielle de ${(waitMs/1000).toFixed(1)}s...`, `${openerState.openedCount} / ${totalToOpen}`, false);
                    await sleepInterruptible(waitMs);
                    continue;
                }
                consecutive429Count = 0;

                if (!response.ok || !data || !Array.isArray(data.cards)) {
                    break;
                }

                openerState.openedCount++;
                const cards = data.cards || [];
                const ownedCopies = data.owned_copies || [];

                for (const rawCard of cards) {
                    const obtainIdx = openerState.pulledCards.length + 1;
                    const entry = normalizePulledCardEntry(rawCard, ownedCopies, obtainIdx, accountMeta);
                    openerState.pulledCards.push(entry);
                }
                if (window.WikiM?.services?.gachaAnalytics) {
                    window.WikiM.services.gachaAnalytics.recordPackPull(cards, accountMeta);
                }

                if (typeof data.packs_remaining === 'number') {
                    openerState.availablePacks = data.packs_remaining;
                    updateNativePackCounterInDOM(data.packs_remaining);
                }

                const pctAfter = Math.round((openerState.openedCount / totalToOpen) * 100);
                updateStatusBanner(
                    `✅ Paquet ${currentPackIndex} ouvert (+${cards.length} cartes)`,
                    `${openerState.openedCount} / ${totalToOpen} (${openerState.pulledCards.length} cartes)`,
                    false,
                    pctAfter
                );

                if (typeof data.packs_remaining === 'number' && data.packs_remaining <= 0) break;

                currentPackIndex++;
                networkRetryCount = 0;

                if (currentPackIndex <= totalToOpen && !openerState.stopRequested) {
                    await sleepInterruptible(getRandomPackDelayMs());
                }
            }

            await detectDuplicatesInBatch(openerState.pulledCards, true);
            await applyAutoTagsForPulledCards(openerState.pulledCards, accountMeta);

            return {
                ok: true,
                openedPacks: openerState.openedCount,
                cards: serializePulledEntries(openerState.pulledCards)
            };
        } finally {
            openerState.isRunning = false;
            openerState.isStarting = false;
            openerState.isPausedForBot = false;
            window._wmBulkOpeningActive = false;
            if (window.WikiM) window.WikiM.isBulkOpening = false;

            if (stopBtn) stopBtn.style.display = 'none';
            if (qtyInput) qtyInput.disabled = false;
            syncBulkOpenerBarWithDOM();
            startPackSyncTimer();
            fetchAvailablePacks().then(count => updateBulkOpenerUI(count));
        }
    }

    async function startBulkPackOpening(requestedCount) {
        ensureBulkOpenerStyles();
        const res = await executeCorePackOpeningLoop(requestedCount, { headless: false });
        if (openerState.pulledCards.length > 0) {
            openBulkPullSummaryModal(openerState.pulledCards);
        }
        return res;
    }

    async function executeAccountBulkOpenForGlobal(payload) {
        const count = payload?.count || 10;
        const accountMeta = {
            accountId: payload?.accountId,
            accountLabel: payload?.accountLabel,
            accountColor: payload?.accountColor
        };
        const res = await executeCorePackOpeningLoop(count, { headless: true, accountMeta });
        return {
            jobId: payload?.jobId,
            ok: res.ok,
            openedPacks: res.openedPacks,
            cards: res.cards || [],
            error: res.error || null
        };
    }

    // ============================================================
    // 6. MODALE DE FIN DE TIRAGE (AVEC DOUBLONS & BOUTON TINDER)
    // ============================================================
    function getCardResolvedPrice(entry) {
        if (typeof window.wmGetPriceFor !== 'function') return null;
        const byUuid = window.wmGetPriceFor(entry.cardId, entry.rarity);
        if (byUuid !== null && byUuid !== undefined && !isNaN(byUuid)) return Number(byUuid);
        const byTitle = window.wmGetPriceFor(entry.title, entry.rarity);
        if (byTitle !== null && byTitle !== undefined && !isNaN(byTitle)) return Number(byTitle);
        return null;
    }

    function getCardPriceStatus(entry) {
        const val = getCardResolvedPrice(entry);
        if (val !== null) return { state: 'READY', value: val };
        const rawCache = (window.wmPrices && (window.wmPrices[entry.cardId] || window.wmPrices[entry.title])) || null;
        if (rawCache === 'LOADING' || (window.wmFetching && window.wmFetching.has(entry.cardId))) {
            return { state: 'LOADING', value: null };
        }
        if (rawCache === 'EMPTY') return { state: 'EMPTY', value: null };
        if (rawCache === 'ERROR') return { state: 'ERROR', value: null };
        return { state: 'UNKNOWN', value: null };
    }

    function reevaluateRulesForPulledCards(pulledEntries) {
        const rules = typeof window.getTagGroups === 'function'
            ? window.getTagGroups().flatMap(g => g.rules || []).filter(r => r.enabled !== false && r.tagId)
            : [];
        if (!rules.length || typeof window.evaluateAllRules !== 'function') return false;

        let anyChanged = false;
        for (const entry of pulledEntries) {
            const matchedTagIds = window.evaluateAllRules(entry.evalCardObj, rules, window.wmPrices || {});
            for (const tagId of matchedTagIds) {
                if (!entry.removedAutoTags.has(tagId) && !entry.suggestedTags.has(tagId)) {
                    entry.suggestedTags.add(tagId);
                    anyChanged = true;
                }
            }
        }
        return anyChanged;
    }

    function openBulkPullSummaryModal(pulledEntries, customTitle = null) {
        ensureBulkOpenerStyles();

        const existingModal = document.getElementById('wm-bo-summary-overlay');
        if (existingModal) existingModal.remove();

        let activeRarityFilter = 'ALL';
        let activeAccountFilter = 'ALL';
        let currentSortMode = 'rarity_desc';
        let searchQuery = '';
        let isApplyingBatch = false;
        let isDeletingBatch = false;
        let priceQueueAborted = false;

        const distinctAccounts = [];
        const seenAcc = new Set();
        pulledEntries.forEach(e => {
            const accId = e.accountId || 'local';
            if (!seenAcc.has(accId)) {
                seenAcc.add(accId);
                distinctAccounts.push({
                    id: accId,
                    label: e.accountLabel || accId,
                    color: e.accountColor || '#6366f1'
                });
            }
        });

        async function processMissingPricesRealistically() {
            const settings = getSettingsSafe();
            const baseDelay = Number(settings.priceDelayBaseMs) || 2400;
            const jitterDelay = Number(settings.priceDelayJitterMs) || 600;
            const pause429 = Number(settings.price429PauseMs) || 4500;

            const uniqueMissingList = [];
            const seenUuids = new Set();
            pulledEntries.forEach(entry => {
                if (entry.cardId && getCardResolvedPrice(entry) === null && !seenUuids.has(entry.cardId)) {
                    seenUuids.add(entry.cardId);
                    uniqueMissingList.push({ uuid: entry.cardId, title: entry.title });
                }
            });

            for (let i = 0; i < uniqueMissingList.length; i++) {
                if (priceQueueAborted || !document.getElementById('wm-bo-summary-overlay')) break;
                const { uuid, title } = uniqueMissingList[i];

                if (getCardResolvedPrice({ cardId: uuid, title, rarity: 'C' }) === null) {
                    try {
                        const res = await fetch(`https://www.wiki-masters.com/api/marketplace/cards/${uuid}/sales?scope=summary`, {
                            credentials: "include",
                            method: "GET",
                            headers: { "Accept": "application/json" }
                        });
                        if (res.status === 429) {
                            await new Promise(r => setTimeout(r, pause429));
                            i--;
                            continue;
                        } else if (res.ok) {
                            const data = await res.json();
                            const hasSales = data && Object.keys(data.summary || {}).length > 0;
                            if (typeof window.wmSavePriceToCache === 'function') {
                                window.wmSavePriceToCache(title, hasSales ? data.summary : "EMPTY", uuid);
                            }
                        }
                    } catch (e) {}
                }

                handleBackgroundPriceUpdate();
                await new Promise(r => setTimeout(r, Math.round(baseDelay + Math.random() * jitterDelay)));
            }
        }

        setTimeout(processMissingPricesRealistically, 400);

        const rarityCounts = { L: 0, UR: 0, SR: 0, R: 0, PC: 0, C: 0 };
        pulledEntries.forEach(e => {
            if (rarityCounts[e.rarity] !== undefined) rarityCounts[e.rarity]++;
            else rarityCounts.C++;
        });

        const overlay = document.createElement('div');
        overlay.id = 'wm-bo-summary-overlay';
        overlay.innerHTML = `
            <div class="wm-bo-modal" role="dialog" aria-modal="true">
                <div class="wm-bo-modal-header">
                    <div style="display:flex;flex-direction:column;gap:4px;">
                        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                            <span style="font-size:20px;">🎉</span>
                            <h3 style="margin:0;font-size:17px;font-weight:800;color:#f8fafc;">
                                ${escapeHtml(customTitle || 'Récapitulatif du Tirage')} — <span style="color:#818cf8;">${pulledEntries.length} carte(s)</span>
                            </h3>
                        </div>
                        <span style="font-size:11px;color:#94a3b8;">
                            Détectez vos doublons en 1 clic, envoyez le lot dans le Mode Tinder ou appliquez vos tags en lot.
                        </span>
                    </div>

                    <div class="wm-bo-rarity-pills" id="wm-bo-rarity-pills">
                        <div class="wm-bo-rarity-pill is-active" data-rarity-filter="ALL" style="background:#334155;color:#f8fafc;">
                            <span>Toutes</span>
                            <span style="opacity:0.8;">(${pulledEntries.length})</span>
                        </div>
                        ${['L', 'UR', 'SR', 'R', 'PC', 'C'].map(rKey => {
                            const cfg = RARITY_CONFIG[rKey];
                            const count = rarityCounts[rKey] || 0;
                            return `
                                <div class="wm-bo-rarity-pill ${count === 0 ? 'is-zero' : ''}" data-rarity-filter="${rKey}" style="background:${cfg.bg};color:${cfg.text};">
                                    <span>${cfg.label}</span>
                                    <span>${count}</span>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>

                ${distinctAccounts.length > 1 ? `
                    <div style="padding:8px 24px;background:rgba(15,23,42,0.9);border-bottom:1px solid rgba(148,163,184,0.12);display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <span style="font-size:11px;font-weight:800;color:#94a3b8;">COMPTES :</span>
                        <button type="button" class="wm-bo-acc-tab is-active" data-acc-filter="ALL" style="background:#4f46e5;color:#fff;border:none;border-radius:6px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">
                            🌐 Vue Fusionnée (${pulledEntries.length})
                        </button>
                        ${distinctAccounts.map(a => {
                            const c = pulledEntries.filter(e => (e.accountId || 'local') === a.id).length;
                            return `
                                <button type="button" class="wm-bo-acc-tab" data-acc-filter="${escapeHtml(a.id)}" style="background:rgba(30,41,59,0.9);color:#cbd5e1;border:1px solid ${escapeHtml(a.color)};border-radius:6px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">
                                    👤 ${escapeHtml(a.label)} (${c})
                                </button>
                            `;
                        }).join('')}
                    </div>
                ` : ''}

                <div class="wm-bo-toolbar">
                    <div style="display:flex;gap:10px;flex-wrap:wrap;flex:1;min-width:240px;align-items:center;">
                        <input type="text" id="wm-bo-search-input" class="wm-bo-input" placeholder="🔍 Rechercher une carte..." style="flex:1;min-width:170px;">
                        <select id="wm-bo-sort-select" class="wm-bo-select">
                            <option value="rarity_desc">💎 Rareté (L → C)</option>
                            <option value="price_desc">💰 Prix moyen WB (Décroissant)</option>
                            <option value="price_asc">🪙 Prix moyen WB (Croissant)</option>
                            <option value="tags_desc">🏷️ Nombre de tags</option>
                            <option value="obtain_asc">⏱️ Ordre d'obtention</option>
                            <option value="title_asc">🔤 Titre (A → Z)</option>
                        </select>
                    </div>

                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <button type="button" id="wm-bo-tag-duplicates-btn" class="wm-bo-dup-btn" title="Détecter les exemplaires multiples et leur attribuer le tag Doublon">
                            📑 Tagger les Doublons
                        </button>
                        <button type="button" id="wm-bo-send-tinder-btn" class="wm-bo-tinder-launch-btn" title="Envoyer tout ce lot dans le Mode Tinder">
                            🔥 Mode Tinder sur ce lot
                        </button>
                        <button type="button" id="wm-bo-bulk-delete-btn" class="wm-bo-bulk-delete-btn" disabled>
                            🗑️ Défausser (0)
                        </button>
                        <button type="button" id="wm-bo-apply-tags-btn" class="wm-bo-apply-tags-btn">
                            🏷️ Appliquer les tags (0)
                        </button>
                    </div>
                </div>

                <div class="wm-bo-cards-list" id="wm-bo-cards-list"></div>

                <div class="wm-bo-modal-footer">
                    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                        <span id="wm-bo-footer-stats" style="font-size:12px;color:#94a3b8;font-family:monospace;"></span>
                        <span id="wm-bo-price-sync-indicator" style="font-size:11px;color:#38bdf8;"></span>
                    </div>
                    <div style="display:flex;gap:10px;align-items:center;">
                        <button type="button" id="wm-bo-gacha-stats-btn" style="background:rgba(245,158,11,0.2);border:1px solid rgba(245,158,11,0.6);color:#fde68a;border-radius:6px;padding:8px 14px;font-weight:700;font-size:12px;cursor:pointer;">📊 Stats Gacha & Rentabilité</button>
                        <button type="button" id="wm-bo-save-session-btn" style="background:rgba(99,102,241,0.25);border:1px solid rgba(99,102,241,0.6);color:#c7d2fe;border-radius:6px;padding:8px 16px;font-weight:700;font-size:12px;cursor:pointer;">
                            💾 Sauvegarder ce tirage
                        </button>
                        <button type="button" id="wm-bo-close-btn" class="wm-bo-btn-main" style="background:#334155;box-shadow:none;padding:8px 20px;">
                            Fermer
                        </button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const listContainer = overlay.querySelector('#wm-bo-cards-list');
        const searchInput = overlay.querySelector('#wm-bo-search-input');
        const sortSelect = overlay.querySelector('#wm-bo-sort-select');
        const applyTagsBtn = overlay.querySelector('#wm-bo-apply-tags-btn');
        const bulkDeleteBtn = overlay.querySelector('#wm-bo-bulk-delete-btn');
        const dupBtn = overlay.querySelector('#wm-bo-tag-duplicates-btn');
        const sendTinderBtn = overlay.querySelector('#wm-bo-send-tinder-btn');
        const footerStats = overlay.querySelector('#wm-bo-footer-stats');
        const priceSyncIndicator = overlay.querySelector('#wm-bo-price-sync-indicator');
        const rarityPills = overlay.querySelectorAll('[data-rarity-filter]');

        const closeAllDropdowns = () => {
            overlay.querySelectorAll('.wm-bo-tag-dropdown').forEach(d => d.remove());
        };
        overlay.addEventListener('click', closeAllDropdowns);

        function getPendingTagPairs() {
            const pairs = [];
            for (const entry of pulledEntries) {
                if (!entry.userCardId || entry.isDeleted) continue;
                for (const tagId of entry.suggestedTags) {
                    if (!entry.appliedTags.has(tagId)) {
                        pairs.push({ user_card_id: entry.userCardId, tag_id: tagId, entry });
                    }
                }
            }
            return pairs;
        }

        function updateApplyButtonAndFooter() {
            const pendingPairs = getPendingTagPairs();
            const count = pendingPairs.length;

            if (!isApplyingBatch) {
                applyTagsBtn.disabled = count === 0;
                applyTagsBtn.textContent = count > 0
                    ? `🏷️ Appliquer les tags (${count})`
                    : `✅ Aucun tag en attente`;
            }

            if (!isDeletingBatch && bulkDeleteBtn) {
                const markedCount = pulledEntries.filter(e => e.isMarkedForDelete && !e.isDeleted).length;
                bulkDeleteBtn.disabled = markedCount === 0;
                bulkDeleteBtn.textContent = `🗑️ Défausser (${markedCount})`;
            }

            let totalWbValue = 0;
            let pricedCount = 0;
            let loadingCount = 0;

            for (const entry of pulledEntries) {
                const status = getCardPriceStatus(entry);
                if (status.state === 'READY' && typeof status.value === 'number') {
                    totalWbValue += status.value;
                    pricedCount++;
                } else if (status.state === 'LOADING') {
                    loadingCount++;
                }
            }

            footerStats.textContent = `💰 Valeur estimée : ${Math.round(totalWbValue).toLocaleString('fr-FR')} WB (${pricedCount}/${pulledEntries.length} évaluées)`;
            priceSyncIndicator.textContent = loadingCount > 0 ? `⏳ Prix en cours (${loadingCount})...` : '';
        }

        function getFilteredAndSortedEntries() {
            const q = searchQuery.trim().toLowerCase();
            const filtered = pulledEntries.filter(entry => {
                if (activeAccountFilter !== 'ALL' && (entry.accountId || 'local') !== activeAccountFilter) return false;
                if (activeRarityFilter !== 'ALL' && entry.rarity !== activeRarityFilter) return false;
                if (q && !entry.title.toLowerCase().includes(q) && !(entry.category || '').toLowerCase().includes(q)) return false;
                return true;
            });

            filtered.sort((a, b) => {
                switch (currentSortMode) {
                    case 'rarity_desc': {
                        const rDiff = (RARITY_CONFIG[b.rarity]?.order ?? 0) - (RARITY_CONFIG[a.rarity]?.order ?? 0);
                        if (rDiff !== 0) return rDiff;
                        return (getCardResolvedPrice(b) ?? -1) - (getCardResolvedPrice(a) ?? -1);
                    }
                    case 'price_desc': return (getCardResolvedPrice(b) ?? -1) - (getCardResolvedPrice(a) ?? -1);
                    case 'price_asc': return (getCardResolvedPrice(a) ?? Number.MAX_SAFE_INTEGER) - (getCardResolvedPrice(b) ?? Number.MAX_SAFE_INTEGER);
                    case 'tags_desc': return b.suggestedTags.size - a.suggestedTags.size;
                    case 'title_asc': return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
                    default: return a.obtainIndex - b.obtainIndex;
                }
            });
            return filtered;
        }

        function renderCardPriceBadgeHtml(entry) {
            const status = getCardPriceStatus(entry);
            if (status.state === 'READY') return `<span class="wm-bo-price-badge">💰 ${Math.round(status.value).toLocaleString('fr-FR')} WB</span>`;
            if (status.state === 'EMPTY') return `<span class="wm-bo-price-badge is-empty">Aucune vente</span>`;
            if (status.state === 'ERROR') return `<span class="wm-bo-price-badge is-empty" style="color:#f87171;">Erreur prix</span>`;
            return `<span class="wm-bo-price-badge is-loading">⏳ En file...</span>`;
        }

        function renderTagsZoneForEntry(entry, tagsZoneEl) {
            tagsZoneEl.innerHTML = '';

            entry.suggestedTags.forEach(tagId => {
                const tagObj = (window.wmTagsCache || []).find(t => t.id === tagId);
                const tagName = tagObj ? tagObj.name : 'Tag';
                const tagColor = tagObj ? (tagObj.color || '#6366f1') : '#6366f1';
                const isApplied = entry.appliedTags.has(tagId);

                const chip = document.createElement('span');
                chip.className = `wm-bo-tag-chip ${isApplied ? 'is-applied' : ''}`;
                chip.style.backgroundColor = tagColor;
                chip.innerHTML = `
                    <span>${isApplied ? '✓ ' : ''}${escapeHtml(tagName)}</span>
                    <button type="button" class="wm-bo-tag-remove" title="Retirer ce tag">✕</button>
                `;

                chip.querySelector('.wm-bo-tag-remove').addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (isApplied && entry.userCardId && typeof window.wmRemoveTagsBatch === 'function') {
                        try { await window.wmRemoveTagsBatch([{ user_card_id: entry.userCardId, tag_id: tagId }]); } catch (_) {}
                        entry.appliedTags.delete(tagId);
                    }
                    entry.suggestedTags.delete(tagId);
                    entry.removedAutoTags.add(tagId);
                    renderTagsZoneForEntry(entry, tagsZoneEl);
                    updateApplyButtonAndFooter();
                });

                tagsZoneEl.appendChild(chip);
            });

            const addWrap = document.createElement('div');
            addWrap.className = 'wm-bo-tag-add-wrap';
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'wm-bo-tag-add-btn';
            addBtn.textContent = '+';

            addBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const alreadyOpen = addWrap.querySelector('.wm-bo-tag-dropdown');
                closeAllDropdowns();
                if (alreadyOpen) return;

                const dropdown = document.createElement('div');
                dropdown.className = 'wm-bo-tag-dropdown';
                dropdown.addEventListener('click', ev => ev.stopPropagation());

                const allAvailable = (window.wmTagsCache || []).filter(t => !entry.suggestedTags.has(t.id));
                const searchInp = document.createElement('input');
                searchInp.type = 'text';
                searchInp.className = 'wm-bo-tag-search-input';
                searchInp.placeholder = '🔍 Chercher ou créer un tag...';

                const listEl = document.createElement('div');
                listEl.className = 'wm-bo-tag-dropdown-list';

                const renderItems = (q = '') => {
                    listEl.innerHTML = '';
                    const cleanQ = q.trim().toLowerCase();
                    const filtered = allAvailable.filter(t => t.name.toLowerCase().includes(cleanQ));

                    filtered.forEach(t => {
                        const item = document.createElement('button');
                        item.type = 'button';
                        item.className = 'wm-bo-tag-dropdown-item';
                        item.innerHTML = `
                            <span style="width:12px;height:12px;border-radius:3px;background:${escapeHtml(t.color || '#6366f1')};"></span>
                            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}</span>
                        `;
                        item.addEventListener('click', () => {
                            entry.removedAutoTags.delete(t.id);
                            entry.suggestedTags.add(t.id);
                            closeAllDropdowns();
                            renderTagsZoneForEntry(entry, tagsZoneEl);
                            updateApplyButtonAndFooter();
                        });
                        listEl.appendChild(item);
                    });

                    if (cleanQ && !allAvailable.some(t => t.name.toLowerCase() === cleanQ)) {
                        const createBtn = document.createElement('button');
                        createBtn.type = 'button';
                        createBtn.className = 'wm-bo-tag-dropdown-item';
                        createBtn.style.color = '#34d399';
                        createBtn.innerHTML = `✨ Créer le tag "${escapeHtml(q.trim())}"`;
                        createBtn.addEventListener('click', async () => {
                            const created = await ensureConfiguredTagOnAccount(q.trim(), '#6366f1');
                            if (created) {
                                entry.suggestedTags.add(created.id);
                                closeAllDropdowns();
                                renderTagsZoneForEntry(entry, tagsZoneEl);
                                updateApplyButtonAndFooter();
                            }
                        });
                        listEl.appendChild(createBtn);
                    }
                };

                searchInp.addEventListener('input', () => renderItems(searchInp.value));
                dropdown.appendChild(searchInp);
                dropdown.appendChild(listEl);
                renderItems();
                addWrap.appendChild(dropdown);
                setTimeout(() => searchInp.focus(), 20);
            });

            addWrap.appendChild(addBtn);
            tagsZoneEl.appendChild(addWrap);

            const trashBtn = document.createElement('button');
            trashBtn.type = 'button';
            trashBtn.className = `wm-bo-trash-btn ${entry.isMarkedForDelete ? 'is-active' : ''}`;
            trashBtn.disabled = entry.isDeleted;
            trashBtn.textContent = '🗑️';
            trashBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                entry.isMarkedForDelete = !entry.isMarkedForDelete;
                trashBtn.classList.toggle('is-active', entry.isMarkedForDelete);
                const row = tagsZoneEl.closest('.wm-bo-card-row');
                if (row) row.classList.toggle('is-marked-delete', entry.isMarkedForDelete);
                updateApplyButtonAndFooter();
            });
            tagsZoneEl.appendChild(trashBtn);
        }

        function renderCardsList() {
            const entries = getFilteredAndSortedEntries();
            listContainer.innerHTML = '';

            if (entries.length === 0) {
                listContainer.innerHTML = `<div style="padding:48px 20px;text-align:center;color:#64748b;">Aucune carte ne correspond aux filtres.</div>`;
                updateApplyButtonAndFooter();
                return;
            }

            const fragment = document.createDocumentFragment();
            entries.forEach(entry => {
                const rCfg = RARITY_CONFIG[entry.rarity] || RARITY_CONFIG.C;
                const row = document.createElement('div');
                row.className = `wm-bo-card-row ${entry.isMarkedForDelete ? 'is-marked-delete' : ''} ${entry.isDeleted ? 'is-card-deleted' : ''}`;
                row.dataset.entryUid = entry.uid;

                row.innerHTML = `
                    <div class="wm-bo-card-left">
                        <div class="wm-bo-thumb">
                            ${entry.image_url ? `<img src="${escapeHtml(entry.image_url)}" alt="${escapeHtml(entry.title)}" loading="lazy">` : `<span style="font-size:18px;">🃏</span>`}
                        </div>
                        <span class="wm-bo-rarity-badge" style="background:${rCfg.bg};color:${rCfg.text};">${escapeHtml(rCfg.label)}</span>
                        <div style="min-width:0;flex:1;">
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <a href="${escapeHtml(entry.wikipedia_url)}" target="_blank" rel="noopener noreferrer" class="wm-bo-card-title-link">${escapeHtml(entry.title)}</a>
                                ${distinctAccounts.length > 1 ? `<span style="background:${escapeHtml(entry.accountColor || '#6366f1')}33;border:1px solid ${escapeHtml(entry.accountColor || '#6366f1')};color:#e2e8f0;font-size:10px;font-weight:800;padding:1px 7px;border-radius:999px;">👤 ${escapeHtml(entry.accountLabel)}</span>` : ''}
                                ${entry.isDuplicateCopy ? `<span style="background:rgba(220,38,38,0.22);border:1px solid rgba(220,38,38,0.55);color:#fca5a5;font-size:10px;font-weight:800;padding:1px 6px;border-radius:4px;">📑 Doublon</span>` : ''}
                                ${entry.is_shiny ? `<span style="background:linear-gradient(135deg,#fde047,#f59e0b);color:#000;font-size:9px;font-weight:900;padding:1px 6px;border-radius:4px;">✨ SHINY</span>` : ''}
                            </div>
                            <div class="wm-bo-card-meta">
                                <span class="wm-bo-price-slot">${renderCardPriceBadgeHtml(entry)}</span>
                                ${entry.category ? `<span>📂 ${escapeHtml(entry.category)}</span>` : ''}
                                ${entry.atk !== undefined ? `<span>⚔️ ${entry.atk} / 🛡️ ${entry.def}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="wm-bo-tags-zone"></div>
                `;

                renderTagsZoneForEntry(entry, row.querySelector('.wm-bo-tags-zone'));
                fragment.appendChild(row);
            });

            listContainer.appendChild(fragment);
            updateApplyButtonAndFooter();
        }

        function handleBackgroundPriceUpdate() {
            const tagsChanged = reevaluateRulesForPulledCards(pulledEntries);
            if (currentSortMode === 'price_desc' || currentSortMode === 'price_asc' || (tagsChanged && currentSortMode === 'tags_desc')) {
                renderCardsList();
                return;
            }
            pulledEntries.forEach(entry => {
                const row = listContainer.querySelector(`[data-entry-uid="${entry.uid}"]`);
                if (!row) return;
                const priceSlot = row.querySelector('.wm-bo-price-slot');
                if (priceSlot) priceSlot.innerHTML = renderCardPriceBadgeHtml(entry);
                if (tagsChanged) {
                    const tagsZone = row.querySelector('.wm-bo-tags-zone');
                    if (tagsZone && !tagsZone.querySelector('.wm-bo-tag-dropdown')) {
                        renderTagsZoneForEntry(entry, tagsZone);
                    }
                }
            });
            updateApplyButtonAndFooter();
        }

        const origRenderPrices = window.renderPricesOnAllCards;
        const hookedRenderPrices = function(...args) {
            if (typeof origRenderPrices === 'function') {
                try { origRenderPrices.apply(this, args); } catch (e) {}
            }
            handleBackgroundPriceUpdate();
        };
        window.renderPricesOnAllCards = hookedRenderPrices;
        const priceRefreshTimer = setInterval(handleBackgroundPriceUpdate, 1500);

        rarityPills.forEach(pill => {
            pill.addEventListener('click', () => {
                const clicked = pill.dataset.rarityFilter;
                activeRarityFilter = (activeRarityFilter === clicked && clicked !== 'ALL') ? 'ALL' : clicked;
                rarityPills.forEach(p => p.classList.toggle('is-active', p.dataset.rarityFilter === activeRarityFilter));
                renderCardsList();
            });
        });

        overlay.querySelectorAll('[data-acc-filter]').forEach(btn => {
            btn.addEventListener('click', () => {
                activeAccountFilter = btn.dataset.accFilter;
                overlay.querySelectorAll('[data-acc-filter]').forEach(b => {
                    const active = b.dataset.accFilter === activeAccountFilter;
                    b.style.background = active ? '#4f46e5' : 'rgba(30,41,59,0.9)';
                    b.style.color = active ? '#fff' : '#cbd5e1';
                });
                renderCardsList();
            });
        });

        searchInput.addEventListener('input', () => {
            searchQuery = searchInput.value;
            renderCardsList();
        });

        sortSelect.addEventListener('change', () => {
            currentSortMode = sortSelect.value;
            renderCardsList();
        });

        dupBtn.addEventListener('click', async () => {
            dupBtn.disabled = true;
            const origText = dupBtn.textContent;
            dupBtn.textContent = '⏳ Analyse des doublons...';
            try {
                const res = await autoTagDuplicatesInEntries(pulledEntries, false);
                renderCardsList();
                if (typeof window.showWMToast === 'function') {
                    window.showWMToast(`📑 ${res.duplicatesCount} doublon(s) marqué(s) avec le tag "${res.tag.name}" !`, true);
                }
            } catch (err) {
                alert(`Erreur détection doublons : ${err.message}`);
            } finally {
                dupBtn.disabled = false;
                dupBtn.textContent = origText;
            }
        });

        sendTinderBtn.addEventListener('click', () => {
            cleanupAndCloseModal();
            openTinderDeckModal(pulledEntries);
        });

        bulkDeleteBtn.addEventListener('click', async () => {
            if (isDeletingBatch) return;
            const markedEntries = pulledEntries.filter(e => e.isMarkedForDelete && !e.isDeleted);
            const idsToDelete = markedEntries.map(e => e.userCardId).filter(Boolean);
            if (idsToDelete.length === 0) return;

            if (!confirm(`Confirmer la défausse définitive de ${idsToDelete.length} carte(s) (+${idsToDelete.length} WB) ?`)) return;

            isDeletingBatch = true;
            bulkDeleteBtn.disabled = true;
            try {
                const CHUNK_SIZE = 50;
                let anySuccess = false;

                for (let i = 0; i < idsToDelete.length; i += CHUNK_SIZE) {
                    const chunk = idsToDelete.slice(i, i + CHUNK_SIZE);
                    let resp = await fetch("https://www.wiki-masters.com/api/user-cards/bulk-discard", {
                        method: "POST",
                        credentials: "include",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ card_ids: chunk })
                    });

                    // Si 403 ou bot check, déclencher la validation Turnstile et rejouer le lot
                    if (resp.status === 403) {
                        const solved = await triggerAutonomousTurnstile();
                        if (solved) {
                            resp = await fetch("https://www.wiki-masters.com/api/user-cards/bulk-discard", {
                                method: "POST",
                                credentials: "include",
                                headers: { "content-type": "application/json" },
                                body: JSON.stringify({ card_ids: chunk })
                            });
                        }
                    }

                    if (resp.ok) anySuccess = true;
                }

                if (anySuccess) {
                    markedEntries.forEach(e => {
                        e.isDeleted = true;
                        e.isMarkedForDelete = false;
                        e.suggestedTags.clear();
                    });
                    renderCardsList();
                }
            } finally {
                isDeletingBatch = false;
                updateApplyButtonAndFooter();
            }
        });

        applyTagsBtn.addEventListener('click', async () => {
            if (isApplyingBatch) return;
            const pendingPairs = getPendingTagPairs();
            if (pendingPairs.length === 0) return;

            isApplyingBatch = true;
            applyTagsBtn.disabled = true;
            applyTagsBtn.textContent = `⏳ Application (${pendingPairs.length})...`;

            try {
                const apiPayload = pendingPairs.map(p => ({ user_card_id: p.user_card_id, tag_id: p.tag_id }));
                const res = await window.wmApplyTagsBatch(apiPayload);
                if (res && res.ok) {
                    pendingPairs.forEach(({ entry, tag_id }) => entry.appliedTags.add(tag_id));
                    if (typeof window.showWMToast === 'function') {
                        window.showWMToast(`✅ ${res.count} tag(s) appliqué(s) !`, true);
                    }
                    renderCardsList();
                }
            } finally {
                isApplyingBatch = false;
                updateApplyButtonAndFooter();
            }
        });

        const cleanupAndCloseModal = () => {
            priceQueueAborted = true;
            clearInterval(priceRefreshTimer);
            if (window.renderPricesOnAllCards === hookedRenderPrices) {
                window.renderPricesOnAllCards = origRenderPrices;
            }
            overlay.remove();
        };

        overlay.querySelector('#wm-bo-gacha-stats-btn')?.addEventListener('click', () => openGachaAnalyticsModal());
        overlay.querySelector('#wm-bo-save-session-btn').addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            await saveBulkSession(pulledEntries, customTitle || '');
            btn.textContent = '✅ Sauvegardé !';
        });

        overlay.querySelector('#wm-bo-close-btn').addEventListener('click', cleanupAndCloseModal);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanupAndCloseModal(); });

        renderCardsList();
    }

    function openGlobalMultiAccountSummaryModal(payload) {
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const allEntries = [];

        results.forEach(accRes => {
            const cards = deserializePulledEntries(accRes.cards || []);
            cards.forEach(c => {
                c.accountId = accRes.accountId;
                c.accountLabel = accRes.accountLabel;
                c.accountColor = accRes.accountColor || '#6366f1';
                allEntries.push(c);
            });
        });

        if (allEntries.length === 0) {
            if (typeof window.showWMToast === 'function') {
                window.showWMToast('ℹ️ Aucun paquet ouvert lors de la session globale.', false);
            }
            return;
        }

        openBulkPullSummaryModal(
            allEntries,
            `🌐 Tirage Global Multi-Comptes (${payload?.totalPacks || 0} packs sur ${results.length} comptes)`
        );
    }

    // ============================================================
    // 7. MODE « TINDER » PRO (POP-UP FIXE, PILE 3D, AUTO-IMAGE WIKI,
    //    PRIX DYNAMIQUES EN ORDRE D'APPARITION & VALIDATION ESPACE)
    // ============================================================
    async function loadDefaultCardsForTinder() {
        if (openerState.pulledCards && openerState.pulledCards.length > 0) {
            return openerState.pulledCards;
        }
        // Si des sessions sauvegardées existent, on prend la plus récente en priorité (car elle contient déjà les images)
        try {
            const saved = await getSavedBulkSessions();
            if (Array.isArray(saved) && saved.length > 0 && Array.isArray(saved[0].entries) && saved[0].entries.length > 0) {
                return deserializePulledEntries(saved[0].entries);
            }
        } catch (e) {}

        if (window.wmIDB && typeof window.wmIDB.getAll === 'function') {
            try {
                const col = await window.wmIDB.getAll(window.wmIDB.stores.COLLECTION);
                if (Array.isArray(col) && col.length > 0) {
                    return col.slice(0, 90).map((c, idx) => normalizePulledCardEntry({
                        id: c.card_id || c.id,
                        user_card_id: c.userCardId || c.id,
                        title: c.title,
                        rarity: c.rarity,
                        category: c.category,
                        summary: c.summary || c.description || c.category || '',
                        image_url: c.image_url || c.raw?.image_url || null,
                        atk: c.atk,
                        def: c.def,
                        is_shiny: c.is_shiny
                    }, [], idx + 1));
                }
            } catch (e) {}
        }
        return [];
    }

    async function openTinderDeckModal(inputCards = null) {
        ensureBulkOpenerStyles();

        let deck = Array.isArray(inputCards) && inputCards.length > 0
            ? inputCards
            : await loadDefaultCardsForTinder();

        if (!deck || deck.length === 0) {
            alert('Aucune carte disponible à trier. Ouvrez des paquets ou scannez votre collection d\'abord.');
            return;
        }

        window._wmTinderCurrentIndex = 0;

        // Lance la file de prix dans l'ordre exact d'apparition (si l'utilisateur clique sur "Passer", continue en tâche de fond dans l'ordre !)
        if (typeof window.wmRunRealisticPriceQueue === 'function') {
            await window.wmRunRealisticPriceQueue(deck, { showModal: true });
        }

        const settings = getSettingsSafe();
        const rightTag = await ensureConfiguredTagOnAccount(settings.tinderRightTagName || 'Gardé', settings.tinderRightTagColor || '#10b981');
        const leftTag  = await ensureConfiguredTagOnAccount(settings.tinderLeftTagName || 'Vente', settings.tinderLeftTagColor || '#f59e0b');
        const protectedNames = new Set((settings.protectedTagNames || ['Gardé', 'Favori', 'Deck']).map(n => n.toLowerCase()));

        let currentIndex = 0;
        let isCommitting = false;
        const historyStack = [];
        let stagedState = null;

        function initStagedStateForCurrentCard() {
            window._wmTinderCurrentIndex = currentIndex;
            if (currentIndex >= deck.length) {
                stagedState = null;
                return;
            }
            const entry = deck[currentIndex];
            // Réévalue les règles d'auto-tag au cas où le prix vient d'être chargé en arrière-plan
            reevaluateRulesForPulledCards([entry]);
            entry.suggestedTags = entry.suggestedTags || new Set();
            stagedState = {
                entry,
                initialTags: new Set(entry.suggestedTags),
                workingTags: new Set(entry.suggestedTags),
                lastAddedTagId: null,
                direction: null,
                label: null
            };
        }

        const existing = document.getElementById('wm-tinder-overlay');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'wm-tinder-overlay';
        overlay.innerHTML = `
            <div class="wm-tinder-shell" role="dialog" aria-modal="true">
                <!-- HEADER -->
                <div class="wm-tinder-header">
                    <div style="display:flex;align-items:center;gap:10px;">
                        <span style="font-size:20px;">🔥</span>
                        <div>
                            <div style="font-weight:800;font-size:15px;letter-spacing:-0.2px;">Mode Tinder — Triage Rapide</div>
                            <div style="display:flex;align-items:center;gap:10px;">
                                <span id="wm-tinder-counter" style="font-size:11px;color:#94a3b8;font-family:'JetBrains Mono',monospace;">Carte 1 / ${deck.length}</span>
                                <span id="wm-tinder-bg-price-status" style="font-size:10.5px;color:#38bdf8;font-family:'JetBrains Mono',monospace;"></span>
                            </div>
                        </div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center;">
                        <button type="button" id="wm-tinder-undo-btn" style="background:rgba(30,41,59,0.9);border:1px solid rgba(148,163,184,0.3);color:#cbd5e1;border-radius:8px;padding:6px 12px;font-size:11px;font-weight:700;cursor:pointer;" disabled title="Annuler la dernière carte validée (Backspace)">
                            ↩️ Annuler (Backspace)
                        </button>
                        <button type="button" id="wm-tinder-close-btn" style="background:#334155;border:none;color:#fff;border-radius:8px;padding:6px 14px;font-size:12px;font-weight:700;cursor:pointer;">
                            ✕ Quitter
                        </button>
                    </div>
                </div>
                <div class="wm-tinder-progress-bar">
                    <div id="wm-tinder-progress-fill" class="wm-tinder-progress-fill" style="width:0%;"></div>
                </div>

                <!-- STAGE CENTRALE : PILE 3D DE CARTES -->
                <div class="wm-tinder-stage" id="wm-tinder-stage"></div>

                <!-- BANDEAU DE VALIDATION PAR ESPACE -->
                <div class="wm-tinder-stage-banner">
                    <div id="wm-tinder-stage-status" style="color:#94a3b8;font-size:11.5px;display:flex;align-items:center;gap:8px;">
                        <span>💡 Glissez la carte ou choisissez un tag, puis appuyez sur <kbd style="background:#1e293b;border:1px solid #475569;padding:1px 6px;border-radius:4px;color:#f8fafc;font-weight:700;">Espace</kbd> pour valider.</span>
                    </div>
                    <button type="button" id="wm-tinder-space-btn" class="wm-tinder-space-cta" title="Valider les tags de cette carte et passer à la suivante (Touche Espace)">
                        <span>✅ Valider & Suivante</span>
                        <kbd style="background:rgba(0,0,0,0.3);padding:2px 7px;border-radius:5px;font-size:10px;font-family:monospace;">ESPACE</kbd>
                    </button>
                </div>

                <!-- DOCK INFÉRIEUR : TAGS ACTUELS + SEARCHBAR + BOUTONS DE SECOURS -->
                <div class="wm-tinder-controls-bar">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1;">
                            <span style="font-size:10.5px;font-weight:800;color:#94a3b8;text-transform:uppercase;">🏷️ Tags sur la carte :</span>
                            <div id="wm-tinder-current-tags" style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;"></div>
                        </div>
                        <span style="font-size:10px;color:#64748b;">Maintenez <kbd style="background:#1e293b;padding:1px 5px;border-radius:4px;color:#cbd5e1;">Shift</kbd> pour cumuler</span>
                    </div>

                    <div style="display:flex;gap:8px;align-items:center;">
                        <input type="text" id="wm-tinder-bottom-search" class="wm-bo-input" style="flex:1;padding:7px 12px;" placeholder="🔍 Ajouter ou retirer un tag par nom (Entrée)...">
                    </div>

                    <div class="wm-tinder-action-dock">
                        <button type="button" id="wm-tinder-btn-left" class="wm-tinder-dock-btn btn-nope">
                            <span>⬅️ ${escapeHtml(leftTag?.name || 'Vente')}</span>
                            <kbd style="opacity:0.75;font-size:10px;">Q / ←</kbd>
                        </button>
                        <button type="button" id="wm-tinder-btn-up" class="wm-tinder-dock-btn btn-super">
                            <span>⬆️ Tag Perso</span>
                            <kbd style="opacity:0.75;font-size:10px;">Z / ↑</kbd>
                        </button>
                        <button type="button" id="wm-tinder-btn-right" class="wm-tinder-dock-btn btn-like">
                            <span>➡️ ${escapeHtml(rightTag?.name || 'Gardé')}</span>
                            <kbd style="opacity:0.75;font-size:10px;">D / →</kbd>
                        </button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const stageEl = overlay.querySelector('#wm-tinder-stage');
        const counterEl = overlay.querySelector('#wm-tinder-counter');
        const bgPriceStatusEl = overlay.querySelector('#wm-tinder-bg-price-status');
        const progressFillEl = overlay.querySelector('#wm-tinder-progress-fill');
        const undoBtn = overlay.querySelector('#wm-tinder-undo-btn');
        const stageStatusEl = overlay.querySelector('#wm-tinder-stage-status');
        const spaceBtn = overlay.querySelector('#wm-tinder-space-btn');
        const currentTagsEl = overlay.querySelector('#wm-tinder-current-tags');
        const bottomSearchInp = overlay.querySelector('#wm-tinder-bottom-search');
        const btnLeft = overlay.querySelector('#wm-tinder-btn-left');
        const btnUp = overlay.querySelector('#wm-tinder-btn-up');
        const btnRight = overlay.querySelector('#wm-tinder-btn-right');

        function renderTinderPriceText(entry) {
            const st = getCardPriceStatus(entry);
            if (st.state === 'READY') return `💰 ${Math.round(st.value).toLocaleString('fr-FR')} WB`;
            if (st.state === 'EMPTY') return `💰 Aucune vente`;
            if (st.state === 'LOADING') return `⏳ Calcul du prix...`;
            return `⏳ Prix en file...`;
        }

        // Mise à jour dynamique en direct dès qu'un prix arrive en tâche de fond (après un Skip)
        const onLivePriceUpdated = (ev) => {
            if (ev?.detail && bgPriceStatusEl) {
                const { loaded, total } = ev.detail;
                bgPriceStatusEl.textContent = loaded < total ? `• 💰 Prix en fond : ${loaded}/${total}` : '';
            }
            if (currentIndex >= deck.length || !stagedState) return;
            const currentEntry = deck[currentIndex];
            const activeCardEl = stageEl.querySelector('.wm-tinder-card.is-active-card');
            if (activeCardEl) {
                const priceBadgeEl = activeCardEl.querySelector('[data-tinder-price-badge]');
                if (priceBadgeEl) {
                    priceBadgeEl.textContent = renderTinderPriceText(currentEntry);
                }
            }
            // Si une règle auto-tag basée sur le prix matche maintenant, on l'ajoute si l'utilisateur n'a pas encore forcé de choix
            const rules = typeof window.getTagGroups === 'function'
                ? window.getTagGroups().flatMap(g => g.rules || []).filter(r => r.enabled !== false && r.tagId)
                : [];
            if (rules.length > 0 && typeof window.evaluateAllRules === 'function') {
                const matched = window.evaluateAllRules(currentEntry.evalCardObj, rules, window.wmPrices || {});
                let addedAny = false;
                for (const tid of matched) {
                    if (!currentEntry.removedAutoTags.has(tid) && !stagedState.workingTags.has(tid) && stagedState.direction === null) {
                        stagedState.workingTags.add(tid);
                        addedAny = true;
                    }
                }
                if (addedAny) syncStagedUI();
            }
        };
        window.addEventListener('wm-price-updated', onLivePriceUpdated);

        function stageTagDecision(targetTag, direction = 'custom', isCumulativeShift = false) {
            if (!stagedState || !targetTag) return;

            if (!isCumulativeShift) {
                for (const existingTagId of Array.from(stagedState.workingTags)) {
                    const tObj = (window.wmTagsCache || []).find(t => t.id === existingTagId);
                    const isProtected = tObj && protectedNames.has(tObj.name.trim().toLowerCase());
                    if (!isProtected && existingTagId !== targetTag.id) {
                        stagedState.workingTags.delete(existingTagId);
                    }
                }
            }

            stagedState.workingTags.add(targetTag.id);
            stagedState.lastAddedTagId = targetTag.id;
            stagedState.direction = direction;
            stagedState.label = targetTag.name;

            syncStagedUI();
        }

        function syncStagedUI() {
            if (!stagedState) return;
            const activeCardEl = stageEl.querySelector('.wm-tinder-card.is-active-card');

            if (activeCardEl) {
                activeCardEl.style.transform = '';
                activeCardEl.classList.remove('is-staged-right', 'is-staged-left', 'is-staged-custom');
                if (stagedState.direction === 'right') activeCardEl.classList.add('is-staged-right');
                else if (stagedState.direction === 'left') activeCardEl.classList.add('is-staged-left');
                else if (stagedState.direction === 'custom') activeCardEl.classList.add('is-staged-custom');

                const stampRight = activeCardEl.querySelector('#wm-stamp-right');
                const stampLeft = activeCardEl.querySelector('#wm-stamp-left');
                const stampUp = activeCardEl.querySelector('#wm-stamp-up');
                if (stampRight) stampRight.style.opacity = stagedState.direction === 'right' ? '0.92' : '0';
                if (stampLeft) stampLeft.style.opacity = stagedState.direction === 'left' ? '0.92' : '0';
                if (stampUp) {
                    stampUp.textContent = stagedState.direction === 'custom' && stagedState.label ? stagedState.label : 'TAG PERSO';
                    stampUp.style.opacity = stagedState.direction === 'custom' ? '0.92' : '0';
                }
            }

            btnLeft.classList.toggle('is-selected', stagedState.direction === 'left');
            btnRight.classList.toggle('is-selected', stagedState.direction === 'right');
            btnUp.classList.toggle('is-selected', stagedState.direction === 'custom');

            const cardTagsContainer = activeCardEl ? activeCardEl.querySelector('.wm-tinder-card-tags') : null;
            if (cardTagsContainer) cardTagsContainer.innerHTML = '';
            currentTagsEl.innerHTML = '';

            if (stagedState.workingTags.size === 0) {
                if (cardTagsContainer) {
                    cardTagsContainer.innerHTML = `<span style="font-size:10.5px;color:#64748b;font-style:italic;">Aucune étiquette assignée</span>`;
                }
                currentTagsEl.innerHTML = `<span style="font-size:11px;color:#64748b;">Aucun tag</span>`;
            } else {
                stagedState.workingTags.forEach(tid => {
                    const tObj = (window.wmTagsCache || []).find(t => t.id === tid);
                    const name = tObj ? tObj.name : tid.slice(0, 6);
                    const col = tObj ? (tObj.color || '#6366f1') : '#6366f1';
                    const isNew = !stagedState.initialTags.has(tid);

                    const removeThisTag = (ev) => {
                        ev.stopPropagation();
                        stagedState.workingTags.delete(tid);
                        if (stagedState.lastAddedTagId === tid) {
                            stagedState.direction = null;
                            stagedState.label = null;
                        }
                        syncStagedUI();
                    };

                    if (cardTagsContainer) {
                        const onCardPill = document.createElement('span');
                        onCardPill.className = `wm-tinder-tag-pill ${isNew ? 'is-staged-new' : ''}`;
                        onCardPill.style.backgroundColor = col;
                        onCardPill.title = `Cliquer pour retirer "${name}"`;
                        onCardPill.innerHTML = `<span>${isNew ? '✨ ' : ''}${escapeHtml(name)}</span><span style="opacity:0.75;font-size:9px;">✕</span>`;
                        onCardPill.addEventListener('click', removeThisTag);
                        cardTagsContainer.appendChild(onCardPill);
                    }

                    const bottomPill = document.createElement('span');
                    bottomPill.className = 'wm-bo-tag-chip';
                    bottomPill.style.backgroundColor = col;
                    bottomPill.style.cursor = 'pointer';
                    bottomPill.title = `Cliquer pour retirer "${name}"`;
                    bottomPill.innerHTML = `<span>${isNew ? '+ ' : ''}${escapeHtml(name)}</span> <span style="font-weight:900;">✕</span>`;
                    bottomPill.addEventListener('click', removeThisTag);
                    currentTagsEl.appendChild(bottomPill);
                });
            }

            const hasDiff = stagedState.direction !== null ||
                stagedState.workingTags.size !== stagedState.initialTags.size ||
                Array.from(stagedState.workingTags).some(id => !stagedState.initialTags.has(id));

            spaceBtn.classList.toggle('is-ready-pulse', hasDiff);
            if (hasDiff) {
                stageStatusEl.innerHTML = `
                    <span style="color:#34d399;font-weight:800;">✨ Choix prêt${stagedState.label ? ` (${escapeHtml(stagedState.label)})` : ''} !</span>
                    <span style="color:#cbd5e1;">Appuyez sur <kbd style="background:#10b981;color:#052e16;padding:1px 7px;border-radius:4px;font-weight:900;">ESPACE</kbd> pour confirmer et passer à la suivante.</span>
                `;
            } else {
                stageStatusEl.innerHTML = `
                    <span>💡 Glissez la carte ou choisissez un tag, puis appuyez sur <kbd style="background:#1e293b;border:1px solid #475569;padding:1px 6px;border-radius:4px;color:#f8fafc;font-weight:700;">Espace</kbd> pour valider.</span>
                `;
            }
        }

        async function commitStagedCardAndAdvance() {
            if (isCommitting || currentIndex >= deck.length || !stagedState) return;
            isCommitting = true;

            const { entry, initialTags, workingTags, direction } = stagedState;
            const activeCardEl = stageEl.querySelector('.wm-tinder-card.is-active-card');

            const toAddIds = Array.from(workingTags).filter(id => !initialTags.has(id));
            const toRemoveIds = Array.from(initialTags).filter(id => !workingTags.has(id));

            entry.suggestedTags = new Set(workingTags);

            if (entry.userCardId) {
                if (toRemoveIds.length > 0 && typeof window.wmRemoveTagsBatch === 'function') {
                    const remPairs = toRemoveIds.map(tid => ({ user_card_id: entry.userCardId, tag_id: tid }));
                    window.wmRemoveTagsBatch(remPairs).catch(() => {});
                }
                if (toAddIds.length > 0 && typeof window.wmApplyTagsBatch === 'function') {
                    const addPairs = toAddIds.map(tid => ({ user_card_id: entry.userCardId, tag_id: tid }));
                    window.wmApplyTagsBatch(addPairs).catch(() => {});
                    entry.appliedTags = entry.appliedTags || new Set();
                    toAddIds.forEach(id => entry.appliedTags.add(id));
                }
            }

            historyStack.push({
                index: currentIndex,
                entry,
                previousTags: new Set(initialTags),
                addedIds: toAddIds,
                removedIds: toRemoveIds
            });
            undoBtn.disabled = historyStack.length === 0;

            if (activeCardEl) {
                activeCardEl.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.26s ease-out';
                const ejectX = direction === 'left' ? -520 : (direction === 'right' ? 520 : 0);
                const ejectY = direction === 'left' || direction === 'right' ? -30 : -420;
                const ejectRot = direction === 'left' ? -22 : (direction === 'right' ? 22 : 0);
                activeCardEl.style.transform = `translate3d(${ejectX}px, ${ejectY}px, 0) rotate(${ejectRot}deg)`;
                activeCardEl.style.opacity = '0';

                const bg1 = stageEl.querySelector('.wm-tinder-card.is-bg-1');
                if (bg1) {
                    bg1.style.transform = 'translate3d(0, 0, 0) scale(1)';
                    bg1.style.opacity = '1';
                    bg1.style.filter = 'brightness(1)';
                }
                await new Promise(r => setTimeout(r, 230));
            }

            currentIndex++;
            isCommitting = false;
            initStagedStateForCurrentCard();
            renderCardStack();
        }

        async function undoLastCommittedCard() {
            if (isCommitting || historyStack.length === 0) return;
            const last = historyStack.pop();
            undoBtn.disabled = historyStack.length === 0;

            const { entry, previousTags, addedIds, removedIds } = last;
            entry.suggestedTags = new Set(previousTags);

            if (entry.userCardId) {
                if (addedIds && addedIds.length > 0 && typeof window.wmRemoveTagsBatch === 'function') {
                    window.wmRemoveTagsBatch(addedIds.map(tid => ({ user_card_id: entry.userCardId, tag_id: tid }))).catch(() => {});
                }
                if (removedIds && removedIds.length > 0 && typeof window.wmApplyTagsBatch === 'function') {
                    window.wmApplyTagsBatch(removedIds.map(tid => ({ user_card_id: entry.userCardId, tag_id: tid }))).catch(() => {});
                }
            }

            currentIndex = last.index;
            initStagedStateForCurrentCard();
            renderCardStack();
        }

        function buildSingleCardElement(entry, stackOffset = 0) {
            const rCfg = RARITY_CONFIG[entry.rarity] || RARITY_CONFIG.C;
            const wikiUrl = entry.wikipedia_url || `https://fr.wikipedia.org/wiki/${encodeURIComponent((entry.title || '').replace(/ /g, '_'))}`;

            const cardEl = document.createElement('div');
            const roleClass = stackOffset === 0 ? 'is-active-card' : (stackOffset === 1 ? 'is-bg-1' : 'is-bg-2');
            cardEl.className = `wm-tinder-card ${roleClass}`;
            cardEl.style.setProperty('--wm-rarity-color', rCfg.bg);
            cardEl.style.setProperty('--wm-rarity-glow', rCfg.border);

            const bgImgStyle = entry.image_url ? `background-image:url('${escapeHtml(entry.image_url)}');` : '';

            cardEl.innerHTML = `
                <!-- FOND MÉDIA PLEIN ÉCRAN + SCRIM -->
                <div class="wm-tinder-media">
                    <div class="wm-tinder-media-blur" data-media-blur style="${bgImgStyle}"></div>
                    ${entry.image_url
                        ? `<img class="wm-tinder-media-img" data-media-img src="${escapeHtml(entry.image_url)}" alt="${escapeHtml(entry.title)}" draggable="false">`
                        : `<img class="wm-tinder-media-img" data-media-img style="display:none;" alt="${escapeHtml(entry.title)}" draggable="false">
                           <div data-media-placeholder style="position:relative;z-index:2;height:62%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#64748b;">
                               <span style="font-size:52px;filter:drop-shadow(0 6px 12px rgba(0,0,0,0.5));">🏛️</span>
                               <span style="font-size:11px;font-weight:700;">Chargement illustration Wikipédia...</span>
                           </div>`
                    }
                    <div class="wm-tinder-scrim"></div>
                </div>

                <!-- OVERLAY LUMINEUX & TAMPONS PROGRESSIFS -->
                <div class="wm-tinder-drag-glow" id="wm-drag-glow"></div>
                ${stackOffset === 0 ? `
                    <div class="wm-tinder-stamp right" id="wm-stamp-right">${escapeHtml(rightTag?.name || 'GARDÉ')}</div>
                    <div class="wm-tinder-stamp left" id="wm-stamp-left">${escapeHtml(leftTag?.name || 'VENTE')}</div>
                    <div class="wm-tinder-stamp up" id="wm-stamp-up">TAG PERSO</div>
                ` : ''}

                <!-- EN-TÊTE CARTE : BADGE RARETÉ + PRIX + STATUT DOUBLON/SHINY -->
                <div class="wm-tinder-card-top">
                    <span class="wm-tinder-rarity-pill" style="background:${rCfg.bg};color:${rCfg.text};">
                        <span>◆ ${escapeHtml(rCfg.label)}</span>
                        <span style="opacity:0.85;font-weight:700;">• ${escapeHtml(rCfg.name)}</span>
                    </span>

                    <div class="wm-tinder-top-right-badges">
                        <span data-tinder-price-badge style="background:rgba(15,23,42,0.88);border:1px solid rgba(245,158,11,0.55);color:#fbbf24;padding:4px 10px;border-radius:999px;font-family:'JetBrains Mono',monospace;font-size:11.5px;font-weight:800;box-shadow:0 4px 10px rgba(0,0,0,0.5);">
                            ${escapeHtml(renderTinderPriceText(entry))}
                        </span>
                        ${entry.isDuplicateCopy ? `<span style="background:#dc2626;color:#fff;padding:3px 9px;border-radius:999px;font-weight:900;font-size:10.5px;box-shadow:0 4px 10px rgba(0,0,0,0.5);">📑 DOUBLON</span>` : ''}
                        ${entry.is_shiny ? `<span style="background:linear-gradient(135deg,#fde047,#f59e0b);color:#000;padding:3px 9px;border-radius:999px;font-weight:900;font-size:10.5px;">✨ SHINY</span>` : ''}
                    </div>
                </div>

                <!-- PIED DE CARTE : TITRE, CATÉGORIE, EXTRAIT, STATS & TAGS COMME SUR UN TIRAGE -->
                <div class="wm-tinder-card-bottom">
                    <div>
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                            <a href="${escapeHtml(wikiUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:18px;font-weight:900;color:#ffffff;text-decoration:none;line-height:1.2;text-shadow:0 2px 8px rgba(0,0,0,0.8);" title="Ouvrir sur Wikipédia">
                                ${escapeHtml(entry.title)} ↗
                            </a>
                        </div>
                        <div style="font-size:11px;font-weight:700;color:#38bdf8;margin-top:2px;">
                            📂 ${escapeHtml(entry.category || 'Article Wikipédia')}
                        </div>
                        <p data-media-summary style="font-size:11.5px;color:#cbd5e1;line-height:1.38;margin:6px 0 0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">
                            ${escapeHtml(entry.summary || '')}
                        </p>
                    </div>

                    <!-- PASTILLES DE TAGS DIRECTEMENT SUR LA CARTE -->
                    <div class="wm-tinder-card-tags"></div>

                    <div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid rgba(148,163,184,0.18);font-size:11.5px;font-weight:800;color:#e2e8f0;">
                        <span>⚔️ ATK ${entry.atk ?? '—'}</span>
                        <span style="color:#64748b;">•</span>
                        <span>🛡️ DEF ${entry.def ?? '—'}</span>
                        <span style="color:#64748b;">•</span>
                        <span style="font-family:monospace;font-size:10.5px;color:#94a3b8;">#${entry.obtainIndex || (currentIndex + 1)}</span>
                    </div>
                </div>

                ${stackOffset === 0 ? `
                    <!-- DRAWER SWIPE HAUT : CHOIX D'UN TAG PERSONNALISÉ -->
                    <div class="wm-tinder-custom-drawer" id="wm-tinder-custom-drawer">
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                            <span style="font-weight:800;font-size:14px;color:#38bdf8;">🏷️ Choisir ou créer un Tag personnalisé</span>
                            <button type="button" id="wm-tinder-drawer-close" style="background:none;border:none;color:#94a3b8;font-size:18px;cursor:pointer;">✕</button>
                        </div>
                        <input type="text" id="wm-tinder-custom-input" class="wm-bo-input" placeholder="Tapez le nom d'un tag puis Entrée...">
                        <div id="wm-tinder-custom-list" style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:5px;"></div>
                    </div>
                ` : ''}
            `;

            // Si l'image Wikipédia manque (carte issue d'IndexedDB), on la résout en direct sans bloquer le rendu 60 FPS
            if (!entry.image_url) {
                resolveWikipediaMediaForEntry(entry).then(imgUrl => {
                    if (!cardEl.isConnected) return;
                    const imgEl = cardEl.querySelector('[data-media-img]');
                    const blurEl = cardEl.querySelector('[data-media-blur]');
                    const phEl = cardEl.querySelector('[data-media-placeholder]');
                    const sumEl = cardEl.querySelector('[data-media-summary]');
                    if (imgUrl && imgEl) {
                        imgEl.src = imgUrl;
                        imgEl.style.display = 'block';
                        if (blurEl) blurEl.style.backgroundImage = `url('${imgUrl}')`;
                        if (phEl) phEl.remove();
                    } else if (phEl) {
                        phEl.innerHTML = `<span style="font-size:52px;opacity:0.65;">📜</span><span style="font-size:11px;color:#64748b;">Article sans illustration</span>`;
                    }
                    if (sumEl && entry.summary && !sumEl.textContent.trim()) {
                        sumEl.textContent = entry.summary;
                    }
                });
            }

            return cardEl;
        }

        function renderCardStack() {
            stageEl.innerHTML = '';
            const pct = Math.round((currentIndex / deck.length) * 100);
            if (progressFillEl) progressFillEl.style.width = `${pct}%`;

            if (currentIndex >= deck.length) {
                counterEl.textContent = `Terminé (${deck.length} / ${deck.length})`;
                currentTagsEl.innerHTML = '';
                stageEl.innerHTML = `
                    <div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:14px;padding:28px;background:rgba(15,23,42,0.85);border:1px solid rgba(99,102,241,0.35);border-radius:20px;">
                        <div style="font-size:52px;">🎉</div>
                        <h3 style="margin:0;font-size:21px;font-weight:900;">Triage du Deck terminé !</h3>
                        <p style="margin:0;font-size:13px;color:#94a3b8;">Les ${deck.length} cartes ont été examinées et synchronisées.</p>
                        <div style="display:flex;gap:12px;margin-top:10px;">
                            <button type="button" id="wm-tinder-finish-summary" class="wm-bo-btn-main">📋 Ouvrir le Récapitulatif</button>
                            <button type="button" id="wm-tinder-finish-close" class="wm-bo-btn-main" style="background:#334155;box-shadow:none;">Fermer</button>
                        </div>
                    </div>
                `;
                stageEl.querySelector('#wm-tinder-finish-summary')?.addEventListener('click', () => {
                    closeTinder();
                    openBulkPullSummaryModal(deck);
                });
                stageEl.querySelector('#wm-tinder-finish-close')?.addEventListener('click', closeTinder);
                return;
            }

            counterEl.textContent = `Carte ${currentIndex + 1} / ${deck.length}`;

            // Pré-charge aussi les miniatures Wikipédia des 3 prochaines cartes en tâche de fond
            for (let ahead = 0; ahead <= 3; ahead++) {
                if (deck[currentIndex + ahead]) resolveWikipediaMediaForEntry(deck[currentIndex + ahead]);
            }

            for (let offset = Math.min(2, deck.length - 1 - currentIndex); offset >= 1; offset--) {
                stageEl.appendChild(buildSingleCardElement(deck[currentIndex + offset], offset));
            }

            const activeCardEl = buildSingleCardElement(deck[currentIndex], 0);
            stageEl.appendChild(activeCardEl);

            const stampRight = activeCardEl.querySelector('#wm-stamp-right');
            const stampLeft = activeCardEl.querySelector('#wm-stamp-left');
            const stampUp = activeCardEl.querySelector('#wm-stamp-up');
            const dragGlow = activeCardEl.querySelector('#wm-drag-glow');
            const customDrawer = activeCardEl.querySelector('#wm-tinder-custom-drawer');
            const customInput = activeCardEl.querySelector('#wm-tinder-custom-input');
            const customList = activeCardEl.querySelector('#wm-tinder-custom-list');

            let startX = 0, startY = 0, currentX = 0, currentY = 0;
            let isDragging = false;
            let rafId = null;
            let pivotSign = 1;

            const updateCardTransform60fps = () => {
                rafId = null;
                if (!isDragging) return;

                const rot = (currentX * 0.055) * pivotSign;
                activeCardEl.style.transform = `translate3d(${currentX}px, ${currentY}px, 0) rotate(${rot.toFixed(2)}deg)`;

                const rightRatio = Math.max(0, Math.min(1, (currentX - 20) / 95));
                const leftRatio  = Math.max(0, Math.min(1, (-currentX - 20) / 95));
                const upRatio    = (Math.abs(currentX) < 75) ? Math.max(0, Math.min(1, (-currentY - 25) / 85)) : 0;

                if (stampRight) stampRight.style.opacity = String(rightRatio);
                if (stampLeft)  stampLeft.style.opacity  = String(leftRatio);
                if (stampUp)    stampUp.style.opacity    = String(upRatio);

                if (dragGlow) {
                    if (rightRatio > 0.1) {
                        dragGlow.style.background = 'radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.35), transparent 70%)';
                        dragGlow.style.opacity = String(rightRatio);
                    } else if (leftRatio > 0.1) {
                        dragGlow.style.background = 'radial-gradient(circle at 80% 20%, rgba(245, 158, 11, 0.35), transparent 70%)';
                        dragGlow.style.opacity = String(leftRatio);
                    } else if (upRatio > 0.1) {
                        dragGlow.style.background = 'radial-gradient(circle at 50% 15%, rgba(56, 189, 248, 0.35), transparent 70%)';
                        dragGlow.style.opacity = String(upRatio);
                    } else {
                        dragGlow.style.opacity = '0';
                    }
                }
            };

            activeCardEl.addEventListener('pointerdown', (e) => {
                if (isCommitting || customDrawer.style.display === 'flex' || e.target.closest('button, input, a, .wm-tinder-tag-pill')) return;
                isDragging = true;
                startX = e.clientX;
                startY = e.clientY;
                const rect = activeCardEl.getBoundingClientRect();
                pivotSign = (e.clientY - rect.top) > (rect.height * 0.55) ? -1 : 1;
                activeCardEl.style.transition = 'none';
                activeCardEl.classList.remove('is-staged-right', 'is-staged-left', 'is-staged-custom');
                activeCardEl.setPointerCapture(e.pointerId);
            });

            activeCardEl.addEventListener('pointermove', (e) => {
                if (!isDragging) return;
                currentX = e.clientX - startX;
                currentY = e.clientY - startY;
                if (!rafId) {
                    rafId = requestAnimationFrame(updateCardTransform60fps);
                }
            });

            const endDrag = (e) => {
                if (!isDragging) return;
                isDragging = false;
                if (rafId) {
                    cancelAnimationFrame(rafId);
                    rafId = null;
                }
                const shiftHeld = Boolean(e && e.shiftKey);
                if (dragGlow) dragGlow.style.opacity = '0';

                if (currentX > 95) {
                    stageTagDecision(rightTag, 'right', shiftHeld);
                } else if (currentX < -95) {
                    stageTagDecision(leftTag, 'left', shiftHeld);
                } else if (currentY < -85 && Math.abs(currentX) < 80) {
                    openCustomTagDrawer(shiftHeld);
                    syncStagedUI();
                } else {
                    activeCardEl.style.transition = 'transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)';
                    syncStagedUI();
                }
                currentX = 0;
                currentY = 0;
            };

            activeCardEl.addEventListener('pointerup', endDrag);
            activeCardEl.addEventListener('pointercancel', endDrag);

            function openCustomTagDrawer(shiftHeld = false) {
                customDrawer.style.display = 'flex';
                const renderDrawerTags = (q = '') => {
                    const cleanQ = q.trim().toLowerCase();
                    customList.innerHTML = '';
                    const tags = (window.wmTagsCache || []).filter(t => t.name.toLowerCase().includes(cleanQ));
                    tags.forEach(t => {
                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'wm-bo-tag-dropdown-item';
                        btn.style.background = 'rgba(30,41,59,0.75)';
                        btn.innerHTML = `
                            <span style="width:12px;height:12px;border-radius:3px;background:${escapeHtml(t.color || '#6366f1')};"></span>
                            <span style="flex:1;">${escapeHtml(t.name)}</span>
                        `;
                        btn.addEventListener('click', () => {
                            customDrawer.style.display = 'none';
                            stageTagDecision(t, 'custom', shiftHeld);
                        });
                        customList.appendChild(btn);
                    });

                    if (cleanQ && !tags.some(t => t.name.toLowerCase() === cleanQ)) {
                        const createBtn = document.createElement('button');
                        createBtn.type = 'button';
                        createBtn.className = 'wm-bo-tag-dropdown-item';
                        createBtn.style.color = '#34d399';
                        createBtn.innerHTML = `✨ Créer et préparer "${escapeHtml(q.trim())}"`;
                        createBtn.addEventListener('click', async () => {
                            const created = await ensureConfiguredTagOnAccount(q.trim(), '#6366f1');
                            if (created) {
                                customDrawer.style.display = 'none';
                                stageTagDecision(created, 'custom', shiftHeld);
                            }
                        });
                        customList.appendChild(createBtn);
                    }
                };

                customInput.value = '';
                customInput.oninput = () => renderDrawerTags(customInput.value);
                customInput.onkeydown = async (ev) => {
                    if (ev.key === 'Enter' && customInput.value.trim()) {
                        ev.preventDefault();
                        const q = customInput.value.trim();
                        const match = (window.wmTagsCache || []).find(t => t.name.toLowerCase() === q.toLowerCase())
                            || await ensureConfiguredTagOnAccount(q, '#6366f1');
                        if (match) {
                            customDrawer.style.display = 'none';
                            stageTagDecision(match, 'custom', ev.shiftKey || shiftHeld);
                        }
                    } else if (ev.key === 'Escape') {
                        customDrawer.style.display = 'none';
                    }
                };

                activeCardEl.querySelector('#wm-tinder-drawer-close').onclick = () => {
                    customDrawer.style.display = 'none';
                };
                renderDrawerTags();
                setTimeout(() => customInput.focus(), 25);
            }

            activeCardEl._openCustomTagDrawer = openCustomTagDrawer;
            syncStagedUI();
        }

        bottomSearchInp.addEventListener('keydown', async (e) => {
            if (e.key === 'Enter' && bottomSearchInp.value.trim() && stagedState) {
                e.preventDefault();
                const q = bottomSearchInp.value.trim();
                const tagObj = (window.wmTagsCache || []).find(t => t.name.toLowerCase().includes(q.toLowerCase()))
                    || await ensureConfiguredTagOnAccount(q, '#6366f1');
                if (tagObj) {
                    if (stagedState.workingTags.has(tagObj.id)) {
                        stagedState.workingTags.delete(tagObj.id);
                    } else {
                        stagedState.workingTags.add(tagObj.id);
                        stagedState.lastAddedTagId = tagObj.id;
                        stagedState.direction = 'custom';
                        stagedState.label = tagObj.name;
                    }
                    bottomSearchInp.value = '';
                    syncStagedUI();
                }
            }
        });

        const onTinderKeyDown = (e) => {
            if (e.target.matches('input, textarea, select')) return;
            const key = e.key.toLowerCase();

            if (e.code === 'Space' || e.key === ' ') {
                e.preventDefault();
                commitStagedCardAndAdvance();
            } else if (e.key === 'ArrowRight' || key === 'd') {
                e.preventDefault();
                stageTagDecision(rightTag, 'right', e.shiftKey);
            } else if (e.key === 'ArrowLeft' || key === 'q') {
                e.preventDefault();
                stageTagDecision(leftTag, 'left', e.shiftKey);
            } else if (e.key === 'ArrowUp' || key === 'z') {
                e.preventDefault();
                const activeCardEl = stageEl.querySelector('.wm-tinder-card.is-active-card');
                if (activeCardEl && typeof activeCardEl._openCustomTagDrawer === 'function') {
                    activeCardEl._openCustomTagDrawer(e.shiftKey);
                }
            } else if (e.key === 'Backspace') {
                e.preventDefault();
                undoLastCommittedCard();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeTinder();
            }
        };

        document.addEventListener('keydown', onTinderKeyDown);

        const closeTinder = () => {
            window.removeEventListener('wm-price-updated', onLivePriceUpdated);
            document.removeEventListener('keydown', onTinderKeyDown);
            overlay.remove();
        };

        btnLeft.addEventListener('click', (e) => stageTagDecision(leftTag, 'left', e.shiftKey));
        btnRight.addEventListener('click', (e) => stageTagDecision(rightTag, 'right', e.shiftKey));
        btnUp.addEventListener('click', (e) => {
            const activeCardEl = stageEl.querySelector('.wm-tinder-card.is-active-card');
            if (activeCardEl && typeof activeCardEl._openCustomTagDrawer === 'function') {
                activeCardEl._openCustomTagDrawer(e.shiftKey);
            }
        });
        spaceBtn.addEventListener('click', commitStagedCardAndAdvance);
        undoBtn.addEventListener('click', undoLastCommittedCard);
        overlay.querySelector('#wm-tinder-close-btn').addEventListener('click', closeTinder);

        initStagedStateForCurrentCard();
        renderCardStack();
    }

    // ============================================================
    // 8. PANNEAU DES PARAMÈTRES INTÉGRÉ
    // ============================================================
    function openWikiMSettingsModal() {
        ensureBulkOpenerStyles();

        const existing = document.getElementById('wm-settings-overlay');
        if (existing) existing.remove();

        const s = getSettingsSafe();

        const overlay = document.createElement('div');
        overlay.id = 'wm-settings-overlay';
        overlay.innerHTML = `
            <div style="background:#0f172a;border:1px solid rgba(99,102,241,0.5);border-radius:16px;padding:24px;width:95vw;max-width:560px;color:#f8fafc;box-shadow:0 25px 60px rgba(0,0,0,0.9);display:flex;flex-direction:column;gap:16px;">
                <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(148,163,184,0.15);padding-bottom:12px;">
                    <div style="display:flex;align-items:center;gap:10px;">
                        <span style="font-size:20px;">⚙️</span>
                        <h3 style="margin:0;font-size:16px;font-weight:800;">Paramètres Généraux WikiM</h3>
                    </div>
                    <button type="button" id="wm-set-close-x" style="background:none;border:none;color:#94a3b8;font-size:18px;cursor:pointer;">✕</button>
                </div>

                <div style="display:flex;flex-direction:column;gap:10px;background:rgba(30,41,59,0.5);padding:14px;border-radius:12px;border:1px solid rgba(148,163,184,0.15);">
                    <div style="font-size:12px;font-weight:800;color:#a5b4fc;">🔥 TAGS PAR DÉFAUT (TINDER & DOUBLONS)</div>

                    <div style="display:grid;grid-template-columns:1fr 80px;gap:8px;align-items:center;">
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:3px;">Swipe Droit (D / →) — Gardé / Trié</label>
                            <input type="text" id="wm-set-right-name" class="wm-bo-input" style="width:100%;" value="${escapeHtml(s.tinderRightTagName)}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:3px;">Couleur</label>
                            <input type="color" id="wm-set-right-color" value="${escapeHtml(s.tinderRightTagColor)}" style="width:100%;height:34px;border:none;border-radius:6px;background:transparent;cursor:pointer;">
                        </div>
                    </div>

                    <div style="display:grid;grid-template-columns:1fr 80px;gap:8px;align-items:center;">
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:3px;">Swipe Gauche (Q / ←) — Vente / Trade</label>
                            <input type="text" id="wm-set-left-name" class="wm-bo-input" style="width:100%;" value="${escapeHtml(s.tinderLeftTagName)}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:3px;">Couleur</label>
                            <input type="color" id="wm-set-left-color" value="${escapeHtml(s.tinderLeftTagColor)}" style="width:100%;height:34px;border:none;border-radius:6px;background:transparent;cursor:pointer;">
                        </div>
                    </div>

                    <div style="display:grid;grid-template-columns:1fr 80px;gap:8px;align-items:center;">
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:3px;">Tag Doublons Automatiques</label>
                            <input type="text" id="wm-set-dup-name" class="wm-bo-input" style="width:100%;" value="${escapeHtml(s.duplicateTagName)}">
                        </div>
                        <div>
                            <label style="font-size:11px;color:#cbd5e1;display:block;margin-bottom:3px;">Couleur</label>
                            <input type="color" id="wm-set-dup-color" value="${escapeHtml(s.duplicateTagColor)}" style="width:100%;height:34px;border:none;border-radius:6px;background:transparent;cursor:pointer;">
                        </div>
                    </div>
                </div>

                <div style="display:flex;flex-direction:column;gap:10px;background:rgba(30,41,59,0.5);padding:14px;border-radius:12px;border:1px solid rgba(148,163,184,0.15);">
                    <div style="font-size:12px;font-weight:800;color:#fbbf24;">⏱️ RATE-LIMITER DE PRIX (ANTI-429)</div>
                    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
                        <div>
                            <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">Délai base (ms)</label>
                            <input type="number" id="wm-set-delay-base" class="wm-bo-input" style="width:100%;" min="1000" step="100" value="${Number(s.priceDelayBaseMs) || 2400}">
                        </div>
                        <div>
                            <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">Jitter aléatoire (ms)</label>
                            <input type="number" id="wm-set-delay-jitter" class="wm-bo-input" style="width:100%;" min="0" step="100" value="${Number(s.priceDelayJitterMs) || 600}">
                        </div>
                        <div>
                            <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">Pause sur 429 (ms)</label>
                            <input type="number" id="wm-set-pause-429" class="wm-bo-input" style="width:100%;" min="2000" step="500" value="${Number(s.price429PauseMs) || 4500}">
                        </div>
                    </div>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:rgba(15,23,42,0.75);padding:12px 14px;border-radius:10px;border:1px dashed rgba(148,163,184,0.25);opacity:0.65;" title="L'interception native des animations d'ouverture unitaire du jeu pour lancer le Mode Tinder est en cours de finalisation.">
                    <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#94a3b8;cursor:not-allowed;">
                        <input type="checkbox" disabled>
                        <span>Activer le mode Tinder à l'ouverture classique des packs du jeu</span>
                    </label>
                    <span style="background:rgba(99,102,241,0.2);border:1px solid rgba(99,102,241,0.45);color:#a5b4fc;font-size:10px;font-weight:800;padding:2px 8px;border-radius:999px;white-space:nowrap;">
                        Bientôt disponible
                    </span>
                </div>

                <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
                    <button type="button" id="wm-set-cancel" class="wm-bo-btn-main" style="background:#334155;box-shadow:none;flex:0 0 auto;">Annuler</button>
                    <button type="button" id="wm-set-save" class="wm-bo-btn-main" style="flex:0 0 auto;">💾 Enregistrer</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const closeModal = () => overlay.remove();
        overlay.querySelector('#wm-set-close-x').addEventListener('click', closeModal);
        overlay.querySelector('#wm-set-cancel').addEventListener('click', closeModal);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

        overlay.querySelector('#wm-set-save').addEventListener('click', () => {
            const updated = {
                tinderRightTagName: overlay.querySelector('#wm-set-right-name').value.trim() || 'Gardé',
                tinderRightTagColor: overlay.querySelector('#wm-set-right-color').value || '#10b981',
                tinderLeftTagName: overlay.querySelector('#wm-set-left-name').value.trim() || 'Vente',
                tinderLeftTagColor: overlay.querySelector('#wm-set-left-color').value || '#f59e0b',
                duplicateTagName: overlay.querySelector('#wm-set-dup-name').value.trim() || 'Doublon',
                duplicateTagColor: overlay.querySelector('#wm-set-dup-color').value || '#dc2626',
                priceDelayBaseMs: Math.max(500, parseInt(overlay.querySelector('#wm-set-delay-base').value, 10) || 2400),
                priceDelayJitterMs: Math.max(0, parseInt(overlay.querySelector('#wm-set-delay-jitter').value, 10) || 600),
                price429PauseMs: Math.max(1000, parseInt(overlay.querySelector('#wm-set-pause-429').value, 10) || 4500)
            };
            if (typeof window.saveWikiMSettings === 'function') {
                window.saveWikiMSettings(updated);
            }
            if (typeof window.showWMToast === 'function') {
                window.showWMToast('⚙️ Paramètres enregistrés avec succès !', true);
            }
            closeModal();
        });
    }

    // ============================================================
    // 9. SESSIONS DE TIRAGE SAUVEGARDÉES (DISQUE DUR PC & INDEXEDDB)
    // ============================================================
    const SAVED_SESSIONS_KEY = 'wm_saved_bulk_sessions';

    // Purge de sécurité : migre et nettoie immédiatement le localStorage s'il était saturé
    (function purgeLegacyLocalStorageBulk() {
        try {
            const legacyRaw = localStorage.getItem(SAVED_SESSIONS_KEY);
            if (legacyRaw) {
                const legacySessions = JSON.parse(legacyRaw);
                if (Array.isArray(legacySessions) && legacySessions.length > 0) {
                    if (window.__WIKIM_ELECTRON__ && typeof window.__WIKIM_ELECTRON__.saveBulkSessions === 'function') {
                        window.__WIKIM_ELECTRON__.saveBulkSessions(legacySessions);
                    } else if (window.wmIDB && typeof window.wmIDB.put === 'function') {
                        window.wmIDB.put(window.wmIDB.stores.KEY_VAL, { key: SAVED_SESSIONS_KEY, value: legacySessions });
                    }
                }
                localStorage.removeItem(SAVED_SESSIONS_KEY);
                console.log('[WM-BulkOpener] 🧹 LocalStorage nettoyé : wm_saved_bulk_sessions migré vers le stockage illimité (PC / IndexedDB).');
            }
        } catch (e) {
            try { localStorage.removeItem(SAVED_SESSIONS_KEY); } catch (_) {}
        }
    })();

    function serializePulledEntries(entries) {
        return (entries || []).map(e => ({
            ...e,
            suggestedTags: Array.from(e.suggestedTags || []),
            removedAutoTags: Array.from(e.removedAutoTags || []),
            appliedTags: Array.from(e.appliedTags || []),
            evalCardObj: e.evalCardObj || null
        }));
    }

    function deserializePulledEntries(rawEntries) {
        return (rawEntries || []).map(e => ({
            ...e,
            suggestedTags: new Set(e.suggestedTags || []),
            removedAutoTags: new Set(e.removedAutoTags || []),
            appliedTags: new Set(e.appliedTags || []),
            evalCardObj: e.evalCardObj || {
                id: e.cardId,
                userCardId: e.userCardId,
                title: e.title,
                rarity: e.rarity,
                category: e.category || '',
                summary: e.summary || '',
                description: e.summary || ''
            }
        }));
    }

    async function getSavedBulkSessions() {
        // 1. Priorité 1 : Disque dur natif du PC (via pont Electron commun à tous les comptes)
        if (window.__WIKIM_ELECTRON__ && typeof window.__WIKIM_ELECTRON__.getSavedBulkSessions === 'function') {
            try {
                const diskSessions = await window.__WIKIM_ELECTRON__.getSavedBulkSessions();
                if (Array.isArray(diskSessions)) return diskSessions;
            } catch (e) {
                console.warn('[WM-BulkOpener] Erreur lecture sessions disque PC:', e);
            }
        }

        // 2. Priorité 2 : IndexedDB (espace illimité, aucun quota 5Mo)
        try {
            if (window.wmIDB && typeof window.wmIDB.get === 'function') {
                const res = await window.wmIDB.get(window.wmIDB.stores.KEY_VAL, SAVED_SESSIONS_KEY);
                if (Array.isArray(res)) return res;
            }
        } catch (e) {}

        return [];
    }

    async function saveBulkSession(pulledEntries, label = '') {
        if (!Array.isArray(pulledEntries) || pulledEntries.length === 0) return null;
        const sessions = await getSavedBulkSessions();
        const now = new Date();
        const dateStr = now.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' à ' +
                        now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

        const counts = { L: 0, UR: 0, SR: 0, R: 0, PC: 0, C: 0 };
        pulledEntries.forEach(e => {
            if (counts[e.rarity] !== undefined) counts[e.rarity]++;
            else counts.C++;
        });

        const sessionObj = {
            id: 'bulk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            createdAt: Date.now(),
            dateStr,
            label: label || `Tirage du ${dateStr}`,
            totalCards: pulledEntries.length,
            rarityCounts: counts,
            entries: serializePulledEntries(pulledEntries)
        };

        sessions.unshift(sessionObj);
        if (sessions.length > 50) sessions.pop(); // Conserve jusqu'à 50 tirages sans saturer

        // 1. Sauvegarde sur le disque dur du PC
        if (window.__WIKIM_ELECTRON__ && typeof window.__WIKIM_ELECTRON__.saveBulkSessions === 'function') {
            try {
                await window.__WIKIM_ELECTRON__.saveBulkSessions(sessions);
            } catch (e) {
                console.warn('[WM-BulkOpener] Erreur écriture sessions disque PC:', e);
            }
        }

        // 2. Sauvegarde dans IndexedDB (stockage illimité)
        try {
            if (window.wmIDB && typeof window.wmIDB.put === 'function') {
                await window.wmIDB.put(window.wmIDB.stores.KEY_VAL, { key: SAVED_SESSIONS_KEY, value: sessions });
            }
        } catch (e) {}

        // SÉCURITÉ : Ne JAMAIS stocker dans localStorage pour ne pas le saturer
        try { localStorage.removeItem(SAVED_SESSIONS_KEY); } catch (_) {}

        updateSavedSessionsButtonBadge();
        return sessionObj;
    }

    async function deleteSavedBulkSession(sessionId) {
        let sessions = await getSavedBulkSessions();
        sessions = sessions.filter(s => s.id !== sessionId);

        if (window.__WIKIM_ELECTRON__ && typeof window.__WIKIM_ELECTRON__.saveBulkSessions === 'function') {
            try { await window.__WIKIM_ELECTRON__.saveBulkSessions(sessions); } catch (e) {}
        }
        try {
            if (window.wmIDB && typeof window.wmIDB.put === 'function') {
                await window.wmIDB.put(window.wmIDB.stores.KEY_VAL, { key: SAVED_SESSIONS_KEY, value: sessions });
            }
        } catch (e) {}
        try { localStorage.removeItem(SAVED_SESSIONS_KEY); } catch (_) {}

        updateSavedSessionsButtonBadge();
        return sessions;
    }

    async function clearAllSavedBulkSessions() {
        if (window.__WIKIM_ELECTRON__ && typeof window.__WIKIM_ELECTRON__.clearBulkSessions === 'function') {
            try { await window.__WIKIM_ELECTRON__.clearBulkSessions(); } catch (e) {}
        }
        try {
            if (window.wmIDB && typeof window.wmIDB.put === 'function') {
                await window.wmIDB.put(window.wmIDB.stores.KEY_VAL, { key: SAVED_SESSIONS_KEY, value: [] });
            }
        } catch (e) {}
        try { localStorage.removeItem(SAVED_SESSIONS_KEY); } catch (_) {}

        updateSavedSessionsButtonBadge();
    }

    async function updateSavedSessionsButtonBadge() {
        const badge = document.getElementById('wm-bo-saved-count-badge');
        if (!badge) return;
        try {
            const sessions = await getSavedBulkSessions();
            if (sessions.length > 0) {
                badge.textContent = String(sessions.length);
                badge.style.display = 'inline-block';
            } else {
                badge.style.display = 'none';
            }
        } catch (e) {}
    }

    async function openSavedBulkSessionsModal() {
        ensureBulkOpenerStyles();

        const existingModal = document.getElementById('wm-bo-saved-sessions-overlay');
        if (existingModal) existingModal.remove();

        const overlay = document.createElement('div');
        overlay.id = 'wm-bo-saved-sessions-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);backdrop-filter:blur(6px);z-index:999999;display:flex;align-items:center;justify-content:center;padding:16px;';

        overlay.innerHTML = `
            <div style="background:#0f172a;border:1px solid rgba(99,102,241,0.45);border-radius:16px;width:95vw;max-width:760px;max-height:85vh;display:flex;flex-direction:column;color:#f8fafc;overflow:hidden;">
                <div style="padding:16px 20px;background:rgba(15,23,42,0.98);border-bottom:1px solid rgba(148,163,184,0.15);display:flex;justify-content:space-between;align-items:center;">
                    <div style="display:flex;align-items:center;gap:10px;">
                        <span style="font-size:22px;">📂</span>
                        <div>
                            <h3 style="margin:0;font-size:16px;font-weight:800;">Tirages de paquets sauvegardés</h3>
                            <span style="font-size:11px;color:#94a3b8;">Rouvrez un tirage en Récapitulatif ou directement dans le Mode Tinder.</span>
                        </div>
                    </div>
                    <button type="button" id="wm-bo-saved-close-x" style="background:transparent;border:none;color:#94a3b8;font-size:20px;cursor:pointer;">✕</button>
                </div>
                <div id="wm-bo-saved-list" style="padding:16px 20px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:10px;"></div>
                <div style="padding:12px 20px;background:rgba(15,23,42,0.95);border-top:1px solid rgba(148,163,184,0.15);display:flex;justify-content:space-between;align-items:center;">
                    <button type="button" id="wm-bo-saved-clear-all" style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.3);color:#fca5a5;border-radius:6px;font-size:11px;font-weight:700;padding:6px 12px;cursor:pointer;">
                        🗑️ Supprimer tout
                    </button>
                    <button type="button" id="wm-bo-saved-close-btn" style="background:#334155;border:none;color:#f8fafc;border-radius:6px;font-size:12px;font-weight:700;padding:7px 18px;cursor:pointer;">
                        Fermer
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        const listContainer = overlay.querySelector('#wm-bo-saved-list');
        const clearAllBtn = overlay.querySelector('#wm-bo-saved-clear-all');
        const closeModal = () => overlay.remove();

        overlay.querySelector('#wm-bo-saved-close-btn').addEventListener('click', closeModal);
        overlay.querySelector('#wm-bo-saved-close-x').addEventListener('click', closeModal);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

        async function renderList() {
            const sessions = await getSavedBulkSessions();
            if (sessions.length === 0) {
                listContainer.innerHTML = `<div style="text-align:center;padding:40px 20px;color:#94a3b8;">Aucun tirage sauvegardé.</div>`;
                clearAllBtn.style.display = 'none';
                return;
            }
            clearAllBtn.style.display = 'inline-block';
            listContainer.innerHTML = '';

            sessions.forEach(session => {
                const item = document.createElement('div');
                item.style.cssText = 'background:#1e293b;border:1px solid #334155;border-radius:10px;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;';

                const rarityHtml = ['L', 'UR', 'SR', 'R', 'PC', 'C']
                    .filter(r => session.rarityCounts && session.rarityCounts[r] > 0)
                    .map(r => {
                        const cfg = RARITY_CONFIG[r];
                        return `<span style="background:${cfg.bg};color:${cfg.text};padding:2px 7px;border-radius:999px;font-size:10px;font-weight:800;">${cfg.label}: ${session.rarityCounts[r]}</span>`;
                    }).join(' ');

                item.innerHTML = `
                    <div style="display:flex;flex-direction:column;gap:6px;min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <span style="font-weight:800;font-size:13px;color:#f8fafc;">${escapeHtml(session.label || 'Tirage')}</span>
                            <span style="font-size:11px;color:#818cf8;background:rgba(99,102,241,0.15);padding:1px 7px;border-radius:4px;font-weight:700;">${session.totalCards} cartes</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">${rarityHtml}</div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">
                        <button type="button" class="wm-bo-tinder-session-btn" style="background:#db2777;border:none;color:#fff;border-radius:6px;font-size:11px;font-weight:800;padding:6px 10px;cursor:pointer;">
                            🔥 Tinder
                        </button>
                        <button type="button" class="wm-bo-resume-session-btn" style="background:#4f46e5;border:none;color:#fff;border-radius:6px;font-size:11px;font-weight:800;padding:6px 12px;cursor:pointer;">
                            ▶️ Réouvrir
                        </button>
                        <button type="button" class="wm-bo-delete-session-btn" style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.3);color:#fca5a5;border-radius:6px;font-size:11px;font-weight:700;padding:6px 10px;cursor:pointer;">
                            🗑️
                        </button>
                    </div>
                `;

                item.querySelector('.wm-bo-tinder-session-btn').addEventListener('click', () => {
                    closeModal();
                    openTinderDeckModal(deserializePulledEntries(session.entries));
                });
                item.querySelector('.wm-bo-resume-session-btn').addEventListener('click', () => {
                    closeModal();
                    openBulkPullSummaryModal(deserializePulledEntries(session.entries), session.label);
                });
                item.querySelector('.wm-bo-delete-session-btn').addEventListener('click', async () => {
                    await deleteSavedBulkSession(session.id);
                    await renderList();
                });

                listContainer.appendChild(item);
            });
        }

        clearAllBtn.addEventListener('click', async () => {
            if (confirm("Supprimer tous les tirages sauvegardés ?")) {
                await clearAllSavedBulkSessions();
                await renderList();
            }
        });

        await renderList();
    }

    // ============================================================
    // 10. INITIALISATION AUTOMATIQUE & REPRISE PENDING BULK OPEN
    // ============================================================
    let domObserver = null;

    function checkAndResumePendingBulkOpen() {
        if (!window.location.pathname.startsWith('/pulls')) return;
        try {
            const raw = sessionStorage.getItem('wm_pending_bulk_open');
            if (!raw) return;
            sessionStorage.removeItem('wm_pending_bulk_open');
            const parsed = JSON.parse(raw);
            if (parsed && (Date.now() - (parsed.timestamp || 0)) < 30000) {
                setTimeout(() => {
                    startBulkPackOpening(parsed.count || 10);
                }, 600);
            }
        } catch (e) {}
    }

    function initBulkPackOpener() {
        installHumanCheckInterceptor();
        ensureBulkOpenerStyles();

        const checkRouteAndInject = () => {
            if (window.location.pathname.startsWith('/pulls')) {
                syncBulkOpenerBarWithDOM();
                checkAndResumePendingBulkOpen();
            } else {
                const existingBar = document.getElementById('wm-bulk-opener-bar');
                if (existingBar && !openerState.isRunning) {
                    existingBar.remove();
                }
            }
        };

        checkRouteAndInject();
        window._wmBulkRouteCheckInterval = setInterval(checkRouteAndInject, 1200);

        if (!domObserver && document.body) {
            domObserver = new MutationObserver(() => {
                if (window.location.pathname.startsWith('/pulls') && !document.getElementById('wm-bulk-opener-bar')) {
                    syncBulkOpenerBarWithDOM();
                }
            });
            domObserver.observe(document.body, { childList: true, subtree: true });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initBulkPackOpener);
    } else {
        initBulkPackOpener();
    }

    window.initBulkPackOpener = WikiM.initBulkPackOpener = initBulkPackOpener;
    window.startBulkPackOpening = WikiM.startBulkPackOpening = startBulkPackOpening;
    window.applyAutoTagsForPulledCards = WikiM.applyAutoTagsForPulledCards = applyAutoTagsForPulledCards;
    window.executeAccountBulkOpenForGlobal = WikiM.executeAccountBulkOpenForGlobal = executeAccountBulkOpenForGlobal;
    window.openBulkPullSummaryModal = WikiM.openBulkPullSummaryModal = openBulkPullSummaryModal;
    window.openGlobalMultiAccountSummaryModal = WikiM.openGlobalMultiAccountSummaryModal = openGlobalMultiAccountSummaryModal;
    window.openTinderDeckModal = WikiM.openTinderDeckModal = openTinderDeckModal;
    window.openWikiMSettingsModal = WikiM.openWikiMSettingsModal = openWikiMSettingsModal;
    window.detectDuplicatesInBatch = WikiM.detectDuplicatesInBatch = detectDuplicatesInBatch;
    window.autoTagDuplicatesInEntries = WikiM.autoTagDuplicatesInEntries = autoTagDuplicatesInEntries;
    window.openSavedBulkSessionsModal = WikiM.openSavedBulkSessionsModal = openSavedBulkSessionsModal;
    window.saveBulkSession = WikiM.saveBulkSession = saveBulkSession;
    window.getSavedBulkSessions = WikiM.getSavedBulkSessions = getSavedBulkSessions;
    window.triggerAutonomousTurnstile = WikiM.triggerAutonomousTurnstile = triggerAutonomousTurnstile;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window, window.WikiM = window.WikiM || {});