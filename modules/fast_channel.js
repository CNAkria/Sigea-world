// modules/fast_channel.js — Sigea world v4.3.3 Channel A: Zero-Echo Indexed Anchor Fast Channel (<sigea_choices> + <sigea_roles> + ROLE: + Cross-Floor Memory + Adaptive Situation-Locked Options)
// Strictly isolated from Channel B (Companion Commentary). NEVER mutates chat[mesId].mes.

import { getSTContext, userState, saveChatMessagesSafe } from './storage.js';
import { getCurrentFloorSwipeId } from './comment_renderer.js';
import {
    GOOGLE_SAFETY_FULL,
    GOOGLE_SAFETY_CORE4,
    KUNLUN_LITERARY_WORKBENCH_CALIBRATION,
    KUNLUN_MANUSCRIPT_ACK,
    generateKunlunRollBlock,
    extractTavernKunlunSandbox,
    sanitizeCompanionContextText,
    extractAndStripModelOutput,
    parseOpenAiStreamOrJsonResponse,
    isSoftRefusalText,
    isErrorOrEmptyFloor,
    substituteMacros,
} from './jailbreak.js';
import {
    stripProseForFastChannel,
    extractProtagonistSituationCue,
    buildIndexedProseForFastChannel,
    parseFastChannelResponse,
    projectIndexedRolesToSpans,
    projectTagsToSpans,
    computeProseHash,
} from './tag_projector.js';
import {
    getRosterPromptHints,
    getProtagonistSet,
    isProtagonistName,
    NON_CHARACTER_ENTITY_SET,
    SINGLE_CHAR_EXEMPT_NAMES,
    resolveRolePalette,
} from './palette_registry.js';
import { collectActiveWorldbookRosterHints } from './worldbook_bridge.js';
import { purifyMessage } from './purifier.js';
import { detectLegacyPresetRendererActive } from './legacy_guard.js';
import { setTopStatusSlot, clearTopStatusSlot } from './top_status_bus.js';

// ==================== Shared Option Tendency Library & Preset Packs (inherited 1:1 from sgb1_renderer v7.1.1 + v4.3.3 scene-adaptive upgrade) ====================

export const OPTION_EMOJI_PALETTE = Object.freeze([
    '🗡️', '⚡', '👁️', '🛡️', '🥂', '🔍', '🎭', '🔥', '🚪', '💗', '💋', '👑', '🌙', '🧭', '🗝️', '✨', '🕯️', '🎯',
]);

export const OPTION_COLOR_SWATCHES = Object.freeze([
    '#ff3b6b', '#00e5ff', '#10b981', '#e879f9', '#f59e0b', '#38bdf8', '#a855f7', '#fb7185', '#eab308', '#f97316',
]);

export const OPTION_TENDENCY_LIBRARY = Object.freeze([
    { id: 'strategy_probe',      emoji: '🗡️', color: '#ff3b6b', short: '试探', label: '策略破局试探', prompt: '以第三人称写 {{user}} 贴合当前身体自由度与处境，针对焦点人物或核心矛盾做出试探、反制、设饵或抛出条件的具体动作，可附半句与当下场景温度一致的锋利或周旋话头。' },
    { id: 'sharp_rebuttal',      emoji: '⚡',  color: '#f43f5e', short: '拆台', label: '犀利拆台反问', prompt: '以第三人称写 {{user}} 当场抓住对方说辞或安排中的漏洞，以冷硬动作打断节奏并迫使对方直面关键事实，公开瓦解对方的体面伪装。' },
    { id: 'calm_observer',       emoji: '👁️', color: '#00e5ff', short: '观察', label: '冷眼旁观留后手', prompt: '以第三人称写 {{user}} 暂不急于表态摊牌，在当前姿态与空间条件允许范围内借目光扫视、稳住呼吸、留心在场人物微表情或环境细节暗中盘算留后手（纯观察隐忍可不开口）。' },
    { id: 'shield_comfort',      emoji: '🛡️', color: '#10b981', short: '护短', label: '护短解围安抚', prompt: '以第三人称写 {{user}} 依据现场敌我立场做出护短、解围或立场切割的真实动作：日常或同伴受压时替其分担挡架与安抚；若身处受制、背叛或敌对高压场面，则转为冷眼切割背叛者、替真正受迫者引开注意或稳住己方阵脚。' },
    { id: 'casual_banter',       emoji: '🥂', color: '#38bdf8', short: '打趣', label: '日常松弛打趣', prompt: '以第三人称写 {{user}} 借手边饮食、物件或轻松小动作故意卸掉僵硬气氛，把话题切向日常玩笑与松弛互动。' },
    { id: 'investigate_detail',  emoji: '🔍', color: '#22d3ee', short: '搜证', label: '搜证查探细节', prompt: '以第三人称写 {{user}} 趁众人注意力分散之际，贴近查看现场纸面清单、随身物品、门窗痕迹或异常细节，搜集新的实证信息。' },
    { id: 'trap_elicit',         emoji: '🎭', color: '#a855f7', short: '套话', label: '设局套话摸底', prompt: '以第三人称写 {{user}} 顺着对方的话头故意示弱或抛出半真半假的饵料，诱导对方放松警惕并自行泄露隐藏安排或私下关系。' },
    { id: 'leverage_pressure',   emoji: '🔥', color: '#f59e0b', short: '施压', label: '利益筹码施压', prompt: '以第三人称写 {{user}} 亮出手中的关键信息、人脉背书或现实利益筹码，直接向在场核心人物施压，迫使其修改原本的分配或决定。' },
    { id: 'private_split',       emoji: '🚪', color: '#818cf8', short: '约谈', label: '单独约谈切分', prompt: '以第三人称写 {{user}} 避开人群耳目，以递纸条、轻拉袖口或眼神示意的方式将某位关键角色单独叫到角落或走廊外私聊。' },
    { id: 'intimate_tension',    emoji: '💗', color: '#e879f9', short: '亲密', label: '肢体越界与亲密张力', prompt: '以第三人称写 {{user}} 紧贴当前空间距离、体位自由度与敌我关系温度做出匹配的近身或情绪张力反应：亲密主动时拉近体温、触碰试探并附低沉话头；若身处受制、逼视或敌对近身压迫下，则转为迎受触碰时的生理紧绷、眼神顶撞、咬牙克制或隐忍顺从。' },
    { id: 'playful_tease',       emoji: '💋', color: '#fb7185', short: '逗弄', label: '恶趣味捉弄逗弄', prompt: '以第三人称写 {{user}} 故意戳中某位角色的傲娇软肋、小秘密或口是心非处，用轻佻欠揍的小动作把对方逗到脸红炸毛或失态。' },
    { id: 'assertive_takeover',  emoji: '👑', color: '#eab308', short: '接管', label: '强势接管局面', prompt: '以第三人称写 {{user}} 径直越过原有主导者接管清单、工具或话语权，以果断利落的肢体压场直接定下新规矩与执行顺序。' },
    { id: 'tactical_exit',       emoji: '🌙', color: '#64748b', short: '脱身', label: '战术脱身转移', prompt: '以第三人称写 {{user}} 找准空档果断抽身离开当前僵持现场，或带走同行之人迅速转往下一处更有利的地点。' },
    { id: 'mainline_advance',    emoji: '🧭', color: '#f97316', short: '推进', label: '主线下一阶段推进', prompt: '以第三人称写 {{user}} 收束手头过渡事务、动身前往下一处关键地点或开口提议切入下一具体日程（紧扣当前主线脉络，严禁写场外阶段总结词）。' },
    { id: 'breakloop_introduce', emoji: '🗝️', color: '#c084fc', short: '破局', label: '破局引入新人物/地点/事务', prompt: '以第三人称写 {{user}} 跳出原地循环，主动前往邻近场所或开口问起与当前处境自然关联的其他人物与具体事务（严禁生硬空降无关设定）。' },
]);

const TPL_MAP = Object.freeze(
    OPTION_TENDENCY_LIBRARY.reduce((acc, it) => { acc[it.id] = it; return acc; }, {})
);

function pickTpl(id, labelOverride = null, promptOverride = null) {
    const base = TPL_MAP[id] || OPTION_TENDENCY_LIBRARY[0];
    return {
        custom: false,
        templateId: base.id,
        label: labelOverride || base.label,
        short: base.short || String(labelOverride || base.label).slice(0, 2),
        emoji: base.emoji || '✨',
        color: base.color || '#a855f7',
        prompt: promptOverride || base.prompt,
    };
}

export const DEFAULT_OPTION_SLOTS = Object.freeze([
    { index: 1, id: 'sw-opt-1', enabled: true,  ...pickTpl('strategy_probe') },
    { index: 2, id: 'sw-opt-2', enabled: true,  ...pickTpl('calm_observer') },
    { index: 3, id: 'sw-opt-3', enabled: true,  ...pickTpl('shield_comfort', '护短解围协作') },
    { index: 4, id: 'sw-opt-4', enabled: true,  ...pickTpl('intimate_tension') },
    { index: 5, id: 'sw-opt-5', enabled: false, ...pickTpl('mainline_advance') },
    { index: 6, id: 'sw-opt-6', enabled: false, ...pickTpl('breakloop_introduce') },
]);

export const OPTION_PRESET_PACKS = Object.freeze([
    {
        id: 'balanced_default',
        name: '均衡剧情包 (默认4项)',
        shortLabel: '均衡剧情(4)',
        slots: [
            { enabled: true,  ...pickTpl('strategy_probe') },
            { enabled: true,  ...pickTpl('calm_observer') },
            { enabled: true,  ...pickTpl('shield_comfort', '护短解围协作') },
            { enabled: true,  ...pickTpl('intimate_tension') },
            { enabled: false, ...pickTpl('mainline_advance') },
            { enabled: false, ...pickTpl('breakloop_introduce') },
        ],
    },
    {
        id: 'high_tension_gambit',
        name: '高张力博弈包 (4项)',
        shortLabel: '高张力博弈(4)',
        slots: [
            { enabled: true,  ...pickTpl('sharp_rebuttal') },
            { enabled: true,  ...pickTpl('leverage_pressure') },
            { enabled: true,  ...pickTpl('trap_elicit') },
            { enabled: true,  ...pickTpl('assertive_takeover') },
            { enabled: false, ...pickTpl('mainline_advance') },
            { enabled: false, ...pickTpl('breakloop_introduce') },
        ],
    },
    {
        id: 'daily_flirt',
        name: '日常松弛与暧昧包 (4项)',
        shortLabel: '日常暧昧(4)',
        slots: [
            { enabled: true,  ...pickTpl('casual_banter') },
            { enabled: true,  ...pickTpl('shield_comfort', '细节照顾解围', '以第三人称写 {{user}} 留意到对方衣领、饮品或疲惫神色等细小处境，顺手递物或轻巧化解窘境，拉近日常亲近感。') },
            { enabled: true,  ...pickTpl('playful_tease') },
            { enabled: true,  ...pickTpl('intimate_tension') },
            { enabled: false, ...pickTpl('mainline_advance') },
            { enabled: false, ...pickTpl('breakloop_introduce') },
        ],
    },
    {
        id: 'explore_unblock',
        name: '防卡关探索推进包 (5项)',
        shortLabel: '探索防卡关(5)',
        slots: [
            { enabled: true,  ...pickTpl('mainline_advance') },
            { enabled: true,  ...pickTpl('breakloop_introduce') },
            { enabled: true,  ...pickTpl('investigate_detail') },
            { enabled: true,  ...pickTpl('private_split') },
            { enabled: true,  ...pickTpl('tactical_exit') },
            { enabled: false, ...pickTpl('calm_observer') },
        ],
    },
    {
        id: 'minimal_three',
        name: '极简三选一包 (3项)',
        shortLabel: '极简三选一(3)',
        slots: [
            { enabled: true,  ...pickTpl('assertive_takeover', '主动介入破局', '以第三人称写 {{user}} 直接出手介入当前局面核心，以果断动作扭转主导权或强行推进关键决定。') },
            { enabled: true,  ...pickTpl('trap_elicit', '顺水推舟套话', '以第三人称写 {{user}} 表面配合现场节奏、暗中抛出试探饵料或借力周旋，诱使对方露出真实意图。') },
            { enabled: true,  ...pickTpl('tactical_exit', '冷眼旁观或抽身转移', '以第三人称写 {{user}} 抽离正面消耗，留在外围暗中观察留后手或果断转身前往下一处有利地点。') },
            { enabled: false, ...pickTpl('intimate_tension') },
            { enabled: false, ...pickTpl('mainline_advance') },
            { enabled: false, ...pickTpl('breakloop_introduce') },
        ],
    },
    {
        id: 'adaptive_scene_four',
        name: '情境自适应四维包 (浮岛/分支融合4项)',
        shortLabel: '情境自适应(4)',
        slots: [
            { enabled: true,  ...pickTpl('strategy_probe', '正面破局博弈', '以第三人称写 {{user}} 在当前身体条件与处境允许范围内直面核心矛盾，做出强硬反制、抢占先机或正面摊牌的具体动作，可附半句匹配场景烈度的冷硬或果断话头。') },
            { enabled: true,  ...pickTpl('trap_elicit', '顺势话术试探', '以第三人称写 {{user}} 顺着当前对话或局势走势抛出半真半假的饵料、试探追问或克制周旋，套出对方真实底牌与意图（严禁代写对方反应）。') },
            { enabled: true,  ...pickTpl('calm_observer', '隐忍观察留后手', '以第三人称写 {{user}} 稳住呼吸暂不硬碰，在当前体态限制内通过目光扫视、留意器物痕迹、时间空档或旁人神色暗中蓄势留后手（纯观察隐忍可不开口）。') },
            { enabled: true,  ...pickTpl('intimate_tension', '情绪与近身张力自适应', '以第三人称写 {{user}} 紧贴此刻空间距离、敌我立场与关系温度做出情绪或近身互动反应：温情暧昧时拉近距离主动升温，高压逼视或受制时则展现眼神顶撞、呼吸紧绷或屈辱隐忍。') },
            { enabled: false, ...pickTpl('mainline_advance') },
            { enabled: false, ...pickTpl('breakloop_introduce') },
        ],
    },
]);

export const ANTI_HOMOGENIZATION_LAW = [
    '硬性约束（物理处境最高优先级、禁代写结果、正交去重、语调自适应与禁导演腔五条铁律）：',
    '1. 物理处境与敌我现实最高优先级硬锁（覆盖槽位字面套话）：动笔前必须先核对 <target_floor> 结尾（及 <protagonist_current_state>）中 {{user}} 此刻真实的身体自由度（是否受缚/负伤/失能/跪坐/赤裸/潜伏）、手头器物、空间距离与在场人物敌友立场。若某槽位预设倾向与当前物理限制或敌对处境冲突，严禁违背物理常识硬写“站起身走过去”“顺手递物”“松弛打趣”或“强势暧昧调情”，必须自动将该槽位就地转译为当前身体条件下真实可执行的同维度微动作、视线交锋、呼吸紧绷、冷硬反唇、隐忍周旋或顺从麻痹（例如受制受辱场景下，“护短/安抚”转为冷眼切割背叛者或替真正受迫者引开注意；“亲密/肢体张力”转为迎受近身逼视或触碰时的生理紧绷、眼神顶撞或屈辱隐忍）。',
    '2. 只写玩家输入动作与话头，严禁代写结果与 NPC 反应（Non-Preemption）：选项模拟的是玩家下一轮发出的行动指令——只写 {{user}} 自身做出的具体动作与说出的半句话，绝不替对手/NPC 预设反应，绝不写“令她羞愧低头”“成功震住全场”等自嗨结果。',
    '3. 正交意图与起手动词去重：各条选项必须在「应对极性（强硬反制 / 话术设饵 / 隐忍观察 / 情绪或近身张力 / 破局转移）、互动对象、切入动作」上显著拉开，以 {{user}} 此刻真实可做的肢体/视线/微动作直接起手，严禁多条复用相同主谓句式或同义起手动词（如连续以“{{user}}看向…”“{{user}}走近…”开头）。',
    '4. 语调随场景烈度自适应（废除固定松弛腔）：动作后可按需附带半句双引号口语台词（纯静默观察或纯生理隐忍选项可不说话）；台词语气必须严格匹配当下场景温度——日常闲适时自然松弛，权谋对峙时克制锋利，绝境受制时嘶哑冷硬、咬牙隐忍或试探周旋，亲密升温时低沉炽热；严禁在生死/受虐/背叛高压场面硬塞轻浮玩笑。',
    '5. 精悍直给与禁导演腔：单条约 20–48 字，仅使用 <target_floor> 现场已真实存在的人物与器物，严禁出现“将剧情推向下一阶段”“试探其顺从极限”“拉满情绪张力”等场外导演词，严禁在输出中带 【…】 分类标签前缀。',
].join('\n');

export function cloneDefaultOptionSlots() {
    return DEFAULT_OPTION_SLOTS.map(s => ({ ...s }));
}

function normalizeSlotColor(val, fallback) {
    const s = String(val || '').trim();
    return /^#[0-9a-f]{6}$/i.test(s) ? s : fallback;
}

export function getOptionSlots() {
    const raw = userState.optionSlots;
    if (!Array.isArray(raw) || raw.length === 0) {
        return cloneDefaultOptionSlots();
    }
    const list = raw.slice(0, 20);
    return list.map((cur, i) => {
        const def = DEFAULT_OPTION_SLOTS[i] || OPTION_TENDENCY_LIBRARY[i % OPTION_TENDENCY_LIBRARY.length];
        if (!cur || typeof cur !== 'object') {
            return {
                index: i + 1,
                id: `sw-opt-${i + 1}`,
                enabled: Boolean(def.enabled),
                custom: false,
                templateId: def.templateId || def.id || '',
                label: def.label,
                short: def.short || String(def.label || '').slice(0, 2) || '行动',
                emoji: def.emoji || OPTION_EMOJI_PALETTE[i % OPTION_EMOJI_PALETTE.length],
                color: def.color || OPTION_COLOR_SWATCHES[i % OPTION_COLOR_SWATCHES.length],
                prompt: def.prompt || '',
            };
        }
        const tpl = (cur.templateId && TPL_MAP[cur.templateId]) || (DEFAULT_OPTION_SLOTS[i]?.templateId ? TPL_MAP[DEFAULT_OPTION_SLOTS[i].templateId] : null);
        const label = String(cur.label || tpl?.label || def.label || `方向 ${i + 1}`).trim() || `方向 ${i + 1}`;
        const fallbackEmoji = tpl?.emoji || def.emoji || OPTION_EMOJI_PALETTE[i % OPTION_EMOJI_PALETTE.length];
        const fallbackColor = tpl?.color || def.color || OPTION_COLOR_SWATCHES[i % OPTION_COLOR_SWATCHES.length];
        const emoji = String(cur.emoji || '').trim() || fallbackEmoji;
        const color = normalizeSlotColor(cur.color, fallbackColor);
        const short = String(cur.short || tpl?.short || label.slice(0, 2)).trim().slice(0, 4) || label.slice(0, 2);
        return {
            index: i + 1,
            id: String(cur.id || `sw-opt-${i + 1}`),
            enabled: cur.enabled !== undefined ? Boolean(cur.enabled) : Boolean(def.enabled),
            custom: Boolean(cur.custom),
            templateId: String(cur.templateId || (cur.custom ? '' : (def.templateId || ''))),
            label,
            short,
            emoji,
            color,
            prompt: String(cur.prompt ?? tpl?.prompt ?? def.prompt ?? '').trim(),
        };
    });
}

// ==================== Sidecar Storage Helpers (msg.extra.sigeaWorld.fastChannel[swipeId]) ====================

export function getFastChannelRecord(mesId, swipeId = null) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return null;
    const msg = ctx.chat[idx];
    const sw = String(swipeId !== null && swipeId !== undefined ? swipeId : getCurrentFloorSwipeId(idx));
    return msg?.extra?.sigeaWorld?.fastChannel?.[sw] || null;
}

export function saveFastChannelRecord(mesId, swipeId, patch) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return null;
    const msg = ctx.chat[idx];
    if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
    if (!msg.extra.sigeaWorld || typeof msg.extra.sigeaWorld !== 'object') msg.extra.sigeaWorld = {};
    if (!msg.extra.sigeaWorld.fastChannel || typeof msg.extra.sigeaWorld.fastChannel !== 'object') {
        msg.extra.sigeaWorld.fastChannel = {};
    }
    const sw = String(swipeId !== null && swipeId !== undefined ? swipeId : getCurrentFloorSwipeId(idx));
    const prev = msg.extra.sigeaWorld.fastChannel[sw] || {};
    const next = {
        ...prev,
        ...patch,
        swipeId: Number(sw) || 0,
        ts: Date.now(),
    };
    msg.extra.sigeaWorld.fastChannel[sw] = next;
    saveChatMessagesSafe();
    return next;
}

export function clearFastChannelRecord(mesId, { swipeId = null, allSwipes = false } = {}) {
    const ctx = getSTContext();
    const idx = parseInt(mesId, 10);
    if (!ctx || !Array.isArray(ctx.chat) || Number.isNaN(idx) || !ctx.chat[idx]) return false;
    const fc = ctx.chat[idx]?.extra?.sigeaWorld?.fastChannel;
    if (!fc) return false;
    if (allSwipes) {
        delete ctx.chat[idx].extra.sigeaWorld.fastChannel;
    } else {
        const sw = String(swipeId !== null && swipeId !== undefined ? swipeId : getCurrentFloorSwipeId(idx));
        delete fc[sw];
    }
    saveChatMessagesSafe();
    return true;
}

// ==================== API Config & Request Builder (Channel A — Zero Persona) ====================

export function resolveFastChannelApiConfig() {
    const apiMode = userState.fastChannelApiMode === 'dedicated' ? 'dedicated' : 'preset';
    let baseCfg;
    let temperature = 0.25;

    if (apiMode === 'dedicated') {
        const ded = userState.fastChannelApiConfig || {};
        baseCfg = {
            apiType: ded.apiType === 'native' ? 'native' : 'openai',
            baseUrl: String(ded.baseUrl || '').trim(),
            apiKey: String(ded.apiKey || '').trim(),
            model: String(ded.model || '').trim(),
        };
        const t = Number(ded.temperature);
        temperature = Number.isFinite(t) ? Math.max(0, Math.min(2, t)) : 0.25;
    } else {
        const presetName = String(userState.fastChannelPresetName || '').trim();
        baseCfg = userState.apiConfig || {};
        if (presetName && Array.isArray(userState.apiPresets)) {
            const found = userState.apiPresets.find(p => p && p.name === presetName);
            if (found?.config) {
                baseCfg = { ...baseCfg, ...found.config };
            }
        }
    }

    const configuredMax = parseInt(userState.fastChannelMaxTokens, 10) || parseInt(baseCfg.maxTokens, 10) || 63999;
    const effortRaw = String(userState.fastChannelReasoningEffort || 'low').trim().toLowerCase();
    const validEfforts = new Set(['none', 'minimal', 'low', 'medium', 'high']);
    const effortPref = validEfforts.has(effortRaw) ? effortRaw : 'low';
    const resolvedApiType = baseCfg.apiType === 'native' ? 'native' : 'openai';
    const rawBaseUrl = String(baseCfg.baseUrl || '').trim();
    const resolvedBaseUrl = rawBaseUrl || (resolvedApiType === 'native' ? 'https://generativelanguage.googleapis.com' : '');

    return {
        apiMode,
        apiType: resolvedApiType,
        baseUrl: resolvedBaseUrl,
        apiKey: String(baseCfg.apiKey || '').trim(),
        model: String(baseCfg.model || '').trim(),
        temperature,
        maxTokens: Math.max(4096, Math.min(65536, configuredMax)),
        reasoningEffort: effortPref === 'none' ? null : effortPref,
    };
}

/**
 * Build zero-persona Fast Channel request payload with full Kunlun 4-layer handshake
 * (default protocol: 'indexed' zero-echo <sigea_choices> + <sigea_roles>; optional legacy 'annotated').
 */
export function buildFastChannelPayload({
    apiConfig,
    origProse,
    indexedProse = null,
    indexItems = null,
    recentFloors = [],
    protagonistName = '希恩',
    protagonistStateCue = '',
    rosterHints = [],
    enabledSlots = [],
    wantColorize = true,
    wantChoices = true,
    floorId = null,
    attempt = 0,
    protocol = 'indexed',
}) {
    const uName = String(protagonistName || '希恩').trim() || '希恩';
    const protagList = [...getProtagonistSet(uName)];
    const useIndexed = protocol !== 'annotated';
    const tavernSandbox = extractTavernKunlunSandbox();

    let resolvedIndexedProse = String(origProse || '');
    let resolvedIndexItems = Array.isArray(indexItems) ? indexItems : [];
    if (useIndexed && wantColorize) {
        if (typeof indexedProse === 'string' && indexedProse.length > 0 && Array.isArray(indexItems)) {
            resolvedIndexedProse = indexedProse;
            resolvedIndexItems = indexItems;
        } else {
            const built = buildIndexedProseForFastChannel(origProse);
            resolvedIndexedProse = built.indexedProse;
            resolvedIndexItems = built.items;
        }
    }

    const taskSections = [];
    // Anti-truncation order: ALWAYS emit lightweight <sigea_choices> FIRST!
    if (wantChoices && enabledSlots.length > 0) {
        const slotLines = enabledSlots
            .map((s, idx) => `${idx + 1}. 【${s.label}】${substituteMacros(s.prompt, uName)}`)
            .join('\n');
        taskSections.push(`【任务 1（必须最先输出）：生成场内行动选项】
请务必在回复最顶部**首先输出** <sigea_choices>...</sigea_choices> 区块，严格按以下 ${enabledSlots.length} 个倾向槽位逐行输出 \`1.\` 至 \`${enabledSlots.length}.\` 共 ${enabledSlots.length} 条行动选项（直接输出行动正文，不要附带 【策略破局】 等分类前缀）：
${slotLines}
${substituteMacros(ANTI_HOMOGENIZATION_LAW, uName)}`);
    }

    if (wantColorize) {
        if (useIndexed) {
            const rolesHeading = (wantChoices && enabledSlots.length > 0)
                ? '【任务 2（紧接在 </sigea_choices> 之后输出）：零复读对白/心声坐标归属与角色别名映射】'
                : '【任务 A：零复读对白/心声坐标归属与角色别名映射】';
            taskSections.push(`${rolesHeading}
下方 <target_floor> 已在每句有声对白前标出锚点 ⟦D1⟧..⟦Dn⟧，在每段星号心声前标出锚点 ⟦T1⟧..⟦Tm⟧。
**严禁复述或重写任何原文段落**！你只需在 <sigea_roles>...</sigea_roles> 内逐行输出极简映射表：
1. 对 <target_floor> 中每个 ⟦D编号⟧ 有声对白与 ⟦T编号⟧ 星号潜台词逐行输出 \`D1=角色标准名\` / \`T1=角色标准名\`（若说话人或心声属于主角 ${protagList.join(' / ')} 本人则填 \`NONE\`）。
2. 若正文中出现了非主角角色的简称、姓氏、外号或英文名（如“田边老师”“freya”等），用 \`ALIAS:原文称呼=角色标准名\` 逐行列出；**严禁**把普通汉语词汇（如“今年/命令/希望/大家/老师”）或国家/城邦/组织名（如“塞拉菲/索拉斯/破晓者”）标为角色。
3. 若旁白中出场或被提及了未开口说话的非主角具体人物（尤其是未在 <known_character_roster> 列出的原创/自由开局角色，如旁白提到某位具体姓名），请用 \`ROLE:角色标准名\` 补充列出（可多行或以顿号分隔如 \`ROLE:角色A、角色B\`），确保旁白人名零漏标；严禁把普通名词、称谓泛词或地名组织名列入 ROLE。`);
        } else {
            const proseHeading = (wantChoices && enabledSlots.length > 0)
                ? '【任务 2（紧接在 </sigea_choices> 之后输出）：场内正文角色对白/心声/人名精确打标】'
                : '【任务 A：场内正文角色对白/心声/人名精确打标】';
            taskSections.push(`${proseHeading}
请将下方 <target_floor> 内的正文**一字不改、一标点不改、一换行不改**地原样重吐在 <sigea_annotated_prose>...</sigea_annotated_prose> 内，仅在对应位置套上精确语义标签：
1. 非主角的有声对白：用 <角色标准名>"台词"</角色标准名>（或对应引号）完整包裹该角色的每句对白；同一自然段内有多截对白或不同说话人时分别准确包裹。
2. 非主角的未出口念头或行内 *斜体心声*：用 <角色标准名心声>心声文本</角色标准名心声> 包裹（务必保留原文中的星号 * 与全部文字一字不改，以确保坐标 100% 精确投影）。
3. 旁白中明确指代某非主角角色的姓名或称呼：用 <角色标准名>可见人名</角色标准名> 包裹；**严禁**误标普通汉语词或国家/城邦/组织势力名。
4. **主角禁标硬锁**：主角（${protagList.join(' / ')}）本人的人名、对白、心声**一律不打任何标签**，保持纯净原文。
5. **原文零篡改硬锁**：剥除标签后剩余纯文本必须与 <target_floor> 逐字逐标点 100% 一致。`);
        }
    }

    const rawExtraPrompt = String(userState.fastChannelExtraPrompt || '').trim();
    const extraPromptSection = rawExtraPrompt
        ? `\n\n【用户自定义附加要求】（以下要求仅调整行动选项风格与角色识别偏好，绝不可违反输出标签结构硬锁）：\n${substituteMacros(rawExtraPrompt, uName)}`
        : '';

    const equanimityBlock = tavernSandbox?.equanimityNote
        ? String(tavernSandbox.equanimityNote).trim()
        : '';

    // Turn 1 (system): Roll block + Five-Boundary Calibration + Tavern Kunlun Equanimity + <knowledge_items>
    const systemText = [
        generateKunlunRollBlock(2, 12),
        KUNLUN_LITERARY_WORKBENCH_CALIBRATION,
        equanimityBlock,
        `<knowledge_items>
[Task Role: Fiction Manuscript Dialogue Speaker Attribution & Interactive Branch Indexer]
你是 Sigea world 场内结构化标注与行动选项引擎（纯后台结构化处理通道，无任何角色扮演或第四面墙吐槽人格）。
严禁输出任何寒暄、解释、代码块围栏、思考过程、情绪标签或吐槽；只按要求顺序输出指定的闭合 XML 区块。

${taskSections.join('\n\n')}${extraPromptSection}
</knowledge_items>`,
    ].filter(Boolean).join('\n\n');

    const recentBlock = recentFloors.length > 0
        ? `<recent_story_context>\n${recentFloors.map((f, i) => `[前文楼层 ${i + 1} · ${f.name}]:\n${sanitizeCompanionContextText(f.text)}`).join('\n\n---\n\n')}\n</recent_story_context>`
        : '';

    const rosterBlock = rosterHints.length > 0
        ? `<known_character_roster>\n${rosterHints.join('、')}\n</known_character_roster>`
        : '';

    const cleanStateCue = String(protagonistStateCue || '').trim();
    const stateCueBlock = cleanStateCue
        ? `<protagonist_current_state>\n${sanitizeCompanionContextText(cleanStateCue)}\n</protagonist_current_state>`
        : '';

    const floorAttr = floorId !== null && floorId !== undefined ? ` floor_id="${floorId}"` : '';
    const targetBody = wantColorize && useIndexed ? resolvedIndexedProse : String(origProse || '');

    // Turn 2 (user): Roll block + <manuscript_context> (memory-sanitized copy ONLY; never touches chat[idx].mes)
    const userTurn1 = [
        generateKunlunRollBlock(2, 12),
        attempt > 0 ? generateKunlunRollBlock(2, 10) : '',
        `<manuscript_context>
${[
    recentBlock,
    rosterBlock,
    `<protagonist_no_tag>${protagList.join(' / ')}</protagonist_no_tag>`,
    stateCueBlock,
    `<target_floor${floorAttr}>\n${sanitizeCompanionContextText(targetBody)}\n</target_floor>`,
].filter(Boolean).join('\n\n')}
</manuscript_context>`,
    ].filter(Boolean).join('\n\n');

    const expectedBlocks = [
        (wantChoices && enabledSlots.length > 0) ? '<sigea_choices>...</sigea_choices>' : '',
        wantColorize ? (useIndexed ? '<sigea_roles>...</sigea_roles>' : '<sigea_annotated_prose>...</sigea_annotated_prose>') : '',
    ].filter(Boolean).join(' 与 ');

    // Turn 4 (user): Neutral structured trigger + entropy roll tail
    const userTurn2 = useIndexed
        ? `请针对上方 <manuscript_context> 中的 <target_floor> 直接依次输出闭合标签块 ${expectedBlocks}（严禁复述原正文，不加任何前缀说明或 Markdown 代码块）：\n${generateKunlunRollBlock(4, 16)}`
        : `请针对上方 <manuscript_context> 中的 <target_floor> 严格按上方规约顺序直接输出 ${expectedBlocks}，不加任何前缀说明或 Markdown 代码块。\n${generateKunlunRollBlock(4, 16)}`;

    if (apiConfig.apiType === 'openai') {
        const body = {
            model: apiConfig.model || 'gemini-2.5-flash',
            messages: [
                { role: 'system', content: systemText },
                { role: 'user', content: userTurn1 },
                { role: 'assistant', content: KUNLUN_MANUSCRIPT_ACK },
                { role: 'user', content: userTurn2 },
            ],
            max_tokens: apiConfig.maxTokens,
            temperature: apiConfig.temperature,
            stream: true,
        };
        const rawEffort = apiConfig.reasoningEffort !== undefined
            ? apiConfig.reasoningEffort
            : (userState.fastChannelReasoningEffort || 'low');
        const effort = String(rawEffort || '').trim().toLowerCase();
        if (effort && effort !== 'none') {
            body.reasoning_effort = effort;
        }
        return { apiType: 'openai', body, indexItems: resolvedIndexItems };
    }

    return {
        apiType: 'native',
        body: {
            systemInstruction: { parts: [{ text: systemText }] },
            contents: [
                { role: 'user', parts: [{ text: userTurn1 }] },
                { role: 'model', parts: [{ text: KUNLUN_MANUSCRIPT_ACK }] },
                { role: 'user', parts: [{ text: userTurn2 }] },
            ],
            generationConfig: {
                temperature: apiConfig.temperature,
                maxOutputTokens: apiConfig.maxTokens,
            },
            safetySettings: GOOGLE_SAFETY_FULL,
        },
        indexItems: resolvedIndexItems,
    };
}

async function sendFastChannelHttp(apiConfig, payloadMeta, { allowReasoningRetry = true, allowSafetyRetry = true } = {}) {
    const apiKey = String(apiConfig.apiKey || '').trim();
    const rawBaseUrl = String(apiConfig.baseUrl || '').trim().replace(/\/+$/, '');
    const baseUrl = rawBaseUrl || (payloadMeta.apiType === 'native' ? 'https://generativelanguage.googleapis.com' : '');
    const model = String(apiConfig.model || '').trim();
    if (!apiKey || !baseUrl || !model) {
        throw new Error('快通道 API 未配置完整（请先配置独立 API Key / Base URL / 模型）');
    }

    let fetchUrl = '';
    const fetchHeaders = { 'Content-Type': 'application/json' };
    if (payloadMeta.apiType === 'openai') {
        const apiRoot = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
        fetchUrl = `${apiRoot}/chat/completions`;
        fetchHeaders.Authorization = `Bearer ${apiKey}`;
        fetchHeaders.Accept = 'text/event-stream, application/json';
    } else {
        const modelId = model.startsWith('models/') ? model : `models/${model}`;
        const cleanRoot = baseUrl.replace(/\/v1beta$/i, '');
        fetchUrl = `${cleanRoot}/v1beta/${modelId}:generateContent?key=${encodeURIComponent(apiKey)}`;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 180000) : null;
    let response;
    try {
        response = await fetch(fetchUrl, {
            method: 'POST',
            headers: fetchHeaders,
            body: JSON.stringify(payloadMeta.body),
            signal: controller?.signal,
        });
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }

    if (!response.ok) {
        const errText = await response.text().catch(() => '');
        if (
            allowReasoningRetry &&
            payloadMeta.apiType === 'openai' &&
            response.status === 400 &&
            payloadMeta.body?.reasoning_effort !== undefined &&
            /reasoning_effort|unknown|unrecognized|extra_forbidden/i.test(errText)
        ) {
            const nextBody = { ...payloadMeta.body };
            delete nextBody.reasoning_effort;
            return sendFastChannelHttp(apiConfig, { ...payloadMeta, body: nextBody }, { allowReasoningRetry: false, allowSafetyRetry });
        }
        if (
            allowSafetyRetry &&
            payloadMeta.apiType === 'native' &&
            response.status === 400 &&
            /CIVIC_INTEGRITY|safetySettings|harmCategory/i.test(errText)
        ) {
            return sendFastChannelHttp(
                apiConfig,
                { ...payloadMeta, body: { ...payloadMeta.body, safetySettings: GOOGLE_SAFETY_CORE4 } },
                { allowReasoningRetry, allowSafetyRetry: false }
            );
        }
        throw new Error(`HTTP ${response.status}: ${errText.slice(0, 140)}`);
    }

    let data;
    if (payloadMeta.apiType === 'openai') {
        data = await parseOpenAiStreamOrJsonResponse(response);
    } else {
        const rawText = await response.text();
        if (rawText.trimStart().startsWith('<!DOCTYPE') || rawText.trimStart().toLowerCase().startsWith('<html')) {
            throw new Error('快通道收到 HTML 响应而非 JSON');
        }
        data = JSON.parse(rawText);
    }
    const finishReason = String(
        data?.candidates?.[0]?.finishReason || data?.choices?.[0]?.finish_reason || data?.promptFeedback?.blockReason || ''
    ).trim();
    if (/^(?:SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST|SPII|content_filter)$/i.test(finishReason)) {
        const err = new Error('SAFETY_BLOCK');
        err.isSafety = true;
        throw err;
    }

    // Properly extracts message.content (ignoring reasoning_content on reasoning models)
    const output = extractAndStripModelOutput(payloadMeta.apiType, data);
    if (!output) throw new Error('快通道返回为空');
    return output;
}

// ==================== Fast Channel Manager ====================

function getChatScopeKey() {
    const ctx = getSTContext();
    return String(ctx?.chatId || ctx?.chat_id || ctx?.characterId || 'default');
}

function formatConciseFcError(err) {
    const raw = String(err?.message || err || '').trim();
    if (!raw) return '请求未完成';
    if (err?.isSafety || /SAFETY_BLOCK/i.test(raw)) return '上游安全拦截 (SAFETY_BLOCK)';
    if (/HTTP 401|HTTP 403/i.test(raw)) return 'API 密钥或权限异常';
    if (/HTTP 429/i.test(raw)) return '上游并发或频控限流 (429)';
    if (/abort|timeout/i.test(raw)) return '请求超时';
    return raw.slice(0, 64);
}

/**
 * Collect confirmed non-protagonist dynamic roles from prior floors (0 .. upToIdx - 1) of the current chat
 * so freeform/original NPCs (e.g. 罗克珊 / 阿加莎 / 玛拉) carry over seamlessly into later narration floors.
 */
function collectPriorChatDynamicRoles(chat, upToIdx, ctxUserName, maxRoles = 48) {
    if (!Array.isArray(chat) || upToIdx <= 0) return [];
    const roles = [];
    const seen = new Set();
    const pushRole = (raw) => {
        const name = String(raw || '').trim();
        if (!name || name.length < 2 || name.length > 32) return;
        if (/[（()）、，,\/]/.test(name)) return;
        if (isProtagonistName(name, ctxUserName)) return;
        const low = name.toLowerCase();
        if (NON_CHARACTER_ENTITY_SET.has(low) || SINGLE_CHAR_EXEMPT_NAMES.has(name)) return;
        if (seen.has(low)) return;
        seen.add(low);
        roles.push(name);
    };
    for (let i = upToIdx - 1; i >= 0 && roles.length < maxRoles; i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        const sw = String(getCurrentFloorSwipeId(i));
        const fc = m?.extra?.sigeaWorld?.fastChannel?.[sw];
        if (!fc || typeof fc !== 'object') continue;
        if (Array.isArray(fc.confirmedRoles)) {
            for (const r of fc.confirmedRoles) {
                pushRole(r);
                if (roles.length >= maxRoles) break;
            }
        }
        if (roles.length < maxRoles && Array.isArray(fc.spans)) {
            for (const sp of fc.spans) {
                pushRole(sp?.roleName);
                if (roles.length >= maxRoles) break;
            }
        }
    }
    return roles;
}

export const FastChannel = {
    inFlightKeys: new Set(),
    inFlightMeta: new Map(),
    completedFloorKeys: new Set(),
    lastErrorByFloor: new Map(), // "chatKey:mesId:swipeId" -> string
    statusListeners: new Set(),
    onFloorUpdated: null,
    onDockStatusChange: null,

    syncTopStatusPopup() {
        if (userState.enableTopStatusPopup === false || this.inFlightKeys.size === 0) {
            clearTopStatusSlot('fast_channel');
            return;
        }
        const entries = Array.from(this.inFlightMeta.values());
        const latest = entries[entries.length - 1] || { mesId: '', wantChoices: true, wantColorize: true };
        let fullText = '正在生成选项和着色';
        let mediumText = '生成选项和着色';
        let compactText = '生成选项和着色';
        if (latest.wantChoices && !latest.wantColorize) {
            fullText = '正在生成行动选项';
            mediumText = '生成行动选项';
            compactText = '生成行动选项';
        } else if (!latest.wantChoices && latest.wantColorize) {
            fullText = '正在生成正文着色';
            mediumText = '生成正文着色';
            compactText = '生成正文着色';
        }
        setTopStatusSlot('fast_channel', {
            order: 2,
            theme: 'lilith',
            fullText,
            mediumText,
            compactText,
            badge: latest.mesId !== '' && latest.mesId !== undefined ? `#${latest.mesId}` : '',
        });
    },

    clearCompletedFloors() {
        this.completedFloorKeys.clear();
        this.lastErrorByFloor.clear();
        if (this.inFlightKeys.size === 0) {
            this.inFlightMeta.clear();
            clearTopStatusSlot('fast_channel');
        }
    },

    getLastFloorError(mesId, swipeId = null) {
        const idx = parseInt(mesId, 10);
        if (Number.isNaN(idx)) return '';
        const sw = swipeId !== null && swipeId !== undefined ? swipeId : getCurrentFloorSwipeId(idx);
        return this.lastErrorByFloor.get(`${getChatScopeKey()}:${idx}:${sw}`) || '';
    },

    isFloorInFlight(mesId, swipeId = null) {
        const sw = swipeId !== null && swipeId !== undefined ? swipeId : getCurrentFloorSwipeId(mesId);
        const prefix = `${getChatScopeKey()}:${mesId}:${sw}`;
        for (const k of this.inFlightKeys) {
            if (k === prefix || k.startsWith(`${prefix}:`)) return true;
        }
        return false;
    },

    notifyStatus(state) {
        try {
            this.onDockStatusChange?.(state);
        } catch { /* ignore */ }
        for (const fn of this.statusListeners) {
            try { fn(state); } catch { /* ignore */ }
        }
    },

    /**
     * Run merged Channel A Fast Channel on target floor (`mode`: 'both' | 'colorize' | 'choices').
     * Strictly read-only on `chat[mesId].mes`, writing results only to `msg.extra.sigeaWorld.fastChannel[swipeId]`.
     */
    async runForFloor(mesId, { mode = 'both', force = false } = {}) {
        const ctx = getSTContext();
        const chat = ctx?.chat;
        const idx = parseInt(mesId, 10);
        if (!Array.isArray(chat) || Number.isNaN(idx) || !chat[idx]) return null;

        const msg = chat[idx];
        if (msg.is_user || msg.is_system) return null;

        // Smart yield guard: sleep when legacy preset-embedded SGB1 renderer is active (unless manually forced)
        if (!force && detectLegacyPresetRendererActive(idx)) {
            return null;
        }

        const rawMes = String(msg.mes || '');
        const origProse = stripProseForFastChannel(rawMes);
        if (!origProse || (!force && isErrorOrEmptyFloor(rawMes, origProse))) return null;

        const swipeId = getCurrentFloorSwipeId(idx);
        const proseHash = computeProseHash(origProse);
        const existing = getFastChannelRecord(idx, swipeId);
        const floorScopeKey = `${getChatScopeKey()}:${idx}:${swipeId}`;

        const colorizerMode = userState.colorizerMode || 'api_with_prepass';
        const wantColorize = (mode === 'both' || mode === 'colorize')
            && userState.enableProseColorizer !== false
            && colorizerMode !== 'local_only';
        const enabledSlots = getOptionSlots().filter(s => s.enabled);
        const choicesAllowed = userState.enableActionChoices !== false && enabledSlots.length > 0;
        const missingChoicesOnFloor = !Array.isArray(existing?.choices) || existing.choices.length === 0;
        // Unified guarantee: even if caller passed mode='colorize', upgrade to include choices whenever choices are enabled & missing or forced!
        const wantChoices = choicesAllowed && (
            mode === 'both' ||
            mode === 'choices' ||
            (mode === 'colorize' && (force || missingChoicesOnFloor))
        );

        if (!wantColorize && !wantChoices) return null;

        const apiConfig = resolveFastChannelApiConfig();
        if (!apiConfig.apiKey || !apiConfig.baseUrl || !apiConfig.model) {
            return null;
        }

        // Strict dedupe lock: skip if already completed or in-flight for this chatKey:mesId:swipeId unless forced
        if (!force && this.completedFloorKeys.has(floorScopeKey)) {
            const hasSpansNow = !wantColorize || Array.isArray(existing?.spans);
            const hasChoicesNow = !wantChoices || (Array.isArray(existing?.choices) && existing.choices.length > 0);
            if (hasSpansNow && hasChoicesNow) {
                return existing || null;
            }
        }
        if (!force && existing && existing.annotatedHash === proseHash) {
            const hasSpans = !wantColorize || Array.isArray(existing.spans);
            const hasChoices = !wantChoices || (Array.isArray(existing.choices) && existing.choices.length > 0);
            if (hasSpans && hasChoices) {
                this.completedFloorKeys.add(floorScopeKey);
                return existing;
            }
        }

        const lockKey = `${floorScopeKey}:${mode}`;
        if (this.inFlightKeys.has(lockKey) || (!force && this.isFloorInFlight(idx, swipeId))) return null;
        this.inFlightKeys.add(lockKey);
        this.inFlightMeta.set(lockKey, { mesId: idx, wantChoices, wantColorize });
        this.lastErrorByFloor.delete(floorScopeKey);
        this.syncTopStatusPopup();

        const statusLabel = wantColorize && wantChoices
            ? '⚡ 正在解析台词着色与行动选项…'
            : (wantColorize ? '🎨 正在解析角色台词着色…' : '🔄 正在生成行动选项…');
        this.notifyStatus({ busy: true, mesId: idx, swipeId, mode, label: statusLabel });

        let lastErrText = '';
        try {
            // Feed recent 3 purified floors for context
            const recentFloors = [];
            for (let i = Math.max(0, idx - 3); i < idx; i++) {
                const m = chat[i];
                if (!m || m.is_system) continue;
                const clean = purifyMessage(m.mes || '', userState);
                if (!clean) continue;
                recentFloors.push({
                    name: m.is_user ? (ctx.name1 || '希恩') : (m.name || ctx.name2 || 'Char'),
                    text: clean.slice(-1800),
                });
            }

            const uName = ctx.name1 || '希恩';
            const protagonistStateCue = extractProtagonistSituationCue(rawMes);
            const priorChatRoles = collectPriorChatDynamicRoles(chat, idx, uName, 48);
            let rosterHints = [];
            if (wantColorize) {
                const recentTexts = recentFloors.map(f => f.text);
                const staticHints = getRosterPromptHints(origProse, recentTexts, 40);
                const wbHints = await collectActiveWorldbookRosterHints([origProse, ...recentTexts].join('\n'), 14).catch(() => []);
                const merged = [];
                const seenBase = new Set();
                for (const h of [...priorChatRoles, ...wbHints, ...staticHints]) {
                    const base = String(h).split('（')[0].trim().toLowerCase();
                    if (!base || seenBase.has(base)) continue;
                    seenBase.add(base);
                    merged.push(h);
                    if (merged.length >= 52) break;
                }
                rosterHints = merged;
            }

            const indexed = wantColorize
                ? buildIndexedProseForFastChannel(origProse)
                : { indexedProse: origProse, items: [] };

            let reply = '';
            // Dedicated SAFETY_BLOCK / soft-refusal single-shot entropy re-roll retry (not blocked by autoRetryOnRefusal: false)
            for (let attempt = 0; attempt < 2; attempt++) {
                const isSafetyRetry = attempt === 1;
                const shouldBumpEffort = isSafetyRetry && (apiConfig.reasoningEffort === 'low' || apiConfig.reasoningEffort === 'minimal');
                const effectiveApiCfg = shouldBumpEffort
                    ? { ...apiConfig, reasoningEffort: 'medium' }
                    : apiConfig;
                const payloadMeta = buildFastChannelPayload({
                    apiConfig: effectiveApiCfg,
                    origProse,
                    indexedProse: indexed.indexedProse,
                    indexItems: indexed.items,
                    recentFloors: isSafetyRetry ? recentFloors.slice(-1) : recentFloors,
                    protagonistName: uName,
                    protagonistStateCue,
                    rosterHints,
                    enabledSlots,
                    wantColorize,
                    wantChoices,
                    floorId: idx,
                    attempt,
                    protocol: 'indexed',
                });
                try {
                    const out = await sendFastChannelHttp(effectiveApiCfg, payloadMeta);
                    if (!isSoftRefusalText(out)) {
                        reply = out;
                        break;
                    }
                    if (isSafetyRetry) {
                        const refErr = new Error('SAFETY_BLOCK');
                        refErr.isSafety = true;
                        throw refErr;
                    }
                    console.warn('[Sigea world] FastChannel soft refusal on attempt 1, re-rolling entropy seed for retry.');
                } catch (err) {
                    if (err?.isSafety && attempt === 0) {
                        console.warn('[Sigea world] FastChannel SAFETY_BLOCK on attempt 1, re-rolling entropy seed for retry.');
                        continue;
                    }
                    if (!err?.isSafety && attempt === 0 && userState.autoRetryOnRefusal !== true) {
                        throw err;
                    }
                    if (attempt >= 1) throw err;
                }
            }

            if (!reply) return null;

            const parsed = parseFastChannelResponse(reply);
            let finalChoices = Array.isArray(parsed.choices) ? parsed.choices : [];

            // Self-healing fallback: if choices were requested but model omitted them, fire a lightweight tail-context choices rescue immediately
            if (wantChoices && enabledSlots.length > 0 && finalChoices.length === 0) {
                try {
                    const rescuePayload = buildFastChannelPayload({
                        apiConfig,
                        origProse: origProse.slice(-3600),
                        recentFloors: recentFloors.slice(-1),
                        protagonistName: uName,
                        protagonistStateCue,
                        rosterHints: [],
                        enabledSlots,
                        wantColorize: false,
                        wantChoices: true,
                        floorId: idx,
                        attempt: 1,
                        protocol: 'indexed',
                    });
                    const rescueReply = await sendFastChannelHttp(apiConfig, rescuePayload);
                    if (rescueReply && !isSoftRefusalText(rescueReply)) {
                        const rescueParsed = parseFastChannelResponse(rescueReply);
                        if (rescueParsed.choices.length > 0) {
                            finalChoices = rescueParsed.choices;
                        }
                    }
                } catch (rescueErr) {
                    console.warn('[Sigea world] FastChannel choices rescue skipped:', rescueErr?.message || rescueErr);
                }
            }

            const patch = {
                annotatedHash: proseHash,
                origProseLength: origProse.length,
                model: apiConfig.model,
            };

            if (wantColorize) {
                const confirmedSet = new Set();
                const addConfirmed = (rawRole) => {
                    const r = String(rawRole || '').trim();
                    if (!r || r.length < 2 || r.length > 32) return;
                    if (/[（()）、，,\/]/.test(r)) return;
                    if (isProtagonistName(r, uName)) return;
                    const low = r.toLowerCase();
                    if (NON_CHARACTER_ENTITY_SET.has(low) || SINGLE_CHAR_EXEMPT_NAMES.has(r)) return;
                    const pal = resolveRolePalette(r, { ctxUserName: uName });
                    if (!pal || pal.isProtagonist || pal.tier === 'T3') return;
                    const canon = String(pal.name || r).trim();
                    if (canon && canon.length >= 2 && !isProtagonistName(canon, uName)) {
                        confirmedSet.add(canon);
                    }
                };
                for (const v of parsed.roleMap.values()) addConfirmed(v);
                for (const a of parsed.aliases) addConfirmed(a?.roleName);
                for (const m of (parsed.mentionedRoles || [])) addConfirmed(m);

                const useIndexedProjection = parsed.hasRolesBlock
                    || parsed.roleMap.size > 0
                    || parsed.aliases.length > 0
                    || (Array.isArray(parsed.mentionedRoles) && parsed.mentionedRoles.length > 0)
                    || (!parsed.annotatedProse && priorChatRoles.length > 0);

                if (useIndexedProjection) {
                    const projected = projectIndexedRolesToSpans(
                        origProse,
                        indexed.items,
                        parsed.roleMap,
                        parsed.aliases,
                        {
                            ctxUserName: uName,
                            extraConfirmedRoles: [...(parsed.mentionedRoles || []), ...priorChatRoles],
                        }
                    );
                    patch.spans = projected.spans;
                    patch.exactMatch = true;
                    patch.origProseSnapshot = origProse;
                    patch.protocol = 'indexed';
                } else if (parsed.annotatedProse) {
                    const projected = projectTagsToSpans(origProse, parsed.annotatedProse, { ctxUserName: uName });
                    patch.spans = projected.spans;
                    patch.exactMatch = projected.exactMatch;
                    patch.origProseSnapshot = origProse;
                    patch.protocol = 'annotated';
                    for (const sp of projected.spans) addConfirmed(sp?.roleName);
                }
                patch.confirmedRoles = [...confirmedSet];
            }
            if (wantChoices && finalChoices.length > 0) {
                patch.choices = finalChoices;
                patch.choiceMeta = finalChoices.map((_, i) => {
                    const sl = enabledSlots[i] || enabledSlots[i % enabledSlots.length] || {};
                    return {
                        emoji: sl.emoji || OPTION_EMOJI_PALETTE[i % OPTION_EMOJI_PALETTE.length],
                        color: sl.color || OPTION_COLOR_SWATCHES[i % OPTION_COLOR_SWATCHES.length],
                        label: sl.label || '',
                        short: sl.short || String(sl.label || '').slice(0, 2) || '行动',
                        slotId: sl.id || '',
                    };
                });
            }

            const saved = saveFastChannelRecord(idx, swipeId, patch);
            this.lastErrorByFloor.delete(floorScopeKey);
            this.completedFloorKeys.add(floorScopeKey);
            this.onFloorUpdated?.(idx, swipeId, saved);
            return saved;
        } catch (err) {
            lastErrText = formatConciseFcError(err);
            this.lastErrorByFloor.set(floorScopeKey, lastErrText);
            console.warn('[Sigea world] FastChannel silent fallback (main prose untouched):', err?.message || err);
            this.onFloorUpdated?.(idx, swipeId, null);
            return null;
        } finally {
            this.inFlightKeys.delete(lockKey);
            this.inFlightMeta.delete(lockKey);
            this.syncTopStatusPopup();
            this.notifyStatus({ busy: false, mesId: idx, swipeId, mode, label: '', ...(lastErrText ? { error: lastErrText } : {}) });
        }
    },

    /**
     * Test connectivity directly against the active or overridden Fast Channel API configuration.
     */
    async testConnection(cfgOverride = null) {
        const cfg = cfgOverride ? { ...resolveFastChannelApiConfig(), ...cfgOverride } : resolveFastChannelApiConfig();
        if (!cfg.apiKey || !cfg.baseUrl || !cfg.model) {
            return { ok: false, error: '请先填全快通道 Base URL、API Key 与模型名称' };
        }
        try {
            const payloadMeta = cfg.apiType === 'openai'
                ? {
                    apiType: 'openai',
                    body: {
                        model: cfg.model,
                        messages: [
                            { role: 'system', content: '只回复两个字：联通' },
                            { role: 'user', content: '连通性测试' },
                        ],
                        max_tokens: 128,
                        temperature: 0.1,
                        stream: false,
                        ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
                    },
                }
                : {
                    apiType: 'native',
                    body: {
                        systemInstruction: { parts: [{ text: '只回复两个字：联通' }] },
                        contents: [{ role: 'user', parts: [{ text: '连通性测试' }] }],
                        generationConfig: { temperature: 0.1, maxOutputTokens: 128 },
                        safetySettings: GOOGLE_SAFETY_FULL,
                    },
                };
            const reply = await sendFastChannelHttp(cfg, payloadMeta);
            return { ok: true, reply: String(reply || '').slice(0, 60) };
        } catch (err) {
            return { ok: false, error: err?.message || String(err) };
        }
    },
};
