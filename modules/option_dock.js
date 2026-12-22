// modules/option_dock.js — Sigea world v4.3.0 Unified Bottom Dock:
// 虚空核心 (VOID_CORE) 1:1 Original Lilith Dual-Row Bar + B2-A (Whole-Bar Horizontal Reflect) / B2-B (Fixed-Axis Brain Reflect)
// + Left-to-Right Top Sweep + 4-Beat Wobble + Red/Cyan Chroma + Preview Mode + 1:1 Original 行动选项生成设置 + Integrated Colorize+Choices

import {
    FALLBACK_AVATAR,
    DASHBOARD_STYLES,
    COLORIZER_MODE_META,
    OPTION_CARD_STYLE_META,
    VOID_CORE_BUSY_EFFECT_META,
    resolveAssetUrl,
} from './config.js';
import { getSTContext, userState, saveState } from './storage.js';
import { getCurrentFloorSwipeId, CommentRenderer } from './comment_renderer.js';
import { assistantManager } from './assistant_manager.js';
import { InnerWorldManager } from './inner_world_manager.js';
import {
    FastChannel,
    OPTION_EMOJI_PALETTE,
    OPTION_COLOR_SWATCHES,
    OPTION_TENDENCY_LIBRARY,
    OPTION_PRESET_PACKS,
    getOptionSlots,
    cloneDefaultOptionSlots,
    getFastChannelRecord,
} from './fast_channel.js';
import {
    ProseColorizer,
    extractLegacyChoicesFromRaw,
} from './prose_colorizer.js';
import {
    detectLegacyPresetRendererActive,
    inspectLegacyPresetRenderer,
} from './legacy_guard.js';
import {
    RENDER_MODE_META,
    getColorizerPrefs,
    setRoleColorOverride,
    resetRoleColorOverride,
    setColorizerRenderMode,
    resolveRolePalette,
    getAllPaletteEntries,
    getAllPaletteFactions,
} from './palette_registry.js';
import { syncThoughtFoldPrompt } from './events.js';

export { detectLegacyPresetRendererActive, inspectLegacyPresetRenderer };

export const DOCK_ID = 'sgb1-acu-options';
export const VOID_CORE_DB_DOCK_ID = 'sw-void-core-db-dock';

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function getOwnVoidCoreNodes() {
    if (typeof document === 'undefined') return [];
    return Array.from(document.querySelectorAll('[data-sw-void-core="1"]'));
}

function removeOwnVoidCoreNodes() {
    getOwnVoidCoreNodes().forEach(n => n.remove());
    if (typeof document !== 'undefined') {
        document.querySelectorAll('.sigea-embedded-dashboard-container').forEach(n => n.remove());
    }
}

/**
 * Modular tab slot registry for 虚空核心 (VOID_CORE).
 * Future features can be plugged in via registerVoidCoreTab().
 */
export const VOID_CORE_TABS = [
    { id: 'choices',   icon: '🎯', label: '选项', short: '选项', title: '行动选项' },
    { id: 'colorizer', icon: '🎨', label: '着色', short: '着色', title: '叙事着色' },
    { id: 'database',  icon: '📊', label: '数据库', short: '数据', title: 'ACU 数据库' },
];

export function registerVoidCoreTab(tabDef) {
    if (!tabDef || !tabDef.id) return false;
    const idx = VOID_CORE_TABS.findIndex(t => t.id === tabDef.id);
    if (idx >= 0) {
        VOID_CORE_TABS[idx] = { ...VOID_CORE_TABS[idx], ...tabDef };
    } else {
        const lbl = String(tabDef.label || tabDef.id);
        VOID_CORE_TABS.push({
            id: String(tabDef.id),
            icon: String(tabDef.icon || '🧩'),
            label: lbl,
            short: String(tabDef.short || lbl.slice(0, 2)),
            title: String(tabDef.title || lbl),
            render: typeof tabDef.render === 'function' ? tabDef.render : null,
        });
    }
    return true;
}

/**
 * Dispose legacy preset-embedded SGB1 renderer script ONLY when explicitly allowed
 * (NEVER invoked when detectLegacyPresetRendererActive() is true!).
 */
export function cleanupLegacyPresetRenderer() {
    if (typeof window === 'undefined') return false;
    if (detectLegacyPresetRendererActive() && userState.forceOverrideLegacyRenderer !== true) {
        return false;
    }
    let cleaned = false;
    const wins = [window];
    try {
        if (window.parent && window.parent !== window) wins.push(window.parent);
    } catch { /* cross-origin guard */ }

    for (const w of wins) {
        try {
            if (w.__SGB1_PRESET_SCRIPT__) {
                w.__SGB1_PRESET_SCRIPT__.dispose?.();
                w.__SGB1_PRESET_SCRIPT__.clean?.();
                delete w.__SGB1_PRESET_SCRIPT__;
                cleaned = true;
            }
            if (w.__sgb1PresetEngine) {
                w.__sgb1PresetEngine.dispose?.();
                w.__sgb1PresetEngine.clean?.();
                delete w.__sgb1PresetEngine;
                cleaned = true;
            }
            w.document?.getElementById?.('sgb1-preset-style')?.remove?.();
            w.document?.getElementById?.('sgb1-custom-override-style')?.remove?.();
        } catch {
            // Ignore sandbox access errors
        }
    }
    return cleaned;
}

function hasNonEmptyAiFloorContent(mesEl, rawMes) {
    if (String(rawMes || '').trim().length > 0) return true;
    const mesText = mesEl?.querySelector?.('.mes_text');
    if (!mesText) return false;
    if (mesText.querySelector?.('img, video, canvas')) return true;
    // Measure visible text excluding our own plugin widgets
    const ignoreCls = new Set([
        'sigea-world-comment-card',
        'sw-summon-bar',
        'sigea-embedded-dashboard-container',
        'acu-embedded-options-container',
        'sw-void-core-dock',
    ]);
    let textLen = 0;
    const walk = (n) => {
        if (!n || textLen > 0) return;
        if (n.nodeType === 3) {
            if (String(n.nodeValue ?? n.textContent ?? '').trim().length > 0) {
                textLen = 1;
            }
            return;
        }
        if (n.nodeType === 1) {
            const tag = String(n.tagName || '').toUpperCase();
            if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'NOSCRIPT') return;
            if (n.classList) {
                for (const c of ignoreCls) {
                    if (n.classList.contains(c)) return;
                }
            }
            for (const child of Array.from(n.childNodes || [])) {
                walk(child);
                if (textLen > 0) return;
            }
        }
    };
    walk(mesText);
    return textLen > 0;
}

function getLatestAiFloorInfo() {
    if (typeof document === 'undefined') return null;
    const ctx = getSTContext();
    const chat = ctx?.chat || [];
    const mesNodes = Array.from(document.querySelectorAll('#chat .mes'));
    let fallbackCandidate = null;
    for (let i = mesNodes.length - 1; i >= 0; i--) {
        const el = mesNodes[i];
        if (el.getAttribute('is_user') === 'true' || el.getAttribute('is_system') === 'true') continue;
        const mesId = parseInt(el.getAttribute('mesid'), 10);
        const rawMes = Number.isFinite(mesId) && chat[mesId] ? String(chat[mesId].mes || '') : '';
        const candidate = { el, mesId, rawMes };
        if (!fallbackCandidate) fallbackCandidate = candidate;
        if (hasNonEmptyAiFloorContent(el, rawMes)) {
            return candidate;
        }
    }
    return fallbackCandidate;
}

function getEffectiveChoicesForFloor(mesId, rawMes) {
    const swipeId = Number.isFinite(mesId) ? getCurrentFloorSwipeId(mesId) : 0;
    const fc = Number.isFinite(mesId) ? getFastChannelRecord(mesId, swipeId) : null;
    if (fc && Array.isArray(fc.choices) && fc.choices.length > 0) {
        return {
            choices: fc.choices,
            choiceMeta: Array.isArray(fc.choiceMeta) ? fc.choiceMeta : [],
            source: 'fast_channel',
            swipeId,
        };
    }
    const legacy = extractLegacyChoicesFromRaw(rawMes);
    if (legacy.length > 0) {
        return { choices: legacy, choiceMeta: [], source: 'legacy', swipeId };
    }
    return { choices: [], choiceMeta: [], source: 'empty', swipeId };
}

function resolveCurrentCharAvatarUrl() {
    let avatarUrl = resolveAssetUrl(FALLBACK_AVATAR);
    try {
        const ctx = getSTContext();
        if (ctx && ctx.characters && ctx.characterId !== undefined && ctx.characterId !== null && ctx.characters[ctx.characterId]?.avatar) {
            avatarUrl = `/thumbnail?type=avatar&file=${encodeURIComponent(ctx.characters[ctx.characterId].avatar)}`;
        }
    } catch { /* ignore */ }
    return avatarUrl;
}

function getValidAcuTableIds(externalData) {
    if (!externalData || typeof externalData !== 'object') return [];
    return Object.keys(externalData).filter(id =>
        id && id !== 'mate' && id !== 'meta' && id !== 'null' && id !== 'undefined' &&
        externalData[id] && typeof externalData[id] === 'object' && Array.isArray(externalData[id].content)
    );
}

function resolveChoiceVisualMeta(index, choiceMeta, enabledSlots) {
    const saved = Array.isArray(choiceMeta) ? choiceMeta[index] : null;
    const slot = enabledSlots[index] || enabledSlots[index % Math.max(1, enabledSlots.length)] || null;
    const fallbackTpl = OPTION_TENDENCY_LIBRARY[index % OPTION_TENDENCY_LIBRARY.length];
    const emoji = String(saved?.emoji || slot?.emoji || fallbackTpl?.emoji || OPTION_EMOJI_PALETTE[index % OPTION_EMOJI_PALETTE.length]).trim();
    const color = String(saved?.color || slot?.color || fallbackTpl?.color || OPTION_COLOR_SWATCHES[index % OPTION_COLOR_SWATCHES.length]).trim();
    const label = String(saved?.label || slot?.label || fallbackTpl?.label || '行动').trim();
    const short = String(saved?.short || slot?.short || fallbackTpl?.short || label.slice(0, 2) || '行动').trim().slice(0, 4);
    return { emoji, color, label, short };
}

function syncThoughtFoldCheckboxes(checked) {
    if (typeof document === 'undefined') return;
    ['cfg-enable-thought-fold', 'sw-st-enable-thought-fold'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.checked = Boolean(checked);
    });
}

function syncOptionCardStyleSelects(styleVal) {
    if (typeof document === 'undefined') return;
    ['cfg-option-card-style', 'sw-st-option-card-style'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = styleVal;
    });
}

function syncBusyEffectSelects(effectVal) {
    if (typeof document === 'undefined') return;
    ['cfg-vc-busy-effect', 'sw-st-vc-busy-effect'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = effectVal;
    });
}

function findMatchedPresetPackId(slots) {
    if (!Array.isArray(slots) || slots.length === 0) return '';
    for (const pack of OPTION_PRESET_PACKS) {
        if (slots.length !== pack.slots.length) continue;
        const matched = pack.slots.every((ps, i) => {
            const cur = slots[i];
            if (!cur) return false;
            return Boolean(cur.enabled) === Boolean(ps.enabled)
                && String(cur.label || '').trim() === String(ps.label || '').trim();
        });
        if (matched) return pack.id;
    }
    return '';
}

function getMatchedPrefixCount(slots) {
    if (!Array.isArray(slots) || slots.length === 0) return 0;
    let firstOff = slots.findIndex(s => !s.enabled);
    if (firstOff === -1) firstOff = slots.length;
    for (let i = firstOff; i < slots.length; i++) {
        if (slots[i].enabled) return 0;
    }
    return (firstOff >= 2 && firstOff <= 6) ? firstOff : 0;
}

export const OptionDock = {
    cfgOpen: false,
    openVisualSlotIdx: -1,
    pendingScrollSlotIdx: -1,
    styleOpen: false,
    dbActiveTableId: 'dashboard',
    statusState: { busy: false, label: '', mesId: null },
    previewTimer: null,
    isPreviewBusy: false,
    toastTimer: null,
    selectedStyleRole: '',
    selectedStyleFaction: '__all__',
    styleSearchQuery: '',

    init() {
        if (userState.forceOverrideLegacyRenderer === true && !detectLegacyPresetRendererActive()) {
            cleanupLegacyPresetRenderer();
        }
        FastChannel.onDockStatusChange = (st) => {
            if (this.previewTimer) {
                clearTimeout(this.previewTimer);
                this.previewTimer = null;
            }
            this.isPreviewBusy = false;
            this.statusState = st || { busy: false, label: '' };
            this.updateShimmerBar();
        };
        FastChannel.onFloorUpdated = (mesId) => {
            ProseColorizer.renderFloor(mesId);
            this.mountOrUpdate();
        };
        this.mountOrUpdate();
    },

    destroy() {
        if (this.toastTimer) {
            clearTimeout(this.toastTimer);
            this.toastTimer = null;
        }
        if (this.previewTimer) {
            clearTimeout(this.previewTimer);
            this.previewTimer = null;
        }
        this.isPreviewBusy = false;
        removeOwnVoidCoreNodes();
    },

    /**
     * One-click live preview of the active Void Core busy effect (B2-A / B2-B).
     * Automatically yields immediately if a real FastChannel request begins.
     */
    previewBusyEffect(durationMs = 3200) {
        if (this.statusState?.busy && !this.isPreviewBusy) return false;
        if (this.previewTimer) {
            clearTimeout(this.previewTimer);
            this.previewTimer = null;
        }
        this.isPreviewBusy = true;
        this.statusState = { busy: true, label: '⚡ 正在预览虚空核心思考动效…', mesId: null };
        this.mountOrUpdate();
        this.updateShimmerBar();
        const ms = Math.max(400, Math.min(10000, Number(durationMs) || 3200));
        this.previewTimer = setTimeout(() => {
            this.previewTimer = null;
            if (!this.isPreviewBusy) return;
            this.isPreviewBusy = false;
            this.statusState = { busy: false, label: '', mesId: null };
            this.updateShimmerBar();
        }, ms);
        return true;
    },

    /**
     * Live update busy state for both the Void Core morph brain + top sweep (`is-busy`)
     * and the non-blocking shimmer bar (0 DOM rebuilds when toggling idle <-> busy).
     */
    updateShimmerBar() {
        if (typeof document === 'undefined') return;
        const busy = Boolean(this.statusState?.busy);
        const dock = document.querySelector('[data-sw-void-core="1"]');
        if (!dock) {
            if (busy) this.mountOrUpdate();
            return;
        }
        dock.classList.toggle('is-busy', busy);
        const header = dock.querySelector('.sw-vc-header');
        if (header) header.classList.toggle('is-busy', busy);
        const subTag = dock.querySelector('.sw-vc-sub-tag');
        if (subTag) subTag.textContent = busy ? 'THINKING…' : '(VOID_CORE)';
        const emptyHint = dock.querySelector('.acu-opt-empty-hint');
        if (emptyHint && !busy && Number.isFinite(Number(this.statusState?.mesId))) {
            const errMsg = this.statusState?.error || FastChannel.getLastFloorError(this.statusState.mesId, this.statusState.swipeId);
            if (errMsg) {
                emptyHint.textContent = `本楼快通道未完成（${errMsg}），可点击下方「🔄 重抽选项」重试。`;
            }
        }

        const bar = dock.querySelector('.sw-fc-shimmer-bar');
        if (!bar) return;
        if (busy) {
            bar.textContent = this.statusState.label || '⚡ 正在解析台词着色与行动选项…';
            bar.classList.add('is-active');
        } else {
            bar.classList.remove('is-active');
            bar.textContent = '';
        }
    },

    getVisibleTabs({ legacyActive, hasAcuData }) {
        const allowChoicesOrColor = !legacyActive && (userState.enableActionChoices !== false || userState.enableProseColorizer !== false);
        const showDbTab = Boolean(hasAcuData) || Boolean(userState.voidCoreShowDbTabWhenEmpty);

        return VOID_CORE_TABS.filter(tab => {
            if (tab.id === 'choices' || tab.id === 'colorizer') {
                return allowChoicesOrColor;
            }
            if (tab.id === 'database') {
                return legacyActive ? Boolean(userState.injectDashboard) : showDbTab;
            }
            return !legacyActive;
        });
    },

    mountOrUpdate() {
        if (typeof document === 'undefined') return;

        // Always remove obsolete separate ACU embedded bar so there is strictly ONE unified Void Core dock
        document.querySelectorAll('.sigea-embedded-dashboard-container').forEach(n => n.remove());

        // Independent master toggle for bottom Void Core dock bar (OFF hides bar only; keeps colorizer & comments intact)
        if (userState.showVoidCoreDock === false) {
            removeOwnVoidCoreNodes();
            return;
        }

        const legacyActive = detectLegacyPresetRendererActive();
        const externalData = InnerWorldManager.getExternalDB();
        const acuTableIds = getValidAcuTableIds(externalData);
        const hasAcuData = acuTableIds.length > 0;

        // Legacy renderer 100% smart yield: NEVER kill legacy script or styles; hide dock unless injectDashboard is ON
        if (legacyActive) {
            if (!userState.injectDashboard) {
                removeOwnVoidCoreNodes();
                return;
            }
        } else if (userState.enableActionChoices === false && userState.enableProseColorizer === false && !userState.injectDashboard && !userState.voidCoreShowDbTabWhenEmpty) {
            removeOwnVoidCoreNodes();
            return;
        }

        const latest = getLatestAiFloorInfo();
        if (!latest) {
            removeOwnVoidCoreNodes();
            return;
        }

        const visibleTabs = this.getVisibleTabs({ legacyActive, hasAcuData });
        if (visibleTabs.length === 0) {
            removeOwnVoidCoreNodes();
            return;
        }

        let activeTab = legacyActive ? 'database' : (userState.voidCoreActiveTab || 'choices');
        if (!visibleTabs.some(t => t.id === activeTab)) {
            activeTab = visibleTabs[0].id;
        }

        const mountHost = latest.el.querySelector('.mes_block') || latest.el;
        const { choices, choiceMeta, swipeId } = getEffectiveChoicesForFloor(latest.mesId, latest.rawMes);
        const showChoices = !legacyActive && userState.enableActionChoices !== false;
        const visibleChoices = showChoices ? choices : [];

        const slots = getOptionSlots();
        const enabledSlots = slots.filter(s => s.enabled);
        const enabledSlotCount = enabledSlots.length;
        const layout = userState.optionDockLayout === 'horizontal' ? 'horizontal' : 'vertical';
        const sendMode = userState.optionDockSendMode === 'send' ? 'send' : 'fill';
        const optionCardStyle = OPTION_CARD_STYLE_META[userState.optionCardStyle] ? userState.optionCardStyle : 'style_2';
        const styleMode = DASHBOARD_STYLES[userState.dashboardStyle] ? userState.dashboardStyle : 'modern';
        const busyEffect = VOID_CORE_BUSY_EFFECT_META[userState.voidCoreBusyEffect] ? userState.voidCoreBusyEffect : 'b2_bar_reflect';
        const isCollapsed = (activeTab === 'choices' && this.cfgOpen)
            ? false
            : Boolean(userState.voidCoreCollapsed);
        const isBusy = Boolean(this.statusState?.busy);

        const colorizerMode = userState.colorizerMode || 'api_with_prepass';
        const enableThoughtFold = Boolean(userState.enableThoughtFold);
        const prefs = getColorizerPrefs();
        const appearedRoles = ProseColorizer.getLatestFloorAppearedRoles();

        const floorErr = FastChannel.getLastFloorError(latest.mesId, swipeId);
        let tabSig = '';
        if (activeTab === 'choices') {
            tabSig = `ch:${layout}:${sendMode}:${optionCardStyle}:${this.cfgOpen ? 1 : 0}:${this.openVisualSlotIdx}:${enabledSlotCount}:${showChoices ? 1 : 0}:${floorErr}:${visibleChoices.join('|')}:${slots.map(s => `${s.enabled ? 1 : 0}:${s.emoji}:${s.color}:${s.label}`).join(',')}`;
        } else if (activeTab === 'colorizer') {
            const activePal = resolveRolePalette(this.selectedStyleRole || appearedRoles[0] || '奎茵');
            tabSig = `col:${userState.enableProseColorizer !== false ? 1 : 0}:${enableThoughtFold ? 1 : 0}:${optionCardStyle}:${busyEffect}:${colorizerMode}:${prefs.renderMode}:${prefs.syncBubbleColor ? 1 : 0}:${this.selectedStyleRole}:${this.selectedStyleFaction}:${activePal.c1}:${activePal.c2}:${activePal.tier}:${appearedRoles.join(',')}`;
        } else if (activeTab === 'database') {
            const dbSummaryKey = hasAcuData
                ? `${acuTableIds.length}:${acuTableIds.map(id => `${id}:${externalData[id]?.content?.length || 0}`).join(',')}`
                : 'empty';
            tabSig = `db:${this.dbActiveTableId}:${dbSummaryKey}:${userState.injectDashboard ? 1 : 0}:${userState.voidCoreShowDbTabWhenEmpty ? 1 : 0}`;
        } else {
            tabSig = `custom:${activeTab}`;
        }

        const targetId = legacyActive ? VOID_CORE_DB_DOCK_ID : DOCK_ID;
        const sig = `v430:${targetId}:${latest.mesId}:${swipeId}:${legacyActive ? 1 : 0}:${styleMode}:${busyEffect}:${isCollapsed ? 1 : 0}:${activeTab}:${visibleTabs.map(t => t.id).join(',')}:${visibleChoices.length}:${tabSig}`;

        const existing = document.querySelector('[data-sw-void-core="1"]');
        if (existing && existing.id === targetId && existing.parentElement === mountHost && existing.getAttribute('data-sw-dock-sig') === sig) {
            this.updateShimmerBar();
            return;
        }

        removeOwnVoidCoreNodes();

        const container = document.createElement('div');
        container.id = targetId;
        container.className = `acu-embedded-options-container sw-void-core-dock sw-v4-dock lilith-embedded-dash dash-style-${styleMode} notranslate${isCollapsed ? ' is-collapsed' : ''}${isBusy ? ' is-busy' : ''}`;
        container.setAttribute('translate', 'no');
        container.setAttribute('data-sw-void-core', '1');
        container.setAttribute('data-sw-dock-sig', sig);
        container.setAttribute('data-mes-id', String(latest.mesId));
        container.setAttribute('data-active-tab', activeTab);
        container.setAttribute('data-tab-count', String(visibleTabs.length));
        container.setAttribute('data-busy-effect', busyEffect);
        container.setAttribute('style', 'margin-top: 8px; width: 100%; clear: both;');

        // Left-to-right top neon thinking light sweep (visible only during .is-busy)
        const topSweep = document.createElement('div');
        topSweep.className = 'sw-vc-top-sweep';
        topSweep.setAttribute('aria-hidden', 'true');

        // Dedicated inline toast line (never crowds the single-line footer toolbar)
        const toastEl = document.createElement('div');
        toastEl.className = 'acu-opt-toast';
        const showToast = (msg, isWarn = false) => {
            toastEl.textContent = msg;
            toastEl.classList.toggle('is-warn', Boolean(isWarn));
            toastEl.classList.add('is-show');
            if (this.toastTimer) clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => {
                this.toastTimer = null;
                toastEl.classList.remove('is-show');
            }, 1800);
        };

        // Top 1:1 Original Lilith Frosted Bar: [42px Avatar] 虚空核心 | VOID 🧠 CORE | 选项(4) 着色 数据库
        // Zero .is-compact icon dots, zero chevron — full normal-size clear Chinese pills
        const headerBar = document.createElement('div');
        headerBar.className = `sw-vc-header acu-opt-ctrl-bar${isBusy ? ' is-busy' : ''}`;
        const avatarUrl = resolveCurrentCharAvatarUrl();
        const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);

        const tabPillsHtml = visibleTabs.map(tab => {
            const isActive = activeTab === tab.id;
            const iconHtml = `<span class="sw-vc-pill-ico" aria-hidden="true">${esc(tab.icon)}</span>`;
            const labelHtml = tab.id === 'database'
                ? '<span class="sw-vc-pill-txt">数据<span class="sw-vc-lbl-extra">库</span></span>'
                : `<span class="sw-vc-pill-txt">${esc(tab.label)}</span>`;
            return `<button type="button" class="sw-vc-tab-pill${isActive ? ' is-active' : ''}" data-vc-tab="${esc(tab.id)}" title="${esc(tab.title)}">${iconHtml}${labelHtml}</button>`;
        }).join('');

        // 1:1 Original Lilith Dual-Row Bar + In-Place Zero-Ring Morphing Brain (B2-A / B2-B) + Right Fold Chevron Button
        headerBar.innerHTML = `
            <div class="sw-vc-morph-slot" role="button" tabindex="0" title="${isCollapsed ? '点击展开虚空核心' : '点击折叠虚空核心'}">
                <div class="dash-avatar-circle sw-vc-avatar" style="background-image: url('${esc(avatarUrl)}'), url('${esc(fallbackUrl)}');"></div>
                <div class="sw-vc-brain-stage" aria-hidden="true">
                    <span class="sw-vc-brain-box">
                        <span class="sw-vc-brain-glyph sw-vc-brain-chroma">🧠</span>
                    </span>
                </div>
            </div>
            <div class="sw-vc-main-col">
                <div class="sw-vc-title-row">
                    <span class="dash-header-text sw-vc-title">虚空核心</span>
                    <span class="sw-vc-sub-tag">${isBusy ? 'THINKING…' : '(VOID_CORE)'}</span>
                </div>
                <div class="sw-vc-tab-bar">${tabPillsHtml}</div>
            </div>
            <button type="button" class="sw-vc-fold-btn" aria-label="${isCollapsed ? '展开虚空核心' : '收起虚空核心'}" aria-expanded="${isCollapsed ? 'false' : 'true'}" title="${isCollapsed ? '点击展开虚空核心' : '点击收起虚空核心'}">
                <span class="sw-vc-fold-chevron" aria-hidden="true">${isCollapsed ? '▾' : '▴'}</span>
            </button>
        `;

        const toggleCollapse = () => {
            const nextCollapsed = !Boolean(userState.voidCoreCollapsed);
            if (nextCollapsed) {
                this.cfgOpen = false;
                this.openVisualSlotIdx = -1;
            }
            userState.voidCoreCollapsed = nextCollapsed;
            userState.optionDockCollapsed = nextCollapsed;
            saveState();
            ['cfg-vc-collapsed', 'sw-st-vc-collapsed'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.checked = nextCollapsed;
            });
            this.mountOrUpdate();
        };

        // Explicit fold button & header click handler (delegated on headerBar so both real DOM and single-click fold button toggle strictly once)
        headerBar.addEventListener('click', (e) => {
            if (e.target.closest('.sw-vc-tab-pill')) return;
            e.preventDefault?.();
            e.stopPropagation();
            toggleCollapse();
        });

        headerBar.querySelector('.sw-vc-morph-slot')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                toggleCollapse();
            }
        });

        // Smart compact tab pill interaction:
        // - If collapsed: expand and switch to clicked tab
        // - If expanded & clicking another tab: switch tab
        // - If expanded & clicking already-active tab: collapse cleanly
        headerBar.querySelectorAll('.sw-vc-tab-pill[data-vc-tab]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const nextTab = btn.dataset.vcTab;
                if (!isCollapsed && activeTab === nextTab) {
                    toggleCollapse();
                    return;
                }
                userState.voidCoreActiveTab = nextTab;
                userState.voidCoreCollapsed = false;
                userState.optionDockCollapsed = false;
                saveState();
                this.mountOrUpdate();
            });
        });

        // Content Body Wrapper
        const wrapper = document.createElement('div');
        wrapper.className = 'acu-opt-content-wrapper sw-vc-body';

        if (!isCollapsed) {
            if (legacyActive) {
                const legacyNote = document.createElement('div');
                legacyNote.className = 'sw-vc-legacy-notice';
                legacyNote.textContent = '当前由预设内置脚本负责染色与选项';
                wrapper.appendChild(legacyNote);
            }

            if (activeTab === 'choices') {
                wrapper.appendChild(this.buildChoicesTab({
                    latest,
                    swipeId,
                    visibleChoices,
                    choiceMeta,
                    showChoices,
                    layout,
                    sendMode,
                    optionCardStyle,
                    slots,
                    enabledSlots,
                    enabledSlotCount,
                    toastEl,
                    showToast,
                }));
            } else if (activeTab === 'colorizer') {
                wrapper.appendChild(this.buildColorizerTab({
                    latest,
                    colorizerMode,
                    optionCardStyle,
                    busyEffect,
                    enableThoughtFold,
                    toastEl,
                    showToast,
                }));
            } else if (activeTab === 'database') {
                wrapper.appendChild(this.buildDatabaseTab({
                    externalData,
                    acuTableIds,
                    hasAcuData,
                    legacyActive,
                    toastEl,
                    showToast,
                }));
            } else {
                const customTab = VOID_CORE_TABS.find(t => t.id === activeTab);
                if (customTab && typeof customTab.render === 'function') {
                    const customNode = customTab.render({ latest, showToast, dock: this });
                    if (customNode) wrapper.appendChild(customNode);
                }
            }
        }

        container.append(topSweep, headerBar, wrapper);
        mountHost.appendChild(container);

        if (this.pendingScrollSlotIdx >= 0) {
            const targetIdx = this.pendingScrollSlotIdx;
            this.pendingScrollSlotIdx = -1;
            const targetCard = container.querySelector(`.acu-cfg-card[data-slot-idx="${targetIdx}"]`);
            if (targetCard && typeof targetCard.scrollIntoView === 'function') {
                try { targetCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch { /* ignore */ }
            }
        }
    },

    buildChoicesTab({
        latest,
        swipeId = null,
        visibleChoices,
        choiceMeta,
        showChoices,
        layout,
        sendMode,
        optionCardStyle,
        slots,
        enabledSlots,
        enabledSlotCount,
        toastEl,
        showToast,
    }) {
        const frag = document.createElement('div');
        frag.className = 'sw-vc-tab-pane sw-vc-pane-choices';

        // Soft non-blocking shimmer status bar
        const shimmerBar = document.createElement('div');
        shimmerBar.className = `sw-fc-shimmer-bar${this.statusState?.busy ? ' is-active' : ''}`;
        shimmerBar.textContent = this.statusState?.busy ? (this.statusState.label || '⚡ 正在解析台词着色与行动选项…') : '';
        frag.appendChild(shimmerBar);

        const styleNum = String(optionCardStyle || 'style_1').replace('style_', '');
        const panel = document.createElement('div');
        panel.className = `acu-option-panel sw-opt-style-${styleNum} ${layout === 'horizontal' ? 'is-horizontal' : 'is-vertical'}`;
        panel.setAttribute('data-count', String(visibleChoices.length || 1));
        panel.setAttribute('data-card-style', optionCardStyle);

        if (!showChoices) {
            const hint = document.createElement('div');
            hint.className = 'acu-opt-empty-hint';
            hint.textContent = '行动选项模块当前已关闭，可在下方勾选「启用」随时恢复。';
            panel.appendChild(hint);
        } else if (visibleChoices.length > 0) {
            visibleChoices.forEach((choiceText, idx) => {
                const meta = resolveChoiceVisualMeta(idx, choiceMeta, enabledSlots);
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'acu-opt-btn';
                btn.style.setProperty('--opt-c', meta.color);
                btn.setAttribute('data-opt-idx', String(idx));
                btn.innerHTML = `
                    <span class="sw-opt-emoji-wrap" data-emoji="${esc(meta.emoji)}" aria-hidden="true"><span class="sw-opt-emoji">${esc(meta.emoji)}</span></span>
                    <span class="sw-opt-short-tag">${esc(meta.short)}</span>
                    <span class="sw-opt-text">${esc(choiceText)}</span>
                `;
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const mode = userState.optionDockSendMode === 'send' ? 'send' : 'fill';
                    assistantManager.sendToSillyTavern(choiceText, mode === 'send');
                    showToast(mode === 'send' ? '已发送行动指令' : '已填入输入框');
                });
                panel.appendChild(btn);
            });
        } else {
            const hint = document.createElement('div');
            hint.className = 'acu-opt-empty-hint';
            const floorErr = FastChannel.getLastFloorError(latest.mesId, swipeId);
            hint.textContent = this.statusState?.busy
                ? '正在解析本楼行动选项…'
                : (floorErr
                    ? `本楼快通道未完成（${floorErr}），可点击下方「🔄 重抽选项」重试。`
                    : '本楼尚未生成行动选项，可点击下方「🔄 重抽选项」立即生成。');
            panel.appendChild(hint);
        }
        frag.appendChild(panel);

        // Clean 5-item single-line footer bar (zero wrap at 394px & 360px, no ➕自定义)
        const footerBar = document.createElement('div');
        footerBar.className = 'acu-opt-footer-bar';

        const enableToggle = document.createElement('label');
        enableToggle.className = 'sw-vc-inline-toggle sw-foot-toggle';
        enableToggle.innerHTML = `<input type="checkbox" class="sw-vc-choices-enable" ${showChoices ? 'checked' : ''} /><span>启用<span class="sw-foot-extra">选项</span></span>`;
        enableToggle.querySelector('input')?.addEventListener('change', (e) => {
            e.stopPropagation();
            userState.enableActionChoices = e.target.checked;
            saveState();
            const c1 = document.getElementById('cfg-enable-choices'); if (c1) c1.checked = userState.enableActionChoices;
            const c2 = document.getElementById('sw-st-enable-choices'); if (c2) c2.checked = userState.enableActionChoices;
            this.mountOrUpdate();
        });

        const layoutBtn = document.createElement('button');
        layoutBtn.type = 'button';
        layoutBtn.className = 'acu-opt-foot-btn';
        layoutBtn.textContent = layout === 'horizontal' ? '▦ 双列' : '☰ 单列';
        layoutBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionDockLayout = userState.optionDockLayout === 'horizontal' ? 'vertical' : 'horizontal';
            saveState();
            this.mountOrUpdate();
        });

        const modeBtn = document.createElement('button');
        modeBtn.type = 'button';
        modeBtn.className = `acu-opt-foot-btn${sendMode === 'send' ? ' is-active' : ''}`;
        modeBtn.textContent = sendMode === 'send' ? '⚡ 直发' : '填入框';
        modeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionDockSendMode = userState.optionDockSendMode === 'send' ? 'fill' : 'send';
            saveState();
            this.mountOrUpdate();
        });

        const rerollChoicesBtn = document.createElement('button');
        rerollChoicesBtn.type = 'button';
        rerollChoicesBtn.className = 'acu-opt-foot-btn';
        rerollChoicesBtn.innerHTML = '<span>🔄 重抽<span class="sw-foot-extra">选项</span></span>';
        rerollChoicesBtn.title = '仅为当前楼层重新生成行动选项';
        rerollChoicesBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            showToast('正在重抽行动选项…');
            const res = await FastChannel.runForFloor(latest.mesId, { mode: 'choices', force: true });
            if (!res) showToast('请先在设置页配置快通道 API', true);
            else showToast('已刷新行动选项');
            this.mountOrUpdate();
        });

        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = `acu-opt-foot-btn${this.cfgOpen ? ' is-open' : ''}`;
        cfgBtn.innerHTML = `<span>⚙ 倾向<span class="sw-foot-extra">设置</span>(${enabledSlotCount}/${slots.length})</span>`;
        cfgBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.cfgOpen = !this.cfgOpen;
            if (!this.cfgOpen) this.openVisualSlotIdx = -1;
            this.mountOrUpdate();
        });

        footerBar.append(enableToggle, layoutBtn, modeBtn, rerollChoicesBtn, cfgBtn);
        frag.appendChild(footerBar);
        frag.appendChild(toastEl);

        if (this.cfgOpen) {
            frag.appendChild(this.buildTendencyDrawer(optionCardStyle, showToast));
        }

        return frag;
    },

    buildColorizerTab({ latest, colorizerMode, optionCardStyle, busyEffect, enableThoughtFold, toastEl, showToast }) {
        const frag = document.createElement('div');
        frag.className = 'sw-vc-tab-pane sw-vc-pane-colorizer';

        const shimmerBar = document.createElement('div');
        shimmerBar.className = `sw-fc-shimmer-bar${this.statusState?.busy ? ' is-active' : ''}`;
        shimmerBar.textContent = this.statusState?.busy ? (this.statusState.label || '⚡ 正在解析本楼角色着色与行动选项…') : '';
        frag.appendChild(shimmerBar);

        const ctrlBox = document.createElement('div');
        ctrlBox.className = 'sw-vc-colorizer-controls';
        ctrlBox.innerHTML = `
            <div class="sw-vc-color-top-row">
                <label class="sw-vc-inline-toggle">
                    <input type="checkbox" class="sw-vc-col-enable" ${userState.enableProseColorizer !== false ? 'checked' : ''} />
                    <span>启用正文角色打标着色</span>
                </label>
                <button type="button" class="acu-opt-foot-btn sw-vc-rerun-color">⚡ 重新渲染本楼（着色+选项）</button>
            </div>
            <label class="sw-vc-inline-toggle">
                <input type="checkbox" class="sw-vc-thought-fold" ${enableThoughtFold ? 'checked' : ''} />
                <span>🎭 启用角色表里心声点击展开渲染</span>
            </label>
            <div class="sw-vc-color-mode-row">
                <span class="sw-style-label">运行模式</span>
                <select class="sw-vc-color-mode-sel">
                    ${Object.entries(COLORIZER_MODE_META).map(([k, v]) => `<option value="${k}" ${colorizerMode === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                </select>
            </div>
            <div class="sw-vc-color-mode-row">
                <span class="sw-style-label">选项条样式</span>
                <select class="sw-vc-opt-style-sel">
                    ${Object.entries(OPTION_CARD_STYLE_META).map(([k, v]) => `<option value="${k}" ${optionCardStyle === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                </select>
            </div>
            <div class="sw-vc-color-mode-row">
                <span class="sw-style-label">思考动效方案</span>
                <div style="display:flex; align-items:center; gap:5px; flex:1; min-width:150px;">
                    <select class="sw-vc-busy-effect-sel" style="flex:1; min-width:0;">
                        ${Object.entries(VOID_CORE_BUSY_EFFECT_META).map(([k, v]) => `<option value="${k}" ${busyEffect === k ? 'selected' : ''}>${esc(v.short)}</option>`).join('')}
                    </select>
                    <button type="button" class="acu-opt-foot-btn sw-vc-busy-preview-btn" title="试播当前思考动效 3.2 秒">▶ 预览</button>
                </div>
            </div>
        `;

        ctrlBox.querySelector('.sw-vc-col-enable')?.addEventListener('change', (e) => {
            e.stopPropagation();
            userState.enableProseColorizer = e.target.checked;
            saveState();
            const c1 = document.getElementById('cfg-enable-colorizer'); if (c1) c1.checked = userState.enableProseColorizer;
            const c2 = document.getElementById('sw-st-enable-colorizer'); if (c2) c2.checked = userState.enableProseColorizer;
            if (userState.enableProseColorizer) ProseColorizer.renderAllFloors();
            else ProseColorizer.clearAllFloors();
            this.mountOrUpdate();
        });

        ctrlBox.querySelector('.sw-vc-thought-fold')?.addEventListener('change', (e) => {
            e.stopPropagation();
            userState.enableThoughtFold = e.target.checked;
            saveState();
            syncThoughtFoldCheckboxes(userState.enableThoughtFold);
            syncThoughtFoldPrompt();
            ProseColorizer.renderAllFloors();
            showToast(userState.enableThoughtFold ? '已开启角色表里心声点击展开' : '已关闭表里心声折叠（已还原纯行内渲染）');
            this.mountOrUpdate();
        });

        ctrlBox.querySelector('.sw-vc-color-mode-sel')?.addEventListener('change', (e) => {
            e.stopPropagation();
            userState.colorizerMode = e.target.value;
            saveState();
            const c1 = document.getElementById('cfg-colorizer-mode'); if (c1) c1.value = userState.colorizerMode;
            const c2 = document.getElementById('sw-st-colorizer-mode'); if (c2) c2.value = userState.colorizerMode;
            ProseColorizer.renderAllFloors();
            showToast('已切换着色运行模式');
            this.mountOrUpdate();
        });

        ctrlBox.querySelector('.sw-vc-opt-style-sel')?.addEventListener('change', (e) => {
            e.stopPropagation();
            userState.optionCardStyle = e.target.value;
            saveState();
            syncOptionCardStyleSelects(userState.optionCardStyle);
            showToast(`已切换：${OPTION_CARD_STYLE_META[userState.optionCardStyle]?.short || ''}`);
            this.mountOrUpdate();
        });

        ctrlBox.querySelector('.sw-vc-busy-effect-sel')?.addEventListener('change', (e) => {
            e.stopPropagation();
            const val = VOID_CORE_BUSY_EFFECT_META[e.target.value] ? e.target.value : 'b2_bar_reflect';
            userState.voidCoreBusyEffect = val;
            saveState();
            syncBusyEffectSelects(val);
            showToast(`已切换：${VOID_CORE_BUSY_EFFECT_META[val].short}`);
            this.mountOrUpdate();
        });

        ctrlBox.querySelector('.sw-vc-busy-preview-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.previewBusyEffect(3200);
            showToast('正在预览虚空核心思考动效（3.2 秒后自动恢复）');
        });

        ctrlBox.querySelector('.sw-vc-rerun-color')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            showToast('正在重新渲染本楼（着色+选项）…');
            const res = await FastChannel.runForFloor(latest.mesId, { mode: 'both', force: true });
            if (!res) showToast('已回退本地预染（请检查快通道 API）', true);
            else showToast('已完成本楼着色与行动选项渲染');
            ProseColorizer.renderFloor(latest.mesId);
            this.mountOrUpdate();
        });

        ctrlBox.appendChild(toastEl);
        frag.appendChild(ctrlBox);

        // Reuse full layered palette drawer inline inside the Colorizer tab
        frag.appendChild(this.buildStyleDrawer(showToast, { embeddedInTab: true }));
        return frag;
    },

    buildDatabaseTab({ externalData, acuTableIds, hasAcuData, legacyActive, toastEl, showToast }) {
        const frag = document.createElement('div');
        frag.className = 'sw-vc-tab-pane sw-vc-pane-database';

        if (!hasAcuData) {
            frag.innerHTML = `
                <div class="sw-vc-db-empty">
                    <div class="sw-vc-db-empty-title">📊 未检测到 ACU 实时数据库表格</div>
                    <div class="sw-vc-db-empty-desc">
                        当前角色卡或会话未挂载 <code>AutoCardUpdaterAPI</code> 数据表；一旦检测到数据表将自动在此展示汇总看板与单表编辑器。
                    </div>
                    <div class="sw-vc-db-empty-actions">
                        <label class="sw-vc-inline-toggle">
                            <input type="checkbox" class="sw-vc-db-keep-tab" ${userState.voidCoreShowDbTabWhenEmpty ? 'checked' : ''} />
                            <span>底栏常驻显示数据库页签</span>
                        </label>
                        <label class="sw-vc-inline-toggle">
                            <input type="checkbox" class="sw-vc-db-inject-toggle" ${userState.injectDashboard ? 'checked' : ''} />
                            <span>底栏挂载数据库看板</span>
                        </label>
                    </div>
                </div>
            `;
            frag.querySelector('.sw-vc-db-keep-tab')?.addEventListener('change', (e) => {
                e.stopPropagation();
                userState.voidCoreShowDbTabWhenEmpty = e.target.checked;
                saveState();
                this.mountOrUpdate();
            });
            frag.querySelector('.sw-vc-db-inject-toggle')?.addEventListener('change', (e) => {
                e.stopPropagation();
                userState.injectDashboard = e.target.checked;
                saveState();
                const c1 = document.getElementById('cfg-inner-inject-dash'); if (c1) c1.checked = userState.injectDashboard;
                const c2 = document.getElementById('sw-st-inject-dash'); if (c2) c2.checked = userState.injectDashboard;
                this.mountOrUpdate();
            });
            return frag;
        }

        if (this.dbActiveTableId !== 'dashboard' && !externalData[this.dbActiveTableId]) {
            this.dbActiveTableId = 'dashboard';
        }

        const subTabs = document.createElement('div');
        subTabs.className = 'sw-vc-db-subtabs';
        subTabs.innerHTML = `
            <button type="button" class="acu-opt-foot-btn ${this.dbActiveTableId === 'dashboard' ? 'is-active' : ''}" data-db-table="dashboard">汇总看板</button>
            ${acuTableIds.map(id => `<button type="button" class="acu-opt-foot-btn ${this.dbActiveTableId === id ? 'is-active' : ''}" data-db-table="${esc(id)}">${esc(externalData[id]?.name || id)}</button>`).join('')}
        `;
        subTabs.querySelectorAll('[data-db-table]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.dbActiveTableId = btn.dataset.dbTable || 'dashboard';
                this.mountOrUpdate();
            });
        });

        const body = document.createElement('div');
        body.className = 'sw-vc-db-content dash-content-wrapper';
        const innerHtml = this.dbActiveTableId === 'dashboard'
            ? (InnerWorldManager.renderDashboard(externalData, null, { showSwitcher: false }) || '<div class="acu-opt-empty-hint">暂无可汇总的表格字段</div>')
            : InnerWorldManager.renderSingleTable(this.dbActiveTableId, externalData[this.dbActiveTableId]);
        body.innerHTML = innerHtml;

        const notifyBubble = (m, c) => window.SigeaWorld?.UIManager?.showBubble?.(m, c);
        const notifyStatus = (m) => showToast(m);
        InnerWorldManager.bindEvents(body, notifyBubble, notifyStatus);

        const footer = document.createElement('div');
        footer.className = 'acu-opt-footer-bar';
        footer.innerHTML = `
            <label class="sw-vc-inline-toggle">
                <input type="checkbox" class="sw-vc-db-keep-tab" ${userState.voidCoreShowDbTabWhenEmpty ? 'checked' : ''} />
                <span>常驻数据库页签</span>
            </label>
            <button type="button" class="acu-opt-foot-btn sw-vc-db-refresh">↻ 刷新数据</button>
        `;
        footer.querySelector('.sw-vc-db-keep-tab')?.addEventListener('change', (e) => {
            e.stopPropagation();
            userState.voidCoreShowDbTabWhenEmpty = e.target.checked;
            saveState();
        });
        footer.querySelector('.sw-vc-db-refresh')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.mountOrUpdate();
            showToast('已刷新数据库看板');
        });

        frag.append(subTabs, body, footer, toastEl);
        return frag;
    },

    buildTendencyDrawer(optionCardStyle, showToast) {
        const drawer = document.createElement('div');
        drawer.className = 'acu-opt-cfg-drawer is-open';

        const slots = getOptionSlots();
        const enabledCount = slots.filter(s => s.enabled).length;
        const activePackId = findMatchedPresetPackId(slots);
        const activePrefixCount = getMatchedPrefixCount(slots);
        const styleLabels = {
            style_1: '样式1·左色带(默认)',
            style_2: '样式2·白字彩边',
            style_3: '样式3·染色短签',
            style_4: '样式4·双线紧凑',
        };

        drawer.innerHTML = `
            <div class="acu-cfg-head">
                <div class="acu-cfg-head-left">
                    <span class="acu-cfg-title">行动选项生成设置</span>
                    <span class="acu-cfg-badge">已开 ${enabledCount}/${slots.length} 项（下轮生效）</span>
                </div>
                <div class="acu-cfg-head-actions">
                    <button type="button" class="acu-cfg-mini-btn" data-act="reset-slots">↺ 恢复默认</button>
                    <button type="button" class="acu-cfg-mini-btn" data-act="close-cfg">✕ 收起</button>
                </div>
            </div>

            <div class="acu-cfg-pack-bar">
                <span class="acu-cfg-sub-label">📦 一键套用组合预设包</span>
                <div class="acu-cfg-pack-grid">
                    ${OPTION_PRESET_PACKS.map(pk => `
                        <button type="button" class="acu-cfg-pack-btn${activePackId === pk.id ? ' is-active' : ''}" data-pack="${esc(pk.id)}" title="${esc(pk.name)}">${esc(pk.name)}</button>
                    `).join('')}
                </div>
            </div>

            <div class="acu-cfg-count-bar">
                <span class="acu-cfg-sub-label">快捷启用条数（前 N 项）</span>
                <div class="acu-cfg-count-btns">
                    ${[2, 3, 4, 5, 6].map(n => `
                        <button type="button" class="acu-cfg-count-btn${activePrefixCount === n ? ' is-active' : ''}" data-quick-count="${n}">${n}</button>
                    `).join('')}
                </div>
            </div>

            <div class="acu-cfg-style-bar">
                <span class="acu-cfg-sub-label">🎨 选项条外观样式</span>
                <div class="acu-cfg-style-btns">
                    ${Object.keys(OPTION_CARD_STYLE_META).map(k => `
                        <button type="button" class="acu-cfg-style-btn${optionCardStyle === k ? ' is-active' : ''}" data-opt-style="${esc(k)}">${esc(styleLabels[k] || OPTION_CARD_STYLE_META[k].label)}</button>
                    `).join('')}
                </div>
            </div>

            <div class="acu-cfg-list">
                ${slots.map((slot, idx) => {
                    const isVisualOpen = this.openVisualSlotIdx === idx;
                    const canDelete = idx >= 6 || slot.custom === true;
                    return `
                        <div class="acu-cfg-card${slot.enabled ? '' : ' is-off'}" data-slot-idx="${idx}" data-slot-id="${esc(slot.id)}" data-slot-custom="${slot.custom ? '1' : '0'}" data-slot-enabled="${slot.enabled ? '1' : '0'}" style="border-left: 3px solid ${esc(slot.color)};">
                            <div class="acu-cfg-card-top">
                                <button type="button" class="acu-cfg-toggle${slot.enabled ? ' is-on' : ''}" data-toggle-slot="${idx}" aria-pressed="${slot.enabled ? 'true' : 'false'}">${slot.enabled ? '✓ 开启' : '关闭'}</button>
                                <span class="acu-cfg-idx">#${idx + 1}</span>
                                <button type="button" class="acu-cfg-visual-btn${isVisualOpen ? ' is-open' : ''}" data-toggle-visual="${idx}" title="点击设置此项图标 Emoji 与渲染颜色">
                                    <span class="acu-cfg-vis-em">${esc(slot.emoji)}</span>
                                    <span class="acu-cfg-vis-dot" style="background:${esc(slot.color)};"></span>
                                </button>
                                <input type="text" class="acu-cfg-label-input" value="${esc(slot.label)}" placeholder="倾向名称" />
                                <select class="acu-cfg-tpl-select" title="从内置倾向库套用">
                                    <option value="">📚 内置倾向库...</option>
                                    ${OPTION_TENDENCY_LIBRARY.map(t => `<option value="${esc(t.id)}">${esc(t.emoji)} ${esc(t.label)}</option>`).join('')}
                                </select>
                                ${canDelete ? `<button type="button" class="acu-cfg-mini-btn is-danger" data-del-slot="${idx}">删除</button>` : ''}
                            </div>
                            ${isVisualOpen ? `
                                <div class="acu-cfg-visual-drawer" data-visual-for="${idx}">
                                    <div class="acu-cfg-vis-row">
                                        <span class="acu-cfg-vis-lbl">图标 Emoji：</span>
                                        <div class="acu-cfg-vis-items">
                                            ${OPTION_EMOJI_PALETTE.slice(0, 10).map(em => `<button type="button" class="sw-mini-emoji-btn${slot.emoji === em ? ' is-active' : ''}" data-slot-pick-emoji="${esc(em)}">${esc(em)}</button>`).join('')}
                                            <input type="text" class="acu-cfg-emoji-input" value="${esc(slot.emoji)}" maxlength="4" title="手动输入 Emoji" />
                                        </div>
                                    </div>
                                    <div class="acu-cfg-vis-row">
                                        <span class="acu-cfg-vis-lbl">渲染颜色：</span>
                                        <div class="acu-cfg-vis-items">
                                            ${OPTION_COLOR_SWATCHES.map(c => `<button type="button" class="sw-mini-color-dot${slot.color.toLowerCase() === c.toLowerCase() ? ' is-active' : ''}" data-slot-pick-color="${esc(c)}" style="background:${esc(c)};" title="${esc(c)}"></button>`).join('')}
                                            <input type="color" class="acu-cfg-color-input" value="${esc(slot.color)}" title="自定义颜色" />
                                        </div>
                                    </div>
                                </div>
                            ` : ''}
                            <textarea class="acu-cfg-prompt-input" rows="2" placeholder="输入该选项槽位的生成方向提示词（支持 {{user}}）...">${esc(slot.prompt)}</textarea>
                        </div>
                    `;
                }).join('')}
            </div>

            <button type="button" class="acu-cfg-add-btn" data-act="add-slot">➕ 添加选项预设条</button>
        `;

        const commitSlots = () => {
            const curSlots = getOptionSlots();
            const next = [];
            drawer.querySelectorAll('.acu-cfg-card').forEach((card, idx) => {
                const prev = curSlots[idx] || {};
                const en = card.dataset.slotEnabled === '1';
                const lbl = String(card.querySelector('.acu-cfg-label-input')?.value || '').trim() || `方向 ${idx + 1}`;
                const prm = String(card.querySelector('.acu-cfg-prompt-input')?.value || '').trim();
                const emInp = card.querySelector('.acu-cfg-emoji-input');
                const colInp = card.querySelector('.acu-cfg-color-input');
                const emoji = String(emInp ? emInp.value : (prev.emoji || '')).trim() || OPTION_EMOJI_PALETTE[idx % OPTION_EMOJI_PALETTE.length];
                const rawColor = String(colInp ? colInp.value : (prev.color || '')).trim();
                const color = /^#[0-9a-f]{6}$/i.test(rawColor) ? rawColor : (prev.color || OPTION_COLOR_SWATCHES[idx % OPTION_COLOR_SWATCHES.length]);
                next.push({
                    index: idx + 1,
                    id: card.dataset.slotId || prev.id || `sw-opt-${idx + 1}`,
                    enabled: en,
                    custom: card.dataset.slotCustom === '1',
                    templateId: prev.templateId || '',
                    label: lbl,
                    short: lbl.slice(0, 2),
                    emoji,
                    color,
                    prompt: prm,
                });
            });
            userState.optionSlots = next;
            saveState();
        };

        drawer.querySelector('[data-act="close-cfg"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.cfgOpen = false;
            this.openVisualSlotIdx = -1;
            this.mountOrUpdate();
        });

        drawer.querySelector('[data-act="reset-slots"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionSlots = cloneDefaultOptionSlots();
            this.openVisualSlotIdx = -1;
            saveState();
            showToast('已恢复默认 4+2 选项预设');
            this.mountOrUpdate();
        });

        drawer.querySelectorAll('.acu-cfg-pack-btn[data-pack]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const pack = OPTION_PRESET_PACKS.find(p => p.id === btn.dataset.pack);
                if (!pack) return;
                userState.optionSlots = pack.slots.map((s, idx) => ({
                    index: idx + 1,
                    id: `sw-opt-${idx + 1}`,
                    ...s,
                }));
                this.openVisualSlotIdx = -1;
                saveState();
                showToast(`已套用：${pack.name}`);
                this.mountOrUpdate();
            });
        });

        drawer.querySelectorAll('[data-quick-count]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const n = parseInt(btn.dataset.quickCount, 10);
                if (!Number.isFinite(n) || n < 1) return;
                const cur = getOptionSlots();
                userState.optionSlots = cur.map((s, idx) => ({
                    ...s,
                    index: idx + 1,
                    enabled: idx < n,
                }));
                saveState();
                showToast(`已快捷启用前 ${n} 项`);
                this.mountOrUpdate();
            });
        });

        drawer.querySelectorAll('[data-opt-style]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const nextStyle = btn.dataset.optStyle;
                if (!OPTION_CARD_STYLE_META[nextStyle]) return;
                userState.optionCardStyle = nextStyle;
                saveState();
                syncOptionCardStyleSelects(nextStyle);
                showToast(`已切换：${styleLabels[nextStyle] || OPTION_CARD_STYLE_META[nextStyle].short}`);
                this.mountOrUpdate();
            });
        });

        drawer.querySelectorAll('.acu-cfg-card').forEach(card => {
            const idx = parseInt(card.dataset.slotIdx, 10);

            card.querySelector('[data-toggle-slot]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const cur = getOptionSlots();
                if (!cur[idx]) return;
                cur[idx] = { ...cur[idx], enabled: !cur[idx].enabled };
                userState.optionSlots = cur;
                saveState();
                this.mountOrUpdate();
            });

            card.querySelector('[data-toggle-visual]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.openVisualSlotIdx = this.openVisualSlotIdx === idx ? -1 : idx;
                this.mountOrUpdate();
            });

            card.querySelector('.acu-cfg-label-input')?.addEventListener('change', commitSlots);
            card.querySelector('.acu-cfg-prompt-input')?.addEventListener('change', commitSlots);

            card.querySelector('.acu-cfg-emoji-input')?.addEventListener('change', (e) => {
                const cur = getOptionSlots();
                if (!cur[idx]) return;
                const val = String(e.target.value || '').trim();
                cur[idx] = { ...cur[idx], emoji: val || cur[idx].emoji };
                userState.optionSlots = cur;
                saveState();
                this.mountOrUpdate();
            });

            card.querySelector('.acu-cfg-color-input')?.addEventListener('change', (e) => {
                const cur = getOptionSlots();
                if (!cur[idx]) return;
                cur[idx] = { ...cur[idx], color: e.target.value };
                userState.optionSlots = cur;
                saveState();
                this.mountOrUpdate();
            });

            card.querySelectorAll('[data-slot-pick-emoji]').forEach(eb => {
                eb.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const cur = getOptionSlots();
                    if (!cur[idx]) return;
                    cur[idx] = { ...cur[idx], emoji: eb.dataset.slotPickEmoji };
                    userState.optionSlots = cur;
                    saveState();
                    this.mountOrUpdate();
                });
            });

            card.querySelectorAll('[data-slot-pick-color]').forEach(cb => {
                cb.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const cur = getOptionSlots();
                    if (!cur[idx]) return;
                    cur[idx] = { ...cur[idx], color: cb.dataset.slotPickColor };
                    userState.optionSlots = cur;
                    saveState();
                    this.mountOrUpdate();
                });
            });

            card.querySelector('.acu-cfg-tpl-select')?.addEventListener('change', (e) => {
                const picked = OPTION_TENDENCY_LIBRARY.find(t => t.id === e.target.value);
                e.target.value = '';
                if (!picked) return;
                const cur = getOptionSlots();
                if (!cur[idx]) return;
                cur[idx] = {
                    ...cur[idx],
                    templateId: picked.id,
                    label: picked.label,
                    short: picked.short || picked.label.slice(0, 2),
                    emoji: picked.emoji,
                    color: picked.color,
                    prompt: picked.prompt,
                };
                userState.optionSlots = cur;
                saveState();
                showToast(`已套用内置倾向：${picked.emoji} ${picked.label}`);
                this.mountOrUpdate();
            });

            card.querySelector('[data-del-slot]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const cur = getOptionSlots();
                if (cur.length <= 1 || Number.isNaN(idx)) return;
                cur.splice(idx, 1);
                userState.optionSlots = cur.map((s, i) => ({ ...s, index: i + 1 }));
                if (this.openVisualSlotIdx === idx) this.openVisualSlotIdx = -1;
                else if (this.openVisualSlotIdx > idx) this.openVisualSlotIdx -= 1;
                saveState();
                showToast('已删除该选项预设条');
                this.mountOrUpdate();
            });
        });

        drawer.querySelector('[data-act="add-slot"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const cur = getOptionSlots();
            if (cur.length >= 20) {
                showToast('最多支持 20 条行动选项预设', true);
                return;
            }
            const nextNum = cur.length + 1;
            const em = OPTION_EMOJI_PALETTE[(nextNum - 1) % OPTION_EMOJI_PALETTE.length] || '✨';
            const col = OPTION_COLOR_SWATCHES[(nextNum - 1) % OPTION_COLOR_SWATCHES.length] || '#38bdf8';
            cur.push({
                index: nextNum,
                id: `sw-opt-custom-${Date.now().toString(36)}`,
                enabled: true,
                custom: true,
                templateId: '',
                label: `自定义倾向 ${nextNum}`,
                short: `自定`,
                emoji: em,
                color: col,
                prompt: '以第三人称写 {{user}} 展现该倾向的具体肢体动作，并自然附带半句符合人物语气的简短口语台词。',
            });
            userState.optionSlots = cur;
            this.openVisualSlotIdx = cur.length - 1;
            this.pendingScrollSlotIdx = cur.length - 1;
            saveState();
            showToast(`已新增第 #${nextNum} 条选项预设（可随时修改图标、颜色与提示词）`);
            this.mountOrUpdate();
        });

        return drawer;
    },

    buildStyleDrawer(showToast, { embeddedInTab = false } = {}) {
        const drawer = document.createElement('div');
        drawer.className = `acu-opt-style-drawer is-open${embeddedInTab ? ' is-tab-embedded' : ''}`;

        const prefs = getColorizerPrefs();
        const appearedRoles = ProseColorizer.getLatestFloorAppearedRoles();
        const factions = getAllPaletteFactions();
        const allEntries = getAllPaletteEntries();

        if (!this.selectedStyleRole) {
            this.selectedStyleRole = appearedRoles[0] || '奎茵';
        }

        const filteredEntries = allEntries.filter(e => {
            if (this.selectedStyleFaction !== '__all__' && e.faction !== this.selectedStyleFaction) return false;
            if (this.styleSearchQuery) {
                const q = this.styleSearchQuery.toLowerCase();
                return e.name.toLowerCase().includes(q) || (e.fullName || '').toLowerCase().includes(q) || e.aliases.some(a => a.toLowerCase().includes(q));
            }
            return true;
        }).slice(0, 36);

        const activePal = resolveRolePalette(this.selectedStyleRole);

        drawer.innerHTML = `
            <div class="acu-cfg-head">
                <div class="acu-cfg-head-left">
                    <span class="acu-cfg-title">🎨 全角色分层配色微调盘</span>
                    <span class="acu-cfg-badge">${allEntries.length} 名已建档</span>
                </div>
                ${embeddedInTab ? '' : '<button type="button" class="acu-opt-foot-btn" data-act="close-style">收起</button>'}
            </div>

            <div class="sw-style-row">
                <span class="sw-style-label">渲染样式</span>
                <div class="sw-style-pills">
                    ${Object.entries(RENDER_MODE_META).map(([k, v]) =>
                        `<button type="button" class="acu-opt-foot-btn ${prefs.renderMode === k ? 'is-active' : ''}" data-render-mode="${k}" title="${esc(v.desc)}">${esc(v.label)}</button>`
                    ).join('')}
                </div>
            </div>

            <label class="sw-style-sync-label">
                <input type="checkbox" class="sw-style-sync-bubble" ${prefs.syncBubbleColor ? 'checked' : ''} />
                <span>同步将角色主色用于伴生吐槽气泡代表色</span>
            </label>

            ${appearedRoles.length > 0 ? `
                <div class="sw-style-section">
                    <div class="sw-style-sec-title">✨ 本楼出场角色快捷调色芯片</div>
                    <div class="sw-style-chip-grid">
                        ${appearedRoles.map(r => {
                            const p = resolveRolePalette(r);
                            return `<button type="button" class="sw-role-chip ${this.selectedStyleRole === p.name ? 'is-selected' : ''}" data-pick-role="${esc(p.name)}" style="--chip-c1:${esc(p.c1 || '#38BDF8')};">
                                <span class="sw-role-chip-dot" style="background:${esc(p.c1 || '#38BDF8')};"></span>
                                <span>${esc(p.name)}</span>
                                <span class="sw-role-chip-tier">${esc(p.tier)}</span>
                            </button>`;
                        }).join('')}
                    </div>
                </div>
            ` : ''}

            <div class="sw-style-filter-row">
                <select class="sw-style-faction-sel">
                    <option value="__all__">全部阵营 (${allEntries.length})</option>
                    ${factions.map(f => `<option value="${esc(f.faction)}" ${this.selectedStyleFaction === f.faction ? 'selected' : ''}>${esc(f.faction)} (${f.count})</option>`).join('')}
                </select>
                <input type="text" class="sw-style-search" value="${esc(this.styleSearchQuery)}" placeholder="搜索角色名/别名…" />
            </div>

            <div class="sw-style-chip-grid sw-style-scroll-grid">
                ${filteredEntries.map(e => {
                    const p = resolveRolePalette(e.name);
                    return `<button type="button" class="sw-role-chip ${this.selectedStyleRole === p.name ? 'is-selected' : ''}" data-pick-role="${esc(p.name)}" style="--chip-c1:${esc(p.c1)};">
                        <span class="sw-role-chip-dot" style="background:${esc(p.c1)};"></span>
                        <span>${esc(p.name)}</span>
                        <span class="sw-role-chip-tier">${esc(p.tier)}</span>
                    </button>`;
                }).join('') || '<span style="font-size:11px; color:#64748b;">未找到匹配角色</span>'}
            </div>

            <div class="sw-style-editor-card">
                <div class="sw-style-editor-head">
                    <span>正在调色：<b>${esc(activePal.name)}</b> <small>(${esc(activePal.tier)} · ${esc(activePal.faction || '')})</small></span>
                    <button type="button" class="acu-opt-foot-btn" data-act="reset-role">恢复默认</button>
                </div>
                <div class="sw-style-preview-box">
                    <span class="sw-colored-span sw-tier-${esc(activePal.tier.toLowerCase())} sw-mode-${esc(activePal.renderMode)} sw-kind-dialogue" style="--sw-c1:${esc(activePal.c1)}; --sw-c2:${esc(activePal.c2)};">
                        ${esc(activePal.name)}：“这就是实时预览的白字彩边与微光质感。”
                    </span>
                </div>
                <div class="sw-style-pickers">
                    <label>主色 c1 <input type="color" class="sw-pick-c1" value="${esc(activePal.c1 || '#38BDF8')}" /></label>
                    <label>辅色 c2 <input type="color" class="sw-pick-c2" value="${esc(activePal.c2 || '#2563EB')}" /></label>
                    <select class="sw-pick-tier">
                        <option value="T0" ${activePal.tier === 'T0' ? 'selected' : ''}>T0 动态呼吸</option>
                        <option value="T1" ${activePal.tier === 'T1' ? 'selected' : ''}>T1 40%微光</option>
                        <option value="T2" ${activePal.tier === 'T2' ? 'selected' : ''}>T2 20%净光</option>
                    </select>
                </div>
            </div>
        `;

        drawer.querySelector('[data-act="close-style"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.styleOpen = false;
            this.mountOrUpdate();
        });

        drawer.querySelectorAll('[data-render-mode]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                setColorizerRenderMode(btn.dataset.renderMode);
                ProseColorizer.renderAllFloors();
                showToast(`已切换：${RENDER_MODE_META[btn.dataset.renderMode]?.label || ''}`);
                this.mountOrUpdate();
            });
        });

        drawer.querySelector('.sw-style-sync-bubble')?.addEventListener('change', (e) => {
            const p = getColorizerPrefs();
            userState.colorizerPrefs = { ...p, syncBubbleColor: e.target.checked };
            saveState();
            CommentRenderer.renderAllFloors();
            showToast(e.target.checked ? '已联动伴生气泡色' : '已取消气泡色联动');
        });

        const bindRoleChipClicks = (scopeEl) => {
            scopeEl.querySelectorAll('.sw-role-chip[data-pick-role]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.selectedStyleRole = btn.dataset.pickRole;
                    this.mountOrUpdate();
                });
            });
        };
        bindRoleChipClicks(drawer);

        drawer.querySelector('.sw-style-faction-sel')?.addEventListener('change', (e) => {
            this.selectedStyleFaction = e.target.value;
            this.mountOrUpdate();
        });

        // Update search results grid in-place so Android WebView virtual keyboard never drops focus mid-typing
        drawer.querySelector('.sw-style-search')?.addEventListener('input', (e) => {
            this.styleSearchQuery = String(e.target.value || '').trim();
            const grid = drawer.querySelector('.sw-style-scroll-grid');
            if (!grid) return;
            const q = this.styleSearchQuery.toLowerCase();
            const nextList = allEntries.filter(entry => {
                if (this.selectedStyleFaction !== '__all__' && entry.faction !== this.selectedStyleFaction) return false;
                if (q) {
                    return entry.name.toLowerCase().includes(q)
                        || (entry.fullName || '').toLowerCase().includes(q)
                        || entry.aliases.some(a => a.toLowerCase().includes(q));
                }
                return true;
            }).slice(0, 36);
            grid.innerHTML = nextList.map(entry => {
                const p = resolveRolePalette(entry.name);
                return `<button type="button" class="sw-role-chip ${this.selectedStyleRole === p.name ? 'is-selected' : ''}" data-pick-role="${esc(p.name)}" style="--chip-c1:${esc(p.c1)};">
                    <span class="sw-role-chip-dot" style="background:${esc(p.c1)};"></span>
                    <span>${esc(p.name)}</span>
                    <span class="sw-role-chip-tier">${esc(p.tier)}</span>
                </button>`;
            }).join('') || '<span style="font-size:11px; color:#64748b;">未找到匹配角色</span>';
            bindRoleChipClicks(grid);
        });

        const applyRolePatch = () => {
            const c1 = drawer.querySelector('.sw-pick-c1')?.value || activePal.c1;
            const c2 = drawer.querySelector('.sw-pick-c2')?.value || activePal.c2;
            const tier = drawer.querySelector('.sw-pick-tier')?.value || activePal.tier;
            setRoleColorOverride(activePal.name, { c1, c2, tier });
            ProseColorizer.renderAllFloors();
            if (getColorizerPrefs().syncBubbleColor) CommentRenderer.renderAllFloors();
            this.mountOrUpdate();
        };

        drawer.querySelector('.sw-pick-c1')?.addEventListener('change', applyRolePatch);
        drawer.querySelector('.sw-pick-c2')?.addEventListener('change', applyRolePatch);
        drawer.querySelector('.sw-pick-tier')?.addEventListener('change', applyRolePatch);

        drawer.querySelector('[data-act="reset-role"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            resetRoleColorOverride(activePal.name);
            ProseColorizer.renderAllFloors();
            if (getColorizerPrefs().syncBubbleColor) CommentRenderer.renderAllFloors();
            showToast(`已恢复 ${activePal.name} 默认配色`);
            this.mountOrUpdate();
        });

        return drawer;
    },
};
