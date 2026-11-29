---
name: clean-code
description: "Principles and patterns for refactoring large monolithic files into clean, decoupled, single-responsibility modules."
---

# Clean Code & Refactoring Skill

## 1. Découpage Modulaire (Single Responsibility)
- Séparer strictement :
  - **Couche Réseau / API** (`api/client.js`, `api/supabase.js`)
  - **Couche État / Modèle** (`store/accounts.js`, `store/inventory.js`)
  - **Couche Interface / UI** (`ui/components/`, `ui/virtual-grid.js`)
  - **Couche Queue & Concurrence** (`services/task-queue.js`)

## 2. Nommage & Fonctions Courtes
- Nommage explicite des variables et fonctions révélant l'intention (`fetchInventoryPage` plutôt que `getData`).
- Fonctions courtes limitant les effets de bord inattendus.
- Gestion explicite des erreurs (try/catch avec types d'erreurs clairs).
