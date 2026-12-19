// modules/purifier.js — Built-in Sigea · Kunlun IDE lossless story purifier

import { BUILTIN_PURIFIER_PRESETS, DEFAULT_EXCLUSION_TAGS } from './config.js';
import { getSTContext, userState, saveState } from './storage.js';

const STANDARD_HTML_TAGS = new Set([
    'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio', 'b', 'base', 'bdi', 'bdo',
    'blockquote', 'body', 'br', 'button', 'canvas', 'caption', 'center', 'cite', 'code', 'col',
    'colgroup', 'data', 'datalist', 'dd', 'del', 'details', 'dfn', 'dialog', 'div', 'dl', 'dt',
    'em', 'embed', 'fieldset', 'figcaption', 'figure', 'font', 'footer', 'form', 'h1', 'h2',
    'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'i', 'iframe', 'img',
    'input', 'ins', 'kbd', 'label', 'legend', 'li', 'link', 'main', 'map', 'mark', 'menu',
    'meta', 'meter', 'nav', 'noscript', 'object', 'ol', 'optgroup', 'option', 'output', 'p',
    'param', 'picture', 'pre', 'progress', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'script',
    'section', 'select', 'small', 'source', 'span', 'strong', 'style', 'sub', 'summary', 'sup',
    'svg', 'path', 'g', 'circle', 'rect', 'line', 'polygon', 'table', 'tbody', 'td', 'template',
    'textarea', 'tfoot', 'th', 'thead', 'time', 'title', 'tr', 'track', 'u', 'ul', 'var',
    'video', 'wbr', 'content', 'hidden', 'thinking', 'think', 'thought', 'talk', 'sumup',
    'pose', 'choices', 'status', 'system',
]);

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Supports either raw RegExp strings or simple "Start|End" delimiter pairs.
 */
export function createSmartRegExp(input, flags = 'gs') {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    if (trimmed.includes('|') && !trimmed.includes('(') && !trimmed.includes(')')) {
        const parts = trimmed.split('|');
        if (parts.length === 2) {
            const start = escapeRegExp(parts[0].trim());
            const end = escapeRegExp(parts[1].trim());
            if (start && end) {
                return new RegExp(`${start}([\\s\\S]*?)${end}`, flags);
            }
        }
    }
    return new RegExp(trimmed, flags);
}

/**
 * Strip custom exclusion tags (supports tag name like "thinking" or "Start|End" syntax).
 */
export function stripExclusionTags(text, exclusionTags = []) {
    if (!text || !Array.isArray(exclusionTags) || exclusionTags.length === 0) return text;
    let out = text;

    for (const rawRule of exclusionTags) {
        if (!rawRule || typeof rawRule !== 'string') continue;
        const rule = rawRule.trim();
        if (!rule) continue;

        try {
            if (rule.includes('|')) {
                const pattern = createSmartRegExp(rule, 'gs');
                if (pattern) out = out.replace(pattern, '');
            } else if (/^[\w\u4e00-\u9fff\-:]+$/.test(rule)) {
                const esc = escapeRegExp(rule);
                const pairedRe = new RegExp(`<${esc}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${esc}>`, 'gi');
                out = out.replace(pairedRe, '');
                const bracketRe = new RegExp(`⟦SGB1:${esc}⟧[\\s\\S]*?⟦\\/SGB1:${esc}⟧`, 'gi');
                out = out.replace(bracketRe, '');
            } else {
                const customRe = new RegExp(rule, 'gs');
                out = out.replace(customRe, '');
            }
        } catch (err) {
            console.warn('[Sigea world] Invalid exclusion rule skipped:', rule, err);
        }
    }
    return out;
}

/**
 * Normalize B1-class speaker and inner-thought custom wrapper tags while preserving speaker attribution.
 */
function normalizeSpeakerTags(text) {
    let out = text;

    // 1. ⟦SGB1:角色名⟧...⟦/SGB1:角色名⟧
    out = out.replace(/⟦SGB1:([^⟧\r\n]+?)⟧([\s\S]*?)⟦\/SGB1:\1⟧/g, (_, rawTag, body) => {
        const tag = rawTag.trim();
        const inner = body.trim();
        if (!inner) return '';
        if (tag.endsWith('心声')) {
            return `（${tag}：${inner}）`;
        }
        return `[${tag}]${inner}`;
    });

    // 2. <角色名>...</角色名> (strictly skipping standard HTML tags)
    // Run up to 3 passes to cleanly unwrap shallowly nested tags (e.g., speaker tag wrapping inner-thought)
    for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        out = out.replace(/<([A-Za-z\u4e00-\u9fff][\w\u4e00-\u9fff·\-]*)(?:\s[^<>]*)?>([\s\S]*?)<\/\1>/g, (full, rawTag, body) => {
            const lower = rawTag.toLowerCase();
            if (STANDARD_HTML_TAGS.has(lower)) {
                return full;
            }
            changed = true;
            const inner = body.trim();
            if (!inner) return '';
            if (rawTag.endsWith('心声')) {
                return `（${rawTag}：${inner}）`;
            }
            return `[${rawTag}]${inner}`;
        });
        if (!changed) break;
    }

    return out;
}

/**
 * Lossless Sigea · Kunlun IDE message purifier.
 */
export function purifyMessage(rawText, options = null) {
    if (rawText === null || rawText === undefined) return '';
    let text = String(rawText);
    if (!text.trim()) return '';

    const cfg = options || userState || {};
    const useKunlun = cfg.kunlunPipeline !== false;
    const keepInlineSubtext = cfg.keepInlineSubtext === true;
    const exclusionTags = Array.isArray(cfg.exclusionTags) ? cfg.exclusionTags : DEFAULT_EXCLUSION_TAGS;

    if (useKunlun) {
        // Step 1: Strip user input macro prefixes
        text = text.replace(/【LAST_USER_INPUT】/g, '');
        text = text.replace(/【HISTORICAL_USER_INPUT】/g, '');

        // Step 2: Strip reasoning & IDE header diagnostics (including any HTML comment)
        text = text.replace(/<!--\s*\[IDE_AST_TRACE\][\s\S]*?-->/gi, '');
        text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
        text = text.replace(/<thinking(?:\s[^>]*)?>[\s\S]*?<\/thinking>/gi, '');
        text = text.replace(/<think(?:\s[^>]*)?>[\s\S]*?<\/think>/gi, '');
        text = text.replace(/<thought(?:\s[^>]*)?>[\s\S]*?<\/thought>/gi, '');
        text = text.replace(/<talk(?:\s[^>]*)?>[\s\S]*?<\/talk>/gi, '');
        text = text.replace(/^[ \t]*\[FastIO Node:[^\r\n]*\][ \t]*\r?\n?/gmi, '');
        text = text.replace(/^[ \t]*\[Output Channel:[^\r\n]*\][ \t]*\r?\n?/gmi, '');
        text = text.replace(/^[ \t]*\[Antigravity IDE Viewport[^\r\n]*\][ \t]*\r?\n?/gmi, '');

        // Step 3: Extract <content> body if present; smoothly keep full remaining text if absent
        const contentMatches = [...text.matchAll(/<content(?:\s[^>]*)?>([\s\S]*?)(?:<\/content>|$)/gi)];
        if (contentMatches.length > 0) {
            const extracted = contentMatches.map(m => m[1]).join('\n\n').trim();
            if (extracted) {
                text = extracted;
            }
        }

        // Step 4: Unwrap <hidden>...</hidden> preserving Level 3/4 explicit story body
        text = text.replace(/<hidden(?:\s[^>]*)?>([\s\S]*?)<\/hidden>/gi, '$1');
        // Handle unclosed <hidden> gracefully
        text = text.replace(/<\/?hidden(?:\s[^>]*)?>/gi, '');

        // Step 5: Strip trailing non-body widgets
        text = text.replace(/<sumUp(?:\s[^>]*)?>[\s\S]*?<\/sumUp>/gi, '');
        text = text.replace(/<pose(?:\s[^>]*)?>[\s\S]*?<\/pose>/gi, '');
        text = text.replace(
            /(?<!`)(?:<|&lt;|⟦SGB1:)(?:choices|行动选项)(?:>|&gt;|⟧)(?:(?!<\/?content\b|(?:<|&lt;|⟦SGB1:)(?:choices|行动选项)(?:>|&gt;|⟧))[\s\S])*?(?:(?:<\/|&lt;\/|⟦\/SGB1:)(?:choices|行动选项)(?:>|&gt;|⟧)|$)/gi,
            ''
        );
        text = text.replace(/:::route-back[\s\S]*?:::/gi, '');
        text = text.replace(
            /(?:\r?\n)*^[ \t]*IF\.\.\.\?[ \t]*(?:\r?\n[ \t]*IF[ \t]+Route[ \t]+[^\r\n]+)+[ \t]*$/gmi,
            ''
        );
        text = text.replace(/\[莉莉丝\][\s\S]*?\[\/莉莉丝\]/g, '');

        // Step 6: Normalize Sigea inline syntax while preserving speaker attribution
        // 6a. Dual-sided Route title
        text = text.replace(
            /^([ \t]*(?:[*_#]{1,3}[ \t]*)?[✦✧◆◇★☆◈❖•]?[ \t]*(?:(?:Free|Main|IF)[ \t]+)?Route[ \t]+[A-Za-z0-9.\-]+[ \t]*[:：|｜—\-][ \t]*[^\r\n<>|]+?)[ \t]*(?:\|\||\/\/|=>|⇒)[ \t]*[^\r\n]+$/gmi,
            '$1'
        );
        // 6b. Quinn glow tag
        text = text.replace(/\[\[quinn::([^\[\]\r\n]+?)\]\]/gi, '$1');
        // 6c. Inline surface || subtext
        text = text.replace(
            /\[\[([^\[\]|\r\n]+?)\|\|([^\[\]\r\n:]+?)(?:::[a-z]+)?\]\]/gi,
            (_, surface, subtext) => (keepInlineSubtext ? `${surface}（潜台词：${subtext}）` : surface)
        );
        // 6d. B1 character speaker & inner-thought tags
        text = normalizeSpeakerTags(text);
    }

    // Step 7: Overlay user exclusion tags, custom extraction regex, and custom text replacement
    text = stripExclusionTags(text, exclusionTags);

    if (cfg.extractionEnabled && cfg.extractionRegex) {
        try {
            const pattern = createSmartRegExp(cfg.extractionRegex, 's');
            if (pattern) {
                const match = pattern.exec(text);
                if (match) {
                    text = match[1] !== undefined ? match[1] : match[0];
                }
            }
        } catch (err) {
            console.warn('[Sigea world] Custom extractionRegex failed:', err);
        }
    }

    if (cfg.textReplacementEnabled && cfg.textReplacementRegex) {
        try {
            const pattern = createSmartRegExp(cfg.textReplacementRegex, 'g');
            if (pattern) {
                text = text.replace(pattern, cfg.textReplacementString || '');
            }
        } catch (err) {
            console.warn('[Sigea world] Custom textReplacementRegex failed:', err);
        }
    }

    // Strip leftover decorative HTML tags if any leaked (keep text)
    text = text.replace(/<\/?(?:span|div|p|font|small|details|summary|style|script)\b[^>]*>/gi, '');
    // Collapse excess blank lines
    text = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return text;
}

/**
 * Split purified message text into paragraphs and annotate with [P:0], [P:1], ...
 */
export function numberParagraphs(cleanText) {
    if (!cleanText) return { paragraphs: [], numberedText: '' };
    const paragraphs = cleanText
        .split(/\n{2,}/)
        .map(p => p.trim())
        .filter(Boolean);

    if (paragraphs.length === 0) {
        return { paragraphs: [], numberedText: '' };
    }

    const numberedText = paragraphs.map((p, idx) => `[P:${idx}] ${p}`).join('\n\n');
    return { paragraphs, numberedText };
}

/**
 * Extract recent scene time / location / weather / Route anchors from raw messages.
 */
export function extractSceneAnchors(rawMessages = []) {
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) return '';
    const recent = rawMessages.slice(-3);
    const anchors = [];

    for (const msg of recent) {
        const raw = typeof msg === 'string' ? msg : (msg?.mes || msg?.message || '');
        if (!raw) continue;

        // Match bracketed scene header like [时间 | 地点 | 天气] or 【时间｜地点】
        const headerRe = /^[ \t]*(?:\[([^\[\]\r\n]{4,90}[|｜][^\[\]\r\n]{2,90})\]|【([^【】\r\n]{4,90}[|｜][^【】\r\n]{2,90})】)/gm;
        let m;
        while ((m = headerRe.exec(raw)) !== null) {
            const line = (m[1] || m[2] || '').trim();
            if (line && !/FastIO|Output Channel|Antigravity|IDE_AST/i.test(line)) {
                anchors.push(line);
            }
        }

        // Match Route titles
        const routeRe = /^[ \t]*(?:[*_#]{1,3}[ \t]*)?[✦✧◆◇★☆◈❖•]?[ \t]*((?:(?:Free|Main|IF)[ \t]+)?Route[ \t]+[A-Za-z0-9.\-]+[ \t]*[:：|｜—\-][ \t]*[^\r\n<>|]{2,80})/gmi;
        while ((m = routeRe.exec(raw)) !== null) {
            const r = m[1].replace(/\s*(?:\|\||\/\/|=>|⇒).*$/, '').trim();
            if (r) anchors.push(r);
        }
    }

    const deduped = [...new Set(anchors)].slice(-4);
    return deduped.join(' / ');
}

/**
 * Read recent SillyTavern messages from context.chat (preferred, raw) with DOM fallback, and purify each.
 */
export function getPurifiedChatContext(limit = 8, options = null) {
    const cfg = options || userState || {};
    const ctx = getSTContext();
    const out = [];

    if (ctx && Array.isArray(ctx.chat) && ctx.chat.length > 0) {
        const slice = ctx.chat.slice(-limit);
        for (const msg of slice) {
            if (!msg || msg.is_system) continue;
            const raw = msg.mes || '';
            const clean = purifyMessage(raw, cfg);
            if (!clean) continue;
            out.push({
                name: msg.is_user ? (ctx.name1 || msg.name || 'User') : (msg.name || ctx.name2 || 'Char'),
                isUser: Boolean(msg.is_user),
                raw,
                message: clean,
            });
        }
        return out;
    }

    // Fallback: DOM read if chat array unavailable
    if (typeof document !== 'undefined') {
        const chatDiv = document.getElementById('chat');
        if (chatDiv) {
            const nodes = Array.from(chatDiv.querySelectorAll('.mes')).slice(-limit);
            for (const el of nodes) {
                const name = el.getAttribute('ch_name') || 'User';
                const isUser = el.getAttribute('is_user') === 'true';
                const textEl = el.querySelector('.mes_text');
                if (!textEl) continue;
                const clone = textEl.cloneNode(true);
                clone.querySelectorAll('.sigea-world-comment-card, .sigea-embedded-dashboard-container').forEach(n => n.remove());
                const raw = clone.innerText || '';
                const clean = purifyMessage(raw, cfg);
                if (!clean) continue;
                out.push({ name, isUser, raw, message: clean });
            }
        }
    }

    return out;
}

export const PurifierPresets = {
    getAll() {
        const custom = Array.isArray(userState.purifierPresets) ? userState.purifierPresets : [];
        return [...BUILTIN_PURIFIER_PRESETS, ...custom];
    },

    applyPreset(presetId) {
        const found = this.getAll().find(p => p.id === presetId || p.name === presetId);
        if (!found) return false;
        userState.purifierPresetId = found.id;
        userState.kunlunPipeline = found.kunlunPipeline !== false;
        userState.keepInlineSubtext = Boolean(found.keepInlineSubtext);
        userState.exclusionTags = Array.isArray(found.exclusionTags) ? [...found.exclusionTags] : [...DEFAULT_EXCLUSION_TAGS];
        userState.extractionEnabled = Boolean(found.extractionEnabled);
        userState.extractionRegex = found.extractionRegex || '';
        userState.textReplacementEnabled = Boolean(found.textReplacementEnabled);
        userState.textReplacementRegex = found.textReplacementRegex || '';
        userState.textReplacementString = found.textReplacementString || '';
        saveState();
        return true;
    },

    saveCustomPreset(name) {
        const trimmed = (name || '').trim();
        if (!trimmed) return null;
        const id = `custom_${Date.now()}`;
        const preset = {
            id,
            name: trimmed,
            builtin: false,
            kunlunPipeline: userState.kunlunPipeline !== false,
            keepInlineSubtext: Boolean(userState.keepInlineSubtext),
            exclusionTags: Array.isArray(userState.exclusionTags) ? [...userState.exclusionTags] : [],
            extractionEnabled: Boolean(userState.extractionEnabled),
            extractionRegex: userState.extractionRegex || '',
            textReplacementEnabled: Boolean(userState.textReplacementEnabled),
            textReplacementRegex: userState.textReplacementRegex || '',
            textReplacementString: userState.textReplacementString || '',
        };
        const list = Array.isArray(userState.purifierPresets) ? [...userState.purifierPresets] : [];
        const existingIdx = list.findIndex(p => p.name === trimmed);
        if (existingIdx >= 0) {
            preset.id = list[existingIdx].id;
            list[existingIdx] = preset;
        } else {
            list.push(preset);
        }
        userState.purifierPresets = list;
        userState.purifierPresetId = preset.id;
        saveState();
        return preset;
    },

    deleteCustomPreset(presetId) {
        const list = Array.isArray(userState.purifierPresets) ? userState.purifierPresets : [];
        userState.purifierPresets = list.filter(p => p.id !== presetId);
        if (userState.purifierPresetId === presetId) {
            this.applyPreset('sigea_kunlun_default');
        } else {
            saveState();
        }
    },
};
