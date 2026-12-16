// modules/comment_renderer.js — Sidecar multi-bubble renderer (zero msg.mes mutation) & legacy [莉莉丝] compat

import {
    COMMENT_EXTRA_KEY,
    EMOTION_LIST,
    EMOTION_META,
    FALLBACK_AVATAR,
    resolveAssetUrl,
} from './config.js';
import { getSTContext, userState } from './storage.js';
import { getPersonaById, getPersonaAvatarUrl } from './persona.js';
import { stripReasoningTags, substituteMacros } from './jailbreak.js';
import { AudioSys } from './audio.js';

const INLINE_TAGS = new Set([
    'SPAN', 'Q', 'B', 'I', 'STRONG', 'EM', 'A', 'CODE', 'U', 'MARK', 'SMALL', 'SUP', 'SUB', 'FONT',
]);

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function makeCommentId() {
    return `swc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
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
        .replace(/[\[【]\s*(?:P|E|F|S|Anchor|锚点)\s*[:：][^\]】]*[\]】]/gi, '')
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
    // Heal leading parenthetical broken across lines by chunk join, e.g. "(真让人\n头疼)"
    out = out.replace(/^(\s*[（(][^)）]{1,120})\n([^)）]{1,120}[)）])/, '$1$2');
    // Heal short *action* broken across lines by chunk join, e.g. "*轻轻叹了\n口气*"
    out = out.replace(/(^|\n)(\s*\*[^*]{1,90})\n([^*]{1,90}\*)/, '$1$2$3');
    return out;
}

function extractOptionalInnerAndAction(inputText) {
    let text = repairSplitDelimiters(inputText).trim();
    let inner = '';
    const explicitInner = text.match(/[（(]\s*(?:💭\s*)?(?:Inner|内心|潜台词|OS)\s*[:：]\s*([^)）\n]+)[)）]/i);
    if (explicitInner) {
        inner = explicitInner[1].trim();
        text = text.replace(explicitInner[0], '').trim();
    } else {
        const leadingParen = text.match(/^\s*[（(]([^)）\n]{2,120})[)）]\s*/);
        if (leadingParen) {
            const remainder = text.slice(leadingParen[0].length).trim();
            if (remainder) {
                inner = leadingParen[1].trim();
                text = remainder;
            }
        }
    }

    text = repairSplitDelimiters(text).trim();
    let action = '';
    const actionMatch = text.match(/(?:^|\n)\s*\*([^*\n]{2,100})\*\s*(?:\n|$)/);
    if (actionMatch) {
        const remainder = text.replace(actionMatch[0], '\n').trim();
        if (remainder) {
            action = actionMatch[1].trim();
            text = remainder;
        }
    } else {
        const inlineAction = text.match(/^\s*\*([^*\n]{2,90})\*\s*/);
        if (inlineAction) {
            const remainder = text.slice(inlineAction[0].length).trim();
            if (remainder) {
                action = inlineAction[1].trim();
                text = remainder;
            }
        }
    }

    return { inner, action, text };
}

/**
 * High-resilience parser for companion floor comment output.
 * Handles single-breath colloquial floor comments with [Anchor], multiline chunk-split tags,
 * <thought> blocks, {{user}} macros, optional (inner)/*action* for panel chat, and legacy [莉莉丝] blocks.
 */
export function parseCommentOutput(rawText, persona, options = {}) {
    const cleaned0 = stripReasoningTags(String(rawText || ''));
    let text = cleaned0.trim();

    // Unwrap legacy [莉莉丝]...[/莉莉丝] or lone [莉莉丝] prefix if emitted
    const legacyMatch = text.match(/\[莉莉丝\]([\s\S]*?)(?:\[\/莉莉丝\]|$)/);
    if (legacyMatch && legacyMatch[1].trim()) {
        text = legacyMatch[1].trim();
    }
    text = text.replace(/\[\/?莉莉丝\]/g, '').trim();

    // 1. Extract and completely strip [Anchor] (both inline [Anchor: ...] and trailing [Anchor] ...)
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
            // Preserve any protocol tags emitted on lines after [Anchor] so stats/emotion are not dropped
            const tailLines = tailRaw.replace(/\r\n/g, '\n').split('\n').slice(1).join('\n');
            const trailingTags = tailLines.match(/[\[【]\s*(?:P|E|F|S)\s*[:：][^\]】]*[\]】]/gi) || [];
            text = `${text.slice(0, trailingAnchorMatch.index).trim()} ${trailingTags.join(' ')}`.trim();
        }
    }

    // 2. Extract [P:n] or [P:end] (allowing arbitrary whitespace/newlines inside brackets)
    let pIndex = 'end';
    const pRe = /[\[【]\s*P\s*[:：]\s*(\d+|end)\s*[\]】]/gi;
    const pMatch = pRe.exec(text);
    if (pMatch) {
        pIndex = pMatch[1].toLowerCase() === 'end' ? 'end' : parseInt(pMatch[1], 10);
        text = text.replace(pRe, '').trim();
    }

    // 3. Extract [E:emotion] (allowing whitespace/newlines & full-width brackets)
    let emotion = 'normal';
    const eRe = /[\[【]\s*E\s*[:：]\s*([a-zA-Z_]+)\s*[\]】]/gi;
    const eMatch = eRe.exec(text);
    if (eMatch) {
        const candidate = eMatch[1].toLowerCase();
        if (EMOTION_LIST.includes(candidate)) emotion = candidate;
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

    // 6. Optional (inner) / *action* extraction (preserved for panel_chat & legacy compat)
    const extracted = extractOptionalInnerAndAction(text);
    let { inner, action } = extracted;
    text = extracted.text;

    // 7. Remaining clean speech + global protocol token sweep
    let speech = text.replace(/```[\s\S]*?```/g, s => s.replace(/```[a-z]*\n?|```/g, '')).trim();
    if (!speech && (inner || action)) {
        speech = inner || action;
        if (speech === inner) inner = '';
        else action = '';
    }

    const sweepTokens = (s) => String(s || '')
        .replace(/[\[【]\s*(?:P|E|F|S|Anchor|锚点)\s*[:：][^\]】]*[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[\]】]/gi, '')
        .trim();

    speech = sweepTokens(speech);
    inner = sweepTokens(inner);
    action = sweepTokens(action);
    status = sweepTokens(status);

    const activePersona = persona || getPersonaById(userState.activePersona);
    const uName = options.userName || getSTContext()?.name1 || '你';
    const cName = activePersona?.name || '';

    // 8. Substitute {{user}} / {{char}} macros
    speech = substituteMacros(speech, uName, cName);
    inner = substituteMacros(inner, uName, cName);
    action = substituteMacros(action, uName, cName);
    status = substituteMacros(status, uName, cName);

    // 9. Dual anchor snippet when paragraphs[] + numeric pIndex are available
    let anchorSnippet = '';
    if (Array.isArray(options.paragraphs) && typeof pIndex === 'number' && pIndex >= 0 && pIndex < options.paragraphs.length) {
        anchorSnippet = String(options.paragraphs[pIndex] || '').trim().slice(0, 28);
    }

    const avatarUrl = getPersonaAvatarUrl(activePersona, emotion);

    return {
        id: options.id || makeCommentId(),
        personaId: activePersona.id,
        personaName: activePersona.name,
        personaTitle: activePersona.title || '',
        avatar: avatarUrl,
        color: activePersona.color || '#d4a853',
        emotion,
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
        ts: Date.now(),
    };
}

/**
 * Lossless render-time self-healing for previously persisted v1.0.0 bubbles
 * (strips leaked chunk-split tags like "[\nE:angry]", substitutes {{user}},
 * splits leading (inner)/*action* if unparsed, and repairs chunk-broken linebreaks).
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

    // Recover emotion from leaked v1.0.0 tag such as "[\nE:angry]"
    if (!emotion || emotion === 'normal') {
        const leakedE = speech.match(/[\[【]\s*E\s*[:：]\s*([a-zA-Z_]+)\s*[\]】]/i);
        if (leakedE && EMOTION_LIST.includes(leakedE[1].toLowerCase())) {
            emotion = leakedE[1].toLowerCase();
        }
    }

    // Strip leaked protocol tags and trailing [Anchor]
    speech = speech
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[:：]\s*[^\]】\n]+[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[:：]?\s*[\]】][\s\S]*$/i, '')
        .replace(/[\[【]\s*(?:P|E|F|S)\s*[:：][^\]】]*[\]】]/gi, '')
        .replace(/[\[【]\s*(?:Anchor|锚点)\s*[\]】]/gi, '')
        .trim();

    // Substitute {{user}} / {{char}} macros
    status = substituteMacros(status, uName, cName);
    inner = substituteMacros(inner, uName, cName);
    action = substituteMacros(action, uName, cName);
    speech = substituteMacros(speech, uName, cName);

    // If inner & action are empty but speech begins with (inner) / *action*, split them cleanly
    if (!inner && !action && speech) {
        const split = extractOptionalInnerAndAction(speech);
        if (split.inner || split.action) {
            inner = split.inner;
            action = split.action;
            speech = split.text || speech;
        }
    }

    // Merge chunk-broken single linebreaks
    if (inner) inner = repairChunkBrokenLinebreaks(inner);
    if (action) action = repairChunkBrokenLinebreaks(action);
    if (speech) speech = repairChunkBrokenLinebreaks(speech);

    const avatar = (activePersona?.source === 'lilith' && emotion !== comment?.emotion)
        ? getPersonaAvatarUrl(activePersona, emotion)
        : (comment?.avatar || getPersonaAvatarUrl(activePersona, emotion));

    return {
        ...comment,
        emotion,
        avatar,
        status,
        inner,
        action,
        speech: speech || '……',
    };
}

/**
 * Parse all legacy [莉莉丝]...[/莉莉丝] blocks inside a raw HTML/text string (global multi-match).
 */
export function extractLegacyLilithBlocks(text) {
    if (!text || typeof text !== 'string') return [];
    const results = [];
    const re = /\[莉莉丝\]([\s\S]*?)\[\/莉莉丝\]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const body = m[1].trim();
        if (body) {
            results.push({
                raw: m[0],
                index: m.index,
                body,
            });
        }
    }
    return results;
}

function persistChatSafe() {
    const ctx = getSTContext();
    if (!ctx) return;
    try {
        if (typeof ctx.saveChatDebounced === 'function') {
            ctx.saveChatDebounced();
        } else if (typeof ctx.saveChat === 'function') {
            ctx.saveChat();
        } else if (typeof globalThis !== 'undefined' && typeof globalThis.SillyTavern?.saveChat === 'function') {
            globalThis.SillyTavern.saveChat();
        }
    } catch (err) {
        console.warn('[Sigea world] saveChat failed:', err);
    }
}

export function getFloorComments(mesId) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return [];
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    return Array.isArray(list) ? list : [];
}

export function addFloorComment(mesId, commentObj) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return null;
    const msg = ctx.chat[idx];
    if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
    if (!Array.isArray(msg.extra[COMMENT_EXTRA_KEY])) msg.extra[COMMENT_EXTRA_KEY] = [];
    msg.extra[COMMENT_EXTRA_KEY].push(commentObj);
    persistChatSafe();
    return commentObj;
}

export function replaceFloorComment(mesId, commentId, newCommentObj) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return false;
    const list = ctx.chat[idx]?.extra?.[COMMENT_EXTRA_KEY];
    if (!Array.isArray(list)) return false;
    const pos = list.findIndex(item => item && item.id === commentId);
    if (pos === -1) return false;
    list[pos] = { ...newCommentObj, id: commentId };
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

/**
 * Find top-level story content blocks inside .mes_text (skipping Kunlun top banners, styles,
 * scripts, details, templates, plugin cards, dashboards, and empty image-only paragraphs).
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
    ].join(', ');

    const candidates = Array.from(mesTextEl.querySelectorAll('p, blockquote, li')).filter(node => {
        if (node.closest(skipSelector)) return false;
        // Skip nested <p> inside <blockquote> or <li> so block numbering stays predictable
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

    // 1. Direct substring match across inline <span>/<q> elements
    const direct = normBlocks.find(b => b.norm && b.norm.includes(needle));
    if (direct) return direct.el;

    // 2. Head-10 / tail-10 substring match for anchors > 10 chars
    if (needle.length > 10) {
        const head10 = needle.slice(0, 10);
        const tail10 = needle.slice(-10);
        const headHit = normBlocks.find(b => b.norm && b.norm.includes(head10));
        if (headHit) return headHit.el;
        const tailHit = normBlocks.find(b => b.norm && b.norm.includes(tail10));
        if (tailHit) return tailHit.el;
    }

    // 3. 3-gram overlap ratio (>= 0.55)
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
 * Build the HTML element for a single sidecar comment card (with lossless render-time self-healing).
 */
function buildCommentCardElement(comment, mesId, callbacks = {}) {
    const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);
    const persona = getPersonaById(comment.personaId);
    const display = healCommentForDisplay(comment, persona);
    const avatarSrc = display.avatar || getPersonaAvatarUrl(persona, display.emotion || 'normal');
    const accent = display.color || persona?.color || '#d4a853';
    const emotionMeta = EMOTION_META[display.emotion] || EMOTION_META.normal;
    const isLegacy = Boolean(display.isLegacy);

    const card = document.createElement('div');
    card.setAttribute('translate', 'no');
    card.className = `lilith-chat-ui-wrapper notranslate sigea-world-comment-card${isLegacy ? ' is-legacy' : ''}`;
    card.dataset.commentId = display.id || '';
    card.dataset.mesId = String(mesId ?? '');

    const isLilith = persona?.source === 'lilith';
    const personaClass = isLilith ? `p-${persona.lilithKey || persona.id}` : 'p-sigea';
    const totalLen = ['status', 'inner', 'action', 'speech'].reduce((n, k) => n + String(display[k] || '').length, 0);
    const avatarScale = Math.max(1, Math.min(1.6, 1 + (totalLen - 30) / 400));
    const accentVars = isLilith ? '' : `--l-ui-border:${accent}; --l-ui-shadow:${accent}80;`;

    const statusLeft = display.status
        ? `🩸 ${escapeHtml(display.status)}`
        : `${escapeHtml(display.personaName || '伴生角色')}${display.modeBadge ? `<span class="l-mode-tag">· ${escapeHtml(display.modeBadge)}</span>` : ''}<span class="l-mode-tag">· ${escapeHtml(emotionMeta.label)}</span>`;

    const actionsHtml = `
        <button type="button" class="l-cc-btn l-cc-refresh" title="重刷本条">↻</button>
        <button type="button" class="l-cc-btn l-cc-speak" title="朗读本条">🔊</button>
        <button type="button" class="l-cc-btn l-cc-delete" title="删除本条">✕</button>`;

    card.innerHTML = `
        <div class="lilith-chat-ui ${personaClass}" style="--l-scale:${avatarScale.toFixed(2)}; ${accentVars}">
            <div class="l-status-bar"><span class="l-status-left">${statusLeft}</span><span class="l-cc-actions">${actionsHtml}</span></div>
            ${display.inner ? `<div class="l-inner-thought">💭 ${escapeHtml(display.inner)}</div>` : ''}
            ${display.action ? `<div class="l-action-text">* ${escapeHtml(display.action)} *</div>` : ''}
            <div class="l-speech-wrapper">
                <div class="lilith-chat-avatar" style="background-image: url('${escapeHtml(avatarSrc)}')"></div>
                <div class="l-speech-text">${escapeHtml(display.speech || '')}</div>
            </div>
        </div>
    `;

    const avatarEl = card.querySelector('.lilith-chat-avatar');
    if (avatarEl && typeof Image !== 'undefined') {
        const probe = new Image();
        probe.onerror = () => { avatarEl.style.backgroundImage = `url('${fallbackUrl}')`; };
        probe.src = avatarSrc;
    }

    const speakBtn = card.querySelector('.l-cc-speak');
    if (speakBtn) {
        speakBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            AudioSys.speak(display.speech || display.inner || '', display.personaId, true);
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

/**
 * Insert a comment card safely into .mes_text using [Anchor] fuzzy DOM matching first,
 * then anchorSnippet, then numeric pIndex, then safe end-of-body placement.
 * NEVER treats top Kunlun Route banners (.sg-r1m-box / .custom-sg-r01 / .sg-r01) as footers.
 */
function insertCardIntoMesText(mesTextEl, card, comment) {
    const mode = userState.commentMode || 'random';
    const blocks = findBodyBlocks(mesTextEl);

    // Top mode: sit right above the first story paragraph (below top Route/time banners)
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

    // Default 'random' / 'anchor' mode: [Anchor] -> anchorSnippet -> numeric pIndex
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

    // Safe end placement ('bottom', 'end', or unmatched anchor): after last body block
    if (blocks.length > 0) {
        insertAfterBlockGroup(ascendToBlock(blocks[blocks.length - 1], mesTextEl), card);
        return;
    }

    // No story blocks at all: place before bottom marker/dashboard or append
    const bottomAnchor = mesTextEl.querySelector(':scope > template.sgb1-done-mark, :scope > .sigea-embedded-dashboard-container');
    if (bottomAnchor) {
        bottomAnchor.insertAdjacentElement('beforebegin', card);
    } else {
        mesTextEl.appendChild(card);
    }
}

/**
 * Backward-compatibility DOM converter for legacy [莉莉丝]...[/莉莉丝] blocks (global multi-match per floor).
 */
function convertLegacyLilithInDom(mesTextEl, mesId) {
    if (!mesTextEl) return;
    const rawHtml = mesTextEl.innerHTML;
    if (!rawHtml || !rawHtml.includes('[莉莉丝]')) return;

    // Replace all legacy [莉莉丝]...[/莉莉丝] occurrences with clean placeholders, then mount cards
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
    callbacks: {
        onTriggerFloor: null,
        onRefreshComment: null,
    },

    configure({ onTriggerFloor, onRefreshComment } = {}) {
        if (onTriggerFloor) this.callbacks.onTriggerFloor = onTriggerFloor;
        if (onRefreshComment) this.callbacks.onRefreshComment = onRefreshComment;
    },

    /**
     * Inject compact quick-comment button into .extraMesButtons (idempotent).
     */
    ensureFloorTriggerButton(mesEl) {
        if (!mesEl || mesEl.getAttribute('is_system') === 'true') return;
        const mesId = parseInt(mesEl.getAttribute('mesid'), 10);
        if (Number.isNaN(mesId)) return;

        const bar = mesEl.querySelector('.extraMesButtons');
        if (!bar) return;

        let btn = bar.querySelector('.sigea-floor-trigger-btn');
        if (!btn) {
            btn = document.createElement('div');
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
     * Render all sidecar comments + legacy [莉莉丝] blocks + floor trigger button for a single .mes element.
     */
    renderFloor(mesEl) {
        if (!mesEl) return;
        this.ensureFloorTriggerButton(mesEl);

        const mesId = parseInt(mesEl.getAttribute('mesid'), 10);
        if (Number.isNaN(mesId)) return;

        const mesTextEl = mesEl.querySelector('.mes_text');
        if (!mesTextEl) return;

        // 1. Convert legacy inline [莉莉丝]...[/莉莉丝] blocks if present
        convertLegacyLilithInDom(mesTextEl, mesId);

        // 2. Remove previously rendered sidecar cards (keep legacy ones intact)
        mesTextEl.querySelectorAll('.sigea-world-comment-card:not(.is-legacy)').forEach(n => n.remove());

        // 3. Render all sidecar comments from chat[mesId].extra.sigea_world_comments in chronological order
        const comments = getFloorComments(mesId);
        if (comments.length === 0) return;

        for (const comment of comments) {
            const card = buildCommentCardElement(comment, mesId, {
                onRefresh: (id, cid, pid) => {
                    if (typeof this.callbacks.onRefreshComment === 'function') {
                        this.callbacks.onRefreshComment(id, cid, pid);
                    }
                },
            });
            insertCardIntoMesText(mesTextEl, card, comment);
        }
    },

    renderFloorById(mesId) {
        if (typeof document === 'undefined') return;
        const mesEl = document.querySelector(`.mes[mesid="${mesId}"]`);
        if (mesEl) this.renderFloor(mesEl);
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
};
