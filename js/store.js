// IndexedDB 存取。記錄存在 shifts / runs / ceCycles / ceCourses，設定存在 meta。

import { TYPES } from './model.js';

const DB_NAME = 'emslog';
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const t of TYPES) if (!db.objectStoreNames.contains(t)) db.createObjectStore(t, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(storeName, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    let result;
    Promise.resolve(fn(t.objectStore(storeName))).then((r) => (result = r), reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

/** 取全部記錄（含已刪除；需要時自行過濾） */
export function getAllRaw(type) {
  return tx(type, 'readonly', (s) => promisify(s.getAll()));
}

/** 取全部未刪除記錄 */
export async function getAll(type) {
  return (await getAllRaw(type)).filter((r) => !r.deleted);
}

export function get(type, id) {
  return tx(type, 'readonly', (s) => promisify(s.get(id)));
}

/** 直接寫入（不改 updatedAt / _dirty），同步與匯入用 */
export function putRaw(type, record) {
  return tx(type, 'readwrite', (s) => promisify(s.put(record)));
}

export function putManyRaw(type, records) {
  return tx(type, 'readwrite', (s) => Promise.all(records.map((r) => promisify(s.put(r)))));
}

/**
 * 在同一個交易內讀取→決定→寫入，避免同步合併時蓋掉使用者剛做的修改。
 * decide(local) 回傳要寫入的記錄，或 null 表示不寫。
 */
export function mergeRecord(type, id, decide) {
  return tx(type, 'readwrite', (s) =>
    promisify(s.get(id)).then((local) => {
      const next = decide(local);
      return next ? promisify(s.put(next)) : null;
    })
  );
}

export function getMeta(key) {
  return tx('meta', 'readonly', (s) => promisify(s.get(key)));
}

export function setMeta(key, value) {
  return tx('meta', 'readwrite', (s) => promisify(s.put(value, key)));
}

/** 尚未同步的記錄 [{ type, record }] */
export async function getDirty() {
  const out = [];
  for (const type of TYPES) {
    for (const r of await getAllRaw(type)) if (r._dirty) out.push({ type, record: r });
  }
  return out;
}

/** 用 data[type] 整批取代本地記錄（單一交易，失敗則全部不變）。保留 meta。 */
export async function replaceAllRecords(data) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(TYPES, 'readwrite');
    for (const type of TYPES) {
      const s = t.objectStore(type);
      s.clear();
      for (const r of data[type] || []) s.put({ ...r, _dirty: false });
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

/** 清除本地全部記錄（保留 meta 設定） */
export async function clearRecords() {
  for (const type of TYPES) await tx(type, 'readwrite', (s) => promisify(s.clear()));
}
