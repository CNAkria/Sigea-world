// modules/ui_manager.js — Sigea world v4.3.0 panel UI (Luker mobile-first + PC ST)

import {
    FALLBACK_AVATAR,
    EXTENSION_VERSION,
    DEFAULT_EXCLUSION_TAGS,
    DEFAULT_API_CONFIG,
    DEFAULT_FAST_CHANNEL_API_CONFIG,
    SEAT_MODE_META,
    BUBBLE_STYLE_META,
    BUBBLE_LAYOUT_PRESETS,
    BUBBLE_AVATAR_SIDE_META,
    REASONING_EFFORT_META,
    TOOLBOX_STYLE_META,
    COLORIZER_MODE_META,
    OPTION_CARD_STYLE_META,
    VOID_CORE_BUSY_EFFECT_META,
    FAST_CHANNEL_REASONING_EFFORT_META,
    FAST_CHANNEL_EXTRA_PROMPT_TEMPLATE,
    DASHBOARD_STYLES,
    THEATER_PERSPECTIVE_PRESETS,
    KUNLUN_COMPANION_RULE_TEMPLATE,
    normalizeBubbleAvatarSize,
    normalizeBubbleAvatarSide,
    resolveAssetUrl,
} from './config.js';
import {
    userState,
    saveState,
    saveChat,
    panelChatHistory,
    switchPersonaState,
    getSTContext,
    getChatTheaterState,
    setChatTheaterState,
    setGlobalTheaterDefault,
    getEffectiveTheaterContext,
    setPerspectiveFilter,
    recordRecentPersona,
} from './storage.js';
import {
    getActivePersona,
    getPersonaById,
    getPersonaAvatarUrl,
    getBuiltinGroups,
    getBuiltinPersonas,
    getAllPersonas,
    getSourceTargetId,
    getFavoritePersonas,
    isFavoritePersona,
    toggleFavoritePersona,
    getSquadPersonas,
    isSquadPersona,
    getSquadSlotIndex,
    toggleSquadPersona,
    removeSquadPersona,
    pinCurrentWorldbookSourceIfNeeded,
    getCurrentPinCandidateId,
    saveCustomPersona,
    deleteUserPersona,
    compressImageFileToDataUrl,
    isStatModeEnabledFor,
} from './persona.js';
import {
    discoverWorldbooks,
    ensureWorldNamesLoaded,
    listBookEntriesForImport,
    resolvePersonaProfile,
    clearWorldbookCache,
    getUserPersona,
    listCharacterCards,
    listUserPersonas,
} from './worldbook_bridge.js';
import {
    purifyMessage,
    getPurifiedChatContext,
    extractSceneAnchors,
    PurifierPresets,
} from './purifier.js';
import { assistantManager } from './assistant_manager.js';
import { substituteMacros } from './jailbreak.js';
import { CommentRenderer, formatRichText, formatInlineRichText, buildCommentCardElement } from './comment_renderer.js';
import { EntityManager } from './entity_manager.js';
import { InnerWorldManager } from './inner_world_manager.js';
import { UpdateManager } from './update_manager.js';
import { FastChannel, OPTION_PRESET_PACKS, resolveFastChannelApiConfig } from './fast_channel.js';
import { getColorizerPrefs, setColorizerRenderMode } from './palette_registry.js';
import { ProseColorizer } from './prose_colorizer.js';
import { OptionDock } from './option_dock.js';
import { syncThoughtFoldPrompt } from './events.js';
import { clearTopStatusSlot } from './top_status_bus.js';

const containerId = 'lilith-wrapper-cn';
const avatarId = 'lilith-avatar-cn';
const panelId = 'lilith-panel-cn';
const bubbleId = 'lilith-bubble-cn';
const backdropId = 'sigea-world-backdrop';

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isMobileViewport() {
    if (typeof window === 'undefined') return false;
    return window.innerWidth <= 768 || Boolean(window.LukerAndroid);
}

function $id(id) {
    return document.getElementById(id);
}

/**
 * Two-tap confirmation (Android WebView safe, avoids native modal dialogs).
 */
function armConfirm(btn, armedText, onConfirm) {
    if (!btn) return;
    if (btn.classList.contains('sw-confirm-armed')) {
        btn.classList.remove('sw-confirm-armed');
        btn.textContent = btn.dataset.swLabel || btn.textContent;
        onConfirm();
        return;
    }
    btn.dataset.swLabel = btn.textContent;
    btn.classList.add('sw-confirm-armed');
    btn.textContent = armedText;
    setTimeout(() => {
        if (btn.classList.contains('sw-confirm-armed')) {
            btn.classList.remove('sw-confirm-armed');
            btn.textContent = btn.dataset.swLabel;
        }
    }, 3000);
}

function personaClassFor(persona) {
    return persona?.source === 'lilith' ? `p-${persona.lilithKey || persona.id}` : 'p-sigea';
}

function personaAccentStyle(persona) {
    if (!persona || persona.source === 'lilith') return '';
    const c = persona.color || '#d4a853';
    return `--l-ui-border:${c}; --l-ui-shadow:${c}80;`;
}

function findLatestCommentableFloorId() {
    const ctx = getSTContext();
    const chat = ctx?.chat || [];
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i] && !chat[i].is_user && !chat[i].is_system) return i;
    }
    return chat.length > 0 ? chat.length - 1 : -1;
}

export const UIManager = {
    isLocked: false,
    lastActivity: Date.now(),
    lockTimer: null,
    viewportCleanup: null,
    currentWorldbookStatus: null,
    wbBooksCache: [],
    wbEntriesCache: [],
    builtinFilter: { group: '__all__', query: '' },
    quotedFloorComment: null,
    _customAvatarDraft: '',

    async init() {
        if (typeof document === 'undefined') return;
        this.initStruct();
        this.mountTopbarEntry();
        this.mountWandMenuEntry();
        await this.mountSettingsDrawer();
        this.bindViewportHandlers();
        this.initAutoLock();
        this.updateUI();
        await this.refreshWorldbookStatus();
    },

    destroy() {
        if (typeof document === 'undefined') return;
        this.dismissActiveBubble?.();
        clearTopStatusSlot('fast_channel');
        clearTopStatusSlot('cortex_comment');
        [containerId, backdropId, 'sigea-world-drawer', 'sigea-world-wand-btn', 'sigea-world-settings', 'lilith-lock-overlay']
            .forEach(id => $id(id)?.remove());
        document.querySelectorAll('.sigea-floor-trigger-btn, .sigea-floor-summon-btn, .sw-summon-bar, .sigea-world-comment-card, .sigea-embedded-dashboard-container').forEach(el => el.remove());
        if (this.viewportCleanup) { this.viewportCleanup(); this.viewportCleanup = null; }
        if (this.lockTimer) { clearInterval(this.lockTimer); this.lockTimer = null; }
    },

    // ------------------------------------------------------------------ entries
    mountTopbarEntry() {
        const holder = $id('top-settings-holder');
        if (!holder || $id('sigea-world-drawer')) return;
        const drawer = document.createElement('div');
        drawer.id = 'sigea-world-drawer';
        drawer.className = 'drawer sigea-world-topbar-drawer';
        drawer.innerHTML = `
            <div class="drawer-toggle">
                <div id="sigea-world-topbar-btn" class="drawer-icon fa-solid fa-compass fa-fw closedIcon interactable" title="Sigea world" role="button" tabindex="0"></div>
            </div>`;
        const rightNav = $id('rightNavHolder');
        if (rightNav && rightNav.parentElement === holder) holder.insertBefore(drawer, rightNav);
        else holder.appendChild(drawer);
        const btn = drawer.querySelector('#sigea-world-topbar-btn');
        btn?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.toggleCenteredPanel(); });
        btn?.addEventListener('contextmenu', (e) => e.preventDefault());
    },

    mountWandMenuEntry() {
        const menu = $id('extensionsMenu');
        if (!menu || $id('sigea-world-wand-btn')) return;
        const btn = document.createElement('div');
        btn.id = 'sigea-world-wand-btn';
        btn.className = 'list-group-item flex-container flexGap5 interactable';
        btn.tabIndex = 0;
        btn.title = '打开/关闭 Sigea world 面板';
        btn.innerHTML = '<i class="fa-solid fa-compass"></i><span>Sigea world</span>';
        btn.addEventListener('click', () => this.toggleCenteredPanel());
        menu.appendChild(btn);
    },

    async mountSettingsDrawer() {
        const container = $id('extensions_settings2') || $id('extensions_settings');
        if (!container || $id('sigea-world-settings')) return;
        let html = '';
        try {
            const resp = await fetch(resolveAssetUrl('settings.html'));
            if (resp.ok) html = await resp.text();
        } catch { html = ''; }
        if (!html) return;
        const wrap = document.createElement('div');
        wrap.innerHTML = html.trim();
        const node = wrap.firstElementChild;
        if (!node) return;
        container.appendChild(node);

        const setDrawerApiMsg = (msg) => {
            const el = node.querySelector('#sw-st-api-status');
            if (el) el.textContent = msg;
        };
        const setDrawerFcMsg = (msg) => {
            const el = node.querySelector('#sw-st-fc-status');
            if (el) el.textContent = msg;
        };
        const readDrawerCompanionApi = () => {
            const cur = { ...DEFAULT_API_CONFIG, ...(userState.apiConfig || {}) };
            const t = Number(node.querySelector('#sw-st-api-temp')?.value);
            const mt = parseInt(node.querySelector('#sw-st-api-max-tokens')?.value, 10);
            return {
                apiType: node.querySelector('#sw-st-api-type')?.value === 'native' ? 'native' : 'openai',
                baseUrl: String(node.querySelector('#sw-st-api-url')?.value || '').trim(),
                apiKey: String(node.querySelector('#sw-st-api-key')?.value || '').trim(),
                model: String(node.querySelector('#sw-st-api-model')?.value || '').trim(),
                temperature: Number.isFinite(t) ? Math.max(0, Math.min(2, t)) : (cur.temperature ?? 1.0),
                maxTokens: Number.isFinite(mt) ? Math.max(256, Math.min(65536, mt)) : (cur.maxTokens ?? 63999),
            };
        };
        const persistDrawerCompanionApi = () => {
            const next = readDrawerCompanionApi();
            userState.apiConfig = next;
            const mtEl = node.querySelector('#sw-st-api-max-tokens');
            if (mtEl) mtEl.value = String(next.maxTokens);
            saveState();
            this.syncModalCompanionApiValues();
        };

        // Top actions
        node.querySelector('#sw-st-open-panel')?.addEventListener('click', () => this.openModal());
        node.querySelector('#sw-st-manual-comment')?.addEventListener('click', () => assistantManager.manualComment());
        node.querySelector('#sw-st-check-update')?.addEventListener('click', () => UpdateManager.checkUpdate(false));

        // ==================== Section A: Channel B Companion & Cortex API + Options ====================
        node.querySelector('#sw-st-api-preset-select')?.addEventListener('change', (e) => {
            const name = e.target.value;
            if (!name) return;
            assistantManager.loadApiPreset(name);
            this.syncSettingsDrawerValues();
            this.syncModalCompanionApiValues();
            setDrawerApiMsg(`已加载伴生 API 预设：${name}`);
        });
        node.querySelector('#sw-st-api-preset-save')?.addEventListener('click', () => {
            const inp = node.querySelector('#sw-st-api-preset-name');
            const name = String(inp?.value || '').trim();
            if (!name) { setDrawerApiMsg('请先填写预设名称。'); return; }
            assistantManager.saveApiPreset(name, readDrawerCompanionApi());
            if (inp) inp.value = '';
            this.refreshStaticConfig();
            this.syncSettingsDrawerValues();
            setDrawerApiMsg(`已保存伴生 API 预设：${name}`);
        });
        node.querySelector('#sw-st-api-preset-del')?.addEventListener('click', (e) => {
            const name = node.querySelector('#sw-st-api-preset-select')?.value;
            if (!name) { setDrawerApiMsg('请先选择一个预设。'); return; }
            armConfirm(e.currentTarget, '再点删除', () => {
                assistantManager.deleteApiPreset(name);
                this.refreshStaticConfig();
                this.syncSettingsDrawerValues();
                setDrawerApiMsg(`已删除预设：${name}`);
            });
        });
        ['#sw-st-api-type', '#sw-st-api-url', '#sw-st-api-key', '#sw-st-api-model', '#sw-st-api-temp', '#sw-st-api-max-tokens'].forEach(sel => {
            node.querySelector(sel)?.addEventListener('change', persistDrawerCompanionApi);
        });
        node.querySelector('#sw-st-api-key-toggle')?.addEventListener('click', () => {
            const inp = node.querySelector('#sw-st-api-key');
            if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
        });
        node.querySelector('#sw-st-api-get-models')?.addEventListener('click', async () => {
            persistDrawerCompanionApi();
            setDrawerApiMsg('⏳ 正在拉取伴生模型列表…');
            try {
                const models = await assistantManager.fetchModels(readDrawerCompanionApi());
                const sel = node.querySelector('#sw-st-api-model-select');
                if (sel) {
                    sel.innerHTML = `<option value="">⬇️ 选择模型 (${models.length})</option>` + models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
                    sel.style.display = 'block';
                    sel.onchange = () => {
                        if (sel.value) {
                            const mInp = node.querySelector('#sw-st-api-model');
                            if (mInp) mInp.value = sel.value;
                            persistDrawerCompanionApi();
                        }
                    };
                }
                setDrawerApiMsg(models.length ? `✅ 已拉取 ${models.length} 个模型` : '⚠️ 接口未返回模型列表');
            } catch (err) {
                setDrawerApiMsg(`❌ 拉取失败：${err.message}`);
            }
        });
        node.querySelector('#sw-st-reasoning-effort')?.addEventListener('change', (e) => {
            userState.reasoningEffort = e.target.value || 'medium';
            saveState();
            const c = $id('cfg-reasoning-effort'); if (c) c.value = userState.reasoningEffort;
        });
        node.querySelector('#sw-st-api-test')?.addEventListener('click', async () => {
            persistDrawerCompanionApi();
            setDrawerApiMsg('⏳ 正在测试伴生 API 连接…');
            const res = await assistantManager.testConnection(readDrawerCompanionApi());
            setDrawerApiMsg(res.ok ? `✅ 连接成功：${res.reply}` : `❌ ${res.error}`);
        });

        node.querySelector('#sw-st-active-persona')?.addEventListener('change', async (e) => {
            const pid = e.target.value;
            if (pid) await this.quickSwitchPersonaById(pid);
        });
        node.querySelector('#sw-st-seat-mode')?.addEventListener('change', (e) => {
            this.setSeatMode(e.target.value);
        });
        node.querySelector('#sw-st-perspective-mode')?.addEventListener('change', (e) => {
            userState.perspectiveMode = e.target.value || 'off_scene_link';
            saveState();
            const c = $id('cfg-perspective-mode'); if (c) c.value = userState.perspectiveMode;
        });
        node.querySelector('#sw-st-comment-mode')?.addEventListener('change', (e) => {
            userState.commentMode = e.target.value || 'anchor';
            saveState();
            const c = $id('cfg-comment-mode'); if (c) c.value = userState.commentMode;
        });
        const freq = node.querySelector('#sw-st-comment-freq');
        freq?.addEventListener('input', () => {
            userState.commentFrequency = parseInt(freq.value, 10) || 0;
            const v = node.querySelector('#sw-st-freq-val');
            if (v) v.textContent = `${userState.commentFrequency}%`;
            const c = $id('cfg-freq'); if (c) c.value = userState.commentFrequency;
            const cv = $id('cfg-freq-val'); if (cv) cv.textContent = userState.commentFrequency;
            saveState();
        });
        node.querySelector('#sw-st-inject-st')?.addEventListener('change', (e) => {
            userState.injectSTContext = e.target.checked;
            saveState();
            const c = $id('cfg-inject-st'); if (c) c.checked = userState.injectSTContext;
        });
        node.querySelector('#sw-st-ctx-limit')?.addEventListener('change', (e) => {
            userState.contextMessageLimit = Math.max(2, Math.min(20, parseInt(e.target.value, 10) || 8));
            e.target.value = String(userState.contextMessageLimit);
            saveState();
            const c = $id('cfg-ctx-limit'); if (c) c.value = String(userState.contextMessageLimit);
        });
        node.querySelector('#sw-st-keep-subtext')?.addEventListener('change', (e) => {
            userState.keepInlineSubtext = e.target.checked;
            saveState();
            const c = $id('cfg-subtext-enable'); if (c) c.checked = userState.keepInlineSubtext;
        });
        node.querySelector('#sw-st-kunlun-jb')?.addEventListener('change', (e) => {
            userState.kunlunJailbreakEnabled = e.target.checked;
            saveState();
            const c = $id('cfg-kunlun-jb'); if (c) c.checked = userState.kunlunJailbreakEnabled;
        });
        node.querySelector('#sw-st-auto-retry')?.addEventListener('change', (e) => {
            userState.autoRetryOnRefusal = e.target.checked;
            saveState();
            const c = $id('cfg-auto-retry-refusal'); if (c) c.checked = userState.autoRetryOnRefusal;
        });
        node.querySelector('#sw-st-custom-rule-enable')?.addEventListener('change', (e) => {
            this.setCustomCompanionRule({ enabled: e.target.checked });
        });
        node.querySelector('#sw-st-custom-rule-text')?.addEventListener('input', (e) => {
            this.setCustomCompanionRule({ text: e.target.value, skipElId: 'sw-st-custom-rule-text' });
        });
        node.querySelector('#sw-st-custom-rule-tpl')?.addEventListener('click', (e) => {
            const cur = String(userState.customCompanionRuleText || '').trim();
            const applyTpl = () => {
                this.setCustomCompanionRule({ enabled: true, text: KUNLUN_COMPANION_RULE_TEMPLATE });
                this.showToast('已填入昆仑伴生输出填空模板', 'success');
            };
            if (cur) armConfirm(e.currentTarget, '再点覆盖', applyTpl);
            else applyTpl();
        });
        node.querySelector('#sw-st-custom-rule-clear')?.addEventListener('click', () => {
            this.setCustomCompanionRule({ text: '' });
            this.showToast('已清空自定义伴生规则');
        });
        node.querySelector('#sw-st-dynamic-pool')?.addEventListener('change', (e) => {
            userState.enableDynamicPool = e.target.checked;
            saveState();
            const c = $id('cfg-dynamic-pool'); if (c) c.checked = userState.enableDynamicPool;
        });
        node.querySelector('#sw-st-cortex-piggyback')?.addEventListener('change', (e) => {
            userState.cortexPiggybackOnComment = e.target.checked;
            saveState();
            const c = $id('cfg-cortex-piggyback'); if (c) c.checked = userState.cortexPiggybackOnComment;
        });
        node.querySelector('#sw-st-cortex-preset')?.addEventListener('change', (e) => {
            userState.cortexApiPresetName = e.target.value || '';
            saveState();
            const c = $id('cfg-cortex-api-preset'); if (c) c.value = userState.cortexApiPresetName;
        });
        node.querySelector('#sw-st-pool-count')?.addEventListener('change', (e) => {
            userState.dynamicPoolCount = Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 4));
            e.target.value = String(userState.dynamicPoolCount);
            saveState();
            const c = $id('cfg-pool-count'); if (c) c.value = String(userState.dynamicPoolCount);
        });

        // ==================== Section B: Channel A Fast Channel API & Void Core Options ====================
        const syncFcFromDrawer = () => {
            if (!userState.fastChannelApiConfig || typeof userState.fastChannelApiConfig !== 'object') {
                userState.fastChannelApiConfig = { ...DEFAULT_FAST_CHANNEL_API_CONFIG };
            }
            const modeEl = node.querySelector('#sw-st-fc-mode');
            if (modeEl) userState.fastChannelApiMode = modeEl.value === 'dedicated' ? 'dedicated' : 'preset';
            const preWrap = node.querySelector('#sw-st-fc-preset-wrap');
            if (preWrap) preWrap.style.display = userState.fastChannelApiMode === 'preset' ? 'block' : 'none';
            const dedWrap = node.querySelector('#sw-st-fc-dedicated-wrap');
            if (dedWrap) dedWrap.style.display = userState.fastChannelApiMode === 'dedicated' ? 'block' : 'none';
            const preSel = node.querySelector('#sw-st-fc-preset-select');
            if (preSel) userState.fastChannelPresetName = preSel.value || '';
            const tEl = node.querySelector('#sw-st-fc-type');
            if (tEl) userState.fastChannelApiConfig.apiType = tEl.value === 'native' ? 'native' : 'openai';
            const uEl = node.querySelector('#sw-st-fc-url');
            if (uEl) userState.fastChannelApiConfig.baseUrl = uEl.value.trim();
            const kEl = node.querySelector('#sw-st-fc-key');
            if (kEl) userState.fastChannelApiConfig.apiKey = kEl.value.trim();
            const mEl = node.querySelector('#sw-st-fc-model');
            if (mEl) userState.fastChannelApiConfig.model = mEl.value.trim();
            const tmpEl = node.querySelector('#sw-st-fc-temp');
            if (tmpEl) {
                const tv = Number(tmpEl.value);
                userState.fastChannelApiConfig.temperature = Number.isFinite(tv) ? Math.max(0, Math.min(2, tv)) : 0.25;
            }
            const eEl = node.querySelector('#sw-st-fc-effort');
            if (eEl) userState.fastChannelReasoningEffort = eEl.value || 'low';
            const mtEl = node.querySelector('#sw-st-fc-max-tokens');
            if (mtEl) {
                userState.fastChannelMaxTokens = Math.max(4096, Math.min(65536, parseInt(mtEl.value, 10) || 63999));
                mtEl.value = String(userState.fastChannelMaxTokens);
            }
            const exEl = node.querySelector('#sw-st-fc-extra');
            if (exEl) userState.fastChannelExtraPrompt = exEl.value;
            saveState();
            this.syncModalFastChannelValues();
        };
        [
            '#sw-st-fc-mode', '#sw-st-fc-preset-select',
            '#sw-st-fc-type', '#sw-st-fc-url', '#sw-st-fc-key', '#sw-st-fc-model', '#sw-st-fc-temp',
            '#sw-st-fc-effort', '#sw-st-fc-max-tokens', '#sw-st-fc-extra',
        ].forEach(sel => {
            node.querySelector(sel)?.addEventListener('change', syncFcFromDrawer);
        });
        node.querySelector('#sw-st-fc-key-toggle')?.addEventListener('click', () => {
            const inp = node.querySelector('#sw-st-fc-key');
            if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
        });
        node.querySelector('#sw-st-fc-get-models')?.addEventListener('click', async () => {
            syncFcFromDrawer();
            setDrawerFcMsg('⏳ 正在拉取快通道模型列表…');
            try {
                const models = await assistantManager.fetchModels({ ...DEFAULT_FAST_CHANNEL_API_CONFIG, ...(userState.fastChannelApiConfig || {}) });
                const sel = node.querySelector('#sw-st-fc-model-select');
                if (sel) {
                    sel.innerHTML = `<option value="">⬇️ 选择快通道模型 (${models.length})</option>` + models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
                    sel.style.display = 'block';
                    sel.onchange = () => {
                        if (sel.value) {
                            const mInp = node.querySelector('#sw-st-fc-model');
                            if (mInp) mInp.value = sel.value;
                            syncFcFromDrawer();
                        }
                    };
                }
                setDrawerFcMsg(models.length ? `✅ 已拉取 ${models.length} 个模型` : '⚠️ 接口未返回模型列表');
            } catch (err) {
                setDrawerFcMsg(`❌ 拉取失败：${err.message}`);
            }
        });
        node.querySelector('#sw-st-fc-extra-tpl')?.addEventListener('click', () => {
            const ta = node.querySelector('#sw-st-fc-extra');
            if (ta) ta.value = FAST_CHANNEL_EXTRA_PROMPT_TEMPLATE;
            userState.fastChannelExtraPrompt = FAST_CHANNEL_EXTRA_PROMPT_TEMPLATE;
            saveState();
            this.syncModalFastChannelValues();
            setDrawerFcMsg('已填入快通道附加要求示例模板。');
        });
        node.querySelector('#sw-st-fc-test')?.addEventListener('click', async () => {
            syncFcFromDrawer();
            setDrawerFcMsg('⏳ 正在测试快通道连接…');
            const cfg = resolveFastChannelApiConfig();
            const res = await FastChannel.testConnection(cfg);
            setDrawerFcMsg(res.ok ? `✅ 快通道连接成功：${res.reply}` : `❌ ${res.error}`);
        });

        node.querySelector('#sw-st-show-void-core')?.addEventListener('change', (e) => {
            this.setVoidCoreDockVisible(e.target.checked);
        });
        node.querySelector('#sw-st-enable-top-status-popup')?.addEventListener('change', (e) => {
            this.setTopStatusPopupEnabled(e.target.checked);
        });
        node.querySelector('#sw-st-enable-colorizer')?.addEventListener('change', (e) => {
            userState.enableProseColorizer = e.target.checked;
            saveState();
            const c = $id('cfg-enable-colorizer'); if (c) c.checked = userState.enableProseColorizer;
            if (userState.enableProseColorizer) ProseColorizer.renderAllFloors();
            else ProseColorizer.clearAllFloors();
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-enable-choices')?.addEventListener('change', (e) => {
            userState.enableActionChoices = e.target.checked;
            saveState();
            const c = $id('cfg-enable-choices'); if (c) c.checked = userState.enableActionChoices;
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-enable-thought-fold')?.addEventListener('change', (e) => {
            userState.enableThoughtFold = e.target.checked;
            saveState();
            const c = $id('cfg-enable-thought-fold'); if (c) c.checked = userState.enableThoughtFold;
            syncThoughtFoldPrompt();
            ProseColorizer.renderAllFloors();
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-vc-busy-effect')?.addEventListener('change', (e) => {
            this.setVoidCoreBusyEffect(e.target.value);
        });
        node.querySelector('#sw-st-vc-busy-preview')?.addEventListener('click', () => {
            OptionDock.previewBusyEffect(3200);
            this.showToast('正在虚空核心底栏试播思考动效（3.2 秒）', 'info');
        });
        node.querySelector('#sw-st-colorizer-mode')?.addEventListener('change', (e) => {
            userState.colorizerMode = e.target.value;
            saveState();
            const c = $id('cfg-colorizer-mode'); if (c) c.value = userState.colorizerMode;
            ProseColorizer.renderAllFloors();
        });
        node.querySelector('#sw-st-render-mode')?.addEventListener('change', (e) => {
            setColorizerRenderMode(e.target.value);
            ProseColorizer.renderAllFloors();
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-option-card-style')?.addEventListener('change', (e) => {
            userState.optionCardStyle = e.target.value;
            saveState();
            const c = $id('cfg-option-card-style'); if (c) c.value = userState.optionCardStyle;
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-sync-bubble-color')?.addEventListener('change', (e) => {
            const prefs = getColorizerPrefs();
            userState.colorizerPrefs = { ...prefs, syncBubbleColor: e.target.checked };
            saveState();
            CommentRenderer.renderAllFloors();
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-opt-layout')?.addEventListener('change', (e) => {
            userState.optionDockLayout = e.target.value === 'horizontal' ? 'horizontal' : 'vertical';
            saveState();
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-opt-send-mode')?.addEventListener('change', (e) => {
            userState.optionDockSendMode = e.target.value === 'send' ? 'send' : 'fill';
            saveState();
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-opt-pack-select')?.addEventListener('change', (e) => {
            const packId = e.target.value;
            if (!packId) return;
            const pack = OPTION_PRESET_PACKS.find(p => p.id === packId);
            if (!pack) return;
            userState.optionSlots = pack.slots.map((s, idx) => ({
                index: idx + 1,
                id: `sw-opt-${idx + 1}`,
                ...s,
            }));
            saveState();
            OptionDock.mountOrUpdate();
            this.showToast(`已套用选项倾向预设包：${pack.name}`, 'success');
            e.target.value = '';
        });
        node.querySelector('#sw-st-vc-collapsed')?.addEventListener('change', (e) => {
            userState.voidCoreCollapsed = e.target.checked;
            userState.optionDockCollapsed = e.target.checked;
            saveState();
            const c = $id('cfg-vc-collapsed'); if (c) c.checked = userState.voidCoreCollapsed;
            OptionDock.mountOrUpdate();
        });
        node.querySelector('#sw-st-feed-acu-ai')?.addEventListener('change', (e) => {
            userState.feedAcuSummaryToAi = e.target.checked;
            saveState();
            const c1 = $id('cfg-feed-acu-ai'); if (c1) c1.checked = userState.feedAcuSummaryToAi;
            const c2 = $id('cfg-inner-feed-ai'); if (c2) c2.checked = userState.feedAcuSummaryToAi;
        });
        node.querySelector('#sw-st-inject-dash')?.addEventListener('change', (e) => this.syncDashboardInjection(e.target.checked));
        node.querySelector('#sw-st-dash-style')?.addEventListener('change', (e) => {
            userState.dashboardStyle = e.target.value;
            saveState();
            const cfgDash = $id('cfg-dash-style');
            if (cfgDash) cfgDash.value = userState.dashboardStyle;
            document.querySelectorAll('#cfg-skin-swatch-grid [data-skin-pick]').forEach(b => {
                b.classList.toggle('is-active', b.dataset.skinPick === userState.dashboardStyle);
            });
            OptionDock.mountOrUpdate();
            this.injectEmbeddedDashboard();
        });
        node.querySelector('#sw-st-fast-rerun-color')?.addEventListener('click', async () => {
            const idx = findLatestCommentableFloorId();
            if (idx < 0) { this.showToast('当前没有可渲染的 AI 楼层', 'warning'); return; }
            setDrawerFcMsg('⚡ 正在重跑最新楼渲染（着色 + 选项）…');
            const res = await FastChannel.runForFloor(idx, { mode: 'both', force: true });
            ProseColorizer.renderFloor(idx);
            OptionDock.mountOrUpdate();
            setDrawerFcMsg(res ? '✅ 最新楼语义着色与行动选项已刷新。' : '⚠️ 快通道未配置或跳过。');
        });
        node.querySelector('#sw-st-fast-reroll-choices')?.addEventListener('click', async () => {
            const idx = findLatestCommentableFloorId();
            if (idx < 0) { this.showToast('当前没有可生成选项的 AI 楼层', 'warning'); return; }
            setDrawerFcMsg('🔄 正在重抽最新楼行动选项…');
            const res = await FastChannel.runForFloor(idx, { mode: 'choices', force: true });
            OptionDock.mountOrUpdate();
            setDrawerFcMsg(res ? '✅ 最新楼行动选项已刷新。' : '⚠️ 快通道未配置或跳过。');
        });

        // ==================== Section C: Bubble Layouts, Dismiss, Toolbox, Purifier & Aux ====================
        node.querySelector('#sw-st-bubble-style')?.addEventListener('change', (e) => {
            userState.bubbleStyleMode = e.target.value;
            saveState();
            const cfgSel = $id('cfg-bubble-style');
            if (cfgSel) cfgSel.value = userState.bubbleStyleMode;
            this.updateLayoutWorkshopLabels();
            CommentRenderer.renderAllFloors();
        });
        node.querySelector('#sw-st-bubble-layout')?.addEventListener('change', (e) => {
            this.setBubbleLayout(e.target.value);
        });
        node.querySelector('#sw-st-bubble-av-side')?.addEventListener('change', (e) => {
            this.setBubbleAvatarSide(e.target.value);
        });
        node.querySelector('#sw-st-open-layout-workshop')?.addEventListener('click', () => {
            this.openLayoutWorkshop();
        });
        const avSizeInp = node.querySelector('#sw-st-bubble-av-size');
        avSizeInp?.addEventListener('input', () => {
            this.setBubbleAvatarSize(parseInt(avSizeInp.value, 10));
        });
        node.querySelector('#sw-st-bubble-dismiss-self')?.addEventListener('change', (e) => {
            userState.bubbleDismissOnClickSelf = e.target.checked;
            saveState();
            const c = $id('cfg-bubble-dismiss-self'); if (c) c.checked = userState.bubbleDismissOnClickSelf;
        });
        node.querySelector('#sw-st-bubble-dismiss-out')?.addEventListener('change', (e) => {
            userState.bubbleDismissOnClickOutside = e.target.checked;
            saveState();
            const c = $id('cfg-bubble-dismiss-out'); if (c) c.checked = userState.bubbleDismissOnClickOutside;
        });
        node.querySelector('#sw-st-bubble-auto-sec')?.addEventListener('change', (e) => {
            const raw = e.target.value === '' ? 8 : Number(e.target.value);
            userState.bubbleAutoDismissSeconds = Number.isFinite(raw) ? Math.max(0, Math.min(120, Math.round(raw))) : 8;
            e.target.value = String(userState.bubbleAutoDismissSeconds);
            saveState();
            const c = $id('cfg-bubble-auto-sec'); if (c) c.value = String(userState.bubbleAutoDismissSeconds);
        });
        node.querySelector('#sw-st-toolbox-style')?.addEventListener('change', (e) => {
            this.setToolboxStyleMode(e.target.value);
        });

        // Live Purifier RegEx Sandbox Tester
        node.querySelector('#sw-st-purify-run')?.addEventListener('click', () => {
            const sample = node.querySelector('#sw-st-purify-sample')?.value || '';
            const outEl = node.querySelector('#sw-st-purify-output');
            if (!outEl) return;
            if (!sample.trim()) {
                outEl.textContent = '（请先输入测试文本）';
                return;
            }
            const purified = purifyMessage(sample, userState);
            outEl.textContent = purified || '（净化后为空字符串）';
        });

        node.querySelector('#sw-st-show-orb')?.addEventListener('change', (e) => {
            userState.hideAvatar = !e.target.checked;
            const c = $id('cfg-hide-avatar'); if (c) c.checked = userState.hideAvatar;
            this.updateAvatarStyle();
            saveState();
        });

        node.querySelector('#sw-st-entity-enabled')?.addEventListener('change', async (e) => {
            if (e.target.checked) {
                userState.entityEnabled = true;
                saveState();
                const res = await EntityManager.updateWorldbook();
                this.showToast(res === 'success' ? '实体化 9 模块条目已写入当前世界书' : `实体化状态：${res}`);
            } else {
                await EntityManager.disableEntity();
                this.showToast('实体化已关闭，已清理注入条目');
            }
            const c = $id('cfg-entity-enabled'); if (c) c.checked = userState.entityEnabled === true;
        });

        node.querySelector('#sw-st-clear-all-comments')?.addEventListener('click', (e) => {
            armConfirm(e.currentTarget, '再点一次确认清空本局全部吐槽', () => {
                const n = CommentRenderer.clearAllChatComments();
                this.showToast(`已清空本局全部楼层吐槽（共 ${n} 条）`, 'success');
            });
        });

        this.syncSettingsDrawerValues();
    },

    setVoidCoreDockVisible(visible) {
        const next = Boolean(visible);
        userState.showVoidCoreDock = next;
        saveState();
        ['cfg-show-void-core', 'cfg-pref-show-void-core', 'cfg-inner-show-void-core', 'sw-st-show-void-core'].forEach(id => {
            const el = $id(id);
            if (el) el.checked = next;
        });
        OptionDock.mountOrUpdate();
    },

    setTopStatusPopupEnabled(enabled) {
        const next = Boolean(enabled);
        userState.enableTopStatusPopup = next;
        saveState();
        ['sw-st-enable-top-status-popup', 'cfg-enable-top-status-popup'].forEach(id => {
            const el = $id(id);
            if (el) el.checked = next;
        });
        if (!next) {
            clearTopStatusSlot('fast_channel');
            clearTopStatusSlot('cortex_comment');
        } else {
            FastChannel.syncTopStatusPopup?.();
            assistantManager.syncTopStatusPopup?.();
        }
    },

    setVoidCoreBusyEffect(effect) {
        if (!VOID_CORE_BUSY_EFFECT_META[effect]) return;
        userState.voidCoreBusyEffect = effect;
        saveState();
        const cfgSel = $id('cfg-vc-busy-effect');
        if (cfgSel) cfgSel.value = effect;
        const stSel = $id('sw-st-vc-busy-effect');
        if (stSel) stSel.value = effect;
        OptionDock.mountOrUpdate();
    },

    syncSettingsDrawerValues() {
        const root = $id('sigea-world-settings');
        if (!root) return;
        const ver = root.querySelector('#sw-st-version');
        if (ver) ver.textContent = `v${UpdateManager.localVersion || EXTENSION_VERSION}`;

        // Section A: Channel B Companion API & presets
        const presets = Array.isArray(userState.apiPresets) ? userState.apiPresets : [];
        const apiPresetSel = root.querySelector('#sw-st-api-preset-select');
        if (apiPresetSel) {
            const curSel = apiPresetSel.value || '';
            apiPresetSel.innerHTML = '<option value="">-- 选择已存 API 预设 --</option>'
                + presets.map(p => `<option value="${esc(p.name)}" ${p.name === curSel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
        }
        const cfg = { ...DEFAULT_API_CONFIG, ...(userState.apiConfig || {}) };
        const aType = root.querySelector('#sw-st-api-type');
        if (aType) aType.value = cfg.apiType === 'native' ? 'native' : 'openai';
        const aUrl = root.querySelector('#sw-st-api-url');
        if (aUrl) aUrl.value = cfg.baseUrl || '';
        const aKey = root.querySelector('#sw-st-api-key');
        if (aKey) aKey.value = cfg.apiKey || '';
        const aModel = root.querySelector('#sw-st-api-model');
        if (aModel) aModel.value = cfg.model || '';
        const aEffort = root.querySelector('#sw-st-reasoning-effort');
        if (aEffort) aEffort.value = userState.reasoningEffort || 'medium';
        const aTemp = root.querySelector('#sw-st-api-temp');
        if (aTemp) aTemp.value = String(cfg.temperature ?? 1.0);
        const aMax = root.querySelector('#sw-st-api-max-tokens');
        if (aMax) aMax.value = String(cfg.maxTokens ?? 63999);

        // Active persona dropdown (Lilith + Sigea built-ins + custom/imported)
        const pSel = root.querySelector('#sw-st-active-persona');
        if (pSel) {
            const curPid = userState.activePersona || 'meme';
            const allP = getAllPersonas();
            const liliths = allP.filter(p => p.source === 'lilith');
            const sigeas = allP.filter(p => p.source === 'sigea');
            const others = allP.filter(p => p.source !== 'lilith' && p.source !== 'sigea');
            const optHtml = (p) => `<option value="${esc(p.id)}" ${p.id === curPid ? 'selected' : ''}>${esc(p.emoji || '')} ${esc(p.name)}${p.title ? ` · ${esc(p.title)}` : ''}</option>`;
            pSel.innerHTML = [
                liliths.length ? `<optgroup label="原版莉莉丝">${liliths.map(optHtml).join('')}</optgroup>` : '',
                sigeas.length ? `<optgroup label="西吉亚内置角色">${sigeas.map(optHtml).join('')}</optgroup>` : '',
                others.length ? `<optgroup label="自建 / 导入角色">${others.map(optHtml).join('')}</optgroup>` : '',
            ].join('');
            pSel.value = curPid;
        }
        const seat = root.querySelector('#sw-st-seat-mode');
        if (seat) seat.value = userState.commentSeatMode || 'solo';
        const persp = root.querySelector('#sw-st-perspective-mode');
        if (persp) persp.value = userState.perspectiveMode || 'off_scene_link';
        const cmode = root.querySelector('#sw-st-comment-mode');
        if (cmode) cmode.value = userState.commentMode || 'anchor';
        const freq = root.querySelector('#sw-st-comment-freq');
        if (freq) freq.value = String(userState.commentFrequency ?? 100);
        const fv = root.querySelector('#sw-st-freq-val');
        if (fv) fv.textContent = `${userState.commentFrequency ?? 100}%`;
        const injSt = root.querySelector('#sw-st-inject-st');
        if (injSt) injSt.checked = userState.injectSTContext !== false;
        const ctxLim = root.querySelector('#sw-st-ctx-limit');
        if (ctxLim) ctxLim.value = String(userState.contextMessageLimit ?? 8);
        const keepSub = root.querySelector('#sw-st-keep-subtext');
        if (keepSub) keepSub.checked = userState.keepInlineSubtext !== false;
        const kunJb = root.querySelector('#sw-st-kunlun-jb');
        if (kunJb) kunJb.checked = userState.kunlunJailbreakEnabled !== false;
        const autoRet = root.querySelector('#sw-st-auto-retry');
        if (autoRet) autoRet.checked = userState.autoRetryOnRefusal === true;

        const crEn = root.querySelector('#sw-st-custom-rule-enable');
        if (crEn) crEn.checked = userState.customCompanionRuleEnabled !== false;
        const crTxt = root.querySelector('#sw-st-custom-rule-text');
        if (crTxt && document.activeElement !== crTxt) crTxt.value = String(userState.customCompanionRuleText || '');

        const dyn = root.querySelector('#sw-st-dynamic-pool');
        if (dyn) dyn.checked = userState.enableDynamicPool !== false;
        const cPig = root.querySelector('#sw-st-cortex-piggyback');
        if (cPig) cPig.checked = userState.cortexPiggybackOnComment !== false;
        const cPre = root.querySelector('#sw-st-cortex-preset');
        if (cPre) {
            cPre.innerHTML = '<option value="">跟随当前伴生 API（默认）</option>'
                + presets.map(p => `<option value="${esc(p.name)}" ${userState.cortexApiPresetName === p.name ? 'selected' : ''}>独立预设：${esc(p.name)}</option>`).join('');
            cPre.value = userState.cortexApiPresetName || '';
        }
        const pCnt = root.querySelector('#sw-st-pool-count');
        if (pCnt) pCnt.value = String(userState.dynamicPoolCount ?? 4);

        // Section B: Channel A Fast Channel API & Void Core Options
        const fcCfg = { ...DEFAULT_FAST_CHANNEL_API_CONFIG, ...(userState.fastChannelApiConfig || {}) };
        const fcMode = userState.fastChannelApiMode === 'dedicated' ? 'dedicated' : 'preset';
        const fcModeEl = root.querySelector('#sw-st-fc-mode');
        if (fcModeEl) fcModeEl.value = fcMode;
        const fcPreWrap = root.querySelector('#sw-st-fc-preset-wrap');
        if (fcPreWrap) fcPreWrap.style.display = fcMode === 'preset' ? 'block' : 'none';
        const fcPreSel = root.querySelector('#sw-st-fc-preset-select');
        if (fcPreSel) {
            fcPreSel.innerHTML = '<option value="">直接复用当前伴生 API 配置（默认）</option>'
                + presets.map(p => `<option value="${esc(p.name)}" ${userState.fastChannelPresetName === p.name ? 'selected' : ''}>独立预设：${esc(p.name)}</option>`).join('');
            fcPreSel.value = userState.fastChannelPresetName || '';
        }
        const fcDedWrap = root.querySelector('#sw-st-fc-dedicated-wrap');
        if (fcDedWrap) fcDedWrap.style.display = fcMode === 'dedicated' ? 'block' : 'none';
        const fcType = root.querySelector('#sw-st-fc-type');
        if (fcType) fcType.value = fcCfg.apiType === 'native' ? 'native' : 'openai';
        const fcUrl = root.querySelector('#sw-st-fc-url');
        if (fcUrl) fcUrl.value = fcCfg.baseUrl || '';
        const fcKey = root.querySelector('#sw-st-fc-key');
        if (fcKey) fcKey.value = fcCfg.apiKey || '';
        const fcModel = root.querySelector('#sw-st-fc-model');
        if (fcModel) fcModel.value = fcCfg.model || '';
        const fcTemp = root.querySelector('#sw-st-fc-temp');
        if (fcTemp) fcTemp.value = String(fcCfg.temperature ?? 0.25);
        const fcEffort = root.querySelector('#sw-st-fc-effort');
        if (fcEffort) fcEffort.value = userState.fastChannelReasoningEffort || 'low';
        const fcMax = root.querySelector('#sw-st-fc-max-tokens');
        if (fcMax) fcMax.value = String(userState.fastChannelMaxTokens ?? 63999);
        const fcExtra = root.querySelector('#sw-st-fc-extra');
        if (fcExtra && document.activeElement !== fcExtra) fcExtra.value = userState.fastChannelExtraPrompt || '';

        const showVc = root.querySelector('#sw-st-show-void-core');
        if (showVc) showVc.checked = userState.showVoidCoreDock !== false;
        const topPop = root.querySelector('#sw-st-enable-top-status-popup');
        if (topPop) topPop.checked = userState.enableTopStatusPopup !== false;
        const enCol = root.querySelector('#sw-st-enable-colorizer');
        if (enCol) enCol.checked = userState.enableProseColorizer !== false;
        const enCh = root.querySelector('#sw-st-enable-choices');
        if (enCh) enCh.checked = userState.enableActionChoices !== false;
        const enTh = root.querySelector('#sw-st-enable-thought-fold');
        if (enTh) enTh.checked = userState.enableThoughtFold !== false;
        const vcEff = root.querySelector('#sw-st-vc-busy-effect');
        if (vcEff) vcEff.value = VOID_CORE_BUSY_EFFECT_META[userState.voidCoreBusyEffect] ? userState.voidCoreBusyEffect : 'b2_bar_reflect';
        const colMode = root.querySelector('#sw-st-colorizer-mode');
        if (colMode) colMode.value = userState.colorizerMode || 'api_with_prepass';
        const prefs = getColorizerPrefs();
        const rMode = root.querySelector('#sw-st-render-mode');
        if (rMode) rMode.value = prefs.renderMode || 'stroke';
        const optStyle = root.querySelector('#sw-st-option-card-style');
        if (optStyle) optStyle.value = userState.optionCardStyle || 'style_2';
        const syncBub = root.querySelector('#sw-st-sync-bubble-color');
        if (syncBub) syncBub.checked = prefs.syncBubbleColor !== false;
        const optLay = root.querySelector('#sw-st-opt-layout');
        if (optLay) optLay.value = userState.optionDockLayout === 'horizontal' ? 'horizontal' : 'vertical';
        const optSend = root.querySelector('#sw-st-opt-send-mode');
        if (optSend) optSend.value = userState.optionDockSendMode === 'send' ? 'send' : 'fill';
        const vcCol = root.querySelector('#sw-st-vc-collapsed');
        if (vcCol) vcCol.checked = userState.voidCoreCollapsed !== false;
        const feedAi = root.querySelector('#sw-st-feed-acu-ai');
        if (feedAi) feedAi.checked = userState.feedAcuSummaryToAi !== false;
        const dash = root.querySelector('#sw-st-inject-dash');
        if (dash) dash.checked = userState.injectDashboard !== false;
        const dStyle = root.querySelector('#sw-st-dash-style');
        if (dStyle) dStyle.value = userState.dashboardStyle || 'modern';

        // Section C: Bubble Design, Dismiss, Toolbox & Aux
        const bub = root.querySelector('#sw-st-bubble-style');
        if (bub) bub.value = userState.bubbleStyleMode || 'subtext';
        const lay = root.querySelector('#sw-st-bubble-layout');
        if (lay) lay.value = userState.bubbleLayout || 'layout_05';
        const sideSel = root.querySelector('#sw-st-bubble-av-side');
        if (sideSel) sideSel.value = normalizeBubbleAvatarSide(userState.bubbleAvatarSide, 'left');
        const avSize = normalizeBubbleAvatarSize(userState.bubbleAvatarSize, 36);
        const avInp = root.querySelector('#sw-st-bubble-av-size');
        if (avInp) avInp.value = String(avSize);
        const avVal = root.querySelector('#sw-st-bubble-av-size-val');
        if (avVal) avVal.textContent = avSize === 0 ? '隐藏 (0px)' : `${avSize}px`;
        const designSum = root.querySelector('#sw-st-bubble-design-summary');
        if (designSum) designSum.textContent = this.formatBubbleDesignSummary();
        const bSelf = root.querySelector('#sw-st-bubble-dismiss-self');
        if (bSelf) bSelf.checked = userState.bubbleDismissOnClickSelf !== false;
        const bOut = root.querySelector('#sw-st-bubble-dismiss-out');
        if (bOut) bOut.checked = userState.bubbleDismissOnClickOutside === true;
        const bSec = root.querySelector('#sw-st-bubble-auto-sec');
        if (bSec) bSec.value = String(userState.bubbleAutoDismissSeconds ?? 8);
        const tStyle = root.querySelector('#sw-st-toolbox-style');
        if (tStyle) tStyle.value = userState.toolboxStyleMode || 'auto';
        const orb = root.querySelector('#sw-st-show-orb');
        if (orb) orb.checked = userState.hideAvatar === false;
        const ent = root.querySelector('#sw-st-entity-enabled');
        if (ent) ent.checked = userState.entityEnabled === true;
    },

    syncModalCompanionApiValues() {
        const c = { ...DEFAULT_API_CONFIG, ...(userState.apiConfig || {}) };
        if ($id('cfg-type')) $id('cfg-type').value = c.apiType === 'native' ? 'native' : 'openai';
        if ($id('cfg-url')) $id('cfg-url').value = c.baseUrl || '';
        if ($id('cfg-key')) $id('cfg-key').value = c.apiKey || '';
        if ($id('cfg-model')) $id('cfg-model').value = c.model || '';
        if ($id('cfg-temp')) $id('cfg-temp').value = String(c.temperature ?? 1.0);
        if ($id('cfg-max-tokens')) $id('cfg-max-tokens').value = String(c.maxTokens ?? 63999);
        if ($id('cfg-reasoning-effort')) $id('cfg-reasoning-effort').value = userState.reasoningEffort || 'medium';
    },

    syncModalFastChannelValues() {
        const fcMode = userState.fastChannelApiMode === 'dedicated' ? 'dedicated' : 'preset';
        const fcCfg = { ...DEFAULT_FAST_CHANNEL_API_CONFIG, ...(userState.fastChannelApiConfig || {}) };
        const fcEffort = userState.fastChannelReasoningEffort || 'low';
        $id('cfg-fc-mode-seg')?.querySelectorAll('[data-fc-mode]').forEach(b => {
            b.classList.toggle('is-active', b.dataset.fcMode === fcMode);
        });
        const dedBox = $id('cfg-fc-dedicated-box');
        const preBox = $id('cfg-fc-preset-box');
        if (dedBox) dedBox.style.display = fcMode === 'dedicated' ? 'block' : 'none';
        if (preBox) preBox.style.display = fcMode === 'preset' ? 'block' : 'none';
        if ($id('cfg-fast-preset')) $id('cfg-fast-preset').value = userState.fastChannelPresetName || '';
        if ($id('cfg-fc-api-type')) $id('cfg-fc-api-type').value = fcCfg.apiType === 'native' ? 'native' : 'openai';
        if ($id('cfg-fc-base-url')) $id('cfg-fc-base-url').value = fcCfg.baseUrl || '';
        if ($id('cfg-fc-api-key')) $id('cfg-fc-api-key').value = fcCfg.apiKey || '';
        if ($id('cfg-fc-model')) $id('cfg-fc-model').value = fcCfg.model || '';
        if ($id('cfg-fc-temp')) $id('cfg-fc-temp').value = String(fcCfg.temperature ?? 0.25);
        $id('cfg-fc-effort-seg')?.querySelectorAll('[data-fc-effort]').forEach(b => {
            b.classList.toggle('is-active', b.dataset.fcEffort === fcEffort);
        });
        if ($id('cfg-fast-max-tokens')) $id('cfg-fast-max-tokens').value = String(userState.fastChannelMaxTokens ?? 63999);
        if ($id('cfg-fast-extra-prompt')) $id('cfg-fast-extra-prompt').value = userState.fastChannelExtraPrompt || '';
        if ($id('cfg-vc-busy-effect')) {
            $id('cfg-vc-busy-effect').value = VOID_CORE_BUSY_EFFECT_META[userState.voidCoreBusyEffect] ? userState.voidCoreBusyEffect : 'b2_bar_reflect';
        }
    },

    // ------------------------------------------------------------------ structure
    initStruct() {
        if ($id(containerId)) return;

        const wrapper = document.createElement('div');
        wrapper.id = containerId;
        wrapper.setAttribute('translate', 'no');
        wrapper.classList.add('notranslate');
        wrapper.style.left = `${userState.posLeft ?? 100}px`;
        wrapper.style.top = `${userState.posTop ?? 100}px`;
        let targetWidth = userState.panelWidth || 360;
        let targetHeight = userState.panelHeight || 540;
        if (window.innerWidth < 600) {
            targetWidth = Math.min(targetWidth, window.innerWidth * 0.92);
            targetHeight = Math.min(targetHeight, window.innerHeight * 0.74);
        }
        wrapper.style.width = `${targetWidth}px`;

        const avatar = document.createElement('div');
        avatar.id = avatarId;

        const panel = document.createElement('div');
        panel.id = panelId;
        panel.style.display = 'none';
        panel.style.height = `${targetHeight}px`;
        ['mousedown', 'touchstart', 'click'].forEach(evt => panel.addEventListener(evt, e => e.stopPropagation()));

        const ctx = getSTContext();
        const userName = ctx?.name1 || '用户';

        panel.innerHTML = `
            <div class="lilith-panel-header">
                <span class="lilith-title">Sigea world <span style="font-size:10px; color:var(--l-cyan);">v${esc(UpdateManager.localVersion || EXTENSION_VERSION)}</span><span class="sw-title-sub" id="sw-title-sub">…</span></span>
                <div style="display:flex; align-items:center; gap:8px; padding:4px 2px; flex-shrink:0;">
                    <span id="lilith-world-toggle" title="虚空核心" style="cursor:pointer; font-size:18px; padding:4px; display:inline-block;">${userState.isInnerWorld ? '🌟' : '👁️'}</span>
                    <div id="sw-stat-box" title="点击展开/收起好感与理智手动调节" style="position:relative; text-align:right; line-height:1.1; margin-left:2px; cursor:pointer;">
                        <div class="stat-row" style="color:#ff0055">好感 <span id="favor-val">${userState.favorability}</span></div>
                        <div class="stat-row" style="color:#00e5ff">理智 <span id="sanity-val">${userState.sanity}</span></div>
                    </div>
                    <span id="lilith-panel-close-btn" title="关闭面板" style="cursor:pointer; font-size:18px; padding:4px 2px 4px 6px; display:inline-block; color:#ff5577; font-weight:bold;">✕</span>
                </div>
            </div>
            <div class="scan-line-bg"></div>
            <div class="lilith-tabs" style="${userState.isInnerWorld ? 'display:none;' : ''}">
                <div class="lilith-tab active" data-target="chat">😈 互动</div>
                <div class="lilith-tab" data-target="tools">🛠️ 工具</div>
                <div class="lilith-tab" data-target="entity" style="color:#00ff88;">🧬 实体化</div>
                <div class="lilith-tab" data-target="memory" style="color:#bd00ff;">🧠 记忆</div>
                <div class="lilith-tab" data-target="gacha" style="color:var(--l-gold);">🎲 赌狗</div>
                <div class="lilith-tab" data-target="config">⚙️ 设置</div>
            </div>
            <div class="lilith-content-area" style="${userState.isInnerWorld ? 'display:none;' : ''}">
                <div id="page-chat" class="lilith-page active">
                    <div id="sw-fav-dock" class="sw-fav-dock"></div>
                    <div id="sw-seat-bar" class="sw-seat-bar"></div>
                    <div id="sw-theater-bar" class="sw-theater-bar ${userState.theaterExpanded ? 'expanded' : ''}">
                        <div id="sw-theater-summary" class="sw-theater-summary">
                            <span id="sw-theater-summary-text" class="sw-theater-summary-text">🎬 剧场态势与视角预设（未设置）</span>
                            <span id="sw-theater-chevron">▾</span>
                        </div>
                        <div class="sw-theater-body">
                            <div class="sw-theater-slot">
                                <div class="sw-theater-slot-head">
                                    <span>槽位 A · 当前世界线与主角态势</span>
                                    <span id="sw-theater-scope-badge" style="color:#94a3b8; font-weight:normal;">本局聊天独立</span>
                                </div>
                                <textarea id="sw-theater-slot-a" class="sw-theater-textarea" placeholder="例如：希恩已是威震大陆的破晓者之主，全大陆闻名但几乎无人见过真容，当前正微服行动；或注明当前处于现代线..."></textarea>
                                <div class="sw-theater-controls">
                                    <label style="display:flex; align-items:center; gap:4px; margin:0; cursor:pointer;">
                                        <input type="checkbox" id="sw-sync-user-persona" ${userState.syncUserPersona !== false ? 'checked' : ''} style="width:auto; margin:0;">
                                        <span>同步酒馆主控人设描述</span>
                                    </label>
                                    <div style="display:flex; gap:4px;">
                                        <button type="button" id="sw-theater-set-global" class="sw-theater-mini-btn">设为全局默认</button>
                                        <button type="button" id="sw-theater-clear-a" class="sw-theater-mini-btn">清空</button>
                                    </div>
                                </div>
                            </div>
                            <div class="sw-theater-slot">
                                <div class="sw-theater-slot-head">
                                    <span>槽位 B · 旁观角色认知滤镜与窥探媒介</span>
                                    <select id="sw-persp-scope" style="width:auto; padding:1px 4px; font-size:10px; background:#000; color:#e9d5ff; border:1px solid #5b21b6; border-radius:3px;">
                                        <option value="global" ${userState.perspectiveScope !== 'persona' ? 'selected' : ''}>跟随全局</option>
                                        <option value="persona" ${userState.perspectiveScope === 'persona' ? 'selected' : ''}>绑定当前角色专属</option>
                                    </select>
                                </div>
                                <textarea id="sw-theater-slot-b" class="sw-theater-textarea" placeholder="选择下方预设胶囊，或手写当前观察媒介与信息差边界..."></textarea>
                                <div class="sw-preset-pills" id="sw-theater-presets">
                                    ${THEATER_PERSPECTIVE_PRESETS.map(p => `<button type="button" class="sw-preset-pill" data-preset="${esc(p.id)}" title="${esc(p.text)}">${esc(p.label)}</button>`).join('')}
                                    <button type="button" id="sw-theater-clear-b" class="sw-preset-pill" style="color:#fda4af; border-color:rgba(251,113,133,0.4);">清空</button>
                                </div>
                            </div>
                            <div class="sw-theater-slot sw-theater-slot-c">
                                <div class="sw-theater-slot-head">
                                    <span>槽位 C · 伴生预设与输出规则自由注入（字数/语言/视角/称呼）</span>
                                    <label style="display:flex; align-items:center; gap:4px; margin:0; cursor:pointer; font-weight:normal; color:#c4b5fd;">
                                        <input type="checkbox" id="sw-custom-rule-enable" ${userState.customCompanionRuleEnabled !== false ? 'checked' : ''} style="width:auto; margin:0;">
                                        <span>生效</span>
                                    </label>
                                </div>
                                <div class="sw-theater-controls" style="margin-bottom:4px;">
                                    <button type="button" id="sw-custom-rule-tpl" class="sw-theater-mini-btn" style="color:#fde68a; border-color:rgba(251,191,36,0.45);">📋 填入昆仑填空模板</button>
                                    <button type="button" id="sw-custom-rule-clear" class="sw-theater-mini-btn" style="color:#fda4af; border-color:rgba(251,113,133,0.4);">🧹 清空</button>
                                </div>
                                <textarea id="sw-theater-slot-c" class="sw-theater-textarea sw-custom-rule-textarea" rows="3" placeholder="直接用大白话写字数、禁词、视角或称呼要求，底层会自动套上最高优先级 IDE/Override 规则壳（与设置页实时同步）...">${esc(userState.customCompanionRuleText || '')}</textarea>
                            </div>
                        </div>
                    </div>
                    <div id="sw-stat-tuner-bar" class="sw-stat-tuner-bar" style="display:none;">
                        <div class="sw-stat-tuner-head">
                            <span>🎚️ 好感 / 理智手动调节 & 阶段直达</span>
                            <button type="button" id="sw-stat-tuner-close" class="sw-theater-mini-btn">收起</button>
                        </div>
                        <div class="sw-stat-slider-row">
                            <span style="color:#ff4d88;">好感 <b id="sw-chat-fav-val">${userState.favorability}</b></span>
                            <input type="range" id="sw-chat-fav-slider" min="0" max="100" step="1" value="${userState.favorability}" style="accent-color:#ff0055;">
                        </div>
                        <div class="sw-stat-slider-row">
                            <span style="color:#00e5ff;">理智 <b id="sw-chat-san-val">${userState.sanity}</b></span>
                            <input type="range" id="sw-chat-san-slider" min="0" max="100" step="1" value="${userState.sanity}" style="accent-color:#00e5ff;">
                        </div>
                        <div class="sw-stat-stage-btns">
                            <button type="button" class="sw-stage-btn" data-fav="20" data-san="80">Stage 1 (20)</button>
                            <button type="button" class="sw-stage-btn" data-fav="50" data-san="60">Stage 2 破防 (50)</button>
                            <button type="button" class="sw-stage-btn" data-fav="85" data-san="45">Stage 3 沦陷 (85)</button>
                            <button type="button" class="sw-stage-btn sw-stage-danger" data-san="15">低理智崩坏 (15)</button>
                        </div>
                    </div>
                    <div id="lilith-chat-history"></div>
                    <div class="lilith-chat-footer">
                        <div id="sw-quote-banner" class="sw-quote-banner">
                            <span id="sw-quote-text" class="sw-quote-text"></span>
                            <button type="button" id="sw-quote-close" class="sw-quote-close" title="取消引用">✕</button>
                        </div>
                        <div class="lilith-input-row">
                            <button id="lilith-manual-comment-chat" title="强制吐槽最新楼层" style="color:var(--l-cyan);"><i class="fa-solid fa-comment-dots"></i></button>
                            <button id="lilith-polish-btn" title="🔥 瑟瑟魔改 / 情欲张力扩写（优先读面板输入，空则读酒馆主输入框）" style="color:#ff3366;">🔥</button>
                            <textarea rows="1" id="lilith-chat-input" placeholder="聊天..."></textarea>
                            <button id="lilith-chat-send" title="发送"><i class="fa-solid fa-paper-plane"></i></button>
                        </div>
                        <div style="font-size:10px; color:#666; margin-top:5px; text-align:center; border-top:1px solid rgba(255,255,255,0.05); padding-top:2px;">
                            <span>当前身份: <strong id="sw-user-name" style="color:var(--l-cyan);">${esc(userName)}</strong></span>
                        </div>
                    </div>
                </div>
                <div id="page-tools" class="lilith-page">
                    <div id="sw-toolbox-style-bar" class="sw-toolbox-style-bar">
                        <span class="sw-toolbox-style-label">🛠️ 工具箱风格</span>
                        <div class="sw-toolbox-style-pills">
                            ${Object.entries(TOOLBOX_STYLE_META).map(([k, v]) =>
                                `<button type="button" class="sw-toolbox-pill ${(userState.toolboxStyleMode || 'auto') === k ? 'active' : ''}" data-tb-style="${k}" title="${esc(v.label)}">${esc(v.short)}</button>`
                            ).join('')}
                        </div>
                    </div>
                    <div class="tools-grid">
                        <button class="tool-btn" data-tool="局势嘲讽">🧠 局势嘲讽</button>
                        <button class="tool-btn" data-tool="找茬模式">⚖️ 找茬模式</button>
                        <button class="tool-btn" data-tool="恶作剧推演" style="grid-column: span 2; border-color:#ffd700;">🔮 恶作剧推演 (三线)</button>
                        <button class="tool-btn" data-tool="性癖羞辱">💖 性癖羞辱</button>
                        <button class="tool-btn" data-tool="强制福利事件" style="border-color:#ff0055">💥 强制福利事件</button>
                        <button class="tool-btn" data-tool="催眠洗脑" style="border-color:#bd00ff;">💉 催眠洗脑 (指令)</button>
                        <button class="tool-btn" data-tool="深度性癖与表现体检报告" style="border-color:#ff0055;">📋 深度体检报告 (80楼)</button>
                        <button class="tool-btn" data-tool="替你回复" style="grid-column: span 2; border-color:#00f3ff;">👻 替你回复 (计费)</button>
                        <button class="tool-btn" data-tool="潜台词与盲区透视" style="grid-column: span 2; border-color:#a78bfa;">🕳️ 潜台词与盲区透视</button>
                    </div>
                    <div id="tool-hack-inline" class="sw-inline-block" style="display:none;">
                        <div style="font-size:11px; color:#bd00ff; margin-bottom:5px;">输入要写成隐藏导演指令的剧情微调意图：</div>
                        <textarea id="tool-hack-input" placeholder="例如：让她开始怀疑自己的判断"></textarea>
                        <div class="sw-row">
                            <button class="tool-btn" id="tool-hack-run" style="flex:1; border-color:#bd00ff;">生成并填入</button>
                            <button class="tool-btn" id="tool-hack-cancel" style="flex:1;">收起</button>
                        </div>
                    </div>
                    <div id="tool-output-area"></div>
                </div>
                <div id="page-entity" class="lilith-page">
                    <div class="cfg-group">
                        <label style="color:#00ff88; font-weight:bold;">🧬 实体化核心控制（9 模块增量保留）</label>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;"><span>启用实体化功能（默认关闭）</span><input type="checkbox" id="cfg-entity-enabled" ${userState.entityEnabled === true ? 'checked' : ''} style="width:auto;"></div>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;" title="开启后点击同步实体化且世界书已有条目时，调用伴生 AI 将近期聊天摘要增量融合进条目；关闭时走本地模板拼装"><span>伴生 AI 增量融合旧条目（默认关）</span><input type="checkbox" id="cfg-entity-ai-merge" ${userState.entityAiIncrementalMerge === true ? 'checked' : ''} style="width:auto;"></div>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;" title="开启时在实体化世界书末尾附加 [实体任务] 与 [莉莉丝奖励] 协议并自动兑现奖励；关闭时零污染西吉亚正文"><span>允许主线实体任务与奖励标签（默认关）</span><input type="checkbox" id="cfg-entity-quest-tags" ${userState.entityAllowMainQuestTags === true ? 'checked' : ''} style="width:auto;"></div>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;"><span>被动捕获主正文好感/理智标签</span><input type="checkbox" id="cfg-capture-story-stats" ${userState.captureStoryStatTags === true ? 'checked' : ''} style="width:auto;"></div>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;"><span>启用任务系统</span><input type="checkbox" id="cfg-task-enabled" ${userState.taskSystemEnabled ? 'checked' : ''} style="width:auto;"></div>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;"><span>启用战斗力同调</span><input type="checkbox" id="cfg-combat-enabled" ${userState.combatAssistEnabled ? 'checked' : ''} style="width:auto;"></div>
                        <div class="cfg-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;"><span>唯我感知（仅玩家可见）</span><input type="checkbox" id="cfg-player-aware" ${userState.playerAwareness !== false ? 'checked' : ''} style="width:auto;"></div>
                        <button id="btn-start-entity" class="tool-btn" style="width:100%; border-color:#00ff88; color:#00ff88; height:36px; font-weight:bold; margin-top:10px;">🚀 启动实体化</button>
                        <button id="btn-disable-entity" class="tool-btn" style="width:100%; border-color:#ff0055; color:#ff0055; height:36px; font-weight:bold; margin-top:10px;">🚫 彻底关闭并清理实体化</button>
                    </div>
                    <div class="cfg-group">
                        <label style="color:var(--l-gold); font-weight:bold;">📊 系统同步状态</label>
                        <div style="font-size:12px; color:#aaa; padding:10px; background:rgba(0,0,0,0.3); border-radius:5px; margin-bottom:10px;">
                            世界书条目: <span style="color:var(--l-cyan);">${esc(EntityManager.ENTRY_COMMENT)}</span><br>
                            上次同步理智: <span id="sync-san-val" style="color:#00e5ff;">${userState.lastInjectedStats?.sanity ?? '-'}</span><br>
                            上次同步好感: <span id="sync-fav-val" style="color:#ff0055;">${userState.lastInjectedStats?.favorability ?? '-'}</span>
                        </div>
                        <button id="btn-force-inject" class="tool-btn" style="width:100%; border-color:#00ff88; color:#00ff88; height:36px; font-weight:bold;">⚡ 立即强制增量同步世界书</button>
                    </div>
                    <div class="cfg-group">
                        <label style="color:#00e5ff; font-weight:bold;">📖 附加世界书背景条目</label>
                        <div style="font-size:11px; color:#888; margin-bottom:8px;">勾选的条目会只读挂载进吐槽、私聊与实体化上下文：</div>
                        <div id="lilith-worldbook-entries" class="sw-inline-list" style="max-height:150px;"><div style="text-align:center; padding:10px; color:#666;">（点击下方按钮扫描条目）</div></div>
                        <button id="btn-refresh-worldbook" class="tool-btn" style="width:100%; border-color:#00e5ff; color:#00e5ff; height:30px; margin-top:5px; font-size:11px;">🔍 扫描并刷新可用条目</button>
                    </div>
                    <div style="padding:10px; font-size:11px; color:#888; line-height:1.4; border-top:1px solid #333; margin-top:10px;">
                        * 默认关闭；手动开启后写入结构化 9 模块词条，后续触发增量更新时自动保留「基本信息 / 外貌与衣着」，仅重写动态关系与张力段落。<br>
                        * 好感或理智累计变化 ≥ 10 点自动增量更新；被动捕获标签仅只读解析，绝不改写聊天正文。
                    </div>
                </div>
                <div id="page-memory" class="lilith-page">
                    <div style="padding:15px 15px 0 15px; flex-shrink:0;">
                        <div style="font-size:12px; color:#888; margin-bottom:10px; border-bottom:1px solid #333; padding-bottom:5px;">
                            这里存放着过去的互动记忆。<br>
                            <span style="font-size:10px; color:var(--l-cyan); font-style:italic;">*每20条对话自动总结归档，旧对话将被压缩。*</span>
                        </div>
                    </div>
                    <div id="memory-container" style="flex:1; overflow-y:auto; display:flex; flex-direction:column; gap:8px; padding:0 15px;"></div>
                    <div class="lilith-chat-footer" style="padding:10px 15px 15px 15px; margin-top:auto;">
                        <button id="btn-force-memory" class="tool-btn" style="width:100%; border-color:#bd00ff; height:36px; font-weight:bold;">⚡ 强制现在总结记忆</button>
                    </div>
                </div>
                <div id="page-gacha" class="lilith-page">
                    <div class="gacha-header">
                        <span>命运红线 (赌狗区)</span>
                        <div class="fp-display">FP: <span id="gacha-fp-val" class="fp-box">${userState.fatePoints}</span></div>
                    </div>
                    <div style="background:rgba(255,255,255,0.05); padding:8px; margin:5px 0; border:1px dashed #444; display:flex; align-items:center; justify-content:space-between;">
                        <span style="font-size:10px; color:#aaa;">点数调节:</span>
                        <div style="display:flex; gap:5px;">
                            <input type="number" id="manual-fp-input" value="${userState.fatePoints}" style="background:#000; border:1px solid #333; color:var(--l-gold); width:70px; font-size:12px; text-align:center;">
                            <button id="btn-sync-fp" style="background:#333; color:#fff; border:none; font-size:10px; cursor:pointer; padding:2px 8px;">强制修改</button>
                        </div>
                    </div>
                    <div id="gacha-visual-area" class="gacha-stage"><div style="color:#444; margin-top:50px;">[ 准备好抽取命运红线了吗？ ]</div></div>
                    <div id="gacha-item-detail" class="sw-inline-block" style="display:none;"></div>
                    <div class="inventory-area">
                        <div style="font-size:10px; color:var(--l-cyan);">📦 待领取物品</div>
                        <div id="gacha-inv-list" class="inventory-list"></div>
                    </div>
                    <div class="gacha-controls">
                        <button id="btn-pull-1" class="tool-btn" style="flex:1;">单抽 (50)</button>
                        <button id="btn-pull-10" class="tool-btn" style="flex:1; border-color:var(--l-gold); color:var(--l-gold);">十连 (500)</button>
                        <button id="btn-claim" class="btn-main" style="flex:1;">打包带走</button>
                    </div>
                </div>
                <div id="page-config" class="lilith-page">
                    <div class="cfg-group" id="sw-persona-source-host"></div>
                    <div id="sw-config-static"></div>
                </div>
            </div>
            <div id="lilith-inner-world" class="lilith-page" style="${userState.isInnerWorld ? 'display:flex;' : 'display:none;'} background: rgba(0,0,0,0.8); flex-direction: column; overflow: hidden; flex: 1; padding: 0; min-height: 0; position: relative !important; height: auto !important;"></div>
            <div class="lilith-resize-handle"></div>
        `;

        wrapper.appendChild(panel);
        wrapper.appendChild(avatar);
        document.body.appendChild(wrapper);

        const backdrop = document.createElement('div');
        backdrop.id = backdropId;
        backdrop.addEventListener('click', () => this.closeModal());
        backdrop.addEventListener('touchstart', (e) => { e.preventDefault(); this.closeModal(); }, { passive: false });
        document.body.appendChild(backdrop);

        $id('sw-config-static').innerHTML = this.buildStaticConfigHtml();

        this.bindInternalEvents();
        this.bindTheaterBarEvents();
        this.bindDrag();
        this.bindResize();
        this.bindEvents();
        this.renderPersonaSourceGroup();
        this.renderFavoritesDock();
        this.renderSeatBar();
        this.syncTheaterBar();
        this.renderCortexSnapshot();
        this.updatePos();
    },

    buildStaticConfigHtml() {
        const cfg = { ...DEFAULT_API_CONFIG, ...(userState.apiConfig || {}) };
        const presets = PurifierPresets.getAll();
        const excl = Array.isArray(userState.exclusionTags) ? userState.exclusionTags : DEFAULT_EXCLUSION_TAGS;
        const mode = userState.commentMode || 'anchor';
        const persp = userState.perspectiveMode || 'off_scene_link';
        const bStyle = userState.bubbleStyleMode || 'subtext';
        const bLayout = userState.bubbleLayout || 'layout_05';
        const bLayoutNum = (BUBBLE_LAYOUT_PRESETS.find(l => l.id === bLayout) || BUBBLE_LAYOUT_PRESETS[0]).num;
        const bAvSize = normalizeBubbleAvatarSize(userState.bubbleAvatarSize, 36);
        const bAvSide = normalizeBubbleAvatarSide(userState.bubbleAvatarSide, 'left');
        const bAvSideShort = BUBBLE_AVATAR_SIDE_META[bAvSide]?.short || '默认方位';
        const rEffort = userState.reasoningEffort || 'medium';
        const dStyle = userState.dashboardStyle || 'modern';
        const fcMode = userState.fastChannelApiMode === 'dedicated' ? 'dedicated' : 'preset';
        const fcCfg = { ...DEFAULT_FAST_CHANNEL_API_CONFIG, ...(userState.fastChannelApiConfig || {}) };
        const fcEffort = userState.fastChannelReasoningEffort || 'low';
        const optCardStyle = userState.optionCardStyle || 'style_2';
        const vcBusyEffect = VOID_CORE_BUSY_EFFECT_META[userState.voidCoreBusyEffect] ? userState.voidCoreBusyEffect : 'b2_bar_reflect';
        return `
            <div class="cfg-group">
                <label style="color:#38bdf8; font-weight:bold;">⚡ 场内快通道（着色 & 选项）独立 API 配置</label>
                <div style="font-size:10px; color:#94a3b8; margin-bottom:6px;">
                    通道 A（无莉莉丝场外人格）：每楼合并 1 次请求完成台词着色与行动选项，严格旁路存入 .jsonl extra，底层正文一字不改。
                </div>
                <label style="display:flex; align-items:center; font-size:12px; color:#7dd3fc; font-weight:600; margin-bottom:4px;">
                    <input type="checkbox" id="cfg-show-void-core" ${userState.showVoidCoreDock !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    🪧 在最新楼层底部显示「虚空核心」横条（总开关 · 关闭仅隐藏横条，不影响着色与吐槽）
                </label>
                <label style="display:flex; align-items:center; font-size:12px; color:#f9a8d4; margin-bottom:4px;">
                    <input type="checkbox" id="cfg-enable-top-status-popup" ${userState.enableTopStatusPopup !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    酒馆顶部自适应进度弹条（快通道 / 吐槽与皮层）
                </label>
                <label style="display:flex; align-items:center; font-size:11.5px; color:#cbd5e1; margin-bottom:5px;">
                    <input type="checkbox" id="cfg-vc-collapsed" ${userState.voidCoreCollapsed !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    虚空核心横条默认保持折叠
                </label>
                <label style="display:flex; align-items:center; font-size:12px; color:#e2e8f0; margin-bottom:4px;">
                    <input type="checkbox" id="cfg-enable-colorizer" ${userState.enableProseColorizer !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    启用场内正文角色打标着色（B1 28人 + 西吉亚 423人）
                </label>
                <label style="display:flex; align-items:center; font-size:12px; color:#e2e8f0; margin-bottom:4px;">
                    <input type="checkbox" id="cfg-enable-choices" ${userState.enableActionChoices !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    启用场内极简行动选项底栏（虚空核心底栏）
                </label>
                <label style="display:flex; align-items:center; font-size:12px; color:#f9a8d4; margin-bottom:6px;">
                    <input type="checkbox" id="cfg-enable-thought-fold" ${userState.enableThoughtFold !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    🎭 启用角色表里心声点击展开渲染
                </label>
                <div style="margin-bottom:6px;">
                    <label style="font-size:11px; color:#cbd5e1;">着色运行模式:</label>
                    <select id="cfg-colorizer-mode">
                        ${Object.entries(COLORIZER_MODE_META).map(([k, v]) => `<option value="${k}" ${(userState.colorizerMode || 'api_with_prepass') === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                    </select>
                </div>
                <div style="margin-bottom:6px;">
                    <label style="font-size:11px; color:#cbd5e1;">行动选项条视觉样式（1~4）:</label>
                    <select id="cfg-option-card-style">
                        ${Object.entries(OPTION_CARD_STYLE_META).map(([k, v]) => `<option value="${k}" ${optCardStyle === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                    </select>
                </div>
                <div style="margin-bottom:6px;">
                    <label style="font-size:11px; color:#cbd5e1;">🧠 虚空核心思考动效与倒影方案:</label>
                    <div class="sw-row">
                        <select id="cfg-vc-busy-effect" style="flex:1; min-width:0;">
                            ${Object.entries(VOID_CORE_BUSY_EFFECT_META).map(([k, v]) => `<option value="${k}" ${vcBusyEffect === k ? 'selected' : ''}>${esc(v.short)}</option>`).join('')}
                        </select>
                        <button type="button" id="cfg-vc-busy-preview" class="tool-btn" style="width:auto; padding:0 8px; font-size:10.5px; border-color:#38bdf8; color:#bae6fd; white-space:nowrap;">▶ 预览</button>
                    </div>
                </div>

                <div style="border-top:1px dashed rgba(56,189,248,0.28); margin:8px 0 6px; padding-top:6px;">
                    <label style="font-size:11px; color:#7dd3fc; font-weight:700;">快通道 API 模式:</label>
                    <div class="sw-fc-mode-seg" id="cfg-fc-mode-seg">
                        <button type="button" class="sw-fc-mode-btn ${fcMode === 'dedicated' ? 'is-active' : ''}" data-fc-mode="dedicated">⚡ 独立专属 API</button>
                        <button type="button" class="sw-fc-mode-btn ${fcMode === 'preset' ? 'is-active' : ''}" data-fc-mode="preset">🔗 复用伴生 API 预设</button>
                    </div>
                </div>

                <div id="cfg-fc-preset-box" style="display:${fcMode === 'preset' ? 'block' : 'none'}; margin-bottom:6px;">
                    <label style="font-size:11px; color:#cbd5e1;">复用的伴生 API 预设:</label>
                    <select id="cfg-fast-preset">
                        <option value="" ${!userState.fastChannelPresetName ? 'selected' : ''}>直接复用当前伴生 API 配置（默认）</option>
                        ${(userState.apiPresets || []).map(p => `<option value="${esc(p.name)}" ${userState.fastChannelPresetName === p.name ? 'selected' : ''}>独立预设：${esc(p.name)}</option>`).join('')}
                    </select>
                </div>

                <div id="cfg-fc-dedicated-box" style="display:${fcMode === 'dedicated' ? 'block' : 'none'}; margin-bottom:6px; padding:7px; border-radius:7px; background:rgba(15,23,42,0.55); border:1px solid rgba(56,189,248,0.28);">
                    <div style="margin-bottom:5px;">
                        <label style="font-size:11px; color:#cbd5e1;">快通道接口协议:</label>
                        <select id="cfg-fc-api-type">
                            <option value="openai" ${fcCfg.apiType !== 'native' ? 'selected' : ''}>OpenAI 兼容反代 (/v1/chat/completions)</option>
                            <option value="native" ${fcCfg.apiType === 'native' ? 'selected' : ''}>Google Gemini 原生接口</option>
                        </select>
                    </div>
                    <div style="margin-bottom:5px;">
                        <label style="font-size:11px; color:#cbd5e1;">独立 Base URL:</label>
                        <input type="text" id="cfg-fc-base-url" value="${esc(fcCfg.baseUrl)}" placeholder="https://api.example.com/v1">
                    </div>
                    <div style="margin-bottom:5px;">
                        <label style="font-size:11px; color:#cbd5e1;">独立 API Key:</label>
                        <div class="sw-row">
                            <input type="password" id="cfg-fc-api-key" value="${esc(fcCfg.apiKey)}" placeholder="sk-..." style="flex:1;">
                            <button type="button" id="cfg-fc-key-toggle" class="tool-btn" style="width:40px; font-size:11px;" title="显示/隐藏 Key">👁</button>
                        </div>
                    </div>
                    <div style="margin-bottom:5px;">
                        <label style="font-size:11px; color:#cbd5e1;">独立模型名称:</label>
                        <div class="sw-row">
                            <input type="text" id="cfg-fc-model" value="${esc(fcCfg.model)}" placeholder="gemini-2.5-flash" style="flex:1;">
                            <button type="button" id="cfg-fc-get-models" class="tool-btn" style="width:auto; padding:0 8px; font-size:10.5px; border-color:#38bdf8; color:#bae6fd;">🔄 拉取模型</button>
                        </div>
                        <select id="cfg-fc-model-select" style="display:none; margin-top:4px;"></select>
                    </div>
                    <div class="sw-row" style="margin-bottom:5px;">
                        <span style="font-size:11px; color:#94a3b8; white-space:nowrap;">温度 (Temperature):</span>
                        <input type="number" id="cfg-fc-temp" min="0" max="2" step="0.05" value="${fcCfg.temperature ?? 0.25}" style="max-width:86px;">
                        <button type="button" id="cfg-fc-test" class="tool-btn" style="flex:1; border-color:#34d399; color:#6ee7b7;">🧪 测试快通道连接</button>
                    </div>
                </div>

                <div style="margin-bottom:6px;">
                    <label style="font-size:11px; color:#cbd5e1;">快通道思维强度 (Reasoning Effort · 双模式独立生效):</label>
                    <div class="sw-fc-effort-seg" id="cfg-fc-effort-seg">
                        <button type="button" class="sw-fc-effort-btn ${fcEffort === 'none' ? 'is-active' : ''}" data-fc-effort="none">关闭</button>
                        <button type="button" class="sw-fc-effort-btn ${fcEffort === 'minimal' ? 'is-active' : ''}" data-fc-effort="minimal">极速</button>
                        <button type="button" class="sw-fc-effort-btn ${fcEffort === 'low' ? 'is-active' : ''}" data-fc-effort="low">低</button>
                        <button type="button" class="sw-fc-effort-btn ${fcEffort === 'medium' ? 'is-active' : ''}" data-fc-effort="medium">中</button>
                        <button type="button" class="sw-fc-effort-btn ${fcEffort === 'high' ? 'is-active' : ''}" data-fc-effort="high">高</button>
                    </div>
                </div>
                <div class="sw-row" style="margin-bottom:6px;">
                    <span style="font-size:11px; color:#94a3b8; white-space:nowrap;">快通道 MaxTokens:</span>
                    <input type="number" id="cfg-fast-max-tokens" min="4096" max="65536" step="1024" value="${userState.fastChannelMaxTokens ?? 63999}" style="max-width:110px;">
                </div>
                <div style="margin-bottom:6px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:3px;">
                        <label style="font-size:11px; color:#cbd5e1; margin:0;">附加生成要求（仅注入快通道，不污染主预设与吐槽）:</label>
                        <button type="button" id="cfg-fast-extra-tpl" class="tool-btn" style="width:auto; padding:2px 6px; font-size:10px;">填入示例</button>
                    </div>
                    <textarea id="cfg-fast-extra-prompt" rows="3" placeholder="可自由填写选项人称、称呼习惯、偏好的互动尺度或禁止出现的句式，仅注入快通道。">${esc(userState.fastChannelExtraPrompt || '')}</textarea>
                </div>
                <div id="cfg-fc-status-msg" style="font-size:10.5px; color:#7dd3fc; min-height:14px; margin-bottom:4px;"></div>
                <div class="sw-row">
                    <button id="cfg-fast-rerun-color" class="tool-btn" style="flex:1; border-color:#38bdf8; color:#bae6fd;">⚡ 重跑最新楼渲染</button>
                    <button id="cfg-fast-reroll-choices" class="tool-btn" style="flex:1; border-color:#a855f7; color:#e9d5ff;">🔄 重抽最新楼选项</button>
                </div>
            </div>

            <div class="cfg-group">
                <label style="color:var(--l-cyan); font-weight:bold;">🔗 链路注入设置 (Injection)</label>
                <div style="display:flex; align-items:center;">
                    <input type="checkbox" id="cfg-inject-st" ${userState.injectSTContext !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    <span style="font-size:12px; color:#ccc;">注入酒馆净水后的近期剧情（吐槽与私聊均生效）</span>
                </div>
                <div style="font-size:10px; color:#888; margin-top:5px;">注入最近楼层数:</div>
                <input type="number" id="cfg-ctx-limit" min="2" max="20" value="${userState.contextMessageLimit ?? 8}">
            </div>

            <div class="cfg-group">
                <label style="color:#ff0055; font-weight:bold;">💬 吐槽与气泡设定</label>
                <div style="font-size:10px; color:#888;">自动吐槽概率: <span id="cfg-freq-val">${userState.commentFrequency ?? 30}</span>%</div>
                <input type="range" id="cfg-freq" min="0" max="100" step="5" value="${userState.commentFrequency ?? 30}" style="accent-color:#ff0055;">
                <small style="color:#666; font-size:9px; display:block; margin-top:2px;">0% 时仍可点每楼顶栏 💬 或 + 按钮手动召唤；同楼同 Swipe 自动防重。</small>

                <details id="cfg-bubble-design-details" class="sw-collapsible-design-card" style="margin-top:8px;">
                    <summary class="sw-collapsible-design-summary">
                        <span id="cfg-bubble-design-summary">${esc(this.formatBubbleDesignSummary())}</span>
                        <span class="sw-collapsible-chevron">▾</span>
                    </summary>
                    <div class="sw-collapsible-design-body">
                        <div>
                            <label style="font-size:12px; color:#ccc;">气泡表现档位:</label>
                            <select id="cfg-bubble-style">
                                ${Object.entries(BUBBLE_STYLE_META).map(([k, v]) => `<option value="${k}" ${bStyle === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                            </select>
                        </div>
                        <div style="margin-top:8px;">
                            <div style="font-size:11px; color:#ccc;">气泡内头像大小: <span id="cfg-bubble-av-size-val" style="color:var(--l-cyan); font-weight:700;">${bAvSize === 0 ? '隐藏 (0px)' : `${bAvSize}px`}</span></div>
                            <input type="range" id="cfg-bubble-av-size" min="0" max="84" step="2" value="${bAvSize}" style="accent-color:var(--l-cyan);">
                            <label style="display:flex; align-items:center; font-size:10.5px; color:#94a3b8; margin-top:2px;">
                                <input type="checkbox" id="cfg-bubble-av-autoscale" ${userState.bubbleAvatarAutoScale === true ? 'checked' : ''} style="width:auto; margin-right:5px;">
                                按吐槽字数温和微调头像尺寸（1.0x~1.25x，默认关闭）
                            </label>
                        </div>
                        <div style="margin-top:8px;">
                            <label style="font-size:12px; color:#ccc;">气泡内头像左右方位:</label>
                            <div class="sw-av-side-group" id="cfg-bubble-av-side-group">
                                ${Object.entries(BUBBLE_AVATAR_SIDE_META).map(([k, v]) =>
                                    `<button type="button" class="sw-av-side-btn ${bAvSide === k ? 'active' : ''}" data-av-side="${k}" title="${esc(v.label)}">${esc(v.short)}</button>`
                                ).join('')}
                            </div>
                        </div>
                        <div style="margin-top:8px;">
                            <label style="font-size:12px; color:#ccc;">气泡内排版方案 (#01 ~ #20):</label>
                            <select id="cfg-bubble-layout">
                                ${BUBBLE_LAYOUT_PRESETS.map(l => `<option value="${esc(l.id)}" ${bLayout === l.id ? 'selected' : ''}>${esc(l.name)} · ${esc(l.tag)}</option>`).join('')}
                            </select>
                            <details id="cfg-layout-gallery-details" class="sw-layout-workshop-card">
                                <summary class="sw-layout-workshop-summary">
                                    <span id="cfg-layout-workshop-title">🎨 预览与点选全部 20 套气泡排版（当前：#${esc(bLayoutNum)} · ${esc(bAvSideShort)}）</span>
                                    <span>▾</span>
                                </summary>
                                <div class="sw-layout-workshop-body">
                                    <div class="sw-layout-sticky-bar">
                                        <span style="font-size:10px; color:#94a3b8; white-space:nowrap;">方位预览:</span>
                                        ${Object.entries(BUBBLE_AVATAR_SIDE_META).map(([k, v]) =>
                                            `<button type="button" class="sw-av-side-btn ${bAvSide === k ? 'active' : ''}" data-av-side="${k}">${esc(v.short)}</button>`
                                        ).join('')}
                                    </div>
                                    <div id="cfg-layout-gallery" class="sw-layout-gallery"></div>
                                </div>
                            </details>
                        </div>
                    </div>
                </details>

                <div class="sw-bubble-dismiss-box" style="margin-top:8px; padding:8px; border-radius:6px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08);">
                    <div style="font-size:11px; color:#e2e8f0; font-weight:bold; margin-bottom:4px;">🫧 悬浮事件弹窗消失控制</div>
                    <label style="display:flex; align-items:center; font-size:11px; color:#cbd5e1; margin-bottom:4px;">
                        <input type="checkbox" id="cfg-bubble-dismiss-self" ${userState.bubbleDismissOnClickSelf !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                        点击弹窗本身取消（默认开启）
                    </label>
                    <label style="display:flex; align-items:center; font-size:11px; color:#cbd5e1; margin-bottom:4px;">
                        <input type="checkbox" id="cfg-bubble-dismiss-out" ${userState.bubbleDismissOnClickOutside === true ? 'checked' : ''} style="width:auto; margin-right:5px;">
                        点击屏幕任意地方取消（默认关闭）
                    </label>
                    <div class="sw-row" style="align-items:center;">
                        <span style="font-size:11px; color:#94a3b8; white-space:nowrap;">自动消失保持秒数 (0=一直保持):</span>
                        <input type="number" id="cfg-bubble-auto-sec" min="0" max="120" step="1" value="${userState.bubbleAutoDismissSeconds ?? 8}" style="max-width:72px;">
                    </div>
                </div>
                <div style="margin-top:8px;">
                    <label style="font-size:12px; color:#ccc;">插入模式:</label>
                    <select id="cfg-comment-mode">
                        <option value="anchor" ${mode === 'anchor' || mode === 'random' ? 'selected' : ''}>🤖 AI 自动定位 (段落锚定)</option>
                        <option value="bottom" ${mode === 'bottom' ? 'selected' : ''}>⬇️ 始终追加在末尾</option>
                        <option value="top" ${mode === 'top' ? 'selected' : ''}>⬆️ 始终置于顶端</option>
                    </select>
                </div>
                <div style="margin-top:8px;">
                    <label style="font-size:12px; color:#ccc;">战术工具箱风格:</label>
                    <select id="cfg-toolbox-style">
                        ${Object.entries(TOOLBOX_STYLE_META).map(([k, v]) => `<option value="${k}" ${(userState.toolboxStyleMode || 'auto') === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                    </select>
                </div>
                <div style="margin-top:8px;">
                    <label style="font-size:12px; color:#ccc;">好感 / 理智数值:</label>
                    <select id="cfg-stat-mode">
                        <option value="auto" ${(userState.lilithStatMode || 'auto') === 'auto' ? 'selected' : ''}>自动（莉莉丝开 / 其他关）</option>
                        <option value="on" ${userState.lilithStatMode === 'on' ? 'selected' : ''}>全部开启</option>
                        <option value="off" ${userState.lilithStatMode === 'off' ? 'selected' : ''}>全部关闭</option>
                    </select>
                    <div id="cfg-stat-tuner-wrap" class="sw-stat-tuner-box" style="margin-top:6px;">
                        <div class="sw-stat-slider-row">
                            <span style="color:#ff4d88;">好感 <b id="cfg-fav-val">${userState.favorability}</b></span>
                            <input type="range" id="cfg-fav-slider" min="0" max="100" step="1" value="${userState.favorability}" style="accent-color:#ff0055;">
                        </div>
                        <div class="sw-stat-slider-row">
                            <span style="color:#00e5ff;">理智 <b id="cfg-san-val">${userState.sanity}</b></span>
                            <input type="range" id="cfg-san-slider" min="0" max="100" step="1" value="${userState.sanity}" style="accent-color:#00e5ff;">
                        </div>
                        <div class="sw-stat-stage-btns">
                            <button type="button" class="sw-stage-btn" data-fav="20" data-san="80">Stage 1 (20)</button>
                            <button type="button" class="sw-stage-btn" data-fav="50" data-san="60">Stage 2 破防 (50)</button>
                            <button type="button" class="sw-stage-btn" data-fav="85" data-san="45">Stage 3 沦陷 (85)</button>
                            <button type="button" class="sw-stage-btn sw-stage-danger" data-san="15">低理智崩坏 (15)</button>
                        </div>
                    </div>
                </div>
                <label style="display:flex; align-items:center; font-size:11px; color:#ccc; margin-top:8px;">
                    <input type="checkbox" id="cfg-sync-fp-var" ${userState.syncFatePointsVar === true ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    替你回复填入时附加 /setvar key=fate_points 同步变量
                </label>
                <div class="sw-row" style="margin-top:8px;">
                    <button id="cfg-clear-latest-comments" class="tool-btn" style="flex:1; border-color:#fb7185; color:#fda4af;">🧹 清空最新楼吐槽</button>
                    <button id="cfg-clear-all-comments" class="tool-btn" style="flex:1; border-color:#f43f5e; color:#fb7185;">🧹 清空本局全部吐槽</button>
                </div>
            </div>

            <div class="cfg-group" style="border-top:1px dashed #444; margin-top:5px; padding-top:5px;">
                <label style="color:var(--l-cyan); font-weight:bold;">🛡️ 内容提取与正则 (RegEx)</label>
                <div style="font-size:9px; color:#666; margin-bottom:5px;">净化酒馆正文，确保伴生角色读到的是纯净剧情。</div>
                <div style="display:flex; gap:5px; margin-bottom:5px;">
                    <select id="cfg-regex-preset-select" class="lilith-select" style="flex:1; background:#111; color:#fff; border:1px solid var(--l-cyan);">
                        ${presets.map(p => `<option value="${esc(p.id)}" ${p.id === userState.purifierPresetId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                    </select>
                    <button id="cfg-regex-delete" class="tool-btn" style="width:30px; border-color:#ff0055;" title="删除当前自定义方案">🗑️</button>
                </div>
                <div style="display:flex; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:5px; font-size:11px; color:#ccc;">
                    <label style="display:flex; align-items:center; margin:0;"><input type="checkbox" id="cfg-kunlun-enable" ${userState.kunlunPipeline !== false ? 'checked' : ''} style="width:auto; margin-right:4px;">昆仑净水</label>
                    <label style="display:flex; align-items:center; margin:0;"><input type="checkbox" id="cfg-subtext-enable" ${userState.keepInlineSubtext ? 'checked' : ''} style="width:auto; margin-right:4px;">保留潜台词</label>
                    <label style="display:flex; align-items:center; margin:0;"><input type="checkbox" id="cfg-extract-enable" ${userState.extractionEnabled ? 'checked' : ''} style="width:auto; margin-right:4px;">启用提取</label>
                    <label style="display:flex; align-items:center; margin:0;"><input type="checkbox" id="cfg-repl-enable" ${userState.textReplacementEnabled ? 'checked' : ''} style="width:auto; margin-right:4px;">启用替换</label>
                </div>
                <input type="text" id="cfg-extract-regex" placeholder="提取规则，如 <正文>|</正文>" value="${esc(userState.extractionRegex || '')}">
                <div class="sw-row">
                    <input type="text" id="cfg-repl-regex" placeholder="替换匹配" value="${esc(userState.textReplacementRegex || '')}">
                    <input type="text" id="cfg-repl-string" placeholder="替换为" value="${esc(userState.textReplacementString || '')}">
                </div>
                <div style="font-size:10px; color:#888; margin-top:5px;">排除标签（逗号分隔）:</div>
                <input type="text" id="cfg-excl-tags" value="${esc(excl.join(', '))}">
                <div class="sw-row">
                    <input type="text" id="cfg-regex-name" placeholder="方案名称...">
                    <button id="cfg-regex-save" class="tool-btn" style="width:60px; border-color:var(--l-cyan); font-size:12px;">归档</button>
                </div>
                <details style="margin-top:6px;">
                    <summary style="font-size:11px; color:var(--l-cyan); cursor:pointer;">👁️ 预览当前净水上下文 & 世界书命中</summary>
                    <button id="cfg-preview-refresh" class="tool-btn" style="width:100%; margin-top:5px; font-size:11px;">刷新预览</button>
                    <div id="cfg-preview-box" class="sw-preview-pre">（点击刷新预览）</div>
                </details>
            </div>

            <div class="cfg-group">
                <label style="color:#bd00ff; font-weight:bold;">🔓 昆仑 1.2r 认知隔离沙盒</label>
                <label style="display:flex; align-items:center; font-size:12px; color:#ccc;"><input type="checkbox" id="cfg-kunlun-jb" ${userState.kunlunJailbreakEnabled !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">启用昆仑 1.2r 四层隔离握手</label>
                <label style="display:flex; align-items:center; font-size:12px; color:#ccc;"><input type="checkbox" id="cfg-sync-kunlun-preset" ${userState.syncTavernKunlunPreset !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">自动同步酒馆当前昆仑预设沙盒层</label>
                <label style="display:flex; align-items:center; font-size:12px; color:#ccc;"><input type="checkbox" id="cfg-sync-user-persona-cfg" ${userState.syncUserPersona !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">同步酒馆主控人设描述（含楼层吐槽）</label>
                <label style="display:flex; align-items:center; font-size:12px; color:#fcd34d;"><input type="checkbox" id="cfg-auto-retry-refusal" ${userState.autoRetryOnRefusal === true ? 'checked' : ''} style="width:auto; margin-right:5px;">上游空回/拦截时自动重试 1 次（默认关闭，严控每楼 1 次请求）</label>
                <div style="margin-top:6px;">
                    <label style="font-size:12px; color:#ccc;">思维链推理强度 (reasoning_effort):</label>
                    <select id="cfg-reasoning-effort">
                        ${Object.entries(REASONING_EFFORT_META).map(([k, v]) => `<option value="${k}" ${rEffort === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
                    </select>
                </div>
                <div style="margin-top:6px;">
                    <label style="font-size:12px; color:#ccc;">视角模式:</label>
                    <select id="cfg-perspective-mode">
                        <option value="auto" ${persp === 'auto' ? 'selected' : ''}>自动识别（在场心声 / 场外窥屏）</option>
                        <option value="off_scene_link" ${persp === 'off_scene_link' ? 'selected' : ''}>强制场外私密窥屏</option>
                        <option value="in_scene_os" ${persp === 'in_scene_os' ? 'selected' : ''}>强制在场当事人心声</option>
                    </select>
                </div>
                <div class="sw-custom-rule-cfg-box" style="margin-top:8px; padding-top:8px; border-top:1px dashed rgba(189,0,255,0.35);">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
                        <label style="display:flex; align-items:center; font-size:11.5px; color:#e9d5ff; font-weight:bold; margin:0;">
                            <input type="checkbox" id="cfg-custom-rule-enable" ${userState.customCompanionRuleEnabled !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                            伴生预设与输出规则自由注入（自动双层 IDE/Override 包壳）
                        </label>
                    </div>
                    <div class="sw-row" style="margin-bottom:5px;">
                        <button type="button" id="cfg-custom-rule-tpl" class="tool-btn" style="flex:1; font-size:10.5px; border-color:rgba(251,191,36,0.5); color:#fde68a;">📋 填入昆仑填空模板</button>
                        <button type="button" id="cfg-custom-rule-clear" class="tool-btn" style="width:68px; font-size:10.5px; border-color:rgba(251,113,133,0.45); color:#fda4af;">🧹 清空</button>
                    </div>
                    <textarea id="cfg-custom-rule-text" class="sw-theater-textarea sw-custom-rule-textarea" rows="4" placeholder="用大白话填写自定义字数、语言风格、禁词、视角或称呼要求（与互动页「槽位 C」实时双向同步）...">${esc(userState.customCompanionRuleText || '')}</textarea>
                </div>
            </div>

            <div class="cfg-group">
                <label style="color:#a78bfa; font-weight:bold;">🧠 大脑皮层（动态构思池 · 零空闲偷跑）</label>
                <label style="display:flex; align-items:center; font-size:12px; color:#ccc; margin-bottom:4px;">
                    <input type="checkbox" id="cfg-dynamic-pool" ${userState.enableDynamicPool === true ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    启用皮层气泡（零后台偷跑 API，仅在最近 2 分钟内活跃阅读时从本地池弹出）
                </label>
                <label style="display:flex; align-items:center; font-size:11.5px; color:#c4b5fd; margin-bottom:6px;">
                    <input type="checkbox" id="cfg-cortex-piggyback" ${userState.cortexPiggybackOnComment !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                    随楼层吐槽顺风车合并生成皮层条目（0 额外请求，默认开启）
                </label>
                <div style="margin-bottom:6px;">
                    <label style="font-size:11px; color:#cbd5e1;">皮层专属 API 预设（手动重构时生效）:</label>
                    <select id="cfg-cortex-api-preset">
                        <option value="" ${!userState.cortexApiPresetName ? 'selected' : ''}>直接复用当前伴生 API（默认）</option>
                        ${(userState.apiPresets || []).map(p => `<option value="${esc(p.name)}" ${userState.cortexApiPresetName === p.name ? 'selected' : ''}>独立预设：${esc(p.name)}</option>`).join('')}
                    </select>
                </div>
                <div style="font-size:10px; color:#888;">阅读期冒泡节奏参考: <span id="cfg-pool-interval-val">${userState.dynamicPoolInterval ?? 20}</span> 分钟</div>
                <input type="range" id="cfg-pool-interval" min="10" max="60" step="5" value="${userState.dynamicPoolInterval ?? 20}" style="accent-color:#a78bfa;">
                <div class="sw-row" style="margin-top:6px;">
                    <span style="font-size:11px; color:#aaa; white-space:nowrap;">每次生成条数 (1~50):</span>
                    <input type="number" id="cfg-pool-count" min="1" max="50" value="${userState.dynamicPoolCount ?? 6}" style="max-width:74px;">
                    <button id="cfg-cortex-run" class="tool-btn" style="flex:1; border-color:#a78bfa; color:#ddd6fe;">⚡ 立即重构皮层</button>
                </div>
                <div class="sw-row" style="margin-top:6px;">
                    <button id="cfg-cortex-test-bubble" class="tool-btn" style="flex:1; border-color:#bd00ff; color:#e9d5ff; font-size:11px;">💬 试弹一条皮层气泡</button>
                    <button id="cfg-cortex-clear" class="tool-btn" style="width:96px; border-color:#fb7185; color:#fda4af; font-size:11px;">🧹 清空皮层池</button>
                </div>
                <details style="margin-top:6px;">
                    <summary style="font-size:11px; color:#c4b5fd; cursor:pointer;">🧪 查看皮层快照（最多保留 200 条）</summary>
                    <div id="cfg-cortex-snapshot" class="sw-preview-pre">（尚未生成皮层构思条目）</div>
                </details>
            </div>

            <div class="cfg-group">
                <label style="color:var(--l-gold); font-weight:bold;">🧬 API 预设 (Presets)</label>
                <div style="display:flex; gap:5px; margin-bottom:5px;">
                    <select id="cfg-preset-select" class="lilith-select" style="flex:1; background:#111; color:#fff; border:1px solid var(--l-gold);">
                        <option value="">-- 选择预设 --</option>
                        ${(userState.apiPresets || []).map(p => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('')}
                    </select>
                    <button id="cfg-preset-delete" class="tool-btn" style="width:30px; border-color:#ff0055;" title="删除当前选中的预设">🗑️</button>
                </div>
                <div style="display:flex; gap:5px;">
                    <input type="text" id="cfg-preset-name" placeholder="预设名称..." style="flex:1; font-size:12px; height:24px;">
                    <button id="cfg-preset-save" class="tool-btn" style="width:60px; border-color:var(--l-gold); font-size:12px;">保存</button>
                </div>
            </div>
            <div class="cfg-group">
                <label>模型通道 (Model)</label>
                <div style="display:flex; gap:5px;">
                    <input type="text" id="cfg-model" value="${esc(cfg.model || '')}" placeholder="gemini-2.5-flash" style="flex:1;">
                    <button id="cfg-get-models" class="tool-btn" style="width:30px;">↻</button>
                </div>
                <select id="cfg-model-select" style="display:none; margin-top:5px;"></select>
                <div class="sw-row">
                    <span style="font-size:10px; color:#888;">温度</span><input type="number" id="cfg-temp" step="0.1" min="0" max="2" value="${cfg.temperature ?? 1.0}">
                    <span style="font-size:10px; color:#888;">MaxTokens</span><input type="number" id="cfg-max-tokens" step="256" min="256" max="65536" value="${cfg.maxTokens ?? 63999}">
                </div>
            </div>
            <div class="cfg-group"><label>独立密钥 (API Key)</label><input type="password" id="cfg-key" value="${esc(cfg.apiKey || '')}" placeholder="sk-..."></div>
            <div class="cfg-group"><label>接口地址 (Endpoint)</label><input type="text" id="cfg-url" value="${esc(cfg.baseUrl || '')}" placeholder="https://api.example.com/v1"></div>
            <div class="cfg-group">
                <label>连接协议</label>
                <select id="cfg-type">
                    <option value="openai" ${cfg.apiType !== 'native' ? 'selected' : ''}>OpenAI/Proxy</option>
                    <option value="native" ${cfg.apiType === 'native' ? 'selected' : ''}>Google Native</option>
                </select>
            </div>

            <div class="cfg-group" style="border-top:1px dashed #444; margin-top:10px; padding-top:10px;">
                <label style="color:var(--l-cyan); font-weight:bold; margin-bottom:5px;">偏好与外观</label>
                <div style="display:flex; align-items:center; gap:10px; margin-bottom:8px;">
                    <label style="display:flex; align-items:center; margin:0; font-size:12px; color:#ccc;"><input type="checkbox" id="cfg-hide-avatar" ${userState.hideAvatar !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">隐藏悬浮球</label>
                    <label style="display:flex; align-items:center; margin:0; font-size:12px; color:#ccc;"><input type="checkbox" id="cfg-auto-send" ${userState.autoSend ? 'checked' : ''} style="width:auto; margin-right:5px;">自动发送</label>
                </div>
                <div style="margin-bottom:8px;">
                    <label style="display:flex; align-items:center; font-size:12px; color:#7dd3fc; font-weight:600; margin-bottom:5px;">
                        <input type="checkbox" id="cfg-pref-show-void-core" ${userState.showVoidCoreDock !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                        🪧 在聊天最新楼底部显示「虚空核心」横条
                    </label>
                    <label style="display:flex; align-items:center; font-size:11.5px; color:#6ee7b7; margin-bottom:6px;">
                        <input type="checkbox" id="cfg-feed-acu-ai" ${userState.feedAcuSummaryToAi !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">
                        后台向伴生 AI 注入 ACU 数据库摘要（防穿帮）
                    </label>
                    <label style="font-size:11px; color:#aaa;">虚空核心 / ACU 面板主题皮肤（7 套全量，原横条圆点已移至此处）:</label>
                    <div class="sw-skin-swatch-grid" id="cfg-skin-swatch-grid">
                        ${Object.entries(DASHBOARD_STYLES).map(([k, v]) => `
                            <button type="button" class="sw-skin-swatch-btn ${dStyle === k ? 'is-active' : ''}" data-skin-pick="${k}">
                                <span class="sw-skin-swatch-dot" style="background:${v.dot};"></span>
                                <span>${esc(v.label)}</span>
                            </button>
                        `).join('')}
                    </div>
                    <select id="cfg-dash-style" style="margin-top:5px;">
                        ${Object.entries(DASHBOARD_STYLES).map(([k, v]) => `<option value="${k}" ${dStyle === k ? 'selected' : ''}>${esc(v.label)} (${k})</option>`).join('')}
                    </select>
                </div>
                <div style="display:flex; align-items:center; gap:10px;">
                    <span style="font-size:12px; color:#ccc; white-space:nowrap;">球体大小: <span id="cfg-size-val">${userState.avatarSize}</span>px</span>
                    <input type="range" id="cfg-avatar-size" min="40" max="300" step="10" value="${userState.avatarSize}" style="flex:1; accent-color:var(--l-main);">
                </div>
                <div style="display:flex; align-items:center; gap:10px; margin-top:8px;">
                    <span style="font-size:12px; color:#ccc; white-space:nowrap;">自动锁定 (分):</span>
                    <input type="number" id="cfg-auto-lock" min="0" max="1440" step="1" value="${userState.autoLockTimeout || 0}" style="flex:1;">
                </div>
                <div style="display:flex; flex-direction:column; gap:5px; margin-top:8px; border-top:1px solid rgba(255,255,255,0.05); padding-top:8px;">
                    <label style="display:flex; align-items:center; margin:0; font-size:12px; color:#ccc;"><input type="checkbox" id="cfg-lock-pwd-enable" ${userState.lockPasswordEnabled ? 'checked' : ''} style="width:auto; margin-right:5px;">启用锁定密码</label>
                    <div class="sw-row">
                        <input type="password" id="cfg-lock-pwd-input" placeholder="新解锁密码（留空=取消密码）">
                        <button id="cfg-lock-pwd-set" class="tool-btn" style="width:70px; font-size:10px; border-color:var(--l-gold); color:var(--l-gold);">修改密码</button>
                    </div>
                    <div id="cfg-lock-pwd-display" style="font-size:10px; color:#666; font-style:italic;">${userState.lockPasswordEnabled ? (userState.lockPassword ? '密码已设置' : '<span style="color:#ff0055">密码未设置，启用将无效</span>') : '锁定后点击任意处即可恢复'}</div>
                </div>
                <button id="cfg-reset-pos" style="width:100%; margin-top:12px; background:rgba(255,255,255,0.05); color:#00f3ff; border:1px solid #00f3ff66; padding:5px; cursor:pointer; font-size:11px; border-radius:4px;">
                    <i class="fa-solid fa-location-crosshairs"></i> 修正位置偏移
                </button>
            </div>

            <div class="cfg-group" style="margin-top:8px;">
                <label style="display:flex; align-items:center; font-size:11px; color:#fda4af; margin-bottom:6px;">
                    <input type="checkbox" id="cfg-clear-mem-bubbles" style="width:auto; margin-right:5px;">
                    格式化当前人设记忆时，顺带清空本局全部楼层吐槽气泡
                </label>
                <div class="cfg-btns" style="display:flex; gap:5px; margin-top:4px;">
                    <button id="cfg-test" class="tool-btn" style="flex:1; border-color:#00f3ff;">测试连接</button>
                    <button id="cfg-clear-mem" class="tool-btn" style="flex:1; border-color:#ff0055; color:#ff0055;">格式化</button>
                    <button id="cfg-save" class="tool-btn" style="flex:1; border-color:#0f0;">保存配置</button>
                </div>
            </div>
            <div id="cfg-msg" style="font-size:10px; color:#aaa; margin-top:5px;"></div>
            <div style="font-size:10px; color:#555; margin-top:6px; display:flex; justify-content:space-between; align-items:center;">
                <span>Sigea world v${esc(UpdateManager.localVersion || EXTENSION_VERSION)}</span>
                <button id="cfg-check-update" class="tool-btn" style="font-size:10px; padding:2px 8px;">检查更新</button>
            </div>
        `;
    },

    // ------------------------------------------------------------------ Favorites Dock & Seat Bar & Theater Bar
    renderFavoritesDock() {
        const dock = $id('sw-fav-dock');
        if (!dock) return;
        const favs = getFavoritePersonas();
        const activeId = userState.activePersona;
        const isSquadMode = userState.commentSeatMode === 'squad';

        if (favs.length === 0) {
            dock.innerHTML = '<div class="sw-fav-empty">★ 暂无常用星标角色，可在「设置 → 人格与设定源」点 ☆ 收藏</div>';
            return;
        }

        dock.innerHTML = favs.map(p => {
            const av = getPersonaAvatarUrl(p, 'normal');
            const isAct = p.id === activeId;
            const slotIdx = getSquadSlotIndex(p.id);
            const inSquad = isSquadMode && slotIdx >= 0;
            const shortName = String(p.name || '').replace(/（.*?）|\(.*?\)/g, '').slice(0, 3);
            return `<div class="sw-fav-item ${isAct ? 'is-active' : ''} ${inSquad ? 'in-squad' : ''}" data-pid="${esc(p.id)}" title="${esc(p.name)}${isSquadMode ? '（点击入席/移出围观席）' : '（点击一键切换）'}">
                <img class="sw-fav-avatar" src="${esc(av)}" alt="" />
                ${inSquad ? `<span class="sw-fav-squad-num">${slotIdx + 1}</span>` : ''}
                <span class="sw-fav-name">${esc(shortName)}</span>
            </div>`;
        }).join('');

        dock.querySelectorAll('.sw-fav-item').forEach(el => {
            const img = el.querySelector('img');
            img?.addEventListener('error', () => {
                const fb = resolveAssetUrl(FALLBACK_AVATAR);
                if (img.src !== fb) img.src = fb;
            });
            el.addEventListener('click', async () => {
                const pid = el.dataset.pid;
                if (!pid) return;
                if (userState.commentSeatMode === 'squad') {
                    const res = toggleSquadPersona(pid);
                    if (!res.ok && res.reason === 'full') {
                        this.showToast('围观席最多同时容纳 3 名角色，请先移出一位。', 'warning');
                    }
                    this.renderFavoritesDock();
                    this.renderSeatBar();
                    this.renderPersonaSourceGroup();
                } else {
                    await this.quickSwitchPersonaById(pid);
                }
            });
        });
    },

    async quickSwitchPersonaById(pid) {
        const target = getPersonaById(pid, { strict: true });
        if (!target) return;
        if (pid === 'src_wb') {
            userState.personaSource = 'worldbook_entry';
        } else if (pid === 'src_card') {
            userState.personaSource = 'character_card';
        } else if (pid === 'src_main') {
            userState.personaSource = 'main_persona';
        } else if (target.source === 'imported') {
            userState.personaSource = 'worldbook_entry';
            if (target.wbBookName && Array.isArray(target.entryUids) && target.entryUids.length > 0) {
                userState.wbSource = {
                    bookName: target.wbBookName,
                    uids: [...target.entryUids],
                    displayName: target.name,
                };
            }
        } else if (target.source === 'custom') {
            userState.personaSource = 'custom';
            userState.customPersonaId = pid;
        } else {
            userState.personaSource = 'builtin';
            userState.builtinPersonaId = pid;
        }
        saveState();
        if (pid !== userState.activePersona) {
            switchPersonaState(pid);
        }
        recordRecentPersona(pid);
        await this.refreshWorldbookStatus(true);
        this.updateUI();
        this.renderPersonaSourceGroup();
        this.syncTheaterBar();
        this.syncSettingsDrawerValues();
        this.showToast(`已切换伴生角色：${target.name}`, 'info');
    },

    setSeatMode(mode) {
        if (!SEAT_MODE_META[mode]) return;
        userState.commentSeatMode = mode;
        saveState();
        this.renderSeatBar();
        this.renderFavoritesDock();
        this.renderPersonaSourceGroup();
        this.syncSettingsDrawerValues();
    },

    renderSeatBar() {
        const bar = $id('sw-seat-bar');
        if (!bar) return;
        const cur = userState.commentSeatMode || 'solo';
        const pills = Object.entries(SEAT_MODE_META).map(([k, v]) =>
            `<button type="button" class="sw-seat-pill ${cur === k ? 'active' : ''}" data-seat="${k}" title="${esc(v.desc)}">${esc(v.short)}</button>`
        ).join('');

        let squadHtml = '';
        if (cur === 'squad') {
            const members = getSquadPersonas();
            const chips = members.map((p, idx) => `
                <span class="sw-squad-chip">
                    <img src="${esc(getPersonaAvatarUrl(p, 'normal'))}" alt="" />
                    <span>#${idx + 1} ${esc(p.name.slice(0, 6))}</span>
                    <button type="button" class="sw-squad-chip-rm" data-rm="${esc(p.id)}" title="移出围观席">✕</button>
                </span>`).join('');
            const needMore = members.length < 2
                ? `<span class="sw-squad-hint">点上方星标头像入席（当前 ${members.length}/3）</span>`
                : `<span class="sw-squad-hint">${members.length}/3</span>`;
            squadHtml = `<div class="sw-squad-slots-row">${chips}${needMore}</div>`;
        }

        const curLayoutNum = (BUBBLE_LAYOUT_PRESETS.find(l => l.id === (userState.bubbleLayout || 'layout_01')) || BUBBLE_LAYOUT_PRESETS[0]).num;
        bar.innerHTML = `
            <div class="sw-seat-pills-row">
                ${pills}
                <button type="button" id="sw-quick-open-layouts" class="sw-quick-layout-btn" title="预览与切换 20 套气泡排版及头像左右方位">🎨 #${esc(curLayoutNum)}</button>
                <button type="button" id="sw-seat-clear-latest" class="sw-seat-clear-btn" title="清空最新楼层吐槽">🧹 清最新楼</button>
            </div>
            ${squadHtml}
        `;

        bar.querySelectorAll('.sw-seat-pill').forEach(btn => {
            btn.addEventListener('click', () => this.setSeatMode(btn.dataset.seat));
        });
        bar.querySelector('#sw-quick-open-layouts')?.addEventListener('click', () => {
            this.openLayoutWorkshop();
        });
        bar.querySelectorAll('.sw-squad-chip-rm').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                removeSquadPersona(btn.dataset.rm);
                this.renderSeatBar();
                this.renderFavoritesDock();
                this.renderPersonaSourceGroup();
            });
        });
        bar.querySelector('#sw-seat-clear-latest')?.addEventListener('click', (e) => {
            armConfirm(e.currentTarget, '再点清空', () => {
                const idx = findLatestCommentableFloorId();
                if (idx < 0) { this.showToast('当前没有可清理的楼层'); return; }
                const removed = CommentRenderer.clearFloorComments(idx, { currentSwipeOnly: true });
                this.showToast(`已清空第 #${idx} 楼当前分支吐槽（${removed} 条）`, 'success');
            });
        });
    },

    bindTheaterBarEvents() {
        const bar = $id('sw-theater-bar');
        const summary = $id('sw-theater-summary');
        const slotA = $id('sw-theater-slot-a');
        const slotB = $id('sw-theater-slot-b');
        const scopeSel = $id('sw-persp-scope');

        summary?.addEventListener('click', () => {
            userState.theaterExpanded = !userState.theaterExpanded;
            bar?.classList.toggle('expanded', userState.theaterExpanded);
            const chev = $id('sw-theater-chevron');
            if (chev) chev.textContent = userState.theaterExpanded ? '▴' : '▾';
            saveState();
        });

        slotA?.addEventListener('input', () => {
            setChatTheaterState(slotA.value);
            this.updateTheaterSummaryText();
        });
        $id('sw-theater-set-global')?.addEventListener('click', () => {
            setGlobalTheaterDefault(slotA?.value || '');
            this.showToast('已将当前世界线态势设为全局默认', 'success');
            this.updateTheaterSummaryText();
        });
        $id('sw-theater-clear-a')?.addEventListener('click', () => {
            if (slotA) slotA.value = '';
            setChatTheaterState('');
            this.updateTheaterSummaryText();
        });

        $id('sw-sync-user-persona')?.addEventListener('change', (e) => {
            userState.syncUserPersona = e.target.checked;
            saveState();
            const c = $id('cfg-sync-user-persona-cfg');
            if (c) c.checked = userState.syncUserPersona;
        });

        scopeSel?.addEventListener('change', (e) => {
            userState.perspectiveScope = e.target.value === 'persona' ? 'persona' : 'global';
            saveState();
            this.syncTheaterBar();
        });

        slotB?.addEventListener('input', () => {
            setPerspectiveFilter(slotB.value, userState.perspectiveScope);
            this.updateTheaterSummaryText();
        });

        $id('sw-theater-presets')?.querySelectorAll('.sw-preset-pill[data-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                const preset = THEATER_PERSPECTIVE_PRESETS.find(p => p.id === btn.dataset.preset);
                if (!preset) return;
                if (slotB) slotB.value = preset.text;
                setPerspectiveFilter(preset.text, userState.perspectiveScope);
                this.updateTheaterSummaryText();
            });
        });

        $id('sw-theater-clear-b')?.addEventListener('click', () => {
            if (slotB) slotB.value = '';
            setPerspectiveFilter('', userState.perspectiveScope);
            this.updateTheaterSummaryText();
        });

        // Slot C: Free-form Companion Output Rules (bidirectional sync with Settings -> Kunlun Sandbox)
        $id('sw-custom-rule-enable')?.addEventListener('change', (e) => {
            this.setCustomCompanionRule({ enabled: e.target.checked });
        });
        $id('sw-theater-slot-c')?.addEventListener('input', (e) => {
            this.setCustomCompanionRule({ text: e.target.value, skipElId: 'sw-theater-slot-c' });
        });
        $id('sw-custom-rule-tpl')?.addEventListener('click', (e) => {
            const cur = String(userState.customCompanionRuleText || '').trim();
            const applyTpl = () => {
                this.setCustomCompanionRule({ enabled: true, text: KUNLUN_COMPANION_RULE_TEMPLATE });
                this.showToast('已填入昆仑伴生输出填空模板', 'success');
            };
            if (cur) armConfirm(e.currentTarget, '再点覆盖原内容', applyTpl);
            else applyTpl();
        });
        $id('sw-custom-rule-clear')?.addEventListener('click', () => {
            this.setCustomCompanionRule({ text: '' });
            this.showToast('已清空自定义伴生规则');
        });
    },

    setCustomCompanionRule({ enabled = null, text = null, skipElId = '' } = {}) {
        if (enabled !== null) userState.customCompanionRuleEnabled = Boolean(enabled);
        if (text !== null) userState.customCompanionRuleText = String(text);
        saveState();
        this.syncCustomCompanionRuleUI(skipElId);
        this.updateTheaterSummaryText();
    },

    syncCustomCompanionRuleUI(skipElId = '') {
        const en = userState.customCompanionRuleEnabled !== false;
        const txt = String(userState.customCompanionRuleText || '');
        const cb1 = $id('sw-custom-rule-enable'); if (cb1) cb1.checked = en;
        const cb2 = $id('cfg-custom-rule-enable'); if (cb2) cb2.checked = en;
        const cb3 = $id('sw-st-custom-rule-enable'); if (cb3) cb3.checked = en;
        if (skipElId !== 'sw-theater-slot-c') {
            const ta1 = $id('sw-theater-slot-c'); if (ta1) ta1.value = txt;
        }
        if (skipElId !== 'cfg-custom-rule-text') {
            const ta2 = $id('cfg-custom-rule-text'); if (ta2) ta2.value = txt;
        }
        if (skipElId !== 'sw-st-custom-rule-text') {
            const ta3 = $id('sw-st-custom-rule-text'); if (ta3) ta3.value = txt;
        }
    },

    syncTheaterBar() {
        const chatState = getChatTheaterState();
        const eff = getEffectiveTheaterContext();
        const slotA = $id('sw-theater-slot-a');
        const slotB = $id('sw-theater-slot-b');
        const scopeSel = $id('sw-persp-scope');
        const scopeBadge = $id('sw-theater-scope-badge');
        const syncUp = $id('sw-sync-user-persona');

        if (slotA) slotA.value = chatState.worldState || '';
        if (slotB) {
            slotB.value = userState.perspectiveScope === 'persona'
                ? (userState.perspectiveNote || '')
                : (userState.globalPerspectiveFilter || '');
        }
        if (scopeSel) scopeSel.value = userState.perspectiveScope === 'persona' ? 'persona' : 'global';
        if (scopeBadge) scopeBadge.textContent = chatState.hasChatOverride ? '本局聊天独立保存' : '沿用全局默认';
        if (syncUp) syncUp.checked = userState.syncUserPersona !== false;
        this.syncCustomCompanionRuleUI();

        const bar = $id('sw-theater-bar');
        if (bar) bar.classList.toggle('expanded', Boolean(userState.theaterExpanded));
        const chev = $id('sw-theater-chevron');
        if (chev) chev.textContent = userState.theaterExpanded ? '▴' : '▾';

        this.updateTheaterSummaryText(eff);
    },

    updateTheaterSummaryText(effOverride = null) {
        const el = $id('sw-theater-summary-text');
        if (!el) return;
        const eff = effOverride || getEffectiveTheaterContext();
        const parts = [];
        if (eff.worldState) {
            parts.push(eff.worldState.replace(/\s+/g, ' ').slice(0, 14) + (eff.worldState.length > 14 ? '…' : ''));
        }
        if (eff.perspectiveFilter) {
            const matchedPreset = THEATER_PERSPECTIVE_PRESETS.find(p => eff.perspectiveFilter.includes(p.text.slice(0, 12)));
            parts.push(matchedPreset ? matchedPreset.short : eff.perspectiveFilter.replace(/\s+/g, ' ').slice(0, 12) + '…');
        }
        if (userState.customCompanionRuleEnabled !== false && String(userState.customCompanionRuleText || '').trim()) {
            parts.push('自定义规则');
        }
        el.textContent = parts.length > 0
            ? `🎬 剧场态势：${parts.join(' · ')}`
            : '🎬 剧场态势与视角预设（未设置）';
    },

    // ------------------------------------------------------------------ Quote-to-Chat (↗ 转私聊)
    async openQuoteToChat(mesId, commentDisplay) {
        this.quotedFloorComment = {
            mesId,
            commentId: commentDisplay?.id || '',
            personaId: commentDisplay?.personaId || '',
            personaName: commentDisplay?.personaName || '伴生角色',
            speech: commentDisplay?.speech || '',
        };

        // Switch to the commented persona if switchable
        if (commentDisplay?.personaId && commentDisplay.personaId !== userState.activePersona) {
            const target = getPersonaById(commentDisplay.personaId, { strict: true });
            if (target) {
                await this.quickSwitchPersonaById(commentDisplay.personaId);
            }
        }

        // Open centered modal & activate 😈 互动 tab
        if (userState.isInnerWorld) this.toggleWorld();
        this.openModal();
        const p = $id(panelId);
        if (p) {
            p.querySelectorAll('.lilith-tab').forEach(t => t.classList.toggle('active', t.dataset.target === 'chat'));
            p.querySelectorAll('.lilith-content-area > .lilith-page').forEach(pg => pg.classList.toggle('active', pg.id === 'page-chat'));
        }

        this.renderQuoteBanner();
        setTimeout(() => $id('lilith-chat-input')?.focus(), 80);
    },

    renderQuoteBanner() {
        const banner = $id('sw-quote-banner');
        const textEl = $id('sw-quote-text');
        if (!banner || !textEl) return;
        if (!this.quotedFloorComment) {
            banner.classList.remove('active');
            textEl.textContent = '';
            return;
        }
        const q = this.quotedFloorComment;
        textEl.textContent = `引用 #${q.mesId ?? '?'} 楼 · ${q.personaName}：「${String(q.speech || '').slice(0, 46)}」`;
        banner.classList.add('active');
    },

    restorePendingQuote(quotedComment) {
        if (!quotedComment) return;
        this.quotedFloorComment = quotedComment;
        this.renderQuoteBanner();
    },

    // ------------------------------------------------------------------ persona source (5 inline modes + ★ fav + squad)
    renderPersonaSourceGroup() {
        const host = $id('sw-persona-source-host');
        if (!host) return;
        const src = userState.personaSource || 'builtin';
        const seatMode = userState.commentSeatMode || 'solo';
        const groups = getBuiltinGroups();
        const total = groups.reduce((n, g) => n + g.count, 0);
        const wb = userState.wbSource || {};
        const card = userState.cardSource || {};
        const main = userState.mainSource || {};
        const customs = Array.isArray(userState.customPersonas) ? userState.customPersonas : [];
        const curCustom = customs.find(p => p.id === userState.customPersonaId) || null;
        const candidateId = getCurrentPinCandidateId();
        const isFav = isFavoritePersona(candidateId) || isFavoritePersona(userState.activePersona);
        const inSquad = isSquadPersona(candidateId) || isSquadPersona(userState.activePersona);
        const squadMembers = getSquadPersonas();

        host.innerHTML = `
            <label style="color:#bd00ff; font-weight:bold;">🎭 人格、席位与设定源</label>
            <div style="font-size:10px; color:#888; margin-bottom:3px;">吐槽席位模式:</div>
            <select id="cfg-seat-mode" class="lilith-select" style="background:#111; color:#fff; border:1px solid var(--l-cyan); margin-bottom:6px;">
                ${Object.entries(SEAT_MODE_META).map(([k, v]) => `<option value="${k}" ${seatMode === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
            </select>

            ${seatMode === 'squad' ? `
                <div class="sw-inline-block" style="margin-top:0; margin-bottom:6px;">
                    <div style="font-size:10px; color:#7dd3fc; margin-bottom:4px;">围观席名单（2~3 人，支持跨源混编）：</div>
                    <div class="sw-squad-slots-row" id="cfg-squad-slots">
                        ${squadMembers.map((p, i) => `
                            <span class="sw-squad-chip">
                                <img src="${esc(getPersonaAvatarUrl(p, 'normal'))}" alt="" />
                                <span>#${i + 1} ${esc(p.name.slice(0, 8))}</span>
                                <button type="button" class="sw-squad-chip-rm" data-rm="${esc(p.id)}">✕</button>
                            </span>`).join('') || '<span class="sw-squad-hint">尚未入席，请在下方选中角色后点「+ 入围观席」</span>'}
                    </div>
                </div>` : ''}

            <div class="sw-row" style="margin-top:0; margin-bottom:6px;">
                <select id="cfg-persona-source" class="lilith-select" style="flex:1; background:#111; color:#fff; border:1px solid #bd00ff;">
                    <option value="builtin" ${src === 'builtin' ? 'selected' : ''}>① 内置角色库（莉莉丝 + Sigea 预绑定）</option>
                    <option value="worldbook_entry" ${src === 'worldbook_entry' ? 'selected' : ''}>② 自选世界书条目</option>
                    <option value="character_card" ${src === 'character_card' ? 'selected' : ''}>③ 直接读人物卡</option>
                    <option value="main_persona" ${src === 'main_persona' ? 'selected' : ''}>④ 主控卡 / 玩家人设</option>
                    <option value="custom" ${src === 'custom' ? 'selected' : ''}>⑤ 自己手写人设</option>
                </select>
                <button type="button" id="cfg-fav-toggle" class="tool-btn sw-fav-toggle-btn ${isFav ? 'is-fav' : ''}" title="收藏 / 取消星标（显示在互动页顶栏）">${isFav ? '★' : '☆'}</button>
                <button type="button" id="cfg-squad-toggle" class="tool-btn sw-squad-toggle-btn ${inSquad ? 'in-squad' : ''}" title="加入 / 移出多人围观席">${inSquad ? '✓ 在席' : '+ 入席'}</button>
            </div>

            <div class="sw-pane ${src === 'builtin' ? 'active' : ''}" data-pane="builtin">
                <div class="sw-row">
                    <select id="cfg-builtin-group">
                        <option value="__all__">全部角色 (${total})</option>
                        ${groups.map(g => `<option value="${esc(g.group)}" ${this.builtinFilter.group === g.group ? 'selected' : ''}>${esc(g.group)} (${g.count})</option>`).join('')}
                    </select>
                    <input type="text" id="cfg-builtin-search" placeholder="搜索" value="${esc(this.builtinFilter.query)}" style="max-width:90px;">
                </div>
                <select id="cfg-persona-select" style="margin-top:5px;"></select>
            </div>

            <div class="sw-pane ${src === 'worldbook_entry' ? 'active' : ''}" data-pane="worldbook_entry">
                <div class="sw-row">
                    <input type="text" id="cfg-wb-book-search" placeholder="搜索世界书">
                    <button id="cfg-wb-refresh" class="tool-btn" style="width:30px;" title="刷新世界书列表">↻</button>
                </div>
                <select id="cfg-wb-book-select" style="margin-top:5px;"></select>
                <input type="text" id="cfg-wb-entry-search" placeholder="搜索条目标题 / 正文" style="margin-top:5px;">
                <div id="cfg-wb-entry-list" class="sw-inline-list"><div style="color:#666; font-size:11px; padding:6px;">选择世界书后列出条目</div></div>
                <div class="sw-row">
                    <input type="text" id="cfg-wb-display-name" placeholder="显示名字（默认取首个勾选条目）" value="${esc(wb.displayName || '')}">
                    <button id="cfg-wb-apply" class="tool-btn" style="width:60px; border-color:#00e5ff;">启用</button>
                </div>
            </div>

            <div class="sw-pane ${src === 'character_card' ? 'active' : ''}" data-pane="character_card">
                <input type="text" id="cfg-card-search" placeholder="搜索人物卡" style="margin-top:6px;">
                <select id="cfg-card-select" style="margin-top:5px;"></select>
                <label style="display:flex; align-items:center; font-size:11px; color:#ccc; margin-top:5px;"><input type="checkbox" id="cfg-card-include-book" ${card.includeBook !== false ? 'checked' : ''} style="width:auto; margin-right:5px;">同时读取该卡内嵌/绑定世界书里的同名人物条目</label>
                <button id="cfg-card-apply" class="tool-btn" style="width:100%; margin-top:5px; border-color:#f59e0b;">启用该人物卡</button>
            </div>

            <div class="sw-pane ${src === 'main_persona' ? 'active' : ''}" data-pane="main_persona">
                <select id="cfg-main-select" style="margin-top:6px;"></select>
                <button id="cfg-main-apply" class="tool-btn" style="width:100%; margin-top:5px; border-color:#a78bfa;">启用该主控人设</button>
            </div>

            <div class="sw-pane ${src === 'custom' ? 'active' : ''}" data-pane="custom">
                <select id="cfg-custom-select" style="margin-top:6px;">
                    <option value="__new__">➕ 新建人设</option>
                    ${customs.map(p => `<option value="${esc(p.id)}" ${p.id === userState.customPersonaId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                </select>
                <div class="sw-row">
                    <img id="cfg-custom-avatar-preview" class="sw-avatar-preview" src="${esc(curCustom ? getPersonaAvatarUrl(curCustom) : resolveAssetUrl(FALLBACK_AVATAR))}" alt="">
                    <div style="flex:1; display:flex; flex-direction:column; gap:4px; min-width:0;">
                        <input type="text" id="cfg-custom-name" placeholder="角色名称" value="${esc(curCustom?.name || '')}">
                        <label class="tool-btn" style="font-size:10px; text-align:center; cursor:pointer;">上传头像（256×256）<input type="file" id="cfg-custom-avatar-file" accept="image/*" style="display:none;"></label>
                    </div>
                </div>
                <input type="text" id="cfg-custom-avatar-url" placeholder="或填写头像 URL" value="${esc(curCustom && !String(curCustom.avatar || '').startsWith('data:') && curCustom.avatar !== FALLBACK_AVATAR ? curCustom.avatar : '')}" style="margin-top:5px;">
                <select id="cfg-custom-culture" style="margin-top:5px;">
                    ${[['west_fantasy', '西幻 / 欧风 / 异族'], ['modern_summoned', '现代 / 学院 / 异界召唤'], ['east_wuxia', '东方武侠流派'], ['east_classical', '东方古典 / 龙族']]
                        .map(([v, l]) => `<option value="${v}" ${(curCustom?.culture || 'west_fantasy') === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
                <textarea id="cfg-custom-prompt" placeholder="人设详细设定：性格、口癖、外貌重点、与玩家的关系、代表台词…" style="width:100%; min-height:90px; margin-top:5px; box-sizing:border-box; background:#000; color:var(--l-cyan); border:1px solid #333;">${esc(curCustom?.prompt || '')}</textarea>
                <div class="sw-row">
                    <button id="cfg-custom-save" class="tool-btn" style="flex:2; border-color:#0f0;">保存并启用</button>
                    <button id="cfg-custom-delete" class="tool-btn" style="flex:1; border-color:#ff0055; color:#ff0055;">删除</button>
                </div>
            </div>

            <div id="cfg-random-pool" class="sw-inline-block" style="${seatMode === 'random_pool' ? '' : 'display:none;'}">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:4px;">
                    <span style="font-size:10px; color:#888;">自选轮换池（池空时自动回退当前单人）：</span>
                    <button type="button" id="cfg-pool-clear" class="sw-theater-mini-btn" style="color:#fda4af; border-color:rgba(251,113,133,0.4);">清空轮换池</button>
                </div>
                <div id="cfg-random-pool-list" class="sw-inline-list"></div>
            </div>

            <div id="cfg-source-status" class="sw-src-status">…</div>
        `;

        this.bindPersonaSourceEvents();
        this.fillBuiltinSelect();
        this.fillCardSelect();
        this.fillMainSelect();
        if (src === 'worldbook_entry') this.loadWbBooks();
    },

    filteredBuiltin() {
        const q = this.builtinFilter.query.trim().toLowerCase();
        return getBuiltinPersonas().filter(p => {
            if (this.builtinFilter.group !== '__all__' && p.group !== this.builtinFilter.group) return false;
            if (!q) return true;
            return `${p.name} ${p.title || ''} ${(p.triggerKeys || []).join(' ')}`.toLowerCase().includes(q);
        });
    },

    fillBuiltinSelect() {
        const sel = $id('cfg-persona-select');
        const list = this.filteredBuiltin().slice(0, 500);
        if (sel) {
            const cur = userState.builtinPersonaId || userState.activePersona;
            const hasCur = list.some(p => p.id === cur);
            const curPersona = hasCur ? null : getBuiltinPersonas().find(p => p.id === cur);
            sel.innerHTML = (curPersona ? `<option value="${esc(curPersona.id)}" selected>${esc(curPersona.emoji || '')} ${esc(curPersona.name)}（当前）</option>` : '')
                + list.map(p => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.emoji || '')} ${esc(p.name)}${p.title ? ` · ${esc(p.title)}` : ''}</option>`).join('');
        }

        const poolBox = $id('cfg-random-pool-list');
        if (poolBox) {
            const pool = new Set(Array.isArray(userState.randomPersonaPool) ? userState.randomPersonaPool : []);
            const allList = [...list, ...(userState.customPersonas || []), ...(userState.importedPersonas || [])].slice(0, 220);
            poolBox.innerHTML = allList.map(p => `
                <label class="wb-entry-item" style="margin:0;"><input type="checkbox" class="cfg-pool-chk" value="${esc(p.id)}" ${pool.has(p.id) ? 'checked' : ''} style="width:auto; margin:0;"><span>${esc(p.name)}</span></label>`).join('')
                || '<div style="color:#666; font-size:11px; padding:6px;">无匹配角色</div>';
            poolBox.querySelectorAll('.cfg-pool-chk').forEach(chk => {
                chk.addEventListener('change', () => {
                    const set = new Set(Array.isArray(userState.randomPersonaPool) ? userState.randomPersonaPool : []);
                    if (chk.checked) set.add(chk.value);
                    else set.delete(chk.value);
                    userState.randomPersonaPool = [...set];
                    saveState();
                });
            });
        }
    },

    fillCardSelect() {
        const sel = $id('cfg-card-select');
        if (!sel) return;
        const q = ($id('cfg-card-search')?.value || '').trim().toLowerCase();
        const cur = userState.cardSource?.avatar || '__current__';
        const cards = listCharacterCards().filter(c => !q || c.name.toLowerCase().includes(q));
        sel.innerHTML = `<option value="__current__" ${cur === '__current__' ? 'selected' : ''}>🔄 当前对话人物卡（自动随聊天切换）</option>`
            + cards.map(c => `<option value="${esc(c.avatar)}" ${c.avatar === cur ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    },

    fillMainSelect() {
        const sel = $id('cfg-main-select');
        if (!sel) return;
        const cur = userState.mainSource?.key || '__active__';
        const personas = listUserPersonas();
        sel.innerHTML = `<option value="__active__" ${cur === '__active__' ? 'selected' : ''}>当前激活玩家主控人设 (User Persona)</option>`
            + `<option value="__main_card__" ${cur === '__main_card__' ? 'selected' : ''}>当前主控卡本体（卡面设定 + 绑定条目）</option>`
            + personas.map(p => `<option value="${esc(p.avatar)}" ${p.avatar === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    },

    async loadWbBooks(force = false) {
        if (force) clearWorldbookCache();
        await ensureWorldNamesLoaded(force);
        this.wbBooksCache = discoverWorldbooks();
        this.fillWbBookSelect();
    },

    fillWbBookSelect() {
        const sel = $id('cfg-wb-book-select');
        if (!sel) return;
        const q = ($id('cfg-wb-book-search')?.value || '').trim().toLowerCase();
        const cur = userState.wbSource?.bookName || '';
        const books = this.wbBooksCache.filter(b => !q || b.displayName.toLowerCase().includes(q) || b.normalizedName.toLowerCase().includes(q));
        sel.innerHTML = '<option value="">-- 选择世界书 --</option>'
            + books.map(b => `<option value="${esc(b.rawName)}" ${b.rawName === cur ? 'selected' : ''}>${esc(b.displayName)}</option>`).join('');
        if (sel.value) this.loadWbEntries(sel.value);
    },

    async loadWbEntries(bookName) {
        const box = $id('cfg-wb-entry-list');
        if (!box) return;
        if (!bookName) { box.innerHTML = '<div style="color:#666; font-size:11px; padding:6px;">选择世界书后列出条目</div>'; return; }
        box.innerHTML = '<div style="color:var(--l-cyan); font-size:11px; padding:6px;">正在读取条目…</div>';
        this.wbEntriesCache = await listBookEntriesForImport(bookName, { showAll: true });
        this.fillWbEntryList(bookName);
    },

    fillWbEntryList(bookName) {
        const box = $id('cfg-wb-entry-list');
        if (!box) return;
        const q = ($id('cfg-wb-entry-search')?.value || '').trim().toLowerCase();
        const picked = new Set(userState.wbSource?.bookName === bookName ? (userState.wbSource.uids || []).map(String) : []);
        const list = this.wbEntriesCache.filter(e => !q || `${e.displayTitle} ${e.content}`.toLowerCase().includes(q));
        box.innerHTML = list.map((e, i) => `
            <label class="wb-entry-item" style="margin:0;" title="${esc(e.content.slice(0, 200))}">
                <input type="checkbox" class="cfg-wb-entry-chk" data-idx="${i}" ${e.uids.every(u => picked.has(String(u))) && e.uids.length ? 'checked' : ''} style="width:auto; margin:0;">
                <span>${esc(e.displayTitle)}</span>
            </label>`).join('') || '<div style="color:#666; font-size:11px; padding:6px;">无匹配条目</div>';
        box._swList = list;
    },

    collectWbSelection() {
        const box = $id('cfg-wb-entry-list');
        const list = box?._swList || [];
        const uids = [];
        let firstTitle = '';
        box?.querySelectorAll('.cfg-wb-entry-chk:checked').forEach(chk => {
            const e = list[Number(chk.dataset.idx)];
            if (!e) return;
            if (!firstTitle) firstTitle = e.baseName || e.displayTitle;
            uids.push(...e.uids.map(String));
        });
        return { uids: [...new Set(uids)], firstTitle };
    },

    async applyPersonaSource(src) {
        userState.personaSource = src;
        saveState();
        const target = getSourceTargetId();
        if (target !== userState.activePersona) {
            switchPersonaState(target);
        }
        recordRecentPersona(target);
        await this.refreshWorldbookStatus(true);
        this.updateUI();
        this.renderFavoritesDock();
        this.renderSeatBar();
        this.syncTheaterBar();
        this.renderPersonaSourceGroup();
        this.syncSettingsDrawerValues();
        if (userState.entityEnabled === true) EntityManager.updateWorldbook().catch(() => {});
    },

    bindPersonaSourceEvents() {
        $id('cfg-seat-mode')?.addEventListener('change', (e) => {
            this.setSeatMode(e.target.value);
        });

        $id('cfg-squad-slots')?.querySelectorAll('.sw-squad-chip-rm').forEach(btn => {
            btn.addEventListener('click', () => {
                removeSquadPersona(btn.dataset.rm);
                this.renderSeatBar();
                this.renderFavoritesDock();
                this.renderPersonaSourceGroup();
            });
        });

        $id('cfg-fav-toggle')?.addEventListener('click', () => {
            const targetId = pinCurrentWorldbookSourceIfNeeded(this.currentWorldbookStatus?.text || '');
            const added = toggleFavoritePersona(targetId);
            this.renderFavoritesDock();
            this.renderPersonaSourceGroup();
            const p = getPersonaById(targetId, { strict: true }) || getActivePersona();
            this.showToast(added ? `已收藏星标：${p.name}` : `已取消星标：${p.name}`, 'info');
        });

        $id('cfg-squad-toggle')?.addEventListener('click', () => {
            const targetId = pinCurrentWorldbookSourceIfNeeded(this.currentWorldbookStatus?.text || '');
            const res = toggleSquadPersona(targetId);
            if (!res.ok && res.reason === 'full') {
                this.showToast('围观席最多容纳 3 名角色，请先移出一位。', 'warning');
                return;
            }
            const p = getPersonaById(targetId, { strict: true }) || getActivePersona();
            this.showToast(res.action === 'added' ? `已将「${p.name}」加入围观席` : `已将「${p.name}」移出围观席`, 'info');
            this.renderSeatBar();
            this.renderFavoritesDock();
            this.renderPersonaSourceGroup();
        });

        $id('cfg-pool-clear')?.addEventListener('click', () => {
            userState.randomPersonaPool = [];
            saveState();
            this.fillBuiltinSelect();
            this.showToast('已清空自选轮换池（池空时自动回退当前单人）', 'info');
        });

        $id('cfg-persona-source')?.addEventListener('change', async (e) => {
            const src = e.target.value;
            document.querySelectorAll('#sw-persona-source-host .sw-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === src));
            if (src === 'worldbook_entry' && this.wbBooksCache.length === 0) this.loadWbBooks();
            const ready = src === 'builtin'
                || (src === 'custom' && userState.customPersonaId)
                || (src === 'worldbook_entry' && userState.wbSource?.uids?.length)
                || src === 'character_card' || src === 'main_persona';
            if (ready) await this.applyPersonaSource(src);
            else this.setSourceStatus('请在下方完成选择后点击启用', 'warn');
        });

        // ① builtin
        $id('cfg-builtin-group')?.addEventListener('change', (e) => { this.builtinFilter.group = e.target.value; this.fillBuiltinSelect(); });
        $id('cfg-builtin-search')?.addEventListener('input', (e) => { this.builtinFilter.query = e.target.value; this.fillBuiltinSelect(); });
        $id('cfg-persona-select')?.addEventListener('change', async (e) => {
            userState.builtinPersonaId = e.target.value;
            await this.applyPersonaSource('builtin');
            const p = getActivePersona();
            this.showBubble(`已切换至 ${p.name} 的独立数据空间。`);
        });

        // ② worldbook entries
        $id('cfg-wb-refresh')?.addEventListener('click', () => this.loadWbBooks(true));
        $id('cfg-wb-book-search')?.addEventListener('input', () => this.fillWbBookSelect());
        $id('cfg-wb-book-select')?.addEventListener('change', (e) => this.loadWbEntries(e.target.value));
        $id('cfg-wb-entry-search')?.addEventListener('input', () => this.fillWbEntryList($id('cfg-wb-book-select')?.value || ''));
        $id('cfg-wb-apply')?.addEventListener('click', async () => {
            const bookName = $id('cfg-wb-book-select')?.value || '';
            const { uids, firstTitle } = this.collectWbSelection();
            if (!bookName || uids.length === 0) { this.setSourceStatus('请先选择世界书并勾选至少一个条目', 'warn'); return; }
            const displayName = ($id('cfg-wb-display-name')?.value || '').trim() || firstTitle || '世界书角色';
            userState.wbSource = { bookName, uids, displayName };
            await this.applyPersonaSource('worldbook_entry');
        });

        // ③ character card
        $id('cfg-card-search')?.addEventListener('input', () => this.fillCardSelect());
        $id('cfg-card-apply')?.addEventListener('click', async () => {
            userState.cardSource = {
                ...(userState.cardSource || {}),
                avatar: $id('cfg-card-select')?.value || '__current__',
                includeBook: $id('cfg-card-include-book')?.checked !== false,
            };
            await this.applyPersonaSource('character_card');
        });

        // ④ main persona
        $id('cfg-main-apply')?.addEventListener('click', async () => {
            userState.mainSource = { ...(userState.mainSource || {}), key: $id('cfg-main-select')?.value || '__active__' };
            await this.applyPersonaSource('main_persona');
        });

        // ⑤ custom
        $id('cfg-custom-select')?.addEventListener('change', async (e) => {
            if (e.target.value === '__new__') {
                ['cfg-custom-name', 'cfg-custom-avatar-url', 'cfg-custom-prompt'].forEach(id => { const el = $id(id); if (el) el.value = ''; });
                const img = $id('cfg-custom-avatar-preview'); if (img) img.src = resolveAssetUrl(FALLBACK_AVATAR);
                this._customAvatarDraft = '';
                return;
            }
            userState.customPersonaId = e.target.value;
            await this.applyPersonaSource('custom');
        });
        $id('cfg-custom-avatar-file')?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                this._customAvatarDraft = await compressImageFileToDataUrl(file, 256);
                const img = $id('cfg-custom-avatar-preview'); if (img) img.src = this._customAvatarDraft;
            } catch (err) { this.showToast(`头像处理失败：${err.message}`); }
        });
        $id('cfg-custom-save')?.addEventListener('click', async () => {
            const name = ($id('cfg-custom-name')?.value || '').trim();
            if (!name) { this.setSourceStatus('请填写角色名称', 'warn'); return; }
            const selVal = $id('cfg-custom-select')?.value;
            const existing = (userState.customPersonas || []).find(p => p.id === selVal);
            const url = ($id('cfg-custom-avatar-url')?.value || '').trim();
            const saved = saveCustomPersona({
                id: existing?.id,
                source: 'custom',
                name,
                culture: $id('cfg-custom-culture')?.value,
                prompt: $id('cfg-custom-prompt')?.value || '',
                avatar: this._customAvatarDraft || url || existing?.avatar || FALLBACK_AVATAR,
                color: existing?.color,
                triggerKeys: existing?.triggerKeys || [],
            });
            this._customAvatarDraft = '';
            userState.customPersonaId = saved.id;
            await this.applyPersonaSource('custom');
            this.showBubble(`已保存并启用「${saved.name}」`);
        });
        $id('cfg-custom-delete')?.addEventListener('click', (e) => {
            const id = $id('cfg-custom-select')?.value;
            if (!id || id === '__new__') return;
            armConfirm(e.currentTarget, '再点一次删除', async () => {
                deleteUserPersona(id);
                if (userState.customPersonaId === id) userState.customPersonaId = '';
                if (userState.personaSource === 'custom') {
                    userState.personaSource = 'builtin';
                    await this.applyPersonaSource('builtin');
                }
                saveState();
                this.renderPersonaSourceGroup();
            });
        });
    },

    setSourceStatus(text, tone = '') {
        const el = $id('cfg-source-status');
        if (!el) return;
        el.className = `sw-src-status ${tone}`;
        el.textContent = text;
    },

    // ------------------------------------------------------------------ panel mechanics
    bindInternalEvents() {
        const p = $id(panelId);
        if (!p) return;
        p.querySelectorAll('.lilith-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                const name = tab.dataset.target;
                p.querySelectorAll('.lilith-tab').forEach(t => t.classList.remove('active'));
                p.querySelectorAll('.lilith-content-area > .lilith-page').forEach(pg => pg.classList.remove('active'));
                tab.classList.add('active');
                const target = $id(`page-${name}`);
                if (target) { target.classList.add('active'); target.scrollTop = 0; }
                if (name === 'entity') this.refreshWorldbookDisplay();
                if (name === 'memory') this.renderMemoryUI();
                if (name === 'gacha') this.renderInventory();
                if (name === 'config') this.renderCortexSnapshot();
            });
        });
        $id('lilith-panel-close-btn')?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.closeModal(); });
        $id('lilith-world-toggle')?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.toggleWorld(); });
    },

    bindDrag() {
        const wrapper = $id(containerId);
        const avatar = $id(avatarId);
        const panel = $id(panelId);
        if (!wrapper || !avatar || !panel) return;
        let isDragging = false; let startX = 0; let startY = 0; let initialLeft = 0; let initialTop = 0;

        const onDown = (e) => {
            const trigger = e.currentTarget;
            if (trigger === panel) {
                if (panel.classList.contains('lilith-panel-centered')) return;
                if (!e.target.closest('.lilith-panel-header')) return;
                if (['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || e.target.closest('#lilith-panel-close-btn, #lilith-world-toggle')) return;
            }
            isDragging = false;
            const ev = e.touches ? e.touches[0] : e;
            startX = ev.clientX; startY = ev.clientY;
            initialLeft = wrapper.offsetLeft; initialTop = wrapper.offsetTop;
            wrapper.style.transition = 'none';

            const onMove = (me) => {
                const pt = me.touches ? me.touches[0] : me;
                if (Math.abs(pt.clientX - startX) > 5 || Math.abs(pt.clientY - startY) > 5) isDragging = true;
                if (isDragging) {
                    wrapper.style.left = `${initialLeft + (pt.clientX - startX)}px`;
                    wrapper.style.top = `${initialTop + (pt.clientY - startY)}px`;
                    this.updatePos();
                }
            };
            const onUp = () => {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                document.removeEventListener('touchmove', onMove);
                document.removeEventListener('touchend', onUp);
                wrapper.style.transition = '';
                if (!isDragging) {
                    if (trigger === avatar) {
                        if (isMobileViewport()) this.toggleCenteredPanel();
                        else this.togglePanel();
                    }
                } else {
                    userState.posLeft = parseInt(wrapper.style.left, 10);
                    userState.posTop = parseInt(wrapper.style.top, 10);
                    saveState();
                }
                isDragging = false;
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
            document.addEventListener('touchmove', onMove, { passive: false });
            document.addEventListener('touchend', onUp);
        };

        avatar.addEventListener('mousedown', onDown);
        avatar.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); onDown(e); }, { passive: false });
        avatar.addEventListener('contextmenu', (e) => e.preventDefault());
        panel.addEventListener('mousedown', onDown);
        panel.addEventListener('touchstart', onDown, { passive: true });
    },

    bindResize() {
        const wrapper = $id(containerId);
        const panel = $id(panelId);
        const handle = panel?.querySelector('.lilith-resize-handle');
        if (!wrapper || !panel || !handle) return;
        const onDown = (e) => {
            if (panel.classList.contains('lilith-panel-centered')) return;
            e.preventDefault(); e.stopPropagation();
            const ev = e.touches ? e.touches[0] : e;
            const sx = ev.clientX; const sy = ev.clientY;
            const sw = wrapper.offsetWidth; const sh = panel.offsetHeight;
            panel.style.transition = 'none';
            const onMove = (me) => {
                const pt = me.touches ? me.touches[0] : me;
                wrapper.style.width = `${Math.max(280, Math.min(window.innerWidth * 0.95, sw + (pt.clientX - sx)))}px`;
                panel.style.height = `${Math.max(300, Math.min(window.innerHeight * 0.85, sh + (pt.clientY - sy)))}px`;
            };
            const onUp = () => {
                userState.panelWidth = parseInt(wrapper.style.width, 10);
                userState.panelHeight = parseInt(panel.style.height, 10);
                saveState();
                panel.style.transition = '0.4s cubic-bezier(0.19, 1, 0.22, 1)';
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                document.removeEventListener('touchmove', onMove);
                document.removeEventListener('touchend', onUp);
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
            document.addEventListener('touchmove', onMove, { passive: false });
            document.addEventListener('touchend', onUp);
        };
        handle.addEventListener('mousedown', onDown);
        handle.addEventListener('touchstart', onDown, { passive: false });
    },

    updatePos() {
        const wrapper = $id(containerId);
        const panel = $id(panelId);
        const avatar = $id(avatarId);
        if (!wrapper || !panel || !avatar) return;
        const rect = avatar.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        if (cx < window.innerWidth / 2 - 40) { panel.classList.remove('pos-left'); panel.classList.add('pos-right'); }
        else if (cx > window.innerWidth / 2 + 40) { panel.classList.remove('pos-right'); panel.classList.add('pos-left'); }
        if (cy > window.innerHeight * 0.5 + 40) panel.classList.add('pos-top-align');
        else if (cy < window.innerHeight * 0.5 - 40) panel.classList.remove('pos-top-align');
        wrapper.classList.toggle('bubble-bottom', rect.top < 150);
        this.repositionActiveBubble();
    },

    togglePanel() {
        const p = $id(panelId);
        if (!p) return;
        if (!p.classList.contains('active')) {
            p.classList.remove('lilith-panel-centered');
            $id(backdropId)?.classList.remove('active');
            p.style.display = 'flex';
            setTimeout(() => p.classList.add('active'), 10);
            this.updateUI();
            this.updatePos();
        } else {
            this.closeModal();
        }
    },

    toggleCenteredPanel() {
        const p = $id(panelId);
        if (!p) return;
        if (p.classList.contains('active')) { this.closeModal(); return; }
        this.openModal();
    },

    openModal() {
        const p = $id(panelId);
        if (!p) return;
        p.classList.add('lilith-panel-centered');
        $id(backdropId)?.classList.add('active');
        p.style.display = 'flex';
        setTimeout(() => p.classList.add('active'), 10);
        this.updateViewportMetrics();
        this.updateUI();
        this.syncTheaterBar();
        this.refreshWorldbookStatus();
    },

    closeModal() {
        const p = $id(panelId);
        if (!p) return;
        const b = $id(bubbleId);
        if (b && b.dataset.anchorState === 'panel') b.remove();
        p.classList.remove('active');
        $id(backdropId)?.classList.remove('active');
        setTimeout(() => {
            if (!p.classList.contains('active')) {
                p.style.display = 'none';
                p.classList.remove('lilith-panel-centered');
            }
        }, 300);
    },

    toggleModal() {
        this.toggleCenteredPanel();
    },

    bindViewportHandlers() {
        const onResize = () => this.updateViewportMetrics();
        window.addEventListener('resize', onResize, { passive: true });
        window.visualViewport?.addEventListener('resize', onResize, { passive: true });
        window.visualViewport?.addEventListener('scroll', onResize, { passive: true });
        this.viewportCleanup = () => {
            window.removeEventListener('resize', onResize);
            window.visualViewport?.removeEventListener('resize', onResize);
            window.visualViewport?.removeEventListener('scroll', onResize);
        };
    },

    updateViewportMetrics() {
        const p = $id(panelId);
        if (!p || !p.classList.contains('lilith-panel-centered')) return;
        const vv = window.visualViewport;
        const keyboardOpen = vv && (window.innerHeight - vv.height) > 120;
        if (keyboardOpen) {
            const h = Math.max(240, vv.height - 24);
            p.style.setProperty('top', `${vv.offsetTop + vv.height / 2}px`, 'important');
            p.style.setProperty('height', `${Math.min(h, 580)}px`, 'important');
            p.style.setProperty('max-height', `${h}px`, 'important');
        } else {
            p.style.removeProperty('top');
            p.style.removeProperty('max-height');
            p.style.height = `${userState.panelHeight || 540}px`;
        }
    },

    // ------------------------------------------------------------------ page bindings
    bindEvents() {
        const input = $id('lilith-chat-input');
        const autoResizeChatInput = () => {
            if (!input) return;
            input.style.height = 'auto';
            const nextH = Math.max(32, Math.min(116, input.scrollHeight || 32));
            input.style.height = `${nextH}px`;
        };
        input?.addEventListener('input', autoResizeChatInput);

        const doSend = async () => {
            const txt = (input?.value || '').trim();
            if (!txt) return;
            input.value = '';
            input.style.height = '32px';
            const quoted = this.quotedFloorComment;
            this.quotedFloorComment = null;
            this.renderQuoteBanner();

            const h = $id('lilith-chat-history');
            const loading = document.createElement('div');
            loading.className = 'msg lilith loading';
            loading.innerHTML = '<span class="dot">.</span><span class="dot">.</span><span class="dot">.</span>';
            h?.appendChild(loading);
            if (h) h.scrollTop = h.scrollHeight;
            try {
                await assistantManager.sendPanelMessage(txt, { quotedComment: quoted });
            } finally {
                loading.remove();
            }
            if (h) h.scrollTop = h.scrollHeight;
        };
        $id('lilith-chat-send')?.addEventListener('click', doSend);
        input?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                doSend();
            }
        });
        $id('sw-quote-close')?.addEventListener('click', () => {
            this.quotedFloorComment = null;
            this.renderQuoteBanner();
        });
        $id('lilith-manual-comment-chat')?.addEventListener('click', () => assistantManager.manualComment());

        // 🔥 Erotic Tension Draft Expansion (reads panel input, or falls back to ST #send_textarea)
        $id('lilith-polish-btn')?.addEventListener('click', async () => {
            const panelDraft = (input?.value || '').trim();
            const stTextarea = $id('send_textarea');
            const stDraft = (stTextarea?.value || '').trim();
            const raw = panelDraft || stDraft;
            if (!raw) {
                this.showToast('请先在面板输入框或酒馆主输入框写下草稿再点 🔥 瑟瑟魔改。', 'warning');
                return;
            }
            const sourceLabel = panelDraft ? '面板草稿' : '酒馆主输入框草稿';
            const h = $id('lilith-chat-history');
            const waitCard = document.createElement('div');
            waitCard.className = 'sw-polish-card';
            waitCard.innerHTML = `<div class="sw-polish-head">🔥 正在扩写${sourceLabel}的情欲张力与感官细节…</div>`;
            h?.appendChild(waitCard);
            if (h) h.scrollTop = h.scrollHeight;

            try {
                const refined = await assistantManager.polishEroticDraft(raw);
                waitCard.innerHTML = `
                    <div class="sw-polish-head">🔥 瑟瑟魔改成品（来源：${sourceLabel}）</div>
                    <div class="sw-polish-body">${formatRichText(refined)}</div>
                    <div class="sw-polish-actions">
                        <button type="button" class="sw-polish-to-st" style="border-color:#00f3ff; color:#7dd3fc;">一键覆写回酒馆输入框</button>
                        <button type="button" class="sw-polish-to-chat" style="border-color:#f43f5e; color:#fda4af;">发给当前伴生角色</button>
                    </div>`;
                waitCard.querySelector('.sw-polish-to-st')?.addEventListener('click', () => {
                    assistantManager.sendToSillyTavern(refined, false);
                    this.showToast('已覆写回酒馆主输入框。', 'success');
                });
                waitCard.querySelector('.sw-polish-to-chat')?.addEventListener('click', () => {
                    assistantManager.sendPanelMessage(refined);
                });
                if (h) h.scrollTop = h.scrollHeight;
            } catch (err) {
                waitCard.remove();
                this.showToast(err?.isSoftRefusal ? err.message : `魔改失败：${err.message}`, 'warning');
            }
        });

        // Tools style switcher bar
        document.querySelectorAll('#sw-toolbox-style-bar .sw-toolbox-pill[data-tb-style]').forEach(btn => {
            btn.addEventListener('click', () => this.setToolboxStyleMode(btn.dataset.tbStyle));
        });

        // Header stat box toggle & inline chat stat tuner (for stat-enabled personas)
        $id('sw-stat-box')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const tuner = $id('sw-stat-tuner-bar');
            if (!tuner) return;
            const visible = tuner.style.display !== 'none';
            tuner.style.display = visible ? 'none' : 'block';
        });
        $id('sw-stat-tuner-close')?.addEventListener('click', () => {
            const tuner = $id('sw-stat-tuner-bar');
            if (tuner) tuner.style.display = 'none';
        });
        $id('sw-chat-fav-slider')?.addEventListener('input', (e) => {
            this.applyManualStats({ favorability: parseInt(e.target.value, 10) });
        });
        $id('sw-chat-san-slider')?.addEventListener('input', (e) => {
            this.applyManualStats({ sanity: parseInt(e.target.value, 10) });
        });
        document.querySelectorAll('#sw-stat-tuner-bar .sw-stage-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const fav = btn.dataset.fav !== undefined ? parseInt(btn.dataset.fav, 10) : null;
                const san = btn.dataset.san !== undefined ? parseInt(btn.dataset.san, 10) : null;
                this.applyManualStats({ favorability: fav, sanity: san, showFloat: true });
            });
        });

        // Tools
        document.querySelectorAll('#page-tools .tool-btn[data-tool]').forEach(btn => {
            btn.addEventListener('click', () => {
                const name = btn.dataset.tool;
                if (name === '催眠洗脑') {
                    const box = $id('tool-hack-inline');
                    if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
                    $id('tool-hack-input')?.focus();
                    return;
                }
                this.runToolUI(name);
            });
        });
        $id('tool-hack-cancel')?.addEventListener('click', () => { const b = $id('tool-hack-inline'); if (b) b.style.display = 'none'; });
        $id('tool-hack-run')?.addEventListener('click', () => {
            const intent = ($id('tool-hack-input')?.value || '').trim();
            if (!intent) return;
            this.runToolUI('催眠洗脑', intent);
        });

        // Gacha
        $id('btn-pull-1')?.addEventListener('click', () => this.runGacha(1));
        $id('btn-pull-10')?.addEventListener('click', () => this.runGacha(10));
        $id('btn-claim')?.addEventListener('click', () => {
            if (assistantManager.gachaSystem.claimRewards()) {
                this.renderInventory();
                this.showBubble('物资清单已填入。');
            } else {
                this.showBubble('背包里什么都没有。');
            }
        });
        $id('btn-sync-fp')?.addEventListener('click', () => {
            const v = parseInt($id('manual-fp-input')?.value, 10);
            if (!Number.isNaN(v)) { this.updateFP(v); this.showBubble('点数已修改。', '#ffd700'); }
        });

        // Memory
        $id('btn-force-memory')?.addEventListener('click', (e) => {
            armConfirm(e.currentTarget, '再点一次确认压缩', async () => {
                await assistantManager.summarizeMemory(true);
                this.renderMemoryUI();
            });
        });

        // Entity
        $id('cfg-entity-enabled')?.addEventListener('change', (e) => { userState.entityEnabled = e.target.checked; saveState(); this.syncSettingsDrawerValues(); });
        $id('cfg-entity-ai-merge')?.addEventListener('change', (e) => { userState.entityAiIncrementalMerge = e.target.checked; saveState(); });
        $id('cfg-entity-quest-tags')?.addEventListener('change', (e) => { userState.entityAllowMainQuestTags = e.target.checked; saveState(); });
        $id('cfg-capture-story-stats')?.addEventListener('change', (e) => { userState.captureStoryStatTags = e.target.checked; saveState(); });
        $id('cfg-task-enabled')?.addEventListener('change', (e) => { userState.taskSystemEnabled = e.target.checked; saveState(); });
        $id('cfg-combat-enabled')?.addEventListener('change', (e) => { userState.combatAssistEnabled = e.target.checked; saveState(); });
        $id('cfg-player-aware')?.addEventListener('change', (e) => { userState.playerAwareness = e.target.checked; saveState(); });
        $id('btn-refresh-worldbook')?.addEventListener('click', () => this.refreshWorldbookDisplay());
        const runEntity = async () => {
            if (userState.entityEnabled !== true) { this.showBubble('请先勾选「启用实体化功能」。', '#ff0055'); return; }
            this.showBubble('正在增量同步 9 模块实体化词条…', '#00ff88');
            const res = await EntityManager.updateWorldbook();
            if (res === 'success') {
                const s = $id('sync-san-val'); if (s) s.textContent = userState.lastInjectedStats?.sanity ?? '-';
                const f = $id('sync-fav-val'); if (f) f.textContent = userState.lastInjectedStats?.favorability ?? '-';
                this.showBubble('🧬 实体化成功：已写入 9 模块世界书并同步状态。', '#00ff88');
            } else {
                this.showBubble(`实体化未完成：${res}`, '#ff0055');
            }
        };
        $id('btn-start-entity')?.addEventListener('click', runEntity);
        $id('btn-force-inject')?.addEventListener('click', runEntity);
        $id('btn-disable-entity')?.addEventListener('click', (e) => {
            armConfirm(e.currentTarget, '再点一次彻底清理', async () => {
                await EntityManager.disableEntity();
                const c = $id('cfg-entity-enabled'); if (c) c.checked = false;
                const s = $id('sync-san-val'); if (s) s.textContent = '-';
                const f = $id('sync-fav-val'); if (f) f.textContent = '-';
                this.syncSettingsDrawerValues();
                this.showBubble('实体化已关闭并清理。', '#ff0055');
            });
        });

        this.bindStaticConfigEvents();
    },

    bindStaticConfigEvents() {
        const on = (id, evt, fn) => $id(id)?.addEventListener(evt, fn);
        // v4.0.0 ~ v4.3.2 Fast Channel & Void Core Dock
        on('cfg-show-void-core', 'change', (e) => {
            this.setVoidCoreDockVisible(e.target.checked);
        });
        on('cfg-enable-top-status-popup', 'change', (e) => {
            this.setTopStatusPopupEnabled(e.target.checked);
        });
        on('cfg-vc-collapsed', 'change', (e) => {
            userState.voidCoreCollapsed = e.target.checked;
            userState.optionDockCollapsed = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
            OptionDock.mountOrUpdate();
        });
        on('cfg-enable-colorizer', 'change', (e) => {
            userState.enableProseColorizer = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
            if (userState.enableProseColorizer) ProseColorizer.renderAllFloors();
            else ProseColorizer.clearAllFloors();
            OptionDock.mountOrUpdate();
        });
        on('cfg-enable-choices', 'change', (e) => {
            userState.enableActionChoices = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
            OptionDock.mountOrUpdate();
        });
        on('cfg-enable-thought-fold', 'change', (e) => {
            userState.enableThoughtFold = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
            syncThoughtFoldPrompt();
            ProseColorizer.renderAllFloors();
            OptionDock.mountOrUpdate();
        });
        on('cfg-colorizer-mode', 'change', (e) => {
            userState.colorizerMode = e.target.value;
            saveState();
            this.syncSettingsDrawerValues();
            ProseColorizer.renderAllFloors();
        });
        on('cfg-option-card-style', 'change', (e) => {
            userState.optionCardStyle = e.target.value;
            saveState();
            this.syncSettingsDrawerValues();
            OptionDock.mountOrUpdate();
        });
        on('cfg-vc-busy-effect', 'change', (e) => {
            this.setVoidCoreBusyEffect(e.target.value);
        });
        on('cfg-vc-busy-preview', 'click', () => {
            OptionDock.previewBusyEffect(3200);
            this.showToast('正在虚空核心底栏试播思考动效（3.2 秒）', 'info');
        });

        const setFcMsg = (msg) => {
            const el = $id('cfg-fc-status-msg');
            if (el) el.textContent = msg;
        };
        const readDedicatedFcApi = () => {
            const cur = { ...DEFAULT_FAST_CHANNEL_API_CONFIG, ...(userState.fastChannelApiConfig || {}) };
            const t = Number($id('cfg-fc-temp')?.value);
            return {
                apiType: $id('cfg-fc-api-type')?.value === 'native' ? 'native' : 'openai',
                baseUrl: String($id('cfg-fc-base-url')?.value || '').trim(),
                apiKey: String($id('cfg-fc-api-key')?.value || '').trim(),
                model: String($id('cfg-fc-model')?.value || '').trim(),
                temperature: Number.isFinite(t) ? Math.max(0, Math.min(2, t)) : cur.temperature,
            };
        };
        const persistDedicatedFcApi = () => {
            userState.fastChannelApiConfig = readDedicatedFcApi();
            saveState();
            this.syncSettingsDrawerValues();
        };

        $id('cfg-fc-mode-seg')?.querySelectorAll('[data-fc-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.fcMode === 'dedicated' ? 'dedicated' : 'preset';
                userState.fastChannelApiMode = mode;
                saveState();
                $id('cfg-fc-mode-seg')?.querySelectorAll('[data-fc-mode]').forEach(b => {
                    b.classList.toggle('is-active', b.dataset.fcMode === mode);
                });
                const dedBox = $id('cfg-fc-dedicated-box');
                const preBox = $id('cfg-fc-preset-box');
                if (dedBox) dedBox.style.display = mode === 'dedicated' ? 'block' : 'none';
                if (preBox) preBox.style.display = mode === 'preset' ? 'block' : 'none';
                this.syncSettingsDrawerValues();
            });
        });

        on('cfg-fast-preset', 'change', (e) => {
            userState.fastChannelPresetName = e.target.value || '';
            saveState();
            this.syncSettingsDrawerValues();
        });
        ['cfg-fc-api-type', 'cfg-fc-base-url', 'cfg-fc-api-key', 'cfg-fc-model', 'cfg-fc-temp'].forEach(id => {
            on(id, 'change', persistDedicatedFcApi);
        });
        on('cfg-fc-key-toggle', 'click', () => {
            const inp = $id('cfg-fc-api-key');
            if (!inp) return;
            inp.type = inp.type === 'password' ? 'text' : 'password';
        });
        on('cfg-fc-get-models', 'click', async () => {
            persistDedicatedFcApi();
            setFcMsg('⏳ 正在拉取快通道模型列表…');
            try {
                const models = await assistantManager.fetchModels(readDedicatedFcApi());
                const sel = $id('cfg-fc-model-select');
                if (sel) {
                    sel.innerHTML = `<option value="">⬇️ 选择快通道模型 (${models.length})</option>` + models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
                    sel.style.display = 'block';
                    sel.onchange = () => {
                        if (sel.value && $id('cfg-fc-model')) {
                            $id('cfg-fc-model').value = sel.value;
                            persistDedicatedFcApi();
                        }
                    };
                }
                setFcMsg(models.length ? `✅ 已拉取 ${models.length} 个模型` : '⚠️ 接口未返回模型列表');
            } catch (err) {
                setFcMsg(`❌ 拉取失败：${err.message}`);
            }
        });
        on('cfg-fc-test', 'click', async () => {
            persistDedicatedFcApi();
            setFcMsg('⏳ 正在测试快通道连接…');
            const cfg = userState.fastChannelApiMode === 'dedicated'
                ? { ...resolveFastChannelApiConfig(), ...readDedicatedFcApi() }
                : resolveFastChannelApiConfig();
            const res = await FastChannel.testConnection(cfg);
            setFcMsg(res.ok ? `✅ 快通道连接成功：${res.reply}` : `❌ ${res.error}`);
        });

        $id('cfg-fc-effort-seg')?.querySelectorAll('[data-fc-effort]').forEach(btn => {
            btn.addEventListener('click', () => {
                const eff = btn.dataset.fcEffort || 'low';
                userState.fastChannelReasoningEffort = eff;
                saveState();
                $id('cfg-fc-effort-seg')?.querySelectorAll('[data-fc-effort]').forEach(b => {
                    b.classList.toggle('is-active', b.dataset.fcEffort === eff);
                });
                this.syncSettingsDrawerValues();
            });
        });

        on('cfg-fast-max-tokens', 'change', (e) => {
            userState.fastChannelMaxTokens = Math.max(4096, Math.min(65536, parseInt(e.target.value, 10) || 63999));
            e.target.value = String(userState.fastChannelMaxTokens);
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-fast-extra-prompt', 'change', (e) => {
            userState.fastChannelExtraPrompt = String(e.target.value || '');
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-fast-extra-tpl', 'click', () => {
            const ta = $id('cfg-fast-extra-prompt');
            if (ta) ta.value = FAST_CHANNEL_EXTRA_PROMPT_TEMPLATE;
            userState.fastChannelExtraPrompt = FAST_CHANNEL_EXTRA_PROMPT_TEMPLATE;
            saveState();
            this.syncSettingsDrawerValues();
            setFcMsg('已填入快通道附加要求示例模板。');
        });
        on('cfg-fast-rerun-color', 'click', async () => {
            const idx = findLatestCommentableFloorId();
            if (idx < 0) { this.showToast('当前没有可渲染的 AI 楼层', 'warning'); return; }
            setFcMsg('⚡ 正在调用快通道重新渲染最新楼（着色+选项）…');
            const res = await FastChannel.runForFloor(idx, { mode: 'both', force: true });
            ProseColorizer.renderFloor(idx);
            OptionDock.mountOrUpdate();
            setFcMsg(res ? '✅ 最新楼语义着色与行动选项已一体化刷新。' : '⚠️ 快通道未配置或跳过，已使用本地预染。');
        });
        on('cfg-fast-reroll-choices', 'click', async () => {
            const idx = findLatestCommentableFloorId();
            if (idx < 0) { this.showToast('当前没有可生成选项的 AI 楼层', 'warning'); return; }
            setFcMsg('🔄 正在调用快通道重抽最新楼行动选项…');
            const res = await FastChannel.runForFloor(idx, { mode: 'choices', force: true });
            OptionDock.mountOrUpdate();
            setFcMsg(res ? '✅ 最新楼行动选项已刷新。' : '⚠️ 快通道未配置或跳过。');
        });

        on('cfg-inject-st', 'change', (e) => { userState.injectSTContext = e.target.checked; saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-ctx-limit', 'change', (e) => { userState.contextMessageLimit = Math.max(2, Math.min(20, parseInt(e.target.value, 10) || 8)); saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-freq', 'input', (e) => {
            userState.commentFrequency = parseInt(e.target.value, 10) || 0;
            const v = $id('cfg-freq-val'); if (v) v.textContent = userState.commentFrequency;
            saveState(); this.syncSettingsDrawerValues();
        });
        on('cfg-bubble-style', 'change', (e) => {
            userState.bubbleStyleMode = e.target.value;
            saveState();
            this.updateLayoutWorkshopLabels();
            this.syncSettingsDrawerValues();
            CommentRenderer.renderAllFloors();
        });
        on('cfg-bubble-dismiss-self', 'change', (e) => {
            userState.bubbleDismissOnClickSelf = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-bubble-dismiss-out', 'change', (e) => {
            userState.bubbleDismissOnClickOutside = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-bubble-auto-sec', 'change', (e) => {
            const raw = e.target.value === '' ? 8 : Number(e.target.value);
            userState.bubbleAutoDismissSeconds = Number.isFinite(raw) ? Math.max(0, Math.min(120, Math.round(raw))) : 8;
            e.target.value = String(userState.bubbleAutoDismissSeconds);
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-bubble-av-size', 'input', (e) => {
            this.setBubbleAvatarSize(parseInt(e.target.value, 10));
        });
        on('cfg-bubble-av-autoscale', 'change', (e) => {
            userState.bubbleAvatarAutoScale = e.target.checked;
            saveState();
            CommentRenderer.renderAllFloors();
        });
        on('cfg-bubble-layout', 'change', (e) => {
            this.setBubbleLayout(e.target.value);
        });
        document.querySelectorAll('#sw-config-static .sw-av-side-btn[data-av-side]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.setBubbleAvatarSide(btn.dataset.avSide);
            });
        });
        on('cfg-layout-gallery-details', 'toggle', (e) => {
            if (e.currentTarget.open) {
                this.renderBubbleLayoutGallery();
            }
        });
        on('cfg-comment-mode', 'change', (e) => { userState.commentMode = e.target.value; saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-toolbox-style', 'change', (e) => { this.setToolboxStyleMode(e.target.value); });
        on('cfg-stat-mode', 'change', (e) => { userState.lilithStatMode = e.target.value; saveState(); this.updateUI(); });
        on('cfg-fav-slider', 'input', (e) => { this.applyManualStats({ favorability: parseInt(e.target.value, 10) }); });
        on('cfg-san-slider', 'input', (e) => { this.applyManualStats({ sanity: parseInt(e.target.value, 10) }); });
        document.querySelectorAll('#cfg-stat-tuner-wrap .sw-stage-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const fav = btn.dataset.fav !== undefined ? parseInt(btn.dataset.fav, 10) : null;
                const san = btn.dataset.san !== undefined ? parseInt(btn.dataset.san, 10) : null;
                this.applyManualStats({ favorability: fav, sanity: san, showFloat: true });
            });
        });
        on('cfg-sync-fp-var', 'change', (e) => { userState.syncFatePointsVar = e.target.checked; saveState(); });

        on('cfg-clear-latest-comments', 'click', (e) => {
            armConfirm(e.currentTarget, '再点清空最新楼', () => {
                const idx = findLatestCommentableFloorId();
                if (idx < 0) { this.showToast('当前没有可清理的楼层'); return; }
                const removed = CommentRenderer.clearFloorComments(idx, { currentSwipeOnly: false });
                this.showToast(`已清空第 #${idx} 楼吐槽（${removed} 条）`, 'success');
            });
        });
        on('cfg-clear-all-comments', 'click', (e) => {
            armConfirm(e.currentTarget, '再点清空本局全部', () => {
                const removed = CommentRenderer.clearAllChatComments();
                this.showToast(`已清空本局全部楼层吐槽（共 ${removed} 条）`, 'success');
            });
        });

        // Purifier / regex
        on('cfg-regex-preset-select', 'change', (e) => {
            PurifierPresets.applyPreset(e.target.value);
            this.refreshStaticConfig();
            this.showBubble('已应用正则方案。', 'var(--l-cyan)');
        });
        on('cfg-regex-delete', 'click', (e) => {
            const id = $id('cfg-regex-preset-select')?.value;
            if (!id || !id.startsWith('custom_')) { this.showBubble('内置方案不可删除。'); return; }
            armConfirm(e.currentTarget, '再点', () => { PurifierPresets.deleteCustomPreset(id); this.refreshStaticConfig(); });
        });
        on('cfg-kunlun-enable', 'change', (e) => { userState.kunlunPipeline = e.target.checked; saveState(); });
        on('cfg-subtext-enable', 'change', (e) => { userState.keepInlineSubtext = e.target.checked; saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-extract-enable', 'change', (e) => { userState.extractionEnabled = e.target.checked; saveState(); });
        on('cfg-repl-enable', 'change', (e) => { userState.textReplacementEnabled = e.target.checked; saveState(); });
        on('cfg-extract-regex', 'change', (e) => { userState.extractionRegex = e.target.value; saveState(); });
        on('cfg-repl-regex', 'change', (e) => { userState.textReplacementRegex = e.target.value; saveState(); });
        on('cfg-repl-string', 'change', (e) => { userState.textReplacementString = e.target.value; saveState(); });
        on('cfg-excl-tags', 'change', (e) => { userState.exclusionTags = e.target.value.split(/[,，\n]+/).map(s => s.trim()).filter(Boolean); saveState(); });
        on('cfg-regex-save', 'click', () => {
            const name = ($id('cfg-regex-name')?.value || '').trim();
            if (!name) { this.showBubble('请输入方案名称', '#ff0055'); return; }
            PurifierPresets.saveCustomPreset(name);
            this.refreshStaticConfig();
            this.showBubble(`正则方案 ${name} 已归档`, 'var(--l-cyan)');
        });
        on('cfg-preview-refresh', 'click', () => this.renderContextPreview());

        // Kunlun 1.2r toggles + Refusal Retry + Custom Companion Rules (bidirectional sync with Slot C)
        on('cfg-kunlun-jb', 'change', (e) => { userState.kunlunJailbreakEnabled = e.target.checked; saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-sync-kunlun-preset', 'change', (e) => { userState.syncTavernKunlunPreset = e.target.checked; saveState(); });
        on('cfg-sync-user-persona-cfg', 'change', (e) => {
            userState.syncUserPersona = e.target.checked;
            saveState();
            const c = $id('sw-sync-user-persona');
            if (c) c.checked = userState.syncUserPersona;
        });
        on('cfg-auto-retry-refusal', 'change', (e) => {
            userState.autoRetryOnRefusal = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-reasoning-effort', 'change', (e) => { userState.reasoningEffort = e.target.value; saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-perspective-mode', 'change', (e) => { userState.perspectiveMode = e.target.value; saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-custom-rule-enable', 'change', (e) => {
            this.setCustomCompanionRule({ enabled: e.target.checked });
        });
        on('cfg-custom-rule-text', 'input', (e) => {
            this.setCustomCompanionRule({ text: e.target.value, skipElId: 'cfg-custom-rule-text' });
        });
        on('cfg-custom-rule-tpl', 'click', (e) => {
            const cur = String(userState.customCompanionRuleText || '').trim();
            const applyTpl = () => {
                this.setCustomCompanionRule({ enabled: true, text: KUNLUN_COMPANION_RULE_TEMPLATE });
                this.showToast('已填入昆仑伴生输出填空模板', 'success');
            };
            if (cur) armConfirm(e.currentTarget, '再点覆盖原内容', applyTpl);
            else applyTpl();
        });
        on('cfg-custom-rule-clear', 'click', () => {
            this.setCustomCompanionRule({ text: '' });
            this.showToast('已清空自定义伴生规则');
        });

        // Dynamic Cortex Pool (zero idle API, piggyback on comments, uncapped count 1~50, dedicated API preset)
        on('cfg-dynamic-pool', 'change', (e) => {
            userState.enableDynamicPool = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-cortex-piggyback', 'change', (e) => {
            userState.cortexPiggybackOnComment = e.target.checked;
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-cortex-api-preset', 'change', (e) => {
            userState.cortexApiPresetName = e.target.value || '';
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-pool-interval', 'input', (e) => {
            userState.dynamicPoolInterval = Math.max(10, Math.min(60, parseInt(e.target.value, 10) || 20));
            const v = $id('cfg-pool-interval-val'); if (v) v.textContent = userState.dynamicPoolInterval;
            saveState();
        });
        on('cfg-pool-count', 'change', (e) => {
            userState.dynamicPoolCount = Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 4));
            e.target.value = userState.dynamicPoolCount;
            saveState();
            this.syncSettingsDrawerValues();
        });
        on('cfg-cortex-run', 'click', async () => {
            this.setCfgMsg('⏳ 正在重构大脑皮层碎碎念…');
            await assistantManager.generateDynamicPool({ force: true });
            this.setCfgMsg('大脑皮层同步完成。');
        });
        on('cfg-cortex-test-bubble', 'click', () => {
            assistantManager.triggerGentleCortexEvent({ forcePreview: true });
        });
        on('cfg-cortex-clear', 'click', (e) => {
            armConfirm(e.currentTarget, '再点清空', () => {
                assistantManager.clearDynamicPool();
                this.showToast('已清空大脑皮层缓存池', 'success');
            });
        });

        // API
        const readApi = () => ({
            apiType: $id('cfg-type')?.value === 'native' ? 'native' : 'openai',
            baseUrl: ($id('cfg-url')?.value || '').trim(),
            apiKey: ($id('cfg-key')?.value || '').trim(),
            model: ($id('cfg-model')?.value || '').trim(),
            temperature: Number.isFinite(parseFloat($id('cfg-temp')?.value)) ? parseFloat($id('cfg-temp')?.value) : 1.0,
            maxTokens: Math.max(256, Math.min(65536, parseInt($id('cfg-max-tokens')?.value, 10) || 63999)),
        });
        on('cfg-save', 'click', () => {
            userState.apiConfig = readApi();
            saveState();
            this.syncSettingsDrawerValues();
            this.setCfgMsg('配置已保存。');
        });
        on('cfg-test', 'click', async () => {
            this.setCfgMsg('⏳ 正在测试连接…');
            const res = await assistantManager.testConnection(readApi());
            this.setCfgMsg(res.ok ? `✅ 连接成功：${res.reply}` : `❌ ${res.error}`);
        });
        on('cfg-get-models', 'click', async () => {
            this.setCfgMsg('⏳ 正在拉取模型列表…');
            try {
                const models = await assistantManager.fetchModels(readApi());
                const sel = $id('cfg-model-select');
                if (sel) {
                    sel.innerHTML = `<option value="">⬇️ 选择模型 (${models.length})</option>` + models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
                    sel.style.display = 'block';
                    sel.onchange = () => { if (sel.value) $id('cfg-model').value = sel.value; };
                }
                this.setCfgMsg(models.length ? '✅ 已拉取模型列表' : '⚠️ 接口没有返回模型');
            } catch (err) {
                this.setCfgMsg(`❌ ${err.message}`);
            }
        });
        on('cfg-preset-select', 'change', (e) => {
            if (!e.target.value) return;
            assistantManager.loadApiPreset(e.target.value);
            const c = userState.apiConfig || {};
            if ($id('cfg-type')) $id('cfg-type').value = c.apiType === 'native' ? 'native' : 'openai';
            if ($id('cfg-url')) $id('cfg-url').value = c.baseUrl || '';
            if ($id('cfg-key')) $id('cfg-key').value = c.apiKey || '';
            if ($id('cfg-model')) $id('cfg-model').value = c.model || '';
            if ($id('cfg-temp')) $id('cfg-temp').value = c.temperature ?? 1.0;
            if ($id('cfg-max-tokens')) $id('cfg-max-tokens').value = c.maxTokens ?? 63999;
            this.syncSettingsDrawerValues();
            this.showBubble(`已加载 API 预设: ${e.target.value}`, 'var(--l-gold)');
        });
        on('cfg-preset-save', 'click', () => {
            const name = ($id('cfg-preset-name')?.value || '').trim();
            if (!name) { this.showBubble('请输入预设名称', '#ff0055'); return; }
            assistantManager.saveApiPreset(name, readApi());
            this.refreshStaticConfig();
            this.syncSettingsDrawerValues();
            this.showBubble(`预设 ${name} 已保存`, 'var(--l-gold)');
        });
        on('cfg-preset-delete', 'click', (e) => {
            const name = $id('cfg-preset-select')?.value;
            if (!name) return;
            armConfirm(e.currentTarget, '再点', () => { assistantManager.deleteApiPreset(name); this.refreshStaticConfig(); this.syncSettingsDrawerValues(); });
        });

        // Appearance
        on('cfg-pref-show-void-core', 'change', (e) => { this.setVoidCoreDockVisible(e.target.checked); });
        on('cfg-hide-avatar', 'change', (e) => { userState.hideAvatar = e.target.checked; this.updateAvatarStyle(); saveState(); this.syncSettingsDrawerValues(); });
        on('cfg-auto-send', 'change', (e) => { userState.autoSend = e.target.checked; saveState(); });
        on('cfg-feed-acu-ai', 'change', (e) => {
            userState.feedAcuSummaryToAi = e.target.checked;
            saveState();
            const c = $id('cfg-inner-feed-ai'); if (c) c.checked = userState.feedAcuSummaryToAi;
            this.syncSettingsDrawerValues();
        });
        const applyDashSkin = (nextSkin) => {
            if (!DASHBOARD_STYLES[nextSkin]) return;
            userState.dashboardStyle = nextSkin;
            saveState();
            const sel = $id('cfg-dash-style');
            if (sel) sel.value = nextSkin;
            $id('cfg-skin-swatch-grid')?.querySelectorAll('[data-skin-pick]').forEach(b => {
                b.classList.toggle('is-active', b.dataset.skinPick === nextSkin);
            });
            this.syncSettingsDrawerValues();
            OptionDock.mountOrUpdate();
            this.injectEmbeddedDashboard();
        };
        on('cfg-dash-style', 'change', (e) => applyDashSkin(e.target.value));
        $id('cfg-skin-swatch-grid')?.querySelectorAll('[data-skin-pick]').forEach(btn => {
            btn.addEventListener('click', () => applyDashSkin(btn.dataset.skinPick));
        });
        on('cfg-avatar-size', 'input', (e) => {
            userState.avatarSize = parseInt(e.target.value, 10) || 80;
            const v = $id('cfg-size-val'); if (v) v.textContent = userState.avatarSize;
            this.updateAvatarStyle(); saveState();
        });
        on('cfg-auto-lock', 'change', (e) => { userState.autoLockTimeout = parseInt(e.target.value, 10) || 0; saveState(); });
        on('cfg-lock-pwd-enable', 'change', (e) => { userState.lockPasswordEnabled = e.target.checked; saveState(); this.refreshLockDisplay(); });
        on('cfg-lock-pwd-set', 'click', () => {
            const pwd = ($id('cfg-lock-pwd-input')?.value || '').trim();
            userState.lockPassword = pwd;
            if (!pwd) userState.lockPasswordEnabled = false;
            saveState();
            const i = $id('cfg-lock-pwd-input'); if (i) i.value = '';
            const c = $id('cfg-lock-pwd-enable'); if (c) c.checked = userState.lockPasswordEnabled;
            this.refreshLockDisplay();
            this.showBubble(pwd ? '解锁密码已更新' : '密码保护已停用', 'var(--l-gold)');
        });
        on('cfg-reset-pos', 'click', () => {
            const w = $id(containerId);
            userState.posTop = 100; userState.posLeft = 100;
            if (w) { w.style.top = '100px'; w.style.left = '100px'; }
            this.updatePos(); saveState();
        });
        on('cfg-clear-mem', 'click', (e) => {
            armConfirm(e.currentTarget, '再点确认格式化', () => {
                const alsoBubbles = Boolean($id('cfg-clear-mem-bubbles')?.checked);
                userState.memoryArchive = [];
                userState.memorySummary = '';
                userState.favorability = 20;
                userState.sanity = 80;
                userState.gachaInventory = [];
                userState.dynamicPool = { lastGenerated: 0, items: [] };
                panelChatHistory.length = 0;
                saveChat();
                saveState();
                let removedBubbles = 0;
                if (alsoBubbles) {
                    removedBubbles = CommentRenderer.clearAllChatComments();
                }
                const t = $id('tool-output-area'); if (t) t.innerHTML = '';
                this.updateUI();
                this.renderMemoryUI();
                this.renderCortexSnapshot();
                this.showBubble(alsoBubbles
                    ? `当前角色记忆已格式化，并清空本局 ${removedBubbles} 条吐槽气泡。`
                    : '当前角色的记忆、数值与私聊已格式化。');
            });
        });
        on('cfg-check-update', 'click', () => UpdateManager.checkUpdate(false));
    },

    setToolboxStyleMode(mode) {
        if (!['auto', 'lilith_orig', 'narrative'].includes(mode)) return;
        userState.toolboxStyleMode = mode;
        saveState();
        document.querySelectorAll('#sw-toolbox-style-bar .sw-toolbox-pill[data-tb-style]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tbStyle === mode);
        });
        const cfgSel = $id('cfg-toolbox-style');
        if (cfgSel) cfgSel.value = mode;
        this.syncSettingsDrawerValues();
    },

    applyManualStats({ favorability = null, sanity = null, showFloat = false } = {}) {
        const prevF = Number(userState.favorability) || 20;
        const prevS = Number(userState.sanity) || 80;
        if (favorability !== null && Number.isFinite(favorability)) {
            userState.favorability = Math.max(0, Math.min(100, Math.round(favorability)));
        }
        if (sanity !== null && Number.isFinite(sanity)) {
            userState.sanity = Math.max(0, Math.min(100, Math.round(sanity)));
        }
        saveState();
        this.syncStatControls();
        if (showFloat) {
            const dF = userState.favorability - prevF;
            const dS = userState.sanity - prevS;
            if (dF || dS) this.showHeaderStatFloat(dF, dS);
        }
    },

    syncStatControls() {
        const f = Math.max(0, Math.min(100, Number(userState.favorability) ?? 20));
        const s = Math.max(0, Math.min(100, Number(userState.sanity) ?? 80));
        const fv = $id('favor-val'); if (fv) fv.textContent = `${f}%`;
        const sv = $id('sanity-val'); if (sv) sv.textContent = `${s}%`;
        const cfv = $id('sw-chat-fav-val'); if (cfv) cfv.textContent = String(f);
        const csv = $id('sw-chat-san-val'); if (csv) csv.textContent = String(s);
        const cfs = $id('sw-chat-fav-slider'); if (cfs) cfs.value = String(f);
        const css = $id('sw-chat-san-slider'); if (css) css.value = String(s);
        const sfv = $id('cfg-fav-val'); if (sfv) sfv.textContent = String(f);
        const ssv = $id('cfg-san-val'); if (ssv) ssv.textContent = String(s);
        const sfs = $id('cfg-fav-slider'); if (sfs) sfs.value = String(f);
        const sss = $id('cfg-san-slider'); if (sss) sss.value = String(s);
    },

    refreshStaticConfig() {
        const host = $id('sw-config-static');
        if (!host) return;
        host.innerHTML = this.buildStaticConfigHtml();
        this.bindStaticConfigEvents();
        this.renderCortexSnapshot();
    },

    formatBubbleDesignSummary() {
        const styleKey = userState.bubbleStyleMode || 'subtext';
        const styleLabel = (BUBBLE_STYLE_META[styleKey]?.label || '表里反差档').replace(/（.*?）/g, '');
        const curLayout = userState.bubbleLayout || 'layout_01';
        const preset = BUBBLE_LAYOUT_PRESETS.find(l => l.id === curLayout) || BUBBLE_LAYOUT_PRESETS[0];
        const avSize = normalizeBubbleAvatarSize(userState.bubbleAvatarSize, 36);
        const side = normalizeBubbleAvatarSide(userState.bubbleAvatarSide, 'auto');
        const sideShort = BUBBLE_AVATAR_SIDE_META[side]?.short || '默认方位';
        const avText = avSize === 0 ? '无头像' : `${avSize}px`;
        return `🎨 气泡样式与 20 套排版设计（${styleLabel} · #${preset.num} · ${avText} · ${sideShort}）`;
    },

    updateLayoutWorkshopLabels() {
        const curLayout = userState.bubbleLayout || 'layout_01';
        const preset = BUBBLE_LAYOUT_PRESETS.find(l => l.id === curLayout) || BUBBLE_LAYOUT_PRESETS[0];
        const side = normalizeBubbleAvatarSide(userState.bubbleAvatarSide, 'auto');
        const sideShort = BUBBLE_AVATAR_SIDE_META[side]?.short || '默认方位';
        const summaryText = this.formatBubbleDesignSummary();

        const quickBtn = $id('sw-quick-open-layouts');
        if (quickBtn) quickBtn.textContent = `🎨 #${preset.num}`;
        const titleEl = $id('cfg-layout-workshop-title');
        if (titleEl) titleEl.textContent = `🎨 预览与点选全部 20 套气泡排版（当前：#${preset.num} · ${sideShort}）`;
        const designSum1 = $id('cfg-bubble-design-summary');
        if (designSum1) designSum1.textContent = summaryText;
        const designSum2 = $id('sw-st-bubble-design-summary');
        if (designSum2) designSum2.textContent = summaryText;
        document.querySelectorAll('#sw-config-static .sw-av-side-btn[data-av-side]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.avSide === side);
        });
    },

    openLayoutWorkshop() {
        if (userState.isInnerWorld) this.toggleWorld();
        const p = $id(panelId);
        if (p && !p.classList.contains('active')) {
            this.openModal();
        }
        if (p) {
            p.querySelectorAll('.lilith-tab').forEach(t => t.classList.toggle('active', t.dataset.target === 'config'));
            p.querySelectorAll('.lilith-content-area > .lilith-page').forEach(pg => pg.classList.toggle('active', pg.id === 'page-config'));
        }
        const outerDesign = $id('cfg-bubble-design-details');
        if (outerDesign) outerDesign.open = true;
        const details = $id('cfg-layout-gallery-details');
        if (details) {
            details.open = true;
            this.renderBubbleLayoutGallery();
            setTimeout(() => {
                details.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 60);
        }
    },

    setBubbleLayout(layoutId) {
        if (!BUBBLE_LAYOUT_PRESETS.some(l => l.id === layoutId)) return;
        userState.bubbleLayout = layoutId;
        saveState();
        const cfgSel = $id('cfg-bubble-layout');
        if (cfgSel) cfgSel.value = layoutId;
        this.updateLayoutWorkshopLabels();
        this.syncSettingsDrawerValues();
        CommentRenderer.renderAllFloors();
        const gal = $id('cfg-layout-gallery');
        if (gal && gal.childElementCount > 0) {
            gal.querySelectorAll('.sw-layout-gallery-item').forEach(el => {
                const isSel = el.dataset.layoutId === layoutId;
                el.classList.toggle('is-selected', isSel);
                const tag = el.querySelector('.sw-layout-gallery-tag');
                const pMeta = BUBBLE_LAYOUT_PRESETS.find(l => l.id === el.dataset.layoutId);
                if (tag && pMeta) tag.textContent = isSel ? '当前使用' : pMeta.tag;
            });
        }
    },

    setBubbleAvatarSide(side) {
        const norm = normalizeBubbleAvatarSide(side, 'auto');
        userState.bubbleAvatarSide = norm;
        saveState();
        this.updateLayoutWorkshopLabels();
        this.syncSettingsDrawerValues();
        CommentRenderer.renderAllFloors();
        const details = $id('cfg-layout-gallery-details');
        if (details && details.open) {
            this.renderBubbleLayoutGallery();
        }
    },

    setBubbleAvatarSize(rawSize) {
        const clamped = normalizeBubbleAvatarSize(rawSize, 36);
        userState.bubbleAvatarSize = clamped;
        const label = clamped === 0 ? '隐藏 (0px)' : `${clamped}px`;
        const v1 = $id('cfg-bubble-av-size-val'); if (v1) v1.textContent = label;
        const inp1 = $id('cfg-bubble-av-size'); if (inp1) inp1.value = String(clamped);
        saveState();
        this.syncSettingsDrawerValues();
        CommentRenderer.renderAllFloors();
        const details = $id('cfg-layout-gallery-details');
        if (details && details.open) {
            this.renderBubbleLayoutGallery();
        }
    },

    renderBubbleLayoutGallery() {
        const host = $id('cfg-layout-gallery');
        if (!host) return;
        host.innerHTML = '';
        const activePersona = getActivePersona();
        const curLayout = userState.bubbleLayout || 'layout_01';
        const avSize = normalizeBubbleAvatarSize(userState.bubbleAvatarSize, 36);
        const avSide = normalizeBubbleAvatarSide(userState.bubbleAvatarSide, 'auto');
        const sampleComment = {
            id: 'preview_sample',
            personaId: activePersona?.id || 'sigea_ivere',
            personaName: activePersona?.name || '艾薇尔',
            avatar: getPersonaAvatarUrl(activePersona, 'mockery'),
            color: activePersona?.color || '#e11d48',
            emotion: 'mockery',
            modeBadge: activePersona?.source === 'lilith' ? '第四面墙' : '私密窥屏',
            inner: '表面装得镇定，耳根早就红透了。',
            action: '指尖轻敲杯沿，眼尾微微上挑',
            speech: '嘴上说得冠冕堂皇，眼神倒是比动作诚实得多。',
            replies: [],
        };

        for (const preset of BUBBLE_LAYOUT_PRESETS) {
            const item = document.createElement('div');
            item.className = `sw-layout-gallery-item${preset.id === curLayout ? ' is-selected' : ''}`;
            item.dataset.layoutId = preset.id;
            item.innerHTML = `
                <div class="sw-layout-gallery-head">
                    <span>${esc(preset.name)}</span>
                    <span class="sw-layout-gallery-tag">${preset.id === curLayout ? '当前使用' : esc(preset.tag)}</span>
                </div>
                <div class="sw-layout-gallery-preview"></div>
            `;
            const previewWrap = item.querySelector('.sw-layout-gallery-preview');
            const previewCard = buildCommentCardElement(sampleComment, 0, {}, {
                layoutId: preset.id,
                avatarSize: avSize,
                avatarSide: avSide,
                avatarAutoScale: false,
                bubbleStyleMode: 'subtext',
                personaOverride: activePersona,
                previewOnly: true,
                hideActions: true,
            });
            previewWrap?.appendChild(previewCard);
            item.addEventListener('click', () => {
                this.setBubbleLayout(preset.id);
                this.showBubble(`已切换气泡排版：${preset.name}`, 'var(--l-cyan)');
            });
            host.appendChild(item);
        }
    },

    renderCortexSnapshot() {
        const el = $id('cfg-cortex-snapshot');
        if (!el) return;
        const pool = userState.dynamicPool;
        const items = Array.isArray(pool?.items) ? pool.items : [];
        if (items.length === 0) {
            el.textContent = '（尚未生成皮层构思条目）';
            return;
        }
        const tsStr = pool.lastGenerated ? new Date(pool.lastGenerated).toLocaleString() : '-';
        el.textContent = `上次更新：${tsStr}\n` + items.map((it, idx) => `${idx + 1}. [${it.type}/${it.emotion}] ${it.text}`).join('\n');
    },

    refreshLockDisplay() {
        const d = $id('cfg-lock-pwd-display');
        if (!d) return;
        d.innerHTML = userState.lockPasswordEnabled
            ? (userState.lockPassword ? '密码已设置' : '<span style="color:#ff0055">密码未设置，启用将无效</span>')
            : '锁定后点击任意处即可恢复';
    },

    setCfgMsg(text) {
        const el = $id('cfg-msg');
        if (el) el.textContent = text;
    },

    async renderContextPreview() {
        const box = $id('cfg-preview-box');
        if (!box) return;
        box.textContent = '正在读取…';
        const persona = getActivePersona();
        const resolved = await resolvePersonaProfile(persona);
        const up = getUserPersona();
        const theater = getEffectiveTheaterContext(persona?.id);
        const msgs = getPurifiedChatContext(Math.max(2, Math.min(20, parseInt(userState.contextMessageLimit, 10) || 8)), userState);
        const anchors = extractSceneAnchors(msgs);
        box.textContent = [
            `【设定源】${persona.name} · ${resolved.source}${resolved.bookName ? ` · ${resolved.bookName}` : ''}${resolved.entryCount ? `（${resolved.entryCount} 条）` : ''}`,
            (resolved.text || '（无设定文本）').slice(0, 1000),
            '',
            `【剧场态势】A: ${theater.worldState || '未设置'} | B: ${theater.perspectiveFilter || '未设置'}`,
            `【主控人设 (${userState.syncUserPersona !== false ? '同步开' : '同步关'})】${up.name}${anchors ? ` · 场景：${anchors}` : ''}`,
            (up.description || '（未检测到玩家人设）').slice(0, 400),
            '',
            `【净水剧情 ${msgs.length} 楼】`,
            msgs.map((m, i) => `[${i + 1} · ${m.name}] ${m.message}`).join('\n\n').slice(0, 2800) || '（无）',
        ].join('\n');
    },

    // ------------------------------------------------------------------ tools & gacha
    async runToolUI(name, customInput = '') {
        const out = $id('tool-output-area');
        if (!out) return;
        out.innerHTML = `<div class="scan-line-s"></div><div style="color:var(--l-cyan);">⚡ 正在运行 [${esc(name)}]...</div>`;
        try {
            const res = await assistantManager.runTool(name, customInput);
            if (!res || res.type === 'cancelled') { out.innerHTML = ''; return; }
            const persona = getActivePersona();
            if (res.type === 'note') {
                out.innerHTML = `<div style="color:#0f0;">✅ 指令已填入输入框</div><div style="font-size:10px; color:#888; border-left:2px solid #0f0; padding-left:5px; margin-top:5px; white-space:pre-wrap;">${esc(res.text)}</div>`;
                const box = $id('tool-hack-inline'); if (box) box.style.display = 'none';
                return;
            }
            if (res.type === 'options') {
                out.innerHTML = `<div class="tool-result-header">💠 ${esc(name)}结果</div><div id="branch-container" class="${personaClassFor(persona)}" style="${personaAccentStyle(persona)}"></div>`;
                const container = $id('branch-container');
                res.items.forEach(it => {
                    let color = 'border-color:#444;';
                    if (/上策|稳健|高情商|魅惑/.test(it.tag)) color = 'border-color:#00f3ff; background:rgba(0,243,255,0.08);';
                    else if (/作死|越界|R18|直球|发情|恶魔福利/.test(it.tag)) color = 'border-color:#ff0055; background:rgba(255,0,85,0.1);';
                    else if (/中策|正常/.test(it.tag)) color = 'border-color:#34d399; background:rgba(52,211,153,0.08);';
                    else if (/下策|恶趣味|癖好|屑|变态/.test(it.tag)) color = 'border-color:#bd00ff; background:rgba(189,0,255,0.1);';

                    const card = document.createElement('div');
                    card.className = 'branch-card';
                    card.style.cssText = `margin-bottom:8px; padding:10px; border:1px solid; border-left-width:4px; cursor:pointer; transition:0.2s; ${color}`;
                    card.innerHTML = `<div style="font-size:10px; font-weight:bold; color:#aaa; margin-bottom:4px;">[${esc(it.tag)}${it.cost ? ` (${it.cost > 0 ? '+' : ''}${it.cost}FP)` : ''}]</div><div style="font-size:12px; color:#ddd; line-height:1.45;">${formatRichText(it.content)}</div>`;
                    card.onclick = () => {
                        card.style.opacity = '0.5';
                        if (it.cost) this.updateFP(Math.max(0, (userState.fatePoints || 0) + it.cost));
                        const isAutoSend = Boolean(userState.autoSend);
                        let finalPayload = it.content;
                        if (res.toolName === '替我回复' && userState.syncFatePointsVar === true && !isAutoSend) {
                            finalPayload = `${it.content} | /setvar key=fate_points value=${userState.fatePoints}`;
                        }
                        assistantManager.sendToSillyTavern(finalPayload, isAutoSend);
                        this.showBubble(isAutoSend ? `已发送：[${it.tag}]` : `已填入：[${it.tag}]`);
                    };
                    container.appendChild(card);
                });
                return;
            }
            out.innerHTML = `<div class="tool-result-header">🔰 ${esc(persona.name)}的分析报告</div><div class="tool-result-body">${formatRichText(res.text || '无数据')}</div>`;
        } catch (err) {
            out.innerHTML = `<div style="color:#ff0055;">⚠️ ${esc(err.message)}</div>`;
        }
    },

    async runGacha(count) {
        const stage = $id('gacha-visual-area');
        const detail = $id('gacha-item-detail');
        if (detail) detail.style.display = 'none';
        if (!stage) return;

        const loadingLine = assistantManager.getRandomLoadingLine();
        stage.innerHTML = `
            <div class="summon-circle"></div>
            <div style="position:absolute; bottom:10px; width:100%; text-align:center; color:var(--l-cyan); font-size:10px;">✦ ${esc(loadingLine)}</div>
            <div id="gacha-flash" class="summon-flash"></div>
        `;
        try {
            const minCharge = new Promise(r => setTimeout(r, 1200));
            const [items] = await Promise.all([assistantManager.gachaSystem.doPull(count), minCharge]);
            this.updateFP(userState.fatePoints);

            const flash = $id('gacha-flash');
            if (flash) flash.classList.add('flash-anim');

            await new Promise(r => setTimeout(r, 380));
            stage.innerHTML = '';
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'gacha-close-btn';
            closeBtn.textContent = '✕';
            closeBtn.onclick = () => {
                stage.innerHTML = '<div style="color:#444; margin-top:50px;">[ 准备好抽取命运红线了吗？ ]</div>';
            };
            stage.appendChild(closeBtn);

            items.forEach((res, i) => {
                setTimeout(() => {
                    const card = document.createElement('div');
                    card.className = `gacha-card ${res.tier}`;
                    card.style.animation = 'card-entry 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards';
                    const color = res.info?.color || '#fff';
                    card.innerHTML = `<div style="color:${color}; font-weight:bold; font-size:9px; margin-bottom:2px;">${esc(res.info?.name || '???')}</div><div style="font-size:11px; line-height:1.2; overflow:hidden; font-weight:bold; height:26px;">${esc(res.name)}</div><div class="tier-bar" style="background:${color}"></div>`;
                    card.onclick = () => {
                        if (!detail) return;
                        detail.style.display = 'block';
                        detail.innerHTML = `<div style="color:${color}; font-weight:bold;">【${esc(res.name)}】 ${esc(res.info?.name || '')}</div><div style="font-size:11px; color:#ccc; margin-top:4px;">${formatRichText(res.desc)}</div>`;
                    };
                    stage.appendChild(card);
                }, i * 140);
            });
            this.renderInventory();
        } catch (err) {
            stage.innerHTML = `<div style="color:var(--l-main); margin-top:50px; text-align:center;">🚫 ${esc(err.message)}</div>`;
        }
    },

    renderInventory() {
        const list = $id('gacha-inv-list');
        const fp = $id('gacha-fp-val');
        if (fp) fp.textContent = userState.fatePoints;
        if (!list) return;
        list.innerHTML = '';
        [...(userState.gachaInventory || [])].reverse().forEach(item => {
            const row = document.createElement('div');
            row.className = 'inv-item';
            row.title = item.desc;
            row.innerHTML = `<span style="color:${item.info?.color || '#888'}; flex-shrink:0;">[${esc(item.info?.name || '未知')}]</span><span style="margin-left:5px; color:#ddd;">${esc(item.name)}</span>`;
            list.appendChild(row);
        });
    },

    updateFP(newVal) {
        userState.fatePoints = newVal;
        saveState();
        const el = $id('gacha-fp-val');
        if (el) {
            el.textContent = userState.fatePoints;
            el.style.color = '#00ff00';
            setTimeout(() => { el.style.color = 'var(--l-gold)'; }, 800);
        }
        const inp = $id('manual-fp-input');
        if (inp) inp.value = userState.fatePoints;
    },

    // ------------------------------------------------------------------ visuals (NO sanity ring, NO breathing acceleration)
    setAvatar(emotion = null) {
        const av = $id(avatarId);
        if (!av) return;
        if (emotion) userState.currentFace = emotion;
        const url = getPersonaAvatarUrl(getActivePersona(), userState.currentFace || 'normal');
        av.style.backgroundImage = `url('${url}'), url('${resolveAssetUrl(FALLBACK_AVATAR)}')`;
        this.updateAvatarStyle();
    },

    updateOrbEmotion(emotion = 'normal') {
        this.setAvatar(emotion);
    },

    updateAvatarStyle() {
        const av = $id(avatarId);
        const wrapper = $id(containerId);
        if (!av) return;
        av.style.display = userState.hideAvatar !== false ? 'none' : 'block';
        av.style.width = `${userState.avatarSize}px`;
        av.style.height = `${userState.avatarSize}px`;
        wrapper?.style.setProperty('--l-avatar-size', `${userState.avatarSize}px`);
    },

    setLoadingState(isLoading) {
        $id(avatarId)?.classList.toggle('loading', Boolean(isLoading));
        $id('sigea-world-topbar-btn')?.classList.toggle('sw-busy', Boolean(isLoading));
    },

    showHeaderStatFloat(deltaF = 0, deltaS = 0, customText = '') {
        if (!deltaF && !deltaS && !customText) return;
        const box = $id('sw-stat-box');
        if (!box) return;
        const parts = [];
        if (deltaF) parts.push(`<span style="color:#ff4d88">好感 ${deltaF > 0 ? '+' : ''}${deltaF}</span>`);
        if (deltaS) parts.push(`<span style="color:#00e5ff">理智 ${deltaS > 0 ? '+' : ''}${deltaS}</span>`);
        if (customText) parts.push(`<span style="color:#ffd700">${esc(customText)}</span>`);
        const badge = document.createElement('div');
        badge.className = 'sw-stat-float';
        badge.innerHTML = parts.join(' ');
        box.appendChild(badge);
        setTimeout(() => badge.remove(), 1450);
    },

    updateTheme() {
        const wrapper = $id(containerId);
        if (!wrapper) return;
        const persona = getActivePersona();
        wrapper.classList.remove('theme-toxic', 'theme-wife', 'theme-brat', 'theme-imouto', 'theme-meme', 'theme-sigea');
        if (persona.source === 'lilith') {
            wrapper.classList.add(`theme-${persona.lilithKey || persona.id}`);
            wrapper.style.removeProperty('--l-main');
            wrapper.style.removeProperty('--l-ui-border');
        } else {
            wrapper.classList.add('theme-sigea');
            wrapper.style.setProperty('--l-main', persona.color || '#d4a853');
            wrapper.style.setProperty('--l-ui-border', persona.color || '#d4a853');
        }
        const input = $id('lilith-chat-input');
        if (input) input.placeholder = `和${persona.name}说话...`;
    },

    updateUI() {
        const persona = getActivePersona();
        const statsOn = isStatModeEnabledFor(persona);
        const box = $id('sw-stat-box');
        if (box) box.style.display = statsOn ? '' : 'none';
        const chatTuner = $id('sw-stat-tuner-bar');
        if (chatTuner && !statsOn) chatTuner.style.display = 'none';
        const cfgTuner = $id('cfg-stat-tuner-wrap');
        if (cfgTuner) cfgTuner.style.display = statsOn ? 'block' : 'none';
        this.syncStatControls();
        const un = $id('sw-user-name'); if (un) un.textContent = getSTContext()?.name1 || '用户';
        this.setAvatar();
        this.updateTheme();
        this.updateTitle();
        this.renderFavoritesDock();
        this.renderSeatBar();
        this.restoreChatHistory();
        if (userState.isInnerWorld) {
            const iw = $id('lilith-inner-world');
            if (iw) InnerWorldManager.render(iw, this.showBubble.bind(this), this.showStatusChange.bind(this));
        }
    },

    refreshHeaderStats() {
        this.updateUI();
    },

    refreshHeaderIdentity() {
        this.updateUI();
    },

    updateTitle() {
        const sub = $id('sw-title-sub');
        if (!sub) return;
        const persona = getActivePersona();
        const st = this.currentWorldbookStatus;
        let tag = '';
        if (st?.source === 'worldbook') tag = '已直读世界书';
        else if (st?.source === 'card') tag = '人物卡直读';
        else if (st?.source === 'main_persona') tag = '主控人设直读';
        else if (st?.source === 'lilith') tag = '原版莉莉丝';
        else if (st?.source === 'custom') tag = '自建人设';
        else if (st) tag = '内置简档';
        sub.textContent = `${persona.emoji || ''} ${persona.name}${tag ? ` · ${tag}` : ''}`;
    },

    toggleWorld() {
        if (this._isToggling) return;
        this._isToggling = true;
        const toggle = $id('lilith-world-toggle');
        const tabs = document.querySelector(`#${panelId} .lilith-tabs`);
        const content = document.querySelector(`#${panelId} .lilith-content-area`);
        const iw = $id('lilith-inner-world');
        const panel = $id(panelId);
        userState.isInnerWorld = !userState.isInnerWorld;
        saveState();
        panel?.classList.add('world-sink-effect', 'world-transitioning');
        if (toggle) toggle.textContent = userState.isInnerWorld ? '🌟' : '👁️';
        setTimeout(() => {
            if (userState.isInnerWorld) {
                if (tabs) tabs.style.display = 'none';
                if (content) content.style.display = 'none';
                if (iw) {
                    iw.style.display = 'flex';
                    iw.classList.add('inner-world-sink');
                    InnerWorldManager.render(iw, this.showBubble.bind(this), this.showStatusChange.bind(this));
                }
            } else {
                if (tabs) tabs.style.display = 'flex';
                if (content) content.style.display = 'flex';
                if (iw) iw.style.display = 'none';
            }
            setTimeout(() => {
                panel?.classList.remove('world-sink-effect', 'world-transitioning');
                this._isToggling = false;
            }, 600);
        }, 300);
    },

    dismissActiveBubble() {
        if (typeof this._activeBubbleCleanup === 'function') {
            const fn = this._activeBubbleCleanup;
            this._activeBubbleCleanup = null;
            fn();
        }
        if (typeof document !== 'undefined') {
            $id(bubbleId)?.remove();
        }
    },

    /**
     * Floating manga speech bubble (#lilith-bubble-cn) — v4.1.0:
     * - No top-right `×` close button.
     * - Configurable dismiss controls: `bubbleDismissOnClickSelf` (default true),
     *   `bubbleDismissOnClickOutside` (default false, deferred listener + strict teardown),
     *   and `bubbleAutoDismissSeconds` (0..120s, default 8s, 0 = stay forever).
     */
    showBubble(msg, color = null, className = '') {
        if (typeof document === 'undefined' || !msg) return;
        const textStr = String(msg).trim();
        if (!textStr) return;

        this.dismissActiveBubble();

        const persona = getActivePersona();
        const accent = color || persona?.color || '#ff0055';
        const avatarUrl = getPersonaAvatarUrl(persona, userState.currentFace || 'normal');
        const formattedMsg = formatInlineRichText(textStr.slice(0, 500));

        const panel = $id(panelId);
        const avatar = $id(avatarId);
        const container = $id(containerId);
        const topbarBtn = $id('sigea-world-topbar-btn');

        const panelOpen = Boolean(panel && panel.classList.contains('active') && panel.style.display !== 'none');
        const orbVisible = Boolean(avatar && avatar.style.display !== 'none' && userState.hideAvatar === false);

        const b = document.createElement('div');
        b.id = bubbleId;
        b.setAttribute('translate', 'no');
        b.style.borderColor = accent;
        b.style.setProperty('--l-ui-border', accent);
        b.style.setProperty('--l-main', accent);

        const speakerHtml = `<span class="sw-bubble-speaker" style="color:${esc(accent)}">[${esc(persona?.name || 'Sigea')}]</span>`;

        if (panelOpen) {
            // State A: panel open — anchor as floating overlay aligned to panel header/top without clipping
            b.className = `lilith-interact-bubble notranslate sw-anchor-panel ${personaClassFor(persona)} ${className}`.trim();
            b.innerHTML = `<div class="sw-bubble-inner">
                <img class="sw-bubble-mini-av" src="${esc(avatarUrl)}" alt="" />
                <div class="sw-bubble-text-wrap">${speakerHtml}${formattedMsg}</div>
            </div>`;
            b.dataset.anchorState = 'panel';
            document.body.appendChild(b);
            this.repositionActiveBubble();
        } else if (orbVisible && container) {
            // State B: original Lilith 4-way dynamic collision avoidance around floating orb inside #lilith-wrapper-cn
            const rect = avatar.getBoundingClientRect();
            const winW = window.innerWidth;
            const winH = window.innerHeight;
            const bubbleW = 220;
            const bubbleH = 120;
            let pos = 'pos-top';
            if (rect.top < bubbleH) {
                if (winH - rect.bottom > bubbleH) pos = 'pos-bottom';
                else if (rect.left > bubbleW) pos = 'pos-left';
                else if (winW - rect.right > bubbleW) pos = 'pos-right';
                else pos = 'pos-top';
            } else {
                if (rect.left < bubbleW / 2) pos = 'pos-right';
                else if (winW - rect.right < bubbleW / 2) pos = 'pos-left';
            }
            b.className = `lilith-interact-bubble notranslate ${pos} ${personaClassFor(persona)} ${className}`.trim();
            b.innerHTML = `<div class="sw-bubble-text-wrap">${speakerHtml}${formattedMsg}</div>`;
            b.dataset.anchorState = 'orb';
            container.appendChild(b);
        } else {
            // State C: orb hidden & panel closed (Luker mobile default) — anchor below compass topbar button
            b.className = `lilith-interact-bubble notranslate sw-anchor-topbar pos-bottom ${personaClassFor(persona)} ${className}`.trim();
            b.innerHTML = `<div class="sw-bubble-inner">
                <img class="sw-bubble-mini-av" src="${esc(avatarUrl)}" alt="" />
                <div class="sw-bubble-text-wrap">${speakerHtml}${formattedMsg}</div>
            </div>`;
            b.dataset.anchorState = 'topbar';
            document.body.appendChild(b);

            const winW = window.innerWidth || 394;
            const bRect = b.getBoundingClientRect();
            const bW = Math.max(190, Math.min(310, bRect.width || 240));
            if (topbarBtn) {
                const tRect = topbarBtn.getBoundingClientRect();
                const centerX = tRect.left + tRect.width / 2;
                const left = Math.max(10, Math.min(winW - bW - 10, centerX - bW / 2));
                const tailX = Math.max(18, Math.min(bW - 18, centerX - left));
                b.style.top = `${Math.round(tRect.bottom + 12)}px`;
                b.style.left = `${Math.round(left)}px`;
                b.style.setProperty('--sw-tail-x', `${Math.round(tailX)}px`);
            } else {
                b.style.top = '52px';
                b.style.right = '12px';
                b.style.setProperty('--sw-tail-x', '82%');
            }
        }

        const allowSelfClick = userState.bubbleDismissOnClickSelf !== false;
        const allowOutsideClick = userState.bubbleDismissOnClickOutside === true;
        const rawSec = userState.bubbleAutoDismissSeconds;
        const autoSec = Number.isFinite(Number(rawSec)) ? Math.max(0, Math.min(120, Math.round(Number(rawSec)))) : 8;

        let autoTimer = null;
        let outsideArmTimer = null;
        let outsideHandler = null;
        let disposed = false;

        const cleanup = () => {
            if (disposed) return;
            disposed = true;
            if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
            if (outsideArmTimer) { clearTimeout(outsideArmTimer); outsideArmTimer = null; }
            if (outsideHandler && typeof document !== 'undefined') {
                document.removeEventListener('pointerdown', outsideHandler, true);
                document.removeEventListener('click', outsideHandler, true);
                outsideHandler = null;
            }
            if (b.parentNode) b.remove();
            if (this._activeBubbleCleanup === cleanup) {
                this._activeBubbleCleanup = null;
            }
        };
        this._activeBubbleCleanup = cleanup;

        b.style.cursor = allowSelfClick ? 'pointer' : 'default';
        const onSelfTap = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            if (allowSelfClick) cleanup();
        };
        b.addEventListener('click', onSelfTap);
        b.addEventListener('touchend', onSelfTap, { passive: false });
        b.addEventListener('mousedown', (e) => e.stopPropagation());
        b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });

        if (allowOutsideClick) {
            outsideHandler = (ev) => {
                if (b.contains(ev.target)) return;
                cleanup();
            };
            outsideArmTimer = setTimeout(() => {
                outsideArmTimer = null;
                if (disposed || typeof document === 'undefined') return;
                document.addEventListener('pointerdown', outsideHandler, true);
                document.addEventListener('click', outsideHandler, true);
            }, 0);
        }

        if (autoSec > 0) {
            autoTimer = setTimeout(() => {
                autoTimer = null;
                cleanup();
            }, autoSec * 1000);
        }
    },

    repositionActiveBubble() {
        const b = $id(bubbleId);
        if (!b || b.dataset.anchorState !== 'panel') return;
        const panel = $id(panelId);
        if (!panel || !panel.classList.contains('active')) return;
        const pRect = panel.getBoundingClientRect();
        const bRect = b.getBoundingClientRect();
        const winW = window.innerWidth || 394;
        const bW = Math.max(190, Math.min(310, bRect.width || 250));
        const bH = bRect.height || 64;
        const centerX = pRect.left + pRect.width / 2;
        const left = Math.max(10, Math.min(winW - bW - 10, centerX - bW / 2));
        const tailX = Math.max(20, Math.min(bW - 20, centerX - left));

        b.style.left = `${Math.round(left)}px`;
        b.style.setProperty('--sw-tail-x', `${Math.round(tailX)}px`);

        if (pRect.top >= bH + 18) {
            b.classList.remove('pos-bottom');
            b.classList.add('pos-top');
            b.style.top = `${Math.round(pRect.top - bH - 12)}px`;
        } else {
            b.classList.remove('pos-top');
            b.classList.add('pos-bottom');
            b.style.top = `${Math.round(pRect.top + 52)}px`;
        }
    },

    showStatusChange(msg, color = '#ff0055') {
        const avatar = $id(avatarId);
        if (!avatar || avatar.style.display === 'none') return;
        const t = document.createElement('div');
        t.className = 'status-toast';
        t.style.color = color;
        t.textContent = msg;
        avatar.appendChild(t);
        setTimeout(() => t.remove(), 1500);
    },

    showToast(message, tone = 'info') {
        const p = $id(panelId);
        if (p && p.classList.contains('active')) {
            const msgEl = $id('cfg-msg');
            if (msgEl) msgEl.textContent = message;
        }
        if (typeof globalThis.toastr !== 'undefined') {
            const fn = globalThis.toastr[tone] || globalThis.toastr.info;
            fn.call(globalThis.toastr, message, 'Sigea world');
        }
    },

    // ------------------------------------------------------------------ chat history (rich text, zero TTS)
    parseLilithMsg(text) {
        if (!text) return { inner: '', status: '', action: '', speech: '' };
        let inner = ''; let status = ''; let action = ''; let speech = String(text);
        const innerMatch = speech.match(/[（(]\s*(?:💭|Inner|内心|潜意识)[^)）]*[)）]|^\s*[（(][^)）\n]{2,120}[)）]/i);
        if (innerMatch) {
            inner = innerMatch[0].replace(/^[\s（(]+|[)）]$/g, '').replace(/^(?:💭|Inner|内心|潜意识)\s*[:：]?\s*/i, '').trim();
            speech = speech.replace(innerMatch[0], '');
        }
        const statusMatch = speech.match(/[\[【]\s*(?:🩸\s*)?(?:Status|状态)\s*[:：][^\]】]*[\]】]/i);
        if (statusMatch) {
            status = statusMatch[0].replace(/^[\[【]\s*(?:🩸\s*)?(?:Status|状态)\s*[:：]\s*|[\]】]$/gi, '').trim();
            speech = speech.replace(statusMatch[0], '');
        }
        const actions = speech.match(/(?:^|\n)\s*\*[^*\n]{2,110}\*\s*(?:\n|$)/g);
        if (actions) {
            action = actions.map(a => a.replace(/\*/g, '').trim()).filter(Boolean).join(' ');
            speech = speech.replace(/(?:^|\n)\s*\*[^*\n]{2,110}\*\s*(?:\n|$)/g, '\n');
        }
        speech = speech
            .replace(/[\[【]\s*(?:E|Emotion|F|S|P|Anchor|锚点)\s*[:：][^\]】]*[\]】]/gi, '')
            .replace(/[\[【]\s*(?:Anchor|锚点)\s*[\]】][\s\S]*$/i, '')
            .trim();
        const uName = getSTContext()?.name1 || '你';
        const cName = getActivePersona()?.name || '';
        inner = substituteMacros(inner, uName, cName);
        status = substituteMacros(status, uName, cName);
        action = substituteMacros(action, uName, cName);
        speech = substituteMacros(speech, uName, cName);
        if (!speech && !inner && !action) speech = substituteMacros(String(text).trim(), uName, cName);
        return { inner, status, action, speech };
    },

    addChatMsg(role, text, save = false, meta = {}) {
        const div = $id('lilith-chat-history');
        if (!div) return;
        const persona = meta.personaId ? (getAllPersonas().find(p => p.id === meta.personaId) || getActivePersona()) : getActivePersona();
        const node = document.createElement('div');
        if (role === 'lilith') {
            node.className = `msg lilith ${personaClassFor(persona)}`;
            node.setAttribute('style', personaAccentStyle(persona));
            const { inner, status, action, speech } = this.parseLilithMsg(text);
            const avatarUrl = getPersonaAvatarUrl(persona, meta.emotion || userState.currentFace || 'normal');
            let html = `<div class="lilith-avatar-wrapper"><img class="lilith-chat-avatar" src="${esc(avatarUrl)}" alt=""></div><div class="lilith-chat-content">`;
            if (inner || status || action) {
                node.className += ' complex-msg';
                if (status) html += `<div class="l-status-bar">🩸 ${esc(status)}</div>`;
                if (inner) html += `<div class="l-inner-thought"><span class="l-inner-prefix">💭：</span>${formatInlineRichText(inner.replace(/^(?:\s*💭\s*)+/, '').replace(/^[:：]\s*/, ''))}</div>`;
                if (action) html += `<div class="l-action-text">${formatInlineRichText(action.replace(/^[\s*＊\u2060]+|[\s*＊\u2060]+$/g, ''))}</div>`;
                if (speech) html += `<div class="l-speech-text" style="position:relative;">${formatInlineRichText(speech)}</div>`;
            } else {
                html += `<div style="position:relative;">${formatInlineRichText(speech)}</div>`;
            }
            html += '</div>';
            node.innerHTML = html;
            const img = node.querySelector('img.lilith-chat-avatar');
            img?.addEventListener('error', () => { const fb = resolveAssetUrl(FALLBACK_AVATAR); if (img.src !== fb) img.src = fb; });
        } else {
            node.className = `msg user ${personaClassFor(persona)} user-msg-no-avatar`;
            node.innerHTML = `<div class="lilith-chat-content"><div class="l-speech-text">${formatRichText(text)}</div></div>`;
        }
        div.appendChild(node);
        div.scrollTop = div.scrollHeight;
        if (save) {
            panelChatHistory.push({ role: role === 'lilith' ? 'assistant' : 'user', content: text, ts: Date.now() });
            saveChat();
        }
    },

    restoreChatHistory() {
        const div = $id('lilith-chat-history');
        if (!div) return;
        div.innerHTML = '';
        let last = '';
        for (const m of panelChatHistory) {
            const content = String(m.content || m.text || '').trim();
            if (!content || content === last) continue;
            this.addChatMsg(m.role === 'user' ? 'user' : 'lilith', content, false, { emotion: m.emotion, personaId: m.personaId });
            last = content;
        }
        div.scrollTop = div.scrollHeight;
    },

    renderChatMessages() {
        this.restoreChatHistory();
    },

    renderMemoryUI() {
        const c = $id('memory-container');
        if (!c) return;
        c.innerHTML = '';
        const arch = Array.isArray(userState.memoryArchive) ? userState.memoryArchive : [];
        if (arch.length === 0) {
            c.innerHTML = '<div style="text-align:center; margin-top:50px; color:#444;">[ 还没有产生值得铭记的回忆 ]</div>';
            return;
        }
        [...arch].reverse().forEach((mem, idx) => {
            const realIdx = arch.length - 1 - idx;
            const card = document.createElement('div');
            card.style.cssText = 'background:rgba(255,255,255,0.05); padding:10px; border-left:3px solid #bd00ff; font-size:11px; color:#ccc; line-height:1.4;';
            card.innerHTML = `<div style="color:#bd00ff; font-weight:bold; margin-bottom:4px; display:flex; justify-content:space-between;"><span>🔑 记忆碎片 #${realIdx + 1}</span><span class="sw-mem-del" style="cursor:pointer; color:#ff5577;">✕</span></div><div style="white-space:pre-wrap;">${esc(mem)}</div>`;
            card.querySelector('.sw-mem-del')?.addEventListener('click', (e) => {
                armConfirm(e.currentTarget, '再点删除', () => {
                    userState.memoryArchive.splice(realIdx, 1);
                    saveState();
                    this.renderMemoryUI();
                });
            });
            c.appendChild(card);
        });
    },

    renderMemoryTab() {
        this.renderMemoryUI();
    },

    // ------------------------------------------------------------------ worldbook status & entity entries
    async refreshWorldbookStatus(forceRefresh = false) {
        const persona = getActivePersona();
        if (!persona) return;
        let resolved;
        try {
            resolved = await resolvePersonaProfile(persona, { forceRefresh });
        } catch {
            resolved = { source: 'fallback', text: '' };
        }
        this.currentWorldbookStatus = resolved;

        if (persona.source === 'card' && resolved.displayName) {
            userState.cardSource = { ...(userState.cardSource || {}), displayName: resolved.displayName, avatarUrl: resolved.avatarUrl || '' };
            saveState();
        } else if (persona.source === 'main_persona' && resolved.displayName) {
            userState.mainSource = { ...(userState.mainSource || {}), displayName: resolved.displayName, avatarUrl: resolved.avatarUrl || '' };
            saveState();
        }

        const shown = getActivePersona();
        let text = '';
        let tone = '';
        if (resolved.source === 'worldbook') { text = `✓ 已实时直读世界书：${resolved.bookName || ''} → ${shown.name}${resolved.entryCount > 1 ? `（合并 ${resolved.entryCount} 条）` : ''}`; tone = 'ok'; }
        else if (resolved.source === 'card') { text = `✓ 已实时直读人物卡：${resolved.displayName || shown.name}${resolved.entryCount ? `（含 ${resolved.entryCount} 条世界书人物条目）` : ''}`; tone = 'ok'; }
        else if (resolved.source === 'main_persona') { text = `✓ 已实时直读主控人设：${resolved.displayName || shown.name}`; tone = 'ok'; }
        else if (resolved.source === 'lilith') { text = `原版莉莉丝人格：${shown.name}`; tone = 'ok'; }
        else if (resolved.source === 'custom') { text = `自建人设：${shown.name}`; tone = 'ok'; }
        else if (persona.source === 'sigea') { text = '未检测到该世界书（当前使用内置简档，玩其他卡可切换上方设定源）'; tone = 'warn'; }
        else { text = '当前设定源未读到文本，请检查选择'; tone = 'warn'; }
        this.setSourceStatus(text, tone);
        this.updateTitle();
        this.setAvatar();
    },

    async refreshWorldbookDisplay() {
        const box = $id('lilith-worldbook-entries');
        if (!box) return;
        box.innerHTML = '<div style="text-align:center; padding:10px; color:var(--l-cyan);">正在扫描当前角色绑定的世界书...</div>';
        try {
            const entries = await EntityManager.getAvailableWorldbookEntries();
            if (entries.length === 0) {
                box.innerHTML = '<div style="text-align:center; padding:10px; color:#666;">（未找到绑定的世界书或条目为空）</div>';
                return;
            }
            const sel = new Set((userState.selectedWorldbookEntries || []).filter(x => typeof x === 'string'));
            box.innerHTML = entries.map(e => `
                <div class="wb-entry-item">
                    <input type="checkbox" class="wb-entry-check" data-uid="${esc(e.uid)}" ${sel.has(String(e.uid)) ? 'checked' : ''} style="width:auto; margin:0;">
                    <span title="${esc(e.comment)}">${esc(e.comment)}</span>
                    <span style="color:#555; font-size:10px; flex:0;" title="${esc(e.content.slice(0, 200))}">📄</span>
                </div>`).join('');
            box.querySelectorAll('.wb-entry-check').forEach(cb => {
                cb.addEventListener('change', () => {
                    const uid = cb.dataset.uid;
                    const list = Array.isArray(userState.selectedWorldbookEntries) ? userState.selectedWorldbookEntries : [];
                    userState.selectedWorldbookEntries = cb.checked
                        ? [...new Set([...list, uid])]
                        : list.filter(x => x !== uid);
                    saveState();
                });
            });
        } catch (err) {
            box.innerHTML = `<div style="text-align:center; padding:10px; color:#ff0055;">扫描失败: ${esc(err.message)}</div>`;
        }
    },

    // ------------------------------------------------------------------ embedded ACU dashboard (unified into Void Core Dock v4.1.0)
    injectEmbeddedDashboard() {
        if (this._isInjecting) return;
        this._isInjecting = true;
        try {
            if (typeof document !== 'undefined') {
                document.querySelectorAll('.sigea-embedded-dashboard-container').forEach(el => el.remove());
            }
            OptionDock.mountOrUpdate();
        } catch (err) {
            console.warn('[Sigea world] Void Core dock sync failed:', err);
        } finally {
            this._isInjecting = false;
        }
    },

    syncDashboardInjection(checked) {
        userState.injectDashboard = Boolean(checked);
        const c = $id('cfg-inner-inject-dash'); if (c) c.checked = userState.injectDashboard;
        saveState();
        this.injectEmbeddedDashboard();
        this.syncSettingsDrawerValues();
    },

    // ------------------------------------------------------------------ auto lock
    initAutoLock() {
        if (this.lockTimer) clearInterval(this.lockTimer);
        const reset = () => {
            if (this.isLocked && !(userState.lockPasswordEnabled && userState.lockPassword)) this.unlockUI();
            this.lastActivity = Date.now();
        };
        ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'].forEach(evt => {
            window.addEventListener(evt, reset, { passive: true });
        });
        this.lockTimer = setInterval(() => {
            if (document.hidden) return;
            if (userState.autoLockTimeout > 0 && !this.isLocked && (Date.now() - this.lastActivity) / 60000 >= userState.autoLockTimeout) {
                this.lockUI();
            }
        }, 10000);
    },

    lockUI() {
        if (this.isLocked) return;
        this.isLocked = true;
        const ov = document.createElement('div');
        ov.id = 'lilith-lock-overlay';
        ov.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; height:100dvh; background:rgba(0,0,0,0.75); backdrop-filter:blur(8px); z-index:2147483647; display:flex; flex-direction:column; align-items:center; justify-content:center; color:var(--l-main, #ff0055); font-family:var(--l-font);';
        const needPwd = userState.lockPasswordEnabled && userState.lockPassword;
        ov.innerHTML = `
            <div style="font-size:48px; margin-bottom:20px;">🔒</div>
            <div style="font-size:20px; font-weight:bold; letter-spacing:2px;">核心功能锁定</div>
            <div style="font-size:11px; margin-top:10px; opacity:0.7; color:#fff;">检测到长时间未操作，已锁定</div>
            ${needPwd ? `
                <div style="margin-top:30px; display:flex; flex-direction:column; align-items:center; gap:10px;">
                    <input type="password" id="lock-pwd-input" placeholder="输入密码解锁..." style="background:rgba(0,0,0,0.5); border:1px solid var(--l-main, #ff0055); color:#fff; padding:8px 15px; border-radius:4px; text-align:center; width:200px;">
                    <div id="lock-pwd-msg" style="font-size:10px; color:#ff0055; min-height:12px; opacity:0;">密码错误</div>
                    <button id="lock-pwd-submit" style="background:var(--l-main, #ff0055); color:#000; border:none; padding:5px 20px; border-radius:4px; font-weight:bold; cursor:pointer;">解锁</button>
                </div>` : '<div style="margin-top:20px; font-size:9px; opacity:0.4;">移动鼠标或点击屏幕解锁</div>'}
        `;
        document.body.appendChild(ov);
        if (needPwd) {
            const input = $id('lock-pwd-input');
            const attempt = () => {
                if (input.value === userState.lockPassword) this.unlockUI();
                else { const m = $id('lock-pwd-msg'); if (m) m.style.opacity = '1'; input.value = ''; }
            };
            $id('lock-pwd-submit')?.addEventListener('click', attempt);
            input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') attempt(); });
            input?.focus();
        }
        const w = $id(containerId);
        if (w) w.style.filter = 'blur(5px) grayscale(1)';
    },

    unlockUI() {
        if (!this.isLocked) return;
        this.isLocked = false;
        $id('lilith-lock-overlay')?.remove();
        const w = $id(containerId);
        if (w) w.style.filter = '';
        this.injectEmbeddedDashboard();
    },
};
