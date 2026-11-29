// ============================================================
// WikiM - Services: SQLite & High-Performance Offline Store (SRP: Local Storage & Fast-Path)
// ============================================================
(function(W) {
    'use strict';

    class SqliteOfflineStore {
        constructor(options = {}) {
            this.dbPath = options.dbPath || null;
            this.sqliteDb = null;
            this.isSqliteNative = false;

            // Index mémoire haute performance pour lookups en 0 ms
            this._inventory = new Map(); // id -> item
            this._indexByCardId = new Map(); // cardId -> Set<id>
            this._indexByAccount = new Map(); // accountId -> Set<id>
            this._indexByRarity = new Map(); // rarity -> Set<id>
            this._indexByShiny = new Map(); // boolean -> Set<id>
            this._indexByAccAndCard = new Map(); // `${accountId}:${cardId}` -> Array<item>

            this._initBackend();
        }

        _initBackend() {
            // Tentative d'initialisation de node:sqlite si disponible dans Node / Electron
            if (typeof process !== 'undefined' && process.versions && process.versions.node) {
                try {
                    const { DatabaseSync } = require('node:sqlite');
                    const targetFile = this.dbPath || ':memory:';
                    this.sqliteDb = new DatabaseSync(targetFile);
                    this.isSqliteNative = true;
                    this._initSqliteSchema();
                    console.log(`[SqliteOfflineStore] ✅ Moteur SQLite natif activé (${targetFile}).`);
                } catch (e) {
                    // Fallback sur le moteur d'indexation mémoire
                    this.isSqliteNative = false;
                }
            }
        }

        _initSqliteSchema() {
            if (!this.sqliteDb) return;
            this.sqliteDb.exec(`
                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY,
                    username TEXT,
                    wikibidous_balance INTEGER DEFAULT 0,
                    packs_remaining INTEGER DEFAULT 0,
                    updated_at INTEGER
                );

                CREATE TABLE IF NOT EXISTS user_inventory (
                    id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL,
                    card_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    rarity TEXT NOT NULL,
                    is_shiny INTEGER DEFAULT 0,
                    created_at INTEGER
                );

                CREATE INDEX IF NOT EXISTS idx_inv_card_id ON user_inventory(card_id);
                CREATE INDEX IF NOT EXISTS idx_inv_account_id ON user_inventory(account_id);
                CREATE INDEX IF NOT EXISTS idx_inv_rarity ON user_inventory(rarity);
                CREATE INDEX IF NOT EXISTS idx_inv_shiny ON user_inventory(is_shiny);
                CREATE INDEX IF NOT EXISTS idx_inv_acc_card ON user_inventory(account_id, card_id);
            `);
        }

        /**
         * Insère ou remplace un lot de cartes pour un compte donné avec indexation instantanée.
         */
        ingestAccountInventory(accountId, cards = [], replace = true) {
            if (!accountId || !Array.isArray(cards)) return;
            const accId = String(accountId).trim();

            if (replace) {
                this.clearAccount(accId);
            }

            const now = Date.now();
            let stmt = null;

            if (this.isSqliteNative && this.sqliteDb) {
                try {
                    stmt = this.sqliteDb.prepare(`
                        INSERT OR REPLACE INTO user_inventory (id, account_id, card_id, title, rarity, is_shiny, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `);
                    this.sqliteDb.exec('BEGIN TRANSACTION;');
                } catch (e) { stmt = null; }
            }

            for (const c of cards) {
                if (!c) continue;
                const inner = c.card || c;
                const userCardId = String(c.userCardId || c.user_card_id || c.id || '');
                const cardId = String(c.card_id || inner.id || userCardId);
                const title = String(inner.wikipedia_title || inner.title || c.title || '').trim();
                const rarity = String(inner.rarity || c.rarity || 'C').toUpperCase();
                const isShiny = Boolean(c.is_shiny || inner.is_shiny);

                if (!userCardId) continue;

                const item = {
                    id: userCardId,
                    account_id: accId,
                    card_id: cardId,
                    title,
                    rarity,
                    is_shiny: isShiny,
                    created_at: now,
                    raw: c
                };

                // Indexation mémoire pour accès en 0 ms
                this._inventory.set(userCardId, item);
                this._addToIndex(this._indexByCardId, cardId, userCardId);
                this._addToIndex(this._indexByAccount, accId, userCardId);
                this._addToIndex(this._indexByRarity, rarity, userCardId);
                this._addToIndex(this._indexByShiny, isShiny ? 1 : 0, userCardId);

                const accCardKey = `${accId}:${cardId}`;
                const list = this._indexByAccAndCard.get(accCardKey) || [];
                list.push(item);
                this._indexByAccAndCard.set(accCardKey, list);

                // Insertion SQLite
                if (stmt) {
                    try {
                        stmt.run(userCardId, accId, cardId, title, rarity, isShiny ? 1 : 0, now);
                    } catch (e) {}
                }
            }

            if (stmt && this.sqliteDb) {
                try { this.sqliteDb.exec('COMMIT;'); } catch (e) {}
            }
        }

        _addToIndex(map, key, id) {
            const set = map.get(key) || new Set();
            set.add(id);
            map.set(key, set);
        }

        clearAccount(accountId) {
            const accId = String(accountId).trim();
            const idsToRemove = this._indexByAccount.get(accId);

            if (idsToRemove) {
                for (const id of idsToRemove) {
                    const item = this._inventory.get(id);
                    if (item) {
                        this._indexByCardId.get(item.card_id)?.delete(id);
                        this._indexByRarity.get(item.rarity)?.delete(id);
                        this._indexByShiny.get(item.is_shiny ? 1 : 0)?.delete(id);
                        this._indexByAccAndCard.delete(`${accId}:${item.card_id}`);
                        this._inventory.delete(id);
                    }
                }
                this._indexByAccount.delete(accId);
            }

            if (this.isSqliteNative && this.sqliteDb) {
                try {
                    const stmt = this.sqliteDb.prepare('DELETE FROM user_inventory WHERE account_id = ?');
                    stmt.run(accId);
                } catch (e) {}
            }
        }

        /**
         * FAST-PATH (0 ms) : Comparaison instantanée de deux inventaires entièrement en local.
         * Identifie :
         * 1. Doublons chez A que B ne possède pas (A donne à B)
         * 2. Doublons chez B que A ne possède pas (B donne à A)
         * Aucune requête réseau HTTP n'est émise.
         */
        compareInventoriesFastPath(accountIdA, accountIdB, options = {}) {
            const startTime = performance.now();
            const accA = String(accountIdA).trim();
            const accB = String(accountIdB).trim();

            const minDuplicates = options.minDuplicates ?? 2;

            // Si SQLite natif est disponible, exécuter la requête ensembliste optimisée
            if (this.isSqliteNative && this.sqliteDb) {
                try {
                    const queryAtoB = `
                        SELECT card_id, title, rarity, is_shiny, COUNT(*) as copies
                        FROM user_inventory
                        WHERE account_id = ?
                        GROUP BY card_id
                        HAVING copies >= ?
                        AND card_id NOT IN (
                            SELECT DISTINCT card_id FROM user_inventory WHERE account_id = ?
                        );
                    `;
                    const stmtAtoB = this.sqliteDb.prepare(queryAtoB);
                    const rowsAtoB = stmtAtoB.all(accA, minDuplicates, accB);

                    const stmtBtoA = this.sqliteDb.prepare(queryAtoB);
                    const rowsBtoA = stmtBtoA.all(accB, minDuplicates, accA);

                    const durationMs = performance.now() - startTime;
                    return {
                        success: true,
                        durationMs: Number(durationMs.toFixed(3)),
                        fromSource: 'sqlite_native',
                        candidatesAtoB: rowsAtoB,
                        candidatesBtoA: rowsBtoA,
                        countAtoB: rowsAtoB.length,
                        countBtoA: rowsBtoA.length
                    };
                } catch (e) {
                    // Fallback sur le Fast-Path mémoire
                }
            }

            // Fast-Path via Index Hash Map en mémoire (0.1 à 0.5 ms)
            const idsA = this._indexByAccount.get(accA) || new Set();
            const idsB = this._indexByAccount.get(accB) || new Set();

            // Carte de décompte par card_id
            const countsA = new Map(); // card_id -> Array<item>
            for (const id of idsA) {
                const item = this._inventory.get(id);
                if (!item) continue;
                const list = countsA.get(item.card_id) || [];
                list.push(item);
                countsA.set(item.card_id, list);
            }

            const countsB = new Map(); // card_id -> Array<item>
            for (const id of idsB) {
                const item = this._inventory.get(id);
                if (!item) continue;
                const list = countsB.get(item.card_id) || [];
                list.push(item);
                countsB.set(item.card_id, list);
            }

            const candidatesAtoB = [];
            for (const [cardId, listA] of countsA.entries()) {
                if (!countsB.has(cardId) && listA.length >= minDuplicates) {
                    candidatesAtoB.push({
                        card_id: cardId,
                        title: listA[0].title,
                        rarity: listA[0].rarity,
                        is_shiny: listA[0].is_shiny,
                        copies: listA.length,
                        items: listA.slice(1) // surplus
                    });
                }
            }

            const candidatesBtoA = [];
            for (const [cardId, listB] of countsB.entries()) {
                if (!countsA.has(cardId) && listB.length >= minDuplicates) {
                    candidatesBtoA.push({
                        card_id: cardId,
                        title: listB[0].title,
                        rarity: listB[0].rarity,
                        is_shiny: listB[0].is_shiny,
                        copies: listB.length,
                        items: listB.slice(1) // surplus
                    });
                }
            }

            const durationMs = performance.now() - startTime;
            return {
                success: true,
                durationMs: Number(durationMs.toFixed(3)),
                fromSource: 'memory_hash_index',
                candidatesAtoB,
                candidatesBtoA,
                countAtoB: candidatesAtoB.length,
                countBtoA: candidatesBtoA.length
            };
        }

        /**
         * Recherche instantanée multi-critères avec index.
         */
        queryInventory(filter = {}) {
            const { accountId, cardId, rarity, isShiny } = filter;
            let candidateIds = null;

            const intersect = (idsSet) => {
                if (!idsSet) return new Set();
                if (candidateIds === null) return new Set(idsSet);
                const next = new Set();
                for (const id of candidateIds) {
                    if (idsSet.has(id)) next.add(id);
                }
                return next;
            };

            if (accountId) candidateIds = intersect(this._indexByAccount.get(String(accountId)));
            if (cardId) candidateIds = intersect(this._indexByCardId.get(String(cardId)));
            if (rarity) candidateIds = intersect(this._indexByRarity.get(String(rarity).toUpperCase()));
            if (isShiny !== undefined) candidateIds = intersect(this._indexByShiny.get(isShiny ? 1 : 0));

            if (candidateIds === null) {
                return Array.from(this._inventory.values());
            }

            const results = [];
            for (const id of candidateIds) {
                const item = this._inventory.get(id);
                if (item) results.push(item);
            }
            return results;
        }
    }

    const offlineStore = new SqliteOfflineStore();

    W.WikiM = W.WikiM || {};
    W.WikiM.services = W.WikiM.services || {};
    W.WikiM.services.sqliteStore = offlineStore;
    W.WikiM.services.SqliteOfflineStore = SqliteOfflineStore;
    if (typeof module !== 'undefined' && module.exports) { module.exports = { SqliteOfflineStore }; }

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : (typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {})));
