// modules/comment_renderer.js — Sidecar multi-bubble renderer (v2.1.2: 1:1 original Lilith emotion fallback, starless action row, inline rich text, 20 layouts, left/right avatar mirroring, avatar sizing, swipe isolation, squad cross-talk, inline reply, + summon)

import {
    COMMENT_EXTRA_KEY,
    EMOTION_LIST,
    EMOTION_META,
    FALLBACK_AVATAR,
    BUBBLE_LAYOUT_IDS,
    normalizeBubbleAvatarSize,
    normalizeBubbleAvatarSide,
    normalizeEmotionKey,
    resolveAssetUrl,
} from './config.js';
import { getSTContext, userState, getPersonaDataRecord, saveChatMessagesSafe } from './storage.js';
import {
    getPersonaById,
    getPersonaAvatarUrl,
    getFavoritePersonas,
    getRecentPersonas,
    getAllPersonas,
} from './persona.js';
import { stripReasoningTags, substituteMacros } from './jailbreak.js';
import { getSyncedBubbleColor } from './palette_registry.js';

const INLINE_TAGS = new Set([
    'SPAN', 'Q', 'B', 'I', 'STRONG', 'EM', 'A', 'CODE', 'U', 'MARK', 'SMALL', 'SUP', 'SUB', 'FONT',
]);

const SAFE_HTML_TAGS = new Set([
    'b', 'strong', 'i', 'em', 'u', 's', 'del', 'code', 'br', 'p', 'span', 'q', 'blockquote', 'ul', 'ol', 'li', 'small',
]);

export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Strip unsupported Unicode combining diacritical / Zalgo glitch overlays that render as white boxes (▯)
 * on Android WebView / mobile fonts, while strictly preserving normal Emoji selectors (\uFE0F / \u200D).
 */
export function stripUnsupportedGlitchMarks(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+/g, '');
}

/**
 * Strict whitelist HTML sanitizer (strips script/iframe/object/style/on* handlers/javascript: URLs).
 */
export function sanitizeHtmlWhitelist(html) {
    if (!html || typeof html !== 'string') return '';
    let out = html
        .replace(/<(script|iframe|object|embed|style|link|meta|form|input|button|textarea|svg|math)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<(script|iframe|object|embed|style|link|meta|form|input|button|textarea|svg|math)\b[^>]*\/?>/gi, '');

    // Sanitize remaining tags strictly against whitelist and strip ALL attributes except safe class on span
    out = out.replace(/<\/?([a-zA-Z0-9]+)(\s[^>]*)?>/g, (full, tagName, attrs = '') => {
        const lower = tagName.toLowerCase();
        if (!SAFE_HTML_TAGS.has(lower)) {
            return '';
        }
        if (full.startsWith('</')) {
            return `</${lower}>`;
        }
        if (lower === 'br') {
            return '<br>';
        }
        // Only allow benign class="hl" on span; strip every event handler / href / src / style
        if (lower === 'span' && attrs) {
            const clsMatch = attrs.match(/\bclass\s*=\s*["'](hl|sw-[a-z0-9_-]+)["']/i);
            if (clsMatch) {
                return `<span class="${clsMatch[1]}">`;
            }
        }
        return `<${lower}>`;
    });

    // Guard against stray javascript: / vbscript: payloads
    out = out.replace(/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '');
    return out;
}

/**
 * Safe rich text Markdown formatter (uses ST messageFormatting when available, otherwise lightweight Markdown)
 * followed unconditionally by whitelist HTML sanitization.
 */
export function formatRichText(text) {
    if (!text) return '';
    const raw = String(text);
    const ctx = getSTContext();

    if (ctx && typeof ctx.messageFormatting === 'function') {
        try {
            const formatted = ctx.messageFormatting(raw, '', false, false);
            if (typeof formatted === 'string' && formatted.trim()) {
                return sanitizeHtmlWhitelist(formatted);
            }
        } catch {
            // Fall through to lightweight formatter
        }
    }

    let html = escapeHtml(raw);
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    html = html.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
    html = html.replace(/\r\n|\r|\n/g, '<br>');
    return sanitizeHtmlWhitelist(html);
}

/**
 * Inline-safe rich text formatter: calls formatRichText() then unwraps block <p>...</p>
 * wrappers emitted by Showdown/messageFormatting so inline prefixes (💭：, *action*, 谁：)
 * NEVER break onto separate lines.
 */
export function formatInlineRichText(text) {
    let html = formatRichText(text).trim();
    if (!html) return '';
    html = html
        .replace(/<\/p>\s*<p[^>]*>/gi, '<br>')
        .replace(/^<p[^>]*>/i, '')
        .replace(/<\/p>$/i, '')
        .replace(/<\/?p[^>]*>/gi, '')
        .trim();
    return html;
}

function cleanInnerThoughtText(raw) {
    return String(raw || '')
        .replace(/^(?:\s*💭\s*)+/, '')
        .replace(/^(?:Inner|内心|潜台词|OS)?\s*[:：]\s*/i, '')
        .trim();
}

function cleanActionText(raw) {
    return String(raw || '')
        .replace(/^[\s*＊\u2060]+|[\s*＊\u2060]+$/g, '')
        .trim();
}

/**
 * Original Lilith expression fallback matching (1:1 restored from lilith-assistant ui_manager.js).
 */
export function inferLilithFallbackEmotion(text, favorability = 20) {
    const t = String(text || '');
    if (t.includes('❤') || t.includes('♡') || t.includes('想要') || t.includes('好热')) return 'horny';
    if (t.includes('杂鱼') || t.includes('弱') || t.includes('笑死')) return 'mockery';
    if (t.includes('恶心') || t.includes('变态') || t.includes('垃圾')) return 'disgust';
    if (t.includes('滚') || t.includes('死') || t.includes('怒')) return 'angry';
    if (t.includes('...') || t.includes('……') || t.includes('无语')) return 'speechless';
    if (t.includes('哼哼') || t.includes('不错')) return 'happy';
    if (Number(favorability) >= 80) return 'love';
    return 'normal';
}

function formatReplyBodyHtml(rawText, isUser = false) {
    const raw = String(rawText || '').trim();
    if (!raw) return '';
    if (isUser) {
        return formatInlineRichText(raw);
    }
    const split = extractOptionalInnerAndAction(raw);
    const segs = [];
    const cInner = cleanInnerThoughtText(split.inner);
    const cAction = cleanActionText(split.action);
    if (cInner) {
        segs.push(`<span class="l-reply-inner">💭：${formatInlineRichText(cInner)}</span>`);
    }
    if (cAction) {
        segs.push(`<span class="l-reply-action">${formatInlineRichText(cAction)}</span>`);
    }
    const speechPart = String(split.text || '').trim();
    if (speechPart) {
        segs.push(`<span class="l-reply-speech">${formatInlineRichText(speechPart)}</span>`);
    }
    return segs.length > 0 ? segs.join(' ') : formatInlineRichText(raw);
}

function makeCommentId() {
    return `swc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function makeReplyId() {
    return `swr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Normalize text for robust [Anchor] matching across inline <span>/<q> wrappers and punctuation.
 */
export function normForAnchor(str) {
    return String(str || '')
        .replace(/[\s\p{P}\p{S}]+/gu, '')
        .toLowerCase();
}

function cleanAnchorCandidate(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const firstLine = raw
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .find(Boolean) || '';
    return firstLine
        .replace(/[\[【]\s*(?:P|E|Emotion|F|S|Anchor|锚点)\s*[:：][^\]】]*[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[\]】]/gi, '')
        .trim()
        .replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`]+$/g, '')
        .trim();
}

/**
 * Merge streaming chunk-split single linebreaks while preserving real paragraph breaks (\n\n).
 */
export function repairChunkBrokenLinebreaks(text) {
    if (!text || typeof text !== 'string' || !text.includes('\n')) return String(text || '').trim();
    return text
        .replace(/\r\n/g, '\n')
        .split(/\n{2,}/)
        .map(para => {
            const lines = para.split('\n');
            if (lines.length <= 1) return para.trim();
            let acc = lines[0].trimEnd();
            for (let i = 1; i < lines.length; i++) {
                const prev = acc.trimEnd();
                const next = lines[i].trimStart();
                if (!next) continue;
                if (!prev) {
                    acc = next;
                    continue;
                }
                const prevLine = prev.split('\n').pop() || '';
                const prevLast = prev[prev.length - 1];
                const nextFirst = next[0];
                const isPrevTerminal = /[。！？!?\u2026]/.test(prevLast);
                const isNextPunct = /^[，。！？、；：…—）】」』》,.!?;:\)\]]/.test(nextFirst);
                const isPrevOpen = /[（【「『《(\[]/.test(prevLast);
                const isNextListOrMarker = /^(?:[-•·\d]+[.\)）、]|\*|（|\()/.test(next);
                if (
                    isNextPunct ||
                    isPrevOpen ||
                    (!isPrevTerminal && !isNextListOrMarker) ||
                    ((prevLine.length <= 10 || next.length <= 10) && !isNextListOrMarker)
                ) {
                    const needSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(next);
                    acc = `${prev}${needSpace ? ' ' : ''}${next}`;
                } else {
                    acc = `${prev}\n${next}`;
                }
            }
            return acc.trim();
        })
        .filter(Boolean)
        .join('\n\n')
        .trim();
}

function repairSplitDelimiters(text) {
    let out = String(text || '');
    out = out.replace(/^(\s*[（(][^)）]{1,120})\n([^)）]{1,120}[)）])/, '$1$2');
    out = out.replace(/(^|\n)(\s*\*[^*]{1,90})\n([^*]{1,90}\*)/, '$1$2$3');
    return out;
}

function extractOptionalInnerAndAction(inputText) {
    let text = repairSplitDelimiters(inputText).trim();
    let inner = '';

    // 1. Explicit (💭 ...) or (Inner: ...) anywhere at start or on its own line
    const explicitInner = text.match(/[（(]\s*(?:💭\s*(?:(?:Inner|内心|潜台词|OS)\s*[:：]\s*)?|(?:Inner|内心|潜台词|OS)\s*[:：]\s*)([^)）\n]+)[)）]/i);
    if (explicitInner) {
        inner = explicitInner[1].trim();
        text = text.replace(explicitInner[0], '\n').trim();
    } else {
        const leadingParen = text.match(/^\s*[（(]([^)）\n]{2,120})[)）]\s*/);
        if (leadingParen) {
            const remainder = text.slice(leadingParen[0].length).trim();
            if (remainder) {
                inner = leadingParen[1].replace(/^💭\s*/, '').trim();
                text = remainder;
            }
        }
    }

    text = repairSplitDelimiters(text).trim();
    let action = '';
    const actionMatch = text.match(/(?:^|\n)\s*\*([^*\n]{2,110})\*\s*(?:\n|$)/);
    if (actionMatch) {
        const remainder = text.replace(actionMatch[0], '\n').trim();
        if (remainder) {
            action = actionMatch[1].trim();
            text = remainder;
        }
    } else {
        const inlineAction = text.match(/^\s*\*([^*\n]{2,95})\*\s*/);
        if (inlineAction) {
            const remainder = text.slice(inlineAction[0].length).trim();
            if (remainder) {
                action = inlineAction[1].trim();
                text = remainder;
            }
        }
    }

    // Second pass: handle *action* emitted BEFORE plain parenthetical （inner thought）
    if (!inner && action) {
        text = repairSplitDelimiters(text).trim();
        const afterActionParen = text.match(/^\s*[（(]([^)）\n]{2,120})[)）]\s*/);
        if (afterActionParen) {
            const remainder = text.slice(afterActionParen[0].length).trim();
            if (remainder) {
                inner = afterActionParen[1].replace(/^(?:💭\s*)?(?:(?:Inner|内心|潜台词|OS)\s*[:：]\s*)?/i, '').trim();
                text = remainder;
            }
        }
    }

    return { inner, action, text };
}

/**
 * High-resilience parser for companion floor comment output (supports subtext, pure, lilith_full,
 * [E:...] / [Emotion: ...], (💭 ...), *...*, [Anchor: ...], [F:±n], [S:±n], swipeId, squad meta).
 */
export function parseCommentOutput(rawText, persona, options = {}) {
    const cleaned0 = stripReasoningTags(String(rawText || ''));
    let text = cleaned0.trim();

    // Unwrap <sigea_comment ...> wrapper if passed directly to single parser
    const singleTag = text.match(/^<sigea_comment(?:\s[^>]*)?>([\s\S]*?)(?:<\/sigea_comment>|$)/i);
    if (singleTag && singleTag[1].trim()) {
        text = singleTag[1].trim();
    }

    // Unwrap legacy [莉莉丝]...[/莉莉丝]
    const legacyMatch = text.match(/\[莉莉丝\]([\s\S]*?)(?:\[\/莉莉丝\]|$)/);
    if (legacyMatch && legacyMatch[1].trim()) {
        text = legacyMatch[1].trim();
    }
    text = text.replace(/\[\/?莉莉丝\]/g, '').trim();

    // 1. Extract and completely strip [Anchor: ...] or trailing [Anchor] ...
    let anchorText = '';
    const inlineAnchorRe = /[\[【]\s*(?:Anchor|锚点)\s*[:：]\s*([^\]】\n]+)[\]】]/i;
    const trailingAnchorRe = /[\[【]\s*(?:Anchor|锚点)\s*[:：]?\s*[\]】]\s*([\s\S]*?)$/i;

    const inlineAnchorMatch = text.match(inlineAnchorRe);
    if (inlineAnchorMatch) {
        anchorText = cleanAnchorCandidate(inlineAnchorMatch[1]);
        text = text.replace(inlineAnchorRe, '').trim();
    } else {
        const trailingAnchorMatch = text.match(trailingAnchorRe);
        if (trailingAnchorMatch) {
            const tailRaw = trailingAnchorMatch[1] || '';
            anchorText = cleanAnchorCandidate(tailRaw);
            const tailLines = tailRaw.replace(/\r\n/g, '\n').split('\n').slice(1).join('\n');
            const trailingTags = tailLines.match(/[\[【]\s*(?:P|E|Emotion|F|S)\s*[:：][^\]】]*[\]】]/gi) || [];
            text = `${text.slice(0, trailingAnchorMatch.index).trim()} ${trailingTags.join(' ')}`.trim();
        }
    }

    // 2. Extract [P:n] or [P:end]
    let pIndex = 'end';
    const pRe = /[\[【]\s*P\s*[:：]\s*(\d+|end)\s*[\]】]/gi;
    const pMatch = pRe.exec(text);
    if (pMatch) {
        pIndex = pMatch[1].toLowerCase() === 'end' ? 'end' : parseInt(pMatch[1], 10);
        text = text.replace(pRe, '').trim();
    }

    // 3. Extract [E:emotion] OR [Emotion: 嫌弃/吃醋/看戏]
    let emotion = 'normal';
    let emotionLabelCustom = '';
    let explicitNormalTag = false;
    const eRe = /[\[【]\s*(?:E|Emotion|情绪)\s*[:：]\s*([^\]】\n]+)\s*[\]】]/gi;
    const eMatch = eRe.exec(text);
    if (eMatch) {
        const rawEmo = eMatch[1].trim();
        emotion = normalizeEmotionKey(rawEmo);
        if (emotion === 'normal' && /^(?:normal|平静|普通)$/i.test(rawEmo)) {
            explicitNormalTag = true;
        }
        if (!EMOTION_LIST.includes(rawEmo.toLowerCase()) && rawEmo.length <= 12) {
            emotionLabelCustom = rawEmo.split(/[\/／、,，]/)[0].trim();
        }
        text = text.replace(eRe, '').trim();
    }

    // 4. Extract [F:±n] and [S:±n]
    let deltaF = 0;
    let deltaS = 0;
    const fRe = /[\[【]\s*F\s*[:：]\s*([+-]?\s*\d+)\s*[\]】]/gi;
    const fMatch = fRe.exec(text);
    if (fMatch) {
        deltaF = parseInt(fMatch[1].replace(/\s+/g, ''), 10) || 0;
        text = text.replace(fRe, '').trim();
    }
    const sRe = /[\[【]\s*S\s*[:：]\s*([+-]?\s*\d+)\s*[\]】]/gi;
    const sMatch = sRe.exec(text);
    if (sMatch) {
        deltaS = parseInt(sMatch[1].replace(/\s+/g, ''), 10) || 0;
        text = text.replace(sRe, '').trim();
    }

    // 5. Extract optional status line [🩸 Status: ...]
    let status = '';
    const statusMatch = text.match(/[\[【]\s*(?:🩸\s*)?(?:Status|状态)\s*[:：]\s*([^\]】]+)[\]】]/i);
    if (statusMatch) {
        status = statusMatch[1].trim();
        text = text.replace(statusMatch[0], '').trim();
    }

    // 6. Optional (💭 inner) / *action* extraction
    const extracted = extractOptionalInnerAndAction(text);
    let { inner, action } = extracted;
    text = extracted.text;

    // 7. Clean speech & global protocol token sweep
    let speech = text.replace(/```[\s\S]*?```/g, s => s.replace(/```[a-z]*\n?|```/g, '')).trim();
    if (!speech && (inner || action)) {
        speech = inner || action;
        if (speech === inner) inner = '';
        else action = '';
    }

    const sweepTokens = (s) => String(s || '')
        .replace(/<\/?sigea_comment(?:\s[^>]*)?>/gi, '')
        .replace(/[\[【]\s*(?:P|E|Emotion|情绪|F|S|Anchor|锚点)\s*[:：][^\]】]*[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[\]】]/gi, '')
        .trim();

    speech = sweepTokens(speech);
    inner = sweepTokens(inner);
    action = sweepTokens(action);
    status = sweepTokens(status);

    const activePersona = persona || getPersonaById(userState.activePersona);
    const uName = options.userName || getSTContext()?.name1 || '你';
    const cName = activePersona?.name || '';

    speech = stripUnsupportedGlitchMarks(substituteMacros(speech, uName, cName));
    inner = stripUnsupportedGlitchMarks(substituteMacros(inner, uName, cName));
    action = stripUnsupportedGlitchMarks(substituteMacros(action, uName, cName));
    status = stripUnsupportedGlitchMarks(substituteMacros(status, uName, cName));

    // Original Lilith expression auto-matching fallback when [E:...] was omitted (or not explicitly [E:normal])
    if (activePersona?.source === 'lilith' && emotion === 'normal' && !explicitNormalTag) {
        const rec = activePersona.id === userState.activePersona
            ? userState
            : getPersonaDataRecord(activePersona.id);
        const fav = options.favorability ?? rec?.favorability ?? userState.favorability ?? 20;
        const probeText = [speech, inner, action].filter(Boolean).join(' ');
        emotion = inferLilithFallbackEmotion(probeText, fav);
    }

    let anchorSnippet = '';
    if (Array.isArray(options.paragraphs) && typeof pIndex === 'number' && pIndex >= 0 && pIndex < options.paragraphs.length) {
        anchorSnippet = String(options.paragraphs[pIndex] || '').trim().slice(0, 28);
    }

    const avatarUrl = getPersonaAvatarUrl(activePersona, emotion);
    const swipeId = options.swipeId !== undefined && options.swipeId !== null
        ? Number(options.swipeId) || 0
        : 0;

    return {
        id: options.id || makeCommentId(),
        personaId: activePersona.id,
        personaName: activePersona.name,
        personaTitle: activePersona.title || '',
        avatar: avatarUrl,
        color: activePersona.color || '#d4a853',
        emotion,
        emotionLabel: emotionLabelCustom || '',
        modeBadge: options.modeBadge || (activePersona.source === 'lilith' ? '第四面墙' : '私密窥屏'),
        pIndex: userState.commentMode === 'bottom' ? 'end' : (userState.commentMode === 'top' ? 'top' : pIndex),
        anchorText,
        anchorSnippet,
        inner,
        status,
        action,
        speech: speech || '……',
        deltaF,
        deltaS,
        swipeId,
        squadGroupId: options.squadGroupId || null,
        squadIndex: options.squadIndex || 0,
        squadTotal: options.squadTotal || 1,
        replies: Array.isArray(options.replies) ? options.replies : [],
        ts: Date.now(),
    };
}

/**
 * Resolve a speaker tag inside <sigea_comment speaker="..."> strictly against the requested squad roster.
 */
function matchSquadSpeaker(rawSpeaker, squadPersonas, fallbackIdx) {
    if (!Array.isArray(squadPersonas) || squadPersonas.length === 0) return null;
    const token = String(rawSpeaker || '').trim();
    if (token) {
        const low = token.toLowerCase();
        const exactId = squadPersonas.find(p => String(p.id).toLowerCase() === low);
        if (exactId) return exactId;
        const exactName = squadPersonas.find(p => String(p.name).trim().toLowerCase() === low);
        if (exactName) return exactName;
        const partial = squadPersonas.find(p => {
            const n = String(p.name || '').trim().toLowerCase();
            return (n && (low.includes(n) || n.includes(low))) ||
                (Array.isArray(p.triggerKeys) && p.triggerKeys.some(k => String(k).toLowerCase() === low));
        });
        if (partial) return partial;
    }
    return squadPersonas[fallbackIdx % squadPersonas.length];
}

/**
 * Parse multi-speaker Squad Cross-Talk output into 2~3 independent comment objects.
 * Supports <sigea_comment speaker="id">...</sigea_comment>, unclosed trailing tags,
 * and fallback speaker heading lines ("【角色名】:" / "角色名：").
 */
export function parseSquadCommentOutput(rawText, squadPersonas = [], options = {}) {
    const cleaned = stripReasoningTags(String(rawText || '')).trim();
    if (!cleaned || !Array.isArray(squadPersonas) || squadPersonas.length === 0) return [];

    const squadGroupId = options.squadGroupId || `sq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const rawBlocks = [];

    // 1. Primary XML-style <sigea_comment speaker="...">...</sigea_comment> (tolerates unclosed final block)
    const openRe = /<sigea_comment(?:\s+[^>]*)?>/gi;
    const matches = [...cleaned.matchAll(openRe)];

    if (matches.length > 0) {
        for (let i = 0; i < matches.length; i++) {
            const m = matches[i];
            const tagHeader = m[0];
            const bodyStart = m.index + tagHeader.length;
            const nextStart = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
            let segment = cleaned.slice(bodyStart, nextStart);
            const closeIdx = segment.search(/<\/sigea_comment\s*>/i);
            if (closeIdx >= 0) {
                segment = segment.slice(0, closeIdx);
            }
            const spMatch = tagHeader.match(/speaker\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
            const speakerAttr = spMatch ? (spMatch[1] || spMatch[2] || spMatch[3] || '').trim() : '';
            if (segment.trim()) {
                rawBlocks.push({ speaker: speakerAttr, body: segment.trim() });
            }
        }
    }

    // 2. Fallback: speaker heading lines (e.g. 【艾薇尔】：... or 艾薇尔：...)
    if (rawBlocks.length === 0) {
        const namesEsc = squadPersonas
            .map(p => String(p.name || '').trim())
            .filter(Boolean)
            .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        if (namesEsc.length > 0) {
            const headingRe = new RegExp(`(?:^|\\n)\\s*(?:【|\\[)?(${namesEsc.join('|')})(?:】|\\])?\\s*[:：]\\s*`, 'g');
            const hMatches = [...cleaned.matchAll(headingRe)];
            if (hMatches.length > 0) {
                for (let i = 0; i < hMatches.length; i++) {
                    const m = hMatches[i];
                    const bodyStart = m.index + m[0].length;
                    const nextStart = i + 1 < hMatches.length ? hMatches[i + 1].index : cleaned.length;
                    const seg = cleaned.slice(bodyStart, nextStart).trim();
                    if (seg) rawBlocks.push({ speaker: m[1].trim(), body: seg });
                }
            }
        }
    }

    // 3. Final fallback: single block assigned to first squad persona
    if (rawBlocks.length === 0) {
        rawBlocks.push({ speaker: squadPersonas[0].id, body: cleaned });
    }

    const total = Math.min(rawBlocks.length, 3);
    const results = [];
    for (let i = 0; i < total; i++) {
        const blk = rawBlocks[i];
        const persona = matchSquadSpeaker(blk.speaker, squadPersonas, i);
        if (!persona) continue;
        const parsed = parseCommentOutput(blk.body, persona, {
            ...options,
            id: undefined,
            squadGroupId,
            squadIndex: i + 1,
            squadTotal: total,
            modeBadge: options.modeBadgeMap?.[persona.id] || options.modeBadge || (persona.source === 'lilith' ? '第四面墙' : '围观席'),
        });
        results.push(parsed);
    }

    return results;
}

/**
 * Lossless render-time self-healing for persisted comments.
 */
export function healCommentForDisplay(comment, persona = null) {
    const activePersona = persona || getPersonaById(comment?.personaId);
    const uName = getSTContext()?.name1 || '你';
    const cName = comment?.personaName || activePersona?.name || '';

    let emotion = comment?.emotion || 'normal';
    let status = String(comment?.status || '');
    let inner = String(comment?.inner || '');
    let action = String(comment?.action || '');
    let speech = stripReasoningTags(String(comment?.speech || ''));

    if (!emotion || emotion === 'normal') {
        const leakedE = speech.match(/[\[【]\s*(?:E|Emotion)\s*[:：]\s*([^\]】\n]+)\s*[\]】]/i);
        if (leakedE) {
            emotion = normalizeEmotionKey(leakedE[1]);
        }
    }

    speech = speech
        .replace(/<\/?sigea_comment(?:\s[^>]*)?>/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[:：]\s*[^\]】\n]+[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[:：]?\s*[\]】][\s\S]*$/i, '')
        .replace(/[\[【]\s*(?:P|E|Emotion|情绪|F|S)\s*[:：][^\]】]*[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[\]】]/gi, '')
        .trim();

    status = stripUnsupportedGlitchMarks(substituteMacros(status, uName, cName));
    inner = stripUnsupportedGlitchMarks(substituteMacros(inner, uName, cName));
    action = stripUnsupportedGlitchMarks(substituteMacros(action, uName, cName));
    speech = stripUnsupportedGlitchMarks(substituteMacros(speech, uName, cName));

    if (!inner && !action && speech) {
        const split = extractOptionalInnerAndAction(speech);
        if (split.inner || split.action) {
            inner = split.inner;
            action = split.action;
            speech = split.text || speech;
        }
    }

    if (inner) inner = repairChunkBrokenLinebreaks(inner);
    if (action) action = repairChunkBrokenLinebreaks(action);
    if (speech) speech = repairChunkBrokenLinebreaks(speech);

    const storedAvatar = String(comment?.avatar || '').trim();
    const hasDedicatedPersonaAvatar = Boolean(
        activePersona?.avatar
        && !String(activePersona.avatar).endsWith('114514.webp')
    );
    const needsAvatarUpgrade = !storedAvatar
        || storedAvatar.endsWith('114514.webp')
        || (storedAvatar.startsWith('data:image/svg+xml') && hasDedicatedPersonaAvatar)
        || (activePersona?.source === 'lilith' && emotion !== comment?.emotion);
    const avatar = needsAvatarUpgrade
        ? getPersonaAvatarUrl(activePersona, emotion)
        : storedAvatar;

    return {
        ...comment,
        emotion,
        avatar,
        status,
        inner,
        action,
        speech: speech || '……',
        replies: Array.isArray(comment?.replies)
            ? comment.replies.map(r => r ? { ...r, text: stripUnsupportedGlitchMarks(r.text || '') } : r)
            : [],
    };
}

export function extractLegacyLilithBlocks(text) {
    if (!text || typeof text !== 'string') return [];
    const results = [];
    const re = /\[莉莉丝\]([\s\S]*?)\[\/莉莉丝\]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const body = m[1].trim();
        if (body) {
            results.push({ raw: m[0], index: m.index, body });
        }
    }
    return results;
}

function persistChatSafe() {
    saveChatMessagesSafe();
}

export function getCurrentFloorSwipeId(mesId) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return 0;
    return Number(ctx.chat[idx].swipe_id ?? 0) || 0;
}

/**
 * Filter a floor's comments to match a specific swipeId (legacy comments without swipeId belong to swipe 0).
 */
export function filterCommentsForSwipe(comments, activeSwipeId = 0) {
    if (!Array.isArray(comments)) return [];
    const target = Number(activeSwipeId ?? 0) || 0;
    return comments.filter(c => {
        if (!c || typeof c !== 'object') return false;
        if (c.swipeId === undefined || c.swipeId === null) return target === 0;
        return Number(c.swipeId) === target;
    });
}

export function getFloorComments(mesId, { swipeId = null } = {}) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return [];
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    if (!Array.isArray(list)) return [];
    if (swipeId !== null && swipeId !== undefined) {
        return filterCommentsForSwipe(list, swipeId);
    }
    return list;
}

export function addFloorComment(mesId, commentObj) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return null;
    const msg = ctx.chat[idx];
    if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
    if (!Array.isArray(msg.extra[COMMENT_EXTRA_KEY])) msg.extra[COMMENT_EXTRA_KEY] = [];

    const record = {
        ...commentObj,
        swipeId: commentObj.swipeId !== undefined && commentObj.swipeId !== null
            ? Number(commentObj.swipeId)
            : Number(msg.swipe_id ?? 0),
        replies: Array.isArray(commentObj.replies) ? commentObj.replies : [],
    };
    msg.extra[COMMENT_EXTRA_KEY].push(record);
    persistChatSafe();
    return record;
}

export function replaceFloorComment(mesId, commentId, newCommentObj) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return false;
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    if (!Array.isArray(list)) return false;
    const pos = list.findIndex(item => item && item.id === commentId);
    if (pos === -1) return false;
    const prev = list[pos];
    list[pos] = {
        ...newCommentObj,
        id: commentId,
        swipeId: prev.swipeId !== undefined ? prev.swipeId : Number(ctx.chat[idx].swipe_id ?? 0),
        replies: Array.isArray(newCommentObj.replies) ? newCommentObj.replies : [],
    };
    persistChatSafe();
    return true;
}

export function deleteFloorComment(mesId, commentId) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return false;
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    if (!Array.isArray(list)) return false;
    const next = list.filter(item => item && item.id !== commentId);
    if (next.length === list.length) return false;
    ctx.chat[idx].extra[COMMENT_EXTRA_KEY] = next;
    persistChatSafe();
    return true;
}

export function addCommentReply(mesId, commentId, { role = 'user', text = '', personaName = '', emotion = 'normal' } = {}) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return null;
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    if (!Array.isArray(list)) return null;
    const target = list.find(item => item && item.id === commentId);
    if (!target) return null;
    if (!Array.isArray(target.replies)) target.replies = [];

    const replyRecord = {
        id: makeReplyId(),
        role: role === 'assistant' ? 'assistant' : 'user',
        text: stripUnsupportedGlitchMarks(String(text || '').trim()),
        personaName: String(personaName || ''),
        emotion,
        ts: Date.now(),
    };
    if (!replyRecord.text) return null;
    target.replies.push(replyRecord);
    persistChatSafe();
    return replyRecord;
}

export function deleteCommentReply(mesId, commentId, replyId) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return false;
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    if (!Array.isArray(list)) return false;
    const target = list.find(item => item && item.id === commentId);
    if (!target || !Array.isArray(target.replies)) return false;
    const next = target.replies.filter(r => r && r.id !== replyId);
    if (next.length === target.replies.length) return false;
    target.replies = next;
    persistChatSafe();
    return true;
}

/**
 * Find top-level story content blocks inside .mes_text.
 */
export function findBodyBlocks(mesTextEl) {
    if (!mesTextEl) return [];
    const skipSelector = [
        'style',
        'script',
        'details',
        'template',
        '.sg-r1m-box',
        '.custom-sg-r01',
        '.sg-r01',
        '.lilith-chat-ui-wrapper',
        '.sigea-world-comment-card',
        '.sigea-embedded-dashboard-container',
        '.sw-summon-bar',
    ].join(', ');

    const candidates = Array.from(mesTextEl.querySelectorAll('p, blockquote, li')).filter(node => {
        if (node.closest(skipSelector)) return false;
        if (node.tagName === 'P' && node.parentElement && node.parentElement.closest('blockquote, li')) return false;
        return true;
    });

    const nonEmpty = candidates.filter(node => (node.textContent || '').trim().length > 0);
    return nonEmpty.length > 0 ? nonEmpty : candidates;
}

function findBlockByAnchorText(blocks, rawAnchor) {
    const needle = normForAnchor(rawAnchor);
    if (needle.length < 3 || !Array.isArray(blocks) || blocks.length === 0) return null;

    const normBlocks = blocks.map(el => ({ el, norm: normForAnchor(el.textContent || '') }));

    const direct = normBlocks.find(b => b.norm && b.norm.includes(needle));
    if (direct) return direct.el;

    if (needle.length > 10) {
        const head10 = needle.slice(0, 10);
        const tail10 = needle.slice(-10);
        const headHit = normBlocks.find(b => b.norm && b.norm.includes(head10));
        if (headHit) return headHit.el;
        const tailHit = normBlocks.find(b => b.norm && b.norm.includes(tail10));
        if (tailHit) return tailHit.el;
    }

    if (needle.length >= 4) {
        const grams = new Set();
        for (let i = 0; i <= needle.length - 3; i++) {
            grams.add(needle.slice(i, i + 3));
        }
        if (grams.size > 0) {
            let bestEl = null;
            let bestScore = 0;
            for (const b of normBlocks) {
                if (!b.norm || b.norm.length < 3) continue;
                let hits = 0;
                for (const g of grams) {
                    if (b.norm.includes(g)) hits += 1;
                }
                const score = hits / grams.size;
                if (score >= 0.55 && score > bestScore) {
                    bestScore = score;
                    bestEl = b.el;
                }
            }
            if (bestEl) return bestEl;
        }
    }

    return null;
}

function ascendToBlock(node, stopRoot) {
    let cur = node;
    while (
        cur &&
        cur !== stopRoot &&
        cur.parentElement &&
        cur.parentElement !== stopRoot &&
        INLINE_TAGS.has(cur.tagName)
    ) {
        cur = cur.parentElement;
    }
    return cur;
}

function insertAfterBlockGroup(blockEl, card) {
    let cursor = blockEl;
    while (
        cursor.nextElementSibling &&
        (cursor.nextElementSibling.classList.contains('lilith-chat-ui-wrapper') ||
         cursor.nextElementSibling.classList.contains('sigea-world-comment-card'))
    ) {
        cursor = cursor.nextElementSibling;
    }
    cursor.insertAdjacentElement('afterend', card);
}

/**
 * Build a lightweight inline "+ Summon Extra Commenter" picker bar.
 */
function buildInlineSummonBar(mesId, onPick, onClose) {
    const bar = document.createElement('div');
    bar.className = 'sw-summon-bar notranslate';
    bar.setAttribute('translate', 'no');

    const favs = getFavoritePersonas();
    const recents = getRecentPersonas(8).filter(r => !favs.some(f => f.id === r.id));

    const renderChips = (list) => list.map(p => {
        const av = getPersonaAvatarUrl(p, 'normal');
        return `<button type="button" class="sw-summon-chip" data-pid="${escapeHtml(p.id)}" title="${escapeHtml(p.name)}">
            <img src="${escapeHtml(av)}" alt="" /><span>${escapeHtml(p.name.slice(0, 6))}</span>
        </button>`;
    }).join('');

    bar.innerHTML = `
        <div class="sw-summon-head">
            <span>➕ 点将插嘴（附带本楼已有吐槽）</span>
            <input type="text" class="sw-summon-search" placeholder="筛选角色名…" />
            <button type="button" class="sw-summon-close" title="收起">✕</button>
        </div>
        <div class="sw-summon-chips">
            ${favs.length > 0 ? `<span class="sw-summon-sec">★ 常用</span>${renderChips(favs)}` : ''}
            ${recents.length > 0 ? `<span class="sw-summon-sec">最近</span>${renderChips(recents)}` : ''}
            ${favs.length === 0 && recents.length === 0 ? renderChips(getAllPersonas().slice(0, 10)) : ''}
        </div>
    `;

    const chipsBox = bar.querySelector('.sw-summon-chips');
    const searchInput = bar.querySelector('.sw-summon-search');

    const bindChipClicks = () => {
        chipsBox?.querySelectorAll('.sw-summon-chip').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const pid = btn.dataset.pid;
                bar.remove();
                if (typeof onClose === 'function') onClose();
                if (pid && typeof onPick === 'function') onPick(mesId, pid);
            });
            const img = btn.querySelector('img');
            img?.addEventListener('error', () => {
                const fb = resolveAssetUrl(FALLBACK_AVATAR);
                if (img.src !== fb) img.src = fb;
            });
        });
    };

    bindChipClicks();

    searchInput?.addEventListener('input', () => {
        const q = searchInput.value.trim().toLowerCase();
        if (!q) {
            chipsBox.innerHTML = `
                ${favs.length > 0 ? `<span class="sw-summon-sec">★ 常用</span>${renderChips(favs)}` : ''}
                ${recents.length > 0 ? `<span class="sw-summon-sec">最近</span>${renderChips(recents)}` : ''}
                ${favs.length === 0 && recents.length === 0 ? renderChips(getAllPersonas().slice(0, 10)) : ''}`;
        } else {
            const hits = getAllPersonas().filter(p =>
                `${p.name} ${p.title || ''} ${(p.triggerKeys || []).join(' ')}`.toLowerCase().includes(q)
            ).slice(0, 16);
            chipsBox.innerHTML = hits.length > 0
                ? renderChips(hits)
                : '<span class="sw-summon-empty">无匹配角色</span>';
        }
        bindChipClicks();
    });

    bar.querySelector('.sw-summon-close')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        bar.remove();
        if (typeof onClose === 'function') onClose();
    });

    ['click', 'touchstart', 'mousedown'].forEach(evt => {
        bar.addEventListener(evt, (e) => e.stopPropagation());
    });

    return bar;
}

/**
 * Build the inner HTML of .lilith-chat-ui tailored to each of the 20 structurally distinct layouts (layout_01 ~ layout_20).
 */
function buildLayoutInnerHtml(layoutId, p) {
    const {
        avatarSrc,
        noAvatar,
        personaName,
        modeBadge,
        emotionText,
        squadTagHtml,
        statusLeft,
        actionsHtml,
        innerHtml,
        actionHtml,
        speechHtml,
        repliesHtml,
        replyBoxHtml,
        showInner,
        showAction,
    } = p;

    const avDiv = (extraCls = '') => noAvatar
        ? ''
        : `<div class="lilith-chat-avatar ${extraCls}" style="background-image: url('${escapeHtml(avatarSrc)}')"></div>`;

    const innerBlock = showInner ? `<div class="l-inner-thought">${innerHtml}</div>` : '';
    const actionBlock = showAction ? `<div class="l-action-text">${actionHtml}</div>` : '';

    // #01 顶栏微章全宽式 (recommended default: direct-child avatar in header bar so left/right mirrors cleanly)
    if (layoutId === 'layout_01') {
        return `
            <div class="l-status-bar">
                ${avDiv('l-av-inline')}
                <span class="l-status-left"><span class="l-status-text">${statusLeft}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #02 报刊首字环绕式 (float: left avatar embedded in speech block so lines wrap underneath)
    if (layoutId === 'layout_02') {
        return `
            <div class="l-status-bar">
                <span class="l-status-left">${statusLeft}</span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper l-float-wrap">${avDiv('l-av-float-left')}<div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #03 跨栏半叠徽章式 (avatar straddles header/body top-left seam, header shifts right, full-width body)
    if (layoutId === 'layout_03') {
        return `
            ${avDiv('l-av-straddle')}
            <div class="l-status-bar">
                <span class="l-status-left">${statusLeft}</span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #04 极简社交动态流 (X/Discord post style: left avatar + stacked 2-row author meta, full-width post body)
    if (layoutId === 'layout_04') {
        return `
            <div class="l-social-head">
                ${avDiv('l-av-social')}
                <div class="l-social-meta">
                    <div class="l-social-row1">
                        <span class="l-social-name">${squadTagHtml}${escapeHtml(personaName)}</span>
                        <span class="l-cc-actions">${actionsHtml}</span>
                    </div>
                    <div class="l-social-row2">${escapeHtml(modeBadge || '旁注')} · ${escapeHtml(emotionText)}</div>
                </div>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #05 右上挂坠印章式 (avatar anchored as top-right seal medallion, left stepped header/inner/action, full-width speech)
    if (layoutId === 'layout_05') {
        return `
            ${avDiv('l-av-seal-right')}
            <div class="l-status-bar">
                <span class="l-status-left">${statusLeft}</span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #06 右侧环绕批注式 (float: right avatar inside speech area, left-aligned full-width text wraps beneath)
    if (layoutId === 'layout_06') {
        return `
            <div class="l-status-bar">
                <span class="l-status-left">${statusLeft}</span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper l-float-wrap">${avDiv('l-av-float-right')}<div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #07 胶囊名牌内联式 (mini avatar + name fused into glowing inline pill right at start of line 1)
    if (layoutId === 'layout_07') {
        const pill = `<span class="l-inline-name-pill">${avDiv('l-av-micro')}<span>${escapeHtml(personaName)}</span></span>`;
        return `
            <div class="l-status-bar l-bar-minimal">
                <span class="l-status-left">${squadTagHtml}<span class="l-mode-tag">${escapeHtml(modeBadge || '旁注')} · ${escapeHtml(emotionText)}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${pill}${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #08 极窄左轨竖标式 (slim left rail with small avatar + vertical emotion plaque; right column borderless stack)
    if (layoutId === 'layout_08') {
        return `
            <div class="l-rail-grid">
                <div class="l-left-rail">
                    ${avDiv('l-av-rail')}
                    <div class="l-rail-vert-tag">${escapeHtml(emotionText)}</div>
                </div>
                <div class="l-rail-main">
                    <div class="l-status-bar">
                        <span class="l-status-left">${squadTagHtml}${escapeHtml(personaName)}${modeBadge ? `<span class="l-mode-tag">· ${escapeHtml(modeBadge)}</span>` : ''}</span>
                        <span class="l-cc-actions">${actionsHtml}</span>
                    </div>
                    ${innerBlock}
                    ${actionBlock}
                    <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
                </div>
            </div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #09 Galgame 斜切铭牌框 (top-left chamfered trapezoid nameplate + side avatar protruding over ADV box)
    if (layoutId === 'layout_09') {
        return `
            <div class="l-adv-top-row">
                <div class="l-adv-nameplate">
                    ${avDiv('l-av-adv')}
                    <span>${squadTagHtml}${escapeHtml(personaName)}</span>
                    <span class="l-adv-emo">${escapeHtml(emotionText)}</span>
                </div>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            <div class="l-adv-body">
                ${innerBlock}
                ${actionBlock}
                <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            </div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #10 轻小说插页眉批式 (frameless double vertical left rule; merged italic epigraph; mini seal avatar inline)
    if (layoutId === 'layout_10') {
        const epigraphParts = [];
        if (showInner) epigraphParts.push(`<span class="l-ln-inner">${innerHtml}</span>`);
        if (showAction) epigraphParts.push(`<span class="l-ln-act">${actionHtml}</span>`);
        return `
            <div class="l-status-bar">
                <span class="l-status-left">${statusLeft}</span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${epigraphParts.length ? `<div class="l-ln-epigraph">${epigraphParts.join(' <span class="l-ln-sep">/</span> ')}</div>` : ''}
            <div class="l-speech-wrapper"><div class="l-speech-text">${avDiv('l-av-stamp')}${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #11 舞台剧本台词本 (2-col screenplay cue sheet: left avatar+cue name, right stage direction strip + dialogue)
    if (layoutId === 'layout_11') {
        const stageParts = [];
        if (showInner) stageParts.push(innerHtml);
        if (showAction) stageParts.push(actionHtml);
        return `
            <div class="l-script-grid">
                <div class="l-script-cue">
                    ${avDiv('l-av-script')}
                    <div class="l-script-name">${escapeHtml(personaName)}</div>
                    <div class="l-script-emo">${escapeHtml(emotionText)}</div>
                </div>
                <div class="l-script-body">
                    <div class="l-status-bar">
                        <span class="l-status-left">${squadTagHtml}<span class="l-mode-tag">${escapeHtml(modeBadge || '舞台旁注')}</span></span>
                        <span class="l-cc-actions">${actionsHtml}</span>
                    </div>
                    ${stageParts.length ? `<div class="l-stage-dir">[舞台指示] ${stageParts.join(' · ')}</div>` : ''}
                    <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
                </div>
            </div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #12 漫画斜分双格框 (upper diagonal-hatched subtext panel + lower comic speech balloon with tail pointing at avatar)
    if (layoutId === 'layout_12') {
        return `
            <div class="l-manga-top">
                <div class="l-status-bar">
                    <span class="l-status-left">${statusLeft}</span>
                    <span class="l-cc-actions">${actionsHtml}</span>
                </div>
                ${innerBlock}
                ${actionBlock}
            </div>
            <div class="l-manga-bottom">
                ${avDiv('l-av-manga')}
                <div class="l-manga-balloon"><div class="l-speech-text">${speechHtml}</div></div>
            </div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #13 IM 群聊外置头像式 (transparent outer flex row: external avatar on left, rounded chat bubble on right)
    if (layoutId === 'layout_13') {
        return `
            <div class="l-im-row">
                ${avDiv('l-av-im')}
                <div class="l-im-bubble">
                    <div class="l-status-bar">
                        <span class="l-status-left">${statusLeft}</span>
                        <span class="l-cc-actions">${actionsHtml}</span>
                    </div>
                    ${(showInner || showAction) ? `<div class="l-im-sub">${innerBlock}${actionBlock}</div>` : ''}
                    <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
                    ${repliesHtml}${replyBoxHtml}
                </div>
            </div>`;
    }

    // #14 副音轨扁平弹幕舱 (streamlined high-density capsule pod with left rim avatar)
    if (layoutId === 'layout_14') {
        return `
            <div class="l-pod-row">
                ${avDiv('l-av-pod')}
                <div class="l-pod-main">
                    <div class="l-status-bar">
                        <span class="l-status-left">${statusLeft}</span>
                        <span class="l-cc-actions">${actionsHtml}</span>
                    </div>
                    ${innerBlock}
                    ${actionBlock}
                    <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
                </div>
            </div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #15 审稿折角便利贴 (top tape + folded dog-ear corner + direct-child square-rounded avatar in header)
    if (layoutId === 'layout_15') {
        return `
            <div class="l-status-bar">
                ${avDiv('l-av-note')}
                <span class="l-status-left"><span class="l-status-text">${statusLeft}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #16 表里双色温对照卡 (cool dark inner zone [里] vs warm luminous outer zone [表])
    if (layoutId === 'layout_16') {
        return `
            <div class="l-status-bar">
                <span class="l-status-left">${statusLeft}</span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${(showInner || showAction) ? `
                <div class="l-contrast-inner-zone">
                    <span class="l-zone-pill is-cool">里 · 潜台词</span>
                    ${innerBlock}
                    ${actionBlock}
                </div>` : ''}
            <div class="l-contrast-outer-zone">
                <div class="l-zone-head"><span class="l-zone-pill is-warm">表 · 出口台词</span></div>
                <div class="l-speech-wrapper">${avDiv('l-av-warm')}<div class="l-speech-text">${speechHtml}</div></div>
            </div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #17 西吉亚炼金水镜框 (alchemical scrying mirror with direct-child concentric water-ripple avatar halo)
    if (layoutId === 'layout_17') {
        return `
            <div class="l-mirror-head">
                ${avDiv('l-av-mirror')}
                <span class="l-status-left"><span class="l-status-text">${statusLeft}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #18 赛博终端遥测日志 (chamfered corners, micro-grid, direct-child square avatar, aligned monospace [OS]/[ACT]/[MSG])
    if (layoutId === 'layout_18') {
        return `
            <div class="l-status-bar">
                ${avDiv('l-av-cyber')}
                <span class="l-status-left"><span class="l-status-text">${statusLeft}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${showInner ? `<div class="l-inner-thought"><span class="l-cyber-tag">[OS]</span><span class="l-cyber-val">${innerHtml}</span></div>` : ''}
            ${showAction ? `<div class="l-action-text"><span class="l-cyber-tag">[ACT]</span><span class="l-cyber-val">${actionHtml}</span></div>` : ''}
            <div class="l-speech-wrapper"><div class="l-speech-text"><span class="l-cyber-tag">[MSG]</span><span class="l-cyber-val">${speechHtml}</span></div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #19 西幻羊皮卷金线框 (gilded vellum double gold rules + 4-corner star ornaments + direct-child diamond-crowned avatar)
    if (layoutId === 'layout_19') {
        return `
            <span class="l-vellum-corner tl">✦</span><span class="l-vellum-corner tr">✦</span>
            <span class="l-vellum-corner bl">✦</span><span class="l-vellum-corner br">✦</span>
            <div class="l-status-bar">
                ${avDiv('l-av-vellum')}
                <span class="l-status-left"><span class="l-status-text">${statusLeft}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}`;
    }

    // #20 羽化立绘水印毛玻璃 (frosted glass card with feathered portrait watermark + direct-child mini clear header avatar)
    return `
        ${noAvatar ? '' : `<div class="l-watermark-bg" style="background-image: url('${escapeHtml(avatarSrc)}')"></div>`}
        <div class="l-glass-content">
            <div class="l-status-bar">
                ${avDiv('l-av-inline')}
                <span class="l-status-left"><span class="l-status-text">${statusLeft}</span></span>
                <span class="l-cc-actions">${actionsHtml}</span>
            </div>
            ${innerBlock}
            ${actionBlock}
            <div class="l-speech-wrapper"><div class="l-speech-text">${speechHtml}</div></div>
            ${repliesHtml}${replyBoxHtml}
        </div>`;
}

/**
 * Build the HTML element for a single sidecar comment card (v2.1.0: 20 layouts, configurable avatar size 0~84px,
 * inline 💭： / *action* formatting, parsed reply threads, + summon, zero TTS).
 */
export function buildCommentCardElement(comment, mesId, callbacks = {}, renderOptions = {}) {
    const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);
    const persona = renderOptions.personaOverride || getPersonaById(comment.personaId);
    const display = healCommentForDisplay(comment, persona);
    const avatarSrc = display.avatar || getPersonaAvatarUrl(persona, display.emotion || 'normal');
    const syncedColor = persona ? getSyncedBubbleColor(persona) : null;
    const accent = syncedColor || display.color || persona?.color || '#d4a853';
    const emotionMeta = EMOTION_META[display.emotion] || EMOTION_META.normal;
    const emotionText = display.emotionLabel || emotionMeta.label;
    const isLegacy = Boolean(display.isLegacy);
    const styleMode = renderOptions.bubbleStyleMode || userState.bubbleStyleMode || 'subtext';

    const rawLayout = renderOptions.layoutId || userState.bubbleLayout || 'layout_01';
    const layoutId = BUBBLE_LAYOUT_IDS.has(rawLayout) ? rawLayout : 'layout_01';
    const layoutCssClass = `sw-${layoutId.replace('_', '-')}`; // sw-layout-01 ~ sw-layout-20

    const avatarSide = normalizeBubbleAvatarSide(renderOptions.avatarSide ?? userState.bubbleAvatarSide, 'auto');
    const sideCssClass = avatarSide === 'left'
        ? ' sw-av-side-left'
        : (avatarSide === 'right' ? ' sw-av-side-right' : '');

    const hasOptAv = renderOptions.avatarSize !== undefined && renderOptions.avatarSize !== null && renderOptions.avatarSize !== '';
    const baseAvSize = hasOptAv
        ? normalizeBubbleAvatarSize(renderOptions.avatarSize, 36)
        : normalizeBubbleAvatarSize(userState.bubbleAvatarSize, 36);
    const noAvatar = baseAvSize === 0;
    const autoScaleEnabled = renderOptions.avatarAutoScale !== undefined
        ? Boolean(renderOptions.avatarAutoScale)
        : Boolean(userState.bubbleAvatarAutoScale);

    const totalLen = ['status', 'inner', 'action', 'speech'].reduce((n, k) => n + String(display[k] || '').length, 0);
    const scaleFactor = autoScaleEnabled
        ? Math.max(1, Math.min(1.25, 1 + Math.max(0, totalLen - 60) / 560))
        : 1;
    const effectiveAvPx = noAvatar ? 0 : Math.max(16, Math.min(96, Math.round(baseAvSize * scaleFactor)));

    const card = document.createElement('div');
    card.setAttribute('translate', 'no');
    card.className = `lilith-chat-ui-wrapper notranslate sigea-world-comment-card${isLegacy ? ' is-legacy' : ''}`;
    card.dataset.commentId = display.id || '';
    card.dataset.mesId = String(mesId ?? '');
    card.dataset.layout = layoutId;
    card.dataset.avatarSide = avatarSide;

    const isLilith = persona?.source === 'lilith';
    const personaClass = isLilith ? `p-${persona.lilithKey || persona.id}` : 'p-sigea';
    const accentVars = isLilith ? '' : `--l-ui-border:${accent}; --l-ui-shadow:${accent}80;`;

    const squadTagHtml = display.squadTotal > 1
        ? `<span class="l-squad-tag">${display.squadIndex === 1 ? '围观 #1' : `接话 #${display.squadIndex}`}</span>`
        : '';

    const showStatusBar = styleMode === 'lilith_full' && display.status;
    const cleanInner = cleanInnerThoughtText(display.inner);
    const cleanAction = cleanActionText(display.action);
    const showInner = styleMode !== 'pure' && Boolean(cleanInner);
    const showAction = styleMode !== 'pure' && Boolean(cleanAction);

    const statusLeft = showStatusBar
        ? `${squadTagHtml}🩸 ${escapeHtml(display.status)}`
        : `${squadTagHtml}${escapeHtml(display.personaName || '伴生角色')}${display.modeBadge ? `<span class="l-mode-tag">· ${escapeHtml(display.modeBadge)}</span>` : ''}<span class="l-mode-tag">· ${escapeHtml(emotionText)}</span>`;

    const actionsHtml = isLegacy || renderOptions.hideActions
        ? ''
        : `
            <button type="button" class="l-cc-btn l-cc-reply" title="原地回嘴 / 追评">💬</button>
            <button type="button" class="l-cc-btn l-cc-summon" title="点将插嘴">＋</button>
            <button type="button" class="l-cc-btn l-cc-refresh" title="重刷本条">↻</button>
            <button type="button" class="l-cc-btn l-cc-delete" title="删除本条">✕</button>`;

    const userName = renderOptions.userName || getSTContext()?.name1 || '你';
    const repliesHtml = display.replies.length > 0
        ? `<div class="l-cc-replies">${display.replies.map(r => {
            const isUser = r.role === 'user';
            const who = isUser ? userName : (r.personaName || display.personaName || '伴生角色');
            return `<div class="l-cc-reply-item ${isUser ? 'is-user' : 'is-assistant'}" data-reply-id="${escapeHtml(r.id || '')}">
                <span class="l-cc-reply-who">${escapeHtml(who)}：</span>
                <span class="l-cc-reply-body">${formatReplyBodyHtml(r.text || '', isUser)}</span>
                ${renderOptions.hideActions ? '' : '<button type="button" class="l-cc-reply-del" title="删除追评">✕</button>'}
            </div>`;
        }).join('')}</div>`
        : '';

    const replyBoxHtml = renderOptions.hideActions
        ? ''
        : `<div class="l-cc-reply-box" style="display:none;">
                <textarea rows="1" class="l-cc-reply-input" placeholder="直接回怼 ${escapeHtml(display.personaName || '她')}..."></textarea>
                <button type="button" class="l-cc-reply-send">发送</button>
                <button type="button" class="l-cc-reply-quote" title="引用此条转入私聊">↗ 转私聊</button>
            </div>`;

    const innerHtml = showInner
        ? `<span class="l-inner-prefix">💭：</span><span class="l-inner-body">${formatInlineRichText(cleanInner)}</span>`
        : '';
    const actionHtml = showAction
        ? `<span class="l-action-body">${formatInlineRichText(cleanAction)}</span>`
        : '';
    const speechHtml = formatInlineRichText(display.speech || '');

    const uiBody = buildLayoutInnerHtml(layoutId, {
        avatarSrc,
        noAvatar,
        personaName: display.personaName || '伴生角色',
        modeBadge: display.modeBadge || '',
        emotionText,
        squadTagHtml,
        statusLeft,
        actionsHtml,
        innerHtml,
        actionHtml,
        speechHtml,
        repliesHtml,
        replyBoxHtml,
        showInner,
        showAction,
    });

    card.innerHTML = `
        <div class="lilith-chat-ui ${personaClass} ${layoutCssClass}${sideCssClass}${noAvatar ? ' sw-no-avatar' : ''}" style="--l-scale:${scaleFactor.toFixed(2)}; --sw-av-size:${effectiveAvPx}px; ${accentVars}">
            ${uiBody}
        </div>
    `;

    const avatarEl = card.querySelector('.lilith-chat-avatar');
    if (avatarEl && typeof Image !== 'undefined' && !String(avatarSrc).startsWith('data:')) {
        const probe = new Image();
        probe.onerror = () => { avatarEl.style.backgroundImage = `url('${fallbackUrl}')`; };
        probe.src = avatarSrc;
    }

    if (renderOptions.previewOnly) {
        return card;
    }

    // Reply box toggle & non-destructive async submission (keeps typed text if reply fails/blocked)
    const replyBtn = card.querySelector('.l-cc-reply');
    const replyBox = card.querySelector('.l-cc-reply-box');
    const replyInput = card.querySelector('.l-cc-reply-input');
    const replySend = card.querySelector('.l-cc-reply-send');
    const replyQuote = card.querySelector('.l-cc-reply-quote');

    const autoResizeReplyInput = () => {
        if (!replyInput) return;
        replyInput.style.height = 'auto';
        const nextH = Math.max(32, Math.min(116, replyInput.scrollHeight || 32));
        replyInput.style.height = `${nextH}px`;
    };
    replyInput?.addEventListener('input', autoResizeReplyInput);

    if (replyBtn && replyBox) {
        replyBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const isOpen = replyBox.style.display !== 'none';
            replyBox.style.display = isOpen ? 'none' : 'flex';
            if (!isOpen) {
                autoResizeReplyInput();
                replyInput?.focus();
            }
        });
    }

    const submitInlineReply = async () => {
        const val = (replyInput?.value || '').trim();
        if (!val || replySend?.disabled) return;
        const uiEl = card.querySelector('.lilith-chat-ui');
        if (replySend) replySend.disabled = true;
        uiEl?.classList.add('is-loading');
        try {
            const res = typeof callbacks.onReply === 'function'
                ? await callbacks.onReply(mesId, display.id, val)
                : null;
            if (res) {
                replyInput.value = '';
                replyInput.style.height = '32px';
                replyBox.style.display = 'none';
            } else {
                uiEl?.classList.remove('is-loading');
                replyInput?.focus();
            }
        } catch {
            uiEl?.classList.remove('is-loading');
            replyInput?.focus();
        } finally {
            if (replySend) replySend.disabled = false;
        }
    };

    replySend?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        submitInlineReply();
    });
    replyInput?.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            submitInlineReply();
        }
    });
    replyQuote?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof callbacks.onQuoteToChat === 'function') {
            callbacks.onQuoteToChat(mesId, display);
        }
    });

    // Delete individual in-thread reply
    card.querySelectorAll('.l-cc-reply-del').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const itemEl = btn.closest('.l-cc-reply-item');
            const rid = itemEl?.dataset.replyId;
            if (rid && deleteCommentReply(mesId, display.id, rid)) {
                itemEl.remove();
            }
        });
    });

    // Inline + Summon picker right below this card
    const summonBtn = card.querySelector('.l-cc-summon');
    if (summonBtn && !isLegacy) {
        summonBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const existing = card.querySelector(':scope > .sw-summon-bar');
            if (existing) {
                existing.remove();
                return;
            }
            document.querySelectorAll('.sw-summon-bar').forEach(n => n.remove());
            const bar = buildInlineSummonBar(mesId, (mid, pid) => {
                if (typeof callbacks.onSummon === 'function') {
                    callbacks.onSummon(mid, pid);
                }
            });
            card.appendChild(bar);
        });
    }

    const refreshBtn = card.querySelector('.l-cc-refresh');
    if (refreshBtn && !isLegacy && typeof callbacks.onRefresh === 'function') {
        refreshBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            card.querySelector('.lilith-chat-ui')?.classList.add('is-loading');
            callbacks.onRefresh(mesId, display.id, display.personaId);
        });
    }

    const deleteBtn = card.querySelector('.l-cc-delete');
    if (deleteBtn && !isLegacy) {
        deleteBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (deleteFloorComment(mesId, display.id)) {
                card.remove();
            }
        });
    }

    return card;
}

function insertCardIntoMesText(mesTextEl, card, comment) {
    const mode = userState.commentMode || 'anchor';
    const blocks = findBodyBlocks(mesTextEl);

    if (mode === 'top' || comment?.pIndex === 'top') {
        if (blocks.length > 0) {
            blocks[0].insertAdjacentElement('beforebegin', card);
        } else {
            const firstChild = mesTextEl.firstElementChild;
            if (
                firstChild &&
                (firstChild.classList.contains('lilith-chat-ui-wrapper') ||
                 firstChild.classList.contains('sigea-world-comment-card'))
            ) {
                insertAfterBlockGroup(firstChild, card);
            } else {
                mesTextEl.prepend(card);
            }
        }
        return;
    }

    if (mode !== 'bottom') {
        let targetBlock = null;
        if (comment?.anchorText) {
            targetBlock = findBlockByAnchorText(blocks, comment.anchorText);
        }
        if (!targetBlock && comment?.anchorSnippet) {
            targetBlock = findBlockByAnchorText(blocks, comment.anchorSnippet);
        }
        if (!targetBlock && typeof comment?.pIndex === 'number' && blocks.length > 0) {
            const clamped = Math.min(Math.max(0, comment.pIndex), blocks.length - 1);
            targetBlock = blocks[clamped];
        }

        if (targetBlock) {
            insertAfterBlockGroup(ascendToBlock(targetBlock, mesTextEl), card);
            return;
        }
    }

    if (blocks.length > 0) {
        insertAfterBlockGroup(ascendToBlock(blocks[blocks.length - 1], mesTextEl), card);
        return;
    }

    const bottomAnchor = mesTextEl.querySelector(':scope > template.sgb1-done-mark, :scope > .sigea-embedded-dashboard-container');
    if (bottomAnchor) {
        bottomAnchor.insertAdjacentElement('beforebegin', card);
    } else {
        mesTextEl.appendChild(card);
    }
}

function convertLegacyLilithInDom(mesTextEl, mesId) {
    if (!mesTextEl) return;
    const rawHtml = mesTextEl.innerHTML;
    if (!rawHtml || !rawHtml.includes('[莉莉丝]')) return;

    const parsedItems = [];
    const replacedHtml = rawHtml.replace(/\[莉莉丝\]([\s\S]*?)\[\/莉莉丝\]/g, (_, bodyHtml) => {
        const tmp = document.createElement('div');
        tmp.innerHTML = bodyHtml;
        const plain = (tmp.textContent || '').trim();
        const lilithPersona = getPersonaById('toxic');
        const parsed = parseCommentOutput(plain, lilithPersona, { modeBadge: '历史存档' });
        parsed.isLegacy = true;
        const idx = parsedItems.length;
        parsedItems.push(parsed);
        return `<span class="sigea-legacy-slot" data-slot-idx="${idx}"></span>`;
    });

    if (parsedItems.length === 0) return;
    mesTextEl.innerHTML = replacedHtml;

    mesTextEl.querySelectorAll('.sigea-legacy-slot').forEach(slot => {
        const idx = parseInt(slot.dataset.slotIdx, 10);
        const item = parsedItems[idx];
        if (!item) return;
        const card = buildCommentCardElement(item, mesId, {});
        slot.replaceWith(card);
    });
}

export const CommentRenderer = {
    buildCard: buildCommentCardElement,
    callbacks: {
        onTriggerFloor: null,
        onRefreshComment: null,
        onReplyComment: null,
        onQuoteToChat: null,
        onSummonPersona: null,
    },

    configure({ onTriggerFloor, onRefreshComment, onReplyComment, onQuoteToChat, onSummonPersona } = {}) {
        if (onTriggerFloor) this.callbacks.onTriggerFloor = onTriggerFloor;
        if (onRefreshComment) this.callbacks.onRefreshComment = onRefreshComment;
        if (onReplyComment) this.callbacks.onReplyComment = onReplyComment;
        if (onQuoteToChat) this.callbacks.onQuoteToChat = onQuoteToChat;
        if (onSummonPersona) this.callbacks.onSummonPersona = onSummonPersona;
    },

    /**
     * Inject compact quick-comment (💬) and + summon (➕) buttons into .extraMesButtons (idempotent).
     */
    ensureFloorTriggerButton(mesEl) {
        if (!mesEl || mesEl.getAttribute('is_system') === 'true') return;
        const mesId = parseInt(mesEl.getAttribute('mesid'), 10);
        if (Number.isNaN(mesId)) return;

        const bar = mesEl.querySelector('.extraMesButtons');
        if (!bar) return;

        if (!bar.querySelector('.sigea-floor-summon-btn')) {
            const sBtn = document.createElement('div');
            sBtn.className = 'mes_button fa-solid fa-user-plus interactable sigea-floor-summon-btn';
            sBtn.setAttribute('title', 'Sigea world: 点将插嘴');
            sBtn.setAttribute('role', 'button');
            sBtn.setAttribute('tabindex', '0');
            sBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const currentId = parseInt(mesEl.getAttribute('mesid'), 10);
                if (Number.isNaN(currentId)) return;
                const mesTextEl = mesEl.querySelector('.mes_text');
                if (!mesTextEl) return;
                const existing = mesTextEl.querySelector(':scope > .sw-summon-bar');
                if (existing) {
                    existing.remove();
                    return;
                }
                document.querySelectorAll('.sw-summon-bar').forEach(n => n.remove());
                const picker = buildInlineSummonBar(currentId, (mid, pid) => {
                    if (typeof this.callbacks.onSummonPersona === 'function') {
                        this.callbacks.onSummonPersona(mid, pid);
                    }
                });
                mesTextEl.appendChild(picker);
            });
            bar.prepend(sBtn);
        }

        if (!bar.querySelector('.sigea-floor-trigger-btn')) {
            const btn = document.createElement('div');
            btn.className = 'mes_button fa-solid fa-comment-dots interactable sigea-floor-trigger-btn';
            btn.setAttribute('title', 'Sigea world: 召唤伴生吐槽');
            btn.setAttribute('role', 'button');
            btn.setAttribute('tabindex', '0');
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const currentId = parseInt(mesEl.getAttribute('mesid'), 10);
                if (!Number.isNaN(currentId) && typeof this.callbacks.onTriggerFloor === 'function') {
                    this.callbacks.onTriggerFloor(currentId);
                }
            });
            bar.prepend(btn);
        }
    },

    /**
     * Render all sidecar comments matching current activeSwipeId for a single .mes element.
     */
    renderFloor(mesEl) {
        if (!mesEl) return;
        this.ensureFloorTriggerButton(mesEl);

        const mesId = parseInt(mesEl.getAttribute('mesid'), 10);
        if (Number.isNaN(mesId)) return;

        const mesTextEl = mesEl.querySelector('.mes_text');
        if (!mesTextEl) return;

        convertLegacyLilithInDom(mesTextEl, mesId);
        mesTextEl.querySelectorAll('.sigea-world-comment-card:not(.is-legacy)').forEach(n => n.remove());

        const activeSwipeId = getCurrentFloorSwipeId(mesId);
        const comments = getFloorComments(mesId, { swipeId: activeSwipeId });
        if (comments.length === 0) return;

        for (const comment of comments) {
            const card = buildCommentCardElement(comment, mesId, {
                onRefresh: (id, cid, pid) => this.callbacks.onRefreshComment?.(id, cid, pid),
                onReply: (id, cid, txt) => this.callbacks.onReplyComment?.(id, cid, txt),
                onQuoteToChat: (id, disp) => this.callbacks.onQuoteToChat?.(id, disp),
                onSummon: (id, pid) => this.callbacks.onSummonPersona?.(id, pid),
            });
            insertCardIntoMesText(mesTextEl, card, comment);
        }
    },

    renderFloorById(mesId) {
        if (typeof document === 'undefined') return;
        const mesEl = document.querySelector(`.mes[mesid="${mesId}"]`);
        if (mesEl) this.renderFloor(mesEl);
    },

    renderFloorComments(mesId) {
        this.renderFloorById(mesId);
    },

    renderAllFloors() {
        if (typeof document === 'undefined') return;
        document.querySelectorAll('#chat .mes').forEach(el => this.renderFloor(el));
    },

    setFloorLoading(mesId, loading) {
        if (typeof document === 'undefined') return;
        const btn = document.querySelector(`.mes[mesid="${mesId}"] .sigea-floor-trigger-btn`);
        if (btn) {
            btn.classList.toggle('is-busy', Boolean(loading));
        }
    },

    /**
     * Float lightweight non-blocking stat change badges near a comment card's avatar (1.4s fade-out).
     */
    showStatFloatOnFloor(mesId, commentId, deltaF = 0, deltaS = 0) {
        if (typeof document === 'undefined') return;
        if (!deltaF && !deltaS) return;
        const card = document.querySelector(`.sigea-world-comment-card[data-mes-id="${mesId}"][data-comment-id="${commentId}"]`);
        const host = card?.querySelector('.l-speech-wrapper') || card;
        if (!host) return;

        const parts = [];
        if (deltaF) parts.push(`<span style="color:#ff4d88">好感 ${deltaF > 0 ? '+' : ''}${deltaF}</span>`);
        if (deltaS) parts.push(`<span style="color:#00e5ff">理智 ${deltaS > 0 ? '+' : ''}${deltaS}</span>`);

        const badge = document.createElement('div');
        badge.className = 'sw-stat-float';
        badge.innerHTML = parts.join(' ');
        host.style.position = 'relative';
        host.appendChild(badge);
        setTimeout(() => badge.remove(), 1450);
    },

    /**
     * Clear comments on a specific floor (optionally current swipe only).
     */
    clearFloorComments(mesId, { currentSwipeOnly = false } = {}) {
        const ctx = getSTContext();
        const idx = parseInt(mesId, 10);
        if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return 0;
        const msg = ctx.chat[idx];
        const list = msg?.extra?.[COMMENT_EXTRA_KEY];
        if (!Array.isArray(list) || list.length === 0) {
            this.renderFloorById(idx);
            return 0;
        }

        let removed = 0;
        if (currentSwipeOnly) {
            const activeSwipe = Number(msg.swipe_id ?? 0) || 0;
            const kept = list.filter(c => {
                const cSwipe = c?.swipeId === undefined || c?.swipeId === null ? 0 : Number(c.swipeId);
                return cSwipe !== activeSwipe;
            });
            removed = list.length - kept.length;
            msg.extra[COMMENT_EXTRA_KEY] = kept;
        } else {
            removed = list.length;
            msg.extra[COMMENT_EXTRA_KEY] = [];
        }

        persistChatSafe();
        this.renderFloorById(idx);
        return removed;
    },

    /**
     * Clear all sidecar comments across every floor in the active chat.
     */
    clearAllChatComments() {
        const ctx = getSTContext();
        let totalRemoved = 0;
        if (ctx && Array.isArray(ctx.chat)) {
            for (const msg of ctx.chat) {
                const list = msg?.extra?.[COMMENT_EXTRA_KEY];
                if (Array.isArray(list) && list.length > 0) {
                    totalRemoved += list.length;
                    msg.extra[COMMENT_EXTRA_KEY] = [];
                }
            }
            if (totalRemoved > 0) {
                persistChatSafe();
            }
        }
        if (typeof document !== 'undefined') {
            document.querySelectorAll('#chat .sigea-world-comment-card:not(.is-legacy)').forEach(n => n.remove());
        }
        return totalRemoved;
    },
};
