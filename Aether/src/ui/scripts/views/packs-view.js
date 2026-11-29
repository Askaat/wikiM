// ============================================================================
// Aether UI View : Pack Opener Studio
// Fichier : Aether/src/ui/scripts/views/packs-view.js
// ============================================================================

(function (global) {
    'use strict';

    const PACK_REGEN_MS = 3 * 60 * 60 * 1000;

    function createPacksView() {
        const Aether = global.Aether;
        let isOpening = false;
        let revealQueue = [];
        let revealIdx = 0;
        let sessionCards = [];
        let openingLog = [];
        let timerHandle = null;

        function getAccountId() {
            return Aether.getActiveAccount()?.id || Aether.getMainAccount()?.id || null;
        }

        function setBusy(busy, label = '') {
            isOpening = busy;
            for (const id of ['btn-open-1', 'btn-open-5', 'btn-open-account-all', 'btn-open-all-accounts', 'btn-packs-sync']) {
                const btn = document.getElementById(id);
                if (btn) btn.disabled = busy;
            }
            const progressWrap = document.getElementById('packs-progress-wrap');
            const progressLabel = document.getElementById('packs-progress-label');
            if (progressWrap) progressWrap.hidden = !busy;
            if (progressLabel && label) progressLabel.textContent = label;
        }

        function renderAccountsStrip() {
            const strip = document.getElementById('packs-accounts-strip');
            if (!strip) return;
            const accounts = Aether.state.accounts || [];
            if (accounts.length === 0) {
                strip.innerHTML = `<span class="muted-empty">Chargement des comptes…</span>`;
                return;
            }

            const selectedId = getAccountId();
            strip.innerHTML = accounts.map(acc => {
                const active = acc.id === selectedId;
                const packs = Number(acc.stats?.packs_remaining ?? acc.packs_remaining ?? 0);
                const name = Aether.escapeHtml(acc.authCache?.username || acc.label || acc.id);
                const roleTag = acc.isMain ? '★' : 'ALT';
                return `
                    <button type="button" class="account-pill ${active ? 'active' : ''}" data-pack-account="${Aether.escapeHtml(acc.id)}">
                        <span class="status-dot ${acc.isAuthenticated ? 'online' : 'offline'}"></span>
                        <span class="pill-role">${roleTag}</span>
                        <span class="pill-name">${name}</span>
                        <span class="pill-count">${packs}</span>
                    </button>
                `;
            }).join('');
        }

        function updateStageStats() {
            const acc = Aether.getActiveAccount();
            const packsEl = document.getElementById('stage-packs-remaining');
            const pityEl = document.getElementById('stage-pity-counter');
            const wbEl = document.getElementById('stage-account-wb');
            const nameEl = document.getElementById('stage-account-name');
            const regenEl = document.getElementById('stage-regen-timer');

            const stats = acc?.stats || {};
            const packs = Number(stats.packs_remaining ?? 0);
            const wb = Number(stats.wikibidous_balance ?? 0);
            const pity = Number(stats.pity_counter ?? 0);

            if (nameEl) nameEl.textContent = acc?.authCache?.username || acc?.label || 'Compte';
            if (packsEl) packsEl.textContent = String(packs);
            if (pityEl) pityEl.textContent = `${pity} pity`;
            if (wbEl) wbEl.textContent = Aether.formatWb(wb);

            if (regenEl) {
                const lastRegen = stats.packs_last_regen_at ? new Date(stats.packs_last_regen_at).getTime() : 0;
                if (lastRegen && Number.isFinite(lastRegen)) {
                    const nextAt = lastRegen + PACK_REGEN_MS;
                    if (nextAt > Date.now()) {
                        regenEl.textContent = Aether.formatCountdown(nextAt);
                    } else {
                        regenEl.textContent = 'Prêt';
                    }
                } else {
                    regenEl.textContent = '—';
                }
            }
        }

        function renderRevealDeck() {
            const stage = document.getElementById('packs-reveal-stage');
            if (!stage) return;

            if (revealQueue.length === 0) {
                stage.innerHTML = `
                    <div class="reveal-empty">
                        <div class="reveal-empty-icon">✦</div>
                        <p>Ouvre un booster pour révéler tes cartes ici.</p>
                        <span class="muted-hint">Raccourcis : Espace / Flèche droite pour avancer</span>
                    </div>
                `;
                return;
            }

            const card = revealQueue[Math.min(revealIdx, revealQueue.length - 1)];
            const title = Aether.escapeHtml(card.title || card.wikipedia_title || 'Carte');
            const rarity = Aether.escapeHtml(String(card.rarity || 'C').toUpperCase());
            const category = Aether.escapeHtml(card.category || 'WikiMasters');
            const imgHtml = card.image_url
                ? `<img src="${Aether.escapeHtml(card.image_url)}" alt="${title}">`
                : `<div class="reveal-thumb-fallback">${Aether.escapeHtml(title.slice(0, 2).toUpperCase())}</div>`;

            stage.innerHTML = `
                <div class="reveal-card-showcase" data-rarity="${rarity}">
                    <div class="reveal-media">
                        ${imgHtml}
                        <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                        ${card.is_shiny ? '<span class="pill pill-shiny">✦ Shiny</span>' : ''}
                    </div>
                    <div class="reveal-info">
                        <div class="reveal-counter">Carte ${revealIdx + 1} / ${revealQueue.length}</div>
                        <h3 class="reveal-title">${title}</h3>
                        <p class="reveal-cat">${category} • ATK ${Number(card.attack ?? card.atk ?? 0)} / DEF ${Number(card.defense ?? card.def ?? 0)}</p>
                        <div class="reveal-actions">
                            <button type="button" class="btn btn-ghost" id="btn-reveal-prev" ${revealIdx <= 0 ? 'disabled' : ''}>← Précédente</button>
                            <button type="button" class="btn btn-primary" id="btn-reveal-next">${revealIdx + 1 >= revealQueue.length ? 'Terminer' : 'Suivante →'}</button>
                            <button type="button" class="btn btn-ghost" id="btn-reveal-inspect">Historique prix</button>
                        </div>
                    </div>
                </div>
            `;

            document.getElementById('btn-reveal-prev')?.addEventListener('click', () => stepReveal(-1));
            document.getElementById('btn-reveal-next')?.addEventListener('click', () => stepReveal(1));
            document.getElementById('btn-reveal-inspect')?.addEventListener('click', () => {
                Aether.priceModal?.open(card);
            });
        }

        function stepReveal(delta) {
            if (revealQueue.length === 0) return;
            if (delta > 0 && revealIdx + 1 >= revealQueue.length) {
                revealQueue = [];
                revealIdx = 0;
                renderRevealDeck();
                return;
            }
            revealIdx = Math.max(0, Math.min(revealQueue.length - 1, revealIdx + delta));
            renderRevealDeck();
        }

        function renderSessionRecap() {
            const grid = document.getElementById('packs-session-recap');
            const countEl = document.getElementById('packs-session-count');
            if (countEl) countEl.textContent = `${sessionCards.length} tirées`;
            if (!grid) return;

            if (sessionCards.length === 0) {
                grid.innerHTML = `<div class="muted-empty">Aucune carte tirée durant cette session.</div>`;
                return;
            }

            const sorted = [...sessionCards].sort((a, b) => Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity));
            grid.innerHTML = sorted.slice(0, 60).map((c, idx) => {
                const rarity = Aether.escapeHtml(String(c.rarity || 'C').toUpperCase());
                const title = Aether.escapeHtml(c.title || c.wikipedia_title || 'Carte');
                return `
                    <button type="button" class="recap-card-chip" data-rarity="${rarity}" data-recap-idx="${idx}">
                        <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                        ${c.is_shiny ? '<span class="badge-shiny">✦</span>' : ''}
                        <span class="recap-card-title">${title}</span>
                    </button>
                `;
            }).join('');

            grid.querySelectorAll('.recap-card-chip').forEach((btn, i) => {
                btn.addEventListener('click', () => Aether.priceModal?.open(sorted[i]));
            });
        }

        function appendLogEntry(accountLabel, pulls) {
            const cards = pulls.flatMap(p => Array.isArray(p?.cards) ? p.cards : []);
            const best = cards.reduce((top, c) =>
                (!top || Aether.getRarityRank(c.rarity) > Aether.getRarityRank(top.rarity)) ? c : top
            , null);

            openingLog.unshift({
                time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                accountLabel,
                packsCount: pulls.length,
                cardsCount: cards.length,
                bestRarity: best?.rarity || '—',
                bestTitle: best?.title || best?.wikipedia_title || 'Aucune'
            });
            openingLog = openingLog.slice(0, 25);

            const logEl = document.getElementById('packs-opening-log');
            if (!logEl) return;
            logEl.innerHTML = openingLog.map(item => `
                <div class="log-row">
                    <span class="log-time">${Aether.escapeHtml(item.time)}</span>
                    <span class="log-acc">${Aether.escapeHtml(item.accountLabel)}</span>
                    <span class="log-info">${item.packsCount} pack(s) • Top : <strong class="rarity-text" data-rarity="${Aether.escapeHtml(item.bestRarity)}">[${Aether.escapeHtml(item.bestRarity)}]</strong> ${Aether.escapeHtml(item.bestTitle)}</span>
                </div>
            `).join('');
        }

        async function openPacksForAccount(accountId, count) {
            if (isOpening || !accountId) return;
            const acc = Aether.state.accounts.find(a => a.id === accountId);
            const accName = acc?.authCache?.username || acc?.label || accountId;
            setBusy(true, `Ouverture de ${count} pack(s) sur ${accName}…`);

            try {
                const pulls = await Aether.invoke('packs:open', { accountId, count });
                const newCards = (pulls || []).flatMap(p => Array.isArray(p?.cards) ? p.cards : []).map(c => ({
                    ...c,
                    account_id: accountId,
                    sourceAccountId: accountId,
                    owner_username: accName
                }));

                if (newCards.length > 0) {
                    revealQueue = newCards;
                    revealIdx = 0;
                    sessionCards = [...newCards, ...sessionCards];
                    renderRevealDeck();
                    renderSessionRecap();
                }

                appendLogEntry(accName, pulls || []);
                Aether.toast(`${newCards.length} carte(s) tirée(s) sur ${accName} !`, 'success');

                await syncAllPacks(false);
                const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                if (fresh?.cards) {
                    Aether.state.collection = fresh.cards;
                    Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                }
            } catch (err) {
                Aether.toast(`Erreur ouverture : ${err.message}`, 'error', 4500);
            } finally {
                setBusy(false);
            }
        }

        async function openAllAccountsSequentially() {
            if (isOpening) return;
            const targets = (Aether.state.accounts || []).filter(a => Number(a.stats?.packs_remaining || 0) > 0);
            if (targets.length === 0) {
                Aether.toast('Aucun pack disponible sur les comptes connectés.', 'info');
                return;
            }

            const ok = await Aether.openConfirm(
                'Ouverture Multi-Comptes',
                `Ouvrir tous les packs disponibles sur ${targets.length} compte(s) ? (Cadence anti-ban respectée automatiquement)`,
                'Lancer l\'ouverture',
                false
            );
            if (!ok) return;

            setBusy(true, `Préparation de l'ouverture sur ${targets.length} comptes…`);
            try {
                for (const acc of targets) {
                    const remaining = Number(acc.stats?.packs_remaining || 0);
                    if (remaining <= 0) continue;
                    const accName = acc.authCache?.username || acc.label || acc.id;
                    const lbl = document.getElementById('packs-progress-label');
                    if (lbl) lbl.textContent = `Ouverture ${remaining} pack(s) — ${accName}`;

                    const pulls = await Aether.invoke('packs:open', { accountId: acc.id, count: remaining });
                    const pulled = (pulls || []).flatMap(p => Array.isArray(p?.cards) ? p.cards : []).map(c => ({
                        ...c,
                        account_id: acc.id,
                        sourceAccountId: acc.id,
                        owner_username: accName
                    }));
                    sessionCards = [...pulled, ...sessionCards];
                    if (pulled.length > 0) {
                        revealQueue = pulled;
                        revealIdx = 0;
                    }
                    appendLogEntry(accName, pulls || []);
                }
                renderRevealDeck();
                renderSessionRecap();
                Aether.toast('Ouverture multi-comptes terminée !', 'success');
                await syncAllPacks(false);
                const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                if (fresh?.cards) {
                    Aether.state.collection = fresh.cards;
                    Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                }
            } catch (err) {
                Aether.toast(`Interrompu : ${err.message}`, 'error', 4500);
            } finally {
                setBusy(false);
            }
        }

        async function syncAllPacks(showToast = true) {
            try {
                const res = await Aether.invoke('packs:sync-all');
                if (Array.isArray(res?.accounts)) {
                    Aether.state.accounts = res.accounts;
                    Aether.onAccountsStateChanged?.();
                }
                if (showToast) Aether.toast('Packs et soldes synchronisés.', 'success', 2200);
            } catch (err) {
                if (showToast) Aether.toast(`Sync packs échouée : ${err.message}`, 'error');
            }
        }

        function init() {
            document.getElementById('packs-accounts-strip')?.addEventListener('click', (e) => {
                const pill = e.target.closest('[data-pack-account]');
                if (!pill || isOpening) return;
                Aether.state.activeAccountId = pill.dataset.packAccount;
                renderAccountsStrip();
                updateStageStats();
            });

            document.getElementById('btn-open-1')?.addEventListener('click', () => openPacksForAccount(getAccountId(), 1));
            document.getElementById('btn-open-5')?.addEventListener('click', () => openPacksForAccount(getAccountId(), 5));
            document.getElementById('btn-open-account-all')?.addEventListener('click', () => {
                const acc = Aether.getActiveAccount();
                const rem = Number(acc?.stats?.packs_remaining || 0);
                if (rem <= 0) {
                    Aether.toast('Aucun pack restant sur ce compte.', 'info');
                    return;
                }
                openPacksForAccount(acc.id, rem);
            });
            document.getElementById('btn-open-all-accounts')?.addEventListener('click', openAllAccountsSequentially);
            document.getElementById('btn-packs-sync')?.addEventListener('click', () => syncAllPacks(true));
            document.getElementById('btn-packs-turnstile')?.addEventListener('click', async () => {
                const accId = getAccountId();
                try {
                    const ok = await Aether.invoke('turnstile:solve', accId);
                    Aether.toast(ok ? 'Vérification Turnstile validée.' : 'Vérification annulée.', ok ? 'success' : 'info');
                } catch (err) {
                    Aether.toast(`Turnstile : ${err.message}`, 'error');
                }
            });

            document.addEventListener('keydown', (e) => {
                if (Aether.state.activeView !== 'packs' || revealQueue.length === 0) return;
                if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
                if (e.key === 'ArrowRight' || e.key === ' ') {
                    e.preventDefault();
                    stepReveal(1);
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    stepReveal(-1);
                }
            });

            timerHandle = setInterval(() => {
                if (Aether.state.activeView === 'packs') updateStageStats();
            }, 1000);

            renderRevealDeck();
            renderSessionRecap();
        }

        function onPullProgress(data) {
            if (!data) return;
            const fill = document.getElementById('packs-progress-fill');
            const label = document.getElementById('packs-progress-label');
            const pct = data.total > 0 ? Math.min(100, Math.round((data.current / data.total) * 100)) : 0;
            if (fill) fill.style.width = `${pct}%`;
            if (label) label.textContent = `Pack ${data.current} / ${data.total} ouvert…`;
        }

        function onAccountsUpdated() {
            renderAccountsStrip();
            updateStageStats();
        }

        function onShow() {
            renderAccountsStrip();
            updateStageStats();
        }

        return { init, onShow, onAccountsUpdated, onPullProgress };
    }

    global.Aether.views.packs = createPacksView();
})(typeof window !== 'undefined' ? window : globalThis);
