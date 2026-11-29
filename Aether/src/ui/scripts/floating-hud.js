// ============================================================================
// Aether UI : Floating HUD Orbs Controller (Packs, Wi-Fi QR, Aggregate WB)
// Fichier : src/ui/scripts/floating-hud.js
// ============================================================================

export class FloatingHudController {
    constructor(bridge, { onPacksOpened }) {
        this.bridge = bridge;
        this.onPacksOpened = onPacksOpened || (() => {});

        this.hudEl = document.getElementById('floating-hud');
        this.drawerEl = document.getElementById('hud-drawer');
        this.drawerTitleEl = document.getElementById('drawer-title');
        this.drawerBodyEl = document.getElementById('drawer-body');

        this.packsBadgeEl = document.getElementById('hud-packs-count');
        this.wifiBadgeEl = document.getElementById('hud-wifi-count');
        this.wbTotalEl = document.getElementById('hud-wb-total');

        this.state = {
            totalPacks: 0,
            totalWb: 0,
            accounts: [],
            lanStatus: null,
            proposals: []
        };

        this._bindEvents();
    }

    _bindEvents() {
        document.getElementById('hud-toggle').addEventListener('click', () => {
            this.hudEl.classList.toggle('collapsed');
        });

        document.getElementById('drawer-close').addEventListener('click', () => {
            this.drawerEl.classList.add('hidden');
        });

        document.getElementById('orb-packs').addEventListener('click', () => this.openPacksDrawer());
        document.getElementById('orb-wifi').addEventListener('click', () => this.openWifiDrawer());
        document.getElementById('orb-wb').addEventListener('click', () => this.openBalanceDrawer());

        // Écoute des notifications temps réel du serveur LAN 4242
        this.bridge.on('hud:lan-proposal', (proposal) => {
            this.state.proposals.unshift(proposal);
            this.wifiBadgeEl.textContent = String(this.state.proposals.length);
            this.openWifiDrawer();
        });
    }

    async refreshHudMetrics() {
        const [{ totalPacks, totalWb, accounts }, lanStatus] = await Promise.all([
            this.bridge.invoke('packs:sync-all'),
            this.bridge.invoke('lan:status')
        ]);

        this.state.totalPacks = totalPacks;
        this.state.totalWb = totalWb;
        this.state.accounts = accounts;
        this.state.lanStatus = lanStatus;

        this.packsBadgeEl.textContent = String(totalPacks);
        this.wbTotalEl.textContent = `${totalWb.toLocaleString('fr-FR')} WB`;
        this.wifiBadgeEl.textContent = String(lanStatus?.stats?.pendingProposals || 0);
    }

    openPacksDrawer() {
        this.drawerTitleEl.textContent = `🎴 Ouverture Express (${this.state.totalPacks} packs)`;
        this.drawerBodyEl.innerHTML = `
            <p style="font-size:13px;color:#94a3b8;margin-bottom:14px;">
                Ouvrez vos boosters directement via l'API sans charger d'animation lourde.
            </p>
            <button id="hud-btn-express-open" class="btn-action primary" style="width:100%;margin-bottom:14px;">
                ⚡ Ouvrir 5 Packs Maintenant
            </button>
            <div id="hud-express-results" style="display:flex;flex-direction:column;gap:8px;"></div>
        `;
        this.drawerEl.classList.remove('hidden');

        document.getElementById('hud-btn-express-open').addEventListener('click', async () => {
            const container = document.getElementById('hud-express-results');
            container.innerHTML = 'Ouverture en cours...';
            const pulls = await this.bridge.invoke('packs:open', { accountId: 'main', count: 5 });
            const cards = pulls.flatMap(p => p.cards || []);
            container.innerHTML = cards.map(c => `
                <div style="padding:8px;border-radius:8px;background:rgba(255,255,255,0.05);font-size:13px;">
                    <strong>[${c.rarity}]</strong> ${c.title || c.wikipedia_title}
                </div>
            `).join('');
            await this.refreshHudMetrics();
            this.onPacksOpened();
        });
    }

    async openWifiDrawer() {
        const status = await this.bridge.invoke('lan:status');
        this.state.lanStatus = status;

        this.drawerTitleEl.textContent = `📡 Hub Wi-Fi (${status.lanUrl})`;
        const proposalsHtml = this.state.proposals.map(p => `
            <div style="padding:10px;border:1px solid rgba(99,102,241,0.4);border-radius:10px;margin-top:10px;">
                <div><strong>${p.colleague.username}</strong> propose un échange</div>
                <div style="font-size:12px;color:#94a3b8;">${p.calculation.summaryText}</div>
                <button class="btn-action primary" data-exec-prop="${p.id}" style="margin-top:8px;width:100%;">
                    ✅ Valider & Exécuter (Cascade Auto)
                </button>
            </div>
        `).join('');

        this.drawerBodyEl.innerHTML = `
            <div style="text-align:center;margin-bottom:14px;">
                ${status.qrCode?.svg || ''}
                <div style="margin-top:8px;font-weight:700;color:#38bdf8;">${status.lanUrl}</div>
                <div style="font-size:12px;color:#94a3b8;">Scannez depuis un smartphone sur le même Wi-Fi</div>
            </div>
            <h4>Offres Collègues reçues (${this.state.proposals.length})</h4>
            ${proposalsHtml || '<p style="font-size:12px;color:#94a3b8;margin-top:6px;">Aucune offre en attente.</p>'}
        `;
        this.drawerEl.classList.remove('hidden');

        this.drawerBodyEl.querySelectorAll('[data-exec-prop]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const propId = btn.dataset.execProp;
                btn.textContent = 'Exécution de la cascade...';
                await this.bridge.invoke('lan:execute-proposal', propId);
                btn.textContent = '🎉 Échange Envoyé !';
            });
        });
    }

    openBalanceDrawer() {
        this.drawerTitleEl.textContent = '🪙 Trésorerie Multi-Comptes';
        this.drawerBodyEl.innerHTML = this.state.accounts.map(acc => `
            <div style="display:flex;justify-content:space-between;padding:10px;border-bottom:1px solid rgba(255,255,255,0.08);">
                <span><strong>${acc.username}</strong> ${acc.isMain ? '(Hôte)' : '(Alt)'}</span>
                <span style="color:#f59e0b;font-weight:700;">${(acc.stats?.wikibidous_balance || 0)} WB • ${acc.stats?.packs_remaining || 0} 🎴</span>
            </div>
        `).join('');
        this.drawerEl.classList.remove('hidden');
    }
}