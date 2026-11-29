---
name: virtual-scrolling
description: "High-performance DOM virtualization patterns for displaying massive collections (10,000+ items) without memory leaks or UI frame drops."
---

# Virtual Scrolling & High-Performance DOM Skill

## 1. Principe de Virtualisation
- Ne monter dans le DOM que les éléments visibles dans le viewport (+ un buffer de 5 à 10 éléments au-dessus et en-dessous).
- Conteneur parent en `position: relative; overflow-y: auto;` avec une boîte fantôme calculant la hauteur totale réelle : `totalItems * itemHeight` (ou calcul de grille).

## 2. Optimisation des Images & Mémoire
- Utiliser `loading="lazy"` et `decoding="async"` pour les visuels de cartes.
- Vider les attributs `src` des cartes recyclées en dehors du viewport pour libérer la mémoire GPU du processus Chromium.
- Éviter les reflows massifs en manipulant les styles via `transform: translateY(...)` plutôt que `top: ...`.

## 3. Recherche & Filtrage Réactif
- Indexer les cartes en mémoire (ex: structure Map ou Set pour les tags, raretés, shiny).
- Débouncer les inputs de recherche texte (300ms) pour ne pas recalculer la grille à chaque frappe.
