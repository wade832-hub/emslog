// 主程式入口：頂部狀態列、逾時提醒、每 30 秒計時、底部分頁導覽、同步與 SW 註冊

import * as service from './service.js';
import * as sync from './sync.js';
import * as calc from './calc.js';
import { formatTime } from './model.js';
import { el, clear, navIcon, initTheme, showToast } from './ui/dom.js';
import { openFixEndTimeModal } from './ui/forms.js';
import { renderShiftView, tickShiftView } from './ui/shift.js';
import { renderRecordsView } from './ui/records.js';
import { renderStatsView } from './ui/stats.js';
import { renderCeView } from './ui/ce.js';
import { renderSettingsView, updateSettingsSyncStatus } from './ui/settings.js';

const TABS = [
  { id: 'shift', label: '出勤', render: renderShiftView },
  { id: 'records', label: '紀錄', render: renderRecordsView },
  { id: 'stats', label: '統計', render: renderStatsView },
  { id: 'ce', label: '繼續教育', render: renderCeView },
  { id: 'settings', label: '設定', render: renderSettingsView },
];

const TAB_MAP = new Map(TABS.map((t) => [t.id, t]));

let activeTab = 'shift';
let currentOpenShift = null;
let lastOverdue = false;
let isRendering = false;
let rerenderPending = false;

const els = {
  shiftPill: null,
  shiftPillText: null,
  syncText: null,
  btnSyncNow: null,
  overdueBanner: null,
  overdueText: null,
  btnOverdueFix: null,
  viewRoot: null,
  actionDock: null,
  bottomNav: null,
};

function readInitialTab() {
  const hash = (window.location.hash || '').replace(/^#/, '');
  return TAB_MAP.has(hash) ? hash : 'shift';
}

function updateBottomNavActive() {
  if (!els.bottomNav) return;
  for (const btn of els.bottomNav.querySelectorAll('.nav-item')) {
    const isCurrent = btn.dataset.tab === activeTab;
    btn.classList.toggle('is-active', isCurrent);
    btn.setAttribute('aria-current', isCurrent ? 'page' : 'false');
  }
}

function buildBottomNav() {
  clear(els.bottomNav);
  for (const tab of TABS) {
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'nav-item',
        dataset: { tab: tab.id },
        onClick: () => switchTab(tab.id),
      },
      navIcon(tab.id),
      el('span', { text: tab.label })
    );
    els.bottomNav.appendChild(btn);
  }
  updateBottomNavActive();
}

function renderTopShiftStatus() {
  if (!els.shiftPill || !els.shiftPillText) return;

  if (!currentOpenShift) {
    lastOverdue = false;
    els.shiftPill.classList.remove('is-active', 'is-overdue');
    els.shiftPillText.textContent = '未出勤';
    els.overdueBanner.hidden = true;
    return;
  }

  const now = new Date();
  const elapsed = calc.elapsedMs(currentOpenShift, now);
  const overdue = calc.isOverdue(currentOpenShift, now);
  lastOverdue = overdue;

  els.shiftPill.classList.toggle('is-active', !overdue);
  els.shiftPill.classList.toggle('is-overdue', overdue);
  els.shiftPillText.textContent = `出勤中 ${calc.formatDuration(elapsed)}`;

  if (overdue) {
    els.overdueText.textContent = `已出勤 ${calc.formatDuration(elapsed)}（超過 12 小時），是否忘記收班？`;
    els.overdueBanner.hidden = false;
  } else {
    els.overdueBanner.hidden = true;
  }
}

async function refreshOpenShift() {
  try {
    currentOpenShift = await service.getOpenShift();
  } catch {
    currentOpenShift = null;
  }
  renderTopShiftStatus();
}

function renderTopSyncStatus(st) {
  if (!els.syncText || !els.btnSyncNow) return;

  els.syncText.classList.remove('is-ok', 'is-pending', 'is-syncing', 'is-offline', 'is-error');
  els.syncText.removeAttribute('title');

  switch (st.state) {
    case 'unconfigured':
      els.syncText.textContent = st.pending > 0 ? `未設定（${st.pending}）` : '未設定同步';
      els.btnSyncNow.disabled = false;
      break;
    case 'syncing':
      els.syncText.textContent = '同步中…';
      els.syncText.classList.add('is-syncing');
      els.btnSyncNow.disabled = true;
      break;
    case 'offline':
      els.syncText.textContent = st.pending > 0 ? `離線（${st.pending}）` : '離線';
      els.syncText.classList.add('is-offline');
      els.btnSyncNow.disabled = false;
      break;
    case 'error':
      els.syncText.textContent = '同步錯誤';
      if (st.error) els.syncText.title = st.error;
      els.syncText.classList.add('is-error');
      els.btnSyncNow.disabled = false;
      break;
    default:
      if (st.pending > 0) {
        els.syncText.textContent = `待同步 ${st.pending} 筆`;
        els.syncText.classList.add('is-pending');
      } else {
        els.syncText.textContent = st.lastSync ? `已同步 ${formatTime(st.lastSync)}` : '已同步';
        els.syncText.classList.add('is-ok');
      }
      els.btnSyncNow.disabled = false;
      break;
  }

  if (activeTab === 'settings') {
    updateSettingsSyncStatus(st);
  }
}

async function renderCurrentView() {
  if (isRendering) {
    rerenderPending = true;
    return;
  }
  isRendering = true;
  try {
    do {
      rerenderPending = false;
      const tab = TAB_MAP.get(activeTab) || TABS[0];
      await tab.render(els.viewRoot, els.actionDock);
    } while (rerenderPending);
  } catch (err) {
    clear(els.viewRoot);
    els.viewRoot.appendChild(
      el(
        'div',
        { className: 'card card-danger' },
        el('strong', { text: '畫面載入發生錯誤' }),
        el('div', { style: { marginTop: '6px' }, text: err?.message || String(err) })
      )
    );
  } finally {
    isRendering = false;
  }
}

function switchTab(tabId, { updateHash = true } = {}) {
  if (!TAB_MAP.has(tabId)) return;
  const changed = activeTab !== tabId;
  activeTab = tabId;
  updateBottomNavActive();
  if (updateHash && window.location.hash !== `#${tabId}`) {
    try {
      window.history.replaceState(null, '', `#${tabId}`);
    } catch {
      window.location.hash = tabId;
    }
  }
  if (changed) {
    window.scrollTo(0, 0);
  }
  renderCurrentView();
}

function handleTick() {
  if (!currentOpenShift) return;
  const prevOverdue = lastOverdue;
  renderTopShiftStatus();
  if (activeTab === 'shift') {
    if (lastOverdue !== prevOverdue) {
      renderCurrentView();
    } else {
      tickShiftView(els.viewRoot);
    }
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const doRegister = () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 忽略在非支援環境下的註冊錯誤
    });
  };
  if (document.readyState === 'complete') doRegister();
  else window.addEventListener('load', doRegister, { once: true });
}

async function boot() {
  initTheme();

  els.shiftPill = document.getElementById('status-shift');
  els.shiftPillText = els.shiftPill?.querySelector('.shift-pill-text') || null;
  els.syncText = document.getElementById('sync-text');
  els.btnSyncNow = document.getElementById('btn-sync-now');
  els.overdueBanner = document.getElementById('overdue-banner');
  els.overdueText = document.getElementById('overdue-text');
  els.btnOverdueFix = document.getElementById('btn-overdue-fix');
  els.viewRoot = document.getElementById('view-root');
  els.actionDock = document.getElementById('action-dock');
  els.bottomNav = document.getElementById('bottom-nav');

  activeTab = readInitialTab();
  buildBottomNav();

  // 點擊頂部出勤膠囊切回出勤分頁
  if (els.shiftPill) {
    els.shiftPill.style.cursor = 'pointer';
    els.shiftPill.addEventListener('click', () => switchTab('shift'));
  }

  // 超過 12 小時橫幅的「修正下班時間」按鈕
  if (els.btnOverdueFix) {
    els.btnOverdueFix.addEventListener('click', () => {
      if (currentOpenShift) openFixEndTimeModal(currentOpenShift);
    });
  }

  // 頂部「立即同步」按鈕
  if (els.btnSyncNow) {
    els.btnSyncNow.addEventListener('click', async () => {
      const currentStatus = sync.getStatus();
      if (currentStatus.state === 'unconfigured') {
        switchTab('settings');
        showToast('請先設定 GAS 網址與密鑰', 'info');
        return;
      }
      const st = await sync.syncNow();
      if (st.state === 'error') {
        showToast(st.error || '同步失敗', 'error', 3500);
      } else if (st.state === 'offline') {
        showToast('目前離線，恢復連線後將自動同步', 'info');
      } else if (st.state === 'idle') {
        showToast('同步完成', 'success');
      }
    });
  }

  // 監聽資料變動：更新頂部狀態並重繪分頁（設定頁不重繪，避免打斷使用者輸入網址與密鑰）
  service.bus.addEventListener('change', async () => {
    await refreshOpenShift();
    if (activeTab !== 'settings') {
      renderCurrentView();
    }
  });

  // 監聽同步狀態
  sync.syncBus.addEventListener('status', (e) => {
    renderTopSyncStatus(e.detail);
  });

  // 支援 hash 變更
  window.addEventListener('hashchange', () => {
    const next = readInitialTab();
    if (next !== activeTab) switchTab(next, { updateHash: false });
  });

  // 每 30 秒更新出勤經過時間與逾時狀態；回到前景時立即刷新
  setInterval(handleTick, 30 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') handleTick();
  });

  // 初始畫面與狀態
  renderTopSyncStatus(sync.getStatus());
  await refreshOpenShift();
  await renderCurrentView();

  // 啟動自動同步與註冊 Service Worker
  sync.startAutoSync();
  registerServiceWorker();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
