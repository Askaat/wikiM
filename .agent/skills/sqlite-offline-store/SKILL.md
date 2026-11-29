---
name: sqlite-offline-store
description: "Local high-performance caching using SQLite / better-sqlite3 for storing card collections, trade history, and instant cross-account lookups with zero network latency."
---

# SQLite Offline Store Skill

## 1. Schéma Local Minimal pour WikiMasters
```sql
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  username TEXT,
  wikibidous_balance INTEGER,
  packs_remaining INTEGER,
  updated_at DATETIME
);

CREATE TABLE IF NOT EXISTS cards_cache (
  id TEXT PRIMARY KEY,
  name TEXT,
  rarity TEXT,
  image_url TEXT,
  metadata JSON
);

CREATE TABLE IF NOT EXISTS user_inventory (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  card_id TEXT,
  is_shiny BOOLEAN,
  created_at DATETIME,
  FOREIGN KEY (card_id) REFERENCES cards_cache(id)
);
```

## 2. Requêtes Fast-Path (0 ms)
- Recherche instantanée multi-comptes :
  ```sql
  SELECT card_id, COUNT(*) as count FROM user_inventory WHERE account_id = ? GROUP BY card_id;
  ```
- Détection des manques entre deux comptes :
  ```sql
  SELECT DISTINCT card_id FROM user_inventory WHERE account_id = 'A'
  EXCEPT
  SELECT DISTINCT card_id FROM user_inventory WHERE account_id = 'B';
  ```
