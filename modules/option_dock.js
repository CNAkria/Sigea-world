// modules/option_dock.js — Sigea world v4.1.0 Unified Bottom Dock: 虚空核心 (VOID_CORE) Modular Tabs (Choices / Colorizer / Database) + 7 Skins + Legacy Renderer 100% Smart Yield

import {
    FALLBACK_AVATAR,
    DASHBOARD_STYLES,
    COLORIZER_MODE_META,
    resolveAssetUrl,
} from './config.js';
import { getSTContext, userState, saveState } from './storage.js';
import { getCurrentFloorSwipeId, CommentRenderer } from './comment_renderer.js';
import { assistantManager } from './assistant_manager.js';
import { InnerWorldManager } from './inner_world_manager.js';
import {
    FastChannel,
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
 * Future features (e.g., erotic worldbook controller) can be plugged in via registerVoidCoreTab().
 */
export const VOID_CORE_TABS = [
    { id: 'choices',   icon: '🎯', label: '选项',   title: '行动选项' },
    { id: 'colorizer', icon: '🎨', label: '着色',   title: '叙事着色' },
    { id: 'database',  icon: '📊', label: '数据库', title: 'ACU 数据库' },
];

export function registerVoidCoreTab(tabDef) {
    if (!tabDef || !tabDef.id) return false;
    const idx = VOID_CORE_TABS.findIndex(t => t.id === tabDef.id);
    if (idx >= 0) {
        VOID_CORE_TABS[idx] = { ...VOID_CORE_TABS[idx], ...tabDef };
    } else {
        VOID_CORE_TABS.push({
            id: String(tabDef.id),
            icon: String(tabDef.icon || '🧩'),
            label: String(tabDef.label || tabDef.id),
            title: String(tabDef.title || tabDef.label || tabDef.id),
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

function getLatestAiFloorInfo() {
    if (typeof document === 'undefined') return null;
    const ctx = getSTContext();
    const chat = ctx?.chat || [];
    const mesNodes = Array.from(document.querySelectorAll('#chat .mes'));
    for (let i = mesNodes.length - 1; i >= 0; i--) {
        const el = mesNodes[i];
        if (el.getAttribute('is_user') === 'true' || el.getAttribute('is_system') === 'true') continue;
        const mesId = parseInt(el.getAttribute('mesid'), 10);
        const rawMes = Number.isFinite(mesId) && chat[mesId] ? String(chat[mesId].mes || '') : '';
        return { el, mesId, rawMes };
    }
    return null;
}

function getEffectiveChoicesForFloor(mesId, rawMes) {
    const swipeId = Number.isFinite(mesId) ? getCurrentFloorSwipeId(mesId) : 0;
    const fc = Number.isFinite(mesId) ? getFastChannelRecord(mesId, swipeId) : null;
    if (fc && Array.isArray(fc.choices) && fc.choices.length > 0) {
        return { choices: fc.choices, source: 'fast_channel', swipeId };
    }
    const legacy = extractLegacyChoicesFromRaw(rawMes);
    if (legacy.length > 0) {
        return { choices: legacy, source: 'legacy', swipeId };
    }
    return { choices: [], source: 'empty', swipeId };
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

export const OptionDock = {
    cfgOpen: false,
    styleOpen: false,
    dbActiveTableId: 'dashboard',
    statusState: { busy: false, label: '', mesId: null },
    toastTimer: null,
    selectedStyleRole: '',
    selectedStyleFaction: '__all__',
    styleSearchQuery: '',

    init() {
        if (userState.forceOverrideLegacyRenderer === true && !detectLegacyPresetRendererActive()) {
            cleanupLegacyPresetRenderer();
        }
        FastChannel.onDockStatusChange = (st) => {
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
        removeOwnVoidCoreNodes();
    },

    updateShimmerBar() {
        if (typeof document === 'undefined') return;
        const dock = document.querySelector('[data-sw-void-core="1"]');
        if (!dock) {
            if (this.statusState?.busy) this.mountOrUpdate();
            return;
        }
        const bar = dock.querySelector('.sw-fc-shimmer-bar');
        if (!bar) return;
        if (this.statusState?.busy) {
            bar.textContent = this.statusState.label || '⚡ 正在解析台词着色与行动选项…';
            bar.classList.add('is-active');
        } else {
            bar.classList.remove('is-active');
            bar.textContent = '';
        }
    },

    getVisibleTabs({ legacyActive, hasAcuData }) {
        const allowChoicesOrColor = !legacyActive && (userState.enableActionChoices !== false || userState.enableProseColorizer !== false);
        const showDbTab = Boolean(userState.injectDashboard) || hasAcuData || Boolean(userState.voidCoreShowDbTabWhenEmpty);

        return VOID_CORE_TABS.filter(tab => {
            if (tab.id === 'choices' || tab.id === 'colorizer') {
                return allowChoicesOrColor;
            }
            if (tab.id === 'database') {
                return legacyActive ? Boolean(userState.injectDashboard) : (showDbTab || allowChoicesOrColor);
            }
            return !legacyActive;
        });
    },

    mountOrUpdate() {
        if (typeof document === 'undefined') return;

        // Always remove obsolete separate ACU embedded bar so there is strictly ONE unified Void Core dock
        document.querySelectorAll('.sigea-embedded-dashboard-container').forEach(n => n.remove());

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
        const { choices, swipeId } = getEffectiveChoicesForFloor(latest.mesId, latest.rawMes);
        const showChoices = !legacyActive && userState.enableActionChoices !== false;
        const visibleChoices = showChoices ? choices : [];

        const slots = getOptionSlots();
        const enabledSlotCount = slots.filter(s => s.enabled).length;
        const layout = userState.optionDockLayout === 'horizontal' ? 'horizontal' : 'vertical';
        const sendMode = userState.optionDockSendMode === 'send' ? 'send' : 'fill';
        const styleMode = DASHBOARD_STYLES[userState.dashboardStyle] ? userState.dashboardStyle : 'modern';
        const isCollapsed = (activeTab === 'choices' && this.cfgOpen)
            ? false
            : Boolean(userState.voidCoreCollapsed);

        const colorizerMode = userState.colorizerMode || 'api_with_prepass';
        const prefs = getColorizerPrefs();
        const appearedRoles = ProseColorizer.getLatestFloorAppearedRoles();

        let tabSig = '';
        if (activeTab === 'choices') {
            tabSig = `ch:${layout}:${sendMode}:${this.cfgOpen ? 1 : 0}:${enabledSlotCount}:${showChoices ? 1 : 0}:${visibleChoices.join('|')}:${slots.map(s => `${s.enabled ? 1 : 0}:${s.label}`).join(',')}`;
        } else if (activeTab === 'colorizer') {
            const activePal = resolveRolePalette(this.selectedStyleRole || appearedRoles[0] || '奎茵');
            tabSig = `col:${userState.enableProseColorizer !== false ? 1 : 0}:${colorizerMode}:${prefs.renderMode}:${prefs.syncBubbleColor ? 1 : 0}:${this.selectedStyleRole}:${this.selectedStyleFaction}:${activePal.c1}:${activePal.c2}:${activePal.tier}:${appearedRoles.join(',')}`;
        } else if (activeTab === 'database') {
            const dbSummaryKey = hasAcuData
                ? `${acuTableIds.length}:${acuTableIds.map(id => `${id}:${externalData[id]?.content?.length || 0}`).join(',')}`
                : 'empty';
            tabSig = `db:${this.dbActiveTableId}:${dbSummaryKey}:${userState.injectDashboard ? 1 : 0}:${userState.voidCoreShowDbTabWhenEmpty ? 1 : 0}`;
        } else {
            tabSig = `custom:${activeTab}`;
        }

        const targetId = legacyActive ? VOID_CORE_DB_DOCK_ID : DOCK_ID;
        const sig = `v41:${targetId}:${latest.mesId}:${swipeId}:${legacyActive ? 1 : 0}:${styleMode}:${isCollapsed ? 1 : 0}:${activeTab}:${visibleTabs.map(t => t.id).join(',')}:${tabSig}`;

        const existing = document.querySelector('[data-sw-void-core="1"]');
        if (existing && existing.id === targetId && existing.parentElement === mountHost && existing.getAttribute('data-sw-dock-sig') === sig) {
            this.updateShimmerBar();
            return;
        }

        removeOwnVoidCoreNodes();

        const container = document.createElement('div');
        container.id = targetId;
        container.className = `acu-embedded-options-container sw-void-core-dock sw-v4-dock lilith-embedded-dash dash-style-${styleMode} notranslate${isCollapsed ? ' is-collapsed' : ''}`;
        container.setAttribute('translate', 'no');
        container.setAttribute('data-sw-void-core', '1');
        container.setAttribute('data-sw-dock-sig', sig);
        container.setAttribute('data-mes-id', String(latest.mesId));
        container.setAttribute('data-active-tab', activeTab);
        container.setAttribute('style', 'margin-top: 8px; width: 100%; clear: both;');

        // Toast element shared across tabs
        const toastEl = document.createElement('span');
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

        // Top Unified Header Bar: Avatar + 虚空核心 (VOID_CORE) + Tab Pills + 7 Skin Dots + Collapse Arrow
        const headerBar = document.createElement('div');
        headerBar.className = 'sw-vc-header acu-opt-ctrl-bar';
        const avatarUrl = resolveCurrentCharAvatarUrl();
        const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);

        const skinDotsHtml = Object.entries(DASHBOARD_STYLES)
            .map(([key, meta]) => `<button type="button" class="style-dot ${styleMode === key ? 'active' : ''}" data-style="${key}" title="皮肤：${esc(meta.label)}" style="background:${meta.dot};"></button>`)
            .join('');

        const tabPillsHtml = visibleTabs.map(tab => {
            const badge = tab.id === 'choices' && visibleChoices.length > 0 ? ` (${visibleChoices.length})` : '';
            return `<button type="button" class="sw-vc-tab-pill ${activeTab === tab.id ? 'is-active' : ''}" data-vc-tab="${esc(tab.id)}" title="${esc(tab.title)}">${esc(tab.icon)} ${esc(tab.label)}${badge}</button>`;
        }).join('');

        headerBar.innerHTML = `
            <div class="sw-vc-header-left">
                <div class="dash-avatar-circle sw-vc-avatar" style="background-image: url('${esc(avatarUrl)}'), url('${esc(fallbackUrl)}');"></div>
                <div class="sw-vc-title-wrap">
                    <div class="sw-vc-title-row">
                        <span class="dash-header-text sw-vc-title">虚空核心 <small>(VOID_CORE)</small></span>
                        ${legacyActive ? '<span class="sw-vc-legacy-badge">当前由预设内置脚本负责染色与选项</span>' : ''}
                    </div>
                    <div class="sw-vc-tab-bar">${tabPillsHtml}</div>
                </div>
            </div>
            <div class="sw-vc-header-right">
                <div class="dash-style-switcher sw-vc-skin-dots">${skinDotsHtml}</div>
                <span class="sw-vc-chevron" title="${isCollapsed ? '展开虚空核心' : '折叠虚空核心'}">${isCollapsed ? '▾' : '▴'}</span>
            </div>
        `;

        // Clicking blank header / title toggles collapse
        headerBar.addEventListener('click', (e) => {
            if (e.target.closest('.sw-vc-tab-pill') || e.target.closest('.style-dot')) return;
            e.stopPropagation();
            const nextCollapsed = !Boolean(userState.voidCoreCollapsed);
            if (nextCollapsed) this.cfgOpen = false;
            userState.voidCoreCollapsed = nextCollapsed;
            userState.optionDockCollapsed = nextCollapsed;
            saveState();
            this.mountOrUpdate();
        });

        // Tab pills switch active tab & auto-expand
        headerBar.querySelectorAll('.sw-vc-tab-pill[data-vc-tab]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const nextTab = btn.dataset.vcTab;
                userState.voidCoreActiveTab = nextTab;
                userState.voidCoreCollapsed = false;
                userState.optionDockCollapsed = false;
                saveState();
                this.mountOrUpdate();
            });
        });

        // 7 skin color dots switch dashboardStyle live
        headerBar.querySelectorAll('.style-dot[data-style]').forEach(dot => {
            dot.addEventListener('click', (e) => {
                e.stopPropagation();
                const nextStyle = dot.dataset.style;
                if (!DASHBOARD_STYLES[nextStyle]) return;
                userState.dashboardStyle = nextStyle;
                saveState();
                const cfgDash = document.getElementById('cfg-dash-style');
                if (cfgDash) cfgDash.value = nextStyle;
                const stDash = document.getElementById('sw-st-dash-style');
                if (stDash) stDash.value = nextStyle;
                this.mountOrUpdate();
            });
        });

        // Content Body Wrapper
        const wrapper = document.createElement('div');
        wrapper.className = 'acu-opt-content-wrapper sw-vc-body';

        if (!isCollapsed) {
            if (activeTab === 'choices') {
                wrapper.appendChild(this.buildChoicesTab({ latest, visibleChoices, showChoices, layout, sendMode, slots, enabledSlotCount, toastEl, showToast }));
            } else if (activeTab === 'colorizer') {
                wrapper.appendChild(this.buildColorizerTab({ latest, colorizerMode, toastEl, showToast }));
            } else if (activeTab === 'database') {
                wrapper.appendChild(this.buildDatabaseTab({ externalData, acuTableIds, hasAcuData, legacyActive, toastEl, showToast }));
            } else {
                const customTab = VOID_CORE_TABS.find(t => t.id === activeTab);
                if (customTab && typeof customTab.render === 'function') {
                    const customNode = customTab.render({ latest, showToast, dock: this });
                    if (customNode) wrapper.appendChild(customNode);
                }
            }
        }

        container.append(headerBar, wrapper);
        mountHost.appendChild(container);
    },

    buildChoicesTab({ latest, visibleChoices, showChoices, layout, sendMode, slots, enabledSlotCount, toastEl, showToast }) {
        const frag = document.createElement('div');
        frag.className = 'sw-vc-tab-pane sw-vc-pane-choices';

        // Soft non-blocking shimmer status bar
        const shimmerBar = document.createElement('div');
        shimmerBar.className = `sw-fc-shimmer-bar${this.statusState?.busy ? ' is-active' : ''}`;
        shimmerBar.textContent = this.statusState?.busy ? (this.statusState.label || '⚡ 正在解析台词着色与行动选项…') : '';
        frag.appendChild(shimmerBar);

        // Option buttons grid
        const panel = document.createElement('div');
        panel.className = `acu-option-panel ${layout === 'horizontal' ? 'is-horizontal' : 'is-vertical'}`;
        panel.setAttribute('data-count', String(visibleChoices.length || 1));

        if (!showChoices) {
            const hint = document.createElement('div');
            hint.className = 'acu-opt-empty-hint';
            hint.textContent = '行动选项模块当前已关闭，可在下方勾选「启用选项」随时恢复。';
            panel.appendChild(hint);
        } else if (visibleChoices.length > 0) {
            visibleChoices.forEach((choiceText) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'acu-opt-btn';
                btn.textContent = choiceText;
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
            hint.textContent = this.statusState?.busy
                ? '正在解析本楼行动选项…'
                : '本楼尚未生成行动选项，可点击下方「🔄 重抽选项」立即生成（或点 ⚙ 倾向设置自定义）。';
            panel.appendChild(hint);
        }
        frag.appendChild(panel);

        // Compact footer bar
        const footerBar = document.createElement('div');
        footerBar.className = 'acu-opt-footer-bar';

        const footerLeft = document.createElement('div');
        footerLeft.className = 'acu-opt-footer-left';

        const enableToggle = document.createElement('label');
        enableToggle.className = 'sw-vc-inline-toggle';
        enableToggle.innerHTML = `<input type="checkbox" class="sw-vc-choices-enable" ${showChoices ? 'checked' : ''} /><span>启用选项</span>`;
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
        rerollChoicesBtn.textContent = '🔄 重抽选项';
        rerollChoicesBtn.title = '仅为当前楼层重新生成行动选项';
        rerollChoicesBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            showToast('正在重抽行动选项…');
            const res = await FastChannel.runForFloor(latest.mesId, { mode: 'choices', force: true });
            if (!res) showToast('请先在设置页配置快通道 API', true);
            else showToast('已刷新行动选项');
            this.mountOrUpdate();
        });

        footerLeft.append(enableToggle, layoutBtn, modeBtn, rerollChoicesBtn, toastEl);

        const footerRight = document.createElement('div');
        footerRight.className = 'acu-opt-footer-right';

        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = `acu-opt-foot-btn${this.cfgOpen ? ' is-open' : ''}`;
        cfgBtn.textContent = `⚙ 倾向设置 (${enabledSlotCount}/${slots.length})`;
        cfgBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.cfgOpen = !this.cfgOpen;
            this.mountOrUpdate();
        });

        footerRight.append(cfgBtn);
        footerBar.append(footerLeft, footerRight);
        frag.appendChild(footerBar);

        if (this.cfgOpen) {
            frag.appendChild(this.buildTendencyDrawer(showToast));
        }

        return frag;
    },

    buildColorizerTab({ latest, colorizerMode, toastEl, showToast }) {
        const frag = document.createElement('div');
        frag.className = 'sw-vc-tab-pane sw-vc-pane-colorizer';

        const shimmerBar = document.createElement('div');
        shimmerBar.className = `sw-fc-shimmer-bar${this.statusState?.busy ? ' is-active' : ''}`;
        shimmerBar.textContent = this.statusState?.busy ? (this.statusState.label || '🎨 正在解析本楼角色着色…') : '';
        frag.appendChild(shimmerBar);

        const ctrlBox = document.createElement('div');
        ctrlBox.className = 'sw-vc-colorizer-controls';
        ctrlBox.innerHTML = `
            <div class="sw-vc-color-top-row">
                <label class="sw-vc-inline-toggle">
                    <input type="checkbox" class="sw-vc-col-enable" ${userState.enableProseColorizer !== false ? 'checked' : ''} />
                    <span>启用正文角色打标着色</span>
                </label>
                <button type="button" class="acu-opt-foot-btn sw-vc-rerun-color">🎨 重跑本楼着色</button>
            </div>
            <div class="sw-vc-color-mode-row">
                <span class="sw-style-label">运行模式</span>
                <select class="sw-vc-color-mode-sel">
                    ${Object.entries(COLORIZER_MODE_META).map(([k, v]) => `<option value="${k}" ${colorizerMode === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                </select>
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

        ctrlBox.querySelector('.sw-vc-rerun-color')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            showToast('正在重跑本楼着色…');
            const res = await FastChannel.runForFloor(latest.mesId, { mode: 'colorize', force: true });
            if (!res) showToast('已回退本地预染（请检查快通道 API）', true);
            else showToast('已完成本楼语义着色');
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
            <div class="acu-opt-footer-left">
                <label class="sw-vc-inline-toggle">
                    <input type="checkbox" class="sw-vc-db-keep-tab" ${userState.voidCoreShowDbTabWhenEmpty ? 'checked' : ''} />
                    <span>常驻数据库页签</span>
                </label>
                ${legacyActive ? '<span style="font-size:10.5px; color:#fbbf24;">已智能退让旧版预设脚本</span>' : ''}
            </div>
            <div class="acu-opt-footer-right">
                <button type="button" class="acu-opt-foot-btn sw-vc-db-refresh">↻ 刷新数据</button>
            </div>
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
        footer.querySelector('.acu-opt-footer-left')?.appendChild(toastEl);

        frag.append(subTabs, body, footer);
        return frag;
    },

    buildTendencyDrawer(showToast) {
        const drawer = document.createElement('div');
        drawer.className = 'acu-opt-cfg-drawer is-open';

        const slots = getOptionSlots();
        const enabledCount = slots.filter(s => s.enabled).length;

        drawer.innerHTML = `
            <div class="acu-cfg-head">
                <div class="acu-cfg-head-left">
                    <span class="acu-cfg-title">⚙ 行动选项倾向槽位</span>
                    <span class="acu-cfg-badge">${enabledCount} / ${slots.length} 启用</span>
                </div>
                <div style="display:flex; gap:5px;">
                    <button type="button" class="acu-opt-foot-btn" data-act="reset-slots">恢复默认</button>
                    <button type="button" class="acu-opt-foot-btn" data-act="close-cfg">收起</button>
                </div>
            </div>
            <div class="sw-dock-pack-row">
                ${OPTION_PRESET_PACKS.map(pk => `<button type="button" class="sw-dock-pack-btn" data-pack="${esc(pk.id)}" title="${esc(pk.name)}">${esc(pk.shortLabel)}</button>`).join('')}
            </div>
            <div class="sw-dock-slots-list">
                ${slots.map((slot, idx) => `
                    <div class="sw-dock-slot-card ${slot.enabled ? '' : 'is-off'}" data-slot-idx="${idx}">
                        <div class="sw-dock-slot-top">
                            <label class="sw-dock-slot-toggle">
                                <input type="checkbox" class="sw-slot-enable" ${slot.enabled ? 'checked' : ''} />
                                <span>#${idx + 1}</span>
                            </label>
                            <input type="text" class="sw-slot-label" value="${esc(slot.label)}" placeholder="槽位标签" />
                            <select class="sw-slot-tpl">
                                <option value="">套用内置模板…</option>
                                ${OPTION_TENDENCY_LIBRARY.map(t => `<option value="${esc(t.id)}" ${slot.templateId === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
                            </select>
                        </div>
                        <textarea class="sw-slot-prompt" rows="2" placeholder="输入倾向描述（支持 {{user}}）">${esc(slot.prompt)}</textarea>
                    </div>
                `).join('')}
            </div>
        `;

        drawer.querySelector('[data-act="close-cfg"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.cfgOpen = false;
            this.mountOrUpdate();
        });
        drawer.querySelector('[data-act="reset-slots"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionSlots = cloneDefaultOptionSlots();
            saveState();
            showToast('已恢复默认 4+2 槽位');
            this.mountOrUpdate();
        });
        drawer.querySelectorAll('.sw-dock-pack-btn[data-pack]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const pack = OPTION_PRESET_PACKS.find(p => p.id === btn.dataset.pack);
                if (!pack) return;
                userState.optionSlots = pack.slots.map((s, idx) => ({
                    index: idx + 1,
                    id: `sw-opt-${idx + 1}`,
                    ...s,
                }));
                saveState();
                showToast(`已切换：${pack.shortLabel}`);
                this.mountOrUpdate();
            });
        });

        const commitSlots = () => {
            const next = [];
            drawer.querySelectorAll('.sw-dock-slot-card').forEach((card, idx) => {
                const en = Boolean(card.querySelector('.sw-slot-enable')?.checked);
                const lbl = String(card.querySelector('.sw-slot-label')?.value || '').trim() || `方向 ${idx + 1}`;
                const prm = String(card.querySelector('.sw-slot-prompt')?.value || '').trim();
                const tpl = String(card.querySelector('.sw-slot-tpl')?.value || '');
                next.push({
                    index: idx + 1,
                    id: `sw-opt-${idx + 1}`,
                    enabled: en,
                    templateId: tpl,
                    label: lbl,
                    prompt: prm,
                });
            });
            userState.optionSlots = next;
            saveState();
        };

        drawer.querySelectorAll('.sw-dock-slot-card').forEach(card => {
            card.querySelector('.sw-slot-enable')?.addEventListener('change', () => {
                commitSlots();
                this.mountOrUpdate();
            });
            card.querySelector('.sw-slot-label')?.addEventListener('change', commitSlots);
            card.querySelector('.sw-slot-prompt')?.addEventListener('change', commitSlots);
            card.querySelector('.sw-slot-tpl')?.addEventListener('change', (e) => {
                const picked = OPTION_TENDENCY_LIBRARY.find(t => t.id === e.target.value);
                if (!picked) return;
                const lblEl = card.querySelector('.sw-slot-label');
                const prmEl = card.querySelector('.sw-slot-prompt');
                if (lblEl) lblEl.value = picked.label;
                if (prmEl) prmEl.value = picked.prompt;
                commitSlots();
                showToast(`已套用模板：${picked.label}`);
            });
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
