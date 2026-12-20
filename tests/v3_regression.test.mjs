// tests/v3_regression.test.mjs — Automated Node regression suite for Sigea world v3.0.0
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// --- Minimal DOM & SillyTavern mock ---
class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...cls) { cls.forEach(c => c && this.set.add(c)); this.el._syncClass(); }
    remove(...cls) { cls.forEach(c => this.set.delete(c)); this.el._syncClass(); }
    contains(c) { return this.set.has(c); }
    toggle(c, force) {
        const next = force !== undefined ? Boolean(force) : !this.set.has(c);
        if (next) this.set.add(c); else this.set.delete(c);
        this.el._syncClass();
        return next;
    }
}

class MockElement {
    constructor(tag = 'div') {
        this.tagName = tag.toUpperCase();
        this.nodeType = 1;
        this.id = '';
        this._className = '';
        this.classList = new MockClassList(this);
        this.children = [];
        this.parentNode = null;
        this.parentElement = null;
        this.dataset = {};
        this.attributes = {};
        this.listeners = {};
        this.textContent = '';
        this._innerHTML = '';
        this.style = {
            cssText: '',
            setProperty(k, v) { this[k] = v; },
            removeProperty(k) { delete this[k]; },
        };
    }
    _syncClass() { this._className = [...this.classList.set].join(' '); }
    get className() { return this._className; }
    set className(v) {
        this._className = String(v || '');
        this.classList.set = new Set(this._className.split(/\s+/).filter(Boolean));
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
        this._innerHTML = String(v || '');
        this._virtualById = {};
        const idRe = /\bid="([^"]+)"/g;
        let m;
        while ((m = idRe.exec(this._innerHTML)) !== null) {
            const stub = new MockElement('div');
            stub.id = m[1];
            this._virtualById[m[1]] = stub;
        }
    }
    setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attributes[k] ?? null; }
    appendChild(child) {
        child.parentNode = this;
        child.parentElement = this;
        this.children.push(child);
        return child;
    }
    remove() {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
        this.parentElement = null;
    }
    addEventListener(evt, fn) {
        if (!this.listeners[evt]) this.listeners[evt] = [];
        this.listeners[evt].push(fn);
    }
    dispatchEvent(evt) {
        const list = this.listeners[evt.type] || [];
        for (const fn of list) fn(evt);
    }
    getBoundingClientRect() { return { left: 100, top: 100, right: 200, bottom: 140, width: 100, height: 40 }; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
            if (sel.startsWith('#') && n._virtualById?.[sel.slice(1)]) {
                res.push(n._virtualById[sel.slice(1)]);
            }
            for (const c of n.children || []) {
                if (sel.startsWith('#') && c.id === sel.slice(1)) res.push(c);
                else if (sel.startsWith('.') && c.classList.contains(sel.slice(1))) res.push(c);
                walk(c);
            }
        };
        walk(this);
        return res;
    }
}

const body = new MockElement('body');
globalThis.window = {
    innerWidth: 394,
    innerHeight: 853,
    AutoCardUpdaterAPI: {
        exportTableAsJson: () => ({
            sheet_0: {
                name: '主角信息',
                content: [['ID', '姓名', '境界'], ['1', '希恩', '传奇阶']],
            },
        }),
    },
    addEventListener() {},
    removeEventListener() {},
};
globalThis.window.parent = globalThis.window;

globalThis.document = {
    hidden: false,
    visibilityState: 'visible',
    body,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => {
        const walk = (n) => {
            if (n.id === id) return n;
            for (const c of n.children || []) {
                const hit = walk(c);
                if (hit) return hit;
            }
            return null;
        };
        return walk(body);
    },
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
};

const stContext = {
    name1: '希恩',
    name2: '艾薇尔',
    characterId: 0,
    characters: [{ name: '艾薇尔', data: { extensions: { world: 'TestBook' } } }],
    chat: [],
    chatMetadata: {},
    extensionSettings: {},
    saveSettingsDebounced() {},
    saveMetadataDebounced() {},
    eventSource: { on() {}, emit() {} },
    event_types: {},
};
globalThis.SillyTavern = { getContext: () => stContext };

// Import modules after mock setup
const { EXTENSION_VERSION, DASHBOARD_STYLES, TOOLBOX_STYLE_META } = await import('../modules/config.js');
const { validateState, userState, switchPersonaState } = await import('../modules/storage.js');
const { loadSigeaSeed, getPersonaById, getActivePersona } = await import('../modules/persona.js');
const { buildKunlunRequestPayload } = await import('../modules/jailbreak.js');
const { assistantManager } = await import('../modules/assistant_manager.js');
const { InnerWorldManager } = await import('../modules/inner_world_manager.js');
const { EntityManager } = await import('../modules/entity_manager.js');
const { parseCommentOutput } = await import('../modules/comment_renderer.js');
const { UIManager } = await import('../modules/ui_manager.js');

await loadSigeaSeed();
validateState();

let passed = 0;
function test(name, fn) {
    return Promise.resolve().then(fn).then(() => {
        passed++;
        console.log(`  [PASS] ${name}`);
    });
}

console.log('=== Sigea world v3.0.0 Regression Suite ===');

await test('Version metadata is synced (>= 3.0.0)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, EXTENSION_VERSION);
    assert.ok(parseInt(manifest.version.split('.')[0], 10) >= 3, `Expected major >= 3, got ${manifest.version}`);
});

await test('1. Tactical toolbox 3-mode style switcher (auto / lilith_orig / narrative)', () => {
    assert.deepEqual(Object.keys(TOOLBOX_STYLE_META), ['auto', 'lilith_orig', 'narrative']);
    const lilith = getPersonaById('toxic', { strict: true });
    const sigea = getPersonaById('sigea_ivere', { strict: true });
    assert.ok(lilith && lilith.source === 'lilith');
    assert.ok(sigea && sigea.source === 'sigea');

    // auto mode: Lilith -> lilith_orig; Sigea -> narrative
    userState.toolboxStyleMode = 'auto';
    const lReply = assistantManager.getToolboxPromptSpec('替我回复', lilith, { name: '希恩' });
    assert.equal(lReply.effectiveStyle, 'lilith_orig');
    assert.match(lReply.customTaskSystem, /\[高情商\/魅惑\]/);
    assert.match(lReply.customTaskSystem, /\[屑\/恶趣味\]/);
    assert.match(lReply.customTaskSystem, /\[直球\/发情\]/);

    const lWelfare = assistantManager.getToolboxPromptSpec('强制福利事件', lilith, { name: '希恩' });
    assert.match(lWelfare.customTaskSystem, /爆衣|摔进对方怀里|恶魔/);

    const lReport = assistantManager.getToolboxPromptSpec('废物体检报告', lilith, { name: '希恩' });
    assert.match(lReport.customTaskSystem, /性癖纯度评分/);
    assert.match(lReport.customTaskSystem, /盖章/);

    const sReply = assistantManager.getToolboxPromptSpec('替我回复', sigea, { name: '希恩' });
    assert.equal(sReply.effectiveStyle, 'narrative');
    assert.match(sReply.customTaskSystem, /\[上策\]/);
    assert.match(sReply.customTaskSystem, /\[中策\]/);
    assert.match(sReply.customTaskSystem, /\[下策\]/);

    // Forced lilith_orig overrides Sigea persona
    userState.toolboxStyleMode = 'lilith_orig';
    const sForcedOrig = assistantManager.getToolboxPromptSpec('替我回复', sigea, { name: '希恩' });
    assert.equal(sForcedOrig.effectiveStyle, 'lilith_orig');
    assert.match(sForcedOrig.customTaskSystem, /\[高情商\/魅惑\]/);

    // Forced narrative overrides Lilith persona
    userState.toolboxStyleMode = 'narrative';
    const lForcedNar = assistantManager.getToolboxPromptSpec('替我回复', lilith, { name: '希恩' });
    assert.equal(lForcedNar.effectiveStyle, 'narrative');
    assert.match(lForcedNar.customTaskSystem, /\[上策\]/);

    userState.toolboxStyleMode = 'auto';
});

await test('2. Cortex active reading-period bubble + zero idle API fetch + 180s cooldown + lucky 10~60 FP + configurable bubble dismiss (no ×)', async () => {
    assistantManager.bindUI(UIManager);
    userState.enableDynamicPool = true;
    userState.dynamicPoolTriggerChance = 100;
    userState.bubbleDismissOnClickSelf = true;
    userState.bubbleDismissOnClickOutside = false;
    userState.bubbleAutoDismissSeconds = 0; // 0 = stay forever (no auto-dismiss timer)
    userState.dynamicPool = { lastGenerated: 0, items: [{ type: 'dialogue', text: '正在偷看屏幕呢', emotion: 'mockery', deltaF: 0, deltaS: 0 }] };
    assistantManager.isBusy = false;
    assistantManager.lastActivityTime = Date.now(); // active reading right now
    assistantManager.lastCortexBubbleTime = 0;

    // Track generateDynamicPool to guarantee ZERO background API fetch on heartbeat
    const origGenPool = assistantManager.generateDynamicPool;
    let bgFetchCalls = 0;
    assistantManager.generateDynamicPool = async (...args) => {
        bgFetchCalls++;
        return origGenPool.apply(assistantManager, args);
    };

    // Intercept setTimeout to prove bubbleAutoDismissSeconds=0 schedules ZERO auto-dismiss timer
    const origSetTimeout = globalThis.setTimeout;
    let bubbleTimeoutCount = 0;
    globalThis.setTimeout = (...args) => {
        bubbleTimeoutCount++;
        return origSetTimeout(...args);
    };
    try {
        const res = assistantManager.evaluateHeartbeatTick({ now: Date.now(), randomVal: 0.001 });
        assert.equal(res, 'reading_bubble');
        assert.equal(bgFetchCalls, 0, 'Heartbeat must NEVER call generateDynamicPool in background');
        assert.equal(bubbleTimeoutCount, 0, 'bubbleAutoDismissSeconds=0 must NOT schedule any auto-dismiss setTimeout');
    } finally {
        globalThis.setTimeout = origSetTimeout;
        assistantManager.generateDynamicPool = origGenPool;
    }

    const bubble = document.getElementById('lilith-bubble-cn');
    assert.ok(bubble, 'Floating manga bubble should be mounted');
    assert.doesNotMatch(bubble.innerHTML, /sw-bubble-close-btn/, 'v4.1.0 must NOT render top-right × close button');

    // While bubble is open (still active within 2 min), heartbeat must not overwrite it
    const resWhileOpen = assistantManager.evaluateHeartbeatTick({ now: Date.now() + 30000, randomVal: 0.001 });
    assert.equal(resWhileOpen, 'noop');

    // Click bubble manually dismisses it and stops propagation
    let prevented = false;
    let stopped = false;
    bubble.dispatchEvent({
        type: 'click',
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; },
    });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(document.getElementById('lilith-bubble-cn'), null, 'Bubble must close on manual click when bubbleDismissOnClickSelf=true');

    // Idle > 2 minutes: strictly idle_silent (0 popups, 0 API)
    const resIdle = assistantManager.evaluateHeartbeatTick({ now: assistantManager.lastActivityTime + 150000, randomVal: 0.001 });
    assert.equal(resIdle, 'idle_silent', 'Idle > 120s must stay completely silent');

    // Cooldown 180s prevents immediate re-trigger even while active
    const nowActive = Date.now() + 30000;
    assistantManager.lastActivityTime = nowActive;
    const resCooldown = assistantManager.evaluateHeartbeatTick({ now: nowActive, randomVal: 0.001 });
    assert.equal(resCooldown, 'noop');

    // Background visibility check blocks firing
    document.hidden = true;
    document.visibilityState = 'hidden';
    const resHidden = assistantManager.evaluateHeartbeatTick({ now: nowActive + 200000, randomVal: 0.001 });
    assert.equal(resHidden, 'hidden');
    document.hidden = false;
    document.visibilityState = 'visible';

    // Lucky money FP range verification (10~60)
    const origRand = Math.random;
    Math.random = () => 0.01; // hits lucky_money (< 0.18) with min gain
    const fpBefore = userState.fatePoints;
    const evMin = assistantManager.triggerGentleCortexEvent();
    assert.equal(evMin.type, 'lucky_money');
    assert.ok(evMin.gain >= 10 && evMin.gain <= 60, `Expected 10..60 FP, got ${evMin.gain}`);
    assert.equal(userState.fatePoints, fpBefore + evMin.gain);
    UIManager.dismissActiveBubble();
    userState.bubbleAutoDismissSeconds = 8;
    Math.random = origRand;
});

await test('3. Panel private chat restores [🩸 Status: ...] protocol & bubble status capsule rendering', () => {
    switchPersonaState('toxic');
    const lilith = getActivePersona();
    const payload = buildKunlunRequestPayload({
        apiConfig: { apiType: 'openai', model: 'pg-gemini-4-carbon' },
        taskType: 'panel_chat',
        persona: lilith,
        userInput: '过来坐',
    });
    const fullPrompt = payload.body.messages.map(m => m.content).join('\n');
    assert.match(fullPrompt, /\[🩸 Status:/);
    assert.match(fullPrompt, /\(💭 Inner:/);

    const parsed = parseCommentOutput(
        `[E:horny]\n(💭 Inner: 心跳快得要炸了)\n[🩸 Status: 体温升高 · 尾巴卷紧]\n*咬住下唇凑近你*\n哼，别以为这样就能得意了。[F:+2][S:-1]`,
        lilith
    );
    assert.equal(parsed.status, '体温升高 · 尾巴卷紧');
    assert.equal(parsed.inner, '心跳快得要炸了');
    assert.equal(parsed.action, '咬住下唇凑近你');
    assert.equal(parsed.deltaF, 2);
    assert.equal(parsed.deltaS, -1);

    const parsedUi = UIManager.parseLilithMsg(`[🩸 Status: 呼吸紊乱]\n(💭 别盯着看)\n*别过脸*\n才没有害羞。`);
    assert.equal(parsedUi.status, '呼吸紊乱');
    assert.equal(parsedUi.inner, '别盯着看');

    const histBox = document.createElement('div');
    histBox.id = 'lilith-chat-history';
    body.appendChild(histBox);
    UIManager.addChatMsg('lilith', `[🩸 Status: 呼吸紊乱]\n(💭 别盯着看)\n*别过脸*\n才没有害羞。`, false);
    assert.match(histBox.children[0].innerHTML, /class="l-status-bar">🩸 呼吸紊乱<\/div>/);
    histBox.remove();
});

await test('4. Inner World 7 full skins + centered ACCESS_CONSOLE modal + decoupled AI/UI toggles', () => {
    const skins = Object.keys(DASHBOARD_STYLES);
    assert.deepEqual(skins, ['modern', 'parchment', 'ink', 'terminal', 'industrial', 'scifi', 'minimal']);

    // Storage preserves ink / terminal / industrial without coercing
    for (const s of ['ink', 'terminal', 'industrial']) {
        stContext.extensionSettings.sigea_world.global.dashboardStyle = s;
        validateState();
        assert.equal(userState.dashboardStyle, s, `dashboardStyle "${s}" must not be overwritten`);
    }

    // Decoupled ACU switches: feedAcuSummaryToAi=true & injectDashboard=false -> AI still gets summary
    userState.feedAcuSummaryToAi = true;
    userState.injectDashboard = false;
    const summaryOn = InnerWorldManager.getSummaryContext();
    assert.match(summaryOn, /OMNI-LINK: CORE DATA SUMMARY/);
    assert.match(summaryOn, /希恩/);

    // feedAcuSummaryToAi=false & injectDashboard=true -> AI gets empty summary
    userState.feedAcuSummaryToAi = false;
    userState.injectDashboard = true;
    assert.equal(InnerWorldManager.getSummaryContext(), '');
    userState.feedAcuSummaryToAi = true;
    userState.injectDashboard = false;

    // Centered glassmorphism ACCESS_CONSOLE modal with Luker mobile sizing
    InnerWorldManager.showDataPopup('测试节点', '<p>详情</p>');
    const modalOv = document.querySelector('.inner-data-popup-overlay');
    assert.ok(modalOv, 'Centered modal overlay must mount');
    const modalCard = modalOv.querySelector('.inner-access-console-card');
    assert.ok(modalCard, 'ACCESS_CONSOLE card must exist');
    assert.match(modalCard.style.cssText, /width:min\(360px,\s*92vw\)/);
    assert.match(modalCard.style.cssText, /max-height:82vh/);
    assert.match(modalCard.innerHTML, /ACCESS_CONSOLE/);
    modalOv.remove();
});

await test('5. Entity dual default-OFF sub-toggles & manual Favor/Sanity tuner', async () => {
    validateState();
    assert.equal(userState.entityAiIncrementalMerge, false);
    assert.equal(userState.entityAllowMainQuestTags, false);

    // Track AI calls
    let aiMergeCalls = 0;
    EntityManager.assistant = {
        callRawTaskPrompt: async () => {
            aiMergeCalls++;
            return '### 基本信息\nAI更新\n### 当前与主角关系及知情边界\nAI融合的新关系';
        },
        ui: null,
    };
    userState.apiConfig.apiKey = 'test-key';
    userState.entityEnabled = true;

    // A) Both OFF -> no AI call, no quest tag protocol in worldbook
    userState.entityAiIncrementalMerge = false;
    userState.entityAllowMainQuestTags = false;
    const contentOff = await EntityManager.buildEntityContent('<!-- sigea-entity-persona:toxic -->\n### 基本信息\n旧内容');
    assert.equal(aiMergeCalls, 0, 'AI merge must NOT run when entityAiIncrementalMerge is false');
    assert.doesNotMatch(contentOff, /\[实体任务/);
    assert.doesNotMatch(contentOff, /\[莉莉丝奖励/);

    // Quest reward tags ignored when entityAllowMainQuestTags is false
    userState.lastProcessedMessageId = null;
    const prevF = userState.favorability;
    const processedOff = await EntityManager.processTags('剧情结束 [莉莉丝奖励: 好感度+5, 理智值-3, 命运点数+40]', 99);
    assert.equal(processedOff, false);
    assert.equal(userState.favorability, prevF);

    // B) Both ON -> AI merge runs on existing entry, quest protocol appended, and rewards redeemed
    userState.entityAiIncrementalMerge = true;
    userState.entityAllowMainQuestTags = true;
    const contentOn = await EntityManager.buildEntityContent('<!-- sigea-entity-persona:toxic -->\n### 基本信息\n旧内容');
    assert.equal(aiMergeCalls, 1, 'AI merge MUST run when entityAiIncrementalMerge is true and entry exists');
    assert.match(contentOn, /\[实体任务:/);
    assert.match(contentOn, /\[莉莉丝奖励:/);

    const fpStart = userState.fatePoints;
    const sanStart = userState.sanity;
    const processedOn = await EntityManager.processTags('任务完成 [莉莉丝奖励: 好感度+5, 理智值-3, 命运点数+40]', 100);
    assert.equal(processedOn, true);
    assert.equal(userState.favorability, Math.min(100, prevF + 5));
    assert.equal(userState.sanity, Math.max(0, sanStart - 3));
    assert.equal(userState.fatePoints, fpStart + 40);

    // Manual slider / stage jump presets
    UIManager.applyManualStats({ favorability: 85, sanity: 45 });
    assert.equal(userState.favorability, 85);
    assert.equal(userState.sanity, 45);
    UIManager.applyManualStats({ sanity: 15 });
    assert.equal(userState.favorability, 85);
    assert.equal(userState.sanity, 15);
    UIManager.applyManualStats({ favorability: 150, sanity: -20 });
    assert.equal(userState.favorability, 100);
    assert.equal(userState.sanity, 0);
});

console.log(`\nALL ${passed} v3.0.0 REGRESSION TESTS PASSED!`);
