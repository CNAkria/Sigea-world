// modules/assistant_manager.js — Standalone API client, floor comments, panel chat, tactical tools, gacha & heartbeat

import {
    GACHA_CONFIG,
    MAX_HISTORY_TRIGGER,
    HISTORY_KEEP,
} from './config.js';
import {
    userState,
    saveState,
    saveChat,
    panelChatHistory,
    updateFavor,
    updateSanity,
    getSTContext,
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
    getActivePersona,
    getPersonaById,
    isPersonaPresentInText,
    pickDispatchPersona,
    isStatModeEnabledFor,
} from './persona.js';
import {
    buildKunlunRequestPayload,
    extractAndStripModelOutput,
    GOOGLE_SAFETY_FULL,
    GOOGLE_SAFETY_CORE4,
} from './jailbreak.js';
import {
    CommentRenderer,
    parseCommentOutput,
    addFloorComment,
    replaceFloorComment,
} from './comment_renderer.js';
import { InnerWorldManager } from './inner_world_manager.js';
import { AudioSys } from './audio.js';

export const assistantManager = {
    ui: null, // Bound by UIManager / index.js
    isBusy: false,
    heartbeatTimer: null,
    heartbeatCounter: 0,
    lastActivityTime: Date.now(),
    isIdleTriggered: false,
    activityAbortController: null,

    bindUI(uiRef) {
        this.ui = uiRef;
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

    getApiConfig() {
        return userState.apiConfig || {
            apiType: 'native',
            baseUrl: 'https://generativelanguage.googleapis.com',
            apiKey: '',
            model: 'gemini-2.5-flash',
            temperature: 1.0,
            maxTokens: 4096,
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

    // --- Low-level standalone API transport (no permanent circuit breaker!) ---
    async executeApiRequest(payloadMeta, { allowSafetyRetry = true } = {}) {
        const cfg = this.getApiConfig();
        const apiKey = String(cfg.apiKey || '').trim();
        if (!apiKey) {
            throw new Error('请先在「设置」页填写独立的 API Key');
        }

        const baseUrl = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
        if (!baseUrl) {
            throw new Error('请先在「设置」页填写有效的 Base URL');
        }

        const model = String(cfg.model || '').trim();
        if (!model) {
            throw new Error('请先在「设置」页填写或拉取模型名称');
        }

        let fetchUrl = '';
        let fetchHeaders = { 'Content-Type': 'application/json' };

        if (payloadMeta.apiType === 'openai') {
            const apiRoot = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
            fetchUrl = `${apiRoot}/chat/completions`;
            fetchHeaders.Authorization = `Bearer ${apiKey}`;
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
            body: JSON.stringify(payloadMeta.body),
        });

        if (!response.ok) {
            const errText = await response.text().catch(() => '');
            // Auto-degrade Google Native safetySettings from 5 categories to 4 if proxy rejects CIVIC_INTEGRITY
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
                return this.executeApiRequest(retryMeta, { allowSafetyRetry: false });
            }
            throw new Error(`HTTP ${response.status}: ${errText.slice(0, 160) || response.statusText}`);
        }

        const contentType = response.headers.get('content-type') || '';
        const rawText = await response.text();
        if (rawText.trimStart().startsWith('<!DOCTYPE') || rawText.trimStart().toLowerCase().startsWith('<html')) {
            throw new Error('接口返回了 HTML 页面而非 JSON，请检查 Base URL 或反代路径');
        }

        let data;
        try {
            data = JSON.parse(rawText);
        } catch {
            throw new Error(`返回内容不是合法 JSON (${contentType || 'unknown'})`);
        }

        const output = extractAndStripModelOutput(payloadMeta.apiType, data);
        if (!output) {
            const finishReason = data?.candidates?.[0]?.finishReason || data?.choices?.[0]?.finish_reason || '';
            if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT') {
                throw new Error(`模型上游返回安全拦截 (${finishReason})，可尝试切换模型或重试`);
            }
            throw new Error('模型返回为空，请检查模型名称或稍后重试');
        }

        return output;
    },

    async fetchModels(cfgOverride = null) {
        const cfg = { ...this.getApiConfig(), ...(cfgOverride || {}) };
        const apiKey = String(cfg.apiKey || '').trim();
        const baseUrl = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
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
        const prev = userState.apiConfig;
        if (cfgOverride) {
            userState.apiConfig = { ...this.getApiConfig(), ...cfgOverride };
        }
        try {
            const cfg = this.getApiConfig();
            const payload = buildKunlunRequestPayload({
                apiConfig: { ...cfg, maxTokens: 128 },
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

    async callRawTaskPrompt(userInput, { taskType = 'tool', customTaskSystem = '', personaOverride = null, contextLimit = 8 } = {}) {
        const persona = personaOverride || getActivePersona();
        const resolved = await resolvePersonaProfile(persona);
        const userPersona = getUserPersona();
        const injectSt = userState.injectSTContext !== false;
        const stChatContext = injectSt ? getPurifiedChatContext(contextLimit, userState) : [];
        const sceneAnchors = injectSt ? extractSceneAnchors(stChatContext) : '';
        const innerWorldSummary = userState.injectDashboard ? InnerWorldManager.getSummaryContext() : '';
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);

        const payload = buildKunlunRequestPayload({
            apiConfig: this.getApiConfig(),
            taskType,
            persona,
            profileText: resolved.text,
            userPersona,
            sceneAnchors,
            isPresent: false,
            perspectiveMode: userState.perspectiveMode || 'auto',
            stChatContext,
            memoryArchive: userState.memoryArchive || [],
            innerWorldSummary,
            extraWorldbookContext,
            userInput,
            customTaskSystem,
            safetySettings: GOOGLE_SAFETY_FULL,
        });

        this.setBusy(true);
        try {
            return await this.executeApiRequest(payload);
        } finally {
            this.setBusy(false);
        }
    },

    // --- Floor Comment Trigger (Unlimited Stacking & Single-Bubble In-Place Refresh) ---
    async manualComment() {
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

        return this.triggerFloorComment(lastIdx);
    },

    async triggerFloorComment(mesId, { personaIdOverride = null, replaceCommentId = null } = {}) {
        const ctx = getSTContext();
        const chat = ctx?.chat || [];
        const targetIndex = parseInt(mesId, 10);
        if (Number.isNaN(targetIndex) || !chat[targetIndex]) {
            this.notify('未找到目标楼层，无法生成吐槽。', 'warning');
            return null;
        }

        const targetMsg = chat[targetIndex];
        if (targetMsg.is_system) return null;

        const cleanTarget = purifyMessage(targetMsg.mes || '', userState);
        if (!cleanTarget) {
            this.notify('该楼层净水后正文为空，已跳过。', 'warning');
            return null;
        }

        const persona = pickDispatchPersona(cleanTarget, personaIdOverride);
        const presence = isPersonaPresentInText(persona, cleanTarget);
        const { paragraphs, numberedText } = numberParagraphs(cleanTarget);

        const injectSt = userState.injectSTContext !== false;
        const limit = Math.max(2, Math.min(20, parseInt(userState.contextMessageLimit, 10) || 8));
        // Slice chat up to targetIndex so commenting on an earlier floor gets accurate historical context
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
        const resolved = await resolvePersonaProfile(persona);
        const innerWorldSummary = InnerWorldManager.getSummaryContext();
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);

        const payload = buildKunlunRequestPayload({
            apiConfig: this.getApiConfig(),
            taskType: 'floor_comment',
            persona,
            profileText: resolved.text,
            userPersona,
            sceneAnchors,
            isPresent: presence.present,
            perspectiveMode: userState.perspectiveMode || 'auto',
            stChatContext: contextSlice,
            memoryArchive: userState.memoryArchive || [],
            innerWorldSummary,
            extraWorldbookContext,
            targetFloorText: cleanTarget,
            targetNumberedText: numberedText,
            safetySettings: GOOGLE_SAFETY_FULL,
        });

        this.setBusy(true);
        CommentRenderer.setFloorLoading(targetIndex, true);

        try {
            const rawReply = await this.executeApiRequest(payload);
            const commentObj = parseCommentOutput(rawReply, persona, {
                id: replaceCommentId || undefined,
                modeBadge: payload.perspective.modeBadge,
                paragraphs,
                userName: userPersona?.name,
            });

            // Apply Lilith-style stat adjustments if enabled for this persona
            if (isStatModeEnabledFor(persona) && persona.id === userState.activePersona) {
                if (commentObj.deltaF) updateFavor(commentObj.deltaF);
                if (commentObj.deltaS) updateSanity(commentObj.deltaS);
                this.ui?.refreshHeaderStats?.();
            }

            if (replaceCommentId) {
                replaceFloorComment(targetIndex, replaceCommentId, commentObj);
            } else {
                addFloorComment(targetIndex, commentObj);
            }

            CommentRenderer.renderFloorById(targetIndex);
            this.ui?.updateOrbEmotion?.(commentObj.emotion);
            AudioSys.speak(commentObj.speech, persona.id);
            this.notify(`${persona.name}（${commentObj.modeBadge}）已发表吐槽`, 'success');
            return commentObj;
        } catch (err) {
            console.error('[Sigea world] triggerFloorComment error:', err);
            this.notify(`吐槽生成失败：${err.message}`, 'error');
            return null;
        } finally {
            this.setBusy(false);
            CommentRenderer.setFloorLoading(targetIndex, false);
        }
    },

    // --- Panel Private Chat (with purified ST story context injection!) ---
    async sendPanelMessage(text) {
        const trimmed = String(text || '').trim();
        if (!trimmed) return null;

        const persona = getActivePersona();
        const userPersona = getUserPersona();
        const resolved = await resolvePersonaProfile(persona);

        const injectSt = userState.injectSTContext !== false;
        const limit = Math.max(2, Math.min(20, parseInt(userState.contextMessageLimit, 10) || 8));
        const stChatContext = injectSt ? getPurifiedChatContext(limit, userState) : [];
        const sceneAnchors = injectSt ? extractSceneAnchors(stChatContext) : '';
        const latestClean = stChatContext.length > 0 ? stChatContext[stChatContext.length - 1].message : '';
        const presence = isPersonaPresentInText(persona, latestClean);
        const innerWorldSummary = InnerWorldManager.getSummaryContext();
        const extraWorldbookContext = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);

        const historySnapshot = [...panelChatHistory];
        panelChatHistory.push({ role: 'user', content: trimmed, ts: Date.now() });
        saveChat();
        this.ui?.renderChatMessages?.();

        const payload = buildKunlunRequestPayload({
            apiConfig: this.getApiConfig(),
            taskType: 'panel_chat',
            persona,
            profileText: resolved.text,
            userPersona,
            sceneAnchors,
            isPresent: presence.present,
            perspectiveMode: userState.perspectiveMode || 'auto',
            stChatContext,
            memoryArchive: userState.memoryArchive || [],
            innerWorldSummary,
            extraWorldbookContext,
            panelHistory: historySnapshot,
            userInput: trimmed,
            safetySettings: GOOGLE_SAFETY_FULL,
        });

        this.setBusy(true);
        try {
            const rawReply = await this.executeApiRequest(payload);
            const parsed = parseCommentOutput(rawReply, persona, {
                modeBadge: payload.perspective.modeBadge,
                userName: userPersona?.name,
            });

            if (isStatModeEnabledFor(persona)) {
                if (parsed.deltaF) updateFavor(parsed.deltaF);
                if (parsed.deltaS) updateSanity(parsed.deltaS);
                this.ui?.refreshHeaderStats?.();
            }

            const displayBody = [
                parsed.inner ? `（${parsed.inner}）` : '',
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

            this.ui?.renderChatMessages?.();
            this.ui?.updateOrbEmotion?.(parsed.emotion);
            AudioSys.speak(parsed.speech, persona.id);

            if (panelChatHistory.length >= MAX_HISTORY_TRIGGER) {
                this.summarizeMemory(false).catch(() => {});
            }

            return displayBody;
        } catch (err) {
            console.error('[Sigea world] sendPanelMessage error:', err);
            this.notify(`发送失败：${err.message}`, 'error');
            return null;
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

    // --- Tactical Toolbox ---
    async runTool(rawToolName, customInput = '') {
        const TOOL_ALIASES = {
            '替你回复': '替我回复',
            '催眠洗脑': '催眠暗示指令',
            '恶作剧推演': '局势推演',
            '废物体检报告': '人物深度剖析',
        };
        const toolName = TOOL_ALIASES[rawToolName] || rawToolName;
        const persona = getActivePersona();
        const userPersona = getUserPersona();
        let customTaskSystem = '';
        let userPrompt = '';
        let isOptionCards = false;

        if (toolName === '局势嘲讽') {
            customTaskSystem = `以「${persona.name}」的口吻，对当前剧情局势和 ${userPersona.name} 的表现做一段辛辣、带个人情绪的点评（120–220 字）。只输出点评正文。`;
            userPrompt = '请点评最近的局势与玩家表现。';
        } else if (toolName === '找茬模式') {
            customTaskSystem = `以「${persona.name}」的口吻，挑出最近剧情里的逻辑漏洞、前后矛盾或角色的蠢操作，逐条吐槽（3–5 条，每条一句话）。`;
            userPrompt = '请找出最近剧情的破绽。';
        } else if (toolName === '性癖羞辱') {
            customTaskSystem = `以「${persona.name}」的口吻，根据近期剧情里 ${userPersona.name} 反复表现出的偏好和口味，犀利地调侃他（100–200 字），保持角色人设。`;
            userPrompt = '请调侃玩家在剧情中暴露的偏好。';
        } else if (toolName === '替我回复') {
            isOptionCards = true;
            customTaskSystem = `你是西吉亚现代自然叙事编剧助手。请结合当前玩家人设「${userPersona.name}」与上方近期剧情，以玩家第一人称视角（我）生成 3 条可直接发送给酒馆的候选回复。
要求：自然贴合现代书面与口语叙事质感，严禁红楼古风套词、修仙网文词与具象套路比喻；每条 45–120 字，动作神态与台词自然交织。
严格按以下 3 行输出：
1. [上策] （高情商 / 精准控场 / 张力拉满的最佳回复）
2. [中策] （稳健自然 / 顺势推进的常规回复）
3. [下策] （大胆挑衅 / 刻意拱火 / 戏剧反转的冒险回复）`;
            userPrompt = '请结合当前剧情和玩家人设，生成三条候选输入。';
        } else if (toolName === '潜台词与盲区透视') {
            customTaskSystem = `请严格以当前伴生角色「${persona.name}」的口吻与洞察视角，对刚才场上出场的 NPC 或对手做一次辛辣、精准的【潜台词与盲区透视】。
结构：
- 【言外之意】：拆穿对方表面台词背后的真实意图、虚张声势或防御机制
- 【情绪与破绽】：点出对方此刻未说出口的顾虑、软肋或情绪波动点
- 【我的建议】：给 ${userPersona.name} 一句贴合你人设风格的应对提示`;
            userPrompt = '请分析最近一两楼中在场角色的潜台词、真实动机与玩家可能忽略的盲区。';
        } else if (toolName === '局势推演') {
            isOptionCards = true;
            customTaskSystem = `以玩家「${userPersona.name}」的第一人称行动视角，基于当前局势推演 3 条截然不同的下一步行动路线（每条可直接作为行动指令输入酒馆）：
1. [强攻/破局] （主动打破僵局或施加压迫感）
2. [试探/套话] （不动声色地探听情报或试探底线）
3. [越界/升温] （极具亲密张力或大胆越界的险招）`;
            userPrompt = '请基于近期剧情生成三条行动路线。';
        } else if (toolName === '强制福利事件') {
            isOptionCards = true;
            customTaskSystem = `请以玩家「${userPersona.name}」第一人称视角，顺着当前场景与在场成年角色自然触发一段高张力、具象细腻的亲密/福利意外桥段（120–240 字，可直接填入输入框推进剧情）。严禁使用古风艳情套词与说教，直接输出剧情正文。`;
            userPrompt = '请顺应当前场景直接写出一段可发送的剧情推进文本。';
        } else if (toolName === '催眠暗示指令') {
            if (!customInput.trim()) return { type: 'cancelled' };
            customTaskSystem = '你是 SillyTavern 指令转换器。将用户的剧情微调/暗示意图转为一条精炼、可直接生效的 [System Note: ...] 隐藏导演指令（中文或双语），只输出这一条 [System Note: ...] 本身，不要加代码块或多余解释。';
            userPrompt = `意图：${customInput.trim()}`;
        } else if (toolName === '人物深度剖析') {
            customTaskSystem = `请严格保持「${persona.name}」的性格与说话口吻，结合最近聊天记录，写一份简明犀利的观察评估：
【观察对象】${userPersona.name}
【行为倾向与偏好】...
【当前局面优势与隐患】...
【${persona.name}的私下评价】...`;
            userPrompt = '请结合最近的互动记录，输出这份观察报告。';
        } else {
            return null;
        }

        const reply = await this.callRawTaskPrompt(userPrompt, {
            taskType: 'tool',
            customTaskSystem,
            contextLimit: toolName === '人物深度剖析' ? 16 : 8,
        });

        if (toolName === '催眠暗示指令') {
            const cleanNote = reply.replace(/```[\s\S]*?```/g, s => s.replace(/```[a-z]*\n?|```/g, '')).trim();
            this.sendToSillyTavern(`${cleanNote}\n`, false);
            return { type: 'note', text: cleanNote };
        }

        if (isOptionCards) {
            if (toolName === '强制福利事件') {
                return {
                    type: 'options',
                    toolName,
                    items: [{ tag: '剧情推进', content: reply.trim(), cost: 0 }],
                };
            }
            const lines = reply.split(/\r?\n/).map(l => l.trim()).filter(l => /^(?:\d+[\.\、\)]|\[)/.test(l));
            const items = (lines.length > 0 ? lines : [reply.trim()]).map(line => {
                const m = line.match(/(?:\d+[\.\、\)]\s*)?\[([^\]]+)\]\s*(.+)/);
                const tag = m ? m[1].trim() : '选项';
                const content = m ? m[2].trim() : line.replace(/^\d+[\.\、\)]\s*/, '').trim();
                let cost = 0;
                if (toolName === '替我回复') {
                    if (tag.includes('上策')) cost = -50;
                    else if (tag.includes('中策')) cost = -25;
                    else if (tag.includes('下策')) cost = 10;
                }
                return { tag, content, cost };
            });
            return { type: 'options', toolName, items };
        }

        return { type: 'report', toolName, text: reply.trim() };
    },

    // --- Fate Points Gacha (Preserved) ---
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
- 禁用修仙网文词（丹药/法宝/灵宝/神功），一律使用魔药/炼金造物/魔装/战技手札等自然奇幻命名。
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
                // Refund on API failure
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

    // --- Luker Background-Aware Idle Heartbeat ---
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

    resumeHeartbeatTimer() {
        if (this.heartbeatTimer) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        this.heartbeatTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            this.heartbeatCounter += 1;

            const idleMs = Date.now() - this.lastActivityTime;
            if (idleMs > 180000 && !this.isIdleTriggered && !userState.hideAvatar) {
                this.isIdleTriggered = true;
                const persona = getActivePersona();
                const dialogues = Array.isArray(persona.idleDialogues) && persona.idleDialogues.length > 0
                    ? persona.idleDialogues
                    : [`${persona.name} 正在静静注视着当前局势。`];
                const line = dialogues[Math.floor(Math.random() * dialogues.length)];
                this.notify(`${persona.name}：${line}`, 'info');
            }
        }, 5000);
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
