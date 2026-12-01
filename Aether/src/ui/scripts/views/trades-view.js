// ============================================================================
// Aether UI View : Smart Trades, Échanges Actifs & Bourse Café LAN
// Fichier : Aether/src/ui/scripts/views/trades-view.js
// ============================================================================

(function (global) {
    'use strict';

    function createTradesView() {
        const Aether = global.Aether;
        let activeTab = 'active';
        let lastCompareResult = null;

        function switchSubTab(tab) {
            activeTab = tab;
            document.querySelectorAll('#view-trades [data-trades-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.tradesTab === tab);
            });
            document.querySelectorAll('#view-trades .trades-pane').forEach(pane => {
                pane.hidden = pane.id !== `trades-pane-${tab}`;
            });

            if (tab === 'active') loadActiveTrades();
            if (tab === 'smart') populateAccountSelects();
            if (tab === 'lan') loadLanHub();
        }

        async function loadActiveTrades() {
            const listEl = document.getElementById('trades-active-list');
            if (!listEl) return;
            listEl.innerHTML = `<div class="muted-empty">Chargement des échanges en cours…</div>`;

            try {
                const mainAcc = Aether.getMainAccount();
                const res = await Aether.invoke('trades:list', { accountId: mainAcc?.id, active: true });
                const trades = Array.isArray(res) ? res : (res?.trades || []);
                const myUserId = mainAcc?.userId || mainAcc?.authCache?.userId || null;

                if (trades.length === 0) {
                    listEl.innerHTML = `<div class="muted-empty">Aucun échange actif pour le moment.</div>`;
                    return;
                }

                listEl.innerHTML = trades.map(trade => {
                    const initiatorName = Aether.escapeHtml(trade.initiator?.username || trade.initiator_username || 'Initiateur');
                    const recipientName = Aether.escapeHtml(trade.recipient?.username || trade.recipient_username || 'Destinataire');
                    const isMine = myUserId && trade.initiator_id === myUserId;
                    const items = Array.isArray(trade.items) ? trade.items : [];
                    const initWb = Number(trade.initiator_wikibidous || 0);
                    const recWb = Number(trade.recipient_wikibidous || 0);
                    const status = Aether.escapeHtml(trade.status || 'pending');
                    const when = Aether.escapeHtml(Aether.formatRelativeTime(trade.created_at));

                    return `
                        <article class="trade-row" data-trade-id="${Aether.escapeHtml(trade.id)}">
                            <div class="trade-row-main">
                                <div class="trade-row-head">
                                    <strong>${initiatorName} → ${recipientName}</strong>
                                    <span class="pill pill-subtle">${status}</span>
                                    <span class="mine-meta">${when}</span>
                                </div>
                                <div class="trade-row-sub">
                                    ${items.length} carte(s) • Offre ${Aether.formatWb(initWb)} ↔ Demande ${Aether.formatWb(recWb)}
                                </div>
                            </div>
                            <div class="trade-row-actions">
                                ${!isMine ? `
                                    <button type="button" class="btn btn-primary btn-sm" data-trade-action="accept">Accepter</button>
                                    <button type="button" class="btn btn-danger btn-sm" data-trade-action="reject">Refuser</button>
                                ` : `
                                    <button type="button" class="btn btn-danger btn-sm" data-trade-action="cancel">Annuler</button>
                                `}
                            </div>
                        </article>
                    `;
                }).join('');

                listEl.querySelectorAll('[data-trade-action]').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        const row = btn.closest('[data-trade-id]');
                        const tradeId = row?.dataset.tradeId;
                        const action = btn.dataset.tradeAction;
                        if (!tradeId) return;

                        btn.disabled = true;
                        try {
                            const prevCardIds = new Set((Aether.state.collection || []).map(c => String(c.user_card_id || c.id)));
                            await Aether.invoke('trades:respond', { accountId: mainAcc?.id, tradeId, action });
                            Aether.toast(`Échange mis à jour (${action}).`, 'success');
                            await loadActiveTrades();

                            if (action === 'accept') {
                                const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: true });
                                if (Array.isArray(fresh?.cards)) {
                                    Aether.state.collection = fresh.cards;
                                    Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                                    const received = fresh.cards.filter(c => !prevCardIds.has(String(c.user_card_id || c.id)));
                                    if (received.length > 0) {
                                        await Aether.bulkRecapModal?.openPreview?.({
                                            title: `Auto-Tagging post-échange (${received.length} carte${received.length > 1 ? 's' : ''})`,
                                            subtitle: 'Cartes reçues lors de l\'échange — vérifie et ajuste les tags avant d\'appliquer.',
                                            cards: received
                                        });
                                    }
                                }
                            }
                        } catch (err) {
                            Aether.toast(`Erreur échange : ${err.message}`, 'error');
                            btn.disabled = false;
                        }
                    });
                });
            } catch (err) {
                listEl.innerHTML = `<div class="error-banner">Erreur échanges : ${Aether.escapeHtml(err.message)}</div>`;
            }
        }

        function populateAccountSelects() {
            const selA = document.getElementById('smart-account-a');
            const selB = document.getElementById('smart-account-b');
            if (!selA || !selB) return;

            const accounts = Aether.state.accounts || [];
            if (accounts.length === 0) return;

            const opts = accounts.map(a => {
                const name = Aether.escapeHtml(a.username || a.authCache?.username || a.label || a.id);
                return `<option value="${Aether.escapeHtml(a.id)}">${name}</option>`;
            }).join('');

            const prevA = selA.value;
            const prevB = selB.value;
            selA.innerHTML = opts;
            selB.innerHTML = opts;

            selA.value = accounts.some(a => a.id === prevA) ? prevA : (Aether.getMainAccount()?.id || accounts[0].id);
            if (accounts.some(a => a.id === prevB) && prevB !== selA.value) {
                selB.value = prevB;
            } else {
                const second = accounts.find(a => a.id !== selA.value) || accounts[0];
                selB.value = second.id;
            }
        }

        async function loadFriendsList() {
            const friendsSel = document.getElementById('smart-friends-select');
            if (!friendsSel) return;
            try {
                const friends = await Aether.invoke('friends:get-main-friends', { force: false });
                const list = Array.isArray(friends) ? friends : [];
                friendsSel.innerHTML = `<option value="">Amis de ${Aether.escapeHtml(Aether.getMainAccount()?.label || 'Principal')} (${list.length})</option>` +
                    list.map(f => `<option value="${Aether.escapeHtml(f.username)}">${Aether.escapeHtml(f.username)}</option>`).join('');
            } catch (_) {}
        }

        async function runLocalCompare() {
            const srcId = document.getElementById('smart-account-a')?.value;
            const tgtId = document.getElementById('smart-account-b')?.value;
            const resEl = document.getElementById('smart-compare-result');
            if (!resEl || !srcId || !tgtId) return;

            if (srcId === tgtId) {
                Aether.toast('Sélectionnez deux comptes différents.', 'info');
                return;
            }

            resEl.innerHTML = `<div class="muted-empty">Analyse SQLite 0ms en cours…</div>`;
            try {
                const res = await Aether.invoke('trades:compare-local-accounts', {
                    sourceAccountId: srcId,
                    targetAccountId: tgtId
                });
                lastCompareResult = res;
                renderCompareResult(res, resEl);
            } catch (err) {
                resEl.innerHTML = `<div class="error-banner">${Aether.escapeHtml(err.message)}</div>`;
            }
        }

        function renderCompareResult(res, container) {
            const wp = res.winWinProposal || {};
            const fp = res.fastPath || {};
            const cA = fp.candidatesAtoB || [];
            const cB = fp.candidatesBtoA || [];
            const firstBatch = Array.isArray(wp.batches) ? wp.batches[0] : null;

            const renderSide = (list) => {
                if (list.length === 0) return `<div class="muted-empty">Aucune carte manquante disponible en doublon.</div>`;
                return list.slice(0, 15).map(c => `
                    <div class="compare-item">
                        <span class="rarity-pill" data-rarity="${Aether.escapeHtml(c.rarity || 'C')}">${Aether.escapeHtml(c.rarity || 'C')}</span>
                        <span class="compare-title">${Aether.escapeHtml(c.title)}</span>
                        <span class="compare-wb">${Aether.formatWb(c.estimated_wb || 0)}</span>
                    </div>
                `).join('');
            };

            container.innerHTML = `
                <div class="compare-summary-bar">
                    <span>Analyse <strong class="num">${fp.durationMs ?? 0} ms</strong></span>
                    <span>${Aether.escapeHtml(res.sourceAccount?.username)} donne : <strong class="num">${wp.giveCount || 0}</strong> (<span class="num accent-gold">${Aether.formatWb(wp.giveTotalWb || 0)}</span>)</span>
                    <span>${Aether.escapeHtml(res.targetAccount?.username)} donne : <strong class="num">${wp.receiveCount || 0}</strong> (<span class="num accent-gold">${Aether.formatWb(wp.receiveTotalWb || 0)}</span>)</span>
                    <span>Soulte : <strong class="num accent-gold">${Aether.formatWb(Math.abs(wp.netDiff || 0))}</strong></span>
                </div>
                <div class="compare-columns">
                    <div class="card-panel">
                        <h4>${Aether.escapeHtml(res.sourceAccount?.username)} → ${Aether.escapeHtml(res.targetAccount?.username)} (${cA.length})</h4>
                        ${renderSide(cA)}
                    </div>
                    <div class="card-panel">
                        <h4>${Aether.escapeHtml(res.targetAccount?.username)} → ${Aether.escapeHtml(res.sourceAccount?.username)} (${cB.length})</h4>
                        ${renderSide(cB)}
                    </div>
                </div>
                <div class="compare-actions">
                    <button type="button" class="btn btn-secondary" id="btn-smart-simulate" ${!firstBatch ? 'disabled' : ''}>Simuler l'échange</button>
                    <button type="button" class="btn btn-primary" id="btn-smart-send" ${!firstBatch ? 'disabled' : ''}>Envoyer la proposition</button>
                </div>
            `;

            const runExec = async (simulate) => {
                if (!firstBatch) return;
                if (!simulate) {
                    const ok = await Aether.openConfirm(
                        'Envoyer l\'échange Win-Win',
                        `Envoyer une offre officielle de ${firstBatch.items?.length || 0} cartes entre ${res.sourceAccount?.username} et ${res.targetAccount?.username} ?`,
                        'Envoyer',
                        false
                    );
                    if (!ok) return;
                }
                try {
                    const out = await Aether.invoke('trades:execute-alt-trade', {
                        sourceAccountId: res.sourceAccount.id,
                        tradePayload: firstBatch,
                        simulate
                    });
                    Aether.toast(out?.message || (simulate ? 'Simulation OK.' : 'Échange envoyé !'), 'success');
                } catch (err) {
                    Aether.toast(`Échec échange : ${err.message}`, 'error');
                }
            };

            document.getElementById('btn-smart-simulate')?.addEventListener('click', () => runExec(true));
            document.getElementById('btn-smart-send')?.addEventListener('click', () => runExec(false));
        }

        async function loadLanHub() {
            const urlEl = document.getElementById('lan-server-url');
            const statusEl = document.getElementById('lan-server-status');
            const qrEl = document.getElementById('lan-qr-box');
            const matrixEl = document.getElementById('lan-cafe-matrix');

            try {
                const [status, matrix] = await Promise.all([
                    Aether.invoke('lan:status'),
                    Aether.invoke('lan:cafe-matrix')
                ]);

                Aether.state.lanStatus = status;
                if (statusEl) {
                    statusEl.textContent = status?.running ? 'Hub Wi-Fi Actif (:4242)' : 'Arrêté';
                    statusEl.className = `pill ${status?.running ? 'pill-emerald' : 'pill-rose'}`;
                }
                if (urlEl) urlEl.value = status?.lanUrl || 'http://127.0.0.1:4242';
                if (qrEl && status?.qrCode?.dataUrl) {
                    qrEl.innerHTML = `<img src="${Aether.escapeHtml(status.qrCode.dataUrl)}" alt="QR Code LAN Café">`;
                }

                if (matrixEl) {
                    const participants = matrix?.participants || [];
                    const proposals = matrix?.pendingProposals || [];

                    const pHtml = participants.length === 0
                        ? `<div class="muted-empty">Aucun collègue connecté sur le Wi-Fi local.</div>`
                        : participants.map(p => `
                            <div class="mine-row">
                                <strong>${Aether.escapeHtml(p.username)}</strong>
                                <span class="pill pill-subtle">${p.isHost ? 'Hôte' : 'Collègue'}</span>
                                <span class="mine-meta">${p.tradeableCount || 0} échangeables</span>
                            </div>
                        `).join('');

                    const propHtml = proposals.length === 0
                        ? `<div class="muted-empty">Aucune proposition LAN en attente.</div>`
                        : proposals.map(prop => {
                            const offeredCount = prop.calculation?.colleagueStats?.count ?? (prop.offeredCards || []).length;
                            const requestedCount = prop.calculation?.hostStats?.count ?? (prop.requestedCards || []).length;
                            return `
                            <div class="mine-row">
                                <div class="mine-main">
                                    <strong>${Aether.escapeHtml(prop.colleague?.username || 'Collègue')}</strong>
                                    <span class="mine-meta">${offeredCount} ↔ ${requestedCount} cartes</span>
                                </div>
                                <button type="button" class="btn btn-primary btn-sm" data-lan-exec="${Aether.escapeHtml(prop.id)}">Exécuter</button>
                            </div>
                        `;
                        }).join('');

                    matrixEl.innerHTML = `
                        <div class="card-panel">
                            <h4>Participants (${participants.length})</h4>
                            ${pHtml}
                        </div>
                        <div class="card-panel">
                            <h4>Propositions LAN reçues (${proposals.length})</h4>
                            ${propHtml}
                        </div>
                    `;

                    matrixEl.querySelectorAll('[data-lan-exec]').forEach(btn => {
                        btn.addEventListener('click', async () => {
                            btn.disabled = true;
                            try {
                                const prevCardIds = new Set((Aether.state.collection || []).map(c => String(c.user_card_id || c.id)));
                                await Aether.invoke('lan:execute-proposal', btn.dataset.lanExec);
                                Aether.toast('Proposition LAN exécutée !', 'success');
                                await loadLanHub();
                                const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: true });
                                if (Array.isArray(fresh?.cards)) {
                                    Aether.state.collection = fresh.cards;
                                    Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                                    const received = fresh.cards.filter(c => !prevCardIds.has(String(c.user_card_id || c.id)));
                                    if (received.length > 0) {
                                        await Aether.bulkRecapModal?.openPreview?.({
                                            title: `Auto-Tagging post-échange LAN (${received.length} carte${received.length > 1 ? 's' : ''})`,
                                            subtitle: 'Cartes reçues via le Hub LAN — vérifie et ajuste les tags avant d\'appliquer.',
                                            cards: received
                                        });
                                    }
                                }
                            } catch (err) {
                                Aether.toast(`Erreur LAN : ${err.message}`, 'error');
                                btn.disabled = false;
                            }
                        });
                    });
                }
            } catch (err) {
                if (matrixEl) matrixEl.innerHTML = `<div class="error-banner">${Aether.escapeHtml(err.message)}</div>`;
            }
        }

        function init() {
            document.querySelectorAll('#view-trades [data-trades-tab]').forEach(btn => {
                btn.addEventListener('click', () => switchSubTab(btn.dataset.tradesTab));
            });

            document.getElementById('btn-trades-active-refresh')?.addEventListener('click', loadActiveTrades);
            document.getElementById('btn-smart-compare')?.addEventListener('click', runLocalCompare);

            document.getElementById('btn-verify-pseudo')?.addEventListener('click', async () => {
                const input = document.getElementById('smart-verify-input');
                const out = document.getElementById('smart-verify-result');
                const pseudo = (input?.value || '').trim();
                if (!out) return;
                try {
                    const res = await Aether.invoke('friends:verify-pseudo', pseudo);
                    out.textContent = res?.verified ? res.message : (res?.error || 'Introuvable');
                    out.className = `verify-status ${res?.verified ? 'ok' : 'fail'}`;
                } catch (err) {
                    out.textContent = err.message;
                    out.className = 'verify-status fail';
                }
            });

            document.getElementById('smart-friends-select')?.addEventListener('change', (e) => {
                const input = document.getElementById('smart-verify-input');
                if (input && e.target.value) input.value = e.target.value;
            });

            document.getElementById('btn-lan-copy-url')?.addEventListener('click', () => {
                const url = document.getElementById('lan-server-url')?.value;
                if (url && global.navigator?.clipboard) {
                    global.navigator.clipboard.writeText(url).then(() => {
                        Aether.toast('URL LAN copiée !', 'info', 2000);
                    }).catch(() => {});
                }
            });

            document.getElementById('btn-lan-refresh')?.addEventListener('click', loadLanHub);
        }

        function onAccountsUpdated() {
            populateAccountSelects();
        }

        function onShow() {
            populateAccountSelects();
            loadFriendsList();
            switchSubTab(activeTab);
        }

        function onLanEvent() {
            if (Aether.state.activeView === 'trades' && activeTab === 'lan') {
                loadLanHub();
            }
        }

        return { init, onShow, onAccountsUpdated, onLanEvent };
    }

    global.Aether.views.trades = createTradesView();
})(typeof window !== 'undefined' ? window : globalThis);
