/**
 * app/main/local-db.js
 * Persistance native sur le disque dur du PC (via Node.js fs dans app.getPath('userData')).
 * Mutualise les collections de tous les comptes connectés et le cache des prix WB.
 */
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const { SqliteOfflineStore } = require('./sqlite-store');

const PALETTE_COLORS = ['#6366f1', '#38bdf8', '#10b981', '#f59e0b', '#ec4899', '#a855f7', '#ef4444'];

class LocalDiskDatabase {
    constructor() {
        this.baseDir = path.join(app.getPath('userData'), 'storage');
        this.collectionsDir = path.join(this.baseDir, 'collections');
        this.accountsFile = path.join(this.baseDir, 'accounts.json');
        this.pricesFile = path.join(this.baseDir, 'prices.json');
        this.bulkSessionsFile = path.join(this.baseDir, 'saved_bulk_sessions.json');

        this.bulkSessions = [];

        this.accounts = [];
        this.prices = {};
        this.collectionsCache = new Map();
        this.sqliteStore = new SqliteOfflineStore({ dbPath: path.join(this.baseDir, 'wikim_offline.sqlite') }); // usernameLower -> Array<cardObj>

        this._savePricesTimer = null;
        this._ensureDirectories();
        this._loadInitialData();
    }

    _ensureDirectories() {
        if (!fs.existsSync(this.baseDir)) fs.mkdirSync(this.baseDir, { recursive: true });
        if (!fs.existsSync(this.collectionsDir)) fs.mkdirSync(this.collectionsDir, { recursive: true });
    }

    _atomicWriteJson(filePath, data) {
        try {
            const tmpPath = `${filePath}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
            fs.renameSync(tmpPath, filePath);
        } catch (err) {
            console.error(`[LocalDB] Erreur d'écriture disque sur ${filePath}:`, err);
        }
    }

    _loadInitialData() {
        // 1. Chargement des comptes enregistrés sur ce PC
        if (fs.existsSync(this.accountsFile)) {
            try {
                const raw = JSON.parse(fs.readFileSync(this.accountsFile, 'utf8'));
                if (Array.isArray(raw)) this.accounts = raw;
            } catch (e) {
                console.warn('[LocalDB] Lecture accounts.json échouée:', e);
            }
        }

        // 2. Chargement du cache de prix global
        if (fs.existsSync(this.pricesFile)) {
            try {
                this.prices = JSON.parse(fs.readFileSync(this.pricesFile, 'utf8')) || {};
            } catch (e) {
                this.prices = {};
            }
        }

        // 2.5 Chargement des sessions de tirage bulk sur le disque dur du PC
        if (fs.existsSync(this.bulkSessionsFile)) {
            try {
                const raw = JSON.parse(fs.readFileSync(this.bulkSessionsFile, 'utf8'));
                if (Array.isArray(raw)) this.bulkSessions = raw;
            } catch (e) {
                console.warn('[LocalDB] Lecture saved_bulk_sessions.json échouée:', e);
                this.bulkSessions = [];
            }
        }

        // 3. Chargement des collections sauvegardées par pseudo
        try {
            const files = fs.readdirSync(this.collectionsDir).filter(f => f.endsWith('.json'));
            for (const file of files) {
                const fullPath = path.join(this.collectionsDir, file);
                const payload = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
                if (payload && payload.username && Array.isArray(payload.cards)) {
                    this.collectionsCache.set(payload.username.toLowerCase(), payload);
                    if (this.sqliteStore) this.sqliteStore.ingestAccountInventory(payload.username, payload.cards, true);
                }
            }
        } catch (e) {}
    }

    // --- GESTION DES COMPTES ---
    getAccounts() {
        return this.accounts;
    }

    addAccount(labelInput = '', roleInput = 'Compte') {
        const cleanLabel = String(labelInput || '').trim() || `Nouveau Compte #${this.accounts.length + 1}`;
        // Identifiant technique immuable pour la partition Chromium (ne change pas même si le pseudo évolue)
        const id = 'acc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        const color = PALETTE_COLORS[this.accounts.length % PALETTE_COLORS.length];

        const newAcc = {
            id,
            label: cleanLabel,
            username: null, // Sera rempli automatiquement dès la connexion sur Wiki-Masters
            userId: null,
            role: roleInput || (this.accounts.length === 0 ? 'Principal' : 'Secondaire'),
            color,
            createdAt: Date.now()
        };

        this.accounts.push(newAcc);
        this.saveAccounts();
        return newAcc;
    }

    updateAccountMetadata(accountId, partial) {
        const acc = this.accounts.find(a => a.id === accountId);
        if (!acc) return null;
        let changed = false;

        if (partial.username && acc.username !== partial.username) {
            acc.username = partial.username;
            // Si le label était générique ("Nouveau Compte..."), on adopte automatiquement le vrai pseudo !
            if (acc.label.startsWith('Nouveau Compte') || acc.label.toLowerCase() === partial.username.toLowerCase()) {
                acc.label = partial.username;
            }
            changed = true;
        }
        if (partial.userId && acc.userId !== partial.userId) {
            acc.userId = partial.userId;
            changed = true;
        }
        if (partial.label && acc.label !== partial.label) {
            acc.label = partial.label;
            changed = true;
        }

        if (changed) this.saveAccounts();
        return acc;
    }

    removeAccount(accountId) {
        this.accounts = this.accounts.filter(a => a.id !== accountId);
        this.saveAccounts();
    }

    saveAccounts() {
        this._atomicWriteJson(this.accountsFile, this.accounts);
    }

    // --- GESTION DES PRIX PARTAGÉS ---
    getPrices() {
        return this.prices;
    }

    upsertPrice(title, summary, uuid) {
        if (title) this.prices[title] = summary;
        if (uuid) this.prices[uuid] = summary;

        // Debounce de 2 secondes pour ne pas saturer le SSD lors d'un scan massif
        clearTimeout(this._savePricesTimer);
        this._savePricesTimer = setTimeout(() => {
            this._atomicWriteJson(this.pricesFile, this.prices);
        }, 2000);
    }

    // --- GESTION DES COLLECTIONS LOCALES MULTI-COMPTES ---
    saveAccountCollection(username, userId, cardsArray, replace = false) {
        if (!username || !Array.isArray(cardsArray) || cardsArray.length === 0) return null;
        const cleanUser = String(username).trim();
        const key = cleanUser.toLowerCase();

        // Fusion ou remplacement complet avec la vérité terrain Supabase
        const existingRecord = this.collectionsCache.get(key) || { username: cleanUser, userId, cards: [] };
        const cardMap = new Map();

        if (!replace && Array.isArray(existingRecord.cards)) {
            for (const c of existingRecord.cards) {
                const uid = c.userCardId || c.id;
                if (uid) cardMap.set(String(uid), c);
            }
        }

        for (const raw of cardsArray) {
            const uCardId = String(raw.id || raw.userCardId || raw.user_card_id || '');
            const cardInner = raw.card || raw;
            const cId = String(raw.card_id || cardInner.id || uCardId);
            if (!uCardId) continue;

            cardMap.set(uCardId, {
                uid: `${cleanUser}_${uCardId}`,
                id: uCardId,
                userCardId: uCardId,
                card_id: cId,
                account_username: cleanUser,
                user_id: userId || raw.user_id || '',
                title: cardInner.wikipedia_title || cardInner.title || raw.title || '',
                rarity: (cardInner.rarity || raw.rarity || 'C').toUpperCase(),
                category: cardInner.category || raw.category || '',
                atk: cardInner.atk ?? raw.atk ?? null,
                def: cardInner.def ?? raw.def ?? null,
                is_shiny: Boolean(raw.is_shiny || cardInner.is_shiny),
                count: Number(raw.count || 1),
                tags: Array.isArray(raw.tags) ? raw.tags : [],
                updatedAt: Date.now()
            });
        }

        const mergedList = Array.from(cardMap.values());
        const payload = {
            username: cleanUser,
            userId: userId || existingRecord.userId,
            updatedAt: Date.now(),
            cards: mergedList
        };

        this.collectionsCache.set(key, payload);
        if (this.sqliteStore) this.sqliteStore.ingestAccountInventory(cleanUser, mergedList, replace);
        const safeFilename = cleanUser.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
        this._atomicWriteJson(path.join(this.collectionsDir, safeFilename), payload);
        return payload;
    }

    compareInventoriesFastPath(accountA, accountB, options = {}) {
        if (!this.sqliteStore) return { success: false, error: 'SQLiteStore non initialisé' };
        return this.sqliteStore.compareInventoriesFastPath(accountA, accountB, options);
    }

    getAllOtherCollections(excludeUsername) {
        const exKey = String(excludeUsername || '').trim().toLowerCase();
        const result = {};
        for (const [key, data] of this.collectionsCache.entries()) {
            if (key !== exKey) {
                result[data.username] = data.cards;
            }
        }
        return result;
    }

    // --- GESTION DES SESSIONS DE BULK SAUVEGARDÉES (DISQUE DUR DU PC) ---
    getBulkSessions() {
        return this.bulkSessions;
    }

    saveBulkSessions(sessionsArray) {
        if (!Array.isArray(sessionsArray)) return false;
        this.bulkSessions = sessionsArray;
        this._atomicWriteJson(this.bulkSessionsFile, this.bulkSessions);
        return true;
    }

    addBulkSession(sessionObj) {
        if (!sessionObj) return false;
        this.bulkSessions = this.bulkSessions.filter(s => s.id !== sessionObj.id);
        this.bulkSessions.unshift(sessionObj);
        if (this.bulkSessions.length > 50) this.bulkSessions.pop();
        this._atomicWriteJson(this.bulkSessionsFile, this.bulkSessions);
        return true;
    }

    deleteBulkSession(sessionId) {
        this.bulkSessions = this.bulkSessions.filter(s => s.id !== sessionId);
        this._atomicWriteJson(this.bulkSessionsFile, this.bulkSessions);
        return true;
    }

    clearBulkSessions() {
        this.bulkSessions = [];
        this._atomicWriteJson(this.bulkSessionsFile, []);
        return true;
    }
}

module.exports = { LocalDiskDatabase };