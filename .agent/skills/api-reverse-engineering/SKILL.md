---
name: api-reverse-engineering
description: "Techniques and patterns for reverse-engineering Next.js web application endpoints, analyzing minified chunks, inspecting network headers, and handling Cloudflare Turnstile bot checks."
---

# API Reverse Engineering & Network Inspection Skill

## 1. Cartographie des Endpoints Next.js
- Localiser les routes d'API internes dans les bundles JavaScript :
  - Détection des signatures `/api/...` dans les chunks compilés (`_next/static/chunks/...`).
  - Identification des méthodes (`GET`, `POST`), des headers requis (`accept`, `content-type`, `authorization`, `cookies`).
- Maintien du schéma des réponses JSON et gestion des variations de structure.

## 2. Détection et Gestion Anti-Bot (Cloudflare Turnstile)
- Analyser les réponses 403 Forbidden ou les payloads contenant `{ human_verification_required: true }`.
- Endpoint de résolution : `POST /api/human-check` avec payload `{ token: "<turnstile_token>" }`.
- Enregistrement du token de validation dans la session Chromium pour débloquer les appels ultérieurs.
