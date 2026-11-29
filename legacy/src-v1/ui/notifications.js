// ============================================================
// WikiM - UI: Non-blocking Toast Notifications (SRP: User Feedback)
// ============================================================
(function(W) {
    'use strict';

    class WikiMNotifier {
        constructor() {
            this._container = null;
        }

        _ensureContainer() {
            if (!this._container || !document.body.contains(this._container)) {
                this._container = document.createElement('div');
                this._container.id = 'wm-toast-container';
                this._container.style.cssText = `
                    position: fixed;
                    bottom: 24px;
                    right: 24px;
                    z-index: 999999;
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                    pointer-events: none;
                `;
                document.body.appendChild(this._container);
            }
            return this._container;
        }

        show(message, type = 'info', duration = 3500) {
            const container = this._ensureContainer();
            const toast = document.createElement('div');

            const bgColors = {
                info: 'rgba(30, 27, 46, 0.95)',
                success: 'rgba(16, 44, 30, 0.95)',
                warning: 'rgba(50, 36, 16, 0.95)',
                error: 'rgba(50, 18, 24, 0.95)'
            };

            const borderColors = {
                info: '#6366f1',
                success: '#10b981',
                warning: '#f59e0b',
                error: '#ef4444'
            };

            const icons = {
                info: 'ℹ️',
                success: '✓',
                warning: '⚠️',
                error: '❌'
            };

            toast.style.cssText = `
                min-width: 260px;
                max-width: 420px;
                padding: 12px 16px;
                border-radius: 10px;
                background: ${bgColors[type] || bgColors.info};
                border: 1px solid ${borderColors[type] || borderColors.info};
                color: #f1f5f9;
                font-family: 'Segoe UI', system-ui, sans-serif;
                font-size: 13px;
                box-shadow: 0 8px 24px rgba(0,0,0,0.5), 0 0 12px ${borderColors[type]}33;
                display: flex;
                align-items: center;
                gap: 12px;
                pointer-events: auto;
                opacity: 0;
                transform: translateY(12px);
                transition: opacity 0.25s ease, transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
            `;

            toast.innerHTML = `
                <span style="font-size: 16px; flex-shrink: 0;">${icons[type] || '●'}</span>
                <span style="flex: 1; line-height: 1.4;">${String(message).replace(/</g, '&lt;')}</span>
            `;

            container.appendChild(toast);

            requestAnimationFrame(() => {
                toast.style.opacity = '1';
                toast.style.transform = 'translateY(0)';
            });

            setTimeout(() => {
                toast.style.opacity = '0';
                toast.style.transform = 'translateY(8px)';
                setTimeout(() => {
                    if (toast.parentElement) toast.parentElement.removeChild(toast);
                }, 300);
            }, duration);
        }

        info(msg, dur) { this.show(msg, 'info', dur); }
        success(msg, dur) { this.show(msg, 'success', dur); }
        warning(msg, dur) { this.show(msg, 'warning', dur); }
        error(msg, dur) { this.show(msg, 'error', dur); }
    }

    const notifier = new WikiMNotifier();

    W.WikiM = W.WikiM || {};
    W.WikiM.ui = W.WikiM.ui || {};
    W.WikiM.ui.notify = notifier;
    W.WikiM.ui.toast = (msg, type, dur) => notifier.show(msg, type, dur);

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
