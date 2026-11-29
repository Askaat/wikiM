---
name: discord-webhook-notifier
description: "Patterns for sending real-time desktop and Discord webhook alerts for game events (rare drops, shiny cards, incoming trade offers, daily pack resets)."
---

# Discord Webhook & Real-time Alerts Skill

## 1. Webhook Discord Rich Embeds
- Formater des cartes d'alertes visuelles attractives vers Discord :
  ```javascript
  const embed = {
    title: "✨ Carte Shiny Obtenue !",
    description: `**${card.name}** (#${card.number})`,
    color: 0xFEE75C, // Or / Shiny
    thumbnail: { url: card.image_url },
    fields: [
      { name: "Compte", value: accountName, inline: true },
      { name: "Rareté", value: card.rarity, inline: true }
    ],
    timestamp: new Date().toISOString()
  };
  ```

## 2. Types d'Alertes Clés
- **Drop Légendaire / Shiny** : Alerte immédiate après ouverture d'un booster.
- **Offre d'Échange Reçue** : Notification avec résumé des cartes impliquées.
- **Réinitialisation des Paquets Quotidiens** : Rappel quand `packs_remaining` est réapprovisionné.
- **Alerte Anti-Bot** : Ping prioritaire quand une intervention humaine Turnstile est requise.
