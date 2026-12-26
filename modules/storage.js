// modules/storage.js — Isolated SillyTavern settings & chat-scoped theater persistence (sigea_world v2.1.2)

import {
    SETTINGS_KEY,
    THEATER_META_KEY,
    SCHEMA_VERSION,
    DEFAULT_GLOBAL_STATE,
    DEFAULT_PERSONA_STATE,
    DEFAULT_API_CONFIG,
    DEFAULT_FAST_CHANNEL_API_CONFIG,
    DEFAULT_EXCLUSION_TAGS,
    LEGACY_DEFAULT_POOLS,
    BUBBLE_LAYOUT_IDS,
    normalizeBubbleAvatarSize,
    normalizeBubbleAvatarSide,
} from './config.js';

const fallbackStore = {};

export function getSTContext() {
    try {
        if (typeof globalThis !== 'undefined' && globalThis.SillyTavern && typeof globalThis.SillyTavern.getContext === 'function') {
            return globalThis.SillyTavern.getContext();
        }
    } catch (err) {
        console.warn('[Sigea world] Unable to read SillyTavern context:', err);
    }
    return null;
}

export function getRequestHeadersSafe() {
    const base = { 'Content-Type': 'application/json' };
    try {
        const ctx = getSTContext();
        if (ctx && typeof ctx.getRequestHeaders === 'function') {
            return { ...ctx.getRequestHeaders(), ...base };
        }
        if (typeof globalThis !== 'undefined' && globalThis.SillyTavern && typeof globalThis.SillyTavern.getRequestHeaders === 'function') {
            return { ...globalThis.SillyTavern.getRequestHeaders(), ...base };
        }
        const token = (typeof globalThis !== 'undefined' && globalThis.token) || ctx?.token;
        if (token) {
            base['X-CSRF-Token'] = token;
        }
    } catch {
        // Ignore header probing error
    }
    return base;
}

export function getExtensionSettings() {
    const ctx = getSTContext();
    if (!ctx) {
        if (!fallbackStore[SETTINGS_KEY]) fallbackStore[SETTINGS_KEY] = {};
        return fallbackStore[SETTINGS_KEY];
    }
    if (!ctx.extensionSettings) {
        ctx.extensionSettings = {};
    }
    if (!ctx.extensionSettings[SETTINGS_KEY]) {
        ctx.extensionSettings[SETTINGS_KEY] = {};
    }
    return ctx.extensionSettings[SETTINGS_KEY];
}

export function saveExtensionSettings() {
    const ctx = getSTContext();
    if (!ctx) return;
    if (ctx.name1) {
        userState.userName = ctx.name1;
    }
    if (typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    } else if (typeof ctx.saveSettings === 'function') {
        ctx.saveSettings();
    }
}

export function saveChatMetadataSafe() {
    const ctx = getSTContext();
    if (!ctx) return;
    try {
        if (typeof ctx.saveMetadataDebounced === 'function') {
            ctx.saveMetadataDebounced();
        } else if (typeof ctx.saveMetadata === 'function') {
            ctx.saveMetadata();
        } else if (typeof ctx.saveChatConditional === 'function') {
            ctx.saveChatConditional();
        } else if (typeof ctx.saveChatDebounced === 'function') {
            ctx.saveChatDebounced();
        } else if (typeof ctx.saveChat === 'function') {
            ctx.saveChat();
        }
    } catch (err) {
        console.warn('[Sigea world] saveChatMetadataSafe failed:', err);
    }
}

/**
 * Persist chat message `.extra` fields (FastChannel spans/choices & sidecar comments) directly to .jsonl.
 * Strictly prefers saveChatDebounced -> saveChatConditional -> saveChat over saveMetadataDebounced.
 */
export function saveChatMessagesSafe() {
    const ctx = getSTContext();
    if (!ctx) return false;
    try {
        if (typeof ctx.saveChatDebounced === 'function') {
            ctx.saveChatDebounced();
            return true;
        }
        if (typeof ctx.saveChatConditional === 'function') {
            ctx.saveChatConditional();
            return true;
        }
        if (typeof ctx.saveChat === 'function') {
            ctx.saveChat();
            return true;
        }
        if (typeof globalThis !== 'undefined' && typeof globalThis.SillyTavern?.saveChat === 'function') {
            globalThis.SillyTavern.saveChat();
            return true;
        }
        saveChatMetadataSafe();
        return true;
    } catch (err) {
        console.warn('[Sigea world] saveChatMessagesSafe failed:', err);
        return false;
    }
}

export const userState = {};
export const panelChatHistory = [];

const GLOBAL_KEYS = new Set(Object.keys(DEFAULT_GLOBAL_STATE));

function cloneDeep(obj) {
    return JSON.parse(JSON.stringify(obj));
}

function isLegacyDefaultPool(pool) {
    if (!Array.isArray(pool) || pool.length === 0) return false;
    const norm = pool.map(x => String(x || '').trim().toLowerCase()).sort().join('|');
    return LEGACY_DEFAULT_POOLS.some(ref => ref.map(x => x.toLowerCase()).sort().join('|') === norm);
}

function normalizeDashboardStyle(style) {
    if (!style || typeof style !== 'string') return 'modern';
    if (['modern', 'parchment', 'ink', 'terminal', 'industrial', 'scifi', 'minimal'].includes(style)) return style;
    return 'modern';
}

export function getPersonaDataRecord(personaId) {
    const settings = getExtensionSettings();
    if (!settings.personaData || typeof settings.personaData !== 'object') {
        settings.personaData = {};
    }
    const id = personaId || userState.activePersona || settings.global?.activePersona || DEFAULT_GLOBAL_STATE.activePersona;
    if (!settings.personaData[id] || typeof settings.personaData[id] !== 'object') {
        settings.personaData[id] = cloneDeep(DEFAULT_PERSONA_STATE);
    } else {
        const rec = settings.personaData[id];
        // Migrate legacy dynamicContent -> dynamicPool
        if (rec.dynamicPool === undefined && rec.dynamicContent && typeof rec.dynamicContent === 'object') {
            rec.dynamicPool = {
                lastGenerated: Number(rec.dynamicContent.lastGenerated) || 0,
                items: Array.isArray(rec.dynamicContent.items) ? rec.dynamicContent.items : [],
            };
        }
        delete rec.dynamicContent;

        for (const [key, defaultVal] of Object.entries(DEFAULT_PERSONA_STATE)) {
            if (rec[key] === undefined) {
                rec[key] = typeof defaultVal === 'object' && defaultVal !== null
                    ? cloneDeep(defaultVal)
                    : defaultVal;
            }
        }
    }
    return settings.personaData[id];
}

export function validateState() {
    const settings = getExtensionSettings();
    const prevSchema = Number(settings.global?.schemaVersion || 1);

    if (!settings.global || typeof settings.global !== 'object') {
        settings.global = cloneDeep(DEFAULT_GLOBAL_STATE);
    } else {
        const g = settings.global;

        // v1.x -> v2.0.0 schema migrations (lossless)
        if (prevSchema < SCHEMA_VERSION) {
            // 1. dispatchMode -> commentSeatMode
            if (!g.commentSeatMode && g.dispatchMode) {
                if (g.dispatchMode === 'fixed') g.commentSeatMode = 'solo';
                else if (g.dispatchMode === 'follow_scene') g.commentSeatMode = 'follow_scene';
                else if (g.dispatchMode === 'random_pool') g.commentSeatMode = 'random_pool';
                else g.commentSeatMode = 'solo';
            }

            // 2. Clear legacy prefilled 5-persona randomPersonaPool
            if (isLegacyDefaultPool(g.randomPersonaPool)) {
                g.randomPersonaPool = [];
            }

            // 3. Migrate dynamicContent* -> dynamicPool*
            if (g.enableDynamicPool === undefined && g.dynamicContentEnabled !== undefined) {
                g.enableDynamicPool = Boolean(g.dynamicContentEnabled);
            }
            if (g.dynamicPoolInterval === undefined && g.dynamicContentInterval !== undefined) {
                g.dynamicPoolInterval = Math.max(10, Math.min(60, parseInt(g.dynamicContentInterval, 10) || 20));
            }
            if (g.dynamicPoolCount === undefined && g.dynamicContentCount !== undefined) {
                g.dynamicPoolCount = Math.max(1, Math.min(50, parseInt(g.dynamicContentCount, 10) || 6));
            }
            if (g.dynamicPoolTriggerChance === undefined && g.dynamicContentTriggerChance !== undefined) {
                g.dynamicPoolTriggerChance = Math.max(0, Math.min(100, parseInt(g.dynamicContentTriggerChance, 10) || 80));
            }

            g.schemaVersion = SCHEMA_VERSION;
        }

        // Clean removed legacy fields
        delete g.dispatchMode;
        delete g.dynamicContentEnabled;
        delete g.dynamicContentInterval;
        delete g.dynamicContentCount;
        delete g.dynamicContentTriggerChance;
        // Remove obsolete voice fields if present in v1 save
        for (const oldKey of Object.keys(g)) {
            if (oldKey === 'mu' + 'ted' || oldKey === 'tts' + 'Config') {
                delete g[oldKey];
            }
        }

        for (const [key, defaultVal] of Object.entries(DEFAULT_GLOBAL_STATE)) {
            if (g[key] === undefined) {
                g[key] = typeof defaultVal === 'object' && defaultVal !== null
                    ? cloneDeep(defaultVal)
                    : defaultVal;
            }
        }
    }

    const g = settings.global;
    if (!g.apiConfig || typeof g.apiConfig !== 'object') {
        g.apiConfig = { ...DEFAULT_API_CONFIG };
    } else {
        g.apiConfig = { ...DEFAULT_API_CONFIG, ...g.apiConfig };
    }

    if (!Array.isArray(g.apiPresets)) g.apiPresets = [];
    if (!Array.isArray(g.purifierPresets)) g.purifierPresets = [];
    if (!Array.isArray(g.exclusionTags)) g.exclusionTags = [...DEFAULT_EXCLUSION_TAGS];
    if (!Array.isArray(g.randomPersonaPool)) g.randomPersonaPool = [];
    if (!Array.isArray(g.squadPersonaIds)) g.squadPersonaIds = [];
    if (g.squadPersonaIds.length > 3) g.squadPersonaIds = g.squadPersonaIds.slice(0, 3);
    if (!Array.isArray(g.favoritePersonaIds)) g.favoritePersonaIds = [];
    if (!Array.isArray(g.recentPersonaIds)) g.recentPersonaIds = [];
    if (!Array.isArray(g.importedPersonas)) g.importedPersonas = [];
    if (!Array.isArray(g.customPersonas)) g.customPersonas = [];
    if (!Array.isArray(g.gachaInventory)) g.gachaInventory = [];

    if (!['solo', 'squad', 'follow_scene', 'random_pool'].includes(g.commentSeatMode)) {
        g.commentSeatMode = 'solo';
    }
    if (!['subtext', 'pure', 'lilith_full'].includes(g.bubbleStyleMode)) {
        g.bubbleStyleMode = 'subtext';
    }
    g.bubbleAvatarSize = normalizeBubbleAvatarSize(g.bubbleAvatarSize, 36);
    g.bubbleAvatarAutoScale = Boolean(g.bubbleAvatarAutoScale);
    g.bubbleAvatarSide = normalizeBubbleAvatarSide(g.bubbleAvatarSide, 'left');
    if (!BUBBLE_LAYOUT_IDS.has(g.bubbleLayout)) {
        g.bubbleLayout = 'layout_05';
    }
    if (!['auto', 'low', 'medium', 'high', 'none'].includes(g.reasoningEffort)) {
        g.reasoningEffort = 'medium';
    }
    if (!['auto', 'lilith_orig', 'narrative'].includes(g.toolboxStyleMode)) {
        g.toolboxStyleMode = 'auto';
    }
    g.feedAcuSummaryToAi = g.feedAcuSummaryToAi !== false;
    g.entityAiIncrementalMerge = Boolean(g.entityAiIncrementalMerge);
    g.entityAllowMainQuestTags = Boolean(g.entityAllowMainQuestTags);
    g.dashboardStyle = normalizeDashboardStyle(g.dashboardStyle);

    // v4.0.0 ~ v4.3.0 Fast Channel, Void Core Dock, B2-A/B2-B Busy Effects, Thought Fold, Option Styles, Cortex Piggyback & Bubble Controls
    g.enableProseColorizer = g.enableProseColorizer !== false;
    g.enableActionChoices = g.enableActionChoices !== false;
    g.enableThoughtFold = Boolean(g.enableThoughtFold);
    if (!['style_1', 'style_2', 'style_3', 'style_4'].includes(g.optionCardStyle)) {
        g.optionCardStyle = 'style_2';
    }
    if (!['b2_bar_reflect', 'b2_brain_reflect'].includes(g.voidCoreBusyEffect)) {
        g.voidCoreBusyEffect = 'b2_bar_reflect';
    }
    g.forceOverrideLegacyRenderer = Boolean(g.forceOverrideLegacyRenderer);
    if (!['api_with_prepass', 'api_only', 'local_only'].includes(g.colorizerMode)) {
        g.colorizerMode = 'api_with_prepass';
    }
    g.colorizerLocalPrepass = g.colorizerLocalPrepass !== false;
    if (!g.fastChannelApiConfig || typeof g.fastChannelApiConfig !== 'object') {
        g.fastChannelApiConfig = { ...DEFAULT_FAST_CHANNEL_API_CONFIG };
    } else {
        const mergedFc = { ...DEFAULT_FAST_CHANNEL_API_CONFIG, ...g.fastChannelApiConfig };
        mergedFc.apiType = mergedFc.apiType === 'native' ? 'native' : 'openai';
        mergedFc.baseUrl = String(mergedFc.baseUrl || '').trim();
        mergedFc.apiKey = String(mergedFc.apiKey || '').trim();
        mergedFc.model = String(mergedFc.model || '').trim();
        const t = Number(mergedFc.temperature);
        mergedFc.temperature = Number.isFinite(t) ? Math.max(0, Math.min(2, t)) : 0.25;
        g.fastChannelApiConfig = mergedFc;
    }
    if (g.fastChannelApiMode !== 'dedicated' && g.fastChannelApiMode !== 'preset') {
        g.fastChannelApiMode = g.fastChannelApiConfig.apiKey ? 'dedicated' : 'preset';
    }
    g.fastChannelPresetName = typeof g.fastChannelPresetName === 'string' ? g.fastChannelPresetName : '';
    if (!['none', 'minimal', 'low', 'medium', 'high'].includes(String(g.fastChannelReasoningEffort || '').toLowerCase())) {
        g.fastChannelReasoningEffort = 'low';
    } else {
        g.fastChannelReasoningEffort = String(g.fastChannelReasoningEffort).toLowerCase();
    }
    g.fastChannelMaxTokens = Math.max(4096, Math.min(65536, parseInt(g.fastChannelMaxTokens, 10) || 63999));
    g.fastChannelExtraPrompt = typeof g.fastChannelExtraPrompt === 'string' ? g.fastChannelExtraPrompt : '';
    if (Array.isArray(g.optionSlots) && g.optionSlots.length > 20) {
        g.optionSlots = g.optionSlots.slice(0, 20);
    }
    g.optionDockLayout = g.optionDockLayout === 'horizontal' ? 'horizontal' : 'vertical';
    g.optionDockSendMode = g.optionDockSendMode === 'send' ? 'send' : 'fill';
    g.showVoidCoreDock = g.showVoidCoreDock !== false;
    g.enableTopStatusPopup = g.enableTopStatusPopup !== false;
    g.optionDockCollapsed = Boolean(g.optionDockCollapsed);
    g.voidCoreCollapsed = Boolean(g.voidCoreCollapsed);
    if (!['choices', 'colorizer', 'database'].includes(g.voidCoreActiveTab)) {
        g.voidCoreActiveTab = 'choices';
    }
    g.voidCoreShowDbTabWhenEmpty = Boolean(g.voidCoreShowDbTabWhenEmpty);
    g.autoRetryOnRefusal = Boolean(g.autoRetryOnRefusal);
    g.cortexPiggybackOnComment = g.cortexPiggybackOnComment !== false;
    g.cortexApiPresetName = typeof g.cortexApiPresetName === 'string' ? g.cortexApiPresetName : '';
    g.dynamicPoolCount = Math.max(1, Math.min(50, parseInt(g.dynamicPoolCount, 10) || 4));
    g.customCompanionRuleEnabled = g.customCompanionRuleEnabled !== false;
    g.customCompanionRuleText = typeof g.customCompanionRuleText === 'string' ? g.customCompanionRuleText : '';
    g.bubbleDismissOnClickSelf = g.bubbleDismissOnClickSelf !== false;
    g.bubbleDismissOnClickOutside = Boolean(g.bubbleDismissOnClickOutside);
    {
        const rawSec = g.bubbleAutoDismissSeconds;
        const parsedSec = (rawSec === '' || rawSec === null || rawSec === undefined) ? 8 : Number(rawSec);
        g.bubbleAutoDismissSeconds = Number.isFinite(parsedSec) ? Math.max(0, Math.min(120, Math.round(parsedSec))) : 8;
    }
    if (!g.colorizerPrefs || typeof g.colorizerPrefs !== 'object') {
        g.colorizerPrefs = { renderMode: 'stroke', syncBubbleColor: true, overrides: {} };
    } else {
        if (!['stroke', 'solid', 'gradient'].includes(g.colorizerPrefs.renderMode)) {
            g.colorizerPrefs.renderMode = 'stroke';
        }
        g.colorizerPrefs.syncBubbleColor = g.colorizerPrefs.syncBubbleColor !== false;
        if (!g.colorizerPrefs.overrides || typeof g.colorizerPrefs.overrides !== 'object') {
            g.colorizerPrefs.overrides = {};
        }
    }
    g.schemaVersion = SCHEMA_VERSION;

    const currentP = g.activePersona || DEFAULT_GLOBAL_STATE.activePersona;
    const pData = getPersonaDataRecord(currentP);

    // Rebuild live userState object in place
    for (const k of Object.keys(userState)) {
        delete userState[k];
    }

    Object.assign(userState, pData);
    delete userState.chatHistory;
    Object.assign(userState, g);

    // Sync live chat history array
    panelChatHistory.length = 0;
    if (Array.isArray(pData.chatHistory)) {
        panelChatHistory.push(...pData.chatHistory);
    }

    if (typeof userState.favorability !== 'number' || Number.isNaN(userState.favorability)) userState.favorability = 20;
    if (typeof userState.sanity !== 'number' || Number.isNaN(userState.sanity)) userState.sanity = 80;
    if (typeof userState.fatePoints !== 'number' || Number.isNaN(userState.fatePoints)) userState.fatePoints = 1000;

    return userState;
}

export function saveState(updateUICallback) {
    const settings = getExtensionSettings();
    if (!settings.global) settings.global = cloneDeep(DEFAULT_GLOBAL_STATE);
    if (!settings.personaData) settings.personaData = {};

    const currentP = userState.activePersona || settings.global.activePersona || DEFAULT_GLOBAL_STATE.activePersona;
    if (!settings.personaData[currentP]) {
        settings.personaData[currentP] = cloneDeep(DEFAULT_PERSONA_STATE);
    }

    for (const key of Object.keys(userState)) {
        if (key === 'chatHistory' || key === 'userName') continue;
        if (GLOBAL_KEYS.has(key)) {
            settings.global[key] = userState[key];
        } else {
            settings.personaData[currentP][key] = userState[key];
        }
    }

    saveExtensionSettings();
    if (typeof updateUICallback === 'function') {
        updateUICallback();
    }
}

export function saveChat() {
    const settings = getExtensionSettings();
    const currentP = userState.activePersona || settings.global?.activePersona || DEFAULT_GLOBAL_STATE.activePersona;

    if (panelChatHistory.length > 100) {
        panelChatHistory.splice(0, panelChatHistory.length - 100);
    }

    const pData = getPersonaDataRecord(currentP);
    pData.chatHistory = [...panelChatHistory];
    saveExtensionSettings();
}

export function switchPersonaState(newPersonaId) {
    if (!newPersonaId) return;
    const settings = getExtensionSettings();
    saveState();
    saveChat();

    if (!settings.global) settings.global = cloneDeep(DEFAULT_GLOBAL_STATE);
    settings.global.activePersona = newPersonaId;
    validateState();
    saveExtensionSettings();
}

export function updateFavor(delta, updateUICallback, personaId = null) {
    const n = parseInt(delta, 10) || 0;
    if (!n) return 0;
    if (personaId && personaId !== userState.activePersona) {
        const rec = getPersonaDataRecord(personaId);
        rec.favorability = Math.max(0, Math.min(100, (Number(rec.favorability) || 20) + n));
        saveExtensionSettings();
        return n;
    }
    userState.favorability = Math.max(0, Math.min(100, (Number(userState.favorability) || 20) + n));
    saveState(updateUICallback);
    return n;
}

export function updateSanity(delta, updateUICallback, personaId = null) {
    const n = parseInt(delta, 10) || 0;
    if (!n) return 0;
    if (personaId && personaId !== userState.activePersona) {
        const rec = getPersonaDataRecord(personaId);
        rec.sanity = Math.max(0, Math.min(100, (Number(rec.sanity) || 80) + n));
        saveExtensionSettings();
        return n;
    }
    userState.sanity = Math.max(0, Math.min(100, (Number(userState.sanity) || 80) + n));
    saveState(updateUICallback);
    return n;
}

// --- Dual-Slot Theater State & Cognitive Filter Helpers ---

export function getChatTheaterState() {
    const ctx = getSTContext();
    const meta = ctx?.chatMetadata?.[THEATER_META_KEY];
    if (meta && typeof meta === 'object' && typeof meta.worldState === 'string') {
        return {
            worldState: meta.worldState,
            hasChatOverride: true,
            updatedAt: meta.updatedAt || 0,
        };
    }
    return {
        worldState: String(userState.globalTheaterState || ''),
        hasChatOverride: false,
        updatedAt: 0,
    };
}

export function setChatTheaterState(worldStateText) {
    const text = String(worldStateText || '');
    const ctx = getSTContext();
    if (ctx) {
        if (!ctx.chatMetadata || typeof ctx.chatMetadata !== 'object') {
            ctx.chatMetadata = {};
        }
        ctx.chatMetadata[THEATER_META_KEY] = {
            worldState: text,
            updatedAt: Date.now(),
        };
        saveChatMetadataSafe();
    } else {
        userState.globalTheaterState = text;
        saveState();
    }
    return text;
}

export function setGlobalTheaterDefault(worldStateText) {
    userState.globalTheaterState = String(worldStateText || '');
    saveState();
}

export function getEffectiveTheaterContext(personaId = null) {
    const chatState = getChatTheaterState();
    const scope = userState.perspectiveScope === 'persona' ? 'persona' : 'global';
    let perspectiveFilter = '';
    if (scope === 'persona') {
        const rec = personaId && personaId !== userState.activePersona
            ? getPersonaDataRecord(personaId)
            : userState;
        perspectiveFilter = String(rec?.perspectiveNote || '').trim();
        if (!perspectiveFilter) {
            perspectiveFilter = String(userState.globalPerspectiveFilter || '').trim();
        }
    } else {
        perspectiveFilter = String(userState.globalPerspectiveFilter || '').trim();
    }

    return {
        worldState: String(chatState.worldState || '').trim(),
        hasChatOverride: chatState.hasChatOverride,
        perspectiveFilter,
        perspectiveScope: scope,
    };
}

export function setPerspectiveFilter(text, scopeOverride = null) {
    const scope = scopeOverride || userState.perspectiveScope || 'global';
    const val = String(text || '');
    if (scope === 'persona') {
        userState.perspectiveNote = val;
    } else {
        userState.globalPerspectiveFilter = val;
    }
    saveState();
}

export function recordRecentPersona(personaId) {
    if (!personaId) return;
    const list = Array.isArray(userState.recentPersonaIds) ? userState.recentPersonaIds : [];
    const next = [personaId, ...list.filter(id => id !== personaId)].slice(0, 12);
    userState.recentPersonaIds = next;
    saveState();
}
