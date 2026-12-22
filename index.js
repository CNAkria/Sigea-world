// index.js — Sigea world v4.3.2 native ES module entry point (SillyTavern PC & Luker Android)

import { validateState, getSTContext } from './modules/storage.js';
import { loadSigeaSeed } from './modules/persona.js';
import { CommentRenderer } from './modules/comment_renderer.js';
import { assistantManager } from './modules/assistant_manager.js';
import { EntityManager } from './modules/entity_manager.js';
import { UIManager } from './modules/ui_manager.js';
import { EventManager } from './modules/events.js';
import { UpdateManager } from './modules/update_manager.js';
import { FastChannel } from './modules/fast_channel.js';
import { ProseColorizer } from './modules/prose_colorizer.js';
import { OptionDock } from './modules/option_dock.js';
import * as PaletteRegistry from './modules/palette_registry.js';

let booted = false;
let bootingPromise = null;

async function boot() {
    if (booted) return;
    if (typeof window !== 'undefined' && window.__SIGEA_WORLD_INITIALIZED__) {
        booted = true;
        return;
    }
    if (bootingPromise) return bootingPromise;

    bootingPromise = (async () => {
        try {
            validateState();
            await loadSigeaSeed();

            EntityManager.assistant = assistantManager;
            assistantManager.bindUI(UIManager);
            CommentRenderer.configure({
                onTriggerFloor: (mesId) => assistantManager.triggerFloorComment(mesId),
                onRefreshComment: (mesId, commentId, personaId) =>
                    assistantManager.triggerFloorComment(mesId, {
                        personaIdOverride: personaId,
                        replaceCommentId: commentId,
                    }),
                onReplyComment: (mesId, commentId, replyText) =>
                    assistantManager.replyToFloorComment(mesId, commentId, replyText),
                onQuoteToChat: (mesId, commentDisplay) =>
                    UIManager.openQuoteToChat(mesId, commentDisplay),
                onSummonPersona: (mesId, pickedId) =>
                    assistantManager.triggerFloorComment(mesId, {
                        personaIdOverride: pickedId,
                        replyToExistingFloorComments: true,
                    }),
            });

            await UIManager.init();
            OptionDock.init();
            EventManager.init(UIManager);
            assistantManager.startHeartbeat();
            UpdateManager.checkUpdate(true).catch(() => {});

            booted = true;
            if (typeof window !== 'undefined') {
                window.__SIGEA_WORLD_INITIALIZED__ = true;
                window.SigeaWorld = {
                    open: () => UIManager.openModal(),
                    close: () => UIManager.closeModal(),
                    toggle: () => UIManager.toggleModal(),
                    commentLatest: () => assistantManager.manualComment(),
                    commentFloor: (mesId, opts) => assistantManager.triggerFloorComment(mesId, opts),
                    clearFloorComments: (mesId, opts) => CommentRenderer.clearFloorComments(mesId, opts),
                    clearAllChatComments: () => CommentRenderer.clearAllChatComments(),
                    runFastChannel: (mesId, opts) => FastChannel.runForFloor(mesId, opts),
                    renderAllColorizer: () => ProseColorizer.renderAllFloors(),
                    clean,
                    UIManager,
                    assistantManager,
                    CommentRenderer,
                    EntityManager,
                    FastChannel,
                    ProseColorizer,
                    OptionDock,
                    PaletteRegistry,
                };
            }
            console.log('[Sigea world] v4.3.0 initialized successfully.');
        } catch (err) {
            console.error('[Sigea world] Boot error:', err);
        } finally {
            bootingPromise = null;
        }
    })();

    return bootingPromise;
}

/**
 * Synchronous SillyTavern extension lifecycle hook: activate()
 */
export function activate() {
    boot();
}

/**
 * Synchronous SillyTavern extension lifecycle hook: clean()
 */
export function clean() {
    EventManager.destroy();
    OptionDock.destroy();
    ProseColorizer.clearAllFloors();
    assistantManager.stopHeartbeat();
    UIManager.destroy();
    booted = false;
    if (typeof window !== 'undefined') {
        delete window.__SIGEA_WORLD_INITIALIZED__;
        delete window.SigeaWorld;
    }
}

// Auto-boot safely on APP_READY or DOM ready in browser environments
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const startWhenReady = () => {
        const ctx = getSTContext();
        const eventSource = ctx?.eventSource;
        const appReadyEvt = ctx?.event_types?.APP_READY;

        if (eventSource && appReadyEvt && !document.getElementById('top-settings-holder')) {
            eventSource.once?.(appReadyEvt, () => boot());
        }

        if (typeof window.jQuery === 'function') {
            window.jQuery(() => {
                setTimeout(() => boot(), 350);
            });
        } else if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => setTimeout(() => boot(), 350), { once: true });
        } else {
            setTimeout(() => boot(), 350);
        }
    };

    startWhenReady();
}
