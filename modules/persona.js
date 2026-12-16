// modules/persona.js — Unified catalog (41 Sigea built-ins + 5 original Lilith + Worldbook imports + Custom personas)

import {
    LILITH_PERSONAS,
    LILITH_AVATAR_PACKS,
    FALLBACK_AVATAR,
    resolveAssetUrl,
} from './config.js';
import { userState, saveState } from './storage.js';
import { smartTruncateProfile, normalizeBookName } from './worldbook_bridge.js';

let sigeaSeedCache = [];
let seedLoadPromise = null;

/**
 * Load built-in 41 Sigea seed personas from assets/sigea_seed.json (browser fetch or Node fs fallback).
 */
export async function loadSigeaSeed() {
    if (sigeaSeedCache.length > 0) return sigeaSeedCache;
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
                        return sigeaSeedCache;
                    }
                }
            }
        } catch (err) {
            console.warn('[Sigea world] Failed to load sigea_seed.json:', err);
        }
        return sigeaSeedCache;
    })();

    return seedLoadPromise;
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
 * Effective persona id for the currently selected persona source.
 */
export function getSourceTargetId() {
    const src = userState.personaSource || 'builtin';
    if (src === 'custom') return userState.customPersonaId || (userState.customPersonas?.[0]?.id) || 'toxic';
    if (VIRTUAL_SOURCE_IDS[src]) return VIRTUAL_SOURCE_IDS[src];
    return userState.builtinPersonaId || userState.activePersona || 'sigea_ivere';
}

export function getPersonaById(id) {
    if (id && String(id).startsWith('src_')) {
        const v = buildVirtualPersona(id);
        if (v) return v;
    }
    const all = getAllPersonas();
    if (!id) return all[0] || LILITH_PERSONAS[0];
    return all.find(p => p.id === id) || all[0] || LILITH_PERSONAS[0];
}

export function getActivePersona() {
    return getPersonaById(userState.activePersona);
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

export function getPersonaAvatarUrl(persona, emotion = 'normal') {
    if (!persona) return resolveAssetUrl(FALLBACK_AVATAR);
    if (persona.source === 'lilith') {
        const key = persona.lilithKey || persona.id;
        const pack = LILITH_AVATAR_PACKS[key] || LILITH_AVATAR_PACKS.toxic;
        const rel = pack[emotion] || pack.normal || FALLBACK_AVATAR;
        return resolveAssetUrl(rel);
    }
    return resolveAssetUrl(persona.avatar || FALLBACK_AVATAR);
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
export function getLilithDynamicPrompt(persona, f = 20, s = 80) {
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
            extraInstruction = "Spam memes. Don't be serious. Roast him.";
        } else {
            relationship = 'The Only Real Human';
            hiddenThought = 'Existential Dread. He is my anchor to reality.';
            extraInstruction = "Break the 4th wall. Show genuine appreciation mixed with memes. 'Bro, don't delete me.'";
        }
    }

    return `${persona.prompt}

[Current Evolution Stage]:
- Local Time: ${timeContext}
- Relationship Stage: ${relationship}
- Hidden Subconscious: ${hiddenThought}
- User Sanity: ${s}% (Lower = More aggressive/unstable)
- User Favorability: ${f}%
- Stage Direction: ${extraInstruction}`;
}

/**
 * Check if a persona appears actively in the target purified floor text.
 * Original Lilith personas are always 4th-wall observers (present: false).
 * A single casual offhand mention by someone else (score <= 4 without speaker tag or dialogue/action cue)
 * will NOT falsely trigger in-scene mode; requires direct speech/action cue or score >= 6.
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

        // Direct B1 speaker or inner-thought tag gets immediate strong hit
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
 * For dispatchMode = 'follow_scene': pick the most prominent Sigea/imported/custom character in the floor.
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
 * Resolve which persona should comment based on dispatchMode ('fixed' | 'follow_scene' | 'random_pool').
 */
export function pickDispatchPersona(cleanText, overrideId = null) {
    if (overrideId) {
        return getPersonaById(overrideId);
    }

    const mode = userState.dispatchMode || 'fixed';
    if (mode === 'follow_scene') {
        const detected = detectSceneSpeaker(cleanText);
        if (detected) return detected;
        return getActivePersona();
    }

    if (mode === 'random_pool') {
        const all = getAllPersonas();
        const validIds = new Set(all.map(p => p.id));
        const pool = (Array.isArray(userState.randomPersonaPool) ? userState.randomPersonaPool : [])
            .filter(id => validIds.has(id));
        const sourcePool = pool.length > 0 ? pool : all.map(p => p.id);
        const chosenId = sourcePool[Math.floor(Math.random() * sourcePool.length)];
        return getPersonaById(chosenId);
    }

    return getActivePersona();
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
                // Center-crop square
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
