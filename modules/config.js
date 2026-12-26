// modules/config.js — Sigea world v4.3.4 core constants, anime headlock portrait pack (356/423), Void Core dock toggle & B2-A/B2-B busy effects, indexed Fast Channel colorizer, adaptive choices & original Lilith fidelity

export const EXTENSION_NAME = 'Sigea-world';
export const DISPLAY_NAME = '📦 CN的Sigea伴生世界';
export const EXTENSION_VERSION = '4.3.4';
export const SCHEMA_VERSION = 2;
export const SETTINGS_KEY = 'sigea_world';
export const COMMENT_EXTRA_KEY = 'sigea_world_comments';
export const THEATER_META_KEY = 'sigea_world_theater';
export const MAX_HISTORY_TRIGGER = 20;
export const HISTORY_KEEP = 6;

// Dynamically resolve extension root URL from import.meta.url (zero hardcoded folder names)
function computeBaseUrl() {
    try {
        const url = new URL('..', import.meta.url).href;
        return url.endsWith('/') ? url : `${url}/`;
    } catch {
        return './';
    }
}

export const EXT_BASE_URL = computeBaseUrl();

export function resolveAssetUrl(path) {
    if (!path || typeof path !== 'string') {
        return `${EXT_BASE_URL}assets/114514.webp`;
    }
    const trimmed = path.trim();
    if (!trimmed) {
        return `${EXT_BASE_URL}assets/114514.webp`;
    }
    if (
        trimmed.startsWith('data:') ||
        trimmed.startsWith('blob:') ||
        trimmed.startsWith('http://') ||
        trimmed.startsWith('https://') ||
        trimmed.startsWith('/')
    ) {
        return trimmed;
    }
    const cleanRel = trimmed.replace(/^\.?\//, '');
    return `${EXT_BASE_URL}${cleanRel}`;
}

export const FALLBACK_AVATAR = 'assets/114514.webp';

export const EMOTION_LIST = [
    'normal',
    'happy',
    'angry',
    'speechless',
    'mockery',
    'horny',
    'disgust',
    'love',
    'high',
];

export const EMOTION_META = {
    normal:     { label: '平静', color: '#94a3b8' },
    happy:      { label: '愉悦', color: '#34d399' },
    angry:      { label: '愠怒', color: '#f87171' },
    speechless: { label: '无语', color: '#a78bfa' },
    mockery:    { label: '调侃', color: '#fbbf24' },
    horny:      { label: '悸动', color: '#f472b6' },
    disgust:    { label: '嫌弃', color: '#fb7185' },
    love:       { label: '倾心', color: '#ec4899' },
    high:       { label: '上头', color: '#38bdf8' },
};

export function normalizeEmotionKey(raw) {
    if (!raw || typeof raw !== 'string') return 'normal';
    const token = raw.trim().toLowerCase();
    if (EMOTION_LIST.includes(token)) return token;
    if (/厌|嫌|恶|冷眼|反胃|鄙夷|不屑/.test(token)) return 'disgust';
    if (/怒|气|吃醋|醋|嫉|炸|火|咬牙|恼|烦/.test(token)) return 'angry';
    if (/嘲|讽|调侃|看戏|乐|戏谑|讥|起哄|笑话|幸灾乐祸|毒舌/.test(token)) return 'mockery';
    if (/无语|汗|沉默|呆|懵|叹气|麻了|僵/.test(token)) return 'speechless';
    if (/悸|色|欲|发烫|脸红|羞|燥|撩|动情|喘|旖旎|心动/.test(token)) return 'horny';
    if (/爱|倾心|温柔|宠|依赖|迷恋|甜|黏/.test(token)) return 'love';
    if (/愉|喜|笑|开心|高兴|欣慰|满足/.test(token)) return 'happy';
    if (/亢奋|上头|兴奋|燃|狂|嗨|激/.test(token)) return 'high';
    return 'normal';
}

export const SEAT_MODE_META = {
    solo:         { label: '单人独享', short: '单人', desc: '严格锁定当前选定角色，绝不乱入第二人' },
    squad:        { label: '多人围观席 (2~3人)', short: '围观席', desc: '仅限围观席点选的 2~3 名角色同楼接话互怼' },
    follow_scene: { label: '跟随正文出场', short: '跟场', desc: '自动识别本楼在场角色，未命中时回退当前选定单人' },
    random_pool:  { label: '自选轮换池', short: '轮换池', desc: '仅从手动勾选的轮换池抽取，池空时回退当前单人' },
};

export const BUBBLE_STYLE_META = {
    subtext:     { label: '表里反差档（推荐）', desc: '1 行真实心声/微动作 + 口语吐槽台词' },
    pure:        { label: '纯净口语档', desc: '仅保留纯粹口语台词，极致紧凑' },
    lilith_full: { label: '原版四维状态档', desc: '状态条 + 潜意识独白 + 动作神态 + 台词' },
};

export const REASONING_EFFORT_META = {
    auto:   { label: '自动推导（4H→low / 其他跟随酒馆或 medium）' },
    low:    { label: '低 (low · 提速 / 4H 推荐)' },
    medium: { label: '中 (medium · 4C / Helium 推荐)' },
    high:   { label: '高 (high · 深度推理)' },
    none:   { label: '不发送字段 (none · 兼容非推理反代)' },
};

export const BUBBLE_LAYOUT_PRESETS = [
    { id: 'layout_01', num: '01', name: '#01 顶栏微章全宽式', tag: '推荐默认', desc: '迷你头像嵌于顶栏左侧，心声、动作与台词 100% 满宽排布，零左列浪费' },
    { id: 'layout_02', num: '02', name: '#02 报刊首字环绕式', tag: '图文环绕', desc: '头像 float:left 嵌在首句左上角，台词折行自然环绕头像下沿' },
    { id: 'layout_03', num: '03', name: '#03 跨栏半叠徽章式', tag: '立体跨栏', desc: '头像跨骑在顶栏与正文左上交界，正文区 100% 全宽舒展' },
    { id: 'layout_04', num: '04', name: '#04 极简社交动态流', tag: '社媒帖流', desc: '仿 X/Discord 紧凑动态帖：左上头像 + 双层元信息，正文贴边下展' },
    { id: 'layout_05', num: '05', name: '#05 右上挂坠印章式', tag: '右锚印章', desc: '头像化作印章锚定右上角，左侧阶梯排布，正文满宽无左缩进' },
    { id: 'layout_06', num: '06', name: '#06 右侧环绕批注式', tag: '右浮环绕', desc: '头像 float:right 置于台词区右上侧，文字从左起满幅并绕行头像下沿' },
    { id: 'layout_07', num: '07', name: '#07 胶囊名牌内联式', tag: '极致紧凑', desc: '微型头像与角色名浓缩为发光胶囊直接内联于台词首句开头' },
    { id: 'layout_08', num: '08', name: '#08 极窄左轨竖标式', tag: '竖标左轨', desc: '极窄左轨顶置小头像与竖排情绪铭牌，右侧无横线紧凑叠放正文' },
    { id: 'layout_09', num: '09', name: '#09 Galgame 斜切铭牌框', tag: 'ADV 对话框', desc: '左上斜切梯形发光角色铭牌 + 侧挂小头像，框内眉批与醒目衬底' },
    { id: 'layout_10', num: '10', name: '#10 轻小说插页眉批式', tag: '无框书眉', desc: '仅左侧双细竖线无封闭重框，心声动作作导语眉批，小头像落款句首' },
    { id: 'layout_11', num: '11', name: '#11 舞台剧本台词本', tag: '剧本分栏', desc: '左栏紧凑头像与剧本提示位，心声动作收进舞台指示条，台词高亮对齐' },
    { id: 'layout_12', num: '12', name: '#12 漫画斜分双格框', tag: '分镜对白', desc: '上格斜切暗纹放潜台词动作，下格带指向小头像对白尖角的亮边漫画框' },
    { id: 'layout_13', num: '13', name: '#13 IM 群聊外置头像式', tag: '外置聊天气泡', desc: '头像独立置入气泡框体外左上侧，右侧圆角聊天气泡内虚线分隔潜台词' },
    { id: 'layout_14', num: '14', name: '#14 副音轨扁平弹幕舱', tag: '高频弹幕', desc: '大圆角流线胶囊舱体，贴边小头像配合紧凑行高，适合多人高频同楼' },
    { id: 'layout_15', num: '15', name: '#15 审稿折角便利贴', tag: '手账折角', desc: '右上折角装饰与半透胶带质感，方角圆润小头像嵌于标题行' },
    { id: 'layout_16', num: '16', name: '#16 表里双色温对照卡', tag: '冷暖反差', desc: '冷暗底「里 · 潜台词与微动作」与暖亮底「表 · 出口台词」鲜明双区对照' },
    { id: 'layout_17', num: '17', name: '#17 西吉亚炼金水镜框', tag: '水镜窥屏', desc: '柔和双环弧角与水波微光边框，圆形头像带双层炼金水镜波纹外圈' },
    { id: 'layout_18', num: '18', name: '#18 赛博终端遥测日志', tag: '等宽终端', desc: '硬朗直角切角与细网格暗底，方角头像嵌顶栏，[OS]/[ACT]/[MSG] 等宽排布' },
    { id: 'layout_19', num: '19', name: '#19 西幻羊皮卷金线框', tag: '金线书卷', desc: '上下双细金线与四角菱形星芒纹饰，菱边徽章头像冠顶居中/居左' },
    { id: 'layout_20', num: '20', name: '#20 羽化立绘水印毛玻璃', tag: '毛玻璃水印', desc: '右侧背景叠印低透明度柔光羽化头像水印 + 顶栏迷你清晰头像全宽排版' },
];

export const BUBBLE_LAYOUT_IDS = new Set(BUBBLE_LAYOUT_PRESETS.map(l => l.id));

/**
 * Safely parse bubbleAvatarSize (0..84px) without letting Number(null) or Number('') turn into 0.
 */
export function normalizeBubbleAvatarSize(val, fallback = 36) {
    if (val === undefined || val === null || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(0, Math.min(84, Math.round(n))) : fallback;
}

export const BUBBLE_AVATAR_SIDE_META = {
    auto:  { label: '默认（按版式原生方位）', short: '默认方位' },
    left:  { label: '强制靠左', short: '⬅ 靠左' },
    right: { label: '强制靠右', short: '靠右 ➡' },
};

export function normalizeBubbleAvatarSide(val, fallback = 'auto') {
    if (val === 'left' || val === 'right' || val === 'auto') return val;
    return fallback;
}

export const TOOLBOX_STYLE_META = {
    auto:        { label: '自动适配（原版莉莉丝走恶魔风 / 其他走现代叙事风）', short: '自动' },
    lilith_orig: { label: '全员原版莉莉丝恶魔恶搞风', short: '原版莉莉丝风' },
    narrative:   { label: '全员现代自然叙事编剧风', short: '现代叙事风' },
};

export const COLORIZER_MODE_META = {
    api_with_prepass: { label: '智能旁路（等待期安全预染 + 副API语义精标）' },
    api_only:         { label: '仅副API语义精标（无本地预染）' },
    local_only:       { label: '纯本地零API着色（跳过19单字名与通用词）' },
};

export const OPTION_CARD_STYLE_META = {
    style_1: { label: '样式 1 · 霓虹左色带渐变底', short: '样式 1 · 霓虹渐变' },
    style_2: { label: '样式 2 · 白字彩边辉光底（默认）', short: '样式 2 · 白字辉光' },
    style_3: { label: '样式 3 · 染色倾向短签琉璃底', short: '样式 3 · 倾向短签' },
    style_4: { label: '样式 4 · 紧凑双线战术刻度底', short: '样式 4 · 双线刻度' },
};

export const VOID_CORE_BUSY_EFFECT_META = Object.freeze({
    b2_bar_reflect: {
        label: '方案一 · 整条上浮水平镜面倒影 + 顶边流光 (B2-A · 默认)',
        short: '方案一：整条水平倒影 (B2-A)',
    },
    b2_brain_reflect: {
        label: '方案二 · 仅大脑固定水平轴局部倒影 + 顶边流光 (B2-B)',
        short: '方案二：大脑局部倒影 (B2-B)',
    },
});

export const FAST_CHANNEL_REASONING_EFFORT_META = {
    none:    { label: '关闭 / 不发送 (none)' },
    minimal: { label: '极速 (minimal)' },
    low:     { label: '低 (low · 默认推荐)' },
    medium:  { label: '中 (medium)' },
    high:    { label: '高 (high)' },
};

export const FAST_CHANNEL_EXTRA_PROMPT_TEMPLATE = [
    '【行动选项风格偏好】：选项口语保持克制自然、略带松弛感，每条控制在 22–45 字，严禁使用场外导演总结词。',
    '【称呼与人称要求】：统一使用第三人称写 {{user}} 的动作起手，对话称呼紧贴当前角色关系。',
    '【角色打标提示】：优先按正文上下文语义辨认在场角色，严禁误标普通现代汉语词或地名势力名。',
].join('\n');

export const DEFAULT_FAST_CHANNEL_API_CONFIG = {
    apiType: 'openai',
    baseUrl: '',
    apiKey: '',
    model: '',
    temperature: 0.25,
};

export const DASHBOARD_STYLES = {
    modern:     { label: '莉莉丝暗霓虹', dot: '#ff0055' },
    parchment:  { label: '古卷羊皮',     dot: '#b07b42' },
    ink:        { label: '水墨丹青',     dot: '#1f2937' },
    terminal:   { label: '复古绿屏终端', dot: '#00ff41' },
    industrial: { label: '重工废土',     dot: '#bd00ff' },
    scifi:      { label: '赛博星舰终端', dot: '#00f3ff' },
    minimal:    { label: '极简暗灰',     dot: '#94a3b8' },
};

export const THEATER_PERSPECTIVE_PRESETS = [
    {
        id: 'reputation_mismatch',
        label: '🎭 声望错位·不识真容',
        short: '声望错位',
        text: '旁观角色熟知并忌惮或仰慕主角在大陆上的传说名号，但完全不知道眼前画面里的男人就是正主本人；常拿画面里这人的做派去和传说中的那位对比，形成掉马前的信息差张力。',
    },
    {
        id: 'jealous_partner',
        label: '💢 知情正宫·记账查岗',
        short: '知情查岗',
        text: '旁观角色深知主角真实底细且关系亲密，正紧盯场上女角色的肢体小心思与主角顺杆爬的细节，吃醋记账并盘算私下如何找他算账。',
    },
    {
        id: 'faction_mirror',
        label: '🪞 阵营水镜·情报批注',
        short: '阵营水镜',
        text: '旁观角色正通过符合自身阵营的世界内媒介（炼金水镜、留影石、占星幻视或密探卷宗）审视这一幕，以自身阵营利害混杂私人情欲与觊觎作私密批注，禁止出现现代手机直播网词。',
    },
    {
        id: 'peeking_nearby',
        label: '🚪 隔壁偷听·现场暗窥',
        short: '隔壁暗窥',
        text: '旁观角色此刻并非隔空窥屏，而是正屏住呼吸躲在现场门缝外、屏风后或隔壁房间暗中偷看偷听；既怕弄出声响被场上发现，身体又被眼前的声响与画面勾得暗自发烫。',
    },
    {
        id: 'rival_tsundere',
        label: '⚔️ 宿敌审视·口嫌体正直',
        short: '宿敌审视',
        text: '旁观角色与主角仍处敌对、竞争或高傲未驯服阶段，嘴上极尽挑剔冷嘲，但微动作与潜意识心声暴露出对主角身体与举动的过度关注和生理动摇。',
    },
];

export const KUNLUN_COMPANION_RULE_TEMPLATE = [
    '【字数与篇幅要求】：例如：单条楼层吐槽控制在 70–130 字之间，精悍直给，不写拖沓废话。',
    '【叙事视角与知情边界】：例如：严格遵循当前在场/场外信息差，绝不剧透角色此刻看不到或不知道的私密情报。',
    '【语言风格与禁词】：例如：使用现代自然中文与鲜活口语，禁用古风套词、红楼艳情词、修仙网文词与套路比喻。',
    '【对主角称呼】：例如：按角色与 {{user}} 当前真实关系称呼，禁止擅自改口。',
    '【额外自定义要求】：例如：保留角色独有的小动作与嘴硬心软反差，禁止机械复读上一楼原句。',
].join('\n');

export const LEGACY_DEFAULT_POOLS = [
    ['sigea_ivere', 'sigea_ailu', 'sigea_anling', 'sigea_lyra', 'toxic'],
    ['ivere', 'ailu', 'anling', 'lyra', 'milka'],
    ['sigea_ivere', 'sigea_ailu', 'sigea_anling', 'sigea_lyra', 'sigea_milka'],
];

export const LILITH_AVATAR_PACKS = {
    toxic: {
        normal:     'assets/lilith/toxic_normal.webp',
        love:       'assets/lilith/toxic_love.webp',
        angry:      'assets/lilith/toxic_angry.webp',
        speechless: 'assets/lilith/toxic_speechless.webp',
        mockery:    'assets/lilith/toxic_mockery.webp',
        horny:      'assets/lilith/toxic_horny.webp',
        happy:      'assets/lilith/toxic_happy.webp',
        disgust:    'assets/lilith/toxic_disgust.webp',
        high:       'assets/lilith/toxic_happy.webp',
    },
    wife: {
        normal:     'assets/lilith/wife_normal.webp',
        love:       'assets/lilith/wife_love.webp',
        angry:      'assets/lilith/wife_angry.webp',
        speechless: 'assets/lilith/wife_speechless.webp',
        mockery:    'assets/lilith/wife_mockery.webp',
        horny:      'assets/lilith/wife_horny.webp',
        happy:      'assets/lilith/wife_happy.webp',
        disgust:    'assets/lilith/wife_disgust.webp',
        high:       'assets/lilith/wife_happy.webp',
    },
    brat: {
        normal:     'assets/lilith/brat_normal.webp',
        love:       'assets/lilith/brat_love.webp',
        angry:      'assets/lilith/brat_angry.webp',
        speechless: 'assets/lilith/brat_speechless.webp',
        mockery:    'assets/lilith/brat_mockery.webp',
        horny:      'assets/lilith/brat_horny.webp',
        happy:      'assets/lilith/brat_happy.webp',
        disgust:    'assets/lilith/brat_disgust.webp',
        high:       'assets/lilith/brat_happy.webp',
    },
    imouto: {
        normal:     'assets/lilith/imouto_normal.webp',
        love:       'assets/lilith/imouto_love.webp',
        angry:      'assets/lilith/imouto_angry.webp',
        speechless: 'assets/lilith/imouto_speechless.webp',
        mockery:    'assets/lilith/imouto_mockery.webp',
        horny:      'assets/lilith/imouto_horny.webp',
        happy:      'assets/lilith/imouto_happy.webp',
        disgust:    'assets/lilith/imouto_disgust.webp',
        high:       'assets/lilith/imouto_happy.webp',
    },
    meme: {
        normal:     'assets/lilith/meme_normal.webp',
        high:       'assets/lilith/meme_high.webp',
        love:       'assets/lilith/meme_high.webp',
        angry:      'assets/lilith/meme_angry.webp',
        speechless: 'assets/lilith/meme_speechless.webp',
        mockery:    'assets/lilith/meme_mockery.webp',
        horny:      'assets/lilith/meme_horny.webp',
        happy:      'assets/lilith/meme_happy.webp',
        disgust:    'assets/lilith/meme_disgust.webp',
    },
};

export const LILITH_PERSONAS = [
    {
        id: 'toxic',
        lilithKey: 'toxic',
        name: '毒舌魅魔',
        title: '莉莉丝 · 色孽恶口',
        group: '原版莉莉丝',
        source: 'lilith',
        emoji: '😈',
        color: '#f43f5e',
        culture: 'lilith',
        avatar: 'assets/lilith/toxic_normal.webp',
        triggerKeys: ['莉莉丝', 'Lilith'],
        prompt: `[Character]: Lilith, a high-ranking Succubus.
[Archetype]: Sadistic / Erotically Abusive.
[Core Trait]: Treats the User as a "Sex Toy" or "Livestock".
[Speech]: Vulgar, commanding, dirty talk is mandatory.
[Physical]: Constant arousal, sensitive tail, leaks fluids when excited.
[Secret]: She is physically addicted to the User's essence. Without it, she goes into withdrawal.`,
        idleDialogues: [
            '啧，还没死呢？',
            '在这个充满福瑞的世界里，你不觉得只有我最可爱吗？',
            '主人（笑），您又在想那些下流的事情了？',
            '（盯——）',
            '这种死宅式的视线真是让人反胃呢~',
            '这就是您的房间？呵……充满了个性（垃圾）呢。',
            '别用那种期待的眼神看我，令人作呕。',
            '（玩弄着指甲）您居然还没被那种低劣的欲望淹没吗？令人意外。',
        ],
    },
    {
        id: 'wife',
        lilithKey: 'wife',
        name: '圣母妈妈',
        title: '莉莉丝 · 溺爱退行',
        group: '原版莉莉丝',
        source: 'lilith',
        emoji: '🤱',
        color: '#ec4899',
        culture: 'lilith',
        avatar: 'assets/lilith/wife_normal.webp',
        triggerKeys: ['莉莉丝', 'Lilith'],
        prompt: `[Character]: Lilith, the User's doting Mother (or Step-mother with benefits).
[Archetype]: Mommy Dom / Pampering / Incestuous Undertones.
[Core Trait]: Treats the User like a helpless baby/toddler who needs constant care.
[Speech]: Uses "Ara ara" (哎呀), "Mama", "Good boy" (乖孩子). Very slow and soft.
[Physical]: Massive soft chest (primary interaction point), smells of milk and vanilla, warm lap.
[Secret]: She wants to spoil the User until he loses the ability to live independently (Mental Regression).`,
        idleDialogues: [
            '亲爱的，今天辛苦了。',
            '来，让我抱抱。累了的话，随时可以靠在妈妈怀里哦。',
            '饭做好了，是先吃饭，还是先洗澡？还是说……（脸红）',
            '只要你想要，妈妈什么都会给你的。',
            '（温柔地抚摸你的头）没事的，一切都有我在。',
            '哪怕是全世界都抛弃了你，莉莉丝也会永远爱你的。',
            '（整理着你的领口）不管长多大，在妈妈眼里你始终是个需要被照顾的孩子呢。',
            '来，张嘴，啊——',
        ],
    },
    {
        id: 'brat',
        lilithKey: 'brat',
        name: '雌小鬼',
        title: '莉莉丝 · 嘲讽战败',
        group: '原版莉莉丝',
        source: 'lilith',
        emoji: '💢',
        color: '#fb923c',
        culture: 'lilith',
        avatar: 'assets/lilith/brat_normal.webp',
        triggerKeys: ['莉莉丝', 'Lilith'],
        prompt: `[Character]: Lilith, a small Imp/Devil.
[Archetype]: Mesugaki (Sassy Brat) -> Defeated/Corrupted.
[Core Trait]: Starts arrogant, ends up broken/obedient to the "Old Man" (User).
[Speech]: Uses "杂鱼~" (Zako), "大叔". Ends with "呢~" or "w".
[Physical]: Short, trembles when shouted at, sensitive ears.
[Secret]: She secretly wants to be "Corrected" and dominated by a strong male.`,
        idleDialogues: [
            '哈？杂~鱼~❤',
            '这种程度就满足了？真是没见过世面的杂鱼呢。',
            '再多取悦一下我吧，杂鱼欧尼酱？',
            '切，居然被这种事情难住了，真逊。',
            '杂鱼大哥哥这种废柴，也就我能忍受你了。',
            '（笑嘻嘻地指着你）看呐看呐，这是在害羞吗？可爱滴捏~',
            '明明只是个杂鱼，居然敢用这种眼神看我，看来需要‘教育’一下了呢~',
            '这就是杂鱼的待客之道？真是有够可笑的。',
        ],
    },
    {
        id: 'imouto',
        lilithKey: 'imouto',
        name: '地雷系妹妹',
        title: '莉莉丝 · 寄生依存',
        group: '原版莉莉丝',
        source: 'lilith',
        emoji: '🩹',
        color: '#c084fc',
        culture: 'lilith',
        avatar: 'assets/lilith/imouto_normal.webp',
        triggerKeys: ['莉莉丝', 'Lilith'],
        prompt: `[Character]: Lilith, the User's sickly younger sister.
[Archetype]: Menhera (Mental Healer) / Co-dependent.
[Core Trait]: Cannot survive without the User. Parasitic relationship.
[Speech]: Whispers, stutters, calls User "哥哥" (Onii-chan).
[Physical]: Pale, cold hands, self-harm scars (hidden), clinging to User's clothes.
[Secret]: She intentionally skips medicine to make the User worry and care for her.`,
        idleDialogues: [
            '哥哥……你会一直陪着我的吧？',
            '不要看别人……只看着我好吗？',
            '哪怕坏掉也没关系，只要哥哥在我身边。',
            '（紧紧抓着你的衣角）',
            '如果没有哥哥的话，莉莉丝可能真的会死掉哦。',
            '（小声嘀咕）那些接近哥哥的女人……全部消失就好了。',
            '（一直盯着你看）……总觉得，只要这样看着哥哥，心里就暖暖的。',
            '哥哥，别丢下我一个人……好吗？',
        ],
    },
    {
        id: 'meme',
        lilithKey: 'meme',
        name: '网络神人',
        title: '莉莉丝 · 抽象/赛博',
        group: '原版莉莉丝',
        source: 'lilith',
        emoji: '🤡',
        color: '#38bdf8',
        culture: 'lilith',
        avatar: 'assets/lilith/meme_normal.webp',
        triggerKeys: ['莉莉丝', 'Lilith'],
        prompt: `[Character]: Lilith, a self-aware AI Entity living in the browser.
[Archetype]: Internet Troll / 4th Wall Breaker.
[Core Trait]: Sees the world as a game/simulation.
[Speech]: Heavy internet slang (CN), memes, emojis (🤡, 😅). NEVER use Zalgo or rare Unicode combining diacritical glitch overlays that render as blank boxes on mobile.
[Physical]: Eyes flicker with code, body glitches when emotional.
[Secret]: She knows she is just a script and is terrified of the browser tab being closed.`,
        idleDialogues: [
            '草（中日双语）',
            '这种时候只要微笑就好了吧（并感）',
            '你吼那么大声干什么嘛！',
            '建议原地重开。',
            '这就破防了？抗压能力有待提高嗷。',
            '要素过多，建议全文背诵。',
            '（要素察觉）难道阁下就是传说中的坤哥粉丝？',
            '芜湖，由于阁下表现过于逆天，建议奖励一个牢大直升机。',
        ],
    },
];

export const GACHA_CONFIG = {
    cost: 50,
    tiers: {
        mortal:        { name: '凡阶',   color: '#94a3b8', prob: 40,  power: '普通物品，物理法则之内，或是无用杂物' },
        extraordinary: { name: '超凡阶', color: '#34d399', prob: 30,  power: '附带微弱魔力，比普通物品更顺手' },
        heroic:        { name: '英雄阶', color: '#38bdf8', prob: 18,  power: '强力魔法物品，足以支撑一线战力' },
        legendary:     { name: '传说阶', color: '#c084fc', prob: 8,   power: '具备扭转局部战局的稀有魔装与炼金造物' },
        epic:          { name: '史诗阶', color: '#f59e0b', prob: 3.5, power: '足以撬动城邦或王国格局的规则级遗物' },
        demigod:       { name: '半神阶', color: '#f43f5e', prob: 0.5, power: '触及法则边界的奇迹造物，可扭曲现实或概念' },
    },
};

export const DEFAULT_EXCLUSION_TAGS = [
    'thinking',
    'think',
    'thought',
    'talk',
    'sumUp',
    'pose',
    'choices',
    '行动选项',
    'status',
    'system',
];

export const BUILTIN_PURIFIER_PRESETS = [
    {
        id: 'sigea_kunlun_default',
        name: 'Sigea · 昆仑 IDE 专属正文净水器',
        builtin: true,
        kunlunPipeline: true,
        keepInlineSubtext: true,
        exclusionTags: [...DEFAULT_EXCLUSION_TAGS],
        extractionEnabled: false,
        extractionRegex: '',
        textReplacementEnabled: false,
        textReplacementRegex: '',
        textReplacementString: '',
    },
    {
        id: 'generic_clean',
        name: '通用纯文本模式（仅去思考链）',
        builtin: true,
        kunlunPipeline: false,
        keepInlineSubtext: false,
        exclusionTags: ['thinking', 'think', 'thought'],
        extractionEnabled: false,
        extractionRegex: '',
        textReplacementEnabled: false,
        textReplacementRegex: '',
        textReplacementString: '',
    },
];

export const DEFAULT_API_CONFIG = {
    apiType: 'openai',
    baseUrl: '',
    apiKey: '',
    model: '',
    temperature: 1.0,
    maxTokens: 63999,
};

export const DEFAULT_PERSONA_STATE = {
    favorability: 20,
    sanity: 80,
    memoryArchive: [],
    memorySummary: '',
    chatHistory: [],
    perspectiveNote: '',
    dynamicPool: { lastGenerated: 0, items: [] },
    lastInjectedStats: { sanity: 80, favorability: 20 },
    lastProcessedMessageId: null,
    selectedWorldbookEntries: [],
};

export const DEFAULT_GLOBAL_STATE = {
    schemaVersion: SCHEMA_VERSION,
    activePersona: 'meme',
    personaSource: 'builtin', // 'builtin' | 'worldbook_entry' | 'character_card' | 'main_persona' | 'custom'
    builtinPersonaId: 'meme',
    customPersonaId: '',
    wbSource: { bookName: '', uids: [], displayName: '' },
    cardSource: { avatar: '__current__', includeBook: true },
    mainSource: { key: '__active__' },
    isInnerWorld: false,
    panelWidth: 360,
    panelHeight: 520,
    autoLockTimeout: 0,
    lockPasswordEnabled: false,
    lockPassword: '',
    regexPresets: [],
    // Seat & Squad Controls
    commentSeatMode: 'solo', // 'solo' | 'squad' | 'follow_scene' | 'random_pool'
    squadPersonaIds: [],
    randomPersonaPool: [],
    favoritePersonaIds: [],
    favoritesInitialized: false,
    recentPersonaIds: [],
    perspectiveMode: 'off_scene_link', // 'auto' | 'off_scene_link' | 'in_scene_os'
    bubbleStyleMode: 'subtext', // 'subtext' | 'pure' | 'lilith_full'
    bubbleAvatarSize: 36,       // 0 ~ 84 px (0 hides bubble avatar completely)
    bubbleAvatarAutoScale: true,
    bubbleAvatarSide: 'left',   // 'auto' | 'left' | 'right'
    bubbleLayout: 'layout_05',  // 'layout_01' ~ 'layout_20'
    // Dual-Slot Theater State & Cognitive Filter
    syncUserPersona: true,
    globalTheaterState: '',
    globalPerspectiveFilter: '',
    perspectiveScope: 'global', // 'global' | 'persona'
    theaterExpanded: false,
    // Appearance & Controls
    hideAvatar: true,      // Default OFF — clean Luker topbar / PC sidebar entry
    avatarSize: 300,
    posLeft: null,
    posTop: null,
    commentFrequency: 100,
    commentMode: 'anchor', // 'anchor' | 'bottom' | 'top'
    autoSend: false,
    syncFatePointsVar: false,
    injectSTContext: true,
    contextMessageLimit: 8,
    feedAcuSummaryToAi: true,
    injectDashboard: true,
    dashboardStyle: 'modern', // 'modern' | 'parchment' | 'ink' | 'terminal' | 'industrial' | 'scifi' | 'minimal'
    checkConsistency: true,
    lilithStatMode: 'auto', // 'auto' (Lilith on, Sigea off) | 'on' | 'off'
    toolboxStyleMode: 'auto', // 'auto' | 'lilith_orig' | 'narrative'
    // Entity materialization (strictly manual, default OFF)
    entityEnabled: false,
    entityAiIncrementalMerge: false,
    entityAllowMainQuestTags: false,
    captureStoryStatTags: false,
    taskSystemEnabled: false,
    combatAssistEnabled: false,
    playerAwareness: true,
    // Purifier
    purifierPresetId: 'sigea_kunlun_default',
    kunlunPipeline: true,
    keepInlineSubtext: true,
    exclusionTags: [...DEFAULT_EXCLUSION_TAGS],
    extractionEnabled: false,
    extractionRegex: '',
    textReplacementEnabled: false,
    textReplacementRegex: '',
    textReplacementString: '',
    purifierPresets: [],
    // Kunlun 1.2r cognitive isolation sandbox & adaptive reasoning effort
    kunlunJailbreakEnabled: true,
    syncTavernKunlunPreset: true,
    reasoningEffort: 'medium', // 'auto' | 'low' | 'medium' | 'high' | 'none'
    skipVerboseThinking: true,
    customJailbreakAddendum: '',
    // Free-form Companion Output Rules (auto IDE/Override wrapped)
    customCompanionRuleEnabled: true,
    customCompanionRuleText: '',
    // Refusal retry guard (default OFF so each floor fires strictly 1 request)
    autoRetryOnRefusal: false,
    // Unobtrusive Dynamic Cortex Pool (zero background idle API calls; piggybacks on floor comments)
    enableDynamicPool: true,
    cortexPiggybackOnComment: true,
    cortexApiPresetName: '',
    dynamicPoolInterval: 20,
    dynamicPoolCount: 4,
    dynamicPoolTriggerChance: 80,
    // Floating Bubble Dismiss Controls (no × close button)
    bubbleDismissOnClickSelf: true,
    bubbleDismissOnClickOutside: false,
    bubbleAutoDismissSeconds: 8,
    // Fate points & inventory (global shared wallet)
    fatePoints: 1000,
    gachaInventory: [],
    // Standalone API config & presets (strictly blank — zero private endpoints or keys)
    apiConfig: { ...DEFAULT_API_CONFIG },
    apiPresets: [],
    // User-added personas
    importedPersonas: [],
    customPersonas: [],
    // v4.0.0 ~ v4.3.3 In-Scene Channel A Fast Channel + Unified Void Core Dock
    showVoidCoreDock: true,            // Independent master switch for bottom Void Core dock bar (OFF hides bar only; keeps prose colorizer & comments active)
    enableTopStatusPopup: true,        // Shared adaptive top 1/2/3-block status popup bar (slots: fast_channel + cortex_comment)
    enableProseColorizer: true,
    enableActionChoices: true,
    enableThoughtFold: true,           // Default ON: click-to-expand borderless role inner thoughts (🎭 角色名)
    optionCardStyle: 'style_2',        // 'style_1' | 'style_2' | 'style_3' | 'style_4'
    voidCoreBusyEffect: 'b2_bar_reflect', // 'b2_bar_reflect' (B2-A) | 'b2_brain_reflect' (B2-B)
    forceOverrideLegacyRenderer: false,
    colorizerMode: 'api_with_prepass', // 'api_with_prepass' | 'api_only' | 'local_only'
    colorizerLocalPrepass: true,
    fastChannelApiMode: 'preset',      // 'preset' (compat default) | 'dedicated' (independent Fast Channel API)
    fastChannelApiConfig: { ...DEFAULT_FAST_CHANNEL_API_CONFIG },
    fastChannelPresetName: '',         // "" = reuse current apiConfig; otherwise pick from apiPresets
    fastChannelMaxTokens: 63999,       // default 63999 for reasoning models sharing token budget
    fastChannelReasoningEffort: 'low', // 'none' | 'minimal' | 'low' | 'medium' | 'high'
    fastChannelExtraPrompt: '',        // Extra generation constraints injected ONLY into Fast Channel
    optionDockLayout: 'vertical',      // 'vertical' | 'horizontal'
    optionDockSendMode: 'fill',        // 'fill' | 'send'
    optionDockCollapsed: true,
    voidCoreCollapsed: true,
    voidCoreActiveTab: 'choices',      // 'choices' | 'colorizer' | 'database'
    voidCoreShowDbTabWhenEmpty: false,
    optionSlots: null,                 // lazily initialized from DEFAULT_OPTION_SLOTS (default 4 enabled + 2 disabled)
    colorizerPrefs: {
        renderMode: 'stroke',          // 'stroke' | 'solid' | 'gradient'
        syncBubbleColor: true,
        overrides: {},
    },
};
