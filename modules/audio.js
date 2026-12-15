// modules/audio.js — Speech synthesis wrapper with Android WebView & multi-persona support

import { userState, saveState } from './storage.js';
import { getActivePersona, getPersonaById } from './persona.js';

export const AudioSys = {
    get muted() {
        return userState.muted !== false;
    },
    set muted(val) {
        userState.muted = Boolean(val);
        saveState();
    },

    isSupported() {
        return typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
    },

    toggleMute() {
        this.muted = !this.muted;
        this.stop();
        return this.muted;
    },

    stop() {
        if (this.isSupported()) {
            try {
                window.speechSynthesis.cancel();
            } catch {
                // Ignore WebView errors
            }
        }
    },

    getVoice(targetName = 'Xiaoyi') {
        if (!this.isSupported()) return null;
        const voices = window.speechSynthesis.getVoices() || [];
        let voice = voices.find(v => v.name.includes(targetName) && v.name.includes('Neural'));
        if (!voice) voice = voices.find(v => v.name.includes(targetName));
        if (!voice) voice = voices.find(v => (v.lang === 'zh-CN' || v.lang === 'zh_CN') && v.name.includes('Neural'));
        if (!voice) voice = voices.find(v => v.lang && v.lang.toLowerCase().startsWith('zh'));
        return voice || null;
    },

    speak(text, personaId = null, forceSpeak = false) {
        if (!forceSpeak && this.muted) return;
        if (!text || !this.isSupported()) return;

        const cleanText = String(text)
            .replace(/\[[^\]]*\]/g, '')
            .replace(/\([^)]*\)/g, '')
            .replace(/（[^）]*）/g, '')
            .replace(/[*#`~]/g, '')
            .trim();

        if (!cleanText) return;

        try {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(cleanText);
            const persona = personaId ? getPersonaById(personaId) : getActivePersona();
            const voiceCfg = persona?.voice || { pitch: 1.0, rate: 1.05, base: 'Xiaoyi' };
            const userTts = userState.ttsConfig || {};

            const v = this.getVoice(voiceCfg.base || 'Xiaoyi');
            if (v) utterance.voice = v;
            utterance.lang = 'zh-CN';
            utterance.pitch = Number(userTts.pitch) || voiceCfg.pitch || 1.0;
            utterance.rate = Number(userTts.rate) || voiceCfg.rate || 1.05;

            window.speechSynthesis.speak(utterance);
        } catch (err) {
            console.warn('[Sigea world] TTS speak failed:', err);
        }
    },
};

if (typeof window !== 'undefined' && window.speechSynthesis) {
    try {
        window.speechSynthesis.onvoiceschanged = () => {
            window.speechSynthesis.getVoices();
        };
    } catch {
        // Ignore
    }
}
