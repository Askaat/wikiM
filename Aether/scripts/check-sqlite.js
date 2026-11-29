const path = require('path');
const { SqliteOfflineStore } = require('../src/services/sqlite-store');

const dbPath = path.join(process.env.APPDATA || '', 'aether', 'aether.db');
console.log('Testing dbPath:', dbPath);

const store = new SqliteOfflineStore({ dbPath });
const accounts = store.getAccounts();
console.log('Accounts in sqlite store:', accounts);

for (const acc of accounts) {
    const cards = store.getCollection({ accountId: acc.id, includeAlts: false });
    console.log(`Account ${acc.username} (${acc.id}): ${cards.length} cards`);
}

if (accounts.length >= 2) {
    const comp = store.compareInventoriesFastPath(accounts[0].id, accounts[1].id);
    console.log(`Comparison between ${accounts[0].username} and ${accounts[1].username}:`, {
        durationMs: comp.durationMs,
        countAtoB: comp.countAtoB,
        countBtoA: comp.countBtoA
    });
}
