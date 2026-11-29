# 📋 Aether Client — Master TODO List & Roadmap Technique

> **Projet** : Aether Client (WikiM Native OS / Modded Desktop)  
> **Version cible** : Aether v2.0 (Client 100% Natif décorrélé du DOM Next.js)  
> **Date de révision** : 12 Novembre 2026  
> **Source de référence** : Dissection REA (Reverse Engineer Anything), `todo.txt` et architecture multi-comptes.

---

## 1. RÈGLES D'OR & TIMINGS ANTI-BOT STRICTS (DISSECTION REA)

Toutes les requêtes automatisées doivent obligatoirement respecter cette matrice pour garantir un **Threat Score Cloudflare à 0** et éliminer les warnings serveurs sur nos alts :

| Action / Endpoint | Quota Limite Découvert | Délai Minimal Incompressible | Cooldown en cas d'erreur / 429 |
| :--- | :--- | :--- | :--- |
| **Tirages de Packs** (`/api/packs/open`) | 1 requête à la fois par IP | **2 100 ms – 2 800 ms** (Jitter ±200ms) | **3.5s – 5.0s** sur 429. Pause totale si Turnstile requis. |
| **Scan de Prix Marché** (`/api/marketplace/.../sales`) | ~25 requêtes / minute par IP | **2 200 ms** par carte | **4 500 ms** obligatoire si 429 (sinon ban IP de 30s). |
| **Tags par Lot** (`/rest/v1/user_card_tags`) | 100 liaisons max par appel POST | **350 ms – 500 ms** entre chaque lot | Pause de **2.0s** si 503/saturation Supabase. |
| **Création d'Échanges** (`/api/trades`) | 100 cartes cumulées (50/50 max) | **850 ms** entre deux offres consécutives | **1 500 ms** si rejet 400/429. |
| **Scan d'Inventaire Ami** (`/stats?tag_id=...`) | 50 cartes par page | **500 ms** entre les pages de scan | **0 ms** (Fast-Path Local privilégié si c'est un de nos alts). |
| **Pré-validation Anti-Bot** (`/api/human-check`) | 1 token Turnstile valide | Consommation sous **300s** (TTL Cloudflare) | Confère **15 à 30 minutes** de clémence serveur. |
| **Rapports de Sécurité** (`/api/auth/log-security-event`) | Espion serveur | **Aucune requête superflue** vers ce endpoint | Retourne 403 direct ("Accès refusé") si score suspect. |

> [!IMPORTANT]
> **Règle du Pipeline FIFO Unique** : Même si nous gérons 5 sessions de comptes distinctes, **toutes les requêtes lourdes (ouvertures, sync, ventes) doivent passer par une file d'attente séquentielle unique**. Aucun appel concurrent inter-comptes n'est autorisé depuis la même IP.

---

## 2. TODO LIST PRIORISÉE (FEUILLES DE ROUTE)

### 🔴 Phase 1 : Demandes Immédiates & Ergonomie du Trade Desk

- [ ] **TD-01 — Valeur Totale & Moyenne des Échanges Reçus**
  - **Besoin** : Dans la liste des trades reçus (`/api/trades`), afficher instantanément la valeur marchande totale et la valeur moyenne des cartes proposées par rapport aux cartes demandées.
  - **Implémentation** : Interroger le cache local des prix (`wmPrices`), calculer `Δ = Σ(Prix_Reçus) - Σ(Prix_Donnés)` et afficher un badge vert (`+145 WB (Rentable)`) ou rouge (`-80 WB`).
  
- [ ] **TD-02 — Filtre "Sans Tag" dans la Création d'Échanges**
  - **Besoin** : Permettre d'isoler en 1 clic les cartes non classées pour les proposer à l'échange sans risquer de donner des cartes de collection ou de vente.
  - **Implémentation** : Ajouter l'option `🏷️ Sans aucun tag` dans les listes déroulantes de sélection de tags de `trades.js` (côté "Ce que je donne" et "Ce que je demande").

- [ ] **TD-03 — Module "Ventes Automatiques (-70% / 3h)"**
  - **Besoin** : Déstocker rapidement les cartes marquées `💰` en les listant sur le marché à 30% de leur cote moyenne pour une durée de 3 heures.
  - **Implémentation** :
    - Récupérer les cartes avec le tag `💰` sur chaque compte.
    - Calculer `prix_vente = Math.max(1, Math.round(prix_moyen * 0.30))`.
    - Modal de confirmation avec mode **Dry-Run** (aperçu des gains estimés en WB).
    - Envoi séquentiel sur `/api/marketplace` avec un espacement de 1 200ms entre chaque mise en vente.

- [x] **TD-04 — Visualiseur On-Demand de l'Historique des Ventes (Bypass Pro Supabase)**
  - **Besoin** : Afficher les 10 dernières ventes réelles (date, prix final WB, vendeur, acheteur) sans abonnement Pro et sans archivage local passif en interrogeant directement `auctions?status=eq.settled_sold` sur Supabase PostgREST.
  - **Implémentation** : Requête directe PostgREST avec `order=settled_at.desc&limit=10` et jointure profils. Intégration d'un bouton "Historique" sur les cartes dans le Marché et la Collection.

---

### 🟡 Phase 2 : Moteur Anti-Bot & Isolation Séquentielle

- [ ] **SEC-01 — Pipeline FIFO Global Mono-Thread**
  - Centraliser tous les appels réseau d'Aether dans une file d'attente d'exécution dans `DESKTOP/app/main/session-manager.js`.
  - Garantir qu'un compte attend que le précédent ait fini son action (+ pause de jitter de 1.5s) avant d'émettre sa requête.

- [ ] **SEC-02 — Jauge de Clémence Turnstile en Direct**
  - Afficher un compte à rebours dynamique sur le badge `🛡️ 20m` dans la sidebar des comptes.
  - Alerter à 2 minutes de l'expiration pour proposer de re-valider le Turnstile sans interruption en plein jeu.

- [ ] **SEC-03 — Filtrage des Requêtes Télémétriques Indésirables**
  - Bloquer ou intercepter les appels suspects vers `/api/auth/log-security-event` lorsqu'ils sont générés par des erreurs de session banales pour éviter de faire grimper le score d'alerte.

---

### 🟢 Phase 3 : Transition vers le Client 100% Natif Aether (Zero WebContentsView)

- [ ] **NAT-01 — Pack Opener Studio Natif (Remplacement de `/pulls`)**
  - Abandonner l'incrustation de la page web officielle Next.js.
  - Utiliser notre carte 3D CSS Aether, le compteur packs temps réel via `/rest/v1/rpc/sync_profile_packs`, et le rendu immédiat des cartes tirées avec effet foil/scintillant.

- [ ] **NAT-02 — Collection Desk Natif (Remplacement de `/collection`)**
  - Grille virtuelle 60 FPS avec filtres instantanés par Rareté, Prix WB, Récents, Doublons et Dossiers hiérarchiques.
  - Intégration du **Mode Tinder** sans modale superposée : directement navigable via le clavier (Espace = Garder, Flèche Gauche = Vente, Flèche Droite = Dossier cible).

- [ ] **NAT-03 — Smart Trading Floor Natif (Remplacement de `/trades`)**
  - Vue split-screen propre intégrant les routines de Smart Trades 50/50, la gestion des cibles collectionneurs et l'historique des transactions.

- [ ] **NAT-04 — Market & Sniper Desk Natif (Remplacement de `/marketplace`)**
  - Carnet d'ordres en temps réel sans rechargement de page.
  - Suivi des surenchères subies (*Outbid Tracker*) avec notification sonore subtile.

---

## 3. PROPOSITIONS D'OPTIMISATIONS & NOUVELLES FONCTIONNALITÉS (ISSUES DU SCAN REA)

Suite à la dissection du code et des routes de Wiki-Masters, voici les fonctionnalités à haute valeur ajoutée proposées pour Aether :

### 🚀 1. Le "Cross-Alt Duplicates Balancer" (Équilibreur automatique multi-comptes)
* **Constat REA** : Le serveur autorise les échanges de 100 cartes à coût 0 WB via `/api/trades`.
* **Fonctionnalité** : Un bouton magique `⚖️ Équilibrer les Doublons`.
  - Aether analyse en local les inventaires des 5 comptes.
  - Il détecte les cartes en doublons sur le compte A qui manquent au compte B (et inversement).
  - Il génère automatiquement une offre d'échange équilibrée parfaite 50/50 prête à être signée en 1 clic.

### 💰 2. Le "Spread & Arbitrage Detector" sur le Marché
* **Constat REA** : `/api/marketplace?mine=1` renvoie les 50 dernières enchères avec leur `base_amount` et les détails de la carte.
* **Fonctionnalité** : 
  - Comparer en direct le prix de mise en vente avec notre base `wmPrices`.
  - Mettre en surbrillance fluo (vert néon) les cartes dont la mise de départ est inférieure de plus de **60%** à la valeur médiane vendue.
  - Bouton 1-clic `🎯 Sniper direct` au prix minimal.

### 📦 3. Le "Bulk Recycler 50 Cartes" (Générateur de Wikibidous)
* **Constat REA** : Endpoint officiel découvert `POST /api/user-cards/bulk-discard` avec `{ card_ids: [...] }`.
* **Fonctionnalité** : 
  - Sélectionner en masse toutes les cartes Communes/Peu Communes inutiles sans tag.
  - Défausse propre par lots de 50 en affichant le total de Wikibidous récupérés instantanément.

### 🗂️ 4. Dossiers Virtuels & Meta-Tags à Héritage Dynamique
* **Constat REA** : La table Supabase `/rest/v1/tags` est plate (pas de hiérarchie native).
* **Fonctionnalité Aether** : 
  - Gérer l'arborescence des dossiers virtuels dans Aether (`Comptes > Askaat > Marseille & PACA`).
  - Lorsque la carte est envoyée sur un alt, Aether applique le tag de redirection `📦 Pour <Compte>` tout en préservant le dossier virtuel localement.

### 🕵️ 5. Le "Whale & Collector Tracker" (Traqueur de Collectionneurs & Pseudos)
* **Constat REA** : La jointure Supabase `auctions?select=seller:seller_id(username),winner:winner_id(username)` révèle l'identité publique des acheteurs et vendeurs sur toutes les ventes résolues (`settled_sold`).
* **Fonctionnalité Aether** : 
  - Analyser qui achète régulièrement une thématique (ex: Rois de France, Sports, Artistes) et détecter les gros acheteurs (*whales*).
  - Cibler ces joueurs directement dans les échanges (`/api/trades`) pour leur vendre tes doublons au prix fort.

### ⏱️ 6. Le "Sniper T-5s" (Enchère Millimétrée à la Dernière Seconde)
* **Constat REA** : `POST /api/marketplace/[id]/bid` s'exécute en < 120 ms et ne requiert pas de Turnstile.
* **Fonctionnalité Aether** :
  - Programmer une mise automatique à $T - 4$ secondes de la fin d'une enchère sous-évaluée.
  - Remporte les cartes convoitées sans déclencher de guerre d'enchères préalable.

### 🛡️ 7. Le "Scam Trade Alert" (Détecteur d'Échanges Piégés)
* **Constat REA** : Dans `/api/trades`, des joueurs envoient des cartes communes avec un visuel prestigieux en échange de cartes UR/L très chères.
* **Fonctionnalité Aether** :
  - Compare la cote PostgREST des cartes reçues vs cartes cédées.
  - Alerte visuelle clignotante `🚨 ARNAQUE DÉTECTÉE : Perte nette de XXX WB`.

### 💎 8. L'Estimateur de Richesse Patrimoniale (Portfolio Multi-Comptes)
* **Constat REA** : La base locale `prices.json` contient 8 258 prix vérifiés par les transactions Supabase.
* **Fonctionnalité Aether** :
  - Somme instantanée de la valeur marchande de tous tes decks et collections sur les 5 comptes.
  - Affiche dans la Tour de Contrôle : `Trésorerie WB liquide + Valeur Cartes = Richesse Totale`.

---

## 4. MATRICE DE VALIDATION & TESTS DE RECETTE

| ID Test | Périmètre | Condition de Succès | Statut |
| :--- | :--- | :--- | :--- |
| **TEST-01** | Pré-validation Turnstile | Clic sur le bouton ambré ➔ modale s'ouvre ➔ jeton envoyé ➔ statut passe à `🛡️ 20m` | ✅ **Validé** |
| **TEST-02** | Rate-limit Pack Opener | Ouverture de 10 paquets avec espacement moyen de 2.4s ➔ Zéro 429 déclenché | ⏳ Prêt à tester |
| **TEST-03** | Valeur Moyenne Trade | Ouverture d'une offre reçue ➔ Calcul et affichage du delta WB instantané | 📝 Planifié (TD-01) |
| **TEST-04** | Filtre Sans Tag | Création d'échange ➔ Cocher "Sans tag" ➔ Seules les cartes sans étiquette s'affichent | 📝 Planifié (TD-02) |
| **TEST-05** | Vente Auto -70% | Lancement sur 5 cartes 💰 ➔ Vérification sur le marché du prix à -70% et durée 3h | 📝 Planifié (TD-03) |
