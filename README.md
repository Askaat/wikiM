# 🌌 Aether — Client Natif Desktop & Hub Multi-Comptes

> **Aether** (anciennement *WikiM*) : Client desktop 100% natif (Electron / Zero-WebView / SQLite WAL) pour `wiki-masters.com` — orchestration multi-comptes, Pack Opener Studio, Auto-Tagger, cache local 0 ms, Smart Trades et Bourse d'échanges locale Wi-Fi (`:4242`).

---

## 📁 Architecture du Dépôt

```text
.Aether/
├── Aether/                         # 🌌 Application Desktop Principale (Electron Zero-WebView)
│   ├── assets/icons/               # Icônes officielles pour le build (.ico, .png)
│   ├── scripts/                    # Diagnostics (ex: check-sqlite.js)
│   ├── src/
│   │   ├── core/                   # Réseau furtif HTTP/2, sessions multi-comptes, Supabase, price-utils
│   │   ├── data/                   # Modèle de comptes (accounts.example.json ; accounts.json ignoré)
│   │   ├── main/                   # Processus principal Electron, Preload allowlist & Routeur IPC
│   │   ├── services/               # SQLite WAL, Auto-Tagger, Alt-Cascade, Serveur LAN :4242, Trade Optimizer
│   │   └── ui/                     # UI "Event Horizon" (tokens.css), Virtual Grid, 6 vues & Client Web LAN
│   ├── tests/                      # Tests de régression (node:test)
│   └── package.json
│
├── userscript/                     # 🐵 Alternative Tampermonkey (Transition Web)
│   ├── Tamper.user.js              # Chargeur dynamique (GitHub Raw / Serveur Local :8080)
│   ├── start-dev.bat / .ps1        # Serveur HTTP CORS local (:8080)
│   └── src/                        # Modules JS injectés dans le navigateur
│
├── docs/                           # 📚 Documentation vivante & specs (index: docs/README.md)
│   ├── TODO_IDEAS.md               # Backlog produit consolidé (IDEA-001..019)
│   ├── api-specs/                  # Manifeste d'endpoints & captures réseau de référence
│   ├── archive/prompts/            # Anciens prompts d'architecture (lecture seule)
│   ├── brand/                      # 4 masters finaux de l'identité visuelle Aether
│   └── roadmaps/                   # AETHER_ROADMAP.md & archive/
│
├── legacy/                         # 🏛️ Archives historiques froides (v1 obsolètes, lecture seule)
│   ├── wikim-cockpit-v1/           # Ancien client hybride WebContentsView
│   ├── src-v1/                     # Anciens prototypes intermédiaires
│   └── userscripts-v1/             # Anciens scripts monolithiques
│
├── .agent/skills/                  # 13 skills métier spécifiques à Aether
└── GEMINI.md                       # Source unique des règles IA & standards Clean Code
```

---

## 🚀 Démarrage Rapide

### 1. Application Native (`Aether/`)
```powershell
cd Aether
npm install
npm start        # Lancement standard
npm run dev      # Mode développement
npm test         # Suite de tests de régression
```
> Copiez `Aether/src/data/accounts.example.json` vers `Aether/src/data/accounts.json` (ignoré par Git) pour préconfigurer vos comptes, ou ajoutez-les depuis l'interface.

### 2. Alternative Tampermonkey (`userscript/`)
- **Mode GitHub (Production)** : Installez `userscript/Tamper.user.js` dans Tampermonkey (`IS_LOCAL_DEV = false`). Les 19 modules sont chargés depuis `userscript/src/`.
- **Mode Local (`:8080`)** : Passez `IS_LOCAL_DEV = true` dans Tampermonkey et lancez `userscript\start-dev.bat`.
