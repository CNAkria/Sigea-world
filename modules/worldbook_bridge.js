// modules/worldbook_bridge.js — Live SillyTavern/Luker worldbook reader with prefix normalization, split-entry & twin-persona merging

import { getSTContext, getRequestHeadersSafe } from './storage.js';
import { getAllPersonas } from './persona.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const EMBEDDED_PREFIX = '__embedded_char_book__:';

const bookCache = new Map(); // bookName -> { ts, data }
const profileCache = new Map(); // personaId -> { ts, result }
let dynamicWorldNames = [];
let worldNamesProbeDone = false;

/**
 * Strip dynamic capsule/Luker prefixes like "[A1201_1]" or "【Sigea】" and trailing ".json".
 */
export function normalizeBookName(name) {
    if (!name || typeof name !== 'string') return '';
    return name
        .trim()
        .replace(/^(?:【[^】]{1,32}】|\[[^\]]{1,32}\])\s*/g, '')
        .replace(/\.json$/i, '')
        .trim();
}

/**
 * Extract split part index from FULL raw comment (handling [1/2] on the right side of `|`,
 * （1/2）, (1/2), or 上篇/中篇/下篇). Returns isSplitPart so non-split entries with identical
 * left prefixes are NEVER erroneously merged.
 */
export function parseSplitComment(comment) {
    const raw = String(comment || '').trim();
    const left = raw.includes('|') ? raw.split('|')[0].trim() : raw;
    let partIndex = 0;
    let partTotal = 1;
    let isSplitPart = false;

    const numMatch = raw.match(/(?:\[(\d+)\/(\d+)\]|（(\d+)\/(\d+)）|\((\d+)\/(\d+)\))/);
    if (numMatch) {
        partIndex = parseInt(numMatch[1] || numMatch[3] || numMatch[5], 10) || 0;
        partTotal = parseInt(numMatch[2] || numMatch[4] || numMatch[6], 10) || 1;
        isSplitPart = true;
    } else {
        const cnPartMatch = raw.match(/(?:^|[\s|｜（(【\[—\-])(上篇|中篇|下篇)(?:$|[\s）)】\]])/);
        if (cnPartMatch) {
            const label = cnPartMatch[1];
            partIndex = label === '上篇' ? 1 : (label === '中篇' ? 2 : 3);
            partTotal = 2;
            isSplitPart = true;
        }
    }

    const baseName = left
        .replace(/\s*(?:\[\d+\/\d+\]|（\d+\/\d+）|\(\d+\/\d+\)|上篇|中篇|下篇)\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    return {
        raw,
        left,
        baseName: baseName || raw,
        partIndex,
        partTotal,
        isSplitPart,
    };
}

/**
 * Normalize entries from either object-map ({ "0": {...} }) or array format.
 */
export function normalizeEntriesList(bookData) {
    if (!bookData) return [];
    const rawEntries = bookData.entries;
    if (!rawEntries) return [];

    const list = Array.isArray(rawEntries)
        ? rawEntries.map((entry, idx) => ({ ...entry, uid: entry?.uid ?? idx }))
        : Object.entries(rawEntries).map(([key, entry]) => ({ ...entry, uid: entry?.uid ?? key }));

    return list.filter(e => e && typeof e === 'object');
}

/**
 * Group entries inside a worldbook:
 * - ONLY merge entries when parsed.isSplitPart === true (e.g. [1/2] + [2/2] or 上篇/下篇).
 * - Independent entries without split markers remain separate by uid even if they share a left prefix
 *   (e.g. "破晓者 | 简介与全员总览" vs "破晓者 | 艾露的家庭与背景", or "唐吉诃德 | 主人格" vs "唐吉诃德 | 神裔人格").
 */
export function groupCharacterEntries(bookData) {
    const entries = normalizeEntriesList(bookData);
    const groups = new Map();

    for (const entry of entries) {
        const comment = entry.comment || entry.name || `条目 ${entry.uid}`;
        const parsed = parseSplitComment(comment);
        const uidStr = String(entry.uid ?? '');
        const groupKey = parsed.isSplitPart
            ? `split:${parsed.baseName.toLowerCase()}`
            : `single:${uidStr}:${parsed.raw.toLowerCase()}`;

        if (!groups.has(groupKey)) {
            groups.set(groupKey, {
                baseName: parsed.baseName,
                displayTitle: parsed.raw,
                isSplitMerged: parsed.isSplitPart,
                parts: [],
                uids: [],
                keys: new Set(),
            });
        }

        const bucket = groups.get(groupKey);
        bucket.parts.push({
            uid: uidStr,
            order: Number(entry.order ?? 100),
            partIndex: parsed.partIndex,
            comment,
            content: String(entry.content || '').trim(),
            disable: Boolean(entry.disable),
        });
        bucket.uids.push(uidStr);

        const entryKeys = Array.isArray(entry.key) ? entry.key : (Array.isArray(entry.keys) ? entry.keys : []);
        for (const k of entryKeys) {
            if (typeof k === 'string' && k.trim()) bucket.keys.add(k.trim());
        }
    }

    const merged = [];
    for (const bucket of groups.values()) {
        bucket.parts.sort((a, b) => {
            if (a.partIndex !== b.partIndex) return a.partIndex - b.partIndex;
            const uidA = parseInt(a.uid, 10);
            const uidB = parseInt(b.uid, 10);
            if (!Number.isNaN(uidA) && !Number.isNaN(uidB) && uidA !== uidB) return uidA - uidB;
            return a.order - b.order;
        });

        const combinedContent = bucket.parts
            .map(p => p.content)
            .filter(Boolean)
            .join('\n\n');

        merged.push({
            baseName: bucket.baseName,
            displayTitle: bucket.parts.length > 1
                ? `${bucket.baseName}（合并 ${bucket.parts.length} 卷）`
                : bucket.displayTitle,
            uids: bucket.uids,
            partCount: bucket.parts.length,
            isSplitMerged: bucket.parts.length > 1,
            keys: [...bucket.keys],
            content: combinedContent,
            isCharacter: looksLikeCharacterEntry(bucket.baseName, combinedContent),
        });
    }

    return merged;
}

/**
 * Heuristic check for whether a worldbook entry represents a character dossier.
 */
export function looksLikeCharacterEntry(title, content) {
    if (!content || content.length < 40) return false;
    const markers = [
        '基本信息', '外貌与服装', '外貌描写', '性格与日常', '性格特征',
        '重要关系', '台词示例', '色情属性', '全名', '年龄', '种族',
        '称号', '身份', '声线', '口癖', 'Representative Quotes', 'Personality',
    ];
    let score = 0;
    for (const m of markers) {
        if (content.includes(m)) score += 1;
    }
    if (title && /\|/.test(title)) score += 1;
    return score >= 2;
}

/**
 * Smartly truncate a long character dossier to <= maxChars while prioritizing high-signal sections.
 */
export function smartTruncateProfile(text, maxChars = 6500) {
    if (!text || text.length <= maxChars) return text || '';

    const sections = text.split(/(?=^#{2,3}\s+|^【[^】]+】)/gm).filter(s => s.trim());
    if (sections.length <= 1) {
        return `${text.slice(0, maxChars - 16).trimEnd()}\n…（已按上下文预算截断）`;
    }

    const priorityMatchers = [
        /基本信息|全名|身份|核心身份/i,
        /性格|日常|心理|防御机制/i,
        /台词|代表台词|语音|口癖|Quotes/i,
        /色情|反差|性爱|敏感/i,
        /重要关系|人际/i,
        /外貌|服装|外貌与服装/i,
        /背景|定位|能力|战斗/i,
    ];

    const scored = sections.map((sec, idx) => {
        const header = sec.split('\n')[0] || '';
        let priority = 99;
        priorityMatchers.forEach((re, rank) => {
            if (priority === 99 && re.test(header)) priority = rank;
        });
        return { idx, sec: sec.trim(), priority };
    });

    const selectedIndices = new Set();
    let totalLen = 0;
    const byPriority = [...scored].sort((a, b) => a.priority - b.priority || a.idx - b.idx);

    for (const item of byPriority) {
        const pieceLen = item.sec.length + 2;
        if (totalLen + pieceLen <= maxChars) {
            selectedIndices.add(item.idx);
            totalLen += pieceLen;
        } else if (maxChars - totalLen > 400) {
            item.trimmed = `${item.sec.slice(0, maxChars - totalLen - 20).trimEnd()}\n…`;
            selectedIndices.add(item.idx);
            totalLen = maxChars;
            break;
        }
    }

    const assembled = scored
        .filter(item => selectedIndices.has(item.idx))
        .map(item => item.trimmed || item.sec)
        .join('\n\n');

    return assembled || text.slice(0, maxChars);
}

/**
 * Dynamically probe SillyTavern's native /scripts/world-info.js module so all worldbooks
 * are discovered even before the user opens the World Info drawer.
 */
export async function ensureWorldNamesLoaded(force = false) {
    if (worldNamesProbeDone && !force && dynamicWorldNames.length > 0) {
        return dynamicWorldNames;
    }
    if (typeof window === 'undefined') return dynamicWorldNames;

    try {
        const mod = await import('/scripts/world-info.js');
        if (mod) {
            if (typeof mod.updateWorldInfoList === 'function' && (!Array.isArray(mod.world_names) || mod.world_names.length === 0)) {
                await mod.updateWorldInfoList().catch(() => {});
            }
            if (Array.isArray(mod.world_names) && mod.world_names.length > 0) {
                dynamicWorldNames = mod.world_names.filter(n => typeof n === 'string' && n.trim());
            }
        }
    } catch {
        // Ignore when running outside SillyTavern or module path differs
    }

    worldNamesProbeDone = true;
    return dynamicWorldNames;
}

/**
 * Discover all worldbooks available in the current SillyTavern / Luker session.
 */
export function discoverWorldbooks() {
    const ctx = getSTContext();
    const names = new Set();

    const pushName = (n) => {
        if (typeof n === 'string' && n.trim()) {
            names.add(n.trim());
        }
    };

    dynamicWorldNames.forEach(pushName);

    if (ctx) {
        if (Array.isArray(ctx.worldNames)) ctx.worldNames.forEach(pushName);
        if (Array.isArray(ctx.world_names)) ctx.world_names.forEach(pushName);

        const activeChar = ctx.characters?.[ctx.characterId];
        if (activeChar) {
            pushName(activeChar?.data?.extensions?.world);
            pushName(activeChar?.world_info_id);
            const charBook = activeChar?.data?.character_book;
            if (charBook && charBook.entries && Object.keys(charBook.entries).length > 0) {
                const label = charBook.name || activeChar.name || '当前角色内置书';
                names.add(`${EMBEDDED_PREFIX}${label}`);
            }
        }

        if (ctx.chatMetadata?.world_info) {
            pushName(ctx.chatMetadata.world_info);
        }

        const wiSettings = ctx.extensionSettings?.world_info;
        if (wiSettings) {
            if (Array.isArray(wiSettings.globalSelect)) wiSettings.globalSelect.forEach(pushName);
            if (Array.isArray(wiSettings.charLore)) {
                for (const item of wiSettings.charLore) {
                    if (Array.isArray(item?.extraBooks)) item.extraBooks.forEach(pushName);
                }
            }
        }
    }

    try {
        if (typeof globalThis !== 'undefined' && Array.isArray(globalThis.world_names)) {
            globalThis.world_names.forEach(pushName);
        }
    } catch {
        // Ignore
    }

    if (typeof document !== 'undefined') {
        ['world_info', 'character_world', 'world_editor_select'].forEach(selectId => {
            const select = document.getElementById(selectId);
            if (!select) return;
            select.querySelectorAll('option').forEach(opt => {
                const txt = (opt.textContent || '').trim();
                if (txt && opt.value !== '' && txt !== '--- None ---' && txt !== '--- Pick to edit ---') {
                    pushName(txt);
                }
            });
        });
    }

    return [...names].map(rawName => ({
        rawName,
        isEmbedded: rawName.startsWith(EMBEDDED_PREFIX),
        displayName: rawName.startsWith(EMBEDDED_PREFIX)
            ? `[角色内置] ${rawName.slice(EMBEDDED_PREFIX.length)}`
            : rawName,
        normalizedName: normalizeBookName(
            rawName.startsWith(EMBEDDED_PREFIX) ? rawName.slice(EMBEDDED_PREFIX.length) : rawName
        ),
    }));
}

/**
 * Fetch worldbook JSON via embedded character_book, ctx.loadWorldInfo, or POST /api/worldinfo/get with 5-min caching.
 */
export async function fetchWorldbook(bookName, { forceRefresh = false } = {}) {
    if (!bookName) return null;

    const now = Date.now();
    if (!forceRefresh && bookCache.has(bookName)) {
        const cached = bookCache.get(bookName);
        if (now - cached.ts < CACHE_TTL_MS) {
            return cached.data;
        }
    }

    const ctx = getSTContext();

    if (bookName.startsWith(EMBEDDED_PREFIX)) {
        const activeChar = ctx?.characters?.[ctx?.characterId];
        const charBook = activeChar?.data?.character_book || null;
        if (charBook) {
            bookCache.set(bookName, { ts: now, data: charBook });
            return charBook;
        }
        return null;
    }

    if (ctx && typeof ctx.loadWorldInfo === 'function') {
        try {
            const loaded = await ctx.loadWorldInfo(bookName);
            if (loaded && loaded.entries) {
                bookCache.set(bookName, { ts: now, data: loaded });
                return loaded;
            }
        } catch {
            // Fall through to HTTP endpoint
        }
    }

    if (typeof fetch === 'function') {
        try {
            const resp = await fetch('/api/worldinfo/get', {
                method: 'POST',
                headers: getRequestHeadersSafe(),
                body: JSON.stringify({ name: bookName }),
            });
            if (resp.ok) {
                const data = await resp.json();
                if (data && data.entries) {
                    bookCache.set(bookName, { ts: now, data });
                    return data;
                }
            }
        } catch (err) {
            console.warn('[Sigea world] fetchWorldbook failed for', bookName, err);
        }
    }

    return null;
}

export function clearWorldbookCache() {
    bookCache.clear();
    profileCache.clear();
    worldNamesProbeDone = false;
}

/**
 * Match a persona's entries inside a loaded worldbook data object (supporting split [1/2]+[2/2] parts).
 * Strict matching rules:
 * - If pref contains `|`: strictly check lowerComment.startsWith(pref) (no fallback to baseLower.startsWith).
 * - If pref does NOT contain `|`: strictly check baseLower === pref (exact left-side name match, excluding "破晓者 | xxx背景").
 */
export function extractPersonaFromBookData(persona, bookData, maxChars = 6500) {
    if (!persona || !bookData) return null;

    const entries = normalizeEntriesList(bookData);
    if (entries.length === 0) return null;

    const prefixes = Array.isArray(persona.entryCommentPrefixes)
        ? persona.entryCommentPrefixes.map(p => p.trim().toLowerCase()).filter(Boolean)
        : [];
    const uidSet = new Set(
        Array.isArray(persona.entryUids) ? persona.entryUids.map(u => String(u).trim()) : []
    );
    const personaNameLower = String(persona.name || '').trim().toLowerCase();

    let matched = entries.filter(entry => {
        const comment = String(entry.comment || entry.name || '').trim();
        const lowerComment = comment.toLowerCase();
        const parsed = parseSplitComment(comment);
        const baseLower = parsed.baseName.toLowerCase();

        if (prefixes.length > 0) {
            return prefixes.some(pref => {
                if (pref.includes('|')) {
                    return lowerComment.startsWith(pref);
                }
                return baseLower === pref;
            });
        }

        if (personaNameLower) {
            return baseLower === personaNameLower;
        }
        return false;
    });

    if (matched.length === 0 && uidSet.size > 0) {
        matched = entries.filter(entry => uidSet.has(String(entry.uid ?? '')));
    }

    if (matched.length === 0) return null;

    const decorated = matched.map(entry => {
        const parsed = parseSplitComment(entry.comment || entry.name || '');
        return {
            uid: String(entry.uid ?? ''),
            order: Number(entry.order ?? 100),
            partIndex: parsed.partIndex,
            content: String(entry.content || '').trim(),
        };
    });

    decorated.sort((a, b) => {
        if (a.partIndex !== b.partIndex) return a.partIndex - b.partIndex;
        const ua = parseInt(a.uid, 10);
        const ub = parseInt(b.uid, 10);
        if (!Number.isNaN(ua) && !Number.isNaN(ub) && ua !== ub) return ua - ub;
        return a.order - b.order;
    });

    const combined = decorated.map(d => d.content).filter(Boolean).join('\n\n');
    if (!combined) return null;

    return {
        text: smartTruncateProfile(combined, maxChars),
        matchedUids: decorated.map(d => d.uid),
        entryCount: decorated.length,
    };
}

const DEEP_TWIN_HINT_RE = /(?:真我|血伶|主母|色情|神裔|羽蛇|里层|真身|叛乱的黑龙|True\s*Self|Haemonculus|Matron)/i;

function isDeepTwinEntry(personaObj, bodyText = '') {
    const meta = `${personaObj?.title || ''} ${personaObj?.group || ''} ${personaObj?.bookBaseName || ''}`;
    if (DEEP_TWIN_HINT_RE.test(meta)) return true;
    const head = String(bodyText || '').slice(0, 600);
    return DEEP_TWIN_HINT_RE.test(head);
}

/**
 * Resolve a single Sigea or custom-book persona entry (no twin merging).
 */
async function resolveSingleBookPersona(persona, { forceRefresh = false, maxChars = 6500, discovered = null } = {}) {
    const customHasBook = persona.source === 'custom' && Boolean(String(persona.bookBaseName || '').trim());
    const rawTargetBook = String(persona.bookBaseName || '').trim();
    const targetNorm = normalizeBookName(rawTargetBook);
    const booksList = Array.isArray(discovered) ? discovered : discoverWorldbooks();

    let candidateBooks = [];
    if (targetNorm) {
        const exact = booksList.filter(b => b.normalizedName === targetNorm);
        const fuzzy = booksList.filter(
            b => b.normalizedName !== targetNorm &&
                 (b.normalizedName.includes(targetNorm) || targetNorm.includes(b.normalizedName))
        );
        candidateBooks = [...exact, ...fuzzy];
    }

    const embedded = booksList.filter(b => b.isEmbedded && !candidateBooks.some(c => c.rawName === b.rawName));
    candidateBooks.push(...embedded);

    if (rawTargetBook && !candidateBooks.some(c => c.rawName === rawTargetBook)) {
        candidateBooks.push({
            rawName: rawTargetBook,
            displayName: rawTargetBook,
            normalizedName: targetNorm,
            isEmbedded: false,
        });
    }

    for (const book of candidateBooks) {
        const data = await fetchWorldbook(book.rawName, { forceRefresh });
        if (!data) continue;
        const extracted = extractPersonaFromBookData(persona, data, maxChars);
        if (extracted && extracted.text) {
            const finalText = customHasBook && persona.prompt
                ? smartTruncateProfile(`${persona.prompt.trim()}\n\n[关联世界书直读补充]\n${extracted.text}`, maxChars)
                : extracted.text;
            return {
                text: finalText,
                source: 'worldbook',
                bookName: book.displayName,
                rawBookName: book.rawName,
                matchedUids: extracted.matchedUids,
                entryCount: extracted.entryCount,
            };
        }
    }

    return {
        text: persona.prompt || persona.fallbackProfile || '',
        source: persona.source === 'custom' ? 'custom' : 'fallback',
        bookName: rawTargetBook || null,
        matchedUids: [],
        entryCount: 0,
    };
}

/**
 * Resolve a persona's live profile from SillyTavern/Luker worldbooks with graceful fallback.
 * For built-in Sigea personas that have cross-book same-name twins (e.g. 蜜尔卡 公开展现 + 血伶人真我),
 * automatically merges all sibling profiles up to 8500 chars while prioritizing deep/true-self layers.
 */
export async function resolvePersonaProfile(persona, { forceRefresh = false } = {}) {
    if (!persona) {
        return { text: '', source: 'fallback', bookName: null, matchedUids: [], entryCount: 0 };
    }

    if (persona.source === 'wb_entry') return resolveWorldbookEntryProfile(persona, { forceRefresh });
    if (persona.source === 'imported' && persona.wbBookName && Array.isArray(persona.entryUids) && persona.entryUids.length > 0) {
        const livePinned = await resolveWorldbookEntryProfile(persona, { forceRefresh });
        if (livePinned && livePinned.text) return livePinned;
    }
    if (persona.source === 'card') return resolveCharacterCardProfile(persona, { forceRefresh });
    if (persona.source === 'main_persona') return resolveMainPersonaProfile(persona);

    if (persona.source === 'lilith') {
        return {
            text: persona.prompt || '',
            source: 'lilith',
            bookName: null,
            matchedUids: [],
            entryCount: 0,
        };
    }

    const customHasBook = persona.source === 'custom' && Boolean(String(persona.bookBaseName || '').trim());
    if (persona.source === 'custom' && !customHasBook) {
        return {
            text: persona.prompt || persona.fallbackProfile || '',
            source: 'custom',
            bookName: null,
            matchedUids: [],
            entryCount: 0,
        };
    }

    const now = Date.now();
    if (!forceRefresh && profileCache.has(persona.id)) {
        const cached = profileCache.get(persona.id);
        if (now - cached.ts < CACHE_TTL_MS) {
            return cached.result;
        }
    }

    await ensureWorldNamesLoaded(forceRefresh);
    const discovered = discoverWorldbooks();

    // Check for cross-book same-name twin entries (e.g. 蜜尔卡, 安娜娅, 德布鲁因, 珂薇因, 唐吉诃德...)
    const siblings = persona.source === 'sigea' && persona.name
        ? getAllPersonas().filter(p => p && p.source === 'sigea' && p.name === persona.name && p.id !== persona.id)
        : [];

    if (siblings.length === 0) {
        const single = await resolveSingleBookPersona(persona, { forceRefresh, maxChars: 6500, discovered });
        profileCache.set(persona.id, { ts: now, result: single });
        return single;
    }

    const TWIN_TOTAL_BUDGET = 8500;
    const allPeers = [persona, ...siblings];
    const rawResolved = await Promise.all(
        allPeers.map(p => resolveSingleBookPersona(p, { forceRefresh, maxChars: TWIN_TOTAL_BUDGET, discovered }))
    );

    const items = allPeers.map((p, idx) => {
        const res = rawResolved[idx];
        const body = String(res?.text || '').trim();
        const isDeep = isDeepTwinEntry(p, body);
        return { persona: p, res, body, isDeep };
    }).filter(it => it.body);

    if (items.length === 0) {
        const emptyRes = rawResolved[0] || { text: '', source: 'fallback', bookName: null, matchedUids: [], entryCount: 0 };
        profileCache.set(persona.id, { ts: now, result: emptyRes });
        return emptyRes;
    }

    // Prioritize deep/true-self entries so blood-cult / erotic / true-self layers are NEVER truncated away
    const deepItems = items.filter(it => it.isDeep);
    const surfaceItems = items.filter(it => !it.isDeep);
    const headerOverhead = 220;
    const avail = Math.max(2000, TWIN_TOTAL_BUDGET - headerOverhead);

    let remaining = avail;
    const budgetByItem = new Map();

    if (deepItems.length > 0 && surfaceItems.length > 0) {
        // Reserve generous budget for deep layer first (up to 65% or actual length if shorter)
        const deepCap = Math.floor(avail * 0.68);
        const deepTotalActual = deepItems.reduce((n, it) => n + it.body.length, 0);
        const deepShareTotal = Math.min(deepTotalActual, Math.max(deepCap, avail - surfaceItems.reduce((n, it) => n + it.body.length, 0)));
        const perDeep = Math.floor(deepShareTotal / deepItems.length);
        for (const it of deepItems) {
            const alloc = Math.min(it.body.length, Math.max(1600, perDeep));
            budgetByItem.set(it, alloc);
            remaining -= alloc;
        }
        const perSurf = Math.max(800, Math.floor(Math.max(800, remaining) / surfaceItems.length));
        for (const it of surfaceItems) {
            budgetByItem.set(it, Math.min(it.body.length, perSurf));
        }
    } else {
        const per = Math.floor(avail / items.length);
        for (const it of items) {
            budgetByItem.set(it, Math.min(it.body.length, Math.max(1600, per)));
        }
    }

    // Render surface/branch entries followed by deep/true-self entries for clean narrative layering
    const ordered = [...surfaceItems, ...deepItems];
    const blocks = ordered.map(it => {
        const label = it.isDeep
            ? `[深层真我/完整本性档案 · ${it.persona.title || it.persona.group || it.persona.name}]`
            : `[表层/分支档案 · ${it.persona.title || it.persona.group || it.persona.name}]`;
        const budget = budgetByItem.get(it) || 3500;
        const clipped = it.body.length > budget ? smartTruncateProfile(it.body, budget) : it.body;
        return `${label}\n${clipped}`;
    });

    const mergedText = `（已自动合流同名跨书双档案：表层公开形象与深层真实本性均已完整加载，扮演时须充分掌握其真实底色与深层设定）\n\n${blocks.join('\n\n')}`;
    const anyWb = items.some(it => it.res?.source === 'worldbook');
    const uniqueBooks = [...new Set(items.map(it => it.res?.bookName).filter(Boolean))];
    const allUids = [...new Set(items.flatMap(it => it.res?.matchedUids || []))];
    const totalCount = items.reduce((n, it) => n + (Number(it.res?.entryCount) || 0), 0);

    const combinedResult = {
        text: mergedText,
        source: anyWb ? 'worldbook' : 'fallback',
        bookName: uniqueBooks.join(' + ') || persona.bookBaseName || null,
        rawBookName: items[0].res?.rawBookName || null,
        matchedUids: allUids,
        entryCount: totalCount || items.length,
        mergedTwinCount: items.length,
    };

    profileCache.set(persona.id, { ts: now, result: combinedResult });
    return combinedResult;
}

/**
 * List grouped entries from an arbitrary worldbook for the Import / Extra Background UI.
 */
export async function listBookEntriesForImport(bookName, { showAll = false, forceRefresh = false } = {}) {
    await ensureWorldNamesLoaded(forceRefresh);
    const bookData = await fetchWorldbook(bookName, { forceRefresh });
    if (!bookData) return [];
    const grouped = groupCharacterEntries(bookData);
    if (showAll) return grouped;
    const filtered = grouped.filter(g => g.isCharacter);
    return filtered.length > 0 ? filtered : grouped;
}

/**
 * Resolve user-selected additional worldbook entries for Turn 2 read-only background mounting.
 * Supports both structured records { bookName, uids, title } and legacy uid strings.
 */
export async function resolveSelectedExtraEntries(selectedEntries = [], maxTotalChars = 3500) {
    if (!Array.isArray(selectedEntries) || selectedEntries.length === 0) return '';

    await ensureWorldNamesLoaded();
    const ctx = getSTContext();
    const defaultCharBook = ctx?.characters?.[ctx?.characterId]?.data?.extensions?.world || '';

    const chunks = [];
    let totalLen = 0;

    for (const item of selectedEntries) {
        if (totalLen >= maxTotalChars) break;
        const bookName = typeof item === 'string' ? defaultCharBook : item?.bookName;
        const uids = typeof item === 'string'
            ? [String(item)]
            : (Array.isArray(item?.uids) ? item.uids.map(String) : (item?.uid !== undefined ? [String(item.uid)] : []));
        if (!bookName || uids.length === 0) continue;

        const bookData = await fetchWorldbook(bookName);
        if (!bookData) continue;

        const entries = normalizeEntriesList(bookData);
        const uidSet = new Set(uids);
        const matched = entries.filter(e => uidSet.has(String(e.uid ?? '')));
        if (matched.length === 0) continue;

        const title = (typeof item === 'object' && item?.title) || matched[0].comment || matched[0].name || `条目 ${uids.join(',')}`;
        const body = matched.map(e => String(e.content || '').trim()).filter(Boolean).join('\n\n');
        if (!body) continue;

        const budgetLeft = maxTotalChars - totalLen;
        const clipped = body.length > budgetLeft ? `${body.slice(0, Math.max(120, budgetLeft - 12))}…` : body;
        chunks.push(`### [${normalizeBookName(bookName)}] ${title}\n${clipped}`);
        totalLen += clipped.length + title.length + 16;
    }

    if (chunks.length === 0) return '';
    return `[附加选定世界书背景词条]\n${chunks.join('\n\n')}`;
}

/**
 * Source ② — user-picked worldbook entries, re-read live on every call (no frozen copy).
 */
export async function resolveWorldbookEntryProfile(persona, { forceRefresh = false } = {}) {
    const bookName = persona.wbBookName || '';
    const uids = Array.isArray(persona.entryUids) ? persona.entryUids.map(String) : [];
    if (!bookName || uids.length === 0) {
        return { text: '', source: 'fallback', bookName: bookName || null, matchedUids: [], entryCount: 0 };
    }
    const data = await fetchWorldbook(bookName, { forceRefresh });
    if (!data) {
        return { text: '', source: 'fallback', bookName, matchedUids: [], entryCount: 0 };
    }
    const set = new Set(uids);
    const picked = normalizeEntriesList(data)
        .filter(e => set.has(String(e.uid ?? '')))
        .sort((a, b) => {
            const pa = parseSplitComment(a.comment || '').partIndex;
            const pb = parseSplitComment(b.comment || '').partIndex;
            return pa !== pb ? pa - pb : (parseInt(a.uid, 10) || 0) - (parseInt(b.uid, 10) || 0);
        });
    const text = picked.map(e => String(e.content || '').trim()).filter(Boolean).join('\n\n');
    return {
        text: smartTruncateProfile(text, 6500),
        source: text ? 'worldbook' : 'fallback',
        bookName: normalizeBookName(bookName.replace(EMBEDDED_PREFIX, '')),
        rawBookName: bookName,
        matchedUids: picked.map(e => String(e.uid)),
        entryCount: picked.length,
    };
}

/**
 * List every character card loaded in SillyTavern.
 */
export function listCharacterCards() {
    const ctx = getSTContext();
    const chars = Array.isArray(ctx?.characters) ? ctx.characters : [];
    return chars
        .map((ch, idx) => ({ index: idx, name: ch?.name || ch?.data?.name || `角色 ${idx}`, avatar: ch?.avatar || '' }))
        .filter(c => c.avatar);
}

export function characterThumbUrl(avatarFile) {
    return avatarFile ? `/thumbnail?type=avatar&file=${encodeURIComponent(avatarFile)}` : '';
}

/**
 * Find a character card: '__current__' follows the active chat, otherwise match by avatar file name.
 */
export function findCharacterCard(avatarKey) {
    const ctx = getSTContext();
    const chars = Array.isArray(ctx?.characters) ? ctx.characters : [];
    if (!avatarKey || avatarKey === '__current__') {
        return chars[ctx?.characterId] || null;
    }
    return chars.find(ch => ch?.avatar === avatarKey) || null;
}

function cardField(ch, key) {
    return String(ch?.[key] || ch?.data?.[key] || '').trim();
}

/**
 * Source ③ — read a character card's name / description / personality / scenario / mes_example live.
 */
export async function resolveCharacterCardProfile(persona, { forceRefresh = false } = {}) {
    const ch = findCharacterCard(persona.cardAvatar);
    if (!ch) {
        return { text: '', source: 'fallback', bookName: null, matchedUids: [], entryCount: 0 };
    }
    const name = cardField(ch, 'name');
    const parts = [
        name ? `- 名称：${name}` : '',
        cardField(ch, 'description') ? `### 设定\n${cardField(ch, 'description')}` : '',
        cardField(ch, 'personality') ? `### 性格\n${cardField(ch, 'personality')}` : '',
        cardField(ch, 'scenario') ? `### 场景\n${cardField(ch, 'scenario')}` : '',
        cardField(ch, 'mes_example') ? `### 对话示例\n${cardField(ch, 'mes_example')}` : '',
    ].filter(Boolean);

    let entryCount = 0;
    if (persona.cardIncludeBook && name) {
        const pseudo = { name, entryCommentPrefixes: [name], entryUids: [] };
        const embedded = ch?.data?.character_book;
        let extracted = embedded ? extractPersonaFromBookData(pseudo, embedded, 3000) : null;
        const linked = ch?.data?.extensions?.world;
        if (!extracted && linked) {
            const data = await fetchWorldbook(linked, { forceRefresh });
            extracted = data ? extractPersonaFromBookData(pseudo, data, 3000) : null;
        }
        if (extracted?.text) {
            parts.push(`### 世界书人物条目\n${extracted.text}`);
            entryCount = extracted.entryCount;
        }
    }

    return {
        text: smartTruncateProfile(parts.join('\n\n'), 6500),
        source: 'card',
        bookName: name || null,
        matchedUids: [],
        entryCount,
        avatarUrl: characterThumbUrl(ch.avatar),
        displayName: name,
    };
}

/**
 * List SillyTavern user personas (power_user.personas + persona_descriptions).
 */
export function listUserPersonas() {
    const ctx = getSTContext();
    const pu = ctx?.powerUserSettings || (typeof globalThis !== 'undefined' ? globalThis.power_user : null) || {};
    const names = pu.personas && typeof pu.personas === 'object' ? pu.personas : {};
    const descs = pu.persona_descriptions && typeof pu.persona_descriptions === 'object' ? pu.persona_descriptions : {};
    const keys = [...new Set([...Object.keys(names), ...Object.keys(descs)])];
    return keys.map(avatar => ({
        avatar,
        name: String(names[avatar] || avatar.replace(/\.[a-z]+$/i, '')),
        description: String(descs[avatar]?.description || '').trim(),
    }));
}

export function personaThumbUrl(avatarFile) {
    return avatarFile ? `/thumbnail?type=persona&file=${encodeURIComponent(avatarFile)}` : '';
}

/**
 * Source ④ — read the active user persona, any saved user persona, or the current main card.
 */
export async function resolveMainPersonaProfile(persona) {
    const key = persona.mainKey || '__active__';
    if (key === '__main_card__') {
        const res = await resolveCharacterCardProfile({ cardAvatar: '__current__', cardIncludeBook: true });
        return { ...res, source: res.text ? 'main_persona' : 'fallback' };
    }
    if (key === '__active__') {
        const up = getUserPersona();
        let avatar = '';
        try { avatar = (typeof globalThis !== 'undefined' && globalThis.user_avatar) || ''; } catch { avatar = ''; }
        return {
            text: up.description ? `- 名称：${up.name}\n${up.description}` : '',
            source: up.description ? 'main_persona' : 'fallback',
            bookName: up.name,
            matchedUids: [],
            entryCount: 0,
            avatarUrl: personaThumbUrl(avatar),
            displayName: up.name,
        };
    }
    const found = listUserPersonas().find(p => p.avatar === key);
    return {
        text: found?.description ? `- 名称：${found.name}\n${found.description}` : '',
        source: found?.description ? 'main_persona' : 'fallback',
        bookName: found?.name || null,
        matchedUids: [],
        entryCount: 0,
        avatarUrl: personaThumbUrl(found?.avatar),
        displayName: found?.name || '',
    };
}

/**
 * Read currently active SillyTavern user name and User Persona description.
 */
export function getUserPersona() {
    const ctx = getSTContext();
    const userName = ctx?.name1 || '用户';
    let description = '';

    try {
        const pu = ctx?.powerUserSettings || (typeof globalThis !== 'undefined' ? globalThis.power_user : null);
        if (pu) {
            if (typeof pu.persona_description === 'string' && pu.persona_description.trim()) {
                description = pu.persona_description.trim();
            } else if (pu.default_persona && pu.persona_descriptions?.[pu.default_persona]?.description) {
                description = String(pu.persona_descriptions[pu.default_persona].description).trim();
            } else if (pu.default_persona && typeof pu.personas?.[pu.default_persona] === 'string') {
                const descObj = pu.persona_descriptions?.[pu.default_persona];
                if (descObj?.description) {
                    description = String(descObj.description).trim();
                }
            }
        }
    } catch {
        // Ignore
    }

    if (!description && typeof document !== 'undefined') {
        const el = document.getElementById('persona_description');
        if (el && typeof el.value === 'string' && el.value.trim()) {
            description = el.value.trim();
        }
    }

    return {
        name: userName,
        description: description.slice(0, 2200),
    };
}

/**
 * Collect character/entry name hints from currently bound / embedded worldbooks
 * that appear in `combinedText` (non-blocking, 5-min cached via fetchWorldbook).
 * Used by FastChannel Channel A alongside B1 28 + Sigea 423 seed roster.
 */
export async function collectActiveWorldbookRosterHints(combinedText = '', maxHints = 16) {
    const text = String(combinedText || '');
    if (!text) return [];
    const textLower = text.toLowerCase();

    const hints = [];
    const seen = new Set();
    const pushHint = (name, aliases = []) => {
        const clean = String(name || '').trim();
        if (!clean || clean.length > 24 || seen.has(clean.toLowerCase())) return;
        seen.add(clean.toLowerCase());
        const aliasPreview = aliases.filter(a => a && a !== clean).slice(0, 3).join('/');
        hints.push(aliasPreview ? `${clean}（别名：${aliasPreview}）` : clean);
    };

    try {
        const ctx = getSTContext();
        const activeChar = ctx?.characters?.[ctx?.characterId];
        if (activeChar?.name && textLower.includes(String(activeChar.name).toLowerCase())) {
            pushHint(activeChar.name);
        }

        const candidateBooks = new Set();
        const embeddedBook = activeChar?.data?.character_book;
        if (embeddedBook && embeddedBook.entries) {
            const label = embeddedBook.name || activeChar.name || '当前角色内置书';
            candidateBooks.add(`${EMBEDDED_PREFIX}${label}`);
        }
        if (activeChar?.data?.extensions?.world) candidateBooks.add(activeChar.data.extensions.world);
        if (ctx?.chatMetadata?.world_info) candidateBooks.add(ctx.chatMetadata.world_info);

        for (const bookName of candidateBooks) {
            if (hints.length >= maxHints) break;
            const data = await fetchWorldbook(bookName).catch(() => null);
            if (!data) continue;
            const groups = groupCharacterEntries(data);
            for (const g of groups) {
                if (hints.length >= maxHints) break;
                if (!g.isCharacter) continue;
                const cleanName = String(g.baseName || '').trim();
                if (!cleanName) continue;
                const keyList = [cleanName, ...(Array.isArray(g.keys) ? g.keys : [])].filter(Boolean);
                const hit = keyList.some(k => {
                    const s = String(k).trim();
                    if (!s) return false;
                    return s.length === 1 ? text.includes(s) : textLower.includes(s.toLowerCase());
                });
                if (hit) {
                    pushHint(cleanName, keyList);
                }
            }
        }
    } catch {
        // Silent fallback — never block Channel A
    }

    return hints.slice(0, maxHints);
}
