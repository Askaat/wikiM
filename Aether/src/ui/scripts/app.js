// ============================================================================
// Aether UI Shell Controller : Navigation, Topbar, Notifications & Boot
// Fichier : Aether/src/ui/scripts/app.js
// ============================================================================

(function (global) {
    'use strict';

    const VIEW_TITLES = {
        packs: 'Boosters',
        collection: 'Collection',
        market: 'Marché & Prix',
        trades: 'Échanges & LAN',
        tags: 'Tags & Règles',
        accounts: 'Comptes'
    };

    function initAppShell() {
        const Aether = global.Aether;
        if (!Aether) return;

        function switchView(viewName) {
            if (!VIEW_TITLES[viewName]) return;
            Aether.state.activeView = viewName;

            document.querySelectorAll('.view-section').forEach(sec => {
                const isTarget = sec.id === `view-${viewName}`;
                sec.hidden = !isTarget;
                sec.classList.toggle('active', isTarget);
            });

            document.querySelectorAll('#bottom-dock .nav-item').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.view === viewName);
            });

            const titleEl = document.getElementById('topbar-view-title');
            if (titleEl) titleEl.textContent = VIEW_TITLES[viewName];

            Aether.views[viewName]?.onShow?.();
        }

        function getEffectivePacksForAccount(acc, now = Date.now()) {
            if (!acc) return 0;
            const freezeRegen = Aether.isAccountOpening?.(acc.id) || false;
            if (typeof Aether.computePackRegen === 'function') {
                return Aether.computePackRegen(acc.stats || {}, now, { freezeRegen }).effectivePacks;
            }
            return Math.max(0, Number(acc.stats?.packs_remaining ?? 0));
        }

        let lastRenderedTotalPacks = null;

        function refreshGlobalSummaries() {
            const accounts = Aether.state.accounts || [];
            const now = Date.now();
            let totalWb = 0;
            let totalPacks = 0;

            for (const acc of accounts) {
                totalWb += Number(acc.stats?.wikibidous_balance ?? 0);
                totalPacks += getEffectivePacksForAccount(acc, now);
            }
            lastRenderedTotalPacks = totalPacks;

            const isAll = Aether.isAllAccountsMode?.() || Aether.state.activeAccountId === 'ALL';
            const activeAcc = Aether.getActiveAccount();

            const displayedWb = isAll
                ? totalWb
                : Number(activeAcc?.stats?.wikibidous_balance ?? 0);
            const displayedPacks = isAll
                ? totalPacks
                : getEffectivePacksForAccount(activeAcc, now);

            const wbEl = document.getElementById('top-total-wb');
            const packsEl = document.getElementById('top-total-packs');
            const activeEl = document.getElementById('sidebar-active-account');
            const sqliteEl = document.getElementById('sidebar-sqlite-count');
            const accDot = document.getElementById('sidebar-account-dot');

            if (wbEl) {
                wbEl.textContent = Aether.formatWb(displayedWb);
                wbEl.parentElement?.setAttribute('title', isAll ? 'Solde cumulé tous comptes' : `Solde de ${activeAcc?.username || activeAcc?.authCache?.username || activeAcc?.label || 'ce compte'}`);
            }
            if (packsEl) {
                packsEl.textContent = Aether.formatNumber(displayedPacks);
                packsEl.parentElement?.setAttribute('title', isAll ? 'Packs cumulés tous comptes' : `Packs disponibles sur ${activeAcc?.username || activeAcc?.authCache?.username || activeAcc?.label || 'ce compte'}`);
            }

            if (activeEl) {
                activeEl.textContent = isAll
                    ? 'Tous les comptes'
                    : (activeAcc?.username || activeAcc?.authCache?.username || activeAcc?.label || '—');
            }
            if (sqliteEl) sqliteEl.textContent = `${Aether.formatNumber((Aether.state.collection || []).length)} cartes`;

            if (accDot) {
                const anyOnline = accounts.some(a => Boolean(a.isAuthenticated ?? a.authenticated));
                const dotOnline = isAll ? anyOnline : Boolean(activeAcc?.isAuthenticated ?? activeAcc?.authenticated);
                accDot.className = `status-dot ${dotOnline ? 'online' : 'offline'}`;
            }

            renderSidebarAccountList(totalWb, totalPacks);
        }

        function renderSidebarAccountList(precomputedWb = null, precomputedPacks = null) {
            const listEl = document.getElementById('sidebar-account-list');
            if (!listEl) return;
            const accounts = Aether.state.accounts || [];
            const isAll = Aether.isAllAccountsMode?.() || Aether.state.activeAccountId === 'ALL';
            const activeId = isAll ? 'ALL' : Aether.getActiveAccount()?.id;

            if (accounts.length === 0) {
                listEl.innerHTML = `<div class="muted-empty">Aucun compte configuré.</div>`;
                return;
            }

            const now = Date.now();
            const totalWb = precomputedWb !== null
                ? precomputedWb
                : accounts.reduce((s, a) => s + Number(a.stats?.wikibidous_balance ?? 0), 0);
            const totalPacks = precomputedPacks !== null
                ? precomputedPacks
                : accounts.reduce((s, a) => s + getEffectivePacksForAccount(a, now), 0);
            const anyOnline = accounts.some(a => Boolean(a.isAuthenticated ?? a.authenticated));

            const allOptionHtml = `
                <button type="button" class="switcher-item switcher-item-all ${isAll ? 'active' : ''}" role="option" aria-selected="${isAll}" data-switch-acc="ALL">
                    <span class="status-dot ${anyOnline ? 'online' : 'offline'}"></span>
                    <span class="switcher-item-main">
                        <span class="switcher-item-name">Tous les comptes</span>
                        <span class="switcher-item-sub num">${Aether.formatWb(totalWb)} · ${totalPacks} pack${totalPacks > 1 ? 's' : ''}</span>
                    </span>
                    <span class="pill pill-subtle num">${accounts.length}</span>
                </button>
                <div class="switcher-sep" aria-hidden="true"></div>
            `;

            const itemsHtml = accounts.map(acc => {
                const isActive = !isAll && acc.id === activeId;
                const isOnline = Boolean(acc.isAuthenticated ?? acc.authenticated);
                const name = Aether.escapeHtml(acc.username || acc.authCache?.username || acc.label || acc.id);
                const wb = Aether.formatWb(acc.stats?.wikibidous_balance ?? 0);
                const packs = getEffectivePacksForAccount(acc, now);
                return `
                    <button type="button" class="switcher-item ${isActive ? 'active' : ''}" role="option" aria-selected="${isActive}" data-switch-acc="${Aether.escapeHtml(acc.id)}">
                        <span class="status-dot ${isOnline ? 'online' : 'offline'}"></span>
                        <span class="switcher-item-main">
                            <span class="switcher-item-name">${name}</span>
                            <span class="switcher-item-sub num">${wb} · ${packs} pack${packs > 1 ? 's' : ''}</span>
                        </span>
                        ${acc.isMain ? '<span class="pill pill-accent">Main</span>' : ''}
                    </button>
                `;
            }).join('');

            listEl.innerHTML = allOptionHtml + itemsHtml;
        }

        Aether.refreshGlobalSummaries = refreshGlobalSummaries;

        Aether.onAccountsStateChanged = () => {
            if (Aether.state.activeAccountId !== 'ALL') {
                if (!Aether.state.activeAccountId || !Aether.state.accounts.some(a => a.id === Aether.state.activeAccountId)) {
                    Aether.state.activeAccountId = 'ALL';
                }
            }
            refreshGlobalSummaries();
            Object.values(Aether.views).forEach(v => v?.onAccountsUpdated?.(Aether.state.accounts));
        };

        async function loadNotifications() {
            const badge = document.getElementById('notif-badge');
            const listEl = document.getElementById('notif-list');
            try {
                const mainId = Aether.getMainAccount()?.id;
                if (!mainId) return;
                const res = await Aether.invoke('notifications:list', { accountId: mainId });
                const list = Array.isArray(res) ? res : (res?.notifications || []);
                Aether.state.notifications = list;

                const unreadCount = list.filter(n => !n.read && !n.is_read).length || list.length;
                if (badge) {
                    badge.hidden = unreadCount === 0;
                    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
                }

                if (listEl) {
                    if (list.length === 0) {
                        listEl.innerHTML = `<div class="muted-empty">Aucune notification récente.</div>`;
                    } else {
                        listEl.innerHTML = list.slice(0, 20).map(n => {
                            const msg = Aether.escapeHtml(n.message || n.title || n.type || 'Notification');
                            const when = Aether.escapeHtml(Aether.formatRelativeTime(n.created_at));
                            const isUnread = !n.read && !n.is_read;
                            return `
                                <div class="notif-item ${isUnread ? 'unread' : ''}">
                                    <div class="notif-msg">${msg}</div>
                                    <div class="notif-time">${when}</div>
                                </div>
                            `;
                        }).join('');
                    }
                }
            } catch (_) {
                if (listEl && listEl.children.length === 0) {
                    listEl.innerHTML = `<div class="muted-empty">Notifications indisponibles.</div>`;
                }
            }
        }

        function bindGlobalControls() {
            document.querySelectorAll('#bottom-dock .nav-item').forEach(btn => {
                btn.addEventListener('click', () => switchView(btn.dataset.view));
            });

            document.getElementById('btn-top-sync')?.addEventListener('click', async (e) => {
                if (Aether.state.openingAccountIds?.size > 0) {
                    Aether.toast('Ouverture en cours : synchronisation différée à la fin.', 'info', 2200);
                    return;
                }
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                    const res = await Aether.invoke('packs:sync-all');
                    if (Aether.state.openingAccountIds?.size > 0) return;
                    if (Array.isArray(res?.accounts)) {
                        Aether.state.accounts = res.accounts;
                        Aether.onAccountsStateChanged();
                    }
                    await loadNotifications();
                    Aether.toast('Comptes et notifications synchronisés.', 'success', 2200);
                } catch (err) {
                    Aether.toast(`Sync échouée : ${err.message}`, 'error');
                } finally {
                    btn.disabled = false;
                }
            });

            const notifBtn = document.getElementById('btn-notifications');
            const notifPopover = document.getElementById('notifications-popover');
            const accSwitchBtn = document.getElementById('btn-sidebar-account-switcher');
            const accSwitchPopover = document.getElementById('sidebar-account-popover');
            const accSwitchList = document.getElementById('sidebar-account-list');
            const dockStatusBtn = document.getElementById('btn-dock-status');
            const dockStatusPopover = document.getElementById('dock-status-popover');

            const closeAccPopover = () => {
                if (accSwitchPopover) accSwitchPopover.hidden = true;
                accSwitchBtn?.setAttribute('aria-expanded', 'false');
            };

            const closeAllPopovers = () => {
                if (notifPopover) notifPopover.hidden = true;
                if (dockStatusPopover) dockStatusPopover.hidden = true;
                closeAccPopover();
            };

            accSwitchBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!accSwitchPopover) return;
                const willOpen = accSwitchPopover.hidden;
                closeAllPopovers();
                accSwitchPopover.hidden = !willOpen;
                accSwitchBtn.setAttribute('aria-expanded', String(willOpen));
                if (willOpen) renderSidebarAccountList();
            });

            accSwitchList?.addEventListener('click', (e) => {
                const item = e.target.closest('[data-switch-acc]');
                if (!item) return;
                Aether.state.activeAccountId = item.dataset.switchAcc;
                closeAccPopover();
                Aether.onAccountsStateChanged();
            });

            notifBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!notifPopover) return;
                const willOpen = notifPopover.hidden;
                closeAllPopovers();
                notifPopover.hidden = !willOpen;
                if (willOpen) loadNotifications();
            });

            dockStatusBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!dockStatusPopover) return;
                const willOpen = dockStatusPopover.hidden;
                closeAllPopovers();
                dockStatusPopover.hidden = !willOpen;
            });

            document.getElementById('btn-notif-refresh')?.addEventListener('click', (e) => {
                e.stopPropagation();
                loadNotifications();
            });

            document.addEventListener('click', (e) => {
                if (notifPopover && !notifPopover.hidden && !e.target.closest('.notif-anchor')) {
                    notifPopover.hidden = true;
                }
                if (accSwitchPopover && !accSwitchPopover.hidden && !e.target.closest('.account-switcher-anchor')) {
                    closeAccPopover();
                }
                if (dockStatusPopover && !dockStatusPopover.hidden && !e.target.closest('.dock-status-anchor')) {
                    dockStatusPopover.hidden = true;
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    closeAllPopovers();
                    Aether.priceModal?.close?.();
                    Aether.bulkRecapModal?.close?.();
                    const tagModal = document.getElementById('tag-modal');
                    if (tagModal) tagModal.hidden = true;
                    const confirmCancel = document.getElementById('btn-confirm-cancel');
                    const confirmModal = document.getElementById('confirm-modal');
                    if (confirmModal && !confirmModal.hidden) confirmCancel?.click();
                }

                if (e.altKey) {
                    const map = { '1': 'packs', '2': 'collection', '3': 'market', '4': 'trades', '5': 'tags', '6': 'accounts' };
                    if (map[e.key]) {
                        e.preventDefault();
                        switchView(map[e.key]);
                    }
                }
            });
        }

        function bindIpcEvents() {
            if (!Aether.bridge || typeof Aether.bridge.on !== 'function') return;

            Aether.bridge.on('hud:accounts-updated', (accounts) => {
                if (Array.isArray(accounts)) {
                    if (Aether.state.openingAccountIds?.size > 0) {
                        const prevById = new Map((Aether.state.accounts || []).map(a => [a.id, a]));
                        Aether.state.accounts = accounts.map(acc => {
                            if (Aether.state.openingAccountIds.has(acc.id)) {
                                const prev = prevById.get(acc.id);
                                if (prev?.stats) return { ...acc, stats: { ...acc.stats, ...prev.stats } };
                            }
                            return acc;
                        });
                    } else {
                        Aether.state.accounts = accounts;
                    }
                    Aether.onAccountsStateChanged();
                }
            });

            Aether.bridge.on('storage:collection-synced', (fresh) => {
                if (Array.isArray(fresh?.cards)) {
                    Aether.state.collection = fresh.cards;
                    refreshGlobalSummaries();
                    Object.values(Aether.views).forEach(v => v?.onCollectionUpdated?.(fresh.cards));
                }
            });

            Aether.bridge.on('packs:pull-progress', (data) => {
                Aether.views.packs?.onPullProgress?.(data);
            });

            Aether.bridge.on('hud:lan-proposal', (proposal) => {
                Aether.toast(`Nouvelle proposition LAN de ${proposal?.colleague?.username || 'Collègue'}`, 'info');
                Aether.views.trades?.onLanEvent?.();
            });

            Aether.bridge.on('hud:lan-colleague', (info) => {
                const name = info?.profile?.username || info?.username || 'Collègue';
                Aether.toast(`${name} connecté au Hub LAN`, 'info', 2200);
                Aether.views.trades?.onLanEvent?.();
            });

            Aether.bridge.on('hud:cascade-progress', (progress) => {
                if (progress?.message) Aether.toast(progress.message, 'info', 2000);
            });
        }

        async function boot() {
            Object.values(Aether.views).forEach(v => v?.init?.());
            bindGlobalControls();
            bindIpcEvents();
            switchView('packs');

            try {
                const accounts = await Aether.invoke('accounts:list');
                if (Array.isArray(accounts)) {
                    Aether.state.accounts = accounts;
                    Aether.onAccountsStateChanged();
                }
            } catch (err) {
                Aether.toast(`Chargement comptes : ${err.message}`, 'error');
            }

            try {
                const colRes = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                if (Array.isArray(colRes?.cards)) {
                    Aether.state.collection = colRes.cards;
                    refreshGlobalSummaries();
                    Object.values(Aether.views).forEach(v => v?.onCollectionUpdated?.(colRes.cards));
                }
            } catch (err) {
                Aether.toast(`Cache collection : ${err.message}`, 'error');
            }

            const regenWatchHandle = setInterval(() => {
                if (document.hidden) return;
                const accounts = Aether.state.accounts || [];
                if (accounts.length === 0) return;
                const now = Date.now();
                let totalPacks = 0;
                for (const acc of accounts) {
                    totalPacks += getEffectivePacksForAccount(acc, now);
                }
                if (totalPacks !== lastRenderedTotalPacks) {
                    refreshGlobalSummaries();
                }
            }, 1000);
            global.addEventListener?.('beforeunload', () => clearInterval(regenWatchHandle));

            Promise.allSettled([
                loadNotifications(),
                Aether.invoke('lan:status').then(status => {
                    Aether.state.lanStatus = status;
                    const dot = document.getElementById('sidebar-lan-dot');
                    const txt = document.getElementById('sidebar-lan-text');
                    if (dot) dot.className = `status-dot ${status?.running ? 'online' : 'offline'}`;
                    if (txt) txt.textContent = status?.running ? `LAN :${status.port || 4242}` : 'LAN hors ligne';
                })
            ]);
        }

        boot();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAppShell);
    } else {
        initAppShell();
    }
})(typeof window !== 'undefined' ? window : globalThis);
