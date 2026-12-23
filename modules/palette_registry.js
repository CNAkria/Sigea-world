// modules/palette_registry.js — Sigea world v4.0.0 tiered character color registry (B1 28 + 423 Sigea + custom overrides + T3 protagonist lock)

import { getAllPersonas } from './persona.js';
import { getSTContext, userState, saveState } from './storage.js';

/**
 * 19 single-character names in Sigea seed: STRICTLY EXEMPT from local prepass regex
 * to avoid false positives on everyday Chinese words ("今年/命令/希望/黑暗/其余/容易/...").
 * Colored ONLY via semantic Fast Channel spans.
 */
export const SINGLE_CHAR_EXEMPT_NAMES = Object.freeze(new Set([
    '年', '令', '望', '夕', '余', '易', '均', '黑', '宴',
    '澪', '锏', '湘', '黍', '颉', '睚', '绩', '犼', '魈',
]));

/**
 * Everyday Chinese two-character words that coincide with Sigea code names:
 * STRICTLY EXEMPT from local prepass regex; colored ONLY via semantic Fast Channel spans
 * (or when confirmed active in the floor, still guarded by isChineseCompoundCollision).
 */
export const COMMON_WORD_EXEMPT_NAMES = Object.freeze(new Set([
    '园丁', '指针', '电弧', '冰酿', '白雪', '陨星', '觉母',
    '扳机', '跃跃', '汤汤', '极光', '初雪', '远山', '海沫',
    '真言', '黄泉', '夜莺', '白金', '可颂', '萤石', '石棉',
    '铃兰', '忍冬', '雪狐', '北斗',
]));

/**
 * Guard against cross-morpheme Chinese compound false positives when matching two-char role names
 * in prose (both static local prepass and Fast Channel narration mention scan).
 * Example: "嘴巴里" -> "嘴 + 巴里" (cross-morpheme collision) returns true;
 *          "巴里推门走了进来" returns false.
 */
export function isChineseCompoundCollision(fullText, needle, idx) {
    if (!fullText || !needle || idx < 0 || idx + needle.length > fullText.length) return false;
    const prev = idx > 0 ? fullText[idx - 1] : '';
    const next = idx + needle.length < fullText.length ? fullText[idx + needle.length] : '';

    if (needle === '巴里') {
        return Boolean(prev && /[嘴下泥尾大酒网锅盐结哑干皱眼淋]/.test(prev));
    }
    if (needle === '白金') {
        return Boolean((next && /[色发丝戒链币卡星属质]/.test(next)) || (prev && /[纯铂鎏]/.test(prev)));
    }
    if (needle === '扳机') {
        if (prev && /[扣压搭松勾摸握]/.test(prev)) return true;
        const before = fullText.slice(Math.max(0, idx - 6), idx);
        return /(?:扣动|扣下|按下|松开|搭在|轻扣|轻压|手指)[^，。！？\r\n]{0,2}$/.test(before);
    }
    if (needle === '跃跃') {
        return next === '欲';
    }
    if (needle === '极光') {
        return Boolean(prev && /[北南]/.test(prev));
    }
    if (needle === '安娜') {
        return Boolean(prev && /[莉戴乔莫薇露蒂玛索]/.test(prev));
    }
    return false;
}

/**
 * Non-character entity blacklist (nations, cities, regions, continents & factions):
 * Exact lowercase match on roleName — strictly exempt from character palette registration,
 * local prepass, roster hints, and Fast Channel semantic span emission (while leaving real
 * character names such as "塞拉菲娜" completely untouched).
 */
export const NON_CHARACTER_ENTITY_SET = Object.freeze(new Set([
    '塞拉菲', '塞拉菲王国', '索拉斯', '索拉斯帝国', '拉特兰', '新拉特兰', '圣城拉特兰',
    '卡里巴', '伊斯瓦特', '埃兰缇斯', '乌萨斯', '萨尔贡', '莱塔尼亚', '拉布雷利', '塞萨利',
    '瓦什拉', '克拉莱纳', '谢拉格', '蓬莱', '青丘', '菲尔拉迪纳', '菲尔拉迪纳山',
    '雷姆必拓', '陆珊瑚', '镜之城', '罗德尔', '西吉亚', '西吉亚大陆', '幽光', '幽光深渊',
    '天之泪', '天之泪教团', '圣王教会', '黄金树', '破晓者', '混沌破坏者', '六指议会',
    '壁炉之家', '云顶商会', '血伶密教', '武之圣地', '雷亚卢卡利亚', '莱茵星学会',
    '黑钢国际', '深海猎人', '暗鸦守卫',
].map(s => s.toLowerCase())));

/**
 * Locked T3 Protagonist names — NEVER colored in any mode.
 * Includes THE END ancient royal identity (圣王加尔赛力克 / Gaiseric).
 */
export const DEFAULT_PROTAGONIST_NAMES = Object.freeze([
    '希恩', 'Shion', 'shion', '希恩·卡斯兰娜',
    '加尔赛力克', '圣王加尔赛力克', 'Gaiseric', 'gaiseric',
]);

export const RENDER_MODE_META = Object.freeze({
    stroke:   { label: '白字彩边', desc: '白字芯 + 1px 彩色描边 + 分层微光（推荐默认）' },
    solid:    { label: '纯彩字',   desc: '以角色主色渲染字色并附带微光' },
    gradient: { label: '双色渐变', desc: '主辅双色渐变字色 + 轻描边' },
});

/**
 * 100% inherited B1 Class 28 designed members from sgb1_renderer v7.1.1:
 * - T0: Quinn (奎茵) — 1:1 PC original dynamic breathing cyan glow
 * - T1: Core 4 (蕾塞 / 美月 / 芙蕾雅 / 米娜) — 40% static glow
 * - T2: Remaining 23 B1 members — 20% clean static glow
 */
export const B1_PALETTE_28 = Object.freeze([
    {
        id: 'quinn', name: '奎茵', fullName: '奎茵·达文波特', group: 'B1班', faction: 'B1班', tier: 'T0',
        c1: '#00AAFF', c2: '#2563EB', glowStrength: 1.0,
        aliases: ['奎茵', '奎因', '奎茵·达文波特', '奎因·达文波特', '奎茵·席尔瓦', '奎因·席尔瓦', '达文波特', 'Quinn', 'Quinn Davenport', 'Quinn·Silva', 'Quinn Silva', 'Davenport'],
    },
    {
        id: 'reze', name: '蕾塞', fullName: '蕾塞·莎萝诺娃', group: 'B1班', faction: 'B1班', tier: 'T1',
        c1: '#EC2B6E', c2: '#3B82F6', glowStrength: 0.4,
        aliases: ['蕾塞', '蕾塞·莎萝诺娃', '蕾塞 · 莎萝诺娃', '莎萝诺娃', 'Reze', 'Reze Sharonova', 'Reze · Sharonova'],
    },
    {
        id: 'mitsuki', name: '美月', fullName: '美月真宵', group: 'B1班', faction: 'B1班', tier: 'T1',
        c1: '#2563EB', c2: '#5A5CF0', glowStrength: 0.4,
        aliases: ['美月', '美月真宵', '真宵', 'Mitsuki', 'Mitsuki Makaya'],
    },
    {
        id: 'freya', name: '芙蕾雅', fullName: '芙蕾雅·林德奎斯特', group: 'B1班', faction: 'B1班', tier: 'T1',
        c1: '#F59E0B', c2: '#EA580C', glowStrength: 0.4,
        aliases: ['芙蕾雅', '芙蕾雅·林德奎斯特', '林德奎斯特', 'Freya', 'Freya Lindqvist', 'Lindqvist'],
    },
    {
        id: 'mina', name: '米娜', fullName: '米娜·索尔伯格', group: 'B1班', faction: 'B1班', tier: 'T1',
        c1: '#EF3326', c2: '#F97316', glowStrength: 0.4,
        aliases: ['米娜', '米娜·索尔伯格', '索尔伯格', 'Mina', 'Mina Solberg', 'Solberg'],
    },
    {
        id: 'keiko', name: '田边惠子', fullName: '田边惠子', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#9333EA', c2: '#D946EF', glowStrength: 0.2,
        aliases: ['田边惠子', '田边老师', '田边', 'Keiko Tanabe', 'Ms. Tanabe', 'Tanabe', 'Keiko'],
    },
    {
        id: 'callum', name: '卡勒姆', fullName: '卡勒姆·惠特菲尔德', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#EAB308', c2: '#F97316', glowStrength: 0.2,
        aliases: ['卡勒姆', '卡勒姆·惠特菲尔德', '惠特菲尔德', 'Callum', 'Callum Whitfield', 'Whitfield'],
    },
    {
        id: 'ivan', name: '伊万', fullName: '伊万·彼得罗夫', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#18CF91', c2: '#8250F2', glowStrength: 0.2,
        aliases: ['伊万', '伊万·彼得罗夫', '彼得罗夫', 'Ivan', 'Ivan Petrov', 'Petrov'],
    },
    {
        id: 'junior', name: '朱尼尔', fullName: '朱尼尔·阿尔瓦拉多', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#F97316', c2: '#22C55E', glowStrength: 0.2,
        aliases: ['朱尼尔', '朱尼尔·阿尔瓦拉多', '阿尔瓦拉多', 'Junior', 'Junior Alvarado', 'Alvarado'],
    },
    {
        id: 'haruto', name: '石川遥人', fullName: '石川遥人', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#E63E8C', c2: '#9333EA', glowStrength: 0.2,
        aliases: ['石川遥人', '石川', '遥人', 'Haruto', 'Haruto Ishikawa', 'Ishikawa'],
    },
    {
        id: 'noor', name: '努尔', fullName: '努尔·法德尔', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#0EA5E9', c2: '#2563EB', glowStrength: 0.2,
        aliases: ['努尔', '努尔·法德尔', '法德尔', 'Noor', 'Noor Fadel', 'Fadel'],
    },
    {
        id: 'priya', name: '普里娅', fullName: '普里娅·德什穆克', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#C92EE2', c2: '#EC4899', glowStrength: 0.2,
        aliases: ['普里娅', '普里娅·德什穆克', '德什穆克', 'Priya', 'Priya Deshmukh', 'Deshmukh'],
    },
    {
        id: 'wren', name: '雷恩', fullName: '雷恩·萨特克利夫', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#22C55E', c2: '#F43F5E', glowStrength: 0.2,
        aliases: ['雷恩', '雷恩·萨特克利夫', '萨特克利夫', 'Wren', 'Wren Sutcliffe', 'Sutcliffe'],
    },
    {
        id: 'beatriz', name: '贝亚特丽斯', fullName: '贝亚特丽斯·诺盖拉', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#DB2777', c2: '#F59E0B', glowStrength: 0.2,
        aliases: ['贝亚特丽斯', '贝阿特丽丝', '贝亚特丽斯·诺盖拉', '诺盖拉', 'Beatriz', 'Beatriz Nogueira', 'Nogueira'],
    },
    {
        id: 'jamal', name: '贾马尔', fullName: '贾马尔·巴克尔', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#D9822B', c2: '#EA580C', glowStrength: 0.2,
        aliases: ['贾马尔', '贾马尔·巴克尔', '巴克尔', 'Jamal', 'Jamal Bakr', 'Bakr'],
    },
    {
        id: 'elif', name: '埃利夫', fullName: '埃利夫·伊尔迪兹', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#E63956', c2: '#E07A3F', glowStrength: 0.2,
        aliases: ['埃利夫', '艾莉芙', '埃利夫·伊尔迪兹', '伊尔迪兹', 'Elif', 'Elif Yildiz', 'Yildiz'],
    },
    {
        id: 'aditi', name: '阿迪蒂', fullName: '阿迪蒂·拉奥', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#4F46E5', c2: '#3B82F6', glowStrength: 0.2,
        aliases: ['阿迪蒂', '阿迪蒂·拉奥', '拉奥', 'Aditi', 'Aditi Rao'],
    },
    {
        id: 'adaeze', name: '阿达泽', fullName: '阿达泽·奥宾纳', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#2E6EE8', c2: '#E11D48', glowStrength: 0.2,
        aliases: ['阿达泽', '阿达泽·奥宾纳', '奥宾纳', 'Adaeze', 'Adaeze Obinna', 'Obinna'],
    },
    {
        id: 'hana', name: '藤原花', fullName: '藤原花', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#7C3AED', c2: '#E84A9C', glowStrength: 0.2,
        aliases: ['藤原花', '藤原', 'Hana', 'Hana Fujiwara', 'Fujiwara'],
    },
    {
        id: 'ingrid', name: '英格丽德', fullName: '英格丽德·奥耶拉兰', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#0CA6DC', c2: '#F59E0B', glowStrength: 0.2,
        aliases: ['英格丽德', '英格丽德·奥耶拉兰', '奥耶拉兰', 'Ingrid', 'Ingrid Oyelaran', 'Oyelaran'],
    },
    {
        id: 'femi', name: '费米', fullName: '费米·阿德耶米', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#E0651E', c2: '#EAB308', glowStrength: 0.2,
        aliases: ['费米', '费米·阿德耶米', '阿德耶米', 'Femi', 'Femi Adeyemi', 'Adeyemi'],
    },
    {
        id: 'grace', name: '格蕾丝', fullName: '格蕾丝·惠特菲尔德', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#E83B8E', c2: '#EAB308', glowStrength: 0.2,
        aliases: ['格蕾丝', '格蕾丝·惠特菲尔德', 'Grace', 'Grace Whitfield'],
    },
    {
        id: 'darius', name: '达里乌斯', fullName: '达里乌斯·科尔', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#EA580C', c2: '#DC2626', glowStrength: 0.2,
        aliases: ['达里乌斯', '达里乌斯·科尔', '科尔', 'Darius', 'Darius Cole'],
    },
    {
        id: 'chris', name: '克里斯', fullName: '克里斯·乔杜里', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#D9B60B', c2: '#65CC2A', glowStrength: 0.2,
        aliases: ['克里斯', '克里斯·乔杜里', '乔杜里', 'Chris', 'Chris Choudhary', 'Choudhary'],
    },
    {
        id: 'chenwei', name: '陈伟', fullName: '陈伟', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#1AC9B5', c2: '#0EA5E9', glowStrength: 0.2,
        aliases: ['陈伟', 'Chen Wei', 'Chen'],
    },
    {
        id: 'leo', name: '利奥', fullName: '利奥·马尔凯蒂', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#0CC0DE', c2: '#F4B41A', glowStrength: 0.2,
        aliases: ['利奥', '利奥·马尔凯蒂', '马尔凯蒂', 'Leo', 'Leo Marchetti', 'Marchetti'],
    },
    {
        id: 'nate', name: '内特', fullName: '内特·希金斯', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#2ECC5A', c2: '#DFC920', glowStrength: 0.2,
        aliases: ['内特', '内特·希金斯', '希金斯', 'Nate', 'Nate Higgins', 'Higgins'],
    },
    {
        id: 'omar', name: '奥马尔', fullName: '奥马尔·法鲁克', group: 'B1班', faction: 'B1班', tier: 'T2',
        c1: '#80CB1B', c2: '#D49A1A', glowStrength: 0.2,
        aliases: ['奥马尔', '奥马尔·法鲁克', '法鲁克', 'Omar', 'Omar Farouk', 'Farouk'],
    },
]);

/**
 * High-contrast T1 signature dual-color palettes for major Sigea leads
 * (破晓者 / 六指议会 / 血伶×云顶 / 壁炉之家 / 圣王教会 / 深海猎人 / 龙族核心).
 */
export const SIGEA_T1_OVERRIDES = Object.freeze({
    // 破晓者核心
    '艾薇尔':       { tier: 'T1', c1: '#E11D48', c2: '#9F1239' }, // 真祖深绯
    '艾露':         { tier: 'T1', c1: '#F59E0B', c2: '#EA580C' }, // 烈阳琥珀金
    '安琳':         { tier: 'T1', c1: '#10B981', c2: '#0D9488' }, // 翡翠玉青
    '库帕拉':       { tier: 'T1', c1: '#38BDF8', c2: '#94A3B8' }, // 霜狼银青
    '昔兰尼':       { tier: 'T1', c1: '#A855F7', c2: '#F59E0B' }, // 魅魔紫金
    '莱拉':         { tier: 'T1', c1: '#FB7185', c2: '#F59E0B' }, // 王室绯金
    '铁竹心':       { tier: 'T1', c1: '#C2410C', c2: '#EA580C' }, // 赤铜
    '阿托菲':       { tier: 'T1', c1: '#3B82F6', c2: '#6366F1' }, // 魔皇苍蓝
    '薇拉':         { tier: 'T1', c1: '#818CF8', c2: '#38BDF8' },
    '薇拉（风凌）': { tier: 'T1', c1: '#818CF8', c2: '#38BDF8' },
    '西比尔':       { tier: 'T1', c1: '#F97316', c2: '#F59E0B' },
    '泽菲拉':       { tier: 'T1', c1: '#EAB308', c2: '#F97316' },
    '雅拉':         { tier: 'T1', c1: '#2DD4BF', c2: '#0EA5E9' },
    '沙姆哈特':     { tier: 'T1', c1: '#D97706', c2: '#F59E0B' },
    '佩蕾':         { tier: 'T1', c1: '#0EA5E9', c2: '#38BDF8' },
    '凯尔希':       { tier: 'T1', c1: '#34D399', c2: '#10B981' },
    '杜宾':         { tier: 'T1', c1: '#EF4444', c2: '#B91C1C' },
    '希瓦利艾':     { tier: 'T1', c1: '#CBD5E1', c2: '#60A5FA' },
    '简妮·卡弗':    { tier: 'T1', c1: '#84CC16', c2: '#22C55E' },
    '艾丝缇':       { tier: 'T1', c1: '#A855F7', c2: '#EC4899' },
    '奎茵·席尔瓦':  { tier: 'T0', c1: '#00AAFF', c2: '#2563EB' },

    // 血伶密教 × 云顶商会 × 六指议会
    '珂薇因':       { tier: 'T1', c1: '#E11D48', c2: '#BE123C' },
    '洛伦兹蝴蝶':   { tier: 'T1', c1: '#60A5FA', c2: '#A855F7' },
    '天使娜娜':     { tier: 'T1', c1: '#EC4899', c2: '#F472B6' },
    '莉拉·卡米娅':  { tier: 'T1', c1: '#F472B6', c2: '#FB7185' },
    '蜜尔卡':       { tier: 'T1', c1: '#38BDF8', c2: '#A855F7' },
    '艾什':         { tier: 'T1', c1: '#F59E0B', c2: '#EF4444' },
    '梵朵娜·梅斯塔隆': { tier: 'T1', c1: '#EAB308', c2: '#D97706' },
    '绀紫腕（紫罗兰）': { tier: 'T1', c1: '#A855F7', c2: '#EC4899' },
    '紫罗兰（绀紫腕）': { tier: 'T1', c1: '#A855F7', c2: '#EC4899' },
    '德布鲁因':     { tier: 'T1', c1: '#10B981', c2: '#14B8A6' },
    '觉母':         { tier: 'T1', c1: '#C026D3', c2: '#7C3AED' },
    '瑾瑜':         { tier: 'T1', c1: '#F59E0B', c2: '#EC4899' },

    // 壁炉之家
    '阿蕾奇诺':     { tier: 'T1', c1: '#DC2626', c2: '#991B1B' },
    '卡芙卡':       { tier: 'T1', c1: '#C026D3', c2: '#9333EA' },
    '坎特雷拉':     { tier: 'T1', c1: '#818CF8', c2: '#6366F1' },
    '海蒂·汤姆森':  { tier: 'T1', c1: '#F43F5E', c2: '#FB7185' },
    '伊芙琳·舒瓦利耶': { tier: 'T1', c1: '#A855F7', c2: '#EC4899' },
    '简·杜':        { tier: 'T1', c1: '#10B981', c2: '#38BDF8' },

    // 圣王教会 & 深海猎人 & 龙族核心
    '蕾缪乐':       { tier: 'T1', c1: '#FB7185', c2: '#F43F5E' },
    '闪灵':         { tier: 'T1', c1: '#FDE047', c2: '#F59E0B' },
    '莫斯提马':     { tier: 'T1', c1: '#2563EB', c2: '#38BDF8' },
    '阿格莱雅':     { tier: 'T1', c1: '#F59E0B', c2: '#FBBF24' },
    '斯卡蒂':       { tier: 'T1', c1: '#3B82F6', c2: '#1D4ED8' },
    '劳伦缇娜':     { tier: 'T1', c1: '#93C5FD', c2: '#60A5FA' },
    '歌蕾蒂娅':     { tier: 'T1', c1: '#64748B', c2: '#94A3B8' },
    '年':           { tier: 'T1', c1: '#EF4444', c2: '#F97316' },
    '令':           { tier: 'T1', c1: '#38BDF8', c2: '#818CF8' },
    '夕':           { tier: 'T1', c1: '#10B981', c2: '#6366F1' },
    '黍':           { tier: 'T1', c1: '#84CC16', c2: '#10B981' },

    // 终章 THE END 核心角色（拉特兰皇室 / 雷亚卢卡利亚）
    '摩妮娅':       { tier: 'T1', c1: '#F43F5E', c2: '#3B82F6' },
    '圣摩妮娅':     { tier: 'T1', c1: '#F43F5E', c2: '#3B82F6' },
    '塞丽斯塔':     { tier: 'T1', c1: '#38BDF8', c2: '#818CF8' },
    '塞丽斯塔·瓦尔索恩': { tier: 'T1', c1: '#38BDF8', c2: '#818CF8' },
    '高雯':         { tier: 'T1', c1: '#FDE68A', c2: '#F59E0B' },
    '高雯·梅斯塔隆': { tier: 'T1', c1: '#FDE68A', c2: '#F59E0B' },
    '蜜璃':         { tier: 'T1', c1: '#FB7185', c2: '#34D399' },
});

/**
 * Curated static fallback entries for major canon leads that may not appear in sigea_seed.json
 * (e.g., THE END route key characters), ensuring exact T1 palettes, aliases & prepass support.
 */
export const STATIC_SPECIAL_PALETTES = Object.freeze([
    {
        id: 'special_monia',
        name: '摩妮娅',
        fullName: '圣摩妮娅·贞德·梅斯塔隆',
        group: '拉特兰皇室',
        faction: '圣王教会',
        tier: 'T1',
        c1: '#F43F5E',
        c2: '#3B82F6',
        glowStrength: 0.4,
        aliases: ['摩妮娅', '圣摩妮娅', '圣摩妮娅·贞德·梅斯塔隆', 'Monia'],
    },
    {
        id: 'special_celista',
        name: '塞丽斯塔',
        fullName: '塞丽斯塔·瓦尔索恩',
        group: '雷亚卢卡利亚',
        faction: '雷亚卢卡利亚',
        tier: 'T1',
        c1: '#38BDF8',
        c2: '#818CF8',
        glowStrength: 0.4,
        aliases: ['塞丽斯塔', '塞丽斯塔·瓦尔索恩', 'Celista', 'Celista Valthorne'],
    },
    {
        id: 'special_gawain',
        name: '高雯',
        fullName: '高雯·梅斯塔隆',
        group: '拉特兰皇室',
        faction: '圣王教会',
        tier: 'T1',
        c1: '#FDE68A',
        c2: '#F59E0B',
        glowStrength: 0.4,
        aliases: ['高雯', '高雯·梅斯塔隆', '象牙王', 'Gawain'],
    },
    {
        id: 'special_mitsuri',
        name: '蜜璃',
        fullName: '蜜璃·梅斯塔隆',
        group: '拉特兰皇室',
        faction: '圣王教会',
        tier: 'T1',
        c1: '#FB7185',
        c2: '#34D399',
        glowStrength: 0.4,
        aliases: ['蜜璃', '蜜璃·梅斯塔隆', 'Mitsuri'],
    },
]);

/**
 * Faction/Region base HSL hues for deterministic, glare-free T2 palette generation.
 */
const FACTION_BASE_HUE = Object.freeze({
    '破晓者': 348,
    'B1班': 210,
    '壁炉之家': 352,
    '血伶密教': 330,
    '云顶商会': 315,
    '深海猎人': 205,
    '圣王教会': 42,
    '天之泪教团': 258,
    '暗鸦守卫': 225,
    '武之圣地': 16,
    '莱茵星学会': 192,
    '萨卢佐家族': 28,
    '蛇咬会': 142,
    '雷亚卢卡利亚': 222,
    '黑云会': 272,
    '黑钢国际': 198,
    '菲尔拉迪纳山龙族帝国': 162,
    '乌萨斯帝国': 356,
    '伊斯瓦特自由共和国': 185,
    '埃兰缇斯': 48,
    '塞拉菲王国': 38,
    '塞萨利王国': 26,
    '拉布雷利': 284,
    '莱塔尼亚': 266,
    '萨尔贡': 32,
    '镜之城': 196,
    '谢拉格雪山脉': 202,
    '苍郁深林&阿什威克': 148,
    '乌尔克': 18,
    '朗莫尔平原': 88,
    '卡里巴峡谷&法姆亚兹拉': 35,
    '塞罗山脉&青丘': 322,
    '克拉莱纳': 174,
    '冒险者公会': 40,
    '原版莉莉丝': 338,
});

function fnv1aHash(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function hslToHex(h, s, l) {
    const hh = ((h % 360) + 360) % 360;
    const ss = Math.max(0, Math.min(100, s)) / 100;
    const ll = Math.max(0, Math.min(100, l)) / 100;
    const c = (1 - Math.abs(2 * ll - 1)) * ss;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = ll - c / 2;
    let r = 0; let g = 0; let b = 0;
    if (hh < 60) { r = c; g = x; }
    else if (hh < 120) { r = x; g = c; }
    else if (hh < 180) { g = c; b = x; }
    else if (hh < 240) { g = x; b = c; }
    else if (hh < 300) { r = x; b = c; }
    else { r = c; b = x; }
    const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function deriveFactionPair(group, nameKey) {
    const hash = fnv1aHash(`${group}|${nameKey}`);
    const baseHue = FACTION_BASE_HUE[group] ?? (hash % 360);
    const delta = ((hash % 37) - 18); // ±18 deg micro-offset
    const h1 = (baseHue + delta + 360) % 360;
    const h2 = (h1 + 26 + (hash % 18)) % 360;
    const sat = 66 + (hash % 16); // 66..81%
    const light = 54 + ((hash >> 5) % 12); // 54..65%
    return {
        c1: hslToHex(h1, sat, light),
        c2: hslToHex(h2, Math.max(58, sat - 4), Math.min(68, light + 4)),
    };
}

function normalizeRoleKey(name) {
    return String(name || '').trim().toLowerCase();
}

function cleanDisplayBase(name) {
    return String(name || '')
        .replace(/（[^）]*）|\([^)]*\)/g, '')
        .trim();
}

export function getProtagonistSet(ctxUserName = null) {
    const set = new Set(DEFAULT_PROTAGONIST_NAMES.map(s => s.toLowerCase()));
    const liveName = String(ctxUserName ?? getSTContext()?.name1 ?? '').trim();
    if (liveName && liveName.length >= 1 && !['user', 'you', '你', '用户', '主角'].includes(liveName.toLowerCase())) {
        set.add(liveName.toLowerCase());
    }
    return set;
}

export function isProtagonistName(name, ctxUserName = null) {
    const norm = normalizeRoleKey(name);
    if (!norm) return false;
    const base = normalizeRoleKey(cleanDisplayBase(name));
    const set = getProtagonistSet(ctxUserName);
    return set.has(norm) || set.has(base);
}

let cachedCatalogSig = '';
let cachedEntries = [];
let cachedAliasMap = new Map();
let cachedPrepassList = [];

function rebuildCatalogIfNeeded() {
    const allPersonas = getAllPersonas();
    const sig = `${allPersonas.length}:${allPersonas[0]?.id || ''}:${allPersonas[allPersonas.length - 1]?.id || ''}`;
    if (sig === cachedCatalogSig && cachedEntries.length > 0) return;

    const entries = [];
    const byNormName = new Map();
    const aliasMap = new Map();

    const registerAliases = (entry, aliasList) => {
        for (const raw of aliasList) {
            const a = String(raw || '').trim();
            if (!a) continue;
            const low = a.toLowerCase();
            if (!aliasMap.has(low)) {
                aliasMap.set(low, entry);
            }
        }
    };

    // 1. Register all 28 B1 characters first (highest fidelity & priority)
    for (const b1 of B1_PALETTE_28) {
        const entry = {
            id: `b1_${b1.id}`,
            name: b1.name,
            fullName: b1.fullName,
            group: 'B1班',
            faction: b1.faction || 'B1班',
            tier: b1.tier,
            c1: b1.c1,
            c2: b1.c2,
            glowStrength: b1.glowStrength,
            aliases: [...b1.aliases],
            source: 'b1_28',
        };
        entries.push(entry);
        byNormName.set(normalizeRoleKey(b1.name), entry);
        registerAliases(entry, [b1.name, b1.fullName, ...b1.aliases]);
    }

    // 1b. Register curated static fallback canon leads (e.g. THE END route: 摩妮娅 / 塞丽斯塔 / 高雯 / 蜜璃)
    for (const sp of STATIC_SPECIAL_PALETTES) {
        const entry = {
            id: sp.id,
            name: sp.name,
            fullName: sp.fullName,
            group: sp.group,
            faction: sp.faction || sp.group,
            tier: sp.tier,
            c1: sp.c1,
            c2: sp.c2,
            glowStrength: sp.glowStrength,
            aliases: [...sp.aliases],
            source: 'special_static',
        };
        entries.push(entry);
        byNormName.set(normalizeRoleKey(sp.name), entry);
        registerAliases(entry, [sp.name, sp.fullName, ...sp.aliases]);
    }

    // 2. Integrate all 423 Sigea seed + imported + custom personas
    for (const p of allPersonas) {
        if (!p || !p.name || p.source === 'lilith') continue;
        const name = String(p.name).trim();
        const baseName = cleanDisplayBase(name) || name;
        const norm = normalizeRoleKey(baseName);

        // Skip non-character organization/region/kingdom entries (e.g. "塞拉菲 | 欧洛克斯家族")
        if (NON_CHARACTER_ENTITY_SET.has(normalizeRoleKey(name)) || NON_CHARACTER_ENTITY_SET.has(norm)) {
            continue;
        }

        // Merge aliases into existing B1 entry if same person (e.g. 奎茵·席尔瓦, 蕾塞, 美月, 芙蕾雅, 米娜)
        const existing = aliasMap.get(normalizeRoleKey(name)) || aliasMap.get(norm) || byNormName.get(norm);
        if (existing) {
            const extraKeys = [name, baseName, ...(Array.isArray(p.triggerKeys) ? p.triggerKeys : [])]
                .map(k => String(k || '').trim())
                .filter(k => k && !NON_CHARACTER_ENTITY_SET.has(k.toLowerCase()));
            for (const k of extraKeys) {
                if (!existing.aliases.includes(k)) existing.aliases.push(k);
            }
            registerAliases(existing, extraKeys);
            if (!existing.personaId) existing.personaId = p.id;
            continue;
        }

        const sigOverride = SIGEA_T1_OVERRIDES[name] || SIGEA_T1_OVERRIDES[baseName];
        const group = p.group || '各大派系';
        const pair = sigOverride
            ? { c1: sigOverride.c1, c2: sigOverride.c2 }
            : deriveFactionPair(group, name);
        const tier = sigOverride ? sigOverride.tier : 'T2';
        const glowStrength = tier === 'T0' ? 1.0 : (tier === 'T1' ? 0.4 : 0.2);

        const aliases = [...new Set([
            name,
            baseName,
            ...(Array.isArray(p.triggerKeys) ? p.triggerKeys : []),
        ].map(k => String(k || '').trim()).filter(k => k && !NON_CHARACTER_ENTITY_SET.has(k.toLowerCase())))];

        const entry = {
            id: p.id || `sigea_${fnv1aHash(name).toString(36)}`,
            personaId: p.id,
            name: baseName,
            fullName: name,
            group,
            faction: group,
            tier,
            c1: pair.c1,
            c2: pair.c2,
            glowStrength,
            aliases,
            source: p.source || 'sigea',
        };
        entries.push(entry);
        byNormName.set(norm, entry);
        registerAliases(entry, aliases);
    }

    // 3. Build safe local prepass entries (longest-first, using ONLY unambiguous proper character names —
    //    never noisy worldbook triggerKeys like locations/titles/idioms — and strictly excluding
    //    all 19 single-char names, all 7 common-word names, short ASCII < 4, and T3 protagonists).
    const prepass = [];
    const seenPrepassText = new Set();
    const COMMON_DESC_EXEMPT = new Set(['召唤', '暗鸦', '黑骑士', '狮子王', '睚眦', '小树', '小轴', '妈妈酱', '仙王座']);

    for (const entry of entries) {
        const safeNames = (entry.source === 'b1_28' || entry.source === 'special_static')
            ? [entry.name, entry.fullName, ...entry.aliases]
            : [entry.name, entry.fullName];

        for (const rawName of safeNames) {
            const txt = String(rawName || '').trim();
            if (!txt) continue;
            if (isProtagonistName(txt)) continue;
            // Strict exemption: 19 single-char names & any single character
            if (txt.length <= 1 || SINGLE_CHAR_EXEMPT_NAMES.has(txt)) continue;
            // Strict exemption: common Chinese 2-char words & generic titles
            if (COMMON_WORD_EXEMPT_NAMES.has(txt) || COMMON_DESC_EXEMPT.has(txt)) continue;
            // Skip parenthetical composite display names containing punctuation/slashes
            if (/[（()）、，,\/]/.test(txt)) continue;
            // For pure ASCII aliases, require length >= 4 to prevent matching short English words
            const isAscii = /^[A-Za-z0-9\s.'\-]+$/.test(txt);
            if (isAscii && txt.length < 4) continue;

            const low = txt.toLowerCase();
            if (seenPrepassText.has(low)) continue;
            seenPrepassText.add(low);
            prepass.push({
                text: txt,
                roleName: entry.name,
                isAscii,
                entry,
            });
        }
    }
    prepass.sort((a, b) => b.text.length - a.text.length);

    cachedCatalogSig = sig;
    cachedEntries = entries;
    cachedAliasMap = aliasMap;
    cachedPrepassList = prepass;
}

export function getColorizerPrefs() {
    const raw = userState.colorizerPrefs;
    if (!raw || typeof raw !== 'object') {
        return { renderMode: 'stroke', syncBubbleColor: true, overrides: {} };
    }
    return {
        renderMode: ['stroke', 'solid', 'gradient'].includes(raw.renderMode) ? raw.renderMode : 'stroke',
        syncBubbleColor: raw.syncBubbleColor !== false,
        overrides: raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : {},
    };
}

export function setRoleColorOverride(roleName, patch) {
    if (!roleName) return;
    const prefs = getColorizerPrefs();
    const key = cleanDisplayBase(roleName) || String(roleName).trim();
    const prev = prefs.overrides[key] || {};
    const next = { ...prev, ...patch };
    const nextOverrides = { ...prefs.overrides, [key]: next };
    userState.colorizerPrefs = { ...prefs, overrides: nextOverrides };
    saveState();
}

export function resetRoleColorOverride(roleName) {
    if (!roleName) return;
    const prefs = getColorizerPrefs();
    const key = cleanDisplayBase(roleName) || String(roleName).trim();
    const nextOverrides = { ...prefs.overrides };
    delete nextOverrides[key];
    userState.colorizerPrefs = { ...prefs, overrides: nextOverrides };
    saveState();
}

export function setColorizerRenderMode(mode) {
    if (!['stroke', 'solid', 'gradient'].includes(mode)) return;
    const prefs = getColorizerPrefs();
    userState.colorizerPrefs = { ...prefs, renderMode: mode };
    saveState();
}

/**
 * Resolve final palette for any roleName (supports B1 28, 423 Sigea, dynamic unknown NPCs, and user overrides).
 * Protagonists ALWAYS resolve to tier 'T3' (uncolored).
 */
export function resolveRolePalette(roleName, { overrides = null, ctxUserName = null } = {}) {
    const raw = String(roleName || '').trim();
    if (!raw || isProtagonistName(raw, ctxUserName)) {
        return {
            id: 'protagonist',
            name: raw || '希恩',
            tier: 'T3',
            c1: '',
            c2: '',
            glowStrength: 0,
            renderMode: 'none',
            faction: '主角',
            isProtagonist: true,
        };
    }

    rebuildCatalogIfNeeded();
    const prefs = getColorizerPrefs();
    const ovMap = overrides || prefs.overrides || {};
    const low = raw.toLowerCase();
    const base = cleanDisplayBase(raw) || raw;
    const baseLow = base.toLowerCase();

    const found = cachedAliasMap.get(low) || cachedAliasMap.get(baseLow) || null;
    const canonicalName = found ? found.name : base;
    const userOv = ovMap[canonicalName] || ovMap[raw] || ovMap[base] || null;

    if (found) {
        const tier = userOv?.tier || found.tier;
        const c1 = userOv?.c1 || found.c1;
        const c2 = userOv?.c2 || found.c2;
        const renderMode = userOv?.renderMode || prefs.renderMode || 'stroke';
        return {
            ...found,
            c1,
            c2,
            tier,
            renderMode,
            isCustomized: Boolean(userOv),
            isProtagonist: false,
        };
    }

    // Dynamic NPC / unlisted character -> deterministic pleasant T2 pair
    const dynPair = deriveFactionPair('动态角色', canonicalName);
    return {
        id: `dyn_${fnv1aHash(canonicalName).toString(36)}`,
        name: canonicalName,
        fullName: raw,
        group: '场内动态角色',
        faction: '场内动态角色',
        tier: userOv?.tier || 'T2',
        c1: userOv?.c1 || dynPair.c1,
        c2: userOv?.c2 || dynPair.c2,
        glowStrength: 0.2,
        renderMode: userOv?.renderMode || prefs.renderMode || 'stroke',
        aliases: [canonicalName],
        isCustomized: Boolean(userOv),
        isProtagonist: false,
    };
}

/**
 * Look up effective bubble accent color when syncBubbleColor is enabled.
 */
export function getSyncedBubbleColor(persona) {
    if (!persona || persona.source === 'lilith') return persona?.color || '#ff0055';
    const prefs = getColorizerPrefs();
    if (!prefs.syncBubbleColor) return persona.color || '#d4a853';
    const pal = resolveRolePalette(persona.name);
    if (pal && !pal.isProtagonist && pal.c1) return pal.c1;
    return persona.color || '#d4a853';
}

export function getAllPaletteEntries() {
    rebuildCatalogIfNeeded();
    return cachedEntries;
}

export function getAllPaletteFactions() {
    rebuildCatalogIfNeeded();
    const counts = new Map();
    for (const e of cachedEntries) {
        const f = e.faction || '其他';
        counts.set(f, (counts.get(f) || 0) + 1);
    }
    return [...counts.entries()]
        .map(([faction, count]) => ({ faction, count }))
        .sort((a, b) => {
            if (a.faction === 'B1班') return -1;
            if (b.faction === 'B1班') return 1;
            if (a.faction === '破晓者') return -1;
            if (b.faction === '破晓者') return 1;
            return b.count - a.count;
        });
}

export function getSafeLocalPrepassEntries() {
    rebuildCatalogIfNeeded();
    return cachedPrepassList;
}

/**
 * Collect concise character roster hints relevant to the current floor and recent context
 * so the Fast Channel LLM uses exact canonical role names.
 */
export function getRosterPromptHints(currentText = '', recentTexts = [], maxHints = 40) {
    rebuildCatalogIfNeeded();
    const combined = [String(currentText || ''), ...(Array.isArray(recentTexts) ? recentTexts : [])].join('\n');
    const matched = [];
    const seen = new Set();

    // Prioritize characters whose canonical name or aliases appear in the text
    for (const entry of cachedEntries) {
        if (seen.has(entry.name)) continue;
        const hit = entry.aliases.some(a => {
            if (!a) return false;
            if (a.length === 1) return combined.includes(a);
            return combined.toLowerCase().includes(a.toLowerCase());
        });
        if (hit) {
            seen.add(entry.name);
            const aliasPreview = entry.aliases.filter(a => a !== entry.name).slice(0, 3).join('/');
            matched.push(aliasPreview ? `${entry.name}（别名：${aliasPreview}）` : entry.name);
            if (matched.length >= maxHints) break;
        }
    }

    // Always include B1 Core 5 + Dawnbreaker core leads if room remains
    const coreFallbacks = ['奎茵', '蕾塞', '美月', '芙蕾雅', '米娜', '艾薇尔', '艾露', '安琳', '库帕拉', '昔兰尼', '莱拉'];
    for (const name of coreFallbacks) {
        if (matched.length >= maxHints) break;
        if (!seen.has(name)) {
            seen.add(name);
            matched.push(name);
        }
    }

    return matched;
}
