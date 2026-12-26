// modules/assistant_manager.js — Standalone API client, soft-refusal watchdog, squad & floor comments, in-thread replies, erotic polish, tactical tools, gacha & unobtrusive cortex pool

import {
    GACHA_CONFIG,
    MAX_HISTORY_TRIGGER,
    HISTORY_KEEP,
    EMOTION_LIST,
} from './config.js';
import {
    userState,
    saveState,
    saveChat,
    panelChatHistory,
    updateFavor,
    updateSanity,
    getSTContext,
    getEffectiveTheaterContext,
    recordRecentPersona,
} from './storage.js';
import {
    purifyMessage,
    numberParagraphs,
    extractSceneAnchors,
    getPurifiedChatContext,
} from './purifier.js';
import {
    resolvePersonaProfile,
    resolveSelectedExtraEntries,
    getUserPersona,
} from './worldbook_bridge.js';
import {
    loadSigeaSeed,
    getActivePersona,
    getPersonaById,
    isPersonaPresentInText,
    pickDispatchPersonas,
    isStatModeEnabledFor,
} from './persona.js';
import {
    buildKunlunRequestPayload,
    buildCortexGenerationSpec,
    extractAndStripModelOutput,
    parseOpenAiStreamOrJsonResponse,
    isErrorOrEmptyFloor,
    isSoftRefusalText,
    GOOGLE_SAFETY_FULL,
    GOOGLE_SAFETY_CORE4,
} from './jailbreak.js';
import {
    CommentRenderer,
    parseCommentOutput,
    parseSquadCommentOutput,
    getCurrentFloorSwipeId,
    getFloorComments,
    addFloorComment,
    replaceFloorComment,
    addCommentReply,
} from './comment_renderer.js';
import { InnerWorldManager } from './inner_world_manager.js';
import { setTopStatusSlot, clearTopStatusSlot } from './top_status_bus.js';

export class SoftRefusalError extends Error {
    constructor(message = '伴生通道触发上游安全过滤，已自动拦截废稿未写入聊天') {
        super(message);
        this.name = 'SoftRefusalError';
        this.isSoftRefusal = true;
    }
}

const DYNAMIC_LOADING_LINES = [
    '正在调取命运残片，别催…',
    '正在翻找异界仓储，稍候片刻…',
    '正在解析流光铭文，马上就好…',
    '命运齿轮转动中，请稳住呼吸…',
];

function getCurrentChatKey() {
    const ctx = getSTContext();
    return String(ctx?.chatId || ctx?.chat_id || ctx?.characterId || 'default');
}

const CORTEX_POOL_MAX_ITEMS = 200;

export function parseCortexJsonItems(rawText, { personaId = null, chatKey = null } = {}) {
    if (!rawText || typeof rawText !== 'string') return [];
    const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    if (start === -1 || end === -1 || end <= start) return [];
    const jsonStr = cleaned.slice(start, end + 1);
    let parsed;
    try {
        parsed = JSON.parse(jsonStr);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    const clampDelta = (v) => Math.max(-2, Math.min(2, parseInt(v, 10) || 0));
    const now = Date.now();
    const resolvedPersonaId = String(personaId || userState.activePersona || '').trim();
    const resolvedChatKey = String(chatKey || getCurrentChatKey() || 'default').trim();
    return parsed
        .filter(it => it && typeof it.text === 'string' && it.text.trim())
        .map(it => ({
            type: (it.type === 'event' || it.type === 'moment') ? 'event' : 'dialogue',
            text: it.text.trim(),
            emotion: EMOTION_LIST.includes(String(it.emotion || '').toLowerCase())
                ? String(it.emotion).toLowerCase()
                : 'normal',
            deltaF: clampDelta(it.deltaF),
            deltaS: clampDelta(it.deltaS),
            personaId: String(it.personaId || resolvedPersonaId || ''),
            chatKey: String(it.chatKey || resolvedChatKey || 'default'),
            ts: now,
        }));
}

export function appendDedupedCortexItems(newItems, uiRef = null, { personaId = null, chatKey = null } = {}) {
    const existing = Array.isArray(userState.dynamicPool?.items) ? userState.dynamicPool.items : [];
    const seen = new Set(existing.map(it => String(it?.text || '').trim()).filter(Boolean));
    const merged = [...existing];
    const fallbackPersonaId = String(personaId || userState.activePersona || '').trim();
    const fallbackChatKey = String(chatKey || getCurrentChatKey() || 'default').trim();
    let addedCount = 0;
    for (const it of (Array.isArray(newItems) ? newItems : [])) {
        const key = String(it?.text || '').trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push({
            ...it,
            personaId: String(it.personaId || fallbackPersonaId || ''),
            chatKey: String(it.chatKey || fallbackChatKey || 'default'),
        });
        addedCount++;
    }
    const trimmed = merged.length > CORTEX_POOL_MAX_ITEMS
        ? merged.slice(-CORTEX_POOL_MAX_ITEMS)
        : merged;
    userState.dynamicPool = {
        lastGenerated: Date.now(),
        items: trimmed,
    };
    saveState();
    uiRef?.renderCortexSnapshot?.();
    return trimmed;
}

/**
 * Extract and strip `<sigea_cortex_append>[...]</sigea_cortex_append>` piggybacked onto floor/squad comments.
 * Appends deduped items to `userState.dynamicPool.items` (up to 200 items) with 0 extra API calls.
 */
export function extractAndApplyCortexPiggyback(rawReply, uiRef = null, { personaId = null, chatKey = null } = {}) {
    const raw = String(rawReply || '');
    if (!raw || !/<sigea_cortex_append/i.test(raw)) {
        return { cleanedReply: raw, addedCount: 0, items: [] };
    }
    const tagOpts = {
        personaId: personaId || userState.activePersona || '',
        chatKey: chatKey || getCurrentChatKey(),
    };
    const collected = [];
    let cleaned = raw.replace(/<sigea_cortex_append\b[^>]*>([\s\S]*?)<\/sigea_cortex_append>/gi, (_m, body) => {
        const parsed = parseCortexJsonItems(body, tagOpts);
        if (parsed.length > 0) collected.push(...parsed);
        return '';
    });
    // Fallback if model omitted closing tag at end of reply
    if (/<sigea_cortex_append\b/i.test(cleaned)) {
        cleaned = cleaned.replace(/<sigea_cortex_append\b[^>]*>([\s\S]*)$/i, (_m, body) => {
            const parsed = parseCortexJsonItems(body, tagOpts);
            if (parsed.length > 0) collected.push(...parsed);
            return '';
        });
    }
    cleaned = cleaned.trim();
    const beforeLen = Array.isArray(userState.dynamicPool?.items) ? userState.dynamicPool.items.length : 0;
    let addedCount = 0;
    if (collected.length > 0) {
        const after = appendDedupedCortexItems(collected, uiRef, tagOpts);
        addedCount = Math.max(0, after.length - beforeLen);
    }
    return { cleanedReply: cleaned, addedCount, items: collected };
}

export const assistantManager = {
    ui: null,
    isBusy: false,
    heartbeatTimer: null,
    heartbeatCounter: 0,
    lastActivityTime: Date.now(),
    lastCortexBubbleTime: 0,
    isIdleTriggered: false,
    activityAbortController: null,
    floorInFlight: new Set(),
    replyInFlightCount: 0,
    autoEvaluatedSwipes: new Set(),
    dynamicPoolInFlight: false,

    syncTopStatusPopup() {
        const hasComment = (this.floorInFlight && this.floorInFlight.size > 0) || Number(this.replyInFlightCount || 0) > 0;
        const hasCortex = this.dynamicPoolInFlight === true;
        if (userState.enableTopStatusPopup === false || (!hasComment && !hasCortex)) {
            clearTopStatusSlot('cortex_comment');
            return;
        }
        const badge = hasComment && hasCortex ? '双轨' : (hasCortex ? '皮层' : '吐槽');
        setTopStatusSlot('cortex_comment', {
            order: 3,
            theme: 'matrix',
            fullText: '正在生成吐槽和皮层',
            mediumText: '生成吐槽和皮层',
            compactText: '生成吐槽和皮层',
            badge,
        });
    },

    bindUI(uiRef) {
        this.ui = uiRef;
    },

    getRandomLoadingLine(persona = null) {
        const p = persona || getActivePersona();
        if (p?.source === 'lilith') {
            return '正在翻找命运底仓…稍等。';
        }
        return DYNAMIC_LOADING_LINES[Math.floor(Math.random() * DYNAMIC_LOADING_LINES.length)];
    },

    notify(message, tone = 'info') {
        if (this.ui && typeof this.ui.showToast === 'function') {
            this.ui.showToast(message, tone);
        } else if (typeof globalThis.toastr !== 'undefined') {
            const fn = globalThis.toastr[tone] || globalThis.toastr.info;
            fn.call(globalThis.toastr, message);
        }
    },

    setBusy(busy) {
        this.isBusy = Boolean(busy);
        if (this.ui && typeof this.ui.setLoadingState === 'function') {
            this.ui.setLoadingState(this.isBusy);
        }
    },

    clearAutoEvaluatedSwipes() {
        this.autoEvaluatedSwipes.clear();
    },

    getApiConfig() {
        return userState.apiConfig || {
            apiType: 'openai',
            baseUrl: '',
            apiKey: '',
            model: '',
            temperature: 1.0,
            maxTokens: 63999,
        };
    },

    // --- API Presets ---
    saveApiPreset(name, cfgOverride = null) {
        const trimmed = String(name || '').trim();
        if (!trimmed) return false;
        const cfg = { ...this.getApiConfig(), ...(cfgOverride || {}) };
        const presets = Array.isArray(userState.apiPresets) ? [...userState.apiPresets] : [];
        const idx = presets.findIndex(p => p.name === trimmed);
        if (idx >= 0) presets[idx] = { name: trimmed, config: cfg };
        else presets.push({ name: trimmed, config: cfg });
        userState.apiPresets = presets;
        userState.apiConfig = cfg;
        saveState();
        return true;
    },

    loadApiPreset(name) {
        const presets = Array.isArray(userState.apiPresets) ? userState.apiPresets : [];
        const found = presets.find(p => p.name === name);
        if (!found) return false;
        userState.apiConfig = { ...this.getApiConfig(), ...(found.config || {}) };
        saveState();
        return true;
    },

    deleteApiPreset(name) {
        const presets = Array.isArray(userState.apiPresets) ? userState.apiPresets : [];
        userState.apiPresets = presets.filter(p => p.name !== name);
        saveState();
    },

    // --- Send text into SillyTavern input box or execute slash command ---
    sendToSillyTavern(text, autoSend = false) {
        if (!text) return;
        const ctx = getSTContext();
        try {
            const execFn = ctx?.executeSlashCommands || ctx?.executeSlashCommand || (typeof window !== 'undefined' ? window.executeSlashCommands : null);
            if (typeof execFn === 'function') {
                if (autoSend) {
                    execFn(`/send ${text} | /trigger`);
                    return;
                }
                execFn(`/setinput ${text}`);
                return;
            }
        } catch (err) {
            console.warn('[Sigea world] Slash command fallback to DOM:', err);
        }

        if (typeof document !== 'undefined') {
            const input = document.getElementById('send_textarea');
            if (input) {
                const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
                if (setter) setter.call(input, text);
                else input.value = text;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                input.focus();
                if (autoSend) {
                    setTimeout(() => {
                        document.getElementById('send_but')?.click();
                    }, 100);
                }
            }
        }
    },

    resolveCortexApiConfig() {
        const presetName = String(userState.cortexApiPresetName || '').trim();
        let baseCfg = this.getApiConfig();
        if (presetName && Array.isArray(userState.apiPresets)) {
            const found = userState.apiPresets.find(p => p && p.name === presetName);
            if (found?.config) {
                baseCfg = { ...baseCfg, ...found.config };
            }
        }
        return baseCfg;
    },

    // --- Low-level standalone API transport (with auto reasoning_effort & safetySettings downgrade) ---
    async executeApiRequest(payloadMeta, { allowSafetyRetry = true, allowReasoningRetry = true, apiConfigOverride = null } = {}) {
        const cfg = apiConfigOverride ? { ...this.getApiConfig(), ...apiConfigOverride } : this.getApiConfig();
        const apiKey = String(cfg.apiKey || '').trim();
        if (!apiKey) {
            throw new Error('请先在「设置」页填写独立的 API Key');
        }

        const effType = payloadMeta.apiType === 'openai' ? 'openai' : (cfg.apiType === 'native' ? 'native' : 'openai');
        const rawBaseUrl = String(cfg.baseUrl || '').trim();
        const baseUrl = (rawBaseUrl || (effType === 'native' ? 'https://generativelanguage.googleapis.com' : '')).replace(/\/+$/, '');
        if (!baseUrl) {
            throw new Error('请先在「设置」页填写有效的 Base URL');
        }

        const model = String(cfg.model || '').trim();
        if (!model) {
            throw new Error('请先在「设置」页填写或拉取模型名称');
        }

        let fetchUrl = '';
        const fetchHeaders = { 'Content-Type': 'application/json' };
        let reqBody = payloadMeta.body;

        if (payloadMeta.apiType === 'openai') {
            const apiRoot = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
            fetchUrl = `${apiRoot}/chat/completions`;
            fetchHeaders.Authorization = `Bearer ${apiKey}`;
            fetchHeaders.Accept = 'text/event-stream, application/json';
            reqBody = { ...payloadMeta.body, stream: true };
        } else {
            let modelId = model;
            if (!modelId.startsWith('models/')) {
                modelId = `models/${modelId}`;
            }
            const cleanRoot = baseUrl.replace(/\/v1beta$/i, '');
            fetchUrl = `${cleanRoot}/v1beta/${modelId}:generateContent?key=${encodeURIComponent(apiKey)}`;
        }

        const response = await fetch(fetchUrl, {
            method: 'POST',
            headers: fetchHeaders,
            body: JSON.stringify(reqBody),
        });

        if (!response.ok) {
            const errText = await response.text().catch(() => '');
            // Auto-downgrade OpenAI reasoning_effort if upstream proxy/model rejects the field with HTTP 400
            if (
                allowReasoningRetry &&
                payloadMeta.apiType === 'openai' &&
                response.status === 400 &&
                payloadMeta.body &&
                payloadMeta.body.reasoning_effort !== undefined &&
                /reasoning_effort|unknown|unrecognized|extra_forbidden/i.test(errText)
            ) {
                const bodyWithoutReasoning = { ...payloadMeta.body };
                delete bodyWithoutReasoning.reasoning_effort;
                return this.executeApiRequest(
                    { ...payloadMeta, body: bodyWithoutReasoning },
                    { allowSafetyRetry, allowReasoningRetry: false, apiConfigOverride }
                );
            }
            // Auto-downgrade Google Native safetySettings from 5 categories to 4 if proxy rejects CIVIC_INTEGRITY
            if (
                allowSafetyRetry &&
                payloadMeta.apiType === 'native' &&
                response.status === 400 &&
                /CIVIC_INTEGRITY|safetySettings|harmCategory/i.test(errText)
            ) {
                const retryMeta = {
                    ...payloadMeta,
                    body: {
                        ...payloadMeta.body,
                        safetySettings: GOOGLE_SAFETY_CORE4,
                    },
                };
                return this.executeApiRequest(retryMeta, { allowSafetyRetry: false, allowReasoningRetry, apiConfigOverride });
            }
            throw new Error(`HTTP ${response.status}: ${errText.slice(0, 160) || response.statusText}`);
        }

        const contentType = response.headers.get('content-type') || '';
        let data;
        if (payloadMeta.apiType === 'openai') {
            try {
                data = await parseOpenAiStreamOrJsonResponse(response);
            } catch (parseErr) {
                throw new Error(parseErr?.message || `返回内容不是合法 SSE/JSON (${contentType || 'unknown'})`);
            }
        } else {
            const rawText = await response.text();
            if (rawText.trimStart().startsWith('<!DOCTYPE') || rawText.trimStart().toLowerCase().startsWith('<html')) {
                throw new Error('接口返回了 HTML 页面而非 JSON，请检查 Base URL 或反代路径');
            }
            try {
                data = JSON.parse(rawText);
            } catch {
                throw new Error(`返回内容不是合法 JSON (${contentType || 'unknown'})`);
            }
        }

        const finishReason = String(
            data?.candidates?.[0]?.finishReason
            || data?.choices?.[0]?.finish_reason
            || data?.promptFeedback?.blockReason
            || ''
        ).trim();
        if (/^(?:SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST|SPII|IMAGE_SAFETY|content_filter)$/i.test(finishReason)) {
            throw new SoftRefusalError();
        }

        const output = extractAndStripModelOutput(payloadMeta.apiType, data);
        if (!output) {
            throw new Error('模型返回为空，请检查模型名称或稍后重试');
        }

        return output;
    },

    /**
     * Soft-refusal watchdog: sends strictly 1 request by default (userState.autoRetryOnRefusal === false);
     * when user opts in (`autoRetryOnRefusal === true`), retries once with fresh Kunlun entropy seed.
     */
    async callWithRefusalWatchdog(payloadBuilderFn, { apiConfigOverride = null } = {}) {
        let lastPayload = null;
        const maxAttempts = userState.autoRetryOnRefusal === true ? 2 : 1;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            lastPayload = payloadBuilderFn(attempt);
            try {
                const reply = await this.executeApiRequest(lastPayload, { apiConfigOverride });
                if (!isSoftRefusalText(reply)) {
                    return { reply, payload: lastPayload };
                }
            } catch (err) {
                if (!(err instanceof SoftRefusalError)) {
                    throw err;
                }
            }
            if (attempt + 1 < maxAttempts) {
                console.warn(`[Sigea world] Soft refusal or safety finish detected on attempt ${attempt + 1}, re-rolling Kunlun entropy seed.`);
            }
        }
        throw new SoftRefusalError();
    },

    async fetchModels(cfgOverride = null) {
        const cfg = { ...this.getApiConfig(), ...(cfgOverride || {}) };
        const apiKey = String(cfg.apiKey || '').trim();
        const rawBaseUrl = String(cfg.baseUrl || '').trim();
        const baseUrl = (rawBaseUrl || (cfg.apiType === 'native' ? 'https://generativelanguage.googleapis.com' : '')).replace(/\/+$/, '');
        if (!apiKey) throw new Error('请先填写 API Key');
        if (!baseUrl) throw new Error('请先填写 Base URL');

        if (cfg.apiType === 'openai') {
            const apiRoot = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
            const resp = await fetch(`${apiRoot}/models`, {
                headers: { Authorization: `Bearer ${apiKey}` },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            const list = Array.isArray(data.data) ? data.data.map(m => m.id).filter(Boolean) : [];
            return [...new Set(list)].sort();
        }

        const cleanRoot = baseUrl.replace(/\/v1beta$/i, '');
        const resp = await fetch(`${cleanRoot}/v1beta/models?key=${encodeURIComponent(apiKey)}`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const list = Array.isArray(data.models)
            ? data.models.map(m => String(m.name || '').replace(/^models\//, '')).filter(Boolean)
            : [];
        return [...new Set(list)].sort();
    },

    async testConnection(cfgOverride = null) {
        await loadSigeaSeed();
        const prev = userState.apiConfig;
        if (cfgOverride) {
            userState.apiConfig = { ...this.getApiConfig(), ...cfgOverride };
        }
        try {
            const cfg = this.getApiConfig();
            const payload = buildKunlunRequestPayload({
                apiConfig: { ...cfg, maxTokens: 128 },
                allowSmallMaxTokens: true,
                taskType: 'tool',
                persona: getActivePersona(),
                profileText: 'Connection check',
                userInput: '请只回复两个字：联通',
                customTaskSystem: '只输出"联通"二字。',
                safetySettings: GOOGLE_SAFETY_FULL,
            });
            const reply = await this.executeApiRequest(payload);
            return { ok: true, reply: reply.slice(0, 80) };
        } catch (err) {
            return { ok: false, error: err.message };
        } finally {
            if (cfgOverride) userState.apiConfig = prev;
        }
    },

    async callRawTaskPrompt(userInput, { taskType = 'tool', customTaskSystem = '', personaOverride = null, contextLimit = 8, silentBusy = false, apiConfigOverride = null } = {}) {
        await loadSigeaSeed();
        const persona = personaOverride || getActivePersona();
        const resolved = await resolvePersonaProfile(persona);
        const userPersona = getUserPersona();
        const injectSt = userState.injectSTContext !== false;
        const stChatContext = injectSt && contextLimit > 0 ? getPurifiedChatContext(contextLimit, userState) : [];
        const sceneAnchors = injectSt ? extractSceneAnchors(stChatContext) : '';
        const innerWorldSummary = InnerWorldManager.getSummaryContext();
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);
        const theaterContext = getEffectiveTheaterContext(persona?.id);
        const effApiCfg = apiConfigOverride ? { ...this.getApiConfig(), ...apiConfigOverride } : this.getApiConfig();

        if (!silentBusy) this.setBusy(true);
        try {
            const { reply } = await this.callWithRefusalWatchdog(() => buildKunlunRequestPayload({
                apiConfig: effApiCfg,
                taskType,
                persona,
                profileText: resolved.text,
                userPersona,
                sceneAnchors,
                isPresent: false,
                perspectiveMode: userState.perspectiveMode || 'auto',
                theaterContext,
                stChatContext,
                memoryArchive: userState.memoryArchive || [],
                innerWorldSummary,
                extraWorldbookContext,
                userInput,
                customTaskSystem,
                safetySettings: GOOGLE_SAFETY_FULL,
            }), { apiConfigOverride: effApiCfg });
            return reply;
        } finally {
            if (!silentBusy) this.setBusy(false);
        }
    },

    // --- Floor Comment Trigger (Solo, Squad Cross-Talk 2~3, + Summon, Swipe Isolation, Concurrency Lock) ---
    async manualComment() {
        await loadSigeaSeed();
        const ctx = getSTContext();
        const chat = ctx?.chat || [];
        if (chat.length === 0) {
            this.notify('当前聊天室还没有可吐槽的楼层。', 'warning');
            return null;
        }

        let lastIdx = -1;
        for (let i = chat.length - 1; i >= 0; i--) {
            if (chat[i] && !chat[i].is_user && !chat[i].is_system) {
                lastIdx = i;
                break;
            }
        }
        if (lastIdx === -1) lastIdx = chat.length - 1;

        return this.triggerFloorComment(lastIdx, { isAuto: false });
    },

    async triggerFloorComment(
        mesId,
        {
            personaIdOverride = null,
            replaceCommentId = null,
            isAuto = false,
            replyToExistingFloorComments = false,
            seatModeOverride = null,
        } = {}
    ) {
        await loadSigeaSeed();
        const ctx = getSTContext();
        const chat = ctx?.chat || [];
        const targetIndex = parseInt(mesId, 10);
        if (Number.isNaN(targetIndex) || !chat[targetIndex]) {
            if (!isAuto) this.notify('未找到目标楼层，无法生成吐槽。', 'warning');
            return null;
        }

        const targetMsg = chat[targetIndex];
        if (targetMsg.is_system) return null;

        const rawTarget = String(targetMsg.mes || '');
        const cleanTarget = purifyMessage(rawTarget, userState);
        const swipeId = getCurrentFloorSwipeId(targetIndex);
        const lockKey = `${getCurrentChatKey()}:${targetIndex}:${swipeId}`;

        // 1. Concurrency lock (same floor + same swipe)
        if (this.floorInFlight.has(lockKey)) {
            if (!isAuto) this.notify('该楼层吐槽正在生成中，请稍候。', 'info');
            return null;
        }

        // 2. Auto-trigger strict dedupe & error/empty floor filter
        if (isAuto) {
            if (typeof document !== 'undefined' && document.hidden) return null;
            if (this.autoEvaluatedSwipes.has(lockKey)) return null;
            this.autoEvaluatedSwipes.add(lockKey);

            const existingOnSwipe = getFloorComments(targetIndex, { swipeId });
            if (existingOnSwipe.length > 0) return null;

            if (isErrorOrEmptyFloor(rawTarget, cleanTarget)) {
                return null;
            }
        } else if (!cleanTarget) {
            this.notify('该楼层净水后正文为空，已跳过。', 'warning');
            return null;
        }

        const dispatch = pickDispatchPersonas(cleanTarget, {
            overrideId: personaIdOverride,
            seatModeOverride,
        });
        const isSquadRun = !personaIdOverride && !replaceCommentId && dispatch.mode === 'squad' && dispatch.personas.length >= 2;

        const { paragraphs, numberedText } = numberParagraphs(cleanTarget);
        const injectSt = userState.injectSTContext !== false;
        const limit = Math.max(2, Math.min(20, parseInt(userState.contextMessageLimit, 10) || 8));
        const contextSlice = injectSt
            ? chat
                .slice(Math.max(0, targetIndex - limit + 1), targetIndex + 1)
                .filter(m => m && !m.is_system)
                .map(m => ({
                    name: m.is_user ? (ctx.name1 || m.name || 'User') : (m.name || ctx.name2 || 'Char'),
                    isUser: Boolean(m.is_user),
                    raw: m.mes || '',
                    message: purifyMessage(m.mes || '', userState),
                }))
                .filter(m => m.message)
            : [];

        const sceneAnchors = extractSceneAnchors(contextSlice);
        const userPersona = getUserPersona();
        const innerWorldSummary = InnerWorldManager.getSummaryContext();
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);
        const existingOnSwipe = replyToExistingFloorComments
            ? getFloorComments(targetIndex, { swipeId })
            : [];

        this.floorInFlight.add(lockKey);
        this.syncTopStatusPopup();
        this.setBusy(true);
        CommentRenderer.setFloorLoading(targetIndex, true);

        try {
            if (isSquadRun) {
                const squadPersonas = dispatch.personas.slice(0, 3);
                const resolvedList = await Promise.all(squadPersonas.map(p => resolvePersonaProfile(p)));
                const squadProfiles = resolvedList.map(r => r.text);
                const modeBadgeMap = {};
                let anyPresent = false;
                for (const p of squadPersonas) {
                    const pr = isPersonaPresentInText(p, cleanTarget);
                    if (pr.present) anyPresent = true;
                    modeBadgeMap[p.id] = p.source === 'lilith' ? '第四面墙' : (pr.present ? '在场心声' : '围观席');
                }
                const theaterContext = getEffectiveTheaterContext(squadPersonas[0]?.id);

                const piggybackCount = (userState.enableDynamicPool === true && userState.cortexPiggybackOnComment !== false)
                    ? Math.max(1, Math.min(50, parseInt(userState.dynamicPoolCount, 10) || 6))
                    : 0;

                const { reply } = await this.callWithRefusalWatchdog(() => buildKunlunRequestPayload({
                    apiConfig: this.getApiConfig(),
                    taskType: 'squad_comment',
                    persona: squadPersonas[0],
                    squadPersonas,
                    squadProfiles,
                    userPersona,
                    sceneAnchors,
                    isPresent: anyPresent,
                    perspectiveMode: userState.perspectiveMode || 'auto',
                    theaterContext,
                    stChatContext: contextSlice,
                    memoryArchive: userState.memoryArchive || [],
                    innerWorldSummary,
                    extraWorldbookContext,
                    targetFloorText: cleanTarget,
                    targetFloorId: targetIndex,
                    targetNumberedText: numberedText,
                    existingFloorComments: existingOnSwipe,
                    bubbleStyleMode: userState.bubbleStyleMode || 'subtext',
                    cortexPiggybackCount: piggybackCount,
                    safetySettings: GOOGLE_SAFETY_FULL,
                }));

                const piggyRes = extractAndApplyCortexPiggyback(reply, this.ui, { personaId: squadPersonas[0]?.id });
                const comments = parseSquadCommentOutput(piggyRes.cleanedReply, squadPersonas, {
                    paragraphs,
                    userName: userPersona?.name,
                    swipeId,
                    modeBadgeMap,
                });

                if (comments.length === 0) {
                    throw new Error('围观席解析结果为空，请重试');
                }

                const savedComments = [];
                for (const cObj of comments) {
                    const saved = addFloorComment(targetIndex, cObj);
                    if (saved) savedComments.push(saved);
                    recordRecentPersona(cObj.personaId);

                    const pRef = squadPersonas.find(p => p.id === cObj.personaId);
                    if (pRef && isStatModeEnabledFor(pRef)) {
                        if (cObj.deltaF) updateFavor(cObj.deltaF, null, pRef.id);
                        if (cObj.deltaS) updateSanity(cObj.deltaS, null, pRef.id);
                    }
                }

                CommentRenderer.renderFloorById(targetIndex);
                for (const sc of savedComments) {
                    if (sc.deltaF || sc.deltaS) {
                        CommentRenderer.showStatFloatOnFloor(targetIndex, sc.id, sc.deltaF, sc.deltaS);
                        if (sc.personaId === userState.activePersona) {
                            this.ui?.showHeaderStatFloat?.(sc.deltaF, sc.deltaS);
                        }
                    }
                }
                this.ui?.refreshHeaderStats?.();
                this.ui?.updateOrbEmotion?.(savedComments[0]?.emotion || 'normal');
                const names = savedComments.map(c => c.personaName).join(' · ');
                this.notify(`围观席（${names}）已同楼接话`, 'success');
                return savedComments;
            }

            // Single-persona floor comment
            const persona = dispatch.personas[0] || getActivePersona();
            const presence = isPersonaPresentInText(persona, cleanTarget);
            const resolved = await resolvePersonaProfile(persona);
            const theaterContext = getEffectiveTheaterContext(persona?.id);

            const piggybackCount = (userState.enableDynamicPool === true && userState.cortexPiggybackOnComment !== false)
                ? Math.max(1, Math.min(50, parseInt(userState.dynamicPoolCount, 10) || 6))
                : 0;

            const { reply, payload } = await this.callWithRefusalWatchdog(() => buildKunlunRequestPayload({
                apiConfig: this.getApiConfig(),
                taskType: 'floor_comment',
                persona,
                profileText: resolved.text,
                userPersona,
                sceneAnchors,
                isPresent: presence.present,
                perspectiveMode: userState.perspectiveMode || 'auto',
                theaterContext,
                stChatContext: contextSlice,
                memoryArchive: userState.memoryArchive || [],
                innerWorldSummary,
                extraWorldbookContext,
                targetFloorText: cleanTarget,
                targetFloorId: targetIndex,
                targetNumberedText: numberedText,
                existingFloorComments: existingOnSwipe,
                bubbleStyleMode: userState.bubbleStyleMode || 'subtext',
                cortexPiggybackCount: piggybackCount,
                safetySettings: GOOGLE_SAFETY_FULL,
            }));

            const piggyRes = extractAndApplyCortexPiggyback(reply, this.ui, { personaId: persona.id });
            const commentObj = parseCommentOutput(piggyRes.cleanedReply, persona, {
                id: replaceCommentId || undefined,
                modeBadge: payload.perspective.modeBadge,
                paragraphs,
                userName: userPersona?.name,
                swipeId,
            });

            if (isStatModeEnabledFor(persona)) {
                if (commentObj.deltaF) updateFavor(commentObj.deltaF, null, persona.id);
                if (commentObj.deltaS) updateSanity(commentObj.deltaS, null, persona.id);
                this.ui?.refreshHeaderStats?.();
            }

            let savedObj = commentObj;
            if (replaceCommentId) {
                replaceFloorComment(targetIndex, replaceCommentId, commentObj);
            } else {
                savedObj = addFloorComment(targetIndex, commentObj) || commentObj;
            }

            recordRecentPersona(persona.id);
            CommentRenderer.renderFloorById(targetIndex);
            if (savedObj.deltaF || savedObj.deltaS) {
                CommentRenderer.showStatFloatOnFloor(targetIndex, savedObj.id, savedObj.deltaF, savedObj.deltaS);
                if (persona.id === userState.activePersona) {
                    this.ui?.showHeaderStatFloat?.(savedObj.deltaF, savedObj.deltaS);
                }
            }
            this.ui?.updateOrbEmotion?.(savedObj.emotion);
            this.notify(`${persona.name}（${savedObj.modeBadge}）已发表吐槽`, 'success');
            return savedObj;
        } catch (err) {
            if (err?.isSoftRefusal) {
                this.notify(err.message, 'warning');
                return null;
            }
            console.error('[Sigea world] triggerFloorComment error:', err);
            if (!isAuto) {
                this.notify(`吐槽生成失败：${err.message}`, 'error');
            }
            return null;
        } finally {
            this.floorInFlight.delete(lockKey);
            this.syncTopStatusPopup();
            this.setBusy(false);
            CommentRenderer.setFloorLoading(targetIndex, false);
        }
    },

    // --- In-Thread Bubble Reply (💬 回嘴) ---
    async replyToFloorComment(mesId, commentId, replyText) {
        await loadSigeaSeed();
        const trimmed = String(replyText || '').trim();
        if (!trimmed) return null;

        const ctx = getSTContext();
        const chat = ctx?.chat || [];
        const targetIndex = parseInt(mesId, 10);
        if (Number.isNaN(targetIndex) || !chat[targetIndex]) return null;

        const allFloorComments = getFloorComments(targetIndex);
        const parentComment = allFloorComments.find(c => c && c.id === commentId);
        if (!parentComment) return null;

        const persona = getPersonaById(parentComment.personaId, { strict: true }) || getActivePersona();
        const userPersona = getUserPersona();
        const resolved = await resolvePersonaProfile(persona);
        const cleanTarget = purifyMessage(chat[targetIndex].mes || '', userState);
        const theaterContext = getEffectiveTheaterContext(persona?.id);
        const presence = isPersonaPresentInText(persona, cleanTarget);
        const innerWorldSummary = InnerWorldManager.getSummaryContext();
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);

        const limit = Math.max(2, Math.min(12, parseInt(userState.contextMessageLimit, 10) || 6));
        const contextSlice = userState.injectSTContext !== false
            ? chat
                .slice(Math.max(0, targetIndex - limit + 1), targetIndex + 1)
                .filter(m => m && !m.is_system)
                .map(m => ({
                    name: m.is_user ? (ctx.name1 || m.name || 'User') : (m.name || ctx.name2 || 'Char'),
                    isUser: Boolean(m.is_user),
                    raw: m.mes || '',
                    message: purifyMessage(m.mes || '', userState),
                }))
                .filter(m => m.message)
            : [];
        const sceneAnchors = extractSceneAnchors(contextSlice);

        this.replyInFlightCount = Number(this.replyInFlightCount || 0) + 1;
        this.syncTopStatusPopup();
        this.setBusy(true);
        try {
            const { reply } = await this.callWithRefusalWatchdog((attempt) => buildKunlunRequestPayload({
                apiConfig: this.getApiConfig(),
                taskType: 'bubble_reply',
                persona,
                profileText: resolved.text,
                userPersona,
                sceneAnchors,
                isPresent: presence.present,
                perspectiveMode: userState.perspectiveMode || 'auto',
                theaterContext,
                // 2nd-stage refusal retry: strip heavy story floors & replace targetFloorText with compact sceneAnchors
                stChatContext: attempt === 1 ? [] : contextSlice,
                memoryArchive: userState.memoryArchive || [],
                innerWorldSummary: attempt === 1 ? '' : innerWorldSummary,
                extraWorldbookContext: attempt === 1 ? '' : extraWorldbookContext,
                targetFloorText: attempt === 1
                    ? (sceneAnchors || '（前序章节上下文已精简，请严格依据上方追评记录与指令作答）')
                    : cleanTarget,
                targetFloorId: targetIndex,
                parentComment,
                userInput: trimmed,
                safetySettings: GOOGLE_SAFETY_FULL,
            }));

            const parsed = parseCommentOutput(reply, persona, {
                userName: userPersona?.name,
            });
            const combinedReply = [
                parsed.inner ? `(💭 ${parsed.inner})` : '',
                parsed.action ? `*${parsed.action}*` : '',
                parsed.speech,
            ].filter(Boolean).join('\n');

            addCommentReply(targetIndex, commentId, { role: 'user', text: trimmed });
            const assistantRec = addCommentReply(targetIndex, commentId, {
                role: 'assistant',
                text: combinedReply || parsed.speech,
                personaName: persona.name,
                emotion: parsed.emotion,
            });

            if (isStatModeEnabledFor(persona)) {
                if (parsed.deltaF) updateFavor(parsed.deltaF, null, persona.id);
                if (parsed.deltaS) updateSanity(parsed.deltaS, null, persona.id);
                this.ui?.refreshHeaderStats?.();
            }

            CommentRenderer.renderFloorById(targetIndex);
            if (parsed.deltaF || parsed.deltaS) {
                CommentRenderer.showStatFloatOnFloor(targetIndex, commentId, parsed.deltaF, parsed.deltaS);
                if (persona.id === userState.activePersona) {
                    this.ui?.showHeaderStatFloat?.(parsed.deltaF, parsed.deltaS);
                }
            }
            return assistantRec;
        } catch (err) {
            // Do NOT re-render the floor DOM on failure so the open reply input preserves what the user typed
            if (typeof document !== 'undefined') {
                const cardEl = document.querySelector(`.sigea-world-comment-card[data-mes-id="${targetIndex}"][data-comment-id="${commentId}"] .lilith-chat-ui`);
                cardEl?.classList.remove('is-loading');
            }
            if (err?.isSoftRefusal) {
                this.notify(err.message, 'warning');
                return null;
            }
            this.notify(`追评回复失败：${err.message}`, 'error');
            return null;
        } finally {
            this.replyInFlightCount = Math.max(0, Number(this.replyInFlightCount || 1) - 1);
            this.syncTopStatusPopup();
            this.setBusy(false);
        }
    },

    // --- Panel Private Chat (with purified ST context, theater state, optional quoted comment, & refusal watchdog) ---
    async sendPanelMessage(text, { quotedComment = null } = {}) {
        await loadSigeaSeed();
        const trimmed = String(text || '').trim();
        if (!trimmed) return null;

        const persona = getActivePersona();
        const userPersona = getUserPersona();
        const resolved = await resolvePersonaProfile(persona);
        const theaterContext = getEffectiveTheaterContext(persona?.id);

        const injectSt = userState.injectSTContext !== false;
        const limit = Math.max(2, Math.min(20, parseInt(userState.contextMessageLimit, 10) || 8));
        const stChatContext = injectSt ? getPurifiedChatContext(limit, userState) : [];
        const sceneAnchors = injectSt ? extractSceneAnchors(stChatContext) : '';
        const latestClean = stChatContext.length > 0 ? stChatContext[stChatContext.length - 1].message : '';
        const presence = isPersonaPresentInText(persona, latestClean);
        const innerWorldSummary = InnerWorldManager.getSummaryContext();
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);

        const historySnapshot = [...panelChatHistory];
        const userDisplay = quotedComment
            ? `> [引用第 #${quotedComment.mesId ?? '?'} 楼 · ${quotedComment.personaName || persona.name}]: ${String(quotedComment.speech || '').slice(0, 80)}\n${trimmed}`
            : trimmed;
        const pendingUserRec = { role: 'user', content: userDisplay, ts: Date.now() };
        panelChatHistory.push(pendingUserRec);
        saveChat();
        this.ui?.renderChatMessages?.();

        this.setBusy(true);
        try {
            const { reply, payload } = await this.callWithRefusalWatchdog((attempt) => buildKunlunRequestPayload({
                apiConfig: this.getApiConfig(),
                taskType: 'panel_chat',
                persona,
                profileText: resolved.text,
                userPersona,
                sceneAnchors,
                isPresent: presence.present,
                perspectiveMode: userState.perspectiveMode || 'auto',
                theaterContext,
                // 2nd-stage refusal retry: drop heavy story floors while preserving sceneAnchors & recent panelHistory
                stChatContext: attempt === 1 ? [] : stChatContext,
                memoryArchive: userState.memoryArchive || [],
                innerWorldSummary: attempt === 1 ? '' : innerWorldSummary,
                extraWorldbookContext: attempt === 1 ? '' : extraWorldbookContext,
                panelHistory: attempt === 1 ? historySnapshot.slice(-6) : historySnapshot,
                quotedComment,
                userInput: trimmed,
                safetySettings: GOOGLE_SAFETY_FULL,
            }));

            const parsed = parseCommentOutput(reply, persona, {
                modeBadge: payload.perspective.modeBadge,
                userName: userPersona?.name,
            });

            if (isStatModeEnabledFor(persona)) {
                if (parsed.deltaF) updateFavor(parsed.deltaF);
                if (parsed.deltaS) updateSanity(parsed.deltaS);
                this.ui?.refreshHeaderStats?.();
                if (parsed.deltaF || parsed.deltaS) {
                    this.ui?.showHeaderStatFloat?.(parsed.deltaF, parsed.deltaS);
                }
            }

            const displayBody = [
                parsed.status ? `[🩸 Status: ${parsed.status}]` : '',
                parsed.inner ? `(💭 ${parsed.inner})` : '',
                parsed.action ? `*${parsed.action}*` : '',
                parsed.speech,
            ].filter(Boolean).join('\n');

            panelChatHistory.push({
                role: 'assistant',
                content: displayBody,
                emotion: parsed.emotion,
                personaId: persona.id,
                ts: Date.now(),
            });
            saveChat();
            recordRecentPersona(persona.id);

            this.ui?.renderChatMessages?.();
            this.ui?.updateOrbEmotion?.(parsed.emotion);

            if (panelChatHistory.length >= MAX_HISTORY_TRIGGER) {
                this.summarizeMemory(false).catch(() => {});
            }

            return displayBody;
        } catch (err) {
            // Lossless rollback: remove orphaned pending user message and restore draft + quote banner
            const idx = panelChatHistory.lastIndexOf(pendingUserRec);
            if (idx >= 0) {
                panelChatHistory.splice(idx, 1);
                saveChat();
                this.ui?.renderChatMessages?.();
            }
            if (typeof document !== 'undefined') {
                const inputEl = document.getElementById('lilith-chat-input');
                if (inputEl && !String(inputEl.value || '').trim()) {
                    inputEl.value = trimmed;
                }
            }
            if (quotedComment) {
                this.ui?.restorePendingQuote?.(quotedComment);
            }

            if (err?.isSoftRefusal) {
                this.notify(err.message, 'warning');
                return null;
            }
            console.error('[Sigea world] sendPanelMessage error:', err);
            this.notify(`发送失败：${err.message}`, 'error');
            return null;
        } finally {
            this.setBusy(false);
        }
    },

    // --- 🔥 Erotic Tension Draft Expansion (瑟瑟魔改) ---
    async polishEroticDraft(draftText) {
        await loadSigeaSeed();
        const raw = String(draftText || '').trim();
        if (!raw) throw new Error('草稿内容为空');

        const persona = getActivePersona();
        const userPersona = getUserPersona();
        const resolved = await resolvePersonaProfile(persona);
        const theaterContext = getEffectiveTheaterContext(persona?.id);
        const injectSt = userState.injectSTContext !== false;
        const stChatContext = injectSt ? getPurifiedChatContext(8, userState) : [];
        const sceneAnchors = extractSceneAnchors(stChatContext);

        this.setBusy(true);
        try {
            const { reply } = await this.callWithRefusalWatchdog((attempt) => buildKunlunRequestPayload({
                apiConfig: this.getApiConfig(),
                taskType: 'polish_erotic',
                persona,
                profileText: resolved.text,
                userPersona,
                sceneAnchors,
                theaterContext,
                // 2nd-stage refusal retry: drop heavy story floors while preserving sceneAnchors & fresh roll entropy
                stChatContext: attempt === 1 ? [] : stChatContext,
                userInput: raw,
                safetySettings: GOOGLE_SAFETY_FULL,
            }));
            return reply.trim();
        } finally {
            this.setBusy(false);
        }
    },

    // --- Memory Consolidation ---
    async summarizeMemory(force = false) {
        if (!force && panelChatHistory.length < MAX_HISTORY_TRIGGER) return null;
        const cutLen = Math.max(0, panelChatHistory.length - HISTORY_KEEP);
        if (cutLen === 0) {
            if (force) this.notify('当前对话记录太短，无需压缩归档。', 'info');
            return null;
        }

        const toSummarize = panelChatHistory.slice(0, cutLen);
        const keep = panelChatHistory.slice(cutLen);
        const persona = getActivePersona();
        const userPersona = getUserPersona();
        const transcript = toSummarize
            .map(m => `${m.role === 'user' ? userPersona.name : persona.name}: ${m.content}`)
            .join('\n');

        try {
            const summary = await this.callRawTaskPrompt(transcript, {
                taskType: 'memory_internal',
                contextLimit: 0,
            });
            if (summary) {
                if (!Array.isArray(userState.memoryArchive)) userState.memoryArchive = [];
                userState.memoryArchive.push(summary.trim());
                userState.memorySummary = summary.trim();
                panelChatHistory.length = 0;
                panelChatHistory.push(...keep);
                saveChat();
                saveState();
                this.ui?.renderMemoryTab?.();
                this.notify('对话记忆已压缩归档。', 'success');
                return summary.trim();
            }
        } catch (err) {
            if (force) this.notify(`记忆归档失败：${err.message}`, 'error');
        }
        return null;
    },

    // --- Tactical Toolbox (3-mode style switcher: auto / lilith_orig / narrative) ---
    resolveEffectiveToolboxStyle(persona = null) {
        const mode = userState.toolboxStyleMode || 'auto';
        if (mode === 'lilith_orig') return 'lilith_orig';
        if (mode === 'narrative') return 'narrative';
        const p = persona || getActivePersona();
        return p?.source === 'lilith' ? 'lilith_orig' : 'narrative';
    },

    getToolboxPromptSpec(rawToolName, persona, userPersona, customInput = '') {
        const TOOL_ALIASES = {
            '替你回复': '替我回复',
            '催眠洗脑': '催眠暗示指令',
            '局势推演': '恶作剧推演',
            '废物体检报告': '深度性癖与表现体检报告',
            '人物深度剖析': '深度性癖与表现体检报告',
        };
        const toolName = TOOL_ALIASES[rawToolName] || rawToolName;
        const effectiveStyle = this.resolveEffectiveToolboxStyle(persona);
        const isOrig = effectiveStyle === 'lilith_orig';
        const pName = persona?.name || '莉莉丝';
        const uName = userPersona?.name || '用户';

        let customTaskSystem = '';
        let userPrompt = '';
        let isOptionCards = false;
        let contextLimit = 8;

        if (toolName === '局势嘲讽') {
            customTaskSystem = isOrig
                ? `你是恶魔系第四面墙观察者「${pName}」。对当前剧情局势和 ${uName} 的拙劣表现进行毫不留情的毒舌嘲讽与辛辣锐评（120–220 字，二次元中文口语，带嘲笑与恶趣味，不讲客套）。只输出点评正文。`
                : `以「${pName}」的口吻，对当前剧情局势和 ${uName} 的表现做一段辛辣、带个人情绪的点评（120–220 字）。只输出点评正文。`;
            userPrompt = '请点评最近的局势与玩家表现。';
        } else if (toolName === '找茬模式') {
            customTaskSystem = isOrig
                ? `以「${pName}」的毒舌恶魔口吻，精准揪出最近剧情里的逻辑硬伤、角色降智操作或 ${uName} 的蠢举动，逐条无情嘲笑（3–5 条，每条一句话，二次元毒舌口语）。`
                : `以「${pName}」的口吻，挑出最近剧情里的逻辑漏洞、前后矛盾或角色的蠢操作，逐条吐槽（3–5 条，每条一句话）。`;
            userPrompt = '请找出最近剧情的破绽。';
        } else if (toolName === '性癖羞辱') {
            customTaskSystem = isOrig
                ? `以「${pName}」的色孽魅魔/恶魔口吻，结合近期剧情里 ${uName} 暴露出的下流癖好、关注部位与xp倾向，对他进行露骨、辛辣又带色气挑逗的性癖羞辱（110–220 字，二次元中文口语）。`
                : `以「${pName}」的口吻，根据近期剧情里 ${uName} 反复表现出的偏好和口味，犀利地调侃他（100–200 字），保持角色人设。`;
            userPrompt = '请调侃玩家在剧情中暴露的偏好。';
        } else if (toolName === '替我回复') {
            isOptionCards = true;
            if (isOrig) {
                customTaskSystem = `你是原版莉莉丝恶魔战术代打助手。请结合当前玩家「${uName}」与上方近期剧情，以玩家第一人称视角（我）生成 3 条风格极端鲜明、可直接发送给酒馆的候选回复（每条 45–120 字，二次元鲜活中文口语 + 动作描写）。
严格按以下 3 行输出：
1. [高情商/魅惑] （极致撩人、高情商反杀、色气控场拉满的最佳回复）
2. [屑/恶趣味] （恶魔式嘴欠、坏心眼捉弄、搞心态整活的屑回复）
3. [直球/发情] （彻底放弃矜持、露骨直球发情、欲望拉满的猛攻回复）`;
            } else {
                customTaskSystem = `你是西吉亚现代自然叙事编剧助手。请结合当前玩家人设「${uName}」与上方近期剧情，以玩家第一人称视角（我）生成 3 条可直接发送给酒馆的候选回复。
要求：自然贴合现代书面与口语叙事质感，严禁红楼古风套词、修仙网文词与具象套路比喻；每条 45–120 字，动作神态与台词自然交织。
严格按以下 3 行输出：
1. [上策] （高情商 / 精准控场 / 张力拉满的最佳回复）
2. [中策] （稳健自然 / 顺势推进的常规回复）
3. [下策] （大胆挑衅 / 刻意拱火 / 戏剧反转的冒险回复）`;
            }
            userPrompt = '请结合当前剧情和玩家人设，生成三条候选输入。';
        } else if (toolName === '潜台词与盲区透视') {
            customTaskSystem = isOrig
                ? `以「${pName}」的恶魔毒舌透视眼，直接扒光刚才场上角色的虚伪面具与潜台词：
- 【内心那点肮脏算盘】：拆穿对方表面台词背后的真实意图与虚张声势
- 【软肋与发情开关】：点出对方此刻最容易被拿捏、破防或失控的弱点
- 【恶魔指点】：给 ${uName} 一句直击要害、带点坏心眼的应对建议`
                : `请严格以当前伴生角色「${pName}」的口吻与洞察视角，对刚才场上出场的 NPC 或对手做一次辛辣、精准的【潜台词与盲区透视】。
结构：
- 【言外之意】：拆穿对方表面台词背后的真实意图、虚张声势或防御机制
- 【情绪与破绽】：点出对方此刻未说出口的顾虑、软肋或情绪波动点
- 【我的建议】：给 ${uName} 一句贴合你人设风格的应对提示`;
            userPrompt = '请分析最近一两楼中在场角色的潜台词、真实动机与玩家可能忽略的盲区。';
        } else if (toolName === '恶作剧推演') {
            isOptionCards = true;
            if (isOrig) {
                customTaskSystem = `以玩家「${uName}」的第一人称（我）视角，基于当前剧情给出 3 条原版莉莉丝风格的恶作剧推进路线（每条 50–130 字，可直接发给酒馆推进剧情）：
严格按以下 3 行输出：
1. [作死/R18] （极端踩线、色胆包天、直接点燃R18修罗场的作死险招）
2. [正常] （一本正经、无聊但稳妥的常规推进）
3. [变态] （彻底释放XP、恶趣味爆棚、让人脸红破防的变态玩法）`;
            } else {
                customTaskSystem = `以玩家「${uName}」的第一人称行动视角，基于当前局势推演 3 条风格反差极强的下一步行动指令（每条 50–130 字，可直接作为输入发给酒馆推进剧情，禁止说教与古风套词）：
严格按以下 3 行输出：
1. [作死 / 越界R18] （大胆挑衅、踩线升温、直接把张力拉爆的险招）
2. [稳健推进] （顺势控场、自然推进剧情与关系的扎实选择）
3. [恶趣味 / 癖好拉满] （坏心眼捉弄、精准戳中对方反差或癖好的恶趣味玩法）`;
            }
            userPrompt = '请基于近期剧情生成三条鲜明对比的行动路线。';
        } else if (toolName === '强制福利事件') {
            isOptionCards = true;
            if (isOrig) {
                customTaskSystem = `你是原版莉莉丝恶魔福利触发器。请以玩家「${uName}」的第一人称（我）视角，顺着当前场景与在场成年角色，直接制造一段恶魔式 R18 恶搞幸运色狼福利事件（如衣扣崩裂爆衣、脚滑精准摔进对方怀里贴身紧压、液体泼湿贴肉透光、密闭角落失衡壁咚等具象火辣桥段，150–280 字）。
约束：不提供选项，直接写出完整可发送给酒馆的中文第一人称剧情段落，画面感与色气张力拉满。`;
            } else {
                customTaskSystem = `请以玩家「${uName}」第一人称视角，顺着当前场景与在场成年角色自然触发一段高张力、具象细腻的亲密/福利意外桥段（140–260 字，可直接填入输入框推进剧情）。严禁使用古风艳情套词与说教，直接输出剧情正文。`;
            }
            userPrompt = '请顺应当前场景直接写出一段可发送的剧情推进文本。';
        } else if (toolName === '催眠暗示指令') {
            if (!customInput.trim()) return { cancelled: true, toolName, effectiveStyle };
            customTaskSystem = '你是 SillyTavern 指令转换器。将用户的剧情微调/暗示意图转为一条精炼、可直接生效的 [System Note: ...] 隐藏导演指令（中文或双语），只输出这一条 [System Note: ...] 本身，不要加代码块或多余解释。';
            userPrompt = `意图：${customInput.trim()}`;
        } else if (toolName === '深度性癖与表现体检报告') {
            contextLimit = 80;
            if (isOrig) {
                const serial = `Loser-${String(Math.floor(100 + Math.random() * 900))}`;
                customTaskSystem = `请以「${pName}」的恶魔毒舌观察者口吻，深度翻查上方全部历史聊天记录，为 ${uName} 出具一份毫不留情、带性癖纯度打分与盖章评级的【废物体检报告】。
严格按以下栏目输出：
【📋 雄性生物观察与废物体检报告】
> 编号：${serial}
> 观察对象：${uName}
> 性癖 XP 鉴定：（精准罗列他在历史记录里暴露出的核心 XP 与癖好）
> 性癖纯度评分：（给出 0~100 分的具体纯度打分，例如 94/100，并附一行辛辣判词）
> 智商与操盘水平：（毒舌嘲讽他在近期剧情里的憨批或色令智昏操作）
> 危险等级：（如 S 级变态 / A 级发情生物 / 废柴杂鱼）
> 盖章认证：【（四到八字恶魔盖章结论，如：不可救药的纯血色批 / 认证废柴杂鱼）】
> ${pName}的最终评价：（以角色原声毒舌收尾点评）`;
            } else {
                const serial = `SG-${String(Math.floor(1000 + Math.random() * 9000))}`;
                customTaskSystem = `请严格保持「${pName}」的性格、观察视角与说话口吻，深度扫描上方所有已挂载的历史剧情记录，为 ${uName} 出具一份犀利、带私人情绪的【深度性癖与表现体检报告】。
严格包含以下固定栏目：
【📋 深度性癖与表现体检报告 · 编号 ${serial}】
- **观察对象**：${uName}
- **嗜好暴露度**：（结合历史记录中反复出现的交互偏好、关注部位、关系张力给出精准侧写与百分比）
- **惯用套路拆穿**：（点破他最常用来试探、掌控或推拉对方的招数）
- **高危破绽**：（指出最容易让他失控、动摇或被反向拿捏的软肋）
- **伴生私密评语**：（以「${pName}」的真实口吻收尾点评）`;
            }
            userPrompt = '请深度扫描最近历史剧情记录，输出完整的编号体检报告。';
        } else {
            return null;
        }

        return {
            toolName,
            effectiveStyle,
            customTaskSystem,
            userPrompt,
            isOptionCards,
            contextLimit,
            cancelled: false,
        };
    },

    async runTool(rawToolName, customInput = '') {
        await loadSigeaSeed();
        const persona = getActivePersona();
        const userPersona = getUserPersona();
        const spec = this.getToolboxPromptSpec(rawToolName, persona, userPersona, customInput);
        if (!spec) return null;
        if (spec.cancelled) return { type: 'cancelled' };

        const { toolName, effectiveStyle, customTaskSystem, userPrompt, isOptionCards, contextLimit } = spec;

        const reply = await this.callRawTaskPrompt(userPrompt, {
            taskType: 'tool',
            customTaskSystem,
            contextLimit,
        });

        if (toolName === '催眠暗示指令') {
            const cleanNote = reply.replace(/```[\s\S]*?```/g, s => s.replace(/```[a-z]*\n?|```/g, '')).trim();
            this.sendToSillyTavern(`${cleanNote}\n`, false);
            return { type: 'note', text: cleanNote, effectiveStyle };
        }

        if (isOptionCards) {
            if (toolName === '强制福利事件') {
                return {
                    type: 'options',
                    toolName,
                    effectiveStyle,
                    items: [{ tag: effectiveStyle === 'lilith_orig' ? '恶魔福利事件' : '剧情推进', content: reply.trim(), cost: 0 }],
                };
            }
            const lines = reply.split(/\r?\n/).map(l => l.trim()).filter(l => /^(?:\d+[\.\、\)]|\[)/.test(l));
            const items = (lines.length > 0 ? lines : [reply.trim()]).map(line => {
                const m = line.match(/(?:\d+[\.\、\)]\s*)?\[([^\]]+)\]\s*(.+)/);
                const tag = m ? m[1].trim() : '选项';
                const content = m ? m[2].trim() : line.replace(/^\d+[\.\、\)]\s*/, '').trim();
                let cost = 0;
                if (toolName === '替我回复') {
                    if (/上策|高情商|魅惑/.test(tag)) cost = -50;
                    else if (/中策|屑|恶趣味/.test(tag)) cost = -25;
                    else if (/下策|直球|发情/.test(tag)) cost = 10;
                }
                return { tag, content, cost };
            });
            return { type: 'options', toolName, effectiveStyle, items };
        }

        return { type: 'report', toolName, effectiveStyle, text: reply.trim() };
    },

    // --- Unobtrusive Dynamic Cortex Pool (🧠 大脑皮层 — zero idle API calls, piggybacks on floor comments, uncapped up to 200 items) ---
    clearDynamicPool() {
        userState.dynamicPool = { lastGenerated: 0, items: [] };
        saveState();
        this.ui?.renderCortexSnapshot?.();
        return true;
    },

    async generateDynamicPool({ force = false } = {}) {
        await loadSigeaSeed();
        if (this.dynamicPoolInFlight) return null;
        const cortexCfg = this.resolveCortexApiConfig();
        if (!force) {
            if (userState.enableDynamicPool !== true) return null;
            if (typeof document !== 'undefined' && document.hidden) return null;
            if (this.ui?.isLocked) return null;
            if (!String(cortexCfg?.apiKey || '').trim()) return null;
        }

        const persona = getActivePersona();
        const count = Math.max(1, Math.min(50, parseInt(userState.dynamicPoolCount, 10) || 6));
        const cSpec = buildCortexGenerationSpec(persona, count, {
            favorability: userState.favorability,
            sanity: userState.sanity,
        });
        const customTaskSystem = cSpec.customTaskSystem;

        this.dynamicPoolInFlight = true;
        this.syncTopStatusPopup();
        try {
            const reply = await this.callRawTaskPrompt(
                `请严格按上方配比（dialogue ${cSpec.dCount} 条 + event ${cSpec.eCount} 条，共 ${cSpec.total} 条）生成大脑皮层 JSON 数组。`,
                {
                    taskType: 'dynamic_pool',
                    customTaskSystem,
                    contextLimit: 12,
                    silentBusy: !force,
                    apiConfigOverride: cortexCfg,
                }
            );
            const tagOpts = { personaId: persona.id, chatKey: getCurrentChatKey() };
            const items = parseCortexJsonItems(reply, tagOpts);
            if (items.length === 0) throw new Error('皮层输出未解析到有效条目');

            const merged = appendDedupedCortexItems(items, this.ui, tagOpts);
            if (force) this.ui?.showBubble?.(`大脑皮层已追加 ${items.length} 条构思（池内共 ${merged.length} 条）。`, '#a78bfa');
            return items;
        } catch (err) {
            if (force) {
                this.notify(`皮层构思失败：${err.message}`, 'error');
            } else {
                console.warn('[Sigea world] Dynamic pool skipped:', err.message);
            }
            return null;
        } finally {
            this.dynamicPoolInFlight = false;
            this.syncTopStatusPopup();
        }
    },

    triggerGentleCortexEvent({ forcePreview = false } = {}) {
        const persona = getActivePersona();
        const currentChatKey = getCurrentChatKey();
        const allowPool = forcePreview || userState.enableDynamicPool === true;

        // Cross-chat & cross-persona isolation: prune stale items from other chats or personas
        // while keeping legacy items lacking personaId/chatKey 100% compatible.
        const rawPoolItems = Array.isArray(userState.dynamicPool?.items) ? userState.dynamicPool.items : [];
        const poolItems = rawPoolItems.filter(it => {
            if (!it || typeof it.text !== 'string' || !it.text.trim()) return false;
            if (it.personaId && persona?.id && it.personaId !== persona.id) return false;
            if (it.chatKey && it.chatKey !== 'default' && currentChatKey !== 'default' && it.chatKey !== currentChatKey) return false;
            return true;
        });
        if (poolItems.length !== rawPoolItems.length && userState.dynamicPool && Array.isArray(userState.dynamicPool.items)) {
            userState.dynamicPool.items = poolItems;
            saveState();
            this.ui?.renderCortexSnapshot?.();
        }

        // Restored original Lilith 8% chance of lucky_money (+10~60 FP) with persona-authentic lines
        if (allowPool && !forcePreview && (poolItems.length > 0 || userState.enableDynamicPool === true) && Math.random() < 0.08) {
            const gain = 10 + Math.floor(Math.random() * 51);
            userState.fatePoints = (Number(userState.fatePoints) || 0) + gain;
            saveState();
            this.ui?.updateFP?.(userState.fatePoints);
            this.ui?.showStatusChange?.(`+${gain} FP`, '#ffd700');
            this.ui?.showHeaderStatFloat?.(0, 0, `+${gain} FP`);
            const pKey = persona?.source === 'lilith' ? (persona.lilithKey || persona.id) : 'sigea';
            const luckyLines = {
                toxic:  `啧，地上掉的零碎命运点数（+${gain} FP）？便宜你了，杂鱼。`,
                wife:   `哎呀，替你把散落的命运点数收好啦（+${gain} FP），不许乱花哦~`,
                brat:   `噗，地上捡到 ${gain} 点 FP 都能开心成这样？杂鱼大叔真好打发~♡`,
                imouto: `哥、哥哥……我在角落里捡到了这个（+${gain} FP）……全都给你……`,
                meme:   `叮~ 触发野生地图掉落（+${gain} FP），这波血赚不亏。`,
                sigea:  `拾获零散命运残片（+${gain} FP）`,
            };
            const luckyText = luckyLines[pKey] || luckyLines.sigea;
            this.ui?.showBubble?.(`[突发事件]\n${luckyText}`, '#ffd700', 'special-event');
            return { type: 'lucky_money', gain, text: luckyText };
        }

        if (allowPool && poolItems.length > 0) {
            const pickIdx = Math.floor(Math.random() * poolItems.length);
            const pick = poolItems[pickIdx];
            if (pick?.text) {
                this.ui?.updateOrbEmotion?.(pick.emotion || 'normal');
                if (pick.type === 'event' || pick.type === 'moment') {
                    // Always consume when !forcePreview (even when only 1 item left); keep last 1 only on manual preview
                    if (!forcePreview || poolItems.length > 1) {
                        userState.dynamicPool.items.splice(pickIdx, 1);
                        saveState();
                        this.ui?.renderCortexSnapshot?.();
                    }
                    const dF = Math.max(-2, Math.min(2, parseInt(pick.deltaF, 10) || 0));
                    const dS = Math.max(-2, Math.min(2, parseInt(pick.deltaS, 10) || 0));
                    if (isStatModeEnabledFor(persona) && (dF || dS)) {
                        if (dF) updateFavor(dF);
                        if (dS) updateSanity(dS);
                        this.ui?.refreshHeaderStats?.();
                        this.ui?.showHeaderStatFloat?.(dF, dS);
                        this.ui?.showStatusChange?.(
                            `${dF ? `好感${dF > 0 ? '+' : ''}${dF} ` : ''}${dS ? `理智${dS > 0 ? '+' : ''}${dS}` : ''}`.trim(),
                            dF >= 0 ? '#00ff88' : '#ff0055'
                        );
                    }
                    this.ui?.showBubble?.(`[突发事件]\n${pick.text}`, '#bd00ff', 'special-event');
                    return { type: 'event', text: pick.text };
                }
                // Always consume dialogue on automatic/normal draw (even when poolItems.length === 1) to eliminate infinite repetition loop
                if (!forcePreview) {
                    userState.dynamicPool.items.splice(pickIdx, 1);
                    saveState();
                    this.ui?.renderCortexSnapshot?.();
                }
                this.ui?.showBubble?.(pick.text);
                return { type: 'dialogue', text: pick.text };
            }
        }

        if (forcePreview || !userState.hideAvatar || userState.enableDynamicPool === true) {
            const dialogues = Array.isArray(persona.idleDialogues) && persona.idleDialogues.length > 0
                ? persona.idleDialogues
                : [
                    `正在悄悄盯着这边的动静，别以为我没看见你刚才的小动作。`,
                    `这出戏发展得倒是越来越有意思了……先记在账上。`,
                ];
            const line = dialogues[Math.floor(Math.random() * dialogues.length)];
            if (forcePreview) {
                this.ui?.showBubble?.(`[突发事件]\n${line}`, '#bd00ff', 'special-event');
            } else {
                this.ui?.showBubble?.(line);
            }
            return { type: 'idle', text: line };
        }
        return null;
    },

    // --- Fate Points Gacha ---
    gachaSystem: {
        calculateTiers(count) {
            const results = [];
            for (let i = 0; i < count; i++) {
                const rand = Math.random() * 100;
                let selected = 'mortal';
                let sum = 0;
                for (const [key, val] of Object.entries(GACHA_CONFIG.tiers)) {
                    sum += val.prob;
                    if (rand <= sum) {
                        selected = key;
                        break;
                    }
                }
                results.push(selected);
            }
            return results.sort((a, b) => GACHA_CONFIG.tiers[a].prob - GACHA_CONFIG.tiers[b].prob);
        },

        async doPull(count = 1) {
            const totalCost = count * GACHA_CONFIG.cost;
            if ((userState.fatePoints || 0) < totalCost) {
                throw new Error(`命运点数不足（需要 ${totalCost} FP，当前 ${userState.fatePoints || 0} FP）`);
            }

            userState.fatePoints -= totalCost;
            saveState();

            const tiers = this.calculateTiers(count);
            const tierDesc = tiers.map((t, i) => {
                const info = GACHA_CONFIG.tiers[t];
                return `Item ${i + 1}: [${info.name}] (${info.power})`;
            }).join('\n');

            const customTaskSystem = `你是西吉亚与幻想世界命运盲盒生成器。根据给定的阶位清单生成对应数量的道具（武器装备、炼金魔药、魔法饰品、一次性卷轴、战技手札、成人情趣炼金道具或特殊服饰）。
要求：
- 严格匹配阶位强度；凡阶为日常物品，史诗/半神阶必须具备鲜明规则级效果。
- 禁用修仙网文词，一律使用魔药/炼金造物/魔装/战技手札等自然奇幻命名。
- 严格只返回 JSON 数组：[{"name":"名称","desc":"类别：[类型] | 效果与细节描写"}]`;

            let items;
            try {
                const reply = await assistantManager.callRawTaskPrompt(
                    `请按以下阶位生成 ${count} 件物品，只返回 JSON 数组：\n${tierDesc}`,
                    { taskType: 'tool', customTaskSystem, contextLimit: 4 }
                );
                const start = reply.indexOf('[');
                const end = reply.lastIndexOf(']');
                const jsonStr = start !== -1 && end !== -1 ? reply.slice(start, end + 1) : reply;
                const parsed = JSON.parse(jsonStr);
                items = tiers.map((tier, idx) => ({
                    tier,
                    info: GACHA_CONFIG.tiers[tier],
                    name: parsed[idx]?.name || '未知遗物',
                    desc: parsed[idx]?.desc || '铭文磨损，尚待鉴定。',
                }));
            } catch (err) {
                userState.fatePoints += totalCost;
                saveState();
                throw err;
            }

            if (!Array.isArray(userState.gachaInventory)) userState.gachaInventory = [];
            userState.gachaInventory.push(...items);
            saveState();
            return items;
        },

        claimRewards() {
            const inv = Array.isArray(userState.gachaInventory) ? userState.gachaInventory : [];
            if (inv.length === 0) return false;
            const lines = inv.map(i => `- [${i.info?.name || '未知'}] ${i.name}：${i.desc}`).join('\n');
            const text = `=== 命运抽卡物资清单 ===\n${lines}\n========================`;
            assistantManager.sendToSillyTavern(text, false);
            userState.gachaInventory = [];
            saveState();
            return true;
        },
    },

    // --- Luker Background-Aware Idle Heartbeat (Strictly pauses when document.hidden) ---
    startHeartbeat() {
        this.stopHeartbeat();
        if (typeof document === 'undefined') return;

        this.activityAbortController = new AbortController();
        const signal = this.activityAbortController.signal;
        const touch = () => {
            this.lastActivityTime = Date.now();
            this.isIdleTriggered = false;
        };
        ['pointerdown', 'keydown', 'scroll'].forEach(evt => {
            document.addEventListener(evt, touch, { passive: true, signal });
        });

        this.resumeHeartbeatTimer();
    },

    /**
     * Single heartbeat tick evaluator (exposed for deterministic unit testing).
     * v4.1.0 Iron Rule:
     * - ZERO background timed API calls (never calls generateDynamicPool on idle/interval).
     * - Local cache pool bubbles ONLY fire while user is actively reading/interacting (lastActivityTime <= 120s),
     *   visible, enableDynamicPool === true, !isBusy, !hasOpenBubble, and 180s cooldown satisfied.
     * - Leaving the phone idle on a desk triggers strictly 0 API calls and 0 idle popups.
     */
    evaluateHeartbeatTick({ now = Date.now(), randomVal = null } = {}) {
        const isVisible = typeof document === 'undefined'
            ? true
            : (!document.hidden && (document.visibilityState === undefined || document.visibilityState === 'visible'));
        if (!isVisible) return 'hidden';
        if (this.ui?.isLocked) return 'locked';
        this.heartbeatCounter += 1;

        // Active user gate: if screen untouched for > 2 minutes, strictly 0 popups & 0 API calls
        const idleMs = now - this.lastActivityTime;
        if (idleMs > 120000) {
            return 'idle_silent';
        }

        const hasOpenBubble = typeof document !== 'undefined' && Boolean(document.getElementById('lilith-bubble-cn'));
        const cooldownMs = 180000; // 180s cooldown between proactive cortex bubbles
        const poolItems = Array.isArray(userState.dynamicPool?.items) ? userState.dynamicPool.items : [];

        // Active reading/chatting low-probability peeking bubble from local pool (zero network calls)
        if (
            userState.enableDynamicPool === true &&
            !this.isBusy &&
            !hasOpenBubble &&
            (poolItems.length > 0 || !userState.hideAvatar) &&
            (now - this.lastCortexBubbleTime >= cooldownMs)
        ) {
            const intervalSec = Math.max(10, Math.min(60, Number(userState.dynamicPoolInterval) || 20)) * 60;
            const totalChecks = Math.max(12, intervalSec / 10);
            const targetCount = Math.max(2, Math.min(12, Number(userState.dynamicPoolCount) || 6));
            const chanceFactor = Math.max(0, Math.min(100, Number(userState.dynamicPoolTriggerChance) ?? 80)) / 100;
            const perTickChance = Math.min(0.35, Math.max(0.015, (targetCount / totalChecks) * chanceFactor * 2.2));
            const roll = randomVal !== null ? randomVal : Math.random();
            if (chanceFactor > 0 && roll < perTickChance) {
                this.lastCortexBubbleTime = now;
                this.triggerGentleCortexEvent();
                return 'reading_bubble';
            }
        }

        return 'noop';
    },

    resumeHeartbeatTimer() {
        if (this.heartbeatTimer) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        this.heartbeatTimer = setInterval(() => {
            this.evaluateHeartbeatTick();
        }, 10000);
    },

    pauseHeartbeatTimer() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    },

    stopHeartbeat() {
        this.pauseHeartbeatTimer();
        if (this.activityAbortController) {
            this.activityAbortController.abort();
            this.activityAbortController = null;
        }
    },
};
