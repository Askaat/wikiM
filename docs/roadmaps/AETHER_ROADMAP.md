# 🌌 AETHER — FEUILLE DE ROUTE & ROADMAP TECHNIQUE (ZERO-WEBVIEW)

> **Projet** : Aether (Client Desktop Natif pour WikiMasters)  
> **Dernière mise à jour** : 1er Décembre 2026  
> **Backlog idées produit** : voir [`docs/TODO_IDEAS.md`](../TODO_IDEAS.md)  
> **Statut global** : Client natif Electron opérationnel (6 vues actives : Boosters, Collection, Marché, Trades, Tags & Auto-Tagger, Comptes), Design System `tokens.css` ("Event Horizon"), suite de tests de régression (`npm test` : 6/6 PASS).

---

## 🧭 TABLEAU DE BORD DE L'AVANCEMENT GLOBAL

| Jalon | Intitulé Stratégique | Statut | Progression |
| :--- | :--- | :---: | :---: |
| **Jalon 1** | **Socle Electron Zero-WebView, Partitions & IPC Allowlist** | 🟢 Validé | **100%** |
| **Jalon 2** | **Supabase PostgREST, SQLite WAL & Fast-Path 0 ms** | 🟢 Validé | **100%** |
| **Jalon 3** | **Modules Métier (Boosters, Auto-Tagger, Smart Trades, LAN `:4242`, Marché)** | 🟡 En cours | **95%** |
| **Jalon 4** | **Design System "Event Horizon" (`tokens.css`), Virtual Grid & Modales** | 🟢 Validé | **100%** |
| **Jalon 5** | **Furtivité TLS, En-têtes HTTP/2 Chromium & Durcissement Sécurité** | 🟢 Validé | **100%** |

---

## ✅ SOCLE LIVRÉ DANS `Aether/src/`

- **Core & Réseau (`src/core/`)** : `session-store.js` (partitions isolées `persist:account_*`, extraction/refresh JWT SSR, Client Hints Chrome), `supabase-client.js` (auto-retry `PGRST303`, pagination 1 000/page), `aether-api.js` (API officielle + Turnstile solver), `price-utils.js`.
- **Services (`src/services/`)** : `sqlite-store.js` (`node:sqlite` WAL, Fast-Path 0 ms, comparateur multi-comptes), `auto-tagger.js` (règles AND/OR, garde ReDoS), `alt-cascade.js`, `lan-server.js` (Hub Wi-Fi `:4242` avec token de session, CORS strict et QR Code), `trade-optimizer.js`, `gacha-stats.js`.
- **Interface (`src/ui/`)** : Design System 3 couches (`styles/tokens.css` + `main.css`), police embarquée `JetBrains Mono`, `virtual-grid.js`, `bulk-recap-modal.js`, `price-modal.js`, et 6 vues natives (`packs-view.js`, `collection-view.js`, `market-view.js`, `trades-view.js`, `tags-view.js`, `accounts-view.js`).
- **Qualité (`tests/`)** : `tests/audit-regression.test.js` (`npm test` : prix, SQLite WAL, Auto-Tagger, sécurité LAN, helpers UI, régénération packs).

---

## 🎯 CHANTIERS PRIORITAIRES RESTANTS

1. **Sniper Marché & Arbitrage (`>= 30%` décote)** — Finaliser la détection automatique d'arbitrage, la mise en surbrillance et le suivi des surenchères dans `market-view.js` (`TD` / `market-sniper-engine`).
2. **Ergonomie Trades & Ventes Express** — Valeur totale/delta des offres reçues (`TD-01`), filtre *Sans tag* (`TD-02`) et vente auto `-70% / 3h` (`TD-03`).
3. **Packaging Windows Portable** — Valider `npm run build:portable` (icône `aether-app-icon.ico` + filtre `build.files` propre dans `Aether/package.json`).

> Pour les idées V2.x (Cross-Alt Duplicates Balancer, Sniper T-5s, Portfolio patrimonial, Whale Tracker…), consulter [`docs/TODO_IDEAS.md`](../TODO_IDEAS.md).
