// modules/entity_manager.js — Optional manual Entity Materialization for any active persona (default OFF)

import { userState, saveState, panelChatHistory, getSTContext, getRequestHeadersSafe } from './storage.js';
import { getActivePersona } from './persona.js';
import { resolvePersonaProfile, resolveSelectedExtraEntries, fetchWorldbook, normalizeEntriesList } from './worldbook_bridge.js';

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

    async buildEntityContent() {
        const persona = getActivePersona();
        const resolved = await resolvePersonaProfile(persona);
        const ctx = getSTContext();
        const userName = ctx?.name1 || '用户';

        const recentChats = panelChatHistory
            .slice(-6)
            .map(m => `${m.role === 'user' ? userName : persona.name}: ${m.content}`)
            .join('\n');

        const profileSnippet = (resolved.text || persona.fallbackProfile || persona.prompt || '').slice(0, 1800);
        const memorySummary = userState.memorySummary || '暂无归档记忆';

        let worldbookContext = '';
        if (Array.isArray(userState.selectedWorldbookEntries) && userState.selectedWorldbookEntries.length > 0) {
            const extraText = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries, 1500);
            if (extraText) {
                worldbookContext = `\n${extraText}`;
            }
        }

        const taskBlock = userState.taskSystemEnabled
            ? `\n【特殊能力 - 动态任务引擎】\n- ${persona.name} 可根据当前剧情向 ${userName} 下达私密任务，任务使用 [实体任务] 内容 [/实体任务] 标注。\n- 任务完成后使用 [实体奖励] 好感度+X，理智值+Y，PF+Z [/实体奖励] 结算。`
            : '';

        const combatBlock = userState.combatAssistEnabled
            ? `\n【特殊能力 - 协同作战辅助】\n- ${persona.name} 会在危急时刻向 ${userName} 提供战术预警与自身专长范围内的临场支援。`
            : '';

        const awarenessLine = userState.playerAwareness !== false
            ? `- 感知范围：当前仅 ${userName} 能够感知并与 ${persona.name} 的伴生投影交互，旁人无法察觉。`
            : `- 感知范围：当前 ${persona.name} 作为真实实体显化在现场，场上所有角色均可直接看到并与之互动。`;

        const staticTemplate = `【核心身份】
- 名称：${persona.name}${persona.title ? `（${persona.title}）` : ''}
- 类型：Sigea world 伴生降临实体

【角色档案摘要】
${profileSnippet}

【近期记忆与互动】
- 记忆摘要：${memorySummary}
${recentChats ? `- 近期私聊：\n${recentChats}` : ''}
${worldbookContext}${taskBlock}${combatBlock}

【关系与显化规则】
- 绑定对象：${userName}
${awarenessLine}`.trim();

        // Optionally let AI refine if API is configured
        if (this.assistant && userState.apiConfig?.apiKey) {
            try {
                const prompt = `请根据以下基础资料，为伴生角色「${persona.name}」整理一段紧凑、自然、世界内视角的 SillyTavern 世界书实体化设定（严格保留【核心身份】【角色档案摘要】【近期记忆与互动】【关系与显化规则】结构，不使用 Markdown 井号或星号，不超过 900 字）：\n\n${staticTemplate}`;
                const refined = await this.assistant.callRawTaskPrompt(prompt, {
                    taskType: 'tool',
                    customTaskSystem: '你是设定整理助手，只输出整理后的纯文本世界书条目内容，严禁附加解释。',
                });
                if (refined && refined.length > 60) {
                    return refined.trim();
                }
            } catch (err) {
                console.warn('[Sigea world] AI entity refinement skipped, using template:', err);
            }
        }

        return staticTemplate;
    },

    /**
     * Inject or update entity entry in target worldbook. Strictly gated by userState.entityEnabled === true.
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
        const content = await this.buildEntityContent();
        this.lastMaterializationContent = content;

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
            for (const uid of Object.keys(bookData.entries)) {
                const entry = bookData.entries[uid];
                if (entry && (entry.automation_id === this.AUTOMATION_ID || entry.comment === this.ENTRY_COMMENT)) {
                    targetUid = uid;
                    break;
                }
            }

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

    /**
     * Cleanly remove the injected entity entry from any linked/chat/dedicated worldbook.
     */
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

    async processTags(message, messageId = null) {
        if (userState.entityEnabled !== true || !message) return false;
        if (messageId !== null && userState.lastProcessedMessageId === messageId) return false;

        let changed = false;
        let deltaFav = 0;
        let deltaSan = 0;
        let deltaPF = 0;

        const rewardRegex = /\[(?:实体奖励|莉莉丝奖励)\]([\s\S]*?)\[\/(?:实体奖励|实体任务|莉莉丝奖励|莉莉丝任务)\]/g;
        let match;
        while ((match = rewardRegex.exec(message)) !== null) {
            const body = match[1];
            const fM = body.match(/好感度?\s*([+-]\d+)/);
            const sM = body.match(/理智值?\s*([+-]\d+)/);
            const pfM = body.match(/(?:PF|FP)\s*([+-]\d+)/i);
            if (fM) deltaFav += parseInt(fM[1], 10);
            if (sM) deltaSan += parseInt(sM[1], 10);
            if (pfM) deltaPF += parseInt(pfM[1], 10);
            changed = true;
        }

        if (changed) {
            userState.favorability = Math.max(0, Math.min(100, (Number(userState.favorability) || 20) + deltaFav));
            userState.sanity = Math.max(0, Math.min(100, (Number(userState.sanity) || 80) + deltaSan));
            userState.fatePoints = Math.max(0, (Number(userState.fatePoints) || 1000) + deltaPF);
            if (messageId !== null) userState.lastProcessedMessageId = messageId;
            saveState();

            const lastStats = userState.lastInjectedStats || { sanity: 80, favorability: 20 };
            if (
                Math.abs(userState.sanity - lastStats.sanity) >= 10 ||
                Math.abs(userState.favorability - lastStats.favorability) >= 10
            ) {
                await this.updateWorldbook();
            }
        }
        return changed;
    },
};
