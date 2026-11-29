---
name: gesture-swipe-physics
description: "Interactive card swiping mechanics (Tinder-style deck physics), gesture-driven card sorting (keep/discard/tag), smooth spring velocity, and tactile pack reveal animations."
---

# Gesture Swipe Physics Skill

## 1. Détection de Gestes Tactiles & Souris
- Écouteurs `pointerdown`, `pointermove`, `pointerup` avec capture de pointeur (`setPointerCapture`).
- Calcul du déplacement relatif : `dx = currentX - startX`, `dy = currentY - startY`.
- Angle de rotation dynamique indexé sur le déplacement horizontal :
  ```css
  transform: translate3d(${dx}px, ${dy}px, 0) rotate(${dx * 0.08}deg);
  ```

## 2. Seuils d'Action & Feedback Visuel
- Définir un seuil de déclenchement (ex: `|dx| > cardWidth * 0.35` ou vélocité `vx > 0.5px/ms`).
- Overlay dynamique :
  - **Swipe Droite (Garder / Favori)** : Badge vert émeraude qui apparaît en fondu (`opacity = Math.min(1, dx / 150)`).
  - **Swipe Gauche (Recycler en WB / Défausse)** : Badge rouge/ambre qui apparaît en fondu.

## 3. Physique de Sortie & Ressort (Spring Return)
- Si le seuil n'est pas atteint : animation CSS de retour élastique vers le centre (`transform: translate3d(0, 0, 0) rotate(0)` avec courbe `cubic-bezier(0.175, 0.885, 0.32, 1.275)`).
- Si le seuil est dépassé : projection de la carte hors de l'écran avec fondu rapide, et promotion immédiate de la carte suivante dans la pile.
