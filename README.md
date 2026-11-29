# 🌌 Aether — Client Natif Desktop & Hub Multi-Comptes

> **Aether** (anciennement *WikiM*) : Client desktop 100% natif (Electron / Zero-WebView / SQLite WAL) pour `wiki-masters.com` — orchestration multi-comptes, Pack Opener Studio, cache local 0 ms, Smart Trades et Bourse d'échanges locale Wi-Fi (`:4242`).

---

## 📁 Architecture du Dépôt

```text
.Aether/
├── Aether/                         # 🌌 Application Desktop Principale (Electron Zero-WebView)
│   ├── assets/icons/               # Icônes officielles de l'application (.ico, .png)
│   ├── scripts/                    # Utilitaires & diagnostics (ex: check-sqlite.js)
│   ├── src/
│   │   ├── core/                   # Réseau furtif HTTP/2, sessions multi-comptes & client Supabase
│   │   ├── data/                   # Configuration des comptes (accounts.example.json)
│   │   ├── main/                   # Processus principal Electron, Preload & Routeur IPC
│   │   ├── services/               # SQLite WAL, Alt-Cascade, Serveur LAN :4242, Trade Optimizer, Gacha Stats
│   │   └── ui/                     # Interface native Glassmorphism, Grille virtualisée & Client Web LAN
│   └── package.json
│
├── userscript/                     # 🐵 Alternative Tampermonkey (Transition Web)
│   ├── Tamper.user.js              # Chargeur dynamique (GitHub Raw / Serveur Local :8080)
│   ├── start-dev.bat               # Lancement rapide du serveur de dev local
│   ├── start-dev.ps1               # Serveur HTTP CORS local (:8080)
│   └── src/                        # Modules JS injectés dans le navigateur
│
├── docs/                           # 📚 Documentation, Spécifications & Recherche
│   ├── api-specs/                  # Schémas d'API et traces réseau disséquées
│   ├── brand-research/             # Recherche graphique & itérations du logo Aether
│   ├── prompts/                    # Prompts d'architecture technique
│   ├── reverse-eng-samples/        # Échantillons DOM & requêtes de référence
│   └── roadmaps/                   # Feuille de route principale (AETHER_ROADMAP.md) & archives
│
├── legacy/                         # 🏛️ Archives historiques (v1 obsolètes)
│   ├── wikim-cockpit-v1/           # Ancien client hybride WebContentsView
│   ├── src-v1/                     # Anciens prototypes intermédiaires
│   └── userscripts-v1/             # Anciens scripts monolithiques
│
├── .agent/                         # Règles projet & catalogue de Skills IA
└── GEMINI.md                       # Directives de routage d'agents & standards Clean Code
```

---

## 🚀 Démarrage Rapide

### 1. Application Native (`Aether/`)
```powershell
cd Aether
npm install
npm start        # Mode standard
npm run dev      # Mode développement
```
> Copiez `Aether/src/data/accounts.example.json` vers `Aether/src/data/accounts.json` (ignoré par Git) pour préconfigurer vos comptes, ou ajoutez-les depuis l'interface.

### 2. Alternative Tampermonkey (`userscript/`)
- **Mode GitHub (Production)** : Installez `userscript/Tamper.user.js` dans Tampermonkey (`IS_LOCAL_DEV = false`). Les 19 modules sont chargés automatiquement depuis `userscript/src/`.
- **Mode Local (`:8080`)** : Passez `IS_LOCAL_DEV = true` dans Tampermonkey et lancez `userscript\start-dev.bat`.
