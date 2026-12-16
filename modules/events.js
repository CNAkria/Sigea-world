// modules/events.js — SillyTavern & Luker lifecycle hooks, MutationObserver & visibilitychange power-saving

import { getSTContext, userState } from './storage.js';
import { CommentRenderer } from './comment_renderer.js';
import { assistantManager } from './assistant_manager.js';
import { EntityManager } from './entity_manager.js';
import { InnerWorldManager } from './inner_world_manager.js';
import { clearWorldbookCache } from './worldbook_bridge.js';

export const EventManager = {
    unsubscribers: [],
    chatObserver: null,
    visibilityHandler: null,
    acuHandler: null,
    dashDebounceTimer: null,
    renderDebounceMap: new Map(),
    ui: null,

    init(uiRef) {
        this.destroy();
        this.ui = uiRef || null;

        const ctx = getSTContext();
        const eventSource = ctx?.eventSource;
        const eventTypes = ctx?.event_types || {};

        const bindSTEvent = (evtName, handler) => {
            if (!eventSource || !evtName) return;
            if (typeof eventSource.on === 'function') {
                eventSource.on(evtName, handler);
                this.unsubscribers.push(() => {
                    try {
                        if (typeof eventSource.removeListener === 'function') {
                            eventSource.removeListener(evtName, handler);
                        } else if (typeof eventSource.off === 'function') {
                            eventSource.off(evtName, handler);
                        }
                    } catch {
                        // Ignore
                    }
                });
            }
        };

        // 1. Re-attach sidecar comments & floor trigger button whenever ST renders or updates messages
        const scheduleFloorRender = (mesId) => {
            const key = String(mesId ?? 'all');
            if (this.renderDebounceMap.has(key)) {
                clearTimeout(this.renderDebounceMap.get(key));
            }
            const timer = setTimeout(() => {
                this.renderDebounceMap.delete(key);
                if (typeof mesId === 'number' && !Number.isNaN(mesId)) {
                    CommentRenderer.renderFloorById(mesId);
                } else {
                    CommentRenderer.renderAllFloors();
                }
                this.ui?.injectEmbeddedDashboard?.();
            }, 120);
            this.renderDebounceMap.set(key, timer);
        };

        [
            eventTypes.CHARACTER_MESSAGE_RENDERED,
            eventTypes.USER_MESSAGE_RENDERED,
            eventTypes.MESSAGE_UPDATED,
            'message_rendered',
        ].forEach(evt => bindSTEvent(evt, (messageId) => scheduleFloorRender(messageId)));

        // 2. Chat changed -> clear stale caches, self-heal Luker topbar/wand entry & re-mount all floor comments
        bindSTEvent(eventTypes.CHAT_CHANGED, () => {
            clearWorldbookCache();
            setTimeout(() => {
                this.ui?.mountTopbarEntry?.();
                this.ui?.mountWandMenuEntry?.();
                CommentRenderer.renderAllFloors();
                this.ui?.injectEmbeddedDashboard?.();
                this.ui?.refreshWorldbookStatus?.();
            }, 250);
        });

        // 3. Character selected -> refresh worldbook cache & optional entity sync
        bindSTEvent(eventTypes.CHARACTER_SELECTED, () => {
            clearWorldbookCache();
            setTimeout(() => {
                this.ui?.refreshWorldbookStatus?.();
                if (userState.entityEnabled === true) {
                    EntityManager.updateWorldbook().catch(() => {});
                }
            }, 400);
        });

        // 4. Generation ended -> process optional entity tags + roll auto comment probability
        bindSTEvent(eventTypes.GENERATION_ENDED, async () => {
            const currentCtx = getSTContext();
            const chat = currentCtx?.chat || [];
            if (chat.length === 0) return;

            const lastIdx = chat.length - 1;
            const lastMsg = chat[lastIdx];
            if (!lastMsg) return;

            if (userState.entityEnabled === true && lastMsg.mes) {
                await EntityManager.processTags(lastMsg.mes, lastIdx).catch(() => {});
            }

            this.ui?.injectEmbeddedDashboard?.();

            if (!lastMsg.is_user && !lastMsg.is_system && lastMsg.mes) {
                const freq = Number(userState.commentFrequency);
                const effectiveFreq = Number.isFinite(freq) ? freq : 30;
                if (effectiveFreq > 0 && Math.random() * 100 < effectiveFreq) {
                    setTimeout(() => {
                        assistantManager.triggerFloorComment(lastIdx);
                    }, 900);
                }
            }
        });

        // 5. Before combine prompts -> strip legacy [莉莉丝] inline tags & handle optional entity injection
        bindSTEvent(eventTypes.GENERATE_BEFORE_COMBINE_PROMPTS, (data) => {
            if (!data) return;

            if (userState.entityEnabled === true && EntityManager.lastMaterializationContent) {
                const prefix = `### SIGEA_WORLD_ENTITY_INJECTION ###\n${EntityManager.lastMaterializationContent}\n### END_SIGEA_WORLD_ENTITY_INJECTION ###\n\n`;
                if (typeof data.description === 'string' && !data.description.startsWith(prefix)) {
                    data.description = prefix + data.description;
                }
            }

            if (Array.isArray(data.chat)) {
                for (const msg of data.chat) {
                    if (msg && typeof msg.mes === 'string' && msg.mes.includes('[莉莉丝]')) {
                        msg.mes = msg.mes.replace(/\[莉莉丝\][\s\S]*?\[\/莉莉丝\]/g, '').trim();
                    }
                }
            }
        });

        // 6. ACU database live refresh listener
        if (typeof window !== 'undefined') {
            this.acuHandler = () => {
                const iwContainer = document.getElementById('lilith-inner-world');
                if (iwContainer && userState.isInnerWorld) {
                    InnerWorldManager.render(iwContainer, (m) => assistantManager.notify(m, 'info'), (m) => assistantManager.notify(m, 'info'));
                }
                this.ui?.injectEmbeddedDashboard?.();
            };
            window.addEventListener('acu:data_updated', this.acuHandler);
        }

        // 7. Luker Android WebView visibilitychange power-saving (pause timers in background)
        if (typeof document !== 'undefined') {
            this.visibilityHandler = () => {
                if (document.hidden) {
                    assistantManager.pauseHeartbeatTimer();
                } else {
                    assistantManager.resumeHeartbeatTimer();
                }
            };
            document.addEventListener('visibilitychange', this.visibilityHandler);
        }

        // 8. MutationObserver on #chat for newly mounted .mes elements
        if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
            const chatEl = document.getElementById('chat');
            if (chatEl) {
                const isOwnNode = (node) => {
                    if (!node || node.nodeType !== 1) return false;
                    return (
                        node.classList.contains('sigea-world-comment-card') ||
                        node.classList.contains('sigea-floor-trigger-btn') ||
                        node.classList.contains('sigea-embedded-dashboard-container') ||
                        Boolean(node.closest?.('.sigea-world-comment-card, .sigea-embedded-dashboard-container'))
                    );
                };

                this.chatObserver = new MutationObserver((mutations) => {
                    const touchedFloors = new Set();
                    let needDash = false;

                    for (const mut of mutations) {
                        const targetEl = mut.target.nodeType === 3 ? mut.target.parentElement : mut.target;
                        if (isOwnNode(targetEl)) continue;

                        if (mut.type === 'childList') {
                            for (const added of mut.addedNodes) {
                                if (added.nodeType !== 1 || isOwnNode(added)) continue;
                                if (added.classList.contains('mes')) {
                                    touchedFloors.add(added);
                                    needDash = true;
                                } else {
                                    const nested = added.querySelectorAll?.('.mes');
                                    if (nested && nested.length > 0) {
                                        nested.forEach(n => touchedFloors.add(n));
                                        needDash = true;
                                    }
                                }
                            }
                        }
                    }

                    if (touchedFloors.size > 0) {
                        touchedFloors.forEach(mesEl => CommentRenderer.renderFloor(mesEl));
                    }
                    if (needDash) {
                        if (this.dashDebounceTimer) clearTimeout(this.dashDebounceTimer);
                        this.dashDebounceTimer = setTimeout(() => {
                            this.ui?.injectEmbeddedDashboard?.();
                        }, 450);
                    }
                });

                this.chatObserver.observe(chatEl, { childList: true, subtree: true });
            }
        }

        // Initial pass on existing chat messages + Luker topbar self-healing after late theme scripts
        setTimeout(() => {
            this.ui?.mountTopbarEntry?.();
            this.ui?.mountWandMenuEntry?.();
            CommentRenderer.renderAllFloors();
            this.ui?.injectEmbeddedDashboard?.();
        }, 350);
        setTimeout(() => {
            this.ui?.mountTopbarEntry?.();
            this.ui?.mountWandMenuEntry?.();
        }, 1800);
    },

    destroy() {
        for (const unsub of this.unsubscribers) {
            try { unsub(); } catch { /* ignore */ }
        }
        this.unsubscribers = [];

        if (this.chatObserver) {
            this.chatObserver.disconnect();
            this.chatObserver = null;
        }
        if (this.visibilityHandler && typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.visibilityHandler);
            this.visibilityHandler = null;
        }
        if (this.acuHandler && typeof window !== 'undefined') {
            window.removeEventListener('acu:data_updated', this.acuHandler);
            this.acuHandler = null;
        }
        if (this.dashDebounceTimer) {
            clearTimeout(this.dashDebounceTimer);
            this.dashDebounceTimer = null;
        }
        for (const timer of this.renderDebounceMap.values()) {
            clearTimeout(timer);
        }
        this.renderDebounceMap.clear();
    },
};
