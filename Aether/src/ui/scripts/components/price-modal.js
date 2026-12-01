// ============================================================================
// Aether UI Component : Card Detail & Price History Modal (Pure SVG Chart)
// Fichier : Aether/src/ui/scripts/components/price-modal.js
// ============================================================================

(function (global) {
    'use strict';

    function escapeXml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function formatShortDate(dateStr) {
        if (!dateStr) return '—';
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime())) return String(dateStr).slice(0, 10);
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    function computeKpisFromBucket(bucket, fallbackData = {}) {
        const weekly = Array.isArray(bucket?.weekly) ? bucket.weekly : [];
        const monthly = Array.isArray(bucket?.monthly) ? bucket.monthly : [];

        const latestW = weekly.length > 0 ? weekly[weekly.length - 1] : null;
        const latestM = monthly.length > 0 ? monthly[monthly.length - 1] : null;
        const recentWeeks = weekly.slice(-4);

        const avgPrice = Math.round(Number(latestW?.avg ?? latestM?.avg ?? fallbackData.avgPrice ?? 0));
        const validMins = recentWeeks.map(w => Number(w.min || 0)).filter(n => n > 0);
        const minPrice = validMins.length > 0
            ? Math.min(...validMins)
            : Number(latestM?.min || fallbackData.minPrice || 0);
        const maxPrice = recentWeeks.length > 0
            ? Math.max(...recentWeeks.map(w => Number(w.max || 0)), 0)
            : Number(latestM?.max || fallbackData.maxPrice || 0);
        const volume30d = recentWeeks.length > 0
            ? recentWeeks.reduce((s, w) => s + Number(w.count || 0), 0)
            : Number(latestM?.count || fallbackData.volume30d || 0);
        const totalVolume = monthly.length > 0
            ? monthly.reduce((s, m) => s + Number(m.count || 0), 0)
            : Number(fallbackData.totalVolume || volume30d || 0);

        return { avgPrice, minPrice, maxPrice, volume30d, totalVolume, weekly, monthly };
    }

    function buildPriceChartSvg(series = []) {
        const clean = Array.isArray(series)
            ? series.filter(p => p && (Number(p.avg || 0) > 0 || Number(p.max || 0) > 0))
            : [];

        if (clean.length === 0) {
            return {
                svg: `<div class="chart-empty">Aucune transaction enregistrée pour cette période.</div>`,
                points: []
            };
        }

        const W = 600;
        const H = 190;
        const padL = 52;
        const padR = 18;
        const padT = 18;
        const padB = 30;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;

        const allVals = [];
        for (const p of clean) {
            const avg = Number(p.avg || 0);
            const min = Number(p.min || avg);
            const max = Number(p.max || avg);
            allVals.push(avg, min, max);
        }

        let rawMin = Math.min(...allVals.filter(v => v >= 0));
        let rawMax = Math.max(...allVals);
        if (!Number.isFinite(rawMin)) rawMin = 0;
        if (!Number.isFinite(rawMax) || rawMax <= rawMin) rawMax = rawMin + 10;

        const span = rawMax - rawMin;
        const yMin = Math.max(0, Math.floor(rawMin - span * 0.1));
        const yMax = Math.ceil(rawMax + span * 0.1);
        const ySpan = Math.max(1, yMax - yMin);

        const toX = (i) => clean.length === 1
            ? padL + plotW / 2
            : padL + (i / (clean.length - 1)) * plotW;
        const toY = (v) => padT + plotH - ((Number(v || 0) - yMin) / ySpan) * plotH;

        const pts = clean.map((p, i) => {
            const avg = Math.round(Number(p.avg || 0));
            const min = Math.round(Number(p.min || avg));
            const max = Math.round(Number(p.max || avg));
            const count = Number(p.count || 0);
            return {
                idx: i,
                start: p.start || '',
                label: formatShortDate(p.start),
                avg,
                min,
                max,
                count,
                x: Number(toX(i).toFixed(1)),
                yAvg: Number(toY(avg).toFixed(1)),
                yMin: Number(toY(min).toFixed(1)),
                yMax: Number(toY(max).toFixed(1))
            };
        });

        const gridSteps = [0, 0.5, 1];
        const gridLines = gridSteps.map(ratio => {
            const val = Math.round(yMin + ySpan * ratio);
            const y = toY(val).toFixed(1);
            return `
                <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 4" />
                <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="#6B6F82" font-size="10" font-family="'JetBrains Mono', monospace">${val}</text>
            `;
        }).join('');

        let rangePoly = '';
        let avgPath = '';
        if (pts.length > 1) {
            const upper = pts.map(p => `${p.x},${p.yMax}`).join(' ');
            const lower = [...pts].reverse().map(p => `${p.x},${p.yMin}`).join(' ');
            rangePoly = `<polygon points="${upper} ${lower}" fill="rgba(242, 104, 58, 0.16)" />`;
            avgPath = `<polyline fill="none" stroke="#F2683A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${pts.map(p => `${p.x},${p.yAvg}`).join(' ')}" />`;
        } else {
            const p = pts[0];
            rangePoly = `<line x1="${p.x}" y1="${p.yMax}" x2="${p.x}" y2="${p.yMin}" stroke="rgba(242, 104, 58, 0.42)" stroke-width="6" stroke-linecap="round" />`;
        }

        const labelStep = Math.max(1, Math.ceil(pts.length / 6));
        const xLabels = pts.map((p, i) => {
            if (i % labelStep !== 0 && i !== pts.length - 1) return '';
            return `<text x="${p.x}" y="${H - 8}" text-anchor="middle" fill="#6B6F82" font-size="10" font-family="'JetBrains Mono', monospace">${escapeXml(p.label)}</text>`;
        }).join('');

        const dots = pts.map(p => {
            const tip = `${p.label} — Moy: ${p.avg} WB (Min ${p.min} / Max ${p.max}, ${p.count} ventes)`;
            return `
                <g class="chart-pt-group" data-pt-idx="${p.idx}">
                    <circle cx="${p.x}" cy="${p.yAvg}" r="11" fill="transparent" />
                    <circle class="chart-dot" cx="${p.x}" cy="${p.yAvg}" r="3.8" fill="#F2683A" stroke="#08090D" stroke-width="1.6">
                        <title>${escapeXml(tip)}</title>
                    </circle>
                </g>
            `;
        }).join('');

        const svg = `
            <svg class="price-svg" viewBox="0 0 ${W} ${H}" width="100%" height="190" role="img" aria-label="Graphique d'historique des prix">
                ${gridLines}
                ${rangePoly}
                ${avgPath}
                ${xLabels}
                ${dots}
            </svg>
        `;

        return { svg, points: pts };
    }

    function initPriceModal() {
        const Aether = global.Aether;
        if (!Aether || typeof document === 'undefined') return;

        let modalEl = null;
        let currentCard = null;
        let currentData = null;
        let currentRarity = null;
        let currentMode = 'weekly';
        let currentPoints = [];

        function getEls() {
            if (!modalEl) modalEl = document.getElementById('price-modal');
            return {
                modal: modalEl,
                closeBtn: document.getElementById('btn-price-modal-close'),
                thumb: document.getElementById('price-modal-thumb'),
                title: document.getElementById('price-modal-title'),
                badges: document.getElementById('price-modal-badges'),
                meta: document.getElementById('price-modal-meta'),
                friendsRow: document.getElementById('price-modal-friends'),
                rarityTabs: document.getElementById('price-modal-rarity-tabs'),
                kpis: document.getElementById('price-modal-kpis'),
                modeWeekly: document.getElementById('btn-chart-weekly'),
                modeMonthly: document.getElementById('btn-chart-monthly'),
                hoverStrip: document.getElementById('price-chart-readout'),
                chartWrap: document.getElementById('price-modal-chart'),
                recentList: document.getElementById('price-modal-recent'),
                actions: document.getElementById('price-modal-actions')
            };
        }

        function renderSeriesAndKpis() {
            const els = getEls();
            if (!currentData) return;

            const byRarity = currentData.byRarity || {};
            const rarityKeys = Object.keys(byRarity);
            if (!currentRarity) {
                currentRarity = currentCard?.rarity || currentData.rarity || rarityKeys[0] || null;
            }

            if (els.rarityTabs) {
                if (rarityKeys.length > 1 || (rarityKeys.length === 1 && currentRarity && !byRarity[currentRarity])) {
                    els.rarityTabs.hidden = false;
                    els.rarityTabs.innerHTML = rarityKeys.map(r => `
                        <button type="button" class="chip ${r === currentRarity ? 'active' : ''}" data-rarity-tab="${Aether.escapeHtml(r)}">
                            ${Aether.escapeHtml(r)}
                        </button>
                    `).join('');
                } else {
                    els.rarityTabs.hidden = true;
                    els.rarityTabs.innerHTML = '';
                }
            }

            const bucket = currentRarity && byRarity[currentRarity] ? byRarity[currentRarity] : null;
            const fallbackForBucket = (!bucket && (!currentCard?.rarity || currentRarity === currentCard.rarity))
                ? currentData
                : {};
            const kpis = computeKpisFromBucket(bucket, fallbackForBucket);

            if (els.kpis) {
                const lastSaleStr = currentData.lastSalePrice > 0 ? Aether.formatWb(currentData.lastSalePrice) : '—';
                const lastSaleTime = currentData.lastSaleAt ? Aether.formatRelativeTime(currentData.lastSaleAt) : 'Aucune vente récente';
                const rangeStr = kpis.maxPrice > 0 ? `${Aether.formatNumber(kpis.minPrice)} – ${Aether.formatNumber(kpis.maxPrice)} WB` : '—';

                els.kpis.innerHTML = `
                    <div class="kpi-box">
                        <span class="kpi-label">Prix Moyen</span>
                        <strong class="kpi-val num accent-gold">${kpis.avgPrice > 0 ? Aether.formatWb(kpis.avgPrice) : '—'}</strong>
                    </div>
                    <div class="kpi-box">
                        <span class="kpi-label">Fourchette 30j</span>
                        <strong class="kpi-val num">${Aether.escapeHtml(rangeStr)}</strong>
                    </div>
                    <div class="kpi-box">
                        <span class="kpi-label">Dernière Vente</span>
                        <strong class="kpi-val num accent-primary">${Aether.escapeHtml(lastSaleStr)}</strong>
                        <span class="kpi-sub">${Aether.escapeHtml(lastSaleTime)}</span>
                    </div>
                    <div class="kpi-box">
                        <span class="kpi-label">Volume (30j / Total)</span>
                        <strong class="kpi-val num">${Aether.formatNumber(kpis.volume30d)} / ${Aether.formatNumber(kpis.totalVolume)}</strong>
                    </div>
                `;
            }

            els.modeWeekly?.classList.toggle('active', currentMode === 'weekly');
            els.modeMonthly?.classList.toggle('active', currentMode === 'monthly');

            const series = currentMode === 'monthly' ? kpis.monthly : kpis.weekly;
            const { svg, points } = buildPriceChartSvg(series);
            currentPoints = points;
            if (els.chartWrap) els.chartWrap.innerHTML = svg;

            if (els.hoverStrip) {
                if (points.length > 0) {
                    const last = points[points.length - 1];
                    els.hoverStrip.textContent = `Dernier point (${last.label}) : Moy ${Aether.formatWb(last.avg)} • Min ${Aether.formatWb(last.min)} • Max ${Aether.formatWb(last.max)} (${last.count} ventes)`;
                } else {
                    els.hoverStrip.textContent = 'Aucune donnée historique disponible.';
                }
            }

            if (els.actions) {
                const avgRef = kpis.avgPrice || Number(currentCard?.estimated_wb || 20);
                const flashEst = Math.max(1, Math.round(avgRef * 0.3));
                const canFlashSell = Boolean(currentCard?.user_card_id);
                els.actions.innerHTML = `
                    <button type="button" class="btn btn-ghost" id="btn-modal-copy-title">Copier le titre</button>
                    ${canFlashSell ? `<button type="button" class="btn btn-primary" id="btn-modal-flash-sell">Vente Flash -70% (~${Aether.formatWb(flashEst)})</button>` : ''}
                `;

                document.getElementById('btn-modal-copy-title')?.addEventListener('click', () => {
                    const text = currentCard?.title || currentCard?.wikipedia_title || '';
                    if (global.navigator?.clipboard && text) {
                        global.navigator.clipboard.writeText(text).then(() => {
                            Aether.toast('Titre copié dans le presse-papiers.', 'info', 2000);
                        }).catch(() => {});
                    }
                });

                document.getElementById('btn-modal-flash-sell')?.addEventListener('click', async (ev) => {
                    const btn = ev.currentTarget;
                    const ok = await Aether.openConfirm(
                        'Confirmer la Vente Flash -70%',
                        `Mettre "${currentCard.title}" en vente aux enchères pour 3h à ~${Aether.formatWb(flashEst)} ?`,
                        'Mettre en vente',
                        false
                    );
                    if (!ok) return;

                    btn.disabled = true;
                    try {
                        await Aether.invoke('market:flash-sell', {
                            accountId: currentCard.account_id || currentCard.sourceAccountId,
                            userCardId: currentCard.user_card_id,
                            cardId: currentCard.card_id || currentCard.id,
                            rarity: currentRarity || currentCard.rarity,
                            fallbackAvgPrice: avgRef
                        });
                        Aether.toast('Enchère Flash -70% créée sur le marché !', 'success');
                        close();
                        const fresh = await Aether.invoke('collection:fetch', { unified: true, forceRemote: false });
                        if (fresh?.cards) {
                            Aether.state.collection = fresh.cards;
                            Aether.views.collection?.onCollectionUpdated?.(fresh.cards);
                        }
                    } catch (err) {
                        Aether.toast(`Vente échouée : ${err.message}`, 'error');
                        btn.disabled = false;
                    }
                });
            }
        }

        function renderRecentSales(recent = []) {
            const { recentList } = getEls();
            if (!recentList) return;
            if (!Array.isArray(recent) || recent.length === 0) {
                recentList.innerHTML = `<div class="muted-empty">Aucune vente récente enregistrée.</div>`;
                return;
            }
            recentList.innerHTML = recent.slice(0, 5).map(sale => {
                const price = Aether.formatWb(sale.final_price ?? sale.amount ?? sale.price ?? 0);
                const rarity = Aether.escapeHtml(sale.rarity || currentRarity || '—');
                const when = Aether.escapeHtml(Aether.formatRelativeTime(sale.settled_at || sale.created_at));
                return `
                    <div class="recent-sale-row">
                        <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                        <strong class="recent-sale-price">${Aether.escapeHtml(price)}</strong>
                        <span class="recent-sale-date">${when}</span>
                    </div>
                `;
            }).join('');
        }

        async function open(cardContext) {
            if (!cardContext) return;
            const els = getEls();
            if (!els.modal) return;

            const cardId = cardContext.card_id || cardContext.id;
            const title = cardContext.title || cardContext.wikipedia_title || 'Carte';
            const rarity = String(cardContext.rarity || 'C').toUpperCase();
            const imageUrl = Aether.sanitizeUrl ? Aether.sanitizeUrl(cardContext.image_url) : '';

            currentCard = {
                ...cardContext,
                card_id: cardId,
                title,
                rarity
            };
            currentData = null;
            currentRarity = rarity;
            currentMode = 'weekly';

            if (els.thumb) {
                els.thumb.innerHTML = imageUrl
                    ? `<img src="${Aether.escapeHtml(imageUrl)}" alt="${Aether.escapeHtml(title)}">`
                    : `<div class="modal-thumb-fallback">${Aether.escapeHtml(title.slice(0, 2).toUpperCase())}</div>`;
            }
            if (els.title) els.title.textContent = title;
            if (els.badges) {
                els.badges.innerHTML = `
                    <span class="rarity-pill" data-rarity="${Aether.escapeHtml(rarity)}">${Aether.escapeHtml(rarity)}</span>
                    ${cardContext.is_shiny ? '<span class="pill pill-shiny">✦ Shiny</span>' : ''}
                    ${cardContext.owned ? '<span class="pill pill-emerald">Possédée</span>' : ''}
                    ${cardContext.wishlist ? '<span class="pill pill-amber">Wishlist</span>' : ''}
                    ${cardContext.owner_username ? `<span class="pill pill-subtle">${Aether.escapeHtml(cardContext.owner_username)}</span>` : ''}
                `;
            }
            if (els.meta) {
                const cat = cardContext.category || 'WikiMasters';
                const stats = (cardContext.attack !== undefined || cardContext.defense !== undefined)
                    ? ` • ATK ${Number(cardContext.attack || 0)} / DEF ${Number(cardContext.defense || 0)}`
                    : '';
                els.meta.textContent = `${cat}${stats}`;
            }
            if (els.friendsRow) {
                const friends = Array.isArray(cardContext.friendOwners) ? cardContext.friendOwners : [];
                if (friends.length > 0) {
                    const names = friends.map(f => (typeof f === 'string' ? f : f.username || f.name)).filter(Boolean);
                    els.friendsRow.hidden = names.length === 0;
                    els.friendsRow.textContent = names.length > 0 ? `Amis possesseurs : ${names.join(', ')}` : '';
                } else {
                    els.friendsRow.hidden = true;
                    els.friendsRow.textContent = '';
                }
            }

            if (els.kpis) els.kpis.innerHTML = `<div class="skeleton-bar">Chargement de l'historique des prix…</div>`;
            if (els.chartWrap) els.chartWrap.innerHTML = `<div class="chart-empty">Récupération du graphique…</div>`;
            if (els.recentList) els.recentList.innerHTML = '';
            if (els.actions) els.actions.innerHTML = '';
            if (els.rarityTabs) els.rarityTabs.hidden = true;

            els.modal.hidden = false;

            try {
                const accountId = cardContext.account_id || cardContext.sourceAccountId || Aether.getMainAccount()?.id;
                const data = await Aether.invoke('market:price-history', {
                    accountId,
                    cardId,
                    title,
                    rarity
                });
                currentData = data || {};
                renderSeriesAndKpis();
                renderRecentSales(currentData.recent || []);

                const statsByRarity = {};
                if (currentData.statsByRarity && typeof currentData.statsByRarity === 'object') {
                    for (const [rKey, st] of Object.entries(currentData.statsByRarity)) {
                        const normR = String(rKey || '').toUpperCase();
                        const avg = Math.max(0, Math.round(Number(st?.avgPrice ?? 0)));
                        statsByRarity[normR] = {
                            avgPrice: avg,
                            priceSource: avg > 0 ? 'market' : 'no_sales'
                        };
                    }
                } else if (currentData.byRarity && typeof currentData.byRarity === 'object') {
                    for (const [rKey, b] of Object.entries(currentData.byRarity)) {
                        const normR = String(rKey || '').toUpperCase();
                        const computed = computeKpisFromBucket(b, {});
                        statsByRarity[normR] = {
                            avgPrice: computed.avgPrice,
                            priceSource: computed.avgPrice > 0 ? 'market' : 'no_sales'
                        };
                    }
                }
                const resolvedAvg = Math.max(0, Math.round(Number(currentData.avgPrice || 0)));
                Aether.notifyPriceUpdated?.({
                    cardId,
                    rarity,
                    avgPrice: resolvedAvg,
                    priceSource: resolvedAvg > 0 ? 'market' : 'no_sales',
                    statsByRarity
                });
            } catch (err) {
                if (els.kpis) els.kpis.innerHTML = `<div class="error-banner">Erreur prix : ${Aether.escapeHtml(err.message)}</div>`;
                if (els.chartWrap) els.chartWrap.innerHTML = `<div class="chart-empty">Impossible de charger l'historique.</div>`;
            }
        }

        function close() {
            const { modal } = getEls();
            if (modal) modal.hidden = true;
            currentCard = null;
        }

        function bindEvents() {
            const els = getEls();
            els.closeBtn?.addEventListener('click', close);
            els.modal?.addEventListener('click', (e) => {
                if (e.target === els.modal) close();
            });
            els.modeWeekly?.addEventListener('click', () => {
                currentMode = 'weekly';
                renderSeriesAndKpis();
            });
            els.modeMonthly?.addEventListener('click', () => {
                currentMode = 'monthly';
                renderSeriesAndKpis();
            });
            els.rarityTabs?.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-rarity-tab]');
                if (!btn) return;
                currentRarity = btn.dataset.rarityTab;
                renderSeriesAndKpis();
            });
            els.chartWrap?.addEventListener('mousemove', (e) => {
                const g = e.target.closest('.chart-pt-group');
                if (!g || !els.hoverStrip) return;
                const pt = currentPoints[Number(g.dataset.ptIdx)];
                if (!pt) return;
                els.hoverStrip.textContent = `${pt.label} : Moy ${Aether.formatWb(pt.avg)} • Min ${Aether.formatWb(pt.min)} • Max ${Aether.formatWb(pt.max)} (${pt.count} ventes)`;
            });
        }

        bindEvents();
        Aether.priceModal = { open, close, buildPriceChartSvg, computeKpisFromBucket };
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initPriceModal);
        } else {
            initPriceModal();
        }
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { buildPriceChartSvg, computeKpisFromBucket };
    }
})(typeof window !== 'undefined' ? window : globalThis);
