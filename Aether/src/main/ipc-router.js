// ============================================================================
// Aether Main Process : Central IPC Router (SQLite Fast-Path & Write-Through)
// Fichier : Aether/src/main/ipc-router.js
// ============================================================================

const { ipcMain } = require('electron');

function registerIpcHandlers(services) {
    const {
        mainWindow,
        sessionStore,
        supabaseClient,
        aetherApi,
        sqliteStore,
        altCascade,
        lanServer,
        tradeOptimizer,
        gachaStats,
        pricesCache
    } = services;

    const sendToUi = (channel, data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(channel, data);
        }
    };

    const getMainAccId = () => sessionStore.getMainAccount()?.id || 'main';
    const resolveAccId = (accountId) => {
        if (!accountId || accountId === 'main' || !sessionStore.accounts.has(accountId)) {
            return getMainAccId();
        }
        return accountId;
    };

    /**
     * Synchronise les inventaires depuis Supabase PostgREST et exécute un Write-Through
     * atomique (BEGIN IMMEDIATE ... COMMIT) dans SQLite.
     */
    async function syncInventoriesFromRemote({ accountId = null, unified = true } = {}) {
        const mainId = getMainAccId();
        const targetIds = unified
            ? Array.from(sessionStore.accounts.keys())
            : [accountId || mainId];

        for (const id of targetIds) {
            try {
                const rawCards = await supabaseClient.fetchUserInventory(id);
                if (Array.isArray(rawCards)) {
                    sqliteStore.ingestAccountInventory(id, rawCards, true);
                    const ctx = sessionStore.accounts.get(id);
                    if (ctx) {
                        ctx.cardsCache = sqliteStore.getCollection({
                            accountId: id,
                            includeAlts: true,
                            mainAccountId: mainId
                        });
                    }
                }
            } catch (err) {
                console.warn(`[IPC Sync] Ignoré pour ${id}:`, err.message);
            }
        }

        const cards = sqliteStore.getCollection({
            accountId: unified ? 'ALL' : (accountId || mainId),
            includeAlts: unified,
            mainAccountId: mainId
        });
        const stats = gachaStats.computeCompletionAndOdds(cards, {}, 0);
        return { cards, stats, fromCache: false };
    }

    // Push temps réel vers les Bulles Flottantes HUD
    lanServer.on('trade-proposal-received', (proposal) => {
        sendToUi('hud:lan-proposal', proposal);
    });
    lanServer.on('colleague-connected', (info) => {
        sendToUi('hud:lan-colleague', info);
    });
    sessionStore.on('auth-updated', () => {
        sendToUi('hud:accounts-updated', sessionStore.getAllAccountsSummary());
    });

    // ========================================================================
    // 1. HANDLERS STORAGE SQLITE (FAST-PATH 0 MS)
    // ========================================================================

    ipcMain.handle('storage:get-collection', async (_, { accountId = 'ALL', includeAlts = true } = {}) => {
        const mainId = getMainAccId();
        const cards = sqliteStore.getCollection({
            accountId,
            includeAlts,
            mainAccountId: mainId
        });
        const sqliteStats = sqliteStore.getStats({ accountId });
        return { cards, stats: sqliteStats, fromCache: true };
    });

    ipcMain.handle('collection:get-all', async (_, options = {}) => {
        const mainId = getMainAccId();
        const cards = sqliteStore.getCollection({
            accountId: options.accountId || 'ALL',
            includeAlts: options.includeAlts ?? true,
            mainAccountId: mainId
        });
        const stats = gachaStats.computeCompletionAndOdds(cards, {}, 0);
        return { cards, stats, fromCache: true };
    });

    ipcMain.handle('storage:get-duplicates', async (_, { accountId = 'ALL' } = {}) => {
        return sqliteStore.getDuplicates({ accountId });
    });

    ipcMain.handle('storage:search', async (_, filterParams = {}) => {
        const mainId = getMainAccId();
        const cards = sqliteStore.search({
            ...filterParams,
            mainAccountId: mainId
        });
        return { cards, count: cards.length };
    });

    ipcMain.handle('storage:get-stats', async (_, { accountId = 'ALL' } = {}) => {
        return sqliteStore.getStats({ accountId });
    });

    ipcMain.handle('storage:compare-fastpath', async (_, { accountIdA, accountIdB, minDuplicates = 2 } = {}) => {
        return sqliteStore.compareInventoriesFastPath(accountIdA, accountIdB, { minDuplicates });
    });

    // ========================================================================
    // 2. COMPTES & SESSIONS (AVEC PERSISTANCE SQLITE DES BALANCES)
    // ========================================================================

    ipcMain.handle('accounts:list', async () => {
        for (const [accId, ctx] of sessionStore.accounts.entries()) {
            await sessionStore.extractAuth(accId);
            try {
                const res = await supabaseClient.syncProfilePacks(accId);
                sqliteStore.upsertAccount({
                    id: accId,
                    username: ctx.authCache?.username || ctx.label,
                    wikibidous_balance: res?.wikibidous_balance ?? ctx.stats?.wikibidous_balance ?? 0,
                    packs_remaining: res?.packs_remaining ?? ctx.stats?.packs_remaining ?? 0
                });
            } catch (_) {}
        }
        return sessionStore.getAllAccountsSummary();
    });

    ipcMain.handle('accounts:login', async (_, accountId) => {
        await sessionStore.openAuthModal(accountId, mainWindow);
        try {
            const res = await supabaseClient.syncProfilePacks(accountId);
            const ctx = sessionStore.accounts.get(accountId);
            sqliteStore.upsertAccount({
                id: accountId,
                username: ctx?.authCache?.username || ctx?.label || accountId,
                wikibidous_balance: res?.wikibidous_balance ?? 0,
                packs_remaining: res?.packs_remaining ?? 0
            });
        } catch (_) {}
        return sessionStore.getAllAccountsSummary();
    });

    ipcMain.handle('accounts:add', async (_, { id, label }) => {
        const ctx = sessionStore.registerAccount(id, { isMain: false, label });
        sqliteStore.upsertAccount({
            id: ctx.id,
            username: ctx.label,
            wikibidous_balance: 0,
            packs_remaining: 0
        });
        return sessionStore.getAllAccountsSummary();
    });

    ipcMain.handle('turnstile:solve', async (_, accountId = 'main') => {
        return await aetherApi.solveTurnstileAndVerify(resolveAccId(accountId));
    });

    // ========================================================================
    // 3. TIRAGES & OUVERTURE DE PACKS (INGESTION DIFFÉRENTIELLE IMMÉDIATE)
    // ========================================================================

    ipcMain.handle('packs:sync-all', async () => {
        let totalPacks = 0;
        let totalWb = 0;
        for (const [accId, ctx] of sessionStore.accounts.entries()) {
            try {
                const res = await supabaseClient.syncProfilePacks(accId);
                const packs = Number(res?.packs_remaining || 0);
                const wb = Number(res?.wikibidous_balance || 0);
                totalPacks += packs;
                totalWb += wb;

                sqliteStore.upsertAccount({
                    id: accId,
                    username: ctx.authCache?.username || ctx.label,
                    wikibidous_balance: wb,
                    packs_remaining: packs
                });
            } catch (_) {
                totalPacks += Number(ctx.stats?.packs_remaining || 0);
                totalWb += Number(ctx.stats?.wikibidous_balance || 0);
            }
        }
        return { totalPacks, totalWb, accounts: sessionStore.getAllAccountsSummary() };
    });

    ipcMain.handle('packs:open', async (_, { accountId = 'main', count = 1 }) => {
        const targetAccId = resolveAccId(accountId);
        const pulls = [];
        const mainId = getMainAccId();

        for (let i = 0; i < count; i++) {
            if (i > 0) {
                // Cadence humaine sécurisée conforme au manifest (min 2800ms + variation aléatoire) pour éviter tout 429
                const jitter = Math.floor(Math.random() * 800) + 400; // 400 à 1200ms
                await new Promise(r => setTimeout(r, 2800 + jitter));
            }
            const res = await aetherApi.openPack(targetAccId);
            pulls.push(res);

            // Ingestion différentielle immédiate dans SQLite + mise à jour du compte
            if (Array.isArray(res?.cards) && res.cards.length > 0) {
                sqliteStore.ingestPulledCards(targetAccId, res.cards);
            }

            const ctx = sessionStore.accounts.get(targetAccId);
            if (ctx) {
                if (typeof res?.packs_remaining === 'number') {
                    ctx.stats.packs_remaining = res.packs_remaining;
                }
                sqliteStore.upsertAccount({
                    id: targetAccId,
                    username: ctx.authCache?.username || ctx.label,
                    wikibidous_balance: ctx.stats?.wikibidous_balance ?? 0,
                    packs_remaining: ctx.stats?.packs_remaining ?? 0
                });
                ctx.cardsCache = sqliteStore.getCollection({
                    accountId: targetAccId,
                    includeAlts: true,
                    mainAccountId: mainId
                });
            }

            sendToUi('packs:pull-progress', { current: i + 1, total: count, lastPull: res });
            if (res.packs_remaining <= 0) break;
        }
        return pulls;
    });

    // ========================================================================
    // 4. COLLECTION, TAGS & DÉFAUSSE EXPRESS (FAST-PATH + BACKGROUND SYNC)
    // ========================================================================

    ipcMain.handle('collection:fetch', async (_, { accountId = 'main', unified = true, forceRemote = false } = {}) => {
        const mainId = getMainAccId();
        const targetAccId = resolveAccId(accountId);
        const cachedCards = sqliteStore.getCollection({
            accountId: unified ? 'ALL' : targetAccId,
            includeAlts: unified,
            mainAccountId: mainId
        });

        // Fast-Path 0 ms : Si le cache SQLite contient déjà les cartes et qu'on ne force pas l'appel réseau,
        // on répond en 0 ms et on lance la synchronisation Supabase en tâche de fond.
        if (!forceRemote && cachedCards.length > 0) {
            const stats = gachaStats.computeCompletionAndOdds(cachedCards, {}, 0);

            setImmediate(async () => {
                try {
                    const fresh = await syncInventoriesFromRemote({ accountId: targetAccId, unified });
                    sendToUi('storage:collection-synced', fresh);
                } catch (_) {}
            });

            return { cards: cachedCards, stats, fromCache: true };
        }

        // Premier lancement (SQLite vide) ou synchronisation forcée
        return await syncInventoriesFromRemote({ accountId: targetAccId, unified });
    });

    ipcMain.handle('collection:bulk-discard', async (_, { accountId = 'main', cardIds = [] }) => {
        const targetAccId = resolveAccId(accountId);
        const res = await aetherApi.bulkDiscardCards(targetAccId, cardIds);

        // Suppression atomique immédiate dans SQLite
        sqliteStore.removeCardsByIds(cardIds);

        const mainId = getMainAccId();
        const ctx = sessionStore.accounts.get(targetAccId);
        if (ctx) {
            ctx.cardsCache = sqliteStore.getCollection({
                accountId: targetAccId,
                includeAlts: true,
                mainAccountId: mainId
            });
        }
        return res;
    });

    ipcMain.handle('collection:apply-tags', async (_, { accountId = 'main', assignments }) => {
        return await supabaseClient.applyTagsBulk(resolveAccId(accountId), assignments);
    });

    // ========================================================================
    // 5. AMIS, SMART TRADES & TEST LOCAL INTER-ALTS
    // ========================================================================

    let cachedMainFriends = null;
    let friendsCacheTime = 0;

    async function fetchMainAccountFriends(force = false) {
        const now = Date.now();
        if (!force && cachedMainFriends && (now - friendsCacheTime < 60000)) {
            return cachedMainFriends;
        }
        const mainCtx = sessionStore.getMainAccount();
        const mainId = mainCtx?.id || 'main';
        const myUsername = (mainCtx?.authCache?.username || mainCtx?.label || '420askaat').toLowerCase();
        try {
            const res = await aetherApi.getFriends(mainId);
            const rawList = res?.friendships || (Array.isArray(res) ? res : []);
            cachedMainFriends = rawList
                .filter(f => f.status === 'accepted')
                .map(f => {
                    const isReqMe = (f.requester?.username || '').toLowerCase() === myUsername;
                    const friend = isReqMe ? f.addressee : f.requester;
                    return {
                        id: friend?.id || 'unknown',
                        username: friend?.username || 'Inconnu',
                        avatar_url: friend?.avatar_url || null,
                        friendshipId: f.id
                    };
                });
            friendsCacheTime = now;
            return cachedMainFriends;
        } catch (err) {
            console.warn('[Friends] Erreur récupération amis 420askaat:', err.message);
            return cachedMainFriends || [];
        }
    }

    ipcMain.handle('friends:get-main-friends', async (_, { force = false } = {}) => {
        return await fetchMainAccountFriends(force);
    });

    ipcMain.handle('friends:verify-pseudo', async (_, pseudo) => {
        const clean = String(pseudo || '').trim().toLowerCase();
        if (!clean) {
            return { verified: false, error: 'Veuillez saisir un pseudo.' };
        }

        // 1. Vérification dans la liste d'amis officielle de 420askaat
        const friends = await fetchMainAccountFriends(false);
        const match = friends.find(f => (f.username || '').toLowerCase() === clean);
        if (match) {
            return {
                verified: true,
                friend: match,
                source: 'main_friends_list',
                message: `✅ Ami vérifié dans la liste de 420askaat (${match.username})`
            };
        }

        // 2. Vérification parmi les comptes alts locaux enregistrés
        const accounts = Array.from(sessionStore.accounts.values());
        const altMatch = accounts.find(a =>
            (a.authCache?.username || a.label || a.username || '').toLowerCase() === clean
        );
        if (altMatch) {
            return {
                verified: true,
                friend: {
                    id: altMatch.authCache?.userId || altMatch.id,
                    username: altMatch.authCache?.username || altMatch.label || altMatch.username,
                    avatar_url: null,
                    isLocalAlt: true
                },
                source: 'local_alt_registered',
                message: `✅ Compte Alt local reconnu (${altMatch.label || altMatch.username})`
            };
        }

        return {
            verified: false,
            error: `Le pseudo "${pseudo}" n'a pas été trouvé dans la liste d'amis de 420askaat.`
        };
    });

    ipcMain.handle('trades:compare-local-accounts', async (_, { sourceAccountId, targetAccountId }) => {
        const accA = sessionStore.accounts.get(sourceAccountId) || sessionStore.getMainAccount();
        const accB = sessionStore.accounts.get(targetAccountId);
        if (!accA || !accB) {
            throw new Error('Comptes spécifiés introuvables.');
        }

        const cardsA = sqliteStore.getCollection({ accountId: accA.id, includeAlts: false });
        const cardsB = sqliteStore.getCollection({ accountId: accB.id, includeAlts: false });

        const winWinProposal = tradeOptimizer.computeWinWinProposal(cardsA, cardsB, { maxItemsTotal: 100 });
        const fastPath = sqliteStore.compareInventoriesFastPath(accA.id, accB.id);

        return {
            sourceAccount: {
                id: accA.id,
                username: accA.authCache?.username || accA.label || accA.username,
                cardsCount: cardsA.length
            },
            targetAccount: {
                id: accB.id,
                username: accB.authCache?.username || accB.label || accB.username,
                cardsCount: cardsB.length
            },
            winWinProposal,
            fastPath
        };
    });

    ipcMain.handle('trades:execute-alt-trade', async (_, { sourceAccountId, tradePayload, simulate = false }) => {
        if (simulate) {
            return {
                ok: true,
                simulated: true,
                itemsCount: tradePayload?.items?.length || 0,
                initiatorWb: tradePayload?.initiator_wikibidous || 0,
                recipientWb: tradePayload?.recipient_wikibidous || 0,
                message: `Simulation locale réussie : ${tradePayload?.items?.length || 0} cartes prêtes à l'échange sans altération du compte.`
            };
        }
        return await aetherApi.createTrade(sourceAccountId, tradePayload);
    });

    // ========================================================================
    // 6. HUB WI-FI LOCAL & CASCADE FURTIVE
    // ========================================================================

    ipcMain.handle('lan:status', async () => await lanServer.getStatus());
    ipcMain.handle('lan:cafe-matrix', async () => await lanServer.getCafeSessionMatrix());
    ipcMain.handle('lan:execute-proposal', async (_, proposalId) => {
        const proposal = lanServer.tradeProposals.get(proposalId);
        if (!proposal) throw new Error('Proposition introuvable.');
        if (proposal.cascadeSequence) {
            return await altCascade.executeCascadeSequence(proposal.cascadeSequence, (progress) => {
                sendToUi('hud:cascade-progress', progress);
            });
        }
        return await aetherApi.createTrade(getMainAccId(), proposal.officialTradePayload);
    });

    // ========================================================================
    // 7. MARCHÉ & VENTE AUTO -70% (AVEC MISE EN CACHE DES PRIX SQLITE)
    // ========================================================================

    ipcMain.handle('market:list', async (_, params) => {
        const res = await aetherApi.getMarketplace(getMainAccId(), params);
        const list = Array.isArray(res) ? res : (res?.auctions || res?.items || []);

        const pricesToPersist = [];
        for (const auc of list) {
            const card = auc.card || auc.user_card?.card || auc;
            const cid = card?.id || auc.card_id;
            const avg = Number(auc.average_price || card?.average_price || 0);
            if (cid && avg > 0) {
                pricesCache[cid] = Math.round(avg);
                pricesToPersist.push({
                    card_id: cid,
                    title: card?.title || card?.wikipedia_title || '',
                    median_price: Math.round(avg)
                });
            }
        }
        if (pricesToPersist.length > 0) {
            sqliteStore.upsertMarketPricesBulk(pricesToPersist);
        }

        return res;
    });

    ipcMain.handle('market:bid', async (_, { auctionId, amount }) => {
        return await aetherApi.placeBid(getMainAccId(), auctionId, amount);
    });

    ipcMain.handle('market:flash-sell', async (_, payload) => {
        const res = await aetherApi.createFlashSaleMinus70(getMainAccId(), payload);
        if (payload?.userCardId) {
            sqliteStore.removeCardsByIds([payload.userCardId]);
        }
        return res;
    });

    ipcMain.handle('market:price-history', async (_, { accountId, cardId, title = '', rarity = null } = {}) => {
        const enriched = await aetherApi.getEnrichedCardPrice(resolveAccId(accountId), cardId, rarity);
        if (cardId && enriched?.avgPrice > 0) {
            pricesCache[cardId] = enriched.avgPrice;
            sqliteStore.upsertMarketPrice(cardId, title, enriched);
        }
        return enriched;
    });

    ipcMain.handle('market:mine', async (_, { accountId } = {}) => {
        return await aetherApi.getMarketplaceMine(resolveAccId(accountId));
    });

    ipcMain.handle('market:detail', async (_, { accountId, auctionId } = {}) => {
        return await aetherApi.getAuctionDetail(resolveAccId(accountId), auctionId);
    });

    ipcMain.handle('market:reprice', async (_, { accountId, auctionId, newBaseAmount } = {}) => {
        return await aetherApi.repriceAuction(resolveAccId(accountId), auctionId, newBaseAmount);
    });

    ipcMain.handle('market:settle', async (_, { accountId, auctionId } = {}) => {
        return await aetherApi.settleAuction(resolveAccId(accountId), auctionId);
    });

    ipcMain.handle('market:cancel', async (_, { accountId, auctionId } = {}) => {
        return await aetherApi.cancelAuction(resolveAccId(accountId), auctionId);
    });

    ipcMain.handle('cards:search-global', async (_, { accountId, ...params } = {}) => {
        return await aetherApi.searchGlobalCards(resolveAccId(accountId), params);
    });

    ipcMain.handle('notifications:list', async (_, { accountId } = {}) => {
        return await aetherApi.getNotifications(resolveAccId(accountId));
    });

    ipcMain.handle('wikibidous:balance', async (_, { accountId } = {}) => {
        return await aetherApi.getWikibidousBalance(resolveAccId(accountId));
    });

    ipcMain.handle('trades:respond', async (_, { accountId, tradeId, action } = {}) => {
        return await aetherApi.respondToTrade(resolveAccId(accountId), tradeId, action);
    });

    ipcMain.handle('trades:list', async (_, { accountId, active = true } = {}) => {
        return await aetherApi.getTrades(resolveAccId(accountId), { active });
    });

    ipcMain.handle('tags:list', async (_, { accountId } = {}) => {
        return await supabaseClient.fetchUserTags(resolveAccId(accountId));
    });

    ipcMain.handle('tags:create', async (_, { accountId, name, color = '#f59e0b' } = {}) => {
        return await supabaseClient.createTag(resolveAccId(accountId), { name, color });
    });
}

module.exports = { registerIpcHandlers };