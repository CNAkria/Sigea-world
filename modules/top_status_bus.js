// Shared idempotent top adaptive 1/2/3-block status bar bus across Luker plugins.
// Safe in both browser/WebView and headless Node test environments.

const GLOBAL_BUS_KEY = '__LUKER_TOP_STATUS_BAR__';
const BUS_VERSION = 1;
const DOCK_ID = 'luker-top-status-dock';
const STYLE_ID = 'luker-top-status-dock-style';

function stripExcl(value) {
  return String(value ?? '').replace(/[！!]+/g, '').trim();
}

function buildBusStylesCss() {
  return `
@keyframes ltsb-spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

#${DOCK_ID} {
  position: fixed;
  left: 8px;
  right: 8px;
  top: calc(44px + env(safe-area-inset-top, 0px));
  height: 40px;
  z-index: 2147482900;
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: 6px;
  pointer-events: none;
  box-sizing: border-box;
}

#${DOCK_ID}[hidden],
#${DOCK_ID}[data-count="0"] {
  display: none !important;
}

#${DOCK_ID} .ltsb-block {
  flex: 1 1 0%;
  min-width: 0;
  height: 40px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-sizing: border-box;
  overflow: hidden;
  backdrop-filter: blur(18px) saturate(145%);
  -webkit-backdrop-filter: blur(18px) saturate(145%);
  font-family: system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  line-height: 1.2;
  transition: padding 0.18s ease, border-color 0.18s ease, opacity 0.18s ease;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

#${DOCK_ID} .ltsb-main {
  display: flex;
  align-items: center;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
}

#${DOCK_ID} .ltsb-spinner {
  flex-shrink: 0;
  border-radius: 50%;
  border-style: solid;
  border-color: currentColor;
  border-top-color: transparent;
  box-sizing: border-box;
  animation: ltsb-spin 0.8s linear infinite;
}

#${DOCK_ID} .ltsb-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  letter-spacing: 0.01em;
}

#${DOCK_ID} .ltsb-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

#${DOCK_ID} .ltsb-badge[hidden] {
  display: none !important;
}

#${DOCK_ID}[data-count="1"] .ltsb-block {
  padding: 0 14px;
  gap: 10px;
  font-size: 12px;
}

#${DOCK_ID}[data-count="1"] .ltsb-main {
  gap: 8px;
}

#${DOCK_ID}[data-count="1"] .ltsb-spinner {
  width: 13px;
  height: 13px;
  border-width: 1.8px;
}

#${DOCK_ID}[data-count="2"] .ltsb-block {
  padding: 0 10px;
  gap: 6px;
  font-size: 11.5px;
}

#${DOCK_ID}[data-count="2"] .ltsb-main {
  gap: 6px;
}

#${DOCK_ID}[data-count="2"] .ltsb-spinner {
  width: 12px;
  height: 12px;
  border-width: 1.7px;
}

#${DOCK_ID}[data-count="2"] .ltsb-badge {
  height: 20px;
  padding: 0 6px;
  font-size: 10.5px;
}

#${DOCK_ID}[data-count="3"] .ltsb-block {
  padding: 0 7px;
  gap: 4px;
  font-size: 11px;
  justify-content: center;
}

#${DOCK_ID}[data-count="3"] .ltsb-main {
  gap: 4px;
  justify-content: center;
}

#${DOCK_ID}[data-count="3"] .ltsb-spinner {
  width: 11px;
  height: 11px;
  border-width: 1.6px;
}

#${DOCK_ID}[data-count="3"] .ltsb-badge {
  display: none !important;
}

/* Slot 1: Amber (NAI Illustrator) */
#${DOCK_ID} .ltsb-block[data-theme="amber"] {
  background: rgba(18, 20, 28, 0.84);
  border: 1px solid rgba(217, 164, 91, 0.44);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.38);
}

#${DOCK_ID} .ltsb-block[data-theme="amber"] .ltsb-spinner {
  color: #ebb86e;
}

#${DOCK_ID} .ltsb-block[data-theme="amber"] .ltsb-text {
  color: rgba(246, 242, 235, 0.96);
}

#${DOCK_ID} .ltsb-block[data-theme="amber"] .ltsb-badge {
  background: rgba(217, 164, 91, 0.18);
  border: 1px solid rgba(217, 164, 91, 0.36);
  color: #ebb86e;
}

/* Slot 2: Lilith Magenta (Fast Channel choices & prose colorizer) */
#${DOCK_ID} .ltsb-block[data-theme="lilith"] {
  background: linear-gradient(180deg, rgba(38, 11, 25, 0.88), rgba(20, 7, 15, 0.92));
  border: 1px solid rgba(236, 110, 154, 0.50);
  box-shadow: 0 10px 26px rgba(185, 28, 84, 0.24);
}

#${DOCK_ID} .ltsb-block[data-theme="lilith"] .ltsb-spinner {
  color: #ff4d88;
}

#${DOCK_ID} .ltsb-block[data-theme="lilith"] .ltsb-text {
  color: rgba(253, 242, 247, 0.96);
}

#${DOCK_ID} .ltsb-block[data-theme="lilith"] .ltsb-badge {
  background: rgba(255, 60, 125, 0.16);
  border: 1px solid rgba(236, 110, 154, 0.36);
  color: #ff4d88;
}

/* Slot 3: Matrix Terminal Green (Companion comments & cortex pool) */
#${DOCK_ID} .ltsb-block[data-theme="matrix"] {
  background: linear-gradient(180deg, rgba(8, 26, 16, 0.88), rgba(5, 16, 10, 0.92));
  border: 1px solid rgba(0, 255, 65, 0.44);
  box-shadow: 0 10px 26px rgba(0, 180, 60, 0.18);
}

#${DOCK_ID} .ltsb-block[data-theme="matrix"] .ltsb-spinner {
  color: #00ff41;
}

#${DOCK_ID} .ltsb-block[data-theme="matrix"] .ltsb-text {
  color: rgba(234, 255, 241, 0.96);
}

#${DOCK_ID} .ltsb-block[data-theme="matrix"] .ltsb-badge {
  background: rgba(0, 255, 65, 0.13);
  border: 1px solid rgba(0, 255, 65, 0.32);
  color: #4ade80;
}
`.trim();
}

function createBusInstance() {
  const slots = new Map();
  let resizeBound = false;

  function ensureStyle() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    const head = document.head || document.documentElement || document.body;
    if (!head) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = buildBusStylesCss();
    head.appendChild(style);
  }

  function ensureDock() {
    if (typeof document === 'undefined' || !document.body) return null;
    ensureStyle();
    let dock = document.getElementById(DOCK_ID);
    if (!dock) {
      dock = document.createElement('div');
      dock.id = DOCK_ID;
      dock.setAttribute('data-lni-ignore', '1');
      dock.setAttribute('data-count', '0');
      dock.hidden = true;
      document.body.appendChild(dock);
    }
    if (!resizeBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      resizeBound = true;
      window.addEventListener('resize', () => {
        if (slots.size > 0) positionDock(dock);
      });
    }
    return dock;
  }

  function positionDock(dock) {
    if (!dock || typeof document === 'undefined') return;
    let topAnchor = null;
    try {
      topAnchor = document.querySelector('#top-bar, #top-settings-holder');
    } catch {
      topAnchor = null;
    }
    const bottom =
      topAnchor && typeof topAnchor.getBoundingClientRect === 'function'
        ? Number(topAnchor.getBoundingClientRect().bottom)
        : 0;
    if (Number.isFinite(bottom) && bottom > 0 && bottom < 120) {
      dock.style.top = `${Math.round(bottom + 6)}px`;
    } else {
      dock.style.top = 'calc(44px + env(safe-area-inset-top, 0px))';
    }
  }

  function getSortedSlots() {
    return Array.from(slots.values())
      .sort((a, b) => a.order - b.order || a.slotId.localeCompare(b.slotId))
      .map((s) => ({ ...s }));
  }

  function createBlockNode(slot) {
    const block = document.createElement('div');
    block.className = 'ltsb-block';
    block.setAttribute('data-slot-id', slot.slotId);
    block.setAttribute('data-theme', slot.theme);

    const main = document.createElement('div');
    main.className = 'ltsb-main';

    const spinner = document.createElement('span');
    spinner.className = 'ltsb-spinner';
    spinner.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'ltsb-text';

    const badge = document.createElement('span');
    badge.className = 'ltsb-badge';

    main.appendChild(spinner);
    main.appendChild(text);
    block.appendChild(main);
    block.appendChild(badge);
    return block;
  }

  function findChildByClass(root, className) {
    if (!root) return null;
    if (typeof root.querySelector === 'function') {
      return root.querySelector(`.${className}`);
    }
    const stack = Array.from(root.children || []);
    while (stack.length > 0) {
      const node = stack.shift();
      if (node?.className && String(node.className).split(/\s+/).includes(className)) {
        return node;
      }
      if (node?.children?.length) {
        stack.push(...Array.from(node.children));
      }
    }
    return null;
  }

  function render() {
    if (typeof document === 'undefined' || !document.body) return;
    const list = getSortedSlots();
    if (list.length === 0) {
      const existing = document.getElementById(DOCK_ID);
      if (existing) {
        existing.setAttribute('data-count', '0');
        existing.hidden = true;
        if (typeof existing.style?.setProperty === 'function') {
          existing.style.setProperty('display', 'none', 'important');
        } else if (existing.style) {
          existing.style.display = 'none';
        }
        if (typeof existing.removeChild === 'function') {
          while (existing.firstChild) {
            existing.removeChild(existing.firstChild);
          }
        } else if (Array.isArray(existing.children)) {
          existing.children.length = 0;
        } else {
          existing.innerHTML = '';
        }
      }
      return;
    }

    const dock = ensureDock();
    if (!dock) return;

    const count = Math.min(3, list.length);
    dock.setAttribute('data-count', String(count));
    dock.hidden = false;
    if (typeof dock.style?.removeProperty === 'function') {
      dock.style.removeProperty('display');
    } else if (dock.style) {
      dock.style.display = 'flex';
    }
    positionDock(dock);

    const existingMap = new Map();
    const currentChildren = Array.from(dock.children || []);
    for (const child of currentChildren) {
      const sid = child.getAttribute?.('data-slot-id');
      if (sid) existingMap.set(sid, child);
    }

    const canReorderInPlace = typeof dock.insertBefore === 'function';
    if (canReorderInPlace) {
      const activeIds = new Set(list.map((s) => s.slotId));
      for (const child of currentChildren) {
        const sid = child.getAttribute?.('data-slot-id');
        if (!sid || !activeIds.has(sid)) {
          if (typeof child.remove === 'function') child.remove();
          else if (child.parentNode === dock && typeof dock.removeChild === 'function') dock.removeChild(child);
        }
      }
    } else if (Array.isArray(dock.children)) {
      dock.children.length = 0;
    }

    for (let i = 0; i < list.length; i += 1) {
      const slot = list[i];
      let block = existingMap.get(slot.slotId);
      if (!block) {
        block = createBlockNode(slot);
      }
      block.setAttribute('data-theme', slot.theme);

      const labelText =
        count === 1
          ? slot.fullText || slot.mediumText || slot.compactText
          : count === 2
            ? slot.mediumText || slot.fullText || slot.compactText
            : slot.compactText || slot.mediumText || slot.fullText;

      const textEl = findChildByClass(block, 'ltsb-text');
      if (textEl) {
        textEl.textContent = labelText;
      }

      const badgeEl = findChildByClass(block, 'ltsb-badge');
      if (badgeEl) {
        const badgeText = slot.badge || '';
        badgeEl.textContent = badgeText;
        badgeEl.hidden = !badgeText;
      }

      if (canReorderInPlace) {
        const refNode = dock.children?.[i] || null;
        if (refNode !== block) {
          dock.insertBefore(block, refNode);
        }
      } else if (typeof dock.appendChild === 'function') {
        dock.appendChild(block);
      }
    }
  }

  return {
    version: BUS_VERSION,

    setSlot(slotId, payload = {}) {
      const id = String(slotId || '').trim();
      if (!id) return null;
      const orderNum = Number(payload?.order);
      const fullText = stripExcl(payload?.fullText || payload?.text || '');
      const mediumText = stripExcl(payload?.mediumText || fullText);
      const compactText = stripExcl(payload?.compactText || mediumText);
      const badge = stripExcl(payload?.badge || '');
      const theme = ['amber', 'lilith', 'matrix'].includes(String(payload?.theme || ''))
        ? String(payload.theme)
        : 'amber';

      const rec = {
        slotId: id,
        order: Number.isFinite(orderNum) ? orderNum : 50,
        theme,
        fullText,
        mediumText,
        compactText,
        badge,
        updatedAt: Date.now(),
      };
      slots.set(id, rec);
      render();
      return { ...rec };
    },

    clearSlot(slotId) {
      const id = String(slotId || '').trim();
      if (!id) return false;
      const deleted = slots.delete(id);
      render();
      return deleted;
    },

    getSlots() {
      return getSortedSlots();
    },

    refreshLayout() {
      render();
    },
  };
}

export function getTopStatusBus() {
  const existing = globalThis[GLOBAL_BUS_KEY];
  if (existing && Number(existing.version) >= BUS_VERSION) {
    return existing;
  }
  const bus = createBusInstance();
  globalThis[GLOBAL_BUS_KEY] = bus;
  return bus;
}

export function setSlot(slotId, payload) {
  return getTopStatusBus().setSlot(slotId, payload);
}

export function clearSlot(slotId) {
  return getTopStatusBus().clearSlot(slotId);
}

export function getSlots() {
  return getTopStatusBus().getSlots();
}

export function refreshLayout() {
  return getTopStatusBus().refreshLayout();
}

export const setTopStatusSlot = setSlot;
export const clearTopStatusSlot = clearSlot;
export const getTopStatusSlots = getSlots;
export const refreshTopStatusLayout = refreshLayout;

export default getTopStatusBus;
