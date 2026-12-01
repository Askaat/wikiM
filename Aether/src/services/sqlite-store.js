// ============================================================================
// Aether Services : High-Performance SQLite Store (WAL Mode & 0ms Fast-Path)
// Fichier : Aether/src/services/sqlite-store.js
// ============================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const { RARITY_ORDER, DEFAULT_RARITY_PRICES, computePriceStatsFromBucket } = require('../core/price-utils');

class SqliteOfflineStore {
    /**
     * @param {Object} options
     * @param {string} [options.dbPath] - Chemin vers aether.db (ex: userData/aether.db)
     */
    constructor(options = {}) {
        this.dbPath = options.dbPath || ':memory:';
        this.sqliteDb = null;
        this.isSqliteNative = false;
        this._stmts = {};

        // Index mémoire miroir (Fallback & 0ms Hash Lookups)
        this._accounts = new Map();        // accountId -> accountRow
        this._prices = new Map();          // cardId -> priceRow (legacy)
        this._pricesByRarity = new Map();  // `${cardId}::${rarity}` -> priceRow
        this._inventory = new Map();       // userCardId -> cardRow
        this._indexByCardId = new Map();   // cardId -> Set<userCardId>
        this._indexByAccount = new Map();  // accountId -> Set<userCardId>
        this._indexByRarity = new Map();   // rarity -> Set<userCardId>
        this._indexByShiny = new Map();    // 0|1 -> Set<userCardId>

        this._initBackend();
    }

    // ========================================================================
    // 1. INITIALISATION MOTEUR NODE:SQLITE (ELECTRON 33+) & MODE WAL
    // ========================================================================

    _initBackend() {
        try {
            const { DatabaseSync } = require('node:sqlite');

            if (this.dbPath !== ':memory:') {
                const dir = path.dirname(this.dbPath);
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
            }

            try {
                this.sqliteDb = new DatabaseSync(this.dbPath);
            } catch (lockErr) {
                console.warn(`[SqliteStore] Fichier verrouillé (${this.dbPath}), bascule sur :memory: ->`, lockErr.message);
                this.dbPath = ':memory:';
                this.sqliteDb = new DatabaseSync(':memory:');
            }

            this.isSqliteNative = true;
            this._initSqliteSchema();
            this._prepareStatements();
            this._hydrateMemoryFromSqlite();

            console.log(`[SqliteStore] Moteur node:sqlite actif en mode WAL (${this.dbPath}) — ${this._inventory.size} cartes en cache.`);
        } catch (err) {
            this.isSqliteNative = false;
            console.warn(`[SqliteStore] node:sqlite indisponible (${err.message}). Fallback sur l'index mémoire rapide.`);
        }
    }

    _initSqliteSchema() {
        if (!this.sqliteDb) return;

        this.sqliteDb.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -64000;
            PRAGMA foreign_keys = ON;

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
                attack INTEGER DEFAULT 0,
                defense INTEGER DEFAULT 0,
                estimated_wb INTEGER DEFAULT 5,
                category TEXT DEFAULT '',
                description TEXT DEFAULT '',
                summary TEXT DEFAULT '',
                tags TEXT DEFAULT '[]',
                image_url TEXT DEFAULT '',
                is_favorite INTEGER DEFAULT 0,
                price_source TEXT DEFAULT 'estimated',
                created_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS market_prices (
                card_id TEXT PRIMARY KEY,
                title TEXT,
                median_price INTEGER DEFAULT 5,
                updated_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS market_prices_by_rarity (
                card_id TEXT NOT NULL,
                rarity TEXT NOT NULL,
                title TEXT DEFAULT '',
                avg_price INTEGER DEFAULT 0,
                min_price INTEGER DEFAULT 0,
                max_price INTEGER DEFAULT 0,
                last_sale_price INTEGER DEFAULT 0,
                volume_30d INTEGER DEFAULT 0,
                total_volume INTEGER DEFAULT 0,
                computed_at TEXT DEFAULT '',
                has_sales INTEGER DEFAULT 0,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (card_id, rarity)
            );
            CREATE INDEX IF NOT EXISTS idx_mpr_card_id ON market_prices_by_rarity(card_id);

            -- Index composites pour lookups 0 ms
            CREATE INDEX IF NOT EXISTS idx_inv_acc_card ON user_inventory(account_id, card_id);
            CREATE INDEX IF NOT EXISTS idx_inv_acc_rarity ON user_inventory(account_id, rarity);
            CREATE INDEX IF NOT EXISTS idx_inv_rarity_shiny ON user_inventory(rarity, is_shiny);
            CREATE INDEX IF NOT EXISTS idx_inv_title ON user_inventory(title COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS idx_inv_category ON user_inventory(category COLLATE NOCASE);
        `);

        // Migrations idempotentes au cas où la table user_inventory existait déjà sans ces colonnes
        try { this.sqliteDb.exec(`ALTER TABLE user_inventory ADD COLUMN summary TEXT DEFAULT '';`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE user_inventory ADD COLUMN tags TEXT DEFAULT '[]';`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE user_inventory ADD COLUMN price_source TEXT DEFAULT 'estimated';`); } catch (_) {}

        // Migrations idempotentes pour les données de prix enrichis (price-history + sales)
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN rarity TEXT DEFAULT '';`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN avg_price INTEGER DEFAULT 0;`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN min_price INTEGER DEFAULT 0;`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN max_price INTEGER DEFAULT 0;`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN last_sale_price INTEGER DEFAULT 0;`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN volume_30d INTEGER DEFAULT 0;`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN total_volume INTEGER DEFAULT 0;`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN computed_at TEXT DEFAULT '';`); } catch (_) {}
        try { this.sqliteDb.exec(`ALTER TABLE market_prices ADD COLUMN history_json TEXT DEFAULT '{}';`); } catch (_) {}

        // Migration idempotente de l'ancienne table market_prices vers market_prices_by_rarity
        try {
            this.sqliteDb.exec(`
                INSERT OR IGNORE INTO market_prices_by_rarity (
                    card_id, rarity, title, avg_price, min_price, max_price, last_sale_price,
                    volume_30d, total_volume, computed_at, has_sales, updated_at
                )
                SELECT card_id, UPPER(rarity), COALESCE(title, ''), COALESCE(avg_price, median_price, 0),
                       COALESCE(min_price, 0), COALESCE(max_price, 0), COALESCE(last_sale_price, 0),
                       COALESCE(volume_30d, 0), COALESCE(total_volume, 0), COALESCE(computed_at, ''),
                       CASE WHEN COALESCE(avg_price, median_price, 0) > 0 THEN 1 ELSE 0 END,
                       COALESCE(updated_at, 0)
                FROM market_prices
                WHERE rarity IS NOT NULL AND rarity != '' AND COALESCE(avg_price, median_price, 0) > 0;
            `);
        } catch (_) {}
    }

    _prepareStatements() {
        if (!this.sqliteDb) return;

        this._stmts = {
            upsertAccount: this.sqliteDb.prepare(`
                INSERT INTO accounts (id, username, wikibidous_balance, packs_remaining, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    username = COALESCE(excluded.username, accounts.username),
                    wikibidous_balance = excluded.wikibidous_balance,
                    packs_remaining = excluded.packs_remaining,
                    updated_at = excluded.updated_at
            `),
            upsertCard: this.sqliteDb.prepare(`
                INSERT OR REPLACE INTO user_inventory (
                    id, account_id, card_id, title, rarity, is_shiny,
                    attack, defense, estimated_wb, category, description, summary, tags, image_url, is_favorite, price_source, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `),
            deleteAccountCards: this.sqliteDb.prepare(`
                DELETE FROM user_inventory WHERE account_id = ?
            `),
            deleteCardById: this.sqliteDb.prepare(`
                DELETE FROM user_inventory WHERE id = ?
            `),
            upsertMarketPrice: this.sqliteDb.prepare(`
                INSERT INTO market_prices (
                    card_id, title, median_price, rarity, avg_price, min_price, max_price,
                    last_sale_price, volume_30d, total_volume, computed_at, history_json, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(card_id) DO UPDATE SET
                    title = COALESCE(NULLIF(excluded.title, ''), market_prices.title),
                    median_price = excluded.median_price,
                    rarity = COALESCE(NULLIF(excluded.rarity, ''), market_prices.rarity),
                    avg_price = COALESCE(NULLIF(excluded.avg_price, 0), market_prices.avg_price),
                    min_price = COALESCE(NULLIF(excluded.min_price, 0), market_prices.min_price),
                    max_price = COALESCE(NULLIF(excluded.max_price, 0), market_prices.max_price),
                    last_sale_price = COALESCE(NULLIF(excluded.last_sale_price, 0), market_prices.last_sale_price),
                    volume_30d = COALESCE(NULLIF(excluded.volume_30d, 0), market_prices.volume_30d),
                    total_volume = COALESCE(NULLIF(excluded.total_volume, 0), market_prices.total_volume),
                    computed_at = COALESCE(NULLIF(excluded.computed_at, ''), market_prices.computed_at),
                    history_json = COALESCE(NULLIF(excluded.history_json, '{}'), market_prices.history_json),
                    updated_at = excluded.updated_at
            `),
            upsertMarketPriceByRarity: this.sqliteDb.prepare(`
                INSERT INTO market_prices_by_rarity (
                    card_id, rarity, title, avg_price, min_price, max_price, last_sale_price,
                    volume_30d, total_volume, computed_at, has_sales, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(card_id, rarity) DO UPDATE SET
                    title = COALESCE(NULLIF(excluded.title, ''), market_prices_by_rarity.title),
                    avg_price = excluded.avg_price,
                    min_price = excluded.min_price,
                    max_price = excluded.max_price,
                    last_sale_price = CASE WHEN excluded.last_sale_price > 0 THEN excluded.last_sale_price ELSE market_prices_by_rarity.last_sale_price END,
                    volume_30d = excluded.volume_30d,
                    total_volume = excluded.total_volume,
                    computed_at = COALESCE(NULLIF(excluded.computed_at, ''), market_prices_by_rarity.computed_at),
                    has_sales = excluded.has_sales,
                    updated_at = excluded.updated_at
            `),
            updateInventoryEstimatedWb: this.sqliteDb.prepare(`
                UPDATE user_inventory SET estimated_wb = ? WHERE card_id = ? AND price_source != 'market'
            `),
            updateInventoryPriceByRarity: this.sqliteDb.prepare(`
                UPDATE user_inventory SET estimated_wb = ?, price_source = ? WHERE card_id = ? AND rarity = ?
            `),
            selectAccounts: this.sqliteDb.prepare('SELECT * FROM accounts ORDER BY id ASC'),
            selectInvAll: this.sqliteDb.prepare('SELECT * FROM user_inventory ORDER BY estimated_wb DESC, created_at DESC'),
            selectInvByAccount: this.sqliteDb.prepare('SELECT * FROM user_inventory WHERE account_id = ? ORDER BY estimated_wb DESC, created_at DESC'),
            selectDuplicatesByAccount: this.sqliteDb.prepare(`
                SELECT
                    card_id, title, rarity,
                    MAX(is_shiny) AS is_shiny,
                    MAX(estimated_wb) AS estimated_wb,
                    COUNT(*) AS count,
                    GROUP_CONCAT(id) AS user_card_ids
                FROM user_inventory
                WHERE account_id = ?
                GROUP BY card_id
                HAVING COUNT(*) > 1
                ORDER BY count DESC, estimated_wb DESC
            `),
            selectDuplicatesAll: this.sqliteDb.prepare(`
                SELECT
                    card_id, title, rarity,
                    MAX(is_shiny) AS is_shiny,
                    MAX(estimated_wb) AS estimated_wb,
                    COUNT(*) AS count,
                    GROUP_CONCAT(id) AS user_card_ids
                FROM user_inventory
                GROUP BY card_id
                HAVING COUNT(*) > 1
                ORDER BY count DESC, estimated_wb DESC
            `),
            selectCompareAtoB: this.sqliteDb.prepare(`
                SELECT card_id, title, rarity, MAX(is_shiny) as is_shiny, MAX(estimated_wb) as estimated_wb, COUNT(*) as copies
                FROM user_inventory
                WHERE account_id = ?
                GROUP BY card_id
                HAVING copies >= ?
                AND card_id NOT IN (
                    SELECT DISTINCT card_id FROM user_inventory WHERE account_id = ?
                )
                ORDER BY estimated_wb DESC
            `)
        };
    }

    /**
     * Recharge l'intégralité du cache SQLite en mémoire vive au boot (0 ms d'attente réseau).
     */
    _hydrateMemoryFromSqlite() {
        if (!this.isSqliteNative || !this.sqliteDb) return;

        try {
            const accounts = this.sqliteDb.prepare('SELECT * FROM accounts').all();
            for (const acc of accounts) {
                this._accounts.set(acc.id, acc);
            }

            const prices = this.sqliteDb.prepare('SELECT * FROM market_prices').all();
            for (const p of prices) {
                this._prices.set(p.card_id, p);
            }

            const rarityPrices = this.sqliteDb.prepare('SELECT * FROM market_prices_by_rarity').all();
            for (const p of rarityPrices) {
                const key = this._priceKey(p.card_id, p.rarity);
                this._pricesByRarity.set(key, p);
            }

            const cards = this.sqliteDb.prepare('SELECT * FROM user_inventory ORDER BY created_at DESC').all();
            for (const row of cards) {
                const normalized = this._formatRowToCardObject(row);
                this._indexCardInMemory(normalized);
            }
        } catch (err) {
            console.warn('[SqliteStore] Erreur lors de l\'hydratation initiale :', err.message);
        }
    }

    // ========================================================================
    // 2. GESTION DES COMPTES & DES COTES DE PRIX (MARKET PRICES)
    // ========================================================================

    upsertAccount(account) {
        if (!account || !account.id) return;
        const now = Date.now();
        const row = {
            id: String(account.id).trim(),
            username: String(account.username || account.label || account.id).trim(),
            wikibidous_balance: Number(account.wikibidous_balance ?? account.stats?.wikibidous_balance ?? 0),
            packs_remaining: Number(account.packs_remaining ?? account.stats?.packs_remaining ?? 0),
            updated_at: now
        };

        this._accounts.set(row.id, row);

        if (this.isSqliteNative && this._stmts.upsertAccount) {
            try {
                this._stmts.upsertAccount.run(
                    row.id,
                    row.username,
                    row.wikibidous_balance,
                    row.packs_remaining,
                    row.updated_at
                );
            } catch (_) {}
        }
        return row;
    }

    getAccounts() {
        if (this.isSqliteNative && this._stmts.selectAccounts) {
            try {
                return this._stmts.selectAccounts.all();
            } catch (err) {
                console.warn('[SqliteStore] getAccounts fallback mémoire:', err.message);
            }
        }
        return Array.from(this._accounts.values());
    }

    _priceKey(cardId, rarity) {
        return `${String(cardId || '').trim()}::${String(rarity || '').trim().toUpperCase()}`;
    }

    getMarketPrice(cardId, rarity) {
        if (!cardId || !rarity) return null;
        return this._pricesByRarity.get(this._priceKey(cardId, rarity)) || null;
    }

    getFreshMarketPrice(cardId, rarity, ttlMs = 12 * 60 * 60 * 1000) {
        const entry = this.getMarketPrice(cardId, rarity);
        if (!entry || !entry.updated_at) return null;
        if ((Date.now() - Number(entry.updated_at)) > ttlMs) return null;
        return entry;
    }

    getCardRarityPricesMap(cardId) {
        const cid = String(cardId || '').trim();
        const out = {};
        if (!cid) return out;
        for (const rarity of RARITY_ORDER) {
            const entry = this._pricesByRarity.get(this._priceKey(cid, rarity));
            if (!entry) continue;
            const hasSales = Boolean(entry.has_sales) && Number(entry.avg_price || 0) > 0;
            out[rarity] = {
                avgPrice: hasSales ? Number(entry.avg_price) : 0,
                minPrice: Number(entry.min_price || 0),
                maxPrice: Number(entry.max_price || 0),
                volume30d: Number(entry.volume_30d || 0),
                totalVolume: Number(entry.total_volume || 0),
                hasSales,
                priceSource: hasSales ? 'market' : 'no_sales',
                updatedAt: Number(entry.updated_at || 0)
            };
        }
        return out;
    }

    upsertMarketPriceByRarity(cardId, rarity, title, stats = {}) {
        const cid = String(cardId || '').trim();
        const r = String(rarity || '').trim().toUpperCase();
        if (!cid || !r) return null;

        const now = Date.now();
        const prev = this._pricesByRarity.get(this._priceKey(cid, r)) || {};
        const avgPrice = Math.max(0, Math.round(Number(stats?.avgPrice ?? stats?.avg_price ?? stats?.median_price ?? 0)));
        const hasSales = avgPrice > 0 ? 1 : 0;
        const priceSource = hasSales ? 'market' : 'no_sales';

        const entry = {
            card_id: cid,
            rarity: r,
            title: String(title || prev.title || '').trim(),
            avg_price: avgPrice,
            min_price: Math.max(0, Math.round(Number(stats?.minPrice ?? stats?.min_price ?? 0))),
            max_price: Math.max(0, Math.round(Number(stats?.maxPrice ?? stats?.max_price ?? 0))),
            last_sale_price: Math.max(0, Math.round(Number(stats?.lastSalePrice ?? stats?.last_sale_price ?? prev.last_sale_price ?? 0))),
            volume_30d: Math.max(0, Math.round(Number(stats?.volume30d ?? stats?.volume_30d ?? 0))),
            total_volume: Math.max(0, Math.round(Number(stats?.totalVolume ?? stats?.total_volume ?? 0))),
            computed_at: String(stats?.computedAt || stats?.computed_at || prev.computed_at || ''),
            has_sales: hasSales,
            updated_at: now
        };

        this._pricesByRarity.set(this._priceKey(cid, r), entry);

        const cardIdsSet = this._indexByCardId.get(cid);
        if (cardIdsSet) {
            for (const ucid of cardIdsSet) {
                const item = this._inventory.get(ucid);
                if (item && String(item.rarity || '').toUpperCase() === r) {
                    item.estimated_wb = avgPrice;
                    item.price_source = priceSource;
                }
            }
        }

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                this._stmts.upsertMarketPriceByRarity.run(
                    cid,
                    r,
                    entry.title,
                    entry.avg_price,
                    entry.min_price,
                    entry.max_price,
                    entry.last_sale_price,
                    entry.volume_30d,
                    entry.total_volume,
                    entry.computed_at,
                    entry.has_sales,
                    now
                );
                this._stmts.updateInventoryPriceByRarity.run(avgPrice, priceSource, cid, r);
            } catch (_) {}
        }

        return entry;
    }

    upsertCardPriceHistory(cardId, title, historyPayload = {}, requestedRarity = null) {
        const cid = String(cardId || '').trim();
        if (!cid) return;

        const statsByRarity = historyPayload?.statsByRarity && typeof historyPayload.statsByRarity === 'object'
            ? historyPayload.statsByRarity
            : null;
        const byRarity = historyPayload?.byRarity && typeof historyPayload.byRarity === 'object'
            ? historyPayload.byRarity
            : null;

        const persistedRarities = new Set();

        const runPersist = () => {
            if (statsByRarity) {
                for (const [rKey, st] of Object.entries(statsByRarity)) {
                    const normR = String(rKey || '').trim().toUpperCase();
                    if (!normR) continue;
                    this.upsertMarketPriceByRarity(cid, normR, title, {
                        ...st,
                        computedAt: historyPayload?.computedAt || ''
                    });
                    persistedRarities.add(normR);
                }
            } else if (byRarity) {
                for (const [rKey, bucket] of Object.entries(byRarity)) {
                    const normR = String(rKey || '').trim().toUpperCase();
                    if (!normR) continue;
                    const st = computePriceStatsFromBucket(bucket);
                    this.upsertMarketPriceByRarity(cid, normR, title, {
                        ...st,
                        computedAt: historyPayload?.computedAt || ''
                    });
                    persistedRarities.add(normR);
                }
            }

            const reqR = requestedRarity ? String(requestedRarity).trim().toUpperCase() : null;
            if (reqR && !persistedRarities.has(reqR)) {
                this.upsertMarketPriceByRarity(cid, reqR, title, {
                    avgPrice: Number(historyPayload?.avgPrice || 0),
                    minPrice: Number(historyPayload?.minPrice || 0),
                    maxPrice: Number(historyPayload?.maxPrice || 0),
                    lastSalePrice: Number(historyPayload?.lastSalePrice || 0),
                    volume30d: Number(historyPayload?.volume30d || 0),
                    totalVolume: Number(historyPayload?.totalVolume || 0),
                    computedAt: historyPayload?.computedAt || ''
                });
            }
        };

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                this.sqliteDb.exec('BEGIN IMMEDIATE TRANSACTION;');
                runPersist();
                this.sqliteDb.exec('COMMIT;');
            } catch (_) {
                try { this.sqliteDb.exec('ROLLBACK;'); } catch (_) {}
            }
        } else {
            runPersist();
        }

        // Conserve la compatibilité avec l'ancienne table market_prices sans écraser les autres raretés
        if (Number(historyPayload?.avgPrice || 0) > 0) {
            this.upsertMarketPrice(cid, title, {
                ...historyPayload,
                rarity: requestedRarity || historyPayload?.rarity || ''
            });
        }
    }

    upsertMarketPrice(cardId, title, priceOrDetails) {
        const isObj = priceOrDetails && typeof priceOrDetails === 'object';
        const rawPrice = isObj
            ? (priceOrDetails.avgPrice ?? priceOrDetails.median_price ?? priceOrDetails.price ?? priceOrDetails.lastSalePrice ?? 0)
            : priceOrDetails;

        const price = Math.round(Number(rawPrice || 0));
        if (!cardId || isNaN(price) || price <= 0) return;

        const cid = String(cardId).trim();
        const now = Date.now();
        const prev = this._prices.get(cid) || {};

        const historyObj = isObj
            ? {
                byRarity: priceOrDetails.byRarity || {},
                weekly: priceOrDetails.weekly || [],
                monthly: priceOrDetails.monthly || [],
                recent: priceOrDetails.recent || []
            }
            : null;
        const historyJson = historyObj
            ? JSON.stringify(historyObj)
            : (prev.history_json || '{}');

        const entry = {
            card_id: cid,
            title: String(title || prev.title || '').trim(),
            median_price: price,
            rarity: isObj ? String(priceOrDetails.rarity || prev.rarity || '').toUpperCase() : String(prev.rarity || '').toUpperCase(),
            avg_price: isObj ? Math.round(Number(priceOrDetails.avgPrice ?? price)) : (prev.avg_price || price),
            min_price: isObj ? Math.round(Number(priceOrDetails.minPrice || prev.min_price || 0)) : (prev.min_price || 0),
            max_price: isObj ? Math.round(Number(priceOrDetails.maxPrice || prev.max_price || 0)) : (prev.max_price || 0),
            last_sale_price: isObj ? Math.round(Number(priceOrDetails.lastSalePrice || prev.last_sale_price || 0)) : (prev.last_sale_price || 0),
            volume_30d: isObj ? Math.round(Number(priceOrDetails.volume30d || prev.volume_30d || 0)) : (prev.volume_30d || 0),
            total_volume: isObj ? Math.round(Number(priceOrDetails.totalVolume || prev.total_volume || 0)) : (prev.total_volume || 0),
            computed_at: isObj ? String(priceOrDetails.computedAt || prev.computed_at || '') : String(prev.computed_at || ''),
            history_json: historyJson,
            updated_at: now
        };
        this._prices.set(cid, entry);

        const explicitRarity = isObj && priceOrDetails.rarity
            ? String(priceOrDetails.rarity).trim().toUpperCase()
            : '';

        if (explicitRarity) {
            this.upsertMarketPriceByRarity(cid, explicitRarity, entry.title, {
                avgPrice: entry.avg_price || price,
                minPrice: entry.min_price,
                maxPrice: entry.max_price,
                lastSalePrice: entry.last_sale_price,
                volume30d: entry.volume_30d,
                totalVolume: entry.total_volume,
                computedAt: entry.computed_at
            });
        } else {
            const cardIdsSet = this._indexByCardId.get(cid);
            if (cardIdsSet) {
                for (const ucid of cardIdsSet) {
                    const item = this._inventory.get(ucid);
                    if (item && item.price_source !== 'market') item.estimated_wb = price;
                }
            }
        }

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                this._stmts.upsertMarketPrice.run(
                    cid,
                    entry.title,
                    entry.median_price,
                    entry.rarity,
                    entry.avg_price,
                    entry.min_price,
                    entry.max_price,
                    entry.last_sale_price,
                    entry.volume_30d,
                    entry.total_volume,
                    entry.computed_at,
                    entry.history_json,
                    now
                );
                if (!explicitRarity) {
                    this._stmts.updateInventoryEstimatedWb.run(price, cid);
                }
            } catch (_) {}
        }
    }

    upsertMarketPricesBulk(pricesList = []) {
        if (!Array.isArray(pricesList) || pricesList.length === 0) return;

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                this.sqliteDb.exec('BEGIN IMMEDIATE TRANSACTION;');
                for (const item of pricesList) {
                    const hasEnriched = item && (item.avgPrice !== undefined || item.byRarity !== undefined || item.weekly !== undefined);
                    this.upsertMarketPrice(
                        item.card_id || item.cardId,
                        item.title,
                        hasEnriched ? item : (item.median_price || item.price)
                    );
                }
                this.sqliteDb.exec('COMMIT;');
            } catch (err) {
                try { this.sqliteDb.exec('ROLLBACK;'); } catch (_) {}
                console.warn('[SqliteStore] Rollback upsertMarketPricesBulk:', err.message);
            }
            return;
        }

        for (const item of pricesList) {
            const hasEnriched = item && (item.avgPrice !== undefined || item.byRarity !== undefined || item.weekly !== undefined);
            this.upsertMarketPrice(
                item.card_id || item.cardId,
                item.title,
                hasEnriched ? item : (item.median_price || item.price)
            );
        }
    }

    getPricesMapObject() {
        const out = {};
        for (const [cid, entry] of this._prices.entries()) {
            out[cid] = entry.median_price;
            if (entry.title) {
                out[entry.title] = out[entry.title] || {};
                out[entry.title].median = entry.median_price;
                out[entry.title].avg = entry.avg_price || entry.median_price;
                out[entry.title].min = entry.min_price || 0;
                out[entry.title].max = entry.max_price || 0;
                out[entry.title].lastSalePrice = entry.last_sale_price || 0;
                out[entry.title].volume30d = entry.volume_30d || 0;
                if (entry.rarity) {
                    out[entry.title][entry.rarity] = entry.median_price;
                }
            }
        }
        out.__byRarity = out.__byRarity || {};
        for (const [key, entry] of this._pricesByRarity.entries()) {
            const val = entry.has_sales && Number(entry.avg_price || 0) > 0 ? Number(entry.avg_price) : 0;
            out[key] = val;
            out.__byRarity[key] = entry;
            if (entry.title && val > 0) {
                out[entry.title] = out[entry.title] || {};
                out[entry.title][entry.rarity] = val;
            }
        }
        return out;
    }

    // ========================================================================
    // 3. SYNCHRONISATION WRITE-THROUGH & DIFFÉRENTIELLE (TIRAGES / DÉFAUSSE)
    // ========================================================================

    /**
     * Remplace ou fusionne l'inventaire complet d'un compte dans une transaction atomique
     * BEGIN IMMEDIATE ... COMMIT.
     */
    ingestAccountInventory(accountId, cards = [], replace = true) {
        if (!accountId || !Array.isArray(cards)) return { ingested: 0 };
        const accId = String(accountId).trim();
        const now = Date.now();
        const normalizedRows = [];
        for (const rawCard of cards) {
            const normalized = this._normalizeIncomingCard(accId, rawCard, now);
            if (normalized) normalizedRows.push(normalized);
        }

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                this.sqliteDb.exec('BEGIN IMMEDIATE TRANSACTION;');
                if (replace) {
                    this._stmts.deleteAccountCards.run(accId);
                }
                for (const normalized of normalizedRows) {
                    this._runInsertCardStmt(normalized);
                }
                this.sqliteDb.exec('COMMIT;');
            } catch (err) {
                try { this.sqliteDb.exec('ROLLBACK;'); } catch (_) {}
                console.warn(`[SqliteStore] Rollback ingestAccountInventory (${accId}):`, err.message);
                return { ingested: 0, accountId: accId, error: err.message };
            }
        }

        if (replace) this._clearAccountMemoryOnly(accId);
        for (const normalized of normalizedRows) {
            this._indexCardInMemory(normalized);
        }
        return { ingested: normalizedRows.length, accountId: accId };
    }

    /**
     * Ajout différentiel immédiat après ouverture d'un ou plusieurs boosters
     * sans effacer le reste de l'inventaire du compte.
     */
    ingestPulledCards(accountId, pulledCards = []) {
        return this.ingestAccountInventory(accountId, pulledCards, false);
    }

    /**
     * Supprime immédiatement du cache SQLite et mémoire les cartes recyclées / défaussées.
     */
    removeCardsByIds(userCardIds = []) {
        if (!Array.isArray(userCardIds) || userCardIds.length === 0) return { removed: 0 };
        const cleanIds = userCardIds.map(id => String(id || '').trim()).filter(Boolean);
        if (cleanIds.length === 0) return { removed: 0 };

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                this.sqliteDb.exec('BEGIN IMMEDIATE TRANSACTION;');
                for (const ucid of cleanIds) {
                    this._stmts.deleteCardById.run(ucid);
                }
                this.sqliteDb.exec('COMMIT;');
            } catch (err) {
                try { this.sqliteDb.exec('ROLLBACK;'); } catch (_) {}
                console.warn('[SqliteStore] Rollback removeCardsByIds:', err.message);
                return { removed: 0, error: err.message };
            }
        }

        for (const ucid of cleanIds) {
            this._removeCardFromMemoryOnly(ucid);
        }
        return { removed: cleanIds.length };
    }

    // ========================================================================
    // 4. REQUÊTES HAUTE PERFORMANCE (COLLECTION, DOUBLONS, SEARCH, STATS)
    // ========================================================================

    getAccountCardCounts() {
        const counts = new Map();
        for (const item of this._inventory.values()) {
            const key = `${item.account_id}::${item.card_id}`;
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        return counts;
    }

    /**
     * Récupère la collection complète (tous comptes ou filtrée par accountId) en 0 ms.
     */
    getCollection({ accountId = null, includeAlts = true, mainAccountId = 'main' } = {}) {
        const accountsMap = this._accounts;

        if (this.isSqliteNative && this._stmts.selectInvAll) {
            try {
                let rows = [];
                if (accountId && accountId !== 'ALL') {
                    rows = this._stmts.selectInvByAccount.all(String(accountId));
                } else if (!includeAlts && mainAccountId) {
                    rows = this._stmts.selectInvByAccount.all(String(mainAccountId));
                } else {
                    rows = this._stmts.selectInvAll.all();
                }

                return rows.map(r => this._enrichCardForRenderer(r, accountsMap, mainAccountId));
            } catch (err) {
                console.warn('[SqliteStore] getCollection fallback mémoire:', err.message);
            }
        }

        // Fallback mémoire
        let list = Array.from(this._inventory.values());
        if (accountId && accountId !== 'ALL') {
            list = list.filter(c => c.account_id === String(accountId));
        } else if (!includeAlts && mainAccountId) {
            list = list.filter(c => c.account_id === String(mainAccountId));
        }

        return list.map(r => this._enrichCardForRenderer(r, accountsMap, mainAccountId));
    }

    /**
     * Retourne directement la liste des doublons via GROUP BY card_id HAVING COUNT(*) > 1,
     * ainsi que la liste exacte des exemplaires surnuméraires recyclables/échangeables.
     */
    getDuplicates({ accountId = null } = {}) {
        if (this.isSqliteNative && this._stmts.selectDuplicatesAll) {
            try {
                const groups = (accountId && accountId !== 'ALL')
                    ? this._stmts.selectDuplicatesByAccount.all(String(accountId))
                    : this._stmts.selectDuplicatesAll.all();
                return this._expandDuplicateGroups(groups);
            } catch (err) {
                console.warn('[SqliteStore] getDuplicates fallback mémoire:', err.message);
            }
        }

        // Fallback mémoire
        const byCardId = new Map();
        for (const item of this._inventory.values()) {
            if (accountId && accountId !== 'ALL' && item.account_id !== String(accountId)) continue;
            if (!byCardId.has(item.card_id)) byCardId.set(item.card_id, []);
            byCardId.get(item.card_id).push(item);
        }

        const groups = [];
        const surplusCards = [];
        for (const [cid, copies] of byCardId.entries()) {
            if (copies.length > 1) {
                groups.push({
                    card_id: cid,
                    title: copies[0].title,
                    rarity: copies[0].rarity,
                    is_shiny: copies[0].is_shiny,
                    estimated_wb: copies[0].estimated_wb,
                    count: copies.length,
                    user_card_ids: copies.map(c => c.id)
                });
                surplusCards.push(...copies.slice(1));
            }
        }

        return { groups, surplusCards, totalSurplusCount: surplusCards.length };
    }

    _expandDuplicateGroups(groups = []) {
        const surplusCards = [];
        const formattedGroups = groups.map(g => {
            const ids = String(g.user_card_ids || '').split(',').filter(Boolean);
            const surplusIds = ids.slice(1);
            for (const sid of surplusIds) {
                const cardObj = this._inventory.get(sid);
                if (cardObj && !cardObj.is_favorite) {
                    surplusCards.push(this._enrichCardForRenderer(cardObj, this._accounts));
                }
            }
            return {
                card_id: g.card_id,
                title: g.title,
                rarity: g.rarity,
                is_shiny: Boolean(g.is_shiny),
                estimated_wb: Number(g.estimated_wb || 5),
                count: Number(g.count || ids.length),
                user_card_ids: ids,
                surplus_user_card_ids: surplusIds
            };
        });

        return {
            groups: formattedGroups,
            surplusCards,
            totalSurplusCount: surplusCards.length
        };
    }

    /**
     * Recherche textuelle indexée sur title + filtres rarity, isShiny, accountId et onlyDuplicates.
     */
    search({
        query = '',
        tag = '',
        rarity = 'ALL',
        accountId = null,
        onlyDuplicates = false,
        isShiny = undefined,
        includeAlts = true,
        mainAccountId = 'main',
        limit = 5000
    } = {}) {
        const cleanQuery = String(query || '').trim();
        const cleanTag = String(tag || '').trim().toLowerCase();
        const cleanRarity = String(rarity || 'ALL').trim().toUpperCase();

        if (this.isSqliteNative && this.sqliteDb) {
            try {
                const clauses = [];
                const params = [];

                if (accountId && accountId !== 'ALL') {
                    clauses.push('account_id = ?');
                    params.push(String(accountId));
                } else if (!includeAlts && mainAccountId) {
                    clauses.push('account_id = ?');
                    params.push(String(mainAccountId));
                }

                if (cleanRarity && cleanRarity !== 'ALL') {
                    clauses.push('rarity = ?');
                    params.push(cleanRarity);
                }

                if (isShiny !== undefined && isShiny !== null) {
                    clauses.push('is_shiny = ?');
                    params.push(isShiny ? 1 : 0);
                }

                if (cleanTag) {
                    clauses.push('tags LIKE ?');
                    params.push(`%${cleanTag}%`);
                }

                if (cleanQuery) {
                    clauses.push('(title LIKE ? OR category LIKE ? OR description LIKE ? OR summary LIKE ? OR tags LIKE ?)');
                    const likePattern = `%${cleanQuery}%`;
                    params.push(likePattern, likePattern, likePattern, likePattern, likePattern);
                }

                if (onlyDuplicates) {
                    if (accountId && accountId !== 'ALL') {
                        clauses.push(`card_id IN (
                            SELECT card_id FROM user_inventory WHERE account_id = ? GROUP BY card_id HAVING COUNT(*) > 1
                        )`);
                        params.push(String(accountId));
                    } else {
                        clauses.push(`card_id IN (
                            SELECT card_id FROM user_inventory GROUP BY card_id HAVING COUNT(*) > 1
                        )`);
                    }
                }

                const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
                const sql = `
                    SELECT * FROM user_inventory
                    ${whereSql}
                    ORDER BY estimated_wb DESC, created_at DESC
                    LIMIT ?
                `;
                params.push(Number(limit) || 5000);

                const rows = this.sqliteDb.prepare(sql).all(...params);
                return rows.map(r => this._enrichCardForRenderer(r, this._accounts, mainAccountId));
            } catch (_) {}
        }

        // Fallback mémoire
        const qLower = cleanQuery.toLowerCase();
        const all = this.getCollection({ accountId, includeAlts, mainAccountId });

        const countsByCard = new Map();
        for (const c of all) {
            countsByCard.set(c.card_id, (countsByCard.get(c.card_id) || 0) + 1);
        }

        return all.filter(c => {
            if (cleanRarity !== 'ALL' && c.rarity !== cleanRarity) return false;
            if (isShiny !== undefined && Boolean(c.is_shiny) !== Boolean(isShiny)) return false;
            if (onlyDuplicates && (countsByCard.get(c.card_id) || 1) < 2) return false;
            if (cleanTag) {
                const tagsList = Array.isArray(c.tags) ? c.tags : [];
                const hasTag = tagsList.some(t => {
                    const name = typeof t === 'string' ? t : (t.name || t.id || '');
                    return name.toLowerCase().includes(cleanTag);
                });
                if (!hasTag) return false;
            }
            if (qLower) {
                const tagsStr = Array.isArray(c.tags) ? c.tags.map(t => (typeof t === 'string' ? t : t.name || '')).join(' ') : '';
                const hay = `${c.title} ${c.category || ''} ${c.description || ''} ${c.summary || ''} ${tagsStr}`.toLowerCase();
                if (!hay.includes(qLower)) return false;
            }
            return true;
        }).slice(0, limit);
    }

    /**
     * Agrégats instantanés : COUNT(*), cartes uniques, doublons, somme des estimated_wb et répartition par rareté.
     */
    getStats({ accountId = null } = {}) {
        if (this.isSqliteNative && this.sqliteDb) {
            try {
                const whereClause = accountId && accountId !== 'ALL' ? 'WHERE account_id = ?' : '';
                const params = accountId && accountId !== 'ALL' ? [String(accountId)] : [];

                const globalRow = this.sqliteDb.prepare(`
                    SELECT
                        COUNT(*) AS total_cards,
                        COUNT(DISTINCT card_id) AS unique_cards,
                        COALESCE(SUM(estimated_wb), 0) AS total_estimated_wb,
                        COALESCE(SUM(CASE WHEN is_shiny = 1 THEN 1 ELSE 0 END), 0) AS shiny_cards
                    FROM user_inventory
                    ${whereClause}
                `).get(...params);

                const byRarityRows = this.sqliteDb.prepare(`
                    SELECT
                        rarity,
                        COUNT(*) AS count,
                        COUNT(DISTINCT card_id) AS unique_count,
                        COALESCE(SUM(estimated_wb), 0) AS sum_wb
                    FROM user_inventory
                    ${whereClause}
                    GROUP BY rarity
                `).all(...params);

                const byAccountRows = this.sqliteDb.prepare(`
                    SELECT
                        account_id,
                        COUNT(*) AS count,
                        COALESCE(SUM(estimated_wb), 0) AS sum_wb
                    FROM user_inventory
                    GROUP BY account_id
                `).all();

                const totalCards = Number(globalRow?.total_cards || 0);
                const uniqueCards = Number(globalRow?.unique_cards || 0);

                return {
                    totalCards,
                    uniqueCardsCount: uniqueCards,
                    duplicateCardsCount: Math.max(0, totalCards - uniqueCards),
                    totalEstimatedWb: Number(globalRow?.total_estimated_wb || 0),
                    shinyCardsCount: Number(globalRow?.shiny_cards || 0),
                    byRarity: byRarityRows,
                    byAccount: byAccountRows
                };
            } catch (_) {}
        }

        // Fallback mémoire
        const cards = this.getCollection({ accountId });
        const uniqueSet = new Set();
        let totalWb = 0;
        let shinyCount = 0;

        for (const c of cards) {
            uniqueSet.add(c.card_id);
            totalWb += Number(c.estimated_wb || 0);
            if (c.is_shiny) shinyCount++;
        }

        return {
            totalCards: cards.length,
            uniqueCardsCount: uniqueSet.size,
            duplicateCardsCount: Math.max(0, cards.length - uniqueSet.size),
            totalEstimatedWb: totalWb,
            shinyCardsCount: shinyCount,
            byRarity: [],
            byAccount: []
        };
    }

    /**
     * FAST-PATH (0 ms) : Comparaison instantanée de deux inventaires en local.
     */
    compareInventoriesFastPath(accountIdA, accountIdB, options = {}) {
        const startTime = performance.now();
        const accA = String(accountIdA).trim();
        const accB = String(accountIdB).trim();
        const minDuplicates = options.minDuplicates ?? 2;

        if (this.isSqliteNative && this._stmts.selectCompareAtoB) {
            try {
                const rowsAtoB = this._stmts.selectCompareAtoB.all(accA, minDuplicates, accB);
                const rowsBtoA = this._stmts.selectCompareAtoB.all(accB, minDuplicates, accA);

                return {
                    success: true,
                    durationMs: Number((performance.now() - startTime).toFixed(3)),
                    fromSource: 'sqlite_native',
                    candidatesAtoB: rowsAtoB,
                    candidatesBtoA: rowsBtoA,
                    countAtoB: rowsAtoB.length,
                    countBtoA: rowsBtoA.length
                };
            } catch (err) {
                console.warn('[SqliteStore] compareInventoriesFastPath erreur:', err.message);
            }
        }

        return {
            success: true,
            durationMs: Number((performance.now() - startTime).toFixed(3)),
            fromSource: 'memory_fallback',
            candidatesAtoB: [],
            candidatesBtoA: [],
            countAtoB: 0,
            countBtoA: 0
        };
    }

    // ========================================================================
    // 5. HELPERS INTERNES D'INDEXATION & DE NORMALISATION
    // ========================================================================

    _resolveStoredPrice(cardId, rarity, fallbackPriceSource = 'estimated', fallbackEstimatedWb = 0) {
        const cachedByRarity = this.getMarketPrice(cardId, rarity);
        if (cachedByRarity) {
            if (cachedByRarity.has_sales && Number(cachedByRarity.avg_price || 0) > 0) {
                return { estimatedWb: Math.round(Number(cachedByRarity.avg_price)), priceSource: 'market' };
            }
            return { estimatedWb: 0, priceSource: 'no_sales' };
        }
        if (fallbackPriceSource === 'market' && Number(fallbackEstimatedWb || 0) > 0) {
            return { estimatedWb: Math.round(Number(fallbackEstimatedWb)), priceSource: 'market' };
        }
        if (fallbackPriceSource === 'no_sales') {
            return { estimatedWb: 0, priceSource: 'no_sales' };
        }
        return { estimatedWb: 0, priceSource: 'estimated' };
    }

    _normalizeIncomingCard(accountId, c, defaultNow) {
        if (!c) return null;
        const inner = c.card || c;
        const userCardId = String(c.user_card_id || c.userCardId || c.id || '').trim();
        if (!userCardId) return null;

        const cardId = String(c.card_id || c.cardId || inner.id || userCardId).trim();
        const title = String(inner.wikipedia_title || inner.title || c.title || 'Carte Inconnue').trim();
        const rarity = String(inner.rarity || c.rarity || 'C').toUpperCase();
        const isShiny = (c.is_shiny || inner.is_shiny) ? 1 : 0;
        const isFavorite = (c.is_favorite || inner.is_favorite) ? 1 : 0;
        const attack = Number(inner.attack ?? inner.atk ?? c.attack ?? 0);
        const defense = Number(inner.defense ?? inner.def ?? c.defense ?? 0);
        const category = String(inner.category || c.category || '').trim();
        const summary = String(inner.summary || c.summary || inner.extract || c.extract || '').trim();
        const description = String(inner.description || c.description || summary || '').trim();
        const imageUrl = String(inner.image_url || c.image_url || '').trim();

        let tagsJson = '[]';
        if (Array.isArray(c.tags) || Array.isArray(inner.tags)) {
            const rawTags = c.tags || inner.tags || [];
            tagsJson = JSON.stringify(rawTags);
        } else if (typeof c.tags === 'string' && c.tags.startsWith('[')) {
            tagsJson = c.tags;
        }

        const { estimatedWb, priceSource } = this._resolveStoredPrice(cardId, rarity, c.price_source, c.estimated_wb);

        const rawTs = c.obtained_at || c.created_at;
        const createdAt = rawTs
            ? (typeof rawTs === 'number' ? rawTs : new Date(rawTs).getTime() || defaultNow)
            : defaultNow;

        return {
            id: userCardId,
            account_id: accountId,
            card_id: cardId,
            title,
            rarity,
            is_shiny: isShiny,
            attack,
            defense,
            estimated_wb: estimatedWb,
            price_source: priceSource,
            category,
            description,
            summary,
            tags: tagsJson,
            image_url: imageUrl,
            is_favorite: isFavorite,
            created_at: createdAt
        };
    }

    _runInsertCardStmt(row) {
        if (!this._stmts.upsertCard) return;
        this._stmts.upsertCard.run(
            row.id,
            row.account_id,
            row.card_id,
            row.title,
            row.rarity,
            row.is_shiny,
            row.attack,
            row.defense,
            row.estimated_wb,
            row.category,
            row.description,
            row.summary || '',
            row.tags || '[]',
            row.image_url,
            row.is_favorite,
            row.price_source || 'estimated',
            row.created_at
        );
    }

    _indexCardInMemory(row) {
        this._inventory.set(row.id, row);
        this._addToSetMap(this._indexByCardId, row.card_id, row.id);
        this._addToSetMap(this._indexByAccount, row.account_id, row.id);
        this._addToSetMap(this._indexByRarity, row.rarity, row.id);
        this._addToSetMap(this._indexByShiny, row.is_shiny ? 1 : 0, row.id);
    }

    _addToSetMap(map, key, val) {
        let set = map.get(key);
        if (!set) {
            set = new Set();
            map.set(key, set);
        }
        set.add(val);
    }

    _removeCardFromMemoryOnly(userCardId) {
        const item = this._inventory.get(userCardId);
        if (!item) return;
        this._indexByCardId.get(item.card_id)?.delete(userCardId);
        this._indexByAccount.get(item.account_id)?.delete(userCardId);
        this._indexByRarity.get(item.rarity)?.delete(userCardId);
        this._indexByShiny.get(item.is_shiny ? 1 : 0)?.delete(userCardId);
        this._inventory.delete(userCardId);
    }

    _clearAccountMemoryOnly(accountId) {
        const ids = this._indexByAccount.get(accountId);
        if (ids) {
            for (const ucid of Array.from(ids)) {
                this._removeCardFromMemoryOnly(ucid);
            }
            this._indexByAccount.delete(accountId);
        }
    }

    _formatRowToCardObject(row) {
        let parsedTags = [];
        try {
            if (row.tags) parsedTags = JSON.parse(row.tags);
        } catch (_) {
            parsedTags = [];
        }

        const { estimatedWb, priceSource } = this._resolveStoredPrice(row.card_id, row.rarity, row.price_source, row.estimated_wb);

        return {
            id: row.id,
            account_id: row.account_id,
            card_id: row.card_id,
            title: row.title,
            rarity: row.rarity,
            is_shiny: Number(row.is_shiny) === 1 ? 1 : 0,
            attack: Number(row.attack || 0),
            defense: Number(row.defense || 0),
            estimated_wb: estimatedWb,
            price_source: priceSource,
            category: row.category || '',
            description: row.description || '',
            summary: row.summary || row.description || '',
            tags: parsedTags,
            image_url: row.image_url || '',
            is_favorite: Number(row.is_favorite) === 1 ? 1 : 0,
            created_at: Number(row.created_at || Date.now())
        };
    }

    _enrichCardForRenderer(row, accountsMap, mainAccountId = 'main') {
        const acc = accountsMap.get(row.account_id);
        const ownerUsername = acc?.username || row.account_id;
        const isFromAlt = Boolean(mainAccountId && row.account_id !== mainAccountId);

        let parsedTags = [];
        if (Array.isArray(row.tags)) {
            parsedTags = row.tags;
        } else if (typeof row.tags === 'string') {
            try { parsedTags = JSON.parse(row.tags); } catch (_) { parsedTags = []; }
        }

        const { estimatedWb: resolvedWb, priceSource } = this._resolveStoredPrice(row.card_id, row.rarity, row.price_source, row.estimated_wb);

        return {
            id: row.id,
            user_card_id: row.id,
            card_id: row.card_id,
            account_id: row.account_id,
            sourceAccountId: row.account_id,
            sourceAccountUsername: ownerUsername,
            owner_username: ownerUsername,
            isFromAlt,
            title: row.title,
            rarity: row.rarity,
            is_shiny: Boolean(row.is_shiny),
            is_favorite: Boolean(row.is_favorite),
            attack: Number(row.attack || 0),
            defense: Number(row.defense || 0),
            estimated_wb: resolvedWb,
            market_price: priceSource === 'market' ? resolvedWb : null,
            price: resolvedWb,
            price_source: priceSource,
            category: row.category || '',
            description: row.description || '',
            summary: row.summary || row.description || '',
            tags: parsedTags,
            image_url: row.image_url || '',
            created_at: row.created_at
        };
    }

    close() {
        if (this.sqliteDb) {
            try {
                this.sqliteDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
                this.sqliteDb.close();
            } catch (_) {}
            this.sqliteDb = null;
        }
    }
}

module.exports = { SqliteOfflineStore, DEFAULT_RARITY_PRICES };