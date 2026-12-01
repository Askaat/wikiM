// ============================================================================
// Aether UI View : Gestion Multi-Comptes & Sessions JWT
// Fichier : Aether/src/ui/scripts/views/accounts-view.js
// ============================================================================

(function (global) {
    'use strict';

    function createAccountsView() {
        const Aether = global.Aether;

        function renderAccountsGrid() {
            const gridEl = document.getElementById('accounts-grid');
            if (!gridEl) return;

            const accounts = Aether.state.accounts || [];
            const cards = Aether.state.collection || [];

            const cardCountByAcc = new Map();
            for (const c of cards) {
                const id = c.account_id || c.sourceAccountId;
                if (id) cardCountByAcc.set(id, (cardCountByAcc.get(id) || 0) + 1);
            }

            if (accounts.length === 0) {
                gridEl.innerHTML = `<div class="muted-empty">Aucun compte configuré.</div>`;
                return;
            }

            const activeId = Aether.getActiveAccount()?.id;

            gridEl.innerHTML = accounts.map(acc => {
                const name = Aether.escapeHtml(acc.username || acc.authCache?.username || acc.label || acc.id);
                const roleLabel = acc.isMain ? 'Principal' : 'Alt';
                const roleClass = acc.isMain ? 'pill-accent' : 'pill-subtle';
                const isOnline = Boolean(acc.isAuthenticated ?? acc.authenticated);
                const packs = Number(acc.stats?.packs_remaining ?? 0);
                const wb = Number(acc.stats?.wikibidous_balance ?? 0);
                const cachedCount = cardCountByAcc.get(acc.id) || 0;
                const isActive = acc.id === activeId;

                return `
                    <article class="account-card ${isActive ? 'is-active' : ''}" data-acc-id="${Aether.escapeHtml(acc.id)}">
                        <div class="account-card-head">
                            <div>
                                <div class="account-card-title-row">
                                    <span class="status-dot ${isOnline ? 'online' : 'offline'}"></span>
                                    <h4>${name}</h4>
                                    <span class="pill ${roleClass}">${roleLabel}</span>
                                </div>
                                <span class="mine-meta">${Aether.escapeHtml(acc.id)} · ${isOnline ? 'Session active' : 'Reconnexion requise'}</span>
                            </div>
                        </div>

                        <div class="account-kpis">
                            <div class="acc-kpi">
                                <span class="label-xs">Packs</span>
                                <strong class="num">${packs}</strong>
                            </div>
                            <div class="acc-kpi">
                                <span class="label-xs">Wikibidous</span>
                                <strong class="num accent-gold">${Aether.formatWb(wb)}</strong>
                            </div>
                            <div class="acc-kpi">
                                <span class="label-xs">Cartes SQLite</span>
                                <strong class="num">${Aether.formatNumber(cachedCount)}</strong>
                            </div>
                        </div>

                        <div class="account-card-actions">
                            <button type="button" class="btn ${isOnline ? 'btn-secondary' : 'btn-primary'} btn-sm" data-acc-login="${Aether.escapeHtml(acc.id)}">
                                ${isOnline ? 'Rafraîchir Auth' : 'Se connecter'}
                            </button>
                            <button type="button" class="btn btn-secondary btn-sm" data-acc-activate="${Aether.escapeHtml(acc.id)}" ${isActive ? 'disabled' : ''}>
                                ${isActive ? 'Actif' : 'Activer'}
                            </button>
                            <button type="button" class="btn btn-ghost btn-sm" data-acc-wb="${Aether.escapeHtml(acc.id)}">Solde live</button>
                        </div>
                    </article>
                `;
            }).join('');

            gridEl.querySelectorAll('[data-acc-login]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const accountId = btn.dataset.accLogin;
                    btn.disabled = true;
                    try {
                        const updated = await Aether.invoke('accounts:login', accountId);
                        if (Array.isArray(updated)) {
                            Aether.state.accounts = updated;
                            Aether.onAccountsStateChanged?.();
                        }
                        Aether.toast('Session mise à jour.', 'success');
                    } catch (err) {
                        Aether.toast(`Connexion échouée : ${err.message}`, 'error');
                    } finally {
                        btn.disabled = false;
                    }
                });
            });

            gridEl.querySelectorAll('[data-acc-activate]').forEach(btn => {
                btn.addEventListener('click', () => {
                    Aether.state.activeAccountId = btn.dataset.accActivate;
                    Aether.onAccountsStateChanged?.();
                    Aether.toast('Compte actif changé.', 'info', 1800);
                });
            });

            gridEl.querySelectorAll('[data-acc-wb]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const accountId = btn.dataset.accWb;
                    btn.disabled = true;
                    try {
                        const res = await Aether.invoke('wikibidous:balance', { accountId });
                        const bal = Number(res?.balance ?? res?.wikibidous_balance ?? 0);
                        Aether.toast(`Solde live : ${Aether.formatWb(bal)}`, 'info');
                    } catch (err) {
                        Aether.toast(`Erreur solde : ${err.message}`, 'error');
                    } finally {
                        btn.disabled = false;
                    }
                });
            });
        }

        function init() {
            document.getElementById('btn-accounts-sync')?.addEventListener('click', async (e) => {
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                    const res = await Aether.invoke('packs:sync-all');
                    if (Array.isArray(res?.accounts)) {
                        Aether.state.accounts = res.accounts;
                        Aether.onAccountsStateChanged?.();
                    }
                    Aether.toast('Tous les comptes ont été synchronisés.', 'success');
                } catch (err) {
                    Aether.toast(`Erreur sync : ${err.message}`, 'error');
                } finally {
                    btn.disabled = false;
                }
            });

            document.getElementById('btn-account-add')?.addEventListener('click', async () => {
                const labelInput = document.getElementById('new-account-label');
                const label = (labelInput?.value || '').trim();
                if (!label) {
                    Aether.toast('Saisis un nom pour le compte Alt.', 'info');
                    return;
                }
                const id = `alt_${Date.now().toString(36)}`;
                try {
                    const accounts = await Aether.invoke('accounts:add', { id, label });
                    if (Array.isArray(accounts)) {
                        Aether.state.accounts = accounts;
                        Aether.onAccountsStateChanged?.();
                    }
                    if (labelInput) labelInput.value = '';
                    Aether.toast(`Compte "${label}" ajouté.`, 'success');
                } catch (err) {
                    Aether.toast(`Ajout échoué : ${err.message}`, 'error');
                }
            });
        }

        return {
            init,
            onShow: renderAccountsGrid,
            onAccountsUpdated: renderAccountsGrid,
            onCollectionUpdated: renderAccountsGrid
        };
    }

    global.Aether.views.accounts = createAccountsView();
})(typeof window !== 'undefined' ? window : globalThis);
