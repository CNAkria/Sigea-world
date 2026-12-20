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
            const attrM = part.match(/^\.([a-zA-Z0-9_-]+)\[([^=\]]+)="([^"]*)"\]$/);
            if (attrM) return this.classList.contains(attrM[1]) && this.getAttribute(attrM[2]) === attrM[3];
            if (part.startsWith('#')) return this.id === part.slice(1);
            if (part.startsWith('.')) return this.classList.contains(part.slice(1));
            return this.tagName.toLowerCase() === part.toLowerCase();
        });
    }
    addEventListener(evt, fn) {
        if (!this.listeners[evt]) this.listeners[evt] = [];
        this.listeners[evt].push(fn);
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
    addEventListener() {},
    removeEventListener() {},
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

// Import all v4.0 modules
const { EXTENSION_VERSION } = await import('../modules/config.js');
const { validateState, userState } = await import('../modules/storage.js');
const { loadSigeaSeed } = await import('../modules/persona.js');
const {
    B1_PALETTE_28,
    SINGLE_CHAR_EXEMPT_NAMES,
    COMMON_WORD_EXEMPT_NAMES,
    resolveRolePalette,
    setRoleColorOverride,
    resetRoleColorOverride,
    getSyncedBubbleColor,
    getAllPaletteEntries,
} = await import('../modules/palette_registry.js');
const {
    NON_CHARACTER_ENTITY_SET,
    stripProseForFastChannel,
    parseFastChannelResponse,
    parseAnnotatedProse,
    projectTagsToSpans,
    projectSpansBetweenTexts,
} = await import('../modules/tag_projector.js');
const {
    FastChannel,
    buildFastChannelPayload,
    getFastChannelRecord,
} = await import('../modules/fast_channel.js');
const {
    ProseColorizer,
    computeSafeLocalPrepassSpans,
    extractLegacyChoicesFromRaw,
} = await import('../modules/prose_colorizer.js');
const {
    OptionDock,
    DOCK_ID,
} = await import('../modules/option_dock.js');

await loadSigeaSeed();
validateState();

let passed = 0;
async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
}

console.log('=== Sigea world v4.0.3 Comprehensive Regression Suite ===');

await test('1. Version metadata is 4.0.3', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '4.0.3');
    assert.equal(EXTENSION_VERSION, '4.0.3');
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

await test('5. Single-char 19 names & 7 common words strictly exempt in local prepass, yet supported via semantic API tags', () => {
    assert.equal(SINGLE_CHAR_EXEMPT_NAMES.size, 18); // Note: 锏 appears twice in seed (two forms), 18 unique chars
    assert.equal(COMMON_WORD_EXEMPT_NAMES.size, 7);

    const trickySentence = '今年收到命令，大家希望走出黑暗，其余事情其实很容易也很均匀；宴会上湘菜配冰酿，澪水映着白雪，园丁拨动指针，电弧闪过陨星，连觉母的传闻都传到黍田和魈影之间，睚眦必报的绩点与颉颃犼声，全都一笔勾销。';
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
    // Build a realistic .mes DOM inside #chat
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

    chatEl.remove();
});

await test('7. Channel A FastChannel: 1 merged request, OpenAI reasoning_content handling, max_tokens>=16384, swipeId isolation & silent fallback', async () => {
    userState.apiConfig = {
        apiType: 'openai',
        baseUrl: 'https://gcli.ggchan.dev/v1',
        apiKey: 'sk-test-v4',
        model: 'pg-gemini-helium',
        temperature: 1.0,
        maxTokens: 4096,
    };
    userState.fastChannelPresetName = '';
    userState.fastChannelMaxTokens = 16384;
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
        assert.equal(fetchCalls[0].url, 'https://gcli.ggchan.dev/v1/chat/completions');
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

await test('8. OptionDock: legacy __SGB1_PRESET_SCRIPT__ & __sgb1PresetEngine takeover + dock mount + drawers', () => {
    let legacyDisposed1 = false;
    let legacyDisposed2 = false;
    window.__SGB1_PRESET_SCRIPT__ = { dispose() { legacyDisposed1 = true; } };
    window.__sgb1PresetEngine = { dispose() { legacyDisposed2 = true; } };
    const oldStyle = mockDoc.createElement('style');
    oldStyle.id = 'sgb1-preset-style';
    mockDoc.head.appendChild(oldStyle);

    // Mount a floor in #chat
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

    OptionDock.init();

    assert.equal(legacyDisposed1, true, 'Must dispose legacy __SGB1_PRESET_SCRIPT__');
    assert.equal(legacyDisposed2, true, 'Must dispose legacy __sgb1PresetEngine');
    assert.equal(mockDoc.getElementById('sgb1-preset-style'), null, 'Must remove legacy preset style');

    const dock = mockDoc.getElementById(DOCK_ID);
    assert.ok(dock, '#sgb1-acu-options dock must mount on latest AI floor');
    const btns = dock.querySelectorAll('.acu-opt-btn');
    assert.equal(btns.length, 2, 'Must render the 2 sidecar choices for active swipe');
    const footBtns = dock.querySelectorAll('.acu-opt-foot-btn').map(b => b.textContent);
    assert.ok(footBtns.some(t => t.includes('重抽选项')), 'Footer must include 🔄 重抽选项');
    assert.ok(footBtns.some(t => t.includes('重跑着色')), 'Footer must include 🎨 重跑着色');
    assert.ok(footBtns.some(t => t.includes('调色')), 'Footer must include 🎨 调色 drawer button');
    assert.ok(footBtns.some(t => t.includes('倾向')), 'Footer must include ⚙ 倾向 drawer button');

    // Verify style drawer signature invalidates when switching selected role
    OptionDock.styleOpen = true;
    OptionDock.selectedStyleRole = '奎茵';
    OptionDock.mountOrUpdate();
    const sig1 = mockDoc.getElementById(DOCK_ID).getAttribute('data-sw-dock-sig');
    OptionDock.selectedStyleRole = '艾薇尔';
    OptionDock.mountOrUpdate();
    const sig2 = mockDoc.getElementById(DOCK_ID).getAttribute('data-sw-dock-sig');
    assert.notEqual(sig1, sig2, 'Style drawer sig must update when selected role changes');
    OptionDock.styleOpen = false;

    OptionDock.destroy();
    chatEl.remove();
});

console.log(`\nALL ${passed} v4.0.0 REGRESSION TESTS PASSED!`);
