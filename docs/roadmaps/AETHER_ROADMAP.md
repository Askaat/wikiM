# 🌌 AETHER — FEUILLE DE ROUTE & ROADMAP TECHNIQUE (ZERO-WEBVIEW)

> **Projet** : Aether (Native Client Desktop pour WikiMasters)  
> **Rôle** : Directeur de Projet & Lead Design Engineer  
> **Dernière mise à jour** : 14 Novembre 2026  
> **Statut global** : Client natif Electron opérationnel, Pack Opener Studio V2 finalisé, 5 chantiers prioritaires identifiés.

---

## 🧭 TABLEAU DE BORD DE L'AVANCEMENT GLOBAL

| Jalon | Intitulé Stratégique | Statut | Progression |
| :--- | :--- | :---: | :---: |
| **Jalon 1** | **Socle Electron & Architecture Zéro-WebView** | 🟢 Validé | **100%** |
| **Jalon 2** | **Données, Supabase PostgREST & Cache Local SQLite** | 🟢 Validé | **100%** |
| **Jalon 3** | **Modules Métier, Algorithmes & Sniper Marché** | 🟡 En cours | **95%** *(Reste 5%)* |
| **Jalon 4** | **UI/UX Glassmorphism, Redesign Draw.io & Swipe Tinder** | 🟢 Validé | **100%** |
| **Jalon 5** | **Furtivité TLS, Anti-Ban & En-têtes HTTP/2 Chromium** | 🟢 Validé | **100%** |

---

## 📋 LES CHANTIERS STRATÉGIQUES

### 1. 🗄️ Cache Local SQLite sur le Client Natif (✅ VALIDÉ & CONNECTÉ)
- **Jalon associé** : Jalon 2 (Données & Persistance) — **100% Validé**
- **Agent responsable** : `[Agent Stockage Local SQLite]` (`sqlite-offline-store`)
- **Réalisations** :
  - Intégration du moteur natif `node:sqlite` en mode WAL (`aether.db` sous `userData`).
  - Tables indexées `accounts`, `user_inventory` (`category`, `description`, `summary`, `tags`) et `market_prices`.
  - Fast-Path 0 ms actif sur `collection:fetch` avec réhydratation silencieuse en tâche de fond (`storage:collection-synced`).
  - Ingestion différentielle immédiate des boosters ouverts (`ingestPulledCards`).
  - Bouton manuel 🔄 de synchronisation forcée vers SQLite WAL câblé.

---

### 2. 🎯 Câbler le Desk "Sniper Marché"
- **Jalon associé** : Jalon 3 (Modules Métier) — **Reste 5%**
- **Agent responsable** : `[Agent Market Sniper]` (`market-sniper-engine`)
- **Objectif technique** :
  - Brancher la 4ᵉ vue native d'Aether (`#view-sniper`) sur le flux des annonces du marché officiel.
  - Comparer chaque carte mise en vente avec la cote médiane d'argus calculée par `trade-optimizer.js` / `pricesCache`.
  - Détection automatique d'arbitrage : dès qu'une carte rare/recherchée apparaît avec une décote $\ge 30\%$, déclencher la mise en surbrillance dorée avec bouton d'achat express 1-clic.
  - Historique des fluctuations de cours en temps réel.

---

### 3. 🃏 Tri Gestuel "Tinder Swipe" dans le Pack Studio (✅ VALIDÉ & INTÉGRÉ)
- **Jalon associé** : Jalon 4 (UI/UX & Physics) — **100% Validé**
- **Agent responsable** : `[Agent Gestures & Animation]` (`gesture-swipe-physics` + `animate`)
- **Réalisations** :
  - Écouteurs `pointerdown/move/up/cancel` avec `setPointerCapture` sur `#reveal-card-element`.
  - Rotation angulaire dynamique asservie au drag horizontal (`dx * 0.08deg`).
  - Badges holographiques dynamiques : `#stamp-keep` vert émeraude (droite) et `#stamp-discard` ambre/rouge (gauche) réactifs en opacité continue.
  - Seuil d'action `|dx| > 130px` ou vélocité `|vx| > 0.55 px/ms` avec animations de projection `fly-right` et `fly-left`.
  - Ressort élastique au relâchement (`cubic-bezier(0.175, 0.885, 0.32, 1.275)`).
  - Gestion des listes `markedForDiscard` / `markedForKeep` et raccourcis clavier (<kbd>→</kbd>, <kbd>Espace</kbd>, <kbd>←</kbd>, <kbd>Suppr</kbd>).

---

### 4. 🛡️ Audit de Furtivité TLS & En-têtes HTTP/2 Chromium (✅ VALIDÉ & SÉCURISÉ)
- **Jalon associé** : Jalon 5 (Sécurité & Anti-Ban) — **100% Validé**
- **Agent responsable** : `[Agent Furtivité TLS]` (`tls-stealth-audit`)
- **Réalisations** :
  - Flag Chromium `--disable-blink-features=AutomationControlled` activé dans `main.js`.
  - Injection systématique des Client Hints Chrome stricts dans `session-store.js` (`sec-ch-ua`, `sec-ch-ua-mobile: ?0`, `sec-ch-ua-platform: "Windows"`, `sec-fetch-dest: empty`, `sec-fetch-mode: cors`, `sec-fetch-site: same-origin`).
  - Suppression automatique des en-têtes `X-Requested-With` trahissant Electron.
  - Handshake TLS natif Chromium identique à un vrai Google Chrome pour immuniser Aether contre Cloudflare / Turnstile.

---

### 5. 🎨 Cycle de Redesign Ergonomique par Vues (Méthode Draw.io)
- **Jalon associé** : Jalon 4 (Design System)
- **Agent responsable** : `[Agent Brand & Lead Design Engineer]` (`logo-design`, `emil-design-eng`)
- **Cycle de conception & implémentation** :
  1. ✅ **Vue 1 — Pack Opener Studio (Command Deck)** :
     - Rehaussement du booster 3D holographique.
     - Menus rétractables sobres (14px peek) gauche/droite/bas-gauche sans pollution visuelle.
     - Tooltips à temporisation Emil Kowalski (380ms).
     - Console de tirage avec carte mutable bulk sans duplication de logs.
     - Timer de régénération parallèle exact (max 1h40, sans cumul erroné).
  2. ⏳ **Vue 2 — Collection & Triage** *(PROCHAINE ÉTAPE DRAW.IO)* :
     - Grille virtualisée 60 FPS avec recyclage DOM (10 000+ cartes).
     - Barre de filtrage avancée : raretés (L+ à C), doublons, sélection multi-comptes.
     - Barre d'actions flottante : sélection en masse, recyclage éclair en WB.
  3. ⏳ **Vue 3 — Smart Trades & Bourse Café (:4242)** :
     - Matrice croisée bilatérale (ce que j'ai en double vs ce qu'il te manque).
     - Calculateur d'équivalence de soulte WB automatique.
     - Transfert cascade furtif inter-alts.
  4. ⏳ **Vue 4 — Sniper & Marché** :
     - Interface de surveillance temps réel, grille des bonnes affaires, alertes audio/visuelles.
  5. ⏳ **Vue 5 — Gestionnaire de Comptes & Alts** :
     - Dashboard de santé des sessions (validité des cookies SSR et tokens JWT).
     - Importation de cookies en 1-clic et switch de compte universel.

---

## 🤖 COHORTE DES AGENTS MOBILISÉS & SPÉCIALITÉS

| Agent Spécialisé | Compétence Clé | Mission dans Aether |
| :--- | :--- | :--- |
| **`electron-development`** | Processus Electron, IPC ContextBridge | Cœur de l'application & gestion des fenêtres |
| **`sqlite-offline-store`** | Base locale SQLite, fast-path 0 ms | Persistance des inventaires et cotes locales |
| **`market-sniper-engine`** | Surveillance marché, arbitrage $\ge 30\%$ | Câblage du Desk Sniper et auto-buy express |
| **`gesture-swipe-physics`**| Physique de glisse 60 FPS, drag & swipe | Mode Tinder Swipe dans le Pack Studio |
| **`tls-stealth-audit`**    | En-têtes HTTP/2, Client Hints, JA3/JA4 | Protection furtive anti-bot Cloudflare |
| **`virtual-scrolling`**    | DOM recycling pour 10 000+ cartes | Fluidité extrême de la vue Collection |
| **`smart-trade-optimizer`**| Algorithmes bilatéraux Win-Win, soulte WB | Bourse Café et échanges locaux :4242 |
| **`supabase`**             | PostgREST, JWT, cookies SSR | Passerelle d'authentification et requêtes cloud |
| **`emil-design-eng`**      | Polish d'animations, glassmorphism | Finition visuelle et micro-interactions |
| **`resilient-fetch`**      | Anti-ban 429, backoff exponentiel | Robustesse des rafales multi-comptes |

---

## ⚡ PROCHAINE ACTION IMMÉDIATE
- **Direction** : Réalisation du croquis Draw.io pour la **Vue 2 (Collection & Triage)**.
- Dès que le schéma est partagé, lancement de la phase d'analyse ergonomique et de son implémentation native.
