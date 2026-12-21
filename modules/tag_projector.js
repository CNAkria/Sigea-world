// modules/tag_projector.js — Hard Lock #1: Lossless </> tag parser, exact-match & block-anchored LCS character coordinate projector
// Invariant: NEVER mutates or replaces origText; emits ONLY validated [start, end) spans referencing origText.

import { isProtagonistName, NON_CHARACTER_ENTITY_SET } from './palette_registry.js';

export { NON_CHARACTER_ENTITY_SET };

const STANDARD_HTML_OR_PROTOCOL_TAGS = new Set([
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
    'pose', 'choices', '行动选项', 'status', 'system',
    'sigea_annotated_prose', 'sigea_choices',
]);

const VALID_ROLE_TAG_RE = /^[\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z0-9·•\-_.\s]{0,28}$/;

function isDialogueSlice(str) {
    const t = String(str || '').trim();
    if (!t) return false;
    return (
        (t.startsWith('"') && t.endsWith('"')) ||
        (t.startsWith('“') && t.endsWith('”')) ||
        (t.startsWith('「') && t.endsWith('」')) ||
        (t.startsWith('『') && t.endsWith('』')) ||
        /^[“"「『][\s\S]+[”"」』]$/.test(t)
    );
}

/**
 * Extract pure narrative prose from a raw SillyTavern message for Fast Channel annotation,
 * stripping IDE AST comments, FastIO headers, <talk>, 5-part world status headers,
 * Route / THE END banners, <choices>, <sumUp>, and <pose>.
 */
export function stripProseForFastChannel(rawMes) {
    if (!rawMes || typeof rawMes !== 'string') return '';
    let text = String(rawMes);

    // Strip IDE / reasoning diagnostics
    text = text.replace(/<!--\s*\[IDE_AST_TRACE\][\s\S]*?-->/gi, '');
    text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    text = text.replace(/<thinking(?:\s[^>]*)?>[\s\S]*?<\/thinking>/gi, '');
    text = text.replace(/<think(?:\s[^>]*)?>[\s\S]*?<\/think>/gi, '');
    text = text.replace(/<thought(?:\s[^>]*)?>[\s\S]*?<\/thought>/gi, '');
    text = text.replace(/<talk(?:\s[^>]*)?>[\s\S]*?<\/talk>/gi, '');
    text = text.replace(/^[ \t]*\[FastIO Node:[^\r\n]*\][ \t]*\r?\n?/gmi, '');
    text = text.replace(/^[ \t]*\[Output Channel:[^\r\n]*\][ \t]*\r?\n?/gmi, '');
    text = text.replace(/^[ \t]*\[Antigravity IDE Viewport[^\r\n]*\][ \t]*\r?\n?/gmi, '');

    // Extract <content> if present
    const contentMatches = [...text.matchAll(/<content(?:\s[^>]*)?>([\s\S]*?)(?:<\/content>|$)/gi)];
    if (contentMatches.length > 0) {
        const extracted = contentMatches.map(m => m[1]).join('\n\n').trim();
        if (extracted) text = extracted;
    }

    // Unwrap <hidden>
    text = text.replace(/<\/?hidden(?:\s[^>]*)?>/gi, '');

    // Strip non-narrative widgets
    text = text.replace(/<sumUp(?:\s[^>]*)?>[\s\S]*?<\/sumUp>/gi, '');
    text = text.replace(/<pose(?:\s[^>]*)?>[\s\S]*?<\/pose>/gi, '');
    text = text.replace(/(?<!`)<(?:choices|行动选项)>[\s\S]*?(?:<\/(?:choices|行动选项)>|$)/gi, '');
    text = text.replace(/:::route-back[\s\S]*?:::/gi, '');
    text = text.replace(/\[莉莉丝\][\s\S]*?\[\/莉莉丝\]/g, '');

    // Strip 5-part scene/time header lines (【世界：...】 / 【时间｜地点...】 / [世界:...])
    text = text.replace(/^[ \t]*【[^【】\r\n]*(?:世界|时间|地点|天气|氛围|日期|时间线)[^【】\r\n]*】[ \t]*\r?\n?/gmi, '');
    text = text.replace(/^[ \t]*\[[^\[\]\r\n]*(?:世界|时间|地点|天气)[^\[\]\r\n]*\|[^\[\]\r\n]*\][ \t]*\r?\n?/gmi, '');

    // Strip Route & THE END header lines (supports bare THE END as well as "THE END: subtitle..." / "THE END — ...")
    text = text.replace(/^[ \t]*(?:[*_#]{1,3}[ \t]*)?[✦✧◆◇★☆◈❖•]?[ \t]*(?:(?:Free|Main|IF)[ \t]+)?Route[ \t]+[A-Za-z0-9.\-]+[ \t]*[:：|｜—\-][^\r\n]*\r?\n?/gmi, '');
    text = text.replace(/^[ \t]*(?:[*_#]{1,3}[ \t]*)?[✦✧◆◇★☆◈❖•]?[ \t]*(?:—+\s*)?THE[ \t]+END(?:[ \t]*[:：|｜—\-][^\r\n]*|(?:\s*—+)?[ \t]*[*_]*)[ \t]*\r?\n?/gmi, '');
    text = text.replace(/(?:\r?\n)*^[ \t]*IF\.\.\.\?[ \t]*(?:\r?\n[ \t]*IF[ \t]+Route[ \t]+[^\r\n]+)+[ \t]*$/gmi, '');

    // Strip any legacy role tags if present in archived messages (so input is clean prose)
    text = text.replace(/⟦\/?SGB1:[^⟧\r\n]+⟧/g, '');

    return text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Parse Fast Channel merged response into { annotatedProse, choices }.
 */
export function parseFastChannelResponse(rawReply) {
    const raw = String(rawReply || '');
    let annotatedProse = '';
    let choices = [];

    const proseMatch = raw.match(/<sigea_annotated_prose(?:\s[^>]*)?>([\s\S]*?)(?:<\/sigea_annotated_prose>|$)/i);
    if (proseMatch && proseMatch[1].trim()) {
        annotatedProse = proseMatch[1].trim();
    }

    const choicesMatch = raw.match(/<sigea_choices(?:\s[^>]*)?>([\s\S]*?)(?:<\/sigea_choices>|$)/i)
        || raw.match(/<(?:choices|行动选项)(?:\s[^>]*)?>([\s\S]*?)(?:<\/(?:choices|行动选项)>|$)/i);
    if (choicesMatch && choicesMatch[1].trim()) {
        choices = parseChoiceLines(choicesMatch[1]);
    }

    // Fallback: if model omitted <sigea_choices> tags, extract numbered choice lines outside <sigea_annotated_prose>
    if (choices.length === 0) {
        const outsideProse = raw
            .replace(/<sigea_annotated_prose(?:\s[^>]*)?>[\s\S]*?(?:<\/sigea_annotated_prose>|$)/gi, '\n')
            .trim();
        if (outsideProse) {
            choices = parseChoiceLines(outsideProse, { numberedOnly: true });
        }
    }

    return { annotatedProse, choices };
}

/**
 * Parse numbered choice lines (`1. ...` .. `20. ...`) cleanly, stripping markdown/prefix noise.
 */
export function parseChoiceLines(rawBlock, { numberedOnly = false } = {}) {
    if (!rawBlock || typeof rawBlock !== 'string') return [];
    const lines = rawBlock
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);

    const out = [];
    for (const line of lines) {
        if (/^```/.test(line)) continue;
        const m = line.match(/^(?:[-*•]\s*)?(?:\d{1,2}\s*[\.。、\)\]]\s*)(.+)$/);
        let item = m ? m[1].trim() : '';
        if (!item && !numberedOnly && lines.length <= 20 && !/^</.test(line)) {
            item = line;
        }
        if (!item) continue;
        // Strip leading 【选项一】/ [方向1] style tags if the LLM leaked any
        item = item.replace(/^(?:【[^】]{1,16}】|\[[^\]]{1,16}\])\s*[:：]?\s*/, '').trim();
        if (item.length >= 4) {
            out.push(item);
        }
    }
    return out.slice(0, 20);
}

/**
 * Parse `<角色名>...</角色名>` and `<角色名心声>...</角色名心声>` into plain text + raw intervals.
 * Automatically ignores standard HTML tags and filters out protagonist tags (preserving their inner text).
 */
export function parseAnnotatedProse(annotatedText, { protagonistNames = null, ctxUserName = null } = {}) {
    const src = String(annotatedText || '');
    if (!src) return { subPlain: '', spans: [] };

    const extraProtag = new Set(
        Array.isArray(protagonistNames) ? protagonistNames.map(s => String(s || '').trim().toLowerCase()).filter(Boolean) : []
    );
    const isProtag = (name) => {
        const low = String(name || '').trim().toLowerCase();
        if (!low) return true;
        if (extraProtag.has(low)) return true;
        return isProtagonistName(name, ctxUserName);
    };

    const tagRe = /<(\/?)([^<>\r\n/][^<>\r\n]{0,30})>/g;
    let subPlain = '';
    let lastPos = 0;
    const stack = [];
    const spans = [];

    let m;
    while ((m = tagRe.exec(src)) !== null) {
        const fullTag = m[0];
        const isClosing = m[1] === '/';
        const rawInner = m[2].trim();
        const tagName = rawInner.split(/\s+/)[0];
        const lowerTag = tagName.toLowerCase();

        // Append text before tag
        if (m.index > lastPos) {
            subPlain += src.slice(lastPos, m.index);
        }
        lastPos = m.index + fullTag.length;

        // Leave unknown syntax (e.g. "a < b > c" math or invalid tag name) literally in plain text
        if (!VALID_ROLE_TAG_RE.test(tagName)) {
            subPlain += fullTag;
            continue;
        }

        // Standard HTML or protocol wrapper tags: strip wrapper silently without creating a role span
        if (STANDARD_HTML_OR_PROTOCOL_TAGS.has(lowerTag)) {
            continue;
        }

        if (!isClosing) {
            stack.push({
                tagName,
                subStart: subPlain.length,
            });
        } else {
            // Find matching open tag from top of stack
            let matchIdx = -1;
            for (let i = stack.length - 1; i >= 0; i--) {
                if (stack[i].tagName === tagName) {
                    matchIdx = i;
                    break;
                }
            }
            if (matchIdx >= 0) {
                const open = stack.splice(matchIdx, 1)[0];
                const subEnd = subPlain.length;
                if (subEnd > open.subStart) {
                    const isThought = tagName.endsWith('心声') && tagName.length > 2;
                    const roleName = isThought ? tagName.slice(0, -2).trim() : tagName.trim();
                    if (roleName && !isProtag(roleName) && !NON_CHARACTER_ENTITY_SET.has(roleName.toLowerCase())) {
                        const slice = subPlain.slice(open.subStart, subEnd);
                        const kind = isThought ? 'thought' : (isDialogueSlice(slice) ? 'dialogue' : 'mention');
                        spans.push({
                            roleName,
                            kind,
                            subStart: open.subStart,
                            subEnd,
                        });
                    }
                }
            }
        }
    }

    if (lastPos < src.length) {
        subPlain += src.slice(lastPos);
    }

    // Sort spans by start ascending, longer span first on tie
    spans.sort((a, b) => a.subStart - b.subStart || (b.subEnd - b.subStart) - (a.subEnd - a.subStart));
    return { subPlain, spans };
}

/**
 * Canonical character normalizer for resilient alignment across punctuation/whitespace drift
 * (e.g., ASCII quotes vs smart quotes, full-width spaces, ellipsis).
 */
function normalizeAlignChar(ch) {
    if (ch === '“' || ch === '”' || ch === '「' || ch === '」' || ch === '『' || ch === '』') return '"';
    if (ch === '‘' || ch === '’') return "'";
    if (ch === '，') return ',';
    if (ch === '。') return '.';
    if (ch === '！') return '!';
    if (ch === '？') return '?';
    if (ch === '：') return ':';
    if (ch === '；') return ';';
    if (ch === '（') return '(';
    if (ch === '）') return ')';
    if (ch === '　' || ch === '\t' || ch === '\r') return ' ';
    return ch;
}

/**
 * Character-level LCS alignment on a bounded window [a0..a1) vs [b0..b1).
 * Writes exact monotone matches into `subToOrig[bIdx] = aIdx`.
 */
function alignWindowLCS(origNorm, subNorm, a0, a1, b0, b1, subToOrig) {
    const m = a1 - a0;
    const n = b1 - b0;
    if (m <= 0 || n <= 0) return;

    // Fast path: identical normalized slice
    if (m === n && origNorm.slice(a0, a1) === subNorm.slice(b0, b1)) {
        for (let k = 0; k < n; k++) subToOrig[b0 + k] = a0 + k;
        return;
    }

    // Guard DP memory: if huge unanchored block (> 900 x 900), use greedy lookahead alignment
    if (m * n > 850000) {
        let i = a0;
        let j = b0;
        while (i < a1 && j < b1) {
            if (origNorm[i] === subNorm[j]) {
                subToOrig[j] = i;
                i++;
                j++;
                continue;
            }
            // Look ahead up to 48 chars in orig or sub
            let foundA = -1;
            const maxA = Math.min(a1, i + 48);
            for (let p = i + 1; p < maxA; p++) {
                if (origNorm[p] === subNorm[j]) { foundA = p; break; }
            }
            let foundB = -1;
            const maxB = Math.min(b1, j + 48);
            for (let q = j + 1; q < maxB; q++) {
                if (origNorm[i] === subNorm[q]) { foundB = q; break; }
            }
            if (foundA !== -1 && (foundB === -1 || (foundA - i) <= (foundB - j))) {
                subToOrig[j] = foundA;
                i = foundA + 1;
                j++;
            } else if (foundB !== -1) {
                subToOrig[foundB] = i;
                i++;
                j = foundB + 1;
            } else {
                i++;
                j++;
            }
        }
        return;
    }

    // Exact DP LCS (Int32Array flattened table for speed & low GC)
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
        const ai = origNorm[a0 + i];
        const row = i * cols;
        const nextRow = (i + 1) * cols;
        for (let j = n - 1; j >= 0; j--) {
            if (ai === subNorm[b0 + j]) {
                dp[row + j] = dp[nextRow + j + 1] + 1;
            } else {
                const down = dp[nextRow + j];
                const right = dp[row + j + 1];
                dp[row + j] = down >= right ? down : right;
            }
        }
    }

    // Backtrack
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
        if (origNorm[a0 + i] === subNorm[b0 + j]) {
            subToOrig[b0 + j] = a0 + i;
            i++;
            j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
            i++;
        } else {
            j++;
        }
    }
}

/**
 * Block-anchored + LCS alignment: builds `subToOrig` (Int32Array of length subText.length, -1 if unmatched).
 * Uses unique n-gram anchors (8-char -> 5-char) to partition long chapters into tiny windows,
 * then runs exact LCS within each window. Runs in <15ms even on 8,000-char chapters!
 */
export function buildCharAlignmentMap(origText, subText) {
    const aLen = origText.length;
    const bLen = subText.length;
    const subToOrig = new Int32Array(bLen).fill(-1);
    if (aLen === 0 || bLen === 0) return subToOrig;

    if (origText === subText) {
        for (let i = 0; i < bLen; i++) subToOrig[i] = i;
        return subToOrig;
    }

    let origNorm = '';
    for (let i = 0; i < aLen; i++) origNorm += normalizeAlignChar(origText[i]);
    let subNorm = '';
    for (let j = 0; j < bLen; j++) subNorm += normalizeAlignChar(subText[j]);

    // Trim common prefix & suffix first
    let pfx = 0;
    while (pfx < aLen && pfx < bLen && origNorm[pfx] === subNorm[pfx]) {
        subToOrig[pfx] = pfx;
        pfx++;
    }
    let sfx = 0;
    while (
        aLen - 1 - sfx >= pfx &&
        bLen - 1 - sfx >= pfx &&
        origNorm[aLen - 1 - sfx] === subNorm[bLen - 1 - sfx]
    ) {
        subToOrig[bLen - 1 - sfx] = aLen - 1 - sfx;
        sfx++;
    }

    const aStart = pfx;
    const aEnd = aLen - sfx;
    const bStart = pfx;
    const bEnd = bLen - sfx;

    if (aStart >= aEnd || bStart >= bEnd) return subToOrig;

    // Find unique k-gram anchors in remaining interior to break into small windows
    const k = (aEnd - aStart) > 400 ? 8 : 5;
    const anchors = [];
    if (aEnd - aStart >= k * 2 && bEnd - bStart >= k * 2) {
        const origFreq = new Map();
        const step = Math.max(1, Math.floor((aEnd - aStart) / 600));
        for (let i = aStart; i <= aEnd - k; i += step) {
            const gram = origNorm.slice(i, i + k);
            if (!gram.trim()) continue;
            origFreq.set(gram, origFreq.has(gram) ? -1 : i);
        }
        const subFreq = new Map();
        for (let j = bStart; j <= bEnd - k; j++) {
            const gram = subNorm.slice(j, j + k);
            if (!origFreq.has(gram) || origFreq.get(gram) === -1) continue;
            subFreq.set(gram, subFreq.has(gram) ? -1 : j);
        }
        const pairs = [];
        for (const [gram, j] of subFreq.entries()) {
            if (j === -1) continue;
            const i = origFreq.get(gram);
            if (i >= 0) pairs.push({ i, j });
        }
        pairs.sort((x, y) => x.j - y.j);

        // Extract Longest Increasing Subsequence (LIS) of `i` for strict monotonicity
        if (pairs.length > 0) {
            const tails = [];
            const prev = new Int32Array(pairs.length).fill(-1);
            const idxAtLen = [];
            for (let p = 0; p < pairs.length; p++) {
                const val = pairs[p].i;
                let lo = 0;
                let hi = tails.length;
                while (lo < hi) {
                    const mid = (lo + hi) >> 1;
                    if (tails[mid] < val) lo = mid + 1;
                    else hi = mid;
                }
                tails[lo] = val;
                idxAtLen[lo] = p;
                if (lo > 0) prev[p] = idxAtLen[lo - 1];
            }
            const lis = [];
            let cur = idxAtLen[tails.length - 1];
            while (cur >= 0) {
                lis.push(pairs[cur]);
                cur = prev[cur];
            }
            lis.reverse();
            let lastI = aStart;
            let lastJ = bStart;
            for (const pair of lis) {
                if (pair.i >= lastI && pair.j >= lastJ) {
                    anchors.push(pair);
                    lastI = pair.i + k;
                    lastJ = pair.j + k;
                }
            }
        }
    }

    // Align windows between anchors
    let curA = aStart;
    let curB = bStart;
    for (const anc of anchors) {
        if (anc.i > curA && anc.j > curB) {
            alignWindowLCS(origNorm, subNorm, curA, anc.i, curB, anc.j, subToOrig);
        }
        for (let t = 0; t < k; t++) {
            subToOrig[anc.j + t] = anc.i + t;
        }
        curA = anc.i + k;
        curB = anc.j + k;
    }
    if (curA < aEnd && curB < bEnd) {
        alignWindowLCS(origNorm, subNorm, curA, aEnd, curB, bEnd, subToOrig);
    }

    return subToOrig;
}

/**
 * Project spans from `sourceText` onto `targetText` via character alignment.
 * Used both for (subPlain -> origText) and (origProse -> domText).
 * Guarantee: every returned span has `0 <= start < end <= targetText.length`, non-overlapping.
 */
export function projectSpansBetweenTexts(sourceText, targetText, sourceSpans) {
    if (!sourceText || !targetText || !Array.isArray(sourceSpans) || sourceSpans.length === 0) {
        return { exactMatch: sourceText === targetText, spans: [] };
    }

    if (sourceText === targetText) {
        const clean = [];
        let cursor = 0;
        for (const sp of sourceSpans) {
            const s = sp.start ?? sp.subStart ?? 0;
            const e = sp.end ?? sp.subEnd ?? 0;
            if (s >= 0 && e > s && e <= targetText.length && s >= cursor) {
                clean.push({ roleName: sp.roleName, kind: sp.kind, start: s, end: e });
                cursor = e;
            }
        }
        return { exactMatch: true, spans: clean };
    }

    // Build alignment map from sourceText -> targetText (targetText is "orig", sourceText is "sub")
    const srcToTgt = buildCharAlignmentMap(targetText, sourceText);
    const projected = [];

    for (const sp of sourceSpans) {
        const s0 = Math.max(0, sp.start ?? sp.subStart ?? 0);
        const e0 = Math.min(sourceText.length, sp.end ?? sp.subEnd ?? 0);
        if (e0 <= s0) continue;

        let firstTgt = -1;
        let lastTgt = -1;
        let matchedChars = 0;
        for (let p = s0; p < e0; p++) {
            const mapped = srcToTgt[p];
            if (mapped >= 0) {
                if (firstTgt === -1) firstTgt = mapped;
                lastTgt = mapped;
                matchedChars++;
            }
        }
        if (firstTgt === -1 || lastTgt < firstTgt) continue;

        const origSpanLen = e0 - s0;
        const origSlice = sourceText.slice(s0, e0);
        // Ignore Markdown emphasis markers (* / _) when computing match ratio so short italic thoughts like "*真烦*" -> "<em>真烦</em>" never get dropped
        const effectiveSpanLen = Math.max(1, origSlice.replace(/[*_`~]/g, '').length);
        const projStart = firstTgt;
        const projEnd = lastTgt + 1;
        const projLen = projEnd - projStart;

        // Sanity guard: require at least 55% effective character match and prevent absurd runaway stretching
        if (matchedChars / effectiveSpanLen < 0.55) continue;
        if (projLen > Math.max(origSpanLen * 2.2, origSpanLen + 8)) continue;

        projected.push({
            roleName: sp.roleName,
            kind: sp.kind,
            start: projStart,
            end: projEnd,
        });
    }

    // Deduplicate & resolve any overlap deterministically (prefer earlier, longer spans)
    projected.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    const nonOverlapping = [];
    let lastEnd = 0;
    for (const sp of projected) {
        if (sp.start < lastEnd) continue;
        if (sp.start >= 0 && sp.end > sp.start && sp.end <= targetText.length) {
            nonOverlapping.push(sp);
            lastEnd = sp.end;
        }
    }

    return {
        exactMatch: false,
        spans: nonOverlapping,
    };
}

/**
 * Primary Hard Lock #1 API:
 * Takes unmodified `origText` and secondary-API `annotatedText`, strips tags, verifies 1:1 parity,
 * or falls back to lossless block-anchored LCS coordinate projection onto `origText`.
 * NEVER mutates or returns rewritten text; returns `{ exactMatch, spans, rawSpanCount, projectedCount }`.
 */
export function projectTagsToSpans(origText, annotatedText, options = {}) {
    const orig = String(origText || '');
    const ann = String(annotatedText || '');
    if (!orig || !ann) {
        return { exactMatch: false, spans: [], rawSpanCount: 0, projectedCount: 0 };
    }

    const { subPlain, spans: rawSpans } = parseAnnotatedProse(ann, options);
    if (rawSpans.length === 0) {
        return { exactMatch: subPlain === orig, spans: [], rawSpanCount: 0, projectedCount: 0 };
    }

    const { exactMatch, spans } = projectSpansBetweenTexts(subPlain, orig, rawSpans);
    return {
        exactMatch,
        spans,
        rawSpanCount: rawSpans.length,
        projectedCount: spans.length,
    };
}

/**
 * Fast lightweight deterministic hash for checking whether a floor's prose changed since sidecar annotation.
 */
export function computeProseHash(text) {
    let h = 2166136261;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return `${s.length}:${(h >>> 0).toString(36)}`;
}
