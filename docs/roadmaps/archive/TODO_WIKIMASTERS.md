# 🏛️ WikiMasters (WikiM) — Master Architecture & TODO List

> **Vision du Projet** : Client desktop alternatif autonome (façon *BetterDiscord*) pour le jeu de cartes à collectionner **Wiki-Masters** (`https://www.wiki-masters.com`).  
> **Objectif Technique** : Éliminer à 100% l'incrustation de la web-app officielle Next.js (`WebContentsView`) au profit d'une interface locale ultra-rapide (60 FPS, virtual scrolling 10 000+ cartes), pilotée directement par les APIs du jeu et la base Supabase PostgREST avec gestion multi-comptes étanche et protection anti-ban maximale.

---

## 👥 Rôles & Équipe d'Agents Spécialisés

1. **[Agent Electron Core]** : Multi-processus, cycle de vie, partitions Chromium (`persist:account_<id>`), assainissement User-Agent/Client Hints et pont IPC sécurisé.
2. **[Agent Supabase & Data]** : Requêtage PostgREST haute performance (`user_cards`, `tags`, `user_card_tags`), extraction JWT des cookies SSR, persistance SQLite/JSON et *Fast-Path Local 0 HTTP*.
3. **[Agent Rétro-Ingénierie & API]** : Validation des contrats réseau disséqués (`/api/packs/open`, `/api/user-cards/bulk-discard`, `/api/trades`, `/api/marketplace`), détection des formats de réponse.
4. **[Agent Concurrence & Anti-Ban]** : File d'attente globale séquentielle (FIFO mono-thread inter-comptes), jitter humain, rate-limiting anti-429 et gestion Turnstile.
5. **[Agent UI/UX & Virtual DOM]** : Interface sombre Discord-like modulaire (HTML5/CSS3/Vanilla JS), virtual list DOM pour 10 000+ cartes, filtres réactifs et moteur de thèmes.

---

## 🔍 Analyse de l'Existant : Écarts Code Réel vs Endpoints Documentés

L'analyse comparative entre `wikiM.user.js` (script historique) et la dissection réseau REA met en lumière des écarts majeurs :

| Domaine | Implémentation Historique (`wikiM.user.js`) | Réalité Découverte & Cible Aether | Gain Architecture / Sécurité |
| :--- | :--- | :--- | :--- |
| **Packs & Tirages** | Dépendance aux clics DOM et MutationObserver sur la page web. | `POST /api/packs/open` + `POST /rest/v1/rpc/sync_profile_packs`. | Élimine les freezes d'animation ; synchro temps réel du timer et des WB sans DOM. |
| **Défausse / Recyclage** | Requêtes unitaires carte par carte (`/api/user-cards/{id}/discard`). | `POST /api/user-cards/bulk-discard` par lots de 50 cartes (`card_ids: [...]`). | Division par 50 du nombre de requêtes ; zéro risque de 429 lors des purges. |
| **Échanges (Trades)** | Scraping des cartes dans l'UI web ; calculs manuels approximatifs. | `POST /api/trades` avec `items: [{ user_card_id, card_id, offered_by }]`. | Permet le Smart Trade 50/50 instantané et le Fast-Path local 0-requête entre alts. |
| **Marché & Ventes** | Scraping partiel ; aucun statut consolidé. | `GET /api/marketplace?...&mine=1` (renvoie public + `bidding`, `selling`, `won`, `history`). | Consolidation des 4 statuts en 1 seule requête HTTP. |
| **Authentification** | Lecture du cookie global non partitionné dans Tampermonkey. | Cookies chiffrés découpés `sb-*-auth-token.0/.1` réassemblés depuis Chromium. | Étanchéité absolue entre les 5 comptes ; pas de fuite de session. |

---

## 🗺️ Feuille de Route & Jalons Prioritaires

### 🟢 JALON 1 : Fondation Electron, Multi-Partitions & Auth Extraction
*Objectif : Piloter 5 sessions étanches sans interférence de cookies et extraire silencieusement les jetons Supabase.*

- [x] **T1.1 — Isolation des Partitions Chromium**
  - **Responsable** : `[Agent Electron Core]`
  - **Fichiers** : `DESKTOP/app/main/session-manager.js`, `DESKTOP/app/main/main.js`
  - **Détails** : Initialiser chaque compte dans sa partition dédiée `persist:account_<id>`. Configurer le User-Agent furtif (suppression de l'empreinte Electron) et assainir les Client Hints (`sec-ch-ua`) pour Cloudflare Turnstile.
  - **Definition of Done** : Chaque compte conserve ses propres cookies sans écraser les autres, vérifiable via `accSession.cookies.get()`.

- [x] **T1.2 — Extraction & Réassemblage des Cookies Supabase SSR**
  - **Responsable** : `[Agent Electron Core]` & `[Agent Supabase & Data]`
  - **Fichiers** : `DESKTOP/app/main/session-manager.js`
  - **Détails** : Récupérer les segments `sb-cyrxjeppjqsxxjayfrur-auth-token.0`, `.1`, etc., décoder le Base64, extraire l'`access_token` (JWT), `refresh_token`, et `userId`.
  - **Definition of Done** : Le JWT valide et l'UUID utilisateur sont extraits et actualisés automatiquement dans `appState` et `localDb`.

- [ ] **T1.3 — Pont IPC Furtif & Échange de Sessions**
  - **Responsable** : `[Agent Electron Core]`
  - **Fichiers** : `DESKTOP/app/preload/cockpit-preload.js`, `DESKTOP/app/main/main.js`
  - **Détails** : Exposer les méthodes d'accès multi-comptes (`cockpitAPI.switchAccount`, `cockpitAPI.triggerAccountAction`) avec validation stricte des arguments pour interdire l'injection de scripts arbitraires.
  - **Definition of Done** : Commutation instantanée de compte en < 50ms sans rechargement de process.

---

### 🟢 JALON 2 : Moteur PostgREST Haute Performance & Cache Disque Local
*Objectif : Télécharger et indexer 50 000+ cartes en local pour permettre des recherches instantanées et le Fast-Path 0 HTTP.*

- [x] **T2.1 — Requêteur PostgREST Multi-Comptes Direct**
  - **Responsable** : `[Agent Supabase & Data]`
  - **Fichiers** : `DESKTOP/app/main/triage-ipc.js`
  - **Endpoints** : `https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/user_cards`, `/tags`
  - **Détails** : Implémenter `supabaseGameRequest(accountId, method, path, body)` injectant le Bearer JWT extrait et la clé API Anon officielle.
  - **Definition of Done** : Récupération réussie des cartes sans passer par le frontend web, avec gestion du status 204 et parse JSON strict.

- [x] **T2.2 — Pagination de Masse & Cache Disque Atomic**
  - **Responsable** : `[Agent Supabase & Data]`
  - **Fichiers** : `DESKTOP/app/main/local-db.js`, `DESKTOP/app/main/triage-ipc.js`
  - **Détails** : Téléchargement par lots de 1 000 cartes avec barre de progression temps réel (`triage:load-progress`). Sauvegarde atomique avec remplacement complet (`replace: true`) pour éliminer définitivement les cartes fantômes.
  - **Definition of Done** : 15 000 cartes synchronisées en < 4 secondes et persistées dans `collections.json`.

- [ ] **T2.3 — Fast-Path Résolution Locale 0-Requête HTTP**
  - **Responsable** : `[Agent Supabase & Data]`
  - **Fichiers** : `DESKTOP/src/trades.js`, `DESKTOP/app/triage-studio/triage-engine.js`
  - **Détails** : Lors d'un calcul de Smart Trade ou d'un affichage de collection entre comptes enregistrés dans le Cockpit, lire directement dans `localDb.collectionsCache` au lieu d'interroger l'API `/api/profile/[username]/collection`.
  - **Definition of Done** : Résolution de 1 000 cartes partenaires en 0 ms sans aucune requête HTTP sortante.

---

### 🟡 JALON 3 : Modules Métier (Tirages, Recyclage Express & Trade Desk)
*Objectif : Exécuter les opérations de jeu au format JSON pur sans charger le DOM Next.js.*

- [x] **T3.1 — Séquenceur d'Ouverture de Paquets (Pack Opener)**
  - **Responsable** : `[Agent Rétro-Ingénierie & API]` & `[Agent Concurrence & Anti-Ban]`
  - **Fichiers** : `DESKTOP/src/bulk_opener.js`, `DESKTOP/app/main/main.js`
  - **Endpoints** : `POST /api/packs/open`, `POST /rest/v1/rpc/sync_profile_packs`
  - **Détails** : Boucle d'ouverture séquentielle avec délai 2 100ms - 2 800ms (Jitter ±200ms). Détection du flag `human_verification_required`.
  - **Definition of Done** : 10 paquets ouverts de manière stable sans déclencher de code 429.

- [ ] **T3.2 — Recyclage Express par Lots de 50 (Bulk Discard)**
  - **Responsable** : `[Agent Rétro-Ingénierie & API]`
  - **Fichiers** : `DESKTOP/src/collection.js`, `DESKTOP/app/main/triage-ipc.js`
  - **Endpoint** : `POST https://www.wiki-masters.com/api/user-cards/bulk-discard`
  - **Détails** : Remplacer l'ancien système de suppression unitaire par l'envoi de tranches de 50 `card_ids`. Affichage immédiat du gain en Wikibidous.
  - **Definition of Done** : Défausse de 200 cartes en 4 requêtes espacées de 500ms avec actualisation immédiate du solde WB.

- [ ] **T3.3 — Calculateur de Rentabilité des Trades Reçus (TD-01)**
  - **Responsable** : `[Agent Rétro-Ingénierie & API]` & `[Agent UI/UX & Virtual DOM]`
  - **Fichiers** : `DESKTOP/src/trades.js`, `DESKTOP/app/renderer/renderer.js`
  - **Endpoint** : `GET /api/trades`
  - **Détails** : Pour chaque offre reçue, calculer la valeur marchande totale et la valeur moyenne des cartes reçues vs cartes données en se basant sur le cache `wmPrices`.
  - **Definition of Done** : Affichage d'un badge clair `+150 WB (Rentable)` ou `-80 WB (Défavorable)` sur chaque proposition reçue.

- [ ] **T3.4 — Filtre "Sans Tag" lors de la Création d'Échange (TD-02)**
  - **Responsable** : `[Agent UI/UX & Virtual DOM]`
  - **Fichiers** : `DESKTOP/src/trades.js`
  - **Détails** : Ajouter l'option `🏷️ Sans aucun tag (Non classées)` dans les sélecteurs de tags ("Ce que je donne" / "Ce que je demande").
  - **Definition of Done** : Filtrage strict n'affichant que les cartes dont le tableau `tags` est vide ou nul.

- [ ] **T3.5 — Vente Automatique à -70% / 3h (TD-03)**
  - **Responsable** : `[Agent Rétro-Ingénierie & API]` & `[Agent Concurrence & Anti-Ban]`
  - **Fichiers** : `DESKTOP/src/market_hub.js`, `DESKTOP/app/renderer/renderer.js`
  - **Endpoints** : `GET /api/marketplace/cards/[id]/sales?scope=summary`, `POST /api/marketplace`
  - **Détails** : Scanne les cartes taguées `💰`, calcule `Math.max(1, Math.round(avgPrice * 0.30))`, modal de validation Dry-Run, puis envoi séquentiel cadencé à 1 200ms.
  - **Definition of Done** : Création automatique de 10 enchères de 3 heures à prix cassé sans erreur 429.

- [x] **T3.6 — Historique Détaillé des Ventes On-Demand (Bypass Pro Supabase)**
  - **Responsable** : `[Agent Supabase & Data]` & `[Agent UI/UX & Virtual DOM]`
  - **Fichiers** : `DESKTOP/src/prices.js`, `src/prices.js`, `DESKTOP/src/market_hub.js`, `DESKTOP/app/renderer/renderer.js`
  - **Endpoints** : `GET https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/auctions?card_id=eq.{cardId}&status=eq.settled_sold...`
  - **Détails** : Interroger PostgREST en direct avec le JWT de session actif pour extraire les 10 dernières enchères résolues (`settled_sold`) d'une carte avec jointure vendeur/acheteur (`seller:seller_id(username),winner:winner_id(username)`). Affichage dans un modal dédié avec tableau horodaté, prix final, mise initiale et analyse de tendance, sans nécessiter de compte Pro ni d'archivage local passif.
  - **Definition of Done** : Un clic sur le bouton "Historique" d'une carte affiche instantanément la liste des 10 dernières ventes réelles en < 200ms sans aucune erreur 403.

---

### 🟡 JALON 4 : Interface Graphique Discord-like & Virtual Scrolling (10 000+ Cartes)
*Objectif : Offrir une interface sombre premium fluide à 60 FPS sans lag mémoire.*

- [x] **T4.1 — Coquille BetterDiscord Modulaire & Tabs Découplés**
  - **Responsable** : `[Agent UI/UX & Virtual DOM]`
  - **Fichiers** : `DESKTOP/app/renderer/index.html`, `DESKTOP/app/renderer/renderer.js`, `DESKTOP/app/renderer/styles.css`
  - **Détails** : Sidebar Discord (comptes, rôles, WB, packs, alerte Turnstile), onglets découplés (Multiview, Radar, Auto-Sell, Triage, Thèmes) et masquage automatique des vues en arrière-plan.
  - **Definition of Done** : Bascule d'onglets instantanée sans fuite de visibilité des WebContentsView.

- [ ] **T4.2 — Rendu Virtuel 60 FPS (Virtual DOM Grid)**
  - **Responsable** : `[Agent UI/UX & Virtual DOM]`
  - **Fichiers** : `DESKTOP/app/renderer/components/virtual-collection.js`
  - **Détails** : Implémenter un moteur de virtual scrolling DOM ne créant que les nœuds visibles à l'écran (environ 30-40 cartes) lors du scroll d'une collection de 15 000 cartes.
  - **Definition of Done** : Défilement fluide à 60 FPS sans pic mémoire (< 150 Mo de RAM pour le renderer).

- [ ] **T4.3 — Filtres Réactifs Instantanés**
  - **Responsable** : `[Agent UI/UX & Virtual DOM]`
  - **Fichiers** : `DESKTOP/app/renderer/renderer.js`
  - **Détails** : Filtres combinés en temps réel : Recherche NLP, Raretés (L, UR, SR, R, PC, C), Shiny/Foil, Prix WB, Doublons, et Dossiers hiérarchiques.
  - **Definition of Done** : Filtrage de 15 000 cartes exécuté en moins de 16 ms (1 frame).

---

### 🔴 JALON 5 : Concurrence, File FIFO & Flux Turnstile Proactif
*Objectif : Rendre le bot 100% indétectable par Cloudflare et les audits serveurs.*

- [x] **T5.1 — Moteur de Pré-validation Anti-Bot Turnstile**
  - **Responsable** : `[Agent Rétro-Ingénierie & API]` & `[Agent Electron Core]`
  - **Fichiers** : `DESKTOP/src/bulk_opener.js`, `DESKTOP/app/main/main.js`, `DESKTOP/app/preload/game-preload.js`
  - **Endpoint** : `POST https://www.wiki-masters.com/api/human-check`
  - **Détails** : Déclenchement proactif du widget Turnstile (`sitekey: 0x4AAAAAAEW_2IAWonrk_N5i`). Envoi du token et enregistrement du timestamp de clémence (valable ~20 min).
  - **Definition of Done** : Clic sur "Pré-valider Anti-Bot" ➔ validation manuelle de la case ➔ affichage du badge `🛡️ 20m` dans la sidebar.

- [ ] **T5.2 — File d'Attente FIFO Mono-Thread Inter-Comptes**
  - **Responsable** : `[Agent Concurrence & Anti-Ban]`
  - **Fichiers** : `DESKTOP/app/main/session-manager.js`, `DESKTOP/app/main/triage-ipc.js`
  - **Détails** : Orchestrateur centralisé garantissant qu'aucune requête d'ouverture, de défausse ou de vente ne parte simultanément entre les 5 comptes sur la même adresse IP publique.
  - **Definition of Done** : Lancement d'un "Tout Ouvrir" sur 5 comptes ➔ exécution compte par compte avec pause de 1.5s entre chaque compte.

- [ ] **T5.3 — Intercepteur & Neutralisation de `/api/auth/log-security-event`**
  - **Responsable** : `[Agent Concurrence & Anti-Ban]` & `[Agent Electron Core]`
  - **Fichiers** : `DESKTOP/app/main/session-manager.js`
  - **Endpoint** : `POST /api/auth/log-security-event`
  - **Détails** : Filtrer les requêtes de télémétrie de sécurité sortantes générées par des erreurs client pour empêcher Cloudflare d'élever le Threat Score de l'IP.
  - **Definition of Done** : Zéro appel à `log-security-event` émis lors de tentatives répétées ou d'erreurs 429.

---

## 🚀 Matrice de Validation Globale

```mermaid
flowchart TD
    J1["Jalon 1: Electron & Sessions (OK)"] --> J2["Jalon 2: PostgREST & Cache Local (OK)"]
    J2 --> J3["Jalon 3: Modules Métier (En Cours)"]
    J3 --> J4["Jalon 4: UI Discord & Virtual DOM"]
    J4 --> J5["Jalon 5: Queue FIFO & Anti-Ban (Partiel)"]
    
    style J1 fill:#10b981,stroke:#059669,color:#fff
    style J2 fill:#10b981,stroke:#059669,color:#fff
    style J3 fill:#f59e0b,stroke:#d97706,color:#fff
    style J4 fill:#6366f1,stroke:#4f46e5,color:#fff
    style J5 fill:#ec4899,stroke:#db2777,color:#fff
```
