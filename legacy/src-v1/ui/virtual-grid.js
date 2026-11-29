// ============================================================
// WikiM - UI: Standalone Virtual Grid Component 60 FPS (SRP: Virtualization)
// ============================================================
(function(W) {
    'use strict';

    class VirtualCardGrid {
        constructor(gridEl, options = {}) {
            this.gridEl = gridEl;
            this.options = {
                cardMinWidth: options.cardMinWidth || 180,
                cardHeight: options.cardHeight || 286,
                gap: options.gap || 14,
                overscanRows: options.overscanRows || 2,
                renderCardFn: options.renderCardFn || null,
                onCardClick: options.onCardClick || null,
                ...options
            };
            this.items = [];
            this.meta = {};
            this.cols = 1;
            this.colWidth = 180;
            this.totalRows = 0;
            this.totalHeight = 0;
            this.renderedRange = { start: -1, end: -1 };
            this.rafId = null;

            this._setupContainer();
            this._bindEvents();
        }

        _setupContainer() {
            this.gridEl.innerHTML = '';
            this.spacerEl = document.createElement('div');
            this.spacerEl.className = 'virtual-grid-spacer';
            this.gridEl.appendChild(this.spacerEl);

            this.itemsEl = document.createElement('div');
            this.itemsEl.className = 'virtual-grid-items';
            this.gridEl.appendChild(this.itemsEl);
        }

        _bindEvents() {
            this._onScroll = () => {
                if (this.rafId) return;
                this.rafId = requestAnimationFrame(() => {
                    this.rafId = null;
                    this.renderVisible();
                });
            };
            this.gridEl.addEventListener('scroll', this._onScroll, { passive: true });

            if (typeof ResizeObserver !== 'undefined') {
                this._resizeObserver = new ResizeObserver(() => {
                    if (this.items.length > 0) {
                        this.computeLayout();
                        this.renderVisible(true);
                    }
                });
                this._resizeObserver.observe(this.gridEl);
            }

            // Délégation d'événement unique
            this.itemsEl.addEventListener('click', (e) => {
                const cardEl = e.target.closest('[data-col-ucid]');
                if (!cardEl) return;
                const ucid = cardEl.dataset.colUcid;
                if (typeof this.options.onCardClick === 'function') {
                    this.options.onCardClick(ucid, cardEl, e);
                }
            });
        }

        setData(items, meta = {}) {
            this.items = items || [];
            this.meta = meta || {};
            this.renderedRange = { start: -1, end: -1 };
            this.computeLayout();
            this.renderVisible(true);
        }

        computeLayout() {
            const paddingLeft = 6;
            const paddingRight = 6;
            const availableWidth = Math.max(180, (this.gridEl.clientWidth || 800) - paddingLeft - paddingRight);
            const { cardMinWidth, cardHeight, gap } = this.options;

            this.cols = Math.max(1, Math.floor((availableWidth + gap) / (cardMinWidth + gap)));
            this.colWidth = Math.floor((availableWidth - (this.cols - 1) * gap) / this.cols);
            this.totalRows = Math.ceil(this.items.length / this.cols);
            const rowStep = cardHeight + gap;
            this.totalHeight = this.totalRows > 0 ? (this.totalRows * rowStep - gap + 18) : 0;

            if (this.spacerEl) {
                this.spacerEl.style.height = `${this.totalHeight}px`;
            }
        }

        renderVisible(force = false) {
            if (!this.items || this.items.length === 0) {
                this.itemsEl.innerHTML = '';
                if (this.spacerEl) this.spacerEl.style.height = '0px';
                return;
            }

            const scrollTop = this.gridEl.scrollTop || 0;
            const viewportHeight = this.gridEl.clientHeight || 600;
            const { cardHeight, gap, overscanRows, renderCardFn } = this.options;
            const rowStep = cardHeight + gap;
            const paddingTop = 6;
            const paddingLeft = 6;

            const startRow = Math.max(0, Math.floor((scrollTop - paddingTop) / rowStep) - overscanRows);
            const endRow = Math.min(this.totalRows - 1, Math.ceil((scrollTop + viewportHeight - paddingTop) / rowStep) + overscanRows);

            const startIndex = Math.max(0, startRow * this.cols);
            const endIndex = Math.min(this.items.length - 1, (endRow + 1) * this.cols - 1);

            if (!force && this.renderedRange.start === startIndex && this.renderedRange.end === endIndex) {
                return;
            }

            this.renderedRange = { start: startIndex, end: endIndex };

            let html = '';
            for (let i = startIndex; i <= endIndex; i++) {
                const card = this.items[i];
                if (!card) continue;

                const row = Math.floor(i / this.cols);
                const col = i % this.cols;
                const top = paddingTop + row * rowStep;
                const left = paddingLeft + col * (this.colWidth + gap);

                if (typeof renderCardFn === 'function') {
                    html += renderCardFn(card, {
                        top,
                        left,
                        width: this.colWidth,
                        height: cardHeight,
                        meta: this.meta
                    });
                }
            }

            this.itemsEl.innerHTML = html;
        }

        destroy() {
            if (this._onScroll) this.gridEl.removeEventListener('scroll', this._onScroll);
            if (this._resizeObserver) this._resizeObserver.disconnect();
        }
    }

    W.WikiM = W.WikiM || {};
    W.WikiM.ui = W.WikiM.ui || {};
    W.WikiM.ui.VirtualCardGrid = VirtualCardGrid;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
