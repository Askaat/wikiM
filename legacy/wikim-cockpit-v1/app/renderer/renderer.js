/**
 * DESKTOP/app/renderer/renderer.js
 * Moteur UI Pro du Cockpit WikiM (Édition Aether Obsidian & Hotbar)
 */
(function() {
    'use strict';

    const viewportSlot = document.getElementById('viewport-slot');
    const accountsListEl = document.getElementById('accounts-list');
    const accountsCountEl = document.getElementById('accounts-count');
    const wtTotalPacksEl = document.getElementById('wt-total-packs');
    const wtTotalWbEl = document.getElementById('wt-total-wb');
    const wtPacksBarEl = document.getElementById('wt-packs-bar');

    const splitSelectorBox = document.getElementById('split-selector-box');
    const selectSplitLeft = document.getElementById('select-split-left');
    const selectSplitRight = document.getElementById('select-split-right');
    const selectTradePartner = document.getElementById('select-trade-partner');

    const consoleDrawer = document.getElementById('console-drawer');
    const consoleListEl = document.getElementById('console-logs-list');
    const consoleCountBadge = document.getElementById('console-count-badge');
    const consoleFiltersBar = document.getElementById('console-filters-bar');
    const lastEventPreview = document.getElementById('console-last-event-preview');

    const topbarModeBadge = document.getElementById('topbar-mode-badge');
    const topbarUrlDisplay = document.getElementById('topbar-url-display');

    const addModal = document.getElementById('add-account-modal');
    const cmdOverlay = document.getElementById('cmd-palette-overlay');
    const cmdInput = document.getElementById('cmd-input');
    const cmdResultsList = document.getElementById('cmd-results-list');
    const hubDrawerOverlay = document.getElementById('hub-drawer-overlay');

    let currentLayoutMode = 'single';
    let currentActiveAccountId = null;
    let currentSplitIds = [null, null];
    let currentAccounts = [];
    let allLogs = [];
    let activeLogFilter = 'ALL';
    let switchInFlight = false;

    const ALIAS_STORAGE_KEY = 'wmCockpitCustomAliases';
    let customAliases = {};
    try {
        customAliases = JSON.parse(localStorage.getItem(ALIAS_STORAGE_KEY) || '{}');
    } catch (e) { customAliases = {}; }

    function saveCustomAlias(accountId, aliasText) {
        if (!aliasText || !aliasText.trim()) {
            delete customAliases[accountId];
        } else {
            customAliases[accountId] = aliasText.trim();
        }
        localStorage.setItem(ALIAS_STORAGE_KEY, JSON.stringify(customAliases));
        renderAccountsUI();
    }

    function getAccountDisplayName(acc) {
        if (!acc) return 'Compte';
        return customAliases[acc.id] || acc.username || acc.label || 'Compte';
    }

    function getAccountBalance(acc) {
        if (!acc) return 0;
        if (typeof acc.balance === 'number') return acc.balance;
        if (typeof acc.wikibidousBalance === 'number') return acc.wikibidousBalance;
        return 0;
    }

    // ==================== 1. SYNCHRONISATION GÉOMÉTRIQUE WEBCONTENTSVIEW ====================
    let boundsRafId = null;
    function sendViewportBoundsToMain() {
        if (!viewportSlot || !window.cockpitAPI) return;
        if (boundsRafId) cancelAnimationFrame(boundsRafId);
        boundsRafId = requestAnimationFrame(() => {
            const rect = viewportSlot.getBoundingClientRect();
            const isWebviewMode = activeWorkspaceTab === 'webview';
            if (isWebviewMode && (rect.width < 50 || rect.height < 50)) {
                // En mode Vue Web plein écran (Collection, Marché, Échanges, Profil...),
                // calcule l'espace central entre la sous-barre du haut et la Hotbar du bas
                window.cockpitAPI.updateViewportBounds({
                    x: 24,
                    y: 108,
                    width: Math.max(300, window.innerWidth - 48),
                    height: Math.max(250, window.innerHeight - 190)
                });
            } else {
                window.cockpitAPI.updateViewportBounds({
                    x: Math.round(rect.left),
                    y: Math.round(rect.top),
                    width: Math.round(rect.width),
                    height: Math.round(rect.height)
                });
            }
        });
    }

    if (viewportSlot) {
        new ResizeObserver(sendViewportBoundsToMain).observe(viewportSlot);
    }
    window.addEventListener('resize', sendViewportBoundsToMain);

    // ==================== GESTIONNAIRE D'ONGLETS DÉCOUPLÉS & THÈMES ====================
    let activeWorkspaceTab = 'game'; // 'game' | 'webview' | 'radar' | 'autosell' | 'triage' | 'trades' | 'themes'

    function syncAnyOverlayVisibility() {
        if (!window.cockpitAPI) return;
        const anyModalOpen =
            (addModal && addModal.style.display !== 'none') ||
            (cmdOverlay && cmdOverlay.style.display !== 'none') ||
            (hubDrawerOverlay && hubDrawerOverlay.style.display !== 'none');

        const activeAcc = currentAccounts.find(a => a.id === currentActiveAccountId);
        const needsTurnstileOverlay = Boolean(activeAcc && activeAcc.antiBotRequired);

        const showRawWebView = !anyModalOpen && (activeWorkspaceTab === 'webview' || needsTurnstileOverlay);
        window.cockpitAPI.setModalVisibility(!showRawWebView);

        const webToggleBtn = document.getElementById('btn-toggle-raw-webview');
        if (webToggleBtn) {
            webToggleBtn.classList.toggle('active', showRawWebView);
            webToggleBtn.textContent = showRawWebView ? '✨ Retour Studio Aether' : '🌐 Vue Web';
        }
    }

    function switchWorkspaceTab(targetTab) {
        if (!targetTab) return;
        activeWorkspaceTab = targetTab;

        document.querySelectorAll('[data-ws-tab]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.wsTab === targetTab);
        });

        document.querySelectorAll('[data-ws-pane]').forEach(pane => {
            const isMatch = pane.dataset.wsPane === targetTab;
            pane.style.display = isMatch ? (targetTab === 'game' ? 'flex' : 'flex') : 'none';
            pane.classList.toggle('active', isMatch);
        });

        const gameSubToolbar = document.getElementById('game-subtoolbar');
        if (gameSubToolbar) {
            gameSubToolbar.style.display = (targetTab === 'game') ? 'flex' : 'none';
        }

        const subModeBar = document.getElementById('sub-mode-bar');
        if (subModeBar) {
            subModeBar.style.display = (targetTab === 'game') ? 'flex' : 'none';
        }

        syncAnyOverlayVisibility();
        sendViewportBoundsToMain();

        if (targetTab === 'autosell' && typeof window.initAutoSellTab === 'function') {
            window.initAutoSellTab();
        } else if (targetTab === 'radar' && typeof window.initRadarTab === 'function') {
            window.initRadarTab();
        }
    }

    window.switchWorkspaceTab = switchWorkspaceTab;

    document.querySelectorAll('[data-ws-tab]').forEach(btn => {
        btn.addEventListener('click', () => switchWorkspaceTab(btn.dataset.wsTab));
    });

    document.getElementById('btn-open-triage-external')?.addEventListener('click', () => {
        if (window.cockpitAPI && typeof window.cockpitAPI.openTriageStudio === 'function') {
            window.cockpitAPI.openTriageStudio();
        }
    });

    // --- MOTEUR DE THÈMES DYNAMIQUES ---
    const THEME_STORAGE_KEY = 'wmBetterDiscordTheme_v1';
    const DEFAULT_THEME_CONFIG = {
        preset: 'aether-obsidian',
        customColors: null,
        customCss: ''
    };

    function loadAndApplyTheme() {
        let cfg = { ...DEFAULT_THEME_CONFIG };
        try {
            const raw = localStorage.getItem(THEME_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed.preset === 'discord-dark') parsed.preset = 'aether-obsidian';
                cfg = { ...DEFAULT_THEME_CONFIG, ...parsed };
            }
        } catch (e) {}

        document.documentElement.setAttribute('data-theme', cfg.preset || 'aether-obsidian');

        const themeNames = {
            'aether-obsidian': 'Aether Obsidian',
            'cyberpunk-neon': 'Cyberpunk Neon',
            'midnight-blue': 'Midnight Blue',
            'matrix-emerald': 'Matrix Terminal',
            'custom': 'Thème Personnalisé'
        };
        const lbl = document.getElementById('active-theme-label');
        if (lbl) lbl.textContent = themeNames[cfg.preset] || 'Aether Obsidian';

        document.querySelectorAll('[data-theme-preset]').forEach(card => {
            card.classList.toggle('active', card.dataset.themePreset === cfg.preset);
        });

        const rootStyle = document.documentElement.style;
        if (cfg.customColors) {
            rootStyle.setProperty('--bg-deep', cfg.customColors.bgDeep);
            rootStyle.setProperty('--bg-panel', cfg.customColors.bgPanel);
            rootStyle.setProperty('--accent-indigo', cfg.customColors.accentMain);
            rootStyle.setProperty('--border-active', cfg.customColors.accentMain);
            rootStyle.setProperty('--accent-cyan', cfg.customColors.accentSec);
        } else {
            rootStyle.removeProperty('--bg-deep');
            rootStyle.removeProperty('--bg-panel');
            rootStyle.removeProperty('--accent-indigo');
            rootStyle.removeProperty('--border-active');
            rootStyle.removeProperty('--accent-cyan');
        }

        let customStyleEl = document.getElementById('wm-user-custom-css');
        if (!customStyleEl) {
            customStyleEl = document.createElement('style');
            customStyleEl.id = 'wm-user-custom-css';
            document.head.appendChild(customStyleEl);
        }
        customStyleEl.textContent = cfg.customCss || '';

        const cssArea = document.getElementById('custom-css-textarea');
        if (cssArea && document.activeElement !== cssArea) {
            cssArea.value = cfg.customCss || '';
        }
        return cfg;
    }

    document.querySelectorAll('[data-theme-preset]').forEach(card => {
        card.addEventListener('click', () => {
            const preset = card.dataset.themePreset;
            const current = loadAndApplyTheme();
            localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({
                ...current,
                preset,
                customColors: null
            }));
            loadAndApplyTheme();
        });
    });

    document.getElementById('btn-save-custom-theme')?.addEventListener('click', () => {
        const customColors = {
            bgDeep: document.getElementById('cp-bg-deep')?.value || '#0a0913',
            bgPanel: document.getElementById('cp-bg-panel')?.value || '#100d1e',
            accentMain: document.getElementById('cp-accent-main')?.value || '#a855f7',
            accentSec: document.getElementById('cp-accent-sec')?.value || '#c084fc'
        };
        const customCss = document.getElementById('custom-css-textarea')?.value || '';
        localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({
            preset: 'custom',
            customColors,
            customCss
        }));
        loadAndApplyTheme();
    });

    document.getElementById('btn-reset-theme')?.addEventListener('click', () => {
        localStorage.removeItem(THEME_STORAGE_KEY);
        loadAndApplyTheme();
    });

    loadAndApplyTheme();

    async function safeSwitchAccount(accountId) {
        if (!accountId || switchInFlight) return;
        if (currentLayoutMode === 'single' && accountId === currentActiveAccountId) return;

        switchInFlight = true;
        currentActiveAccountId = accountId;
        renderAccountsUI();
        try {
            await window.cockpitAPI.switchAccount(accountId);
        } finally {
            switchInFlight = false;
        }
    }

    // ==================== 2. RENDU TOUR DE CONTRÔLE & WIDGETS AETHER ====================
    function renderAccountsUI() {
        if (accountsListEl) accountsListEl.innerHTML = '';
        if (accountsCountEl) accountsCountEl.textContent = String(currentAccounts.length);

        let sumPacks = 0;
        let maxPossiblePacks = Math.max(10, currentAccounts.length * 10);
        let sumWb = 0;

        currentAccounts.forEach(acc => {
            if (typeof acc.packsRemaining === 'number') sumPacks += acc.packsRemaining;
            sumWb += getAccountBalance(acc);

            const isSelected = currentLayoutMode === 'split'
                ? currentSplitIds.includes(acc.id)
                : acc.id === currentActiveAccountId;

            const row = document.createElement('div');
            row.className = `account-row ${isSelected ? 'is-active' : ''} ${acc.antiBotRequired ? 'is-antibot' : ''}`;
            row.style.borderLeftColor = acc.color || '#6366f1';

            const displayName = getAccountDisplayName(acc);
            const realUsername = acc.username || acc.label;
            const initials = displayName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || 'WM';

            const pCount = typeof acc.packsRemaining === 'number' ? acc.packsRemaining : null;
            const packsStr = pCount !== null ? `${pCount}/10` : '—';
            const packClass = pCount !== null ? (pCount >= 10 ? 'packs-full' : (pCount > 0 ? 'packs-ready' : '')) : '';
            const balVal = getAccountBalance(acc);
            const balStr = typeof acc.balance === 'number' || typeof acc.wikibidousBalance === 'number'
                ? balVal.toLocaleString('fr-FR')
                : '—';

            const isVerifiedRecently = acc.lastHumanCheckAt && (Date.now() - acc.lastHumanCheckAt < 20 * 60 * 1000);
            const remainingMin = isVerifiedRecently ? Math.max(1, Math.round((20 * 60 * 1000 - (Date.now() - acc.lastHumanCheckAt)) / 60000)) : null;

            const subTitle = acc.antiBotRequired
                ? '🛡️ Turnstile requis !'
                : (isVerifiedRecently
                    ? `🛡️ Vérifié (~${remainingMin}m clémence)`
                    : (customAliases[acc.id] && acc.username ? `@${acc.username} • ${acc.role}` : `${acc.role} • ${acc.cachedCardsCount || 0} cartes`));

            const botBadge = isVerifiedRecently
                ? `<span class="micro-badge human-ok" title="Anti-Bot Turnstile vérifié (~${remainingMin} min de clémence)">🛡️ ${remainingMin}m</span>`
                : (acc.antiBotRequired
                    ? `<span class="micro-badge human-req" title="Vérification Cloudflare Turnstile REQUISE !">🛡️ Requis</span>`
                    : '');

            row.innerHTML = `
                <div class="acc-avatar-wrap" style="background:${acc.color || '#4f46e5'}33;border:1px solid ${acc.color || '#4f46e5'};">
                    <span>${initials}</span>
                    <span class="acc-status-dot ${acc.authenticated ? 'online' : ''}"></span>
                </div>

                <div class="acc-identity">
                    <div class="acc-title-line">
                        <span class="acc-display-name" title="${displayName} (${realUsername})">${displayName}</span>
                    </div>
                    <div class="acc-sub-line" style="${acc.antiBotRequired ? 'color:#fcd34d;font-weight:800;' : (isVerifiedRecently ? 'color:#34d399;font-weight:600;' : '')}">${subTitle}</div>
                </div>

                <div class="acc-badges-right">
                    ${botBadge}
                    <span class="micro-badge ${packClass}" title="Paquets disponibles">📦 ${packsStr}</span>
                    <span class="micro-badge wb" title="Solde Wikibidous">🪙 ${balStr}</span>
                </div>

                <div class="acc-hover-actions">
                    <button class="acc-icon-btn" data-edit-acc="${acc.id}" title="Renommer / Donner un alias">✏️</button>
                    ${currentAccounts.length > 1 ? `<button class="acc-icon-btn danger" data-del-acc="${acc.id}" title="Retirer ce compte">✕</button>` : ''}
                </div>
            `;

            row.addEventListener('click', (e) => {
                if (e.target.closest('[data-edit-acc]') || e.target.closest('[data-del-acc]')) return;
                safeSwitchAccount(acc.id);
            });

            row.addEventListener('dblclick', () => openRenameAccountModal(acc));

            row.querySelector('[data-edit-acc]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                openRenameAccountModal(acc);
            });

            const delBtn = row.querySelector('[data-del-acc]');
            if (delBtn) {
                delBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    window.cockpitAPI.setModalVisibility(true);
                    const ok = confirm(`Retirer le compte "${displayName}" du Cockpit ?`);
                    syncAnyOverlayVisibility();
                    if (ok) await window.cockpitAPI.removeAccount(acc.id);
                });
            }

            if (accountsListEl) accountsListEl.appendChild(row);
        });

        const pctPacks = maxPossiblePacks > 0 ? Math.min(100, Math.round((sumPacks / maxPossiblePacks) * 100)) : 0;
        if (wtPacksBarEl) wtPacksBarEl.style.width = `${pctPacks}%`;

        const activeAcc = currentAccounts.find(a => a.id === currentActiveAccountId) || currentAccounts[0];
        const turnstileCtaBtn = document.getElementById('btn-force-turnstile-preval');
        const turnstileCtaLabel = document.getElementById('cta-turnstile-status-label');
        if (turnstileCtaBtn && turnstileCtaLabel && activeAcc) {
            const isActVerif = activeAcc.lastHumanCheckAt && (Date.now() - activeAcc.lastHumanCheckAt < 20 * 60 * 1000);
            const actRemMin = isActVerif ? Math.max(1, Math.round((20 * 60 * 1000 - (Date.now() - activeAcc.lastHumanCheckAt)) / 60000)) : null;

            if (activeAcc.antiBotRequired) {
                turnstileCtaBtn.style.borderColor = '#ef4444';
                turnstileCtaLabel.textContent = `🛡️ Résoudre Anti-Bot Turnstile MAINTENANT (${getAccountDisplayName(activeAcc)})`;
            } else if (isActVerif) {
                turnstileCtaBtn.style.borderColor = '#10b981';
                turnstileCtaLabel.textContent = `🛡️ Vérifié (~${actRemMin}m restantes) • Renouveler (${getAccountDisplayName(activeAcc)})`;
            } else {
                turnstileCtaBtn.style.borderColor = 'rgba(245, 158, 11, 0.6)';
                turnstileCtaLabel.textContent = `🛡️ Pré-valider Anti-Bot Turnstile (${getAccountDisplayName(activeAcc)})`;
            }

            if (!turnstileCtaBtn.dataset.bound) {
                turnstileCtaBtn.dataset.bound = 'true';
                turnstileCtaBtn.addEventListener('click', async () => {
                    if (!currentActiveAccountId) return;
                    turnstileCtaBtn.disabled = true;
                    const prevText = turnstileCtaLabel.textContent;
                    turnstileCtaLabel.textContent = '⏳ Initialisation Turnstile...';
                    try {
                        switchWorkspaceTab('webview');
                        await window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'TRIGGER_HUMAN_CHECK');
                    } finally {
                        setTimeout(() => {
                            turnstileCtaBtn.disabled = false;
                            turnstileCtaLabel.textContent = prevText;
                        }, 2500);
                    }
                });
            }
        }

        if (splitSelectorBox) splitSelectorBox.style.display = currentLayoutMode === 'split' ? 'grid' : 'none';
        if (selectSplitLeft) {
            selectSplitLeft.innerHTML = currentAccounts.map(a =>
                `<option value="${a.id}" ${currentSplitIds[0] === a.id ? 'selected' : ''}>⬅️ ${getAccountDisplayName(a)}</option>`
            ).join('');
        }
        if (selectSplitRight) {
            selectSplitRight.innerHTML = currentAccounts.map(a =>
                `<option value="${a.id}" ${currentSplitIds[1] === a.id ? 'selected' : ''}>➡️ ${getAccountDisplayName(a)}</option>`
            ).join('');
        }

        const otherPartners = currentAccounts.filter(a => a.id !== currentActiveAccountId);
        if (selectTradePartner) {
            selectTradePartner.innerHTML = otherPartners.length === 0
                ? `<option value="">-- Ajoutez un 2e compte --</option>`
                : otherPartners.map(a => `<option value="${a.username || a.label}">Vers : ${getAccountDisplayName(a)}</option>`).join('');
        }

        if (consoleFiltersBar) {
            consoleFiltersBar.querySelectorAll('[data-log-filter]').forEach(el => {
                if (el.dataset.logFilter !== 'ALL') el.remove();
            });
            const clearBtn = document.getElementById('btn-clear-logs');

            currentAccounts.forEach(acc => {
                const btn = document.createElement('button');
                btn.className = `filter-chip ${activeLogFilter === acc.id ? 'active' : ''}`;
                btn.dataset.logFilter = acc.id;
                btn.textContent = getAccountDisplayName(acc);
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    activeLogFilter = acc.id;
                    updateFilterButtonsUI();
                    renderConsoleLogs();
                });
                if (clearBtn && clearBtn.parentNode === consoleFiltersBar) {
                    consoleFiltersBar.insertBefore(btn, clearBtn);
                } else {
                    consoleFiltersBar.appendChild(btn);
                }
            });
        }

        if (topbarModeBadge && topbarUrlDisplay) {
            if (currentLayoutMode === 'split') {
                topbarModeBadge.textContent = '🌗 SPLIT-SCREEN';
                topbarUrlDisplay.textContent = currentAccounts
                    .filter(a => currentSplitIds.includes(a.id))
                    .map(a => `[${getAccountDisplayName(a)}] ${a.currentUrl}`)
                    .join('  |  ');
            } else {
                topbarModeBadge.textContent = activeAcc ? `🟢 ${getAccountDisplayName(activeAcc).toUpperCase()}` : 'AUCUN COMPTE';
                topbarUrlDisplay.textContent = activeAcc ? activeAcc.currentUrl : '';
            }
        }

        const currentUrlStr = activeAcc?.currentUrl || '';
        document.querySelectorAll('.dock-tab').forEach(tab => {
            const navTarget = tab.dataset.nav;
            tab.classList.toggle('active', currentUrlStr.includes(navTarget));
        });

        document.getElementById('btn-layout-single')?.classList.toggle('active', currentLayoutMode === 'single');
        document.getElementById('btn-layout-split')?.classList.toggle('active', currentLayoutMode === 'split');

        renderAccountsDropdown();
        syncAetherWidgets();
    }

    function renderAccountsDropdown() {
        const listEl = document.getElementById('ndm-accounts-list');
        const countEl = document.getElementById('ndm-accounts-count');
        if (countEl) countEl.textContent = String(currentAccounts.length);
        if (!listEl) return;
        listEl.innerHTML = '';

        currentAccounts.forEach(acc => {
            const isActive = acc.id === currentActiveAccountId;
            const p = typeof acc.packsRemaining === 'number' ? acc.packsRemaining : 0;
            const wb = getAccountBalance(acc);
            const displayName = getAccountDisplayName(acc);

            const row = document.createElement('div');
            row.className = `ndm-item ${isActive ? 'is-active' : ''}`;
            row.innerHTML = `
                <div class="ndm-item-left">
                    <span class="ndm-item-dot" style="background:${isActive ? '#c084fc' : '#645c78'}"></span>
                    <span class="ndm-item-name">${displayName}</span>
                </div>
                <div class="ndm-item-right">
                    <span class="ndm-badge packs">${p}/10</span>
                    <span class="ndm-badge">${wb.toLocaleString('fr-FR')} WB</span>
                </div>
            `;
            row.addEventListener('click', (e) => {
                e.stopPropagation();
                safeSwitchAccount(acc.id);
                const dropdownMenu = document.getElementById('accounts-dropdown-menu');
                if (dropdownMenu) dropdownMenu.style.display = 'none';
                document.getElementById('account-dropdown-wrapper')?.classList.remove('open');
            });
            listEl.appendChild(row);
        });
    }

    // ==================== 3. AJOUT & RENOMMAGE (ALIAS) D'UN COMPTE ====================
    let modalEditingAccountId = null;

    function openAddAccountModal() {
        modalEditingAccountId = null;
        const titleEl = document.getElementById('account-modal-title');
        const descEl = document.getElementById('account-modal-desc');
        const inputEl = document.getElementById('input-new-acc-label');
        const roleWrap = document.getElementById('role-select-wrapper');

        if (titleEl) titleEl.textContent = '➕ Ajouter un compte Wiki-Masters';
        if (descEl) descEl.textContent = 'Une nouvelle session Chromium isolée va s\'ouvrir sur la page de connexion. Votre pseudo sera détecté dès la connexion.';
        if (inputEl) inputEl.value = '';
        if (roleWrap) roleWrap.style.display = 'block';
        if (addModal) addModal.style.display = 'flex';
        syncAnyOverlayVisibility();
        setTimeout(() => inputEl?.focus(), 30);
    }

    function openRenameAccountModal(acc) {
        modalEditingAccountId = acc.id;
        const titleEl = document.getElementById('account-modal-title');
        const descEl = document.getElementById('account-modal-desc');
        const inputEl = document.getElementById('input-new-acc-label');
        const roleWrap = document.getElementById('role-select-wrapper');

        if (titleEl) titleEl.textContent = `✏️ Renommer ${acc.username || acc.label}`;
        if (descEl) descEl.textContent = 'Donnez un alias court ou une note à ce compte (laissez vide pour réutiliser le pseudo officiel).';
        if (inputEl) inputEl.value = customAliases[acc.id] || acc.username || acc.label;
        if (roleWrap) roleWrap.style.display = 'none';
        if (addModal) addModal.style.display = 'flex';
        syncAnyOverlayVisibility();
        setTimeout(() => {
            inputEl?.focus();
            inputEl?.select();
        }, 30);
    }

    function closeAccountModal() {
        if (addModal) addModal.style.display = 'none';
        syncAnyOverlayVisibility();
    }

    document.getElementById('btn-open-add-modal')?.addEventListener('click', openAddAccountModal);
    document.getElementById('btn-cancel-add-acc')?.addEventListener('click', closeAccountModal);
    document.getElementById('btn-confirm-add-acc')?.addEventListener('click', async () => {
        const labelVal = document.getElementById('input-new-acc-label')?.value.trim() || '';
        const roleVal = document.getElementById('input-new-acc-role')?.value || 'main';

        if (modalEditingAccountId) {
            saveCustomAlias(modalEditingAccountId, labelVal);
            closeAccountModal();
        } else {
            closeAccountModal();
            const created = await window.cockpitAPI.addAccount(labelVal, roleVal);
            if (created && labelVal) {
                saveCustomAlias(created.id, labelVal);
            }
        }
    });

    // ==================== 4. COMMAND PALETTE (CTRL + K) & AIDE (?) ====================
    let cmdItems = [];
    let cmdSelectedIdx = 0;

    function buildCommandPaletteItems(query = '') {
        const q = query.trim().toLowerCase();
        const list = [];

        currentAccounts.forEach((acc, idx) => {
            const name = getAccountDisplayName(acc);
            const packs = typeof acc.packsRemaining === 'number' ? `${acc.packsRemaining}/10 packs` : '';
            const wb = `${getAccountBalance(acc)} WB`;
            list.push({
                icon: '👤',
                title: `Basculer sur : ${name}`,
                sub: `${acc.role} • ${packs} • ${wb}`,
                kbd: `Compte #${idx + 1}`,
                keywords: `switch compte ${name} ${acc.username || ''} ${acc.role}`.toLowerCase(),
                action: () => safeSwitchAccount(acc.id)
            });
        });

        list.push(
            {
                icon: '📈',
                title: 'Ouvrir le Trading Desk (Multi-Search Enchères & Deals)',
                sub: 'Vue Multi-Colonnes TweetDeck, Tableau Boursier Dense, Ending Soon & Sniper 1-clic',
                kbd: 'Alt+M',
                keywords: 'trading desk market hub encheres multi search sniper deals bourse',
                action: () => {
                    switchWorkspaceTab('webview');
                    window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'OPEN_MARKET_HUB', {});
                }
            },
            {
                icon: '🌐',
                title: 'Tout Ouvrir Partout (Multi-Comptes Global)',
                sub: 'Ouvre tous les paquets disponibles sur l\'ensemble des comptes connectés',
                kbd: 'Global',
                keywords: 'global bulk open tout ouvrir partout multi comptes',
                action: () => document.getElementById('btn-open-all-packs-global')?.click()
            },
            {
                icon: '🔥',
                title: 'Ouvrir le Mode Tinder (Deck Swipe & Triage Rapide)',
                sub: 'Triez vos cartes une par une avec raccourcis clavier et gestes souris',
                kbd: 'Tinder',
                keywords: 'tinder swipe deck trier cartes',
                action: () => document.getElementById('btn-topbar-tinder')?.click()
            },
            {
                icon: '⚡',
                title: 'Bulk Open : Ouvrir tous les paquets du compte actif',
                sub: 'Lance l\'ouverture automatique avec protection anti-bot Turnstile',
                kbd: 'Action',
                keywords: 'bulk open ouvrir paquets packs',
                action: () => document.getElementById('btn-open-all-packs-active')?.click()
            },
            {
                icon: '🔄',
                title: 'Synchroniser les paquets de tous les comptes (RPC)',
                sub: 'Interroge sync_profile_packs sur chaque session',
                kbd: 'RPC',
                keywords: 'sync rpc packs rafraichir',
                action: () => window.cockpitAPI.syncAllPacks()
            },
            {
                icon: '🌗',
                title: 'Basculer Vue Unique ↔ Split-Screen',
                sub: 'Affiche deux comptes côte à côte',
                kbd: 'Ctrl+B',
                keywords: 'split screen vue double ecran',
                action: () => toggleSplitScreenMode()
            }
        );

        if (!q) return list;
        return list.filter(item =>
            item.title.toLowerCase().includes(q) ||
            item.sub.toLowerCase().includes(q) ||
            item.keywords.includes(q)
        );
    }

    function renderCommandPaletteResults() {
        if (!cmdInput || !cmdResultsList) return;
        cmdItems = buildCommandPaletteItems(cmdInput.value);
        if (cmdSelectedIdx >= cmdItems.length) cmdSelectedIdx = 0;

        if (cmdItems.length === 0) {
            cmdResultsList.innerHTML = `<div style="padding:20px;text-align:center;color:#64748b;">Aucune commande correspondante.</div>`;
            return;
        }

        cmdResultsList.innerHTML = '';
        cmdItems.forEach((item, idx) => {
            const el = document.createElement('div');
            el.className = `cmd-item ${idx === cmdSelectedIdx ? 'is-selected' : ''}`;
            el.innerHTML = `
                <div class="cmd-item-left">
                    <div class="cmd-item-icon">${item.icon}</div>
                    <div>
                        <div class="cmd-item-title">${item.title}</div>
                        <div class="cmd-item-sub">${item.sub}</div>
                    </div>
                </div>
                <kbd>${item.kbd}</kbd>
            `;
            el.addEventListener('click', () => {
                closeCommandPalette();
                item.action();
            });
            cmdResultsList.appendChild(el);
        });
    }

    function openCommandPalette() {
        if (!cmdOverlay) return;
        cmdOverlay.style.display = 'flex';
        syncAnyOverlayVisibility();
        if (cmdInput) cmdInput.value = '';
        cmdSelectedIdx = 0;
        renderCommandPaletteResults();
        setTimeout(() => cmdInput?.focus(), 20);
    }

    function closeCommandPalette() {
        if (!cmdOverlay) return;
        cmdOverlay.style.display = 'none';
        syncAnyOverlayVisibility();
    }

    document.getElementById('btn-open-cmd')?.addEventListener('click', openCommandPalette);
    document.getElementById('btn-help-modal')?.addEventListener('click', () => {
        window.cockpitAPI.syncAllPacks();
    });
    cmdOverlay?.addEventListener('click', (e) => {
        if (e.target === cmdOverlay) closeCommandPalette();
    });

    cmdInput?.addEventListener('input', () => {
        cmdSelectedIdx = 0;
        renderCommandPaletteResults();
    });

    cmdInput?.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (cmdItems.length > 0) {
                cmdSelectedIdx = (cmdSelectedIdx + 1) % cmdItems.length;
                renderCommandPaletteResults();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (cmdItems.length > 0) {
                cmdSelectedIdx = (cmdSelectedIdx - 1 + cmdItems.length) % cmdItems.length;
                renderCommandPaletteResults();
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (cmdItems[cmdSelectedIdx]) {
                const chosen = cmdItems[cmdSelectedIdx];
                closeCommandPalette();
                chosen.action();
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            closeCommandPalette();
        }
    });

    // ==================== 5. RACCOURCIS CLAVIER PRO-GAMER ====================
    function cycleAccount(direction = 1) {
        if (currentAccounts.length < 2) return;
        const idx = currentAccounts.findIndex(a => a.id === currentActiveAccountId);
        const nextIdx = (idx + direction + currentAccounts.length) % currentAccounts.length;
        safeSwitchAccount(currentAccounts[nextIdx].id);
    }

    function toggleSplitScreenMode() {
        if (currentLayoutMode === 'single') {
            if (currentAccounts.length < 2) return;
            switchWorkspaceTab('webview');
            window.cockpitAPI.setLayoutMode('split', currentSplitIds);
        } else {
            window.cockpitAPI.setLayoutMode('single');
        }
    }

    function handleShortcutCommand({ key, control, shift, alt }) {
        if (control && key.toLowerCase() === 'k') {
            if (cmdOverlay && cmdOverlay.style.display === 'none') openCommandPalette();
            else closeCommandPalette();
            return;
        }
        if (control && key.toLowerCase() === 'b') {
            toggleSplitScreenMode();
            return;
        }
        if (control && key === 'Tab') {
            cycleAccount(shift ? -1 : 1);
            return;
        }
        if (alt) {
            if (key.toLowerCase() === 'm') {
                if (currentActiveAccountId) {
                    switchWorkspaceTab('webview');
                    window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'OPEN_MARKET_HUB', {});
                }
                return;
            }
            const navMap = { '1': 'pulls', '2': 'collection', '3': 'market', '4': 'trades' };
            if (navMap[key]) {
                document.querySelector(`[data-hb-action="${navMap[key]}"]`)?.click();
            }
        }
    }

    window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            handleShortcutCommand({ key: 'k', control: true });
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
            e.preventDefault();
            handleShortcutCommand({ key: 'b', control: true });
        } else if (e.ctrlKey && e.key === 'Tab') {
            e.preventDefault();
            handleShortcutCommand({ key: 'Tab', control: true, shift: e.shiftKey });
        } else if (e.altKey && ['1', '2', '3', '4', 'm', 'M'].includes(e.key)) {
            e.preventDefault();
            handleShortcutCommand({ key: e.key, alt: true });
        } else if (e.key === 'Escape') {
            closeCommandPalette();
            closeAccountModal();
            if (hubDrawerOverlay) hubDrawerOverlay.style.display = 'none';
            const dropdownMenu = document.getElementById('accounts-dropdown-menu');
            if (dropdownMenu) dropdownMenu.style.display = 'none';
            document.getElementById('account-dropdown-wrapper')?.classList.remove('open');
            syncAnyOverlayVisibility();
        }
    });

    if (window.cockpitAPI && typeof window.cockpitAPI.onGlobalShortcut === 'function') {
        window.cockpitAPI.onGlobalShortcut(handleShortcutCommand);
    }

    // ==================== 6. FLYOUT DRAWER & CONSOLE UNIFIÉE (AVEC GARDE-FOUS NULL) ====================
    function openHubDrawer() {
        if (hubDrawerOverlay) hubDrawerOverlay.style.display = 'flex';
        syncAnyOverlayVisibility();
    }
    function closeHubDrawer() {
        if (hubDrawerOverlay) hubDrawerOverlay.style.display = 'none';
        syncAnyOverlayVisibility();
    }

    document.getElementById('btn-open-hub-drawer')?.addEventListener('click', openHubDrawer);
    document.getElementById('btn-close-hub-drawer')?.addEventListener('click', closeHubDrawer);
    hubDrawerOverlay?.addEventListener('click', (e) => {
        if (e.target === hubDrawerOverlay) closeHubDrawer();
    });

    document.getElementById('wm-open-triage-studio-btn')?.addEventListener('click', async (e) => {
        if (e) e.preventDefault();
        if (window.cockpitAPI && typeof window.cockpitAPI.openTriageStudio === 'function') {
            await window.cockpitAPI.openTriageStudio();
        }
    });

    document.getElementById('btn-toggle-ingame-hub')?.addEventListener('click', () => {
        if (currentActiveAccountId) {
            window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'TOGGLE_WIKIM_HUB');
        }
    });

    function updateFilterButtonsUI() {
        if (!consoleFiltersBar) return;
        consoleFiltersBar.querySelectorAll('[data-log-filter]').forEach(b => {
            b.classList.toggle('active', b.dataset.logFilter === activeLogFilter);
        });
    }

    function renderConsoleLogs() {
        if (!consoleListEl) return;
        const filtered = activeLogFilter === 'ALL'
            ? allLogs
            : allLogs.filter(l => l.accountId === activeLogFilter);

        if (consoleCountBadge) consoleCountBadge.textContent = String(filtered.length);

        if (allLogs.length > 0 && lastEventPreview) {
            const latest = allLogs[allLogs.length - 1];
            const accObj = currentAccounts.find(a => a.id === latest.accountId);
            const tag = accObj ? getAccountDisplayName(accObj) : (latest.accountLabel || latest.accountId);
            lastEventPreview.textContent = `${latest.timestamp} [${tag}] ${latest.message}`;
        }

        consoleListEl.innerHTML = '';
        const frag = document.createDocumentFragment();

        filtered.slice(-200).forEach(entry => {
            const accObj = currentAccounts.find(a => a.id === entry.accountId);
            const label = accObj ? getAccountDisplayName(accObj) : (entry.accountLabel || entry.accountId);

            const row = document.createElement('div');
            row.className = `log-row level-${entry.level || 'info'}`;
            row.innerHTML = `
                <span class="log-time">${entry.timestamp}</span>
                <span class="log-acc">[${label}]</span>
                <span class="log-msg"></span>
            `;
            row.querySelector('.log-msg').textContent = entry.message;
            frag.appendChild(row);
        });

        consoleListEl.appendChild(frag);
        consoleListEl.scrollTop = consoleListEl.scrollHeight;
    }

    const toggleConsoleCollapse = () => {
        if (!consoleDrawer) return;
        consoleDrawer.classList.toggle('collapsed');
        const isCollapsed = consoleDrawer.classList.contains('collapsed');
        document.getElementById('btn-toggle-console')?.classList.toggle('active', !isCollapsed);
        const colBtn = document.getElementById('btn-collapse-console');
        if (colBtn) colBtn.textContent = isCollapsed ? '▲' : '▼';
        setTimeout(sendViewportBoundsToMain, 180);
    };

    document.getElementById('btn-toggle-console')?.addEventListener('click', toggleConsoleCollapse);
    document.getElementById('btn-collapse-console')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleConsoleCollapse();
    });
    document.getElementById('console-header-bar')?.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        toggleConsoleCollapse();
    });

    consoleFiltersBar?.querySelector('[data-log-filter="ALL"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        activeLogFilter = 'ALL';
        updateFilterButtonsUI();
        renderConsoleLogs();
    });

    document.getElementById('btn-clear-logs')?.addEventListener('click', (e) => {
        e.stopPropagation();
        allLogs = [];
        if (lastEventPreview) lastEventPreview.textContent = 'Console vidée.';
        renderConsoleLogs();
    });

    // ==================== 7. ÉCOUTEURS IPC & BOUTONS D'ACTION ====================
    if (window.cockpitAPI) {
        window.cockpitAPI.onAccountsUpdated((data) => {
            if (!data) return;
            currentLayoutMode = data.layoutMode || 'single';
            currentActiveAccountId = data.activeAccountId;
            currentSplitIds = data.splitAccountIds || [null, null];
            currentAccounts = data.accounts || [];
            renderAccountsUI();
            if (activeWorkspaceTab === 'collection' && nativeInventoryCache) {
                populateCollectionControls(nativeInventoryCache);
            }
        });

        window.cockpitAPI.onLogEntry((entry) => {
            allLogs.push(entry);
            if (allLogs.length > 500) allLogs.shift();
            renderConsoleLogs();
            pushToAetherLiveFeed(entry);
        });
    }

    document.getElementById('btn-layout-single')?.addEventListener('click', () => {
        window.cockpitAPI.setLayoutMode('single');
    });

    document.getElementById('btn-layout-split')?.addEventListener('click', () => {
        if (currentAccounts.length < 2) return;
        window.cockpitAPI.setLayoutMode('split', currentSplitIds);
    });

    const onSplitSelectChange = () => {
        if (!selectSplitLeft || !selectSplitRight) return;
        window.cockpitAPI.setLayoutMode('split', [selectSplitLeft.value, selectSplitRight.value]);
    };
    selectSplitLeft?.addEventListener('change', onSplitSelectChange);
    selectSplitRight?.addEventListener('change', onSplitSelectChange);

    document.getElementById('btn-trigger-smart-trade')?.addEventListener('click', () => {
        const partnerUsername = selectTradePartner?.value;
        if (!partnerUsername || !currentActiveAccountId) return;
        window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'OPEN_SMART_TRADE_WITH_PARTNER', { partnerUsername });
    });

    document.getElementById('btn-open-all-packs-active')?.addEventListener('click', async () => {
        if (!currentActiveAccountId) return;
        const activeAcc = currentAccounts.find(a => a.id === currentActiveAccountId);
        const count = (activeAcc && typeof activeAcc.packsRemaining === 'number' && activeAcc.packsRemaining > 0)
            ? activeAcc.packsRemaining
            : 10;

        switchWorkspaceTab('webview');
        window.cockpitAPI.setModalVisibility(false);
        await window.cockpitAPI.navigateActive('/pulls');
        await window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'START_BULK_OPENER', { count });
    });

    document.getElementById('btn-open-all-packs-global')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-open-all-packs-global');
        if (btn && btn.disabled) return;
        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Ouverture groupée en cours...';
        }
        try {
            await window.cockpitAPI.triggerGlobalBulkOpen();
        } finally {
            setTimeout(() => {
                if (btn) {
                    btn.disabled = false;
                    syncAetherWidgets();
                }
            }, 1500);
        }
    });

    // ==================== 8. SYNCHRONISATION NATIVE AETHER UI & LES STUDIOS ====================
    let nativeInventoryCache = null;
    const selectedCollectionCardIds = new Set();
    const stOfferedCardIds = new Set();
    const stRequestedCardIds = new Set();
    let currentColRarity = 'ALL';

    function syncAetherWidgets() {
        const activeAcc = currentAccounts.find(a => a.id === currentActiveAccountId) || currentAccounts[0];
        const sumPacks = currentAccounts.reduce((acc, a) => acc + (typeof a.packsRemaining === 'number' ? a.packsRemaining : 0), 0);
        const maxPacks = Math.max(10, currentAccounts.length * 10);

        const gpTotalEl = document.getElementById('gp-accounts-total');
        if (gpTotalEl) gpTotalEl.textContent = String(currentAccounts.length);

        if (wtTotalPacksEl) wtTotalPacksEl.textContent = String(sumPacks);
        const denomGlobalEl = wtTotalPacksEl?.nextElementSibling;
        if (denomGlobalEl && denomGlobalEl.classList.contains('hud-num-denom')) {
            denomGlobalEl.textContent = `/ ${maxPacks}`;
        }

        if (wtTotalWbEl && activeAcc) {
            const wb = getAccountBalance(activeAcc);
            wtTotalWbEl.textContent = wb.toLocaleString('fr-FR');
        }
        if (accountsCountEl) accountsCountEl.textContent = String(currentAccounts.length);

        const studioUserEl = document.getElementById('studio-active-username');
        const studioPacksEl = document.getElementById('studio-active-packs');
        const ctaActiveLbl = document.getElementById('cta-open-active-label');
        const globalLinkBtn = document.getElementById('btn-open-all-packs-global');

        if (activeAcc) {
            const pRem = typeof activeAcc.packsRemaining === 'number' ? activeAcc.packsRemaining : 0;
            if (studioUserEl) studioUserEl.textContent = getAccountDisplayName(activeAcc);
            if (studioPacksEl) studioPacksEl.textContent = `${pRem}`;

            const segTrack = document.getElementById('hud-segments-track');
            if (segTrack) {
                segTrack.innerHTML = Array.from({ length: 10 }, (_, i) =>
                    `<span class="seg ${i < pRem ? 'active' : ''}"></span>`
                ).join('');
            }

            if (ctaActiveLbl) {
                const countToOpen = pRem > 0 ? pRem : 1;
                ctaActiveLbl.textContent = `Ouvrir ${countToOpen} paquet${countToOpen > 1 ? 's' : ''} →`;
            }
        }

        if (globalLinkBtn && !globalLinkBtn.disabled) {
            globalLinkBtn.textContent = `Ouvrir sur tous les comptes (${sumPacks})`;
        }

        syncAnyOverlayVisibility();
    }

    function pushToAetherLiveFeed(entry) {
        const feedList = document.getElementById('aether-live-feed-list');
        if (!feedList || !entry || !entry.message) return;

        const accObj = currentAccounts.find(a => a.id === entry.accountId);
        const title = accObj ? getAccountDisplayName(accObj) : (entry.accountLabel || 'Système Aether');

        const item = document.createElement('div');
        item.className = 'hud-feed-item';
        item.innerHTML = `
            <div class="hfi-icon">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h8"/></svg>
            </div>
            <div class="hfi-content">
                <div class="hfi-main">${entry.message}</div>
                <div class="hfi-sub">${title} • ${entry.timestamp || 'à l\'instant'}</div>
            </div>
        `;
        feedList.prepend(item);
        while (feedList.children.length > 5) {
            feedList.lastElementChild.remove();
        }
    }

    let nativeInventoryPromise = null;
    async function ensureNativeInventoryLoaded(force = false) {
        if (!force && nativeInventoryCache) return nativeInventoryCache;
        if (!force && nativeInventoryPromise) return nativeInventoryPromise;
        if (!window.wmTriageAPI || typeof window.wmTriageAPI.loadInventory !== 'function') return null;

        nativeInventoryPromise = (async () => {
            try {
                const res = await window.wmTriageAPI.loadInventory([], force);
                if (res && res.accountsData) {
                    nativeInventoryCache = res;
                }
                return nativeInventoryCache;
            } catch (e) {
                console.error('[Inventory] Erreur chargement inventaire:', e);
                return null;
            } finally {
                nativeInventoryPromise = null;
            }
        })();

        return nativeInventoryPromise;
    }

    async function renderNativeSmartTradesDesk() {
        const data = await ensureNativeInventoryLoaded(false);
        if (!data || !data.accountsData) return;

        const partnerSel = document.getElementById('st-right-partner-select');
        const otherAccs = currentAccounts.filter(a => a.id !== currentActiveAccountId);
        if (partnerSel && partnerSel.options.length === 0) {
            partnerSel.innerHTML = otherAccs.map(a => `<option value="${a.id}">📥 Partenaire : ${getAccountDisplayName(a)}</option>`).join('');
        }

        const leftAccId = currentActiveAccountId || currentAccounts[0]?.id;
        const rightAccId = partnerSel?.value || otherAccs[0]?.id;

        const leftEntry = data.accountsData[leftAccId];
        const rightEntry = data.accountsData[rightAccId];
        const prices = data.prices || {};

        const leftNameEl = document.getElementById('st-left-acc-name');
        if (leftNameEl) leftNameEl.textContent = leftEntry?.account?.username || 'Compte Actif (Offre)';

        const renderSide = (cards = [], containerId, selectedSet, searchInputId) => {
            const box = document.getElementById(containerId);
            if (!box) return 0;
            const q = (document.getElementById(searchInputId)?.value || '').trim().toLowerCase();
            let totalWb = 0;

            cards.forEach(c => {
                if (selectedSet.has(c.userCardId)) {
                    const p = window.WMTriageEngine ? (window.WMTriageEngine.getCachedCardPrice(c, prices) || 5) : 5;
                    totalWb += p;
                }
            });

            const filtered = cards.filter(c => !c.isOrphan && (!q || c.title.toLowerCase().includes(q))).slice(0, 120);
            box.innerHTML = filtered.map(c => {
                const isSel = selectedSet.has(c.userCardId);
                const p = window.WMTriageEngine ? window.WMTriageEngine.getCachedCardPrice(c, prices) : null;
                return `
                    <div class="ndm-item ${isSel ? 'is-active' : ''}" data-st-ucid="${c.userCardId}">
                        <span class="ndm-badge packs">${c.rarity}</span>
                        <span style="flex:1;margin:0 8px;font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${c.title}</span>
                        <span class="ndm-badge">${p !== null ? `${Math.round(p)} WB` : ''}</span>
                    </div>
                `;
            }).join('');

            box.querySelectorAll('[data-st-ucid]').forEach(row => {
                row.addEventListener('click', () => {
                    const id = row.dataset.stUcid;
                    if (selectedSet.has(id)) selectedSet.delete(id);
                    else if (selectedSet.size < 50) selectedSet.add(id);
                    renderNativeSmartTradesDesk();
                });
            });
            return totalWb;
        };

        const leftWb = renderSide(leftEntry?.cards || [], 'st-left-cards-list', stOfferedCardIds, 'st-left-search');
        const rightWb = renderSide(rightEntry?.cards || [], 'st-right-cards-list', stRequestedCardIds, 'st-right-search');

        const leftBadge = document.getElementById('st-left-sel-badge');
        const rightBadge = document.getElementById('st-right-sel-badge');
        const valOff = document.getElementById('st-val-offered');
        const valReq = document.getElementById('st-val-requested');

        if (leftBadge) leftBadge.textContent = `${stOfferedCardIds.size} / 50 cartes`;
        if (rightBadge) rightBadge.textContent = `${stRequestedCardIds.size} / 50 cartes`;
        if (valOff) valOff.textContent = `${Math.round(leftWb)}`;
        if (valReq) valReq.textContent = `${Math.round(rightWb)}`;

        const balStatus = document.getElementById('st-balance-status');
        const deltaWb = Math.round(rightWb - leftWb);
        if (balStatus) {
            if (stOfferedCardIds.size === 0 && stRequestedCardIds.size === 0) {
                balStatus.textContent = '⚖️ Sélectionnez des cartes';
                balStatus.style.color = '#94a3b8';
            } else if (deltaWb === 0) {
                balStatus.textContent = '⚖️ Parfaitement Équilibré (0 WB)';
                balStatus.style.color = '#10b981';
            } else if (deltaWb > 0) {
                balStatus.textContent = `🪙 Vous compensez : +${deltaWb.toLocaleString('fr-FR')} WB`;
                balStatus.style.color = '#fbbf24';
            } else {
                balStatus.textContent = `🪙 Partenaire compense : +${Math.abs(deltaWb).toLocaleString('fr-FR')} WB`;
                balStatus.style.color = '#38bdf8';
            }
        }
    }

    // ==================== STUDIO COLLECTION NATIF NÉON (MULTI-COMPTES SUPABASE) ====================
    const collectionState = {
        accountScope: 'ALL',      // 'ALL' ou accountId spécifique
        rarity: 'ALL',            // 'ALL' | 'L+' | 'L' | 'UR' | 'SR' | 'R' | 'PC' | 'C'
        tag: 'ALL',
        mode: 'all',              // 'all' | 'duplicates' | 'cross_duplicates' | 'single' | 'shiny' | 'untagged'
        sortBy: 'rarity_desc',
        searchQuery: '',
        pageSize: 200,            // 200 cartes par lot par défaut
        currentPage: 1,
        selectMode: false
    };

    const RARITY_WEIGHT = { 'L+': 7, 'L': 6, 'UR': 5, 'SR': 4, 'R': 3, 'PC': 2, 'C': 1 };
    const ACCOUNT_PALETTE = ['#c084fc', '#38bdf8', '#34d399', '#fbbf24', '#f43f5e', '#a855f7', '#06b6d4', '#ec4899', '#6366f1'];

    function getAccountThemeColor(accId, index = 0) {
        const acc = currentAccounts.find(a => a.id === accId);
        if (acc && acc.color) return acc.color;
        return ACCOUNT_PALETTE[index % ACCOUNT_PALETTE.length];
    }

    /**
     * Met à jour le menu déroulant central des comptes (Tous les comptes vs Compte individuel)
     * et la liste des étiquettes Supabase disponibles.
     */
    function populateCollectionControls(inventoryData) {
        const scopeSelect = document.getElementById('col-account-scope-select');
        const tagSelect = document.getElementById('col-tag-filter');
        if (!scopeSelect || !inventoryData || !inventoryData.accountsData) return;

        let totalAllCards = 0;
        const accountOptionsHtml = [];
        const allTagsSet = new Set();

        currentAccounts.forEach((acc, idx) => {
            const entry = inventoryData.accountsData[acc.id];
            const cards = (entry && Array.isArray(entry.cards)) ? entry.cards.filter(c => !c.isOrphan) : [];
            totalAllCards += cards.length;

            cards.forEach(c => {
                (c.tags || []).forEach(t => {
                    const tagName = typeof t === 'string' ? t : t?.name;
                    if (tagName) allTagsSet.add(tagName);
                });
            });

            const name = getAccountDisplayName(acc);
            const isSel = collectionState.accountScope === acc.id ? 'selected' : '';
            accountOptionsHtml.push(
                `<option value="${acc.id}" ${isSel}>● ${name} (${cards.length.toLocaleString('fr-FR')} cartes)</option>`
            );
        });

        scopeSelect.innerHTML = [
            `<option value="ALL" ${collectionState.accountScope === 'ALL' ? 'selected' : ''}>🌐 Tous les comptes (${totalAllCards.toLocaleString('fr-FR')} cartes)</option>`,
            ...accountOptionsHtml
        ].join('');

        if (tagSelect) {
            const prevTag = collectionState.tag;
            const sortedTags = Array.from(allTagsSet).sort((a, b) => a.localeCompare(b, 'fr'));
            tagSelect.innerHTML = [
                `<option value="ALL">🏷️ Toutes les étiquettes (${sortedTags.length})</option>`,
                ...sortedTags.map(t => `<option value="${t}" ${prevTag === t ? 'selected' : ''}>#${t}</option>`)
            ].join('');
        }
    }

    function renderCollectionLoadbar(currentPercent = 15, message = 'Synchronisation Supabase Multi-Comptes...', sub = 'Interrogation des inventaires et des cotes...') {
        const gridEl = document.getElementById('col-cards-grid');
        if (!gridEl) return;
        const pct = Math.min(100, Math.max(5, Math.round(currentPercent)));
        gridEl.innerHTML = `
            <div class="col-loading-container">
                <div class="col-loading-card">
                    <div class="clc-icon-wrap">
                        <svg class="clc-spin-svg" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                            <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
                        </svg>
                        <span class="clc-gem-badge">💎</span>
                    </div>
                    <div class="clc-title">Synchronisation Supabase Multi-Comptes</div>
                    <div class="clc-subtitle" id="col-loadbar-status">${message}</div>
                    
                    <div class="col-loadbar-track">
                        <div class="col-loadbar-fill" id="col-loadbar-fill" style="width: ${pct}%;">
                            <div class="col-loadbar-shimmer"></div>
                        </div>
                    </div>
                    
                    <div class="clc-meta">
                        <span id="col-loadbar-acc-label" class="clc-acc-label">${sub}</span>
                        <span id="col-loadbar-percent" class="clc-pct">${pct}%</span>
                    </div>
                </div>
            </div>
        `;
    }

    function updateCollectionLoadbar(percent, message, sub) {
        const fillEl = document.getElementById('col-loadbar-fill');
        const pctEl = document.getElementById('col-loadbar-percent');
        const statusEl = document.getElementById('col-loadbar-status');
        const accLabelEl = document.getElementById('col-loadbar-acc-label');
        const pct = Math.min(100, Math.max(5, Math.round(percent)));
        if (fillEl) fillEl.style.width = `${pct}%`;
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (statusEl && message) statusEl.textContent = message;
        if (accLabelEl && sub) accLabelEl.textContent = sub;
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    // Cache mémoire persistant des illustrations et descriptions Wikipedia
    const wikiMediaCache = new Map();
    let currentCollectionPageCards = [];
    let proposedBatchItems = [];

    /**
     * Résout en lots de 50 les illustrations et descriptions officielles depuis l'API Wikipedia
     */
    async function fetchWikipediaMediaForCards(cards) {
        if (!cards || cards.length === 0) return;
        const titlesToFetch = [];
        const seen = new Set();
        for (const c of cards) {
            const t = c.title ? c.title.trim() : '';
            if (t && !wikiMediaCache.has(t) && !seen.has(t)) {
                seen.add(t);
                titlesToFetch.push(t);
            }
        }
        if (titlesToFetch.length === 0) return;

        const chunkSize = 50;
        for (let i = 0; i < titlesToFetch.length; i += chunkSize) {
            const chunk = titlesToFetch.slice(i, i + chunkSize);
            try {
                const url = `https://fr.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(chunk.join('|'))}&prop=pageimages|pageterms&pithumbsize=300&format=json&origin=*`;
                const res = await fetch(url);
                if (!res.ok) continue;
                const data = await res.json();
                const pages = data?.query?.pages || {};

                for (const p of Object.values(pages)) {
                    if (!p || !p.title) continue;
                    const thumb = p.thumbnail?.source || null;
                    const desc = p.terms?.description?.[0] || '';
                    wikiMediaCache.set(p.title, { thumbnail: thumb, description: desc });

                    // Mise à jour visuelle instantanée des cartes sur la page
                    const escapedTitle = CSS.escape(p.title);
                    const cardEls = document.querySelectorAll(`.neon-card[data-card-title="${escapedTitle}"]`);
                    cardEls.forEach(cardEl => {
                        if (thumb) {
                            const mediaWrap = cardEl.querySelector('.nc-media-wrap');
                            if (mediaWrap) {
                                let imgEl = mediaWrap.querySelector('.nc-image');
                                const fallbackLogo = mediaWrap.querySelector('.nc-fallback-logo');
                                if (!imgEl) {
                                    imgEl = document.createElement('img');
                                    imgEl.className = 'nc-image';
                                    imgEl.alt = p.title;
                                    imgEl.loading = 'lazy';
                                    imgEl.onerror = () => {
                                        imgEl.style.display = 'none';
                                        if (fallbackLogo) fallbackLogo.style.display = 'flex';
                                    };
                                    mediaWrap.insertBefore(imgEl, fallbackLogo);
                                }
                                imgEl.src = thumb;
                                imgEl.style.display = 'block';
                                if (fallbackLogo) fallbackLogo.style.display = 'none';
                            }
                        }
                        if (desc) {
                            let descEl = cardEl.querySelector('.nc-desc');
                            if (!descEl) {
                                const titleEl = cardEl.querySelector('.nc-title');
                                if (titleEl && titleEl.parentElement) {
                                    descEl = document.createElement('div');
                                    descEl.className = 'nc-desc';
                                    titleEl.parentElement.appendChild(descEl);
                                }
                            }
                            if (descEl && !descEl.textContent.trim()) {
                                descEl.textContent = desc;
                                descEl.title = desc;
                            }
                        }
                    });
                }
            } catch (err) {
                console.warn('[WikiMedia] Erreur chargement vignettes Wikipedia:', err);
            }
        }
    }

    function renderNeonCardHtml(c, { top, left, width, height, meta }) {
        const ucid = c.userCardId || c.id;
        const isSel = selectedCollectionCardIds.has(ucid);
        const prices = meta?.prices || {};
        const titleCountMap = meta?.titleCountMap || new Map();
        const accountScope = meta?.accountScope || 'ALL';

        const p = window.WMTriageEngine ? window.WMTriageEngine.getCachedCardPrice(c, prices) : null;
        const priceStr = p !== null && p !== undefined ? `${Math.round(p)}` : '—';
        const rarity = c.rarity || 'C';
        const safeRarity = String(rarity).replace('+', '-plus');

        const cachedMedia = wikiMediaCache.get(c.title);
        const imgUrl = c.image_url || c.imageUrl || cachedMedia?.thumbnail || null;
        const desc = c.category || c.summary || c.description || cachedMedia?.description || '';

        const atkNum = (c.atk !== undefined && c.atk !== null)
            ? Number(c.atk)
            : ((c.attack !== undefined && c.attack !== null) ? Number(c.attack) : null);
        const defNum = (c.def !== undefined && c.def !== null)
            ? Number(c.def)
            : ((c.defense !== undefined && c.defense !== null) ? Number(c.defense) : null);
        const atkVal = atkNum !== null ? atkNum.toLocaleString('fr-FR') : '—';
        const defVal = defNum !== null ? defNum.toLocaleString('fr-FR') : '—';

        const mediaHtml = imgUrl
            ? `<img class="nc-image" src="${imgUrl}" loading="lazy" alt="${escapeHtml(c.title)}" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='flex';" /><div class="nc-fallback-logo" style="display:none;">WM</div>`
            : `<div class="nc-fallback-logo">WM</div>`;

        const ownerBadgeHtml = accountScope === 'ALL'
            ? `<span class="nc-owner-badge" title="Propriétaire : ${c._accountName}">
                 <span class="nc-owner-dot" style="background:${c._accountColor || '#a855f7'};"></span>
                 ${c._accountName}
               </span>`
            : '';

        const cardCount = titleCountMap.get(c.title) || 1;
        const qtyBadgeHtml = cardCount > 1
            ? `<span class="nc-qty-badge" title="${cardCount} exemplaires au total">x${cardCount}</span>`
            : '';

        const tagsHtml = (c.tags && c.tags.length > 0)
            ? `<div class="nc-tags-row">
                 ${c.tags.slice(0, 3).map(t => {
                     const n = typeof t === 'string' ? t : t?.name;
                     return `<span class="nc-tag-chip">#${escapeHtml(n)}</span>`;
                 }).join('')}
               </div>`
            : '';

        const styleStr = `position:absolute;top:${top}px;left:${left}px;width:${width}px;height:${height}px;contain:layout size;`;

        return `
            <div class="neon-card rarity-${rarity} rarity-${safeRarity} ${isSel ? 'is-selected' : ''}" style="${styleStr}" data-col-ucid="${ucid}" data-card-title="${escapeHtml(c.title)}">
                <div class="nc-media-wrap">
                    ${mediaHtml}
                    <div class="nc-top-badges">
                        <span class="nc-rarity-badge">${rarity}</span>
                        ${ownerBadgeHtml}
                        ${qtyBadgeHtml}
                    </div>
                </div>
                <div class="nc-body">
                    <div>
                        <div class="nc-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
                        ${desc ? `<div class="nc-desc" title="${escapeHtml(desc)}">${escapeHtml(desc)}</div>` : ''}
                    </div>
                    ${tagsHtml}
                    <div class="nc-footer">
                        <span class="nc-stat-atk" title="Attaque">⚔️ ${atkVal}</span>
                        <span class="nc-stat-def" title="Défense">🛡️ ${defVal}</span>
                        <span class="nc-stat-wb" title="Cote Marché Estimée">🪙 ${priceStr} WB</span>
                    </div>
                </div>
            </div>
        `;
    }

    class VirtualCardGrid {
        constructor(gridEl, options = {}) {
            this.gridEl = gridEl;
            this.options = {
                cardMinWidth: options.cardMinWidth || 180,
                cardHeight: options.cardHeight || 286,
                gap: options.gap || 14,
                overscanRows: options.overscanRows || 2,
                ...options
            };
            this.items = [];
            this.meta = {};
            this.cols = 1;
            this.colWidth = 180;
            this.totalRows = 0;
            this.totalHeight = 0;
            this.renderedRange = { start: -1, end: -1 };
            this.rafId = null;

            this._setupContainer();
            this._bindEvents();
        }

        _setupContainer() {
            this.gridEl.innerHTML = '';
            this.spacerEl = document.createElement('div');
            this.spacerEl.className = 'virtual-grid-spacer';
            this.gridEl.appendChild(this.spacerEl);

            this.itemsEl = document.createElement('div');
            this.itemsEl.className = 'virtual-grid-items';
            this.gridEl.appendChild(this.itemsEl);
        }

        _bindEvents() {
            this._onScroll = () => {
                if (this.rafId) return;
                this.rafId = requestAnimationFrame(() => {
                    this.rafId = null;
                    this.renderVisible();
                });
            };
            this.gridEl.addEventListener('scroll', this._onScroll, { passive: true });

            if (typeof ResizeObserver !== 'undefined') {
                this._resizeObserver = new ResizeObserver(() => {
                    if (this.items.length > 0) {
                        this.computeLayout();
                        this.renderVisible(true);
                    }
                });
                this._resizeObserver.observe(this.gridEl);
            }

            this.itemsEl.addEventListener('click', (e) => {
                const cardEl = e.target.closest('[data-col-ucid]');
                if (!cardEl) return;
                const ucid = cardEl.dataset.colUcid;
                if (!ucid) return;
                if (selectedCollectionCardIds.has(ucid)) {
                    selectedCollectionCardIds.delete(ucid);
                    cardEl.classList.remove('is-selected');
                } else {
                    selectedCollectionCardIds.add(ucid);
                    cardEl.classList.add('is-selected');
                }
                updateCollectionSelectionUI();
            });
        }

        setData(items, meta = {}) {
            this.items = items || [];
            this.meta = meta || {};
            this.renderedRange = { start: -1, end: -1 };
            this.computeLayout();
            this.renderVisible(true);
        }

        computeLayout() {
            const paddingLeft = 6;
            const paddingRight = 6;
            const availableWidth = Math.max(180, (this.gridEl.clientWidth || 800) - paddingLeft - paddingRight);
            const { cardMinWidth, cardHeight, gap } = this.options;

            this.cols = Math.max(1, Math.floor((availableWidth + gap) / (cardMinWidth + gap)));
            this.colWidth = Math.floor((availableWidth - (this.cols - 1) * gap) / this.cols);
            this.totalRows = Math.ceil(this.items.length / this.cols);
            const rowStep = cardHeight + gap;
            this.totalHeight = this.totalRows > 0 ? (this.totalRows * rowStep - gap + 18) : 0;

            if (this.spacerEl) {
                this.spacerEl.style.height = `${this.totalHeight}px`;
            }
        }

        renderVisible(force = false) {
            if (!this.items || this.items.length === 0) {
                this.itemsEl.innerHTML = '';
                if (this.spacerEl) this.spacerEl.style.height = '0px';
                return;
            }

            const scrollTop = this.gridEl.scrollTop || 0;
            const viewportHeight = this.gridEl.clientHeight || 600;
            const { cardHeight, gap, overscanRows } = this.options;
            const rowStep = cardHeight + gap;
            const paddingTop = 6;
            const paddingLeft = 6;

            const startRow = Math.max(0, Math.floor((scrollTop - paddingTop) / rowStep) - overscanRows);
            const endRow = Math.min(this.totalRows - 1, Math.ceil((scrollTop + viewportHeight - paddingTop) / rowStep) + overscanRows);

            const startIndex = Math.max(0, startRow * this.cols);
            const endIndex = Math.min(this.items.length - 1, (endRow + 1) * this.cols - 1);

            if (!force && this.renderedRange.start === startIndex && this.renderedRange.end === endIndex) {
                return;
            }

            this.renderedRange = { start: startIndex, end: endIndex };

            const visibleCards = [];
            let html = '';

            for (let i = startIndex; i <= endIndex; i++) {
                const card = this.items[i];
                if (!card) continue;
                visibleCards.push(card);

                const row = Math.floor(i / this.cols);
                const col = i % this.cols;
                const top = paddingTop + row * rowStep;
                const left = paddingLeft + col * (this.colWidth + gap);

                html += renderNeonCardHtml(card, {
                    top,
                    left,
                    width: this.colWidth,
                    height: cardHeight,
                    meta: this.meta
                });
            }

            this.itemsEl.innerHTML = html;

            fetchWikipediaMediaForCards(visibleCards);
        }

        refreshSelection() {
            if (!this.itemsEl) return;
            this.itemsEl.querySelectorAll('[data-col-ucid]').forEach(cardEl => {
                const ucid = cardEl.dataset.colUcid;
                const isSel = selectedCollectionCardIds.has(ucid);
                cardEl.classList.toggle('is-selected', isSel);
            });
        }

        destroy() {
            if (this._onScroll) {
                this.gridEl.removeEventListener('scroll', this._onScroll);
            }
            if (this._resizeObserver) {
                this._resizeObserver.disconnect();
            }
        }
    }

    let collectionVirtualGrid = null;

    let isRenderingCollection = false;
    /**
     * Agrège, filtre, trie et affiche les cartes en grille Néon par lot (200 par défaut).
     */
    async function renderNeonCollection(forceReload = false) {
        if (isRenderingCollection && !forceReload) return;
        isRenderingCollection = true;
        try {
            await _doRenderNeonCollection(forceReload);
        } finally {
            isRenderingCollection = false;
        }
    }

    async function _doRenderNeonCollection(forceReload = false) {
        const gridEl = document.getElementById('col-cards-grid');
        const subEl = document.getElementById('col-studio-subtitle');
        const wbDisplay = document.getElementById('col-total-wb-display');
        const pageIndicator = document.getElementById('col-page-indicator');
        const prevBtn = document.getElementById('btn-col-prev-page');
        const nextBtn = document.getElementById('btn-col-next-page');
        if (!gridEl) return;

        let stopProgress = null;
        let fakeTimer = null;
        const isInitialOrForce = forceReload || !nativeInventoryCache;

        if (isInitialOrForce) {
            renderCollectionLoadbar(15, 'Connexion aux bases Supabase...', 'Initialisation des sessions multi-comptes...');
            if (subEl) subEl.textContent = 'Synchronisation Supabase en cours...';

            if (window.wmTriageAPI && typeof window.wmTriageAPI.onLoadProgress === 'function') {
                stopProgress = window.wmTriageAPI.onLoadProgress((prog) => {
                    if (!prog) return;
                    const pct = prog.percent || 20;
                    const msg = prog.message || 'Chargement des cartes...';
                    const sub = prog.accountUsername
                        ? `Compte : ${prog.accountUsername} (${(prog.cardsLoaded || 0).toLocaleString('fr-FR')} cartes)`
                        : `Synchronisation multi-comptes (${(prog.cardsLoaded || 0).toLocaleString('fr-FR')} cartes)...`;
                    updateCollectionLoadbar(pct, msg, sub);
                    if (subEl) subEl.textContent = msg;
                });
            }

            let curPct = 15;
            fakeTimer = setInterval(() => {
                if (curPct < 85) {
                    curPct += Math.random() * 8 + 4;
                    updateCollectionLoadbar(curPct, 'Récupération des lots de cartes Supabase...', 'Interrogation des tables user_cards & marketplace...');
                }
            }, 200);
        }

        const data = await ensureNativeInventoryLoaded(forceReload);

        if (fakeTimer) clearInterval(fakeTimer);
        if (stopProgress) stopProgress();

        if (isInitialOrForce && data && data.accountsData) {
            updateCollectionLoadbar(100, '✓ Synchronisation terminée avec succès !', 'Génération des 200 cartes...');
            await new Promise(r => setTimeout(r, 160));
        }

        if (!data || !data.accountsData) {
            gridEl.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:50px 20px;color:#94a3b8;font-size:13px;">Aucun inventaire chargé. Cliquez sur "Sync Supabase" pour synchroniser.</div>`;
            return;
        }

        populateCollectionControls(data);

        // 1. Agréger les cartes selon le périmètre (Tous les comptes vs Compte individuel)
        let allCards = [];
        const prices = data.prices || {};

        // Pour calculer cross_duplicates (titres présents sur au moins 2 comptes distincts)
        const titleToAccountsMap = new Map();
        currentAccounts.forEach(acc => {
            const entry = data.accountsData[acc.id];
            const cards = (entry && Array.isArray(entry.cards)) ? entry.cards.filter(c => !c.isOrphan) : [];
            const titlesInAcc = new Set();
            cards.forEach(c => {
                if (c && c.title) titlesInAcc.add(c.title);
            });
            titlesInAcc.forEach(t => {
                const set = titleToAccountsMap.get(t) || new Set();
                set.add(acc.id);
                titleToAccountsMap.set(t, set);
            });
        });

        // Calculer les doublons au sein du périmètre
        const titleCountMap = new Map();

        currentAccounts.forEach((acc, idx) => {
            if (collectionState.accountScope !== 'ALL' && collectionState.accountScope !== acc.id) return;
            const entry = data.accountsData[acc.id];
            const cards = (entry && Array.isArray(entry.cards)) ? entry.cards.filter(c => !c.isOrphan) : [];
            const accName = getAccountDisplayName(acc);
            const accColor = getAccountThemeColor(acc.id, idx);

            cards.forEach(c => {
                const clone = {
                    ...c,
                    _accountId: acc.id,
                    _accountName: accName,
                    _accountColor: accColor
                };
                if (clone.title) {
                    titleCountMap.set(clone.title, (titleCountMap.get(clone.title) || 0) + 1);
                }
                allCards.push(clone);
            });
        });

        // 2. Mettre à jour le solde WB consolidé ou individuel
        if (wbDisplay) {
            if (collectionState.accountScope === 'ALL') {
                const totalWb = currentAccounts.reduce((sum, acc) => sum + getAccountBalance(acc), 0);
                wbDisplay.textContent = `${totalWb.toLocaleString('fr-FR')} WB`;
            } else {
                const selAcc = currentAccounts.find(a => a.id === collectionState.accountScope);
                const wb = selAcc ? getAccountBalance(selAcc) : 0;
                wbDisplay.textContent = `${wb.toLocaleString('fr-FR')} WB`;
            }
        }

        // 3. Filtrage
        const q = (collectionState.searchQuery || '').trim().toLowerCase();
        const filtered = allCards.filter(c => {
            // Filtre Rareté
            if (collectionState.rarity !== 'ALL' && c.rarity !== collectionState.rarity) return false;

            // Filtre Tag
            if (collectionState.tag !== 'ALL') {
                const hasTag = (c.tags || []).some(t => {
                    const n = typeof t === 'string' ? t : t?.name;
                    return n === collectionState.tag;
                });
                if (!hasTag) return false;
            }

            // Filtre Mode
            if (collectionState.mode === 'duplicates') {
                if ((titleCountMap.get(c.title) || 0) <= 1 && (c.count || 1) <= 1) return false;
            } else if (collectionState.mode === 'cross_duplicates') {
                const accSet = titleToAccountsMap.get(c.title);
                if (!accSet || accSet.size <= 1) return false;
            } else if (collectionState.mode === 'single') {
                if ((titleCountMap.get(c.title) || 0) > 1 || (c.count || 1) > 1) return false;
            } else if (collectionState.mode === 'shiny') {
                if (!c.is_shiny && !c.shiny) return false;
            } else if (collectionState.mode === 'untagged') {
                if (c.tags && c.tags.length > 0) return false;
            }

            // Filtre Recherche
            if (q) {
                const titleMatch = (c.title || '').toLowerCase().includes(q);
                const descMatch = (c.category || c.summary || c.description || '').toLowerCase().includes(q);
                const tagMatch = (c.tags || []).some(t => {
                    const n = typeof t === 'string' ? t : t?.name;
                    return n && n.toLowerCase().includes(q);
                });
                if (!titleMatch && !descMatch && !tagMatch) return false;
            }

            return true;
        });

        // 4. Tri
        filtered.sort((a, b) => {
            const ra = RARITY_WEIGHT[a.rarity] || 0;
            const rb = RARITY_WEIGHT[b.rarity] || 0;
            const atkA = a.atk ?? a.attack ?? 0;
            const atkB = b.atk ?? b.attack ?? 0;
            const defA = a.def ?? a.defense ?? 0;
            const defB = b.def ?? b.defense ?? 0;
            const pa = atkA + defA;
            const pb = atkB + defB;

            if (collectionState.sortBy === 'rarity_desc') {
                if (rb !== ra) return rb - ra;
                return pb - pa;
            } else if (collectionState.sortBy === 'rarity_asc') {
                if (ra !== rb) return ra - rb;
                return pa - pb;
            } else if (collectionState.sortBy === 'atk_desc') {
                return atkB - atkA;
            } else if (collectionState.sortBy === 'def_desc') {
                return defB - defA;
            } else if (collectionState.sortBy === 'power_desc') {
                return pb - pa;
            } else if (collectionState.sortBy === 'price_desc') {
                const prA = window.WMTriageEngine ? (window.WMTriageEngine.getCachedCardPrice(a, prices) || 0) : 0;
                const prB = window.WMTriageEngine ? (window.WMTriageEngine.getCachedCardPrice(b, prices) || 0) : 0;
                return prB - prA;
            } else if (collectionState.sortBy === 'qty_desc') {
                return (titleCountMap.get(b.title) || 1) - (titleCountMap.get(a.title) || 1);
            } else if (collectionState.sortBy === 'title_asc') {
                return (a.title || '').localeCompare(b.title || '', 'fr');
            } else if (collectionState.sortBy === 'recent_desc') {
                return (b.userCardId || b.id || 0) - (a.userCardId || a.id || 0);
            }
            return 0;
        });

        // 5. Pagination
        const pageSize = collectionState.pageSize || 200;
        const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
        if (collectionState.currentPage > totalPages) collectionState.currentPage = totalPages;
        if (collectionState.currentPage < 1) collectionState.currentPage = 1;

        if (pageIndicator) {
            pageIndicator.textContent = `Page ${collectionState.currentPage} / ${totalPages} (${filtered.length.toLocaleString('fr-FR')} cartes)`;
        }
        if (prevBtn) prevBtn.disabled = collectionState.currentPage <= 1;
        if (nextBtn) nextBtn.disabled = collectionState.currentPage >= totalPages;

        if (subEl) {
            const scopeLabel = collectionState.accountScope === 'ALL'
                ? '🌐 Tous les comptes'
                : `● ${getAccountDisplayName(currentAccounts.find(a => a.id === collectionState.accountScope))}`;
            subEl.textContent = `${scopeLabel} — ${filtered.length.toLocaleString('fr-FR')} / ${allCards.length.toLocaleString('fr-FR')} cartes affichées`;
        }

        // Découper le lot de la page courante
        const startIndex = (collectionState.currentPage - 1) * pageSize;
        const pageCards = filtered.slice(startIndex, startIndex + pageSize);
        currentCollectionPageCards = pageCards;

        if (pageCards.length === 0) {
            if (collectionVirtualGrid) {
                collectionVirtualGrid.setData([]);
            }
            gridEl.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:#94a3b8;font-size:14px;">Aucune carte ne correspond aux critères de filtre.</div>`;
            return;
        }

        // 6. Rendu ultra-performant via Grille Virtualisée (VirtualCardGrid 60 FPS)
        if (!collectionVirtualGrid || collectionVirtualGrid.gridEl !== gridEl || !gridEl.contains(collectionVirtualGrid.itemsEl)) {
            collectionVirtualGrid = new VirtualCardGrid(gridEl);
        }

        collectionVirtualGrid.setData(pageCards, {
            prices,
            titleCountMap,
            accountScope: collectionState.accountScope
        });
    }

    function updateCollectionSelectionUI() {
        const selCountEl = document.getElementById('col-selected-count');
        const bulkBar = document.getElementById('col-bulk-action-bar');
        const count = selectedCollectionCardIds.size;
        if (selCountEl) selCountEl.textContent = `${count} carte(s) sélectionnée(s)`;
        if (bulkBar && collectionState.selectMode) {
            bulkBar.style.display = 'flex';
        }
    }

    // --- ÉCOUTEURS INTERACTIFS DU STUDIO COLLECTION ---
    document.getElementById('col-account-scope-select')?.addEventListener('change', (e) => {
        collectionState.accountScope = e.target.value;
        collectionState.currentPage = 1;
        renderNeonCollection(false);
    });

    document.getElementById('col-tag-filter')?.addEventListener('change', (e) => {
        collectionState.tag = e.target.value;
        collectionState.currentPage = 1;
        renderNeonCollection(false);
    });

    document.getElementById('col-filter-mode')?.addEventListener('change', (e) => {
        collectionState.mode = e.target.value;
        collectionState.currentPage = 1;
        renderNeonCollection(false);
    });

    document.getElementById('col-sort-by')?.addEventListener('change', (e) => {
        collectionState.sortBy = e.target.value;
        renderNeonCollection(false);
    });

    let colSearchTimer = null;
    const colSearchInput = document.getElementById('col-search-input');
    const colClearSearchBtn = document.getElementById('btn-col-clear-search');

    colSearchInput?.addEventListener('input', (e) => {
        const val = e.target.value.trim();
        if (colClearSearchBtn) colClearSearchBtn.style.display = val ? 'inline-flex' : 'none';
        clearTimeout(colSearchTimer);
        colSearchTimer = setTimeout(() => {
            collectionState.searchQuery = val.toLowerCase();
            collectionState.currentPage = 1;
            renderNeonCollection(false);
        }, 150);
    });

    colClearSearchBtn?.addEventListener('click', () => {
        if (colSearchInput) colSearchInput.value = '';
        colClearSearchBtn.style.display = 'none';
        collectionState.searchQuery = '';
        collectionState.currentPage = 1;
        renderNeonCollection(false);
    });

    document.querySelectorAll('#col-rarity-filters .r-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            document.querySelectorAll('#col-rarity-filters .r-pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            collectionState.rarity = pill.dataset.r || 'ALL';
            collectionState.currentPage = 1;
            renderNeonCollection(false);
        });
    });

    document.querySelectorAll('.col-batch-size-group .batch-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.col-batch-size-group .batch-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const size = parseInt(btn.dataset.batch, 10);
            if (!isNaN(size) && size > 0) {
                collectionState.pageSize = size;
                collectionState.currentPage = 1;
                renderNeonCollection(false);
            }
        });
    });

    document.getElementById('btn-col-prev-page')?.addEventListener('click', () => {
        if (collectionState.currentPage > 1) {
            collectionState.currentPage--;
            renderNeonCollection(false);
            document.getElementById('col-cards-grid')?.scrollTo({ top: 0, behavior: 'smooth' });
        }
    });

    document.getElementById('btn-col-next-page')?.addEventListener('click', () => {
        collectionState.currentPage++;
        renderNeonCollection(false);
        document.getElementById('col-cards-grid')?.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('btn-col-sync-supabase')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-col-sync-supabase');
        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Synchronisation...';
        }
        try {
            await renderNeonCollection(true);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '🔄 Sync Supabase';
            }
        }
    });

    document.getElementById('btn-col-toggle-select-mode')?.addEventListener('click', () => {
        collectionState.selectMode = !collectionState.selectMode;
        const bulkBar = document.getElementById('col-bulk-action-bar');
        const selBtn = document.getElementById('btn-col-toggle-select-mode');
        if (bulkBar) bulkBar.style.display = collectionState.selectMode ? 'flex' : 'none';
        if (selBtn) selBtn.classList.toggle('active', collectionState.selectMode);
    });

    document.getElementById('btn-col-select-page')?.addEventListener('click', () => {
        (currentCollectionPageCards || []).forEach(c => {
            const ucid = c.userCardId || c.id;
            if (ucid) selectedCollectionCardIds.add(ucid);
        });
        if (collectionVirtualGrid) {
            collectionVirtualGrid.refreshSelection();
        }
        updateCollectionSelectionUI();
    });

    document.getElementById('btn-col-clear-sel')?.addEventListener('click', () => {
        selectedCollectionCardIds.clear();
        if (collectionVirtualGrid) {
            collectionVirtualGrid.refreshSelection();
        }
        updateCollectionSelectionUI();
    });

    // ==================== AUTO-TAG BATCH & MODALE DE REVUE DÉTAILLÉE ====================
    async function openAutoTagBatchReviewModal() {
        const cards = currentCollectionPageCards || [];
        if (cards.length === 0) {
            alert("Aucune carte affichée sur la page actuelle.");
            return;
        }

        // Récupérer la configuration courante des tags
        let config = tagsStudioState.config;
        if (!config || !Array.isArray(config.metaTags) || config.metaTags.length === 0) {
            try {
                const init = await window.wmTriageAPI.getInitState();
                config = init?.config || { metaTags: [] };
                tagsStudioState.config = config;
                tagsStudioState.accounts = init?.accounts || currentAccounts || [];
                tagsStudioState.accountsData = init?.accountsData || {};
            } catch (e) {
                console.error('[AutoTag] Erreur récupération config:', e);
                alert("Impossible de charger la configuration des tags.");
                return;
            }
        }

        if (!config.metaTags || config.metaTags.length === 0) {
            alert("Aucun groupe de tags ou règle configurée. Rendez-vous dans l'onglet 'Tags' pour créer vos règles de détection.");
            return;
        }

        // Évaluer chaque carte du lot de 200 vis-à-vis des règles de l'arbre
        const hierarchyMap = window.WMTriageEngine ? window.WMTriageEngine.buildMetaHierarchyMap(config.metaTags) : new Map();
        const sortedNodes = Array.from(hierarchyMap.values()).sort((a, b) => {
            const pDiff = (Number(b.priority) || 10) - (Number(a.priority) || 10);
            if (pDiff !== 0) return pDiff;
            const depthA = window.WMTriageEngine ? window.WMTriageEngine.getNodeAncestryChain(a.id, hierarchyMap).length : 1;
            const depthB = window.WMTriageEngine ? window.WMTriageEngine.getNodeAncestryChain(b.id, hierarchyMap).length : 1;
            return depthB - depthA;
        });

        proposedBatchItems = [];
        for (const card of cards) {
            if (card.isOrphan) continue;

            // Protection étoile gardée
            const hasGarde = (card.tags || []).some(t => {
                const n = String(t.name || t || '').trim().toLowerCase();
                return n.includes('⭐') || n.includes('garde');
            });
            if (hasGarde) continue;

            for (const node of sortedNodes) {
                const matchReason = window.WMTriageEngine
                    ? window.WMTriageEngine.doesCardMatchMetaNode(card, node)
                    : null;
                if (!matchReason) continue;

                // Déterminer le tag cible pour ce compte
                let targetTagName = node.name;
                const bound = node.accountTagBindings?.[card.accountId];
                if (Array.isArray(bound) && bound.length > 0 && bound[0]) {
                    targetTagName = bound[0];
                }
                const targetColor = node.color || '#a855f7';

                // Vérifier si la carte possède déjà ce tag
                const alreadyHas = (card.tags || []).some(t => {
                    const n = String(t.name || t || '').trim().toLowerCase();
                    return n === targetTagName.toLowerCase();
                });

                if (!alreadyHas) {
                    proposedBatchItems.push({
                        card,
                        node,
                        targetTagName,
                        targetColor,
                        reason: matchReason,
                        checked: true
                    });
                    break; // 1 tag prioritaire par carte
                }
            }
        }

        if (proposedBatchItems.length === 0) {
            alert("ℹ️ Aucune nouvelle règle applicable sur ce lot. Toutes les cartes possèdent déjà leurs tags ou aucun mot-clé ne correspond.");
            return;
        }

        renderAutoTagDiffTable();
        const modal = document.getElementById('col-autotag-modal');
        if (modal) modal.style.display = 'flex';
    }

    function renderAutoTagDiffTable(searchQuery = '') {
        const tbody = document.getElementById('autotag-diff-tbody');
        const badge = document.getElementById('autotag-modal-badge');
        const confirmCount = document.getElementById('autotag-confirm-count');
        if (!tbody) return;

        const filtered = searchQuery
            ? proposedBatchItems.filter(item => {
                const q = searchQuery.toLowerCase();
                return (item.card.title || '').toLowerCase().includes(q)
                    || item.targetTagName.toLowerCase().includes(q)
                    || item.reason.toLowerCase().includes(q)
                    || (item.card._accountName || '').toLowerCase().includes(q);
            })
            : proposedBatchItems;

        const activeCount = proposedBatchItems.filter(p => p.checked).length;
        if (badge) badge.textContent = `${proposedBatchItems.length} suggestion(s)`;
        if (confirmCount) confirmCount.textContent = `${activeCount}`;

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:30px;color:#94a3b8;">Aucune suggestion trouvée pour "${escapeHtml(searchQuery)}".</td></tr>`;
            return;
        }

        tbody.innerHTML = filtered.map((item, idx) => {
            const c = item.card;
            const rarity = c.rarity || 'C';
            const cachedMedia = wikiMediaCache.get(c.title);
            const imgUrl = c.image_url || c.imageUrl || cachedMedia?.thumbnail || null;
            const mediaHtml = imgUrl
                ? `<img class="autotag-card-thumb" src="${imgUrl}" alt="${escapeHtml(c.title)}" onerror="this.style.display='none';" />`
                : `<div class="autotag-card-thumb" style="display:flex;align-items:center;justify-content:center;font-weight:800;font-size:10px;color:#c084fc;">WM</div>`;

            const curTags = (c.tags && c.tags.length > 0)
                ? c.tags.map(t => {
                    const n = typeof t === 'string' ? t : t?.name;
                    return `<span class="nc-tag-chip" style="opacity:0.75;">#${escapeHtml(n)}</span>`;
                }).join(' ')
                : `<span style="color:#64748b;font-size:11px;">Aucun</span>`;

            return `
                <tr data-prop-idx="${idx}">
                    <td style="text-align:center;">
                        <input type="checkbox" class="autotag-item-checkbox" data-prop-idx="${idx}" ${item.checked ? 'checked' : ''}>
                    </td>
                    <td>
                        <div class="autotag-card-cell">
                            ${mediaHtml}
                            <div>
                                <div style="font-weight:700;color:#fff;">${escapeHtml(c.title)}</div>
                                <span class="nc-rarity-badge" style="display:inline-block;padding:0 5px;height:18px;font-size:10px;">${rarity}</span>
                            </div>
                        </div>
                    </td>
                    <td>
                        <span class="nc-owner-badge" style="background:rgba(255,255,255,0.05);">
                            <span class="nc-owner-dot" style="background:${c._accountColor || '#a855f7'};"></span>
                            ${escapeHtml(c._accountName || c.account_username || 'Compte')}
                        </span>
                    </td>
                    <td>${curTags}</td>
                    <td>
                        <span class="tags-crit-chip" style="background:${item.targetColor}25;border-color:${item.targetColor};color:#fff;font-weight:700;">
                            + #${escapeHtml(item.targetTagName)}
                        </span>
                    </td>
                    <td>
                        <span style="font-size:11px;color:#94a3b8;">${escapeHtml(item.reason)}</span>
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.autotag-item-checkbox').forEach(cb => {
            cb.addEventListener('change', () => {
                const pIdx = parseInt(cb.dataset.propIdx, 10);
                if (filtered[pIdx]) {
                    filtered[pIdx].checked = cb.checked;
                }
                const newActiveCount = proposedBatchItems.filter(p => p.checked).length;
                if (confirmCount) confirmCount.textContent = `${newActiveCount}`;
            });
        });
    }

    async function applyAutoTagBatchConfirmed() {
        const selectedProposals = proposedBatchItems.filter(p => p.checked);
        if (selectedProposals.length === 0) {
            alert("Veuillez sélectionner au moins une carte à tagger.");
            return;
        }

        const btnConfirm = document.getElementById('btn-apply-autotag-confirmed');
        const pWrap = document.getElementById('autotag-progress-bar-wrap');
        const pFill = document.getElementById('autotag-progress-fill');
        const pStatus = document.getElementById('autotag-progress-status');
        const pPct = document.getElementById('autotag-progress-pct');

        if (btnConfirm) btnConfirm.disabled = true;
        if (pWrap) pWrap.style.display = 'block';
        if (pFill) pFill.style.width = '10%';
        if (pPct) pPct.textContent = '10%';
        if (pStatus) pStatus.textContent = 'Création & vérification des tags sur Supabase...';

        try {
            // 1. Grouper par accountId
            const byAccount = {};
            for (const prop of selectedProposals) {
                const accId = prop.card.accountId;
                if (!accId) continue;
                if (!byAccount[accId]) {
                    byAccount[accId] = {
                        tagsMap: new Map(),
                        proposals: []
                    };
                }
                byAccount[accId].tagsMap.set(prop.targetTagName, prop.targetColor);
                byAccount[accId].proposals.push(prop);
            }

            // 2. S'assurer que chaque tag existe sur le compte dans Supabase (ensureTag)
            const accountTagObjects = {}; // { [accId]: { [tagName]: tagObject } }
            let currentStep = 0;
            const totalAccounts = Object.keys(byAccount).length;

            for (const [accId, accData] of Object.entries(byAccount)) {
                accountTagObjects[accId] = {};
                for (const [tagName, tagColor] of accData.tagsMap.entries()) {
                    const ensured = await window.wmTriageAPI.ensureTag(accId, tagName, tagColor);
                    if (ensured && ensured.id) {
                        accountTagObjects[accId][tagName] = ensured;
                    }
                }
                currentStep++;
                const pct = Math.min(50, Math.round((currentStep / totalAccounts) * 40) + 10);
                if (pFill) pFill.style.width = `${pct}%`;
                if (pPct) pPct.textContent = `${pct}%`;
            }

            // 3. Préparer les opérations pour applyBatch
            if (pStatus) pStatus.textContent = 'Enregistrement des associations cartes-tags...';
            const operationsByAccount = {};
            let totalTagsToApply = 0;

            for (const [accId, accData] of Object.entries(byAccount)) {
                const toAdd = [];
                for (const prop of accData.proposals) {
                    const tagObj = accountTagObjects[accId]?.[prop.targetTagName];
                    if (!tagObj || !tagObj.id) continue;
                    const ucid = prop.card.userCardId || prop.card.id;
                    toAdd.push({ user_card_id: ucid, tag_id: tagObj.id });
                    totalTagsToApply++;
                }
                operationsByAccount[accId] = { toAdd, toRemove: [] };
            }

            if (pFill) pFill.style.width = '70%';
            if (pPct) pPct.textContent = '70%';

            // 4. Exécuter le batch avec gestion 403 et bisection automatique
            await window.wmTriageAPI.applyBatch(operationsByAccount);

            if (pFill) pFill.style.width = '100%';
            if (pPct) pPct.textContent = '100%';
            if (pStatus) pStatus.textContent = 'Terminé avec succès !';

            // 5. Mettre à jour les tags en mémoire des cartes
            for (const prop of selectedProposals) {
                const tagObj = accountTagObjects[prop.card.accountId]?.[prop.targetTagName];
                if (tagObj) {
                    if (!Array.isArray(prop.card.tags)) prop.card.tags = [];
                    if (!prop.card.tags.some(t => (t.name || t) === prop.targetTagName)) {
                        prop.card.tags.push({ id: tagObj.id, name: prop.targetTagName, color: prop.targetColor });
                    }
                }
            }

            setTimeout(() => {
                const modal = document.getElementById('col-autotag-modal');
                if (modal) modal.style.display = 'none';
                if (btnConfirm) btnConfirm.disabled = false;
                if (pWrap) pWrap.style.display = 'none';
                renderNeonCollection(false);
                alert(`✅ ${totalTagsToApply} tag(s) appliqués avec succès sur Supabase !`);
            }, 400);

        } catch (err) {
            console.error('[AutoTag] Erreur lors de l\'application du lot:', err);
            alert(`❌ Erreur application : ${err.message}`);
            if (btnConfirm) btnConfirm.disabled = false;
            if (pWrap) pWrap.style.display = 'none';
        }
    }

    // Écouteurs de la modale d'Auto-Tag
    document.getElementById('btn-col-autotag-batch')?.addEventListener('click', openAutoTagBatchReviewModal);
    document.getElementById('btn-close-autotag-modal')?.addEventListener('click', () => {
        const modal = document.getElementById('col-autotag-modal');
        if (modal) modal.style.display = 'none';
    });
    document.getElementById('btn-cancel-autotag')?.addEventListener('click', () => {
        const modal = document.getElementById('col-autotag-modal');
        if (modal) modal.style.display = 'none';
    });
    document.getElementById('btn-autotag-check-all')?.addEventListener('click', () => {
        proposedBatchItems.forEach(p => p.checked = true);
        renderAutoTagDiffTable(document.getElementById('autotag-modal-search')?.value.trim());
    });
    document.getElementById('btn-autotag-uncheck-all')?.addEventListener('click', () => {
        proposedBatchItems.forEach(p => p.checked = false);
        renderAutoTagDiffTable(document.getElementById('autotag-modal-search')?.value.trim());
    });
    document.getElementById('autotag-master-checkbox')?.addEventListener('change', (e) => {
        proposedBatchItems.forEach(p => p.checked = e.target.checked);
        renderAutoTagDiffTable(document.getElementById('autotag-modal-search')?.value.trim());
    });
    document.getElementById('autotag-modal-search')?.addEventListener('input', (e) => {
        renderAutoTagDiffTable(e.target.value.trim());
    });
    document.getElementById('btn-apply-autotag-confirmed')?.addEventListener('click', applyAutoTagBatchConfirmed);

    // ==================== STUDIO DES TAGS & SMART ROUTING ====================
    const tagsStudioState = {
        config: null,
        selectedNodeId: null,
        searchQuery: '',
        accounts: [],
        accountsData: {}
    };

    async function renderTagsStudio() {
        try {
            const init = await window.wmTriageAPI.getInitState();
            if (init && init.config) {
                tagsStudioState.config = init.config;
            } else {
                tagsStudioState.config = { metaTags: [], routingRules: [], targetTriTagNames: ['tri', 'à trier', 'a trier'], ignoredWords: [] };
            }
            tagsStudioState.accounts = init?.accounts || currentAccounts || [];
            tagsStudioState.accountsData = init?.accountsData || {};

            if (!Array.isArray(tagsStudioState.config.metaTags)) {
                tagsStudioState.config.metaTags = [];
            }

            // Normaliser tous les nœuds
            if (window.WMTriageEngine) {
                tagsStudioState.config.metaTags = tagsStudioState.config.metaTags.map(window.WMTriageEngine.normalizeMetaTagNode);
            }

            // Si aucun nœud n'est sélectionné, sélectionner le premier
            if (!tagsStudioState.selectedNodeId && tagsStudioState.config.metaTags.length > 0) {
                tagsStudioState.selectedNodeId = tagsStudioState.config.metaTags[0].id;
            }

            renderTagsTree();
            renderTagsRulesInspector();
            renderTagsRoutingInspector();
        } catch (err) {
            console.error('[TagsStudio] Erreur initialisation studio:', err);
        }
    }

    function renderTagsTree() {
        const container = document.getElementById('tags-tree-container');
        const countBadge = document.getElementById('tags-tree-count-badge');
        if (!container) return;

        const nodes = tagsStudioState.config?.metaTags || [];
        if (countBadge) countBadge.textContent = `${nodes.length} groupe(s)`;

        if (nodes.length === 0) {
            container.innerHTML = `<div class="tags-empty-hint">Aucun groupe de tags. Cliquez sur <b>👑 + Super-Groupe</b> pour commencer.</div>`;
            return;
        }

        const q = tagsStudioState.searchQuery.toLowerCase();
        const roots = nodes.filter(n => !n.parentId);

        const renderNodeItem = (node, isRoot = false) => {
            const children = nodes.filter(n => n.parentId === node.id);
            const isSel = node.id === tagsStudioState.selectedNodeId;
            const prio = node.priority ?? 10;
            const prioBadge = prio === 20
                ? `<span style="font-size:9px;color:#38bdf8;font-weight:700;">🔥 Haute</span>`
                : (prio === 0 ? `<span style="font-size:9px;color:#94a3b8;">💤 Faible</span>` : '');

            const boundCount = Object.values(node.accountTagBindings || {}).reduce((acc, arr) => acc + (arr?.length || 0), 0);
            const critCount = (node.routingExceptions?.subCriteria || []).length;
            const icon = isRoot ? '👑 ' : (children.length > 0 ? '📁 ' : '🏷️ ');

            return `
                <div class="tag-tree-node ${isSel ? 'is-selected' : ''}" data-tag-node-id="${escapeHtml(node.id)}">
                    <div class="tag-tree-main-row">
                        <div class="tag-tree-label-wrap">
                            <span class="tag-tree-color-dot" style="background:${node.color || '#a855f7'};"></span>
                            <span class="tag-tree-name">${icon}${escapeHtml(node.name)}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;">
                            ${prioBadge}
                            <span class="tags-pill-badge">${boundCount} tag(s)</span>
                        </div>
                    </div>
                    <div class="tag-tree-meta-row">
                        <span>${critCount} critère(s) NLP</span>
                        <span>${node.routingExceptions?.action === 'ROUTE_TO_COLLECTOR' ? `⚡ ➔ ${escapeHtml(node.routingExceptions.targetCollectorAccount || 'Cible')}` : '🛡️ Local'}</span>
                    </div>
                    ${children.length > 0 ? `
                        <div class="tag-tree-children-container">
                            ${children.map(ch => renderNodeItem(ch, false)).join('')}
                        </div>
                    ` : ''}
                </div>
            `;
        };

        const filteredRoots = q
            ? roots.filter(r => {
                const chs = nodes.filter(n => n.parentId === r.id);
                return r.name.toLowerCase().includes(q) || chs.some(c => c.name.toLowerCase().includes(q));
            })
            : roots;

        container.innerHTML = filteredRoots.map(r => renderNodeItem(r, true)).join('');

        container.querySelectorAll('[data-tag-node-id]').forEach(nodeEl => {
            nodeEl.addEventListener('click', (e) => {
                e.stopPropagation();
                tagsStudioState.selectedNodeId = nodeEl.dataset.tagNodeId;
                renderTagsTree();
                renderTagsRulesInspector();
                renderTagsRoutingInspector();
            });
        });
    }

    function renderTagsRulesInspector() {
        const rulesContent = document.getElementById('tags-rules-content');
        const activeNodeName = document.getElementById('tags-active-node-name');
        if (!rulesContent) return;

        const nodes = tagsStudioState.config?.metaTags || [];
        const node = nodes.find(n => n.id === tagsStudioState.selectedNodeId);

        if (!node) {
            if (activeNodeName) activeNodeName.textContent = 'Aucun nœud';
            rulesContent.innerHTML = `<div class="tags-empty-hint">Sélectionnez un tag dans l'arborescence pour afficher et modifier ses règles.</div>`;
            return;
        }

        if (activeNodeName) activeNodeName.textContent = node.name;

        const possibleParents = nodes.filter(n => n.id !== node.id && n.parentId !== node.id);
        const exc = node.routingExceptions || { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] };
        const criteria = Array.isArray(exc.subCriteria) ? exc.subCriteria : [];

        rulesContent.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border-subtle);padding-bottom:10px;">
                <span style="font-size:13px;font-weight:800;color:#fff;">Propriétés &amp; Détection NLP</span>
                <button type="button" class="btn-tags-action" id="btn-tag-delete-node" style="color:#f87171;border-color:rgba(239,68,68,0.3);">🗑️ Supprimer</button>
            </div>

            <div>
                <label class="form-label" style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px;">Nom du Tag / Dossier</label>
                <input type="text" id="tag-insp-name" class="tags-input-search" style="font-weight:700;" value="${escapeHtml(node.name)}">
            </div>

            <div style="display:grid;grid-template-columns: 1fr 1fr auto; gap:10px; align-items:center;">
                <div>
                    <label class="form-label" style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px;">Dossier Parent</label>
                    <select id="tag-insp-parent" class="col-filter-select" style="width:100%;height:32px;">
                        <option value="">👑 Aucun (Dossier Racine)</option>
                        ${possibleParents.map(p => `
                            <option value="${escapeHtml(p.id)}" ${node.parentId === p.id ? 'selected' : ''}>
                                ${!p.parentId ? '👑 ' : '📁 '}${escapeHtml(p.name)}
                            </option>
                        `).join('')}
                    </select>
                </div>

                <div>
                    <label class="form-label" style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px;">Priorité d'Arbitrage</label>
                    <select id="tag-insp-prio" class="col-filter-select" style="width:100%;height:32px;">
                        <option value="20" ${(node.priority ?? 10) === 20 ? 'selected' : ''} style="color:#38bdf8;">🔥 Haute (Prioritaire)</option>
                        <option value="10" ${(node.priority ?? 10) === 10 ? 'selected' : ''}>⚖️ Normale</option>
                        <option value="0" ${(node.priority ?? 10) === 0 ? 'selected' : ''} style="color:#94a3b8;">💤 Faible (Sous-catégorie)</option>
                    </select>
                </div>

                <div>
                    <label class="form-label" style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px;">Couleur</label>
                    <input type="color" id="tag-insp-color" value="${escapeHtml(node.color || '#a855f7')}" style="width:36px;height:32px;border:none;background:transparent;cursor:pointer;">
                </div>
            </div>

            <div style="border-top:1px solid var(--border-subtle);padding-top:10px;">
                <label class="form-label" style="font-size:11.5px;font-weight:700;color:#f8fafc;display:block;margin-bottom:4px;">
                    Mots-clés &amp; Sous-critères NLP (${criteria.length})
                </label>
                <div style="font-size:10.5px;color:var(--text-muted);margin-bottom:8px;">
                    • <b>mot</b> = Mot complet (ex: <i>tennis</i>)<br>
                    • <b>*mot</b> = Recherche partielle (ex: <i>*sport</i>)<br>
                    • <b>tag:Nom</b> ou <b>#Nom</b> = Dépendance à un tag existant
                </div>

                <div class="tags-criteria-cloud">
                    ${criteria.length > 0 ? criteria.map((crit, cIdx) => {
                        const isPartial = crit.startsWith('*');
                        const isTag = crit.startsWith('tag:') || crit.startsWith('#');
                        const cls = isPartial ? 'is-partial' : (isTag ? 'is-tag-ref' : '');
                        return `
                            <span class="tags-crit-chip ${cls}">
                                <span>${escapeHtml(crit)}</span>
                                <button type="button" class="tags-crit-del" data-del-crit="${cIdx}">✕</button>
                            </span>
                        `;
                    }).join('') : '<span style="color:#64748b;font-size:11px;">Aucun critère défini pour ce tag.</span>'}
                </div>

                <div style="display:flex;gap:8px;margin-top:8px;">
                    <input type="text" id="tag-new-criterion-input" class="tags-input-search" placeholder="Ajouter un mot-clé (ex: napoléon, *empire, #Ciné)..." style="flex:1;">
                    <button type="button" id="btn-tag-add-criterion" class="btn-tags-action">+ Ajouter</button>
                </div>
            </div>

            <div style="border-top:1px solid var(--border-subtle);padding-top:10px;">
                <label style="display:flex;align-items:center;gap:8px;font-size:11.5px;color:#fca5a5;cursor:pointer;font-weight:700;">
                    <input type="checkbox" id="tag-insp-remove-subtags" ${node.removeSubCategoryTags ? 'checked' : ''} style="cursor:pointer;">
                    🧹 Supprimer les tags des sous-dossiers (fusionner sous ${escapeHtml(node.name)})
                </label>
            </div>
        `;

        // Événements de mise à jour des champs
        rulesContent.querySelector('#tag-insp-name')?.addEventListener('input', (e) => {
            node.name = e.target.value.trim() || 'Nouveau Tag';
            node.masterName = node.name;
            if (activeNodeName) activeNodeName.textContent = node.name;
            renderTagsTree();
        });

        rulesContent.querySelector('#tag-insp-parent')?.addEventListener('change', (e) => {
            node.parentId = e.target.value || null;
            node.isSuperGroup = !node.parentId;
            renderTagsTree();
        });

        rulesContent.querySelector('#tag-insp-prio')?.addEventListener('change', (e) => {
            node.priority = parseInt(e.target.value, 10) || 10;
            renderTagsTree();
        });

        rulesContent.querySelector('#tag-insp-color')?.addEventListener('change', (e) => {
            node.color = e.target.value;
            renderTagsTree();
        });

        rulesContent.querySelector('#tag-insp-remove-subtags')?.addEventListener('change', (e) => {
            node.removeSubCategoryTags = e.target.checked;
        });

        rulesContent.querySelector('#btn-tag-delete-node')?.addEventListener('click', () => {
            if (confirm(`Voulez-vous vraiment supprimer le tag "${node.name}" ?`)) {
                tagsStudioState.config.metaTags = tagsStudioState.config.metaTags.filter(n => n.id !== node.id && n.parentId !== node.id);
                tagsStudioState.selectedNodeId = tagsStudioState.config.metaTags[0]?.id || null;
                renderTagsTree();
                renderTagsRulesInspector();
                renderTagsRoutingInspector();
            }
        });

        const addCriterionAction = () => {
            const input = rulesContent.querySelector('#tag-new-criterion-input');
            const val = input ? input.value.trim() : '';
            if (!val) return;
            if (!node.routingExceptions) node.routingExceptions = { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] };
            if (!Array.isArray(node.routingExceptions.subCriteria)) node.routingExceptions.subCriteria = [];
            if (!node.routingExceptions.subCriteria.includes(val)) {
                node.routingExceptions.subCriteria.push(val);
                renderTagsRulesInspector();
            }
            if (input) input.value = '';
        };

        rulesContent.querySelector('#btn-tag-add-criterion')?.addEventListener('click', addCriterionAction);
        rulesContent.querySelector('#tag-new-criterion-input')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                addCriterionAction();
            }
        });

        rulesContent.querySelectorAll('[data-del-crit]').forEach(delBtn => {
            delBtn.addEventListener('click', () => {
                const cIdx = parseInt(delBtn.dataset.delCrit, 10);
                if (node.routingExceptions?.subCriteria?.[cIdx] !== undefined) {
                    node.routingExceptions.subCriteria.splice(cIdx, 1);
                    renderTagsRulesInspector();
                }
            });
        });
    }

    function renderTagsRoutingInspector() {
        const routingContent = document.getElementById('tags-routing-content');
        if (!routingContent) return;

        const nodes = tagsStudioState.config?.metaTags || [];
        const node = nodes.find(n => n.id === tagsStudioState.selectedNodeId);

        if (!node) {
            routingContent.innerHTML = `<div class="tags-empty-hint">Sélectionnez un tag pour configurer les affectations de comptes et le routage Smart Trade.</div>`;
            return;
        }

        const exc = node.routingExceptions || { enabled: true, action: 'KEEP_LOCAL', targetCollectorAccount: '' };
        const accounts = tagsStudioState.accounts || currentAccounts || [];

        routingContent.innerHTML = `
            <div>
                <label class="form-label" style="font-size:11.5px;font-weight:700;color:#f8fafc;display:block;margin-bottom:6px;">
                    🔗 Liaisons aux tags réels par compte
                </label>
                <div style="font-size:10.5px;color:var(--text-muted);margin-bottom:8px;">
                    Associez ce nœud aux tags existants de chaque compte ou créez-les automatiquement.
                </div>

                <div style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;">
                    ${accounts.map(acc => {
                        const accData = tagsStudioState.accountsData?.[acc.id] || {};
                        const accTags = Array.isArray(accData.tags) ? accData.tags : [];
                        const boundList = node.accountTagBindings?.[acc.id] || [];
                        const curBound = boundList[0] || '';

                        return `
                            <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);border-radius:6px;padding:6px 10px;">
                                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                                    <span style="font-size:11px;font-weight:700;color:#fff;">${escapeHtml(acc.username || acc.label)}</span>
                                    <span style="font-size:9.5px;color:#94a3b8;">${accTags.length} tag(s) en base</span>
                                </div>
                                <select class="col-filter-select" data-acc-tag-bind="${escapeHtml(acc.id)}" style="width:100%;height:30px;font-size:11px;">
                                    <option value="">— Aucun tag lié —</option>
                                    <option value="__AUTO_NAME__" ${curBound === node.name ? 'selected' : ''}>
                                        ✨ Tag au nom du nœud ("${escapeHtml(node.name)}")
                                    </option>
                                    ${accTags.map(t => {
                                        const tName = typeof t === 'string' ? t : t.name;
                                        return `<option value="${escapeHtml(tName)}" ${curBound === tName ? 'selected' : ''}>🏷️ ${escapeHtml(tName)}</option>`;
                                    }).join('')}
                                </select>
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>

            <div style="border-top:1px solid var(--border-subtle);padding-top:12px;margin-top:8px;">
                <label class="form-label" style="font-size:11.5px;font-weight:700;color:#f8fafc;display:block;margin-bottom:6px;">
                    🤝 Règle Smart Trade &amp; Routage 50/50
                </label>

                <div style="margin-bottom:8px;">
                    <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:4px;">Action de routage</label>
                    <select id="tag-insp-route-action" class="col-filter-select" style="width:100%;height:32px;font-weight:700;">
                        <option value="KEEP_LOCAL" ${exc.action === 'KEEP_LOCAL' ? 'selected' : ''}>🛡️ Conserver sur chaque compte (KEEP_LOCAL)</option>
                        <option value="ROUTE_TO_COLLECTOR" ${exc.action === 'ROUTE_TO_COLLECTOR' ? 'selected' : ''}>📦 Rediriger vers un Collectionneur (ROUTE_TO_COLLECTOR)</option>
                    </select>
                </div>

                <div id="tag-collector-select-wrap" style="display:${exc.action === 'ROUTE_TO_COLLECTOR' ? 'block' : 'none'};margin-bottom:8px;">
                    <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:4px;">Compte Collectionneur Cible</label>
                    <select id="tag-insp-collector-account" class="col-filter-select" style="width:100%;height:32px;">
                        ${accounts.map(acc => {
                            const u = acc.username || acc.label;
                            return `<option value="${escapeHtml(u)}" ${exc.targetCollectorAccount === u ? 'selected' : ''}>🎯 ${escapeHtml(u)}</option>`;
                        }).join('')}
                    </select>
                </div>

                <div>
                    <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:4px;">Exemplaires minimum à garder localement</label>
                    <select id="tag-insp-min-copies" class="col-filter-select" style="width:100%;height:32px;">
                        <option value="1">1x (Garde l'exemplaire unique, redirige les doublons)</option>
                        <option value="5">5x (Garde jusqu'à 5 exemplaires pour la synergie)</option>
                    </select>
                </div>
            </div>
        `;

        // Événements de bindings
        routingContent.querySelectorAll('[data-acc-tag-bind]').forEach(sel => {
            sel.addEventListener('change', () => {
                const accId = sel.dataset.accTagBind;
                const val = sel.value;
                if (!node.accountTagBindings) node.accountTagBindings = {};
                if (val === '__AUTO_NAME__') {
                    node.accountTagBindings[accId] = [node.name];
                } else if (val) {
                    node.accountTagBindings[accId] = [val];
                } else {
                    delete node.accountTagBindings[accId];
                }
            });
        });

        routingContent.querySelector('#tag-insp-route-action')?.addEventListener('change', (e) => {
            const isRoute = e.target.value === 'ROUTE_TO_COLLECTOR';
            if (!node.routingExceptions) node.routingExceptions = { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] };
            node.routingExceptions.action = e.target.value;
            routingContent.querySelector('#tag-collector-select-wrap').style.display = isRoute ? 'block' : 'none';
        });

        routingContent.querySelector('#tag-insp-collector-account')?.addEventListener('change', (e) => {
            if (!node.routingExceptions) node.routingExceptions = { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] };
            node.routingExceptions.targetCollectorAccount = e.target.value;
        });
    }

    // Écouteurs de la barre supérieure du Studio des Tags
    document.getElementById('btn-tags-new-supergroup')?.addEventListener('click', async () => {
        if (!tagsStudioState.config) tagsStudioState.config = { metaTags: [] };
        const rootsCount = tagsStudioState.config.metaTags.filter(n => !n.parentId).length;
        const newNode = window.WMTriageEngine ? window.WMTriageEngine.normalizeMetaTagNode({
            id: 'meta_sg_' + Date.now(),
            name: `Super-Groupe #${rootsCount + 1}`,
            color: '#a855f7',
            parentId: null,
            isSuperGroup: true,
            routingExceptions: { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] }
        }) : {
            id: 'meta_sg_' + Date.now(),
            name: `Super-Groupe #${rootsCount + 1}`,
            color: '#a855f7',
            parentId: null,
            routingExceptions: { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] }
        };

        tagsStudioState.config.metaTags.push(newNode);
        tagsStudioState.selectedNodeId = newNode.id;
        await window.wmTriageAPI.saveConfig(tagsStudioState.config);
        renderTagsTree();
        renderTagsRulesInspector();
        renderTagsRoutingInspector();
    });

    document.getElementById('btn-tags-new-subgroup')?.addEventListener('click', async () => {
        if (!tagsStudioState.config) tagsStudioState.config = { metaTags: [] };
        const parentId = tagsStudioState.selectedNodeId || null;
        const parent = tagsStudioState.config.metaTags.find(n => n.id === parentId);

        const childNode = window.WMTriageEngine ? window.WMTriageEngine.normalizeMetaTagNode({
            id: 'meta_sub_' + Date.now(),
            name: `Sous-Groupe de ${parent?.name || 'Groupe'}`,
            color: parent?.color || '#38bdf8',
            parentId: parent ? parent.id : null,
            isSuperGroup: false,
            routingExceptions: { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] }
        }) : {
            id: 'meta_sub_' + Date.now(),
            name: `Sous-Groupe`,
            color: '#38bdf8',
            parentId: parent ? parent.id : null,
            routingExceptions: { enabled: true, action: 'KEEP_LOCAL', subCriteria: [] }
        };

        tagsStudioState.config.metaTags.push(childNode);
        tagsStudioState.selectedNodeId = childNode.id;
        await window.wmTriageAPI.saveConfig(tagsStudioState.config);
        renderTagsTree();
        renderTagsRulesInspector();
        renderTagsRoutingInspector();
    });

    document.getElementById('btn-tags-init-presets')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-tags-init-presets');
        if (btn) { btn.disabled = true; btn.textContent = '⏳ Création...'; }
        try {
            if (!tagsStudioState.config) tagsStudioState.config = { metaTags: [] };
            const nodes = tagsStudioState.config.metaTags;

            // 1. Preset ⭐ Gardé
            let starNode = nodes.find(n => n.name === '⭐ Gardé' || n.name === '⭐');
            if (!starNode) {
                starNode = window.WMTriageEngine ? window.WMTriageEngine.normalizeMetaTagNode({
                    id: 'meta_star_garde',
                    name: '⭐ Gardé',
                    color: '#eab308',
                    priority: 20,
                    parentId: null,
                    isSuperGroup: true,
                    routingExceptions: { enabled: true, action: 'KEEP_LOCAL', subCriteria: ['⭐', 'garde', 'gardé'] }
                }) : { id: 'meta_star_garde', name: '⭐ Gardé', color: '#eab308', priority: 20, parentId: null };
                nodes.unshift(starNode);
            }

            // 2. Preset 💰 À Vendre
            let sellNode = nodes.find(n => n.name === '💰 À Vendre');
            if (!sellNode) {
                sellNode = window.WMTriageEngine ? window.WMTriageEngine.normalizeMetaTagNode({
                    id: 'meta_sell_wb',
                    name: '💰 À Vendre',
                    color: '#10b981',
                    priority: 15,
                    parentId: null,
                    isSuperGroup: true,
                    routingExceptions: { enabled: true, action: 'KEEP_LOCAL', subCriteria: ['vente', 'vendre', 'market'] }
                }) : { id: 'meta_sell_wb', name: '💰 À Vendre', color: '#10b981', priority: 15, parentId: null };
                nodes.push(sellNode);
            }

            // Créer les tags sur tous les comptes Supabase
            const accounts = tagsStudioState.accounts || currentAccounts || [];
            for (const acc of accounts) {
                try {
                    await window.wmTriageAPI.ensureTag(acc.id, '⭐ Gardé', '#eab308');
                    await window.wmTriageAPI.ensureTag(acc.id, '💰 À Vendre', '#10b981');
                } catch (e) {}
            }

            await window.wmTriageAPI.saveConfig(tagsStudioState.config);
            renderTagsTree();
            renderTagsRulesInspector();
            renderTagsRoutingInspector();
            alert("⭐ Statuts Globaux '⭐ Gardé' et '💰 À Vendre' initialisés sur tous les comptes !");
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '⭐ Statuts Globaux'; }
        }
    });

    document.getElementById('btn-tags-save-config')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-tags-save-config');
        if (btn) { btn.disabled = true; btn.textContent = '⏳ Sauvegarde...'; }
        try {
            await window.wmTriageAPI.saveConfig(tagsStudioState.config);
            alert("💾 Configuration de l'Arborescence des Tags enregistrée avec succès !");
        } catch (err) {
            console.error('[TagsStudio] Erreur sauvegarde config:', err);
            alert(`❌ Erreur sauvegarde : ${err.message}`);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '💾 Enregistrer'; }
        }
    });

    document.getElementById('tags-tree-search')?.addEventListener('input', (e) => {
        tagsStudioState.searchQuery = e.target.value.trim();
        renderTagsTree();
    });

    // --- ÉCOUTEURS INTERACTIFS AETHER (BOOSTER, SOUS-BARRE, LIENS) ---
    document.getElementById('booster-3d-card')?.addEventListener('click', () => {
        document.getElementById('btn-open-all-packs-active')?.click();
    });

    document.getElementById('btn-topbar-tinder')?.addEventListener('click', async () => {
        document.querySelectorAll('#pulls-submodes-row .sm-tab').forEach(t => t.classList.remove('active'));
        document.getElementById('btn-topbar-tinder')?.classList.add('active');
        if (viewportSlot) viewportSlot.style.display = 'none';
        switchWorkspaceTab('webview');
        window.cockpitAPI.setModalVisibility(false);
        await window.cockpitAPI.navigateActive('/pulls');
        window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'OPEN_TINDER_MODE', {});
    });

    document.getElementById('tab-classic')?.addEventListener('click', () => {
        document.querySelectorAll('#pulls-submodes-row .sm-tab').forEach(t => t.classList.remove('active'));
        document.getElementById('tab-classic')?.classList.add('active');
        document.querySelector('[data-hb-action="pulls"]')?.click();
    });

    document.getElementById('tab-bulk-opener')?.addEventListener('click', () => {
        document.querySelectorAll('#pulls-submodes-row .sm-tab').forEach(t => t.classList.remove('active'));
        document.getElementById('tab-bulk-opener')?.classList.add('active');
        document.getElementById('btn-open-all-packs-active')?.click();
    });

    document.getElementById('tab-saved-pulls')?.addEventListener('click', async () => {
        document.querySelectorAll('#pulls-submodes-row .sm-tab').forEach(t => t.classList.remove('active'));
        document.getElementById('tab-saved-pulls')?.classList.add('active');
        if (viewportSlot) viewportSlot.style.display = 'none';
        switchWorkspaceTab('webview');
        window.cockpitAPI.setModalVisibility(false);
        await window.cockpitAPI.navigateActive('/pulls');
    });

    document.getElementById('tab-view-all-pulls')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('tab-saved-pulls')?.click();
    });

    document.getElementById('link-how-it-works')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (currentActiveAccountId) {
            if (viewportSlot) viewportSlot.style.display = 'none';
            switchWorkspaceTab('webview');
            window.cockpitAPI.setModalVisibility(false);
            window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'TOGGLE_WIKIM_HUB');
        }
    });

    document.getElementById('st-left-search')?.addEventListener('input', renderNativeSmartTradesDesk);
    document.getElementById('st-right-search')?.addEventListener('input', renderNativeSmartTradesDesk);
    document.getElementById('st-right-partner-select')?.addEventListener('change', () => {
        stRequestedCardIds.clear();
        renderNativeSmartTradesDesk();
    });
    document.getElementById('btn-auto-detect-winwin')?.addEventListener('click', async () => {
        const data = await ensureNativeInventoryLoaded(false);
        if (!data || !data.accountsData) return;

        const partnerSel = document.getElementById('st-right-partner-select');
        const leftAccId = currentActiveAccountId || currentAccounts[0]?.id;
        const rightAccId = partnerSel?.value;
        if (!leftAccId || !rightAccId || leftAccId === rightAccId) {
            alert("Veuillez sélectionner un compte partenaire distinct.");
            return;
        }

        const cardsA = data.accountsData[leftAccId]?.cards || [];
        const cardsB = data.accountsData[rightAccId]?.cards || [];

        // Appliquer l'algorithme Win-Win bilatéral
        const optimizer = window.WikiM?.services?.tradeOptimizer;
        let paired = null;
        if (optimizer) {
            const { candidatesAtoB, candidatesBtoA } = optimizer.detectWinWinCandidates(cardsA, cardsB, { minCopiesForDuplicate: 2 });
            paired = optimizer.pairWinWinTrades(candidatesAtoB, candidatesBtoA, { maxPerSide: 50 });
        } else {
            const mapA = new Map(), mapB = new Map();
            cardsA.forEach(c => { if (c?.title && !c.isOrphan) { const l = mapA.get(c.title) || []; l.push(c); mapA.set(c.title, l); } });
            cardsB.forEach(c => { if (c?.title && !c.isOrphan) { const l = mapB.get(c.title) || []; l.push(c); mapB.set(c.title, l); } });
            const candA = [], candB = [];
            for (const [t, list] of mapA.entries()) { if (!mapB.has(t) && list.length >= 2) candA.push(...list.slice(1)); }
            for (const [t, list] of mapB.entries()) { if (!mapA.has(t) && list.length >= 2) candB.push(...list.slice(1)); }
            paired = { offered: candA.slice(0, 50), requested: candB.slice(0, 50) };
        }

        stOfferedCardIds.clear();
        stRequestedCardIds.clear();

        paired.offered.forEach(c => stOfferedCardIds.add(c.userCardId || c.id));
        paired.requested.forEach(c => stRequestedCardIds.add(c.userCardId || c.id));

        renderNativeSmartTradesDesk();
    });

    document.getElementById('btn-trigger-smart-trade-act')?.addEventListener('click', () => {
        const partnerSel = document.getElementById('st-right-partner-select');
        const rightAcc = currentAccounts.find(a => a.id === partnerSel?.value);
        const partnerUsername = rightAcc ? (rightAcc.username || rightAcc.label) : '';
        if (partnerUsername && currentActiveAccountId) {
            if (viewportSlot) viewportSlot.style.display = 'none';
            switchWorkspaceTab('webview');
            window.cockpitAPI.setModalVisibility(false);
            window.cockpitAPI.triggerAccountAction(currentActiveAccountId, 'OPEN_SMART_TRADE_WITH_PARTNER', { partnerUsername });
        }
    });

    // ==================== 9. DROPDOWN COMPTES & SYNCHRONISATION RELOAD ====================
    const dropdownWrap = document.getElementById('account-dropdown-wrapper');
    const dropdownMenu = document.getElementById('accounts-dropdown-menu');

    document.getElementById('studio-account-pill')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = dropdownMenu && dropdownMenu.style.display !== 'none';
        if (dropdownMenu) dropdownMenu.style.display = isOpen ? 'none' : 'flex';
        dropdownWrap?.classList.toggle('open', !isOpen);
    });

    document.addEventListener('click', (e) => {
        if (dropdownWrap && !dropdownWrap.contains(e.target)) {
            if (dropdownMenu) dropdownMenu.style.display = 'none';
            dropdownWrap.classList.remove('open');
        }
    });

    document.getElementById('btn-dropdown-add-acc')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (dropdownMenu) dropdownMenu.style.display = 'none';
        dropdownWrap?.classList.remove('open');
        openAddAccountModal();
    });

    document.getElementById('btn-open-manage-accounts')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (dropdownMenu) dropdownMenu.style.display = 'flex';
        dropdownWrap?.classList.add('open');
    });

    document.getElementById('btn-sync-all-accounts')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-sync-all-accounts');
        btn?.classList.add('is-spinning');
        try {
            await window.cockpitAPI.syncAllPacks();
        } catch (err) {
            console.error('[Sync] Erreur syncAllPacks:', err);
        } finally {
            setTimeout(() => btn?.classList.remove('is-spinning'), 800);
        }
    });

    // ==================== 10. NAVIGATION HOTBAR COMPLÈTE & SOUS-ACTIONS ====================
    const pullsSubBar = document.getElementById('pulls-submodes-row');
    const contextSubBar = document.getElementById('context-subactions-row');
    const toggleSubBtn = document.getElementById('btn-toggle-sub-special');

    function setHotbarActive(actionKey) {
        document.querySelectorAll('.hotbar-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.hbAction === actionKey);
        });
    }

    document.querySelectorAll('[data-hb-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const action = btn.dataset.hbAction;
            setHotbarActive(action);

            document.querySelectorAll('.hud-fullscreen-pane').forEach(p => p.style.display = 'none');
            const mainViewport = document.getElementById('viewport-slot');

            if (action === 'pulls') {
                if (pullsSubBar) pullsSubBar.style.display = 'flex';
                if (contextSubBar) contextSubBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'flex';
                switchWorkspaceTab('game');
                window.cockpitAPI.setModalVisibility(true);
                syncAetherWidgets();
            } else if (action === 'collection') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'none';
                const subModeBar = document.getElementById('sub-mode-bar');
                if (subModeBar) subModeBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'none';
                const pc = document.getElementById('pane-collection');
                if (pc) pc.style.display = 'flex';
                switchWorkspaceTab('collection');
                window.cockpitAPI.setModalVisibility(true);
                renderNeonCollection(false);
            } else if (action === 'tags') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'none';
                const subModeBar = document.getElementById('sub-mode-bar');
                if (subModeBar) subModeBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'none';
                const pt = document.getElementById('pane-tags');
                if (pt) pt.style.display = 'flex';
                switchWorkspaceTab('tags');
                window.cockpitAPI.setModalVisibility(true);
                renderTagsStudio();
            } else if (action === 'triage') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'none';
                const p = document.getElementById('pane-triage');
                if (p) p.style.display = 'flex';
                switchWorkspaceTab('triage');
                window.cockpitAPI.setModalVisibility(true);
            } else if (action === 'multiview') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'none';
                const nextMode = currentLayoutMode === 'split' ? 'single' : 'split';
                switchWorkspaceTab('webview');
                await window.cockpitAPI.setLayoutMode(nextMode, currentSplitIds);
                window.cockpitAPI.setModalVisibility(false);
            } else if (action === 'trades') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'flex';
                if (toggleSubBtn) {
                    toggleSubBtn.innerHTML = '⚡ Smart Trades Desk (Arbres & 50/50)';
                    toggleSubBtn.onclick = () => {
                        if (pullsSubBar) pullsSubBar.style.display = 'none';
                        if (contextSubBar) contextSubBar.style.display = 'none';
                        if (mainViewport) mainViewport.style.display = 'none';
                        const pt = document.getElementById('pane-trades');
                        if (pt) pt.style.display = 'flex';
                        switchWorkspaceTab('trades');
                        window.cockpitAPI.setModalVisibility(true);
                        renderNativeSmartTradesDesk();
                    };
                }
                if (mainViewport) mainViewport.style.display = 'none';
                switchWorkspaceTab('webview');
                await window.cockpitAPI.navigateActive('/trades');
                window.cockpitAPI.setModalVisibility(false);
            } else if (action === 'market') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'flex';
                if (toggleSubBtn) {
                    toggleSubBtn.innerHTML = '🎯 Radar Sniper & Ventes Auto -70%';
                    toggleSubBtn.onclick = () => {
                        if (pullsSubBar) pullsSubBar.style.display = 'none';
                        if (contextSubBar) contextSubBar.style.display = 'none';
                        if (mainViewport) mainViewport.style.display = 'none';
                        const pr = document.getElementById('pane-radar');
                        if (pr) pr.style.display = 'flex';
                        switchWorkspaceTab('radar');
                        window.cockpitAPI.setModalVisibility(true);
                        if (typeof window.initRadarTab === 'function') window.initRadarTab();
                    };
                }
                if (mainViewport) mainViewport.style.display = 'none';
                switchWorkspaceTab('webview');
                await window.cockpitAPI.navigateActive('/marketplace');
                window.cockpitAPI.setModalVisibility(false);
            } else if (['profile', 'cards', 'guild', 'friends'].includes(action)) {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'none';
                switchWorkspaceTab('webview');
                await window.cockpitAPI.navigateActive(`/${action}`);
                window.cockpitAPI.setModalVisibility(false);
            } else if (action === 'themes') {
                if (pullsSubBar) pullsSubBar.style.display = 'none';
                if (contextSubBar) contextSubBar.style.display = 'none';
                if (mainViewport) mainViewport.style.display = 'none';
                const pt = document.getElementById('pane-themes');
                if (pt) pt.style.display = 'flex';
                switchWorkspaceTab('themes');
                window.cockpitAPI.setModalVisibility(true);
            }
        });
    });

    document.getElementById('btn-return-web-trades')?.addEventListener('click', () => {
        document.querySelector('[data-hb-action="trades"]')?.click();
    });
    document.getElementById('btn-return-web-market')?.addEventListener('click', () => {
        document.querySelector('[data-hb-action="market"]')?.click();
    });

    // ==================== AUTO-HIDE HOTBAR (STYLE BARRE DES TÂCHES WINDOWS) ====================
    let hotbarHideTimeout = null;
    const hotbarEl = document.getElementById('aether-hotbar');

    function showHotbar() {
        clearTimeout(hotbarHideTimeout);
        hotbarEl?.classList.add('is-visible');
    }

    function hideHotbar(delay = 450) {
        clearTimeout(hotbarHideTimeout);
        hotbarHideTimeout = setTimeout(() => {
            hotbarEl?.classList.remove('is-visible');
        }, delay);
    }

    // Détection de la souris vers le bas (dans les 40 derniers pixels de l'écran)
    window.addEventListener('mousemove', (e) => {
        if (e.clientY >= window.innerHeight - 40) {
            showHotbar();
        } else if (hotbarEl && !hotbarEl.contains(e.target) && e.clientY < window.innerHeight - 90) {
            hideHotbar(300);
        }
    });

    hotbarEl?.addEventListener('mouseenter', showHotbar);
    hotbarEl?.addEventListener('mouseleave', () => hideHotbar(350));

    // Afficher temporairement la hotbar pendant 2s au lancement pour repère visuel
    showHotbar();
    hideHotbar(2200);

    // ==================== 11. INITIALISATION & PREMIÈRE SYNCHRONISATION ====================
    syncAnyOverlayVisibility();
    requestAnimationFrame(sendViewportBoundsToMain);

    // Force un rafraîchissement RPC au montage du renderer pour récupérer immédiatement
    // les vrais comptes, les paquets restants et les soldes WB réels
    if (window.cockpitAPI && typeof window.cockpitAPI.syncAllPacks === 'function') {
        setTimeout(() => {
            window.cockpitAPI.syncAllPacks().catch(() => {});
        }, 150);
    }
})();