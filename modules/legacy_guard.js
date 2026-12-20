// modules/legacy_guard.js — Sigea world v4.1.0 100% Smart Yield Protection for Legacy Preset-Embedded SGB1 Renderers
// Zero circular dependencies (imports only storage.js). Re-exported by prose_colorizer.js & option_dock.js.

import { getSTContext, userState } from './storage.js';

const STANDARD_HTML_TAGS = new Set([
    'a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'button',
    'caption', 'cite', 'code', 'col', 'colgroup', 'data', 'dd', 'del', 'details', 'dfn', 'dialog',
    'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'font', 'footer', 'form', 'h1', 'h2', 'h3',
    'h4', 'h5', 'h6', 'header', 'hr', 'i', 'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'legend',
    'li', 'main', 'mark', 'nav', 'ol', 'option', 'p', 'picture', 'pre', 'q', 'rp', 'rt', 'ruby', 's',
    'samp', 'script', 'section', 'select', 'small', 'source', 'span', 'strong', 'style', 'sub',
    'summary', 'sup', 'svg', 'table', 'tbody', 'td', 'textarea', 'tfoot', 'th', 'thead', 'time', 'tr',
    'u', 'ul', 'var', 'video', 'wbr', 'content', 'hidden', 'thinking', 'think', 'thought', 'talk',
    'sumup', 'pose', 'status', 'system', 'details', 'summary', 'choices', '行动选项',
]);

function extractTavernHelperScripts(thExt) {
    if (!thExt) return [];
    const results = [];
    const pushIfScript = (item) => {
        if (!item || typeof item !== 'object') return;
        if (typeof item.name === 'string' || typeof item.id === 'string' || typeof item.content === 'string') {
            results.push(item);
        }
    };

    const visit = (node, depth = 0) => {
        if (!node || depth > 4) return;
        if (Array.isArray(node)) {
            // Support tuple form ["scripts", [...]] used in some SillyTavern preset exports
            if (node.length === 2 && typeof node[0] === 'string' && Array.isArray(node[1])) {
                if (/script/i.test(node[0])) {
                    for (const s of node[1]) pushIfScript(s);
                } else {
                    visit(node[1], depth + 1);
                }
                return;
            }
            for (const el of node) {
                if (el && typeof el === 'object' && !Array.isArray(el) && (typeof el.name === 'string' || typeof el.content === 'string')) {
                    pushIfScript(el);
                } else {
                    visit(el, depth + 1);
                }
            }
            return;
        }
        if (typeof node === 'object') {
            if (Array.isArray(node.scripts)) {
                visit(node.scripts, depth + 1);
            }
            if (Array.isArray(node.data)) {
                visit(node.data, depth + 1);
            }
            if (node.scripts && typeof node.scripts === 'object' && !Array.isArray(node.scripts)) {
                for (const val of Object.values(node.scripts)) visit(val, depth + 1);
            }
        }
    };

    visit(thExt, 0);
    return results;
}

function isEnabledSgb1Script(scriptObj) {
    if (!scriptObj || typeof scriptObj !== 'object') return false;
    if (scriptObj.enabled === false || scriptObj.disabled === true) return false;
    const name = String(scriptObj.name || '');
    const id = String(scriptObj.id || '');
    const info = String(scriptObj.info || '');
    const contentHead = String(scriptObj.content || '').slice(0, 600);
    return /sigea[\s_-]*b1|sgb1/i.test(`${name}\n${id}\n${info}\n${contentHead}`);
}

function hasWindowLegacyRendererGlobal() {
    if (typeof window === 'undefined') return false;
    const wins = [window];
    try {
        if (window.parent && window.parent !== window) wins.push(window.parent);
    } catch { /* cross-origin guard */ }

    for (const w of wins) {
        try {
            if (w.__SGB1_PRESET_SCRIPT__ || w.__sgb1PresetEngine) {
                return true;
            }
        } catch { /* ignore */ }
    }
    return false;
}

function rawMessageHasLegacyDirectMarkup(rawMes) {
    if (!rawMes || typeof rawMes !== 'string') return false;
    // 1. Bare <choices>...</choices> or <行动选项>...</行动选项> emitted directly by main model
    if (/(?<!`)<(?:choices|行动选项)>[\s\S]*?<\/(?:choices|行动选项)>/i.test(rawMes)) {
        return true;
    }
    // 2. Legacy ⟦SGB1:...⟧ wrapper tokens in raw message
    if (/⟦\/?SGB1:[^⟧\r\n]+?⟧/.test(rawMes)) {
        return true;
    }
    // 3. Direct <角色名>"台词"</角色名> or <角色名>“台词”</角色名> tags emitted by legacy main preset
    const roleTagRe = /<([^\s<>/"'`=]{1,18})>([\s\S]*?)<\/\1>/g;
    let m;
    while ((m = roleTagRe.exec(rawMes)) !== null) {
        const tag = String(m[1] || '').trim().toLowerCase();
        const inner = String(m[2] || '').trim();
        if (!tag || STANDARD_HTML_TAGS.has(tag)) continue;
        if (/^[“"「『]/.test(inner) || tag.endsWith('心声')) {
            return true;
        }
    }
    return false;
}

function getTargetAiRawMessage(ctx, mesId = null) {
    const chat = ctx?.chat;
    if (!Array.isArray(chat) || chat.length === 0) return '';
    if (mesId !== null && mesId !== undefined && Number.isFinite(Number(mesId))) {
        const msg = chat[Number(mesId)];
        if (msg && !msg.is_user && !msg.is_system) {
            return String(msg.mes || '');
        }
    }
    for (let i = chat.length - 1; i >= 0; i--) {
        const msg = chat[i];
        if (msg && !msg.is_user && !msg.is_system) {
            return String(msg.mes || '');
        }
    }
    return '';
}

/**
 * Inspect all 3 legacy preset-embedded renderer conditions.
 * Returns `{ active, hasPresetScript, hasWindowRuntime, hasLegacyFloorMarkup, reasons }`.
 */
export function inspectLegacyPresetRenderer(mesId = null) {
    const reasons = [];
    const ctx = getSTContext();

    // Condition 1: Active OpenAI preset contains an enabled Sigea B1 / sgb1 Tavern Helper script
    let hasPresetScript = false;
    const thExt = ctx?.chatCompletionSettings?.extensions?.tavern_helper
        || ctx?.chatCompletionSettings?.extensions?.['tavern-helper'];
    if (thExt) {
        const scripts = extractTavernHelperScripts(thExt);
        if (scripts.some(isEnabledSgb1Script)) {
            hasPresetScript = true;
            reasons.push('preset_tavern_helper_sgb1');
        }
    }

    // Condition 2: Runtime window.__SGB1_PRESET_SCRIPT__ or window.__sgb1PresetEngine present (unless force override)
    const hasWindowRuntime = userState.forceOverrideLegacyRenderer !== true && hasWindowLegacyRendererGlobal();
    if (hasWindowRuntime) {
        reasons.push('window_sgb1_global');
    }

    // Condition 3: Latest (or specified) AI floor raw msg.mes already carries legacy direct tags
    const latestRaw = getTargetAiRawMessage(ctx, mesId);
    const hasLegacyFloorMarkup = rawMessageHasLegacyDirectMarkup(latestRaw);
    if (hasLegacyFloorMarkup) {
        reasons.push('raw_floor_legacy_markup');
    }

    return {
        active: reasons.length > 0,
        hasPresetScript,
        hasWindowRuntime,
        hasLegacyFloorMarkup,
        reasons,
    };
}

/**
 * Boolean check: returns true if ANY of the 3 legacy preset renderer conditions matches.
 * When true, Sigea-world MUST NOT kill legacy renderer/styles, FastChannel sleeps, and ProseColorizer yields.
 */
export function detectLegacyPresetRendererActive(mesId = null) {
    return inspectLegacyPresetRenderer(mesId).active;
}
