// ============================================================================
// Aether Main Process : Central IPC Router (SQLite Fast-Path & Write-Through)
// Fichier : Aether/src/main/ipc-router.js
// ============================================================================

const { ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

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
        autoTagger,
        pricesCache,
        accountsStoragePath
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

    const openingLocks = new Set();
    let activeSyncPromise = null;
    let lastBgSyncAt = 0;

    function persistAccountsToDisk() {
        if (!accountsStoragePath) return;
        const dir = path.dirname(accountsStoragePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const payload = Array.from(sessionStore.accounts.values()).map(ctx => ({
            id: ctx.id,
            label: ctx.label,
            username: ctx.authCache?.username || ctx.username || ctx.label,
            userId: ctx.authCache?.userId || ctx.configuredUserId || null,
            role: ctx.isMain ? 'Principal' : 'Secondaire'
        }));
        const tmpPath = `${accountsStoragePath}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
        fs.renameSync(tmpPath, accountsStoragePath);
    }

    /**
     * Synchronise les inventaires depuis Supabase PostgREST et exécute un Write-Through
     * atomique (BEGIN IMMEDIATE ... COMMIT) dans SQLite (coalescé par verrou).
     */
    async function syncInventoriesFromRemote({ accountId = null, unified = true } = {}) {
        if (activeSyncPromise) {
            return await activeSyncPromise;
        }

        const run = async () => {
            lastBgSyncAt = Date.now();
            const mainId = getMainAccId();
            const targetIds = unified
                ? Array.from(sessionStore.accounts.keys())
                : [accountId || mainId];

            for (const id of targetIds) {
                if (openingLocks.has(id)) continue;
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
        };

        activeSyncPromise = run().finally(() => {
            activeSyncPromise = null;
        });
        return await activeSyncPromise;
    }

    // Push temps réel vers l'UI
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
    // 1. COMPTES & SESSIONS (AVEC PERSISTANCE SQLITE DES BALANCES)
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
        const targetId = resolveAccId(accountId);
        await sessionStore.openAuthModal(targetId, mainWindow);
        try {
            const res = await supabaseClient.syncProfilePacks(targetId);
            const ctx = sessionStore.accounts.get(targetId);
            sqliteStore.upsertAccount({
                id: targetId,
                username: ctx?.authCache?.username || ctx?.label || targetId,
                wikibidous_balance: res?.wikibidous_balance ?? 0,
                packs_remaining: res?.packs_remaining ?? 0
            });
        } catch (_) {}
        return sessionStore.getAllAccountsSummary();
    });

    ipcMain.handle('accounts:add', async (_, payload = {}) => {
        const id = String(payload?.id || '').trim();
        const label = String(payload?.label || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
            throw new Error('Identifiant de compte invalide.');
        }
        if (!label) {
            throw new Error('Le nom du compte est requis.');
        }
        const ctx = sessionStore.registerAccount(id, { isMain: false, label });
        sqliteStore.upsertAccount({
            id: ctx.id,
            username: ctx.label,
            wikibidous_balance: 0,
            packs_remaining: 0
        });
        persistAccountsToDisk();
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
            if (openingLocks.has(accId)) {
                totalPacks += Number(ctx.stats?.packs_remaining || 0);
                totalWb += Number(ctx.stats?.wikibidous_balance || 0);
                continue;
            }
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

    ipcMain.handle('packs:open', async (_, { accountId = 'main', count = 1 } = {}) => {
        const targetAccId = resolveAccId(accountId);
        const parsedCount = Math.floor(Number(count));
        if (!Number.isFinite(parsedCount) || parsedCount < 1 || parsedCount > 50) {
            throw new Error('Nombre de paquets invalide (1 à 50).');
        }
        if (openingLocks.has(targetAccId)) {
            throw new Error('Ouverture déjà en cours pour ce compte.');
        }

        openingLocks.add(targetAccId);
        const pulls = [];
        const mainId = getMainAccId();

        try {
            for (let i = 0; i < parsedCount; i++) {
                if (i > 0) {
                    // Cadence humaine sécurisée conforme au manifest (min 2800ms + variation aléatoire) pour éviter tout 429
                    const jitter = Math.floor(Math.random() * 800) + 400; // 400 à 1200ms
                    await new Promise(r => setTimeout(r, 2800 + jitter));
                }
                const res = await aetherApi.openPack(targetAccId);

                // Résolution des user_card_id physiques via owned_copies pour le tagging immédiat et SQLite
                if (Array.isArray(res?.cards) && res.cards.length > 0) {
                    const ownedCopies = Array.isArray(res.owned_copies) ? res.owned_copies : [];
                    const usedCopyIds = new Set();
                    res.cards = res.cards.map(rawCard => {
                        const cardId = rawCard.card_id || rawCard.id;
                        const matches = ownedCopies.filter(cp => cp.card_id === cardId || cp.id === rawCard.user_card_id);
                        const unusedMatch = matches.find(cp => !usedCopyIds.has(cp.id)) || matches[0] || null;
                        if (unusedMatch?.id) usedCopyIds.add(unusedMatch.id);
                        const resolvedUcid = rawCard.user_card_id || unusedMatch?.id || rawCard.id;
                        return {
                            ...rawCard,
                            card_id: cardId,
                            user_card_id: resolvedUcid,
                            is_shiny: Boolean(rawCard.is_shiny || unusedMatch?.is_shiny),
                            owned_copies_count: matches.length
                        };
                    });
                    sqliteStore.ingestPulledCards(targetAccId, res.cards);
                }
                pulls.push(res);

                const ctx = sessionStore.accounts.get(targetAccId);
                if (ctx) {
                    ctx.stats = ctx.stats || {};
                    const prevPacks = Number(ctx.stats.packs_remaining ?? 0);
                    if (typeof res?.packs_remaining === 'number') {
                        ctx.stats.packs_remaining = Math.max(0, res.packs_remaining);
                    } else {
                        ctx.stats.packs_remaining = Math.max(0, prevPacks - 1);
                    }
                    if (res?.packs_last_regen_at) {
                        ctx.stats.packs_last_regen_at = res.packs_last_regen_at;
                    } else if (ctx.stats.packs_remaining < 10 && (prevPacks >= 10 || !ctx.stats.packs_last_regen_at)) {
                        ctx.stats.packs_last_regen_at = new Date().toISOString();
                    }
                    if (typeof res?.wikibidous_balance === 'number') {
                        ctx.stats.wikibidous_balance = res.wikibidous_balance;
                    }
                    if (typeof res?.pity_counter === 'number') {
                        ctx.stats.pity_counter = res.pity_counter;
                    }
                    sqliteStore.upsertAccount({
                        id: targetAccId,
                        username: ctx.authCache?.username || ctx.label,
                        wikibidous_balance: ctx.stats?.wikibidous_balance ?? 0,
                        packs_remaining: ctx.stats?.packs_remaining ?? 0
                    });
                }

                sendToUi('packs:pull-progress', {
                    accountId: targetAccId,
                    current: i + 1,
                    total: parsedCount,
                    packsRemaining: typeof res?.packs_remaining === 'number'
                        ? Math.max(0, res.packs_remaining)
                        : (typeof ctx?.stats?.packs_remaining === 'number' ? ctx.stats.packs_remaining : null),
                    packsLastRegenAt: res?.packs_last_regen_at || ctx?.stats?.packs_last_regen_at || null,
                    wikibidousBalance: typeof res?.wikibidous_balance === 'number' ? res.wikibidous_balance : null,
                    pityCounter: typeof res?.pity_counter === 'number' ? res.pity_counter : null,
                    lastPull: res
                });
                if (typeof res?.packs_remaining === 'number' && res.packs_remaining <= 0) break;
            }
            return pulls;
        } finally {
            openingLocks.delete(targetAccId);
            const ctx = sessionStore.accounts.get(targetAccId);
            if (ctx) {
                ctx.cardsCache = sqliteStore.getCollection({
                    accountId: targetAccId,
                    includeAlts: true,
                    mainAccountId: mainId
                });
            }
        }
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
        // on répond en 0 ms et on lance la synchronisation Supabase en tâche de fond (coalescée + cooldown 15s).
        if (!forceRemote && cachedCards.length > 0) {
            const stats = gachaStats.computeCompletionAndOdds(cachedCards, {}, 0);

            if (!activeSyncPromise && openingLocks.size === 0 && (Date.now() - lastBgSyncAt >= 15000)) {
                setImmediate(async () => {
                    try {
                        const fresh = await syncInventoriesFromRemote({ accountId: targetAccId, unified });
                        sendToUi('storage:collection-synced', fresh);
                    } catch (_) {}
                });
            }

            return { cards: cachedCards, stats, fromCache: true };
        }

        // Premier lancement (SQLite vide) ou synchronisation forcée
        return await syncInventoriesFromRemote({ accountId: targetAccId, unified });
    });

    ipcMain.handle('collection:bulk-discard', async (_, { accountId = 'main', cardIds = [] } = {}) => {
        if (!Array.isArray(cardIds) || cardIds.length === 0) {
            throw new Error('Aucune carte sélectionnée pour le recyclage.');
        }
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

    ipcMain.handle('collection:apply-tags', async (_, { accountId = 'main', assignments = [] } = {}) => {
        if (!Array.isArray(assignments)) throw new Error('assignments invalide.');
        return await supabaseClient.applyTagsBulk(resolveAccId(accountId), assignments);
    });

    ipcMain.handle('collection:remove-tags', async (_, { accountId = 'main', assignments = [] } = {}) => {
        if (!Array.isArray(assignments)) throw new Error('assignments invalide.');
        return await supabaseClient.removeTagsBulk(resolveAccId(accountId), assignments);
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
        const myUsername = (mainCtx?.authCache?.username || mainCtx?.username || mainCtx?.label || '').toLowerCase();
        try {
            const res = await aetherApi.getFriends(mainId);
            const rawList = res?.friendships || (Array.isArray(res) ? res : []);
            cachedMainFriends = rawList
                .filter(f => f.status === 'accepted')
                .map(f => {
                    const isReqMe = myUsername && (f.requester?.username || '').toLowerCase() === myUsername;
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
            console.warn('[Friends] Erreur récupération amis:', err.message);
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

        const mainCtx = sessionStore.getMainAccount();
        const mainLabel = mainCtx?.authCache?.username || mainCtx?.username || mainCtx?.label || 'Compte Principal';

        // 1. Vérification dans la liste d'amis officielle du compte principal
        const friends = await fetchMainAccountFriends(false);
        const match = friends.find(f => (f.username || '').toLowerCase() === clean);
        if (match) {
            return {
                verified: true,
                friend: match,
                source: 'main_friends_list',
                message: `✅ Ami vérifié dans la liste de ${mainLabel} (${match.username})`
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
            error: `Le pseudo "${pseudo}" n'a pas été trouvé dans la liste d'amis de ${mainLabel}.`
        };
    });

    ipcMain.handle('trades:compare-local-accounts', async (_, { sourceAccountId, targetAccountId } = {}) => {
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

    ipcMain.handle('trades:execute-alt-trade', async (_, { sourceAccountId, tradePayload, simulate = false } = {}) => {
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
        return await aetherApi.createTrade(resolveAccId(sourceAccountId), tradePayload);
    });

    // ========================================================================
    // 6. HUB WI-FI LOCAL & CASCADE FURTIVE
    // ========================================================================

    ipcMain.handle('lan:status', async () => await lanServer.getStatus());
    ipcMain.handle('lan:cafe-matrix', async () => await lanServer.getCafeSessionMatrix());
    ipcMain.handle('lan:execute-proposal', async (_, proposalId) => {
        const proposal = lanServer.tradeProposals.get(proposalId);
        if (!proposal) throw new Error('Proposition introuvable.');
        if (proposal.status === 'executing') throw new Error('Proposition déjà en cours d\'exécution.');
        const prevStatus = proposal.status;
        proposal.status = 'executing';
        try {
            const res = proposal.cascadeSequence
                ? await altCascade.executeCascadeSequence(proposal.cascadeSequence, (progress) => {
                    sendToUi('hud:cascade-progress', progress);
                })
                : await aetherApi.createTrade(getMainAccId(), proposal.officialTradePayload);
            lanServer.tradeProposals.delete(proposalId);
            return res;
        } catch (err) {
            proposal.status = prevStatus;
            throw err;
        }
    });

    // ========================================================================
    // 7. MARCHÉ & VENTE AUTO -70% (AVEC MISE EN CACHE DES PRIX SQLITE)
    // ========================================================================

    function syncPricesCacheFromCard(cardId, statsByRarity = {}) {
        const cid = String(cardId || '').trim();
        if (!cid || !pricesCache || !statsByRarity || typeof statsByRarity !== 'object') return;
        for (const [rKey, st] of Object.entries(statsByRarity)) {
            const normR = String(rKey || '').trim().toUpperCase();
            if (!normR) continue;
            const avg = Math.max(0, Math.round(Number(st?.avgPrice ?? st?.avg_price ?? 0)));
            pricesCache[`${cid}::${normR}`] = avg;
        }
    }

    ipcMain.handle('market:list', async (_, params) => {
        const res = await aetherApi.getMarketplace(getMainAccId(), params);
        const list = Array.isArray(res) ? res : (res?.auctions || res?.items || []);

        const pricesToPersist = [];
        for (const auc of list) {
            const card = auc.card || auc.user_card?.card || auc;
            const cid = card?.id || auc.card_id;
            const title = card?.title || card?.wikipedia_title || '';
            const rarity = String(card?.rarity || auc.rarity || '').trim().toUpperCase();
            const avg = Number(auc.average_price || card?.average_price || 0);
            if (cid && avg > 0) {
                const rounded = Math.round(avg);
                if (rarity) {
                    pricesCache[`${cid}::${rarity}`] = rounded;
                } else {
                    pricesCache[cid] = rounded;
                }
                pricesToPersist.push({
                    card_id: cid,
                    rarity,
                    title,
                    median_price: rounded,
                    avgPrice: rounded
                });
            }
        }
        if (pricesToPersist.length > 0) {
            sqliteStore.upsertMarketPricesBulk(pricesToPersist);
        }

        return res;
    });

    ipcMain.handle('market:bid', async (_, { accountId, auctionId, amount } = {}) => {
        const aucId = String(auctionId || '').trim();
        const bidAmount = Math.round(Number(amount));
        if (!aucId) throw new Error('auctionId requis.');
        if (!Number.isFinite(bidAmount) || bidAmount <= 0) {
            throw new Error('Montant d\'enchère invalide.');
        }
        return await aetherApi.placeBid(resolveAccId(accountId), aucId, bidAmount);
    });

    ipcMain.handle('market:flash-sell', async (_, payload = {}) => {
        const targetAccId = resolveAccId(payload?.accountId);
        const res = await aetherApi.createFlashSaleMinus70(targetAccId, payload);
        if (payload?.userCardId) {
            sqliteStore.removeCardsByIds([payload.userCardId]);
            const ctx = sessionStore.accounts.get(targetAccId);
            if (ctx) {
                ctx.cardsCache = sqliteStore.getCollection({
                    accountId: targetAccId,
                    includeAlts: true,
                    mainAccountId: getMainAccId()
                });
            }
        }
        return res;
    });

    ipcMain.handle('market:price-history', async (_, { accountId, cardId, title = '', rarity = null } = {}) => {
        const enriched = await aetherApi.getEnrichedCardPrice(resolveAccId(accountId), cardId, rarity);
        if (cardId) {
            sqliteStore.upsertCardPriceHistory(cardId, title, enriched, rarity);
            syncPricesCacheFromCard(cardId, enriched?.statsByRarity || {});
            if (rarity) {
                const normR = String(rarity).trim().toUpperCase();
                pricesCache[`${String(cardId).trim()}::${normR}`] = Math.max(0, Math.round(Number(enriched?.avgPrice || 0)));
            }
            if (enriched?.avgPrice > 0) {
                pricesCache[cardId] = enriched.avgPrice;
            }
        }
        return enriched;
    });

    ipcMain.handle('market:card-price-lite', async (_, { accountId, cardId, title = '', rarity = null, forceRefresh = false, ttlMs = 12 * 60 * 60 * 1000 } = {}) => {
        const cid = String(cardId || '').trim();
        const cleanRarity = rarity ? String(rarity).trim().toUpperCase() : null;
        if (!cid) throw new Error('cardId requis.');

        if (!forceRefresh && cleanRarity) {
            const cached = sqliteStore.getFreshMarketPrice(cid, cleanRarity, ttlMs);
            if (cached) {
                const avgPrice = cached.has_sales && Number(cached.avg_price || 0) > 0 ? Number(cached.avg_price) : 0;
                return {
                    cardId: cid,
                    rarity: cleanRarity,
                    avgPrice,
                    minPrice: Number(cached.min_price || 0),
                    maxPrice: Number(cached.max_price || 0),
                    volume30d: Number(cached.volume_30d || 0),
                    totalVolume: Number(cached.total_volume || 0),
                    priceSource: avgPrice > 0 ? 'market' : 'no_sales',
                    statsByRarity: sqliteStore.getCardRarityPricesMap(cid),
                    updatedAt: Number(cached.updated_at || 0),
                    fromCache: true
                };
            }
        }

        const hist = await aetherApi.getCardPriceHistory(resolveAccId(accountId), cid, cleanRarity);
        sqliteStore.upsertCardPriceHistory(cid, title, hist, cleanRarity);
        syncPricesCacheFromCard(cid, hist.statsByRarity);

        const resolvedRarity = cleanRarity || hist.rarity || null;
        const avgPrice = Math.max(0, Math.round(Number(hist.avgPrice || 0)));
        if (resolvedRarity) {
            pricesCache[`${cid}::${resolvedRarity}`] = avgPrice;
        }

        return {
            cardId: cid,
            rarity: resolvedRarity,
            avgPrice,
            minPrice: hist.minPrice,
            maxPrice: hist.maxPrice,
            volume30d: hist.volume30d,
            totalVolume: hist.totalVolume,
            priceSource: avgPrice > 0 ? 'market' : 'no_sales',
            statsByRarity: sqliteStore.getCardRarityPricesMap(cid),
            computedAt: hist.computedAt,
            updatedAt: Date.now(),
            fromCache: false
        };
    });

    ipcMain.handle('market:mine', async (_, { accountId } = {}) => {
        return await aetherApi.getMarketplaceMine(resolveAccId(accountId));
    });

    ipcMain.handle('market:detail', async (_, { accountId, auctionId } = {}) => {
        return await aetherApi.getAuctionDetail(resolveAccId(accountId), auctionId);
    });

    ipcMain.handle('market:reprice', async (_, { accountId, auctionId, newBaseAmount } = {}) => {
        const aucId = String(auctionId || '').trim();
        const nextPrice = Math.round(Number(newBaseAmount));
        if (!aucId) throw new Error('auctionId requis.');
        if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
            throw new Error('Nouveau prix invalide.');
        }
        return await aetherApi.repriceAuction(resolveAccId(accountId), aucId, nextPrice);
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
        const tid = String(tradeId || '').trim();
        if (!tid) throw new Error('tradeId requis.');
        if (!['accept', 'reject', 'cancel'].includes(action)) {
            throw new Error('Action d\'échange invalide.');
        }
        return await aetherApi.respondToTrade(resolveAccId(accountId), tid, action);
    });

    ipcMain.handle('trades:list', async (_, { accountId, active = true } = {}) => {
        return await aetherApi.getTrades(resolveAccId(accountId), { active });
    });

    ipcMain.handle('tags:list', async (_, { accountId } = {}) => {
        return await supabaseClient.fetchUserTags(resolveAccId(accountId));
    });

    ipcMain.handle('tags:list-all-accounts', async () => {
        const result = {};
        const entries = Array.from(sessionStore.accounts.entries());
        await Promise.all(entries.map(async ([accId]) => {
            try {
                const tags = await supabaseClient.fetchUserTags(accId);
                result[accId] = Array.isArray(tags) ? tags : [];
            } catch (_) {
                result[accId] = [];
            }
        }));
        return result;
    });

    ipcMain.handle('tags:create', async (_, { accountId, name, color = '#F2683A' } = {}) => {
        return await supabaseClient.createTag(resolveAccId(accountId), { name, color });
    });

    ipcMain.handle('tags:create-multi', async (_, { accountIds = [], name, color = '#F2683A' } = {}) => {
        const cleanName = String(name || '').trim();
        if (!cleanName) throw new Error('Le nom du tag est requis.');
        const targets = Array.isArray(accountIds) && accountIds.length > 0
            ? accountIds.map(resolveAccId)
            : Array.from(sessionStore.accounts.keys());

        const createdByAccount = {};
        const errors = [];

        for (const accId of targets) {
            try {
                const existing = await supabaseClient.fetchUserTags(accId);
                const match = (Array.isArray(existing) ? existing : [])
                    .find(t => (t.name || '').trim().toLowerCase() === cleanName.toLowerCase());
                if (match) {
                    createdByAccount[accId] = match;
                } else {
                    const created = await supabaseClient.createTag(accId, { name: cleanName, color });
                    const tagObj = Array.isArray(created) ? created[0] : created;
                    if (tagObj?.id) createdByAccount[accId] = tagObj;
                }
            } catch (err) {
                errors.push({ accountId: accId, message: err.message });
            }
        }
        return { createdByAccount, errors };
    });

    // ========================================================================
    // 8. MOTEUR D'AUTO-TAGGING (CONFIG, ÉVALUATION DRY-RUN & APPLICATION)
    // ========================================================================

    ipcMain.handle('autotag:get-config', async () => {
        return autoTagger ? autoTagger.getConfig() : { version: 1, tagGroups: [], accountRoutes: [], rules: [] };
    });

    ipcMain.handle('autotag:save-config', async (_, config) => {
        if (!autoTagger) throw new Error('Service AutoTagger indisponible.');
        return autoTagger.saveConfig(config);
    });

    ipcMain.handle('autotag:evaluate-cards', async (_, { cards = [] } = {}) => {
        if (!autoTagger) return { results: [], totalCards: 0, totalSuggested: 0 };
        return autoTagger.evaluateCards(cards, { mainAccountId: getMainAccId() });
    });

    ipcMain.handle('autotag:apply-assignments', async (_, { assignmentsByAccount = {} } = {}) => {
        let totalApplied = 0;
        const errors = [];
        for (const [accId, list] of Object.entries(assignmentsByAccount || {})) {
            if (!Array.isArray(list) || list.length === 0) continue;
            try {
                await supabaseClient.applyTagsBulk(resolveAccId(accId), list);
                totalApplied += list.length;
            } catch (err) {
                errors.push({ accountId: accId, message: err.message });
            }
        }
        return { ok: errors.length === 0, totalApplied, errors };
    });
}

module.exports = { registerIpcHandlers };