// modules/ui_manager.js — Dual-platform Luker topbar / PC sidebar entry, centered obsidian modal, 5 tabs & sub-modals

import {
    FALLBACK_AVATAR,
    EXTENSION_VERSION,
    resolveAssetUrl,
    DEFAULT_EXCLUSION_TAGS,
} from './config.js';
import {
    userState,
    saveState,
    saveChat,
    panelChatHistory,
    switchPersonaState,
} from './storage.js';
import {
    getAllPersonas,
    getActivePersona,
    getPersonaAvatarUrl,
    isStatModeEnabledFor,
    importWorldbookPersona,
    saveCustomPersona,
    deleteUserPersona,
    compressImageFileToDataUrl,
} from './persona.js';
import {
    discoverWorldbooks,
    ensureWorldNamesLoaded,
    listBookEntriesForImport,
    resolvePersonaProfile,
    resolveSelectedExtraEntries,
    clearWorldbookCache,
    getUserPersona,
} from './worldbook_bridge.js';
import {
    purifyMessage,
    getPurifiedChatContext,
    extractSceneAnchors,
    PurifierPresets,
} from './purifier.js';
import { assistantManager } from './assistant_manager.js';
import { EntityManager } from './entity_manager.js';
import { InnerWorldManager } from './inner_world_manager.js';
import { AudioSys } from './audio.js';
import { UpdateManager } from './update_manager.js';

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isMobileViewport() {
    if (typeof window === 'undefined') return false;
    return window.innerWidth <= 820 || Boolean(window.LukerAndroid);
}

export const UIManager = {
    isOpen: false,
    activeTab: 'chat',
    personaFilterGroup: '全部',
    personaSearch: '',
    currentWorldbookStatus: null,
    viewportCleanup: null,
    toastTimer: null,
    isDragged: false,
    customAvatarDraft: '',

    async init() {
        if (typeof document === 'undefined') return;
        this.mountTopbarEntry();
        this.mountWandMenuEntry();
        await this.mountSettingsDrawer();
        this.mountFloatingOrb();
        this.mountModalSkeleton();
        this.bindViewportHandlers();
        this.applyThemeAccent();
        await this.refreshWorldbookStatus();
    },

    destroy() {
        if (typeof document === 'undefined') return;
        document.getElementById('sigea-world-drawer')?.remove();
        document.getElementById('sigea-world-wand-btn')?.remove();
        document.getElementById('sigea-world-settings')?.remove();
        document.getElementById('sigea-world-floating-orb')?.remove();
        document.getElementById('sigea-world-modal-backdrop')?.remove();
        document.getElementById('sigea-world-submodal-backdrop')?.remove();
        document.querySelectorAll('.sigea-floor-trigger-btn, .sigea-world-comment-card, .sigea-embedded-dashboard-container').forEach(el => el.remove());
        if (this.viewportCleanup) {
            this.viewportCleanup();
            this.viewportCleanup = null;
        }
        if (this.toastTimer) {
            clearTimeout(this.toastTimer);
            this.toastTimer = null;
        }
    },

    // --- 1. Native Dual-Platform Entry Points ---
    mountTopbarEntry() {
        const holder = document.getElementById('top-settings-holder');
        if (!holder || document.getElementById('sigea-world-drawer')) return;

        const drawer = document.createElement('div');
        drawer.id = 'sigea-world-drawer';
        drawer.className = 'drawer sigea-world-topbar-drawer';
        drawer.innerHTML = `
            <div class="drawer-toggle">
                <div id="sigea-world-topbar-btn" class="drawer-icon fa-solid fa-compass fa-fw closedIcon interactable" title="Sigea world" role="button" tabindex="0"></div>
            </div>
        `;

        const rightNav = document.getElementById('rightNavHolder');
        if (rightNav && rightNav.parentElement === holder) {
            holder.insertBefore(drawer, rightNav);
        } else {
            holder.appendChild(drawer);
        }

        const btn = drawer.querySelector('#sigea-world-topbar-btn');
        if (btn) {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleModal();
            });
            btn.addEventListener('contextmenu', (e) => e.preventDefault());
        }
    },

    mountWandMenuEntry() {
        const menu = document.getElementById('extensionsMenu');
        if (!menu || document.getElementById('sigea-world-wand-btn')) return;

        const item = document.createElement('div');
        item.id = 'sigea-world-wand-btn';
        item.className = 'list-group-item flex-container flexGap5 interactable';
        item.setAttribute('tabindex', '0');
        item.innerHTML = `<i class="fa-solid fa-compass"></i><span>Sigea world</span>`;
        item.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.openModal();
        });
        menu.appendChild(item);
    },

    async mountSettingsDrawer() {
        const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
        if (!container || document.getElementById('sigea-world-settings')) return;

        let html = '';
        try {
            const resp = await fetch(resolveAssetUrl('settings.html'));
            if (resp.ok) html = await resp.text();
        } catch {
            // Fallback inline drawer if settings.html fetch fails
        }

        if (!html) {
            html = `
                <div id="sigea-world-settings" class="inline-drawer">
                    <div class="inline-drawer-toggle inline-drawer-header">
                        <b>Sigea world</b>
                        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                    </div>
                    <div class="inline-drawer-content">
                        <div class="sw-st-drawer-body">
                            <button type="button" id="sw-st-open-panel" class="menu_button">打开 Sigea world 面板</button>
                        </div>
                    </div>
                </div>
            `;
        }

        const wrapper = document.createElement('div');
        wrapper.innerHTML = html.trim();
        const node = wrapper.firstElementChild;
        if (!node) return;
        container.appendChild(node);

        this.bindSettingsDrawerEvents(node);
        this.syncSettingsDrawerValues();
    },

    bindSettingsDrawerEvents(root) {
        root.querySelector('#sw-st-open-panel')?.addEventListener('click', () => this.openModal());
        root.querySelector('#sw-st-manual-comment')?.addEventListener('click', () => assistantManager.manualComment());
        root.querySelector('#sw-st-check-update')?.addEventListener('click', () => UpdateManager.checkUpdate(false));

        const freqInput = root.querySelector('#sw-st-comment-freq');
        const freqVal = root.querySelector('#sw-st-freq-val');
        if (freqInput) {
            freqInput.addEventListener('input', () => {
                userState.commentFrequency = parseInt(freqInput.value, 10) || 0;
                if (freqVal) freqVal.textContent = `${userState.commentFrequency}%`;
                saveState();
            });
        }

        const orbCb = root.querySelector('#sw-st-show-orb');
        if (orbCb) {
            orbCb.addEventListener('change', () => {
                userState.hideAvatar = !orbCb.checked;
                saveState();
                this.syncFloatingOrbVisibility();
            });
        }

        const dashCb = root.querySelector('#sw-st-inject-dash');
        if (dashCb) {
            dashCb.addEventListener('change', () => {
                userState.injectDashboard = dashCb.checked;
                saveState();
                this.injectEmbeddedDashboard();
            });
        }

        const entityCb = root.querySelector('#sw-st-entity-enabled');
        if (entityCb) {
            entityCb.addEventListener('change', async () => {
                if (entityCb.checked) {
                    userState.entityEnabled = true;
                    saveState();
                    const res = await EntityManager.updateWorldbook();
                    this.showToast(res === 'success' ? '实体化条目已写入当前世界书' : `实体化状态：${res}`, res === 'success' ? 'success' : 'warning');
                } else {
                    await EntityManager.disableEntity();
                    this.showToast('实体化已关闭，已清理注入词条', 'info');
                }
            });
        }
    },

    syncSettingsDrawerValues() {
        const root = document.getElementById('sigea-world-settings');
        if (!root) return;
        const verEl = root.querySelector('#sw-st-version');
        if (verEl) verEl.textContent = `v${UpdateManager.localVersion || EXTENSION_VERSION}`;
        const freqInput = root.querySelector('#sw-st-comment-freq');
        const freqVal = root.querySelector('#sw-st-freq-val');
        if (freqInput) freqInput.value = String(userState.commentFrequency ?? 30);
        if (freqVal) freqVal.textContent = `${userState.commentFrequency ?? 30}%`;
        const orbCb = root.querySelector('#sw-st-show-orb');
        if (orbCb) orbCb.checked = userState.hideAvatar === false;
        const dashCb = root.querySelector('#sw-st-inject-dash');
        if (dashCb) dashCb.checked = Boolean(userState.injectDashboard);
        const entityCb = root.querySelector('#sw-st-entity-enabled');
        if (entityCb) entityCb.checked = userState.entityEnabled === true;
    },

    // --- 2. Optional Minimalist 42px Floating Orb (Hidden by Default) ---
    mountFloatingOrb() {
        if (document.getElementById('sigea-world-floating-orb')) return;
        const orb = document.createElement('button');
        orb.type = 'button';
        orb.id = 'sigea-world-floating-orb';
        orb.setAttribute('translate', 'no');
        orb.className = 'notranslate sw-floating-orb';
        orb.title = '打开 Sigea world';
        orb.innerHTML = `<img class="sw-orb-img" src="${escapeHtml(getPersonaAvatarUrl(getActivePersona()))}" alt="Sigea world" />`;

        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;
        let moved = false;

        orb.addEventListener('pointerdown', (e) => {
            startX = e.clientX;
            startY = e.clientY;
            const rect = orb.getBoundingClientRect();
            origLeft = rect.left;
            origTop = rect.top;
            moved = false;
            orb.setPointerCapture?.(e.pointerId);
        });
        orb.addEventListener('pointermove', (e) => {
            if (!orb.hasPointerCapture?.(e.pointerId)) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (Math.abs(dx) > 5 || Math.abs(dy) > 5) moved = true;
            if (moved) {
                const nextL = Math.max(8, Math.min(window.innerWidth - 50, origLeft + dx));
                const nextT = Math.max(8, Math.min(window.innerHeight - 50, origTop + dy));
                orb.style.left = `${nextL}px`;
                orb.style.top = `${nextT}px`;
                orb.style.right = 'auto';
                orb.style.bottom = 'auto';
            }
        });
        orb.addEventListener('pointerup', (e) => {
            orb.releasePointerCapture?.(e.pointerId);
            if (!moved) {
                this.toggleModal();
            } else {
                userState.posLeft = parseInt(orb.style.left, 10) || null;
                userState.posTop = parseInt(orb.style.top, 10) || null;
                saveState();
            }
        });
        orb.addEventListener('contextmenu', (e) => e.preventDefault());

        const img = orb.querySelector('.sw-orb-img');
        img?.addEventListener('error', () => {
            const fb = resolveAssetUrl(FALLBACK_AVATAR);
            if (img.src !== fb) img.src = fb;
        });

        if (typeof userState.posLeft === 'number' && typeof userState.posTop === 'number') {
            orb.style.left = `${Math.max(8, Math.min(window.innerWidth - 50, userState.posLeft))}px`;
            orb.style.top = `${Math.max(8, Math.min(window.innerHeight - 50, userState.posTop))}px`;
            orb.style.right = 'auto';
            orb.style.bottom = 'auto';
        }

        document.body.appendChild(orb);
        this.syncFloatingOrbVisibility();
    },

    syncFloatingOrbVisibility() {
        const orb = document.getElementById('sigea-world-floating-orb');
        if (!orb) return;
        orb.style.display = userState.hideAvatar === false ? 'flex' : 'none';
        const img = orb.querySelector('.sw-orb-img');
        if (img) img.src = getPersonaAvatarUrl(getActivePersona(), 'normal');
    },

    updateOrbEmotion(emotion = 'normal') {
        const img = document.querySelector('#sigea-world-floating-orb .sw-orb-img');
        if (img) img.src = getPersonaAvatarUrl(getActivePersona(), emotion);
        const headerAvatar = document.querySelector('#sw-header-avatar');
        if (headerAvatar) headerAvatar.src = getPersonaAvatarUrl(getActivePersona(), emotion);
    },

    // --- 3. Centered Obsidian Frosted-Glass Modal ---
    mountModalSkeleton() {
        if (document.getElementById('sigea-world-modal-backdrop')) return;

        const backdrop = document.createElement('div');
        backdrop.id = 'sigea-world-modal-backdrop';
        backdrop.setAttribute('translate', 'no');
        backdrop.className = 'notranslate sw-modal-backdrop';
        backdrop.style.display = 'none';

        backdrop.innerHTML = `
            <div id="sigea-world-panel" class="sw-modal-panel" role="dialog" aria-modal="true" aria-label="Sigea world">
                <div class="sw-modal-header" id="sw-drag-handle">
                    <div class="sw-header-identity">
                        <img id="sw-header-avatar" class="sw-header-avatar" src="${escapeHtml(getPersonaAvatarUrl(getActivePersona()))}" alt="" />
                        <div class="sw-header-titles">
                            <div class="sw-header-name-row">
                                <span id="sw-header-name">${escapeHtml(getActivePersona().name)}</span>
                                <span id="sw-wb-badge" class="sw-wb-badge">加载中</span>
                            </div>
                            <div id="sw-header-sub" class="sw-header-sub">${escapeHtml(getActivePersona().title || 'Sigea world')}</div>
                        </div>
                    </div>
                    <div class="sw-header-controls">
                        <button type="button" class="sw-icon-btn" id="sw-btn-quick-comment" title="吐槽当前最新楼层"><i class="fa-solid fa-comment-dots"></i></button>
                        <button type="button" class="sw-icon-btn" id="sw-btn-recenter" title="窗口归位居中"><i class="fa-solid fa-crosshairs"></i></button>
                        <button type="button" class="sw-icon-btn" id="sw-btn-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                </div>
                <div id="sw-toast-bar" class="sw-toast-bar" style="display:none;"></div>
                <div class="sw-tab-bar" role="tablist">
                    <button type="button" class="sw-tab-btn active" data-tab="chat">💬 互动</button>
                    <button type="button" class="sw-tab-btn" data-tab="persona">🎭 角色</button>
                    <button type="button" class="sw-tab-btn" data-tab="tools">🧰 战术</button>
                    <button type="button" class="sw-tab-btn" data-tab="memory">🧠 记忆</button>
                    <button type="button" class="sw-tab-btn" data-tab="settings">⚙️ 设置</button>
                </div>
                <div id="sw-tab-body" class="sw-tab-body"></div>
            </div>
        `;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) this.closeModal();
        });
        backdrop.addEventListener('contextmenu', (e) => {
            if (e.target.closest('button, .sw-tab-btn, .sw-icon-btn, .sw-persona-card')) {
                e.preventDefault();
            }
        });

        document.body.appendChild(backdrop);

        backdrop.querySelector('#sw-btn-close')?.addEventListener('click', () => this.closeModal());
        backdrop.querySelector('#sw-btn-quick-comment')?.addEventListener('click', () => assistantManager.manualComment());
        backdrop.querySelector('#sw-btn-recenter')?.addEventListener('click', () => this.recenterPanel());

        backdrop.querySelectorAll('.sw-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                this.activeTab = btn.dataset.tab;
                backdrop.querySelectorAll('.sw-tab-btn').forEach(b => b.classList.toggle('active', b === btn));
                this.renderActiveTab();
            });
        });

        const headerAvatar = backdrop.querySelector('#sw-header-avatar');
        headerAvatar?.addEventListener('error', () => {
            const fb = resolveAssetUrl(FALLBACK_AVATAR);
            if (headerAvatar.src !== fb) headerAvatar.src = fb;
        });

        this.bindDesktopDrag(backdrop.querySelector('#sw-drag-handle'), backdrop.querySelector('#sigea-world-panel'));
    },

    bindDesktopDrag(handle, panel) {
        if (!handle || !panel) return;
        let dragging = false;
        let startX = 0;
        let startY = 0;
        let startLeft = 0;
        let startTop = 0;

        handle.addEventListener('pointerdown', (e) => {
            if (isMobileViewport()) return;
            if (e.target.closest('button')) return;
            dragging = true;
            const rect = panel.getBoundingClientRect();
            startX = e.clientX;
            startY = e.clientY;
            startLeft = rect.left;
            startTop = rect.top;
            panel.style.position = 'fixed';
            panel.style.left = `${rect.left}px`;
            panel.style.top = `${rect.top}px`;
            panel.style.margin = '0';
            panel.style.transform = 'none';
            this.isDragged = true;
            handle.setPointerCapture?.(e.pointerId);
        });

        handle.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const nextL = Math.max(8, Math.min(window.innerWidth - 120, startLeft + (e.clientX - startX)));
            const nextT = Math.max(8, Math.min(window.innerHeight - 80, startTop + (e.clientY - startY)));
            panel.style.left = `${nextL}px`;
            panel.style.top = `${nextT}px`;
        });

        handle.addEventListener('pointerup', (e) => {
            dragging = false;
            handle.releasePointerCapture?.(e.pointerId);
        });
    },

    recenterPanel() {
        const panel = document.getElementById('sigea-world-panel');
        if (!panel) return;
        panel.style.position = '';
        panel.style.left = '';
        panel.style.top = '';
        panel.style.margin = '';
        panel.style.transform = '';
        this.isDragged = false;
        this.updateViewportMetrics();
    },

    bindViewportHandlers() {
        if (typeof window === 'undefined') return;
        const onResize = () => this.updateViewportMetrics();
        window.addEventListener('resize', onResize, { passive: true });
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', onResize, { passive: true });
            window.visualViewport.addEventListener('scroll', onResize, { passive: true });
        }
        this.viewportCleanup = () => {
            window.removeEventListener('resize', onResize);
            if (window.visualViewport) {
                window.visualViewport.removeEventListener('resize', onResize);
                window.visualViewport.removeEventListener('scroll', onResize);
            }
        };
    },

    updateViewportMetrics() {
        const backdrop = document.getElementById('sigea-world-modal-backdrop');
        const panel = document.getElementById('sigea-world-panel');
        if (!backdrop || !panel) return;

        const vv = window.visualViewport;
        if (vv) {
            backdrop.style.height = `${Math.round(vv.height)}px`;
            backdrop.style.top = `${Math.round(vv.offsetTop)}px`;
            const maxH = Math.max(280, Math.min(720, Math.round(vv.height * (isMobileViewport() ? 0.86 : 0.84))));
            panel.style.maxHeight = `${maxH}px`;
        } else {
            backdrop.style.height = '';
            backdrop.style.top = '';
            panel.style.maxHeight = '';
        }

        if (isMobileViewport() && this.isDragged) {
            this.recenterPanel();
        }
    },

    openModal() {
        const backdrop = document.getElementById('sigea-world-modal-backdrop');
        if (!backdrop) return;
        this.isOpen = true;
        backdrop.style.display = 'flex';
        this.updateViewportMetrics();
        this.refreshHeaderIdentity();
        this.renderActiveTab();
        this.refreshWorldbookStatus();
    },

    closeModal() {
        const backdrop = document.getElementById('sigea-world-modal-backdrop');
        if (!backdrop) return;
        this.isOpen = false;
        backdrop.style.display = 'none';
    },

    toggleModal() {
        if (this.isOpen) this.closeModal();
        else this.openModal();
    },

    applyThemeAccent() {
        const persona = getActivePersona();
        const accent = persona?.color || '#d4a853';
        document.documentElement.style.setProperty('--sw-accent', accent);
    },

    setLoadingState(loading) {
        const topBtn = document.getElementById('sigea-world-topbar-btn');
        if (topBtn) topBtn.classList.toggle('sw-busy', Boolean(loading));
        const quickBtn = document.getElementById('sw-btn-quick-comment');
        if (quickBtn) quickBtn.classList.toggle('sw-busy', Boolean(loading));
    },

    showToast(message, tone = 'info') {
        const bar = document.getElementById('sw-toast-bar');
        if (bar && this.isOpen) {
            bar.className = `sw-toast-bar is-${tone}`;
            bar.textContent = message;
            bar.style.display = 'block';
            if (this.toastTimer) clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => {
                bar.style.display = 'none';
            }, 4200);
            return;
        }
        if (typeof globalThis.toastr !== 'undefined') {
            const fn = globalThis.toastr[tone] || globalThis.toastr.info;
            fn.call(globalThis.toastr, message, 'Sigea world');
        }
    },

    refreshHeaderIdentity() {
        const persona = getActivePersona();
        this.applyThemeAccent();
        const avatarEl = document.getElementById('sw-header-avatar');
        const nameEl = document.getElementById('sw-header-name');
        const subEl = document.getElementById('sw-header-sub');
        if (avatarEl) avatarEl.src = getPersonaAvatarUrl(persona, 'normal');
        if (nameEl) nameEl.textContent = persona.name;
        if (subEl) subEl.textContent = persona.title || persona.group || 'Sigea world';
        this.syncFloatingOrbVisibility();
    },

    async refreshWorldbookStatus(forceRefresh = false) {
        const persona = getActivePersona();
        const badge = document.getElementById('sw-wb-badge');
        if (!persona) return;
        const resolved = await resolvePersonaProfile(persona, { forceRefresh });
        this.currentWorldbookStatus = resolved;
        if (badge) {
            if (resolved.source === 'worldbook') {
                badge.textContent = '已直读世界书';
                badge.className = 'sw-wb-badge is-live';
            } else if (resolved.source === 'lilith') {
                badge.textContent = '原版莉莉丝';
                badge.className = 'sw-wb-badge is-lilith';
            } else if (resolved.source === 'custom') {
                badge.textContent = '自建人设';
                badge.className = 'sw-wb-badge is-custom';
            } else {
                badge.textContent = '内置精简兜底';
                badge.className = 'sw-wb-badge is-fallback';
            }
        }
    },

    refreshHeaderStats() {
        const bar = document.getElementById('sw-chat-stats-row');
        if (!bar) return;
        const persona = getActivePersona();
        if (!isStatModeEnabledFor(persona)) {
            bar.style.display = 'none';
            return;
        }
        bar.style.display = 'flex';
        bar.innerHTML = `
            <span class="sw-stat-chip">好感 <b>${userState.favorability ?? 20}</b></span>
            <span class="sw-stat-chip">理智 <b>${userState.sanity ?? 80}</b></span>
            <span class="sw-stat-chip">命运点 <b>${userState.fatePoints ?? 1000} FP</b></span>
        `;
    },

    renderActiveTab() {
        document.querySelectorAll('#sigea-world-panel .sw-tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === this.activeTab);
        });
        const body = document.getElementById('sw-tab-body');
        if (!body) return;
        if (this.activeTab === 'chat') this.renderChatTab(body);
        else if (this.activeTab === 'persona') this.renderPersonaTab(body);
        else if (this.activeTab === 'tools') this.renderToolsTab(body);
        else if (this.activeTab === 'memory') this.renderMemoryTab(body);
        else if (this.activeTab === 'settings') this.renderSettingsTab(body);
    },

    // --- TAB 1: 💬 互动 ---
    renderChatTab(container) {
        const persona = getActivePersona();
        const showStats = isStatModeEnabledFor(persona);

        container.innerHTML = `
            <div class="sw-chat-wrap">
                <div class="sw-chat-toolbar">
                    <div id="sw-chat-stats-row" class="sw-stats-row" style="display:${showStats ? 'flex' : 'none'};"></div>
                    <div class="sw-chat-actions">
                        <button type="button" class="sw-btn-sm" id="sw-chat-roast-btn"><i class="fa-solid fa-bolt"></i> 吐槽最新楼</button>
                        <button type="button" class="sw-btn-sm" id="sw-chat-mute-btn" title="切换语音朗读">${AudioSys.muted ? '<i class="fa-solid fa-volume-xmark"></i> 静音' : '<i class="fa-solid fa-volume-high"></i> 朗读'}</button>
                        <button type="button" class="sw-btn-sm" id="sw-chat-clear-btn" title="清空当前角色私聊"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                </div>
                <div id="sw-chat-messages" class="sw-chat-messages"></div>
                <div class="sw-chat-composer">
                    <textarea id="sw-chat-input" class="sw-textarea" rows="1" placeholder="私密频道：直接和 ${escapeHtml(persona.name)} 聊刚才的剧情或任何话题…"></textarea>
                    <button type="button" id="sw-chat-send-btn" class="sw-btn-primary">发送</button>
                </div>
            </div>
        `;

        this.refreshHeaderStats();
        this.renderChatMessages();

        container.querySelector('#sw-chat-roast-btn')?.addEventListener('click', () => assistantManager.manualComment());
        container.querySelector('#sw-chat-mute-btn')?.addEventListener('click', (e) => {
            AudioSys.toggleMute();
            e.currentTarget.innerHTML = AudioSys.muted
                ? '<i class="fa-solid fa-volume-xmark"></i> 静音'
                : '<i class="fa-solid fa-volume-high"></i> 朗读';
        });
        container.querySelector('#sw-chat-clear-btn')?.addEventListener('click', () => {
            if (panelChatHistory.length === 0) return;
            panelChatHistory.length = 0;
            saveChat();
            this.renderChatMessages();
            this.showToast('已清空当前角色的私聊记录', 'info');
        });

        const input = container.querySelector('#sw-chat-input');
        const sendBtn = container.querySelector('#sw-chat-send-btn');
        const doSend = async () => {
            const val = input.value.trim();
            if (!val) return;
            input.value = '';
            input.style.height = 'auto';
            await assistantManager.sendPanelMessage(val);
        };

        sendBtn?.addEventListener('click', doSend);
        input?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !isMobileViewport()) {
                e.preventDefault();
                doSend();
            }
        });
        input?.addEventListener('input', () => {
            input.style.height = 'auto';
            input.style.height = `${Math.min(110, input.scrollHeight)}px`;
        });
    },

    renderChatMessages() {
        const box = document.getElementById('sw-chat-messages');
        if (!box) return;
        const persona = getActivePersona();

        if (panelChatHistory.length === 0) {
            box.innerHTML = `
                <div class="sw-empty-box">
                    <div style="font-size:13px; color:#cbd5e1; margin-bottom:4px;">已连接「${escapeHtml(persona.name)}」私密频道</div>
                    <div class="sw-muted">支持实时读取净水后的酒馆近期剧情；也可直接点击每楼顶栏的 💬 按钮召唤吐槽。</div>
                </div>
            `;
            return;
        }

        box.innerHTML = panelChatHistory.map((m, idx) => {
            const isUser = m.role === 'user';
            return `
                <div class="sw-msg-row ${isUser ? 'is-user' : 'is-ai'}">
                    <div class="sw-msg-bubble">
                        <div class="sw-msg-text">${escapeHtml(m.content).replace(/\n/g, '<br>')}</div>
                        ${!isUser ? `<button type="button" class="sw-msg-speak" data-msg-idx="${idx}" title="朗读"><i class="fa-solid fa-volume-high"></i></button>` : ''}
                    </div>
                </div>
            `;
        }).join('');

        box.querySelectorAll('.sw-msg-speak').forEach(btn => {
            btn.addEventListener('click', () => {
                const item = panelChatHistory[Number(btn.dataset.msgIdx)];
                if (item) AudioSys.speak(item.content, item.personaId || persona.id, true);
            });
        });

        box.scrollTop = box.scrollHeight;
    },

    // --- TAB 2: 🎭 角色 ---
    renderPersonaTab(container) {
        const all = getAllPersonas();
        const groups = ['全部', '破晓者', 'B1班', '各大派系', '原版莉莉丝', '世界书导入', '自建人设'];
        const dispatchMode = userState.dispatchMode || 'fixed';
        const perspectiveMode = userState.perspectiveMode || 'auto';
        const poolSet = new Set(Array.isArray(userState.randomPersonaPool) ? userState.randomPersonaPool : []);
        const query = this.personaSearch.trim().toLowerCase();

        const filtered = all.filter(p => {
            if (this.personaFilterGroup !== '全部' && p.group !== this.personaFilterGroup) return false;
            if (query) {
                const hay = `${p.name} ${p.title || ''} ${p.group || ''} ${(p.triggerKeys || []).join(' ')}`.toLowerCase();
                return hay.includes(query);
            }
            return true;
        });

        const fallbackUrl = resolveAssetUrl(FALLBACK_AVATAR);

        container.innerHTML = `
            <div class="sw-section-stack">
                <div class="sw-card">
                    <div class="sw-field-row">
                        <label class="sw-label" for="sw-dispatch-mode">吐槽调度模式</label>
                        <select id="sw-dispatch-mode" class="sw-select">
                            <option value="fixed" ${dispatchMode === 'fixed' ? 'selected' : ''}>固定当前选中角色</option>
                            <option value="follow_scene" ${dispatchMode === 'follow_scene' ? 'selected' : ''}>智能跟随本楼出场角色</option>
                            <option value="random_pool" ${dispatchMode === 'random_pool' ? 'selected' : ''}>角色池等概率随机轮换</option>
                        </select>
                    </div>
                    <div class="sw-field-row">
                        <label class="sw-label" for="sw-perspective-mode">视角模式覆盖</label>
                        <select id="sw-perspective-mode" class="sw-select">
                            <option value="auto" ${perspectiveMode === 'auto' ? 'selected' : ''}>自动识别（在场心声 / 场外窥屏）</option>
                            <option value="off_scene_link" ${perspectiveMode === 'off_scene_link' ? 'selected' : ''}>强制场外跨时空私密窥屏</option>
                            <option value="in_scene_os" ${perspectiveMode === 'in_scene_os' ? 'selected' : ''}>强制在场当事人心声 OS</option>
                        </select>
                    </div>
                    <div class="sw-action-bar">
                        <button type="button" class="sw-btn-sm" id="sw-open-wb-import"><i class="fa-solid fa-book-open"></i> 从世界书导入</button>
                        <button type="button" class="sw-btn-sm" id="sw-open-custom-editor"><i class="fa-solid fa-plus"></i> 新建自建人设</button>
                        <button type="button" class="sw-btn-sm" id="sw-refresh-wb-btn" title="强制刷新世界书缓存"><i class="fa-solid fa-rotate"></i> 刷新直读</button>
                    </div>
                </div>

                <div class="sw-search-row">
                    <input type="text" id="sw-persona-search" class="sw-input" value="${escapeHtml(this.personaSearch)}" placeholder="搜索角色名 / 称号 / 触发词…" />
                </div>

                <div class="sw-pill-row">
                    ${groups.map(g => `<button type="button" class="sw-pill-btn ${this.personaFilterGroup === g ? 'active' : ''}" data-group="${escapeHtml(g)}">${escapeHtml(g)}</button>`).join('')}
                </div>

                <div class="sw-persona-grid">
                    ${filtered.map(p => {
                        const isActive = p.id === userState.activePersona;
                        const inPool = poolSet.has(p.id);
                        const canManage = p.source === 'imported' || p.source === 'custom';
                        return `
                            <div class="sw-persona-card ${isActive ? 'is-active' : ''}" data-persona-id="${escapeHtml(p.id)}" style="--sw-p-color:${escapeHtml(p.color || '#d4a853')}">
                                <img class="sw-p-avatar" src="${escapeHtml(getPersonaAvatarUrl(p, 'normal'))}" alt="${escapeHtml(p.name)}" loading="lazy" />
                                <div class="sw-p-info">
                                    <div class="sw-p-name">${escapeHtml(p.name)}</div>
                                    <div class="sw-p-title">${escapeHtml(p.title || p.group)}</div>
                                </div>
                                ${dispatchMode === 'random_pool'
                                    ? `<input type="checkbox" class="sw-pool-cb" data-pool-id="${escapeHtml(p.id)}" ${inPool ? 'checked' : ''} title="加入随机池" />`
                                    : ''}
                                ${canManage
                                    ? `<div class="sw-p-actions">
                                        <button type="button" class="sw-p-edit" data-edit-id="${escapeHtml(p.id)}" title="编辑人设"><i class="fa-solid fa-pen"></i></button>
                                        <button type="button" class="sw-p-del" data-del-id="${escapeHtml(p.id)}" title="删除"><i class="fa-solid fa-trash-can"></i></button>
                                    </div>`
                                    : ''}
                            </div>
                        `;
                    }).join('') || '<div class="sw-empty-box">没有匹配的角色。</div>'}
                </div>
            </div>
        `;

        container.querySelectorAll('.sw-p-avatar').forEach(img => {
            img.addEventListener('error', () => {
                if (img.src !== fallbackUrl) img.src = fallbackUrl;
            });
        });

        container.querySelector('#sw-dispatch-mode')?.addEventListener('change', (e) => {
            userState.dispatchMode = e.target.value;
            saveState();
            this.renderPersonaTab(container);
        });

        container.querySelector('#sw-perspective-mode')?.addEventListener('change', (e) => {
            userState.perspectiveMode = e.target.value;
            saveState();
            this.showToast(`视角模式已切换：${e.target.options[e.target.selectedIndex]?.textContent || e.target.value}`, 'info');
        });

        container.querySelector('#sw-persona-search')?.addEventListener('input', (e) => {
            this.personaSearch = e.target.value;
            this.renderPersonaTab(container);
            const nextInput = container.querySelector('#sw-persona-search');
            if (nextInput) {
                nextInput.focus();
                nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
            }
        });

        container.querySelectorAll('[data-group]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.personaFilterGroup = btn.dataset.group;
                this.renderPersonaTab(container);
            });
        });

        container.querySelectorAll('.sw-persona-card').forEach(card => {
            card.addEventListener('click', async (e) => {
                if (e.target.closest('.sw-pool-cb, .sw-p-del, .sw-p-edit')) return;
                const pid = card.dataset.personaId;
                switchPersonaState(pid);
                this.refreshHeaderIdentity();
                this.renderPersonaTab(container);
                await this.refreshWorldbookStatus();
                this.showToast(`已切换伴生角色：${getActivePersona().name}`, 'success');
            });
        });

        container.querySelectorAll('.sw-pool-cb').forEach(cb => {
            cb.addEventListener('change', (e) => {
                e.stopPropagation();
                const pid = cb.dataset.poolId;
                const set = new Set(Array.isArray(userState.randomPersonaPool) ? userState.randomPersonaPool : []);
                if (cb.checked) set.add(pid);
                else if (set.size > 1) set.delete(pid);
                else {
                    cb.checked = true;
                    this.showToast('随机池至少需保留 1 名角色', 'warning');
                    return;
                }
                userState.randomPersonaPool = [...set];
                saveState();
            });
        });

        container.querySelectorAll('.sw-p-edit').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const pid = btn.dataset.editId;
                const target = all.find(p => p.id === pid);
                if (target) this.openCustomPersonaSubmodal(target);
            });
        });

        container.querySelectorAll('.sw-p-del').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const pid = btn.dataset.delId;
                if (deleteUserPersona(pid)) {
                    this.refreshHeaderIdentity();
                    this.renderPersonaTab(container);
                    this.showToast('已删除该自定义/导入角色', 'info');
                }
            });
        });

        container.querySelector('#sw-open-wb-import')?.addEventListener('click', () => this.openWorldbookImportSubmodal());
        container.querySelector('#sw-open-custom-editor')?.addEventListener('click', () => this.openCustomPersonaSubmodal(null));
        container.querySelector('#sw-refresh-wb-btn')?.addEventListener('click', async () => {
            clearWorldbookCache();
            await this.refreshWorldbookStatus(true);
            const st = this.currentWorldbookStatus;
            this.showToast(
                st?.source === 'worldbook'
                    ? `已直读世界书：${st.bookName}（合并 ${st.entryCount} 条）`
                    : '未在当前酒馆找到对应世界书，使用内置精简兜底档案',
                st?.source === 'worldbook' ? 'success' : 'info'
            );
        });
    },

    // --- Sub-modal: Import Characters from Arbitrary Worldbook ---
    async openWorldbookImportSubmodal() {
        await ensureWorldNamesLoaded();
        const books = discoverWorldbooks();
        let selectedBook = books[0]?.rawName || '';
        let showAll = false;
        let bookSearch = '';

        const renderContent = async (bodyEl) => {
            const visibleBooks = books.filter(b =>
                !bookSearch || b.displayName.toLowerCase().includes(bookSearch.toLowerCase())
            );
            if (visibleBooks.length > 0 && !visibleBooks.some(b => b.rawName === selectedBook)) {
                selectedBook = visibleBooks[0].rawName;
            }

            bodyEl.innerHTML = `
                <div class="sw-section-stack">
                    <input type="text" id="sw-wb-book-search" class="sw-input" value="${escapeHtml(bookSearch)}" placeholder="搜索世界书名（自动忽略 [A1201_1] 前缀）…" />
                    <div class="sw-field-row">
                        <select id="sw-wb-book-select" class="sw-select">
                            ${visibleBooks.map(b => `<option value="${escapeHtml(b.rawName)}" ${b.rawName === selectedBook ? 'selected' : ''}>${escapeHtml(b.displayName)}</option>`).join('') || '<option value="">未发现世界书</option>'}
                        </select>
                        <label class="sw-inline-check"><input type="checkbox" id="sw-wb-show-all" ${showAll ? 'checked' : ''} /> 显示全部词条</label>
                    </div>
                    <div id="sw-wb-entries-list" class="sw-wb-entries-list"><div class="sw-muted">正在读取词条…</div></div>
                </div>
            `;

            bodyEl.querySelector('#sw-wb-book-search')?.addEventListener('input', (e) => {
                bookSearch = e.target.value;
                renderContent(bodyEl);
                const el = bodyEl.querySelector('#sw-wb-book-search');
                el?.focus();
                el?.setSelectionRange(el.value.length, el.value.length);
            });
            bodyEl.querySelector('#sw-wb-book-select')?.addEventListener('change', (e) => {
                selectedBook = e.target.value;
                loadEntries();
            });
            bodyEl.querySelector('#sw-wb-show-all')?.addEventListener('change', (e) => {
                showAll = e.target.checked;
                loadEntries();
            });

            const loadEntries = async () => {
                const listEl = bodyEl.querySelector('#sw-wb-entries-list');
                if (!listEl) return;
                if (!selectedBook) {
                    listEl.innerHTML = '<div class="sw-empty-box">当前会话未发现可用世界书。</div>';
                    return;
                }
                listEl.innerHTML = '<div class="sw-muted">正在解析世界书条目（仅合并真正分卷 [1/2]+[2/2]）…</div>';
                const entries = await listBookEntriesForImport(selectedBook, { showAll });
                if (entries.length === 0) {
                    listEl.innerHTML = '<div class="sw-empty-box">该世界书无可导入词条。</div>';
                    return;
                }
                listEl.innerHTML = entries.map((entry, idx) => `
                    <div class="sw-wb-entry-row">
                        <div class="sw-wb-entry-info">
                            <div class="sw-wb-entry-title">${escapeHtml(entry.displayTitle)}</div>
                            <div class="sw-muted">${escapeHtml(entry.content.slice(0, 88))}…</div>
                        </div>
                        <button type="button" class="sw-btn-sm sw-wb-import-btn" data-entry-idx="${idx}">导入</button>
                    </div>
                `).join('');

                listEl.querySelectorAll('.sw-wb-import-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const entry = entries[Number(btn.dataset.entryIdx)];
                        if (!entry) return;
                        const imported = importWorldbookPersona({ bookName: selectedBook, entry });
                        this.showToast(`已导入角色「${imported.name}」`, 'success');
                        if (this.activeTab === 'persona') {
                            this.renderPersonaTab(document.getElementById('sw-tab-body'));
                        }
                    });
                });
            };

            await loadEntries();
        };

        this.openSubmodal('从世界书导入角色', (bodyEl) => {
            renderContent(bodyEl);
        });
    },

    // --- Sub-modal: Create or Edit Custom / Imported Persona with 256x256 Canvas Avatar Upload ---
    openCustomPersonaSubmodal(existing = null) {
        const isEdit = Boolean(existing);
        this.customAvatarDraft = existing?.avatar || '';
        const previewSrc = existing ? getPersonaAvatarUrl(existing, 'normal') : resolveAssetUrl(FALLBACK_AVATAR);
        const cultureVal = existing?.culture || 'west_fantasy';
        const keysStr = Array.isArray(existing?.triggerKeys) ? existing.triggerKeys.join(', ') : '';
        const promptVal = existing?.prompt || existing?.fallbackProfile || '';

        this.openSubmodal(isEdit ? `编辑人设 · ${existing.name}` : '新建自建人设', (bodyEl, close) => {
            bodyEl.innerHTML = `
                <div class="sw-section-stack">
                    <div class="sw-custom-avatar-row">
                        <img id="sw-cp-preview" class="sw-p-avatar" src="${escapeHtml(previewSrc)}" alt="预览" />
                        <div style="flex:1;">
                            <label class="sw-btn-sm" style="display:inline-flex; cursor:pointer;">
                                <i class="fa-solid fa-upload"></i> 上传头像（自动压缩 256×256）
                                <input type="file" id="sw-cp-avatar-file" accept="image/*" style="display:none;" />
                            </label>
                        </div>
                    </div>
                    <input type="text" id="sw-cp-name" class="sw-input" value="${escapeHtml(existing?.name || '')}" placeholder="角色名称（必填）" />
                    <input type="text" id="sw-cp-title" class="sw-input" value="${escapeHtml(existing?.title || '')}" placeholder="称号 / 定位（选填）" />
                    <div class="sw-field-row">
                        <select id="sw-cp-culture" class="sw-select">
                            <option value="west_fantasy" ${cultureVal === 'west_fantasy' ? 'selected' : ''}>西幻 / 欧风 / 异族</option>
                            <option value="modern_summoned" ${cultureVal === 'modern_summoned' ? 'selected' : ''}>现代 / 学院 / 异界召唤</option>
                            <option value="east_wuxia" ${cultureVal === 'east_wuxia' ? 'selected' : ''}>东方武侠流派</option>
                            <option value="east_classical" ${cultureVal === 'east_classical' ? 'selected' : ''}>东方古典 / 龙族</option>
                        </select>
                        <input type="color" id="sw-cp-color" value="${escapeHtml(existing?.color || '#d4a853')}" class="sw-color-input" title="主题强调色" />
                    </div>
                    <input type="text" id="sw-cp-book" class="sw-input" value="${escapeHtml(existing?.bookBaseName || '')}" placeholder="可选：绑定世界书名（留空则仅用下方正文）" />
                    <input type="text" id="sw-cp-keys" class="sw-input" value="${escapeHtml(keysStr)}" placeholder="触发名 / 别名（逗号分隔，用于识别在场心声）" />
                    <textarea id="sw-cp-prompt" class="sw-textarea" rows="6" placeholder="角色性格底色、口癖、外貌重点、对玩家的态度与代表台词…">${escapeHtml(promptVal)}</textarea>
                    <button type="button" id="sw-cp-save" class="sw-btn-primary">${isEdit ? '保存修改' : '保存并启用'}</button>
                </div>
            `;

            bodyEl.querySelector('#sw-cp-avatar-file')?.addEventListener('change', async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                    const dataUrl = await compressImageFileToDataUrl(file, 256);
                    this.customAvatarDraft = dataUrl;
                    const img = bodyEl.querySelector('#sw-cp-preview');
                    if (img) img.src = dataUrl;
                } catch (err) {
                    this.showToast(`头像处理失败：${err.message}`, 'error');
                }
            });

            bodyEl.querySelector('#sw-cp-save')?.addEventListener('click', async () => {
                const name = bodyEl.querySelector('#sw-cp-name')?.value.trim();
                if (!name) {
                    this.showToast('请填写角色名称', 'warning');
                    return;
                }
                const saved = saveCustomPersona({
                    id: existing?.id,
                    source: existing?.source || 'custom',
                    name,
                    title: bodyEl.querySelector('#sw-cp-title')?.value.trim(),
                    culture: bodyEl.querySelector('#sw-cp-culture')?.value,
                    color: bodyEl.querySelector('#sw-cp-color')?.value,
                    bookBaseName: bodyEl.querySelector('#sw-cp-book')?.value.trim(),
                    triggerKeys: bodyEl.querySelector('#sw-cp-keys')?.value,
                    prompt: bodyEl.querySelector('#sw-cp-prompt')?.value,
                    avatar: this.customAvatarDraft || existing?.avatar || FALLBACK_AVATAR,
                });
                clearWorldbookCache();
                if (!isEdit) {
                    switchPersonaState(saved.id);
                }
                this.refreshHeaderIdentity();
                await this.refreshWorldbookStatus(true);
                close();
                if (this.activeTab === 'persona') {
                    this.renderPersonaTab(document.getElementById('sw-tab-body'));
                }
                this.showToast(isEdit ? `已更新「${saved.name}」` : `已创建并切换至「${saved.name}」`, 'success');
            });
        });
    },

    // --- TAB 3: 🧰 战术 ---
    renderToolsTab(container) {
        const tools = [
            { name: '替我回复', icon: 'fa-pen-nib', desc: '结合玩家人设生成上/中/下策' },
            { name: '潜台词与盲区透视', icon: 'fa-eye', desc: '拆穿场上 NPC 言外之意' },
            { name: '局势推演', icon: 'fa-chess', desc: '强攻 / 试探 / 越界三条路线' },
            { name: '强制福利事件', icon: 'fa-fire-flame-curved', desc: '顺应场景触发高张力桥段' },
            { name: '催眠暗示指令', icon: 'fa-wand-magic-sparkles', desc: '生成隐藏 System Note' },
            { name: '人物深度剖析', icon: 'fa-clipboard-list', desc: '伴生视角犀利观察评估' },
        ];

        container.innerHTML = `
            <div class="sw-section-stack">
                <div class="sw-tool-grid">
                    ${tools.map(t => `
                        <button type="button" class="sw-tool-card" data-tool="${escapeHtml(t.name)}">
                            <div class="sw-tool-title"><i class="fa-solid ${t.icon}"></i> ${escapeHtml(t.name)}</div>
                            <div class="sw-tool-desc">${escapeHtml(t.desc)}</div>
                        </button>
                    `).join('')}
                </div>
                <div id="sw-tool-output" class="sw-card sw-tool-output">
                    <div class="sw-muted">点击上方战术协议即可结合当前净水剧情生成结果。</div>
                </div>

                <details class="sw-accordion">
                    <summary>🎴 命运红线盲盒（当前 <b id="sw-fp-balance">${userState.fatePoints ?? 1000}</b> FP）</summary>
                    <div class="sw-accordion-body">
                        <div class="sw-action-bar">
                            <button type="button" class="sw-btn-sm" id="sw-gacha-1">单抽 (-50 FP)</button>
                            <button type="button" class="sw-btn-sm" id="sw-gacha-10">十连 (-500 FP)</button>
                            <button type="button" class="sw-btn-sm" id="sw-gacha-claim">填入酒馆背包</button>
                            <button type="button" class="sw-btn-sm" id="sw-gacha-edit-fp">调整 FP</button>
                        </div>
                        <div id="sw-gacha-result" class="sw-gacha-list"></div>
                    </div>
                </details>

                <details class="sw-accordion">
                    <summary>🌌 虚空核心 · ACU 数据库仪表盘</summary>
                    <div class="sw-accordion-body" id="sw-inner-world-host"></div>
                </details>
            </div>
        `;

        const outBox = container.querySelector('#sw-tool-output');
        container.querySelectorAll('.sw-tool-card').forEach(btn => {
            btn.addEventListener('click', async () => {
                const toolName = btn.dataset.tool;
                let customInput = '';
                if (toolName === '催眠暗示指令') {
                    const resInput = await this.promptModal({
                        title: '催眠暗示指令',
                        placeholder: '输入你想写入隐藏导演指令的剧情微调/暗示意图…',
                        multiline: true,
                    });
                    if (!resInput || !resInput.trim()) return;
                    customInput = resInput.trim();
                }
                outBox.innerHTML = `<div class="sw-muted"><i class="fa-solid fa-spinner fa-spin"></i> 正在执行「${escapeHtml(toolName)}」…</div>`;
                try {
                    const res = await assistantManager.runTool(toolName, customInput);
                    if (!res || res.type === 'cancelled') {
                        outBox.innerHTML = '<div class="sw-muted">已取消。</div>';
                        return;
                    }
                    if (res.type === 'note') {
                        outBox.innerHTML = `<div class="sw-label">已填入酒馆输入框：</div><pre class="sw-pre">${escapeHtml(res.text)}</pre>`;
                        this.showToast('隐藏指令已填入输入框', 'success');
                    } else if (res.type === 'options') {
                        outBox.innerHTML = `
                            <div class="sw-label">${escapeHtml(res.toolName)}（点击卡片填入${userState.autoSend ? '并发送' : '输入框'}）</div>
                            <div class="sw-option-list">
                                ${res.items.map((it, idx) => `
                                    <button type="button" class="sw-option-card" data-opt-idx="${idx}">
                                        <div class="sw-option-tag">${escapeHtml(it.tag)}${it.cost ? ` (${it.cost > 0 ? '+' : ''}${it.cost} FP)` : ''}</div>
                                        <div class="sw-option-text">${escapeHtml(it.content)}</div>
                                    </button>
                                `).join('')}
                            </div>
                        `;
                        outBox.querySelectorAll('.sw-option-card').forEach(card => {
                            card.addEventListener('click', () => {
                                const it = res.items[Number(card.dataset.optIdx)];
                                if (!it) return;
                                if (it.cost) {
                                    userState.fatePoints = Math.max(0, (userState.fatePoints || 0) + it.cost);
                                    saveState();
                                    const fpEl = document.getElementById('sw-fp-balance');
                                    if (fpEl) fpEl.textContent = String(userState.fatePoints);
                                }
                                assistantManager.sendToSillyTavern(it.content, Boolean(userState.autoSend));
                                this.showToast(userState.autoSend ? `已发送 [${it.tag}]` : `已填入输入框 [${it.tag}]`, 'success');
                            });
                        });
                    } else {
                        outBox.innerHTML = `<div class="sw-label">${escapeHtml(res.toolName)}</div><div class="sw-report-body">${escapeHtml(res.text).replace(/\n/g, '<br>')}</div>`;
                    }
                } catch (err) {
                    outBox.innerHTML = `<div class="sw-error-text">执行失败：${escapeHtml(err.message)}</div>`;
                }
            });
        });

        const renderInventory = () => {
            const list = container.querySelector('#sw-gacha-result');
            const fpEl = container.querySelector('#sw-fp-balance');
            if (fpEl) fpEl.textContent = String(userState.fatePoints ?? 1000);
            if (!list) return;
            const inv = Array.isArray(userState.gachaInventory) ? userState.gachaInventory : [];
            if (inv.length === 0) {
                list.innerHTML = '<div class="sw-muted">背包暂无待领取物品。</div>';
                return;
            }
            list.innerHTML = [...inv].reverse().map(it => `
                <div class="sw-gacha-item">
                    <span class="sw-gacha-rank" style="color:${escapeHtml(it.info?.color || '#cbd5e1')}">[${escapeHtml(it.info?.name || '未知')}]</span>
                    <span class="sw-gacha-name">${escapeHtml(it.name)}</span>
                    <div class="sw-muted">${escapeHtml(it.desc)}</div>
                </div>
            `).join('');
        };
        renderInventory();

        const runPull = async (count) => {
            const list = container.querySelector('#sw-gacha-result');
            if (list) list.innerHTML = '<div class="sw-muted"><i class="fa-solid fa-spinner fa-spin"></i> 正在抽取命运盲盒…</div>';
            try {
                await assistantManager.gachaSystem.doPull(count);
                renderInventory();
                this.showToast(`已完成 ${count} 连抽卡`, 'success');
            } catch (err) {
                renderInventory();
                this.showToast(err.message, 'error');
            }
        };

        container.querySelector('#sw-gacha-1')?.addEventListener('click', () => runPull(1));
        container.querySelector('#sw-gacha-10')?.addEventListener('click', () => runPull(10));
        container.querySelector('#sw-gacha-claim')?.addEventListener('click', () => {
            if (assistantManager.gachaSystem.claimRewards()) {
                renderInventory();
                this.showToast('物资清单已填入酒馆输入框', 'success');
            } else {
                this.showToast('背包为空', 'info');
            }
        });
        container.querySelector('#sw-gacha-edit-fp')?.addEventListener('click', async () => {
            const next = await this.promptModal({
                title: '调整命运点数 (FP)',
                placeholder: '输入新的命运点数',
                defaultValue: String(userState.fatePoints ?? 1000),
            });
            if (next !== null && !Number.isNaN(parseInt(next, 10))) {
                userState.fatePoints = Math.max(0, parseInt(next, 10));
                saveState();
                renderInventory();
            }
        });

        const iwHost = container.querySelector('#sw-inner-world-host');
        if (iwHost) {
            InnerWorldManager.render(iwHost, (msg) => this.showToast(msg, 'info'), (opts) => this.promptModal(opts));
        }
    },

    // --- TAB 4: 🧠 记忆 ---
    renderMemoryTab(container) {
        if (!container) container = document.getElementById('sw-tab-body');
        if (!container || this.activeTab !== 'memory') return;

        const archives = Array.isArray(userState.memoryArchive) ? userState.memoryArchive : [];
        const selectedExtras = Array.isArray(userState.selectedWorldbookEntries) ? userState.selectedWorldbookEntries : [];

        container.innerHTML = `
            <div class="sw-section-stack">
                <div class="sw-card">
                    <div class="sw-label">上下文净水与世界书诊断</div>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-mem-inject-st" ${userState.injectSTContext !== false ? 'checked' : ''} /> 启用酒馆近期剧情只读注入（含面板私聊）</label>
                    <div class="sw-field-row" style="margin-top:8px;">
                        <label class="sw-muted" for="sw-mem-ctx-limit">注入最近楼层数</label>
                        <input type="number" id="sw-mem-ctx-limit" class="sw-input sw-input-sm" min="2" max="20" value="${userState.contextMessageLimit ?? 8}" />
                    </div>
                    <div class="sw-action-bar" style="margin-top:8px;">
                        <button type="button" class="sw-btn-primary" id="sw-preview-context-btn"><i class="fa-solid fa-eye"></i> 预览当前净水后上下文 & 世界书命中</button>
                    </div>
                </div>

                <div class="sw-card">
                    <div class="sw-card-head-row">
                        <span class="sw-label">附加世界书背景词条（${selectedExtras.length} 条）</span>
                        <button type="button" class="sw-btn-sm" id="sw-select-extra-wb-btn"><i class="fa-solid fa-books"></i> 📚 选择附加词条</button>
                    </div>
                    <div class="sw-muted">勾选后的世界观、势力或路线设定词条会随 Turn 2 只读挂载，供吐槽与面板私聊按需参考。</div>
                    <div class="sw-extra-chips">
                        ${selectedExtras.length === 0
                            ? '<span class="sw-muted">暂未附加额外词条。</span>'
                            : selectedExtras.map((item, idx) => {
                                const label = typeof item === 'string'
                                    ? `条目 #${item}`
                                    : `${item.title || item.uids?.join(',') || '未命名'}`;
                                return `<span class="sw-extra-chip">${escapeHtml(label)} <button type="button" class="sw-chip-rm" data-extra-idx="${idx}" title="移除">×</button></span>`;
                            }).join('')}
                    </div>
                </div>

                <div class="sw-card">
                    <div class="sw-card-head-row">
                        <span class="sw-label">长期记忆归档（${archives.length} 条）</span>
                        <button type="button" class="sw-btn-sm" id="sw-mem-summarize-btn"><i class="fa-solid fa-compress"></i> 立即压缩归档</button>
                    </div>
                    <div class="sw-memory-list">
                        ${archives.length === 0
                            ? '<div class="sw-muted">暂无归档记忆。面板私聊超过 20 条时将自动压缩。</div>'
                            : archives.map((txt, idx) => `
                                <div class="sw-memory-item">
                                    <div class="sw-memory-text">${escapeHtml(txt)}</div>
                                    <button type="button" class="sw-cc-btn sw-mem-del" data-mem-idx="${idx}" title="删除"><i class="fa-solid fa-xmark"></i></button>
                                </div>
                            `).join('')}
                    </div>
                </div>

                <div class="sw-card">
                    <div class="sw-card-head-row">
                        <span class="sw-label">实体化降临（手动开关 · 默认关闭）</span>
                        <label class="sw-switch">
                            <input type="checkbox" id="sw-entity-toggle" ${userState.entityEnabled === true ? 'checked' : ''} />
                            <span>启用</span>
                        </label>
                    </div>
                    <div class="sw-muted" style="margin-bottom:8px;">仅在你手动开启时向当前角色卡绑定的世界书写入伴生实体词条，关闭后立即清理，绝不改动静态资产。</div>
                    <div id="sw-entity-opts" style="display:${userState.entityEnabled === true ? 'block' : 'none'};">
                        <label class="sw-inline-check"><input type="checkbox" id="sw-entity-awareness" ${userState.playerAwareness !== false ? 'checked' : ''} /> 仅玩家可见（唯我感知）</label>
                        <label class="sw-inline-check"><input type="checkbox" id="sw-entity-task" ${userState.taskSystemEnabled ? 'checked' : ''} /> 启用动态任务与奖励标签</label>
                        <label class="sw-inline-check"><input type="checkbox" id="sw-entity-combat" ${userState.combatAssistEnabled ? 'checked' : ''} /> 启用协同作战辅助描述</label>
                        <div class="sw-action-bar" style="margin-top:8px;">
                            <button type="button" class="sw-btn-sm" id="sw-entity-sync-now"><i class="fa-solid fa-rotate"></i> 立即更新当前角色实体词条</button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        container.querySelector('#sw-mem-inject-st')?.addEventListener('change', (e) => {
            userState.injectSTContext = e.target.checked;
            saveState();
        });
        container.querySelector('#sw-mem-ctx-limit')?.addEventListener('change', (e) => {
            userState.contextMessageLimit = Math.max(2, Math.min(20, parseInt(e.target.value, 10) || 8));
            saveState();
        });
        container.querySelector('#sw-preview-context-btn')?.addEventListener('click', () => this.openContextPreviewSubmodal());
        container.querySelector('#sw-select-extra-wb-btn')?.addEventListener('click', () => this.openExtraWorldbookEntriesSubmodal());
        container.querySelectorAll('.sw-chip-rm').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.extraIdx);
                if (Array.isArray(userState.selectedWorldbookEntries)) {
                    userState.selectedWorldbookEntries.splice(idx, 1);
                    saveState();
                    this.renderMemoryTab(container);
                }
            });
        });
        container.querySelector('#sw-mem-summarize-btn')?.addEventListener('click', () => assistantManager.summarizeMemory(true));
        container.querySelectorAll('.sw-mem-del').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.memIdx);
                userState.memoryArchive.splice(idx, 1);
                saveState();
                this.renderMemoryTab(container);
            });
        });

        const entityToggle = container.querySelector('#sw-entity-toggle');
        entityToggle?.addEventListener('change', async () => {
            if (entityToggle.checked) {
                userState.entityEnabled = true;
                saveState();
                const res = await EntityManager.updateWorldbook();
                this.showToast(res === 'success' ? '实体化已启用并写入世界书' : `实体化启用结果：${res}`, res === 'success' ? 'success' : 'warning');
            } else {
                await EntityManager.disableEntity();
                this.showToast('实体化已关闭并清理完毕', 'info');
            }
            this.syncSettingsDrawerValues();
            this.renderMemoryTab(container);
        });

        container.querySelector('#sw-entity-awareness')?.addEventListener('change', (e) => { userState.playerAwareness = e.target.checked; saveState(); });
        container.querySelector('#sw-entity-task')?.addEventListener('change', (e) => { userState.taskSystemEnabled = e.target.checked; saveState(); });
        container.querySelector('#sw-entity-combat')?.addEventListener('change', (e) => { userState.combatAssistEnabled = e.target.checked; saveState(); });
        container.querySelector('#sw-entity-sync-now')?.addEventListener('click', async () => {
            const res = await EntityManager.updateWorldbook();
            this.showToast(res === 'success' ? '实体化世界书词条已同步' : `同步返回：${res}`, res === 'success' ? 'success' : 'warning');
        });
    },

    async openExtraWorldbookEntriesSubmodal() {
        await ensureWorldNamesLoaded();
        const books = discoverWorldbooks();
        let selectedBook = books[0]?.rawName || '';
        let search = '';

        const isSelected = (bookName, uids) => {
            const list = Array.isArray(userState.selectedWorldbookEntries) ? userState.selectedWorldbookEntries : [];
            const key = `${bookName}::${uids.join(',')}`;
            return list.some(it => typeof it === 'object' && `${it.bookName}::${(it.uids || []).join(',')}` === key);
        };

        const toggleSelection = (bookName, entry) => {
            if (!Array.isArray(userState.selectedWorldbookEntries)) userState.selectedWorldbookEntries = [];
            const key = `${bookName}::${entry.uids.join(',')}`;
            const idx = userState.selectedWorldbookEntries.findIndex(
                it => typeof it === 'object' && `${it.bookName}::${(it.uids || []).join(',')}` === key
            );
            if (idx >= 0) {
                userState.selectedWorldbookEntries.splice(idx, 1);
            } else {
                userState.selectedWorldbookEntries.push({
                    bookName,
                    uids: [...entry.uids],
                    title: entry.displayTitle,
                });
            }
            saveState();
        };

        const renderBody = async (bodyEl) => {
            bodyEl.innerHTML = `
                <div class="sw-section-stack">
                    <select id="sw-extra-book-select" class="sw-select">
                        ${books.map(b => `<option value="${escapeHtml(b.rawName)}" ${b.rawName === selectedBook ? 'selected' : ''}>${escapeHtml(b.displayName)}</option>`).join('') || '<option value="">未发现世界书</option>'}
                    </select>
                    <input type="text" id="sw-extra-entry-search" class="sw-input" value="${escapeHtml(search)}" placeholder="筛选词条标题或正文关键词…" />
                    <div id="sw-extra-entry-list" class="sw-wb-entries-list"><div class="sw-muted">正在加载词条…</div></div>
                </div>
            `;

            const loadEntries = async () => {
                const listEl = bodyEl.querySelector('#sw-extra-entry-list');
                if (!listEl) return;
                if (!selectedBook) {
                    listEl.innerHTML = '<div class="sw-empty-box">未发现可用世界书。</div>';
                    return;
                }
                const entries = await listBookEntriesForImport(selectedBook, { showAll: true });
                const q = search.trim().toLowerCase();
                const visible = q
                    ? entries.filter(e => `${e.displayTitle} ${e.content}`.toLowerCase().includes(q))
                    : entries;

                if (visible.length === 0) {
                    listEl.innerHTML = '<div class="sw-empty-box">没有匹配的词条。</div>';
                    return;
                }

                listEl.innerHTML = visible.map((entry, idx) => {
                    const checked = isSelected(selectedBook, entry.uids);
                    return `
                        <label class="sw-wb-entry-row" style="cursor:pointer;">
                            <input type="checkbox" class="sw-extra-cb" data-idx="${idx}" ${checked ? 'checked' : ''} />
                            <div class="sw-wb-entry-info">
                                <div class="sw-wb-entry-title">${escapeHtml(entry.displayTitle)}</div>
                                <div class="sw-muted">${escapeHtml(entry.content.slice(0, 80))}…</div>
                            </div>
                        </label>
                    `;
                }).join('');

                listEl.querySelectorAll('.sw-extra-cb').forEach(cb => {
                    cb.addEventListener('change', () => {
                        const entry = visible[Number(cb.dataset.idx)];
                        if (!entry) return;
                        toggleSelection(selectedBook, entry);
                        if (this.activeTab === 'memory') {
                            this.renderMemoryTab(document.getElementById('sw-tab-body'));
                        }
                    });
                });
            };

            bodyEl.querySelector('#sw-extra-book-select')?.addEventListener('change', (e) => {
                selectedBook = e.target.value;
                loadEntries();
            });
            bodyEl.querySelector('#sw-extra-entry-search')?.addEventListener('input', (e) => {
                search = e.target.value;
                loadEntries();
            });

            await loadEntries();
        };

        this.openSubmodal('选择附加世界书背景词条', (bodyEl) => {
            renderBody(bodyEl);
        });
    },

    async openContextPreviewSubmodal() {
        const persona = getActivePersona();
        const resolved = await resolvePersonaProfile(persona);
        const userPersona = getUserPersona();
        const limit = Math.max(2, Math.min(20, parseInt(userState.contextMessageLimit, 10) || 8));
        const stMsgs = getPurifiedChatContext(limit, userState);
        const anchors = extractSceneAnchors(stMsgs);
        const extraWbText = await resolveSelectedExtraEntries(userState.selectedWorldbookEntries);

        this.openSubmodal('净水上下文 & 世界书直读预览', (bodyEl) => {
            bodyEl.innerHTML = `
                <div class="sw-section-stack">
                    <div class="sw-card">
                        <div class="sw-label">1. 世界书角色档案命中状态</div>
                        <div class="sw-muted">当前角色：<b>${escapeHtml(persona.name)}</b> · 来源：<b>${escapeHtml(resolved.source)}</b>${resolved.bookName ? ` · 书名：${escapeHtml(resolved.bookName)}` : ''}${resolved.entryCount ? `（合并 ${resolved.entryCount} 条）` : ''}</div>
                        <pre class="sw-pre sw-pre-scroll">${escapeHtml((resolved.text || '').slice(0, 1500))}${(resolved.text || '').length > 1500 ? '\n…（预览截取前 1500 字）' : ''}</pre>
                    </div>
                    ${extraWbText ? `<div class="sw-card">
                        <div class="sw-label">2. 已勾选的附加世界书背景词条</div>
                        <pre class="sw-pre sw-pre-scroll">${escapeHtml(extraWbText)}</pre>
                    </div>` : ''}
                    <div class="sw-card">
                        <div class="sw-label">${extraWbText ? '3' : '2'}. 当前玩家人设（User Persona）与时空锚点</div>
                        <div class="sw-muted">玩家名：<b>${escapeHtml(userPersona.name)}</b>${anchors ? ` · 场景锚点：${escapeHtml(anchors)}` : ''}</div>
                        <pre class="sw-pre sw-pre-scroll">${escapeHtml(userPersona.description || '（未检测到玩家人设描述）')}</pre>
                    </div>
                    <div class="sw-card">
                        <div class="sw-label">${extraWbText ? '4' : '3'}. 净水后近期剧情（${stMsgs.length} 楼）</div>
                        <pre class="sw-pre sw-pre-scroll">${escapeHtml(stMsgs.map((m, i) => `[楼层 ${i + 1} · ${m.name}]\n${m.message}`).join('\n\n---\n\n') || '（当前聊天室无有效正文）')}</pre>
                    </div>
                </div>
            `;
        });
    },

    // --- TAB 5: ⚙️ 设置 ---
    renderSettingsTab(container) {
        const cfg = assistantManager.getApiConfig();
        const apiPresets = Array.isArray(userState.apiPresets) ? userState.apiPresets : [];
        const purifierPresets = PurifierPresets.getAll();
        const exclTags = Array.isArray(userState.exclusionTags) ? userState.exclusionTags : DEFAULT_EXCLUSION_TAGS;

        container.innerHTML = `
            <div class="sw-section-stack">
                <div class="sw-card">
                    <div class="sw-label">独立 API 连接配置（不借用酒馆主连接）</div>
                    <div class="sw-field-row">
                        <select id="sw-api-preset-select" class="sw-select">
                            <option value="">切换 API 预设…</option>
                            ${apiPresets.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join('')}
                        </select>
                        <button type="button" class="sw-btn-sm" id="sw-api-preset-save">存预设</button>
                        <button type="button" class="sw-btn-sm" id="sw-api-preset-del">删预设</button>
                    </div>
                    <div class="sw-field-row">
                        <label class="sw-muted">协议类型</label>
                        <select id="sw-api-type" class="sw-select">
                            <option value="native" ${cfg.apiType === 'native' ? 'selected' : ''}>Google Native (v1beta)</option>
                            <option value="openai" ${cfg.apiType === 'openai' ? 'selected' : ''}>OpenAI / 反代兼容 (/v1)</option>
                        </select>
                    </div>
                    <input type="text" id="sw-api-url" class="sw-input" value="${escapeHtml(cfg.baseUrl || '')}" placeholder="Base URL（如 https://generativelanguage.googleapis.com）" />
                    <input type="password" id="sw-api-key" class="sw-input" value="${escapeHtml(cfg.apiKey || '')}" placeholder="API Key" />
                    <div class="sw-field-row">
                        <input type="text" id="sw-api-model" class="sw-input" value="${escapeHtml(cfg.model || '')}" placeholder="模型名称（如 gemini-2.5-flash）" />
                        <button type="button" class="sw-btn-sm" id="sw-api-fetch-models">拉取列表</button>
                    </div>
                    <select id="sw-api-model-select" class="sw-select" style="display:none;"></select>
                    <div class="sw-field-row">
                        <label class="sw-muted">温度 <input type="number" step="0.1" min="0" max="2" id="sw-api-temp" class="sw-input sw-input-sm" value="${cfg.temperature ?? 1.0}" /></label>
                        <label class="sw-muted">MaxTokens <input type="number" step="256" min="256" max="32768" id="sw-api-max" class="sw-input sw-input-sm" value="${cfg.maxTokens ?? 4096}" /></label>
                    </div>
                    <div class="sw-action-bar">
                        <button type="button" class="sw-btn-primary" id="sw-api-save">保存连接</button>
                        <button type="button" class="sw-btn-sm" id="sw-api-test">测试连接</button>
                    </div>
                </div>

                <div class="sw-card">
                    <div class="sw-label">吐槽触发与界面习惯</div>
                    <div class="sw-field-row">
                        <label class="sw-muted">自动触发概率：<b id="sw-cfg-freq-label">${userState.commentFrequency ?? 30}%</b></label>
                        <input type="range" id="sw-cfg-freq" min="0" max="100" step="1" value="${userState.commentFrequency ?? 30}" style="flex:1;" />
                    </div>
                    <div class="sw-field-row">
                        <label class="sw-muted">气泡锚定方式</label>
                        <select id="sw-cfg-comment-mode" class="sw-select">
                            <option value="anchor" ${userState.commentMode !== 'bottom' ? 'selected' : ''}>智能锚定段落 [P:n]</option>
                            <option value="bottom" ${userState.commentMode === 'bottom' ? 'selected' : ''}>始终置于楼层末尾</option>
                        </select>
                    </div>
                    <div class="sw-field-row">
                        <label class="sw-muted">好感/理智数值条</label>
                        <select id="sw-cfg-stat-mode" class="sw-select">
                            <option value="auto" ${(userState.lilithStatMode || 'auto') === 'auto' ? 'selected' : ''}>自动（莉莉丝开 / 西吉亚关）</option>
                            <option value="on" ${userState.lilithStatMode === 'on' ? 'selected' : ''}>全部角色开启</option>
                            <option value="off" ${userState.lilithStatMode === 'off' ? 'selected' : ''}>全部角色关闭</option>
                        </select>
                    </div>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-cfg-auto-send" ${userState.autoSend ? 'checked' : ''} /> 战术选项点击后直接自动发送</label>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-cfg-show-orb" ${userState.hideAvatar === false ? 'checked' : ''} /> 显示迷你悬浮球（默认关闭）</label>
                </div>

                <div class="sw-card">
                    <div class="sw-label">昆仑 IDE 正文净水器</div>
                    <div class="sw-field-row">
                        <select id="sw-purifier-preset" class="sw-select">
                            ${purifierPresets.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === userState.purifierPresetId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
                        </select>
                        <button type="button" class="sw-btn-sm" id="sw-purifier-save">存预设</button>
                        <button type="button" class="sw-btn-sm" id="sw-purifier-del">删预设</button>
                    </div>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-purifier-kunlun" ${userState.kunlunPipeline !== false ? 'checked' : ''} /> 启用昆仑 IDE 全链路净水（剥 AST/think/sumUp/choices，解包 hidden）</label>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-purifier-subtext" ${userState.keepInlineSubtext === true ? 'checked' : ''} /> 保留行内表里潜台词（转为“表面（潜台词：里层）”）</label>
                    <div style="margin-top:6px;">
                        <div class="sw-muted" style="margin-bottom:4px;">排除标签列表（逗号分隔，支持标签名或 Start|End）：</div>
                        <input type="text" id="sw-purifier-excl" class="sw-input" value="${escapeHtml(exclTags.join(', '))}" />
                    </div>
                    <details class="sw-accordion" style="margin-top:8px;">
                        <summary>自定义提取/替换正则 & 实时净水测试</summary>
                        <div class="sw-accordion-body sw-section-stack">
                            <label class="sw-inline-check"><input type="checkbox" id="sw-purifier-ext-en" ${userState.extractionEnabled ? 'checked' : ''} /> 启用自定义提取正则</label>
                            <input type="text" id="sw-purifier-ext-re" class="sw-input" value="${escapeHtml(userState.extractionRegex || '')}" placeholder="如 <正文>|</正文>" />
                            <label class="sw-inline-check"><input type="checkbox" id="sw-purifier-rep-en" ${userState.textReplacementEnabled ? 'checked' : ''} /> 启用自定义替换正则</label>
                            <input type="text" id="sw-purifier-rep-re" class="sw-input" value="${escapeHtml(userState.textReplacementRegex || '')}" placeholder="匹配正则" />
                            <input type="text" id="sw-purifier-rep-str" class="sw-input" value="${escapeHtml(userState.textReplacementString || '')}" placeholder="替换为" />
                            <textarea id="sw-purifier-test-in" class="sw-textarea" rows="3" placeholder="粘贴任意原始消息测试净水结果…"></textarea>
                            <button type="button" class="sw-btn-sm" id="sw-purifier-test-btn">测试净水效果</button>
                            <pre id="sw-purifier-test-out" class="sw-pre sw-pre-scroll" style="display:none;"></pre>
                        </div>
                    </details>
                </div>

                <div class="sw-card">
                    <div class="sw-label">昆仑四层破限握手协议</div>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-jb-enabled" ${userState.kunlunJailbreakEnabled !== false ? 'checked' : ''} /> 启用昆仑四层多角色握手（System + O_RDONLY + Prefill + StreamReady）</label>
                    <label class="sw-inline-check"><input type="checkbox" id="sw-jb-skip-think" ${userState.skipVerboseThinking !== false ? 'checked' : ''} /> 附带思考精简指令（降低思考模型延迟）</label>
                    <textarea id="sw-jb-addendum" class="sw-textarea" rows="2" placeholder="可选：追加自定义系统微调指令…">${escapeHtml(userState.customJailbreakAddendum || '')}</textarea>
                </div>

                <div class="sw-card">
                    <div class="sw-card-head-row">
                        <span class="sw-muted">Sigea world v${escapeHtml(UpdateManager.localVersion || EXTENSION_VERSION)}</span>
                        <button type="button" class="sw-btn-sm" id="sw-cfg-update-btn"><i class="fa-solid fa-cloud-arrow-down"></i> 检查更新</button>
                    </div>
                </div>
            </div>
        `;

        const readApiForm = () => ({
            apiType: container.querySelector('#sw-api-type').value,
            baseUrl: container.querySelector('#sw-api-url').value.trim(),
            apiKey: container.querySelector('#sw-api-key').value.trim(),
            model: container.querySelector('#sw-api-model').value.trim(),
            temperature: parseFloat(container.querySelector('#sw-api-temp').value) || 1.0,
            maxTokens: parseInt(container.querySelector('#sw-api-max').value, 10) || 4096,
        });

        container.querySelector('#sw-api-save')?.addEventListener('click', () => {
            userState.apiConfig = readApiForm();
            saveState();
            this.showToast('独立 API 配置已保存', 'success');
        });

        container.querySelector('#sw-api-test')?.addEventListener('click', async () => {
            this.showToast('正在测试 API 连接…', 'info');
            const res = await assistantManager.testConnection(readApiForm());
            if (res.ok) this.showToast(`连接成功：${res.reply}`, 'success');
            else this.showToast(`连接失败：${res.error}`, 'error');
        });

        container.querySelector('#sw-api-fetch-models')?.addEventListener('click', async () => {
            try {
                const models = await assistantManager.fetchModels(readApiForm());
                const sel = container.querySelector('#sw-api-model-select');
                if (models.length === 0) {
                    this.showToast('接口未返回可用模型列表', 'warning');
                    return;
                }
                sel.innerHTML = `<option value="">选择拉取到的模型 (${models.length})…</option>` +
                    models.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
                sel.style.display = 'block';
                sel.onchange = () => {
                    if (sel.value) container.querySelector('#sw-api-model').value = sel.value;
                };
                this.showToast(`已拉取 ${models.length} 个模型`, 'success');
            } catch (err) {
                this.showToast(`拉取模型失败：${err.message}`, 'error');
            }
        });

        container.querySelector('#sw-api-preset-select')?.addEventListener('change', (e) => {
            if (e.target.value && assistantManager.loadApiPreset(e.target.value)) {
                this.renderSettingsTab(container);
                this.showToast(`已载入 API 预设：${e.target.value}`, 'success');
            }
        });
        container.querySelector('#sw-api-preset-save')?.addEventListener('click', async () => {
            const name = await this.promptModal({
                title: '保存 API 预设',
                placeholder: '输入新的 API 预设名称…',
            });
            if (name && name.trim() && assistantManager.saveApiPreset(name.trim(), readApiForm())) {
                this.renderSettingsTab(container);
                this.showToast(`已保存预设：${name.trim()}`, 'success');
            }
        });
        container.querySelector('#sw-api-preset-del')?.addEventListener('click', () => {
            const name = container.querySelector('#sw-api-preset-select')?.value;
            if (!name) return;
            assistantManager.deleteApiPreset(name);
            this.renderSettingsTab(container);
            this.showToast(`已删除预设：${name}`, 'info');
        });

        const freqSlider = container.querySelector('#sw-cfg-freq');
        const freqLabel = container.querySelector('#sw-cfg-freq-label');
        freqSlider?.addEventListener('input', () => {
            userState.commentFrequency = parseInt(freqSlider.value, 10) || 0;
            if (freqLabel) freqLabel.textContent = `${userState.commentFrequency}%`;
            saveState();
            this.syncSettingsDrawerValues();
        });
        container.querySelector('#sw-cfg-comment-mode')?.addEventListener('change', (e) => { userState.commentMode = e.target.value; saveState(); });
        container.querySelector('#sw-cfg-stat-mode')?.addEventListener('change', (e) => { userState.lilithStatMode = e.target.value; saveState(); });
        container.querySelector('#sw-cfg-auto-send')?.addEventListener('change', (e) => { userState.autoSend = e.target.checked; saveState(); });
        container.querySelector('#sw-cfg-show-orb')?.addEventListener('change', (e) => {
            userState.hideAvatar = !e.target.checked;
            saveState();
            this.syncFloatingOrbVisibility();
            this.syncSettingsDrawerValues();
        });

        // Purifier bindings
        container.querySelector('#sw-purifier-preset')?.addEventListener('change', (e) => {
            PurifierPresets.applyPreset(e.target.value);
            this.renderSettingsTab(container);
            this.showToast('已切换净水器预设', 'success');
        });
        container.querySelector('#sw-purifier-save')?.addEventListener('click', async () => {
            const name = await this.promptModal({
                title: '保存净水器预设',
                placeholder: '输入新的净水器预设名称…',
            });
            if (name && name.trim()) {
                PurifierPresets.saveCustomPreset(name.trim());
                this.renderSettingsTab(container);
                this.showToast(`已保存净水预设：${name.trim()}`, 'success');
            }
        });
        container.querySelector('#sw-purifier-del')?.addEventListener('click', () => {
            const id = container.querySelector('#sw-purifier-preset')?.value;
            if (id && id.startsWith('custom_')) {
                PurifierPresets.deleteCustomPreset(id);
                this.renderSettingsTab(container);
                this.showToast('已删除自定义净水预设', 'info');
            } else {
                this.showToast('内置预设不可删除', 'warning');
            }
        });

        container.querySelector('#sw-purifier-kunlun')?.addEventListener('change', (e) => { userState.kunlunPipeline = e.target.checked; saveState(); });
        container.querySelector('#sw-purifier-subtext')?.addEventListener('change', (e) => { userState.keepInlineSubtext = e.target.checked; saveState(); });
        container.querySelector('#sw-purifier-excl')?.addEventListener('change', (e) => {
            userState.exclusionTags = e.target.value.split(/[,，\n]+/).map(s => s.trim()).filter(Boolean);
            saveState();
        });
        container.querySelector('#sw-purifier-ext-en')?.addEventListener('change', (e) => { userState.extractionEnabled = e.target.checked; saveState(); });
        container.querySelector('#sw-purifier-ext-re')?.addEventListener('change', (e) => { userState.extractionRegex = e.target.value; saveState(); });
        container.querySelector('#sw-purifier-rep-en')?.addEventListener('change', (e) => { userState.textReplacementEnabled = e.target.checked; saveState(); });
        container.querySelector('#sw-purifier-rep-re')?.addEventListener('change', (e) => { userState.textReplacementRegex = e.target.value; saveState(); });
        container.querySelector('#sw-purifier-rep-str')?.addEventListener('change', (e) => { userState.textReplacementString = e.target.value; saveState(); });
        container.querySelector('#sw-purifier-test-btn')?.addEventListener('click', () => {
            const raw = container.querySelector('#sw-purifier-test-in')?.value || '';
            const outEl = container.querySelector('#sw-purifier-test-out');
            if (!outEl) return;
            const cleaned = purifyMessage(raw, userState);
            outEl.textContent = cleaned || '（净水结果为空）';
            outEl.style.display = 'block';
        });

        // Jailbreak bindings
        container.querySelector('#sw-jb-enabled')?.addEventListener('change', (e) => { userState.kunlunJailbreakEnabled = e.target.checked; saveState(); });
        container.querySelector('#sw-jb-skip-think')?.addEventListener('change', (e) => { userState.skipVerboseThinking = e.target.checked; saveState(); });
        container.querySelector('#sw-jb-addendum')?.addEventListener('change', (e) => { userState.customJailbreakAddendum = e.target.value; saveState(); });
        container.querySelector('#sw-cfg-update-btn')?.addEventListener('click', () => UpdateManager.checkUpdate(false));
    },

    // --- Native Glass Input Modal (Android WebView / Luker safe replacement for window.prompt) ---
    promptModal({ title = '输入内容', placeholder = '', defaultValue = '', multiline = false, confirmText = '确定' } = {}) {
        return new Promise((resolve) => {
            let settled = false;
            const finish = (val, close) => {
                if (settled) return;
                settled = true;
                close();
                resolve(val);
            };

            this.openSubmodal(title, (bodyEl, close) => {
                const inputHtml = multiline
                    ? `<textarea id="sw-prompt-input" class="sw-textarea" rows="4" placeholder="${escapeHtml(placeholder)}">${escapeHtml(defaultValue)}</textarea>`
                    : `<input type="text" id="sw-prompt-input" class="sw-input" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}" />`;

                bodyEl.innerHTML = `
                    <div class="sw-section-stack">
                        ${inputHtml}
                        <div class="sw-action-bar" style="justify-content:flex-end;">
                            <button type="button" class="sw-btn-sm" id="sw-prompt-cancel">取消</button>
                            <button type="button" class="sw-btn-primary" id="sw-prompt-ok">${escapeHtml(confirmText)}</button>
                        </div>
                    </div>
                `;

                const bd = document.getElementById('sigea-world-submodal-backdrop');
                bd?.addEventListener('click', (e) => {
                    if (e.target === bd) finish(null, close);
                });
                bd?.querySelector('.sw-sub-close')?.addEventListener('click', () => finish(null, close));

                const inputEl = bodyEl.querySelector('#sw-prompt-input');
                bodyEl.querySelector('#sw-prompt-cancel')?.addEventListener('click', () => finish(null, close));
                bodyEl.querySelector('#sw-prompt-ok')?.addEventListener('click', () => finish(inputEl ? inputEl.value : '', close));

                inputEl?.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        finish(null, close);
                    } else if (!multiline && e.key === 'Enter') {
                        e.preventDefault();
                        finish(inputEl.value, close);
                    }
                });

                setTimeout(() => {
                    inputEl?.focus();
                    if (inputEl && typeof inputEl.select === 'function' && !multiline) inputEl.select();
                }, 40);
            });
        });
    },

    // --- Shared Sub-Modal Helper ---
    openSubmodal(title, mountFn) {
        document.getElementById('sigea-world-submodal-backdrop')?.remove();
        const bd = document.createElement('div');
        bd.id = 'sigea-world-submodal-backdrop';
        bd.setAttribute('translate', 'no');
        bd.className = 'notranslate sw-submodal-backdrop';
        bd.innerHTML = `
            <div class="sw-submodal-panel">
                <div class="sw-modal-header">
                    <span class="sw-label" style="margin:0;">${escapeHtml(title)}</span>
                    <button type="button" class="sw-icon-btn sw-sub-close"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="sw-submodal-body"></div>
            </div>
        `;
        const close = () => bd.remove();
        bd.addEventListener('click', (e) => { if (e.target === bd) close(); });
        bd.querySelector('.sw-sub-close')?.addEventListener('click', close);
        document.body.appendChild(bd);
        mountFn(bd.querySelector('.sw-submodal-body'), close);
    },

    // --- Embedded ACU Dashboard Mount (when injectDashboard === true) ---
    injectEmbeddedDashboard() {
        if (typeof document === 'undefined') return;
        const existing = document.querySelectorAll('.sigea-embedded-dashboard-container');
        if (!userState.injectDashboard) {
            existing.forEach(el => el.remove());
            return;
        }
        const allMes = document.querySelectorAll('#chat .mes');
        if (allMes.length === 0) return;
        const lastMes = allMes[allMes.length - 1];
        const mesText = lastMes.querySelector('.mes_text');
        if (!mesText) return;

        existing.forEach(el => {
            if (!lastMes.contains(el)) el.remove();
        });

        let container = mesText.querySelector('.sigea-embedded-dashboard-container');
        if (!container) {
            container = document.createElement('div');
            container.className = 'notranslate sigea-embedded-dashboard-container';
            container.setAttribute('translate', 'no');
            mesText.appendChild(container);
        }
        InnerWorldManager.renderDashboardOnly(container, (m) => this.showToast(m, 'info'), (opts) => this.promptModal(opts));
    },
};
