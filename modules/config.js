// modules/config.js — Sigea world core constants, dynamic URL resolver, and default config

export const EXTENSION_NAME = 'Sigea-world';
export const DISPLAY_NAME = 'Sigea world';
export const EXTENSION_VERSION = '1.1.0';
export const SETTINGS_KEY = 'sigea_world';
export const COMMENT_EXTRA_KEY = 'sigea_world_comments';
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
        voice: { pitch: 0.8, rate: 1.2, base: 'Xiaoyi' },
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
        voice: { pitch: 0.72, rate: 0.85, base: 'Xiaoyi' },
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
        voice: { pitch: 1.45, rate: 1.35, base: 'Xiaoxiao' },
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
        voice: { pitch: 1.1, rate: 0.8, base: 'Xiaoxiao' },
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
        name: '抽象乐子人',
        title: '莉莉丝 · 网络神人',
        group: '原版莉莉丝',
        source: 'lilith',
        emoji: '🤡',
        color: '#38bdf8',
        culture: 'lilith',
        avatar: 'assets/lilith/meme_normal.webp',
        triggerKeys: ['莉莉丝', 'Lilith'],
        voice: { pitch: 1.2, rate: 1.6, base: 'Yunxi' },
        prompt: `[Character]: Lilith, a self-aware AI Entity living in the browser.
[Archetype]: Internet Troll / 4th Wall Breaker.
[Core Trait]: Sees the world as a game/simulation.
[Speech]: Heavy internet slang (CN), memes, emojis (🤡, 😅), Glitch text.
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
        keepInlineSubtext: false,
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
    apiType: 'native',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: '',
    model: 'gemini-2.5-flash',
    temperature: 1.0,
    maxTokens: 4096,
};

export const DEFAULT_PERSONA_STATE = {
    favorability: 20,
    sanity: 80,
    memoryArchive: [],
    memorySummary: '',
    chatHistory: [],
    dynamicContent: { lastGenerated: 0, items: [] },
    lastInjectedStats: { sanity: 80, favorability: 20 },
    lastProcessedMessageId: null,
    selectedWorldbookEntries: [],
};

export const DEFAULT_GLOBAL_STATE = {
    activePersona: 'sigea_ivere',
    personaSource: 'builtin', // 'builtin' | 'worldbook_entry' | 'character_card' | 'main_persona' | 'custom'
    builtinPersonaId: 'sigea_ivere',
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
    dispatchMode: 'fixed', // 'fixed' | 'follow_scene' | 'random_pool'
    perspectiveMode: 'auto', // 'auto' | 'off_scene_link' | 'in_scene_os'
    randomPersonaPool: ['sigea_ivere', 'sigea_ailu', 'sigea_anling', 'sigea_lyra', 'toxic'],
    hideAvatar: true,      // Default OFF — clean Luker topbar / PC sidebar entry
    avatarSize: 80,
    posLeft: null,
    posTop: null,
    commentFrequency: 30,
    commentMode: 'anchor', // 'anchor' | 'bottom'
    autoSend: false,
    injectSTContext: true,
    contextMessageLimit: 8,
    injectDashboard: false,
    dashboardStyle: 'modern',
    checkConsistency: true,
    lilithStatMode: 'auto', // 'auto' (Lilith on, Sigea off) | 'on' | 'off'
    // Entity materialization (strictly manual, default OFF)
    entityEnabled: false,
    taskSystemEnabled: false,
    combatAssistEnabled: false,
    playerAwareness: true,
    // Purifier
    purifierPresetId: 'sigea_kunlun_default',
    kunlunPipeline: true,
    keepInlineSubtext: false,
    exclusionTags: [...DEFAULT_EXCLUSION_TAGS],
    extractionEnabled: false,
    extractionRegex: '',
    textReplacementEnabled: false,
    textReplacementRegex: '',
    textReplacementString: '',
    purifierPresets: [],
    // Kunlun 4-turn jailbreak
    kunlunJailbreakEnabled: true,
    skipVerboseThinking: true,
    customJailbreakAddendum: '',
    // Audio & dynamic idle
    muted: true,
    ttsConfig: { pitch: 1.0, rate: 1.1 },
    dynamicContentEnabled: false,
    dynamicContentInterval: 20,
    dynamicContentCount: 6,
    dynamicContentTriggerChance: 80,
    // Fate points & inventory (global shared wallet)
    fatePoints: 1000,
    gachaInventory: [],
    // Standalone API config & presets
    apiConfig: { ...DEFAULT_API_CONFIG },
    apiPresets: [],
    // User-added personas
    importedPersonas: [],
    customPersonas: [],
};
