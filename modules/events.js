// modules/events.js — SillyTavern & Luker lifecycle hooks, Swipe sync, MutationObserver & visibilitychange power-saving

import { getSTContext, userState } from './storage.js';
import { CommentRenderer } from './comment_renderer.js';
import { assistantManager } from './assistant_manager.js';
import { EntityManager } from './entity_manager.js';
import { InnerWorldManager } from './inner_world_manager.js';
import { clearWorldbookCache } from './worldbook_bridge.js';
import { FastChannel } from './fast_channel.js';
import { ProseColorizer } from './prose_colorizer.js';
import { OptionDock } from './option_dock.js';

export const EventManager = {
    unsubscribers: [],
    chatObserver: null,
    visibilityHandler: null,
    swipeClickHandler: null,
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

        // 1. Re-attach sidecar comments & floor trigger buttons whenever ST renders, updates, or swipes messages
        const scheduleFloorRender = (mesId, delay = 110) => {
            const parsedId = typeof mesId === 'object' && mesId !== null
                ? (mesId.messageId ?? mesId.mesId ?? mesId.id)
                : mesId;
            const numId = parsedId !== undefined && parsedId !== null ? Number(parsedId) : NaN;
            const key = Number.isFinite(numId) ? String(numId) : 'all';

            if (this.renderDebounceMap.has(key)) {
                clearTimeout(this.renderDebounceMap.get(key));
            }
            const timer = setTimeout(() => {
                this.renderDebounceMap.delete(key);
                if (Number.isFinite(numId)) {
                    ProseColorizer.renderFloor(numId);
                    CommentRenderer.renderFloorById(numId);
                } else {
                    ProseColorizer.renderAllFloors();
                    CommentRenderer.renderAllFloors();
                }
                OptionDock.mountOrUpdate();
                this.ui?.injectEmbeddedDashboard?.();
            }, delay);
            this.renderDebounceMap.set(key, timer);
        };

        [
            eventTypes.CHARACTER_MESSAGE_RENDERED,
            eventTypes.USER_MESSAGE_RENDERED,
            eventTypes.MESSAGE_UPDATED,
            'message_rendered',
        ].forEach(evt => bindSTEvent(evt, (messageId) => scheduleFloorRender(messageId, 110)));

        // 1b. MESSAGE_SWIPED: 0ms immediate swipe cache render for colorizer, dock & sidecar comments
        bindSTEvent(eventTypes.MESSAGE_SWIPED || 'message_swiped', (messageId) => {
            const parsedId = typeof messageId === 'object' && messageId !== null
                ? (messageId.messageId ?? messageId.mesId ?? messageId.id)
                : messageId;
            const numId = parsedId !== undefined && parsedId !== null ? Number(parsedId) : NaN;
            if (Number.isFinite(numId)) {
                ProseColorizer.renderFloor(numId);
                OptionDock.mountOrUpdate();
            }
            scheduleFloorRender(messageId, 70);
        });

        // 2. Chat changed -> clear stale caches, reload chat-scoped theater state, self-heal Luker topbar/wand & re-mount floors
        bindSTEvent(eventTypes.CHAT_CHANGED, () => {
            clearWorldbookCache();
            assistantManager.clearAutoEvaluatedSwipes();
            FastChannel.clearCompletedFloors();
            setTimeout(() => {
                this.ui?.mountTopbarEntry?.();
                this.ui?.mountWandMenuEntry?.();
                this.ui?.syncTheaterBar?.();
                ProseColorizer.renderAllFloors();
                CommentRenderer.renderAllFloors();
                OptionDock.mountOrUpdate();
                this.ui?.injectEmbeddedDashboard?.();
                this.ui?.refreshWorldbookStatus?.();
            }, 250);
        });

        // 3. Character selected -> refresh worldbook cache & optional entity sync
        bindSTEvent(eventTypes.CHARACTER_SELECTED, () => {
            clearWorldbookCache();
            setTimeout(() => {
                this.ui?.refreshWorldbookStatus?.();
                this.ui?.syncTheaterBar?.();
                if (userState.entityEnabled === true) {
                    EntityManager.updateWorldbook().catch(() => {});
                }
            }, 400);
        });

        // 4. Generation ended -> optional entity/passive tags + single-shot auto-comment roll with swipe dedupe
        bindSTEvent(eventTypes.GENERATION_ENDED, async () => {
            const currentCtx = getSTContext();
            const chat = currentCtx?.chat || [];
            if (chat.length === 0) return;

            const lastIdx = chat.length - 1;
            const lastMsg = chat[lastIdx];
            if (!lastMsg) return;

            if (((userState.entityEnabled === true && userState.entityAllowMainQuestTags === true) || userState.captureStoryStatTags === true) && lastMsg.mes) {
                await EntityManager.processTags(lastMsg.mes, lastIdx).catch(() => {});
            }

            this.ui?.injectEmbeddedDashboard?.();

            if (!lastMsg.is_user && !lastMsg.is_system && lastMsg.mes) {
                // Channel A (In-Scene Fast Channel): immediate 0ms local prepass + single merged secondary API call for </> colorizing & action choices
                ProseColorizer.renderFloor(lastIdx);
                OptionDock.mountOrUpdate();
                if (userState.enableProseColorizer !== false || userState.enableActionChoices !== false) {
                    setTimeout(() => {
                        FastChannel.runForFloor(lastIdx, { mode: 'both', force: false }).catch(() => {});
                    }, 180);
                }

                // Channel B (Off-Scene / Companion Commentary): independent probabilistic roll
                const freq = Number(userState.commentFrequency);
                const effectiveFreq = Number.isFinite(freq) ? freq : 30;
                if (effectiveFreq > 0 && Math.random() * 100 < effectiveFreq) {
                    setTimeout(() => {
                        if (typeof document !== 'undefined' && document.hidden) return;
                        assistantManager.triggerFloorComment(lastIdx, { isAuto: true });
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

        // 8. Fallback delegated swipe arrow click sync on #chat (.swipe_left / .swipe_right)
        if (typeof document !== 'undefined') {
            const chatEl = document.getElementById('chat');
            if (chatEl) {
                this.swipeClickHandler = (e) => {
                    const arrow = e.target?.closest?.('.swipe_left, .swipe_right');
                    if (!arrow) return;
                    const mesEl = arrow.closest('.mes');
                    const mesId = mesEl ? parseInt(mesEl.getAttribute('mesid'), 10) : NaN;
                    setTimeout(() => {
                        if (Number.isFinite(mesId)) {
                            ProseColorizer.renderFloor(mesId);
                            CommentRenderer.renderFloorById(mesId);
                        } else {
                            ProseColorizer.renderAllFloors();
                            CommentRenderer.renderAllFloors();
                        }
                        OptionDock.mountOrUpdate();
                        this.ui?.injectEmbeddedDashboard?.();
                    }, 80);
                };
                chatEl.addEventListener('click', this.swipeClickHandler, true);
            }
        }

        // 9. MutationObserver on #chat for newly mounted .mes elements
        if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
            const chatEl = document.getElementById('chat');
            if (chatEl) {
                const isOwnNode = (node) => {
                    if (!node || node.nodeType !== 1) return false;
                    return (
                        node.classList.contains('sigea-world-comment-card') ||
                        node.classList.contains('sigea-floor-trigger-btn') ||
                        node.classList.contains('sigea-floor-summon-btn') ||
                        node.classList.contains('sw-summon-bar') ||
                        node.classList.contains('sw-stat-float') ||
                        node.classList.contains('sw-colored-span') ||
                        node.classList.contains('sw-fc-shimmer-bar') ||
                        node.classList.contains('acu-embedded-options-container') ||
                        node.classList.contains('sw-void-core-dock') ||
                        node.classList.contains('sigea-embedded-dashboard-container') ||
                        Boolean(node.closest?.('.sigea-world-comment-card, .sw-summon-bar, .sigea-embedded-dashboard-container, .acu-embedded-options-container, .sw-void-core-dock'))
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
                        touchedFloors.forEach(mesEl => {
                            ProseColorizer.renderFloor(mesEl);
                            CommentRenderer.renderFloor(mesEl);
                        });
                        OptionDock.mountOrUpdate();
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

        // Immediate 0ms mount for already-rendered floors + delayed self-healing after late theme scripts
        this.ui?.mountTopbarEntry?.();
        this.ui?.mountWandMenuEntry?.();
        ProseColorizer.renderAllFloors();
        CommentRenderer.renderAllFloors();
        OptionDock.mountOrUpdate();
        this.ui?.injectEmbeddedDashboard?.();

        setTimeout(() => {
            this.ui?.mountTopbarEntry?.();
            this.ui?.mountWandMenuEntry?.();
            ProseColorizer.renderAllFloors();
            CommentRenderer.renderAllFloors();
            OptionDock.mountOrUpdate();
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
        if (this.swipeClickHandler && typeof document !== 'undefined') {
            document.getElementById('chat')?.removeEventListener('click', this.swipeClickHandler, true);
            this.swipeClickHandler = null;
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
