// ============================================================================
// Aether Core : Native Supabase PostgREST Client
// Fichier : src/core/supabase-client.js
// ============================================================================

const { SUPABASE_REF, SUPABASE_ANON_KEY } = require('./session-store');

const SUPABASE_HOST = `https://${SUPABASE_REF}.supabase.co`;
const SUPABASE_REST_URL = `${SUPABASE_HOST}/rest/v1`;

class SupabaseClient {
    /**
     * @param {import('./session-store').SessionStore} sessionStore
     */
    constructor(sessionStore) {
        this.sessionStore = sessionStore;
    }

    async _buildHeaders(accountId = null, extraHeaders = {}) {
        let bearer = SUPABASE_ANON_KEY;
        if (accountId) {
            const auth = await this.sessionStore.extractAuth(accountId);
            if (auth?.token) bearer = auth.token;
        } else {
            const main = this.sessionStore.getMainAccount();
            if (main) {
                const auth = await this.sessionStore.extractAuth(main.id);
                if (auth?.token) bearer = auth.token;
            }
        }

        return {
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${bearer}`,
            'Content-Profile': 'public',
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            ...extraHeaders
        };
    }

    async request(pathAndQuery, { method = 'GET', accountId = null, body = null, headers = {}, timeoutMs = 20000 } = {}) {
        const url = pathAndQuery.startsWith('http')
            ? pathAndQuery
            : `${SUPABASE_REST_URL}${pathAndQuery.startsWith('/') ? pathAndQuery : '/' + pathAndQuery}`;

        const reqHeaders = await this._buildHeaders(accountId, headers);
        const fetchFn = accountId
            ? (u, opts) => this.sessionStore.partitionFetch(accountId, u, opts)
            : fetch;

        const response = await fetchFn(url, {
            method,
            headers: reqHeaders,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeoutMs)
        });

        if (!response.ok) {
            const errText = await response.text();

            // Gestion automatique de l'expiration du JWT (PGRST303)
            if (response.status === 401 && (errText.includes('PGRST303') || errText.includes('JWT expired'))) {
                const targetAcc = accountId || this.sessionStore.getMainAccount()?.id;
                console.warn(`[SupabaseClient] JWT expiré (PGRST303) pour ${targetAcc}. Renouvellement automatique du token...`);
                const refreshedAuth = targetAcc ? await this.sessionStore.refreshAuth(targetAcc) : null;
                if (refreshedAuth?.token) {
                    const retryHeaders = await this._buildHeaders(accountId, headers);
                    const retryRes = await fetchFn(url, {
                        method,
                        headers: retryHeaders,
                        body: body ? JSON.stringify(body) : undefined,
                        signal: AbortSignal.timeout(timeoutMs)
                    });
                    if (retryRes.ok) {
                        const retryText = await retryRes.text();
                        return retryText ? JSON.parse(retryText) : null;
                    }
                }
            }

            throw new Error(`Supabase [${method} ${pathAndQuery}] HTTP ${response.status}: ${errText.slice(0, 240)}`);
        }

        const text = await response.text();
        return text ? JSON.parse(text) : null;
    }

    // ========================================================================
    // 1. RPC : SYNCHRONISATION DES PAQUETS & BALANCE WIKIBIDOUS
    // ========================================================================

    async syncProfilePacks(accountId) {
        const auth = await this.sessionStore.extractAuth(accountId);
        if (!auth?.userId) throw new Error(`Compte ${accountId} non authentifié.`);

        const data = await this.request('/rpc/sync_profile_packs', {
            method: 'POST',
            accountId,
            body: { user_id: auth.userId }
        });

        const result = Array.isArray(data) ? data[0] : data;
        const ctx = this.sessionStore.accounts.get(accountId);
        if (ctx && result) {
            ctx.stats = {
                packs_remaining: Number(result.packs_remaining ?? 0),
                wikibidous_balance: Number(result.wikibidous_balance ?? 0),
                packs_last_regen_at: result.packs_last_regen_at || ctx.stats?.packs_last_regen_at || null,
                pity_counter: Number(result.pity_counter ?? ctx.stats?.pity_counter ?? 0)
            };
        }
        return result;
    }

    // ========================================================================
    // 2. COLLECTION & INVENTAIRE COMPLET (PAGINATION AUTO 1000 PAR 1000)
    // ========================================================================

    async fetchUserInventory(accountId, { targetUserId = null, maxPages = 15 } = {}) {
        const auth = accountId ? await this.sessionStore.extractAuth(accountId) : null;
        const userId = targetUserId || auth?.userId;
        if (!userId) throw new Error('userId requis pour charger la collection.');

        const limit = 1000;
        let offset = 0;
        const allRows = [];

        const select = 'id,user_id,card_id,is_shiny,starred,count,obtained_at,snapshot_title,snapshot_rarity,snapshot_atk,snapshot_def,snapshot_category,cards:card_id(*)';

        for (let page = 0; page < maxPages; page++) {
            const query = `/user_cards?select=${encodeURIComponent(select)}&user_id=eq.${encodeURIComponent(userId)}&order=obtained_at.desc,id.desc&limit=${limit}&offset=${offset}`;
            const batch = await this.request(query, { method: 'GET', accountId });

            if (!Array.isArray(batch) || batch.length === 0) break;
            const mappedBatch = batch.map(r => ({
                id: r.id,
                user_card_id: r.id,
                card_id: r.card_id,
                title: (r.snapshot_title || r.cards?.wikipedia_title || '').trim(),
                rarity: r.snapshot_rarity || r.cards?.rarity || 'C',
                category: r.snapshot_category || r.cards?.category || '',
                description: r.cards?.summary || '',
                attack: r.snapshot_atk ?? r.cards?.atk ?? 0,
                defense: r.snapshot_def ?? r.cards?.def ?? 0,
                is_shiny: Boolean(r.is_shiny),
                is_favorite: Boolean(r.starred),
                starred: Boolean(r.starred),
                count: r.count ?? 1,
                obtained_at: r.obtained_at,
                image_url: r.cards?.image_url || null,
                card: {
                    id: r.card_id,
                    title: (r.snapshot_title || r.cards?.wikipedia_title || '').trim(),
                    rarity: r.snapshot_rarity || r.cards?.rarity || 'C',
                    category: r.snapshot_category || r.cards?.category || '',
                    description: r.cards?.summary || '',
                    attack: r.snapshot_atk ?? r.cards?.atk ?? 0,
                    defense: r.snapshot_def ?? r.cards?.def ?? 0,
                    image_url: r.cards?.image_url || null
                }
            }));
            allRows.push(...mappedBatch);
            if (batch.length < limit) break;
            offset += limit;
        }

        if (accountId && !targetUserId) {
            const ctx = this.sessionStore.accounts.get(accountId);
            if (ctx) ctx.cardsCache = allRows;
        }

        return allRows;
    }

    // ========================================================================
    // 3. GESTION DES TAGS & APPLICATION PAR LOTS DE 100
    // ========================================================================

    async fetchUserTags(accountId, targetUserId = null) {
        const auth = accountId ? await this.sessionStore.extractAuth(accountId) : null;
        const userId = targetUserId || auth?.userId;
        if (!userId) throw new Error('userId manquant pour lire les tags.');

        return await this.request(
            `/tags?select=id,name,color,user_id&user_id=eq.${encodeURIComponent(userId)}&order=name.asc`,
            { method: 'GET', accountId }
        );
    }

    async createTag(accountId, { name, color = '#6366f1' }) {
        const auth = await this.sessionStore.extractAuth(accountId);
        if (!auth?.userId) throw new Error('Authentification requise pour créer un tag.');

        return await this.request('/tags', {
            method: 'POST',
            accountId,
            headers: { 'Prefer': 'return=representation' },
            body: { name: name.trim(), color, user_id: auth.userId }
        });
    }

    async applyTagsBulk(accountId, assignments = []) {
        const BATCH_SIZE = 100;
        const results = [];

        for (let i = 0; i < assignments.length; i += BATCH_SIZE) {
            const chunk = assignments.slice(i, i + BATCH_SIZE).map(item => ({
                user_card_id: item.user_card_id,
                tag_id: item.tag_id
            }));

            const res = await this.request('/user_card_tags', {
                method: 'POST',
                accountId,
                headers: { 'Prefer': 'resolution=ignore-duplicates,return=minimal' },
                body: chunk
            });
            results.push(res);
        }
        return { ok: true, batchesProcessed: results.length, totalAssigned: assignments.length };
    }

    async removeTagsBulk(accountId, assignments = []) {
        if (!Array.isArray(assignments) || assignments.length === 0) return { ok: true, removed: 0 };
        const byTag = new Map();
        for (const item of assignments) {
            const uId = item.user_card_id || item.userCardId;
            const tId = item.tag_id || item.tagId;
            if (!uId || !tId) continue;
            if (!byTag.has(tId)) byTag.set(tId, []);
            byTag.get(tId).push(uId);
        }

        let removed = 0;
        const BATCH_SIZE = 100;
        for (const [tagId, uIds] of byTag.entries()) {
            for (let i = 0; i < uIds.length; i += BATCH_SIZE) {
                const chunk = uIds.slice(i, i + BATCH_SIZE);
                const query = `/user_card_tags?user_card_id=in.(${chunk.map(id => encodeURIComponent(id)).join(',')})&tag_id=eq.${encodeURIComponent(tagId)}`;
                await this.request(query, { method: 'DELETE', accountId });
                removed += chunk.length;
            }
        }
        return { ok: true, removed };
    }
}

module.exports = { SupabaseClient, SUPABASE_HOST, SUPABASE_REST_URL };