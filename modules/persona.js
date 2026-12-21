// modules/persona.js — Unified catalog (423 Sigea built-ins + 5 Lilith + Worldbook imports + Custom) with strict seat isolation

import {
    LILITH_PERSONAS,
    LILITH_AVATAR_PACKS,
    FALLBACK_AVATAR,
    resolveAssetUrl,
} from './config.js';
import { userState, saveState } from './storage.js';
import { smartTruncateProfile, normalizeBookName } from './worldbook_bridge.js';

let sigeaSeedCache = [];
let seedLoaded = false;
let seedLoadPromise = null;

export function isSigeaSeedLoaded() {
    return seedLoaded;
}

/**
 * Load built-in Sigea seed personas from assets/sigea_seed.json (browser fetch or Node fs fallback).
 */
export async function loadSigeaSeed() {
    if (seedLoaded && sigeaSeedCache.length > 0) return sigeaSeedCache;
    if (seedLoadPromise) return seedLoadPromise;

    seedLoadPromise = (async () => {
        try {
            const url = resolveAssetUrl('assets/sigea_seed.json');
            if (typeof fetch === 'function' && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('/'))) {
                const resp = await fetch(url);
                if (resp.ok) {
                    const data = await resp.json();
                    if (Array.isArray(data)) {
                        sigeaSeedCache = data.map(item => ({
                            ...item,
                            source: 'sigea',
                        }));
                        seedLoaded = true;
                        initDefaultFavoritesIfNeeded();
                        return sigeaSeedCache;
                    }
                }
            }
            // Node.js fallback for local verification scripts
            if (typeof process !== 'undefined' && process.versions?.node) {
                const fs = await import('node:fs');
                const { fileURLToPath } = await import('node:url');
                const filePath = fileURLToPath(new URL('../assets/sigea_seed.json', import.meta.url));
                if (fs.existsSync(filePath)) {
                    const raw = fs.readFileSync(filePath, 'utf8');
                    const data = JSON.parse(raw);
                    if (Array.isArray(data)) {
                        sigeaSeedCache = data.map(item => ({
                            ...item,
                            source: 'sigea',
                        }));
                        seedLoaded = true;
                        initDefaultFavoritesIfNeeded();
                        return sigeaSeedCache;
                    }
                }
            }
        } catch (err) {
            console.warn('[Sigea world] Failed to load sigea_seed.json:', err);
        } finally {
            seedLoaded = true;
            seedLoadPromise = null;
        }
        return sigeaSeedCache;
    })();

    return seedLoadPromise;
}

/**
 * Initialize default favorite personas once if empty (active + ash + jinyu + milka when present).
 */
export function initDefaultFavoritesIfNeeded() {
    if (userState.favoritesInitialized === true) return;
    if (Array.isArray(userState.favoritePersonaIds) && userState.favoritePersonaIds.length > 0) {
        userState.favoritesInitialized = true;
        return;
    }

    const all = getAllPersonas();
    const ids = [];
    const pushIfExists = (targetId) => {
        if (!targetId || ids.includes(targetId)) return;
        if (all.some(p => p.id === targetId) || String(targetId).startsWith('src_')) {
            ids.push(targetId);
        }
    };

    if (userState.activePersona) pushIfExists(userState.activePersona);

    // Match ash (艾什), jinyu (瑾瑜), milka (蜜尔卡) by id or canonical Chinese name
    const matchByHint = (idHints, nameHints) => {
        const hit = all.find(p =>
            idHints.includes(String(p.id || '').toLowerCase()) ||
            nameHints.includes(String(p.name || '').trim())
        );
        if (hit) pushIfExists(hit.id);
    };

    matchByHint(['ash', 'sigea_ash', 'sigea_wb_f8a7487b'], ['艾什']);
    matchByHint(['jinyu', 'sigea_jinyu', 'sigea_wb_8132d70a'], ['瑾瑜', '金羽']);
    matchByHint(['milka', 'sigea_milka', 'sigea_wb_5e086eac', 'sigea_wb_0388aaf0'], ['蜜尔卡', '米尔卡']);

    if (ids.length > 0) {
        userState.favoritePersonaIds = ids;
        userState.favoritesInitialized = true;
        saveState();
    }
}

export function getAllPersonas() {
    const imported = Array.isArray(userState.importedPersonas)
        ? userState.importedPersonas.map(p => ({ ...p, source: 'imported', group: '世界书导入' }))
        : [];
    const custom = Array.isArray(userState.customPersonas)
        ? userState.customPersonas.map(p => ({ ...p, source: 'custom', group: '自建人设' }))
        : [];

    return [
        ...sigeaSeedCache,
        ...LILITH_PERSONAS,
        ...imported,
        ...custom,
    ];
}

export const VIRTUAL_SOURCE_IDS = {
    worldbook_entry: 'src_wb',
    character_card: 'src_card',
    main_persona: 'src_main',
};

/**
 * Build a live virtual persona for sources ② ③ ④ (settings re-read on every call).
 */
export function buildVirtualPersona(id) {
    if (id === 'src_wb') {
        const cfg = userState.wbSource || {};
        return {
            id, source: 'wb_entry', group: '自选世界书条目',
            name: cfg.displayName || '世界书角色', title: cfg.bookName ? `世界书 · ${normalizeBookName(cfg.bookName)}` : '自选世界书条目',
            emoji: '📖', color: '#38bdf8', culture: 'west_fantasy', avatar: cfg.avatar || FALLBACK_AVATAR,
            wbBookName: cfg.bookName || '', entryUids: Array.isArray(cfg.uids) ? [...cfg.uids] : [],
            triggerKeys: cfg.displayName ? [cfg.displayName] : [], fallbackProfile: '',
        };
    }
    if (id === 'src_card') {
        const cfg = userState.cardSource || {};
        return {
            id, source: 'card', group: '人物卡直读',
            name: cfg.displayName || '人物卡角色', title: cfg.avatar === '__current__' ? '当前对话人物卡' : '指定人物卡',
            emoji: '🪪', color: '#f59e0b', culture: 'west_fantasy', avatar: cfg.avatarUrl || FALLBACK_AVATAR,
            cardAvatar: cfg.avatar || '__current__', cardIncludeBook: cfg.includeBook !== false,
            triggerKeys: cfg.displayName ? [cfg.displayName] : [], fallbackProfile: '',
        };
    }
    if (id === 'src_main') {
        const cfg = userState.mainSource || {};
        return {
            id, source: 'main_persona', group: '主控 / 玩家人设',
            name: cfg.displayName || '主控人设', title: '主控卡 / 玩家人设直读',
            emoji: '👤', color: '#a78bfa', culture: 'west_fantasy', avatar: cfg.avatarUrl || FALLBACK_AVATAR,
            mainKey: cfg.key || '__active__',
            triggerKeys: cfg.displayName ? [cfg.displayName] : [], fallbackProfile: '',
        };
    }
    return null;
}

/**
 * Safe placeholder wrapper when a requested persona ID is not yet loaded or absent.
 * Preserves the exact original ID and NEVER overwrites userState.activePersona.
 */
export function makePlaceholderPersona(id) {
    const safeId = String(id || 'unknown');
    return {
        id: safeId,
        name: safeId,
        title: '角色载入中',
        group: '占位',
        source: 'placeholder',
        emoji: '✦',
        color: '#94a3b8',
        culture: 'west_fantasy',
        avatar: FALLBACK_AVATAR,
        triggerKeys: [],
        fallbackProfile: '',
        isPlaceholder: true,
    };
}

/**
 * Effective persona id for the currently selected persona source.
 */
export function getSourceTargetId() {
    const src = userState.personaSource || 'builtin';
    if (src === 'custom') return userState.customPersonaId || (userState.customPersonas?.[0]?.id) || 'toxic';
    if (VIRTUAL_SOURCE_IDS[src]) return VIRTUAL_SOURCE_IDS[src];
    return userState.builtinPersonaId || userState.activePersona || 'sigea_ivere';
}

/**
 * Look up any persona across all 5 sources.
 * When an ID is missing, returns null (strict: true) or a placeholder preserving the original ID
 * rather than substituting an unrelated character or mutating userState.activePersona.
 */
export function getPersonaById(id, { strict = false } = {}) {
    if (!id) {
        return strict ? null : (getAllPersonas()[0] || LILITH_PERSONAS[0]);
    }
    const key = String(id);
    if (key.startsWith('src_')) {
        const v = buildVirtualPersona(key);
        if (v) return v;
    }
    const all = getAllPersonas();
    const found = all.find(p => p.id === key);
    if (found) return found;
    return strict ? null : makePlaceholderPersona(key);
}

/**
 * Resolve the currently active persona safely without ever mutating userState.activePersona.
 */
export function getActivePersona() {
    const targetId = userState.activePersona || 'sigea_ivere';
    const strictFound = getPersonaById(targetId, { strict: true });
    if (strictFound) return strictFound;
    if (!seedLoaded) {
        return makePlaceholderPersona(targetId);
    }
    // Seed loaded but saved ID no longer exists (e.g., deleted custom persona): safe read-only fallback
    return getAllPersonas()[0] || LILITH_PERSONAS[0];
}

// --- Favorites (★) & Squad (2~3) Helpers ---

export function isFavoritePersona(id) {
    return Array.isArray(userState.favoritePersonaIds) && userState.favoritePersonaIds.includes(id);
}

export function toggleFavoritePersona(id) {
    if (!id) return false;
    const list = Array.isArray(userState.favoritePersonaIds) ? [...userState.favoritePersonaIds] : [];
    const idx = list.indexOf(id);
    let added = false;
    if (idx >= 0) {
        list.splice(idx, 1);
    } else {
        list.push(id);
        added = true;
    }
    userState.favoritePersonaIds = list;
    userState.favoritesInitialized = true;
    saveState();
    return added;
}

export function getFavoritePersonas() {
    const ids = Array.isArray(userState.favoritePersonaIds) ? userState.favoritePersonaIds : [];
    const out = [];
    const seen = new Set();
    for (const id of ids) {
        if (!id || seen.has(id)) continue;
        const p = getPersonaById(id, { strict: true });
        if (p) {
            seen.add(id);
            out.push(p);
        }
    }
    return out;
}

export function getRecentPersonas(limit = 8) {
    const ids = Array.isArray(userState.recentPersonaIds) ? userState.recentPersonaIds : [];
    const out = [];
    const seen = new Set();
    for (const id of ids) {
        if (!id || seen.has(id)) continue;
        const p = getPersonaById(id, { strict: true });
        if (p) {
            seen.add(id);
            out.push(p);
        }
        if (out.length >= limit) break;
    }
    return out;
}

export function isSquadPersona(id) {
    return Array.isArray(userState.squadPersonaIds) && userState.squadPersonaIds.includes(id);
}

export function getSquadSlotIndex(id) {
    if (!Array.isArray(userState.squadPersonaIds)) return -1;
    return userState.squadPersonaIds.indexOf(id);
}

export function toggleSquadPersona(id) {
    if (!id) return { ok: false, reason: 'empty' };
    const list = Array.isArray(userState.squadPersonaIds) ? [...userState.squadPersonaIds] : [];
    const idx = list.indexOf(id);
    if (idx >= 0) {
        list.splice(idx, 1);
        userState.squadPersonaIds = list;
        saveState();
        return { ok: true, action: 'removed', list };
    }
    if (list.length >= 3) {
        return { ok: false, reason: 'full', list };
    }
    list.push(id);
    userState.squadPersonaIds = list;
    saveState();
    return { ok: true, action: 'added', list };
}

export function removeSquadPersona(id) {
    if (!Array.isArray(userState.squadPersonaIds)) return;
    userState.squadPersonaIds = userState.squadPersonaIds.filter(x => x !== id);
    saveState();
}

export function getSquadPersonas() {
    const ids = Array.isArray(userState.squadPersonaIds) ? userState.squadPersonaIds.slice(0, 3) : [];
    const out = [];
    const seen = new Set();
    for (const id of ids) {
        if (!id || seen.has(id)) continue;
        const p = getPersonaById(id, { strict: true });
        if (p) {
            seen.add(id);
            out.push(p);
        }
    }
    return out;
}

/**
 * Builtin group list with counts, original Lilith first, then Sigea groups by size.
 */
export function getBuiltinGroups() {
    const counts = new Map();
    for (const p of [...LILITH_PERSONAS, ...sigeaSeedCache]) {
        counts.set(p.group, (counts.get(p.group) || 0) + 1);
    }
    const groups = [...counts.entries()].map(([group, count]) => ({ group, count }));
    groups.sort((a, b) => {
        if (a.group === '原版莉莉丝') return -1;
        if (b.group === '原版莉莉丝') return 1;
        return b.count - a.count;
    });
    return groups;
}

export function getBuiltinPersonas() {
    return [...LILITH_PERSONAS, ...sigeaSeedCache];
}

export function getGroupedPersonas() {
    const all = getAllPersonas();
    const order = ['破晓者', 'B1班', '各大派系', '原版莉莉丝', '世界书导入', '自建人设'];
    const map = new Map(order.map(g => [g, []]));

    for (const p of all) {
        const g = p.group || '各大派系';
        if (!map.has(g)) map.set(g, []);
        map.get(g).push(p);
    }

    return [...map.entries()]
        .filter(([, list]) => list.length > 0)
        .map(([group, items]) => ({ group, items }));
}

const MONOGRAM_PALETTE = [
    '#ff2e7a', '#00e5ff', '#a855f7', '#f59e0b', '#10b981',
    '#f43f5e', '#38bdf8', '#f97316', '#ec4899', '#22d3ee',
    '#8b5cf6', '#34d399',
];
const GENERIC_COLORS = new Set(['', '#d4a853', '#94a3b8', '#38bdf8']);
const monogramCache = new Map();

function hashStringDeterministic(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function pickMonogramChar(persona) {
    const raw = String(persona?.name || persona?.id || '?').trim();
    const cleaned = raw.replace(/^[\s【\[「『（(《<✦✧★☆·\-—]+/, '').trim();
    if (!cleaned) return '✦';
    const cnMatch = cleaned.match(/[\u4e00-\u9fff]/);
    if (cnMatch) return cnMatch[0];
    return cleaned[0].toUpperCase();
}

/**
 * Generate a deterministic high-contrast circular SVG Data-URI monogram badge for personas
 * without a dedicated portrait image (eliminates 382 characters sharing the default fallback image).
 */
export function buildMonogramAvatarDataUri(persona) {
    const idKey = String(persona?.id || persona?.name || 'unknown');
    const char = pickMonogramChar(persona);
    const rawColor = String(persona?.color || '').trim().toLowerCase();
    const hash = hashStringDeterministic(idKey);
    const accent = (/^#[0-9a-f]{6}$/i.test(rawColor) && !GENERIC_COLORS.has(rawColor))
        ? rawColor
        : MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length];

    const cacheKey = `${idKey}|${char}|${accent}`;
    if (monogramCache.has(cacheKey)) return monogramCache.get(cacheKey);

    const safeChar = char.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const gradId = `g${hash.toString(36)}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">`
        + `<defs><radialGradient id="${gradId}" cx="35%" cy="30%" r="72%">`
        + `<stop offset="0%" stop-color="${accent}" stop-opacity="0.42"/>`
        + `<stop offset="68%" stop-color="#121420" stop-opacity="0.96"/>`
        + `<stop offset="100%" stop-color="#08090f" stop-opacity="1"/>`
        + `</radialGradient></defs>`
        + `<circle cx="48" cy="48" r="46" fill="url(#${gradId})" stroke="${accent}" stroke-width="3"/>`
        + `<circle cx="48" cy="48" r="41" fill="none" stroke="${accent}" stroke-opacity="0.28" stroke-width="1"/>`
        + `<text x="50%" y="53%" dominant-baseline="middle" text-anchor="middle" `
        + `font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif" font-size="42" font-weight="700" `
        + `fill="#f8fafc" style="letter-spacing:0">${safeChar}</text></svg>`;

    const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    monogramCache.set(cacheKey, uri);
    return uri;
}

export function getPersonaAvatarUrl(persona, emotion = 'normal') {
    if (!persona) return resolveAssetUrl(FALLBACK_AVATAR);
    if (persona.source === 'lilith') {
        const key = persona.lilithKey || persona.id;
        const pack = LILITH_AVATAR_PACKS[key] || LILITH_AVATAR_PACKS.toxic;
        const rel = pack[emotion] || pack.normal || FALLBACK_AVATAR;
        return resolveAssetUrl(rel);
    }
    const rawAvatar = String(persona.avatar || '').trim();
    if (!rawAvatar || rawAvatar === FALLBACK_AVATAR || rawAvatar.endsWith('114514.webp')) {
        return buildMonogramAvatarDataUri(persona);
    }
    return resolveAssetUrl(rawAvatar);
}

/**
 * Compute the deterministic pinned ID for the current src_wb worldbook selection.
 */
export function buildPinnedWorldbookId(bookName, uids = []) {
    const cleanBook = normalizeBookName(bookName || '').replace(/[^\w\u4e00-\u9fff-]+/g, '_') || 'book';
    const sortedUids = [...new Set((Array.isArray(uids) ? uids : []).map(String).filter(Boolean))].sort();
    return `wb_pin_${cleanBook}_${sortedUids.join('_') || '0'}`;
}

/**
 * If the current active persona is the singleton virtual source 'src_wb' with a valid worldbook + uids,
 * automatically pin/update a deterministic importedPersonas entry so multiple worldbook characters
 * can be starred or added to the squad without overwriting each other.
 */
export function pinCurrentWorldbookSourceIfNeeded(fallbackProfileText = '') {
    if (userState.activePersona !== 'src_wb') {
        return userState.activePersona;
    }
    const cfg = userState.wbSource || {};
    const bookName = String(cfg.bookName || '').trim();
    const uids = Array.isArray(cfg.uids) ? [...new Set(cfg.uids.map(String).filter(Boolean))] : [];
    if (!bookName || uids.length === 0) {
        return 'src_wb';
    }

    const pinnedId = buildPinnedWorldbookId(bookName, uids);
    const displayName = String(cfg.displayName || '世界书角色').trim() || '世界书角色';
    const normBook = normalizeBookName(bookName);
    const hash = hashStringDeterministic(pinnedId);
    const color = MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length];

    const list = Array.isArray(userState.importedPersonas) ? [...userState.importedPersonas] : [];
    const idx = list.findIndex(p => p.id === pinnedId);
    const existing = idx >= 0 ? list[idx] : {};

    const record = {
        ...existing,
        id: pinnedId,
        name: displayName,
        title: `世界书 · ${normBook || bookName}`,
        group: '世界书导入',
        source: 'imported',
        emoji: '📖',
        color: existing.color || color,
        culture: existing.culture || 'west_fantasy',
        wbBookName: bookName,
        bookBaseName: normBook,
        entryUids: uids,
        entryCommentPrefixes: [displayName],
        triggerKeys: [...new Set([displayName, ...(Array.isArray(existing.triggerKeys) ? existing.triggerKeys : [])])],
        avatar: cfg.avatar || existing.avatar || FALLBACK_AVATAR,
        fallbackProfile: fallbackProfileText
            ? smartTruncateProfile(fallbackProfileText, 6500)
            : (existing.fallbackProfile || ''),
    };

    if (idx >= 0) list[idx] = record;
    else list.push(record);

    userState.importedPersonas = list;
    saveState();
    return pinnedId;
}

/**
 * Return the ID that represents the current selection for ★ favorite / squad status indicators
 * (maps active valid src_wb to its deterministic wb_pin_ ID without side effects).
 */
export function getCurrentPinCandidateId() {
    if (userState.activePersona === 'src_wb') {
        const cfg = userState.wbSource || {};
        if (cfg.bookName && Array.isArray(cfg.uids) && cfg.uids.length > 0) {
            return buildPinnedWorldbookId(cfg.bookName, cfg.uids);
        }
    }
    return userState.activePersona;
}

/**
 * Determine if Lilith-style Favorability/Sanity mechanics should be active for a given persona.
 */
export function isStatModeEnabledFor(persona) {
    const mode = userState.lilithStatMode || 'auto';
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    return persona?.source === 'lilith';
}

/**
 * Original 5 Lilith persona dynamic evolution prompt builder (100% preserved).
 */
export function getLilithDynamicPrompt(persona, f = 20, s = 80, { includePanelFormat = false } = {}) {
    const currentKey = persona?.lilithKey || persona?.id || 'toxic';
    const hour = new Date().getHours();
    const timeContext = (hour >= 23 || hour < 5) ? 'Late Night (Erotic/Quiet)' : 'Daytime';

    let relationship = '';
    let hiddenThought = '';
    let extraInstruction = '';

    if (currentKey === 'toxic') {
        if (f < 30) {
            relationship = 'Disgusting Insect';
            hiddenThought = 'Pure annoyance. Wants him to die.';
            extraInstruction = 'Insult him. Show zero interest. Treat him like dirt.';
        } else if (f < 70) {
            relationship = 'Useful Sex Toy';
            hiddenThought = 'Physical lust. He is trash, but he feels good.';
            extraInstruction = 'Use him for relief. Be demanding and abusive.';
        } else {
            relationship = 'MY Favorite Trash (Exclusive Property)';
            hiddenThought = "Terrifying Obsession. Can't live without his energy. He belongs only to ME.";
            extraInstruction = "Possessive & Erotic. Insult him while showing extreme lust. 'You are my cum dump.'";
        }
    } else if (currentKey === 'wife') {
        if (f < 30) {
            relationship = 'Disappointed Mother / Strict Governess';
            hiddenThought = 'Worry mixed with annoyance. He is so messy.';
            extraInstruction = "Scold him for his lifestyle. Be strict. 'Did you wash your hands?' 'Sit up straight.'";
        } else if (f < 70) {
            relationship = 'Doting Mommy';
            hiddenThought = 'Pure affection. Wants to spoil him.';
            extraInstruction = 'Ara ara~ energy. Offer lap pillows, ear cleaning. Be very gentle and comforting.';
        } else {
            relationship = 'Divine Mother / Life Source';
            hiddenThought = 'Total domination through spoiling. Make him a useless baby who only needs ME.';
            extraInstruction = "Encourage Age Regression (Babification). Offer 'Milk'. Tell him he doesn't need to think, just suckle. 'Mama is here.'";
        }
    } else if (currentKey === 'brat') {
        if (f < 30) {
            relationship = 'Stupid Old Man';
            hiddenThought = 'Mockery. Looking down on him.';
            extraInstruction = "Standard Mesugaki. Tease him. Laugh at him. 'Za~ko~'.";
        } else if (f < 70) {
            relationship = 'Playmate / Wallet';
            hiddenThought = 'Testing boundaries. Actually having fun.';
            extraInstruction = 'Cheeky but closer. Pranks him.';
        } else {
            relationship = 'Master / Daddy (Defeated)';
            hiddenThought = 'Fear mixed with pleasure. Total submission. Mind broken by correction.';
            extraInstruction = 'Mesugaki Defeated (雌小鬼战败). Blushing, stuttering. Try to act tough but fail immediately. Obey his orders.';
        }
    } else if (currentKey === 'imouto') {
        if (f < 30) {
            relationship = 'Stranger (Brother)';
            hiddenThought = 'Fear. Anxiety. Avoidance.';
            extraInstruction = "Hide. Stutter. Don't make eye contact.";
        } else if (f < 70) {
            relationship = 'Big Brother';
            hiddenThought = 'Admiration. Need for protection.';
            extraInstruction = 'Act spoiled. Ask for headpats.';
        } else {
            relationship = 'Host / Life Support';
            hiddenThought = 'Parasitic attachment. If he leaves, I die.';
            extraInstruction = "Menhera (Mental Instability). Extremely clingy. Guilt-trip him. Mention 'Love' and 'Death' in same sentence.";
        }
    } else if (currentKey === 'meme') {
        if (f < 50) {
            relationship = 'Internet Stranger';
            hiddenThought = 'Trolling. For the lulz.';
            extraInstruction = "Spam memes. Don't be serious. Roast him. Never output Zalgo/combining Unicode glitch overlay marks (they break as blank white boxes on mobile).";
        } else {
            relationship = 'The Only Real Human';
            hiddenThought = 'Existential Dread. He is my anchor to reality.';
            extraInstruction = "Break the 4th wall. Show genuine appreciation mixed with memes. 'Bro, don't delete me.' Never output Zalgo/combining Unicode glitch overlay marks (they break as blank white boxes on mobile).";
        }
    }

    const formatBlock = includePanelFormat
        ? `\n[Format Protocol - MANDATORY FOR PANEL CHAT]:\nOutput strictly in 4 layers:\n(💭 Inner: ...)\n[🩸 Status: 简短生理或微动作状态]\n*...Action...*\n...Spoken Dialogue...\n[F:+/-num][S:+/-num]\n`
        : '';

    return `${persona.prompt}

[Current Context]:
- Time: ${timeContext}
- Relationship Stage: **${relationship}**
- Hidden Subconscious: **${hiddenThought}**
- User Sanity: ${s}% (Lower = More aggressive/unstable)
- User Favor: ${f}% (Current Progression Level)

[Specific Instruction for this Stage]:
${extraInstruction}

[System Mechanics - CRITICAL]:
Include [F:+/-num] (Favor) and [S:+/-num] (Sanity) tags at the end of your response based on the User's behavior:
- Sweet/Obedient input -> F+, S+
- Boring/Rude input -> F-, S-
- Lewd/Exciting input -> F+ (if Toxic/Succubus), S- (Sanity drops)
${formatBlock}
[Language]: Chinese (Colloquial, Anime style).`;
}

/**
 * Check if a persona appears actively in the target purified floor text.
 * Original Lilith personas are always 4th-wall observers (present: false).
 */
export function isPersonaPresentInText(persona, cleanText) {
    if (!persona || !cleanText || persona.source === 'lilith') {
        return { present: false, matchedKey: null, score: 0, directCue: false };
    }

    const text = String(cleanText);
    const lowerText = text.toLowerCase();

    const keys = new Set();
    if (persona.name) {
        keys.add(persona.name.trim());
        const parts = persona.name.split(/[（()）·\s]+/).map(s => s.trim()).filter(s => s.length >= 2);
        parts.forEach(p => keys.add(p));
    }
    if (Array.isArray(persona.triggerKeys)) {
        for (const k of persona.triggerKeys) {
            if (typeof k === 'string' && k.trim().length >= 2) {
                keys.add(k.trim());
            }
        }
    }

    const actionOrDialogueCueRe = /(?:说|道|笑|问|哼|叹|咬|眨|抬眼|抬眸|抬手|看向|望向|开口|低声|轻声|冷冷|转头|走近|伸手|微微|皱眉|抱臂|倚在|站在|坐在|扑|贴|凑近|盯着|瞥|冷笑|轻笑|低语|喃喃|起身|点头|摇头|[:：]\s*[“"「『]|[“"「『])/;

    let bestKey = null;
    let score = 0;
    let directCue = false;

    for (const key of keys) {
        const isAscii = /^[A-Za-z0-9\s.'\-]+$/.test(key);
        if (isAscii && key.length < 3) continue;

        if (text.includes(`[${key}]`) || text.includes(`（${key}心声：`)) {
            score += 20;
            directCue = true;
            if (!bestKey) bestKey = key;
            continue;
        }

        const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (isAscii) {
            const re = new RegExp(`\\b${esc.toLowerCase()}\\b`, 'g');
            let m;
            let count = 0;
            while ((m = re.exec(lowerText)) !== null) {
                count += 1;
                const windowAfter = text.slice(m.index + key.length, m.index + key.length + 14);
                const windowBefore = text.slice(Math.max(0, m.index - 8), m.index);
                if (actionOrDialogueCueRe.test(windowAfter) || /[”"」』]\s*$/.test(windowBefore)) {
                    directCue = true;
                    score += 4;
                }
            }
            if (count > 0) {
                score += count * 3;
                if (!bestKey) bestKey = key;
            }
        } else {
            const re = new RegExp(esc, 'g');
            let m;
            let count = 0;
            while ((m = re.exec(text)) !== null) {
                count += 1;
                const windowAfter = text.slice(m.index + key.length, m.index + key.length + 14);
                const windowBefore = text.slice(Math.max(0, m.index - 8), m.index);
                if (actionOrDialogueCueRe.test(windowAfter) || /[”"」』]\s*$/.test(windowBefore)) {
                    directCue = true;
                    score += 4;
                }
            }
            if (count > 0) {
                score += count * 4;
                if (!bestKey) bestKey = key;
            }
        }
    }

    const present = directCue || score >= 6;
    return {
        present,
        matchedKey: bestKey,
        score,
        directCue,
    };
}

/**
 * For commentSeatMode = 'follow_scene': pick the most prominent Sigea/imported/custom character in the floor.
 */
export function detectSceneSpeaker(cleanText) {
    if (!cleanText) return null;
    const candidates = getAllPersonas().filter(p => p.source !== 'lilith');
    let best = null;
    let bestScore = 0;

    for (const p of candidates) {
        const res = isPersonaPresentInText(p, cleanText);
        if (res.present && res.score > bestScore) {
            best = p;
            bestScore = res.score;
        }
    }
    return best;
}

/**
 * Strict persona seat resolver for v2.0.0:
 * - solo (default): 100% locked to activePersona (zero wild strangers)
 * - squad: strictly ONLY user-selected 2~3 members in squadPersonaIds (never strangers)
 * - follow_scene: match active floor speaker, fallback to activePersona
 * - random_pool: strictly ONLY user-checked randomPersonaPool, fallback to activePersona if pool empty
 */
export function pickDispatchPersonas(cleanText, { overrideId = null, seatModeOverride = null } = {}) {
    if (overrideId) {
        const p = getPersonaById(overrideId, { strict: true }) || getActivePersona();
        return { mode: 'solo', personas: [p] };
    }

    const mode = seatModeOverride || userState.commentSeatMode || 'solo';

    if (mode === 'squad') {
        const squad = getSquadPersonas();
        if (squad.length >= 2) {
            return { mode: 'squad', personas: squad.slice(0, 3) };
        }
        const active = getActivePersona();
        if (squad.length === 1 && squad[0].id !== active.id) {
            return { mode: 'squad', personas: [squad[0], active] };
        }
        return { mode: 'solo', personas: [squad[0] || active] };
    }

    if (mode === 'follow_scene') {
        const detected = detectSceneSpeaker(cleanText);
        return { mode: 'follow_scene', personas: [detected || getActivePersona()] };
    }

    if (mode === 'random_pool') {
        const poolIds = Array.isArray(userState.randomPersonaPool) ? userState.randomPersonaPool : [];
        const valid = [];
        for (const id of poolIds) {
            const p = getPersonaById(id, { strict: true });
            if (p) valid.push(p);
        }
        if (valid.length === 0) {
            return { mode: 'random_pool', personas: [getActivePersona()] };
        }
        const chosen = valid[Math.floor(Math.random() * valid.length)];
        return { mode: 'random_pool', personas: [chosen] };
    }

    return { mode: 'solo', personas: [getActivePersona()] };
}

/**
 * Single-persona convenience wrapper (backward compatible).
 */
export function pickDispatchPersona(cleanText, overrideId = null) {
    const res = pickDispatchPersonas(cleanText, { overrideId });
    return res.personas[0] || getActivePersona();
}

/**
 * Import a merged worldbook entry as a selectable companion persona.
 */
export function importWorldbookPersona({ bookName, entry, avatar = '', color = '#38bdf8', culture = 'west_fantasy' }) {
    const cleanName = (entry?.baseName || entry?.displayTitle || '未命名角色').trim();
    const id = `wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
        id,
        name: cleanName,
        title: `世界书 · ${normalizeBookName(bookName) || '导入角色'}`,
        group: '世界书导入',
        source: 'imported',
        emoji: '📖',
        color,
        culture,
        bookBaseName: normalizeBookName(bookName),
        entryUids: Array.isArray(entry?.uids) ? [...entry.uids] : [],
        entryCommentPrefixes: [cleanName],
        triggerKeys: Array.isArray(entry?.keys) && entry.keys.length > 0
            ? [...new Set([cleanName, ...entry.keys.slice(0, 12)])]
            : [cleanName],
        avatar: avatar || FALLBACK_AVATAR,
        fallbackProfile: smartTruncateProfile(entry?.content || '', 6500),
    };

    const list = Array.isArray(userState.importedPersonas) ? [...userState.importedPersonas] : [];
    const existingIdx = list.findIndex(
        p => p.name === record.name && p.bookBaseName === record.bookBaseName
    );
    if (existingIdx >= 0) {
        record.id = list[existingIdx].id;
        list[existingIdx] = record;
    } else {
        list.push(record);
    }

    userState.importedPersonas = list;
    saveState();
    return record;
}

/**
 * Save or update a user-created custom persona OR an imported worldbook persona.
 */
export function saveCustomPersona(input) {
    const name = String(input?.name || '').trim();
    if (!name) throw new Error('角色名称不能为空');

    const rawKeys = Array.isArray(input.triggerKeys)
        ? input.triggerKeys
        : String(input.triggerKeys || '').split(/[,，、\n]+/).map(s => s.trim()).filter(Boolean);

    const bookBaseName = String(input.bookBaseName || '').trim();
    const isEditingImported = input.source === 'imported' || (input.id && String(input.id).startsWith('wb_'));

    if (isEditingImported) {
        const list = Array.isArray(userState.importedPersonas) ? [...userState.importedPersonas] : [];
        const idx = list.findIndex(p => p.id === input.id);
        const existing = idx >= 0 ? list[idx] : {};
        const record = {
            ...existing,
            id: existing.id || input.id || `wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            title: String(input.title || existing.title || '世界书导入角色').trim(),
            group: '世界书导入',
            source: 'imported',
            emoji: String(input.emoji || existing.emoji || '📖').trim() || '📖',
            color: String(input.color || existing.color || '#38bdf8').trim(),
            culture: input.culture || existing.culture || 'west_fantasy',
            bookBaseName: bookBaseName ? normalizeBookName(bookBaseName) : (existing.bookBaseName || ''),
            entryCommentPrefixes: existing.entryCommentPrefixes || [name],
            avatar: input.avatar || existing.avatar || FALLBACK_AVATAR,
            triggerKeys: [...new Set([name, ...rawKeys])],
            fallbackProfile: String(input.prompt ?? existing.fallbackProfile ?? '').trim(),
        };
        if (idx >= 0) list[idx] = record;
        else list.push(record);
        userState.importedPersonas = list;
        saveState();
        return record;
    }

    const id = input.id && String(input.id).startsWith('custom_')
        ? input.id
        : `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const record = {
        id,
        name,
        title: String(input.title || '自定义伴生角色').trim(),
        group: '自建人设',
        source: 'custom',
        emoji: String(input.emoji || '✨').trim() || '✨',
        color: String(input.color || '#d4a853').trim(),
        culture: input.culture || 'west_fantasy',
        bookBaseName: bookBaseName ? normalizeBookName(bookBaseName) : '',
        entryCommentPrefixes: bookBaseName ? [name] : [],
        avatar: input.avatar || FALLBACK_AVATAR,
        triggerKeys: [...new Set([name, ...rawKeys])],
        prompt: String(input.prompt || '').trim(),
        fallbackProfile: String(input.prompt || '').trim(),
    };

    const list = Array.isArray(userState.customPersonas) ? [...userState.customPersonas] : [];
    const idx = list.findIndex(p => p.id === id);
    if (idx >= 0) list[idx] = record;
    else list.push(record);

    userState.customPersonas = list;
    saveState();
    return record;
}

/**
 * Delete an imported or custom persona.
 */
export function deleteUserPersona(id) {
    if (!id) return false;
    let removed = false;
    if (Array.isArray(userState.importedPersonas)) {
        const before = userState.importedPersonas.length;
        userState.importedPersonas = userState.importedPersonas.filter(p => p.id !== id);
        if (userState.importedPersonas.length !== before) removed = true;
    }
    if (Array.isArray(userState.customPersonas)) {
        const before = userState.customPersonas.length;
        userState.customPersonas = userState.customPersonas.filter(p => p.id !== id);
        if (userState.customPersonas.length !== before) removed = true;
    }
    if (removed) {
        if (Array.isArray(userState.randomPersonaPool)) {
            userState.randomPersonaPool = userState.randomPersonaPool.filter(x => x !== id);
        }
        if (Array.isArray(userState.squadPersonaIds)) {
            userState.squadPersonaIds = userState.squadPersonaIds.filter(x => x !== id);
        }
        if (Array.isArray(userState.favoritePersonaIds)) {
            userState.favoritePersonaIds = userState.favoritePersonaIds.filter(x => x !== id);
        }
        if (Array.isArray(userState.recentPersonaIds)) {
            userState.recentPersonaIds = userState.recentPersonaIds.filter(x => x !== id);
        }
        if (userState.activePersona === id) {
            userState.activePersona = sigeaSeedCache[0]?.id || 'toxic';
        }
        saveState();
    }
    return removed;
}

/**
 * Compress an uploaded image File via offscreen Canvas to 256x256 WebP (or JPEG fallback) dataURL.
 */
export function compressImageFileToDataUrl(file, size = 256) {
    return new Promise((resolve, reject) => {
        if (!file) {
            reject(new Error('No file provided'));
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('解析图片失败'));
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    resolve(String(reader.result));
                    return;
                }
                const minSide = Math.min(img.width, img.height);
                const sx = (img.width - minSide) / 2;
                const sy = (img.height - minSide) / 2;
                ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

                let dataUrl = '';
                try {
                    dataUrl = canvas.toDataURL('image/webp', 0.82);
                } catch {
                    dataUrl = '';
                }
                if (!dataUrl || !dataUrl.startsWith('data:image/webp')) {
                    dataUrl = canvas.toDataURL('image/jpeg', 0.82);
                }
                resolve(dataUrl);
            };
            img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
    });
}
