---
name: resilient-fetch
description: "Patterns for rate-limiting, sequential queues, batch processing, exponential backoff, and anti-ban mechanisms for external APIs."
---

# Resilient Fetch & Concurrency Limits Skill

## 1. File d'Attente Séquentielle (Async Queue)
- Ne jamais envoyer 50 requêtes HTTP simultanées à un serveur de jeu.
- Utiliser un pattern de file d'attente (Promise Queue) limitant la concurrence à 1 ou 2 requêtes en parallèle :
  ```javascript
  class TaskQueue {
    constructor(concurrency = 1, delayBetweenTasksMs = 300) { ... }
  }
  ```

## 2. Délais & Jitter Anti-Détection
- Ajouter un délai aléatoire (*jitter*) entre les requêtes répétitives (ex: ouverture de paquets ou recyclage) :
  ```javascript
  const jitter = Math.floor(Math.random() * 200) + 150; // 150ms à 350ms
  await new Promise(r => setTimeout(r, baseDelay + jitter));
  ```

## 3. Gestion des Erreurs 429 & Backoff Exponentiel
- Sur statut `429 Too Many Requests` :
  - Lire l'en-tête `Retry-After` s'il est présent.
  - Sinon, appliquer un backoff exponentiel : `delay = Math.min(maxDelay, baseDelay * Math.pow(2, attempt))`.
  - Suspendre la file d'attente complète pour éviter d'aggraver le blocage IP ou de compte.

## 4. Gestion des Challenges Anti-Bot (Cloudflare Turnstile)
- Si l'API retourne `{ human_verification_required: true }` ou statut 403 :
  - Interrompre immédiatement la file d'attente automatique.
  - Notifier l'utilisateur dans l'interface pour validation manuelle du captcha.
  - Reprendre la file uniquement après validation du token.
