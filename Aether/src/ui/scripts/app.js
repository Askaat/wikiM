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

            document.querySelectorAll('#sidebar .nav-item').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.view === viewName);
            });

            const titleEl = document.getElementById('topbar-view-title');
            if (titleEl) titleEl.textContent = VIEW_TITLES[viewName];

            Aether.views[viewName]?.onShow?.();
        }

        function refreshGlobalSummaries() {
            const accounts = Aether.state.accounts || [];
            let totalWb = 0;
            let totalPacks = 0;

            for (const acc of accounts) {
                totalWb += Number(acc.stats?.wikibidous_balance ?? 0);
                totalPacks += Number(acc.stats?.packs_remaining ?? 0);
            }

            const wbEl = document.getElementById('top-total-wb');
            const packsEl = document.getElementById('top-total-packs');
            const activeEl = document.getElementById('sidebar-active-account');
            const sqliteEl = document.getElementById('sidebar-sqlite-count');

            if (wbEl) wbEl.textContent = Aether.formatWb(totalWb);
            if (packsEl) packsEl.textContent = Aether.formatNumber(totalPacks);

            const activeAcc = Aether.getActiveAccount();
            if (activeEl) activeEl.textContent = activeAcc?.authCache?.username || activeAcc?.label || '—';
            if (sqliteEl) sqliteEl.textContent = `${Aether.formatNumber((Aether.state.collection || []).length)} cartes`;
        }

        Aether.onAccountsStateChanged = () => {
            if (!Aether.state.activeAccountId || !Aether.state.accounts.some(a => a.id === Aether.state.activeAccountId)) {
                Aether.state.activeAccountId = Aether.getMainAccount()?.id || null;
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
            document.querySelectorAll('#sidebar .nav-item').forEach(btn => {
                btn.addEventListener('click', () => switchView(btn.dataset.view));
            });

            document.getElementById('btn-top-sync')?.addEventListener('click', async (e) => {
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                    const res = await Aether.invoke('packs:sync-all');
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
            notifBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!notifPopover) return;
                const willOpen = notifPopover.hidden;
                notifPopover.hidden = !willOpen;
                if (willOpen) loadNotifications();
            });

            document.getElementById('btn-notif-refresh')?.addEventListener('click', (e) => {
                e.stopPropagation();
                loadNotifications();
            });

            document.addEventListener('click', (e) => {
                if (notifPopover && !notifPopover.hidden && !e.target.closest('.notif-anchor')) {
                    notifPopover.hidden = true;
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    if (notifPopover) notifPopover.hidden = true;
                    Aether.priceModal?.close?.();
                    const tagModal = document.getElementById('tag-modal');
                    if (tagModal) tagModal.hidden = true;
                    const confirmCancel = document.getElementById('btn-confirm-cancel');
                    const confirmModal = document.getElementById('confirm-modal');
                    if (confirmModal && !confirmModal.hidden) confirmCancel?.click();
                }

                if (e.altKey) {
                    const map = { '1': 'packs', '2': 'collection', '3': 'market', '4': 'trades', '5': 'accounts' };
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
                    Aether.state.accounts = accounts;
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
                Aether.toast(`${info?.username || 'Collègue'} connecté au Hub LAN`, 'info', 2200);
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
