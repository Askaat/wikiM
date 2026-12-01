'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const { resolveCardPrice, computePriceStatsFromBucket, DEFAULT_RARITY_PRICES } = require('../src/core/price-utils');
const { SqliteOfflineStore } = require('../src/services/sqlite-store');
const { AutoTaggerService } = require('../src/services/auto-tagger');
const { LanTradeServer } = require('../src/services/lan-server');
const { Aether, computeMinBid, computePackRegen, PACK_REGEN_MS, sanitizeUrl, sanitizeColor } = require('../src/ui/scripts/core');

test('price-utils: resolveCardPrice & computePriceStatsFromBucket', () => {
    const prices = {
        'c1::UR': 420,
        'c2': 95,
        'Alpha': { SR: 130, median: 110 }
    };

    assert.equal(resolveCardPrice({ card_id: 'c1', rarity: 'UR', title: 'Alpha' }, prices), 420);
    assert.equal(resolveCardPrice({ card_id: 'c2', rarity: 'R', title: 'Beta' }, prices), 95);
    assert.equal(resolveCardPrice({ card_id: 'c3', rarity: 'SR', title: 'Alpha' }, prices), 130);
    assert.equal(resolveCardPrice({ card_id: 'c4', rarity: 'L' }, prices), DEFAULT_RARITY_PRICES.L);
    assert.equal(
        resolveCardPrice({ card_id: 'c1', rarity: 'UR', price_source: 'market', price: 512 }, prices),
        512
    );

    const stats = computePriceStatsFromBucket({
        weekly: [
            { start: '2026-10-01', avg: 100, min: 80, max: 140, count: 3 },
            { start: '2026-10-08', avg: 150, min: 110, max: 200, count: 5 }
        ],
        monthly: [{ start: '2026-10-01', avg: 130, min: 80, max: 200, count: 8 }]
    });
    assert.equal(stats.avgPrice, 150);
    assert.equal(stats.minPrice, 80);
    assert.equal(stats.maxPrice, 200);
    assert.equal(stats.volume30d, 8);
    assert.equal(stats.totalVolume, 8);
});

test('SqliteOfflineStore: obtained_at sorting, O(1) price lookup, counts, bulk prices, remove & compare', () => {
    const store = new SqliteOfflineStore({ dbPath: ':memory:' });
    assert.equal(store.isSqliteNative, true);

    store.upsertAccount({ id: 'acc1', username: 'MainUser', wikibidous_balance: 500, packs_remaining: 3 });
    store.upsertAccount({ id: 'acc2', username: 'AltUser', wikibidous_balance: 100, packs_remaining: 1 });

    const t1 = Date.parse('2026-01-10T10:00:00Z');
    const t2 = Date.parse('2026-02-15T10:00:00Z');

    store.ingestAccountInventory('acc1', [
        { id: 'uc1', card_id: 'cardA', title: 'Card A', rarity: 'UR', obtained_at: t1 },
        { id: 'uc2', card_id: 'cardA', title: 'Card A', rarity: 'UR', obtained_at: t2 },
        { id: 'uc3', card_id: 'cardB', title: 'Card B', rarity: 'R', obtained_at: t1 }
    ], true);

    store.ingestAccountInventory('acc2', [
        { id: 'uc4', card_id: 'cardC', title: 'Card C', rarity: 'SR', obtained_at: t1 },
        { id: 'uc5', card_id: 'cardC', title: 'Card C', rarity: 'SR', obtained_at: t2 }
    ], true);

    const acc1Col = store.getCollection({ accountId: 'acc1', includeAlts: false, mainAccountId: 'acc1' });
    assert.equal(acc1Col.length, 3);
    assert.equal(acc1Col.find(c => c.id === 'uc1').created_at, t1);
    assert.equal(acc1Col.find(c => c.id === 'uc2').created_at, t2);

    const counts = store.getAccountCardCounts();
    assert.equal(counts.get('acc1::cardA'), 2);
    assert.equal(counts.get('acc1::cardB'), 1);
    assert.equal(counts.get('acc2::cardC'), 2);

    store.upsertMarketPricesBulk([
        { card_id: 'cardA', rarity: 'UR', title: 'Card A', avgPrice: 333, median_price: 333 },
        { card_id: 'cardA', rarity: 'R', title: 'Card A', avgPrice: 45, median_price: 45 }
    ]);

    const rarityMap = store.getCardRarityPricesMap('cardA');
    assert.equal(rarityMap.UR.avgPrice, 333);
    assert.equal(rarityMap.R.avgPrice, 45);

    const comp = store.compareInventoriesFastPath('acc1', 'acc2', { minDuplicates: 2 });
    assert.equal(comp.countAtoB, 1);
    assert.equal(comp.candidatesAtoB[0].card_id, 'cardA');
    assert.equal(comp.countBtoA, 1);
    assert.equal(comp.candidatesBtoA[0].card_id, 'cardC');

    const removed = store.removeCardsByIds(['uc3']);
    assert.equal(removed.removed, 1);
    assert.equal(store.getAccountCardCounts().get('acc1::cardB'), undefined);

    store.close();
});

test('AutoTaggerService: evaluates AND/OR rules, duplicate counts, and guards unsafe regexes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-autotag-'));
    const cfgPath = path.join(tmpDir, 'auto-tagging-config.json');
    const store = new SqliteOfflineStore({ dbPath: ':memory:' });

    store.ingestAccountInventory('main', [
        { id: 'u1', card_id: 'c1', title: 'Marseille Port', rarity: 'UR' },
        { id: 'u2', card_id: 'c1', title: 'Marseille Port', rarity: 'UR' }
    ], true);

    const tagger = new AutoTaggerService({ configPath: cfgPath, sqliteStore: store });
    tagger.saveConfig({
        version: 1,
        tagGroups: [
            { id: 'grp_dup', name: 'Doublon', color: '#F2683A', bindings: { main: 'tag_main_dup' } },
            { id: 'grp_redos', name: 'SafeRegex', color: '#10b981', bindings: { main: 'tag_main_re' } }
        ],
        accountRoutes: [],
        rules: [
            {
                id: 'r1',
                name: 'Dupes Marseille',
                enabled: true,
                tagGroupId: 'grp_dup',
                rootGroup: {
                    type: 'group',
                    logic: 'AND',
                    children: [
                        { type: 'condition', field: 'title', operator: 'contains', value: 'Marseille' },
                        { type: 'condition', field: 'is_duplicate', operator: '=', value: 'true' }
                    ]
                }
            },
            {
                id: 'r2',
                name: 'ReDoS guard',
                enabled: true,
                tagGroupId: 'grp_redos',
                rootGroup: {
                    type: 'group',
                    logic: 'AND',
                    children: [
                        { type: 'condition', field: 'title', operator: 'regex', value: '(a+)+' }
                    ]
                }
            }
        ]
    });

    const evalRes = tagger.evaluateCards([
        { id: 'u2', user_card_id: 'u2', card_id: 'c1', account_id: 'main', title: 'Marseille Port', rarity: 'UR' },
        { id: 'u9', user_card_id: 'u9', card_id: 'c9', account_id: 'main', title: 'aaaaaaaaaaaaaaaaaaaa!', rarity: 'C' }
    ], { mainAccountId: 'main' });

    assert.deepEqual(evalRes.results[0].suggestedTagIds, ['tag_main_dup']);
    assert.deepEqual(evalRes.results[1].suggestedTagIds, []);

    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('LanTradeServer: enforces session token, strict CORS, payload validation, bounded proposals & stop()', async () => {
    const server = new LanTradeServer({
        port: 0,
        host: '127.0.0.1',
        getHostCatalog: async () => [{ id: 'uc1', user_card_id: 'uc1', card_id: 'c1', title: 'TestCard', rarity: 'R', price: 25 }],
        getHostAuth: () => ({ userId: 'host-1', username: 'HostTester' })
    });

    const status = await server.start();
    const baseUrl = `http://127.0.0.1:${server.port}`;
    try {
        assert.ok(status.lanUrl.includes(`?t=${server.sessionToken}`));
        assert.ok(Buffer.byteLength(status.lanUrl, 'utf8') <= 53);

        // 1. Unauthorized without token
        const unauth = await fetch(`${baseUrl}/api/lan/status`);
        assert.equal(unauth.status, 401);

        // 2. Authorized with X-Aether-Token header
        const authRes = await fetch(`${baseUrl}/api/lan/status`, {
            headers: { 'X-Aether-Token': server.sessionToken }
        });
        assert.equal(authRes.status, 200);
        const authData = await authRes.json();
        assert.equal(authData.ok, true);

        // 3. Reject untrusted CORS Origin
        const badCors = await fetch(`${baseUrl}/api/lan/status`, {
            headers: {
                'Origin': 'https://evil.example',
                'X-Aether-Token': server.sessionToken
            }
        });
        assert.equal(badCors.status, 403);
        assert.equal(badCors.headers.get('access-control-allow-origin'), null);

        // 4. Allow local CORS Origin
        const localOrigin = `http://127.0.0.1:${server.port}`;
        const goodCors = await fetch(`${baseUrl}/api/lan/status`, {
            headers: {
                'Origin': localOrigin,
                'X-Aether-Token': server.sessionToken
            }
        });
        assert.equal(goodCors.status, 200);
        assert.equal(goodCors.headers.get('access-control-allow-origin'), localOrigin);
        assert.equal(goodCors.headers.get('x-content-type-options'), 'nosniff');

        // 5. Reject invalid calculate payload
        const badCalc = await fetch(`${baseUrl}/api/lan/calculate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Aether-Token': server.sessionToken },
            body: JSON.stringify({ hostCards: 'not-an-array' })
        });
        assert.equal(badCalc.status, 400);

        // 6. Bound tradeProposals at 50
        for (let i = 0; i < 55; i++) {
            await server.createTradeProposal({
                username: `Peer${i}`,
                recipient_id: `peer-${i}`,
                requestedCards: [{ user_card_id: `uc_${i}`, card_id: `c_${i}`, title: 'Card', rarity: 'C' }],
                offeredCards: []
            });
        }
        assert.equal(server.tradeProposals.size, 50);
    } finally {
        await server.stop();
        assert.equal(server.server, null);
    }
});

test('UI core helpers: computeMinBid, sanitizeUrl, sanitizeColor', () => {
    assert.equal(computeMinBid({ base_amount: 20, bid_count: 0 }), 20);
    assert.equal(computeMinBid({ effective_bid: 100, bid_count: 1 }), 110);
    assert.equal(computeMinBid({ effective_bid: 5, bid_count: 1 }), 6);

    assert.equal(sanitizeUrl('https://wiki-masters.com/img.png'), 'https://wiki-masters.com/img.png');
    assert.equal(sanitizeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), '');

    assert.equal(sanitizeColor('#F2683A'), '#F2683A');
    assert.equal(sanitizeColor('#abc'), '#abc');
    assert.equal(sanitizeColor('red; background-image: url(https://evil.test)'), '#F2683A');
});

test('UI core state & regen: defaults to ALL accounts and handles live +1 regen / freezeRegen', () => {
    assert.equal(Aether.state.activeAccountId, 'ALL');
    assert.equal(Aether.isAllAccountsMode(), true);

    const baseTs = Date.UTC(2026, 0, 1, 12, 0, 0);
    const stats = {
        packs_remaining: 4,
        packs_last_regen_at: new Date(baseTs).toISOString()
    };

    // Avant 10 min : pas de +1
    const r0 = computePackRegen(stats, baseTs + 9 * 60 * 1000 + 59 * 1000);
    assert.equal(r0.effectivePacks, 4);
    assert.equal(r0.gained, 0);
    assert.equal(r0.shouldSync, false);

    // À 10 min exactes : +1 immédiat
    const r1 = computePackRegen(stats, baseTs + PACK_REGEN_MS);
    assert.equal(r1.effectivePacks, 5);
    assert.equal(r1.gained, 1);
    assert.equal(r1.shouldSync, true);

    // Pendant une rafale d'ouverture (freezeRegen = true) : ne rajoute pas +1 pour éviter les race conditions
    const rFrozen = computePackRegen(stats, baseTs + PACK_REGEN_MS * 2, { freezeRegen: true });
    assert.equal(rFrozen.effectivePacks, 4);
    assert.equal(rFrozen.gained, 0);
    assert.equal(rFrozen.shouldSync, false);

    // Plafonné à 10/10
    const rCap = computePackRegen(stats, baseTs + PACK_REGEN_MS * 20);
    assert.equal(rCap.effectivePacks, 10);
    assert.equal(rCap.label, 'Complet (10/10)');
});
