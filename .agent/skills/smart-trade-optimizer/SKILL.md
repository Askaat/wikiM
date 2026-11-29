---
name: smart-trade-optimizer
description: "Algorithm patterns for optimizing card trades, detecting bilateral missing cards between players, calculating Wikibidous equivalence, and generating win-win trade proposals."
---

# Smart Trade Optimizer Skill

## 1. Algorithme de Détection Bilatérale (Win-Win)
- Comparer l'inventaire du compte local (A) avec celui d'un ami (B) :
  - **Cartes offertes par A** : `copies(A) >= 2` ET `copies(B) == 0` (doublons chez A que B ne possède pas).
  - **Cartes demandées à B** : `copies(B) >= 2` ET `copies(A) == 0` (doublons chez B que A ne possède pas).
- Équilibrage par niveau de rareté (Commune contre Commune, Rare contre Rare, Shiny contre Shiny).

## 2. Calcul d'Équivalence & Wikibidous
- Si les raretés diffèrent, calculer le delta de valeur en Wikibidous :
  ```javascript
  const balance = calculateWikibidousBalance(offeredCards, requestedCards);
  // injecter balance dans initiator_wikibidous ou recipient_wikibidous
  ```

## 3. Formatage de Payload pour `/api/trades`
- Générer automatiquement le payload compatible :
  ```json
  {
    "recipient_id": "<ami_id>",
    "items": [...],
    "initiator_wikibidous": 0,
    "recipient_wikibidous": 0
  }
  ```
