// modules/entity_manager.js — Optional manual Entity Materialization (v2.0.0: 9-module incremental preserve-rewrite & optional passive story stat capture)

import {
    userState,
    saveState,
    panelChatHistory,
    getSTContext,
    getRequestHeadersSafe,
    getEffectiveTheaterContext,
} from './storage.js';
import { getActivePersona } from './persona.js';
import { resolvePersonaProfile, resolveSelectedExtraEntries, fetchWorldbook, normalizeEntriesList } from './worldbook_bridge.js';

export const ENTITY_SECTIONS_9 = [
    '基本信息',
    '外貌与衣着',
    '当前与主角关系及知情边界',
    '性格底色与表里反差',
    '色情敏感点与私密张力',
    '伴生记忆锚点',
    '行动动机与当前目标',
    '能力与战力同调',
    '台词与互动示例',
];

const STATIC_PRESERVE_SECTIONS = new Set(['基本信息', '外貌与衣着', '台词与互动示例']);

function parseMarkdownSections(text) {
    const map = {};
    if (!text || typeof text !== 'string') return map;
    const re = /^###\s+([^\r\n]+)\r?\n([\s\S]*?)(?=^###\s+|\s*$)/gm;
    let m;
    while ((m = re.exec(text)) !== null) {
        const title = m[1].trim();
        const body = m[2].trim();
        if (title) map[title] = body;
    }
    return map;
}

export const EntityManager = {
    BOOK_NAME: 'Sigea world 实体化系统',
    AUTOMATION_ID: 'sigea-world-entity',
    ENTRY_COMMENT: 'Sigea world 实体化系统',
    assistant: null,
    lastMaterializationContent: '',

    async resolveTargetBookName() {
        const ctx = getSTContext();
        if (!ctx) return null;
        const character = ctx.characters?.[ctx.characterId];
        let bookName = character?.data?.extensions?.world || character?.world_info_id || null;
        let isLinked = Boolean(bookName);

        if (!bookName) {
            const getChatBookFn = ctx.getOrCreateChatWorldbook || (typeof window !== 'undefined' ? window.getOrCreateChatWorldbook : null);
            if (typeof getChatBookFn === 'function') {
                try {
                    const chatBook = await getChatBookFn();
                    if (chatBook) bookName = chatBook;
                } catch {
                    // Ignore
                }
            }
        }

        if (!bookName) bookName = this.BOOK_NAME;
        return { bookName, isLinked };
    },

    async getAvailableWorldbookEntries() {
        const target = await this.resolveTargetBookName();
        if (!target || !target.bookName) return [];
        const data = await fetchWorldbook(target.bookName, { forceRefresh: true });
        if (!data) return [];
        return normalizeEntriesList(data)
            .filter(e => e.automation_id !== this.AUTOMATION_ID && e.comment !== this.ENTRY_COMMENT)
            .map(e => ({
                uid: String(e.uid),
                comment: e.comment || e.name || `条目 ${e.uid}`,
                content: e.content || '',
                keys: Array.isArray(e.key) ? e.key : [],
            }));
    },

    /**
     * Build structured 9-module entity content with incremental preservation of static sections
     * (基本信息 / 外貌与衣着 / 台词与互动示例) when updating an existing entry for the same persona.
     */
    async buildEntityContent(existingContent = '') {
        const persona = getActivePersona();
        const resolved = await resolvePersonaProfile(persona);
        const ctx = getSTContext();
        const userName = ctx?.name1 || '用户';
        const theater = getEffectiveTheaterContext(persona?.id);

        const recentChats = panelChatHistory
            .slice(-6)
            .map(m => `${m.role === 'user' ? userName : persona.name}: ${m.content}`)
            .join('\n');

        const profileSnippet = (resolved.text || persona.fallbackProfile || persona.prompt || '').slice(0, 2200);
        const memorySummary = userState.memorySummary || '暂无归档记忆';

        let worldbookContext = '';
        if (Array.isArray(userState.selectedWorldbookEntries) && userState.selectedWorldbookEntries.length > 0) {
            const extraText = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries, 1500);
            if (extraText) worldbookContext = `\n${extraText}`;
        }

        const awarenessLine = userState.playerAwareness !== false
            ? `仅 ${userName} 可感知并交互，旁人无法察觉其伴生显化。`
            : `作为真实实体显化在现场，场上角色可直接看到并与之互动。`;

        const allowQuestTags = userState.entityAllowMainQuestTags === true;
        const taskNote = userState.taskSystemEnabled
            ? (allowQuestTags
                ? `\n- 动态任务引擎已启用：可按当前局势在回复末尾向 ${userName} 下达 [实体任务: 任务内容] 并以 [莉莉丝奖励: 好感度+X, 理智值+Y, 命运点数+Z] 结算。`
                : `\n- 互动目标推进已启用：围绕当前局势向 ${userName} 提出自然的角色内请求或小目标（不输出系统结算标签）。`)
            : '';

        const combatNote = userState.combatAssistEnabled
            ? `\n- 协同战力同调已启用：在危急时刻提供战术预警与自身专长范围内的临场支援（随好感 ${userState.favorability}/理智 ${userState.sanity} 浮动）。`
            : '';

        const theaterLines = [
            theater.worldState ? `- 当前世界线与主角态势：${theater.worldState}` : '',
            theater.perspectiveFilter ? `- 当前认知滤镜与观察媒介：${theater.perspectiveFilter}` : '',
        ].filter(Boolean).join('\n');

        // Detect whether existingContent belongs to the same persona for incremental static preservation
        const marker = `<!-- sigea-entity-persona:${persona.id} -->`;
        const isSamePersona = Boolean(existingContent) && (
            existingContent.includes(marker) ||
            existingContent.includes(`名称：${persona.name}`)
        );
        const oldSections = isSamePersona ? parseMarkdownSections(existingContent) : {};

        const fallbackMap = {
            '基本信息': `- 名称：${persona.name}${persona.title ? `（${persona.title}）` : ''}\n- 定位：Sigea world 伴生降临实体\n- 显化规则：${awarenessLine}`,
            '外貌与衣着': `沿用「${persona.name}」本体档案中的外貌特征、身材曲线与日常服饰细节：\n${profileSnippet.slice(0, 420)}`,
            '当前与主角关系及知情边界': `- 绑定对象：${userName}（好感 ${userState.favorability}/100 · 理智 ${userState.sanity}/100）\n${theaterLines || '- 遵循本局聊天既定关系推进与知情边界，不越界未卜先知。'}`,
            '性格底色与表里反差': `保持「${persona.name}」的原本防御机制、0.5 秒裂缝与表里反差，在当前好感与理智状态下自然演化。`,
            '色情敏感点与私密张力': `承接「${persona.name}」本体设定中的亲密敏感情境、心理张力与口嫌体正直反应，随互动推进自然升温。`,
            '伴生记忆锚点': `- 长期记忆摘要：${memorySummary}${recentChats ? `\n- 近期私聊片段：\n${recentChats}` : ''}`,
            '行动动机与当前目标': `围绕 ${userName} 的当前处境与局势变化行事。${taskNote}`,
            '能力与战力同调': `保留「${persona.name}」固有专长与战技风格。${combatNote}${worldbookContext}`,
            '台词与互动示例': `保持「${persona.name}」原声语感与口癖，禁止串味或使用修仙/红楼套词。`,
        };

        let aiMap = {};
        const allowAiMerge = userState.entityAiIncrementalMerge === true && Boolean(existingContent && existingContent.trim());
        if (allowAiMerge && this.assistant && userState.apiConfig?.apiKey) {
            try {
                const dynamicOnlyHint = isSamePersona && oldSections['基本信息'] && oldSections['外貌与衣着']
                    ? '已有静态段落（基本信息、外貌与衣着）将被系统保留；请将近期聊天摘要增量融合并重点重写以下动态段落：### 当前与主角关系及知情边界、### 性格底色与表里反差、### 色情敏感点与私密张力、### 伴生记忆锚点、### 行动动机与当前目标、### 能力与战力同调。'
                    : `请结合旧条目内容与近期聊天摘要增量融合，完整输出以下全部 9 个 ### 模块（严格保持标题一字不差）：${ENTITY_SECTIONS_9.map(s => `### ${s}`).join('、')}。`;

                const prompt = `请根据以下基础资料与旧世界书条目，为伴生角色「${persona.name}」执行增量融合并更新 SillyTavern 世界书实体化条目。
${dynamicOnlyHint}
要求：现代自然书面中文，禁止修仙网文词、禁止红楼艳情套词、禁止场外元说明，总长 700–1300 字。

[旧世界书条目片段]
${String(existingContent).slice(0, 1800)}

[本体资料]
${profileSnippet}

[当前状态]
好感：${userState.favorability}/100｜理智：${userState.sanity}/100｜绑定对象：${userName}
${theaterLines}
记忆摘要：${memorySummary}
${recentChats ? `近期私聊：\n${recentChats}` : ''}
${worldbookContext}${taskNote}${combatNote}`;

                const refined = await this.assistant.callRawTaskPrompt(prompt, {
                    taskType: 'tool',
                    customTaskSystem: '你是世界书条目编撰引擎，只输出以 ### 标题开头的 9 模块结构化正文，不加前言与解释。',
                    contextLimit: 6,
                });
                if (refined && refined.length > 80) {
                    aiMap = parseMarkdownSections(refined);
                }
            } catch (err) {
                console.warn('[Sigea world] AI 9-module entity incremental merge skipped, using local template:', err);
            }
        }

        const assembled = [marker];
        for (const title of ENTITY_SECTIONS_9) {
            let body = '';
            if (isSamePersona && STATIC_PRESERVE_SECTIONS.has(title) && oldSections[title]) {
                body = oldSections[title];
            } else {
                body = aiMap[title] || fallbackMap[title] || oldSections[title];
            }
            assembled.push(`### ${title}\n${body.trim()}`);
        }

        if (allowQuestTags) {
            assembled.push(
                `### 实体任务与奖励协议\n` +
                `- 仅当本协议被显式开启时生效：可在主线互动中按局势向 ${userName} 下达 \`[实体任务: 任务内容]\`。\n` +
                `- 任务完成或阶段结算时，在回复末尾附加 \`[莉莉丝奖励: 好感度+X, 理智值+Y, 命运点数+Z]\` 以自动兑现数值变动。`
            );
        }

        return assembled.join('\n\n').trim();
    },

    /**
     * Inject or incrementally update the 9-module entity entry in target worldbook.
     * Strictly gated by userState.entityEnabled === true.
     */
    async updateWorldbook() {
        if (userState.entityEnabled !== true) return 'disabled';

        const ctx = getSTContext();
        if (!ctx || ctx.characterId === undefined || ctx.characterId === null) {
            return 'no_character';
        }

        const target = await this.resolveTargetBookName();
        if (!target || !target.bookName) return 'no_book';

        const { bookName } = target;
        const headers = getRequestHeadersSafe();
        const persona = getActivePersona();

        try {
            let bookData = { entries: {} };
            const getResp = await fetch('/api/worldinfo/get', {
                method: 'POST',
                headers,
                body: JSON.stringify({ name: bookName }),
            });
            if (getResp.ok) {
                const loaded = await getResp.json();
                if (loaded && typeof loaded === 'object') {
                    bookData = loaded;
                    if (!bookData.entries || typeof bookData.entries !== 'object') bookData.entries = {};
                }
            }

            let targetUid = null;
            let existingContent = '';
            for (const uid of Object.keys(bookData.entries)) {
                const entry = bookData.entries[uid];
                if (entry && (entry.automation_id === this.AUTOMATION_ID || entry.comment === this.ENTRY_COMMENT)) {
                    targetUid = uid;
                    existingContent = String(entry.content || '');
                    break;
                }
            }

            const content = await this.buildEntityContent(existingContent);
            this.lastMaterializationContent = content;

            if (targetUid === null) {
                let maxId = -1;
                for (const id of Object.keys(bookData.entries)) {
                    const num = parseInt(id, 10);
                    if (!Number.isNaN(num)) maxId = Math.max(maxId, num);
                }
                targetUid = String(maxId + 1);
            }

            const keywords = [...new Set([
                persona.name,
                ...(Array.isArray(persona.triggerKeys) ? persona.triggerKeys.slice(0, 8) : []),
                'Sigea world',
            ])].filter(Boolean);

            bookData.entries[targetUid] = {
                uid: parseInt(targetUid, 10),
                key: keywords,
                keysecondary: [],
                comment: this.ENTRY_COMMENT,
                content,
                constant: true,
                selective: false,
                selectiveLogic: 0,
                addMemo: true,
                order: 10,
                position: 4,
                depth: 0,
                probability: 100,
                disable: false,
                excludeRecursion: false,
                preventRecursion: true,
                delayUntilRecursion: false,
                automation_id: this.AUTOMATION_ID,
            };

            const editResp = await fetch('/api/worldinfo/edit', {
                method: 'POST',
                headers,
                body: JSON.stringify({ name: bookName, data: bookData }),
            });

            if (!editResp.ok) {
                throw new Error(`HTTP ${editResp.status}`);
            }

            userState.lastInjectedStats = {
                sanity: userState.sanity,
                favorability: userState.favorability,
            };
            saveState();

            try {
                ctx.eventSource?.emit?.('worldinfo_updated', { name: bookName });
            } catch {
                // Ignore
            }

            return 'success';
        } catch (err) {
            console.error('[Sigea world] EntityManager updateWorldbook failed:', err);
            return 'error';
        }
    },

    async removeEntityEntries() {
        const ctx = getSTContext();
        const headers = getRequestHeadersSafe();
        const booksToClean = new Set([this.BOOK_NAME]);

        const character = ctx?.characters?.[ctx?.characterId];
        const linked = character?.data?.extensions?.world || character?.world_info_id;
        if (linked) booksToClean.add(linked);

        try {
            const getChatBookFn = ctx?.getOrCreateChatWorldbook || (typeof window !== 'undefined' ? window.getOrCreateChatWorldbook : null);
            if (typeof getChatBookFn === 'function') {
                const cb = await getChatBookFn();
                if (cb) booksToClean.add(cb);
            }
        } catch {
            // Ignore
        }

        for (const bookName of booksToClean) {
            try {
                if (bookName === this.BOOK_NAME) {
                    await fetch('/api/worldinfo/delete', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ name: bookName }),
                    }).catch(() => {});
                    continue;
                }

                const resp = await fetch('/api/worldinfo/get', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ name: bookName }),
                });
                if (!resp.ok) continue;

                const bookData = await resp.json();
                if (!bookData || !bookData.entries) continue;

                let changed = false;
                for (const uid of Object.keys(bookData.entries)) {
                    const e = bookData.entries[uid];
                    if (e && (e.automation_id === this.AUTOMATION_ID || e.comment === this.ENTRY_COMMENT)) {
                        delete bookData.entries[uid];
                        changed = true;
                    }
                }

                if (changed) {
                    await fetch('/api/worldinfo/edit', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ name: bookName, data: bookData }),
                    });
                    ctx?.eventSource?.emit?.('worldinfo_updated', { name: bookName });
                }
            } catch (err) {
                console.warn('[Sigea world] Cleanup failed for book:', bookName, err);
            }
        }

        this.lastMaterializationContent = '';
    },

    async disableEntity() {
        userState.entityEnabled = false;
        saveState();
        await this.removeEntityEntries();
    },

    /**
     * Passively parse entity reward tags (when entityEnabled) and optional story stat tags
     * (when captureStoryStatTags === true) without mutating msg.mes.
     */
    async processTags(message, messageId = null) {
        const allowQuestReward = userState.entityEnabled === true && userState.entityAllowMainQuestTags === true;
        const allowPassiveCapture = userState.captureStoryStatTags === true;
        if ((!allowQuestReward && !allowPassiveCapture) || !message) return false;
        if (messageId !== null && userState.lastProcessedMessageId === messageId) return false;

        let changed = false;
        let deltaFav = 0;
        let deltaSan = 0;
        let deltaPF = 0;

        const parseRewardBody = (body) => {
            const fM = body.match(/好感度?\s*[:：]?\s*([+-]\d+)/);
            const sM = body.match(/理智值?\s*[:：]?\s*([+-]\d+)/);
            const pfM = body.match(/(?:命运点数|PF|FP)\s*[:：]?\s*([+-]\d+)/i);
            let hit = false;
            if (fM) { deltaFav += parseInt(fM[1], 10); hit = true; }
            if (sM) { deltaSan += parseInt(sM[1], 10); hit = true; }
            if (pfM) { deltaPF += parseInt(pfM[1], 10); hit = true; }
            return hit;
        };

        if (allowQuestReward) {
            // 1. Paired format: [莉莉丝奖励]好感度+5, 理智值-2, 命运点数+30[/莉莉丝奖励]
            const pairedRewardRegex = /\[(?:实体奖励|莉莉丝奖励)\]([\s\S]*?)\[\/(?:实体奖励|实体任务|莉莉丝奖励|莉莉丝任务)\]/g;
            let match;
            while ((match = pairedRewardRegex.exec(message)) !== null) {
                if (parseRewardBody(match[1])) changed = true;
            }
            // 2. Single-bracket colon format: [莉莉丝奖励: 好感度+5, 理智值-2, 命运点数+30]
            const inlineRewardRegex = /[\[【]\s*(?:实体奖励|莉莉丝奖励)\s*[:：]\s*([^\]】]+)[\]】]/g;
            while ((match = inlineRewardRegex.exec(message)) !== null) {
                if (parseRewardBody(match[1])) changed = true;
            }
        }

        // Optional passive stat tag capture from story reply (strictly read-only on msg.mes)
        if (allowPassiveCapture && !changed) {
            const fMatch = message.match(/(?:[\[【]\s*F\s*[:：]\s*([+-]\d+)\s*[\]】]|好感度?\s*([+-]\d+))/i);
            const sMatch = message.match(/(?:[\[【]\s*S\s*[:：]\s*([+-]\d+)\s*[\]】]|理智值?\s*([+-]\d+))/i);
            if (fMatch) {
                deltaFav += Math.max(-15, Math.min(15, parseInt(fMatch[1] || fMatch[2], 10) || 0));
                if (deltaFav) changed = true;
            }
            if (sMatch) {
                deltaSan += Math.max(-15, Math.min(15, parseInt(sMatch[1] || sMatch[2], 10) || 0));
                if (deltaSan) changed = true;
            }
        }

        if (changed) {
            userState.favorability = Math.max(0, Math.min(100, (Number(userState.favorability) || 20) + deltaFav));
            userState.sanity = Math.max(0, Math.min(100, (Number(userState.sanity) || 80) + deltaSan));
            userState.fatePoints = Math.max(0, (Number(userState.fatePoints) || 1000) + deltaPF);
            if (messageId !== null) userState.lastProcessedMessageId = messageId;
            saveState();

            this.assistant?.ui?.refreshHeaderStats?.();
            if (deltaPF) this.assistant?.ui?.updateFP?.(userState.fatePoints);
            if (deltaFav || deltaSan || deltaPF) {
                this.assistant?.ui?.showHeaderStatFloat?.(deltaFav, deltaSan, deltaPF ? `${deltaPF > 0 ? '+' : ''}${deltaPF} FP` : '');
            }

            if (allowQuestReward) {
                const lastStats = userState.lastInjectedStats || { sanity: 80, favorability: 20 };
                if (
                    Math.abs(userState.sanity - lastStats.sanity) >= 10 ||
                    Math.abs(userState.favorability - lastStats.favorability) >= 10
                ) {
                    await this.updateWorldbook();
                }
            }
        }
        return changed;
    },
};
