// ============================================================================
// Aether UI View : Pack Opener Studio (10m Regen, Dynamic Account Mode & Unified Batches)
// Fichier : Aether/src/ui/scripts/views/packs-view.js
// ============================================================================

(function (global) {
    'use strict';

    const PACK_REGEN_MS = 10 * 60 * 1000; // 10 minutes par paquet (1h40 pour 10/10)
    const MAX_PACKS_PER_ACCOUNT = 10;

    function createPacksView() {
        const Aether = global.Aether;
        let isOpening = false;
        let openingBurstId = 0;
        let multiOpenProgress = null;
        let revealQueue = [];
        let revealIdx = 0;
        let sessionCards = [];
        let timerHandle = null;
        let lastAutoRegenSyncAt = 0;

        function getAccountId() {
            return Aether.getActiveAccount()?.id || Aether.getMainAccount()?.id || null;
        }

        function computeRegenForAccount(acc, now = Date.now()) {
            const stats = acc?.stats || {};
            const freezeRegen = Aether.isAccountOpening?.(acc?.id) || false;
            if (typeof Aether.computePackRegen === 'function') {
                return Aether.computePackRegen(stats, now, { freezeRegen });
            }
            return { effectivePacks: Math.max(0, Number(stats.packs_remaining ?? 0)), gained: 0, label: '—', shouldSync: false };
        }

        function beginOpeningBurst(accountIds = []) {
            openingBurstId++;
            const now = Date.now();
            if (!Aether.state.openingAccountIds) {
                Aether.state.openingAccountIds = new Set();
            }
            Aether.state.openingAccountIds.clear();

            for (const id of accountIds) {
                if (!id) continue;
                const acc = (Aether.state.accounts || []).find(a => a.id === id);
                if (acc) {
                    const regen = Aether.computePackRegen
                        ? Aether.computePackRegen(acc.stats || {}, now, { freezeRegen: false })
                        : { effectivePacks: Math.max(0, Number(acc.stats?.packs_remaining ?? 0)), gained: 0 };
                    acc.stats = { ...(acc.stats || {}), packs_remaining: regen.effectivePacks };
                    if (regen.gained > 0 && acc.stats.packs_last_regen_at) {
                        const rawTs = new Date(acc.stats.packs_last_regen_at).getTime();
                        if (Number.isFinite(rawTs)) {
                            acc.stats.packs_last_regen_at = new Date(rawTs + regen.gained * PACK_REGEN_MS).toISOString();
                        }
                    }
                }
                Aether.state.openingAccountIds.add(id);
            }
        }

        function endOpeningBurst() {
            Aether.state.openingAccountIds?.clear?.();
            multiOpenProgress = null;
        }

        function setBusy(busy, label = '') {
            isOpening = busy;
            for (const id of ['btn-open-1', 'btn-open-account-all', 'btn-open-all-accounts', 'btn-packs-sync', 'btn-booster-visual-open']) {
                const btn = document.getElementById(id);
                if (btn) btn.disabled = busy;
            }
            const progressWrap = document.getElementById('packs-progress-wrap');
            const progressLabel = document.getElementById('packs-progress-label');
            const progressFill = document.getElementById('packs-progress-fill');
            if (progressWrap) progressWrap.hidden = !busy;
            if (!busy && progressFill) progressFill.style.width = '0%';
            if (progressLabel && label) progressLabel.textContent = label;
        }

        function renderSegmentedBar(el, filledCount, totalSlots = 10) {
            if (!el) return;
            const clamped = Math.max(0, Math.min(totalSlots, Math.round(filledCount)));
            if (el.dataset.filled === String(clamped) && el.dataset.total === String(totalSlots)) {
                return;
            }
            el.dataset.filled = String(clamped);
            el.dataset.total = String(totalSlots);
            let html = '';
            for (let i = 0; i < totalSlots; i++) {
                html += `<span class="segmented-bar-cell ${i < clamped ? 'filled' : ''}"></span>`;
            }
            el.innerHTML = html;
        }

        function updateStageStats() {
            const isAll = Aether.isAllAccountsMode?.() || Aether.state.activeAccountId === 'ALL';
            const accounts = Aether.state.accounts || [];
            const now = Date.now();

            const leftSingle = document.getElementById('packs-left-single');
            const leftGlobal = document.getElementById('packs-left-global');
            const ctaSingle = document.getElementById('packs-cta-single');
            const ctaGlobal = document.getElementById('packs-cta-global');
            const heroTitle = document.getElementById('packs-hero-title');
            const heroSub = document.getElementById('packs-hero-subtitle');

            if (leftSingle) leftSingle.hidden = isAll;
            if (leftGlobal) leftGlobal.hidden = !isAll;
            if (ctaSingle) ctaSingle.hidden = isAll;
            if (ctaGlobal) ctaGlobal.hidden = !isAll;

            if (isAll) {
                let totalPacks = 0;
                let totalWb = 0;
                let readyAccounts = 0;
                let anyShouldSync = false;

                for (const a of accounts) {
                    const regen = computeRegenForAccount(a, now);
                    totalPacks += regen.effectivePacks;
                    totalWb += Number(a.stats?.wikibidous_balance ?? 0);
                    if (regen.effectivePacks > 0) readyAccounts++;
                    if (regen.shouldSync) anyShouldSync = true;
                }

                const maxCap = Math.max(10, accounts.length * MAX_PACKS_PER_ACCOUNT);
                const gCountEl = document.getElementById('packs-global-count');
                const gCapEl = document.getElementById('packs-global-cap');
                const gBarEl = document.getElementById('packs-global-segmented-bar');
                const gReadyEl = document.getElementById('packs-global-ready-meta');
                const gAccCountEl = document.getElementById('packs-global-accounts-count');
                const gWbEl = document.getElementById('packs-global-wb');
                const openAllAccsBtn = document.getElementById('btn-open-all-accounts');

                if (gCountEl) gCountEl.textContent = Aether.formatNumber(totalPacks);
                if (gCapEl) gCapEl.textContent = `/ ${Aether.formatNumber(maxCap)}`;
                renderSegmentedBar(gBarEl, maxCap > 0 ? (totalPacks / maxCap) * 10 : 0, 10);
                if (gReadyEl && gReadyEl.dataset.readyKey !== String(readyAccounts)) {
                    gReadyEl.dataset.readyKey = String(readyAccounts);
                    gReadyEl.innerHTML = `<strong class="num">${readyAccounts}</strong> compte${readyAccounts > 1 ? 's' : ''} avec paquets prêts`;
                }
                if (gAccCountEl) gAccCountEl.textContent = `${accounts.length} compte${accounts.length > 1 ? 's' : ''}`;
                if (gWbEl) gWbEl.textContent = Aether.formatWb(totalWb);
                if (openAllAccsBtn && !isOpening) {
                    openAllAccsBtn.textContent = totalPacks > 0
                        ? `Ouvrir sur tous les comptes (${totalPacks}) →`
                        : 'Ouvrir sur tous les comptes →';
                }
                if (heroTitle && revealQueue.length === 0) heroTitle.textContent = 'Ouverture globale';
                if (heroSub && revealQueue.length === 0) heroSub.textContent = 'Ouvrez toute votre réserve multi-comptes en une seule opération.';

                if (anyShouldSync && !isOpening && (now - lastAutoRegenSyncAt > 30000)) {
                    lastAutoRegenSyncAt = now;
                    syncAllPacks(false);
                }
                return;
            }

            // Mode Compte Individuel
            const acc = Aether.getActiveAccount();
            const stats = acc?.stats || {};
            const regen = computeRegenForAccount(acc, now);
            const packs = regen.effectivePacks;
            const wb = Number(stats.wikibidous_balance ?? 0);
            const pity = Number(stats.pity_counter ?? 0);

            const packsEl = document.getElementById('stage-packs-remaining');
            const pityEl = document.getElementById('stage-pity-counter');
            const wbEl = document.getElementById('stage-account-wb');
            const nameEl = document.getElementById('stage-account-name');
            const regenEl = document.getElementById('stage-regen-timer');
            const segBarEl = document.getElementById('packs-segmented-bar');
            const openAllBtn = document.getElementById('btn-open-account-all');

            if (nameEl) nameEl.textContent = acc?.username || acc?.authCache?.username || acc?.label || 'Compte';
            if (packsEl) packsEl.textContent = String(packs);
            if (pityEl) pityEl.textContent = `${pity} pity`;
            if (wbEl) wbEl.textContent = Aether.formatWb(wb);
            if (regenEl) regenEl.textContent = regen.label;
            renderSegmentedBar(segBarEl, packs, 10);

            if (openAllBtn && !isOpening) {
                openAllBtn.textContent = packs > 1 ? `Tout ouvrir (${packs})` : 'Tout ouvrir';
            }
            if (heroTitle && revealQueue.length === 0) heroTitle.textContent = 'Ouvrir un paquet';
            if (heroSub && revealQueue.length === 0) heroSub.textContent = 'Découvrez 5 nouvelles cartes Wikipédia.';

            // Si un palier de 10 min vient d'être franchi, resynchroniser silencieusement avec Supabase
            if (regen.shouldSync && !isOpening && (now - lastAutoRegenSyncAt > 30000)) {
                lastAutoRegenSyncAt = now;
                syncAllPacks(false);
            }
        }

        function renderRevealDeck() {
            const stage = document.getElementById('packs-reveal-stage');
            if (!stage) return;

            if (revealQueue.length === 0) {
                stage.innerHTML = `
                    <div class="booster-hero-visual">
                        <div class="booster-ambient-glow" aria-hidden="true"></div>
                        <button type="button" class="booster-pack-foil" id="btn-booster-visual-open" aria-label="Ouvrir">
                            <span class="booster-emblem" aria-hidden="true">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z"/></svg>
                            </span>
                        </button>
                        <span class="booster-caption">Édition Native</span>
                    </div>
                `;
                document.getElementById('btn-booster-visual-open')?.addEventListener('click', () => {
                    if (Aether.isAllAccountsMode?.()) {
                        openAllAccountsSequentially();
                    } else {
                        openPacksForAccount(getAccountId(), 1);
                    }
                });
                return;
            }

            const card = revealQueue[Math.min(revealIdx, revealQueue.length - 1)];
            const title = Aether.escapeHtml(card.title || card.wikipedia_title || 'Carte');
            const rarity = Aether.escapeHtml(String(card.rarity || 'C').toUpperCase());
            const category = Aether.escapeHtml(card.category || 'WikiMasters');
            const safeImgUrl = Aether.sanitizeUrl ? Aether.sanitizeUrl(card.image_url) : '';
            const imgHtml = safeImgUrl
                ? `<img src="${Aether.escapeHtml(safeImgUrl)}" alt="${title}">`
                : `<div class="reveal-thumb-fallback">${Aether.escapeHtml(title.slice(0, 2).toUpperCase())}</div>`;

            stage.innerHTML = `
                <div class="reveal-card-showcase" data-rarity="${rarity}">
                    <div class="reveal-media">
                        ${imgHtml}
                        <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                        ${card.is_shiny ? '<span class="pill pill-shiny">✦ Shiny</span>' : ''}
                    </div>
                    <div class="reveal-info">
                        <div class="reveal-counter num">Carte ${revealIdx + 1} / ${revealQueue.length}</div>
                        <h3 class="reveal-title">${title}</h3>
                        <p class="reveal-cat">${category} · <span class="num">ATK ${Number(card.attack ?? card.atk ?? 0)} / DEF ${Number(card.defense ?? card.def ?? 0)}</span></p>
                        <div class="reveal-actions">
                            <button type="button" class="btn btn-secondary" id="btn-reveal-prev" ${revealIdx <= 0 ? 'disabled' : ''}>← Précédente</button>
                            <button type="button" class="btn btn-primary" id="btn-reveal-next">${revealIdx + 1 >= revealQueue.length ? 'Terminer' : 'Suivante →'}</button>
                            <button type="button" class="btn btn-ghost" id="btn-reveal-inspect">Marché carte</button>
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
                updateStageStats();
                return;
            }
            revealIdx = Math.max(0, Math.min(revealQueue.length - 1, revealIdx + delta));
            renderRevealDeck();
        }

        function renderSessionRecapAndBatches() {
            const countEl = document.getElementById('packs-session-count');
            const recapEl = document.getElementById('packs-session-recap');
            const logEl = document.getElementById('packs-opening-log');

            if (countEl) countEl.textContent = `${sessionCards.length} tirée${sessionCards.length > 1 ? 's' : ''}`;

            if (recapEl) {
                const counts = { 'L+': 0, 'L': 0, 'UR': 0, 'SR': 0, 'R': 0, 'PC': 0, 'C': 0 };
                for (const c of sessionCards) {
                    const r = String(c.rarity || 'C').toUpperCase();
                    if (counts[r] !== undefined) counts[r]++;
                }
                recapEl.innerHTML = `
                    <div class="recap-dist-bar">
                        ${Aether.RARITIES.map(r => `
                            <div class="recap-dist-cell ${counts[r] > 0 ? 'has-hits' : ''}">
                                <span class="recap-dist-label rarity-text" data-rarity="${r}">${r}</span>
                                <span class="recap-dist-val">${counts[r]}</span>
                            </div>
                        `).join('')}
                    </div>
                `;
            }

            if (logEl) {
                const batches = Aether.bulkRecapModal?.getBatches?.() || [];
                if (batches.length === 0) {
                    logEl.innerHTML = `<div class="muted-empty">Aucune ouverture enregistrée pour le moment.</div>`;
                    return;
                }

                logEl.innerHTML = batches.slice(0, 5).map(b => {
                    const accDesc = b.accountsCount > 1
                        ? `${b.accountsCount} comptes`
                        : (b.accountsLabels[0] || '1 compte');

                    const highHits = ['L+', 'L', 'UR', 'SR']
                        .filter(r => (b.rarityBreakdown?.[r] || 0) > 0)
                        .map(r => `<strong class="rarity-text num" data-rarity="${r}">${b.rarityBreakdown[r]} ${r}</strong>`)
                        .join(' · ');

                    const subHtml = highHits
                        ? `${highHits} · Top : ${Aether.escapeHtml(b.bestTitle)}`
                        : `Top : <strong class="rarity-text" data-rarity="${Aether.escapeHtml(b.bestRarity)}">[${Aether.escapeHtml(b.bestRarity)}]</strong> ${Aether.escapeHtml(b.bestTitle)}`;

                    return `
                        <button type="button" class="log-item-clean log-item-btn" data-open-batch="${Aether.escapeHtml(b.id)}" title="Cliquer pour ouvrir le récapitulatif détaillé et gérer les tags">
                            <span class="log-item-icon" aria-hidden="true">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="18" x="5" y="3" rx="2"/><path d="M9 7h6"/></svg>
                            </span>
                            <div class="log-item-body">
                                <div class="log-item-title"><span class="num">${b.cardsCount}</span> carte${b.cardsCount > 1 ? 's' : ''} · ${Aether.escapeHtml(accDesc)} · <span class="num">${Aether.escapeHtml(b.time)}</span></div>
                                <div class="log-item-sub">${subHtml}</div>
                            </div>
                        </button>
                    `;
                }).join('');
            }
        }

        async function openPacksForAccount(accountId, count) {
            if (isOpening || !accountId) return;
            const acc = Aether.state.accounts.find(a => a.id === accountId);
            const accName = acc?.username || acc?.authCache?.username || acc?.label || accountId;
            beginOpeningBurst([accountId]);
            setBusy(true, `Ouverture de ${count} paquet${count > 1 ? 's' : ''} sur ${accName}…`);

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
                    sessionCards = [...newCards, ...sessionCards].slice(0, 500);
                    const batch = await Aether.bulkRecapModal?.ingestPullBatch?.({
                        cards: newCards,
                        packsOpened: (pulls || []).length,
                        accountsInvolved: [accName]
                    });
                    renderRevealDeck();
                    renderSessionRecapAndBatches();
                    // Si des règles d'auto-tagging proposent des tags (ou ouverture multiple), ouvrir le modal de confirmation/ajustement
                    if (batch?.id && (batch.pendingAutoTags > 0 || count > 1)) {
                        Aether.bulkRecapModal?.open?.(batch.id);
                    }
                }

                Aether.toast(`${newCards.length} carte(s) tirée(s) sur ${accName} !`, 'success');

                const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                if (fresh?.cards) {
                    Aether.state.collection = fresh.cards;
                    Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                }
            } catch (err) {
                Aether.toast(`Erreur ouverture : ${err.message}`, 'error', 4500);
            } finally {
                endOpeningBurst();
                setBusy(false);
                await syncAllPacks(false, { authoritative: true });
                updateStageStats();
            }
        }

        async function openAllAccountsSequentially() {
            if (isOpening) return;
            const now = Date.now();
            const targets = (Aether.state.accounts || []).filter(a => {
                const regen = computeRegenForAccount(a, now);
                return regen.effectivePacks > 0;
            });

            if (targets.length === 0) {
                Aether.toast('Aucun paquet disponible sur les comptes connectés.', 'info');
                return;
            }

            const plannedByAccount = new Map(
                targets.map(a => [a.id, computeRegenForAccount(a, now).effectivePacks])
            );
            const totalPlanned = Array.from(plannedByAccount.values()).reduce((s, n) => s + n, 0);
            const ok = await Aether.openConfirm(
                'Ouverture sur tous les comptes',
                `Ouvrir ${totalPlanned} paquet(s) répartis sur ${targets.length} compte(s) ? (Cadence anti-ban et tags automatiques activés)`,
                'Lancer l\'ouverture',
                false
            );
            if (!ok) return;

            beginOpeningBurst(targets.map(a => a.id));
            multiOpenProgress = { total: totalPlanned, opened: 0 };
            setBusy(true, `Préparation de l'ouverture sur ${targets.length} comptes…`);
            const allPulledInOperation = [];
            let totalPacksOpened = 0;
            const involvedNames = [];

            try {
                for (const acc of targets) {
                    const remaining = plannedByAccount.get(acc.id) || 0;
                    if (remaining <= 0) continue;
                    const accName = acc.username || acc.authCache?.username || acc.label || acc.id;
                    const lbl = document.getElementById('packs-progress-label');
                    if (lbl) lbl.textContent = `Ouverture ${remaining} paquet(s) — ${accName}`;

                    const pulls = await Aether.invoke('packs:open', { accountId: acc.id, count: remaining });
                    const pulled = (pulls || []).flatMap(p => Array.isArray(p?.cards) ? p.cards : []).map(c => ({
                        ...c,
                        account_id: acc.id,
                        sourceAccountId: acc.id,
                        owner_username: accName
                    }));

                    if (pulled.length > 0) {
                        allPulledInOperation.push(...pulled);
                        totalPacksOpened += (pulls || []).length;
                        involvedNames.push(accName);
                    }
                }

                // Une seule entrée unifiée dans DERNIERS TIRAGES + auto-tagging complet + ouverture directe du récap
                if (allPulledInOperation.length > 0) {
                    sessionCards = [...allPulledInOperation, ...sessionCards].slice(0, 500);
                    revealQueue = allPulledInOperation;
                    revealIdx = 0;

                    const batch = await Aether.bulkRecapModal?.ingestPullBatch?.({
                        cards: allPulledInOperation,
                        packsOpened: totalPacksOpened,
                        accountsInvolved: involvedNames
                    });

                    renderRevealDeck();
                    renderSessionRecapAndBatches();
                    if (batch?.id) {
                        Aether.bulkRecapModal?.open?.(batch.id);
                    }
                }

                Aether.toast(`${allPulledInOperation.length} cartes tirées sur ${involvedNames.length} compte(s) !`, 'success');
                const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                if (fresh?.cards) {
                    Aether.state.collection = fresh.cards;
                    Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                }
            } catch (err) {
                // Même en cas d'interruption partielle, enregistrer le lot déjà tiré en une entrée unifiée
                if (allPulledInOperation.length > 0) {
                    sessionCards = [...allPulledInOperation, ...sessionCards].slice(0, 500);
                    await Aether.bulkRecapModal?.ingestPullBatch?.({
                        cards: allPulledInOperation,
                        packsOpened: totalPacksOpened,
                        accountsInvolved: involvedNames
                    });
                    renderSessionRecapAndBatches();
                }
                Aether.toast(`Interrompu : ${err.message}`, 'error', 4500);
            } finally {
                endOpeningBurst();
                setBusy(false);
                await syncAllPacks(false, { authoritative: true });
                updateStageStats();
            }
        }

        async function syncAllPacks(showToast = true, { authoritative = false } = {}) {
            if (!authoritative && (isOpening || Aether.state.openingAccountIds?.size > 0)) {
                return;
            }
            const startBurstId = openingBurstId;
            try {
                const res = await Aether.invoke('packs:sync-all');
                if (!authoritative && (isOpening || Aether.state.openingAccountIds?.size > 0 || openingBurstId !== startBurstId)) {
                    return;
                }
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
            document.getElementById('btn-open-1')?.addEventListener('click', () => openPacksForAccount(getAccountId(), 1));
            document.getElementById('btn-open-account-all')?.addEventListener('click', () => {
                const acc = Aether.getActiveAccount();
                const rem = computeRegenForAccount(acc).effectivePacks;
                if (rem <= 0) {
                    Aether.toast('Aucun paquet disponible sur ce compte.', 'info');
                    return;
                }
                openPacksForAccount(acc.id, rem);
            });
            document.getElementById('btn-open-all-accounts')?.addEventListener('click', openAllAccountsSequentially);
            document.getElementById('btn-packs-sync')?.addEventListener('click', () => syncAllPacks(true));

            document.getElementById('btn-packs-turnstile')?.addEventListener('click', async (ev) => {
                const btn = ev.currentTarget;
                if (btn?.disabled) return;
                const defaultLabel = btn ? btn.textContent : 'Turnstile ↗';

                const isAll = Aether.isAllAccountsMode?.() || Aether.state.activeAccountId === 'ALL';
                if (!isAll) {
                    const accId = getAccountId();
                    if (!accId) return;
                    if (btn) btn.disabled = true;
                    try {
                        const ok = await Aether.invoke('turnstile:solve', accId);
                        Aether.toast(ok ? 'Vérification Turnstile validée.' : 'Vérification annulée.', ok ? 'success' : 'info');
                    } catch (err) {
                        Aether.toast(`Turnstile : ${err.message}`, 'error');
                    } finally {
                        if (btn) {
                            btn.disabled = false;
                            btn.textContent = defaultLabel;
                        }
                    }
                    return;
                }

                const allAccounts = (Aether.state.accounts || []).filter(a => a && a.id);
                const authed = allAccounts.filter(a => Boolean(a.isAuthenticated ?? a.authenticated));
                const targets = authed.length > 0 ? authed : allAccounts;
                if (targets.length === 0) {
                    Aether.toast('Aucun compte configuré.', 'info');
                    return;
                }

                if (btn) btn.disabled = true;
                let validated = 0;
                try {
                    for (let i = 0; i < targets.length; i++) {
                        const acc = targets[i];
                        const name = acc.username || acc.authCache?.username || acc.label || acc.id;
                        if (btn) btn.textContent = `Turnstile ${i + 1}/${targets.length}…`;
                        try {
                            const ok = await Aether.invoke('turnstile:solve', acc.id);
                            if (ok) validated++;
                            else Aether.toast(`Turnstile ignoré pour ${name}.`, 'info', 1800);
                        } catch (err) {
                            Aether.toast(`Turnstile (${name}) : ${err.message}`, 'error', 3000);
                        }
                    }
                    Aether.toast(
                        `Turnstile validé sur ${validated} / ${targets.length} compte(s).`,
                        validated > 0 ? 'success' : 'info'
                    );
                } finally {
                    if (btn) {
                        btn.disabled = false;
                        btn.textContent = defaultLabel;
                    }
                }
            });

            document.getElementById('packs-opening-log')?.addEventListener('click', (e) => {
                const row = e.target.closest('[data-open-batch]');
                if (!row) return;
                Aether.bulkRecapModal?.open?.(row.dataset.openBatch);
            });

            document.getElementById('btn-packs-open-journal')?.addEventListener('click', () => {
                const batches = Aether.bulkRecapModal?.getBatches?.() || [];
                if (batches.length === 0) {
                    Aether.toast('Aucun tirage dans le journal de cette session.', 'info');
                    return;
                }
                Aether.bulkRecapModal?.open?.('ALL');
            });

            document.addEventListener('keydown', (e) => {
                if (Aether.state.activeView !== 'packs' || revealQueue.length === 0) return;
                const bulkOpen = !document.getElementById('bulk-recap-modal')?.hidden;
                const priceOpen = !document.getElementById('price-modal')?.hidden;
                if (bulkOpen || priceOpen) return;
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
                if (!document.hidden && Aether.state.activeView === 'packs') updateStageStats();
            }, 1000);
            global.addEventListener?.('beforeunload', () => clearInterval(timerHandle));

            renderRevealDeck();
            renderSessionRecapAndBatches();
            updateStageStats();
        }

        function onPullProgress(data) {
            if (!data) return;

            const targetId = data.accountId || getAccountId();
            const acc = targetId ? (Aether.state.accounts || []).find(a => a.id === targetId) : null;
            if (acc) {
                acc.stats = acc.stats || {};
                const prevPacks = Math.max(0, Number(acc.stats.packs_remaining ?? 0));
                const nextPacks = typeof data.packsRemaining === 'number'
                    ? Math.max(0, data.packsRemaining)
                    : Math.max(0, prevPacks - 1);
                acc.stats.packs_remaining = nextPacks;
                if (data.packsLastRegenAt) {
                    acc.stats.packs_last_regen_at = data.packsLastRegenAt;
                } else if (nextPacks < MAX_PACKS_PER_ACCOUNT && prevPacks >= MAX_PACKS_PER_ACCOUNT) {
                    acc.stats.packs_last_regen_at = new Date().toISOString();
                }
                if (typeof data.wikibidousBalance === 'number') {
                    acc.stats.wikibidous_balance = data.wikibidousBalance;
                }
                if (typeof data.pityCounter === 'number') {
                    acc.stats.pity_counter = data.pityCounter;
                }
            }

            Aether.refreshGlobalSummaries?.();
            updateStageStats();

            const fill = document.getElementById('packs-progress-fill');
            const label = document.getElementById('packs-progress-label');

            if (multiOpenProgress) {
                multiOpenProgress.opened = Math.min(multiOpenProgress.total, multiOpenProgress.opened + 1);
                const pct = multiOpenProgress.total > 0
                    ? Math.min(100, Math.round((multiOpenProgress.opened / multiOpenProgress.total) * 100))
                    : 0;
                const accName = acc?.username || acc?.authCache?.username || acc?.label || targetId || '';
                if (fill) fill.style.width = `${pct}%`;
                if (label) {
                    label.textContent = accName
                        ? `Paquet ${multiOpenProgress.opened} / ${multiOpenProgress.total} ouvert (${accName})…`
                        : `Paquet ${multiOpenProgress.opened} / ${multiOpenProgress.total} ouvert…`;
                }
                return;
            }

            const pct = data.total > 0 ? Math.min(100, Math.round((data.current / data.total) * 100)) : 0;
            if (fill) fill.style.width = `${pct}%`;
            if (label) label.textContent = `Paquet ${data.current} / ${data.total} ouvert…`;
        }

        function onAccountsUpdated() {
            updateStageStats();
            if (revealQueue.length === 0) renderRevealDeck();
        }

        function onShow() {
            updateStageStats();
        }

        return { init, onShow, onAccountsUpdated, onPullProgress };
    }

    global.Aether.views.packs = createPacksView();
})(typeof window !== 'undefined' ? window : globalThis);
