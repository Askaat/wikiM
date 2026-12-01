// ============================================================================
// Aether UI View : Collection & Triage (10,000+ Cartes 60 FPS VirtualGrid)
// Fichier : Aether/src/ui/scripts/views/collection-view.js
// ============================================================================

(function (global) {
    'use strict';

    function createCollectionView() {
        const Aether = global.Aether;
        let grid = null;

        // État unique et propre : zéro filtre codé en dur au démarrage
        const filterState = {
            query: '',
            rarities: new Set(),
            onlyShiny: false,
            onlyDuplicates: false,
            onlyFavorites: false,
            accountScope: 'ALL',
            sortBy: 'price_desc',
            selectionMode: false,
            page: 1,
            pageSize: 100
        };
        const TITLE_COLLATOR = typeof Intl !== 'undefined'
            ? new Intl.Collator('fr', { sensitivity: 'base' })
            : null;
        let lastFilteredCards = [];
        let lastPageCards = [];
        let totalPagesCount = 1;

        function populateAccountSelect() {
            const sel = document.getElementById('col-account-select');
            if (!sel) return;
            const accounts = Aether.state.accounts || [];
            const prev = filterState.accountScope;

            const opts = [`<option value="ALL">Tous les comptes</option>`];
            for (const acc of accounts) {
                const name = Aether.escapeHtml(acc.username || acc.authCache?.username || acc.label || acc.id);
                opts.push(`<option value="${Aether.escapeHtml(acc.id)}">${name}</option>`);
            }
            sel.innerHTML = opts.join('');
            sel.value = (prev === 'ALL' || accounts.some(a => a.id === prev)) ? prev : 'ALL';
            filterState.accountScope = sel.value;
        }

        function hasActiveFilters() {
            return Boolean(
                filterState.query.trim() ||
                filterState.rarities.size > 0 ||
                filterState.onlyShiny ||
                filterState.onlyDuplicates ||
                filterState.onlyFavorites ||
                filterState.accountScope !== 'ALL'
            );
        }

        function applyFilters({ resetScroll = false } = {}) {
            const allCards = Array.isArray(Aether.state.collection) ? Aether.state.collection : [];

            const scopeCards = filterState.accountScope === 'ALL'
                ? allCards
                : allCards.filter(c => (c.account_id || c.sourceAccountId) === filterState.accountScope);

            const dupCounts = new Map();
            for (const c of scopeCards) {
                dupCounts.set(c.card_id, (dupCounts.get(c.card_id) || 0) + 1);
            }

            const q = filterState.query.trim().toLowerCase();
            const filtered = [];

            for (const c of scopeCards) {
                const dupCount = dupCounts.get(c.card_id) || 1;
                if (filterState.rarities.size > 0 && !filterState.rarities.has(String(c.rarity || 'C').toUpperCase())) continue;
                if (filterState.onlyShiny && !c.is_shiny) continue;
                if (filterState.onlyDuplicates && dupCount < 2) continue;
                if (filterState.onlyFavorites && !c.is_favorite) continue;

                if (q) {
                    const tagsStr = Array.isArray(c.tags)
                        ? c.tags.map(t => (typeof t === 'string' ? t : t.name || '')).join(' ')
                        : '';
                    const hay = `${c.title || ''} ${c.category || ''} ${c.description || ''} ${tagsStr}`.toLowerCase();
                    if (!hay.includes(q)) continue;
                }

                filtered.push({ ...c, _dupCount: dupCount });
            }

            filtered.sort((a, b) => {
                const aHas = a.price_source === 'market' && Number(a.market_price ?? a.estimated_wb ?? 0) > 0 ? 1 : 0;
                const bHas = b.price_source === 'market' && Number(b.market_price ?? b.estimated_wb ?? 0) > 0 ? 1 : 0;
                const priceA = aHas ? Number(a.market_price ?? a.estimated_wb ?? 0) : 0;
                const priceB = bHas ? Number(b.market_price ?? b.estimated_wb ?? 0) : 0;
                switch (filterState.sortBy) {
                    case 'price_asc':
                        if (bHas !== aHas) return bHas - aHas;
                        return priceA - priceB || Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity);
                    case 'rarity_desc':
                        return Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity) || priceB - priceA;
                    case 'recent_desc':
                        return Number(b.created_at || 0) - Number(a.created_at || 0);
                    case 'title_asc':
                        return TITLE_COLLATOR
                            ? TITLE_COLLATOR.compare(a.title || '', b.title || '')
                            : String(a.title || '').localeCompare(String(b.title || ''), 'fr');
                    case 'price_desc':
                    default:
                        if (bHas !== aHas) return bHas - aHas;
                        return priceB - priceA || Aether.getRarityRank(b.rarity) - Aether.getRarityRank(a.rarity);
                }
            });

            lastFilteredCards = filtered;
            renderCurrentPage({ resetScroll });
            updateSummaryStrip(filtered, allCards.length);
            const resetBtn = document.getElementById('btn-col-reset');
            if (resetBtn) resetBtn.hidden = !hasActiveFilters();
        }

        function renderCurrentPage({ resetScroll = false } = {}) {
            if (resetScroll) {
                filterState.page = 1;
            }
            totalPagesCount = Math.max(1, Math.ceil(lastFilteredCards.length / filterState.pageSize));
            if (filterState.page > totalPagesCount) filterState.page = totalPagesCount;

            const startIdx = (filterState.page - 1) * filterState.pageSize;
            const pageCards = lastFilteredCards.slice(startIdx, startIdx + filterState.pageSize);
            lastPageCards = pageCards;

            if (grid) {
                grid.setCards(pageCards, { resetScroll: true });
            }

            updatePaginationBar(lastFilteredCards.length);
        }

        function updatePaginationBar(totalFiltered) {
            const prevBtn = document.getElementById('btn-col-prev-page');
            const nextBtn = document.getElementById('btn-col-next-page');
            const indEl = document.getElementById('col-page-indicator');
            const autoTagBtn = document.getElementById('btn-col-autotag-page');

            if (prevBtn) prevBtn.disabled = filterState.page <= 1;
            if (nextBtn) nextBtn.disabled = filterState.page >= totalPagesCount;
            if (indEl) {
                indEl.textContent = `Page ${filterState.page} / ${totalPagesCount} (${Aether.formatNumber(lastPageCards.length)} sur ${Aether.formatNumber(totalFiltered)})`;
            }
            if (autoTagBtn) {
                autoTagBtn.disabled = lastPageCards.length === 0;
            }
        }

        function updateSummaryStrip(filtered, totalAll) {
            const countEl = document.getElementById('col-summary-count');
            const uniqueEl = document.getElementById('col-summary-unique');
            const dupEl = document.getElementById('col-summary-dups');
            const valEl = document.getElementById('col-summary-value');
            const emptyEl = document.getElementById('col-empty-state');

            const uniqueIds = new Set();
            let totalWb = 0;
            let pricedCount = 0;
            for (const c of filtered) {
                uniqueIds.add(c.card_id);
                if (c.price_source === 'market' && Number(c.market_price ?? c.estimated_wb ?? 0) > 0) {
                    totalWb += Number(c.market_price ?? c.estimated_wb ?? 0);
                    pricedCount++;
                }
            }

            if (countEl) countEl.textContent = `${Aether.formatNumber(filtered.length)} / ${Aether.formatNumber(totalAll)} cartes`;
            if (uniqueEl) uniqueEl.textContent = `${Aether.formatNumber(uniqueIds.size)} uniques`;
            if (dupEl) dupEl.textContent = `${Aether.formatNumber(Math.max(0, filtered.length - uniqueIds.size))} doublons`;
            if (valEl) {
                valEl.textContent = pricedCount > 0 ? Aether.formatWb(totalWb) : '—';
                valEl.title = pricedCount > 0
                    ? `${pricedCount} / ${filtered.length} cartes avec prix marché chargé`
                    : 'Aucun prix marché chargé pour cette sélection';
            }
            if (emptyEl) emptyEl.hidden = filtered.length > 0;
        }

        function updateBatchDock(selectedCards = []) {
            const dock = document.getElementById('batch-selection-dock');
            const countEl = document.getElementById('batch-selected-count');
            const valEl = document.getElementById('batch-selected-value');
            if (!dock) return;

            dock.hidden = !filterState.selectionMode;
            let totalWb = 0;
            let pricedCount = 0;
            for (const c of selectedCards) {
                if (c.price_source === 'market' && Number(c.market_price ?? c.estimated_wb ?? 0) > 0) {
                    totalWb += Number(c.market_price ?? c.estimated_wb ?? 0);
                    pricedCount++;
                }
            }
            if (countEl) countEl.textContent = `${selectedCards.length} sélectionnée(s)`;
            if (valEl) {
                valEl.textContent = pricedCount > 0 ? Aether.formatWb(totalWb) : '—';
                valEl.title = pricedCount > 0 ? `${pricedCount} / ${selectedCards.length} cotées` : 'Prix marché non chargés';
            }

            const hasSel = selectedCards.length > 0;
            for (const id of ['btn-batch-discard', 'btn-batch-tag', 'btn-batch-flash-sell']) {
                const btn = document.getElementById(id);
                if (btn) btn.disabled = !hasSel;
            }
        }

        function setSelectionMode(enabled) {
            filterState.selectionMode = Boolean(enabled);
            const toggleBtn = document.getElementById('btn-col-selection-mode');
            if (toggleBtn) {
                toggleBtn.classList.toggle('active', filterState.selectionMode);
                toggleBtn.textContent = filterState.selectionMode ? 'Sélection active' : 'Mode Sélection';
            }
            if (grid) {
                grid.setSelectionMode(filterState.selectionMode);
            } else {
                updateBatchDock([]);
            }
        }

        function selectSurplusDuplicates() {
            if (!grid) return;
            const seen = new Set();
            const toSelect = [];
            for (const c of grid.cards) {
                const key = `${c.account_id || ''}:${c.card_id}`;
                if (seen.has(key)) {
                    if (!c.is_favorite) toSelect.push(c.user_card_id || c.id);
                } else {
                    seen.add(key);
                }
            }
            if (toSelect.length === 0) {
                Aether.toast('Aucun doublon surplus (hors favoris) à sélectionner.', 'info');
                return;
            }
            grid.selectIds(toSelect);
            Aether.toast(`${toSelect.length} doublon(s) sélectionné(s).`, 'info', 2200);
        }

        async function handleBatchDiscard() {
            const selected = grid?.getSelectedCards() || [];
            if (selected.length === 0) return;

            const ok = await Aether.openConfirm(
                'Recycler les cartes sélectionnées',
                `Défausser définitivement ${selected.length} carte(s) contre des Wikibidous ?`,
                `Recycler (${selected.length})`,
                true
            );
            if (!ok) return;

            const byAccount = new Map();
            for (const c of selected) {
                const accId = c.account_id || c.sourceAccountId || Aether.getMainAccount()?.id;
                if (!byAccount.has(accId)) byAccount.set(accId, []);
                byAccount.get(accId).push(c.user_card_id || c.id);
            }

            try {
                let discarded = 0;
                for (const [accId, cardIds] of byAccount.entries()) {
                    await Aether.invoke('collection:bulk-discard', { accountId: accId, cardIds });
                    discarded += cardIds.length;
                }
                const removedSet = new Set(selected.map(c => String(c.user_card_id || c.id)));
                Aether.state.collection = Aether.state.collection.filter(c => !removedSet.has(String(c.user_card_id || c.id)));
                setSelectionMode(false);
                applyFilters();
                Aether.toast(`${discarded} carte(s) recyclée(s) avec succès.`, 'success');
                await Aether.invoke('packs:sync-all').then(res => {
                    if (res?.accounts) {
                        Aether.state.accounts = res.accounts;
                        Aether.onAccountsStateChanged?.();
                    }
                }).catch(() => {});
            } catch (err) {
                Aether.toast(`Erreur recyclage : ${err.message}`, 'error');
            }
        }

        async function handleBatchFlashSell() {
            const selected = grid?.getSelectedCards() || [];
            if (selected.length === 0) return;
            if (selected.length > 5) {
                Aether.toast('Limite de 5 cartes par lot de Vente Flash -70%.', 'info');
                return;
            }

            const ok = await Aether.openConfirm(
                'Vente Flash -70% par lot',
                `Mettre ${selected.length} carte(s) en vente aux enchères pour 3h à -70% du prix moyen ?`,
                'Lancer les ventes',
                false
            );
            if (!ok) return;

            let sold = 0;
            const removedIds = new Set();
            for (const c of selected) {
                try {
                    await Aether.invoke('market:flash-sell', {
                        accountId: c.account_id || c.sourceAccountId,
                        userCardId: c.user_card_id || c.id,
                        cardId: c.card_id,
                        rarity: c.rarity,
                        fallbackAvgPrice: Number(c.estimated_wb || 20)
                    });
                    sold++;
                    removedIds.add(String(c.user_card_id || c.id));
                } catch (err) {
                    Aether.toast(`Échec sur "${c.title}" : ${err.message}`, 'error');
                    break;
                }
            }

            if (sold > 0) {
                Aether.state.collection = Aether.state.collection.filter(c => !removedIds.has(String(c.user_card_id || c.id)));
                setSelectionMode(false);
                applyFilters();
                Aether.toast(`${sold} enchère(s) Flash créées.`, 'success');
            }
        }

        async function openTagModal() {
            const selected = grid?.getSelectedCards() || [];
            if (selected.length === 0) return;

            const modal = document.getElementById('tag-modal');
            const listEl = document.getElementById('tag-modal-list');
            const subEl = document.getElementById('tag-modal-subtitle');
            const inputEl = document.getElementById('tag-new-name');
            const colorEl = document.getElementById('tag-new-color');
            if (!modal || !listEl) return;

            const firstAccId = selected[0]?.account_id || selected[0]?.sourceAccountId || Aether.getMainAccount()?.id;
            if (subEl) subEl.textContent = `Appliquer un tag à ${selected.length} carte(s) sélectionnée(s)`;
            if (inputEl) inputEl.value = '';
            listEl.innerHTML = `<div class="muted-empty">Chargement des tags…</div>`;
            modal.hidden = false;

            const renderTagList = (tags) => {
                if (!Array.isArray(tags) || tags.length === 0) {
                    listEl.innerHTML = `<div class="muted-empty">Aucun tag existant. Créez-en un ci-dessous.</div>`;
                    return;
                }
                listEl.innerHTML = tags.map(t => `
                    <button type="button" class="tag-option-btn" data-tag-id="${Aether.escapeHtml(t.id)}" data-tag-name="${Aether.escapeHtml(t.name)}" data-tag-color="${Aether.sanitizeColor(t.color, '#f59e0b')}">
                        <span class="tag-swatch" style="background:${Aether.sanitizeColor(t.color, '#f59e0b')}"></span>
                        <span>${Aether.escapeHtml(t.name)}</span>
                    </button>
                `).join('');
            };

            try {
                const tags = await Aether.invoke('tags:list', { accountId: firstAccId });
                Aether.state.tags = Array.isArray(tags) ? tags : [];
                renderTagList(Aether.state.tags);
            } catch (err) {
                listEl.innerHTML = `<div class="error-banner">${Aether.escapeHtml(err.message)}</div>`;
            }

            const applyTagToSelected = async (tagId, tagName, tagColor = '#f59e0b') => {
                const byAccount = new Map();
                for (const c of selected) {
                    const accId = c.account_id || c.sourceAccountId || firstAccId;
                    if (!byAccount.has(accId)) byAccount.set(accId, []);
                    byAccount.get(accId).push({ user_card_id: c.user_card_id || c.id, tag_id: tagId });
                }

                try {
                    const accountIds = Array.from(byAccount.keys());
                    let resolvedTagsByAcc = { [firstAccId]: { id: tagId } };
                    if (accountIds.length > 1 || !byAccount.has(firstAccId)) {
                        const multiRes = await Aether.invoke('tags:create-multi', {
                            accountIds,
                            name: tagName,
                            color: tagColor
                        });
                        resolvedTagsByAcc = multiRes?.createdByAccount || resolvedTagsByAcc;
                    }

                    let appliedCards = 0;
                    for (const [accId, rawAssignments] of byAccount.entries()) {
                        const resolvedTagId = resolvedTagsByAcc[accId]?.id || (accId === firstAccId ? tagId : null);
                        if (!resolvedTagId) continue;
                        const assignments = rawAssignments.map(a => ({ ...a, tag_id: resolvedTagId }));
                        await Aether.invoke('collection:apply-tags', { accountId: accId, assignments });
                        appliedCards += assignments.length;
                    }
                    modal.hidden = true;
                    Aether.toast(`Tag "${tagName}" appliqué à ${appliedCards} carte(s).`, 'success');
                } catch (err) {
                    Aether.toast(`Erreur tagging : ${err.message}`, 'error');
                }
            };

            listEl.onclick = (e) => {
                const btn = e.target.closest('[data-tag-id]');
                if (!btn) return;
                applyTagToSelected(btn.dataset.tagId, btn.dataset.tagName, btn.dataset.tagColor || '#f59e0b');
            };

            const createBtn = document.getElementById('btn-tag-create-apply');
            if (createBtn) {
                createBtn.onclick = async () => {
                    const name = (inputEl?.value || '').trim();
                    if (!name) {
                        Aether.toast('Saisis un nom de tag.', 'info');
                        return;
                    }
                    const color = colorEl?.value || '#f59e0b';
                    createBtn.disabled = true;
                    try {
                        const created = await Aether.invoke('tags:create', {
                            accountId: firstAccId,
                            name,
                            color
                        });
                        const tagObj = Array.isArray(created) ? created[0] : created;
                        if (tagObj?.id) {
                            await applyTagToSelected(tagObj.id, tagObj.name || name, tagObj.color || color);
                        }
                    } catch (err) {
                        Aether.toast(`Création tag échouée : ${err.message}`, 'error');
                    } finally {
                        createBtn.disabled = false;
                    }
                };
            }
        }

        async function syncRemote() {
            const btn = document.getElementById('btn-col-sync');
            if (btn) btn.disabled = true;
            try {
                const res = await Aether.invoke('collection:fetch', { unified: true, forceRemote: true });
                if (Array.isArray(res?.cards)) {
                    Aether.state.collection = res.cards;
                    applyFilters();
                    Aether.toast(`${res.cards.length} cartes synchronisées depuis Supabase.`, 'success');
                }
            } catch (err) {
                Aether.toast(`Synchronisation échouée : ${err.message}`, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        function init() {
            const viewportEl = document.getElementById('collection-virtual-viewport');
            if (viewportEl && global.VirtualCardGrid) {
                grid = new global.VirtualCardGrid({
                    viewportEl,
                    onSelectionChange: (selectedCards) => updateBatchDock(selectedCards),
                    onCardClick: (card) => Aether.priceModal?.open(card)
                });
            }

            const searchEl = document.getElementById('col-search-input');
            searchEl?.addEventListener('input', Aether.debounce(() => {
                filterState.query = searchEl.value || '';
                applyFilters({ resetScroll: true });
            }, 120));

            document.getElementById('col-account-select')?.addEventListener('change', (e) => {
                filterState.accountScope = e.target.value;
                applyFilters({ resetScroll: true });
            });

            document.getElementById('col-sort-select')?.addEventListener('change', (e) => {
                filterState.sortBy = e.target.value;
                applyFilters({ resetScroll: true });
            });

            document.getElementById('col-rarity-chips')?.addEventListener('click', (e) => {
                const chip = e.target.closest('[data-rarity]');
                if (!chip) return;
                const r = chip.dataset.rarity;
                if (filterState.rarities.has(r)) {
                    filterState.rarities.delete(r);
                    chip.classList.remove('active');
                } else {
                    filterState.rarities.add(r);
                    chip.classList.add('active');
                }
                applyFilters({ resetScroll: true });
            });

            const toggleChip = (id, key) => {
                const btn = document.getElementById(id);
                btn?.addEventListener('click', () => {
                    filterState[key] = !filterState[key];
                    btn.classList.toggle('active', filterState[key]);
                    applyFilters({ resetScroll: true });
                });
            };
            toggleChip('btn-col-shiny', 'onlyShiny');
            toggleChip('btn-col-dups', 'onlyDuplicates');
            toggleChip('btn-col-favs', 'onlyFavorites');

            document.getElementById('btn-col-reset')?.addEventListener('click', () => {
                filterState.query = '';
                filterState.rarities.clear();
                filterState.onlyShiny = false;
                filterState.onlyDuplicates = false;
                filterState.onlyFavorites = false;
                filterState.accountScope = 'ALL';

                if (searchEl) searchEl.value = '';
                const accSel = document.getElementById('col-account-select');
                if (accSel) accSel.value = 'ALL';
                document.querySelectorAll('#col-rarity-chips .chip').forEach(el => el.classList.remove('active'));
                for (const id of ['btn-col-shiny', 'btn-col-dups', 'btn-col-favs']) {
                    document.getElementById(id)?.classList.remove('active');
                }
                applyFilters({ resetScroll: true });
            });

            document.getElementById('btn-col-autotag-page')?.addEventListener('click', async () => {
                if (lastPageCards.length === 0) {
                    Aether.toast('Aucune carte affichée sur cette page.', 'info');
                    return;
                }
                await Aether.bulkRecapModal?.openPreview?.({
                    title: `Auto-Tagging — Page ${filterState.page} (${lastPageCards.length} cartes)`,
                    subtitle: 'Règles évaluées uniquement sur la page courante. Ajuste ou retire des tags puis clique sur Confirmer & Appliquer.',
                    cards: lastPageCards
                });
            });

            document.getElementById('col-page-size')?.addEventListener('change', (e) => {
                const nextSize = Number(e.target.value);
                if ([50, 100, 200].includes(nextSize)) {
                    filterState.pageSize = nextSize;
                    filterState.page = 1;
                    renderCurrentPage({ resetScroll: true });
                }
            });

            document.getElementById('btn-col-prev-page')?.addEventListener('click', () => {
                if (filterState.page > 1) {
                    filterState.page--;
                    renderCurrentPage({ resetScroll: false });
                }
            });

            document.getElementById('btn-col-next-page')?.addEventListener('click', () => {
                if (filterState.page < totalPagesCount) {
                    filterState.page++;
                    renderCurrentPage({ resetScroll: false });
                }
            });

            document.getElementById('btn-col-selection-mode')?.addEventListener('click', () => {
                setSelectionMode(!filterState.selectionMode);
            });
            document.getElementById('btn-col-sync')?.addEventListener('click', syncRemote);

            document.getElementById('btn-batch-all')?.addEventListener('click', () => grid?.selectAllFiltered());
            document.getElementById('btn-batch-dups')?.addEventListener('click', selectSurplusDuplicates);
            document.getElementById('btn-batch-tag')?.addEventListener('click', openTagModal);
            document.getElementById('btn-batch-flash-sell')?.addEventListener('click', handleBatchFlashSell);
            document.getElementById('btn-batch-discard')?.addEventListener('click', handleBatchDiscard);
            document.getElementById('btn-batch-clear')?.addEventListener('click', () => setSelectionMode(false));

            const tagModal = document.getElementById('tag-modal');
            document.getElementById('btn-tag-modal-close')?.addEventListener('click', () => {
                if (tagModal) tagModal.hidden = true;
            });
            tagModal?.addEventListener('click', (e) => {
                if (e.target === tagModal) tagModal.hidden = true;
            });

            setSelectionMode(false);
            populateAccountSelect();

            Aether.onPriceUpdated?.(({ cardId, rarity, avgPrice, priceSource, statsByRarity } = {}) => {
                if (!cardId || !Array.isArray(Aether.state.collection)) return;
                const cid = String(cardId).trim();
                const reqRarity = rarity ? String(rarity).trim().toUpperCase() : null;
                let changed = false;

                for (const card of Aether.state.collection) {
                    if (String(card.card_id || '') !== cid) continue;
                    const r = String(card.rarity || 'C').toUpperCase();
                    let nextPrice = null;
                    let nextSource = null;

                    if (statsByRarity && statsByRarity[r]) {
                        const avg = Math.max(0, Math.round(Number(statsByRarity[r]?.avgPrice ?? 0)));
                        nextSource = avg > 0 ? 'market' : 'no_sales';
                        nextPrice = nextSource === 'market' ? avg : 0;
                    } else if (!reqRarity || r === reqRarity) {
                        const avg = Math.max(0, Math.round(Number(avgPrice ?? 0)));
                        nextSource = priceSource || (avg > 0 ? 'market' : 'no_sales');
                        nextPrice = nextSource === 'market' ? avg : 0;
                    } else {
                        continue;
                    }

                    card.price_source = nextSource;
                    card.market_price = nextSource === 'market' ? nextPrice : null;
                    card.estimated_wb = nextPrice ?? 0;
                    card.price = nextPrice ?? 0;
                    changed = true;
                }

                if (changed && Aether.state.activeView === 'collection') {
                    applyFilters({ resetScroll: false });
                }
            });
        }

        function onAccountsUpdated() {
            populateAccountSelect();
            applyFilters();
        }

        function onCollectionUpdated() {
            applyFilters();
        }

        function onShow() {
            populateAccountSelect();
            applyFilters();
        }

        return { init, onShow, onAccountsUpdated, onCollectionUpdated };
    }

    global.Aether.views.collection = createCollectionView();
})(typeof window !== 'undefined' ? window : globalThis);
