# 💡 Aether — Centralisation TODO & Idées Produit

> **Document vivant** — Source unique de vérité pour les fonctionnalités à venir, améliorations UX, optimisations techniques et idées exploratoires du client natif **Aether** (`Aether/`).  
> **Dernière consolidation** : 2026-12-01  
> **Sources scannées** : `docs/roadmaps/AETHER_ROADMAP.md`, `docs/roadmaps/archive/` (`roadmap.md`, `todo.txt`, `TODO_AETHER_ROADMAP.md`, `TODO_WIKIMASTERS.md`), `docs/prompts/`, `docs/api-specs/AGENT_ENV_MANIFEST.json`, `userscript/src/`, `GEMINI.md` et état réel du code dans `Aether/src/`.

---

## 📌 Légende

| Statut | Signification | Priorité | Signification |
| :--- | :--- | :--- | :--- |
| 💡 `Idée brute` | À challenger et préciser | **P0** | Critique / Sécurité / Bloquant |
| 🔍 `À cadrer` | Besoin identifié, questions ouvertes à trancher | **P1** | Haute valeur / Demandé dans les roadmaps |
| 📝 `Spécifié` | Cadré, prêt pour planification / implémentation | **P2** | Utile / Confort / Optimisation |
| 🚧 `En cours` | Partiellement présent dans `Aether/`, à finaliser | **P3** | Exploration / Nice-to-have |
| ✅ `Implémenté` | Livré et vérifié dans `Aether/` | | |

---

## 🧭 Index Synthétique des Chantiers & Idées

| ID | Titre | Statut | Priorité | Catégorie | Origine |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [IDEA-001](#idea-001--pipeline-fifo-global-mono-thread-inter-comptes) | Pipeline FIFO Global Mono-Thread Inter-Comptes | 🔍 `À cadrer` | **P0** | Sécurité & Anti-Ban | `TODO_AETHER_ROADMAP` (`SEC-01`) |
| [IDEA-002](#idea-002--jauge-de-clémence-turnstile-en-direct--alerte-pré-expiration) | Jauge Turnstile en direct & alerte pré-expiration | 🔍 `À cadrer` | **P1** | Sécurité & Anti-Ban | `TODO_AETHER_ROADMAP` (`SEC-02`) |
| [IDEA-003](#idea-003--intercepteur--neutralisation-de-apiauthlog-security-event) | Intercepteur `/api/auth/log-security-event` | 📝 `Spécifié` | **P1** | Sécurité & Anti-Ban | `TODO_AETHER_ROADMAP` (`SEC-03`) |
| [IDEA-004](#idea-004--sniper-t-5s--enchères-automatiques-programmées) | Sniper T-5s & enchères automatiques programmées | 🔍 `À cadrer` | **P1** | Marché & Sniper | `TODO_AETHER_ROADMAP` + `sniper.js` |
| [IDEA-005](#idea-005--vente-auto--70--3h-automatisée-par-tag--dry-run) | Vente Auto -70% / 3h par tag `💰` + Dry-Run | 🚧 `En cours` | **P1** | Marché & Sniper | `TODO_AETHER_ROADMAP` (`TD-03`) |
| [IDEA-006](#idea-006--détecteur-darbitrage-configurable--outbid-tracker-temps-réel) | Arbitrage configurable (≥30%/60%) & Outbid Tracker | 🚧 `En cours` | **P2** | Marché & Sniper | `AETHER_ROADMAP` (`NAT-04`) |
| [IDEA-007](#idea-007--whale--collector-tracker) | Whale & Collector Tracker (`settled_sold`) | 💡 `Idée brute` | **P3** | Marché & Sniper | `TODO_AETHER_ROADMAP` (§3.5) |
| [IDEA-008](#idea-008--évaluation-wb--scam-trade-alert-sur-échanges-reçus) | Évaluation WB & Scam Trade Alert sur échanges reçus | 📝 `Spécifié` | **P1** | Échanges & LAN | `TODO_AETHER_ROADMAP` (`TD-01`, §3.7) |
| [IDEA-009](#idea-009--constructeur-déchanges-amis--filtre-sans-aucun-tag) | Constructeur d'échanges amis & filtre "Sans tag" | 🔍 `À cadrer` | **P1** | Échanges & LAN | `TODO_AETHER_ROADMAP` (`TD-02`) |
| [IDEA-010](#idea-010--routines-smart-trades--enchaînement-multi-lots-100-cartes) | Routines Smart Trades & enchaînement multi-lots (>100) | 🚧 `En cours` | **P2** | Échanges & LAN | `userscript/src/trades.js` + `trades-view.js` |
| [IDEA-011](#idea-011--tri-gestuel-tinder-swipe-dans-le-pack-studio-v2) | Tri gestuel "Tinder Swipe" dans Pack Studio V2 | 🔍 `À cadrer` | **P2** | Pack Studio & Collection | `AETHER_ROADMAP` (§3) + `packs-view.js` |
| [IDEA-012](#idea-012--dossiers-virtuels--méta-tags-hiérarchiques) | Dossiers virtuels & méta-tags hiérarchiques | 💡 `Idée brute` | **P2** | Pack Studio & Collection | `TODO_AETHER_ROADMAP` (§3.4) |
| [IDEA-013](#idea-013--filtres-tags-collection--scan-prix-parallélisé) | Filtres tags Collection & scan prix parallélisé | 🔍 `À cadrer` | **P2** | Pack Studio & Collection | `roadmap.md` (`T32`, `T36`) + `collection-view.js` |
| [IDEA-014](#idea-014--dashboard-gacha-stats-pity--richesse-patrimoniale) | Dashboard Gacha Stats, Pity & Richesse Patrimoniale | 🔍 `À cadrer` | **P2** | Analytics & Alertes | `gacha-stats.js` + `TODO_AETHER_ROADMAP` (§3.8) |
| [IDEA-015](#idea-015--historique--sparkline-du-solde-wikibidous) | Historique & sparkline du solde Wikibidous | 💡 `Idée brute` | **P3** | Analytics & Alertes | `userscript/src/balance.js` |
| [IDEA-016](#idea-016--notifications-desktop-natives--webhooks-discord) | Notifications desktop natives & Webhooks Discord | 🔍 `À cadrer` | **P2** | Analytics & Alertes | `GEMINI.md` (`discord-webhook-notifier`) |
| [IDEA-017](#idea-017--gestion-avancée-des-comptes-édition-suppression-import-cookies) | Gestion avancée des comptes (édition, suppression, cookies) | 🔍 `À cadrer` | **P2** | Comptes, UX & Socle | `AETHER_ROADMAP` (§5.5) + `accounts-view.js` |
| [IDEA-018](#idea-018--export--import-config-paramètres-anti-ban--thèmes) | Export/Import config, paramètres anti-ban & thèmes | 💡 `Idée brute` | **P3** | Comptes, UX & Socle | `roadmap.md` (`T37`) + `PROMPT_BETTERDISCORD` |
| [IDEA-019](#idea-019--finalisation-cycle-ergonomique-vues-25--couverture-tests) | Cycle ergonomique Vues 2–5 & couverture tests | 🚧 `En cours` | **P2** | Comptes, UX & Socle | `AETHER_ROADMAP` (§5) + `audit-regression.test.js` |

---

## 🔐 A. Sécurité, Anti-Bot & Concurrence

### IDEA-001 — Pipeline FIFO Global Mono-Thread Inter-Comptes
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P0**
- **Catégorie** : Sécurité & Anti-Ban
- **Description détaillée du besoin** :  
  Toutes les sessions comptes (`persist:account_*`) partagent généralement la même IP publique. Actuellement, `Aether/src/main/ipc-router.js` utilise un `openingLocks` par compte, mais rien n'empêche un utilisateur ou une tâche de fond de déclencher simultanément une sync collection, un bid marché, un bulk discard ou une vente flash pendant une ouverture de packs sur un autre compte. Le besoin est de centraliser toutes les requêtes API sensibles dans une file d'attente FIFO globale avec jitter humain, backoff 429 et priorisation (ex. un bid urgent ne doit pas attendre 30 paquets).
- **Pistes techniques/UX** :
  - Porter/adapter le modèle `ResilientTaskQueue` (`userscript/src/utils.js`) dans `Aether/src/core/` et le raccorder à `AetherApiClient` (`Aether/src/core/aether-api.js`) et `SupabaseClient` (`Aether/src/core/supabase-client.js`).
  - Définir des files ou niveaux de priorité : `HIGH` (bid manuel/sniper, acceptation trade, human-check) vs `LOW` (sync collection, scan prix de masse, bulk opening).
  - Respecter la matrice REA (`docs/roadmaps/archive/TODO_AETHER_ROADMAP.md`) : 2100–2800 ms + jitter entre ouvertures de packs, 1500 ms inter-comptes, 2200 ms entre scans de ventes marché, 850 ms entre créations de trades.
  - Exposer l'état de la file (en attente / pause 429) dans le popover `#dock-status-popover` (`Aether/src/ui/app.html`).
- **Questions ouvertes** :
  1. Doit-on bloquer strictement 1 requête HTTP à la fois tous endpoints confondus, ou séparer le rate-limit `wiki-masters.com` du rate-limit `supabase.co` ?
  2. En cas de rafale de packs sur 5 comptes, un bid manuel ou sniper doit-il préempter la queue entre deux packs ?

---

### IDEA-002 — Jauge de Clémence Turnstile en Direct & Alerte Pré-Expiration
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P1**
- **Catégorie** : Sécurité & Anti-Ban
- **Description détaillée du besoin** :  
  `AetherApiClient.solveTurnstileAndVerify()` valide `/api/human-check` (qui confère environ 15 à 30 minutes de clémence serveur selon `TODO_AETHER_ROADMAP.md`), mais aucune horloge de validité n'est mémorisée ni affichée par compte dans l'UI. L'utilisateur ne sait pas quel compte est "chaud" ou proche de l'expiration avant de lancer une rafale multi-comptes.
- **Pistes techniques/UX** :
  - Enregistrer `lastTurnstileVerifiedAt` par `accountId` (mémoire + SQLite `accounts`) lors de `submitHumanCheck` dans `Aether/src/core/aether-api.js`.
  - Afficher un badge discret `🛡️ XXm` sur chaque carte compte (`Aether/src/ui/scripts/views/accounts-view.js`) et dans le popover sélecteur de compte (`#sidebar-account-list`).
  - Alerte visuelle/toast à T-2 minutes avant la fin de la fenêtre estimée (ex. 20 min par défaut) pour re-valider avant blocage.
- **Questions ouvertes** :
  1. Quelle durée nominale afficher par défaut (20 min comme dans `TODO_AETHER_ROADMAP.md`) sachant que le serveur ne renvoie pas forcément le TTL exact ?
  2. Souhaites-tu un bouton "Pré-valider uniquement les comptes expirés" sur la vue Boosters (`#btn-packs-turnstile`) au lieu de repasser sur tous les comptes ?

---

### IDEA-003 — Intercepteur & Neutralisation de `/api/auth/log-security-event`
- **Statut** : 📝 `Spécifié`
- **Priorité** : **P1**
- **Catégorie** : Sécurité & Anti-Ban
- **Description détaillée du besoin** :  
  D'après `TODO_AETHER_ROADMAP.md` et `TODO_WIKIMASTERS.md` (`SEC-03` / `T5.3`), le endpoint `/api/auth/log-security-event` remonte des événements de télémétrie suspects côté serveur. Si une fenêtre `BrowserWindow` (login modal ou solver Turnstile dans `session-store.js` / `aether-api.js`) charge des pages du site, ces requêtes peuvent partir silencieusement.
- **Pistes techniques/UX** :
  - Dans `Aether/src/core/session-store.js` (`registerAccount`), ajouter un filtre `accSession.webRequest.onBeforeRequest` ciblant `*://*.wiki-masters.com/api/auth/log-security-event*` pour annuler (`{ cancel: true }`) ou inspecter l'événement en log local.
  - Comptabiliser les blocages en debug pour détecter d'éventuelles dérives d'en-têtes.
- **Questions ouvertes** :
  1. Faut-il bloquer `log-security-event` systématiquement ou uniquement logger et bloquer sur certains motifs pour ne pas casser un éventuel check serveur attendu au login ?

---

## 🎯 B. Marché, Sniper & Ventes

### IDEA-004 — Sniper T-5s & Enchères Automatiques Programmées
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P1**
- **Catégorie** : Marché & Sniper
- **Description détaillée du besoin** :  
  `Aether/src/ui/scripts/views/market-view.js` ne permet actuellement que des enchères manuelles immédiates. L'ancien module `userscript/src/sniper.js` gérait une configuration par enchère (`maxBid`, `trigger` en secondes avant la fin, `step` d'incrément) avec suivi automatique sans éveiller l'attention avant les dernières secondes (ex. T-5s / T-4s).
- **Pistes techniques/UX** :
  - Créer un service dédié `Aether/src/services/sniper-engine.js` dans le Main Process (pas de throttling d'onglet en arrière-plan, contrairement au navigateur).
  - Persister les enchères snipers armées dans une table SQLite `sniper_watch` (pour survivre à un redémarrage).
  - Dans `market-view.js`, ajouter un bouton `🎯 Sniper` sur chaque carte d'enchère (et dans `price-modal.js`) permettant de définir `Plafond WB` (pré-rempli via la cote SQLite) et `Déclenchement (T-Xs)`.
  - Avant de placer la mise auto : vérifier la cote actuelle via `market:detail` (`GET /api/marketplace/[id]`), appliquer `computeMinBid`, respecter le plafond et exécuter via la file prioritaire.
- **Questions ouvertes** :
  1. Veux-tu un mode **"Snipe unique à T-4s"** (une seule mise à la fin) ou aussi un mode **"Auto-Outbid"** (surenchère continue tant que `< maxBid`) ?
  2. Quel compte doit enchérir par défaut si le sélecteur global est sur `Tous les comptes` (toujours le Main, ou le compte avec le plus de WB) ?

---

### IDEA-005 — Vente Auto -70% / 3h Automatisée par Tag `💰` + Dry-Run
- **Statut** : 🚧 `En cours`
- **Priorité** : **P1**
- **Catégorie** : Marché & Sniper
- **Description détaillée du besoin** :  
  `Aether` dispose déjà de `createFlashSaleMinus70` (`aether-api.js`) et du bouton `#btn-batch-flash-sell` dans `collection-view.js`, mais il est limité à une sélection manuelle de 5 cartes maximum sans aperçu des prix unitaires ni automatisation par tag. Le besoin `TD-03` prévoit de scanner toutes les cartes taguées `💰`, d'afficher un récapitulatif **Dry-Run** (prix moyen, prix de départ à 30%, gain total estimé) et de gérer l'envoi séquentiel en respectant le quota de 5 enchères actives simultanées par compte.
- **Pistes techniques/UX** :
  - Ajouter un bouton dédié `Vente Auto 💰 (-70%)` dans `market-view.js` (onglet `Mes Enchères & Ventes`) ou `collection-view.js`.
  - Calculer les slots libres par compte (`maxConcurrentAuctions - sellingCount`, typiquement 5 slots max sur le site).
  - Afficher une modale Dry-Run listant les cartes éligibles (`Math.max(1, Math.round(avgPrice * 0.30))`), avec cases à cocher pour exclure une carte dont le prix SQLite semble obsolète ou absent (`no_sales`).
  - Option : file d'attente qui relance les cartes restantes dès qu'une enchère précédente se termine / est finalisée.
- **Questions ouvertes** :
  1. Quel tag exact déclenche cette vente auto : uniquement l'emoji `💰`, ou un groupe de tags configurable dans `Tags & Règles` ?
  2. Si la carte n'a aucune vente connue (`no_sales`), faut-il l'ignorer par sécurité ou utiliser un fallback par rareté ?

---

### IDEA-006 — Détecteur d'Arbitrage Configurable (≥30% / ≥60%) & Outbid Tracker Temps Réel
- **Statut** : 🚧 `En cours`
- **Priorité** : **P2**
- **Catégorie** : Marché & Sniper
- **Description détaillée du besoin** :  
  Dans `market-view.js`, le filtre `Deals -20%` est codé en dur (`minBid <= Math.round(avg * 0.8)`). `AETHER_ROADMAP.md` et `TODO_AETHER_ROADMAP.md` demandent une détection d'arbitrage plus fine (seuil configurable ≥ 30% ou ≥ 60% en vert néon/doré), l'actualisation en tâche de fond de mes enchères en cours (`mine`) pour détecter immédiatement les surenchères subies (*Outbid Tracker*), et le bouton d'achat/enchère express 1-clic.
- **Pistes techniques/UX** :
  - Ajouter un sélecteur de seuil sur `#view-market` (`-20%`, `-30%`, `-50%`, `-60%`) et un indicateur visuel fort quand la décote dépasse 50%.
  - Poller léger en arrière-plan `GET /api/marketplace/mine` (uniquement quand l'utilisateur active la veille) pour notifier en cas de passage de `En tête` à `Surenchéri`, avec bouton rapide `Surenchérir` dans le toast ou notification.
  - Conserver la règle : ne pas afficher de faux deals sur des cartes sans volume fiable (ex. afficher le nombre de ventes `volume30d` sur la tuile).
- **Questions ouvertes** :
  1. À quelle fréquence maximale veux-tu que l'Outbid Tracker interroge `/api/marketplace/mine` (ex. toutes les 30s, ou uniquement quand une enchère active finit dans < 5 min) ?
  2. Souhaites-tu inclure un signal sonore discret en plus du toast / notification desktop ?

---

### IDEA-007 — Whale & Collector Tracker
- **Statut** : 💡 `Idée brute`
- **Priorité** : **P3**
- **Catégorie** : Marché & Sniper
- **Description détaillée du besoin** :  
  Exploiter la jointure publique Supabase `auctions?select=seller:seller_id(username),winner:winner_id(username)` sur les ventes `settled_sold` pour identifier les gros acheteurs (*whales*) et collectionneurs spécialisés par catégorie/thématique (ex. Sports, Histoire, Artistes), afin de leur proposer directement des échanges ciblés.
- **Pistes techniques/UX** :
  - Nouveau sous-onglet ou panneau d'analyse dans `market-view.js` ou `trades-view.js` : requête PostgREST à la demande sur `auctions?status=eq.settled_sold` filtrée par catégorie ou liste de cartes possédées en doublon.
  - Agrégation locale des pseudos acheteurs par fréquence, volume WB dépensé et catégories achetées.
- **Questions ouvertes** :
  1. Veux-tu l'utiliser pour cibler des joueurs par catégorie précise ou juste voir les acheteurs récents d'une carte précise depuis `PriceModal` ?

---

## 🤝 C. Échanges (Smart Trades) & Bourse Café LAN

### IDEA-008 — Évaluation WB & "Scam Trade Alert" sur les Échanges Reçus
- **Statut** : 📝 `Spécifié`
- **Priorité** : **P1**
- **Catégorie** : Échanges & LAN
- **Description détaillée du besoin** :  
  Dans `Aether/src/ui/scripts/views/trades-view.js`, l'onglet `Échanges Actifs` affiche uniquement le nombre de cartes et les Wikibidous ajoutés (`initiator_wikibidous` / `recipient_wikibidous`), sans calculer la valeur marchande des cartes échangées ni afficher le détail des cartes. L'utilisateur ne voit donc pas immédiatement si une proposition reçue est rentable (`+145 WB`) ou piégée (`-450 WB`, `TD-01` + `Scam Trade Alert`).
- **Pistes techniques/UX** :
  - Côté `ipc-router.js` ou `trades-view.js`, résoudre le prix de chaque item (`resolveCardPrice` via `pricesCache` / `sqliteStore`) et comparer `Σ(cartes + WB reçus) - Σ(cartes + WB donnés)`.
  - Ajouter une ligne de détail repliable/lisible montrant les cartes de chaque côté avec pastille de rareté, shiny, et cote unitaire (avec avertissement si la cote d'une carte est estimée/non chargée).
  - Badge vert `+X WB (Rentable)` ou rouge `🚨 Alerte Arnaque / Perte nette : -X WB` (avec confirmation renforcée si l'utilisateur clique sur `Accepter` sur un trade déficitaire).
- **Questions ouvertes** :
  1. Si certaines cartes du trade n'ont pas encore leur prix marché en SQLite, veux-tu un bouton "Charger les cotes manquantes" directement sur la ligne du trade ?
  2. À partir de quel écart négatif en WB ou en % déclencher la confirmation renforcée "Arnaque potentielle" ?

---

### IDEA-009 — Constructeur d'Échanges Amis & Filtre "Sans Aucun Tag"
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P1**
- **Catégorie** : Échanges & LAN
- **Description détaillée du besoin** :  
  `trades-view.js` permet aujourd'hui de vérifier un ami et de comparer deux comptes locaux (Main ↔ Alt), mais ne permet pas encore de **construire et envoyer un échange manuel ou assisté vers un ami WikiMasters** directement depuis Aether, ni d'isoler les cartes **sans aucun tag** (`TD-02`) lors de la sélection des cartes à proposer pour ne pas céder par erreur des cartes protégées/à vendre.
- **Pistes techniques/UX** :
  - Ajouter un constructeur split-screen dans `#trades-pane-smart` (ou nouveau sous-onglet `Créer un échange`) :
    - Gauche : Mon inventaire (avec filtre compte, recherche, rareté, doublons, **filtre `🏷️ Sans aucun tag`**, ou tag précis).
    - Droite : Inventaire de l'ami sélectionné via `/api/profile/<username>/collection` ou Supabase PostgREST (`user_cards` + `tags`), avec option `Manquantes chez moi` / `Doublons de l'ami`.
    - Barre centrale : calcul instantané du delta WB et bouton `Proposer l'échange`.
- **Questions ouvertes** :
  1. Lorsqu'on charge la collection d'un ami via Supabase PostgREST, veut-on un mode "Doublons de l'ami que je n'ai pas (même sur mes alts)" en 1 clic ?
  2. Souhaites-tu aussi pouvoir envoyer une carte présente sur un Alt vers un ami en utilisant `AltCascadeManager` (étape 1 Alt→Main puis étape 2 Main→Ami) ?

---

### IDEA-010 — Routines Smart Trades & Enchaînement Multi-Lots (> 100 Cartes)
- **Statut** : 🚧 `En cours`
- **Priorité** : **P2**
- **Catégorie** : Échanges & LAN
- **Description détaillée du besoin** :  
  Deux manques identifiés dans `Aether/src/ui/scripts/views/trades-view.js` et `TradeOptimizer` (`Aether/src/services/trade-optimizer.js`) :
  1. Le comparateur local `runLocalCompare` calcule `winWinProposal.batches`, mais `renderCompareResult` n'envoie que `batches[0]` (les 100 premières cartes) sans permettre de lancer les lots suivants ni de filtrer par tags/raretés.
  2. Les **routines Smart Trades** sauvegardées (`userscript/src/trades.js` : paires d'échanges récurrentes par tag/ami, calcul auto 50/50) n'existent pas encore dans `Aether/`.
- **Pistes techniques/UX** :
  - Permettre dans `trades-view.js` d'exécuter séquentiellement tous les `batches` retournés par `TradeOptimizer.computeWinWinProposal` (espacement 850 ms+, validation utilisateur préalable).
  - Ajouter un sélecteur de mode dans le comparateur local : `Win-Win Doublons`, `Rapatrier vers Main (sans contrepartie / équilibré)`, ou `Par Tag Route` (ex. transférer automatiquement les cartes taguées `📦 Pour <Compte>`).
- **Questions ouvertes** :
  1. Utilises-tu régulièrement les échanges **Alt → Main** basés sur les tags de routage (`accountRoutes` déjà présents dans `tags-view.js`) pour rapatrier en masse les cartes ciblées ?

---

## 🃏 D. Pack Studio, Collection & Tagging

### IDEA-011 — Tri Gestuel "Tinder Swipe" dans le Pack Studio V2
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P2**
- **Catégorie** : Pack Studio & Collection
- **Description détaillée du besoin** :  
  `docs/roadmaps/AETHER_ROADMAP.md` (§3) décrivait un tri gestuel Tinder (`pointerdown/move/up`, rotation `dx * 0.08deg`, tampons `Garder` / `Défausser`, seuil 130px). Après la refonte sobre du Pack Studio (`Aether/src/ui/scripts/views/packs-view.js`), la scène centrale affiche un simple deck `Précédente` / `Suivante` / `Marché carte`, et le triage/défausse se fait dans `BulkRecapModal`. Il faut trancher si l'on réintègre les gestes/raccourcis de tri rapide directement sur la carte révélée.
- **Pistes techniques/UX** :
  - Si validé : ajouter sur `.reveal-card-showcase` le swipe horizontal fluide + raccourcis clavier (`→`/`Espace` = garder & avancer, `←`/`Suppr` = marquer pour défausse ou recyclage direct à la fin du paquet).
  - Synchroniser les cartes marquées avec `BulkRecapModal` pour éviter toute discordance d'état.
- **Questions ouvertes** :
  1. Préfères-tu garder le workflow actuel (révélation épurée + tri en tableau dans `BulkRecapModal`), ou retrouver un vrai mode **Tinder Swipe** carte par carte sur la scène centrale (ou en vue Collection) ?

---

### IDEA-012 — Dossiers Virtuels & Méta-Tags Hiérarchiques
- **Statut** : 💡 `Idée brute`
- **Priorité** : **P2**
- **Catégorie** : Pack Studio & Collection
- **Description détaillée du besoin** :  
  La table Supabase `/rest/v1/tags` est plate (aucune notion de parent/enfant). Lorsqu'une collection grossit sur plusieurs comptes (ex. `Comptes > Askaat > Marseille & PACA` ou `À vendre > Haute valeur`), l'affichage plat devient vite encombré.
- **Pistes techniques/UX** :
  - Convention de nommage hiérarchique côté Aether (`Dossier/Sous-dossier` ou `Parent > Enfant`) ou table locale SQLite `virtual_folders` mappant les tags plats Supabase vers une arborescence.
  - Lors d'un transfert inter-alts, préserver l'appartenance logique au dossier virtuel via la correspondance `TagGroups` (`tags-view.js`).
- **Questions ouvertes** :
  1. Une convention de nommage sur les tags existants (`Groupe / Tag`) suffit-elle, ou veux-tu une vraie arborescence locale en SQLite indépendante des noms Supabase ?

---

### IDEA-013 — Filtres Tags Collection & Scan Prix Parallélisé
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P2**
- **Catégorie** : Pack Studio & Collection
- **Description détaillée du besoin** :  
  Deux améliorations complémentaires issues de `roadmap.md` (`T32`, `T36`) et de `Aether/src/ui/scripts/views/collection-view.js` :
  1. **Filtres tags dédiés** : dans la Collection, les tags ne sont actuellement filtrables que via la barre de recherche texte libre. Impossible de filtrer proprement par un tag cliquable ni d'isoler les cartes **`Sans aucun tag`**.
  2. **Scan de prix contrôlé avec progression** : beaucoup de cartes en SQLite ont `price_source = 'estimated'` tant que l'utilisateur n'a pas ouvert leur `PriceModal` ou lancé `Charger les prix` dans `BulkRecapModal`. Il manque un bouton / tâche de fond pour actualiser les cotes des cartes affichées ou filtrées avec barre de progression et pause anti-429.
- **Pistes techniques/UX** :
  - Charger les tags de l'utilisateur dans SQLite lors de `syncInventoriesFromRemote` (`ipc-router.js` / `supabase-client.js`) — vérifier la jointure `user_card_tags(tag_id)` dans `fetchUserInventory` (actuellement la requête `select` dans `supabase-client.js` ligne 129 ne semble pas inclure `user_card_tags` alors que `sqlite-store.js` a une colonne `tags`).
  - Ajouter un dropdown ou barre de chips de tags + chip `Sans tag` dans `collection-view.js`.
  - Ajouter un bouton `Scanner prix (page / sélection)` avec compteur de progression et respect strict du délai (2200 ms ou pool sécurisé si endpoint le tolère, avec annulation possible).
- **Questions ouvertes** :
  1. Confirmes-tu que tu veux pouvoir filtrer la Collection par tag exact + "Sans tag" (y compris synchronisation complète des `user_card_tags` depuis Supabase) ?
  2. Pour le scan de prix en masse : préfères-tu privilégier `/api/marketplace/cards/[id]/price-history` (qui renvoie toutes les raretés d'une carte en 1 appel) pour réduire le nombre de requêtes ?

---

## 📊 E. Analytics, Richesse & Alertes

### IDEA-014 — Dashboard Gacha Stats, Pity & Richesse Patrimoniale
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P2**
- **Catégorie** : Analytics & Alertes
- **Description détaillée du besoin** :  
  `Aether/src/services/gacha-stats.js` (`GachaStatsService.computeCompletionAndOdds`) calcule déjà les statistiques de complétion par rareté, les probabilités de tirage sur les packs disponibles et l'estimation Coupon Collector des packs nécessaires, et `ipc-router.js` le renvoie déjà dans `collection:fetch`. Pourtant, **aucune vue UI d'Aether n'affiche ces données** ni la **Richesse Patrimoniale Totale** (`Trésorerie WB liquide + Valeur marchande des cartes sur les N comptes`, `TODO_AETHER_ROADMAP.md` §3.8).
- **Pistes techniques/UX** :
  - Exploiter `stats` retourné par `collection:fetch` pour afficher un panneau/tiroir ou une 7ᵉ mini-vue (ou section dans `Boosters` / `Collection` / `Comptes`) avec :
    - Taux de complétion par rareté (`C` → `L+`) basé sur le vrai total du catalogue (`totalCatalogCounts`).
    - Probabilité d'obtenir au moins 1 `L` / `L+` / `UR` avec les packs actuellement stockés + suivi `pity_counter`.
    - Valeur patrimoniale consolidée multi-comptes (WB liquides + valeur marché SQLite, en distinguant prix vérifiés vs estimés).
- **Questions ouvertes** :
  1. Où préfères-tu voir ces métriques : dans un nouvel onglet dédié `Stats`, ou intégrées discrètement (ex. clic sur le solde WB / barre de complétion dans `Collection` et `Boosters`) pour garder la barre de dock épurée ?

---

### IDEA-015 — Historique & Sparkline du Solde Wikibidous
- **Statut** : 💡 `Idée brute`
- **Priorité** : **P3**
- **Catégorie** : Analytics & Alertes
- **Description détaillée du besoin** :  
  Dans `userscript/src/balance.js`, l'évolution du solde Wikibidous était enregistrée avec calcul des deltas 24h / 7j et affichage d'une sparkline SVG. Cette fonctionnalité n'a pas été portée dans `Aether/`.
- **Pistes techniques/UX** :
  - Table SQLite `balance_history (account_id, balance, delta, reason, recorded_at)` alimentée automatiquement à chaque `syncProfilePacks`, `bulk-discard`, vente ou `packs:open`.
  - Mini sparkline au survol ou au clic sur la pill WB de la topbar (`#top-total-wb`) ou sur chaque fiche compte dans `accounts-view.js`.
- **Questions ouvertes** :
  1. Quel niveau de détail souhaites-tu : juste le suivi des soldes par compte avec delta 24h/7j, ou un vrai journal comptable (gains ventes vs dépenses enchères vs recyclage) ?

---

### IDEA-016 — Notifications Desktop Natives & Webhooks Discord
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P2**
- **Catégorie** : Analytics & Alertes
- **Description détaillée du besoin** :  
  Le dépôt prévoit explicitement un agent dédié (`GEMINI.md` Agent 9 + `.agent/skills/discord-webhook-notifier/SKILL.md`) pour alerter l'utilisateur en temps réel lors d'événements clés (drop `L` / `L+` / `Shiny`, offre d'échange reçue, proposition LAN sur `:4242`, surenchère subie, ou alerte Turnstile/stock plein 10/10 packs). Aujourd'hui `Aether` n'a ni `Notification` Electron native, ni envoi Webhook Discord.
- **Pistes techniques/UX** :
  - Créer `Aether/src/services/notifier.js` :
    - Notifications OS Windows via `new Notification(...)` d'Electron (cliquables pour focus Aether sur la vue concernée).
    - Client Discord Webhook optionnel (URL configurée par l'utilisateur dans les paramètres, jamais codée en dur) avec embeds riches et cooldown anti-spam.
  - Déclencheurs configurables (toggle ON/OFF par type d'événement).
- **Questions ouvertes** :
  1. Quels événements méritent un ping Discord vs une simple notification Windows (ex. Drop `L`/`L+`/Shiny, Trade reçu, Deals sniper ≥50%, Packs 10/10 pleins) ?

---

## ⚙️ F. Comptes, UX & Socle Technique

### IDEA-017 — Gestion Avancée des Comptes (Édition, Suppression, Import Cookies)
- **Statut** : 🔍 `À cadrer`
- **Priorité** : **P2**
- **Catégorie** : Comptes, UX & Socle
- **Description détaillée du besoin** :  
  `Aether/src/ui/scripts/views/accounts-view.js` et `ipc-router.js` permettent d'ajouter un alt (`accounts:add`) et d'ouvrir la modale de login (`accounts:login`), mais il manque :
  - Le changement de compte principal, le renommage ou la suppression d'un alt depuis l'UI (nettoyage `accounts.json`, SQLite et partition `persist:account_*`).
  - L'affichage de la durée restante du JWT / état `refresh_token` et des stats Turnstile.
  - L'importation rapide de session/cookies en 1 clic (`AETHER_ROADMAP.md` §5.5).
- **Pistes techniques/UX** :
  - Ajouter les handlers `accounts:remove`, `accounts:set-main`, `accounts:rename` dans `Aether/src/main/ipc-router.js`.
  - Ajouter l'affichage d'expiration JWT sur chaque carte compte (`accounts-view.js`) et un menu contextuel / boutons d'action secondaires propres.
- **Questions ouvertes** :
  1. As-tu besoin d'importer des cookies depuis Chrome/Brave ou un export JSON, ou la fenêtre de connexion isolée `openAuthModal` suffit-elle ?

---

### IDEA-018 — Export / Import Global Config, Paramètres Anti-Ban & Thèmes
- **Statut** : 💡 `Idée brute`
- **Priorité** : **P3**
- **Catégorie** : Comptes, UX & Socle
- **Description détaillée du besoin** :  
  Issue de `roadmap.md` (`T37`) et `PROMPT_BETTERDISCORD_WIKIMASTERS.md` (`#pane-settings`) : Aether ne possède pas encore d'écran de réglages généraux ni de sauvegarde/restauration unifiée (règles d'auto-tagging, groupes de tags, routes, liste des comptes sans secrets, seuils sniper, URL webhook Discord, thèmes CSS ou densité d'affichage).
- **Pistes techniques/UX** :
  - Ajouter une modale ou vue Paramètres accessible depuis le dock (`#dock-status-popover` ou icône engrenage dans la topbar).
  - Export JSON versionné (`auto-tagging-config.json` + préférences UI + structure comptes sans cookies/JWT) avec validation à l'import.
- **Questions ouvertes** :
  1. Souhaites-tu une vraie personnalisation visuelle (thèmes/accents CSS) ou uniquement un panneau compact de paramètres fonctionnels (timings, webhooks, export/import) ?

---

### IDEA-019 — Finalisation Cycle Ergonomique Vues 2–5 (Draw.io) & Couverture Tests
- **Statut** : 🚧 `En cours`
- **Priorité** : **P2**
- **Catégorie** : Comptes, UX & Socle
- **Description détaillée du besoin** :  
  `AETHER_ROADMAP.md` (§5) planifie des itérations ergonomiques par vue (méthode Draw.io) après la Vue 1 (Boosters), notamment sur Collection/Triage, Smart Trades & LAN, Sniper/Marché et Comptes. Parallèlement, la suite de tests (`Aether/tests/audit-regression.test.js`) ne couvre pas encore `session-store.js`, `aether-api.js`, `alt-cascade.js`, `trade-optimizer.js` ni `gacha-stats.js`.
- **Pistes techniques/UX** :
  - Maintenir un socle de tests unitaires `node --test` pour chaque nouveau service ou algorithme critique (notamment `TradeOptimizer`, `AltCascadeManager`, `GachaStatsService`, future file FIFO et calculateur scam-alert).
  - Valider au fur et à mesure les maquettes Draw.io par vue avant d'implémenter de gros changements UI.
- **Questions ouvertes** :
  1. Quelle vue actuelle mérite en priorité un passe de polish / redesign Draw.io (Collection, Échanges ou Marché/Sniper) ?

---

## ✅ Journal de Référence — Déjà Implémenté dans `Aether/`

> Liste factuelle vérifiée dans `Aether/src/` pour éviter de ré-ouvrir des chantiers déjà livrés dans les anciennes roadmaps :

- **Socle Electron Zero-WebView** (`Aether/src/main/main.js`, `ipc-router.js`) : fenêtre unique native sans `WebContentsView` externe, partitions isolées `persist:account_<id>`.
- **Furtivité TLS & Auth SSR** (`Aether/src/core/session-store.js`) : `--disable-blink-features=AutomationControlled`, Client Hints Chrome dynamiques, suppression `X-Requested-With`, réassemblage cookies `sb-*-auth-token.*` et auto-refresh JWT.
- **Cache Local SQLite WAL Fast-Path 0ms** (`Aether/src/services/sqlite-store.js`) : persistance `aether.db`, index composites, ingestion différentielle à l'ouverture des packs, sync arrière-plan coalescée (`storage:collection-synced`), prix par rareté (`market_prices_by_rarity`).
- **Pack Opener Studio** (`packs-view.js`, `bulk-recap-modal.js`) : ouverture unitaire / compte / tous comptes séquentiels, timer regen exact 10m (cap 10/10, freeze pendant rafale), modal Turnstile autonome, récapitulatif batch + auto-tag.
- **Collection 60 FPS & Actions en Lot** (`collection-view.js`, `virtual-grid.js`) : grille virtualisée `VirtualCardGrid`, pagination 50/100/200, filtres rareté/shiny/doublons/favoris/compte/texte, sélection multi-cartes (Taguer, Vente Flash -70% manuelle max 5, Bulk Discard par lots de 50).
- **Marché & Historique Prix** (`market-view.js`, `price-modal.js`) : Enchères Live, filtre `Deals -20%`, Mes Enchères & Ventes (`reprice`, `settle`, `cancel`, `outbid`), Catalogue Global, modal prix SVG hebdo/mensuel + dernières ventes.
- **Bourse Café LAN :4242 & Alt-Cascade** (`lan-server.js`, `alt-cascade.js`, `trade-optimizer.js`, `trades-view.js`) : serveur HTTP Wi-Fi + QR code SVG natif, comparateur inter-comptes SQLite 0ms Win-Win, vérification ami, relais furtif Alt → Hôte → Collègue (`±15%`).
- **Moteur Auto-Tagging Multi-Comptes** (`auto-tagger.js`, `tags-view.js`) : règles ET/OU (avec protection ReDoS), groupes de tags liés multi-comptes, création de tag multi-comptes en 1 clic, routage comptes.
