---
name: electron-development
description: "Guidelines and architecture patterns for building secure, robust Electron desktop applications. Covers multi-process architecture (main/renderer), secure IPC via contextBridge, session partitions, memory management, and window lifecycle."
---

# Electron Development Skill

## 1. Multi-Process Architecture & IPC Sécurisé
- **Context Isolation & Sandbox** : Toujours activer `contextIsolation: true` et `nodeIntegration: false` dans `webPreferences`.
- **Preload Script** : Utiliser `contextBridge.exposeInMainWorld('api', { ... })` pour n'exposer que les méthodes strictement nécessaires.
- **IPC Handlers** : Utiliser `ipcMain.handle` et `ipcRenderer.invoke` (patterns asynchrones Request-Response avec Promise) plutôt que `send/on` asynchrone non typé.

## 2. Gestion Multi-Comptes & Partitions de Session
- Pour isoler plusieurs sessions ou comptes sans collision de cookies :
  ```javascript
  const partition = `persist:account_${accountId}`;
  const customSession = session.fromPartition(partition);
  ```
- Gestion propre du cycle de vie des cookies Supabase et de l'extraction des JWT.

## 3. Performance & Fuites Mémoire
- Détruire proprement les écouteurs IPC lors de la fermeture d'une fenêtre (`win.on('closed', ...)`).
- Ne jamais stocker de références directes d'objets DOM ou de fenêtres dans le processus principal sans nettoyage.
