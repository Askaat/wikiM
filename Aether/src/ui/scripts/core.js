// ============================================================================
// Aether UI Core : Namespace, State, Formatting, Bid Math, Modals & Toasts
// Fichier : Aether/src/ui/scripts/core.js
// ============================================================================

(function (global) {
    'use strict';

    const RARITIES = ['L+', 'L', 'UR', 'SR', 'R', 'PC', 'C'];

    const RARITY_META = {
        'L+': { label: 'L+', name: 'Légendaire+', rank: 7, color: '#fb7185', bg: 'rgba(251, 113, 133, 0.18)' },
        'L':  { label: 'L',  name: 'Légendaire',  rank: 6, color: '#f87171', bg: 'rgba(248, 113, 113, 0.16)' },
        'UR': { label: 'UR', name: 'Ultra Rare',  rank: 5, color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.16)' },
        'SR': { label: 'SR', name: 'Super Rare',  rank: 4, color: '#c084fc', bg: 'rgba(192, 132, 252, 0.16)' },
        'R':  { label: 'R',  name: 'Rare',        rank: 3, color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)' },
        'PC': { label: 'PC', name: 'Peu Commune', rank: 2, color: '#34d399', bg: 'rgba(52, 211, 153, 0.16)' },
        'C':  { label: 'C',  name: 'Commune',     rank: 1, color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.16)' }
    };

    const PACK_REGEN_MS = 10 * 60 * 1000;
    const MAX_PACKS_PER_ACCOUNT = 10;

    const bridge = (typeof window !== 'undefined' && (window.aetherBridge || window.wikimBridge)) || null;

    const state = {
        activeView: 'packs',
        accounts: [],
        activeAccountId: 'ALL',
        openingAccountIds: new Set(),
        collection: [],
        collectionStats: null,
        notifications: [],
        lanStatus: null,
        tags: []
    };

    const views = {};
    const priceListeners = new Set();

    function onPriceUpdated(fn) {
        if (typeof fn !== 'function') return () => {};
        priceListeners.add(fn);
        return () => priceListeners.delete(fn);
    }

    function notifyPriceUpdated(payload) {
        if (!payload) return;
        for (const fn of Array.from(priceListeners)) {
            try {
                fn(payload);
            } catch (_) {}
        }
    }

    async function invoke(channel, payload) {
        if (!bridge || typeof bridge.invoke !== 'function') {
            throw new Error(`Pont IPC indisponible (${channel})`);
        }
        try {
            return await bridge.invoke(channel, payload);
        } catch (err) {
            const raw = err?.message || String(err || 'Erreur IPC inconnue');
            const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
            throw new Error(cleaned);
        }
    }

    function getMainAccount() {
        if (!Array.isArray(state.accounts) || state.accounts.length === 0) return null;
        return state.accounts.find(a => a.isMain) || state.accounts[0];
    }

    function isAllAccountsMode() {
        return state.activeAccountId === 'ALL';
    }

    function isAccountOpening(accountId) {
        return Boolean(accountId && state.openingAccountIds?.has(accountId));
    }

    function getActiveAccount() {
        if (state.activeAccountId && state.activeAccountId !== 'ALL') {
            const found = state.accounts.find(a => a.id === state.activeAccountId);
            if (found) return found;
        }
        return getMainAccount();
    }

    function getRarityRank(rarity) {
        return RARITY_META[String(rarity || 'C').toUpperCase()]?.rank || 0;
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sanitizeUrl(url) {
        const raw = String(url ?? '').trim();
        if (!raw) return '';
        try {
            const parsed = new URL(raw);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return parsed.href;
            }
        } catch (_) {}
        return '';
    }

    function sanitizeColor(color, fallback = '#F2683A') {
        const raw = String(color ?? '').trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw)) {
            return raw;
        }
        return fallback;
    }

    function formatNumber(n) {
        const num = Math.round(Number(n || 0));
        return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    }

    function formatWb(n) {
        return `${formatNumber(n)} WB`;
    }

    function formatRelativeTime(isoOrTs) {
        if (!isoOrTs) return '—';
        const ts = typeof isoOrTs === 'number' ? isoOrTs : new Date(isoOrTs).getTime();
        if (!Number.isFinite(ts)) return '—';

        const diffSec = Math.round((ts - Date.now()) / 1000);
        const abs = Math.abs(diffSec);
        const isFuture = diffSec > 0;

        let span;
        if (abs < 60) span = `${abs}s`;
        else if (abs < 3600) span = `${Math.floor(abs / 60)}m`;
        else if (abs < 86400) {
            const h = Math.floor(abs / 3600);
            const m = Math.floor((abs % 3600) / 60);
            span = m > 0 ? `${h}h ${m}m` : `${h}h`;
        } else {
            span = `${Math.floor(abs / 86400)}j`;
        }

        return isFuture ? `dans ${span}` : `il y a ${span}`;
    }

    function formatCountdown(targetTs, now = Date.now()) {
        const diffSec = Math.max(0, Math.floor((targetTs - now) / 1000));
        const m = Math.floor(diffSec / 60);
        const s = diffSec % 60;
        const h = Math.floor(m / 60);
        if (h > 0) {
            return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        }
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function computePackRegen(stats, now = Date.now(), { freezeRegen = false } = {}) {
        const basePacks = Math.max(0, Number(stats?.packs_remaining ?? 0));
        if (basePacks >= MAX_PACKS_PER_ACCOUNT) {
            return { effectivePacks: basePacks, gained: 0, label: 'Complet (10/10)', shouldSync: false };
        }

        const rawTs = stats?.packs_last_regen_at ? new Date(stats.packs_last_regen_at).getTime() : 0;
        if (!rawTs || !Number.isFinite(rawTs)) {
            return { effectivePacks: basePacks, gained: 0, label: '—', shouldSync: false };
        }

        const elapsed = Math.max(0, now - rawTs);
        const gained = freezeRegen ? 0 : Math.floor(elapsed / PACK_REGEN_MS);
        const effectivePacks = Math.min(MAX_PACKS_PER_ACCOUNT, basePacks + gained);

        if (effectivePacks >= MAX_PACKS_PER_ACCOUNT) {
            return { effectivePacks, gained, label: 'Complet (10/10)', shouldSync: !freezeRegen && gained > 0 };
        }

        const intoCurrentCycle = elapsed % PACK_REGEN_MS;
        const remMs = PACK_REGEN_MS - intoCurrentCycle;
        return {
            effectivePacks,
            gained,
            label: formatCountdown(now + remMs, now),
            shouldSync: !freezeRegen && gained > 0
        };
    }

    /**
     * Formule officielle d'enchère minimale WikiMasters :
     * - 0 mise : base_amount (min 1 WB)
     * - >= 1 mise : max(effective_bid + 1, ceil(effective_bid * 1.1))
     */
    function computeMinBid(auction) {
        if (!auction || typeof auction !== 'object') return 1;
        const base = Number(auction.base_amount ?? auction.starting_price ?? 0);
        const eff = Number(auction.effective_bid ?? auction.current_bid ?? 0);
        const bidCount = Number(auction.bid_count || 0);
        const hasBid = eff > 0 && bidCount > 0;
        if (hasBid) {
            return Math.max(eff + 1, Math.ceil((eff * 11) / 10));
        }
        return Math.max(1, Math.round(base));
    }

    function toast(message, type = 'info', duration = 3400) {
        if (typeof document === 'undefined') return;
        const container = document.getElementById('toast-container');
        if (!container) return;

        const el = document.createElement('div');
        el.className = `toast toast-${type}`;
        el.setAttribute('role', 'status');
        el.innerHTML = `<span class="toast-dot"></span><span class="toast-msg">${escapeHtml(message)}</span>`;
        container.appendChild(el);

        while (container.children.length > 4) {
            container.removeChild(container.firstElementChild);
        }

        const timer = setTimeout(() => {
            el.classList.add('toast-leaving');
            setTimeout(() => el.remove(), 220);
        }, duration);

        el.addEventListener('click', () => {
            clearTimeout(timer);
            el.remove();
        });
    }

    let activeConfirmCleanup = null;

    function openConfirm(title, body, confirmLabel = 'Confirmer', danger = false) {
        if (typeof document === 'undefined') return Promise.resolve(false);
        const modal = document.getElementById('confirm-modal');
        if (!modal) return Promise.resolve(true);

        if (activeConfirmCleanup) {
            activeConfirmCleanup(false);
            activeConfirmCleanup = null;
        }

        const titleEl = document.getElementById('confirm-modal-title');
        const bodyEl = document.getElementById('confirm-modal-body');
        const okBtn = document.getElementById('btn-confirm-ok');
        const cancelBtn = document.getElementById('btn-confirm-cancel');
        const closeBtn = document.getElementById('btn-confirm-close');

        if (titleEl) titleEl.textContent = title || 'Confirmation';
        if (bodyEl) bodyEl.textContent = body || '';
        if (okBtn) {
            okBtn.textContent = confirmLabel;
            okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
        }

        modal.hidden = false;

        return new Promise((resolve) => {
            const cleanup = (answer) => {
                modal.hidden = true;
                okBtn?.removeEventListener('click', onOk);
                cancelBtn?.removeEventListener('click', onCancel);
                closeBtn?.removeEventListener('click', onCancel);
                modal.removeEventListener('click', onBackdrop);
                if (activeConfirmCleanup === cleanup) {
                    activeConfirmCleanup = null;
                }
                resolve(answer);
            };

            const onOk = () => cleanup(true);
            const onCancel = () => cleanup(false);
            const onBackdrop = (e) => {
                if (e.target === modal) cleanup(false);
            };

            activeConfirmCleanup = cleanup;
            okBtn?.addEventListener('click', onOk);
            cancelBtn?.addEventListener('click', onCancel);
            closeBtn?.addEventListener('click', onCancel);
            modal.addEventListener('click', onBackdrop);
        });
    }

    function debounce(fn, waitMs = 120) {
        let t = null;
        return (...args) => {
            clearTimeout(t);
            t = setTimeout(() => fn(...args), waitMs);
        };
    }

    const Aether = {
        RARITIES,
        RARITY_META,
        PACK_REGEN_MS,
        MAX_PACKS_PER_ACCOUNT,
        bridge,
        state,
        views,
        invoke,
        getMainAccount,
        getActiveAccount,
        isAllAccountsMode,
        isAccountOpening,
        computePackRegen,
        getRarityRank,
        escapeHtml,
        sanitizeUrl,
        sanitizeColor,
        formatNumber,
        formatWb,
        formatRelativeTime,
        formatCountdown,
        computeMinBid,
        toast,
        openConfirm,
        debounce,
        onPriceUpdated,
        notifyPriceUpdated
    };

    global.Aether = Aether;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { Aether, computeMinBid, computePackRegen, formatWb, sanitizeUrl, sanitizeColor, RARITIES, RARITY_META, PACK_REGEN_MS, MAX_PACKS_PER_ACCOUNT };
    }
})(typeof window !== 'undefined' ? window : globalThis);
