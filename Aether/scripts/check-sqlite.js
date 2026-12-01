const fs = require('fs');
const path = require('path');
const { SqliteOfflineStore } = require('../src/services/sqlite-store');

const appData = process.env.APPDATA || '';
const candidatePaths = [
    path.join(appData, 'Aether Studio', 'aether.db'),
    path.join(appData, 'Aether', 'aether.db'),
    path.join(appData, 'aether', 'aether.db')
];
const dbPath = candidatePaths.find(p => fs.existsSync(p)) || candidatePaths[2];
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
