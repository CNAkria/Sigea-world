// modules/inner_world_manager.js — Void Core / ACU Database dashboard & world-state injector

import { userState, saveState, getSTContext } from './storage.js';
import { FALLBACK_AVATAR, resolveAssetUrl } from './config.js';

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export const InnerWorldManager = {
    activeTableId: 'dashboard',
    isDashCollapsed: true,

    tableMapping: {
        protagonist: ['主角信息', '主角', '玩家', 'Player', 'Protagonist', '主控', '自我介绍', '人物卡', 'PC属性', '基础属性'],
        global: ['全局数据', '系统', '全局', 'System', 'Global', '世界设定', '世界观', '背景', '基础设置', '参数', '记录仪', '全局变量', '通用', '世界参量', '世界参数', 'World'],
        skills: ['技能', '能力', 'Skills', 'Abilities', '法术', '招式', '专长', '武学', '魔法', '战技', '天赋'],
        characters: ['重要人物', '重要实体', '人物', '角色', 'Characters', 'NPC', '关系', '好感度', '势力', '伙伴', '羁绊'],
        tasks: ['任务', '进度', 'Tasks', 'Quests', '剧本', '里程碑', '目标', '历程', '剧情推进', '当前目标', '成就'],
        inventory: ['背包', '物品', '资源', '物资', '装备', '仓库', '道具', 'Inventory', 'Items', 'Equipment', '财物', '商店'],
        log: ['日志', '历史', '记录', 'Log', 'History', '传记', '状态'],
        locations: ['地点', '环境', '地图', 'Locations', 'Map', 'Scene', '场景', '区域'],
    },

    getExternalDB() {
        if (typeof window === 'undefined') return null;
        try {
            const w = window.parent || window;
            const api = w.AutoCardUpdaterAPI || window.AutoCardUpdaterAPI;
            return api && typeof api.exportTableAsJson === 'function' ? api.exportTableAsJson() : null;
        } catch {
            return null;
        }
    },

    async saveToDB(tableData) {
        if (typeof window === 'undefined') return false;
        try {
            const w = window.parent || window;
            const api = w.AutoCardUpdaterAPI || window.AutoCardUpdaterAPI;
            if (api && typeof api.importTableAsJson === 'function') {
                return await api.importTableAsJson(JSON.stringify(tableData));
            }
        } catch (err) {
            console.warn('[Sigea world] saveToDB failed:', err);
        }
        return false;
    },

    findAllTablesByKeywords(externalData, keywords) {
        if (!externalData) return [];
        const matches = [];
        for (const id of Object.keys(externalData)) {
            const table = externalData[id];
            if (!table) continue;
            const name = String(table.name || id || '').toLowerCase();
            if (keywords.some(k => name.includes(k.toLowerCase()))) {
                matches.push(table);
            }
        }
        return matches;
    },

    runConsistencyCheck(db) {
        if (!db || userState.checkConsistency === false) return { warnings: new Set(), details: {} };
        const warnings = new Set();
        const indexedTables = [];
        const details = {};

        for (const id of Object.keys(db)) {
            const table = db[id];
            if (table?.content?.[0]) {
                const headers = table.content[0];
                const idx = headers.findIndex(h => String(h).includes('编码索引'));
                if (idx !== -1) {
                    const indices = new Set();
                    for (const r of table.content.slice(1)) {
                        if (r[idx]) indices.add(String(r[idx]).trim());
                    }
                    indexedTables.push({ id, name: table.name || id, indices, count: indices.size });
                }
            }
        }

        if (indexedTables.length > 1) {
            indexedTables.sort((a, b) => b.count - a.count);
            const base = indexedTables[0];
            for (const item of indexedTables.slice(1)) {
                const missing = [];
                for (const key of base.indices) {
                    if (!item.indices.has(key)) missing.push(key);
                }
                if (missing.length > 0) {
                    warnings.add(item.id);
                    details[item.id] = { missing, baseName: base.name };
                }
            }
        }
        return { warnings, details };
    },

    extractByRule(table, tableId, rule = 'kv', maxRows = 30, priorityKeys = [], preferredCol = -1) {
        if (!table || !Array.isArray(table.content) || table.content.length === 0) return null;
        const content = table.content.filter(row => Array.isArray(row) && row.length > 0);
        if (content.length === 0) return null;

        const headers = (content[0] || []).map(h => (h === null || h === undefined ? '' : String(h).trim()));
        const junkKeywords = ['id', '序号', 'index', 'idx', 'no', 'guid', 'uid', 'time', '更新', '创建', 'uuid', '__v', 'null', 'undefined', '编码索引', '索引', 'key'];

        if (rule === 'kv') {
            const dataRow = content[1];
            if (!dataRow) return null;
            const items = headers.map((h, i) => ({
                key: h,
                value: dataRow[i] === null || dataRow[i] === undefined ? '-' : String(dataRow[i]).trim(),
                tableId,
                rowIndex: 0,
                colIndex: i,
            })).filter(it => {
                const isPriority = priorityKeys.includes(it.key);
                return it.key && it.key !== 'null' && it.key !== 'undefined' && !it.key.includes('__') &&
                    (isPriority || !junkKeywords.some(k => it.key.toLowerCase().includes(k)));
            });

            if (priorityKeys.length > 0) {
                const prioritized = priorityKeys.map(pk => items.find(it => it.key === pk)).filter(Boolean);
                const others = items.filter(it => !priorityKeys.includes(it.key));
                return [...prioritized, ...others].slice(0, maxRows);
            }
            return items.slice(0, maxRows);
        }

        if (rule === 'capsule') {
            let nameIdx = headers.findIndex(h => h && /名称|名字|name|人物|角色|技能|物品|道具|描述|核心|标题/i.test(h));
            if (nameIdx === -1 && preferredCol >= 0 && preferredCol < headers.length) nameIdx = preferredCol;
            if (nameIdx === -1) {
                const firstCol = (headers[0] || '').toLowerCase();
                const isJunk = junkKeywords.some(k => firstCol.includes(k)) && !priorityKeys.includes(headers[0]);
                nameIdx = (isJunk || /^\d+$/.test(String(content[1]?.[0] || ''))) ? 1 : 0;
            }
            if (nameIdx >= headers.length) nameIdx = 0;

            return content.slice(1, maxRows).map((row, rIdx) => {
                const key = row[nameIdx] === null || row[nameIdx] === undefined ? '' : String(row[nameIdx]).trim();
                const detail = row.map((c, i) => {
                    if (i === nameIdx) return null;
                    const isPriority = priorityKeys.includes(headers[i]);
                    if (!headers[i] || (!isPriority && junkKeywords.some(k => headers[i].toLowerCase().includes(k)))) return null;
                    if (c === null || c === undefined || c === '' || c === '0' || c === '-') return null;
                    return `${headers[i]}: ${String(c).trim()}`;
                }).filter(Boolean).join(' | ');
                return { key, value: detail || key, tableId, rowIndex: rIdx, colIndex: nameIdx };
            }).filter(it => it.key && it.key !== 'null' && it.key !== 'undefined' && it.key !== '-' && it.key !== '0');
        }
        return null;
    },

    renderCard(title, icon, contentHtml, color = 'var(--sw-accent)', hasWarning = false, warningDetail = '') {
        return `
            <div class="sw-iw-card" style="border-left:3px solid ${color}; border-color:${hasWarning ? '#f43f5e' : 'rgba(255,255,255,0.1)'};">
                <div class="sw-iw-card-head">
                    <span style="color:${color}; font-weight:600;"><i class="${icon}"></i> ${escapeHtml(title)}</span>
                    ${hasWarning ? `<span title="数据一致性警告：基准 [${escapeHtml(warningDetail)}]" style="color:#f43f5e;"><i class="fa-solid fa-triangle-exclamation"></i></span>` : ''}
                </div>
                <div class="sw-iw-card-body">${contentHtml}</div>
            </div>
        `;
    },

    renderSlot(title, icon, info, rule = 'kv', color = 'var(--sw-accent)', slotId = '', hasWarning = false, warningDetail = '') {
        if (!info || info.length === 0) return '';
        let contentHtml = '';
        if (rule === 'kv') {
            contentHtml = `<div class="sw-iw-kv-grid">${info.map(it => `
                <div class="sw-iw-kv-item" data-slot="${slotId}" data-table-id="${escapeHtml(it.tableId)}" data-row-index="${it.rowIndex}" data-col-index="${it.colIndex}" data-title="${escapeHtml(it.key)}" data-val="${escapeHtml(it.value)}">
                    <div class="sw-iw-kv-key">${escapeHtml(it.key)}</div>
                    <div class="sw-iw-kv-val" style="color:${color};">${escapeHtml(it.value)}</div>
                </div>`).join('')}</div>`;
        } else {
            contentHtml = `<div class="sw-iw-capsule-wrap">${info.map(it => `
                <button type="button" class="sw-iw-capsule sw-iw-pop-trigger" data-slot="${slotId}" data-table-id="${escapeHtml(it.tableId)}" data-row-index="${it.rowIndex}" data-col-index="${it.colIndex}" data-title="${escapeHtml(it.key)}" data-val="${escapeHtml(it.value)}" style="border-left-color:${color};">
                    ${escapeHtml(it.key)}
                </button>`).join('')}</div>`;
        }
        return this.renderCard(title, icon, contentHtml, color, hasWarning, warningDetail);
    },

    renderDashboard(externalData) {
        const db = externalData || this.getExternalDB();
        if (!db) {
            return `<div class="sw-empty-box">未检测到 ACU 酒馆数据库扩展数据（AutoCardUpdaterAPI 离线）。</div>`;
        }

        const { warnings, details } = this.runConsistencyCheck(db);
        const slots = [
            { id: 'core', title: '核心状态', icon: 'fa-solid fa-user-shield', kw: this.tableMapping.protagonist, rule: 'kv', color: '#38bdf8' },
            {
                id: 'world',
                title: '世界参数',
                icon: 'fa-solid fa-microchip',
                kw: this.tableMapping.global,
                rule: 'kv',
                color: '#94a3b8',
                priority: ['当前主要地区', '当前次要地区', '当前详细地点', '上轮场景时间', '经过的时间', '当前时间'],
            },
            { id: 'characters', title: '重要人物', icon: 'fa-solid fa-user-tag', kw: this.tableMapping.characters, rule: 'capsule', color: '#c084fc', preferredCol: 1 },
            { id: 'skills', title: '战技与能力', icon: 'fa-solid fa-bolt-lightning', kw: this.tableMapping.skills, rule: 'capsule', color: '#f43f5e', preferredCol: 1 },
            { id: 'items', title: '物品清单', icon: 'fa-solid fa-boxes-stacked', kw: this.tableMapping.inventory, rule: 'capsule', color: '#f59e0b', preferredCol: 1 },
            { id: 'tasks', title: '当前目标', icon: 'fa-solid fa-scroll', kw: this.tableMapping.tasks, rule: 'capsule', color: '#10b981', preferredCol: 1 },
            { id: 'locations', title: '地理环境', icon: 'fa-solid fa-map-location-dot', kw: this.tableMapping.locations, rule: 'capsule', color: '#60a5fa', preferredCol: 1 },
        ];

        let slotHtml = '';
        for (const slot of slots) {
            let targetId = null;
            for (const k of slot.kw) {
                targetId = Object.keys(db).find(id => {
                    const tn = String(db[id]?.name || id).toLowerCase();
                    const kl = k.toLowerCase();
                    return tn === kl || tn === `${kl}表` || tn === `${kl}表格`;
                });
                if (targetId) break;
            }
            if (!targetId) {
                for (const k of slot.kw) {
                    targetId = Object.keys(db).find(id => String(db[id]?.name || id).toLowerCase().includes(k.toLowerCase()));
                    if (targetId) break;
                }
            }

            if (targetId && db[targetId]) {
                const info = this.extractByRule(db[targetId], targetId, slot.rule, 30, slot.priority || [], slot.preferredCol);
                if (info && info.length > 0) {
                    const hasWarn = warnings.has(targetId);
                    slotHtml += this.renderSlot(slot.title, slot.icon, info, slot.rule, slot.color, slot.id, hasWarn, hasWarn ? details[targetId].baseName : '');
                }
            }
        }

        return slotHtml || `<div class="sw-empty-box">ACU 数据库已连接，但暂无可展示的表项。</div>`;
    },

    renderSingleTable(tableId, table) {
        if (!table || !Array.isArray(table.content) || table.content.length < 2) {
            return `<div class="sw-empty-box">该数据表暂无记录。</div>`;
        }
        const headers = table.content[0] || [];
        const rows = table.content.slice(1);
        return rows.map((row, rowIndex) => {
            const fields = row.map((cell, colIndex) => {
                if (colIndex === 0 || cell === null || cell === undefined || cell === '' || cell === '-') return '';
                const h = headers[colIndex] || `字段_${colIndex}`;
                return `<div class="sw-iw-row-field">
                    <span class="sw-iw-row-label">${escapeHtml(h)}</span>
                    <button type="button" class="sw-iw-cell-btn" data-table-id="${escapeHtml(tableId)}" data-row-index="${rowIndex}" data-col-index="${colIndex}" data-header="${escapeHtml(h)}" data-val="${escapeHtml(cell)}">${escapeHtml(cell)}</button>
                </div>`;
            }).filter(Boolean).join('');
            return `<div class="sw-iw-card">
                <div class="sw-iw-card-head"><span>节点 #${escapeHtml(row[0] || (rowIndex + 1))}</span></div>
                <div class="sw-iw-card-body">${fields || '<span class="sw-muted">空行</span>'}</div>
            </div>`;
        }).join('');
    },

    renderDashboardOnly(container, showStatusMethod, promptFn = null) {
        if (!container) return false;
        const externalData = this.getExternalDB();
        if (!externalData) {
            container.innerHTML = '';
            container.style.display = 'none';
            return false;
        }

        const dashHtml = this.renderDashboard(externalData);
        const isCollapsed = this.isDashCollapsed;
        const styleMode = userState.dashboardStyle || 'modern';
        const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);

        let avatarUrl = fallbackUrl;
        try {
            const ctx = getSTContext();
            const ch = ctx?.characters?.[ctx?.characterId];
            if (ch?.avatar) {
                avatarUrl = `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}`;
            }
        } catch {
            avatarUrl = fallbackUrl;
        }

        container.style.display = 'block';
        container.setAttribute('translate', 'no');
        container.classList.add('notranslate');

        const html = `
            <div class="sw-embedded-dash sw-dash-${escapeHtml(styleMode)}">
                <div class="sw-dash-trigger" role="button" tabindex="0">
                    <div class="sw-dash-left">
                        <img class="sw-dash-avatar" src="${escapeHtml(avatarUrl)}" alt="Core" />
                        <div>
                            <div class="sw-dash-title">虚空核心 · ACU 状态看板</div>
                            <div class="sw-dash-sub">${isCollapsed ? '点击展开实时数据库摘要' : `主题: ${escapeHtml(styleMode)}`}</div>
                        </div>
                    </div>
                    <i class="fa-solid ${isCollapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i>
                </div>
                <div class="sw-dash-content" style="display:${isCollapsed ? 'none' : 'block'};">
                    ${dashHtml}
                </div>
            </div>
        `;

        if (container.dataset.lastHtml === html) return true;
        container.innerHTML = html;
        container.dataset.lastHtml = html;

        const img = container.querySelector('.sw-dash-avatar');
        if (img) {
            img.addEventListener('error', () => {
                if (img.src !== fallbackUrl) img.src = fallbackUrl;
            });
        }

        const trigger = container.querySelector('.sw-dash-trigger');
        if (trigger) {
            trigger.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.isDashCollapsed = !this.isDashCollapsed;
                this.renderDashboardOnly(container, showStatusMethod, promptFn);
            });
        }

        this.bindInteractiveCells(container, showStatusMethod, promptFn);
        return true;
    },

    render(container, showStatusMethod, promptFn = null) {
        if (!container) return;
        const externalData = this.getExternalDB();
        const tableIds = externalData
            ? Object.keys(externalData).filter(id => id && !['meta', 'mate', 'null', 'undefined'].includes(id) && externalData[id]?.content)
            : [];

        if (this.activeTableId !== 'dashboard' && !tableIds.includes(this.activeTableId)) {
            this.activeTableId = 'dashboard';
        }

        const tabsHtml = [
            `<button type="button" class="sw-pill-btn ${this.activeTableId === 'dashboard' ? 'active' : ''}" data-iw-tab="dashboard">总览</button>`,
            ...tableIds.map(id => `<button type="button" class="sw-pill-btn ${this.activeTableId === id ? 'active' : ''}" data-iw-tab="${escapeHtml(id)}">${escapeHtml(externalData[id].name || id)}</button>`),
        ].join('');

        const bodyHtml = this.activeTableId === 'dashboard'
            ? this.renderDashboard(externalData)
            : this.renderSingleTable(this.activeTableId, externalData?.[this.activeTableId]);

        container.innerHTML = `
            <div class="sw-iw-wrap">
                <div class="sw-iw-toolbar">
                    <span class="sw-badge ${externalData ? 'is-ok' : ''}">${externalData ? 'ACU 已连接' : 'ACU 离线'}</span>
                    <div class="sw-iw-toolbar-actions">
                        <label class="sw-inline-check"><input type="checkbox" id="sw-iw-inject-dash" ${userState.injectDashboard ? 'checked' : ''} /> 嵌入楼末看板</label>
                        <button type="button" class="sw-btn-sm" id="sw-iw-sync-btn" title="将表变量同步至酒馆"><i class="fa-solid fa-bolt"></i> 同步</button>
                        <button type="button" class="sw-btn-sm" id="sw-iw-refresh-btn" title="刷新"><i class="fa-solid fa-rotate"></i></button>
                    </div>
                </div>
                <div class="sw-pill-row">${tabsHtml}</div>
                <div class="sw-iw-content">${bodyHtml}</div>
            </div>
        `;

        container.querySelectorAll('[data-iw-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.activeTableId = btn.dataset.iwTab;
                this.render(container, showStatusMethod, promptFn);
            });
        });

        const injectCb = container.querySelector('#sw-iw-inject-dash');
        if (injectCb) {
            injectCb.addEventListener('change', () => {
                userState.injectDashboard = injectCb.checked;
                saveState();
                showStatusMethod?.(userState.injectDashboard ? '已开启楼末 ACU 状态看板注入' : '已关闭楼末 ACU 状态看板注入');
            });
        }

        const refreshBtn = container.querySelector('#sw-iw-refresh-btn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
                this.render(container, showStatusMethod, promptFn);
                showStatusMethod?.('已刷新 ACU 数据库视图');
            });
        }

        const syncBtn = container.querySelector('#sw-iw-sync-btn');
        if (syncBtn) {
            syncBtn.addEventListener('click', async () => {
                const res = await this.syncToSillyTavern(this.getExternalDB());
                showStatusMethod?.(res.count > 0 ? `已同步 ${res.count} 个 ACU 变量到酒馆` : '未发现可同步的键值对');
            });
        }

        this.bindInteractiveCells(container, showStatusMethod, promptFn);
    },

    bindInteractiveCells(container, showStatusMethod, promptFn = null) {
        container.querySelectorAll('.sw-iw-pop-trigger').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const title = btn.dataset.title || '';
                const val = btn.dataset.val || '';
                showStatusMethod?.(`${title}：${val}`);
            });
        });

        container.querySelectorAll('.sw-iw-cell-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const { tableId, rowIndex, colIndex, header, val } = btn.dataset;
                const modalPrompt = typeof promptFn === 'function'
                    ? promptFn
                    : (typeof window !== 'undefined' && typeof window.SigeaWorld?.UIManager?.promptModal === 'function'
                        ? (opts) => window.SigeaWorld.UIManager.promptModal(opts)
                        : null);
                if (!modalPrompt) {
                    showStatusMethod?.('当前环境未挂载编辑弹窗，请在面板内打开编辑。');
                    return;
                }
                const next = await modalPrompt({
                    title: `编辑字段 · ${header}`,
                    placeholder: '输入新的字段值…',
                    defaultValue: val || '',
                    multiline: true,
                });
                if (next === null) return;
                const db = this.getExternalDB();
                if (db?.[tableId]?.content?.[Number(rowIndex) + 1]) {
                    db[tableId].content[Number(rowIndex) + 1][Number(colIndex)] = next;
                    await this.saveToDB(db);
                    btn.textContent = next;
                    btn.dataset.val = next;
                    showStatusMethod?.(`已更新字段 ${header}`);
                }
            });
        });
    },

    async syncToSillyTavern(externalData) {
        if (!externalData) return { count: 0 };
        const ctx = getSTContext();
        const execCmd = ctx?.executeSlashCommandsWithOptions || ctx?.executeSlashCommands || (typeof window !== 'undefined' ? window.executeSlashCommands : null);
        if (typeof execCmd !== 'function') return { count: 0 };

        let count = 0;
        const tables = [
            ...this.findAllTablesByKeywords(externalData, this.tableMapping.protagonist),
            ...this.findAllTablesByKeywords(externalData, this.tableMapping.skills),
        ];
        for (const t of tables) {
            const items = this.extractByRule(t, t.name || 't', 'kv', 25) || [];
            for (const it of items) {
                if (it.key && it.value && it.value !== '-' && it.key.length < 20 && it.value.length < 100 && !/[\s|]/.test(it.key)) {
                    try {
                        await execCmd(`/setvar ${it.key} ${it.value}`);
                        count += 1;
                    } catch {
                        // Ignore
                    }
                }
            }
        }
        return { count };
    },

    /**
     * Compact text summary of ACU database state for prompt injection.
     */
    getSummaryContext() {
        const db = this.getExternalDB();
        if (!db) return '';

        const slots = [
            { title: 'Protagonist Status', kw: this.tableMapping.protagonist, rule: 'kv' },
            { title: 'World Environment', kw: this.tableMapping.global, rule: 'kv' },
            { title: 'Active Characters', kw: this.tableMapping.characters, rule: 'capsule', preferredCol: 1 },
            { title: 'Inventory/Items', kw: this.tableMapping.inventory, rule: 'capsule', preferredCol: 1 },
            { title: 'Current Tasks', kw: this.tableMapping.tasks, rule: 'capsule', preferredCol: 1 },
        ];

        const lines = ['[ACU 虚空核心实时状态摘要]'];
        let hasData = false;

        for (const slot of slots) {
            let targetId = null;
            for (const k of slot.kw) {
                targetId = Object.keys(db).find(id => String(db[id]?.name || id).toLowerCase().includes(k.toLowerCase()));
                if (targetId) break;
            }
            if (targetId && db[targetId]) {
                const info = this.extractByRule(db[targetId], targetId, slot.rule, 12, [], slot.preferredCol);
                if (info && info.length > 0) {
                    hasData = true;
                    lines.push(`### ${slot.title}`);
                    if (slot.rule === 'kv') {
                        info.forEach(i => lines.push(`- ${i.key}: ${i.value}`));
                    } else {
                        lines.push(`- ${info.map(i => i.value).join('；')}`);
                    }
                }
            }
        }

        return hasData ? lines.join('\n') : '';
    },
};
