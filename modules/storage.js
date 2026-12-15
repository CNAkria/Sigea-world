// modules/storage.js — Isolated SillyTavern settings persistence (sigea_world)

import {
    SETTINGS_KEY,
    DEFAULT_GLOBAL_STATE,
    DEFAULT_PERSONA_STATE,
    DEFAULT_API_CONFIG,
    DEFAULT_EXCLUSION_TAGS,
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

export const userState = {};
export const panelChatHistory = [];

const GLOBAL_KEYS = new Set(Object.keys(DEFAULT_GLOBAL_STATE));

function cloneDeep(obj) {
    return JSON.parse(JSON.stringify(obj));
}

export function validateState() {
    const settings = getExtensionSettings();

    if (!settings.global || typeof settings.global !== 'object') {
        settings.global = cloneDeep(DEFAULT_GLOBAL_STATE);
    } else {
        for (const [key, defaultVal] of Object.entries(DEFAULT_GLOBAL_STATE)) {
            if (settings.global[key] === undefined) {
                settings.global[key] = typeof defaultVal === 'object' && defaultVal !== null
                    ? cloneDeep(defaultVal)
                    : defaultVal;
            }
        }
    }

    if (!settings.global.apiConfig || typeof settings.global.apiConfig !== 'object') {
        settings.global.apiConfig = { ...DEFAULT_API_CONFIG };
    } else {
        settings.global.apiConfig = { ...DEFAULT_API_CONFIG, ...settings.global.apiConfig };
    }

    if (!Array.isArray(settings.global.apiPresets)) settings.global.apiPresets = [];
    if (!Array.isArray(settings.global.purifierPresets)) settings.global.purifierPresets = [];
    if (!Array.isArray(settings.global.exclusionTags)) settings.global.exclusionTags = [...DEFAULT_EXCLUSION_TAGS];
    if (!Array.isArray(settings.global.randomPersonaPool) || settings.global.randomPersonaPool.length === 0) {
        settings.global.randomPersonaPool = [...DEFAULT_GLOBAL_STATE.randomPersonaPool];
    }
    if (!Array.isArray(settings.global.importedPersonas)) settings.global.importedPersonas = [];
    if (!Array.isArray(settings.global.customPersonas)) settings.global.customPersonas = [];
    if (!Array.isArray(settings.global.gachaInventory)) settings.global.gachaInventory = [];

    if (!settings.personaData || typeof settings.personaData !== 'object') {
        settings.personaData = {};
    }

    const currentP = settings.global.activePersona || DEFAULT_GLOBAL_STATE.activePersona;
    if (!settings.personaData[currentP] || typeof settings.personaData[currentP] !== 'object') {
        settings.personaData[currentP] = cloneDeep(DEFAULT_PERSONA_STATE);
    } else {
        for (const [key, defaultVal] of Object.entries(DEFAULT_PERSONA_STATE)) {
            if (settings.personaData[currentP][key] === undefined) {
                settings.personaData[currentP][key] = typeof defaultVal === 'object' && defaultVal !== null
                    ? cloneDeep(defaultVal)
                    : defaultVal;
            }
        }
    }

    // Rebuild live userState object in place
    for (const k of Object.keys(userState)) {
        delete userState[k];
    }

    const pData = settings.personaData[currentP];
    Object.assign(userState, pData);
    delete userState.chatHistory;
    Object.assign(userState, settings.global);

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

    if (!settings.personaData) settings.personaData = {};
    if (!settings.personaData[currentP]) {
        settings.personaData[currentP] = cloneDeep(DEFAULT_PERSONA_STATE);
    }
    settings.personaData[currentP].chatHistory = [...panelChatHistory];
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

export function updateFavor(delta, updateUICallback) {
    const n = parseInt(delta, 10) || 0;
    userState.favorability = Math.max(0, Math.min(100, (Number(userState.favorability) || 20) + n));
    saveState(updateUICallback);
    return n;
}

export function updateSanity(delta, updateUICallback) {
    const n = parseInt(delta, 10) || 0;
    userState.sanity = Math.max(0, Math.min(100, (Number(userState.sanity) || 80) + n));
    saveState(updateUICallback);
    return n;
}
