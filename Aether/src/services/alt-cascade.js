// ============================================================================
// Aether - Services: Multi-Accounts Aggregator & Stealth Alt-Cascade Manager
// Fichier : src/services/alt-cascade.js
// ============================================================================

const { RARITY_ORDER, DEFAULT_RARITY_PRICES, resolveCardPrice } = require('../core/price-utils');

const WIKIMASTERS_API_BASE = 'https://www.wiki-masters.com';

class AltCascadeManager {
    /**
     * @param {Object} options
     * @param {Function} [options.getAccountsState] - Retourne { mainAccount, altAccounts } depuis stState.accounts
     * @param {Function} [options.getPrices] - Retourne le cache de prix wmPrices / wmPriceData
     * @param {Function} [options.executeTradeRequest] - Fonction d'envoi HTTP POST /api/trades (avec session Chromium du compte)
     * @param {Function} [options.acceptTradeRequest] - Fonction d'acceptation du trade côté compte destinataire
     * @param {number} [options.priceToleranceRatio=0.15] - Tolérance de prix ±15% pour la contrepartie furtive
     */
    constructor(options = {}) {
        this.priceToleranceRatio = options.priceToleranceRatio ?? 0.15;
        this.getPrices = options.getPrices || (() => ({}));

        this.getAccountsState = options.getAccountsState || (() => ({
            mainAccount: {
                id: 'main-account-id',
                username: 'HostMain',
                isMain: true,
                partition: 'persist:account_main',
                cards: []
            },
            altAccounts: []
        }));

        this.executeTradeRequest = options.executeTradeRequest || this._defaultExecuteTradeRequest.bind(this);
        this.acceptTradeRequest = options.acceptTradeRequest || null;
        this.refreshMainCards = options.refreshMainCards || null;
    }

    // ========================================================================
    // 1. RECHERCHE UNIFIÉE MULTI-COMPTES (HÔTE PRINCIPAL + N ALTS)
    // ========================================================================

    /**
     * Retourne le catalogue unifié de toutes les cartes disponibles chez l'hôte
     * (Compte Principal + tous les Comptes Alts), avec marquage de provenance.
     */
    async getUnifiedHostCatalog(options = {}) {
        const { mainAccount, altAccounts } = await this._resolveAccountsInventory();
        const prices = this.getPrices();
        const unified = [];

        const formatCard = (card, account, isAlt) => {
            const title = (card.title || card.wikipedia_title || card.card?.wikipedia_title || card.card?.title || '').trim();
            const rarity = card.rarity || card.card?.rarity || 'C';
            const userCardId = card.user_card_id || card.userCardId || card.id;
            const cardId = card.card_id || card.cardId || card.card?.id;
            const price = this.getCardMarketValue({ title, rarity, card_id: cardId, price: card.price }, prices);

            return {
                id: userCardId,
                user_card_id: userCardId,
                card_id: cardId,
                title,
                rarity,
                category: card.category || card.card?.category || '',
                description: card.description || card.card?.description || '',
                attack: card.attack ?? card.card?.attack ?? card.card?.atk ?? 0,
                defense: card.defense ?? card.card?.defense ?? card.card?.def ?? 0,
                image_url: card.image_url || card.card?.image_url || '',
                is_shiny: Boolean(card.is_shiny),
                is_favorite: Boolean(card.is_favorite),
                price,
                owner_user_id: account.id,
                owner_username: account.username,
                isFromAlt: isAlt,
                sourceAccountId: account.id,
                sourceAccountUsername: account.username
            };
        };

        for (const c of (mainAccount.cards || [])) {
            unified.push(formatCard(c, mainAccount, false));
        }

        for (const alt of (altAccounts || [])) {
            for (const c of (alt.cards || [])) {
                unified.push(formatCard(c, alt, true));
            }
        }

        if (options.query) {
            const q = String(options.query).toLowerCase().trim();
            return unified.filter(c =>
                c.title.toLowerCase().includes(q) ||
                c.category.toLowerCase().includes(q) ||
                c.rarity.toLowerCase() === q
            );
        }

        return unified;
    }

    /**
     * Recherche une carte spécifique (par user_card_id, card_id ou titre) à travers
     * le compte principal et l'ensemble des comptes secondaires (Alts).
     */
    async findCardAcrossAllAccounts(searchCriteria = {}) {
        const catalog = await this.getUnifiedHostCatalog();
        const targetUserCardId = searchCriteria.user_card_id || searchCriteria.userCardId || searchCriteria.id;
        const targetCardId = searchCriteria.card_id || searchCriteria.cardId;
        const targetTitle = searchCriteria.title ? String(searchCriteria.title).trim().toLowerCase() : null;

        const matches = catalog.filter(c => {
            if (targetUserCardId && c.user_card_id === targetUserCardId) return true;
            if (targetCardId && c.card_id === targetCardId) return true;
            if (targetTitle && c.title.toLowerCase() === targetTitle) return true;
            return false;
        });

        // Priorité absolue : si le compte principal possède déjà la carte, on évite un relais Alt inutile
        matches.sort((a, b) => Number(a.isFromAlt) - Number(b.isFromAlt));

        return {
            found: matches.length > 0,
            bestMatch: matches[0] || null,
            requiresAltCascade: matches.length > 0 ? matches[0].isFromAlt : false,
            allMatches: matches
        };
    }

    // ========================================================================
    // 2. ALGORITHME DE CONTREPARTIE FURTIVE ANTI-BAN (ALT ➔ HÔTE)
    // ========================================================================

    getCardMarketValue(card, prices = this.getPrices()) {
        return resolveCardPrice(card, prices, { fallbackToDefault: true });
    }

    /**
     * Sélectionne automatiquement dans les doublons du Compte Principal Hôte une carte
     * de contrepartie crédible pour un transfert interne furtif (Alt -> Hôte) :
     * - Doit être un doublon sur le compte principal (copies >= 2) et non réservée pour le trade collègue
     * - Priorité 1 : Même rareté ET valeur de marché dans l'intervalle ±15%
     * - Priorité 2 : Même rareté avec l'écart de prix le plus faible possible (+ ajustement léger en WB si besoin)
     * - Priorité 3 : Rareté voisine avec valeur de marché dans l'intervalle ±15%
     */
    selectBelievableCounterpartCard(targetAltCard, hostMainCards = [], excludedUserCardIds = new Set(), options = {}) {
        const tolerance = options.toleranceRatio ?? this.priceToleranceRatio; // ±15% par défaut
        const prices = this.getPrices();

        const targetRarity = targetAltCard.rarity || 'C';
        const targetPrice = this.getCardMarketValue(targetAltCard, prices);
        const minAcceptablePrice = targetPrice * (1 - tolerance);
        const maxAcceptablePrice = targetPrice * (1 + tolerance);

        // 1. Grouper l'inventaire du compte principal par titre pour isoler les doublons
        const byTitle = new Map();
        for (const card of hostMainCards) {
            const ucId = card.user_card_id || card.userCardId || card.id;
            if (!ucId || card.is_favorite) continue;
            const title = (card.title || card.wikipedia_title || card.card?.title || '').trim();
            if (!title) continue;

            if (!byTitle.has(title)) byTitle.set(title, []);
            byTitle.get(title).push({
                ...card,
                user_card_id: ucId,
                card_id: card.card_id || card.cardId || card.card?.id,
                title,
                rarity: card.rarity || card.card?.rarity || 'C',
                price: this.getCardMarketValue({ ...card, title }, prices)
            });
        }

        // 2. Extraire uniquement les exemplaires surnuméraires (garder au moins 1 exemplaire pour l'hôte)
        const duplicatePool = [];
        for (const copies of byTitle.values()) {
            if (copies.length < 2) continue;
            // On ne prend que les copies excédentaires non verrouillées
            const availableSurplus = copies.slice(1).filter(c => !excludedUserCardIds.has(c.user_card_id));
            duplicatePool.push(...availableSurplus);
        }

        if (duplicatePool.length === 0) {
            return {
                found: false,
                counterpartCard: null,
                reason: 'Aucun doublon disponible sur le compte principal pour couvrir le transfert furtif.'
            };
        }

        // Calcul du score de crédibilité pour chaque doublon candidat
        const scoredCandidates = duplicatePool.map(candidate => {
            const priceDiff = Math.abs(candidate.price - targetPrice);
            const priceDiffRatio = targetPrice > 0 ? priceDiff / targetPrice : 0;
            const isSameRarity = candidate.rarity === targetRarity;
            const isWithin15Percent = candidate.price >= minAcceptablePrice && candidate.price <= maxAcceptablePrice;

            return {
                card: candidate,
                isSameRarity,
                isWithin15Percent,
                priceDiff,
                priceDiffRatio
            };
        });

        // Tri : 1) Même rareté + ±15%, 2) Même rareté + écart min, 3) ±15% autre rareté, 4) Écart min
        scoredCandidates.sort((a, b) => {
            const tierA = (a.isSameRarity && a.isWithin15Percent) ? 3 : (a.isSameRarity ? 2 : (a.isWithin15Percent ? 1 : 0));
            const tierB = (b.isSameRarity && b.isWithin15Percent) ? 3 : (b.isSameRarity ? 2 : (b.isWithin15Percent ? 1 : 0));
            if (tierA !== tierB) return tierB - tierA;
            return a.priceDiffRatio - b.priceDiffRatio;
        });

        const best = scoredCandidates[0];
        excludedUserCardIds.add(best.card.user_card_id);

        return {
            found: true,
            counterpartCard: best.card,
            isSameRarity: best.isSameRarity,
            isWithinTolerance: best.isWithin15Percent,
            targetPrice,
            counterpartPrice: best.card.price,
            deviationPercent: Math.round(best.priceDiffRatio * 1000) / 10
        };
    }

    // ========================================================================
    // 3. SÉQUENCEUR D'EXÉCUTION EN 2 ÉTAPES (ALT ➔ HÔTE PUIS HÔTE ➔ COLLÈGUE)
    // ========================================================================

    /**
     * Analyse les cartes demandées par le collègue et construit le plan d'exécution complet :
     * - Étape 1 (si nécessaire) : Trades internes furtifs depuis chaque compte Alt concerné vers le Compte Principal
     * - Étape 2 : Trade officiel final entre le Compte Principal de l'Hôte et le Collègue
     */
    async buildTradeExecutionSequence({
        colleagueUserId,
        colleagueUsername,
        requestedHostCards = [],
        offeredColleagueCards = [],
        initiatorWikibidous = 0,
        recipientWikibidous = 0
    }) {
        const { mainAccount, altAccounts } = await this._resolveAccountsInventory();
        const mainCatalogIds = new Set((mainAccount.cards || []).map(c => c.user_card_id || c.id));

        // Verrouiller les cartes du compte principal déjà promises au collègue
        const reservedMainCardIds = new Set(
            requestedHostCards
                .filter(c => !c.isFromAlt && mainCatalogIds.has(c.user_card_id || c.id))
                .map(c => c.user_card_id || c.id)
        );

        const directMainCards = [];
        const altCardsByAccount = new Map(); // altAccountId -> { altAccount, cardsToFetch: [] }

        for (const reqCard of requestedHostCards) {
            const lookup = await this.findCardAcrossAllAccounts(reqCard);
            const resolvedCard = lookup.bestMatch || reqCard;

            if (resolvedCard.isFromAlt && resolvedCard.sourceAccountId && resolvedCard.sourceAccountId !== mainAccount.id) {
                const altAcc = (altAccounts || []).find(
                    a => a.id === resolvedCard.sourceAccountId || a.username === resolvedCard.sourceAccountUsername
                ) || {
                    id: resolvedCard.sourceAccountId,
                    username: resolvedCard.sourceAccountUsername || 'Alt'
                };

                if (!altCardsByAccount.has(altAcc.id)) {
                    altCardsByAccount.set(altAcc.id, { altAccount: altAcc, cardsToTransfer: [] });
                }
                altCardsByAccount.get(altAcc.id).cardsToTransfer.push(resolvedCard);
            } else {
                directMainCards.push(resolvedCard);
                reservedMainCardIds.add(resolvedCard.user_card_id || resolvedCard.id);
            }
        }

        // Génération des étapes de relais interne (Étape 1)
        const step1InternalTrades = [];
        const warnings = [];

        for (const { altAccount, cardsToTransfer } of altCardsByAccount.values()) {
            const pairings = [];
            const hostCounterparts = [];

            for (const altCard of cardsToTransfer) {
                const selection = this.selectBelievableCounterpartCard(
                    altCard,
                    mainAccount.cards || [],
                    reservedMainCardIds
                );

                if (selection.found && selection.counterpartCard) {
                    hostCounterparts.push(selection.counterpartCard);
                    pairings.push({
                        altCard,
                        hostCounterpartCard: selection.counterpartCard,
                        targetPrice: selection.targetPrice,
                        counterpartPrice: selection.counterpartPrice,
                        deviationPercent: selection.deviationPercent,
                        isWithinTolerance: selection.isWithinTolerance
                    });
                } else {
                    warnings.push(
                        `Aucun doublon de contrepartie trouvé pour "${altCard.title}" (${altCard.rarity}).`
                    );
                }
            }

            // Payload officiel POST /api/trades (Initié par le Compte Principal vers l'Alt, ou inversement)
            const internalTradePayload = {
                recipient_id: altAccount.id,
                items: [
                    ...hostCounterparts.map(c => ({
                        user_card_id: c.user_card_id || c.id,
                        card_id: c.card_id,
                        offered_by: mainAccount.id
                    })),
                    ...cardsToTransfer.map(c => ({
                        user_card_id: c.user_card_id || c.id,
                        card_id: c.card_id,
                        offered_by: altAccount.id
                    }))
                ],
                initiator_wikibidous: 0,
                recipient_wikibidous: 0
            };

            step1InternalTrades.push({
                stepOrder: 1,
                type: 'INTERNAL_STEALTH_CASCADE',
                fromAltAccount: { id: altAccount.id, username: altAccount.username, partition: altAccount.partition },
                toMainAccount: { id: mainAccount.id, username: mainAccount.username, partition: mainAccount.partition },
                pairings,
                payload: internalTradePayload
            });
        }

        // Génération de l'étape finale officielle vers le collègue (Étape 2)
        const step2OfficialTrade = {
            stepOrder: 2,
            type: 'OFFICIAL_COLLEAGUE_TRADE',
            fromMainAccount: { id: mainAccount.id, username: mainAccount.username },
            toColleague: { id: colleagueUserId, username: colleagueUsername },
            payload: {
                recipient_id: colleagueUserId,
                items: [
                    ...requestedHostCards.map(c => ({
                        user_card_id: c.user_card_id || c.id,
                        card_id: c.card_id,
                        offered_by: mainAccount.id,
                        _requiresUpdatedUserCardIdFromAlt: Boolean(c.isFromAlt)
                    })),
                    ...offeredColleagueCards.map(c => ({
                        user_card_id: c.user_card_id || c.id,
                        card_id: c.card_id,
                        offered_by: colleagueUserId
                    }))
                ],
                initiator_wikibidous: initiatorWikibidous,
                recipient_wikibidous: recipientWikibidous
            }
        };

        return {
            requiresAltCascade: step1InternalTrades.length > 0,
            warnings,
            step1InternalTrades,
            step2OfficialTrade
        };
    }

    /**
     * Exécute séquentiellement la cascade en 2 étapes :
     * 1. Envoie et valide les échanges internes (Alt <-> Hôte Principal)
     * 2. Met à jour les `user_card_id` nouvellement acquis sur le compte Hôte Principal
     * 3. Envoie l'offre d'échange finale officielle au collègue sur POST /api/trades
     */
    async executeCascadeSequence(sequencePlan, onProgress = () => {}) {
        if (!sequencePlan) throw new Error('Plan de séquence manquant.');

        const executionLog = [];

        // ÉTAPE 1 : Relais furtifs Alt -> Hôte Principal
        if (sequencePlan.requiresAltCascade && sequencePlan.step1InternalTrades.length > 0) {
            for (let i = 0; i < sequencePlan.step1InternalTrades.length; i++) {
                const internalStep = sequencePlan.step1InternalTrades[i];
                onProgress({
                    phase: 'STEP_1_INTERNAL_CASCADE',
                    current: i + 1,
                    total: sequencePlan.step1InternalTrades.length,
                    message: `Relais furtif ${internalStep.fromAltAccount.username} ➔ ${internalStep.toMainAccount.username}...`
                });

                const tradeRes = await this.executeTradeRequest(
                    internalStep.toMainAccount,
                    internalStep.payload
                );

                // Si le gestionnaire de session multi-comptes fournit un auto-accept pour la partition de l'Alt
                let acceptRes = null;
                if (this.acceptTradeRequest && tradeRes?.trade?.id) {
                    acceptRes = await this.acceptTradeRequest(internalStep.fromAltAccount, tradeRes.trade.id);
                }

                executionLog.push({
                    step: 1,
                    altUsername: internalStep.fromAltAccount.username,
                    tradeResult: tradeRes,
                    acceptResult: acceptRes
                });
            }
        }

        // ÉTAPE 2 : Échange officiel Hôte Principal -> Collègue
        const step2Payload = {
            ...sequencePlan.step2OfficialTrade.payload,
            items: (sequencePlan.step2OfficialTrade.payload?.items || []).map(it => ({ ...it }))
        };

        const needsRemap = step2Payload.items.some(it => it._requiresUpdatedUserCardIdFromAlt);
        if (needsRemap && sequencePlan.requiresAltCascade && typeof this.refreshMainCards === 'function') {
            const freshMainCards = await this.refreshMainCards();
            const usedUcids = new Set(
                step2Payload.items
                    .filter(it => !it._requiresUpdatedUserCardIdFromAlt)
                    .map(it => String(it.user_card_id || ''))
                    .filter(Boolean)
            );
            for (const item of step2Payload.items) {
                if (!item._requiresUpdatedUserCardIdFromAlt) continue;
                const match = (freshMainCards || []).find(c =>
                    String(c.card_id || '') === String(item.card_id || '') &&
                    !usedUcids.has(String(c.user_card_id || c.id || ''))
                );
                if (match) {
                    const nextUcid = match.user_card_id || match.id;
                    item.user_card_id = nextUcid;
                    usedUcids.add(String(nextUcid));
                }
            }
        }

        step2Payload.items = step2Payload.items.map(({ _requiresUpdatedUserCardIdFromAlt, ...clean }) => clean);

        onProgress({
            phase: 'STEP_2_OFFICIAL_TRADE',
            current: 1,
            total: 1,
            message: `Envoi de l'offre officielle à ${sequencePlan.step2OfficialTrade.toColleague.username}...`
        });

        const finalTradeRes = await this.executeTradeRequest(
            sequencePlan.step2OfficialTrade.fromMainAccount,
            step2Payload
        );

        executionLog.push({
            step: 2,
            colleagueUsername: sequencePlan.step2OfficialTrade.toColleague.username,
            tradeResult: finalTradeRes
        });

        onProgress({
            phase: 'COMPLETED',
            message: 'Séquence de trade terminée avec succès.'
        });

        return {
            ok: true,
            executionLog,
            finalTrade: finalTradeRes
        };
    }

    async _resolveAccountsInventory() {
        const state = await Promise.resolve(this.getAccountsState());
        return {
            mainAccount: state.mainAccount || { id: 'host-main', username: 'Host', cards: [] },
            altAccounts: Array.isArray(state.altAccounts) ? state.altAccounts : []
        };
    }

    async _defaultExecuteTradeRequest(accountContext, tradePayload) {
        const headers = {
            'Accept': '*/*',
            'Content-Type': 'application/json'
        };
        if (accountContext?.token) {
            headers['Authorization'] = `Bearer ${accountContext.token.replace(/^Bearer\s+/i, '')}`;
        }
        if (accountContext?.cookie) {
            headers['Cookie'] = accountContext.cookie;
        }

        const res = await fetch(`${WIKIMASTERS_API_BASE}/api/trades`, {
            method: 'POST',
            headers,
            credentials: 'include',
            body: JSON.stringify(tradePayload)
        });

        if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Échec POST /api/trades (${res.status}): ${errText}`);
        }
        return await res.json();
    }
}

module.exports = { AltCascadeManager };