// modules/update_manager.js — Online version check against GitHub CNAkria/Sigea-world

import { EXTENSION_VERSION, EXT_BASE_URL, resolveAssetUrl } from './config.js';
import { getSTContext } from './storage.js';

export function getInstalledFolderName() {
    try {
        const parsed = new URL(EXT_BASE_URL);
        const segs = parsed.pathname.split('/').filter(Boolean);
        const last = segs[segs.length - 1];
        if (last) return decodeURIComponent(last);
    } catch {
        // Fallback below
    }
    return 'Sigea-world';
}

export const UpdateManager = {
    localVersion: EXTENSION_VERSION,
    remoteUrl: 'https://raw.githubusercontent.com/CNAkria/Sigea-world/main/manifest.json',
    hasUpdate: false,
    remoteVersion: null,
    initialized: false,

    async init() {
        if (this.initialized) return;
        try {
            const manifestUrl = resolveAssetUrl('manifest.json');
            if (typeof fetch === 'function' && (manifestUrl.startsWith('http://') || manifestUrl.startsWith('https://') || manifestUrl.startsWith('/'))) {
                const resp = await fetch(`${manifestUrl}?t=${Date.now()}`);
                if (resp.ok) {
                    const data = await resp.json();
                    if (data?.version) this.localVersion = data.version;
                }
            }
        } catch {
            // Keep default EXTENSION_VERSION
        }
        this.initialized = true;
    },

    isNewer(remote, local) {
        if (!remote || !local) return false;
        const rParts = String(remote).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const lParts = String(local).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const len = Math.max(rParts.length, lParts.length);
        for (let i = 0; i < len; i++) {
            const r = rParts[i] || 0;
            const l = lParts[i] || 0;
            if (r > l) return true;
            if (r < l) return false;
        }
        return false;
    },

    async checkUpdate(silent = true) {
        if (!this.initialized) await this.init();
        try {
            const resp = await fetch(`${this.remoteUrl}?t=${Date.now()}`);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const remoteManifest = await resp.json();
            this.remoteVersion = remoteManifest?.version || null;
            this.hasUpdate = this.isNewer(this.remoteVersion, this.localVersion);

            if (this.hasUpdate) {
                this.showUpdateBadge();
                if (!silent && typeof globalThis.toastr !== 'undefined') {
                    globalThis.toastr.info(`Sigea world 发现新版本 v${this.remoteVersion}（当前 v${this.localVersion}）`);
                }
            } else if (!silent && typeof globalThis.toastr !== 'undefined') {
                globalThis.toastr.success(`Sigea world 已是最新版本 v${this.localVersion}`);
            }
            return { ok: true, hasUpdate: this.hasUpdate, localVersion: this.localVersion, remoteVersion: this.remoteVersion };
        } catch (err) {
            if (!silent && typeof globalThis.toastr !== 'undefined') {
                globalThis.toastr.warning(`检查更新失败：${err.message}`);
            }
            return { ok: false, error: err.message, localVersion: this.localVersion };
        }
    },

    async updateAndReload() {
        const ctx = getSTContext();
        const execCmd = ctx?.executeSlashCommands || (typeof window !== 'undefined' ? window.executeSlashCommands : null);
        if (typeof execCmd !== 'function') {
            if (typeof globalThis.toastr !== 'undefined') {
                globalThis.toastr.info('请在酒馆扩展管理界面点击 Sigea world 的更新按钮，然后刷新页面。');
            }
            return;
        }

        try {
            const folderName = getInstalledFolderName();
            const res = await execCmd(`/extensions-update ${folderName}`);
            if (res && res.isError) {
                await execCmd(`/extension-update ${folderName}`);
            }
            if (typeof globalThis.toastr !== 'undefined') {
                globalThis.toastr.info('已触发扩展同步，2 秒后刷新页面生效。');
            }
            setTimeout(() => {
                if (typeof window !== 'undefined') window.location.reload();
            }, 2000);
        } catch (err) {
            if (typeof globalThis.toastr !== 'undefined') {
                globalThis.toastr.error(`更新失败：${err.message}`);
            }
        }
    },

    showUpdateBadge() {
        if (typeof document === 'undefined') return;
        const header = document.querySelector('#sigea-world-settings .inline-drawer-header b');
        if (!header || header.querySelector('.sw-update-badge')) return;
        const badge = document.createElement('span');
        badge.className = 'sw-update-badge';
        badge.textContent = `v${this.remoteVersion} 可更新`;
        badge.addEventListener('click', (e) => {
            e.stopPropagation();
            this.updateAndReload();
        });
        header.appendChild(badge);
    },
};
