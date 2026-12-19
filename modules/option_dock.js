// modules/option_dock.js — Sigea world v4.0.0 Mobile Minimalist Action Options Dock (#sgb1-acu-options) + Tendency & Colorizer Drawers

import { getSTContext, userState, saveState } from './storage.js';
import { getCurrentFloorSwipeId, CommentRenderer } from './comment_renderer.js';
import { assistantManager } from './assistant_manager.js';
import {
    FastChannel,
    OPTION_TENDENCY_LIBRARY,
    OPTION_PRESET_PACKS,
    getOptionSlots,
    cloneDefaultOptionSlots,
    getFastChannelRecord,
} from './fast_channel.js';
import {
    ProseColorizer,
    extractLegacyChoicesFromRaw,
} from './prose_colorizer.js';
import {
    RENDER_MODE_META,
    getColorizerPrefs,
    setRoleColorOverride,
    resetRoleColorOverride,
    setColorizerRenderMode,
    resolveRolePalette,
    getAllPaletteEntries,
    getAllPaletteFactions,
} from './palette_registry.js';

export const DOCK_ID = 'sgb1-acu-options';

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Take over and safely dispose any legacy preset-embedded SGB1 renderer script so two docks never coexist.
 */
export function cleanupLegacyPresetRenderer() {
    if (typeof window === 'undefined') return false;
    let cleaned = false;
    const wins = [window];
    try {
        if (window.parent && window.parent !== window) wins.push(window.parent);
    } catch { /* cross-origin guard */ }

    for (const w of wins) {
        try {
            if (w.__SGB1_PRESET_SCRIPT__) {
                w.__SGB1_PRESET_SCRIPT__.dispose?.();
                w.__SGB1_PRESET_SCRIPT__.clean?.();
                delete w.__SGB1_PRESET_SCRIPT__;
                cleaned = true;
            }
            if (w.__sgb1PresetEngine) {
                w.__sgb1PresetEngine.dispose?.();
                w.__sgb1PresetEngine.clean?.();
                delete w.__sgb1PresetEngine;
                cleaned = true;
            }
            w.document?.getElementById?.('sgb1-preset-style')?.remove?.();
            w.document?.getElementById?.('sgb1-custom-override-style')?.remove?.();
        } catch {
            // Ignore sandbox access errors
        }
    }
    return cleaned;
}

function getLatestAiFloorInfo() {
    if (typeof document === 'undefined') return null;
    const ctx = getSTContext();
    const chat = ctx?.chat || [];
    const mesNodes = Array.from(document.querySelectorAll('#chat .mes'));
    for (let i = mesNodes.length - 1; i >= 0; i--) {
        const el = mesNodes[i];
        if (el.getAttribute('is_user') === 'true' || el.getAttribute('is_system') === 'true') continue;
        const mesId = parseInt(el.getAttribute('mesid'), 10);
        const rawMes = Number.isFinite(mesId) && chat[mesId] ? String(chat[mesId].mes || '') : '';
        return { el, mesId, rawMes };
    }
    return null;
}

function getEffectiveChoicesForFloor(mesId, rawMes) {
    const swipeId = Number.isFinite(mesId) ? getCurrentFloorSwipeId(mesId) : 0;
    const fc = Number.isFinite(mesId) ? getFastChannelRecord(mesId, swipeId) : null;
    if (fc && Array.isArray(fc.choices) && fc.choices.length > 0) {
        return { choices: fc.choices, source: 'fast_channel', swipeId };
    }
    const legacy = extractLegacyChoicesFromRaw(rawMes);
    if (legacy.length > 0) {
        return { choices: legacy, source: 'legacy', swipeId };
    }
    return { choices: [], source: 'empty', swipeId };
}

export const OptionDock = {
    cfgOpen: false,
    styleOpen: false,
    statusState: { busy: false, label: '', mesId: null },
    toastTimer: null,
    selectedStyleRole: '',
    selectedStyleFaction: '__all__',
    styleSearchQuery: '',

    init() {
        cleanupLegacyPresetRenderer();
        FastChannel.onDockStatusChange = (st) => {
            this.statusState = st || { busy: false, label: '' };
            this.updateShimmerBar();
        };
        FastChannel.onFloorUpdated = (mesId) => {
            ProseColorizer.renderFloor(mesId);
            this.mountOrUpdate();
        };
        this.mountOrUpdate();
    },

    destroy() {
        if (this.toastTimer) {
            clearTimeout(this.toastTimer);
            this.toastTimer = null;
        }
        if (typeof document !== 'undefined') {
            document.querySelectorAll(`#${DOCK_ID}`).forEach(n => n.remove());
        }
    },

    updateShimmerBar() {
        if (typeof document === 'undefined') return;
        const dock = document.getElementById(DOCK_ID);
        if (!dock) {
            if (this.statusState?.busy) this.mountOrUpdate();
            return;
        }
        const bar = dock.querySelector('.sw-fc-shimmer-bar');
        if (!bar) return;
        if (this.statusState?.busy) {
            bar.textContent = this.statusState.label || '⚡ 正在解析台词着色与行动选项…';
            bar.classList.add('is-active');
        } else {
            bar.classList.remove('is-active');
            bar.textContent = '';
        }
    },

    mountOrUpdate() {
        if (typeof document === 'undefined') return;
        cleanupLegacyPresetRenderer();

        if (userState.enableActionChoices === false && userState.enableProseColorizer === false) {
            document.querySelectorAll(`#${DOCK_ID}`).forEach(n => n.remove());
            return;
        }

        const latest = getLatestAiFloorInfo();
        if (!latest) {
            document.querySelectorAll(`#${DOCK_ID}`).forEach(n => n.remove());
            return;
        }

        const mountHost = latest.el.querySelector('.mes_block') || latest.el;
        const { choices, swipeId } = getEffectiveChoicesForFloor(latest.mesId, latest.rawMes);
        const showChoices = userState.enableActionChoices !== false;
        const visibleChoices = showChoices ? choices : [];

        const slots = getOptionSlots();
        const enabledSlotCount = slots.filter(s => s.enabled).length;
        const layout = userState.optionDockLayout === 'horizontal' ? 'horizontal' : 'vertical';
        const sendMode = userState.optionDockSendMode === 'send' ? 'send' : 'fill';
        const anyDrawerOpen = this.cfgOpen || this.styleOpen;
        const isCollapsed = anyDrawerOpen ? false : Boolean(userState.optionDockCollapsed);

        let drawerSig = '';
        if (this.cfgOpen) {
            drawerSig = `cfg:${slots.map(s => `${s.enabled ? 1 : 0}:${s.label}:${s.prompt.slice(0, 12)}`).join(',')}`;
        } else if (this.styleOpen) {
            const prefs = getColorizerPrefs();
            const activePal = resolveRolePalette(this.selectedStyleRole || '奎茵');
            const appeared = ProseColorizer.getLatestFloorAppearedRoles().join(',');
            drawerSig = `sty:${prefs.renderMode}:${prefs.syncBubbleColor ? 1 : 0}:${this.selectedStyleRole}:${this.selectedStyleFaction}:${activePal.c1}:${activePal.c2}:${activePal.tier}:${appeared}`;
        }

        const sig = `${latest.mesId}:${swipeId}:${layout}:${sendMode}:${isCollapsed ? 1 : 0}:${this.cfgOpen ? 1 : 0}:${this.styleOpen ? 1 : 0}:${enabledSlotCount}:${showChoices ? 1 : 0}:${visibleChoices.join('|')}:${drawerSig}`;

        const existing = document.getElementById(DOCK_ID);
        if (existing && existing.parentElement === mountHost && existing.getAttribute('data-sw-dock-sig') === sig) {
            this.updateShimmerBar();
            return;
        }

        document.querySelectorAll(`#${DOCK_ID}`).forEach(n => n.remove());

        const container = document.createElement('div');
        container.id = DOCK_ID;
        container.className = `acu-embedded-options-container sw-v4-dock notranslate${isCollapsed ? ' is-collapsed' : ''}`;
        container.setAttribute('translate', 'no');
        container.setAttribute('data-sw-dock-sig', sig);
        container.setAttribute('data-mes-id', String(latest.mesId));
        container.setAttribute('style', 'margin-top: 6px; width: 100%; clear: both;');

        // Soft non-blocking shimmer status bar (always above/inside dock, never blocks typing)
        const shimmerBar = document.createElement('div');
        shimmerBar.className = `sw-fc-shimmer-bar${this.statusState?.busy ? ' is-active' : ''}`;
        shimmerBar.textContent = this.statusState?.busy ? (this.statusState.label || '⚡ 正在解析台词着色与行动选项…') : '';

        // Top pure collapse bar
        const ctrlBar = document.createElement('div');
        ctrlBar.className = 'acu-opt-ctrl-bar';
        const ctrlTitle = document.createElement('span');
        ctrlTitle.className = 'acu-opt-ctrl-title';
        ctrlTitle.textContent = visibleChoices.length > 0 ? `行动选项 (${visibleChoices.length})` : '行动选项 · 样式与快通道';
        ctrlBar.appendChild(ctrlTitle);

        const wrapper = document.createElement('div');
        wrapper.className = 'acu-opt-content-wrapper';

        // Option buttons panel
        const panel = document.createElement('div');
        panel.className = `acu-option-panel ${layout === 'horizontal' ? 'is-horizontal' : 'is-vertical'}`;
        panel.setAttribute('data-count', String(visibleChoices.length || 1));

        // Toast helper inside footer
        const toastEl = document.createElement('span');
        toastEl.className = 'acu-opt-toast';
        const showToast = (msg, isWarn = false) => {
            toastEl.textContent = msg;
            toastEl.classList.toggle('is-warn', Boolean(isWarn));
            toastEl.classList.add('is-show');
            if (this.toastTimer) clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => {
                this.toastTimer = null;
                toastEl.classList.remove('is-show');
            }, 1800);
        };

        if (showChoices) {
            if (visibleChoices.length > 0) {
                visibleChoices.forEach((choiceText) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'acu-opt-btn';
                    btn.textContent = choiceText;
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const mode = userState.optionDockSendMode === 'send' ? 'send' : 'fill';
                        assistantManager.sendToSillyTavern(choiceText, mode === 'send');
                        showToast(mode === 'send' ? '已发送行动指令' : '已填入输入框');
                    });
                    panel.appendChild(btn);
                });
            } else {
                const hint = document.createElement('div');
                hint.className = 'acu-opt-empty-hint';
                hint.textContent = this.statusState?.busy
                    ? '正在解析本楼行动选项…'
                    : '本楼尚未生成行动选项，可点击下方「🔄 重抽选项」立即生成（或点 ⚙ 倾向 / 🎨 调色自定义）。';
                panel.appendChild(hint);
            }
        }

        // Bottom minimalist toolbar
        const footerBar = document.createElement('div');
        footerBar.className = 'acu-opt-footer-bar';

        const footerLeft = document.createElement('div');
        footerLeft.className = 'acu-opt-footer-left';

        const layoutBtn = document.createElement('button');
        layoutBtn.type = 'button';
        layoutBtn.className = 'acu-opt-foot-btn';
        layoutBtn.textContent = layout === 'horizontal' ? '▦ 双列' : '☰ 单列';
        layoutBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionDockLayout = userState.optionDockLayout === 'horizontal' ? 'vertical' : 'horizontal';
            saveState();
            this.mountOrUpdate();
        });

        const modeBtn = document.createElement('button');
        modeBtn.type = 'button';
        modeBtn.className = `acu-opt-foot-btn${sendMode === 'send' ? ' is-active' : ''}`;
        modeBtn.textContent = sendMode === 'send' ? '⚡ 直发' : '填入框';
        modeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionDockSendMode = userState.optionDockSendMode === 'send' ? 'fill' : 'send';
            saveState();
            this.mountOrUpdate();
        });

        const rerollChoicesBtn = document.createElement('button');
        rerollChoicesBtn.type = 'button';
        rerollChoicesBtn.className = 'acu-opt-foot-btn';
        rerollChoicesBtn.textContent = '🔄 重抽选项';
        rerollChoicesBtn.title = '仅为当前楼层重新生成行动选项';
        rerollChoicesBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            showToast('正在重抽行动选项…');
            const res = await FastChannel.runForFloor(latest.mesId, { mode: 'choices', force: true });
            if (!res) showToast('请先在设置页配置快通道 API', true);
            else showToast('已刷新行动选项');
            this.mountOrUpdate();
        });

        const rerunColorBtn = document.createElement('button');
        rerunColorBtn.type = 'button';
        rerunColorBtn.className = 'acu-opt-foot-btn';
        rerunColorBtn.textContent = '🎨 重跑着色';
        rerunColorBtn.title = '重新调用快通道解析本楼角色对白与心声着色';
        rerunColorBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            showToast('正在重跑本楼着色…');
            const res = await FastChannel.runForFloor(latest.mesId, { mode: 'colorize', force: true });
            if (!res) showToast('已回退本地预染（请检查快通道 API）', true);
            else showToast('已完成本楼语义着色');
            ProseColorizer.renderFloor(latest.mesId);
            this.mountOrUpdate();
        });

        footerLeft.append(layoutBtn, modeBtn, rerollChoicesBtn, rerunColorBtn, toastEl);

        const footerRight = document.createElement('div');
        footerRight.className = 'acu-opt-footer-right';

        const styleBtn = document.createElement('button');
        styleBtn.type = 'button';
        styleBtn.className = `acu-opt-foot-btn is-style-btn${this.styleOpen ? ' is-open' : ''}`;
        styleBtn.textContent = '🎨 调色';
        styleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.styleOpen = !this.styleOpen;
            if (this.styleOpen) this.cfgOpen = false;
            this.mountOrUpdate();
        });

        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = `acu-opt-foot-btn${this.cfgOpen ? ' is-open' : ''}`;
        cfgBtn.textContent = `⚙ 倾向 (${enabledSlotCount}/${slots.length})`;
        cfgBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.cfgOpen = !this.cfgOpen;
            if (this.cfgOpen) this.styleOpen = false;
            this.mountOrUpdate();
        });

        footerRight.append(styleBtn, cfgBtn);
        footerBar.append(footerLeft, footerRight);

        ctrlBar.addEventListener('click', (e) => {
            e.stopPropagation();
            const nextCollapsed = !container.classList.contains('is-collapsed');
            if (nextCollapsed) {
                this.cfgOpen = false;
                this.styleOpen = false;
            }
            userState.optionDockCollapsed = nextCollapsed;
            saveState();
            this.mountOrUpdate();
        });

        if (showChoices) wrapper.appendChild(panel);
        wrapper.appendChild(footerBar);

        if (this.cfgOpen) {
            wrapper.appendChild(this.buildTendencyDrawer(showToast));
        } else if (this.styleOpen) {
            wrapper.appendChild(this.buildStyleDrawer(showToast));
        }

        container.append(shimmerBar, ctrlBar, wrapper);
        mountHost.appendChild(container);
    },

    buildTendencyDrawer(showToast) {
        const drawer = document.createElement('div');
        drawer.className = 'acu-opt-cfg-drawer is-open';

        const slots = getOptionSlots();
        const enabledCount = slots.filter(s => s.enabled).length;

        drawer.innerHTML = `
            <div class="acu-cfg-head">
                <div class="acu-cfg-head-left">
                    <span class="acu-cfg-title">⚙ 行动选项倾向槽位</span>
                    <span class="acu-cfg-badge">${enabledCount} / ${slots.length} 启用</span>
                </div>
                <div style="display:flex; gap:5px;">
                    <button type="button" class="acu-opt-foot-btn" data-act="reset-slots">恢复默认</button>
                    <button type="button" class="acu-opt-foot-btn" data-act="close-cfg">收起</button>
                </div>
            </div>
            <div class="sw-dock-pack-row">
                ${OPTION_PRESET_PACKS.map(pk => `<button type="button" class="sw-dock-pack-btn" data-pack="${esc(pk.id)}" title="${esc(pk.name)}">${esc(pk.shortLabel)}</button>`).join('')}
            </div>
            <div class="sw-dock-slots-list">
                ${slots.map((slot, idx) => `
                    <div class="sw-dock-slot-card ${slot.enabled ? '' : 'is-off'}" data-slot-idx="${idx}">
                        <div class="sw-dock-slot-top">
                            <label class="sw-dock-slot-toggle">
                                <input type="checkbox" class="sw-slot-enable" ${slot.enabled ? 'checked' : ''} />
                                <span>#${idx + 1}</span>
                            </label>
                            <input type="text" class="sw-slot-label" value="${esc(slot.label)}" placeholder="槽位标签" />
                            <select class="sw-slot-tpl">
                                <option value="">套用内置模板…</option>
                                ${OPTION_TENDENCY_LIBRARY.map(t => `<option value="${esc(t.id)}" ${slot.templateId === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
                            </select>
                        </div>
                        <textarea class="sw-slot-prompt" rows="2" placeholder="输入倾向描述（支持 {{user}}）">${esc(slot.prompt)}</textarea>
                    </div>
                `).join('')}
            </div>
        `;

        drawer.querySelector('[data-act="close-cfg"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.cfgOpen = false;
            this.mountOrUpdate();
        });
        drawer.querySelector('[data-act="reset-slots"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            userState.optionSlots = cloneDefaultOptionSlots();
            saveState();
            showToast('已恢复默认 4+2 槽位');
            this.mountOrUpdate();
        });
        drawer.querySelectorAll('.sw-dock-pack-btn[data-pack]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const pack = OPTION_PRESET_PACKS.find(p => p.id === btn.dataset.pack);
                if (!pack) return;
                userState.optionSlots = pack.slots.map((s, idx) => ({
                    index: idx + 1,
                    id: `sw-opt-${idx + 1}`,
                    ...s,
                }));
                saveState();
                showToast(`已切换：${pack.shortLabel}`);
                this.mountOrUpdate();
            });
        });

        const commitSlots = () => {
            const next = [];
            drawer.querySelectorAll('.sw-dock-slot-card').forEach((card, idx) => {
                const en = Boolean(card.querySelector('.sw-slot-enable')?.checked);
                const lbl = String(card.querySelector('.sw-slot-label')?.value || '').trim() || `方向 ${idx + 1}`;
                const prm = String(card.querySelector('.sw-slot-prompt')?.value || '').trim();
                const tpl = String(card.querySelector('.sw-slot-tpl')?.value || '');
                next.push({
                    index: idx + 1,
                    id: `sw-opt-${idx + 1}`,
                    enabled: en,
                    templateId: tpl,
                    label: lbl,
                    prompt: prm,
                });
            });
            userState.optionSlots = next;
            saveState();
        };

        drawer.querySelectorAll('.sw-dock-slot-card').forEach(card => {
            card.querySelector('.sw-slot-enable')?.addEventListener('change', () => {
                commitSlots();
                this.mountOrUpdate();
            });
            card.querySelector('.sw-slot-label')?.addEventListener('change', commitSlots);
            card.querySelector('.sw-slot-prompt')?.addEventListener('change', commitSlots);
            card.querySelector('.sw-slot-tpl')?.addEventListener('change', (e) => {
                const picked = OPTION_TENDENCY_LIBRARY.find(t => t.id === e.target.value);
                if (!picked) return;
                const lblEl = card.querySelector('.sw-slot-label');
                const prmEl = card.querySelector('.sw-slot-prompt');
                if (lblEl) lblEl.value = picked.label;
                if (prmEl) prmEl.value = picked.prompt;
                commitSlots();
                showToast(`已套用模板：${picked.label}`);
            });
        });

        return drawer;
    },

    buildStyleDrawer(showToast) {
        const drawer = document.createElement('div');
        drawer.className = 'acu-opt-style-drawer is-open';

        const prefs = getColorizerPrefs();
        const appearedRoles = ProseColorizer.getLatestFloorAppearedRoles();
        const factions = getAllPaletteFactions();
        const allEntries = getAllPaletteEntries();

        if (!this.selectedStyleRole) {
            this.selectedStyleRole = appearedRoles[0] || '奎茵';
        }

        const filteredEntries = allEntries.filter(e => {
            if (this.selectedStyleFaction !== '__all__' && e.faction !== this.selectedStyleFaction) return false;
            if (this.styleSearchQuery) {
                const q = this.styleSearchQuery.toLowerCase();
                return e.name.toLowerCase().includes(q) || (e.fullName || '').toLowerCase().includes(q) || e.aliases.some(a => a.toLowerCase().includes(q));
            }
            return true;
        }).slice(0, 36);

        const activePal = resolveRolePalette(this.selectedStyleRole);

        drawer.innerHTML = `
            <div class="acu-cfg-head">
                <div class="acu-cfg-head-left">
                    <span class="acu-cfg-title">🎨 全角色分层配色抽屉</span>
                    <span class="acu-cfg-badge">${allEntries.length} 名已建档</span>
                </div>
                <button type="button" class="acu-opt-foot-btn" data-act="close-style">收起</button>
            </div>

            <div class="sw-style-row">
                <span class="sw-style-label">渲染模式</span>
                <div class="sw-style-pills">
                    ${Object.entries(RENDER_MODE_META).map(([k, v]) =>
                        `<button type="button" class="acu-opt-foot-btn ${prefs.renderMode === k ? 'is-active' : ''}" data-render-mode="${k}" title="${esc(v.desc)}">${esc(v.label)}</button>`
                    ).join('')}
                </div>
            </div>

            <label class="sw-style-sync-label">
                <input type="checkbox" class="sw-style-sync-bubble" ${prefs.syncBubbleColor ? 'checked' : ''} />
                <span>同步将角色主色用于伴生吐槽气泡代表色</span>
            </label>

            ${appearedRoles.length > 0 ? `
                <div class="sw-style-section">
                    <div class="sw-style-sec-title">✨ 本楼出场角色快捷调色芯片</div>
                    <div class="sw-style-chip-grid">
                        ${appearedRoles.map(r => {
                            const p = resolveRolePalette(r);
                            return `<button type="button" class="sw-role-chip ${this.selectedStyleRole === p.name ? 'is-selected' : ''}" data-pick-role="${esc(p.name)}" style="--chip-c1:${esc(p.c1 || '#38BDF8')};">
                                <span class="sw-role-chip-dot" style="background:${esc(p.c1 || '#38BDF8')};"></span>
                                <span>${esc(p.name)}</span>
                                <span class="sw-role-chip-tier">${esc(p.tier)}</span>
                            </button>`;
                        }).join('')}
                    </div>
                </div>
            ` : ''}

            <div class="sw-style-filter-row">
                <select class="sw-style-faction-sel">
                    <option value="__all__">全部阵营 (${allEntries.length})</option>
                    ${factions.map(f => `<option value="${esc(f.faction)}" ${this.selectedStyleFaction === f.faction ? 'selected' : ''}>${esc(f.faction)} (${f.count})</option>`).join('')}
                </select>
                <input type="text" class="sw-style-search" value="${esc(this.styleSearchQuery)}" placeholder="搜索角色名/别名…" />
            </div>

            <div class="sw-style-chip-grid sw-style-scroll-grid">
                ${filteredEntries.map(e => {
                    const p = resolveRolePalette(e.name);
                    return `<button type="button" class="sw-role-chip ${this.selectedStyleRole === p.name ? 'is-selected' : ''}" data-pick-role="${esc(p.name)}" style="--chip-c1:${esc(p.c1)};">
                        <span class="sw-role-chip-dot" style="background:${esc(p.c1)};"></span>
                        <span>${esc(p.name)}</span>
                        <span class="sw-role-chip-tier">${esc(p.tier)}</span>
                    </button>`;
                }).join('') || '<span style="font-size:11px; color:#64748b;">未找到匹配角色</span>'}
            </div>

            <div class="sw-style-editor-card">
                <div class="sw-style-editor-head">
                    <span>正在调色：<b>${esc(activePal.name)}</b> <small>(${esc(activePal.tier)} · ${esc(activePal.faction || '')})</small></span>
                    <button type="button" class="acu-opt-foot-btn" data-act="reset-role">恢复默认</button>
                </div>
                <div class="sw-style-preview-box">
                    <span class="sw-colored-span sw-tier-${esc(activePal.tier.toLowerCase())} sw-mode-${esc(activePal.renderMode)} sw-kind-dialogue" style="--sw-c1:${esc(activePal.c1)}; --sw-c2:${esc(activePal.c2)};">
                        ${esc(activePal.name)}：“这就是实时预览的白字彩边与微光质感。”
                    </span>
                </div>
                <div class="sw-style-pickers">
                    <label>主色 c1 <input type="color" class="sw-pick-c1" value="${esc(activePal.c1 || '#38BDF8')}" /></label>
                    <label>辅色 c2 <input type="color" class="sw-pick-c2" value="${esc(activePal.c2 || '#2563EB')}" /></label>
                    <select class="sw-pick-tier">
                        <option value="T0" ${activePal.tier === 'T0' ? 'selected' : ''}>T0 动态呼吸</option>
                        <option value="T1" ${activePal.tier === 'T1' ? 'selected' : ''}>T1 40%微光</option>
                        <option value="T2" ${activePal.tier === 'T2' ? 'selected' : ''}>T2 20%净光</option>
                    </select>
                </div>
            </div>
        `;

        drawer.querySelector('[data-act="close-style"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.styleOpen = false;
            this.mountOrUpdate();
        });

        drawer.querySelectorAll('[data-render-mode]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                setColorizerRenderMode(btn.dataset.renderMode);
                ProseColorizer.renderAllFloors();
                showToast(`已切换：${RENDER_MODE_META[btn.dataset.renderMode]?.label || ''}`);
                this.mountOrUpdate();
            });
        });

        drawer.querySelector('.sw-style-sync-bubble')?.addEventListener('change', (e) => {
            const p = getColorizerPrefs();
            userState.colorizerPrefs = { ...p, syncBubbleColor: e.target.checked };
            saveState();
            CommentRenderer.renderAllFloors();
            showToast(e.target.checked ? '已联动伴生气泡色' : '已取消气泡色联动');
        });

        const bindRoleChipClicks = (scopeEl) => {
            scopeEl.querySelectorAll('.sw-role-chip[data-pick-role]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.selectedStyleRole = btn.dataset.pickRole;
                    this.mountOrUpdate();
                });
            });
        };
        bindRoleChipClicks(drawer);

        drawer.querySelector('.sw-style-faction-sel')?.addEventListener('change', (e) => {
            this.selectedStyleFaction = e.target.value;
            this.mountOrUpdate();
        });

        // Update search results grid in-place so Android WebView virtual keyboard never drops focus mid-typing
        drawer.querySelector('.sw-style-search')?.addEventListener('input', (e) => {
            this.styleSearchQuery = String(e.target.value || '').trim();
            const grid = drawer.querySelector('.sw-style-scroll-grid');
            if (!grid) return;
            const q = this.styleSearchQuery.toLowerCase();
            const nextList = allEntries.filter(entry => {
                if (this.selectedStyleFaction !== '__all__' && entry.faction !== this.selectedStyleFaction) return false;
                if (q) {
                    return entry.name.toLowerCase().includes(q)
                        || (entry.fullName || '').toLowerCase().includes(q)
                        || entry.aliases.some(a => a.toLowerCase().includes(q));
                }
                return true;
            }).slice(0, 36);
            grid.innerHTML = nextList.map(entry => {
                const p = resolveRolePalette(entry.name);
                return `<button type="button" class="sw-role-chip ${this.selectedStyleRole === p.name ? 'is-selected' : ''}" data-pick-role="${esc(p.name)}" style="--chip-c1:${esc(p.c1)};">
                    <span class="sw-role-chip-dot" style="background:${esc(p.c1)};"></span>
                    <span>${esc(p.name)}</span>
                    <span class="sw-role-chip-tier">${esc(p.tier)}</span>
                </button>`;
            }).join('') || '<span style="font-size:11px; color:#64748b;">未找到匹配角色</span>';
            bindRoleChipClicks(grid);
        });

        const applyRolePatch = () => {
            const c1 = drawer.querySelector('.sw-pick-c1')?.value || activePal.c1;
            const c2 = drawer.querySelector('.sw-pick-c2')?.value || activePal.c2;
            const tier = drawer.querySelector('.sw-pick-tier')?.value || activePal.tier;
            setRoleColorOverride(activePal.name, { c1, c2, tier });
            ProseColorizer.renderAllFloors();
            if (getColorizerPrefs().syncBubbleColor) CommentRenderer.renderAllFloors();
            this.mountOrUpdate();
        };

        drawer.querySelector('.sw-pick-c1')?.addEventListener('change', applyRolePatch);
        drawer.querySelector('.sw-pick-c2')?.addEventListener('change', applyRolePatch);
        drawer.querySelector('.sw-pick-tier')?.addEventListener('change', applyRolePatch);

        drawer.querySelector('[data-act="reset-role"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            resetRoleColorOverride(activePal.name);
            ProseColorizer.renderAllFloors();
            if (getColorizerPrefs().syncBubbleColor) CommentRenderer.renderAllFloors();
            showToast(`已恢复 ${activePal.name} 默认配色`);
            this.mountOrUpdate();
        });

        return drawer;
    },
};
