> [!NOTE]
> **ARCHIVÉ (Référence historique)** — Prompt de conception initial (architecture v1 `DESKTOP/`). Le code actif vit exclusivement dans `Aether/src/`.

# PROMPT MAÎTRE : RECONSTRUCTION NATIVE "BETTERDISCORD" DE WIKIMASTERS (DISSECTION REA)

> **OBJECTIF ABSOLU** : Abandonner totalement l'incrustation de l'application web officielle (finie la WebView Next.js "app dans une app" avec sa double navbar noire et son CSS propriétaire impossible à customiser). 
> Nous reconstruisons un **client desktop natif 100% sur-mesure** en Electron / HTML / CSS / Vanilla JS qui communique directement avec les endpoints d'API et Supabase de Wiki-Masters via les sessions Chromium de nos comptes.

---

## 1. CARTOGRAPHIE & DISSECTION REA DES ENDPOINTS OFFICIELS

### A. Authentification & Sessions Multi-Comptes
- **Moteur** : Chaque compte réside dans une partition isolée `persist:account_<id>`.
- **Extraction des Cookies** : Supabase SSR stocke la session découpée dans les cookies :
  - `sb-cyrxjeppjqsxxjayfrur-auth-token.0`, `.1`, etc.
  - Réassemblage Base64 -> extraction du `access_token` (JWT), `refresh_token`, et `userId`.
- **Clé API Anon Supabase** : `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg`
- **Supabase Game URL** : `https://cyrxjeppjqsxxjayfrur.supabase.co`

---

### B. Module 1 : Tirages & Paquets (Pulls)
1. **Compteur & Sync des Paquets** :
   - `POST https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/rpc/sync_profile_packs`
   - Payload : `{ user_id: "<UUID>" }`
   - Headers : `apikey`, `Authorization: Bearer <JWT>`
   - Réponse : `{ packs_remaining: N, wikibidous_balance: N }`
2. **Ouverture de Paquet** :
   - `POST https://www.wiki-masters.com/api/packs/open`
   - Credentials : `include` (via session Chromium du compte)
   - Headers : `accept: */*`
   - Réponse 200 : `{ cards: [...], owned_copies: [...], packs_remaining: N }`
   - Réponse Anti-Bot 403/200 : `{ human_verification_required: true }`
3. **Résolution Anti-Bot Cloudflare Turnstile** :
   - `POST https://www.wiki-masters.com/api/human-check`
   - Payload : `{ token: "<turnstile_token>" }`

---

### C. Module 2 : Collection & Inventaire
1. **Lecture de l'inventaire** :
   - `GET https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/user_cards?select=id,card_id,is_shiny,created_at,card:card_id(*),user_card_tags(tag_id)&user_id=eq.<userId>&limit=1000&offset=X`
2. **Tags de l'utilisateur** :
   - `GET /rest/v1/tags?select=id,name,color,user_id&user_id=eq.<userId>&order=name.asc`
   - `POST /rest/v1/tags` : création de tag `{ name, color, user_id }`
3. **Application de Tags par Lot** :
   - `POST /rest/v1/user_card_tags` (lots de 100 max)
   - Payload : `[{ user_card_id, tag_id }]`
4. **Recyclage / Défausse Express de Cartes (Wikibidous)** :
   - `POST https://www.wiki-masters.com/api/user-cards/bulk-discard`
   - Payload : `{ card_ids: ["<user_card_id>", ...] }` (lots de 50)

---

### D. Module 3 : Échanges Intelligents (Smart Trades)
1. **Liste des Amis** :
   - `GET https://www.wiki-masters.com/api/friends`
2. **Consultation des Collections Partenaires** :
   - `GET https://www.wiki-masters.com/api/profile/[username]/collection/stats?sort=rarity`
   - Si les deux comptes sont sur le Cockpit : **Fast-Path Local (0 requête HTTP)** via cache disque !
3. **Création d'Offre d'Échange** :
   - `POST https://www.wiki-masters.com/api/trades`
   - Payload :
     ```json
     {
       "recipient_id": "<userId_ami>",
       "items": [
         { "user_card_id": "<uuid>", "card_id": "<uuid>", "offered_by": "<mon_userId>" },
         { "user_card_id": "<uuid>", "card_id": "<uuid>", "offered_by": "<userId_ami>" }
       ],
       "initiator_wikibidous": 0,
       "recipient_wikibidous": 0
     }
     ```
   - Règle de split : maximum 100 cartes au total par échange.

---

### E. Module 4 : Marché, Enchères & Vente Auto
1. **Exploration du Marché & Suivi Personnel** :
   - `GET https://www.wiki-masters.com/api/marketplace?page=1&limit=50&sort=recent&mine=1`
   - Renvoie à la fois `auctions` (marché public) ET `bidding`, `selling`, `won`, `history` (statuts personnels) !
2. **Historique des Ventes & Prix Moyen** :
   - `GET https://www.wiki-masters.com/api/marketplace/cards/[card_id]/sales?scope=summary`
   - Réponse : tableau des dernières transactions permettant de calculer `avgPrice`.
3. **Placer une Enchère (Sniper Desk)** :
   - `POST https://www.wiki-masters.com/api/marketplace/[auction_id]/bid`
   - Payload : `{ amount: <nouveau_montant> }`
4. **Vente Automatique à -70% / 3h (Déstockage express)** :
   - Calcul : `base_amount = Math.max(1, Math.round(avgPrice * 0.30))`
   - Création de la vente via `/api/marketplace` avec durée 3h.

---

## 2. NOUVELLE ARCHITECTURE DU CLIENT NATIF (100% CUSTOM)

Au lieu de charger `https://www.wiki-masters.com` dans une WebView centrale :
1. **La Coquille BetterDiscord** pilote l'application entière (`DESKTOP/app/renderer/index.html` & `renderer.js`).
2. **Panneaux Persistants Natifs** (chacun rendu par notre moteur sans DOM externe) :
   - `#pane-game` : **Pack Opener Studio** (Animation custom 3D de paquet, compteur packs en temps réel, tirage séquentiel multi-comptes, modal Turnstile autonome ultra-légère).
   - `#pane-collection` : **Collection Studio** (Grille 60 FPS, arborescence dossiers & tags, tri rareté/prix, mode Tinder).
   - `#pane-trades` : **Smart Trades Desk** (Split-view Don / Réception, règle des 50/50, fast-path local, découpage auto 100 cartes).
   - `#pane-marketplace` : **Marketplace & Sniper Hub** (Flux en direct, suivi outbid temps réel, bouton "Vente Auto -70%").
   - `#pane-triage` : **Triage Studio** (Gestionnaire de tags hiérarchiques, règles d'autotag et routing de collection).
   - `#pane-settings` : **Thèmes & Options** (Moteur de thèmes CSS Discord, personnalisation des raccourcis et seuils anti-ban).

---

## 3. FICHIERS DU PROJET À TRANSMETTRE / EXPLOITER

Si vous travaillez avec un autre modèle d'IA ou une autre fenêtre :
1. **Ce prompt même** : `PROMPT_BETTERDISCORD_WIKIMASTERS.md`.
2. **Fichiers sources coeur contenant toutes les fonctions testées** :
   - `DESKTOP/src/network.js` : Capture des JWT et cookies Supabase.
   - `DESKTOP/src/bulk_opener.js` : Boucle d'ouverture séquentielle et Turnstile.
   - `DESKTOP/src/trades.js` : Algorithme Smart Trades et génération des items.
   - `DESKTOP/src/market_hub.js` : Appels `/api/marketplace` et calculs de prix.
   - `DESKTOP/app/main/session-manager.js` : Gestion des sessions Chromium et des cookies découpés.
   - `DESKTOP/app/main/triage-ipc.js` : Requêtes Supabase directes (`supabaseGameRequest`).
   - `DESKTOP/app/renderer/index.html` & `renderer.js` : Structure BetterDiscord et gestionnaire d'onglets.
