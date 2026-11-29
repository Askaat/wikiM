---
name: market-sniper-engine
description: "High-frequency market monitoring, sub-second deal arbitrage, real-time polling/websocket integration, and instant purchase execution for card marketplaces."
---

# Market Sniper Engine Skill

## 1. Monitoring Temps Réel du Marché
- Surveillance par polling adaptatif (intervalle court 1.5s - 3s avec jitter aléatoire pour éviter le blocage IP).
- Détection des nouvelles annonces déposées sur le marché public (`/api/market/listings` ou table Supabase `market_listings`).

## 2. Détection d'Arbitrage Instantanée
- Comparer le prix demandé avec la cote de référence calculée par le store :
  ```javascript
  const fairPrice = priceStore.getMedianPrice(cardId, isShiny);
  const discountPercent = ((fairPrice - listingPrice) / fairPrice) * 100;
  if (discountPercent >= thresholdDiscount && balance >= listingPrice) {
    executeInstantSnipe(listingId);
  }
  ```

## 3. Exécution Haute Priorité (Sub-Second Buy)
- Court-circuiter la file d'attente normale pour faire passer la requête d'achat en priorité zéro (`priorityQueue.unshift(...)`).
- Notifier immédiatement le Floating HUD et envoyer un son de succès (ou webhook Discord).
