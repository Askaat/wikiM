// ============================================================================
// Aether Preload : Strict ContextBridge (Zero Global Pollution)
// Fichier : src/main/preload.js
// ============================================================================

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wikimBridge', Object.freeze({
    invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
    on: (channel, listener) => {
        const wrapped = (_event, data) => listener(data);
        ipcRenderer.on(channel, wrapped);
        return () => ipcRenderer.removeListener(channel, wrapped);
    }
}));

contextBridge.exposeInMainWorld('aetherBridge', Object.freeze({
    invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
    on: (channel, listener) => {
        const wrapped = (_event, data) => listener(data);
        ipcRenderer.on(channel, wrapped);
        return () => ipcRenderer.removeListener(channel, wrapped);
    }
}));