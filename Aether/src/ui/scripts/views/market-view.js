// ============================================================================
// Aether UI View : Marché Live, Mes Enchères & Catalogue Global
// Fichier : Aether/src/ui/scripts/views/market-view.js
// ============================================================================

(function (global) {
    'use strict';

    function createMarketView() {
        const Aether = global.Aether;
        let activeTab = 'live';

        const liveState = {
            q: '',
            rarities: new Set(),
            sort: 'recent',
            dealsOnly: false,
            page: 1,
            limit: 36,
            hasMore: false,
            auctions: []
        };

        const catalogState = {
            q: '',
            rarities: new Set(),
            page: 1,
            limit: 40,
            hasMore: false,
            total: 0,
            cards: [],
            ownedSet: new Set(),
            wishlistSet: new Set(),
            friendOwners: {}
        };

        function switchSubTab(tab) {
            activeTab = tab;
            document.querySelectorAll('#view-market [data-market-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.marketTab === tab);
            });
            document.querySelectorAll('#view-market .market-pane').forEach(pane => {
                const isTarget = pane.id === `market-pane-${tab}`;
                pane.hidden = !isTarget;
            });

            if (tab === 'live' && liveState.auctions.length === 0) loadLiveAuctions();
            if (tab === 'mine') loadMyMarketplace();
            if (tab === 'catalog' && catalogState.cards.length === 0) loadGlobalCatalog();
        }

        async function loadLiveAuctions() {
            const listEl = document.getElementById('market-live-grid');
            if (!listEl) return;
            listEl.innerHTML = `<div class="muted-empty">Chargement des enchères en cours…</div>`;

            try {
                const res = await Aether.invoke('market:list', {
                    page: liveState.page,
                    limit: liveState.limit,
                    sort: liveState.sort,
                    mine: 1,
                    q: liveState.q,
                    rarities: Array.from(liveState.rarities)
                });
                const raw = Array.isArray(res) ? res : (res?.auctions || res?.items || []);
                liveState.auctions = raw;
                liveState.hasMore = Boolean(res?.hasMore ?? (raw.length >= liveState.limit));
                renderLiveAuctions();
            } catch (err) {
                listEl.innerHTML = `<div class="error-banner">Erreur marché : ${Aether.escapeHtml(err.message)}</div>`;
            }
        }

        function renderLiveAuctions() {
            const listEl = document.getElementById('market-live-grid');
            const pageEl = document.getElementById('market-live-page');
            const prevBtn = document.getElementById('btn-market-prev');
            const nextBtn = document.getElementById('btn-market-next');
            if (!listEl) return;

            if (pageEl) pageEl.textContent = `Page ${liveState.page}`;
            if (prevBtn) prevBtn.disabled = liveState.page <= 1;
            if (nextBtn) nextBtn.disabled = !liveState.hasMore;

            const items = liveState.dealsOnly
                ? liveState.auctions.filter(auc => {
                    const card = auc.card || auc.user_card?.card || auc;
                    const avg = Number(auc.average_price || card?.average_price || 0);
                    const minBid = Aether.computeMinBid(auc);
                    return avg > 0 && minBid <= Math.round(avg * 0.8);
                })
                : liveState.auctions;

            if (items.length === 0) {
                listEl.innerHTML = `<div class="muted-empty">Aucune enchère correspondante.</div>`;
                return;
            }

            listEl.innerHTML = items.map((auc, idx) => {
                const card = auc.card || auc.user_card?.card || auc;
                const cardId = card?.id || auc.card_id || '';
                const title = Aether.escapeHtml(card?.wikipedia_title || card?.title || 'Carte');
                const rarity = Aether.escapeHtml(String(card?.rarity || auc.rarity || 'C').toUpperCase());
                const isShiny = Boolean(auc.is_shiny || auc.user_card?.is_shiny);
                const seller = Aether.escapeHtml(auc.seller?.username || auc.seller_username || 'Vendeur');
                const endStr = Aether.escapeHtml(Aether.formatRelativeTime(auc.end_at || auc.ends_at));
                const bidCount = Number(auc.bid_count || 0);
                const eff = Number(auc.effective_bid ?? auc.current_bid ?? 0);
                const base = Number(auc.base_amount ?? auc.starting_price ?? 0);
                const currentPrice = bidCount > 0 && eff > 0 ? eff : base;
                const minBid = Aether.computeMinBid(auc);
                const avg = Number(auc.average_price || card?.average_price || 0);
                const isDeal = avg > 0 && minBid <= Math.round(avg * 0.8);
                const deltaPct = avg > 0 ? Math.round(((minBid - avg) / avg) * 100) : null;

                const safeLiveImg = Aether.sanitizeUrl ? Aether.sanitizeUrl(card?.image_url) : '';
                const imgHtml = safeLiveImg
                    ? `<img src="${Aether.escapeHtml(safeLiveImg)}" alt="${title}" loading="lazy">`
                    : `<div class="auc-thumb-fallback">${Aether.escapeHtml((card?.title || 'WM').slice(0, 2).toUpperCase())}</div>`;

                return `
                    <article class="auction-card" data-rarity="${rarity}" data-auc-idx="${idx}">
                        <div class="auction-head">
                            <div class="auction-thumb">${imgHtml}</div>
                            <div class="auction-info">
                                <div class="auction-badges">
                                    <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                                    ${isShiny ? '<span class="badge-shiny">✦</span>' : ''}
                                    ${isDeal ? `<span class="pill pill-emerald">Deal ${deltaPct}%</span>` : ''}
                                </div>
                                <h4 class="auction-title" title="${title}">${title}</h4>
                                <div class="auction-meta">${seller} • Fin ${endStr} • ${bidCount} mise(s)</div>
                            </div>
                        </div>
                        <div class="auction-pricing">
                            <div>
                                <span class="label-xs">Enchère actuelle</span>
                                <strong class="price-strong">${Aether.formatWb(currentPrice)}</strong>
                            </div>
                            <div>
                                <span class="label-xs">Moyenne marché</span>
                                <span class="price-muted">${avg > 0 ? Aether.formatWb(avg) : '—'}</span>
                            </div>
                        </div>
                        <div class="auction-controls">
                            <input type="number" class="input input-sm bid-input" min="${minBid}" value="${minBid}" aria-label="Montant de l'enchère">
                            <button type="button" class="btn btn-primary btn-sm" data-bid-auc="${Aether.escapeHtml(auc.id)}">Enchérir</button>
                            <button type="button" class="btn btn-secondary btn-sm" data-inspect-card="${Aether.escapeHtml(cardId)}" data-inspect-idx="${idx}">Marché</button>
                        </div>
                    </article>
                `;
            }).join('');

            listEl.querySelectorAll('[data-bid-auc]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const cardEl = btn.closest('.auction-card');
                    const input = cardEl?.querySelector('.bid-input');
                    const amount = Number(input?.value || 0);
                    const aucId = btn.dataset.bidAuc;
                    if (!amount || amount <= 0) return;

                    btn.disabled = true;
                    try {
                        await Aether.invoke('market:bid', { auctionId: aucId, amount });
                        Aether.toast(`Enchère de ${Aether.formatWb(amount)} placée !`, 'success');
                        await loadLiveAuctions();
                    } catch (err) {
                        Aether.toast(`Enchère refusée : ${err.message}`, 'error');
                        btn.disabled = false;
                    }
                });
            });

            listEl.querySelectorAll('[data-inspect-idx]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const auc = items[Number(btn.dataset.inspectIdx)];
                    if (!auc) return;
                    const card = auc.card || auc.user_card?.card || auc;
                    Aether.priceModal?.open({
                        card_id: card?.id || auc.card_id,
                        title: card?.wikipedia_title || card?.title,
                        rarity: card?.rarity || auc.rarity,
                        image_url: card?.image_url,
                        is_shiny: Boolean(auc.is_shiny || auc.user_card?.is_shiny)
                    });
                });
            });
        }

        async function loadMyMarketplace() {
            const quotaEl = document.getElementById('market-mine-quota');
            const sellEl = document.getElementById('market-mine-selling');
            const bidEl = document.getElementById('market-mine-bidding');
            const histEl = document.getElementById('market-mine-history');
            if (!sellEl || !bidEl || !histEl) return;

            sellEl.innerHTML = `<div class="muted-empty">Chargement…</div>`;

            try {
                const mainId = Aether.getMainAccount()?.id;
                const data = await Aether.invoke('market:mine', { accountId: mainId });

                const sellingCount = Number(data?.sellingCount ?? (data?.selling?.length || 0));
                const maxAuc = Number(data?.maxConcurrentAuctions ?? 5);
                if (quotaEl) quotaEl.textContent = `En vente : ${sellingCount} / ${maxAuc}`;

                const selling = data?.selling || data?.activeSelling || [];
                const bidding = data?.bidding || data?.activeBidding || [];
                const history = data?.history || data?.won || data?.settled || [];

                sellEl.innerHTML = selling.length === 0
                    ? `<div class="muted-empty">Aucune vente active.</div>`
                    : selling.map(auc => renderMySellingRow(auc, mainId)).join('');

                bidEl.innerHTML = bidding.length === 0
                    ? `<div class="muted-empty">Aucune enchère en cours.</div>`
                    : bidding.map(auc => renderMyBiddingRow(auc)).join('');

                histEl.innerHTML = history.length === 0
                    ? `<div class="muted-empty">Aucun historique récent.</div>`
                    : history.slice(0, 20).map(auc => {
                        const card = auc.card || auc.user_card?.card || auc;
                        const title = Aether.escapeHtml(card?.wikipedia_title || card?.title || 'Carte');
                        const price = Aether.formatWb(auc.final_price ?? auc.effective_bid ?? auc.base_amount ?? 0);
                        const when = Aether.escapeHtml(Aether.formatRelativeTime(auc.settled_at || auc.end_at));
                        return `
                            <div class="mine-row">
                                <span class="rarity-pill" data-rarity="${Aether.escapeHtml(card?.rarity || 'C')}">${Aether.escapeHtml(card?.rarity || 'C')}</span>
                                <span class="mine-title">${title}</span>
                                <strong class="mine-price">${price}</strong>
                                <span class="mine-meta">${when}</span>
                            </div>
                        `;
                    }).join('');

                bindMyMarketplaceActions(sellEl, bidEl, mainId);
            } catch (err) {
                sellEl.innerHTML = `<div class="error-banner">${Aether.escapeHtml(err.message)}</div>`;
            }
        }

        function renderMySellingRow(auc) {
            const card = auc.card || auc.user_card?.card || auc;
            const title = Aether.escapeHtml(card?.wikipedia_title || card?.title || 'Carte');
            const rarity = Aether.escapeHtml(card?.rarity || auc.rarity || 'C');
            const bidCount = Number(auc.bid_count || 0);
            const current = bidCount > 0 ? Number(auc.effective_bid || 0) : Number(auc.base_amount || 0);
            const endTs = auc.end_at ? new Date(auc.end_at).getTime() : 0;
            const ended = endTs > 0 && endTs <= Date.now();

            return `
                <div class="mine-row" data-auc-id="${Aether.escapeHtml(auc.id)}">
                    <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                    <div class="mine-main">
                        <strong class="mine-title">${title}</strong>
                        <span class="mine-meta">${bidCount} mise(s) • Fin ${Aether.escapeHtml(Aether.formatRelativeTime(auc.end_at))}</span>
                    </div>
                    <strong class="mine-price">${Aether.formatWb(current)}</strong>
                    <div class="mine-actions">
                        ${bidCount === 0 && !ended ? `
                            <input type="number" class="input input-xs reprice-input" min="1" value="${Math.max(1, current)}" aria-label="Nouveau prix">
                            <button type="button" class="btn btn-secondary btn-sm" data-action="reprice">Reprice</button>
                        ` : ''}
                        ${ended ? `<button type="button" class="btn btn-primary btn-sm" data-action="settle">Finaliser</button>` : ''}
                        ${!ended && bidCount === 0 ? `<button type="button" class="btn btn-danger btn-sm" data-action="cancel">Annuler</button>` : ''}
                    </div>
                </div>
            `;
        }

        function renderMyBiddingRow(auc) {
            const card = auc.card || auc.user_card?.card || auc;
            const title = Aether.escapeHtml(card?.wikipedia_title || card?.title || 'Carte');
            const rarity = Aether.escapeHtml(card?.rarity || auc.rarity || 'C');
            const minBid = Aether.computeMinBid(auc);
            const isLeading = Boolean(auc.is_highest_bidder ?? auc.isLeading ?? auc.leading);

            return `
                <div class="mine-row" data-auc-id="${Aether.escapeHtml(auc.id)}">
                    <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                    <div class="mine-main">
                        <strong class="mine-title">${title}</strong>
                        <span class="mine-meta">
                            <span class="pill ${isLeading ? 'pill-emerald' : 'pill-rose'}">${isLeading ? 'En tête' : 'Surenchéri'}</span>
                            • Fin ${Aether.escapeHtml(Aether.formatRelativeTime(auc.end_at))}
                        </span>
                    </div>
                    <strong class="mine-price">${Aether.formatWb(auc.effective_bid || auc.base_amount || 0)}</strong>
                    <div class="mine-actions">
                        <button type="button" class="btn btn-primary btn-sm" data-action="outbid" data-min-bid="${minBid}">Surenchérir (${minBid})</button>
                    </div>
                </div>
            `;
        }

        function bindMyMarketplaceActions(sellEl, bidEl, mainId) {
            sellEl.querySelectorAll('[data-action]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const row = btn.closest('[data-auc-id]');
                    const auctionId = row?.dataset.aucId;
                    const action = btn.dataset.action;
                    if (!auctionId) return;

                    btn.disabled = true;
                    try {
                        if (action === 'reprice') {
                            const newBaseAmount = Number(row.querySelector('.reprice-input')?.value || 0);
                            if (newBaseAmount <= 0) return;
                            await Aether.invoke('market:reprice', { accountId: mainId, auctionId, newBaseAmount });
                            Aether.toast(`Prix mis à jour à ${Aether.formatWb(newBaseAmount)}.`, 'success');
                        } else if (action === 'settle') {
                            await Aether.invoke('market:settle', { accountId: mainId, auctionId });
                            Aether.toast('Enchère finalisée.', 'success');
                        } else if (action === 'cancel') {
                            const ok = await Aether.openConfirm('Annuler cette enchère ?', 'La carte retournera dans votre collection.', 'Annuler l\'enchère', true);
                            if (!ok) { btn.disabled = false; return; }
                            await Aether.invoke('market:cancel', { accountId: mainId, auctionId });
                            Aether.toast('Enchère annulée.', 'info');
                        }
                        await loadMyMarketplace();
                    } catch (err) {
                        Aether.toast(`Action échouée : ${err.message}`, 'error');
                        btn.disabled = false;
                    }
                });
            });

            bidEl.querySelectorAll('[data-action="outbid"]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const row = btn.closest('[data-auc-id]');
                    const auctionId = row?.dataset.aucId;
                    const amount = Number(btn.dataset.minBid || 0);
                    if (!auctionId || !amount) return;

                    btn.disabled = true;
                    try {
                        await Aether.invoke('market:bid', { auctionId, amount });
                        Aether.toast(`Surenchère de ${Aether.formatWb(amount)} placée.`, 'success');
                        await loadMyMarketplace();
                    } catch (err) {
                        Aether.toast(`Surenchère refusée : ${err.message}`, 'error');
                        btn.disabled = false;
                    }
                });
            });
        }

        async function loadGlobalCatalog() {
            const gridEl = document.getElementById('market-catalog-grid');
            if (!gridEl) return;
            gridEl.innerHTML = `<div class="muted-empty">Recherche dans le catalogue WikiMasters…</div>`;

            try {
                const mainId = Aether.getMainAccount()?.id;
                const res = await Aether.invoke('cards:search-global', {
                    accountId: mainId,
                    q: catalogState.q,
                    page: catalogState.page,
                    limit: catalogState.limit,
                    rarities: Array.from(catalogState.rarities)
                });

                catalogState.cards = Array.isArray(res?.cards) ? res.cards : [];
                catalogState.total = Number(res?.total || catalogState.cards.length);
                catalogState.hasMore = Boolean(res?.searchHasMore);
                catalogState.ownedSet = new Set(Array.isArray(res?.ownedCardIds) ? res.ownedCardIds : []);
                catalogState.wishlistSet = new Set(Array.isArray(res?.wishlistCardIds) ? res.wishlistCardIds : []);
                catalogState.friendOwners = res?.friendOwners || {};
                renderGlobalCatalog();
            } catch (err) {
                gridEl.innerHTML = `<div class="error-banner">Erreur catalogue : ${Aether.escapeHtml(err.message)}</div>`;
            }
        }

        function renderGlobalCatalog() {
            const gridEl = document.getElementById('market-catalog-grid');
            const metaEl = document.getElementById('market-catalog-meta');
            const pageEl = document.getElementById('market-catalog-page');
            const prevBtn = document.getElementById('btn-catalog-prev');
            const nextBtn = document.getElementById('btn-catalog-next');
            if (!gridEl) return;

            if (metaEl) metaEl.textContent = `${Aether.formatNumber(catalogState.total)} cartes trouvées`;
            if (pageEl) pageEl.textContent = `Page ${catalogState.page}`;
            if (prevBtn) prevBtn.disabled = catalogState.page <= 1;
            if (nextBtn) nextBtn.disabled = !catalogState.hasMore;

            if (catalogState.cards.length === 0) {
                gridEl.innerHTML = `<div class="muted-empty">Aucune carte trouvée dans le catalogue.</div>`;
                return;
            }

            gridEl.innerHTML = catalogState.cards.map((card, idx) => {
                const title = Aether.escapeHtml(card.wikipedia_title || card.title || 'Carte');
                const rarity = Aether.escapeHtml(String(card.rarity || 'C').toUpperCase());
                const owned = catalogState.ownedSet.has(card.id);
                const wishlist = catalogState.wishlistSet.has(card.id);
                const friends = Array.isArray(catalogState.friendOwners[card.id]) ? catalogState.friendOwners[card.id] : [];
                const safeCatImg = Aether.sanitizeUrl ? Aether.sanitizeUrl(card.image_url) : '';
                const imgHtml = safeCatImg
                    ? `<img src="${Aether.escapeHtml(safeCatImg)}" alt="${title}" loading="lazy">`
                    : `<div class="auc-thumb-fallback">${Aether.escapeHtml(title.slice(0, 2).toUpperCase())}</div>`;

                const friendsNames = friends.map(f => (typeof f === 'string' ? f : f.username || f.name)).filter(Boolean);

                return `
                    <button type="button" class="catalog-card" data-rarity="${rarity}" data-cat-idx="${idx}">
                        <div class="catalog-thumb">${imgHtml}</div>
                        <div class="catalog-body">
                            <div class="auction-badges">
                                <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                                ${owned ? '<span class="pill pill-emerald">Possédée</span>' : ''}
                                ${wishlist ? '<span class="pill pill-amber">Wishlist</span>' : ''}
                            </div>
                            <h4 class="auction-title" title="${title}">${title}</h4>
                            <div class="auction-meta">${Aether.escapeHtml(card.category || 'WikiMasters')}</div>
                            ${friendsNames.length > 0 ? `<div class="catalog-friends">Amis : ${Aether.escapeHtml(friendsNames.join(', '))}</div>` : ''}
                        </div>
                    </button>
                `;
            }).join('');

            gridEl.querySelectorAll('.catalog-card').forEach(btn => {
                btn.addEventListener('click', () => {
                    const card = catalogState.cards[Number(btn.dataset.catIdx)];
                    if (!card) return;
                    Aether.priceModal?.open({
                        ...card,
                        card_id: card.id,
                        title: card.wikipedia_title || card.title,
                        owned: catalogState.ownedSet.has(card.id),
                        wishlist: catalogState.wishlistSet.has(card.id),
                        friendOwners: catalogState.friendOwners[card.id] || []
                    });
                });
            });
        }

        function init() {
            document.querySelectorAll('#view-market [data-market-tab]').forEach(btn => {
                btn.addEventListener('click', () => switchSubTab(btn.dataset.marketTab));
            });

            const liveSearch = document.getElementById('market-live-search');
            liveSearch?.addEventListener('input', Aether.debounce(() => {
                liveState.q = liveSearch.value || '';
                liveState.page = 1;
                loadLiveAuctions();
            }, 260));

            document.getElementById('market-live-sort')?.addEventListener('change', (e) => {
                liveState.sort = e.target.value;
                liveState.page = 1;
                loadLiveAuctions();
            });

            document.getElementById('market-live-rarities')?.addEventListener('click', (e) => {
                const chip = e.target.closest('[data-rarity]');
                if (!chip) return;
                const r = chip.dataset.rarity;
                if (liveState.rarities.has(r)) {
                    liveState.rarities.delete(r);
                    chip.classList.remove('active');
                } else {
                    liveState.rarities.add(r);
                    chip.classList.add('active');
                }
                liveState.page = 1;
                loadLiveAuctions();
            });

            document.getElementById('btn-market-deals')?.addEventListener('click', (e) => {
                liveState.dealsOnly = !liveState.dealsOnly;
                e.currentTarget.classList.toggle('active', liveState.dealsOnly);
                renderLiveAuctions();
            });

            document.getElementById('btn-market-refresh')?.addEventListener('click', loadLiveAuctions);
            document.getElementById('btn-market-prev')?.addEventListener('click', () => {
                if (liveState.page > 1) { liveState.page--; loadLiveAuctions(); }
            });
            document.getElementById('btn-market-next')?.addEventListener('click', () => {
                if (liveState.hasMore) { liveState.page++; loadLiveAuctions(); }
            });

            document.getElementById('btn-market-mine-refresh')?.addEventListener('click', loadMyMarketplace);

            const catSearch = document.getElementById('market-catalog-search');
            catSearch?.addEventListener('input', Aether.debounce(() => {
                catalogState.q = catSearch.value || '';
                catalogState.page = 1;
                loadGlobalCatalog();
            }, 260));

            document.getElementById('market-catalog-rarities')?.addEventListener('click', (e) => {
                const chip = e.target.closest('[data-rarity]');
                if (!chip) return;
                const r = chip.dataset.rarity;
                if (catalogState.rarities.has(r)) {
                    catalogState.rarities.delete(r);
                    chip.classList.remove('active');
                } else {
                    catalogState.rarities.add(r);
                    chip.classList.add('active');
                }
                catalogState.page = 1;
                loadGlobalCatalog();
            });

            document.getElementById('btn-catalog-prev')?.addEventListener('click', () => {
                if (catalogState.page > 1) { catalogState.page--; loadGlobalCatalog(); }
            });
            document.getElementById('btn-catalog-next')?.addEventListener('click', () => {
                if (catalogState.hasMore) { catalogState.page++; loadGlobalCatalog(); }
            });
        }

        function onShow() {
            switchSubTab(activeTab);
        }

        return { init, onShow };
    }

    global.Aether.views.market = createMarketView();
})(typeof window !== 'undefined' ? window : globalThis);
