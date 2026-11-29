---
name: gacha-analytics-stats
description: "Statistical analysis, drop rate tracking, pity system estimation, and collection completion projections for card opening games."
---

# Gacha Analytics & Probabilities Skill

## 1. Suivi des Statistiques Réelles de Tirage
- Enregistrer chaque carte tirée avec son timestamp, compte, rareté et statut shiny.
- Calculer le taux de drop empirique vs le taux théorique :
  - Fréquence des cartes Shiny (ex: 1 sur N).
  - Taux par rareté (Commune, Peu Commune, Rare, Épique, Légendaire).

## 2. Indicateurs de Rentabilité (Wikibidous)
- Rendement moyen par booster ouvert (valeur de défausse en Wikibidous des doublons).
- Projection du nombre de paquets restants nécessaires pour compléter 100% de la collection actuelle.
