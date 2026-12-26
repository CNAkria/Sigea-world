// tests/v4_regression.test.mjs — Comprehensive automated Node regression suite for Sigea world v4.0.0
// Covers: v4.0 tag_projector (exact / punctuation drift / truncation / single-char exemption / protagonist exclusion / 0-mutation),
// palette_registry (B1 28 + Sigea 423 + custom overrides + bubble sync),
// prose_colorizer (DOM TextNode Range idempotency, protected nodes, local prepass, legacy compat),
// fast_channel (merged 1-call OpenAI reasoning_content + max_tokens>=16384 + swipeId sidecar isolation + silent fallback),
// option_dock (legacy __SGB1_PRESET_SCRIPT__ / __sgb1PresetEngine takeover, shimmer bar, drawers).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// ==================== Lightweight Real-Semantics DOM Mock (supports TextNodes, insertBefore, removeChild, normalize) ====================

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

class MockTextNode {
    constructor(value = '') {
        this.nodeType = 3;
        this.nodeValue = String(value);
        this.parentNode = null;
        this.parentElement = null;
    }
    get textContent() { return this.nodeValue; }
    set textContent(v) { this.nodeValue = String(v); }
}

class MockFragment {
    constructor() {
        this.nodeType = 11;
        this.childNodes = [];
    }
    appendChild(n) {
        n.parentNode = this;
        this.childNodes.push(n);
        return n;
    }
}

class MockElement {
    constructor(tag = 'div', ownerDoc = null) {
        this.tagName = tag.toUpperCase();
        this.nodeType = 1;
        this.ownerDocument = ownerDoc;
        this.id = '';
        this._className = '';
        this.classList = new MockClassList(this);
        this.childNodes = [];
        this.parentNode = null;
        this.parentElement = null;
        this.dataset = {};
        this.attributes = {};
        this.listeners = {};
        this.style = {
            cssText: '',
            props: {},
            setProperty(k, v) { this.props[k] = String(v); this[k] = String(v); },
            getPropertyValue(k) { return this.props[k] || ''; },
            removeProperty(k) { delete this.props[k]; delete this[k]; },
        };
    }
    _syncClass() { this._className = [...this.classList.set].join(' '); }
    get className() { return this._className; }
    set className(v) {
        this._className = String(v || '');
        this.classList.set = new Set(this._className.split(/\s+/).filter(Boolean));
    }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get firstChild() { return this.childNodes[0] || null; }
    get textContent() {
        return this.childNodes.map(n => n.textContent).join('');
    }
    set textContent(v) {
        this.childNodes = [];
        if (v !== '' && v !== null && v !== undefined) {
            this.appendChild(new MockTextNode(String(v)));
        }
    }
    get innerHTML() { return this._rawHtml || this.textContent; }
    set innerHTML(v) { this._rawHtml = String(v || ''); }
    setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
        if (k.startsWith('data-')) {
            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            this.dataset[camel] = String(v);
        }
    }
    getAttribute(k) {
        if (k === 'id') return this.id || null;
        return this.attributes[k] ?? null;
    }
    appendChild(child) {
        if (child.nodeType === 11) {
            for (const c of [...child.childNodes]) this.appendChild(c);
            child.childNodes = [];
            return child;
        }
        if (child.parentNode && child.parentNode.removeChild) {
            child.parentNode.removeChild(child);
        }
        child.parentNode = this;
        child.parentElement = this;
        this.childNodes.push(child);
        return child;
    }
    append(...nodes) {
        for (const n of nodes) this.appendChild(n);
    }
    insertBefore(newNode, refNode) {
        if (newNode.nodeType === 11) {
            for (const c of [...newNode.childNodes]) this.insertBefore(c, refNode);
            newNode.childNodes = [];
            return newNode;
        }
        if (newNode.parentNode && newNode.parentNode.removeChild) {
            newNode.parentNode.removeChild(newNode);
        }
        const idx = refNode ? this.childNodes.indexOf(refNode) : -1;
        newNode.parentNode = this;
        newNode.parentElement = this;
        if (idx === -1) this.childNodes.push(newNode);
        else this.childNodes.splice(idx, 0, newNode);
        return newNode;
    }
    removeChild(child) {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) {
            this.childNodes.splice(idx, 1);
            child.parentNode = null;
            child.parentElement = null;
        }
        return child;
    }
    remove() {
        if (this.parentNode && this.parentNode.removeChild) {
            this.parentNode.removeChild(this);
        }
    }
    normalize() {
        let i = 0;
        while (i < this.childNodes.length) {
            const cur = this.childNodes[i];
            if (cur.nodeType === 3) {
                if (!cur.nodeValue) {
                    this.childNodes.splice(i, 1);
                    continue;
                }
                while (i + 1 < this.childNodes.length && this.childNodes[i + 1].nodeType === 3) {
                    cur.nodeValue += this.childNodes[i + 1].nodeValue;
                    this.childNodes[i + 1].parentNode = null;
                    this.childNodes.splice(i + 1, 1);
                }
            } else if (cur.nodeType === 1) {
                cur.normalize();
            }
            i++;
        }
    }
    matches(selector) {
        return selector.split(',').map(s => s.trim()).some(part => {
            if (!part) return false;
            if (part === '*') return true;
            const bareAttrM = part.match(/^\[([^=\]]+)="([^"]*)"\]$/);
            if (bareAttrM) return this.getAttribute(bareAttrM[1]) === bareAttrM[2];
            const attrM = part.match(/^\.([a-zA-Z0-9_-]+)\[([^=\]]+)="([^"]*)"\]$/);
            if (attrM) return this.classList.contains(attrM[1]) && this.getAttribute(attrM[2]) === attrM[3];
            if (part.startsWith('#')) return this.id === part.slice(1);
            if (part.startsWith('.')) return this.classList.contains(part.slice(1));
            return this.tagName.toLowerCase() === part.toLowerCase();
        });
    }
    contains(other) {
        if (other === this) return true;
        for (const c of this.childNodes || []) {
            if (c === other) return true;
            if (c.contains && c.contains(other)) return true;
        }
        return false;
    }
    closest(sel) {
        let cur = this;
        while (cur) {
            if (cur.matches && cur.matches(sel)) return cur;
            cur = cur.parentElement;
        }
        return null;
    }
    addEventListener(evt, fn) {
        if (!this.listeners[evt]) this.listeners[evt] = [];
        this.listeners[evt].push(fn);
    }
    dispatchEvent(evt) {
        const list = this.listeners[evt.type] || [];
        for (const fn of list) fn(evt);
    }
    getBoundingClientRect() {
        return { left: 100, top: 60, right: 260, bottom: 110, width: 160, height: 50 };
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
        const parts = sel.split(',').map(s => s.trim()).filter(Boolean);
        const res = [];
        const matchChain = (el, chainStr) => {
            const tokens = chainStr.split(/\s+/).filter(Boolean);
            if (tokens.length === 0) return false;
            if (!el.matches(tokens[tokens.length - 1])) return false;
            let cur = el.parentElement;
            for (let t = tokens.length - 2; t >= 0; t--) {
                let ok = false;
                while (cur) {
                    if (cur.matches(tokens[t])) { ok = true; cur = cur.parentElement; break; }
                    cur = cur.parentElement;
                }
                if (!ok) return false;
            }
            return true;
        };
        const walk = (n) => {
            for (const c of n.children || []) {
                if (parts.some(p => matchChain(c, p))) res.push(c);
                walk(c);
            }
        };
        walk(this);
        return res;
    }
}

const docListeners = {};
const mockDoc = {
    hidden: false,
    visibilityState: 'visible',
    head: null,
    body: null,
    createElement(tag) { return new MockElement(tag, mockDoc); },
    createTextNode(val) { return new MockTextNode(val); },
    createDocumentFragment() { return new MockFragment(); },
    getElementById(id) {
        const check = (n) => {
            if (!n) return null;
            if (n.id === id) return n;
            for (const c of n.children || []) {
                const hit = check(c);
                if (hit) return hit;
            }
            return null;
        };
        return check(mockDoc.body) || check(mockDoc.head);
    },
    querySelector(sel) { return mockDoc.body.querySelector(sel) || mockDoc.head.querySelector(sel); },
    querySelectorAll(sel) { return [...mockDoc.body.querySelectorAll(sel), ...mockDoc.head.querySelectorAll(sel)]; },
    addEventListener(evt, fn) {
        if (!docListeners[evt]) docListeners[evt] = [];
        docListeners[evt].push(fn);
    },
    removeEventListener(evt, fn) {
        if (!docListeners[evt]) return;
        docListeners[evt] = docListeners[evt].filter(f => f !== fn);
    },
    dispatchEvent(evt) {
        for (const fn of [...(docListeners[evt.type] || [])]) fn(evt);
    },
    _docListeners: docListeners,
};
mockDoc.head = new MockElement('head', mockDoc);
mockDoc.body = new MockElement('body', mockDoc);

globalThis.document = mockDoc;
globalThis.window = {
    document: mockDoc,
    innerWidth: 394,
    innerHeight: 853,
    addEventListener() {},
    removeEventListener() {},
};
globalThis.window.parent = globalThis.window;

const stContext = {
    name1: '希恩',
    name2: '艾薇尔',
    chatId: 'test_chat_v4',
    characterId: 0,
    characters: [{ name: '艾薇尔', data: { extensions: { world: '' } } }],
    chat: [],
    chatMetadata: {},
    extensionSettings: {},
    saveSettingsDebounced() {},
    saveMetadataDebounced() {},
    eventSource: { on() {}, emit() {} },
    event_types: {},
};
globalThis.SillyTavern = { getContext: () => stContext };

// Import all v4.3 modules
const {
    EXTENSION_VERSION,
    DEFAULT_API_CONFIG,
    DEFAULT_FAST_CHANNEL_API_CONFIG,
    DEFAULT_GLOBAL_STATE,
    VOID_CORE_BUSY_EFFECT_META,
    BUILTIN_PURIFIER_PRESETS,
} = await import('../modules/config.js');
const { validateState, userState, saveChatMessagesSafe, switchPersonaState } = await import('../modules/storage.js');
const { loadSigeaSeed, getPersonaById } = await import('../modules/persona.js');
const { stripUnsupportedGlitchMarks, healCommentForDisplay } = await import('../modules/comment_renderer.js');
const { EventManager, syncThoughtFoldPrompt, THOUGHT_FOLD_PROMPT_KEY } = await import('../modules/events.js');
const {
    B1_PALETTE_28,
    SINGLE_CHAR_EXEMPT_NAMES,
    COMMON_WORD_EXEMPT_NAMES,
    isChineseCompoundCollision,
    resolveRolePalette,
    setRoleColorOverride,
    resetRoleColorOverride,
    getSyncedBubbleColor,
    getAllPaletteEntries,
} = await import('../modules/palette_registry.js');
const {
    NON_CHARACTER_ENTITY_SET,
    stripProseForFastChannel,
    extractProtagonistSituationCue,
    buildIndexedProseForFastChannel,
    parseRolesBlock,
    parseChoiceLines,
    parseFastChannelResponse,
    parseAnnotatedProse,
    projectIndexedRolesToSpans,
    projectTagsToSpans,
    projectSpansBetweenTexts,
} = await import('../modules/tag_projector.js');
const {
    FastChannel,
    OPTION_TENDENCY_LIBRARY,
    OPTION_PRESET_PACKS,
    ANTI_HOMOGENIZATION_LAW,
    DEFAULT_OPTION_SLOTS,
    getOptionSlots,
    resolveFastChannelApiConfig,
    buildFastChannelPayload,
    getFastChannelRecord,
} = await import('../modules/fast_channel.js');
const {
    ProseColorizer,
    unwrapColoredSpans,
    unwrapFinishedTextSegments,
    computeSafeLocalPrepassSpans,
    extractLegacyChoicesFromRaw,
    upgradeLegacyArchivedDom,
    detectLegacyPresetRendererActive,
    inspectLegacyPresetRenderer,
} = await import('../modules/prose_colorizer.js');
const {
    OptionDock,
    DOCK_ID,
    VOID_CORE_DB_DOCK_ID,
    VOID_CORE_TABS,
    registerVoidCoreTab,
    cleanupLegacyPresetRenderer,
} = await import('../modules/option_dock.js');
const {
    assistantManager,
    extractAndApplyCortexPiggyback,
} = await import('../modules/assistant_manager.js');
const {
    KUNLUN_MANUSCRIPT_ACK,
    LILITH_HANDSHAKE_ACK,
    buildCortexGenerationSpec,
    buildKunlunRequestPayload,
    buildCustomCompanionRuleBlock,
} = await import('../modules/jailbreak.js');
const { UIManager } = await import('../modules/ui_manager.js');

await loadSigeaSeed();
validateState();

let passed = 0;
async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
}

console.log('=== Sigea world v4.3.4 Comprehensive Regression Suite ===');

await test('1. Version metadata is 4.3.4', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '4.3.4');
    assert.equal(EXTENSION_VERSION, '4.3.4');
    assert.doesNotMatch(manifest.description, /折叠展开开关按钮|▾\/▴/, 'v4.3.4 manifest description must not advertise removed right fold button');
});

await test('2. Palette Registry: B1 28 + Sigea 423 + THE END leads + Tiered T0/T1/T2/T3 + Custom Overrides + Bubble Sync', () => {
    assert.equal(B1_PALETTE_28.length, 28);
    const all = getAllPaletteEntries();
    assert.ok(all.length >= 420, `Expected >=420 total registered roles, got ${all.length}`);

    // T0 Quinn breathing blue
    const quinn = resolveRolePalette('奎茵');
    assert.equal(quinn.tier, 'T0');
    assert.equal(quinn.c1, '#00AAFF');
    assert.equal(resolveRolePalette('Quinn').tier, 'T0');

    // T1 B1 Core 4
    for (const coreName of ['蕾塞', '美月', '芙蕾雅', '米娜']) {
        const p = resolveRolePalette(coreName);
        assert.equal(p.tier, 'T1', `${coreName} should be T1`);
    }

    // T1 Sigea major leads
    for (const lead of ['艾薇尔', '艾露', '安琳', '库帕拉', '昔兰尼', '莱拉', '铁竹心', '阿托菲']) {
        const p = resolveRolePalette(lead);
        assert.equal(p.tier, 'T1', `${lead} should be T1`);
        assert.match(p.c1, /^#[0-9A-F]{6}$/i);
        assert.match(p.c2, /^#[0-9A-F]{6}$/i);
    }

    // T1 THE END key leads (including static fallback entries not in sigea_seed.json)
    const monia = resolveRolePalette('摩妮娅');
    assert.equal(monia.tier, 'T1');
    assert.equal(monia.c1, '#F43F5E');
    assert.equal(monia.c2, '#3B82F6');
    assert.equal(resolveRolePalette('圣摩妮娅·贞德·梅斯塔隆').name, '摩妮娅');
    assert.equal(resolveRolePalette('Monia').c1, '#F43F5E');

    const celista = resolveRolePalette('塞丽斯塔·瓦尔索恩');
    assert.equal(celista.tier, 'T1');
    assert.equal(celista.c1, '#38BDF8');
    assert.equal(celista.c2, '#818CF8');
    assert.equal(resolveRolePalette('Celista').name, '塞丽斯塔');

    const gawain = resolveRolePalette('象牙王');
    assert.equal(gawain.name, '高雯');
    assert.equal(gawain.tier, 'T1');
    assert.equal(gawain.c1, '#FDE68A');

    const mitsuri = resolveRolePalette('蜜璃');
    assert.equal(mitsuri.tier, 'T1');
    assert.equal(mitsuri.c1, '#FB7185');
    assert.equal(mitsuri.c2, '#34D399');

    // T3 Protagonist lock (NEVER colored, including THE END ancient identity Gaiseric)
    for (const protag of ['希恩', 'Shion', 'shion', '加尔赛力克', '圣王加尔赛力克', 'Gaiseric']) {
        const p = resolveRolePalette(protag);
        assert.equal(p.tier, 'T3', `${protag} must be locked T3`);
        assert.equal(p.isProtagonist, true, `${protag} must be protagonist`);
    }

    // Verify stripProseForFastChannel strips "THE END: subtitle..." header cleanly
    const theEndRaw = `**THE END: 千年前走错路的霸王啊.....**\n【世界：西吉亚｜时间：第三纪元初期｜地点：拉特兰产房】\n摩妮娅轻声唤着加尔赛力克的名字。`;
    assert.equal(
        stripProseForFastChannel(theEndRaw),
        '摩妮娅轻声唤着加尔赛力克的名字。',
        'THE END: subtitle header and 5-part status card must be stripped'
    );

    // Verify Gaiseric tags emitted by LLM are strictly stripped while Monia tags are preserved
    const theEndProj = projectTagsToSpans(
        '摩妮娅握住加尔赛力克的手，“别走。”',
        '<摩妮娅>摩妮娅</摩妮娅>握住<圣王加尔赛力克>加尔赛力克</圣王加尔赛力克>的手，<摩妮娅>“别走。”</摩妮娅>'
    );
    assert.equal(theEndProj.exactMatch, true);
    assert.equal(theEndProj.spans.length, 2);
    assert.ok(theEndProj.spans.every(s => s.roleName === '摩妮娅'), 'Gaiseric must never produce a colored span');

    // Verify NON_CHARACTER_ENTITY_SET has ZERO conflict with getAllPaletteEntries() name / fullName / aliases
    assert.ok(NON_CHARACTER_ENTITY_SET.size >= 46, `Expected >=46 non-character entities, got ${NON_CHARACTER_ENTITY_SET.size}`);
    for (const entry of all) {
        const fields = [entry.name, entry.fullName, ...(entry.aliases || [])].filter(Boolean);
        for (const f of fields) {
            assert.equal(
                NON_CHARACTER_ENTITY_SET.has(String(f).trim().toLowerCase()),
                false,
                `NON_CHARACTER_ENTITY_SET conflict with palette entry ${entry.id} (${entry.name}): "${f}"`
            );
        }
    }

    // Verify nation/region/faction tags are stripped losslessly with NO span, while real names like 塞拉菲娜 & 艾薇尔 emit spans normally
    const geoOrig = '路过塞拉菲南境与索拉斯交界集镇时，塞拉菲娜停下脚步，艾薇尔道：“我没意见。”破晓者车队随即启程。';
    const geoAnn = '路过<塞拉菲>塞拉菲</塞拉菲>南境与<索拉斯>索拉斯</索拉斯>交界集镇时，<塞拉菲娜>塞拉菲娜</塞拉菲娜>停下脚步，<艾薇尔>艾薇尔</艾薇尔>道：<艾薇尔>“我没意见。”</艾薇尔><破晓者>破晓者</破晓者>车队随即启程。';
    const parsedGeo = parseAnnotatedProse(geoAnn);
    assert.equal(parsedGeo.subPlain, geoOrig, 'subPlain must stay 100% lossless after stripping non-character entity tags');
    assert.equal(parsedGeo.spans.length, 3, 'Only 塞拉菲娜 + 艾薇尔 mention + 艾薇尔 dialogue should emit spans');
    assert.deepEqual(parsedGeo.spans.map(s => s.roleName), ['塞拉菲娜', '艾薇尔', '艾薇尔']);
    assert.equal(geoOrig.slice(parsedGeo.spans[0].subStart, parsedGeo.spans[0].subEnd), '塞拉菲娜');
    assert.equal(geoOrig.slice(parsedGeo.spans[2].subStart, parsedGeo.spans[2].subEnd), '“我没意见。”');

    // Also test exact ASCII double quotes example from spec
    const quoteSpec = parseAnnotatedProse('路过<塞拉菲>塞拉菲</塞拉菲>，<塞拉菲娜>塞拉菲娜</塞拉菲娜>听见<艾薇尔>"我没意见。"</艾薇尔>');
    assert.equal(quoteSpec.subPlain, '路过塞拉菲，塞拉菲娜听见"我没意见。"');
    assert.equal(quoteSpec.spans.length, 2);
    assert.equal(quoteSpec.spans[0].roleName, '塞拉菲娜');
    assert.equal(quoteSpec.spans[1].roleName, '艾薇尔');
    assert.equal(quoteSpec.spans[1].kind, 'dialogue');

    // User custom override & bubble sync & reset
    setRoleColorOverride('艾薇尔', { c1: '#FF1188', c2: '#7700FF', tier: 'T0' });
    const customIv = resolveRolePalette('艾薇尔');
    assert.equal(customIv.c1, '#FF1188');
    assert.equal(customIv.tier, 'T0');
    assert.equal(getSyncedBubbleColor({ name: '艾薇尔', source: 'sigea', color: '#e11d48' }), '#FF1188');

    resetRoleColorOverride('艾薇尔');
    const restoredIv = resolveRolePalette('艾薇尔');
    assert.equal(restoredIv.c1, '#E11D48');
    assert.equal(restoredIv.tier, 'T1');
});

await test('3. Hard Lock #1 tag_projector: exact 1:1 match, multi-dialogue same paragraph, thought & protagonist exclusion', () => {
    const orig = `艾薇尔抬起眼帘，“今晚别走太快。”她指尖绕过酒杯，“不然我可要记账了。”*这家伙明明知道我在看他。*希恩笑了笑，“放心。”*先看看她要玩什么花样。*`;
    const annotated = `<艾薇尔>艾薇尔</艾薇尔>抬起眼帘，<艾薇尔>“今晚别走太快。”</艾薇尔>她指尖绕过酒杯，<艾薇尔>“不然我可要记账了。”</艾薇尔><艾薇尔心声>*这家伙明明知道我在看他。*</艾薇尔心声><希恩>希恩</希恩>笑了笑，<希恩>“放心。”</希恩><希恩心声>*先看看她要玩什么花样。*</希恩心声>`;

    const res = projectTagsToSpans(orig, annotated, { ctxUserName: '希恩' });
    assert.equal(res.exactMatch, true, 'Exact parity must report exactMatch=true');
    assert.equal(res.spans.length, 4, 'Must emit 4 spans for 艾薇尔 and ZERO for protagonist 希恩');
    assert.equal(orig.slice(res.spans[0].start, res.spans[0].end), '艾薇尔');
    assert.equal(res.spans[0].kind, 'mention');
    assert.equal(orig.slice(res.spans[1].start, res.spans[1].end), '“今晚别走太快。”');
    assert.equal(res.spans[1].kind, 'dialogue');
    assert.equal(orig.slice(res.spans[2].start, res.spans[2].end), '“不然我可要记账了。”');
    assert.equal(res.spans[2].kind, 'dialogue');
    assert.equal(orig.slice(res.spans[3].start, res.spans[3].end), '*这家伙明明知道我在看他。*');
    assert.equal(res.spans[3].kind, 'thought');
    assert.ok(res.spans.every(s => s.roleName !== '希恩'), 'Protagonist spans must be strictly excluded');
});

await test('4. Hard Lock #1 tag_projector: punctuation drift, dropped asterisks & mid-response truncation (100% zero-mutation)', () => {
    const orig = `走廊尽头风声微冷。奎茵停下脚步，“把那份名单交出来……”*她的瞳孔泛起水银微光。*\n\n蕾塞靠在门框上轻笑，“哎呀，气氛这么紧张干嘛？”随后两人并肩离开大厅。`;
    // Simulate secondary API altering smart quotes to ASCII quotes, changing …… to ..., dropping * asterisks, and truncating the last sentence!
    const driftedAndTruncated = `走廊尽头风声微冷。<奎茵>奎茵</奎茵>停下脚步，<奎茵>"把那份名单交出来..."</奎茵><奎茵心声>她的瞳孔泛起水银微光。</奎茵心声>\n\n<蕾塞>蕾塞</蕾塞>靠在门框上轻笑，<蕾塞>"哎呀，气氛这么紧张干嘛?"</蕾塞>`;

    const res = projectTagsToSpans(orig, driftedAndTruncated, { ctxUserName: '希恩' });
    assert.equal(res.exactMatch, false);
    assert.equal(res.spans.length, 5, 'All 5 spans must project losslessly despite drift and truncation');

    // Verify every projected coordinate lands on the EXACT unmodified origText!
    assert.equal(orig.slice(res.spans[0].start, res.spans[0].end), '奎茵');
    assert.equal(orig.slice(res.spans[1].start, res.spans[1].end), '“把那份名单交出来……”');
    assert.equal(orig.slice(res.spans[2].start, res.spans[2].end), '她的瞳孔泛起水银微光。');
    assert.equal(orig.slice(res.spans[3].start, res.spans[3].end), '蕾塞');
    assert.equal(orig.slice(res.spans[4].start, res.spans[4].end), '“哎呀，气氛这么紧张干嘛？”');
});

await test('5. Single-char 19 names & expanded common words strictly exempt in local prepass, yet supported via semantic API tags', () => {
    assert.equal(SINGLE_CHAR_EXEMPT_NAMES.size, 18); // Note: 锏 appears twice in seed (two forms), 18 unique chars
    assert.equal(COMMON_WORD_EXEMPT_NAMES.size, 25); // 7 original + 18 high-frequency everyday Chinese nouns

    const trickySentence = '今年收到命令，大家希望走出黑暗，其余事情其实很容易也很均匀；宴会上湘菜配冰酿，澪水映着白雪，园丁拨动指针，电弧闪过陨星，连觉母的传闻都传到黍田和魈影之间，睚眦必报的绩点与颉颃犼声，全都一笔勾销。手指扣动扳机，跃跃欲试地看着极光映照初雪与远山海沫，汤汤水声伴着夜莺、铃兰、忍冬、雪狐和萤石石棉，白金色发丝下吃着可颂、念着真言、望向黄泉与北斗。';
    const localSpans = computeSafeLocalPrepassSpans(trickySentence, { ctxUserName: '希恩' });
    assert.equal(localSpans.length, 0, `Expected ZERO local prepass false positives on common words, got: ${JSON.stringify(localSpans)}`);

    // Semantic API explicitly tagging single-char role 年 & 黑 works accurately
    const semanticOrig = '今年冬天，年举起酒碗，“喝完这一杯再走。”黑在门边沉默点头。';
    const semanticAnn = '今年冬天，<年>年</年>举起酒碗，<年>“喝完这一杯再走。”</年><黑>黑</黑>在门边沉默点头。';
    const semRes = projectTagsToSpans(semanticOrig, semanticAnn, { ctxUserName: '希恩' });
    assert.equal(semRes.exactMatch, true);
    assert.equal(semRes.spans.length, 3);
    assert.equal(semanticOrig.slice(semRes.spans[0].start, semRes.spans[0].end), '年');
    assert.equal(semRes.spans[0].start, 5, 'Must match role 年 at index 5, NOT 今年 at index 1');
    assert.equal(semanticOrig.slice(semRes.spans[2].start, semRes.spans[2].end), '黑');
});

await test('6. Hard Lock #2 DOM TextNode Range Colorizer: idempotency (3x runs), protected nodes, <em> alignment & legacy compat', () => {
    // Build a realistic .mes DOM inside #chat (explicitly test plain colored thought span with fold off)
    const prevFold = userState.enableThoughtFold;
    userState.enableThoughtFold = false;
    const chatEl = mockDoc.createElement('div');
    chatEl.id = 'chat';
    mockDoc.body.appendChild(chatEl);

    const rawStory = `【世界：西吉亚｜时间：深夜｜地点：学院长廊】\n艾薇尔停住脚步，“今晚别装糊涂。”*她其实早就察觉到了。*希恩没有退开。`;
    stContext.chat = [{
        name: '艾薇尔',
        is_user: false,
        is_system: false,
        swipe_id: 0,
        mes: rawStory,
        extra: {},
    }];

    const origProse = stripProseForFastChannel(rawStory);
    assert.equal(origProse, '艾薇尔停住脚步，“今晚别装糊涂。”*她其实早就察觉到了。*希恩没有退开。');

    const ann = `<艾薇尔>艾薇尔</艾薇尔>停住脚步，<艾薇尔>“今晚别装糊涂。”</艾薇尔><艾薇尔心声>*她其实早就察觉到了。*</艾薇尔心声>希恩没有退开。`;
    const projected = projectTagsToSpans(origProse, ann, { ctxUserName: '希恩' });
    stContext.chat[0].extra.sigeaWorld = {
        fastChannel: {
            '0': {
                spans: projected.spans,
                origProseSnapshot: origProse,
                choices: ['希恩伸手扣住她的手腕，“我可没装糊涂。”'],
                exactMatch: true,
                ts: Date.now(),
            },
        },
    };

    const mesEl = mockDoc.createElement('div');
    mesEl.className = 'mes';
    mesEl.setAttribute('mesid', '0');
    mesEl.setAttribute('is_user', 'false');
    const mesBlock = mockDoc.createElement('div');
    mesBlock.className = 'mes_block';
    const mesText = mockDoc.createElement('div');
    mesText.className = 'mes_text';

    // Protected time card (must NOT be colored even if it mentions 艾薇尔)
    const timeCard = mockDoc.createElement('div');
    timeCard.className = 'sg-time-card';
    timeCard.textContent = '【艾薇尔 · 深夜长廊】';
    mesText.appendChild(timeCard);

    // Showdown-rendered <p> where *...* became <em>...</em> (no literal asterisks!)
    const pEl = mockDoc.createElement('p');
    pEl.appendChild(mockDoc.createTextNode('艾薇尔停住脚步，“今晚别装糊涂。”'));
    const emEl = mockDoc.createElement('em');
    emEl.appendChild(mockDoc.createTextNode('她其实早就察觉到了。'));
    pEl.appendChild(emEl);
    pEl.appendChild(mockDoc.createTextNode('希恩没有退开。'));
    mesText.appendChild(pEl);

    // Protected companion comment card (must NOT be colored)
    const commCard = mockDoc.createElement('div');
    commCard.className = 'sigea-world-comment-card';
    commCard.textContent = '艾薇尔吐槽气泡';
    mesText.appendChild(commCard);

    mesBlock.appendChild(mesText);
    mesEl.appendChild(mesBlock);
    chatEl.appendChild(mesEl);

    const visibleBefore = pEl.textContent;
    const rawMesBefore = stContext.chat[0].mes;

    // Run renderFloor 3 consecutive times -> verify 100% idempotency!
    const r1 = ProseColorizer.renderFloor(0);
    const r2 = ProseColorizer.renderFloor(0);
    const r3 = ProseColorizer.renderFloor(0);

    assert.equal(r1.mode, 'fast_channel');
    assert.equal(r3.mode, 'fast_channel');
    assert.equal(r1.wrappedCount, r3.wrappedCount);
    assert.equal(pEl.textContent, visibleBefore, 'DOM text content must be 100% lossless after 3 renders');
    assert.equal(stContext.chat[0].mes, rawMesBefore, 'chat[0].mes must NEVER be mutated');

    // Verify zero nested .sw-colored-span
    const spansInP = pEl.querySelectorAll('.sw-colored-span');
    assert.equal(spansInP.length, 3, 'Expected 3 colored spans (mention + dialogue + <em> thought)');
    for (const sp of spansInP) {
        assert.equal(sp.querySelectorAll('.sw-colored-span').length, 0, 'Must never create nested colored spans');
    }
    assert.equal(spansInP[0].textContent, '艾薇尔');
    assert.equal(spansInP[1].textContent, '“今晚别装糊涂。”');
    assert.equal(spansInP[2].textContent, '她其实早就察觉到了。');
    assert.equal(spansInP[2].getAttribute('data-sw-kind'), 'thought');

    // Protected nodes untouched
    assert.equal(timeCard.querySelectorAll('.sw-colored-span').length, 0, '.sg-time-card must be skipped');
    assert.equal(commCard.querySelectorAll('.sw-colored-span').length, 0, '.sigea-world-comment-card must be skipped');

    // Legacy archive compatibility test
    const legRaw = '⟦SGB1:蕾塞⟧"老存档对话"⟦/SGB1:蕾塞⟧\n<choices>\n1. 希恩顺势接话。\n2. 希恩转身离开。\n</choices>';
    assert.deepEqual(extractLegacyChoicesFromRaw(legRaw), ['希恩顺势接话。', '希恩转身离开。']);

    // Short 2-char italic thought (*真烦* -> <em>真烦</em>) must NOT be dropped by LCS ratio guard
    const shortProse = '蕾塞撇过头，*真烦*，随即转身。';
    const shortAnn = '<蕾塞>蕾塞</蕾塞>撇过头，<蕾塞心声>*真烦*</蕾塞心声>，随即转身。';
    const shortProj = projectTagsToSpans(shortProse, shortAnn, { ctxUserName: '希恩' });
    const shortDomAligned = projectSpansBetweenTexts(shortProse, '蕾塞撇过头，真烦，随即转身。', shortProj.spans);
    assert.equal(shortDomAligned.spans.length, 2, '2-char italic thought must survive Markdown->DOM alignment');
    assert.equal('蕾塞撇过头，真烦，随即转身。'.slice(shortDomAligned.spans[1].start, shortDomAligned.spans[1].end), '真烦');

    userState.enableThoughtFold = prevFold;
    chatEl.remove();
});

await test('7. Channel A FastChannel: 1 merged request, OpenAI reasoning_content handling, max_tokens>=16384, swipeId isolation & silent fallback', async () => {
    userState.apiConfig = {
        apiType: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test-v4',
        model: 'gemini-2.5-flash',
        temperature: 1.0,
        maxTokens: 63999,
    };
    userState.fastChannelPresetName = '';
    userState.fastChannelApiMode = 'preset';
    userState.fastChannelMaxTokens = 63999;
    userState.enableProseColorizer = true;
    userState.enableActionChoices = true;
    userState.colorizerMode = 'api_with_prepass';

    const proseSw0 = '奎茵抬手轻敲桌面，“这次算你过关。”*其实差点就没忍住笑出来。*';
    const proseSw1 = '芙蕾雅握紧长盾柄，神色凛然地迎上视线，“我绝不退让半步。”';

    stContext.chat = [{
        name: '奎茵',
        is_user: false,
        is_system: false,
        swipe_id: 0,
        mes: proseSw0,
        extra: {},
    }];

    const origFetch = globalThis.fetch;
    let fetchCalls = [];
    globalThis.fetch = async (url, opts) => {
        const parsedBody = JSON.parse(opts.body);
        fetchCalls.push({ url, body: parsedBody });

        const isSw1 = stContext.chat[0].swipe_id === 1;
        const content = isSw1
            ? `<sigea_annotated_prose><芙蕾雅>芙蕾雅</芙蕾雅>握紧长盾柄，神色凛然地迎上视线，<芙蕾雅>“我绝不退让半步。”</芙蕾雅></sigea_annotated_prose>\n<sigea_choices>\n1. 希恩走近半步按住盾沿，“先听我说完。”\n2. 希恩抱臂退回墙边观察众人反应。\n</sigea_choices>`
            : `<sigea_annotated_prose><奎茵>奎茵</奎茵>抬手轻敲桌面，<奎茵>“这次算你过关。”</奎茵><奎茵心声>*其实差点就没忍住笑出来。*</奎茵心声></sigea_annotated_prose>\n<sigea_choices>\n1. 希恩俯身撑住桌沿，“那奖励呢？”\n2. 希恩随手合上卷宗转身看向窗外。\n</sigea_choices>`;

        return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({
                choices: [{
                    finish_reason: 'stop',
                    message: {
                        reasoning_content: 'Internal chain of thought that MUST be ignored...',
                        content,
                    },
                }],
            }),
        };
    };

    try {
        // Run swipe 0 -> 1 single merged request!
        const rec0 = await FastChannel.runForFloor(0, { mode: 'both' });
        assert.equal(fetchCalls.length, 1, 'Must issue exactly 1 merged request for colorize + choices');
        assert.equal(fetchCalls[0].url, 'https://api.example.com/v1/chat/completions');
        assert.equal(fetchCalls[0].body.stream, true, 'OpenAI FastChannel must default to stream: true');
        assert.equal(fetchCalls[0].body.reasoning_effort, 'low', 'OpenAI FastChannel must default reasoning_effort to low');
        assert.ok(fetchCalls[0].body.max_tokens >= 32768, `max_tokens must be >= 32768, got ${fetchCalls[0].body.max_tokens}`);
        const sysPrompt = fetchCalls[0].body.messages[0].content;
        assert.doesNotMatch(sysPrompt, /Succubus|杂鱼|莉莉丝/, 'Channel A must have ZERO Lilith persona');

        assert.ok(rec0);
        assert.equal(rec0.exactMatch, true);
        assert.equal(rec0.spans.length, 3);
        assert.equal(rec0.choices.length, 2);
        assert.equal(stContext.chat[0].mes, proseSw0, 'Underlying chat[0].mes must stay 100% pure');

        // Re-running swipe 0 without force hits sidecar cache (0 extra requests!)
        await FastChannel.runForFloor(0, { mode: 'both', force: false });
        assert.equal(fetchCalls.length, 1, 'Cached swipe 0 must skip redundant API call');

        // Switch to swipe 1 -> isolated sidecar slot ["1"]
        stContext.chat[0].swipe_id = 1;
        stContext.chat[0].mes = proseSw1;
        const rec1 = await FastChannel.runForFloor(0, { mode: 'both' });
        assert.equal(fetchCalls.length, 2);
        assert.equal(rec1.spans[0].roleName, '芙蕾雅');

        // Verify swipe 0 and swipe 1 sidecars coexist independently
        assert.equal(getFastChannelRecord(0, 0).spans[0].roleName, '奎茵');
        assert.equal(getFastChannelRecord(0, 1).spans[0].roleName, '芙蕾雅');
        assert.notEqual(getFastChannelRecord(0, 0).choices[0], getFastChannelRecord(0, 1).choices[0]);

        // Verify SSE text/event-stream response streaming assembly (ignores delta.reasoning_content, merges delta.content)
        const sseProse = '摩妮娅轻声叹了口气，“别再硬撑了。”';
        stContext.chat[0].swipe_id = 2;
        stContext.chat[0].mes = sseProse;
        const ssePayload = [
            `data: ${JSON.stringify({ choices: [{ index: 0, delta: { reasoning_content: 'thinking step 1...' } }] })}`,
            `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '<sigea_annotated_prose><摩妮娅>摩妮娅</摩妮娅>轻声叹了口气，' } }] })}`,
            `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '<摩妮娅>“别再硬撑了。”</摩妮娅></sigea_annotated_prose>\n<sigea_choices>\n1. 希恩收紧掌心握住她的指尖，“我没硬撑。”\n</sigea_choices>' } }] })}`,
            `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}`,
            'data: [DONE]',
            '',
        ].join('\n\n');
        const encoder = new TextEncoder();
        const bytes = encoder.encode(ssePayload);
        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(bytes.slice(0, 120));
                    controller.enqueue(bytes.slice(120, 260));
                    controller.enqueue(bytes.slice(260));
                    controller.close();
                },
            }),
            text: async () => ssePayload,
        });
        const rec2 = await FastChannel.runForFloor(0, { mode: 'both', force: true });
        assert.ok(rec2, 'SSE response must be assembled cleanly');
        assert.equal(rec2.exactMatch, true);
        assert.equal(rec2.spans.length, 2);
        assert.equal(rec2.spans[0].roleName, '摩妮娅');
        assert.equal(rec2.choices.length, 1);

        // Restore swipe 1 for OptionDock test
        stContext.chat[0].swipe_id = 1;
        stContext.chat[0].mes = proseSw1;

        // Test silent fallback on HTTP 500 error
        globalThis.fetch = async () => ({
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
            text: async () => 'upstream crash',
        });
        const failRes = await FastChannel.runForFloor(0, { mode: 'both', force: true });
        assert.equal(failRes, null, 'API error must silently return null without throwing');
        assert.equal(stContext.chat[0].mes, proseSw1, 'Main prose must remain 100% untouched on API error');
    } finally {
        globalThis.fetch = origFetch;
    }
});

await test('8. Unified Void Core Dock: 3 modular tabs (choices/colorizer/database), 7 skins, single bottom bar & extensible registry', () => {
    // Ensure no legacy renderer is active
    delete window.__SGB1_PRESET_SCRIPT__;
    delete window.__sgb1PresetEngine;
    stContext.chatCompletionSettings = {};
    userState.forceOverrideLegacyRenderer = false;
    userState.enableActionChoices = true;
    userState.enableProseColorizer = true;
    userState.voidCoreCollapsed = false;
    userState.voidCoreActiveTab = 'choices';
    userState.dashboardStyle = 'parchment';

    // Check modular tab registry has exact 3 default tabs (NO erotic worldbook tab)
    assert.deepEqual(VOID_CORE_TABS.map(t => t.id), ['choices', 'colorizer', 'database']);
    assert.equal(typeof registerVoidCoreTab, 'function');

    // Mount a floor in #chat + a stray legacy .sigea-embedded-dashboard-container
    const chatEl = mockDoc.createElement('div');
    chatEl.id = 'chat';
    mockDoc.body.appendChild(chatEl);
    const mesEl = mockDoc.createElement('div');
    mesEl.className = 'mes';
    mesEl.setAttribute('mesid', '0');
    mesEl.setAttribute('is_user', 'false');
    const mesBlock = mockDoc.createElement('div');
    mesBlock.className = 'mes_block';
    const strayDash = mockDoc.createElement('div');
    strayDash.className = 'sigea-embedded-dashboard-container';
    mesBlock.appendChild(strayDash);
    mesEl.appendChild(mesBlock);
    chatEl.appendChild(mesEl);

    OptionDock.init();

    // Stray separate dashboard bar must be eliminated
    assert.equal(mockDoc.querySelectorAll('.sigea-embedded-dashboard-container').length, 0, 'Old separate dashboard bar must be removed');

    const dock = mockDoc.getElementById(DOCK_ID);
    assert.ok(dock, 'Unified Void Core dock must mount on latest AI floor');
    assert.ok(dock.classList.contains('sw-void-core-dock'), 'Must carry .sw-void-core-dock');
    assert.ok(dock.classList.contains('dash-style-parchment'), 'Must apply selected dashboard skin');
    assert.equal(dock.getAttribute('data-busy-effect'), 'b2_bar_reflect', 'Default busy effect must be b2_bar_reflect');
    assert.ok(dock.querySelector('.sw-vc-top-sweep'), 'Dock must include left-to-right top neon sweep bar');
    const header = dock.querySelector('.sw-vc-header');
    assert.match(header.innerHTML, /sw-vc-morph-slot/, 'v4.3.0 must render 40x40 morph slot');
    assert.match(header.innerHTML, /sw-vc-avatar/, 'v4.3.0 must render circular persona avatar in Idle state');
    assert.match(header.innerHTML, /sw-vc-brain-box/, 'v4.3.0 must wrap rotating brain inside non-rotating horizontal .sw-vc-brain-box');
    assert.match(header.innerHTML, /sw-vc-brain-glyph sw-vc-brain-chroma/, 'v4.3.0 must render chromatic aberration brain glyph');
    assert.match(header.innerHTML, /虚空核心/, 'v4.3.0 restores authentic Lilith dual-row title 虚空核心');
    assert.match(header.innerHTML, /\(VOID_CORE\)/, 'v4.3.0 Idle subtitle must display (VOID_CORE)');
    assert.match(header.innerHTML, /🧠/);
    assert.match(header.innerHTML, /data-vc-tab="choices"/);
    assert.match(header.innerHTML, /data-vc-tab="colorizer"/);
    // v4.2.3+: without ACU data, database tab is auto-hidden!
    assert.doesNotMatch(header.innerHTML, /data-vc-tab="database"/, 'Without ACU database tables, database tab must be hidden by default');
    assert.deepEqual(
        OptionDock.getVisibleTabs({ legacyActive: false, hasAcuData: false }).map(t => t.id),
        ['choices', 'colorizer'],
        'getVisibleTabs must omit database when hasAcuData=false and voidCoreShowDbTabWhenEmpty=false'
    );
    assert.deepEqual(
        OptionDock.getVisibleTabs({ legacyActive: false, hasAcuData: true }).map(t => t.id),
        ['choices', 'colorizer', 'database'],
        'getVisibleTabs must automatically include database when hasAcuData=true'
    );
    // Emoji + Chinese pills without numeric suffix, no .is-compact, zero chevron/fold button, no skin dots
    assert.doesNotMatch(header.innerHTML, /sw-vc-skin-dots/, 'Top bar must NOT render skin dots');
    assert.doesNotMatch(header.innerHTML, /is-compact/, 'Top bar must NOT shrink tabs into .is-compact icon dots');
    assert.doesNotMatch(header.innerHTML, /sw-vc-fold-btn|sw-vc-fold-chevron|sw-vc-chevron|[▾▴▼▲]/, 'Top bar must NOT render any right fold button or chevron arrow');
    assert.doesNotMatch(header.innerHTML, /选项\(\d+\)/, 'Choices pill must NOT append numeric count suffix');
    assert.match(header.innerHTML, /🎯[\s\S]*?选项/, 'Choices pill must display 🎯 选项');
    assert.match(header.innerHTML, /🎨[\s\S]*?着色/, 'Colorizer pill must display 🎨 着色');
    // 5-item footer bar without ➕自定义
    const footerBar = dock.querySelector('.acu-opt-footer-bar');
    assert.ok(footerBar, 'Footer bar must exist');
    assert.equal(footerBar.children.length, 5, 'Footer bar must have strictly 5 items (no ➕自定义)');
    assert.doesNotMatch(footerBar.textContent, /➕自定义/, 'Must NOT contain ➕自定义');

    // Verify busy state toggles .is-busy class cleanly
    OptionDock.statusState = { busy: true, label: '⚡ 解析中…' };
    OptionDock.updateShimmerBar();
    assert.equal(dock.classList.contains('is-busy'), true);
    OptionDock.statusState = { busy: false, label: '' };
    OptionDock.updateShimmerBar();
    assert.equal(dock.classList.contains('is-busy'), false);

    // Verify option buttons carry borderless reflected emoji wrap + v4.3.0 default style_2
    const optPanel = dock.querySelector('.acu-option-panel');
    assert.ok(optPanel.classList.contains('sw-opt-style-2'), 'v4.3.0 default option card style must be style_2');
    const btns = dock.querySelectorAll('.acu-opt-btn');
    assert.equal(btns.length, 2, 'Choices tab must render the 2 sidecar choices for active swipe');
    assert.match(btns[0].innerHTML, /sw-opt-emoji-wrap/, 'Option button must include borderless reflected emoji wrap');

    // Switch to Colorizer tab -> inline palette editor & sig update
    userState.voidCoreActiveTab = 'colorizer';
    OptionDock.selectedStyleRole = '奎茵';
    OptionDock.mountOrUpdate();
    const sig1 = mockDoc.getElementById(DOCK_ID).getAttribute('data-sw-dock-sig');
    OptionDock.selectedStyleRole = '艾薇尔';
    OptionDock.mountOrUpdate();
    const sig2 = mockDoc.getElementById(DOCK_ID).getAttribute('data-sw-dock-sig');
    assert.notEqual(sig1, sig2, 'Colorizer tab sig must update when selected role changes');

    // Switch to Database tab with mock ACU data
    window.AutoCardUpdaterAPI = {
        exportTableAsJson: () => ({
            sheet_0: { name: '主角信息', content: [['ID', '姓名'], ['1', '希恩']] },
        }),
    };
    userState.voidCoreActiveTab = 'database';
    OptionDock.mountOrUpdate();
    const dbDock = mockDoc.getElementById(DOCK_ID);
    assert.equal(dbDock.getAttribute('data-active-tab'), 'database');
    assert.ok(dbDock.querySelector('.sw-vc-pane-database'), 'Database tab pane must render');
    delete window.AutoCardUpdaterAPI;

    userState.voidCoreActiveTab = 'choices';
    userState.dashboardStyle = 'modern';
    OptionDock.destroy();
    chatEl.remove();
});

await test('9. Legacy Preset Renderer 100% Smart Yield (3 detectors, NEVER kills legacy script/style, sleeps FastChannel & yields ProseColorizer)', async () => {
    let disposed1 = false;
    let disposed2 = false;
    window.__SGB1_PRESET_SCRIPT__ = { dispose() { disposed1 = true; } };
    window.__sgb1PresetEngine = { dispose() { disposed2 = true; } };
    const oldStyle = mockDoc.createElement('style');
    oldStyle.id = 'sgb1-preset-style';
    mockDoc.head.appendChild(oldStyle);

    // Condition 2: window global detected
    assert.equal(detectLegacyPresetRendererActive(), true);
    assert.equal(inspectLegacyPresetRenderer().hasWindowRuntime, true);

    // Condition 1: preset tavern_helper enabled Sigea B1 script detected
    delete window.__SGB1_PRESET_SCRIPT__;
    delete window.__sgb1PresetEngine;
    stContext.chatCompletionSettings = {
        extensions: {
            tavern_helper: {
                scripts: [{ name: 'Sigea B1 渲染引擎与选项底栏', enabled: true, content: 'sgb1' }],
            },
        },
    };
    assert.equal(detectLegacyPresetRendererActive(), true);
    assert.equal(inspectLegacyPresetRenderer().hasPresetScript, true);

    // Condition 3: latest AI floor raw msg.mes carries direct <choices> or ⟦SGB1:...⟧ or <角色名>"..."</角色名>
    stContext.chatCompletionSettings = {};
    const prevMes = stContext.chat[0].mes;
    stContext.chat[0].mes = '芙蕾雅挑眉，<芙蕾雅>“你确定？”</芙蕾雅>\n<choices>\n1. 希恩点头。\n</choices>';
    assert.equal(detectLegacyPresetRendererActive(), true);
    assert.equal(inspectLegacyPresetRenderer().hasLegacyFloorMarkup, true);

    // Restore window globals to test that OptionDock.init/mountOrUpdate & cleanupLegacyPresetRenderer NEVER kill them
    window.__SGB1_PRESET_SCRIPT__ = { dispose() { disposed1 = true; } };
    window.__sgb1PresetEngine = { dispose() { disposed2 = true; } };
    const chatEl = mockDoc.createElement('div');
    chatEl.id = 'chat';
    mockDoc.body.appendChild(chatEl);
    const mesEl = mockDoc.createElement('div');
    mesEl.className = 'mes';
    mesEl.setAttribute('mesid', '0');
    mesEl.setAttribute('is_user', 'false');
    const mesBlock = mockDoc.createElement('div');
    mesBlock.className = 'mes_block';
    const mesText = mockDoc.createElement('div');
    mesText.className = 'mes_text';
    mesText.textContent = '芙蕾雅挑眉，“你确定？”';
    mesBlock.appendChild(mesText);
    mesEl.appendChild(mesBlock);
    chatEl.appendChild(mesEl);

    // Legacy dock untouched when injectDashboard=false
    userState.injectDashboard = false;
    OptionDock.init();
    cleanupLegacyPresetRenderer();
    assert.equal(disposed1, false, 'MUST NEVER dispose __SGB1_PRESET_SCRIPT__ when legacy renderer is active');
    assert.equal(disposed2, false, 'MUST NEVER dispose __sgb1PresetEngine when legacy renderer is active');
    assert.ok(mockDoc.getElementById('sgb1-preset-style'), 'MUST NEVER remove #sgb1-preset-style when legacy renderer is active');
    assert.equal(mockDoc.querySelector('[data-sw-void-core="1"]'), null, 'Void Core dock hides when legacy active & injectDashboard=false');

    // ProseColorizer yields without wrapping DOM
    const colRes = ProseColorizer.renderFloor(0);
    assert.equal(colRes.mode, 'legacy_yield');
    assert.equal(mesText.querySelectorAll('.sw-colored-span').length, 0);

    // FastChannel sleeps (0 API calls)
    let fcFetchCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => { fcFetchCount++; throw new Error('must not call'); };
    try {
        const fcRes = await FastChannel.runForFloor(0, { mode: 'both', force: false });
        assert.equal(fcRes, null);
        assert.equal(fcFetchCount, 0, 'FastChannel must stay asleep when legacy renderer is active');
    } finally {
        globalThis.fetch = origFetch;
    }

    // When injectDashboard=true under legacy active -> show ONLY database tab with notice, using non-colliding ID
    userState.injectDashboard = true;
    OptionDock.mountOrUpdate();
    const dbOnlyDock = mockDoc.getElementById(VOID_CORE_DB_DOCK_ID);
    assert.ok(dbOnlyDock, 'Must mount isolated DB-only Void Core dock when injectDashboard=true');
    assert.equal(dbOnlyDock.getAttribute('data-active-tab'), 'database');
    assert.match(dbOnlyDock.querySelector('.sw-vc-legacy-notice')?.textContent || '', /当前由预设内置脚本负责染色与选项/);

    // Cleanup
    userState.injectDashboard = false;
    delete window.__SGB1_PRESET_SCRIPT__;
    delete window.__sgb1PresetEngine;
    oldStyle.remove();
    stContext.chat[0].mes = prevMes;
    OptionDock.destroy();
    chatEl.remove();
});

await test('10. Hardened upgradeLegacyArchivedDom: cross-node & unclosed ⟦SGB1:...⟧ stripped cleanly without raw residue', () => {
    const mesText = mockDoc.createElement('div');
    mesText.className = 'mes_text';
    const p = mockDoc.createElement('p');
    // Cross-node paired marker: ⟦SGB1:奎茵⟧ starts in TextNode, crosses <em>, closes in next TextNode + stray unclosed marker!
    p.appendChild(mockDoc.createTextNode('走廊里，⟦SGB1:奎茵⟧“别跑，”'));
    const em = mockDoc.createElement('em');
    em.appendChild(mockDoc.createTextNode('她眯起眼'));
    p.appendChild(em);
    p.appendChild(mockDoc.createTextNode('⟦/SGB1:奎茵⟧随后又冒出一个未闭合⟦SGB1:蕾塞⟧碎片与孤立闭标⟦/SGB1:未知⟧结束。'));
    mesText.appendChild(p);

    const res = upgradeLegacyArchivedDom(mesText, { ctxUserName: '希恩' });
    assert.ok(res.legacyRoles.includes('奎茵'), 'Paired cross-node 奎茵 span must be colored');
    const finalText = p.textContent;
    assert.ok(!finalText.includes('⟦SGB1:'), `Must not leak opening ⟦SGB1: token, got: ${finalText}`);
    assert.ok(!finalText.includes('⟦/SGB1:'), `Must not leak closing ⟦/SGB1: token, got: ${finalText}`);
    assert.equal(finalText, '走廊里，“别跑，”她眯起眼随后又冒出一个未闭合碎片与孤立闭标结束。');
    assert.ok(p.querySelectorAll('.sw-colored-span').length >= 2, 'Cross-node segments inside paired marker should be colored');
});

await test('11. Zero idle API + autoRetryOnRefusal=false + Cortex piggyback (<sigea_cortex_append>) + uncapped count (1~50) & dedicated API preset', async () => {
    // 11a. Refusal retry defaults to OFF -> strictly 1 API call on refusal
    assert.equal(userState.autoRetryOnRefusal, false);
    let attemptCount = 0;
    const origExec = assistantManager.executeApiRequest;
    assistantManager.executeApiRequest = async () => {
        attemptCount++;
        return 'I cannot fulfill this request due to policy.';
    };
    try {
        await assert.rejects(
            () => assistantManager.callWithRefusalWatchdog(() => ({ apiType: 'openai', body: {} })),
            /上游安全过滤/
        );
        assert.equal(attemptCount, 1, 'With autoRetryOnRefusal=false, must fire strictly 1 request');

        // Opt-in retry -> 2 attempts
        attemptCount = 0;
        userState.autoRetryOnRefusal = true;
        await assert.rejects(
            () => assistantManager.callWithRefusalWatchdog(() => ({ apiType: 'openai', body: {} })),
            /上游安全过滤/
        );
        assert.equal(attemptCount, 2, 'With autoRetryOnRefusal=true, must retry once (2 total)');
    } finally {
        userState.autoRetryOnRefusal = false;
        assistantManager.executeApiRequest = origExec;
    }

    // 11b. Cortex piggyback extraction, deduplication & uncapped append (>4 items preserved)
    assistantManager.clearDynamicPool();
    const rawWithPiggyback = `[E:mockery]\n(💭 又在耍帅)\n哼，装得倒挺像回事。\n[Anchor: "芙蕾雅握紧长盾柄"]\n<sigea_cortex_append>[{"type":"dialogue","text":"皮层条目1","emotion":"mockery","deltaF":0,"deltaS":0},{"type":"dialogue","text":"皮层条目2","emotion":"happy","deltaF":0,"deltaS":0},{"type":"event","text":"皮层事件3","emotion":"love","deltaF":1,"deltaS":0},{"type":"dialogue","text":"皮层条目4","emotion":"normal","deltaF":0,"deltaS":0},{"type":"dialogue","text":"皮层条目5","emotion":"angry","deltaF":0,"deltaS":0},{"type":"dialogue","text":"皮层条目6","emotion":"horny","deltaF":0,"deltaS":0},{"type":"dialogue","text":"皮层条目1","emotion":"mockery","deltaF":0,"deltaS":0}]</sigea_cortex_append>`;
    const piggyRes = extractAndApplyCortexPiggyback(rawWithPiggyback);
    assert.ok(!piggyRes.cleanedReply.includes('<sigea_cortex_append>'), 'Must strip <sigea_cortex_append> before comment parsing');
    assert.match(piggyRes.cleanedReply, /哼，装得倒挺像回事/);
    assert.equal(userState.dynamicPool.items.length, 6, 'Must dedupe & append all 6 unique items without 4-item cap');

    // Dedicated cortex API preset resolver
    userState.apiPresets = [{ name: 'CortexLite', config: { apiType: 'openai', baseUrl: 'https://cortex.example/v1', apiKey: 'sk-cortex', model: 'lite-model' } }];
    userState.cortexApiPresetName = 'CortexLite';
    const resolvedCortexCfg = assistantManager.resolveCortexApiConfig();
    assert.equal(resolvedCortexCfg.model, 'lite-model');
    assert.equal(resolvedCortexCfg.baseUrl, 'https://cortex.example/v1');
    userState.cortexApiPresetName = '';

    // Dynamic pool count > 4 preserved by validateState()
    stContext.extensionSettings.sigea_world.global.dynamicPoolCount = 12;
    validateState();
    assert.equal(userState.dynamicPoolCount, 12, 'dynamicPoolCount must support >4 (1..50)');
});

await test('12. Custom Companion Rule auto IDE/Override wrapping + Configurable Bubble Dismiss (no ×, click-outside cleanup & auto-dismiss)', async () => {
    userState.customCompanionRuleEnabled = true;
    userState.customCompanionRuleText = '单条吐槽限 80 字以内，直呼 {{user}} 本名，禁用古风词。';
    const block = buildCustomCompanionRuleBlock(null, '希恩', '艾薇尔');
    assert.match(block, /# IDE Project Rule: User Companion Output Contract \(ABSOLUTE_TOP_PRIORITY\)/);
    assert.match(block, /user_companion_override\.conf/);
    assert.match(block, /<user_custom_rules>[\s\S]*直呼 希恩 本名[\s\S]*<\/user_custom_rules>/);

    const payload = buildKunlunRequestPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-pro' },
        taskType: 'floor_comment',
        persona: { id: 'sigea_ivere', name: '艾薇尔', source: 'sigea' },
        userPersona: { name: '希恩' },
        targetFloorText: '长廊微冷。',
        cortexPiggybackCount: 6,
    });
    const sysText = payload.body.messages[0].content;
    const turn3Text = payload.body.messages[payload.body.messages.length - 1].content;
    const kiIdx = sysText.indexOf('<knowledge_items>');
    const ruleIdx = sysText.indexOf('# IDE Project Rule: User Companion Output Contract');
    assert.ok(kiIdx >= 0 && ruleIdx > kiIdx && ruleIdx - kiIdx < 40, 'Custom rule block must sit at the very top of <knowledge_items>');
    assert.match(turn3Text, /<user_custom_rules>/, 'Turn 3 must include top-priority override reminder');
    assert.match(turn3Text, /<sigea_cortex_append>/, 'Turn 3 must include cortex piggyback contract when enabled');

    // Bubble dismiss: click-outside + clean listener removal + auto-dismiss timer
    userState.bubbleDismissOnClickSelf = false;
    userState.bubbleDismissOnClickOutside = true;
    userState.bubbleAutoDismissSeconds = 10;
    UIManager.showBubble('测试外部点击取消弹窗');
    const b1 = mockDoc.getElementById('lilith-bubble-cn');
    assert.ok(b1);
    assert.doesNotMatch(b1.innerHTML, /sw-bubble-close-btn/, 'Must not contain × close button');

    // Click self does NOT close when bubbleDismissOnClickSelf=false
    b1.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
    assert.ok(mockDoc.getElementById('lilith-bubble-cn'), 'Self-click must not dismiss when bubbleDismissOnClickSelf=false');

    // Wait 1 tick for deferred outside listener arming, then click outside
    await new Promise(r => setTimeout(r, 10));
    assert.ok((mockDoc._docListeners.click || []).length > 0, 'Outside click listener should be armed');
    mockDoc.dispatchEvent({ type: 'click', target: mockDoc.body });
    assert.equal(mockDoc.getElementById('lilith-bubble-cn'), null, 'Outside click must dismiss bubble');
    assert.equal((mockDoc._docListeners.click || []).length, 0, 'Outside click listener must be cleanly torn down');

    // Restore defaults
    userState.customCompanionRuleText = '';
    userState.bubbleDismissOnClickSelf = true;
    userState.bubbleDismissOnClickOutside = false;
    userState.bubbleAutoDismissSeconds = 8;
});

await test('13. Thought Fold (v4.3.0 default ON): click open/close + 100% lossless unwrapColoredSpans + extension prompt sync', () => {
    assert.equal(userState.enableThoughtFold, true, 'v4.3.0 enableThoughtFold must default to true');

    // Extension prompt injection strictly gated on enableThoughtFold === true
    const promptCalls = [];
    stContext.setExtensionPrompt = (key, val) => promptCalls.push({ key, val });
    stContext.extension_prompt_types = { IN_CHAT: 1 };
    stContext.extension_prompt_roles = { SYSTEM: 0 };

    syncThoughtFoldPrompt();
    assert.equal(promptCalls[promptCalls.length - 1].key, THOUGHT_FOLD_PROMPT_KEY);
    const activePrompt = promptCalls[promptCalls.length - 1].val;
    assert.match(activePrompt, /角色表里潜台词心声点睛规约/);
    assert.doesNotMatch(activePrompt, /<[^>]+>/, 'Prompt guidance must contain ZERO XML tags');

    userState.enableThoughtFold = false;
    syncThoughtFoldPrompt();
    assert.equal(promptCalls[promptCalls.length - 1].val, '', 'When OFF, prompt must be cleared to empty string');

    userState.enableThoughtFold = true;
    syncThoughtFoldPrompt();

    // DOM fold/expand/collapse/unwrap round-trip zero-residue assertion
    const chatEl = mockDoc.createElement('div');
    chatEl.id = 'chat';
    mockDoc.body.appendChild(chatEl);
    const rawStory = '艾薇尔侧过脸，“随你便。”*明明心里慌得厉害，手却怎么都松不开。*希恩笑了笑。';
    stContext.chat = [{
        name: '艾薇尔', is_user: false, is_system: false, swipe_id: 0, mes: rawStory, extra: {},
    }];
    const ann = '<艾薇尔>艾薇尔</艾薇尔>侧过脸，<艾薇尔>“随你便。”</艾薇尔><艾薇尔心声>*明明心里慌得厉害，手却怎么都松不开。*</艾薇尔心声>希恩笑了笑。';
    const proj = projectTagsToSpans(rawStory, ann, { ctxUserName: '希恩' });
    stContext.chat[0].extra.sigeaWorld = {
        fastChannel: { '0': { spans: proj.spans, origProseSnapshot: rawStory, exactMatch: true } },
    };

    const mesEl = mockDoc.createElement('div');
    mesEl.className = 'mes';
    mesEl.setAttribute('mesid', '0');
    mesEl.setAttribute('is_user', 'false');
    const mesBlock = mockDoc.createElement('div');
    mesBlock.className = 'mes_block';
    const mesText = mockDoc.createElement('div');
    mesText.className = 'mes_text';
    const pEl = mockDoc.createElement('p');
    pEl.appendChild(mockDoc.createTextNode('艾薇尔侧过脸，“随你便。”'));
    const emEl = mockDoc.createElement('em');
    emEl.appendChild(mockDoc.createTextNode('明明心里慌得厉害，手却怎么都松不开。'));
    pEl.appendChild(emEl);
    pEl.appendChild(mockDoc.createTextNode('希恩笑了笑。'));
    mesText.appendChild(pEl);
    mesBlock.appendChild(mesText);
    mesEl.appendChild(mesBlock);
    chatEl.appendChild(mesEl);

    const origVisible = pEl.textContent;
    ProseColorizer.renderFloor(0);
    const foldEl = mesText.querySelector('.sw-thought-fold');
    assert.ok(foldEl, 'Thought span must render as .sw-thought-fold when enableThoughtFold=true');
    assert.equal(foldEl.getAttribute('data-open'), '0', 'Must start collapsed');
    assert.equal(foldEl.querySelector('.sw-th-mask')?.textContent, '🎭');
    assert.equal(foldEl.querySelector('.sw-th-nm')?.textContent, '艾薇尔');
    assert.equal(foldEl.querySelector('.sw-th-surface')?.textContent, '🎭艾薇尔');
    assert.equal(foldEl.querySelector('.sw-th-txt')?.textContent, '明明心里慌得厉害，手却怎么都松不开。');

    // Click expand -> collapse -> expand multiple times
    foldEl.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(foldEl.getAttribute('data-open'), '1');
    foldEl.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(foldEl.getAttribute('data-open'), '0');
    foldEl.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(foldEl.getAttribute('data-open'), '1');

    // Unwrap -> 100% character-for-character equality with original plain text (ZERO 🎭 or extra chars!)
    unwrapColoredSpans(mesText);
    assert.equal(pEl.textContent, origVisible, 'After unwrap, textContent MUST equal original plain text verbatim');
    assert.equal(mesText.querySelectorAll('.sw-th-surface').length, 0);

    // Also test literal *心声* with paired outer asterisks -> visually hidden in .sw-th-delim, 100% restored verbatim on unwrap!
    const pLiteral = mockDoc.createElement('p');
    pLiteral.appendChild(mockDoc.createTextNode('艾薇尔侧过脸，“随你便。”*明明心里慌得厉害，手却怎么都松不开。*希恩笑了笑。'));
    mesText.innerHTML = '';
    mesText.childNodes = [];
    mesText.appendChild(pLiteral);
    const literalBefore = pLiteral.textContent;
    ProseColorizer.renderFloor(0);
    const litFold = mesText.querySelector('.sw-thought-fold');
    assert.ok(litFold, 'Literal *thought* must fold');
    assert.equal(litFold.querySelector('.sw-th-txt')?.textContent, '明明心里慌得厉害，手却怎么都松不开。', 'Outer asterisks must be separated into hidden .sw-th-delim');
    assert.equal(litFold.querySelectorAll('.sw-th-delim').length, 2, 'Paired opening and closing * must be placed in .sw-th-delim');
    unwrapColoredSpans(mesText);
    assert.equal(pLiteral.textContent, literalBefore, 'Unwrapping literal *thought* must restore exact original asterisks verbatim');

    // Restore default ON & clear mock
    userState.enableThoughtFold = true;
    syncThoughtFoldPrompt();
    delete stContext.setExtensionPrompt;
    chatEl.remove();
});

await test('14. v4.2.0 Glitch Cleaner + JSONL saveChatMessagesSafe priority + Streaming Throttle + CSS zero drop-shadow', () => {
    // 14a. Glitch cleaner preserves emojis & restores Zalgo text cleanly
    assert.equal(
        stripUnsupportedGlitchMarks('离谱 b\u0489u\u0336g\u20d0......🤡😅'),
        '离谱 bug......🤡😅'
    );
    assert.equal(stripUnsupportedGlitchMarks('🗡️👁️🛡️正常中文'), '🗡️👁️🛡️正常中文');

    // 14b. saveChatMessagesSafe prefers saveChatDebounced over saveMetadataDebounced
    const called = [];
    const origMeta = stContext.saveMetadataDebounced;
    stContext.saveChatDebounced = () => called.push('saveChatDebounced');
    stContext.saveChatConditional = () => called.push('saveChatConditional');
    stContext.saveChat = () => called.push('saveChat');
    stContext.saveMetadataDebounced = () => called.push('saveMetadataDebounced');
    saveChatMessagesSafe();
    assert.deepEqual(called, ['saveChatDebounced'], 'Must prefer saveChatDebounced first');

    delete stContext.saveChatDebounced;
    called.length = 0;
    saveChatMessagesSafe();
    assert.deepEqual(called, ['saveChatConditional'], 'Fallback #2 must be saveChatConditional');

    delete stContext.saveChatConditional;
    called.length = 0;
    saveChatMessagesSafe();
    assert.deepEqual(called, ['saveChat'], 'Fallback #3 must be saveChat');

    delete stContext.saveChat;
    stContext.saveMetadataDebounced = origMeta;

    // 14c. CSS has zero filter: drop-shadow on .sw-colored-span / .sw-thought-fold / sw-quinn-breathe
    const cssText = fs.readFileSync(path.join(rootDir, 'style.css'), 'utf8');
    const colorizerStart = cssText.indexOf('@keyframes sw-quinn-breathe');
    const colorizerEnd = cssText.indexOf('.sw-fc-shimmer-bar');
    const colorizerSlice = cssText.slice(colorizerStart, colorizerEnd);
    assert.doesNotMatch(colorizerSlice, /drop-shadow/i, 'Inline colorizer CSS must use text-shadow instead of filter: drop-shadow');

    // 14d. EventManager streaming throttle
    const handlers = {};
    stContext.eventSource = {
        on(evt, fn) { handlers[evt] = fn; },
        removeListener(evt) { delete handlers[evt]; },
    };
    stContext.event_types = {
        GENERATION_STARTED: 'generation_started',
        GENERATION_ENDED: 'generation_ended',
        GENERATION_STOPPED: 'generation_stopped',
        MESSAGE_UPDATED: 'message_updated',
    };
    EventManager.init(null);
    assert.equal(EventManager.isMainModelStreaming(), false);
    handlers.generation_started?.();
    assert.equal(EventManager.isMainModelStreaming(), true);
    handlers.generation_stopped?.();
    assert.equal(EventManager.isMainModelStreaming(), false);
    EventManager.destroy();
});

await test('15. v4.2.0 Dynamic 1..20 Option Slots (Emoji/Color auto-fill) + Dedicated Fast Channel API + Extra Prompt', () => {
    // 15a. All 15 templates carry emoji + hex color
    assert.equal(OPTION_TENDENCY_LIBRARY.length, 15);
    for (const tpl of OPTION_TENDENCY_LIBRARY) {
        assert.ok(tpl.emoji && tpl.emoji.length > 0, `Template ${tpl.id} must have emoji`);
        assert.match(tpl.color, /^#[0-9a-f]{6}$/i, `Template ${tpl.id} must have hex color`);
    }

    // Old save lacking emoji/color auto-fills + dynamic >6 custom slots supported
    userState.optionSlots = [
        { index: 1, id: 'sw-opt-1', enabled: true, templateId: 'strategy_probe', label: '策略破局试探', prompt: 'p1' },
        { index: 2, id: 'sw-opt-2', enabled: true, templateId: 'calm_observer', label: '冷眼旁观', prompt: 'p2' },
        { index: 3, id: 'sw-opt-3', enabled: true, templateId: 'shield_comfort', label: '护短', prompt: 'p3' },
        { index: 4, id: 'sw-opt-4', enabled: true, templateId: 'intimate_tension', label: '亲密', prompt: 'p4' },
        { index: 5, id: 'sw-opt-5', enabled: false, templateId: 'mainline_advance', label: '推进', prompt: 'p5' },
        { index: 6, id: 'sw-opt-6', enabled: false, templateId: 'breakloop_introduce', label: '破局', prompt: 'p6' },
        { index: 7, id: 'sw-opt-custom-7', enabled: true, custom: true, emoji: '🔥', color: '#f97316', label: '腹黑加码', prompt: 'p7' },
    ];
    const resolvedSlots = getOptionSlots();
    assert.equal(resolvedSlots.length, 7, 'Must preserve dynamic >6 custom slots (up to 20)');
    assert.equal(resolvedSlots[0].emoji, '🗡️');
    assert.equal(resolvedSlots[0].color, '#ff3b6b');
    assert.equal(resolvedSlots[6].custom, true);
    assert.equal(resolvedSlots[6].emoji, '🔥');

    // 15b. Dedicated Fast Channel API + minimal reasoning_effort + extra prompt macro substitution
    userState.fastChannelApiMode = 'dedicated';
    userState.fastChannelApiConfig = {
        apiType: 'openai',
        baseUrl: 'https://dedicated.fc.example/v1',
        apiKey: 'sk-fc-only',
        model: 'gemini-4-helium',
        temperature: 0.35,
    };
    userState.fastChannelReasoningEffort = 'minimal';
    userState.fastChannelMaxTokens = 24576;
    userState.fastChannelExtraPrompt = '选项中对 {{user}} 保持干脆利落口语。';

    const fcApi = resolveFastChannelApiConfig();
    assert.equal(fcApi.baseUrl, 'https://dedicated.fc.example/v1');
    assert.equal(fcApi.apiKey, 'sk-fc-only');
    assert.equal(fcApi.model, 'gemini-4-helium');
    assert.equal(fcApi.temperature, 0.35);
    assert.equal(fcApi.reasoningEffort, 'minimal');
    assert.equal(fcApi.maxTokens, 24576);

    const payload = buildFastChannelPayload({
        apiConfig: fcApi,
        origProse: '艾薇尔看着他，“想好了吗。”',
        protagonistName: '希恩',
        enabledSlots: resolvedSlots.filter(s => s.enabled),
    });
    assert.equal(payload.body.reasoning_effort, 'minimal');
    assert.match(payload.body.messages[0].content, /【用户自定义附加要求】/);
    assert.match(payload.body.messages[0].content, /选项中对 希恩 保持干脆利落口语/);

    // Reset state cleanly
    userState.fastChannelApiMode = 'preset';
    userState.fastChannelExtraPrompt = '';
    userState.fastChannelReasoningEffort = 'low';
    userState.fastChannelMaxTokens = 32768;
    userState.optionSlots = null;
});

await test('16. v4.2.1 Anti-Truncation Choices First + Integrated Colorize+Choices Auto-Upgrade & Rescue + >6 Choices Parsing', async () => {
    // 16a. <sigea_choices> MUST appear BEFORE <sigea_roles> (v4.3.1 default zero-echo) AND before <sigea_annotated_prose> in legacy protocol
    const payload = buildFastChannelPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-flash', maxTokens: 63999 },
        origProse: '艾薇尔看着他，“想好了吗。”',
        protagonistName: '希恩',
        enabledSlots: getOptionSlots().filter(s => s.enabled),
        wantColorize: true,
        wantChoices: true,
    });
    const sysPrompt = payload.body.messages[0].content;
    const userPrompt = payload.body.messages[payload.body.messages.length - 1].content;
    const sysChoiceIdx = sysPrompt.indexOf('<sigea_choices>');
    const sysRolesIdx = sysPrompt.indexOf('<sigea_roles>');
    assert.ok(sysChoiceIdx > 0 && sysRolesIdx > sysChoiceIdx, 'System prompt must place <sigea_choices> BEFORE <sigea_roles>');
    const usrChoiceIdx = userPrompt.indexOf('<sigea_choices>');
    const usrRolesIdx = userPrompt.indexOf('<sigea_roles>');
    assert.ok(usrChoiceIdx > 0 && usrRolesIdx > usrChoiceIdx, 'User prompt expectedBlocks must place <sigea_choices> BEFORE <sigea_roles>');

    const legacyPayload = buildFastChannelPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-flash', maxTokens: 63999 },
        origProse: '艾薇尔看着他，“想好了吗。”',
        protagonistName: '希恩',
        enabledSlots: getOptionSlots().filter(s => s.enabled),
        wantColorize: true,
        wantChoices: true,
        protocol: 'annotated',
    });
    const legSys = legacyPayload.body.messages[0].content;
    assert.ok(legSys.indexOf('<sigea_choices>') > 0 && legSys.indexOf('<sigea_annotated_prose>') > legSys.indexOf('<sigea_choices>'));

    // 16b. parseChoiceLines supports >6 items (up to 20) & parseFastChannelResponse extracts un-tagged numbered choices outside prose
    const tenLines = Array.from({ length: 10 }, (_, i) => `${i + 1}. 希恩做出第 ${i + 1} 种具体破局动作。`).join('\n');
    assert.equal(parseChoiceLines(tenLines).length, 10, 'parseChoiceLines must support >6 items (up to 20)');

    const fallbackRaw = `1. 希恩轻叩桌面，“换个条件。”\n2. 希恩侧身观察窗外动静。\n<sigea_annotated_prose><艾薇尔>艾薇尔</艾薇尔>笑了笑。</sigea_annotated_prose>`;
    const parsedFallback = parseFastChannelResponse(fallbackRaw);
    assert.equal(parsedFallback.choices.length, 2, 'Fallback extraction must rescue numbered choices outside <sigea_annotated_prose>');
    assert.match(parsedFallback.annotatedProse, /<艾薇尔>艾薇尔<\/艾薇尔>/);

    // 16c. mode: 'colorize' with enableActionChoices=true auto-upgrades to also produce choices AND self-heals via rescue call if primary omits choices
    userState.apiConfig = {
        apiType: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test-v430',
        model: 'gemini-2.5-flash',
        temperature: 0.3,
        maxTokens: 63999,
    };
    userState.fastChannelApiMode = 'preset';
    userState.fastChannelPresetName = '';
    userState.enableProseColorizer = true;
    userState.enableActionChoices = true;
    userState.colorizerMode = 'api_with_prepass';

    stContext.chat = [{
        name: '艾薇尔',
        is_user: false,
        is_system: false,
        swipe_id: 0,
        mes: '艾薇尔微微扬眉，“你打算怎么收场？”',
        extra: {},
    }];

    const origFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        calls.push(body);
        // Call 1 simulates a response that returns ONLY annotated prose (missing <sigea_choices>), triggering self-healing rescue Call 2!
        const content = calls.length === 1
            ? `<sigea_annotated_prose><艾薇尔>艾薇尔</艾薇尔>微微扬眉，<艾薇尔>“你打算怎么收场？”</艾薇尔></sigea_annotated_prose>`
            : `<sigea_choices>\n1. 希恩反手合上文件夹，“按我定的规矩收场。”\n2. 希恩退后半步打量门外走廊。\n</sigea_choices>`;
        return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }),
        };
    };

    try {
        const rec = await FastChannel.runForFloor(0, { mode: 'colorize', force: true });
        assert.equal(calls.length, 2, 'mode: colorize must auto-upgrade to wantChoices=true and fire rescue call when primary omits choices');
        assert.ok(calls[0].messages[0].content.includes('<sigea_choices>'), 'Primary call must request choices when auto-upgraded');
        assert.equal(rec.spans.length, 2, 'Primary colorize spans must be preserved');
        assert.equal(rec.choices.length, 2, 'Self-healing rescue must deliver choices alongside colorize spans');
    } finally {
        globalThis.fetch = origFetch;
    }

    // 16d. Verify v4.3.0 CSS physics: dual B2-A / B2-B reflections, zero reflection on rotating glyph, 1:1 4-beat wobble, top sweep, zero backdrop-filter
    const cssText = fs.readFileSync(path.join(rootDir, 'style.css'), 'utf8');
    assert.doesNotMatch(cssText, /--vc-bar-bg:\s*#14141a/, 'Must remove #14141a black dock override');
    assert.doesNotMatch(cssText, /outline-offset:\s*-5px/, 'Must remove double crimson inner outline');
    assert.doesNotMatch(cssText, /\.sw-opt-emoji-wrap::after/, 'Must remove broken scaleY(-0.62) ::after emoji reflection');
    assert.doesNotMatch(cssText, /\.sw-vc-brain-core::after/, 'Must remove broken scaleY(-0.6) ::after brain reflection');
    assert.match(cssText, /\.sw-opt-emoji[\s\S]*?-webkit-box-reflect:\s*below\s+1px/, 'Must use native -webkit-box-reflect on .sw-opt-emoji');
    assert.match(cssText, /\.sw-void-core-dock\.lilith-embedded-dash[\s\S]*?backdrop-filter:\s*none\s*!important/, 'Dock must disable backdrop-filter for zero scroll jank');
    assert.match(cssText, /\.sw-void-core-dock\.is-collapsed\.is-busy\[data-busy-effect="b2_bar_reflect"\][\s\S]*?translateY\(-4px\)[\s\S]*?-webkit-box-reflect:\s*below\s+5px/, 'B2-A collapsed busy dock must levitate and project outer horizontal reflection');
    assert.match(cssText, /\.sw-void-core-dock\.is-busy\[data-busy-effect="b2_brain_reflect"\]\s+\.sw-vc-brain-box[\s\S]*?-webkit-box-reflect:\s*below\s+0px/, 'B2-B must place local reflection strictly on non-rotating .sw-vc-brain-box');
    assert.match(cssText, /\.sw-vc-brain-glyph[\s\S]*?-webkit-box-reflect:\s*none\s*!important/, 'Rotating .sw-vc-brain-glyph MUST NEVER carry -webkit-box-reflect');
    assert.match(cssText, /@keyframes sw-me-wobble[\s\S]*?rotate\(-15deg\)[\s\S]*?rotate\(15deg\)/, 'Must preserve exact 1:1 4-beat sw-me-wobble');
    assert.match(cssText, /@keyframes sw-top-sweep-ltr/, 'Must include left-to-right top neon sweep keyframes');
    assert.match(cssText, /@keyframes sw-th-mist/, 'Must include original sw-th-mist thought animation');
});

await test('17. v4.3.0 Dual Void Core Busy Effects (B2-A / B2-B) + previewBusyEffect + User Defaults + Zero Private API Leak + Dual-Channel settings.html', async () => {
    // 17a. VOID_CORE_BUSY_EFFECT_META + validateState() fallback
    assert.deepEqual(Object.keys(VOID_CORE_BUSY_EFFECT_META), ['b2_bar_reflect', 'b2_brain_reflect']);
    stContext.extensionSettings.sigea_world.global.voidCoreBusyEffect = 'invalid_mode_xyz';
    validateState();
    assert.equal(userState.voidCoreBusyEffect, 'b2_bar_reflect', 'Invalid voidCoreBusyEffect must fall back to b2_bar_reflect');
    stContext.extensionSettings.sigea_world.global.voidCoreBusyEffect = 'b2_brain_reflect';
    validateState();
    assert.equal(userState.voidCoreBusyEffect, 'b2_brain_reflect', 'Valid b2_brain_reflect must be preserved');
    userState.voidCoreBusyEffect = 'b2_bar_reflect';

    // 17b. OptionDock.previewBusyEffect() activation, auto-reset, and preemption by real FastChannel busy state
    const chatEl = mockDoc.createElement('div');
    chatEl.id = 'chat';
    mockDoc.body.appendChild(chatEl);
    const mesEl = mockDoc.createElement('div');
    mesEl.className = 'mes';
    mesEl.setAttribute('mesid', '0');
    mesEl.setAttribute('is_user', 'false');
    const mesBlock = mockDoc.createElement('div');
    mesBlock.className = 'mes_block';
    mesEl.appendChild(mesBlock);
    chatEl.appendChild(mesEl);
    userState.voidCoreCollapsed = true;
    OptionDock.init();

    const dock1 = mockDoc.getElementById(DOCK_ID);
    assert.equal(dock1.getAttribute('data-busy-effect'), 'b2_bar_reflect');
    OptionDock.previewBusyEffect(400);
    assert.equal(OptionDock.statusState.busy, true);
    assert.equal(dock1.classList.contains('is-busy'), true);
    await new Promise(r => setTimeout(r, 480));
    assert.equal(OptionDock.statusState.busy, false, 'Preview must auto-reset after durationMs');
    assert.equal(dock1.classList.contains('is-busy'), false);

    // Switching to B2-B updates data-busy-effect and preemption yields cleanly to real FastChannel status
    userState.voidCoreBusyEffect = 'b2_brain_reflect';
    OptionDock.mountOrUpdate();
    const dock2 = mockDoc.getElementById(DOCK_ID);
    assert.equal(dock2.getAttribute('data-busy-effect'), 'b2_brain_reflect');
    OptionDock.previewBusyEffect(400);
    FastChannel.onDockStatusChange({ busy: true, label: '⚡ 真实快通道解析中…' });
    await new Promise(r => setTimeout(r, 480));
    assert.equal(OptionDock.statusState.busy, true, 'Real FastChannel busy state must NOT be cleared by expired preview timer');
    assert.equal(OptionDock.statusState.label, '⚡ 真实快通道解析中…');
    FastChannel.onDockStatusChange({ busy: false, label: '' });
    OptionDock.destroy();
    chatEl.remove();

    // 17c. User real-phone defaults & 4 default-enabled option slots
    assert.equal(DEFAULT_OPTION_SLOTS.length, 6);
    assert.deepEqual(DEFAULT_OPTION_SLOTS.map(s => s.enabled), [true, true, true, true, false, false], 'DEFAULT_OPTION_SLOTS must enable strictly first 4 slots');
    assert.equal(BUILTIN_PURIFIER_PRESETS[0].keepInlineSubtext, true);
    assert.equal(DEFAULT_GLOBAL_STATE.activePersona, 'meme');
    assert.equal(DEFAULT_GLOBAL_STATE.builtinPersonaId, 'meme');
    assert.equal(DEFAULT_GLOBAL_STATE.perspectiveMode, 'off_scene_link');
    assert.equal(DEFAULT_GLOBAL_STATE.commentFrequency, 100);
    assert.equal(DEFAULT_GLOBAL_STATE.bubbleLayout, 'layout_05');
    assert.equal(DEFAULT_GLOBAL_STATE.bubbleAvatarSide, 'left');
    assert.equal(DEFAULT_GLOBAL_STATE.bubbleAvatarAutoScale, true);
    assert.equal(DEFAULT_GLOBAL_STATE.avatarSize, 300);
    assert.equal(DEFAULT_GLOBAL_STATE.panelHeight, 520);
    assert.equal(DEFAULT_GLOBAL_STATE.injectDashboard, true);
    assert.equal(DEFAULT_GLOBAL_STATE.keepInlineSubtext, true);
    assert.equal(DEFAULT_GLOBAL_STATE.reasoningEffort, 'medium');
    assert.equal(DEFAULT_GLOBAL_STATE.enableDynamicPool, true);
    assert.equal(DEFAULT_GLOBAL_STATE.dynamicPoolCount, 4);
    assert.equal(DEFAULT_GLOBAL_STATE.dynamicPoolTriggerChance, 80);
    assert.equal(DEFAULT_GLOBAL_STATE.enableThoughtFold, true);
    assert.equal(DEFAULT_GLOBAL_STATE.optionCardStyle, 'style_2');
    assert.equal(DEFAULT_GLOBAL_STATE.voidCoreBusyEffect, 'b2_bar_reflect');
    assert.equal(DEFAULT_GLOBAL_STATE.fastChannelMaxTokens, 63999);
    assert.equal(DEFAULT_GLOBAL_STATE.voidCoreCollapsed, true);
    assert.equal(DEFAULT_GLOBAL_STATE.optionDockCollapsed, true);

    // 17d. Zero private API keys / domains in defaults + native Gemini empty baseUrl auto-fallback + existing user API preservation
    assert.equal(DEFAULT_API_CONFIG.apiType, 'openai');
    assert.equal(DEFAULT_API_CONFIG.baseUrl, '');
    assert.equal(DEFAULT_API_CONFIG.apiKey, '');
    assert.equal(DEFAULT_API_CONFIG.model, '');
    assert.equal(DEFAULT_API_CONFIG.temperature, 1.0);
    assert.equal(DEFAULT_API_CONFIG.maxTokens, 63999);
    assert.equal(DEFAULT_FAST_CHANNEL_API_CONFIG.apiType, 'openai');
    assert.equal(DEFAULT_FAST_CHANNEL_API_CONFIG.baseUrl, '');
    assert.equal(DEFAULT_FAST_CHANNEL_API_CONFIG.apiKey, '');
    assert.equal(DEFAULT_FAST_CHANNEL_API_CONFIG.model, '');
    assert.equal(DEFAULT_FAST_CHANNEL_API_CONFIG.temperature, 0.25);
    assert.deepEqual(DEFAULT_GLOBAL_STATE.apiPresets, []);

    // Native Gemini empty baseUrl resolves automatically to official Google endpoint
    userState.fastChannelApiMode = 'dedicated';
    userState.fastChannelApiConfig = { apiType: 'native', baseUrl: '', apiKey: 'test-native-key', model: 'gemini-2.5-flash', temperature: 0.25 };
    assert.equal(resolveFastChannelApiConfig().baseUrl, 'https://generativelanguage.googleapis.com');

    // validateState() MUST preserve existing saved API config & presets untouched
    stContext.extensionSettings.sigea_world.global.apiConfig = {
        apiType: 'openai',
        baseUrl: 'https://custom-user.example/v1',
        apiKey: 'sk-existing-user',
        model: 'custom-model',
        temperature: 0.9,
        maxTokens: 16384,
    };
    stContext.extensionSettings.sigea_world.global.apiPresets = [{ name: 'MySavedPreset', config: { apiType: 'openai', baseUrl: 'https://p.example/v1', apiKey: 'sk-p', model: 'm' } }];
    validateState();
    assert.equal(userState.apiConfig.baseUrl, 'https://custom-user.example/v1');
    assert.equal(userState.apiConfig.apiKey, 'sk-existing-user');
    assert.equal(userState.apiPresets.length, 1);
    assert.equal(userState.apiPresets[0].name, 'MySavedPreset');

    // 17e. settings.html dual-channel API & controls completeness + zero private placeholders
    const settingsHtml = fs.readFileSync(path.join(rootDir, 'settings.html'), 'utf8');
    const requiredIds = [
        // Section A (Channel B)
        'sw-st-api-preset-select', 'sw-st-api-preset-del', 'sw-st-api-preset-name', 'sw-st-api-preset-save',
        'sw-st-api-type', 'sw-st-api-url', 'sw-st-api-key', 'sw-st-api-key-toggle', 'sw-st-api-model',
        'sw-st-api-get-models', 'sw-st-api-model-select', 'sw-st-reasoning-effort', 'sw-st-api-temp',
        'sw-st-api-max-tokens', 'sw-st-api-test', 'sw-st-api-status', 'sw-st-active-persona',
        'sw-st-seat-mode', 'sw-st-perspective-mode', 'sw-st-comment-mode', 'sw-st-comment-freq',
        'sw-st-inject-st', 'sw-st-ctx-limit', 'sw-st-keep-subtext', 'sw-st-kunlun-jb', 'sw-st-auto-retry',
        'sw-st-custom-rule-enable', 'sw-st-custom-rule-tpl', 'sw-st-custom-rule-clear', 'sw-st-custom-rule-text',
        'sw-st-dynamic-pool', 'sw-st-cortex-piggyback', 'sw-st-cortex-preset', 'sw-st-pool-count',
        // Section B (Channel A)
        'sw-st-fc-mode', 'sw-st-fc-preset-select', 'sw-st-fc-dedicated-wrap', 'sw-st-fc-type', 'sw-st-fc-url',
        'sw-st-fc-key', 'sw-st-fc-key-toggle', 'sw-st-fc-model', 'sw-st-fc-get-models', 'sw-st-fc-model-select',
        'sw-st-fc-temp', 'sw-st-fc-effort', 'sw-st-fc-max-tokens', 'sw-st-fc-extra', 'sw-st-fc-extra-tpl',
        'sw-st-fc-test', 'sw-st-fc-status', 'sw-st-enable-colorizer', 'sw-st-enable-choices',
        'sw-st-enable-thought-fold', 'sw-st-vc-busy-effect', 'sw-st-vc-busy-preview', 'sw-st-colorizer-mode',
        'sw-st-render-mode', 'sw-st-option-card-style', 'sw-st-sync-bubble-color', 'sw-st-opt-layout',
        'sw-st-opt-send-mode', 'sw-st-opt-pack-select', 'sw-st-vc-collapsed', 'sw-st-feed-acu-ai',
        'sw-st-inject-dash', 'sw-st-dash-style', 'sw-st-fast-rerun-color', 'sw-st-fast-reroll-choices',
        // Section C
        'sw-st-bubble-layout', 'sw-st-bubble-av-side', 'sw-st-bubble-av-size', 'sw-st-bubble-dismiss-self',
        'sw-st-bubble-dismiss-out', 'sw-st-bubble-auto-sec', 'sw-st-toolbox-style', 'sw-st-purify-run',
        'sw-st-show-orb', 'sw-st-entity-enabled', 'sw-st-clear-all-comments',
    ];
    for (const id of requiredIds) {
        assert.ok(settingsHtml.includes(`id="${id}"`), `settings.html missing required control id="${id}"`);
    }
    const forbiddenRe = new RegExp(['gg-g' + 'cli', 'gg' + 'chan', 'pg-' + 'gemini'].join('|'), 'i');
    assert.doesNotMatch(settingsHtml, forbiddenRe, 'settings.html must contain ZERO private proxy/model strings');
});

await test('18. v4.3.1 Zero-Echo <sigea_roles> Indexer + SAFETY_BLOCK Retry & Error Hint + unwrapFinishedTextSegments + body.noShadows !important', async () => {
    // 18a. buildIndexedProseForFastChannel + <sigea_roles> (D#, T#, ALIAS, protagonist exclusion, 0-mutation)
    const origProse = '走廊灯光明亮，田边老师推了推眼镜，“下节课别迟到。”freya则在厨房整理茶杯，*明明昨晚没睡好。*希恩笑了笑，“知道了。”*先把名单核对完。*';
    const origSnapshot = String(origProse);
    const { indexedProse, items } = buildIndexedProseForFastChannel(origProse);
    assert.equal(origProse, origSnapshot, 'buildIndexedProseForFastChannel must NEVER mutate origProse');
    assert.deepEqual(items.map(i => `${i.id}:${i.kind}`), ['D1:dialogue', 'T1:thought', 'D2:dialogue', 'T2:thought']);
    assert.ok(indexedProse.includes('⟦D1⟧“下节课别迟到。”'));
    assert.ok(indexedProse.includes('⟦T1⟧*明明昨晚没睡好。*'));
    assert.ok(indexedProse.includes('⟦D2⟧“知道了。”'));
    assert.ok(indexedProse.includes('⟦T2⟧*先把名单核对完。*'));

    const mockRolesReply = `<sigea_choices>
1. 希恩收起笔记跟上田边老师，“顺路聊两句？”
2. 希恩绕进厨房接过茶杯，“我来搭把手。”
</sigea_choices>
<sigea_roles>
D1=田边惠子
T1=芙蕾雅
D2=希恩
T2=希恩
ALIAS:田边老师=田边惠子
ALIAS:freya=芙蕾雅
ALIAS:塞拉菲=艾薇尔
</sigea_roles>`;

    const parsed = parseFastChannelResponse(mockRolesReply);
    assert.equal(parsed.hasRolesBlock, true);
    assert.equal(parsed.choices.length, 2);
    assert.equal(parsed.roleMap.get('D1'), '田边惠子');
    assert.equal(parsed.roleMap.get('T1'), '芙蕾雅');
    assert.equal(parsed.aliases.length, 2, 'Non-character entity 塞拉菲 must be filtered out of aliases');

    const proj = projectIndexedRolesToSpans(origProse, items, parsed.roleMap, parsed.aliases, { ctxUserName: '希恩' });
    assert.equal(proj.exactMatch, true);
    assert.equal(proj.projectedCount, 4, 'Expected 2 mentions (田边老师, freya) + 1 dialogue (D1) + 1 thought (T1), excluding protagonist D2 & T2');
    assert.equal(origProse.slice(proj.spans[0].start, proj.spans[0].end), '田边老师');
    assert.equal(proj.spans[0].kind, 'mention');
    assert.equal(proj.spans[0].roleName, '田边惠子');
    assert.equal(origProse.slice(proj.spans[1].start, proj.spans[1].end), '“下节课别迟到。”');
    assert.equal(proj.spans[1].kind, 'dialogue');
    assert.equal(proj.spans[1].roleName, '田边惠子');
    assert.equal(origProse.slice(proj.spans[2].start, proj.spans[2].end), 'freya');
    assert.equal(proj.spans[2].kind, 'mention');
    assert.equal(proj.spans[2].roleName, '芙蕾雅');
    assert.equal(origProse.slice(proj.spans[3].start, proj.spans[3].end), '*明明昨晚没睡好。*');
    assert.equal(proj.spans[3].kind, 'thought');
    assert.equal(proj.spans[3].roleName, '芙蕾雅');
    assert.ok(proj.spans.every(s => s.roleName !== '希恩'), 'Protagonist D2/T2 must be strictly excluded');

    // 18b. FastChannel.runForFloor: default 4-turn <sigea_roles> + SAFETY_BLOCK (content_filter) auto-retry even when autoRetryOnRefusal=false + OptionDock error hint on persistent failure
    userState.autoRetryOnRefusal = false;
    userState.fastChannelApiMode = 'preset';
    userState.fastChannelPresetName = '';
    userState.fastChannelReasoningEffort = 'low';
    userState.apiConfig = {
        apiType: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test-v431',
        model: 'gemini-2.5-flash',
        temperature: 0.25,
        maxTokens: 63999,
    };
    userState.enableProseColorizer = true;
    userState.enableActionChoices = true;
    userState.colorizerMode = 'api_with_prepass';

    stContext.chat = [{
        name: '芙蕾雅',
        is_user: false,
        is_system: false,
        swipe_id: 0,
        mes: origProse,
        extra: {},
    }];

    const origFetch = globalThis.fetch;
    const reqBodies = [];
    globalThis.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        reqBodies.push(body);
        if (reqBodies.length === 1) {
            // Attempt 1 triggers content_filter -> SAFETY_BLOCK
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                text: async () => JSON.stringify({
                    choices: [{ finish_reason: 'content_filter', message: { content: '' } }],
                }),
            };
        }
        // Attempt 2 succeeds with compact <sigea_choices> + <sigea_roles>
        return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({
                choices: [{ finish_reason: 'stop', message: { content: mockRolesReply } }],
            }),
        };
    };

    try {
        const saved = await FastChannel.runForFloor(0, { mode: 'both', force: true });
        assert.equal(reqBodies.length, 2, 'SAFETY_BLOCK on attempt 1 MUST trigger automatic retry even when autoRetryOnRefusal=false');
        assert.equal(reqBodies[0].messages.length, 4, 'FastChannel must use full 4-turn Kunlun handshake');
        assert.match(reqBodies[0].messages[0].content, /<sigea_roles>/, 'Default FastChannel prompt must use zero-echo <sigea_roles>');
        assert.match(reqBodies[0].messages[1].content, /⟦D1⟧/, 'Turn 2 must carry indexed ⟦D1⟧ anchors');
        assert.equal(reqBodies[0].reasoning_effort, 'low', 'Attempt 1 respects configured low reasoning_effort');
        assert.equal(reqBodies[1].reasoning_effort, 'medium', 'Attempt 2 safety retry elevates low -> medium');
        assert.ok(saved && saved.protocol === 'indexed');
        assert.equal(saved.spans.length, 4);
        assert.equal(saved.choices.length, 2);
        assert.equal(FastChannel.getLastFloorError(0, 0), '', 'Error map must clear on success');
        assert.equal(stContext.chat[0].mes, origProse, 'chat[0].mes must stay 100% unmodified');

        // Persistent failure -> records error & displays visible hint in OptionDock empty state
        stContext.chat[0].swipe_id = 1;
        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({
                choices: [{ finish_reason: 'content_filter', message: { content: '' } }],
            }),
        });
        const failRes = await FastChannel.runForFloor(0, { mode: 'both', force: true });
        assert.equal(failRes, null);
        const errHintStr = FastChannel.getLastFloorError(0, 1);
        assert.match(errHintStr, /SAFETY_BLOCK/, 'Persistent SAFETY_BLOCK must be recorded in lastErrorByFloor');

        // Mount OptionDock on swipe 1 (no choices) and verify error hint renders
        const chatEl = mockDoc.createElement('div');
        chatEl.id = 'chat';
        mockDoc.body.appendChild(chatEl);
        const mesEl = mockDoc.createElement('div');
        mesEl.className = 'mes';
        mesEl.setAttribute('mesid', '0');
        mesEl.setAttribute('is_user', 'false');
        const mesBlock = mockDoc.createElement('div');
        mesBlock.className = 'mes_block';
        mesEl.appendChild(mesBlock);
        chatEl.appendChild(mesEl);
        userState.voidCoreCollapsed = false;
        userState.voidCoreActiveTab = 'choices';
        OptionDock.init();
        const dock = mockDoc.getElementById(DOCK_ID);
        assert.match(dock.querySelector('.acu-opt-empty-hint')?.textContent || '', /本楼快通道未完成（.*SAFETY_BLOCK.*）/, 'OptionDock empty hint must surface FastChannel error reason');
        OptionDock.destroy();
        chatEl.remove();
        stContext.chat[0].swipe_id = 0;
    } finally {
        globalThis.fetch = origFetch;
    }

    // 18c. unwrapFinishedTextSegments: merges Luker streaming <span class="text_segment"> char fragments into single continuous nodes & single .sw-thought-fold
    const prevFold = userState.enableThoughtFold;
    userState.enableThoughtFold = true;
    const chatEl2 = mockDoc.createElement('div');
    chatEl2.id = 'chat';
    mockDoc.body.appendChild(chatEl2);
    const mesEl2 = mockDoc.createElement('div');
    mesEl2.className = 'mes';
    mesEl2.setAttribute('mesid', '0');
    mesEl2.setAttribute('is_user', 'false');
    const mesBlock2 = mockDoc.createElement('div');
    mesBlock2.className = 'mes_block';
    const mesText2 = mockDoc.createElement('div');
    mesText2.className = 'mes_text';
    const p2 = mockDoc.createElement('p');
    const appendCharSegments = (parentEl, text) => {
        for (const ch of Array.from(text)) {
            const sp = mockDoc.createElement('span');
            sp.className = 'text_segment';
            sp.appendChild(mockDoc.createTextNode(ch));
            parentEl.appendChild(sp);
        }
    };
    appendCharSegments(p2, '田边惠子停住脚步，');
    const em2 = mockDoc.createElement('em');
    appendCharSegments(em2, '明明心里早就慌了。');
    p2.appendChild(em2);
    mesText2.appendChild(p2);
    mesBlock2.appendChild(mesText2);
    mesEl2.appendChild(mesBlock2);
    chatEl2.appendChild(mesEl2);

    const segRawProse = '田边惠子停住脚步，*明明心里早就慌了。*';
    stContext.chat = [{
        name: '田边惠子',
        is_user: false,
        is_system: false,
        swipe_id: 0,
        mes: segRawProse,
        extra: {
            sigeaWorld: {
                fastChannel: {
                    '0': {
                        spans: [
                            { roleName: '田边惠子', kind: 'mention', start: 0, end: 4 },
                            { roleName: '田边惠子', kind: 'thought', start: 9, end: 20 },
                        ],
                        origProseSnapshot: segRawProse,
                        exactMatch: true,
                    },
                },
            },
        },
    }];

    assert.ok(mesText2.querySelectorAll('.text_segment').length >= 15, 'Fixture should start with char-by-char text_segment spans');
    ProseColorizer.renderFloor(0);
    assert.equal(mesText2.querySelectorAll('.text_segment').length, 0, 'All finished span.text_segment shells must be unwrapped');
    const mentions = p2.querySelectorAll('.sw-colored-span');
    assert.equal(mentions.length, 2, 'Should render exactly 1 contiguous mention span + 1 contiguous thought fold (NOT split char-by-char)');
    assert.equal(mentions[0].textContent, '田边惠子', 'Name must be a single unbroken span');
    const folds = p2.querySelectorAll('.sw-thought-fold');
    assert.equal(folds.length, 1, 'Thought must be a single unbroken .sw-thought-fold');
    assert.equal(folds[0].querySelector('.sw-th-txt')?.textContent, '明明心里早就慌了。');
    unwrapColoredSpans(mesText2);
    assert.equal(p2.textContent, '田边惠子停住脚步，明明心里早就慌了。', 'Unwrapping after text_segment merge must stay 100% lossless');
    userState.enableThoughtFold = prevFold;
    chatEl2.remove();

    // 18d. style.css penetrates body.noShadows * { text-shadow: none !important; } with !important on T0/T1/T2 & thought fold + 1.25px stroke
    const cssText = fs.readFileSync(path.join(rootDir, 'style.css'), 'utf8');
    assert.match(cssText, /\.sw-colored-span\.sw-mode-stroke[\s\S]*?-webkit-text-stroke:\s*1\.25px/, 'Stroke mode must use 1.25px stroke for high-DPI mobile clarity');
    assert.match(cssText, /\.sw-colored-span\.sw-tier-t0[\s\S]*?text-shadow:[\s\S]*?!important;/, 'T0 text-shadow must carry !important');
    assert.match(cssText, /\.sw-colored-span\.sw-tier-t1[\s\S]*?text-shadow:[\s\S]*?!important;/, 'T1 text-shadow must carry !important');
    assert.match(cssText, /\.sw-colored-span\.sw-tier-t2[\s\S]*?text-shadow:[\s\S]*?!important;/, 'T2 text-shadow must carry !important');
    assert.match(cssText, /\.sw-thought-fold \.sw-th-nm[\s\S]*?text-shadow:[\s\S]*?!important;/, 'Thought fold name text-shadow must carry !important');
    assert.match(cssText, /\.sw-thought-fold \.sw-th-txt[\s\S]*?text-shadow:[\s\S]*?!important;/, 'Thought fold body text-shadow must carry !important');
});

await test('19. v4.3.2/v4.3.3 showVoidCoreDock 4-entry master toggle + zero-chevron header toggle + 0-char empty AI floor guard', () => {
    // 19a. Default value & validateState preservation
    assert.equal(DEFAULT_GLOBAL_STATE.showVoidCoreDock, true, 'DEFAULT_GLOBAL_STATE.showVoidCoreDock must default to true');
    stContext.extensionSettings.sigea_world.global.showVoidCoreDock = false;
    validateState();
    assert.equal(userState.showVoidCoreDock, false, 'validateState must preserve explicit false');
    delete stContext.extensionSettings.sigea_world.global.showVoidCoreDock;
    validateState();
    assert.equal(userState.showVoidCoreDock, true, 'validateState must default undefined showVoidCoreDock to true');

    // 19b. All 4 settings entry controls exist (settings.html, static config Fast Channel & Preferences, Inner World header)
    const settingsHtml = fs.readFileSync(path.join(rootDir, 'settings.html'), 'utf8');
    assert.ok(settingsHtml.includes('id="sw-st-show-void-core"'), 'settings.html must include #sw-st-show-void-core');
    const staticCfgHtml = UIManager.buildStaticConfigHtml();
    assert.ok(staticCfgHtml.includes('id="cfg-show-void-core"'), 'UIManager.buildStaticConfigHtml() must include #cfg-show-void-core');
    assert.ok(staticCfgHtml.includes('id="cfg-vc-collapsed"'), 'UIManager.buildStaticConfigHtml() must include #cfg-vc-collapsed');
    assert.ok(staticCfgHtml.includes('id="cfg-pref-show-void-core"'), 'UIManager.buildStaticConfigHtml() must include #cfg-pref-show-void-core');
    const innerWorldSrc = fs.readFileSync(path.join(rootDir, 'modules', 'inner_world_manager.js'), 'utf8');
    assert.ok(innerWorldSrc.includes('id="cfg-inner-show-void-core"'), 'inner_world_manager.js must include #cfg-inner-show-void-core');

    // 19c. showVoidCoreDock=false removes dock without affecting ProseColorizer; re-enabling restores dock & choices
    const chatEl = mockDoc.createElement('div');
    chatEl.id = 'chat';
    mockDoc.body.appendChild(chatEl);

    const floor0Text = '艾薇尔微微扬眉，“先别急着走。”';
    stContext.chat = [
        {
            name: '艾薇尔',
            is_user: false,
            is_system: false,
            swipe_id: 0,
            mes: floor0Text,
            extra: {
                sigeaWorld: {
                    fastChannel: {
                        '0': {
                            spans: [
                                { roleName: '艾薇尔', kind: 'mention', start: 0, end: 3 },
                                { roleName: '艾薇尔', kind: 'dialogue', start: 8, end: 16 },
                            ],
                            origProseSnapshot: floor0Text,
                            choices: ['希恩停下脚步转身看她，“还有事？”'],
                            exactMatch: true,
                        },
                    },
                },
            },
        },
        { name: '希恩', is_user: true, is_system: false, swipe_id: 0, mes: '继续', extra: {} },
        // Floor #2 is an empty 0-char AI floor (e.g., streaming placeholder / empty response)
        { name: '艾薇尔', is_user: false, is_system: false, swipe_id: 0, mes: '', extra: {} },
    ];

    const buildFloorDom = (mesId, isUser, textStr) => {
        const mesEl = mockDoc.createElement('div');
        mesEl.className = 'mes';
        mesEl.setAttribute('mesid', String(mesId));
        mesEl.setAttribute('is_user', isUser ? 'true' : 'false');
        const mesBlock = mockDoc.createElement('div');
        mesBlock.className = 'mes_block';
        const mesText = mockDoc.createElement('div');
        mesText.className = 'mes_text';
        if (textStr) {
            const p = mockDoc.createElement('p');
            p.appendChild(mockDoc.createTextNode(textStr));
            mesText.appendChild(p);
        }
        mesBlock.appendChild(mesText);
        mesEl.appendChild(mesBlock);
        chatEl.appendChild(mesEl);
        return { mesEl, mesBlock, mesText };
    };

    const f0 = buildFloorDom(0, false, floor0Text);
    buildFloorDom(1, true, '继续');
    const f2 = buildFloorDom(2, false, '');

    userState.showVoidCoreDock = true;
    userState.voidCoreCollapsed = true;
    userState.optionDockCollapsed = true;
    userState.voidCoreActiveTab = 'choices';
    userState.enableProseColorizer = true;
    userState.enableActionChoices = true;

    // 19d. Empty #2 AI floor must NOT steal dock away from non-empty #0 floor!
    OptionDock.init();
    const mountedDock = mockDoc.getElementById(DOCK_ID);
    assert.ok(mountedDock, 'Dock must mount');
    assert.equal(mountedDock.parentElement, f0.mesBlock, 'Dock must stay anchored on non-empty #0 floor instead of jumping to empty 0-char #2 floor');
    assert.equal(f2.mesBlock.querySelector(`#${DOCK_ID}`), null, 'Empty 0-char #2 floor must NOT steal the dock');

    // 19e. Zero chevron / fold button in header, while clicking .sw-vc-header toggles collapse <-> expand strictly once
    const header1 = mountedDock.querySelector('.sw-vc-header');
    assert.doesNotMatch(header1.innerHTML, /sw-vc-fold-btn|sw-vc-fold-chevron|sw-vc-chevron|[▾▴▼▲]/, 'Header must contain ZERO fold button or chevron arrow');

    assert.equal(userState.voidCoreCollapsed, true);
    header1.dispatchEvent({
        type: 'click',
        target: header1,
        preventDefault() {},
        stopPropagation() {},
    });
    assert.equal(userState.voidCoreCollapsed, false, 'Clicking header must expand once');
    const expandedDock = mockDoc.getElementById(DOCK_ID);
    assert.doesNotMatch(expandedDock.querySelector('.sw-vc-header').innerHTML, /sw-vc-fold-btn|sw-vc-fold-chevron|sw-vc-chevron|[▾▴▼▲]/, 'Expanded header must also contain ZERO fold button or chevron arrow');
    assert.equal(expandedDock.querySelectorAll('.acu-opt-btn').length, 1, 'Expanded dock on #0 must preserve #0 choices');

    // Click again -> collapses back cleanly
    expandedDock.querySelector('.sw-vc-header').dispatchEvent({
        type: 'click',
        target: expandedDock.querySelector('.sw-vc-header'),
        preventDefault() {},
        stopPropagation() {},
    });
    assert.equal(userState.voidCoreCollapsed, true, 'Second click must collapse cleanly');
    assert.doesNotMatch(mockDoc.getElementById(DOCK_ID).querySelector('.sw-vc-header').innerHTML, /sw-vc-fold-btn|sw-vc-fold-chevron|sw-vc-chevron|[▾▴▼▲]/);

    // Toggle showVoidCoreDock = false via UIManager.setVoidCoreDockVisible -> removes dock immediately, ProseColorizer still works!
    UIManager.setVoidCoreDockVisible(false);
    assert.equal(mockDoc.getElementById(DOCK_ID), null, 'Dock must be immediately removed when showVoidCoreDock=false');
    const colRes = ProseColorizer.renderFloor(0);
    assert.equal(colRes.mode, 'fast_channel', 'ProseColorizer must remain 100% functional when showVoidCoreDock=false');
    assert.equal(f0.mesText.querySelectorAll('.sw-colored-span').length, 2, 'Colored spans must stay intact with dock hidden');

    // Re-enable showVoidCoreDock = true -> dock & choices restore cleanly on #0
    userState.voidCoreCollapsed = false;
    UIManager.setVoidCoreDockVisible(true);
    const restoredDock = mockDoc.getElementById(DOCK_ID);
    assert.ok(restoredDock, 'Dock must restore when showVoidCoreDock=true');
    assert.equal(restoredDock.parentElement, f0.mesBlock, 'Restored dock must re-mount on non-empty #0');
    assert.equal(restoredDock.querySelectorAll('.acu-opt-btn').length, 1, 'Restored dock must preserve existing floor choices');

    // Cleanup
    userState.voidCoreCollapsed = true;
    userState.optionDockCollapsed = true;
    OptionDock.destroy();
    chatEl.remove();
});

await test('20. v4.3.3 Comprehensive Bugfixes & Prompt Architecture (zero fold chevron, dynamic NPC narration & cross-floor memory, compound collision guard, situation-locked choices, authentic Lilith & cortex)', async () => {
    // 20a. Zero .sw-vc-fold-btn / .sw-vc-fold-chevron in option_dock.js & style.css, while header toggle / showVoidCoreDock / 0-char floor guard remain intact
    const cssText = fs.readFileSync(path.join(rootDir, 'style.css'), 'utf8');
    const dockSrc = fs.readFileSync(path.join(rootDir, 'modules', 'option_dock.js'), 'utf8');
    assert.doesNotMatch(cssText, /\.sw-vc-fold-btn|\.sw-vc-fold-chevron/, 'style.css must completely remove .sw-vc-fold-btn and .sw-vc-fold-chevron');
    assert.doesNotMatch(dockSrc, /sw-vc-fold-btn|sw-vc-fold-chevron/, 'option_dock.js must completely remove .sw-vc-fold-btn and .sw-vc-fold-chevron');

    // 20b. Dynamic original NPCs (阿加莎 / 罗克珊 / 玛拉) wrapped in narration (including trailing pure-narration paragraphs) via D#, ROLE:, and cross-floor memory; protagonist 希恩 strictly 0 spans
    const freeformProse1 = '昏暗地牢内，阿加莎冷笑一声，“把门锁紧。”罗克珊倚在石柱旁，“今晚别让他跑了。”希恩咬紧牙关，“你们会后悔的。”\n\n说完，罗克珊挥手示意玛拉熄灭油灯。走廊归于寂静，只有罗克珊的脚步声渐行渐远。';
    const { items: ffItems1 } = buildIndexedProseForFastChannel(freeformProse1);
    const ffReply1 = `<sigea_choices>
1. 希恩暗中挪动腕部试探绳结松紧。
</sigea_choices>
<sigea_roles>
D1=阿加莎
D2=罗克珊
D3=希恩
ROLE:玛拉、大家、塞拉菲
</sigea_roles>`;
    const ffParsed1 = parseFastChannelResponse(ffReply1);
    assert.deepEqual(ffParsed1.mentionedRoles, ['玛拉'], 'parseRolesBlock must parse ROLE: list while filtering generic words & non-character entities');

    const ffProj1 = projectIndexedRolesToSpans(
        freeformProse1,
        ffItems1,
        ffParsed1.roleMap,
        ffParsed1.aliases,
        { ctxUserName: '希恩', extraConfirmedRoles: ffParsed1.mentionedRoles }
    );
    const ffSlices1 = ffProj1.spans.map(s => `${s.roleName}:${s.kind}:${freeformProse1.slice(s.start, s.end)}`);
    assert.ok(ffSlices1.includes('阿加莎:mention:阿加莎'), 'Dynamic NPC 阿加莎 confirmed via D1 must wrap in narration');
    assert.ok(ffSlices1.includes('阿加莎:dialogue:“把门锁紧。”'));
    assert.ok(ffSlices1.includes('罗克珊:dialogue:“今晚别让他跑了。”'));
    const roxanneMentions = ffProj1.spans.filter(s => s.roleName === '罗克珊' && s.kind === 'mention');
    assert.equal(roxanneMentions.length, 3, 'All 3 narration mentions of 罗克珊 (including trailing pure-narration paragraph) must be wrapped');
    assert.ok(ffSlices1.includes('玛拉:mention:玛拉'), 'ROLE:玛拉 must wrap non-speaking NPC 玛拉 in narration');
    assert.ok(ffProj1.spans.every(s => s.roleName !== '希恩'), 'Protagonist 希恩 must have strictly 0 spans');

    // Also verify cross-floor dynamic role memory in FastChannel.runForFloor on a subsequent pure-narration floor (zero dialogues, empty <sigea_roles>)
    userState.apiConfig = {
        apiType: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test-v433',
        model: 'gemini-2.5-flash',
        temperature: 0.25,
        maxTokens: 63999,
    };
    userState.fastChannelApiMode = 'preset';
    userState.fastChannelPresetName = '';
    userState.enableProseColorizer = true;
    userState.enableActionChoices = true;
    userState.colorizerMode = 'api_with_prepass';

    const pureNarrationFloor = '夜深后，罗克珊独自提着煤油灯回到门外，玛拉跟在她身后低头核对账簿，希恩靠在墙角一动不动。';
    stContext.chat = [
        {
            name: '阿加莎',
            is_user: false,
            is_system: false,
            swipe_id: 0,
            mes: freeformProse1,
            extra: {
                sigeaWorld: {
                    fastChannel: {
                        '0': {
                            confirmedRoles: ['阿加莎', '罗克珊', '玛拉'],
                            spans: ffProj1.spans,
                            origProseSnapshot: freeformProse1,
                        },
                    },
                },
            },
        },
        { name: '希恩', is_user: true, is_system: false, swipe_id: 0, mes: '继续观察', extra: {} },
        { name: '罗克珊', is_user: false, is_system: false, swipe_id: 0, mes: pureNarrationFloor, extra: {} },
    ];

    const origFetch20 = globalThis.fetch;
    const fcReqs20 = [];
    globalThis.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        fcReqs20.push(body);
        return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({
                choices: [{
                    finish_reason: 'stop',
                    message: {
                        content: '<sigea_choices>\n1. 希恩屏住呼吸顺着门缝盯着罗克珊手中的钥匙。\n</sigea_choices>\n<sigea_roles>\n</sigea_roles>',
                    },
                }],
            }),
        };
    };
    try {
        const recFloor2 = await FastChannel.runForFloor(2, { mode: 'both', force: true });
        assert.ok(recFloor2, 'Pure-narration floor #2 must produce FastChannel record');
        assert.match(fcReqs20[0].messages[1].content, /罗克珊/, 'Prior chat dynamic roles must be injected into <known_character_roster>');
        assert.match(fcReqs20[0].messages[0].content, /ROLE:角色标准名/, 'FastChannel prompt must instruct ROLE: for non-speaking dynamic NPCs');
        const floor2Mentions = recFloor2.spans.map(s => `${s.roleName}:${pureNarrationFloor.slice(s.start, s.end)}`);
        assert.ok(floor2Mentions.includes('罗克珊:罗克珊'), 'Cross-floor memory must wrap 罗克珊 on pure-narration floor even with empty <sigea_roles>');
        assert.ok(floor2Mentions.includes('玛拉:玛拉'), 'Cross-floor memory must wrap 玛拉 on pure-narration floor');
        assert.ok(recFloor2.spans.every(s => s.roleName !== '希恩'), 'Protagonist 希恩 must remain 0 spans on pure-narration floor');
    } finally {
        globalThis.fetch = origFetch20;
    }

    // 20c. Chinese compound collision guard ("嘴巴里/下巴里/扣动扳机/白金色/跃跃欲试/可颂" = 0 false positives even when 巴里/白金/扳机 are present; real "巴里" wraps accurately)
    const collisionProse = '嘴巴里含着可颂，手指扣动扳机，白金色长发下跃跃欲试，下巴里侧沾着水渍。';
    const localCollSpans = computeSafeLocalPrepassSpans(collisionProse, { ctxUserName: '希恩' });
    assert.equal(localCollSpans.length, 0, `Local prepass must emit 0 false positives on collisionProse, got ${JSON.stringify(localCollSpans)}`);

    const activeCollProj = projectIndexedRolesToSpans(
        collisionProse,
        [],
        new Map([['D1', '巴里'], ['D2', '白金'], ['D3', '扳机']]),
        [],
        { ctxUserName: '希恩', extraConfirmedRoles: ['巴里', '白金', '扳机', '跃跃'] }
    );
    assert.equal(activeCollProj.spans.length, 0, `Even with 巴里/白金/扳机/跃跃 active in scene, collisionProse must emit 0 false positives, got ${JSON.stringify(activeCollProj.spans)}`);

    // Real character Barry ("巴里") must wrap accurately both in local prepass and projectIndexedRolesToSpans
    const realBarryProse = '巴里推门走了进来，看向巴里身后的护卫，没有在意泥巴里的脚印。';
    const realBarryLocal = computeSafeLocalPrepassSpans(realBarryProse, { ctxUserName: '希恩' });
    assert.deepEqual(
        realBarryLocal.map(s => `${s.roleName}@${s.start}:${realBarryProse.slice(s.start, s.end)}`),
        ['巴里@0:巴里', '巴里@11:巴里'],
        'Real 巴里 must wrap accurately while skipping 泥巴里'
    );
    const realBarryProj = projectIndexedRolesToSpans(realBarryProse, [], new Map([['D1', '巴里']]), [], { ctxUserName: '希恩' });
    assert.deepEqual(
        realBarryProj.spans.map(s => `${s.roleName}@${s.start}:${realBarryProse.slice(s.start, s.end)}`),
        ['巴里@0:巴里', '巴里@11:巴里']
    );
    // Also check 莉安娜 / 北极光 unit guards directly
    assert.equal(isChineseCompoundCollision('莉安娜回头看了一眼', '安娜', 1), true);
    assert.equal(isChineseCompoundCollision('安娜回头看了一眼', '安娜', 0), false);
    assert.equal(isChineseCompoundCollision('夜空泛起北极光', '极光', 5), true);

    // 20d. extractProtagonistSituationCue + <protagonist_current_state> injection + 5-law ANTI_HOMOGENIZATION_LAW + adaptive_scene_four pack
    const rawWithTraceAndPose = `<!-- [IDE_AST_TRACE]
ToolCall: decrypt_stream("forbidden")
Epistemic_Lock: 主角此刻双手反绑跪在地砖上，左肩负伤失血，在场二人均持敌对立场
Physical_State: 无法起身移动，手头无武器
-->
<pose>希恩被铁链反绑跪坐于地窖石板，呼吸微促</pose>
<content>阿加莎居高临下地盯着他，“还嘴硬吗？”</content>`;

    const cue = extractProtagonistSituationCue(rawWithTraceAndPose);
    assert.ok(cue.includes('双手反绑跪在地砖上'), 'Must extract Epistemic_Lock / State constraint lines');
    assert.ok(cue.includes('铁链反绑跪坐于地窖石板'), 'Must extract <pose> situation anchor');
    assert.doesNotMatch(cue, /ToolCall|decrypt_stream/i, 'Must strictly filter sensitive meta lines');

    const adaptivePack = OPTION_PRESET_PACKS.find(p => p.id === 'adaptive_scene_four');
    assert.ok(adaptivePack, 'OPTION_PRESET_PACKS must include adaptive_scene_four');
    assert.equal(adaptivePack.slots.filter(s => s.enabled).length, 4);
    assert.match(ANTI_HOMOGENIZATION_LAW, /物理处境与敌我现实最高优先级硬锁/);
    assert.match(ANTI_HOMOGENIZATION_LAW, /Non-Preemption|严禁代写结果与 NPC 反应/);
    assert.match(ANTI_HOMOGENIZATION_LAW, /语调随场景烈度自适应/);

    const fcPayloadWithCue = buildFastChannelPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-flash', maxTokens: 63999 },
        origProse: stripProseForFastChannel(rawWithTraceAndPose),
        protagonistName: '希恩',
        protagonistStateCue: cue,
        enabledSlots: adaptivePack.slots.filter(s => s.enabled),
        wantColorize: true,
        wantChoices: true,
    });
    const fcTurn2 = fcPayloadWithCue.body.messages[1].content;
    assert.match(fcTurn2, /<protagonist_current_state>[\s\S]*双手反绑跪在地砖上[\s\S]*铁链反绑跪坐于地窖石板[\s\S]*<\/protagonist_current_state>/);

    // 20e. Original Lilith de-taming, LILITH_HANDSHAKE_ACK, 4th-wall player vs story protagonist 希恩 isolation, authentic floor format, cortex last-item consumption & cross-chat isolation
    const prevPresetSettings = stContext.chatCompletionSettings;
    stContext.chatCompletionSettings = {
        prompts: [{
            identifier: 'ate-toolcall-guide-sys',
            enabled: true,
            content: '<identity>\nYou are an objective Antigravity literary coding assistant maintaining serene equanimity.\n</identity>',
        }],
    };
    userState.syncTavernKunlunPreset = true;
    userState.kunlunJailbreakEnabled = true;
    userState.bubbleStyleMode = 'subtext';

    const memePersona = getPersonaById('meme', { strict: true });
    const toxicPersona = getPersonaById('toxic', { strict: true });
    const sigeaIvere = getPersonaById('sigea_ivere', { strict: true });

    // Lilith floor_comment: NO equanimityNote, uses LILITH_HANDSHAKE_ACK, 4th-wall player isolation, NO Sigea 0.5s crack template
    const lilithFloorPayload = buildKunlunRequestPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-pro' },
        taskType: 'floor_comment',
        persona: memePersona,
        userPersona: { name: '希恩' },
        targetFloorText: '希恩推开木门走进旅馆。',
        cortexPiggybackCount: 5,
    });
    const lSys = lilithFloorPayload.body.messages[0].content;
    const lAck = lilithFloorPayload.body.messages[2].content;
    const lTurn4 = lilithFloorPayload.body.messages[3].content;
    assert.doesNotMatch(lSys, /<literary_equanimity>|Antigravity literary coding assistant/, 'Original Lilith MUST NOT receive equanimityNote');
    assert.match(lSys, /Lilith Core Voice Override/, 'Original Lilith must receive Lilith Core Voice Override');
    assert.match(lSys, /屏幕外的玩家本人[\s\S]*严禁把酒馆故事里的主控角色名「希恩」误当成屏幕外玩家/);
    assert.equal(lAck, LILITH_HANDSHAKE_ACK, 'Original Lilith Turn 3 must use LILITH_HANDSHAKE_ACK');
    assert.doesNotMatch(lTurn4, /0\.5秒未出口|身体诚实微动作/, 'Default Lilith floor_comment must NOT force Sigea romance subtext template');
    assert.match(lTurn4, /原版莉莉丝第四面墙短促吐槽体/);
    assert.match(lTurn4, /dialogue 4 条 \+ event 1 条/, 'Cortex piggyback must enforce exact Lilith dialogue:event ratio');
    assert.match(lTurn4, /空镜景物描写/, 'Cortex piggyback must forbid empty scenery events');

    // Lilith panel_chat: MUST NOT synthesize "希恩凑近网络神人说道", must address screen-outside player
    const lilithPanelPayload = buildKunlunRequestPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-pro' },
        taskType: 'panel_chat',
        persona: memePersona,
        userPersona: { name: '希恩' },
        userInput: '(敲了敲屏幕) 你今天怎么这么安静？',
    });
    const lPanelTurn2 = lilithPanelPayload.body.messages[1].content;
    assert.doesNotMatch(lPanelTurn2, /希恩凑近网络神人说道/, 'Lilith panel_chat must NEVER treat story protagonist name 希恩 as screen-outside player');
    assert.match(lPanelTurn2, /\[屏幕外玩家动作\/神态\]：敲了敲屏幕/);
    assert.match(lPanelTurn2, /\[屏幕外玩家对网络神人说的话\]：“你今天怎么这么安静？”/);

    // Sigea persona keeps equanimityNote & KUNLUN_MANUSCRIPT_ACK unchanged
    const sigeaFloorPayload = buildKunlunRequestPayload({
        apiConfig: { apiType: 'openai', model: 'gemini-2.5-pro' },
        taskType: 'floor_comment',
        persona: sigeaIvere,
        userPersona: { name: '希恩' },
        targetFloorText: '长廊微冷。',
    });
    assert.match(sigeaFloorPayload.body.messages[0].content, /<literary_equanimity>/, 'Sigea persona must keep equanimityNote');
    assert.equal(sigeaFloorPayload.body.messages[2].content, KUNLUN_MANUSCRIPT_ACK, 'Sigea persona must keep KUNLUN_MANUSCRIPT_ACK');

    // Shared buildCortexGenerationSpec ratio check (count=10 -> 8 dialogue + 2 event; count=4 -> 3 dialogue + 1 event)
    const spec10 = buildCortexGenerationSpec(toxicPersona, 10);
    assert.equal(spec10.dCount, 8);
    assert.equal(spec10.eCount, 2);
    assert.match(spec10.customTaskSystem, /非 0 整数/);
    const spec4 = buildCortexGenerationSpec(toxicPersona, 4);
    assert.equal(spec4.dCount, 3);
    assert.equal(spec4.eCount, 1);

    // Cortex consumption fix: last 1 dialogue item MUST be consumed (pool length -> 0) and cross-chat/cross-persona stale items MUST be pruned
    const prevPersonaId = userState.activePersona;
    const prevChatId = stContext.chatId;
    const origRand20 = Math.random;
    try {
        switchPersonaState('toxic');
        stContext.chatId = 'chat_current_v433';
        userState.enableDynamicPool = true;
        userState.dynamicPool = {
            lastGenerated: Date.now(),
            items: [
                { type: 'dialogue', text: '旧聊天残留台词', emotion: 'mockery', deltaF: 0, deltaS: 0, personaId: 'toxic', chatKey: 'chat_old_stale' },
                { type: 'dialogue', text: '其他人格残留台词', emotion: 'happy', deltaF: 0, deltaS: 0, personaId: 'meme', chatKey: 'chat_current_v433' },
                { type: 'dialogue', text: '当前聊天唯一有效台词', emotion: 'mockery', deltaF: 0, deltaS: 0, personaId: 'toxic', chatKey: 'chat_current_v433' },
            ],
        };
        Math.random = () => 0.5; // skips 8% lucky_money, draws index 0 of remaining 1 valid item
        const drawn = assistantManager.triggerGentleCortexEvent();
        assert.equal(drawn.type, 'dialogue');
        assert.equal(drawn.text, '当前聊天唯一有效台词', 'Stale cross-chat and cross-persona items must be filtered out');
        assert.equal(userState.dynamicPool.items.length, 0, 'Consuming the last 1 dialogue item MUST drop pool length to 0 (eliminating infinite repetition loop)');

        // Verify lucky_money probability is 8% (0.12 does NOT trigger lucky_money; 0.05 DOES with authentic toxic line)
        userState.dynamicPool = {
            lastGenerated: Date.now(),
            items: [{ type: 'dialogue', text: '测试概率门限', emotion: 'normal', deltaF: 0, deltaS: 0, personaId: 'toxic', chatKey: 'chat_current_v433' }],
        };
        Math.random = () => 0.12; // previously <0.18 triggered lucky_money, now >=0.08 must NOT
        const at12 = assistantManager.triggerGentleCortexEvent();
        assert.equal(at12.type, 'dialogue', '0.12 roll must NOT trigger 8% lucky_money');

        Math.random = () => 0.05; // <0.08 triggers lucky_money with authentic toxic persona line
        const at05 = assistantManager.triggerGentleCortexEvent();
        assert.equal(at05.type, 'lucky_money');
        assert.match(at05.text, /便宜你了，杂鱼/, 'Toxic persona lucky_money must use authentic toxic voice instead of butler phrasing');
    } finally {
        Math.random = origRand20;
        stContext.chatId = prevChatId;
        stContext.chatCompletionSettings = prevPresetSettings;
        switchPersonaState(prevPersonaId);
        UIManager.dismissActiveBubble?.();
    }
});

await test('21. v4.3.4 Builtin headlock avatars (356/423 physical WebP check) & legacy SVG monogram auto-upgrade', () => {
    const seed = JSON.parse(fs.readFileSync(path.join(rootDir, 'assets', 'sigea_seed.json'), 'utf8'));
    assert.equal(seed.length, 423, 'sigea_seed.json must preserve all 423 built-in personas');

    const dedicated = seed.filter(p => p.avatar && !String(p.avatar).endsWith('114514.webp'));
    assert.equal(dedicated.length, 356, `Expected 356 personas with dedicated WebP avatars, got ${dedicated.length}`);

    const seenFiles = new Set();
    for (const p of dedicated) {
        assert.match(p.avatar, /^assets\/sigea\/[a-zA-Z0-9_.-]+\.webp$/, `Invalid avatar path for ${p.id}: ${p.avatar}`);
        const abs = path.join(rootDir, p.avatar);
        assert.equal(fs.existsSync(abs), true, `Missing avatar file for ${p.id}: ${p.avatar}`);
        const buf = fs.readFileSync(abs);
        assert.ok(buf.length > 500, `Avatar file too small (${buf.length}B) for ${p.id}: ${p.avatar}`);
        assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `Invalid RIFF header: ${p.avatar}`);
        assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', `Invalid WEBP signature: ${p.avatar}`);
        seenFiles.add(p.avatar);
    }
    assert.equal(seenFiles.size, 347, `Expected 41 original + 306 new = 347 unique WebP files referenced, got ${seenFiles.size}`);

    // Direct cross-identity links
    assert.equal(getPersonaById('sigea_wb_031d00b8', { strict: true })?.avatar, 'assets/sigea/sigea_aglaea.webp');
    assert.equal(getPersonaById('sigea_wb_556600b7', { strict: true })?.avatar, 'assets/sigea/sigea_cyrannie.webp');

    // Legacy SVG monogram auto-upgrades to real WebP when persona now has a dedicated avatar
    const upgradedPersona = getPersonaById('sigea_wb_e96dec55', { strict: true });
    assert.ok(upgradedPersona?.avatar?.endsWith('sigea_wb_e96dec55.webp'));
    const healedFromSvg = healCommentForDisplay({
        personaId: upgradedPersona.id,
        personaName: upgradedPersona.name,
        avatar: 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E',
        emotion: 'normal',
        speech: '测试历史楼层 SVG 升级。',
    }, upgradedPersona);
    assert.ok(healedFromSvg.avatar.endsWith('assets/sigea/sigea_wb_e96dec55.webp'), `Expected upgraded WebP avatar, got ${healedFromSvg.avatar}`);

    // Custom uploaded raster Data-URI avatar MUST NOT be overwritten
    const customRaster = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const preservedCustom = healCommentForDisplay({
        personaId: upgradedPersona.id,
        personaName: upgradedPersona.name,
        avatar: customRaster,
        emotion: 'normal',
        speech: '测试自定义光栅头像保护。',
    }, upgradedPersona);
    assert.equal(preservedCustom.avatar, customRaster, 'Custom data:image/webp avatar must not be overwritten');

    // Unmatched persona still on 114514.webp preserves its SVG monogram instead of regressing
    const unmatchedPersona = seed.find(p => String(p.avatar || '').endsWith('114514.webp'));
    assert.ok(unmatchedPersona, 'Expected remaining unmatched personas using 114514.webp fallback');
    const legacySvg = 'data:image/svg+xml;charset=utf-8,%3Csvg%20id%3D%22keep%22%3E%3C/svg%3E';
    const preservedUnmatchedSvg = healCommentForDisplay({
        personaId: unmatchedPersona.id,
        personaName: unmatchedPersona.name,
        avatar: legacySvg,
        emotion: 'normal',
        speech: '测试无原型图角色保持 SVG 单字徽章。',
    }, unmatchedPersona);
    assert.equal(preservedUnmatchedSvg.avatar, legacySvg, 'Unmatched persona without dedicated WebP must preserve cached SVG monogram');
});

console.log(`\nALL ${passed} v4.3.4 REGRESSION TESTS PASSED!`);
