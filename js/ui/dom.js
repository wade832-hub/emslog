// 共用 DOM 建構（不塞使用者字串到 innerHTML，防 XSS）、主題切換、Toast 與彈窗元件

import { formatTime } from '../model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const THEME_KEY = 'emslog-theme';
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 安全建立 HTML 元素，文字一律用 textContent */
export function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val == null || val === false) continue;
      if (key === 'className' || key === 'class') {
        node.className = val;
      } else if (key === 'text') {
        node.textContent = String(val);
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv != null) node.dataset[dk] = String(dv);
        }
      } else if (key === 'style' && typeof val === 'object') {
        Object.assign(node.style, val);
      } else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'selected') {
        node[key] = val;
      } else if (val === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function clear(node) {
  node.replaceChildren();
}

/** 建立 SVG 元素 */
export function svgEl(tag, attrs = null, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val == null || val === false) continue;
      if (key === 'text') {
        node.textContent = String(val);
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

/** 導覽列靜態圖示（不含任何動態文字） */
export function navIcon(name) {
  const base = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  };
  switch (name) {
    case 'shift':
      return svgEl(
        'svg',
        base,
        svgEl('rect', { x: '3', y: '6', width: '18', height: '14', rx: '2' }),
        svgEl('path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }),
        svgEl('path', { d: 'M12 10v6' }),
        svgEl('path', { d: 'M9 13h6' })
      );
    case 'records':
      return svgEl(
        'svg',
        base,
        svgEl('path', { d: 'M8 6h13' }),
        svgEl('path', { d: 'M8 12h13' }),
        svgEl('path', { d: 'M8 18h13' }),
        svgEl('circle', { cx: '4', cy: '6', r: '1' }),
        svgEl('circle', { cx: '4', cy: '12', r: '1' }),
        svgEl('circle', { cx: '4', cy: '18', r: '1' })
      );
    case 'stats':
      return svgEl(
        'svg',
        base,
        svgEl('path', { d: 'M4 20h16' }),
        svgEl('rect', { x: '6', y: '12', width: '3', height: '8', rx: '1' }),
        svgEl('rect', { x: '11', y: '8', width: '3', height: '12', rx: '1' }),
        svgEl('rect', { x: '16', y: '4', width: '3', height: '16', rx: '1' })
      );
    case 'ce':
      return svgEl(
        'svg',
        base,
        svgEl('path', { d: 'M2 10l10-5 10 5-10 5z' }),
        svgEl('path', { d: 'M6 12v5c0 1.6 2.7 3 6 3s6-1.4 6-3v-5' }),
        svgEl('path', { d: 'M22 10v6' })
      );
    case 'settings':
      return svgEl(
        'svg',
        base,
        svgEl('circle', { cx: '12', cy: '12', r: '3' }),
        svgEl('path', {
          d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
        })
      );
    default:
      return svgEl('svg', base);
  }
}

// ---------- 日期與時間格式化（一律 24 小時制） ----------

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatDateWithWeekday(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}（${WEEKDAYS[d.getDay()]}）`;
}

export function formatTimeRange(startIso, endIso) {
  if (!startIso) return '—';
  const s = new Date(startIso);
  const startStr = formatTime(startIso);
  if (!endIso) return `${startStr} – 進行中`;
  const e = new Date(endIso);
  const sameDay =
    s.getFullYear() === e.getFullYear() &&
    s.getMonth() === e.getMonth() &&
    s.getDate() === e.getDate();
  if (sameDay) return `${startStr} – ${formatTime(endIso)}`;
  return `${startStr} – ${pad2(e.getMonth() + 1)}/${pad2(e.getDate())} ${formatTime(endIso)}`;
}

export function formatYmdSlash(ymd) {
  if (!ymd) return '—';
  return String(ymd).replaceAll('-', '/');
}

// ---------- 主題切換（localStorage） ----------

export function getTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light' || saved === 'system') return saved;
  } catch {
    // 忽略儲存空間受限錯誤
  }
  return 'system';
}

export function setTheme(mode) {
  const valid = mode === 'dark' || mode === 'light' ? mode : 'system';
  try {
    localStorage.setItem(THEME_KEY, valid);
  } catch {
    // 忽略儲存空間受限錯誤
  }
  if (valid === 'system') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = valid;
  }
  const meta = document.getElementById('meta-theme-color');
  if (meta) {
    meta.setAttribute('content', '#0f172a');
  }
}

export function initTheme() {
  setTheme(getTheme());
}

// ---------- Toast 提示 ----------

export function showToast(message, type = 'info', duration = 2600) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const cls = type === 'error' ? 'toast is-error' : type === 'success' ? 'toast is-success' : 'toast';
  const item = el('div', { className: cls, text: message });
  root.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, duration);
}

// ---------- 彈窗 / 底部抽屜 ----------

let activeModalCleanup = null;

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (activeModalCleanup) {
    const fn = activeModalCleanup;
    activeModalCleanup = null;
    fn();
  }
  if (root) {
    clear(root);
    root.hidden = true;
  }
  document.body.style.overflow = '';
}

export function openModal({ title, body, footer = null, dismissible = true, onClose = null }) {
  closeModal();
  const root = document.getElementById('modal-root');
  if (!root) return { close: () => {} };

  const handleClose = () => {
    closeModal();
    if (onClose) onClose();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && dismissible) {
      e.preventDefault();
      handleClose();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const onBackdropClick = (e) => {
    if (dismissible && e.target === root) {
      handleClose();
    }
  };
  root.addEventListener('click', onBackdropClick);

  activeModalCleanup = () => {
    document.removeEventListener('keydown', onKeyDown);
    root.removeEventListener('click', onBackdropClick);
  };

  const closeBtn = dismissible
    ? el('button', {
        type: 'button',
        className: 'modal-close',
        'aria-label': '關閉',
        text: '×',
        onClick: handleClose,
      })
    : null;

  const sheet = el(
    'div',
    {
      className: 'modal-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': title,
    },
    el('div', { className: 'modal-header' }, el('h2', { className: 'modal-title', text: title }), closeBtn),
    el('div', { className: 'modal-body' }, body),
    footer ? el('div', { className: 'modal-footer' }, footer) : null
  );

  root.appendChild(sheet);
  root.hidden = false;
  document.body.style.overflow = 'hidden';

  return { close: handleClose };
}

/** 確認對話框：回傳 Promise<boolean> */
export function confirmDialog({
  title = '請確認',
  message,
  confirmText = '確定',
  cancelText = '取消',
  danger = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      closeModal();
      resolve(val);
    };

    const body = el('div', { className: 'form-stack' }, el('p', { style: { margin: '0', whiteSpace: 'pre-wrap' }, text: message }));
    const footer = [
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-flex-1',
        text: cancelText,
        onClick: () => finish(false),
      }),
      el('button', {
        type: 'button',
        className: `btn ${danger ? 'btn-danger-solid' : 'btn-primary'} btn-flex-1`,
        text: confirmText,
        onClick: () => finish(true),
      }),
    ];

    openModal({
      title,
      body,
      footer,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
  });
}
