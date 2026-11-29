---
name: supabase
description: "Best practices for Supabase, PostgREST API querying, auth token extraction from SSR cookies, and bulk data operations."
---

# Supabase & PostgREST Skill

## 1. Requêtes PostgREST & Jointures
- **Sélection relationnelle imbriquée** :
  `GET /rest/v1/user_cards?select=id,card_id,is_shiny,created_at,card:card_id(*),user_card_tags(tag_id)`
- **Filtrage précis** :
  `&user_id=eq.<UUID>&order=created_at.desc`
- **Pagination haute performance** :
  Utiliser les headers `Range: 0-999` ou `limit=1000&offset=X` avec `Prefer: count=exact`.

## 2. Authentification SSR & Extraction de Tokens
- Supabase SSR découpe le token d'authentification dans plusieurs cookies : `sb-<project-id>-auth-token.0`, `.1`, etc.
- Réassemblage : concaténer les morceaux dans l'ordre, décoder le JSON Base64 pour obtenir `access_token` (JWT) et `refresh_token`.
- Headers systématiques :
  ```http
  apikey: <SUPABASE_ANON_KEY>
  Authorization: Bearer <ACCESS_TOKEN>
  ```

## 3. Opérations par Lot (Batching)
- Inserts par lot (ex: `user_card_tags`) : découper en chunks de 100 enregistrements max par payload.
- Éviter les payloads volumineux uniques pouvant déclencher un timeout réseau ou une erreur 413.
