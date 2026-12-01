// ============================================================================
// Aether - Services: Local Wi-Fi Trade Hub & Café Exchange Server (0.0.0.0:4242)
// Fichier : src/services/lan-server.js
// ============================================================================

const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const { SUPABASE_REF, SUPABASE_ANON_KEY } = require('../core/session-store');
const { RARITY_ORDER, DEFAULT_RARITY_PRICES, resolveCardPrice } = require('../core/price-utils');

const SUPABASE_HOST = `https://${SUPABASE_REF}.supabase.co`;
const SUPABASE_REST_URL = `${SUPABASE_HOST}/rest/v1`;

class LanTradeServer extends EventEmitter {
    /**
     * @param {Object} options
     * @param {number} [options.port=4242]
     * @param {string} [options.host='0.0.0.0']
     * @param {Object} [options.altCascadeManager] - Instance de AltCascadeManager
     * @param {Function} [options.getHostAuth] - Retourne { token, apikey, userId, username }
     * @param {Function} [options.getPrices] - Retourne le dictionnaire de prix (format wmPriceData / wmPrices)
     * @param {Function} [options.getHostCatalog] - Retourne les cartes disponibles de l'hôte (+ alts)
     * @param {string} [options.uiFilePath] - Chemin vers src/ui/lan-web/index.html
     */
    constructor(options = {}) {
        super();
        this.port = options.port ?? 4242;
        this.host = options.host || '0.0.0.0';
        this.server = null;
        this.startedAt = null;
        this.sessionToken = options.sessionToken || crypto.randomBytes(6).toString('hex');

        this.altCascadeManager = options.altCascadeManager || null;
        this.uiFilePath = options.uiFilePath || path.join(__dirname, '..', 'ui', 'lan-web', 'index.html');
        this.fetchWithHostSession = options.fetchWithHostSession || null;

        this.getHostAuth = options.getHostAuth || (() => ({
            apikey: SUPABASE_ANON_KEY,
            token: process.env.WM_SUPABASE_TOKEN || SUPABASE_ANON_KEY,
            userId: process.env.WM_HOST_USER_ID || 'host-main-uuid',
            username: process.env.WM_HOST_USERNAME || 'HostAether'
        }));

        this.getPrices = options.getPrices || (() => ({}));
        this.getFriendsList = options.getFriendsList || null;

        this.getHostCatalog = options.getHostCatalog || (async () => {
            if (this.altCascadeManager) {
                return await this.altCascadeManager.getUnifiedHostCatalog();
            }
            return [];
        });

        // Stockage mémoire borné de la session Café & des propositions de trade
        this.cafeParticipants = new Map(); // usernameLower -> { userId, username, avatar_url, tags, selectedTagId, allCards, tradeCards, lastActive }
        this.tradeProposals = new Map();   // proposalId -> { id, createdAt, status, colleague, calculation, officialTradePayload, cascadeSequence }
        this._rateLimits = new Map();      // key -> { count, resetAt }
    }

    // ========================================================================
    // 1. DÉCOUVERTE RÉSEAU WI-FI & GÉNÉRATEUR DE QR CODE
    // ========================================================================

    /**
     * Détecte automatiquement l'IP LAN Wi-Fi de la machine hôte via os.networkInterfaces().
     * Ignore les interfaces loopback et virtuelles (Docker, VMware, VirtualBox, WSL, Hyper-V).
     */
    getLocalIpAddress() {
        const interfaces = os.networkInterfaces();
        const virtualKeywords = ['docker', 'vmware', 'vmnet', 'vbox', 'vethernet', 'wsl', 'hyper-v', 'tailscale', 'hamachi', 'tun', 'tap'];
        const wifiPriorityKeywords = ['wi-fi', 'wifi', 'wlan', 'en0', 'airport', 'wireless'];
        const candidates = [];

        for (const [ifName, addresses] of Object.entries(interfaces)) {
            if (!Array.isArray(addresses)) continue;
            const lowerName = ifName.toLowerCase();

            if (virtualKeywords.some(kw => lowerName.includes(kw))) continue;

            for (const addr of addresses) {
                const isIPv4 = addr.family === 'IPv4' || addr.family === 4;
                if (!isIPv4 || addr.internal) continue;

                const isPrivateLan =
                    addr.address.startsWith('192.168.') ||
                    addr.address.startsWith('10.') ||
                    /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address);

                const isWifi = wifiPriorityKeywords.some(kw => lowerName.includes(kw));

                candidates.push({
                    ifName,
                    address: addr.address,
                    score: (isWifi ? 10 : 0) + (isPrivateLan ? 5 : 0)
                });
            }
        }

        candidates.sort((a, b) => b.score - a.score);
        return candidates.length > 0 ? candidates[0].address : '127.0.0.1';
    }

    getBaseLanUrl() {
        return `http://${this.getLocalIpAddress()}:${this.port}`;
    }

    getLanUrl() {
        return `${this.getBaseLanUrl()}/?t=${this.sessionToken}`;
    }

    /**
     * Génère un QR Code au format SVG et Data-URL pour affichage immédiat dans le Cockpit Hôte.
     * Utilise la librairie `qrcode` si présente dans node_modules, sinon bascule sur un
     * encodeur QR Code Version 2 (25x25, Niveau L, Mode Byte ISO-8859-1) 100% natif et scannable.
     */
    async generateQrCode(url = this.getLanUrl()) {
        try {
            const QRCode = require('qrcode');
            const svg = await QRCode.toString(url, {
                type: 'svg',
                margin: 1,
                color: { dark: '#e5e7eb', light: '#0f172a' }
            });
            const dataUrl = await QRCode.toDataURL(url, {
                margin: 1,
                width: 280,
                color: { dark: '#0f172a', light: '#ffffff' }
            });
            return { url, svg, dataUrl };
        } catch {
            const svg = this._generateNativeScannableQrSvg(url);
            const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
            return { url, svg, dataUrl };
        }
    }

    /**
     * Générateur QR Code SVG natif (ISO/IEC 18004 - Version 2/3, ECC Level L, Mask 0)
     * Permet aux smartphones de scanner l'URL `http://192.168.X.Y:4242` sans dépendance npm.
     */
    _generateNativeScannableQrSvg(text) {
        const dataBytes = Buffer.from(text, 'utf8');
        // Version 2 (25x25, max 32 octets en ECC L) ou Version 3 (29x29, max 53 octets en ECC L)
        const version = dataBytes.length <= 32 ? 2 : 3;
        const size = version === 2 ? 25 : 29;
        const totalDataCodewords = version === 2 ? 34 : 55;
        const ecCodewordsCount = version === 2 ? 10 : 15;

        // 1. Construction du flux de bits (Mode Byte = 0100)
        const bits = [];
        const pushBits = (val, len) => {
            for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
        };

        pushBits(0b0100, 4); // Mode Byte
        pushBits(dataBytes.length, 8);
        for (const b of dataBytes) pushBits(b, 8);

        // Terminaison (jusqu'à 4 zéros)
        const maxBits = totalDataCodewords * 8;
        for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
        while (bits.length % 8 !== 0) bits.push(0);

        const padBytes = [0xEC, 0x11];
        let padIdx = 0;
        while (bits.length < maxBits) {
            pushBits(padBytes[padIdx % 2], 8);
            padIdx++;
        }

        const dataCodewords = [];
        for (let i = 0; i < bits.length; i += 8) {
            let byte = 0;
            for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
            dataCodewords.push(byte);
        }

        // 2. Correction d'erreur Reed-Solomon GF(256)
        const gfExp = new Uint8Array(512);
        const gfLog = new Uint8Array(256);
        let x = 1;
        for (let i = 0; i < 255; i++) {
            gfExp[i] = x;
            gfLog[x] = i;
            x <<= 1;
            if (x & 0x100) x ^= 0x11d;
        }
        for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255];

        const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : gfExp[gfLog[a] + gfLog[b]];

        let gen = [1];
        for (let i = 0; i < ecCodewordsCount; i++) {
            const nextGen = new Array(gen.length + 1).fill(0);
            for (let j = 0; j < gen.length; j++) {
                nextGen[j] ^= gen[j];
                nextGen[j + 1] ^= gfMul(gen[j], gfExp[i]);
            }
            gen = nextGen;
        }

        const msgPoly = new Uint8Array(dataCodewords.length + ecCodewordsCount);
        msgPoly.set(dataCodewords);
        for (let i = 0; i < dataCodewords.length; i++) {
            const coef = msgPoly[i];
            if (coef !== 0) {
                for (let j = 0; j < gen.length; j++) {
                    msgPoly[i + j] ^= gfMul(gen[j], coef);
                }
            }
        }

        const ecCodewords = Array.from(msgPoly.slice(dataCodewords.length));
        const allCodewords = [...dataCodewords, ...ecCodewords];
        const finalBits = [];
        for (const cw of allCodewords) {
            for (let i = 7; i >= 0; i--) finalBits.push((cw >>> i) & 1);
        }

        // 3. Placement dans la matrice QR
        const matrix = Array.from({ length: size }, () => Array(size).fill(null));
        const isFunction = Array.from({ length: size }, () => Array(size).fill(false));

        const setModule = (r, c, val, func = true) => {
            if (r >= 0 && r < size && c >= 0 && c < size) {
                matrix[r][c] = Boolean(val);
                if (func) isFunction[r][c] = true;
            }
        };

        const drawFinder = (row, col) => {
            for (let r = -1; r <= 7; r++) {
                for (let c = -1; c <= 7; c++) {
                    const isBorder = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6));
                    const isInner = (r >= 2 && r <= 4 && c >= 2 && c <= 4);
                    setModule(row + r, col + c, isBorder || isInner, true);
                }
            }
        };

        drawFinder(0, 0);
        drawFinder(0, size - 7);
        drawFinder(size - 7, 0);

        // Motif d'alignement (Version 2 => centre en 18,18 ; Version 3 => centre en 22,22)
        const alignCenter = version === 2 ? 18 : 22;
        for (let r = -2; r <= 2; r++) {
            for (let c = -2; c <= 2; c++) {
                const val = Math.max(Math.abs(r), Math.abs(c)) !== 1;
                setModule(alignCenter + r, alignCenter + c, val, true);
            }
        }

        // Timing patterns
        for (let i = 8; i < size - 8; i++) {
            setModule(6, i, i % 2 === 0, true);
            setModule(i, 6, i % 2 === 0, true);
        }

        // Dark module + réservation des zones de format
        setModule(size - 8, 8, true, true);
        for (let i = 0; i < 9; i++) {
            if (!isFunction[8][i]) setModule(8, i, false, true);
            if (!isFunction[i][8]) setModule(i, 8, false, true);
        }
        for (let i = 0; i < 8; i++) {
            if (!isFunction[8][size - 1 - i]) setModule(8, size - 1 - i, false, true);
            if (!isFunction[size - 1 - i][8]) setModule(size - 1 - i, 8, false, true);
        }

        // Parcours en zigzag pour placer les bits de données + Masque 0 ((r + c) % 2 === 0)
        let bitIdx = 0;
        let up = true;
        for (let right = size - 1; right >= 1; right -= 2) {
            if (right === 6) right = 5;
            for (let vert = 0; vert < size; vert++) {
                const r = up ? size - 1 - vert : vert;
                for (let j = 0; j < 2; j++) {
                    const c = right - j;
                    if (!isFunction[r][c]) {
                        const bit = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
                        const masked = bit ^ ((r + c) % 2 === 0 ? 1 : 0);
                        matrix[r][c] = Boolean(masked);
                    }
                }
            }
            up = !up;
        }

        // Bits de format pour ECC Level L (01) + Mask 0 (000) => 0x77c4 (30660)
        const formatBits = 0x77c4;
        const getFmtBit = (i) => ((formatBits >>> i) & 1) === 1;
        for (let i = 0; i <= 5; i++) setModule(8, i, getFmtBit(14 - i), true);
        setModule(8, 7, getFmtBit(8), true);
        setModule(8, 8, getFmtBit(7), true);
        setModule(7, 8, getFmtBit(6), true);
        for (let i = 9; i < 15; i++) setModule(14 - i, 8, getFmtBit(14 - i), true);

        for (let i = 0; i < 8; i++) setModule(8, size - 1 - i, getFmtBit(i), true);
        for (let i = 8; i < 15; i++) setModule(size - 15 + i, 8, getFmtBit(i), true);

        // Rendu SVG
        const cellSize = 8;
        const margin = 16;
        const svgSize = size * cellSize + margin * 2;
        let paths = '';

        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
                if (matrix[r][c]) {
                    paths += `<rect x="${margin + c * cellSize}" y="${margin + r * cellSize}" width="${cellSize}" height="${cellSize}" fill="#0f172a"/>`;
                }
            }
        }

        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgSize} ${svgSize}" width="260" height="260">
            <rect width="100%" height="100%" rx="12" fill="#ffffff"/>
            ${paths}
        </svg>`;
    }

    // ========================================================================
    // 2. CLIENT SUPABASE POSTGREST (MODE PUBLIC ZÉRO CONNEXION PARTENAIRE)
    // ========================================================================

    /**
     * Effectue une requête directe vers Supabase PostgREST avec les headers officiels :
     * apikey, Authorization: Bearer <HOTE_TOKEN_OU_ANON>, Content-Profile: public
     */
    async supabaseGet(restPathAndQuery) {
        const auth = this.getHostAuth();
        const apikey = auth.apikey || SUPABASE_ANON_KEY;
        const bearer = (auth.token || apikey).replace(/^Bearer\s+/i, '').trim();

        const url = restPathAndQuery.startsWith('http')
            ? restPathAndQuery
            : `${SUPABASE_REST_URL}${restPathAndQuery.startsWith('/') ? restPathAndQuery : '/' + restPathAndQuery}`;

        const response = await fetch(url, {
            method: 'GET',
            headers: {
                'apikey': apikey,
                'Authorization': `Bearer ${bearer}`,
                'Content-Profile': 'public',
                'Accept': 'application/json'
            },
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Supabase PostgREST HTTP ${response.status}: ${errText}`);
        }

        return await response.json();
    }

    /**
     * Résout le profil, les tags et les cartes d'un joueur via l'API officielle WikiMasters.
     * Cette route serveur Next.js dispose des privilèges élevés et évite le blocage RLS 42501 sur Supabase.
     */
    async fetchProfileFromGameApi(username, options = {}) {
        const cleanUsername = String(username || '').trim();
        const auth = this.getHostAuth();

        const headers = {
            'Accept': 'application/json, text/plain, */*',
            'Content-Type': 'application/json'
        };
        if (auth.token && auth.token !== SUPABASE_ANON_KEY) {
            headers['Authorization'] = auth.token.startsWith('Bearer ') ? auth.token : `Bearer ${auth.token}`;
        }
        if (auth.cookieHeader) {
            headers['Cookie'] = auth.cookieHeader;
        }

        const statsUrl = `https://www.wiki-masters.com/api/profile/${encodeURIComponent(cleanUsername)}/collection/stats?sort=rarity`;
        const colUrl = `https://www.wiki-masters.com/api/profile/${encodeURIComponent(cleanUsername)}/collection?page=0&sort=rarity&stats=1&pending=1`;

        const doFetch = async (targetUrl) => {
            const opts = { method: 'GET', headers, signal: AbortSignal.timeout(20000) };
            if (typeof this.fetchWithHostSession === 'function') {
                return await this.fetchWithHostSession(targetUrl, opts);
            }
            return await fetch(targetUrl, { ...opts, credentials: 'include' });
        };

        let data = null;
        try {
            const res = await doFetch(colUrl);
            if (res.ok) {
                data = await res.json();
            }
        } catch (_) {}

        if (!data || !data.collection) {
            try {
                const resStats = await doFetch(statsUrl);
                if (resStats.ok) {
                    const parsed = await resStats.json();
                    if (parsed && (parsed.profileId || parsed.tagOptions)) {
                        data = data ? { ...parsed, ...data } : parsed;
                    }
                }
            } catch (_) {}
        }

        if (!data) return null;

        const friendUserId = data.profileId || data.userId || data.user_id || 'unknown';
        const tagOptions = Array.isArray(data.tagOptions) ? data.tagOptions : [];
        const items = Array.isArray(data.collection) ? data.collection : (Array.isArray(data.cards) ? data.cards : []);

        const prices = this.getPrices();
        const normalizedCards = items.map(row => this._normalizeUserCardRow(row, friendUserId, cleanUsername, prices));

        const requestedTagId = options.tagId || null;
        const requestedTagName = options.tagName ? String(options.tagName).toLowerCase() : null;

        let activeTag = null;
        if (requestedTagId) {
            activeTag = tagOptions.find(t => t.id === requestedTagId) || null;
        } else if (requestedTagName) {
            activeTag = tagOptions.find(t => t.name.toLowerCase() === requestedTagName) || null;
        } else {
            activeTag = tagOptions.find(t => /^(trade|trades|échange|echanges|doublon|doublons)$/i.test(t.name.trim())) || null;
        }

        const filterByTag = (card, tagObj) => {
            if (!tagObj) return true;
            return card.tagIds.includes(tagObj.id) || card.tagNames.includes(tagObj.name.toLowerCase());
        };

        const filteredCards = activeTag && options.filterByTag !== false
            ? normalizedCards.filter(c => filterByTag(c, activeTag))
            : normalizedCards;

        const tagsWithCounts = tagOptions.map(t => ({
            ...t,
            count: typeof t.cardCount === 'number' ? t.cardCount : normalizedCards.filter(c => filterByTag(c, t)).length
        }));

        const profileObj = {
            id: friendUserId,
            username: cleanUsername,
            avatar_url: data.avatar_url || null
        };

        this._pruneParticipants();
        if (this.cafeParticipants.size >= 30 && !this.cafeParticipants.has(cleanUsername.toLowerCase())) {
            const oldestKey = this.cafeParticipants.keys().next().value;
            if (oldestKey) this.cafeParticipants.delete(oldestKey);
        }
        this.cafeParticipants.set(cleanUsername.toLowerCase(), {
            userId: friendUserId,
            username: cleanUsername,
            avatar_url: profileObj.avatar_url,
            tags: tagsWithCounts,
            selectedTagId: activeTag ? activeTag.id : null,
            allCards: normalizedCards,
            tradeCards: filteredCards,
            lastActive: Date.now()
        });

        this.emit('colleague-connected', { profile: profileObj, totalCards: normalizedCards.length });

        return {
            profile: profileObj,
            tags: tagsWithCounts,
            selectedTag: activeTag,
            totalCardsCount: normalizedCards.length,
            filteredCardsCount: filteredCards.length,
            cards: filteredCards
        };
    }

    /**
     * Résout intégralement le profil d'un collègue sans mot de passe :
     * 1. Vérification locale si le compte est l'Hôte ou un Alt.
     * 2. Route officielle /api/profile/:username/collection (sans blocage RLS).
     * 3. Fallback PostgREST Supabase si l'API jeu est inaccessible.
     */
    async resolveColleagueProfile(username, options = {}) {
        const cleanUsername = String(username || '').trim();
        if (!cleanUsername) {
            throw new Error('Veuillez saisir un pseudo WikiMasters valide.');
        }

        // 1. Vérifier si le compte est l'Hôte ou un Alt en mémoire locale
        if (this.altCascadeManager && typeof this.altCascadeManager.getAccountsState === 'function') {
            try {
                const accs = this.altCascadeManager.getAccountsState();
                const all = [accs.mainAccount, ...(accs.altAccounts || [])].filter(Boolean);
                const localMatch = all.find(a => (a.username || '').toLowerCase() === cleanUsername.toLowerCase());
                if (localMatch && Array.isArray(localMatch.cards) && localMatch.cards.length > 0) {
                    const prices = this.getPrices();
                    const normalizedCards = localMatch.cards.map(c => this._normalizeUserCardRow(c, localMatch.id, localMatch.username, prices));
                    const pObj = { id: localMatch.id, username: localMatch.username, avatar_url: null };
                    return {
                        profile: pObj,
                        tags: [],
                        selectedTag: null,
                        totalCardsCount: normalizedCards.length,
                        filteredCardsCount: normalizedCards.length,
                        cards: normalizedCards
                    };
                }
            } catch (_) {}
        }

        // 1.5 Vérification dans la liste d'amis de l'Hôte (420askaat) sans mot de passe
        let verifiedFriendInfo = null;
        if (typeof this.getFriendsList === 'function') {
            try {
                const friendsData = await this.getFriendsList();
                const friendships = Array.isArray(friendsData?.friendships) ? friendsData.friendships : [];
                const hostUser = (this.getHostAuth()?.username || '').toLowerCase();
                const match = friendships.find(f => {
                    if (f.status !== 'accepted') return false;
                    const other = (f.requester?.username || '').toLowerCase() === hostUser ? f.addressee : f.requester;
                    return (other?.username || '').toLowerCase() === cleanUsername.toLowerCase();
                });
                if (match) {
                    const friend = (match.requester?.username || '').toLowerCase() === hostUser ? match.addressee : match.requester;
                    verifiedFriendInfo = {
                        id: friend?.id || 'verified-friend',
                        username: friend?.username || cleanUsername,
                        avatar_url: friend?.avatar_url || null,
                        isVerifiedFriend: true
                    };
                }
            } catch (err) {
                console.warn('[LAN-Server] Notice vérification liste d\'amis hôte:', err.message);
            }
        }

        // 2. Priorité API Officielle WikiMasters (Bypasse le RLS Supabase)
        try {
            const apiResult = await this.fetchProfileFromGameApi(cleanUsername, options);
            if (apiResult && apiResult.profile && apiResult.profile.id && apiResult.profile.id !== 'unknown') {
                return apiResult;
            }
        } catch (apiErr) {
            console.warn('[LAN-Server] Notice API jeu:', apiErr.message);
        }

        // 3. Fallback Supabase PostgREST avec gestion propre des erreurs RLS
        let profiles = null;
        try {
            profiles = await this.supabaseGet(
                `/profiles?username=ilike.${encodeURIComponent(cleanUsername)}&select=id,username,avatar_url`
            );
        } catch (supaErr) {
            if (supaErr.message && (supaErr.message.includes('42501') || supaErr.message.includes('permission denied'))) {
                throw new Error("⚠️ Session hôte requise : L'hôte doit être connecté à son compte dans l'application Aether pour charger les profils collègues (la table Supabase 'profiles' est protégée par Row-Level Security et interdit l'accès invité sans session hôte).");
            }
            throw supaErr;
        }

        if (!Array.isArray(profiles) || profiles.length === 0) {
            throw new Error(`Aucun profil joueur trouvé pour "${cleanUsername}".`);
        }

        // Priorité au match exact insensible à la casse
        const profile = profiles.find(p => p.username.toLowerCase() === cleanUsername.toLowerCase()) || profiles[0];
        const friendUserId = profile.id;

        // 2. Récupération des Tags du joueur
        let tags = [];
        try {
            tags = await this.supabaseGet(
                `/tags?user_id=eq.${encodeURIComponent(friendUserId)}&select=id,name,color&order=name.asc`
            );
        } catch (_) {
            tags = [];
        }

        // 3. Récupération paginée des cartes publiques du joueur
        const limit = Math.min(Number(options.limit) || 1000, 1000);
        const offset = Number(options.offset) || 0;
        const selectQuery = 'id,card_id,is_favorite,tags,user_card_tags(tag_id),card:card_id(id,title,wikipedia_title,description,category,rarity,attack,defense,image_url)';

        let rawCards = [];
        try {
            rawCards = await this.supabaseGet(
                `/user_cards?user_id=eq.${encodeURIComponent(friendUserId)}&select=${encodeURIComponent(selectQuery)}&order=obtained_at.desc,id.desc&limit=${limit}&offset=${offset}`
            );
        } catch {
            const strictSelect = 'id,card_id,is_favorite,tags,card:card_id(id,title,description,category,rarity,attack,defense,image_url)';
            try {
                rawCards = await this.supabaseGet(
                    `/user_cards?user_id=eq.${encodeURIComponent(friendUserId)}&select=${encodeURIComponent(strictSelect)}&order=obtained_at.desc,id.desc&limit=${limit}&offset=${offset}`
                );
            } catch (_) {
                rawCards = [];
            }
        }

        const prices = this.getPrices();
        const normalizedCards = (rawCards || []).map(row => this._normalizeUserCardRow(row, friendUserId, profile.username, prices));

        // 4. Filtrage applicatif par tag (ex: tag "trade")
        const requestedTagId = options.tagId || null;
        const requestedTagName = options.tagName ? String(options.tagName).toLowerCase() : null;

        let activeTag = null;
        if (requestedTagId) {
            activeTag = (tags || []).find(t => t.id === requestedTagId) || null;
        } else if (requestedTagName) {
            activeTag = (tags || []).find(t => t.name.toLowerCase() === requestedTagName) || null;
        } else {
            activeTag = (tags || []).find(t => /^(trade|trades|échange|echanges|doublon|doublons)$/i.test(t.name.trim())) || null;
        }

        const filterByTag = (card, tagObj) => {
            if (!tagObj) return true;
            return card.tagIds.includes(tagObj.id) || card.tagNames.includes(tagObj.name.toLowerCase());
        };

        const filteredCards = activeTag && options.filterByTag !== false
            ? normalizedCards.filter(c => filterByTag(c, activeTag))
            : normalizedCards;

        const tagsWithCounts = (tags || []).map(t => ({
            ...t,
            count: normalizedCards.filter(c => filterByTag(c, t)).length
        }));

        this._pruneParticipants();
        if (this.cafeParticipants.size >= 30 && !this.cafeParticipants.has(profile.username.toLowerCase())) {
            const oldestKey = this.cafeParticipants.keys().next().value;
            if (oldestKey) this.cafeParticipants.delete(oldestKey);
        }
        this.cafeParticipants.set(profile.username.toLowerCase(), {
            userId: friendUserId,
            username: profile.username,
            avatar_url: profile.avatar_url || null,
            tags: tagsWithCounts,
            selectedTagId: activeTag ? activeTag.id : null,
            allCards: normalizedCards,
            tradeCards: filteredCards,
            lastActive: Date.now()
        });

        this.emit('colleague-connected', { profile, totalCards: normalizedCards.length });

        return {
            profile: {
                id: friendUserId,
                username: profile.username,
                avatar_url: profile.avatar_url || null
            },
            tags: tagsWithCounts,
            selectedTag: activeTag,
            totalCardsCount: normalizedCards.length,
            filteredCardsCount: filteredCards.length,
            cards: filteredCards
        };
    }

    _normalizeUserCardRow(row, ownerId, ownerUsername, prices = {}) {
        const cardMeta = row.card || {};
        const title = (cardMeta.wikipedia_title || cardMeta.title || row.title || 'Carte Inconnue').trim();
        const rarity = cardMeta.rarity || row.rarity || 'C';

        // Extraction unifiée des tags (champ JSON/Array `tags` ou table de jointure `user_card_tags`)
        const tagIds = [];
        const tagNames = [];

        if (Array.isArray(row.tags)) {
            for (const t of row.tags) {
                if (typeof t === 'string') {
                    tagIds.push(t);
                    tagNames.push(t.toLowerCase());
                } else if (t && typeof t === 'object') {
                    if (t.id) tagIds.push(t.id);
                    if (t.tag_id) tagIds.push(t.tag_id);
                    if (t.name) tagNames.push(String(t.name).toLowerCase());
                }
            }
        }
        if (Array.isArray(row.user_card_tags)) {
            for (const uct of row.user_card_tags) {
                if (uct && uct.tag_id && !tagIds.includes(uct.tag_id)) {
                    tagIds.push(uct.tag_id);
                }
            }
        }

        const price = this.getCardMarketPrice({ title, rarity, card_id: row.card_id || cardMeta.id }, prices);

        return {
            id: row.id,
            user_card_id: row.id,
            card_id: row.card_id || cardMeta.id,
            user_id: ownerId,
            owner_username: ownerUsername,
            is_favorite: Boolean(row.is_favorite),
            title,
            description: cardMeta.description || '',
            category: cardMeta.category || '',
            rarity,
            attack: cardMeta.attack ?? cardMeta.atk ?? 0,
            defense: cardMeta.defense ?? cardMeta.def ?? 0,
            image_url: cardMeta.image_url || '',
            tagIds,
            tagNames,
            price
        };
    }

    // ========================================================================
    // 3. CALCULATEUR DE VALEUR EN WIKIBIDOUS (COMPATIBLE wikiM.user.js)
    // ========================================================================

    /**
     * Lit la cote d'une carte selon sa rareté dans `wmPriceData` / `wmPrices`.
     * Format supporté : { "Latios": { "C": 5, "UR": 450, "L": 2200 } }
     */
    getCardMarketPrice(card, prices = this.getPrices()) {
        return resolveCardPrice(card, prices, { fallbackToDefault: true });
    }

    /**
     * Calcule la valeur des deux paniers (Hôte vs Collègue) et la soulte d'équilibrage en Wikibidous.
     * Respecte la logique `diff = themStats.total - meStats.total` de `wikiM.user.js`.
     */
    calculateTradeBasket(hostCards = [], colleagueCards = []) {
        const prices = this.getPrices();

        const enrich = (list) => list.map(c => {
            const unitPrice = this.getCardMarketPrice(c, prices);
            return {
                ...c,
                user_card_id: c.user_card_id || c.id,
                card_id: c.card_id || c.card?.id,
                title: c.title || c.card?.title || 'Carte',
                rarity: c.rarity || c.card?.rarity || 'C',
                price: unitPrice
            };
        });

        const enrichedHost = enrich(hostCards);
        const enrichedColleague = enrich(colleagueCards);

        const hostTotal = enrichedHost.reduce((sum, c) => sum + c.price, 0);
        const colleagueTotal = enrichedColleague.reduce((sum, c) => sum + c.price, 0);

        // Du point de vue de l'Hôte : diff = valeur reçue (collègue) - valeur donnée (hôte)
        const netDiffForHost = Math.round(colleagueTotal - hostTotal);

        let initiatorWikibidous = 0; // Ajouté par celui qui initie l'offre
        let recipientWikibidous = 0; // Demandé au destinataire

        // Si l'Hôte initie le trade officiel POST /api/trades vers le collègue (recipient) :
        if (hostTotal < colleagueTotal) {
            // L'hôte donne moins en cartes que le collègue -> L'hôte ajoute des WB (initiator_wikibidous)
            initiatorWikibidous = Math.abs(netDiffForHost);
            recipientWikibidous = 0;
        } else if (hostTotal > colleagueTotal) {
            // L'hôte donne plus en cartes que le collègue -> Le collègue compense en WB (recipient_wikibidous)
            initiatorWikibidous = 0;
            recipientWikibidous = Math.abs(netDiffForHost);
        }

        return {
            hostStats: {
                count: enrichedHost.length,
                total: Math.round(hostTotal),
                cards: enrichedHost
            },
            colleagueStats: {
                count: enrichedColleague.length,
                total: Math.round(colleagueTotal),
                cards: enrichedColleague
            },
            diff: netDiffForHost,
            isBalanced: netDiffForHost === 0,
            initiator_wikibidous: initiatorWikibidous,
            recipient_wikibidous: recipientWikibidous,
            summaryText: netDiffForHost === 0
                ? 'Échange parfaitement équilibré (0 WB)'
                : netDiffForHost > 0
                    ? `L'hôte ajoute ${initiatorWikibidous} WB pour équilibrer`
                    : `Le collègue ajoute ${recipientWikibidous} WB pour équilibrer`
        };
    }

    // ========================================================================
    // 4. SOUMISSION DE PROPOSITION & MODE BOURSE CAFÉ (MATRICE CROISÉE)
    // ========================================================================

    /**
     * Crée une proposition de trade (brouillon) envoyée à l'hôte et prépare
     * automatiquement le plan de cascade furtif si certaines cartes de l'hôte sont sur un Alt.
     */
    async createTradeProposal(payload = {}) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('Payload de proposition invalide.');
        }
        if (payload.requestedCards !== undefined && !Array.isArray(payload.requestedCards)) {
            throw new Error('requestedCards doit être un tableau.');
        }
        if (payload.offeredCards !== undefined && !Array.isArray(payload.offeredCards)) {
            throw new Error('offeredCards doit être un tableau.');
        }
        const colleagueUsername = String(payload.username || payload.colleagueUsername || '').trim();
        const colleagueUserId = payload.recipient_id || payload.colleagueUserId;
        const requestedFromHost = Array.isArray(payload.requestedCards) ? payload.requestedCards : [];
        const offeredByColleague = Array.isArray(payload.offeredCards) ? payload.offeredCards : [];

        if (!colleagueUsername && !colleagueUserId) {
            throw new Error('Identifiant ou pseudo du collègue manquant.');
        }
        if (requestedFromHost.length === 0 && offeredByColleague.length === 0) {
            throw new Error('Le panier d\'échange ne peut pas être vide.');
        }
        if (requestedFromHost.length + offeredByColleague.length > 100) {
            throw new Error('Limite officielle dépassée : maximum 100 cartes au total par échange.');
        }

        const calculation = this.calculateTradeBasket(requestedFromHost, offeredByColleague);
        const hostAuth = this.getHostAuth();

        const initiatorWb = payload.initiator_wikibidous !== undefined
            ? Number(payload.initiator_wikibidous)
            : calculation.initiator_wikibidous;
        const recipientWb = payload.recipient_wikibidous !== undefined
            ? Number(payload.recipient_wikibidous)
            : calculation.recipient_wikibidous;

        // Vérification de la présence de cartes sur les comptes Alts via AltCascadeManager
        let cascadeSequence = null;
        if (this.altCascadeManager) {
            cascadeSequence = await this.altCascadeManager.buildTradeExecutionSequence({
                colleagueUserId: colleagueUserId || colleagueUsername,
                colleagueUsername,
                requestedHostCards: calculation.hostStats.cards,
                offeredColleagueCards: calculation.colleagueStats.cards,
                initiatorWikibidous: initiatorWb,
                recipientWikibidous: recipientWb
            });
        }

        // Construction du payload officiel POST https://www.wiki-masters.com/api/trades
        const officialTradePayload = {
            recipient_id: colleagueUserId,
            items: [
                ...calculation.hostStats.cards.map(c => ({
                    user_card_id: c.user_card_id || c.id,
                    card_id: c.card_id,
                    offered_by: hostAuth.userId
                })),
                ...calculation.colleagueStats.cards.map(c => ({
                    user_card_id: c.user_card_id || c.id,
                    card_id: c.card_id,
                    offered_by: colleagueUserId
                }))
            ],
            initiator_wikibidous: initiatorWb,
            recipient_wikibidous: recipientWb
        };

        const proposalId = `prop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const proposal = {
            id: proposalId,
            createdAt: new Date().toISOString(),
            status: cascadeSequence?.requiresAltCascade ? 'pending_alt_cascade' : 'draft_ready',
            colleague: {
                userId: colleagueUserId,
                username: colleagueUsername
            },
            calculation,
            officialTradePayload,
            cascadeSequence
        };

        while (this.tradeProposals.size >= 50) {
            const oldestId = this.tradeProposals.keys().next().value;
            if (!oldestId) break;
            this.tradeProposals.delete(oldestId);
        }
        this.tradeProposals.set(proposalId, proposal);
        this.emit('trade-proposal-received', proposal);

        return proposal;
    }

    _pruneParticipants() {
        const TTL_MS = 4 * 60 * 60 * 1000;
        const now = Date.now();
        for (const [k, p] of this.cafeParticipants.entries()) {
            if (!p?.lastActive || (now - p.lastActive) > TTL_MS) {
                this.cafeParticipants.delete(k);
            }
        }
    }

    /**
     * Génère l'état de la "Bourse d'Échange Café" (multi-collègues connectés en simultané)
     * avec la matrice de correspondance croisée (qui possède un doublon/carte taguée `trade`
     * qu'un autre participant ne possède pas encore).
     */
    async getCafeSessionMatrix() {
        const hostAuth = this.getHostAuth();
        const hostCatalog = await this.getHostCatalog();
        const prices = this.getPrices();

        const participantsList = [];

        // Participant 0 : L'Hôte (Compte principal + Alts)
        participantsList.push({
            userId: hostAuth.userId,
            username: hostAuth.username,
            isHost: true,
            totalCards: hostCatalog.length,
            tradeCards: hostCatalog,
            lastActive: Date.now()
        });

        for (const p of this.cafeParticipants.values()) {
            participantsList.push({
                userId: p.userId,
                username: p.username,
                avatar_url: p.avatar_url,
                isHost: false,
                selectedTagId: p.selectedTagId,
                totalCards: p.allCards.length,
                tradeCards: p.tradeCards,
                allCards: p.allCards,
                lastActive: p.lastActive
            });
        }

        // Construction de la matrice d'opportunités croisées entre tous les joueurs présents
        const crossMatches = [];

        for (let i = 0; i < participantsList.length; i++) {
            for (let j = 0; j < participantsList.length; j++) {
                if (i === j) continue;
                const giver = participantsList[i];
                const receiver = participantsList[j];

                const receiverOwnedTitles = new Set(
                    (receiver.allCards || receiver.tradeCards || []).map(c => (c.title || '').toLowerCase())
                );

                // Cartes proposées à l'échange par `giver` que `receiver` ne possède pas
                const missingCardsForReceiver = (giver.tradeCards || []).filter(c => {
                    const t = (c.title || '').toLowerCase();
                    return t && !receiverOwnedTitles.has(t);
                });

                if (missingCardsForReceiver.length > 0) {
                    const topCards = missingCardsForReceiver
                        .slice(0, 10)
                        .map(c => ({
                            user_card_id: c.user_card_id || c.id,
                            card_id: c.card_id,
                            title: c.title,
                            rarity: c.rarity,
                            price: this.getCardMarketPrice(c, prices),
                            sourceAccount: c.owner_username || giver.username
                        }));

                    crossMatches.push({
                        fromUsername: giver.username,
                        fromUserId: giver.userId,
                        toUsername: receiver.username,
                        toUserId: receiver.userId,
                        matchCount: missingCardsForReceiver.length,
                        totalValueWb: topCards.reduce((s, c) => s + c.price, 0),
                        sampleCards: topCards
                    });
                }
            }
        }

        return {
            activeParticipantsCount: participantsList.length,
            participants: participantsList.map(p => ({
                userId: p.userId,
                username: p.username,
                avatar_url: p.avatar_url || null,
                isHost: p.isHost,
                totalCards: p.totalCards,
                tradeableCount: (p.tradeCards || []).length,
                lastActive: p.lastActive
            })),
            crossMatches,
            pendingProposals: Array.from(this.tradeProposals.values())
        };
    }

    // ========================================================================
    // 5. ROUTEUR HTTP & GESTION DU CYCLE DE VIE DU SERVEUR
    // ========================================================================

    async start() {
        if (this.server) return this.getStatus();

        this.server = http.createServer((req, res) => {
            this._handleHttpRequest(req, res).catch(err => {
                console.error('[WM-LAN-Server] Erreur interne:', err);
                const code = err?.statusCode || 500;
                this._sendJson(res, code, { ok: false, error: err.message || 'Erreur interne du serveur LAN' }, req);
            });
        });

        await new Promise((resolve, reject) => {
            this.server.once('error', reject);
            this.server.listen(this.port, this.host, () => {
                const addr = this.server.address();
                if (addr && typeof addr === 'object' && addr.port) {
                    this.port = addr.port;
                }
                this.startedAt = Date.now();
                resolve();
            });
        });

        const status = await this.getStatus();
        console.log(`[WM-LAN-Server] Hub Wi-Fi démarré sur ${this.getBaseLanUrl()}`);
        this.emit('started', status);
        return status;
    }

    async stop() {
        if (!this.server) return;
        await new Promise(resolve => this.server.close(() => resolve()));
        this.server = null;
        this.startedAt = null;
        this.emit('stopped');
    }

    async getStatus() {
        this._pruneParticipants();
        const hostAuth = this.getHostAuth();
        const lanUrl = this.getLanUrl();
        const qr = await this.generateQrCode(lanUrl);
        const hostCatalog = await this.getHostCatalog();

        return {
            ok: true,
            running: Boolean(this.server),
            startedAt: this.startedAt,
            ip: this.getLocalIpAddress(),
            port: this.port,
            lanUrl,
            qrCode: qr,
            host: {
                userId: hostAuth.userId,
                username: hostAuth.username,
                catalogSize: hostCatalog.length,
                catalog: hostCatalog
            },
            stats: {
                connectedColleagues: this.cafeParticipants.size,
                pendingProposals: this.tradeProposals.size
            }
        };
    }

    _getAllowedOrigins() {
        return new Set([
            `http://${this.getLocalIpAddress()}:${this.port}`,
            `http://127.0.0.1:${this.port}`,
            `http://localhost:${this.port}`
        ]);
    }

    _getAllowedCorsOrigin(req) {
        const origin = req?.headers?.origin;
        if (!origin) return null;
        return this._getAllowedOrigins().has(origin) ? origin : false;
    }

    _securityHeaders(req) {
        const headers = {
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer'
        };
        const allowedOrigin = this._getAllowedCorsOrigin(req);
        if (allowedOrigin) {
            headers['Access-Control-Allow-Origin'] = allowedOrigin;
            headers['Vary'] = 'Origin';
            headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
            headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Aether-Token';
        }
        return headers;
    }

    _verifyToken(req, parsedUrl) {
        const headerTok = typeof req.headers['x-aether-token'] === 'string'
            ? req.headers['x-aether-token'].trim()
            : '';
        const queryTok = req.method === 'GET'
            ? (parsedUrl.searchParams.get('t') || '').trim()
            : '';
        const candidate = headerTok || queryTok;
        if (!candidate) return false;

        const expectedBuf = Buffer.from(this.sessionToken, 'utf8');
        const actualBuf = Buffer.from(candidate, 'utf8');
        if (expectedBuf.length !== actualBuf.length) return false;
        return crypto.timingSafeEqual(expectedBuf, actualBuf);
    }

    _checkRateLimit(ip, bucket, maxPerMin) {
        const now = Date.now();
        if (this._rateLimits.size > 200) {
            for (const [k, entry] of this._rateLimits.entries()) {
                if (now >= entry.resetAt) this._rateLimits.delete(k);
            }
        }
        const key = `${ip}:${bucket}`;
        const existing = this._rateLimits.get(key);
        if (!existing || now >= existing.resetAt) {
            this._rateLimits.set(key, { count: 1, resetAt: now + 60000 });
            return true;
        }
        existing.count += 1;
        return existing.count <= maxPerMin;
    }

    _sendJson(res, statusCode, data, req = null) {
        const body = JSON.stringify(data);
        res.writeHead(statusCode, {
            'Content-Type': 'application/json; charset=utf-8',
            ...this._securityHeaders(req)
        });
        res.end(body);
    }

    _readJsonBody(req) {
        return new Promise((resolve, reject) => {
            let raw = '';
            req.on('data', chunk => {
                raw += chunk;
                if (raw.length > 5 * 1024 * 1024) {
                    const err = new Error('Payload trop volumineux (> 5MB)');
                    err.statusCode = 413;
                    reject(err);
                    req.destroy();
                }
            });
            req.on('end', () => {
                if (!raw || !raw.trim()) return resolve({});
                try {
                    const parsed = JSON.parse(raw);
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                        const err = new Error('Le corps JSON doit être un objet.');
                        err.statusCode = 400;
                        return reject(err);
                    }
                    resolve(parsed);
                } catch {
                    const err = new Error('JSON invalide dans le corps de la requête');
                    err.statusCode = 400;
                    reject(err);
                }
            });
            req.on('error', reject);
        });
    }

    async _handleHttpRequest(req, res) {
        const corsCheck = this._getAllowedCorsOrigin(req);

        // Gestion du preflight CORS pour les smartphones (uniquement origines locales autorisées)
        if (req.method === 'OPTIONS') {
            if (corsCheck === false) {
                res.writeHead(403, this._securityHeaders(req));
                return res.end();
            }
            res.writeHead(204, this._securityHeaders(req));
            return res.end();
        }

        const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
        const pathname = parsedUrl.pathname;

        // 1. Service de la SPA Smartphone (src/ui/lan-web/index.html)
        if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html' || pathname === '/lan-web')) {
            if (fs.existsSync(this.uiFilePath)) {
                const html = fs.readFileSync(this.uiFilePath, 'utf8');
                res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                    ...this._securityHeaders(req)
                });
                return res.end(html);
            }
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...this._securityHeaders(req) });
            return res.end('Fichier src/ui/lan-web/index.html introuvable.');
        }

        // Protection CORS, Token & Rate-Limit sur toutes les routes /api/lan/*
        if (pathname.startsWith('/api/lan')) {
            if (corsCheck === false) {
                return this._sendJson(res, 403, { ok: false, error: 'Origine CORS non autorisée.' }, req);
            }
            if (!this._verifyToken(req, parsedUrl)) {
                return this._sendJson(res, 401, { ok: false, error: 'Token LAN manquant ou invalide. Scannez le QR Code Aether.' }, req);
            }
            const clientIp = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
            if (!this._checkRateLimit(clientIp, 'global', 120)) {
                return this._sendJson(res, 429, { ok: false, error: 'Trop de requêtes LAN. Patientez.' }, req);
            }
        }

        // 2. GET /api/lan/status
        if (req.method === 'GET' && pathname === '/api/lan/status') {
            const status = await this.getStatus();
            return this._sendJson(res, 200, status, req);
        }

        // 3. POST /api/lan/profile/:username
        const profileMatch = pathname.match(/^\/api\/lan\/profile\/([^/]+)$/);
        if (req.method === 'POST' && profileMatch) {
            const clientIp = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
            if (!this._checkRateLimit(clientIp, 'profile', 25)) {
                return this._sendJson(res, 429, { ok: false, error: 'Limite de requêtes profil atteinte.' }, req);
            }
            let username;
            try {
                username = decodeURIComponent(profileMatch[1]);
            } catch {
                return this._sendJson(res, 400, { ok: false, error: 'Pseudo invalide.' }, req);
            }
            const body = await this._readJsonBody(req);
            try {
                const profileResult = await this.resolveColleagueProfile(username, body);
                return this._sendJson(res, 200, { ok: true, ...profileResult }, req);
            } catch (err) {
                return this._sendJson(res, 404, { ok: false, error: err.message }, req);
            }
        }

        // 4. POST /api/lan/calculate
        if (req.method === 'POST' && pathname === '/api/lan/calculate') {
            const body = await this._readJsonBody(req);
            const hostCards = body.hostCards ?? body.requestedCards ?? [];
            const colleagueCards = body.colleagueCards ?? body.offeredCards ?? [];
            if (!Array.isArray(hostCards) || !Array.isArray(colleagueCards) || (hostCards.length + colleagueCards.length > 100)) {
                return this._sendJson(res, 400, { ok: false, error: 'Listes de cartes invalides (max 100 cartes).' }, req);
            }
            const result = this.calculateTradeBasket(hostCards, colleagueCards);
            return this._sendJson(res, 200, { ok: true, ...result }, req);
        }

        // 5. POST /api/lan/propose-trade
        if (req.method === 'POST' && pathname === '/api/lan/propose-trade') {
            const clientIp = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
            if (!this._checkRateLimit(clientIp, 'propose', 25)) {
                return this._sendJson(res, 429, { ok: false, error: 'Trop de propositions envoyées.' }, req);
            }
            const body = await this._readJsonBody(req);
            try {
                const proposal = await this.createTradeProposal(body);
                return this._sendJson(res, 201, { ok: true, proposal }, req);
            } catch (err) {
                return this._sendJson(res, 400, { ok: false, error: err.message }, req);
            }
        }

        // 6. GET /api/lan/cafe-session
        if (req.method === 'GET' && pathname === '/api/lan/cafe-session') {
            this._pruneParticipants();
            const sessionData = await this.getCafeSessionMatrix();
            return this._sendJson(res, 200, { ok: true, ...sessionData }, req);
        }

        return this._sendJson(res, 404, { ok: false, error: `Route inconnue: ${req.method} ${pathname}` }, req);
    }
}

module.exports = {
    LanTradeServer,
    SUPABASE_REF,
    SUPABASE_REST_URL,
    SUPABASE_ANON_KEY
};