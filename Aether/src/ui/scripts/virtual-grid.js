// ============================================================================
// Aether UI : High-Performance 60 FPS Virtualized Card Grid
// Fichier : Aether/src/ui/scripts/virtual-grid.js
// ============================================================================

(function (global) {
    'use strict';

    class VirtualCardGrid {
        constructor({
            viewportEl,
            spacerEl = null,
            contentEl = null,
            cardWidth = 186,
            cardHeight = 274,
            gap = 14,
            overscanRows = 3,
            onSelectionChange = null,
            onCardClick = null
        }) {
            this.viewportEl = viewportEl;
            this.cardWidth = cardWidth;
            this.cardHeight = cardHeight;
            this.gap = gap;
            this.overscanRows = overscanRows;
            this.onSelectionChange = typeof onSelectionChange === 'function' ? onSelectionChange : () => {};
            this.onCardClick = typeof onCardClick === 'function' ? onCardClick : () => {};

            this.cards = [];
            this.selectedIds = new Set();
            this.selectionMode = false;
            this.lastClickedIndex = -1;
            this._rafPending = false;
            this._renderVersion = 0;
            this._lastRendered = null;

            this._ensureDom(spacerEl, contentEl);
            this._bindEvents();
        }

        _ensureDom(spacerEl, contentEl) {
            if (!this.viewportEl) return;
            this.viewportEl.classList.add('vgrid-viewport');

            if (spacerEl && contentEl) {
                this.spacerEl = spacerEl;
                this.contentEl = contentEl;
            } else {
                this.spacerEl = document.createElement('div');
                this.spacerEl.className = 'vgrid-spacer';
                this.contentEl = document.createElement('div');
                this.contentEl.className = 'vgrid-content';
                this.spacerEl.appendChild(this.contentEl);
                this.viewportEl.innerHTML = '';
                this.viewportEl.appendChild(this.spacerEl);
            }

            this.contentEl.style.setProperty('--vgrid-card-w', `${this.cardWidth}px`);
            this.contentEl.style.setProperty('--vgrid-card-h', `${this.cardHeight}px`);
            this.contentEl.style.setProperty('--vgrid-gap', `${this.gap}px`);
        }

        _bindEvents() {
            if (!this.viewportEl || !this.contentEl) return;

            this.viewportEl.addEventListener('scroll', () => this._scheduleRender(), { passive: true });

            if (typeof ResizeObserver !== 'undefined') {
                this._resizeObserver = new ResizeObserver(() => this._scheduleRender());
                this._resizeObserver.observe(this.viewportEl);
            } else if (typeof global.addEventListener === 'function') {
                global.addEventListener('resize', () => this._scheduleRender(), { passive: true });
            }

            this.contentEl.addEventListener('click', (event) => {
                const cardEl = event.target.closest('.vgrid-card');
                if (!cardEl) return;

                const idx = Number(cardEl.dataset.idx);
                const card = this.cards[idx];
                if (!card) return;
                const ucid = String(card.user_card_id || card.id);

                if (this.selectionMode || event.ctrlKey || event.metaKey) {
                    if (event.shiftKey && this.lastClickedIndex !== -1 && !Number.isNaN(idx)) {
                        const start = Math.min(this.lastClickedIndex, idx);
                        const end = Math.max(this.lastClickedIndex, idx);
                        for (let i = start; i <= end; i++) {
                            const item = this.cards[i];
                            if (item) this.selectedIds.add(String(item.user_card_id || item.id));
                        }
                        this.lastClickedIndex = idx;
                        this._renderVersion++;
                        this.render();
                    } else {
                        const willSelect = !this.selectedIds.has(ucid);
                        if (willSelect) this.selectedIds.add(ucid);
                        else this.selectedIds.delete(ucid);
                        cardEl.classList.toggle('selected', willSelect);
                        this.lastClickedIndex = idx;
                    }
                    this.onSelectionChange(this.getSelectedCards());
                    return;
                }

                this.onCardClick(card, event);
            });
        }

        _scheduleRender() {
            if (this._rafPending) return;
            this._rafPending = true;
            const raf = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame
                : (cb) => setTimeout(cb, 16);
            raf(() => {
                this._rafPending = false;
                this.render();
            });
        }

        setCards(cards = [], { resetScroll = false } = {}) {
            this.cards = Array.isArray(cards) ? cards : [];

            const validIds = new Set(this.cards.map(c => String(c.user_card_id || c.id)));
            for (const id of Array.from(this.selectedIds)) {
                if (!validIds.has(id)) this.selectedIds.delete(id);
            }

            if (resetScroll && this.viewportEl) {
                this.viewportEl.scrollTop = 0;
            }
            this.lastClickedIndex = -1;
            this._renderVersion++;
            this.render();
        }

        setSelectionMode(enabled) {
            this.selectionMode = Boolean(enabled);
            if (this.viewportEl) {
                this.viewportEl.classList.toggle('selection-active', this.selectionMode);
            }
            if (!this.selectionMode) {
                this.selectedIds.clear();
                this.lastClickedIndex = -1;
            }
            this._renderVersion++;
            this.render();
            this.onSelectionChange(this.getSelectedCards());
        }

        selectIds(ids = []) {
            for (const id of ids) {
                if (id) this.selectedIds.add(String(id));
            }
            this._renderVersion++;
            this.render();
            this.onSelectionChange(this.getSelectedCards());
        }

        selectAllFiltered() {
            for (const c of this.cards) {
                this.selectedIds.add(String(c.user_card_id || c.id));
            }
            this._renderVersion++;
            this.render();
            this.onSelectionChange(this.getSelectedCards());
        }

        clearSelection() {
            this.selectedIds.clear();
            this.lastClickedIndex = -1;
            this._renderVersion++;
            this.render();
            this.onSelectionChange([]);
        }

        getSelectedIds() {
            return Array.from(this.selectedIds);
        }

        getSelectedCards() {
            return this.cards.filter(c => this.selectedIds.has(String(c.user_card_id || c.id)));
        }

        _escape(str) {
            if (global.Aether?.escapeHtml) return global.Aether.escapeHtml(str);
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        _formatWb(n) {
            if (global.Aether?.formatWb) return global.Aether.formatWb(n);
            return `${Math.round(Number(n || 0))} WB`;
        }

        render() {
            if (!this.viewportEl || !this.spacerEl || !this.contentEl) return;

            const total = this.cards.length;
            const viewportWidth = Math.max(240, (this.viewportEl.clientWidth || 1000) - 24);
            const cols = Math.max(1, Math.floor((viewportWidth + this.gap) / (this.cardWidth + this.gap)));
            const rowHeight = this.cardHeight + this.gap;
            const totalRows = Math.ceil(total / cols);

            this.spacerEl.style.height = `${Math.max(0, totalRows * rowHeight - this.gap)}px`;

            if (total === 0) {
                this._lastRendered = null;
                this.contentEl.style.transform = 'translateY(0px)';
                this.contentEl.innerHTML = '';
                return;
            }

            const scrollTop = this.viewportEl.scrollTop || 0;
            const viewportHeight = this.viewportEl.clientHeight || 720;

            const startRow = Math.max(0, Math.floor(scrollTop / rowHeight) - this.overscanRows);
            const endRow = Math.min(totalRows, Math.ceil((scrollTop + viewportHeight) / rowHeight) + this.overscanRows);

            const startIndex = startRow * cols;
            const endIndex = Math.min(total, endRow * cols);

            if (
                this._lastRendered &&
                this._lastRendered.startIndex === startIndex &&
                this._lastRendered.endIndex === endIndex &&
                this._lastRendered.cols === cols &&
                this._lastRendered.version === this._renderVersion
            ) {
                return;
            }
            this._lastRendered = { startIndex, endIndex, cols, version: this._renderVersion };

            this.contentEl.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
            this.contentEl.style.transform = `translateY(${startRow * rowHeight}px)`;

            let html = '';
            for (let i = startIndex; i < endIndex; i++) {
                const c = this.cards[i];
                const ucid = String(c.user_card_id || c.id);
                const isSel = this.selectedIds.has(ucid);
                const rarity = this._escape(String(c.rarity || 'C').toUpperCase());
                const title = this._escape(c.title || 'Carte inconnue');
                const category = this._escape(c.category || 'WikiMasters');
                const initials = this._escape((c.title || 'WM').slice(0, 2).toUpperCase());
                const rawPrice = Number(c.market_price ?? c.estimated_wb ?? c.price ?? 0);
                const isRealPrice = c.price_source === 'market' && rawPrice > 0;
                const isNoSales = c.price_source === 'no_sales';
                const priceHtml = isRealPrice
                    ? `<span class="vgrid-price" title="Prix moyen marché WikiMasters">${this._formatWb(rawPrice)}</span>`
                    : (isNoSales
                        ? `<span class="vgrid-price vgrid-price-muted" title="Aucune vente enregistrée sur le marché">—</span>`
                        : `<span class="vgrid-price vgrid-price-muted" title="Prix marché non chargé">—</span>`);
                const dupCount = Number(c._dupCount || c.copiesCount || 1);
                const atk = Number(c.attack || 0);
                const def = Number(c.defense || 0);

                const safeImgUrl = global.Aether?.sanitizeUrl ? global.Aether.sanitizeUrl(c.image_url) : '';
                const imgHtml = safeImgUrl
                    ? `<img class="vgrid-img" src="${this._escape(safeImgUrl)}" alt="${title}" loading="lazy">`
                    : `<div class="vgrid-img-fallback">${initials}</div>`;

                const shinyHtml = c.is_shiny ? '<span class="badge-shiny" title="Shiny">✦</span>' : '';
                const favHtml = c.is_favorite ? '<span class="badge-fav" title="Favori">★</span>' : '';
                const dupHtml = dupCount > 1 ? `<span class="badge-dup">×${dupCount}</span>` : '';
                const altHtml = c.isFromAlt
                    ? `<span class="badge-alt" title="${this._escape(c.sourceAccountUsername || 'Alt')}">${this._escape(c.sourceAccountUsername || 'Alt')}</span>`
                    : '';

                html += `
                    <article class="vgrid-card ${isSel ? 'selected' : ''}" data-ucid="${this._escape(ucid)}" data-idx="${i}" data-rarity="${rarity}" tabindex="0">
                        <div class="vgrid-media">
                            ${imgHtml}
                            <div class="vgrid-badges-left">
                                <span class="rarity-pill" data-rarity="${rarity}">${rarity}</span>
                                ${shinyHtml}
                                ${favHtml}
                            </div>
                            <div class="vgrid-badges-right">
                                ${altHtml}
                                <span class="vgrid-check" aria-hidden="true">✓</span>
                            </div>
                        </div>
                        <div class="vgrid-body">
                            <h4 class="vgrid-title" title="${title}">${title}</h4>
                            <div class="vgrid-meta">
                                <span class="vgrid-cat">${category}</span>
                                <span class="vgrid-stats">${atk}/${def}</span>
                            </div>
                            <div class="vgrid-footer">
                                ${priceHtml}
                                ${dupHtml}
                            </div>
                        </div>
                    </article>
                `;
            }

            this.contentEl.innerHTML = html;
        }

        destroy() {
            if (this._resizeObserver) {
                this._resizeObserver.disconnect();
            }
        }
    }

    global.VirtualCardGrid = VirtualCardGrid;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { VirtualCardGrid };
    }
})(typeof window !== 'undefined' ? window : globalThis);
