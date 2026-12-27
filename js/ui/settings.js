// 設定分頁：Google 試算表同步設定、測試連線、立即同步、還原、JSON 備份匯出／匯入、深色模式

import * as service from '../service.js';
import * as sync from '../sync.js';
import { formatDateTime, todayDate } from '../model.js';
import {
  el,
  clear,
  getTheme,
  setTheme,
  confirmDialog,
  showToast,
} from './dom.js';

let liveSyncRefs = null;

function describeSyncStatus(st) {
  switch (st.state) {
    case 'unconfigured':
      return {
        badgeClass: 'badge-neutral',
        badgeText: '未設定',
        detail: st.pending > 0 ? `尚未設定同步網址與密鑰（本地有 ${st.pending} 筆資料）` : '尚未設定同步網址與密鑰',
      };
    case 'syncing':
      return {
        badgeClass: 'badge-accent',
        badgeText: '同步中',
        detail: '正在與 Google 試算表雙向同步…',
      };
    case 'offline':
      return {
        badgeClass: 'badge-warn',
        badgeText: '離線',
        detail: st.pending > 0 ? `目前無網路連線，待同步 ${st.pending} 筆` : '目前無網路連線，恢復後會自動同步',
      };
    case 'error':
      return {
        badgeClass: 'badge-danger',
        badgeText: '錯誤',
        detail: st.error || '同步失敗，請檢查網址、密鑰或網路連線',
      };
    default:
      return {
        badgeClass: st.pending > 0 ? 'badge-warn' : 'badge-success',
        badgeText: st.pending > 0 ? `待同步 ${st.pending} 筆` : '已同步',
        detail: st.pending > 0 ? `尚有 ${st.pending} 筆本地修改等待上傳` : '手機資料與試算表已同步',
      };
  }
}

/** 供 app.js 在 syncBus 狀態變動時即時刷新設定頁同步區塊（不重繪整個表單，避免打斷輸入） */
export function updateSettingsSyncStatus(st) {
  if (!liveSyncRefs || !liveSyncRefs.badge.isConnected) {
    liveSyncRefs = null;
    return;
  }
  const info = describeSyncStatus(st);
  liveSyncRefs.badge.className = `badge ${info.badgeClass}`;
  liveSyncRefs.badge.textContent = info.badgeText;
  liveSyncRefs.detail.textContent = info.detail;
  liveSyncRefs.lastSync.textContent = st.lastSync ? `上次同步：${formatDateTime(st.lastSync)}` : '上次同步：尚未同步';
  liveSyncRefs.syncBtn.disabled = st.state === 'syncing';
  liveSyncRefs.restoreBtn.disabled = st.state === 'syncing';
}

export async function renderSettingsView(container, dock) {
  dock.hidden = true;
  clear(dock);
  container.classList.remove('has-dock');

  const config = await sync.getConfig();
  const status = sync.getStatus();

  clear(container);

  // 1. 深色模式設定
  const currentTheme = getTheme();
  const themeBar = el('div', { className: 'segmented' });
  const renderThemeButtons = (activeMode) => {
    clear(themeBar);
    const modes = [
      { id: 'system', label: '跟隨系統' },
      { id: 'light', label: '淺色模式' },
      { id: 'dark', label: '深色模式' },
    ];
    for (const m of modes) {
      themeBar.appendChild(
        el('button', {
          type: 'button',
          className: `segmented-btn ${activeMode === m.id ? 'is-active' : ''}`,
          'aria-pressed': String(activeMode === m.id),
          text: m.label,
          onClick: () => {
            setTheme(m.id);
            renderThemeButtons(m.id);
            showToast(`已切換為${m.label}`, 'success', 1600);
          },
        })
      );
    }
  };
  renderThemeButtons(currentTheme);

  container.appendChild(
    el(
      'section',
      { className: 'card' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: '外觀主題' })
      ),
      themeBar
    )
  );

  // 2. Google 試算表同步設定（GAS 網址 + 密鑰）
  const urlInput = el('input', {
    type: 'url',
    className: 'input',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'https://script.google.com/macros/s/.../exec',
    value: config.url || '',
  });

  let secretVisible = false;
  const secretInput = el('input', {
    type: 'password',
    className: 'input',
    autocomplete: 'off',
    placeholder: '請輸入與 Apps Script 相同的密鑰',
    value: config.secret || '',
  });

  const toggleSecretBtn = el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    text: '顯示',
    onClick: () => {
      secretVisible = !secretVisible;
      secretInput.type = secretVisible ? 'text' : 'password';
      toggleSecretBtn.textContent = secretVisible ? '隱藏' : '顯示';
    },
  });

  const configMsg = el('div', { hidden: true });
  const showConfigMsg = (text, isError = false) => {
    configMsg.className = isError ? 'form-error' : 'card card-active';
    configMsg.style.padding = '10px 12px';
    configMsg.style.fontSize = '0.88rem';
    configMsg.textContent = text;
    configMsg.hidden = false;
  };

  const testBtn = el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-flex-1',
    text: '測試連線',
    onClick: async () => {
      const url = urlInput.value.trim();
      const secret = secretInput.value.trim();
      if (!url || !secret) {
        showConfigMsg('請先填入 GAS 網址與密鑰', true);
        return;
      }
      configMsg.hidden = true;
      testBtn.disabled = true;
      testBtn.textContent = '測試中…';
      try {
        await sync.testConnection(url, secret);
        showConfigMsg('連線測試成功！記得按「儲存設定」套用。', false);
        showToast('連線測試成功', 'success');
      } catch (err) {
        showConfigMsg(err.message || '連線測試失敗', true);
        showToast(err.message || '連線測試失敗', 'error', 3500);
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = '測試連線';
      }
    },
  });

  const saveBtn = el('button', {
    type: 'button',
    className: 'btn btn-primary btn-flex-1',
    text: '儲存設定',
    onClick: async () => {
      configMsg.hidden = true;
      saveBtn.disabled = true;
      try {
        await sync.setConfig({ url: urlInput.value, secret: secretInput.value });
        showConfigMsg('已儲存同步設定（僅儲存在本機裝置）。', false);
        showToast('已儲存同步設定', 'success');
      } catch (err) {
        showConfigMsg(err.message || '儲存設定失敗', true);
        showToast(err.message || '儲存設定失敗', 'error', 3500);
      } finally {
        saveBtn.disabled = false;
      }
    },
  });

  container.appendChild(
    el(
      'section',
      { className: 'card' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: 'Google 試算表同步設定' })
      ),
      el(
        'div',
        { className: 'form-stack' },
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', text: 'Apps Script 網頁應用程式網址' }),
          urlInput
        ),
        el(
          'div',
          { className: 'field' },
          el('label', { className: 'field-label', text: '同步密鑰' }),
          el('div', { className: 'input-row' }, secretInput, toggleSecretBtn),
          el('div', { className: 'text-muted', text: '密鑰僅儲存在您的手機瀏覽器本機資料庫，不會寫入程式碼。' })
        ),
        configMsg,
        el('div', { className: 'btn-row' }, testBtn, saveBtn)
      )
    )
  );

  // 3. 同步狀態與操作（立即同步／從試算表還原）
  const syncBadge = el('span', { className: 'badge badge-neutral' });
  const syncDetail = el('div', { className: 'text-muted' });
  const syncLast = el('div', { className: 'text-muted tabular' });

  const syncNowBtn = el('button', {
    type: 'button',
    className: 'btn btn-accent btn-block',
    text: '立即同步',
    onClick: async () => {
      const cfg = await sync.getConfig();
      if (!cfg.url || !cfg.secret) {
        showToast('請先儲存 GAS 網址與密鑰', 'error');
        return;
      }
      const st = await sync.syncNow();
      if (st.state === 'error') {
        showToast(st.error || '同步失敗', 'error', 3500);
      } else if (st.state === 'offline') {
        showToast('目前處於離線狀態', 'info');
      } else if (st.state === 'idle') {
        showToast('同步完成', 'success');
      }
    },
  });

  const restoreBtn = el('button', {
    type: 'button',
    className: 'btn btn-danger btn-block',
    text: '從試算表還原（覆蓋手機資料）',
    onClick: async () => {
      const cfg = await sync.getConfig();
      if (!cfg.url || !cfg.secret) {
        showToast('請先儲存 GAS 網址與密鑰', 'error');
        return;
      }
      const ok = await confirmDialog({
        title: '從試算表還原資料',
        message:
          '確定要從 Google 試算表還原？\n\n此操作會直接以試算表內的資料覆蓋手機上的全部紀錄，手機上尚未同步的本地修改將會遺失。',
        confirmText: '確定覆蓋並還原',
        danger: true,
      });
      if (!ok) return;
      const st = await sync.restoreFromServer();
      if (st.state === 'error') {
        showToast(st.error || '還原失敗', 'error', 3500);
      } else if (st.state === 'offline') {
        showToast('目前離線，無法從試算表還原', 'error');
      } else {
        showToast('已從試算表完整還原資料', 'success');
      }
    },
  });

  liveSyncRefs = {
    badge: syncBadge,
    detail: syncDetail,
    lastSync: syncLast,
    syncBtn: syncNowBtn,
    restoreBtn,
  };
  updateSettingsSyncStatus(status);

  container.appendChild(
    el(
      'section',
      { className: 'card' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: '雲端同步操作' }),
        syncBadge
      ),
      el(
        'div',
        { className: 'form-stack' },
        el('div', { className: 'list-stack', style: { gap: '4px' } }, syncDetail, syncLast),
        syncNowBtn,
        restoreBtn
      )
    )
  );

  // 4. 本機 JSON 備份與匯入
  const fileInput = el('input', {
    type: 'file',
    accept: '.json,application/json',
    className: 'sr-only',
    onChange: async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      let parsed;
      try {
        const text = await file.text();
        parsed = JSON.parse(text);
      } catch {
        showToast('備份檔格式錯誤，無法解析 JSON', 'error', 3500);
        return;
      }
      if (!parsed || parsed.app !== 'emslog') {
        showToast('這不是本 App 匯出的備份檔', 'error', 3500);
        return;
      }

      const shiftCount = Array.isArray(parsed.shifts) ? parsed.shifts.length : 0;
      const runCount = Array.isArray(parsed.runs) ? parsed.runs.length : 0;
      const cycleCount = Array.isArray(parsed.ceCycles) ? parsed.ceCycles.length : 0;
      const courseCount = Array.isArray(parsed.ceCourses) ? parsed.ceCourses.length : 0;

      const ok = await confirmDialog({
        title: '匯入 JSON 備份',
        message: `檔案：${file.name}\n包含出勤 ${shiftCount} 筆、趟次 ${runCount} 筆、繼續教育週期 ${cycleCount} 筆、課程 ${courseCount} 筆。\n\n匯入將逐筆比較更新時間，只會套用較新的紀錄並標記為待同步。確定要匯入嗎？`,
        confirmText: '開始匯入',
      });
      if (!ok) return;

      try {
        const imported = await service.importBackup(parsed);
        if (imported > 0) {
          showToast(`已匯入 ${imported} 筆較新紀錄`, 'success');
        } else {
          showToast('匯入完成，本機資料皆已是最新版本', 'info');
        }
      } catch (err) {
        showToast(err.message || '匯入備份失敗', 'error', 3500);
      }
    },
  });

  const exportBtn = el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-block',
    text: '匯出備份（下載 JSON）',
    onClick: async () => {
      try {
        const data = await service.exportBackup();
        const json = JSON.stringify(data, null, 2);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = el('a', {
          href: url,
          download: `emslog-backup-${todayDate()}.json`,
        });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('已匯出 JSON 備份檔', 'success');
      } catch (err) {
        showToast(err.message || '匯出備份失敗', 'error', 3500);
      }
    },
  });

  const importBtn = el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-block',
    text: '匯入備份（選擇 JSON 檔）',
    onClick: () => fileInput.click(),
  });

  container.appendChild(
    el(
      'section',
      { className: 'card' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: '本機備份與匯入' })
      ),
      el(
        'div',
        { className: 'form-stack' },
        el('div', {
          className: 'text-muted',
          text: '可定期匯出完整 JSON 備份檔保存；匯入時會依各筆更新時間合併，不會覆蓋較新的資料。',
        }),
        exportBtn,
        importBtn,
        fileInput
      )
    )
  );

  // 5. 隱私與使用提醒
  container.appendChild(
    el(
      'section',
      { className: 'card' },
      el('div', { className: 'section-header' }, el('h2', { className: 'section-title', text: '隱私與資料原則' })),
      el('div', {
        className: 'privacy-hint',
        text: '本工具僅供個人紀錄值勤時數、趟次與繼續教育，以及供自己檢討學習的案件細節（年齡層、生命徵象、評估）。資料存在這支手機，設定同步後也會存到你自己的 Google 試算表。請勿填寫病患姓名、地址、身分證字號或電話；分享試算表、備份檔或截圖前，請留意內容仍可能讓人認出個案。',
      })
    )
  );
}
