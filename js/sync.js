// 同步：把本地待同步記錄推到 GAS，並把試算表全部資料拉回合併（updatedAt 較新者為準）。
//
// UI 用法：
//   syncBus.addEventListener('status', e => render(e.detail))   // detail 見 getStatus()
//   startAutoSync()                                             // App 啟動時呼叫一次
//   syncNow()                                                   // 「立即同步」按鈕

import * as store from './store.js';
import { bus } from './service.js';
import { TYPES, toLocalISO } from './model.js';

/** App 需要的後端資料版本。舊版後端會丟掉不認識的欄位，所以版本不足時不推送。 */
export const REQUIRED_SCHEMA = 2;

export const syncBus = new EventTarget();

const status = {
  state: 'idle', // idle | syncing | offline | error | unconfigured
  pending: 0, // 待同步筆數
  lastSync: null, // 上次成功同步（本地 ISO）
  error: null, // 錯誤訊息
};

export function getStatus() {
  return { ...status };
}

function setStatus(patch) {
  Object.assign(status, patch);
  syncBus.dispatchEvent(new CustomEvent('status', { detail: getStatus() }));
}

export async function getConfig() {
  return { url: (await store.getMeta('gasUrl')) || '', secret: (await store.getMeta('secret')) || '' };
}

export async function setConfig({ url, secret }) {
  if (url && url.trim()) checkUrl(url.trim());
  await store.setMeta('gasUrl', (url || '').trim());
  await store.setMeta('secret', (secret || '').trim());
  await refreshPending();
}

async function call(url, body) {
  checkUrl(url);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`伺服器回應 ${res.status}`);
  let json;
  try {
    json = await res.json();
  } catch {
    throw new Error('伺服器回應格式錯誤（請確認 Apps Script 已部署為「任何人」可存取）');
  }
  if (!json.ok) throw new Error(json.error === 'unauthorized' ? '密鑰錯誤' : json.error || '同步失敗');
  return json.data;
}

/** 測試連線，成功回傳 true，失敗丟出錯誤 */
export async function testConnection(url, secret) {
  await call(url.trim(), { secret: secret.trim(), action: 'ping' });
  return true;
}

async function refreshPending() {
  const { url, secret } = await getConfig();
  const pending = (await store.getDirty()).length;
  const patch = { pending };
  if (!url || !secret) patch.state = 'unconfigured';
  else if (status.state === 'unconfigured') patch.state = 'idle';
  setStatus(patch);
}

const clean = ({ _dirty, ...r }) => r;

/** 確認後端支援目前的欄位（確認過就記住，換網址會重新確認） */
async function ensureSchema(url, secret) {
  if ((await store.getMeta('schemaOk')) === `${REQUIRED_SCHEMA}|${url}`) return;
  const info = await call(url, { secret, action: 'ping' });
  if (!(Number(info?.schema) >= REQUIRED_SCHEMA)) {
    throw new Error('試算表後端是舊版，請先更新 Apps Script。資料仍安全存在手機裡。');
  }
  await store.setMeta('schemaOk', `${REQUIRED_SCHEMA}|${url}`);
}

/** 試算表的細節欄被改壞時（detailError），保留手機上的細節 */
function fromServer(rec, local) {
  const { detailError, ...r } = rec;
  if (detailError && local?.detail) r.detail = local.detail;
  return { ...r, _dirty: false };
}

/** 檢查伺服器回傳格式，不合格就丟錯（避免清空或寫入壞資料） */
function validateServerData(data) {
  if (!data || typeof data !== 'object') throw new Error('伺服器回傳資料格式錯誤');
  for (const type of TYPES) {
    if (!Array.isArray(data[type])) throw new Error('伺服器回傳資料格式錯誤');
    for (const r of data[type]) {
      if (!r || typeof r.id !== 'string' || !Number.isFinite(Date.parse(r.updatedAt))) {
        throw new Error('伺服器回傳資料格式錯誤');
      }
    }
  }
}

/** 把伺服器資料合併進本地（每筆在同一個交易內讀取、比較、寫入） */
async function merge(serverData, pushed) {
  for (const type of TYPES) {
    for (const rec of serverData[type]) {
      await store.mergeRecord(type, rec.id, (local) => {
        if (!local) return fromServer(rec, null);
        const wasPushed = pushed.get(`${type}:${rec.id}`) === local.updatedAt;
        if (local._dirty && !wasPushed) return null; // 同步途中又被修改，留待下次推送
        // 推送後伺服器仍是舊版＝後端沒有收下，保持待同步
        if (local._dirty && Date.parse(rec.updatedAt) < Date.parse(local.updatedAt)) return null;
        // 本地已同步（或剛推送成功）：取較新的一方
        return Date.parse(rec.updatedAt) >= Date.parse(local.updatedAt)
          ? fromServer(rec, local)
          : { ...clean(local), _dirty: false };
      });
    }
  }
}

/** 只允許 https（本機開發可用 http://localhost） */
function checkUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error('網址格式錯誤');
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('網址必須是 https:// 開頭');
}

let running = null;
let again = false;

/**
 * 立即同步。restore=true 時：不推送本地，直接用試算表資料覆蓋本地（「從試算表還原」）。
 * 回傳最新狀態。
 */
export async function syncNow({ restore = false } = {}) {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    const { url, secret } = await getConfig();
    if (!url || !secret) {
      await refreshPending();
      return getStatus();
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus({ state: 'offline', pending: (await store.getDirty()).length });
      return getStatus();
    }
    setStatus({ state: 'syncing', error: null });
    try {
      await ensureSchema(url, secret);
      const dirty = restore ? [] : await store.getDirty();
      const pushed = new Map(dirty.map(({ type, record }) => [`${type}:${record.id}`, record.updatedAt]));
      const data = await call(url, {
        secret,
        action: 'sync',
        records: dirty.map(({ type, record }) => ({ type, record: clean(record) })),
      });
      if (!(Number(data?.schema) >= REQUIRED_SCHEMA)) {
        await store.setMeta('schemaOk', '');
        throw new Error('試算表後端是舊版，請先更新 Apps Script。資料仍安全存在手機裡。');
      }
      validateServerData(data);
      if (restore) await store.replaceAllRecords(data);
      else await merge(data, pushed);
      setStatus({ state: 'idle', lastSync: toLocalISO(), error: null });
      await store.setMeta('lastSync', status.lastSync);
      bus.dispatchEvent(new CustomEvent('change', { detail: { type: 'all', id: null, fromSync: true } }));
    } catch (err) {
      setStatus({ state: navigator.onLine === false ? 'offline' : 'error', error: err.message || String(err) });
    }
    await refreshPending();
    return getStatus();
  })();
  try {
    return await running;
  } finally {
    running = null;
    if (again) {
      again = false;
      setTimeout(() => syncNow(), 0);
    }
  }
}

/** 從試算表還原：以試算表資料覆蓋手機資料（未同步的本地修改會遺失，UI 應先確認） */
export function restoreFromServer() {
  return syncNow({ restore: true });
}

let timer = null;
let started = false;

/** 啟動自動同步：資料變動後 3 秒、恢復連線、回到前景、每 5 分鐘 */
export async function startAutoSync() {
  if (started) return;
  started = true;
  status.lastSync = (await store.getMeta('lastSync')) || null;
  const schedule = (delay = 3000) => {
    clearTimeout(timer);
    timer = setTimeout(() => syncNow(), delay);
  };
  bus.addEventListener('change', (e) => {
    if (e.detail?.fromSync) return;
    refreshPending();
    schedule();
  });
  window.addEventListener('online', () => schedule(500));
  window.addEventListener('offline', () => setStatus({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(500);
  });
  setInterval(() => syncNow(), 5 * 60 * 1000);
  await refreshPending();
  schedule(500);
}
