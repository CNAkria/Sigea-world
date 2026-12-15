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
import { stripReasoningTags } from './jailbreak.js';
import { AudioSys } from './audio.js';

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
 * High-resilience parser for companion floor comment output.
 * Safely handles structured tags, bare text, <thought> blocks, and legacy [莉莉丝]...[/莉莉丝] wrappers.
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

    // Strip any accidental [Anchor]... trailer
    text = text.replace(/\[Anchor\][\s\S]*$/i, '').trim();

    // Extract [P:n] or [P:end]
    let pIndex = 'end';
    const pMatch = text.match(/\[P\s*:\s*(\d+|end)\s*\]/i);
    if (pMatch) {
        pIndex = pMatch[1].toLowerCase() === 'end' ? 'end' : parseInt(pMatch[1], 10);
        text = text.replace(/\[P\s*:\s*(?:\d+|end)\s*\]/gi, '').trim();
    }

    // Extract [E:emotion]
    let emotion = 'normal';
    const eMatch = text.match(/\[E\s*:\s*([a-zA-Z]+)\s*\]/i);
    if (eMatch) {
        const candidate = eMatch[1].toLowerCase();
        if (EMOTION_LIST.includes(candidate)) emotion = candidate;
        text = text.replace(/\[E\s*:\s*[a-zA-Z]+\s*\]/gi, '').trim();
    }

    // Extract [F:±n] and [S:±n]
    let deltaF = 0;
    let deltaS = 0;
    const fMatch = text.match(/\[F\s*:\s*([+-]?\d+)\s*\]/i);
    if (fMatch) {
        deltaF = parseInt(fMatch[1], 10) || 0;
        text = text.replace(/\[F\s*:\s*[+-]?\d+\s*\]/gi, '').trim();
    }
    const sMatch = text.match(/\[S\s*:\s*([+-]?\d+)\s*\]/i);
    if (sMatch) {
        deltaS = parseInt(sMatch[1], 10) || 0;
        text = text.replace(/\[S\s*:\s*[+-]?\d+\s*\]/gi, '').trim();
    }

    // Extract optional status line [🩸 Status: ...]
    let status = '';
    const statusMatch = text.match(/\[\s*(?:🩸\s*)?Status\s*[:：]\s*([^\]]+)\]/i);
    if (statusMatch) {
        status = statusMatch[1].trim();
        text = text.replace(statusMatch[0], '').trim();
    }

    // Extract optional inner thought: (💭 Inner: ...), (内心：...), or leading parenthetical (even single-line before *action*)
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

    // Extract optional *action* segment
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

    // Remaining clean speech
    let speech = text.replace(/```[\s\S]*?```/g, s => s.replace(/```[a-z]*\n?|```/g, '')).trim();
    if (!speech && (inner || action)) {
        speech = inner || action;
        if (speech === inner) inner = '';
        else action = '';
    }

    // Clean any stray protocol tokens
    speech = speech.replace(/\[(?:P|E|F|S)\s*:[^\]]*\]/gi, '').trim();

    const activePersona = persona || getPersonaById(userState.activePersona);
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
        pIndex: userState.commentMode === 'bottom' ? 'end' : pIndex,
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
 * Find top-level story content blocks inside .mes_text (skipping styles, scripts, details, choices, and plugin cards).
 */
function findBodyBlocks(mesTextEl) {
    if (!mesTextEl) return [];
    const skipSelector = 'style, script, details, .sg-r1m-box, .sg-r01, .sigea-world-comment-card, .sigea-embedded-dashboard-container';
    const candidates = Array.from(mesTextEl.querySelectorAll('p, blockquote, li'));
    return candidates.filter(node => {
        if (node.closest(skipSelector)) return false;
        // Skip nested <p> inside <blockquote> or <li> so block numbering stays predictable
        if (node.tagName === 'P' && node.parentElement && node.parentElement.closest('blockquote, li')) return false;
        const txt = (node.textContent || '').trim();
        return txt.length > 0;
    });
}

/**
 * Build the HTML element for a single sidecar comment card.
 */
function buildCommentCardElement(comment, mesId, callbacks = {}) {
    const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);
    const persona = getPersonaById(comment.personaId);
    const avatarSrc = comment.avatar || getPersonaAvatarUrl(persona, comment.emotion || 'normal');
    const accent = comment.color || persona?.color || '#d4a853';
    const emotionMeta = EMOTION_META[comment.emotion] || EMOTION_META.normal;
    const isLegacy = Boolean(comment.isLegacy);

    const card = document.createElement('div');
    card.setAttribute('translate', 'no');
    card.className = `notranslate sigea-world-comment-card${isLegacy ? ' is-legacy' : ''}`;
    card.dataset.commentId = comment.id || '';
    card.dataset.mesId = String(mesId ?? '');
    card.style.setProperty('--sw-card-accent', accent);

    const innerHtml = comment.inner
        ? `<div class="sw-cc-inner">${escapeHtml(comment.inner)}</div>`
        : '';
    const statusHtml = comment.status
        ? `<div class="sw-cc-status">${escapeHtml(comment.status)}</div>`
        : '';
    const actionHtml = comment.action
        ? `<div class="sw-cc-action">*${escapeHtml(comment.action)}*</div>`
        : '';

    const actionsHtml = isLegacy
        ? `<button type="button" class="sw-cc-btn sw-cc-speak" title="朗读" aria-label="朗读"><i class="fa-solid fa-volume-high"></i></button>`
        : `
            <button type="button" class="sw-cc-btn sw-cc-refresh" title="重刷本条吐槽" aria-label="重刷"><i class="fa-solid fa-rotate-right"></i></button>
            <button type="button" class="sw-cc-btn sw-cc-speak" title="朗读本条" aria-label="朗读"><i class="fa-solid fa-volume-high"></i></button>
            <button type="button" class="sw-cc-btn sw-cc-delete" title="删除本条" aria-label="删除"><i class="fa-solid fa-xmark"></i></button>
          `;

    card.innerHTML = `
        <div class="sw-cc-avatar-wrap">
            <img class="sw-cc-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(comment.personaName || '')}" loading="lazy" />
        </div>
        <div class="sw-cc-body">
            <div class="sw-cc-header">
                <div class="sw-cc-meta">
                    <span class="sw-cc-name">${escapeHtml(comment.personaName || '伴生角色')}</span>
                    ${comment.modeBadge ? `<span class="sw-cc-mode">${escapeHtml(comment.modeBadge)}</span>` : ''}
                    <span class="sw-cc-emotion" style="--sw-emo-color:${escapeHtml(emotionMeta.color)}">${escapeHtml(emotionMeta.label)}</span>
                </div>
                <div class="sw-cc-actions">${actionsHtml}</div>
            </div>
            ${innerHtml}
            ${statusHtml}
            ${actionHtml}
            <div class="sw-cc-speech">${escapeHtml(comment.speech || '').replace(/\n/g, '<br>')}</div>
        </div>
    `;

    const img = card.querySelector('.sw-cc-avatar');
    if (img) {
        img.addEventListener('error', () => {
            if (img.src !== fallbackUrl) img.src = fallbackUrl;
        });
    }

    const speakBtn = card.querySelector('.sw-cc-speak');
    if (speakBtn) {
        speakBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            AudioSys.speak(comment.speech || comment.inner || '', comment.personaId, true);
        });
    }

    const refreshBtn = card.querySelector('.sw-cc-refresh');
    if (refreshBtn && typeof callbacks.onRefresh === 'function') {
        refreshBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            card.classList.add('is-loading');
            callbacks.onRefresh(mesId, comment.id, comment.personaId);
        });
    }

    const deleteBtn = card.querySelector('.sw-cc-delete');
    if (deleteBtn) {
        deleteBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (deleteFloorComment(mesId, comment.id)) {
                card.remove();
            }
        });
    }

    return card;
}

/**
 * Insert a comment card safely into .mes_text without corrupting story DOM.
 */
function insertCardIntoMesText(mesTextEl, card, pIndex) {
    const blocks = findBodyBlocks(mesTextEl);
    if (typeof pIndex === 'number' && pIndex >= 0 && pIndex < blocks.length) {
        const anchor = blocks[pIndex];
        anchor.insertAdjacentElement('afterend', card);
        return;
    }

    // Insert before bottom choice / widget container if present
    const footerWidget = mesTextEl.querySelector(':scope > .sg-r1m-box, :scope > .sg-r01, :scope > .sigea-embedded-dashboard-container');
    if (footerWidget) {
        footerWidget.insertAdjacentElement('beforebegin', card);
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

        // 3. Render all sidecar comments from chat[mesId].extra.sigea_world_comments
        const comments = getFloorComments(mesId);
        if (comments.length === 0) return;

        // Group same pIndex insertions in chronological order by iterating forward
        // Note: when multiple cards anchor to the same pIndex, inserting right after the previous card keeps chronological order!
        const lastInsertedByAnchor = new Map();

        for (const comment of comments) {
            const card = buildCommentCardElement(comment, mesId, {
                onRefresh: (id, cid, pid) => {
                    if (typeof this.callbacks.onRefreshComment === 'function') {
                        this.callbacks.onRefreshComment(id, cid, pid);
                    }
                },
            });

            const anchorKey = typeof comment.pIndex === 'number' ? `p:${comment.pIndex}` : 'end';
            const prevSibling = lastInsertedByAnchor.get(anchorKey);

            if (prevSibling && prevSibling.parentNode) {
                prevSibling.insertAdjacentElement('afterend', card);
            } else {
                insertCardIntoMesText(mesTextEl, card, comment.pIndex);
            }
            lastInsertedByAnchor.set(anchorKey, card);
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
