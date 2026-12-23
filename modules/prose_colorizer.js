// modules/prose_colorizer.js — Hard Lock #2: Lossless DOM TextNode Range Colorizer, Safe Local Prepass & Legacy Archive Compatibility
// Invariant: NEVER mutates chat[mesId].mes; 100% idempotent unwrap/wrap with 0px layout shift.

import { getSTContext, userState } from './storage.js';
import { getCurrentFloorSwipeId } from './comment_renderer.js';
import {
    resolveRolePalette,
    getSafeLocalPrepassEntries,
    isProtagonistName,
    isChineseCompoundCollision,
} from './palette_registry.js';
import {
    stripProseForFastChannel,
    projectSpansBetweenTexts,
    computeProseHash,
    parseChoiceLines,
} from './tag_projector.js';
import { getFastChannelRecord } from './fast_channel.js';
import {
    detectLegacyPresetRendererActive,
    inspectLegacyPresetRenderer,
} from './legacy_guard.js';

export { detectLegacyPresetRendererActive, inspectLegacyPresetRenderer };

const SKIP_SELECTOR = [
    '.sg-time-card',
    '.sg-r1m',
    '.sg-r01',
    '.sigea-world-comment-card',
    '.sw-summon-bar',
    '.sigea-embedded-dashboard-container',
    '.acu-embedded-options-container',
    '.sw-void-core-dock',
    '.sw-colored-span',
    '.sw-thought-fold',
    '.sw-th-surface',
].join(', ');

const SKIP_TAG_NAMES = new Set([
    'STYLE', 'SCRIPT', 'CODE', 'PRE', 'SVG', 'TEXTAREA', 'BUTTON', 'INPUT', 'SELECT',
    'CHOICES', '行动选项', 'NOSCRIPT', 'IFRAME',
]);

const STANDARD_HTML_SET = new Set([
    'a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'button',
    'caption', 'cite', 'code', 'col', 'colgroup', 'data', 'dd', 'del', 'details', 'dfn', 'dialog',
    'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'font', 'footer', 'form', 'h1', 'h2', 'h3',
    'h4', 'h5', 'h6', 'header', 'hr', 'i', 'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'legend',
    'li', 'main', 'mark', 'nav', 'ol', 'option', 'p', 'picture', 'pre', 'q', 'rp', 'rt', 'ruby', 's',
    'samp', 'script', 'section', 'select', 'small', 'source', 'span', 'strong', 'style', 'sub',
    'summary', 'sup', 'svg', 'table', 'tbody', 'td', 'textarea', 'tfoot', 'th', 'thead', 'time', 'tr',
    'u', 'ul', 'var', 'video', 'wbr', 'content', 'hidden', 'choices', '行动选项', 'thinking', 'think',
    'thought', 'talk', 'sumup', 'pose',
]);

function shouldSkipElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (SKIP_TAG_NAMES.has(tag)) return true;
    if (typeof el.matches === 'function') {
        try {
            if (el.matches(SKIP_SELECTOR)) return true;
        } catch { /* ignore */ }
    } else if (el.classList) {
        for (const cls of ['sg-time-card', 'sg-r1m', 'sg-r01', 'sigea-world-comment-card', 'sw-summon-bar', 'sigea-embedded-dashboard-container', 'acu-embedded-options-container']) {
            if (el.classList.contains(cls)) return true;
        }
    }
    return false;
}

/**
 * Idempotently unwrap Luker streaming typewriter residue (`<span class="text_segment">单字</span>`)
 * inside `mesTextEl` after main-model streaming finishes, lifting children in-place and calling `normalize()`
 * so multi-char role names, dialogues & `.sw-thought-fold` thoughts remain single continuous DOM nodes.
 */
export function unwrapFinishedTextSegments(mesTextEl) {
    if (!mesTextEl || typeof mesTextEl.querySelectorAll !== 'function') return 0;
    const candidates = Array.from(mesTextEl.querySelectorAll('.text_segment'));
    if (candidates.length === 0) return 0;
    let count = 0;
    for (const el of candidates) {
        if (String(el.tagName || '').toUpperCase() !== 'SPAN') continue;
        const parent = el.parentNode;
        if (!parent) continue;
        // Skip anything nested inside protected cards/widgets
        let p = parent;
        let insideProtected = false;
        while (p && p !== mesTextEl) {
            if (shouldSkipElement(p)) { insideProtected = true; break; }
            p = p.parentNode;
        }
        if (insideProtected) continue;
        while (el.firstChild) {
            parent.insertBefore(el.firstChild, el);
        }
        parent.removeChild(el);
        count++;
    }
    if (count > 0 && typeof mesTextEl.normalize === 'function') {
        mesTextEl.normalize();
    }
    return count;
}

/**
 * Idempotently unwrap all `.sw-colored-span` & `.sw-thought-fold` nodes inside `root`,
 * stripping decorative `.sw-th-surface` badges first and restoring original clean TextNodes 100% losslessly.
 */
export function unwrapColoredSpans(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    const existing = Array.from(root.querySelectorAll('.sw-colored-span, .sw-thought-fold'));
    let count = 0;
    for (const span of existing) {
        const parent = span.parentNode;
        if (!parent) continue;
        // Strip decorative thought-fold surface labels so ZERO extra characters leak into restored textContent
        if (typeof span.querySelectorAll === 'function') {
            span.querySelectorAll('.sw-th-surface').forEach(s => s.remove());
        }
        const rawWrap = typeof span.querySelector === 'function' ? span.querySelector('.sw-th-raw') : null;
        if (rawWrap) {
            // Unwrap nested .sw-th-delim & .sw-th-txt in exact original order so *asterisks* & text restore 100% verbatim
            const rawKids = rawWrap.childNodes ? Array.from(rawWrap.childNodes) : [];
            for (const kid of rawKids) {
                if (kid.nodeType === 1 && (kid.classList?.contains('sw-th-delim') || kid.classList?.contains('sw-th-txt'))) {
                    while (kid.firstChild) {
                        parent.insertBefore(kid.firstChild, span);
                    }
                    kid.remove();
                } else {
                    parent.insertBefore(kid, span);
                }
            }
            rawWrap.remove();
        }
        while (span.firstChild) {
            parent.insertBefore(span.firstChild, span);
        }
        parent.removeChild(span);
        if (typeof parent.normalize === 'function') {
            parent.normalize();
        }
        count++;
    }
    // Safety sweep for any orphan surface labels
    root.querySelectorAll('.sw-th-surface').forEach(s => s.remove());
    if (count > 0 && typeof root.normalize === 'function') {
        root.normalize();
    }
    return count;
}

/**
 * Walk visible narrative TextNodes inside `.mes_text`, skipping protected cards/widgets/code blocks.
 * Returns `{ fullText, segments: [{ node, start, end }] }`.
 */
export function collectVisibleTextNodes(root) {
    const segments = [];
    let fullText = '';

    const walk = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
            const val = String(node.nodeValue ?? node.textContent ?? '');
            if (val.length > 0) {
                const start = fullText.length;
                fullText += val;
                segments.push({ node, start, end: fullText.length });
            }
            return;
        }
        if (node.nodeType === 1) {
            if (shouldSkipElement(node)) return;
            const children = node.childNodes ? Array.from(node.childNodes) : (node.children ? Array.from(node.children) : []);
            for (const child of children) {
                walk(child);
            }
        }
    };

    walk(root);
    return { fullText, segments };
}

function bindThoughtFoldInteraction(foldEl) {
    if (!foldEl || typeof foldEl.addEventListener !== 'function') return;
    let startX = 0;
    let startY = 0;
    let moved = false;

    const onDown = (e) => {
        const pt = e?.touches?.[0] || e;
        startX = Number(pt?.clientX ?? 0);
        startY = Number(pt?.clientY ?? 0);
        moved = false;
    };
    const onMove = (e) => {
        const pt = e?.touches?.[0] || e;
        const dx = Math.abs(Number(pt?.clientX ?? 0) - startX);
        const dy = Math.abs(Number(pt?.clientY ?? 0) - startY);
        if (dx > 10 || dy > 10) moved = true;
    };
    const toggleOpen = (e) => {
        if (moved) { moved = false; return; }
        try {
            const sel = typeof window !== 'undefined' && typeof window.getSelection === 'function'
                ? String(window.getSelection()?.toString?.() || '')
                : '';
            if (sel.trim().length > 0) return;
        } catch { /* ignore */ }
        e?.stopPropagation?.();
        const nextOpen = foldEl.getAttribute('data-open') === '1' ? '0' : '1';
        foldEl.setAttribute('data-open', nextOpen);
        foldEl.setAttribute('aria-expanded', nextOpen === '1' ? 'true' : 'false');
    };

    foldEl.addEventListener('pointerdown', onDown, { passive: true });
    foldEl.addEventListener('pointermove', onMove, { passive: true });
    foldEl.addEventListener('click', toggleOpen);
    foldEl.addEventListener('keydown', (e) => {
        if (e?.key === 'Enter' || e?.key === ' ') {
            e.preventDefault?.();
            toggleOpen(e);
        }
    });
}

function splitPairedThoughtDelimiters(text) {
    const str = String(text ?? '');
    const pairs = [
        /^(\s*[*＊]+)([\s\S]*?)([*＊]+\s*)$/,
        /^(\s*‘)([\s\S]*?)(’\s*)$/,
        /^(\s*')([\s\S]*?)('\s*)$/,
        /^(\s*“)([\s\S]*?)(”\s*)$/,
        /^(\s*")([\s\S]*?)("\s*)$/,
        /^(\s*（)([\s\S]*?)(）\s*)$/,
        /^(\s*\()([\s\S]*?)(\)\s*)$/,
    ];
    for (const re of pairs) {
        const m = str.match(re);
        if (m && m[2].trim().length > 0) {
            return { lead: m[1], inner: m[2], trail: m[3] };
        }
    }
    return { lead: '', inner: str, trail: '' };
}

function buildColoredSpanElement(doc, palette, kind, isPrepass = false, { thoughtFold = false, rawText = null } = {}) {
    const span = doc.createElement('span');
    const tierCls = `sw-tier-${String(palette.tier || 'T2').toLowerCase()}`;
    const modeCls = `sw-mode-${palette.renderMode || 'stroke'}`;
    const kindCls = `sw-kind-${kind || 'mention'}`;
    const useFold = Boolean(thoughtFold && kind === 'thought');
    span.className = `sw-colored-span ${tierCls} ${modeCls} ${kindCls}${isPrepass ? ' sw-prepass' : ''}${useFold ? ' sw-thought-fold' : ''}`;
    span.setAttribute('data-sw-role', palette.name);
    span.setAttribute('data-sw-kind', kind || 'mention');
    span.setAttribute('data-sw-tier', palette.tier || 'T2');
    span.style.setProperty('--sw-c1', palette.c1 || '#38BDF8');
    span.style.setProperty('--sw-c2', palette.c2 || palette.c1 || '#38BDF8');

    if (useFold) {
        span.setAttribute('data-open', '0');
        span.setAttribute('role', 'button');
        span.setAttribute('tabindex', '0');
        span.setAttribute('aria-expanded', 'false');
        span.setAttribute('title', `点击展开 / 收起 ${palette.name} 的表里心声`);

        // 1:1 original Sigea B1 borderless surface: <span class="sw-th-mask">🎭</span><span class="sw-th-nm">角色名</span>
        const surface = doc.createElement('span');
        surface.className = 'sw-th-surface';
        surface.setAttribute('aria-hidden', 'true');
        const mask = doc.createElement('span');
        mask.className = 'sw-th-mask';
        mask.setAttribute('aria-hidden', 'true');
        mask.appendChild(doc.createTextNode('🎭'));
        const nm = doc.createElement('span');
        nm.className = 'sw-th-nm';
        nm.appendChild(doc.createTextNode(palette.name));
        surface.appendChild(mask);
        surface.appendChild(nm);

        // Lossless raw wrapper: visually hides paired outer * / quotes while preserving 100% verbatim TextNodes for unwrap
        const rawWrap = doc.createElement('span');
        rawWrap.className = 'sw-th-raw';
        if (rawText !== null && rawText !== undefined) {
            const { lead, inner, trail } = splitPairedThoughtDelimiters(String(rawText));
            if (lead) {
                const dLead = doc.createElement('span');
                dLead.className = 'sw-th-delim';
                dLead.style.display = 'none';
                dLead.appendChild(doc.createTextNode(lead));
                rawWrap.appendChild(dLead);
            }
            const txtEl = doc.createElement('span');
            txtEl.className = 'sw-th-txt';
            txtEl.appendChild(doc.createTextNode(inner));
            rawWrap.appendChild(txtEl);
            if (trail) {
                const dTrail = doc.createElement('span');
                dTrail.className = 'sw-th-delim';
                dTrail.style.display = 'none';
                dTrail.appendChild(doc.createTextNode(trail));
                rawWrap.appendChild(dTrail);
            }
        }

        span.appendChild(surface);
        span.appendChild(rawWrap);
        bindThoughtFoldInteraction(span);
    } else if (rawText !== null && rawText !== undefined) {
        span.appendChild(doc.createTextNode(String(rawText)));
    }
    return span;
}

/**
 * Losslessly wrap sorted non-overlapping `[start, end)` spans across DOM TextNodes
 * using reverse-order splitting so earlier offsets remain 100% invariant.
 */
export function applySpansToTextNodes(root, segments, spans, { ctxUserName = null, isPrepass = false, enableThoughtFold = Boolean(userState.enableThoughtFold) } = {}) {
    if (!root || !Array.isArray(segments) || segments.length === 0 || !Array.isArray(spans) || spans.length === 0) {
        return { wrappedCount: 0, appearedRoles: [] };
    }
    const doc = root.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return { wrappedCount: 0, appearedRoles: [] };

    const appearedSet = new Set();
    const resolvedSpans = [];
    for (const sp of spans) {
        if (!sp || !sp.roleName) continue;
        const pal = resolveRolePalette(sp.roleName, { ctxUserName });
        if (!pal || pal.isProtagonist || pal.tier === 'T3') continue;
        if (sp.start >= 0 && sp.end > sp.start) {
            resolvedSpans.push({ ...sp, palette: pal });
            appearedSet.add(pal.name);
        }
    }
    if (resolvedSpans.length === 0) {
        return { wrappedCount: 0, appearedRoles: [] };
    }

    // Build per-TextNode slice instructions
    const nodeSlices = new Map(); // TextNode -> [{ localStart, localEnd, palette, kind }]
    for (const sp of resolvedSpans) {
        for (const seg of segments) {
            if (seg.end <= sp.start) continue;
            if (seg.start >= sp.end) break;
            const localStart = Math.max(0, sp.start - seg.start);
            const localEnd = Math.min(seg.end - seg.start, sp.end - seg.start);
            if (localEnd > localStart) {
                if (!nodeSlices.has(seg.node)) nodeSlices.set(seg.node, []);
                nodeSlices.get(seg.node).push({
                    localStart,
                    localEnd,
                    palette: sp.palette,
                    kind: sp.kind,
                });
            }
        }
    }

    let wrappedCount = 0;
    for (const [textNode, slices] of nodeSlices.entries()) {
        const parent = textNode.parentNode;
        if (!parent) continue;
        const raw = String(textNode.nodeValue ?? textNode.textContent ?? '');
        if (!raw) continue;

        slices.sort((a, b) => a.localStart - b.localStart);
        const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : null;
        const nodesToInsert = [];
        let cursor = 0;

        for (const sl of slices) {
            if (sl.localStart < cursor) continue;
            if (sl.localStart > cursor) {
                nodesToInsert.push(doc.createTextNode(raw.slice(cursor, sl.localStart)));
            }
            const chunk = raw.slice(sl.localStart, sl.localEnd);
            if (chunk) {
                const span = buildColoredSpanElement(doc, sl.palette, sl.kind, isPrepass, {
                    thoughtFold: enableThoughtFold && sl.kind === 'thought',
                    rawText: chunk,
                });
                nodesToInsert.push(span);
                wrappedCount++;
            }
            cursor = sl.localEnd;
        }
        if (cursor < raw.length) {
            nodesToInsert.push(doc.createTextNode(raw.slice(cursor)));
        }

        if (frag) {
            for (const n of nodesToInsert) frag.appendChild(n);
            parent.insertBefore(frag, textNode);
        } else {
            for (const n of nodesToInsert) parent.insertBefore(n, textNode);
        }
        parent.removeChild(textNode);
    }

    return {
        wrappedCount,
        appearedRoles: [...appearedSet],
    };
}

/**
 * Compute safe local prepass spans on `domText`:
 * STRICTLY skips all 19 single-char names, 7 common-word names, short ASCII (<4), and T3 protagonists!
 */
export function computeSafeLocalPrepassSpans(domText, { ctxUserName = null } = {}) {
    if (!domText || typeof domText !== 'string') return [];
    const entries = getSafeLocalPrepassEntries();
    if (entries.length === 0) return [];

    // Occupied character bitmap for longest-first non-overlapping matching
    const occupied = new Uint8Array(domText.length);
    const spans = [];
    const lowerText = domText.toLowerCase();

    for (const item of entries) {
        if (isProtagonistName(item.roleName, ctxUserName)) continue;
        const needle = item.text;
        const needleLower = needle.toLowerCase();
        const len = needle.length;
        let searchFrom = 0;

        while (searchFrom <= domText.length - len) {
            const idx = item.isAscii
                ? lowerText.indexOf(needleLower, searchFrom)
                : domText.indexOf(needle, searchFrom);
            if (idx === -1) break;

            // Word-boundary check for ASCII names
            if (item.isAscii) {
                const prev = idx > 0 ? domText[idx - 1] : '';
                const next = idx + len < domText.length ? domText[idx + len] : '';
                if ((prev && /[A-Za-z0-9_]/.test(prev)) || (next && /[A-Za-z0-9_]/.test(next))) {
                    searchFrom = idx + 1;
                    continue;
                }
            }

            // Cross-morpheme Chinese compound collision guard (e.g., "嘴巴里" -> "嘴 + 巴里")
            if (isChineseCompoundCollision(domText, needle, idx)) {
                searchFrom = idx + 1;
                continue;
            }

            let conflict = false;
            for (let k = idx; k < idx + len; k++) {
                if (occupied[k]) { conflict = true; break; }
            }
            if (conflict) {
                searchFrom = idx + 1;
                continue;
            }

            searchFrom = idx + len;
            for (let k = idx; k < idx + len; k++) occupied[k] = 1;
            spans.push({
                roleName: item.roleName,
                kind: 'mention',
                start: idx,
                end: idx + len,
            });
        }
    }

    spans.sort((a, b) => a.start - b.start);
    return spans;
}

/**
 * Legacy archived chat compatibility:
 * 1. Hide bare `<choices>` / `<行动选项>` DOM elements (never mutate msg.mes)
 * 2. Style legacy custom HTML tags `<角色名>` / `<角色名心声>` and `⟦SGB1:角色名⟧...⟦/SGB1:角色名⟧`
 */
export function upgradeLegacyArchivedDom(mesTextEl, { ctxUserName = null } = {}) {
    if (!mesTextEl) return { legacyRoles: [] };
    const doc = mesTextEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const legacyRoles = new Set();

    // 1. Hide bare <choices> / <行动选项> nodes
    try {
        mesTextEl.querySelectorAll?.('choices, 行动选项').forEach(el => {
            el.style.display = 'none';
        });
    } catch { /* ignore */ }

    // 2. Style legacy custom role elements (e.g., <蕾塞>, <奎茵心声>) already parsed into DOM by browser
    if (typeof mesTextEl.querySelectorAll === 'function') {
        const allEls = Array.from(mesTextEl.querySelectorAll('*'));
        for (const el of allEls) {
            const tag = String(el.tagName || '').toLowerCase();
            if (!tag || STANDARD_HTML_SET.has(tag)) continue;
            if (shouldSkipElement(el)) continue;
            const isThought = tag.endsWith('心声') && tag.length > 2;
            const roleName = isThought ? tag.slice(0, -2) : tag;
            const pal = resolveRolePalette(roleName, { ctxUserName });
            if (!pal || pal.isProtagonist || pal.tier === 'T3') continue;
            el.classList?.add('sw-colored-legacy', `sw-tier-${pal.tier.toLowerCase()}`, `sw-mode-${pal.renderMode}`, isThought ? 'sw-kind-thought' : 'sw-kind-dialogue');
            el.style?.setProperty('--sw-c1', pal.c1);
            el.style?.setProperty('--sw-c2', pal.c2);
            el.setAttribute?.('data-sw-role', pal.name);
            legacyRoles.add(pal.name);
        }
    }

    // 3. Hardened cross-node & unclosed ⟦SGB1:角色名⟧ / ⟦/SGB1:角色名⟧ sanitizer + colorizer
    // Strips ALL stray/unclosed/cross-node ⟦SGB1:...⟧ markers and colors valid paired spans without mutating msg.mes
    if (doc) {
        const { fullText, segments } = collectVisibleTextNodes(mesTextEl);
        if (fullText.includes('⟦SGB1:') || fullText.includes('⟦/SGB1:')) {
            const tokenRe = /⟦(\/?)SGB1:([^⟧\r\n]*?)⟧/g;
            const tokens = [];
            let tm;
            while ((tm = tokenRe.exec(fullText)) !== null) {
                tokens.push({
                    isClose: tm[1] === '/',
                    rawTag: String(tm[2] || '').trim(),
                    start: tm.index,
                    end: tm.index + tm[0].length,
                });
            }

            if (tokens.length > 0) {
                const stripRanges = []; // ranges whose text must be removed from DOM TextNodes
                const colorSpans = [];  // valid paired content ranges to wrap in colored spans
                const stack = [];

                for (const tk of tokens) {
                    // Always strip the marker token itself
                    stripRanges.push({ start: tk.start, end: tk.end });
                    if (!tk.isClose) {
                        stack.push(tk);
                    } else {
                        // Match closest open tag with same rawTag (or top of stack if tag omitted)
                        let matchIdx = -1;
                        for (let s = stack.length - 1; s >= 0; s--) {
                            if (!tk.rawTag || stack[s].rawTag === tk.rawTag) {
                                matchIdx = s;
                                break;
                            }
                        }
                        if (matchIdx !== -1) {
                            const openTk = stack[matchIdx];
                            stack.splice(matchIdx); // close matched + any unclosed inner markers
                            const innerStart = openTk.end;
                            const innerEnd = tk.start;
                            if (innerEnd > innerStart) {
                                const rawTag = openTk.rawTag;
                                if (/^(?:choices|行动选项)$/i.test(rawTag)) {
                                    // Hide legacy choices block content cleanly
                                    stripRanges.push({ start: innerStart, end: innerEnd });
                                } else {
                                    const isThought = rawTag.endsWith('心声') && rawTag.length > 2;
                                    const roleName = isThought ? rawTag.slice(0, -2) : rawTag;
                                    const pal = resolveRolePalette(roleName, { ctxUserName });
                                    if (pal && !pal.isProtagonist && pal.tier !== 'T3') {
                                        const innerText = fullText.slice(innerStart, innerEnd);
                                        const kind = isThought ? 'thought' : (/^[“"「『]/.test(innerText.trim()) ? 'dialogue' : 'mention');
                                        colorSpans.push({
                                            start: innerStart,
                                            end: innerEnd,
                                            palette: pal,
                                            kind,
                                        });
                                        legacyRoles.add(pal.name);
                                    }
                                }
                            }
                        }
                    }
                }

                // Also hide unclosed trailing choices block if any
                for (const unclosed of stack) {
                    if (/^(?:choices|行动选项)$/i.test(unclosed.rawTag) && unclosed.end < fullText.length) {
                        stripRanges.push({ start: unclosed.end, end: fullText.length });
                    }
                }

                // Build per-TextNode operations combining strip + color ranges
                stripRanges.sort((a, b) => a.start - b.start);
                const mergedStrip = [];
                for (const r of stripRanges) {
                    if (mergedStrip.length === 0 || r.start > mergedStrip[mergedStrip.length - 1].end) {
                        mergedStrip.push({ start: r.start, end: r.end });
                    } else {
                        mergedStrip[mergedStrip.length - 1].end = Math.max(mergedStrip[mergedStrip.length - 1].end, r.end);
                    }
                }

                const isStrippedAt = (pos) => {
                    for (const r of mergedStrip) {
                        if (pos < r.start) return false;
                        if (pos < r.end) return true;
                    }
                    return false;
                };

                const colorAt = (pos) => {
                    for (let i = colorSpans.length - 1; i >= 0; i--) {
                        const c = colorSpans[i];
                        if (pos >= c.start && pos < c.end) return c;
                    }
                    return null;
                };

                for (const seg of segments) {
                    const parent = seg.node.parentNode;
                    if (!parent) continue;
                    const raw = String(seg.node.nodeValue ?? seg.node.textContent ?? '');
                    if (!raw) continue;

                    // Quick check: does this TextNode intersect any strip or color range?
                    const intersectsStrip = mergedStrip.some(r => r.start < seg.end && r.end > seg.start);
                    const intersectsColor = colorSpans.some(c => c.start < seg.end && c.end > seg.start);
                    if (!intersectsStrip && !intersectsColor) continue;

                    // Build runs for this TextNode
                    const runs = [];
                    let i = 0;
                    while (i < raw.length) {
                        const abs = seg.start + i;
                        if (isStrippedAt(abs)) {
                            i++;
                            continue;
                        }
                        const col = colorAt(abs);
                        let j = i + 1;
                        while (j < raw.length) {
                            const absJ = seg.start + j;
                            if (isStrippedAt(absJ)) break;
                            if (colorAt(absJ) !== col) break;
                            j++;
                        }
                        runs.push({ text: raw.slice(i, j), col });
                        i = j;
                    }

                    const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : null;
                    const outNodes = [];
                    for (const run of runs) {
                        if (!run.text) continue;
                        if (run.col) {
                            const sp = buildColoredSpanElement(doc, run.col.palette, run.col.kind, false, {
                                thoughtFold: Boolean(userState.enableThoughtFold) && run.col.kind === 'thought',
                                rawText: run.text,
                            });
                            outNodes.push(sp);
                        } else {
                            outNodes.push(doc.createTextNode(run.text));
                        }
                    }

                    if (frag) {
                        for (const n of outNodes) frag.appendChild(n);
                        parent.insertBefore(frag, seg.node);
                    } else {
                        for (const n of outNodes) parent.insertBefore(n, seg.node);
                    }
                    parent.removeChild(seg.node);
                }
            }
        }
    }

    return { legacyRoles: [...legacyRoles] };
}

/**
 * Extract legacy `<choices>...</choices>` or `⟦SGB1:choices⟧...` from raw archived message text
 * as fallback when sidecar has no v4.0 choices yet.
 */
export function extractLegacyChoicesFromRaw(rawMes) {
    if (!rawMes || typeof rawMes !== 'string') return [];
    const m = rawMes.match(/(?<!`)(?:<|⟦SGB1:)(?:choices|行动选项)(?:>|⟧)([\s\S]*?)(?:(?:<\/|⟦\/SGB1:)(?:choices|行动选项)(?:>|⟧)|$)/i);
    if (!m || !m[1]) return [];
    return parseChoiceLines(m[1]);
}

// ==================== ProseColorizer Singleton ====================

export const ProseColorizer = {
    floorAppearedRoles: new Map(), // mesId -> string[]

    getLatestFloorAppearedRoles() {
        const ctx = getSTContext();
        const chat = ctx?.chat || [];
        for (let i = chat.length - 1; i >= 0; i--) {
            const m = chat[i];
            if (m && !m.is_user && !m.is_system) {
                const roles = this.floorAppearedRoles.get(i);
                if (Array.isArray(roles) && roles.length > 0) return roles;
                break;
            }
        }
        return [];
    },

    /**
     * Render coloring onto a single `.mes` element (or by numeric mesId).
     * 100% idempotent: always unwraps prior `.sw-colored-span` before applying.
     */
    renderFloor(mesElOrId) {
        if (typeof document === 'undefined') return { mode: 'noop', wrappedCount: 0, appearedRoles: [] };

        let mesEl = null;
        let mesId = NaN;
        if (typeof mesElOrId === 'number' || typeof mesElOrId === 'string') {
            mesId = parseInt(mesElOrId, 10);
            mesEl = document.querySelector(`.mes[mesid="${mesId}"]`);
        } else if (mesElOrId && mesElOrId.nodeType === 1) {
            mesEl = mesElOrId;
            mesId = parseInt(mesEl.getAttribute?.('mesid'), 10);
        }
        if (!mesEl) return { mode: 'noop', wrappedCount: 0, appearedRoles: [] };
        if (mesEl.getAttribute?.('is_user') === 'true' || mesEl.getAttribute?.('is_system') === 'true') {
            return { mode: 'skip_user', wrappedCount: 0, appearedRoles: [] };
        }

        const mesText = mesEl.querySelector?.('.mes_text');
        if (!mesText) return { mode: 'noop', wrappedCount: 0, appearedRoles: [] };

        // Smart yield guard: if a legacy preset-embedded SGB1 renderer is active, do NOT touch or wrap DOM
        if (detectLegacyPresetRendererActive()) {
            return { mode: 'legacy_yield', wrappedCount: 0, appearedRoles: [] };
        }

        // Step 1: Always unwrap previous `.sw-colored-span` cleanly (100% idempotent)
        unwrapColoredSpans(mesText);

        // Step 1b: Unwrap finished Luker streaming `<span class="text_segment">` character fragments losslessly
        unwrapFinishedTextSegments(mesText);

        if (userState.enableProseColorizer === false) {
            return { mode: 'disabled', wrappedCount: 0, appearedRoles: [] };
        }

        const ctx = getSTContext();
        const ctxUserName = ctx?.name1 || '希恩';
        const rawMes = Number.isFinite(mesId) && ctx?.chat?.[mesId] ? String(ctx.chat[mesId].mes || '') : '';

        // Step 2: Legacy archived tag/choices compatibility
        const legacyRes = upgradeLegacyArchivedDom(mesText, { ctxUserName });

        // Step 3: Collect clean visible TextNodes
        const { fullText: domText, segments } = collectVisibleTextNodes(mesText);
        if (!domText || segments.length === 0) {
            return { mode: 'empty', wrappedCount: 0, appearedRoles: legacyRes.legacyRoles };
        }

        const colorizerMode = userState.colorizerMode || 'api_with_prepass';
        const swipeId = Number.isFinite(mesId) ? getCurrentFloorSwipeId(mesId) : 0;
        const fcRecord = Number.isFinite(mesId) ? getFastChannelRecord(mesId, swipeId) : null;
        const origProse = rawMes ? stripProseForFastChannel(rawMes) : domText;
        const curHash = computeProseHash(origProse);

        // Step 4: Prefer exact Fast Channel semantic spans (unless local_only mode)
        if (
            colorizerMode !== 'local_only' &&
            fcRecord &&
            Array.isArray(fcRecord.spans) &&
            fcRecord.spans.length > 0 &&
            (!fcRecord.annotatedHash || fcRecord.annotatedHash === curHash)
        ) {
            const refProse = fcRecord.origProseSnapshot || origProse;
            const aligned = projectSpansBetweenTexts(refProse, domText, fcRecord.spans);
            const applied = applySpansToTextNodes(mesText, segments, aligned.spans, { ctxUserName, isPrepass: false });
            const allRoles = [...new Set([...legacyRes.legacyRoles, ...applied.appearedRoles])];
            if (Number.isFinite(mesId)) this.floorAppearedRoles.set(mesId, allRoles);
            return { mode: 'fast_channel', wrappedCount: applied.wrappedCount, appearedRoles: allRoles };
        }

        // Step 5: Safe Local Prepass (streaming/waiting 2s window OR pure local_only zero-API mode)
        const allowPrepass = colorizerMode === 'local_only'
            || (colorizerMode === 'api_with_prepass' && userState.colorizerLocalPrepass !== false);
        if (allowPrepass) {
            const preSpans = computeSafeLocalPrepassSpans(domText, { ctxUserName });
            const applied = applySpansToTextNodes(mesText, segments, preSpans, { ctxUserName, isPrepass: true });
            const allRoles = [...new Set([...legacyRes.legacyRoles, ...applied.appearedRoles])];
            if (Number.isFinite(mesId)) this.floorAppearedRoles.set(mesId, allRoles);
            return { mode: 'local_prepass', wrappedCount: applied.wrappedCount, appearedRoles: allRoles };
        }

        if (Number.isFinite(mesId) && legacyRes.legacyRoles.length > 0) {
            this.floorAppearedRoles.set(mesId, legacyRes.legacyRoles);
        }
        return { mode: 'waiting_api', wrappedCount: 0, appearedRoles: legacyRes.legacyRoles };
    },

    renderAllFloors() {
        if (typeof document === 'undefined') return;
        const nodes = document.querySelectorAll('#chat .mes');
        nodes.forEach(el => this.renderFloor(el));
    },

    clearAllFloors() {
        if (typeof document === 'undefined') return;
        document.querySelectorAll('#chat .mes .mes_text').forEach(mt => unwrapColoredSpans(mt));
    },
};
