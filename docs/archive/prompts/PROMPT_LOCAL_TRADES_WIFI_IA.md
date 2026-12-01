> [!NOTE]
> **ARCHIVÉ (Référence historique)** — Prompt de spécification initial du Hub Wi-Fi. L'implémentation active se trouve dans `Aether/src/services/lan-server.js`, `Aether/src/services/alt-cascade.js` et `Aether/src/ui/lan-web/index.html`.

# FICHE TECHNIQUE & PROMPT MAÎTRE : HUB DE TRADE LOCAL WI-FI (BOURSE CAFÉ & MULTI-COMPTES)

> **RÔLE DU MODÈLE EXTERNE (GEMINI / ARGON)** : 
> Tu agis comme Architecte Full-Stack & Concepteur Logiciel Senior. Ta mission est de produire l'implémentation complète, modulaire et prête à l'emploi des modules du **Local Trade Hub**.
> Ensuite, l'agent IDE **Antigravity** (équipé des plugins Supabase, Postman, REA et Chrome DevTools) prendra le relais pour l'intégration, les tests en direct et les derniers ajustements dans le repository.

---

## 1. CARTOGRAPHIE TECHNIQUE DES REQUÊTES & ENDPOINTS

### A. Supabase PostgREST (Mode Public - Zéro Connexion Partenaire)
- **Supabase Host** : `https://cyrxjeppjqsxxjayfrur.supabase.co`
- **Anon Public API Key** : `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cnhqZXBwanFzeHhqYXlmcnVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4ODAzMzksImV4cCI6MjA4OTQ1NjMzOX0.BZluyXygNxuQGDPxFX1zG5i-cqp10CVK-8GGtuak4Rg`
- **Headers Standards** :
  ```http
  apikey: <ANON_KEY>
  Authorization: Bearer <HOTE_TOKEN_OU_ANON>
  Content-Profile: public
  Accept: application/json
  ```

#### 1. Résolution Pseudo ➔ Identifiant Utilisateur (`user_id`)
```http
GET https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/profiles?username=ilike.<PSEUDO>&select=id,username,avatar_url
```
*Réponse attendue* : `[{ "id": "uuid-collègue", "username": "PseudoAmi", "avatar_url": "..." }]`

#### 2. Récupération des Tags créés par le Joueur
```http
GET https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/tags?user_id=eq.<FRIEND_USER_ID>&select=id,name,color&order=name.asc
```
*Réponse attendue* : `[{ "id": "tag-uuid-1", "name": "trade", "color": "#6366f1" }, ...]`

#### 3. Récupération Paginée des Cartes Publiques du Joueur
```http
GET https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/user_cards?user_id=eq.<FRIEND_USER_ID>&select=id,card_id,is_favorite,tags,card:card_id(id,title,description,category,rarity,attack,defense,image_url)&order=obtained_at.desc,id.desc&limit=1000&offset=0
```
*Filtrage applicatif* : Si le collègue a sélectionné son tag `trade`, on filtre les `user_cards` dont le champ `tags` (ou jointure `user_card_tags`) contient l'ID du tag `trade`.

---

### B. WikiMasters Game API (Officielle)

#### 1. Création d'Offre d'Échange
```http
POST https://www.wiki-masters.com/api/trades
Content-Type: application/json
Credentials: include
```
*Payload JSON* :
```json
{
  "recipient_id": "<FRIEND_USER_ID>",
  "items": [
    { "user_card_id": "<USER_CARD_ID_HOTE>", "card_id": "<CARD_ID_1>", "offered_by": "<USER_ID_HOTE>" },
    { "user_card_id": "<USER_CARD_ID_AMI>", "card_id": "<CARD_ID_2>", "offered_by": "<FRIEND_USER_ID>" }
  ],
  "initiator_wikibidous": 0,
  "recipient_wikibidous": 15
}
```

---

### C. Structure de Données Locale & Rétrocompatibilité `wikiM.user.js`

Dans l'ancienne version monolithique (`wikiM.user.js`), les données de prix sont stockées dans le `localStorage` :
- Clé `wmPriceData` : Objet JSON associant titre de carte et cotes par rareté :
  ```json
  {
    "Latios": { "C": 5, "PC": 15, "R": 40, "SR": 120, "UR": 450, "L": 2200 },
    "Dracaufeu": { "UR": 850, "L": 5000 }
  }
  ```
- Clé `wmPrices` : Cache en mémoire de l'application hôte.
- Dans les modales de trade du script monolithique, la valeur est affichée via l'élément `#wm-incoming-trade-helper` avec calcul `diff = themStats.total - meStats.total`.

---

## 2. SPÉCIFICATIONS DU SERVEUR WI-FI LOCAL & BOURSE CAFÉ

### A. Découverte Réseau & Accès Sans Fil
- Serveur Node.js (intégré dans l'app Electron / Desktop) écoutant sur le port `4242` (`0.0.0.0:4242`).
- Détecte l'IP LAN active via `os.networkInterfaces()` (ignorer interfaces virtuelles VMware/Docker).
- Génération d'un **QR Code** (format SVG ou DataURL) affiché dans la fenêtre de l'hôte.
- Les collègues scannent le QR Code ou accèdent à `http://192.168.X.Y:4242` depuis leur smartphone connecté au même Wi-Fi.

### B. Interface Mobile pour les Collègues (`lan-web`)
- Page unique (SPA Vanilla HTML/CSS/JS) légère, responsive et fluide.
- **Workflow Collègue** :
  1. Il tape son pseudo (ex: `Alexandre`).
  2. Le serveur interroge Supabase, récupère ses tags (ex: `trade`, `doublons`) et le nombre de cartes.
  3. Le collègue choisit quel tag il propose à l'échange.
  4. L'interface affiche d'un côté **les cartes disponibles de l'Hôte**, et de l'autre **ses cartes taguées**.
  5. Il sélectionne les cartes voulues et les cartes offertes.
  6. **Calculateur de cote instantané** : L'écran indique en temps réel la valeur en Wikibidous de chaque côté et le solde d'équilibrage.
  7. Bouton *"Soumettre cette offre à l'hôte"*.

### C. Mode "Bourse d'Échange Café / Bureau" (Multi-Amis)
- Plusieurs collègues peuvent se connecter simultanément à la session locale.
- Le serveur maintient la liste des participants actifs et leurs cartes proposées.
- **Matrice de correspondance** : Affiche les opportunités de troc croisées (ex: *Lucas cherche une carte que David possède sous son tag trade*).

---

## 3. MOTEUR MULTI-COMPTES & RELAIS DE TRADE FURTIF (ALTS)

1. **Agrégation de l'Inventaire de l'Hôte** :
   - L'Hôte configure son compte principal + ses comptes secondaires (Alts) dans `stState.accounts`.
   - L'inventaire affiché aux collègues est **unifié** (l'ami voit tout ce que l'hôte peut fournir).
2. **Détection de carte sur un Alt** :
   - Si un collègue sélectionne une carte `C_Alt` située sur l'Alt #1 :
     - Le système génère automatiquement un **Échange Interne Préalable (Alt #1 ➔ Compte Principal)**.
     - **Sécurité Anti-Ban / Détection de Don Suspect** :
       * Un transfert asymétrique (carte rare contre 0 WB) déclenche des alertes de modération.
       * L'algorithme sélectionne automatiquement sur le Compte Principal une carte en doublon ayant une **rareté identique** et/ou une **cote équivalente (±15%)** pour l'envoyer à l'Alt en contrepartie.
     - L'échange interne est exécuté (ou préparé en 1-clic pour l'hôte).
     - Une fois la carte rapatriée, l'échange officiel final vers le collègue est validé.

---

## 4. CODE MODULES ATTENDUS DU MODÈLE EXTERNE

Le modèle doit produire le code complet, modulaire et documenté pour :

1. `src/services/lan-server.js` :
   - Initialisation du micro-serveur Express/HTTP natif.
   - Détection IP locale et générateur de QR Code.
   - API locale : `/api/lan/status`, `/api/lan/profile/:username`, `/api/lan/calculate`, `/api/lan/propose-trade`, `/api/lan/cafe-session`.

2. `src/services/alt-cascade-manager.js` :
   - Recherche unifiée multi-comptes (`findCardAcrossAllAccounts`).
   - Algorithme de sélection de carte de contrepartie crédible (`selectBelievableCounterpartCard`).
   - Générateur de séquence de trade (Étape 1 : Relais Alt ➔ Hôte, Étape 2 : Hôte ➔ Collègue).

3. `src/ui/lan-web/index.html` (avec CSS et JS intégrés ou séparés) :
   - Interface mobile ultra-propre, mode sombre style WikiM / BetterDiscord.
   - Sélecteur de pseudo, chargement automatique des tags Supabase, panier bilatéral avec compteur de Wikibidous en direct.
