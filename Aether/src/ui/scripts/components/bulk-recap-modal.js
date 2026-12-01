// ============================================================================
// Aether UI Component : Bulk Opener & Auto-Tagging Confirmation / Adjustment Modal
// Fichier : Aether/src/ui/scripts/components/bulk-recap-modal.js
// ============================================================================

(function (global) {
    'use strict';

    function initBulkRecapModal() {
        const Aether = global.Aether;
        if (!Aether || typeof document === 'undefined') return;

        // Cache des tags par accountId : Map<accountId, Array<{id, name, color}>>
        const tagsByAccount = new Map();
        // Liste des lots d'ouverture de la session Boosters
        let batches = [];
        // Mode prévisualisation externe (Collection page courante / Post-Trade / Test règle)
        let previewSession = null;

        let activeBatchId = 'ALL';
        let activeRarity = 'ALL';
        let activeAccountFilter = 'ALL';
        let searchQuery = '';
        let sortMode = 'rarity_desc';
        let isBusy = false;

        const priceLoaderState = {
            active: false,
            aborted: false,
            cancelSleep: null,
            done: 0,
            total: 0
        };

        function getEls() {
            return {
                modal: document.getElementById('bulk-recap-modal'),
                title: document.getElementById('bulk-recap-title'),
                subtitle: document.getElementById('bulk-recap-subtitle'),
                batchSelect: document.getElementById('bulk-batch-select'),
                closeBtn: document.getElementById('btn-bulk-recap-close'),
                footerCloseBtn: document.getElementById('btn-bulk-footer-close'),
                rarityPills: document.getElementById('bulk-rarity-pills'),
                accountTabs: document.getElementById('bulk-account-tabs'),
                searchInput: document.getElementById('bulk-search-input'),
                sortSelect: document.getElementById('bulk-sort-select'),
                loadPricesBtn: document.getElementById('btn-bulk-load-prices'),
                tagDupsBtn: document.getElementById('btn-bulk-tag-dups'),
                discardBtn: document.getElementById('btn-bulk-discard-marked'),
                applyTagsBtn: document.getElementById('btn-bulk-apply-tags'),
                cardsList: document.getElementById('bulk-cards-list'),
                footerStats: document.getElementById('bulk-footer-stats')
            };
        }

        async function loadAccountTags(accountId, force = false) {
            if (!accountId) return [];
            if (!force && tagsByAccount.has(accountId)) {
                return tagsByAccount.get(accountId);
            }
            try {
                const list = await Aether.invoke('tags:list', { accountId });
                const clean = Array.isArray(list) ? list : [];
                tagsByAccount.set(accountId, clean);
                return clean;
            } catch (_) {
                if (!tagsByAccount.has(accountId)) tagsByAccount.set(accountId, []);
                return tagsByAccount.get(accountId);
            }
        }

        async function ensureTagOnAccount(accountId, tagName, defaultColor = '#F2683A') {
            const tags = await loadAccountTags(accountId, false);
            const norm = tagName.trim().toLowerCase();
            const existing = tags.find(t => (t.name || '').trim().toLowerCase() === norm);
            if (existing) return existing;

            try {
                const created = await Aether.invoke('tags:create', {
                    accountId,
                    name: tagName.trim(),
                    color: defaultColor
                });
                const tagObj = Array.isArray(created) ? created[0] : created;
                if (tagObj?.id) {
                    tagsByAccount.set(accountId, [...tags, tagObj]);
                    return tagObj;
                }
            } catch (_) {}
            return null;
        }

        /**
         * Évalue les règles unifiées (AutoTaggerService) en mode DRY-RUN
         * sans écrire sur Supabase avant confirmation explicite de l'utilisateur.
         */
        async function buildEvaluatedEntries(cards = []) {
            if (!Array.isArray(cards) || cards.length === 0) return [];

            const distinctAccountIds = Array.from(new Set(
                cards.map(c => c.account_id || c.sourceAccountId || Aether.getMainAccount()?.id).filter(Boolean)
            ));

            // Charger les tags de tous les comptes concernés + évaluer les règles en dry-run
            const [evalRes] = await Promise.all([
                Aether.invoke('autotag:evaluate-cards', { cards }),
                ...distinctAccountIds.map(id => loadAccountTags(id, true))
            ]);

            const evalList = Array.isArray(evalRes?.results) ? evalRes.results : [];
            const accNameMap = new Map(
                (Aether.state.accounts || []).map(a => [a.id, a.username || a.authCache?.username || a.label || a.id])
            );

            return cards.map((raw, idx) => {
                const ev = evalList[idx] || {};
                const accountId = ev.accountId || raw.account_id || raw.sourceAccountId || Aether.getMainAccount()?.id || 'main';
                const accountLabel = raw.owner_username || raw.sourceAccountUsername || accNameMap.get(accountId) || accountId;
                const cardId = String(ev.card_id || raw.card_id || raw.id || '');
                const userCardId = String(ev.user_card_id || raw.user_card_id || raw.id || '');
                const title = raw.title || raw.wikipedia_title || 'Carte';
                const rarity = String(raw.rarity || 'C').toUpperCase();
                const rawSource = ev.price_source || raw.price_source || 'estimated';
                const priceSource = rawSource === 'market'
                    ? 'market'
                    : (rawSource === 'no_sales' ? 'no_sales' : 'estimated');
                const rawPriceVal = Number(ev.market_price ?? ev.estimated_wb ?? raw.market_price ?? raw.estimated_wb ?? 0);
                const marketPrice = priceSource === 'market' && rawPriceVal > 0
                    ? Math.round(rawPriceVal)
                    : (priceSource === 'no_sales' ? 0 : null);
                const isDuplicate = Boolean(ev.is_duplicate || raw.isDuplicate || (Number(raw._dupCount || 0) > 1));

                return {
                    uid: `entry_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
                    obtainIndex: idx,
                    accountId,
                    accountLabel,
                    card_id: cardId,
                    user_card_id: userCardId,
                    title,
                    rarity,
                    category: raw.category || 'WikiMasters',
                    attack: Number(raw.attack ?? raw.atk ?? 0),
                    defense: Number(raw.defense ?? raw.def ?? 0),
                    image_url: raw.image_url || null,
                    is_shiny: Boolean(raw.is_shiny),
                    isDuplicate,
                    isHighValue: priceSource === 'market' && marketPrice >= 100,
                    estimated_wb: marketPrice ?? 0,
                    market_price: marketPrice,
                    price_source: priceSource,
                    isPriceLoading: false,
                    suggestedTags: new Set(Array.isArray(ev.suggestedTagIds) ? ev.suggestedTagIds : []),
                    appliedTags: new Set(),
                    matchedReasons: Array.isArray(ev.matchedReasons) ? ev.matchedReasons : [],
                    isMarkedForDelete: false,
                    isDeleted: false
                };
            });
        }

        /**
         * Enregistre un lot d'ouverture de boosters dans DERNIERS TIRAGES (1 entrée unifiée)
         * et prépare les propositions d'auto-tagging en attente de confirmation.
         */
        async function ingestPullBatch({ cards = [], packsOpened = 1, accountsInvolved = [] } = {}) {
            if (!Array.isArray(cards) || cards.length === 0) return null;

            const entries = await buildEvaluatedEntries(cards);
            const distinctAccountIds = Array.from(new Set(entries.map(e => e.accountId)));
            const accountsLabels = accountsInvolved.length > 0
                ? accountsInvolved
                : Array.from(new Set(entries.map(e => e.accountLabel)));

            const rarityBreakdown = { 'L+': 0, 'L': 0, 'UR': 0, 'SR': 0, 'R': 0, 'PC': 0, 'C': 0 };
            let bestCard = null;
            let pendingAutoTags = 0;

            for (const e of entries) {
                if (rarityBreakdown[e.rarity] !== undefined) rarityBreakdown[e.rarity]++;
                if (!bestCard || Aether.getRarityRank(e.rarity) > Aether.getRarityRank(bestCard.rarity)) {
                    bestCard = e;
                }
                pendingAutoTags += e.suggestedTags.size;
            }

            const batch = {
                id: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                packsCount: packsOpened,
                cardsCount: entries.length,
                accountsCount: distinctAccountIds.length || 1,
                accountsLabels,
                rarityBreakdown,
                bestRarity: bestCard?.rarity || 'C',
                bestTitle: bestCard?.title || 'Carte',
                pendingAutoTags,
                entries
            };

            batches.unshift(batch);
            batches = batches.slice(0, 25);
            return batch;
        }

        function getActiveEntries() {
            if (previewSession) return previewSession.entries;
            if (activeBatchId === 'ALL') return batches.flatMap(b => b.entries);
            const found = batches.find(b => b.id === activeBatchId);
            return found ? found.entries : (batches[0]?.entries || []);
        }

        function closeAllTagDropdowns() {
            document.querySelectorAll('.bulk-tag-dropdown').forEach(el => el.remove());
        }

        function renderHeaderControls(allEntries) {
            const els = getEls();
            if (!els.modal) return;

            if (els.batchSelect) {
                if (!previewSession && batches.length > 1) {
                    els.batchSelect.hidden = false;
                    const totalAll = batches.reduce((s, b) => s + b.cardsCount, 0);
                    els.batchSelect.innerHTML = `<option value="ALL">Toute la session (${totalAll} cartes)</option>` +
                        batches.map(b => {
                            const accText = b.accountsCount > 1 ? `${b.accountsCount} comptes` : (b.accountsLabels[0] || '1 compte');
                            return `<option value="${Aether.escapeHtml(b.id)}">${b.time} · ${b.cardsCount} cartes (${Aether.escapeHtml(accText)})</option>`;
                        }).join('');
                    els.batchSelect.value = activeBatchId;
                } else {
                    els.batchSelect.hidden = true;
                }
            }

            if (els.title) {
                els.title.textContent = previewSession
                    ? previewSession.title
                    : `Récapitulatif du Tirage — ${allEntries.length} carte${allEntries.length > 1 ? 's' : ''}`;
            }

            if (els.subtitle) {
                els.subtitle.textContent = previewSession?.subtitle
                    || 'Vérifiez et ajustez les tags proposés (+ Tag / ✕) avant de confirmer leur application sur Supabase.';
            }

            if (els.rarityPills) {
                const counts = { 'L+': 0, 'L': 0, 'UR': 0, 'SR': 0, 'R': 0, 'PC': 0, 'C': 0 };
                for (const e of allEntries) {
                    if (!e.isDeleted && counts[e.rarity] !== undefined) counts[e.rarity]++;
                }
                const activeTotal = allEntries.filter(e => !e.isDeleted).length;
                els.rarityPills.innerHTML = `
                    <button type="button" class="chip ${activeRarity === 'ALL' ? 'active' : ''}" data-bulk-rarity="ALL">
                        Toutes <span class="num">(${activeTotal})</span>
                    </button>
                    ${Aether.RARITIES.map(r => `
                        <button type="button" class="chip chip-rarity ${activeRarity === r ? 'active' : ''}" data-bulk-rarity="${r}">
                            <span class="rarity-dot" data-rarity="${r}"></span>${r} <span class="num">${counts[r]}</span>
                        </button>
                    `).join('')}
                `;
            }

            if (els.accountTabs) {
                const accMap = new Map();
                for (const e of allEntries) {
                    if (e.isDeleted) continue;
                    const prev = accMap.get(e.accountId) || { id: e.accountId, label: e.accountLabel, count: 0 };
                    prev.count++;
                    accMap.set(e.accountId, prev);
                }
                const distinct = Array.from(accMap.values());
                if (distinct.length > 1) {
                    els.accountTabs.hidden = false;
                    els.accountTabs.innerHTML = `
                        <button type="button" class="chip ${activeAccountFilter === 'ALL' ? 'active' : ''}" data-bulk-acc="ALL">
                            Tous les comptes <span class="num">(${allEntries.filter(e => !e.isDeleted).length})</span>
                        </button>
                        ${distinct.map(a => `
                            <button type="button" class="chip ${activeAccountFilter === a.id ? 'active' : ''}" data-bulk-acc="${Aether.escapeHtml(a.id)}">
                                ${Aether.escapeHtml(a.label)} <span class="num">(${a.count})</span>
                            </button>
                        `).join('')}
                    `;
                } else {
                    els.accountTabs.hidden = true;
                    els.accountTabs.innerHTML = '';
                }
            }
        }

        function formatEntryPriceHtml(entry) {
            if (entry.isPriceLoading) {
                return `<span class="bulk-price-loading num">Chargement…</span>`;
            }
            if (entry.price_source === 'market' && Number(entry.market_price || 0) > 0) {
                return `<strong class="num accent-gold" title="Prix moyen marché WikiMasters">${Aether.formatWb(entry.market_price)}</strong>`;
            }
            if (entry.price_source === 'no_sales') {
                return `<span class="bulk-price-nosales num" title="Aucune vente enregistrée sur le marché">— (0 vente)</span>`;
            }
            return `<span class="bulk-price-unloaded num" title="Prix marché non chargé (cliquez sur le bouton prix ou sur la carte)">—</span>`;
        }

        function updateEntryPriceDom(entry) {
            const slot = document.querySelector(`.bulk-card-row[data-entry-uid="${entry.uid}"] .bulk-card-price-slot`);
            if (slot) {
                slot.innerHTML = formatEntryPriceHtml(entry);
            }
        }

        function updateLoadPricesButtonUi() {
            const { loadPricesBtn } = getEls();
            if (!loadPricesBtn) return;
            if (priceLoaderState.active) {
                loadPricesBtn.classList.add('btn-load-prices-active');
                loadPricesBtn.textContent = `Chargement ${priceLoaderState.done} / ${priceLoaderState.total}… (Stop)`;
                loadPricesBtn.title = 'Cliquer pour arrêter le chargement des prix';
            } else {
                loadPricesBtn.classList.remove('btn-load-prices-active');
                loadPricesBtn.textContent = 'Charger les prix';
                loadPricesBtn.title = 'Charger les prix marché manquants (ordre L+ → C, avec délai anti-tag)';
            }
        }

        function applyPriceUpdateToEntries(payload) {
            if (!payload || !payload.cardId) return;
            const cid = String(payload.cardId).trim();
            const reqRarity = payload.rarity ? String(payload.rarity).trim().toUpperCase() : null;
            const statsByRarity = payload.statsByRarity && typeof payload.statsByRarity === 'object'
                ? payload.statsByRarity
                : null;

            const allContainers = [
                ...batches.map(b => b.entries),
                ...(previewSession?.entries ? [previewSession.entries] : [])
            ];

            let anyUpdated = false;
            for (const list of allContainers) {
                for (const entry of list) {
                    if (entry.card_id !== cid) continue;
                    const r = String(entry.rarity || 'C').toUpperCase();
                    let nextPrice = null;
                    let nextSource = null;

                    if (statsByRarity && statsByRarity[r]) {
                        const st = statsByRarity[r];
                        const avg = Math.max(0, Math.round(Number(st?.avgPrice ?? 0)));
                        nextSource = avg > 0 ? 'market' : 'no_sales';
                        nextPrice = nextSource === 'market' ? avg : 0;
                    } else if (!reqRarity || r === reqRarity) {
                        const avg = Math.max(0, Math.round(Number(payload.avgPrice ?? 0)));
                        nextSource = payload.priceSource || (avg > 0 ? 'market' : 'no_sales');
                        nextPrice = nextSource === 'market' ? avg : 0;
                    } else {
                        continue;
                    }

                    entry.price_source = nextSource;
                    entry.market_price = nextPrice;
                    entry.estimated_wb = nextPrice ?? 0;
                    entry.isHighValue = nextSource === 'market' && nextPrice >= 100;
                    entry.isPriceLoading = false;
                    updateEntryPriceDom(entry);
                    anyUpdated = true;
                }
            }

            if (anyUpdated) {
                updateToolbarAndFooter(getActiveEntries());
            }
        }

        function cancellableWait(ms) {
            return new Promise((resolve) => {
                let finished = false;
                const timer = setTimeout(() => {
                    if (!finished) {
                        finished = true;
                        priceLoaderState.cancelSleep = null;
                        resolve();
                    }
                }, ms);
                priceLoaderState.cancelSleep = () => {
                    if (!finished) {
                        finished = true;
                        clearTimeout(timer);
                        priceLoaderState.cancelSleep = null;
                        resolve();
                    }
                };
            });
        }

        function stopPriceLoading({ silent = false } = {}) {
            if (!priceLoaderState.active) return;
            priceLoaderState.aborted = true;
            if (typeof priceLoaderState.cancelSleep === 'function') {
                priceLoaderState.cancelSleep();
            }
            for (const e of getActiveEntries()) {
                if (e.isPriceLoading) {
                    e.isPriceLoading = false;
                    updateEntryPriceDom(e);
                }
            }
            updateLoadPricesButtonUi();
            if (!silent) {
                Aether.toast(`Chargement des prix arrêté (${priceLoaderState.done}/${priceLoaderState.total}).`, 'info', 2500);
            }
        }

        async function startPriceLoading() {
            if (priceLoaderState.active) return;

            const liveEntries = getActiveEntries().filter(e => !e.isDeleted && e.card_id);
            if (liveEntries.length === 0) {
                Aether.toast('Aucune carte à évaluer.', 'info');
                return;
            }

            const sortedByRarity = [...liveEntries].sort((a, b) => {
                const diff = Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity);
                return diff !== 0 ? diff : (a.obtainIndex - b.obtainIndex);
            });

            const tasksMap = new Map();
            for (const entry of sortedByRarity) {
                if (entry.price_source !== 'estimated') continue;
                if (!tasksMap.has(entry.card_id)) {
                    tasksMap.set(entry.card_id, {
                        cardId: entry.card_id,
                        title: entry.title,
                        topRarity: entry.rarity,
                        accountId: entry.accountId,
                        entries: []
                    });
                }
                tasksMap.get(entry.card_id).entries.push(entry);
            }

            const queue = Array.from(tasksMap.values());
            if (queue.length === 0) {
                Aether.toast('Tous les prix de ce lot sont déjà chargés.', 'info', 2400);
                return;
            }

            priceLoaderState.active = true;
            priceLoaderState.aborted = false;
            priceLoaderState.done = 0;
            priceLoaderState.total = queue.length;
            updateLoadPricesButtonUi();

            let stoppedByError = false;

            try {
                for (let i = 0; i < queue.length; i++) {
                    if (priceLoaderState.aborted) break;
                    const task = queue[i];

                    for (const e of task.entries) {
                        e.isPriceLoading = true;
                        updateEntryPriceDom(e);
                    }

                    let res = null;
                    try {
                        res = await Aether.invoke('market:card-price-lite', {
                            accountId: task.accountId,
                            cardId: task.cardId,
                            title: task.title,
                            rarity: task.topRarity,
                            forceRefresh: false
                        });
                    } catch (err) {
                        for (const e of task.entries) {
                            e.isPriceLoading = false;
                            updateEntryPriceDom(e);
                        }
                        const msg = String(err?.message || '');
                        if (/429|401|turnstile|anti-bot|rate-limit/i.test(msg)) {
                            stoppedByError = true;
                            Aether.toast(`Chargement interrompu par sécurité : ${msg}`, 'error', 4500);
                            break;
                        }
                        Aether.toast(`Prix ignoré (${task.title}) : ${msg}`, 'error', 2800);
                    }

                    for (const e of task.entries) {
                        e.isPriceLoading = false;
                    }

                    if (res) {
                        Aether.notifyPriceUpdated?.({
                            cardId: task.cardId,
                            rarity: task.topRarity,
                            avgPrice: res.avgPrice,
                            priceSource: res.priceSource,
                            statsByRarity: res.statsByRarity
                        });
                    }

                    priceLoaderState.done = i + 1;
                    updateLoadPricesButtonUi();

                    if (priceLoaderState.aborted) break;
                    if (i + 1 < queue.length && !res?.fromCache) {
                        const delayMs = 1500 + Math.floor(Math.random() * 600);
                        await cancellableWait(delayMs);
                    }
                }
            } finally {
                const wasAborted = priceLoaderState.aborted;
                const doneCount = priceLoaderState.done;
                const totalCount = priceLoaderState.total;
                priceLoaderState.active = false;
                priceLoaderState.aborted = false;
                priceLoaderState.cancelSleep = null;
                for (const e of getActiveEntries()) {
                    if (e.isPriceLoading) {
                        e.isPriceLoading = false;
                        updateEntryPriceDom(e);
                    }
                }
                updateLoadPricesButtonUi();

                if (!wasAborted && !stoppedByError && doneCount > 0) {
                    Aether.toast(`Prix marché chargés (${doneCount}/${totalCount} cartes uniques).`, 'success', 2600);
                }
            }
        }

        function updateToolbarAndFooter(allEntries) {
            const els = getEls();
            const liveEntries = allEntries.filter(e => !e.isDeleted);

            let pendingTags = 0;
            let appliedTagsCount = 0;
            let markedDelete = 0;
            let realTotalWb = 0;
            let pricedCount = 0;
            let loadedCount = 0;
            let dupCount = 0;

            for (const e of liveEntries) {
                if (e.price_source === 'market' && Number(e.market_price || 0) > 0) {
                    realTotalWb += Number(e.market_price);
                    pricedCount++;
                    loadedCount++;
                } else if (e.price_source === 'no_sales') {
                    loadedCount++;
                }
                if (e.isDuplicate) dupCount++;
                if (e.isMarkedForDelete) markedDelete++;
                for (const tid of e.suggestedTags) {
                    if (e.appliedTags.has(tid)) appliedTagsCount++;
                    else pendingTags++;
                }
            }

            updateLoadPricesButtonUi();

            if (els.discardBtn && !isBusy) {
                els.discardBtn.disabled = markedDelete === 0;
                els.discardBtn.textContent = `Défausser (${markedDelete})`;
            }

            if (els.applyTagsBtn && !isBusy) {
                els.applyTagsBtn.disabled = pendingTags === 0;
                els.applyTagsBtn.textContent = pendingTags > 0
                    ? `Confirmer & Appliquer (${pendingTags})`
                    : (appliedTagsCount > 0 ? `Appliqués ✓ (${appliedTagsCount})` : 'Aucun tag en attente');
            }

            if (els.footerStats) {
                const valueHtml = loadedCount === 0
                    ? `Valeur marché : <strong class="bulk-price-unloaded">—</strong> <span class="label-xs">(0 / ${liveEntries.length} prix chargés)</span>`
                    : `Valeur marché : <strong class="accent-gold">${Aether.formatWb(realTotalWb)}</strong> <span class="label-xs">(${loadedCount} / ${liveEntries.length} chargés${pricedCount < loadedCount ? `, ${pricedCount} cotées` : ''})</span>`;
                els.footerStats.innerHTML = `${valueHtml} · ${liveEntries.length} carte${liveEntries.length > 1 ? 's' : ''} · ${dupCount} doublon${dupCount > 1 ? 's' : ''}${pendingTags > 0 ? ` · <strong class="accent-primary">${pendingTags} tag(s) en attente</strong>` : ''}`;
            }
        }

        function renderTagsZone(entry, zoneEl, allEntries) {
            zoneEl.innerHTML = '';
            const accTags = tagsByAccount.get(entry.accountId) || [];

            for (const tagId of entry.suggestedTags) {
                const tagObj = accTags.find(t => t.id === tagId);
                const tagName = tagObj?.name || 'Tag';
                const tagColor = Aether.sanitizeColor(tagObj?.color, '#F2683A');
                const isApplied = entry.appliedTags.has(tagId);

                const chip = document.createElement('span');
                chip.className = `bulk-tag-chip ${isApplied ? 'is-applied' : 'is-pending'}`;
                chip.style.setProperty('--tag-color', tagColor);
                chip.title = isApplied ? 'Tag appliqué sur Supabase' : 'Tag proposé (en attente de confirmation)';
                chip.innerHTML = `
                    <span class="bulk-tag-dot"></span>
                    <span>${isApplied ? '✓ ' : ''}${Aether.escapeHtml(tagName)}</span>
                    <button type="button" class="bulk-tag-remove" aria-label="Retirer ${Aether.escapeHtml(tagName)}" title="Retirer ce tag">✕</button>
                `;

                chip.querySelector('.bulk-tag-remove')?.addEventListener('click', async (ev) => {
                    ev.stopPropagation();
                    if (isApplied && entry.user_card_id) {
                        try {
                            await Aether.invoke('collection:remove-tags', {
                                accountId: entry.accountId,
                                assignments: [{ user_card_id: entry.user_card_id, tag_id: tagId }]
                            });
                            entry.appliedTags.delete(tagId);
                        } catch (err) {
                            Aether.toast(`Retrait tag : ${err.message}`, 'error');
                        }
                    }
                    entry.suggestedTags.delete(tagId);
                    renderTagsZone(entry, zoneEl, allEntries);
                    updateToolbarAndFooter(allEntries);
                });

                zoneEl.appendChild(chip);
            }

            // Bouton + Tag (ajout ou création manuelle — mis en attente pour confirmation ou application)
            const addWrap = document.createElement('div');
            addWrap.className = 'bulk-tag-add-wrap';

            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'bulk-tag-add-btn';
            addBtn.title = 'Ajouter ou créer un tag';
            addBtn.textContent = '+ Tag';

            addBtn.addEventListener('click', async (ev) => {
                ev.stopPropagation();
                const already = addWrap.querySelector('.bulk-tag-dropdown');
                closeAllTagDropdowns();
                if (already) return;

                await loadAccountTags(entry.accountId, false);
                const dropdown = document.createElement('div');
                dropdown.className = 'bulk-tag-dropdown';
                dropdown.addEventListener('click', e => e.stopPropagation());

                const inp = document.createElement('input');
                inp.type = 'text';
                inp.className = 'input bulk-tag-search';
                inp.placeholder = 'Chercher ou créer un tag…';

                const listEl = document.createElement('div');
                listEl.className = 'bulk-tag-dropdown-list';

                const stageTagForCard = (tagObj) => {
                    entry.suggestedTags.add(tagObj.id);
                    closeAllTagDropdowns();
                    renderTagsZone(entry, zoneEl, allEntries);
                    updateToolbarAndFooter(allEntries);
                };

                const renderOptions = (q = '') => {
                    listEl.innerHTML = '';
                    const currentAccTags = tagsByAccount.get(entry.accountId) || [];
                    const available = currentAccTags.filter(t => !entry.suggestedTags.has(t.id));
                    const cleanQ = q.trim().toLowerCase();
                    const filtered = available.filter(t => (t.name || '').toLowerCase().includes(cleanQ));

                    for (const t of filtered) {
                        const item = document.createElement('button');
                        item.type = 'button';
                        item.className = 'bulk-tag-option';
                        item.innerHTML = `
                            <span class="tag-swatch" style="background:${Aether.sanitizeColor(t.color, '#F2683A')}"></span>
                            <span>${Aether.escapeHtml(t.name)}</span>
                        `;
                        item.addEventListener('click', () => stageTagForCard(t));
                        listEl.appendChild(item);
                    }

                    const exactExists = currentAccTags.some(t => (t.name || '').trim().toLowerCase() === cleanQ);
                    if (cleanQ && !exactExists) {
                        const createBtn = document.createElement('button');
                        createBtn.type = 'button';
                        createBtn.className = 'bulk-tag-option bulk-tag-create';
                        createBtn.textContent = `+ Créer "${q.trim()}"`;
                        createBtn.addEventListener('click', async () => {
                            createBtn.disabled = true;
                            const created = await ensureTagOnAccount(entry.accountId, q.trim(), '#F2683A');
                            if (created) {
                                stageTagForCard(created);
                            } else {
                                Aether.toast('Impossible de créer ce tag.', 'error');
                                createBtn.disabled = false;
                            }
                        });
                        listEl.appendChild(createBtn);
                    } else if (filtered.length === 0) {
                        listEl.innerHTML = `<div class="label-xs" style="padding:8px;">Tape un nom pour créer un tag</div>`;
                    }
                };

                inp.addEventListener('input', () => renderOptions(inp.value));
                dropdown.appendChild(inp);
                dropdown.appendChild(listEl);
                renderOptions();
                addWrap.appendChild(dropdown);
                setTimeout(() => inp.focus(), 15);
            });

            addWrap.appendChild(addBtn);
            zoneEl.appendChild(addWrap);

            const priceBtn = document.createElement('button');
            priceBtn.type = 'button';
            priceBtn.className = 'bulk-price-btn';
            priceBtn.title = 'Charger / actualiser le prix marché de cette carte';
            priceBtn.setAttribute('aria-label', `Actualiser le prix de ${entry.title}`);
            priceBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;
            priceBtn.addEventListener('click', async (ev) => {
                ev.stopPropagation();
                if (!entry.card_id || priceBtn.disabled) return;
                priceBtn.disabled = true;
                priceBtn.classList.add('is-spinning');
                entry.isPriceLoading = true;
                updateEntryPriceDom(entry);
                try {
                    const res = await Aether.invoke('market:card-price-lite', {
                        accountId: entry.accountId,
                        cardId: entry.card_id,
                        title: entry.title,
                        rarity: entry.rarity,
                        forceRefresh: true
                    });
                    entry.isPriceLoading = false;
                    Aether.notifyPriceUpdated?.({
                        cardId: entry.card_id,
                        rarity: entry.rarity,
                        avgPrice: res?.avgPrice ?? 0,
                        priceSource: res?.priceSource || ((res?.avgPrice || 0) > 0 ? 'market' : 'no_sales'),
                        statsByRarity: res?.statsByRarity
                    });
                } catch (err) {
                    entry.isPriceLoading = false;
                    updateEntryPriceDom(entry);
                    Aether.toast(`Prix (${entry.title}) : ${err.message}`, 'error');
                } finally {
                    priceBtn.disabled = false;
                    priceBtn.classList.remove('is-spinning');
                }
            });
            zoneEl.appendChild(priceBtn);

            const trashBtn = document.createElement('button');
            trashBtn.type = 'button';
            trashBtn.className = `bulk-trash-btn ${entry.isMarkedForDelete ? 'active' : ''}`;
            trashBtn.title = 'Marquer pour défausse';
            trashBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`;
            trashBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                entry.isMarkedForDelete = !entry.isMarkedForDelete;
                trashBtn.classList.toggle('active', entry.isMarkedForDelete);
                zoneEl.closest('.bulk-card-row')?.classList.toggle('is-marked-delete', entry.isMarkedForDelete);
                updateToolbarAndFooter(allEntries);
            });
            zoneEl.appendChild(trashBtn);
        }

        function renderModalContent() {
            const els = getEls();
            if (!els.modal || !els.cardsList) return;

            const allEntries = getActiveEntries();
            renderHeaderControls(allEntries);

            const q = searchQuery.trim().toLowerCase();
            const distinctAccs = new Set(allEntries.map(e => e.accountId));

            const filtered = allEntries.filter(e => {
                if (e.isDeleted) return false;
                if (activeAccountFilter !== 'ALL' && e.accountId !== activeAccountFilter) return false;
                if (activeRarity !== 'ALL' && e.rarity !== activeRarity) return false;
                if (q && !e.title.toLowerCase().includes(q) && !(e.category || '').toLowerCase().includes(q)) return false;
                return true;
            });

            filtered.sort((a, b) => {
                const aMarket = a.price_source === 'market' ? 1 : 0;
                const bMarket = b.price_source === 'market' ? 1 : 0;
                const aVal = aMarket ? Number(a.market_price || 0) : 0;
                const bVal = bMarket ? Number(b.market_price || 0) : 0;
                switch (sortMode) {
                    case 'rarity_desc': {
                        const diff = Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity);
                        return diff !== 0 ? diff : (bVal - aVal);
                    }
                    case 'price_desc': {
                        if (bMarket !== aMarket) return bMarket - aMarket;
                        const diff = bVal - aVal;
                        return diff !== 0 ? diff : (Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity));
                    }
                    case 'price_asc': {
                        if (bMarket !== aMarket) return bMarket - aMarket;
                        const diff = aVal - bVal;
                        return diff !== 0 ? diff : (Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity));
                    }
                    case 'tags_desc': return b.suggestedTags.size - a.suggestedTags.size;
                    case 'title_asc': return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
                    default: return a.obtainIndex - b.obtainIndex;
                }
            });

            els.cardsList.innerHTML = '';

            if (filtered.length === 0) {
                els.cardsList.innerHTML = `<div class="muted-empty" style="text-align:center;padding:36px 0;">Aucune carte à afficher pour ces filtres.</div>`;
                updateToolbarAndFooter(allEntries);
                return;
            }

            const frag = document.createDocumentFragment();
            for (const entry of filtered) {
                const row = document.createElement('div');
                row.className = `bulk-card-row ${entry.isMarkedForDelete ? 'is-marked-delete' : ''}`;
                row.dataset.entryUid = entry.uid;

                const titleEsc = Aether.escapeHtml(entry.title);
                const safeImgUrl = Aether.sanitizeUrl ? Aether.sanitizeUrl(entry.image_url) : '';
                const thumbHtml = safeImgUrl
                    ? `<img src="${Aether.escapeHtml(safeImgUrl)}" alt="${titleEsc}" loading="lazy">`
                    : `<div class="auc-thumb-fallback">${Aether.escapeHtml(entry.title.slice(0, 2).toUpperCase())}</div>`;

                const reasonsHtml = entry.matchedReasons.length > 0
                    ? `<span class="pill pill-accent" title="${Aether.escapeHtml(entry.matchedReasons.join(' | '))}">${Aether.escapeHtml(entry.matchedReasons[0])}${entry.matchedReasons.length > 1 ? ` +${entry.matchedReasons.length - 1}` : ''}</span>`
                    : '';

                row.innerHTML = `
                    <div class="bulk-card-left">
                        <button type="button" class="bulk-card-thumb" title="Voir le marché de cette carte">${thumbHtml}</button>
                        <span class="rarity-pill" data-rarity="${Aether.escapeHtml(entry.rarity)}">${Aether.escapeHtml(entry.rarity)}</span>
                        <div class="bulk-card-info">
                            <div class="bulk-card-title-line">
                                <button type="button" class="bulk-card-title-btn">${titleEsc}</button>
                                ${distinctAccs.size > 1 ? `<span class="pill pill-subtle">${Aether.escapeHtml(entry.accountLabel)}</span>` : ''}
                                ${entry.isDuplicate ? `<span class="pill pill-rose">Doublon</span>` : ''}
                                ${entry.is_shiny ? `<span class="pill pill-shiny">✦ Shiny</span>` : ''}
                                ${reasonsHtml}
                            </div>
                            <div class="bulk-card-meta">
                                <span class="bulk-card-price-slot">${formatEntryPriceHtml(entry)}</span>
                                <span class="util-sep">·</span>
                                <span>${Aether.escapeHtml(entry.category)}</span>
                                <span class="util-sep">·</span>
                                <span class="num">ATK ${entry.attack} / DEF ${entry.defense}</span>
                            </div>
                        </div>
                    </div>
                    <div class="bulk-tags-zone"></div>
                `;

                const openPrice = () => Aether.priceModal?.open(entry);
                row.querySelector('.bulk-card-thumb')?.addEventListener('click', openPrice);
                row.querySelector('.bulk-card-title-btn')?.addEventListener('click', openPrice);

                const tagsZone = row.querySelector('.bulk-tags-zone');
                if (tagsZone) renderTagsZone(entry, tagsZone, allEntries);

                frag.appendChild(row);
            }

            els.cardsList.appendChild(frag);
            updateToolbarAndFooter(allEntries);
        }

        async function open(batchId = null) {
            const els = getEls();
            if (!els.modal) return;
            previewSession = null;

            if (batchId && batches.some(b => b.id === batchId)) {
                activeBatchId = batchId;
            } else {
                activeBatchId = batches.length === 1 ? batches[0].id : 'ALL';
            }

            activeRarity = 'ALL';
            activeAccountFilter = 'ALL';
            searchQuery = '';
            if (els.searchInput) els.searchInput.value = '';

            const entries = getActiveEntries();
            const accIds = Array.from(new Set(entries.map(e => e.accountId).filter(Boolean)));
            await Promise.all(accIds.map(id => loadAccountTags(id, false)));

            renderModalContent();
            els.modal.hidden = false;
        }

        /**
         * Ouvre le modal de confirmation & ajustement d'Auto-Tagging pour n'importe quel lot de cartes
         * (Collection page courante, Post-Trade, Test de règles).
         */
        async function openPreview({ title = 'Prévisualisation Auto-Tagging', subtitle = '', cards = [] } = {}) {
            const els = getEls();
            if (!els.modal) return;
            if (!Array.isArray(cards) || cards.length === 0) {
                Aether.toast('Aucune carte à analyser.', 'info');
                return;
            }

            const entries = await buildEvaluatedEntries(cards);
            previewSession = {
                title,
                subtitle: subtitle || 'Vérifie les tags proposés, retire ou ajoute des tags puis clique sur Confirmer & Appliquer.',
                entries
            };

            activeRarity = 'ALL';
            activeAccountFilter = 'ALL';
            searchQuery = '';
            sortMode = 'tags_desc';
            if (els.searchInput) els.searchInput.value = '';
            if (els.sortSelect) els.sortSelect.value = 'tags_desc';

            renderModalContent();
            els.modal.hidden = false;
        }

        function close() {
            stopPriceLoading({ silent: true });
            closeAllTagDropdowns();
            const { modal } = getEls();
            if (modal) modal.hidden = true;
            previewSession = null;
        }

        function bindEvents() {
            const els = getEls();
            els.closeBtn?.addEventListener('click', close);
            els.footerCloseBtn?.addEventListener('click', close);
            els.modal?.addEventListener('click', (e) => {
                if (e.target === els.modal) close();
                else closeAllTagDropdowns();
            });

            els.batchSelect?.addEventListener('change', (e) => {
                stopPriceLoading({ silent: true });
                activeBatchId = e.target.value;
                activeAccountFilter = 'ALL';
                renderModalContent();
            });

            els.loadPricesBtn?.addEventListener('click', () => {
                if (priceLoaderState.active) {
                    stopPriceLoading();
                } else {
                    startPriceLoading();
                }
            });

            els.rarityPills?.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-bulk-rarity]');
                if (!btn) return;
                activeRarity = btn.dataset.bulkRarity;
                renderModalContent();
            });

            els.accountTabs?.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-bulk-acc]');
                if (!btn) return;
                activeAccountFilter = btn.dataset.bulkAcc;
                renderModalContent();
            });

            els.searchInput?.addEventListener('input', Aether.debounce(() => {
                searchQuery = els.searchInput.value || '';
                renderModalContent();
            }, 140));

            els.sortSelect?.addEventListener('change', (e) => {
                sortMode = e.target.value;
                renderModalContent();
            });

            // Propose le tag "Doublon" sur tous les doublons du lot (reste en attente de confirmation)
            els.tagDupsBtn?.addEventListener('click', async () => {
                const entries = getActiveEntries().filter(e => !e.isDeleted && e.isDuplicate);
                if (entries.length === 0) {
                    Aether.toast('Aucun doublon détecté dans ce lot.', 'info');
                    return;
                }
                isBusy = true;
                els.tagDupsBtn.disabled = true;
                try {
                    const accIds = Array.from(new Set(entries.map(e => e.accountId)));
                    let staged = 0;
                    for (const accId of accIds) {
                        const dupTag = await ensureTagOnAccount(accId, 'Doublon', '#F0506E');
                        if (!dupTag) continue;
                        for (const e of entries.filter(x => x.accountId === accId)) {
                            if (!e.suggestedTags.has(dupTag.id)) {
                                e.suggestedTags.add(dupTag.id);
                                staged++;
                            }
                        }
                    }
                    Aether.toast(staged > 0 ? `Tag "Doublon" ajouté à la sélection (${staged} carte(s)). Cliquez sur Confirmer & Appliquer.` : 'Tous les doublons ont déjà le tag Doublon.', 'info');
                    renderModalContent();
                } catch (err) {
                    Aether.toast(`Erreur doublons : ${err.message}`, 'error');
                } finally {
                    isBusy = false;
                    els.tagDupsBtn.disabled = false;
                }
            });

            // CONFIRMATION EXPLICITE : écriture groupée sur Supabase
            els.applyTagsBtn?.addEventListener('click', async () => {
                const entries = getActiveEntries().filter(e => !e.isDeleted && e.user_card_id);
                const assignmentsByAccount = {};
                const tracked = [];

                for (const e of entries) {
                    for (const tid of e.suggestedTags) {
                        if (!e.appliedTags.has(tid)) {
                            if (!assignmentsByAccount[e.accountId]) assignmentsByAccount[e.accountId] = [];
                            assignmentsByAccount[e.accountId].push({ user_card_id: e.user_card_id, tag_id: tid });
                            tracked.push({ entry: e, tagId: tid });
                        }
                    }
                }
                if (tracked.length === 0) return;

                isBusy = true;
                els.applyTagsBtn.disabled = true;
                els.applyTagsBtn.textContent = 'Application…';
                try {
                    const res = await Aether.invoke('autotag:apply-assignments', { assignmentsByAccount });
                    const errors = Array.isArray(res?.errors) ? res.errors : [];
                    const failedAccIds = new Set(errors.map(err => err.accountId).filter(Boolean));
                    let succeededCount = 0;

                    for (const item of tracked) {
                        if (!failedAccIds.has(item.entry.accountId)) {
                            item.entry.appliedTags.add(item.tagId);
                            succeededCount++;
                        }
                    }

                    if (errors.length > 0) {
                        const firstMsg = errors[0]?.message || 'Erreur inconnue';
                        Aether.toast(
                            succeededCount > 0
                                ? `${succeededCount} tag(s) appliqué(s), ${errors.length} compte(s) en erreur (${firstMsg}).`
                                : `Échec application tags : ${firstMsg}`,
                            'error',
                            4500
                        );
                    } else {
                        Aether.toast(`${res?.totalApplied ?? tracked.length} tag(s) appliqué(s) avec succès !`, 'success');
                    }
                } catch (err) {
                    Aether.toast(`Erreur application tags : ${err.message}`, 'error');
                } finally {
                    isBusy = false;
                    renderModalContent();
                }
            });

            els.discardBtn?.addEventListener('click', async () => {
                const marked = getActiveEntries().filter(e => !e.isDeleted && e.isMarkedForDelete && e.user_card_id);
                if (marked.length === 0) return;

                const ok = await Aether.openConfirm(
                    'Défausser les cartes sélectionnées',
                    `Recycler définitivement ${marked.length} carte(s) sélectionnée(s) ?`,
                    'Défausser',
                    true
                );
                if (!ok) return;

                isBusy = true;
                els.discardBtn.disabled = true;
                try {
                    const byAcc = new Map();
                    for (const e of marked) {
                        if (!byAcc.has(e.accountId)) byAcc.set(e.accountId, []);
                        byAcc.get(e.accountId).push(e);
                    }
                    for (const [accId, list] of byAcc.entries()) {
                        await Aether.invoke('collection:bulk-discard', {
                            accountId: accId,
                            cardIds: list.map(x => x.user_card_id)
                        });
                        list.forEach(x => { x.isDeleted = true; x.isMarkedForDelete = false; });
                    }
                    Aether.toast(`${marked.length} carte(s) recyclée(s).`, 'success');
                    const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                    if (fresh?.cards) {
                        Aether.state.collection = fresh.cards;
                        Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                    }
                } catch (err) {
                    Aether.toast(`Erreur défausse : ${err.message}`, 'error');
                } finally {
                    isBusy = false;
                    renderModalContent();
                }
            });
        }

        bindEvents();
        Aether.onPriceUpdated?.(applyPriceUpdateToEntries);

        Aether.bulkRecapModal = {
            ingestPullBatch,
            open,
            openPreview,
            close,
            getBatches: () => batches
        };
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initBulkRecapModal);
        } else {
            initBulkRecapModal();
        }
    }
})(typeof window !== 'undefined' ? window : globalThis);
