// 常數、記錄工廠、時間工具（純函式，可在 Node 執行）

export const TYPES = ['shifts', 'runs', 'ceCycles', 'ceCourses'];

export const CATEGORIES = ['內科', '外科', 'OHCA', '車禍', '其他'];
export const OUTCOMES = ['送醫', '未送醫', '取消空跑'];
// 名稱不可含「、」或逗號（試算表用它們分隔）
export const INTERVENTIONS = [
  'CPR', 'AED', '給氧', '固定', '止血',
  'BVM', '呼吸道', '抽吸', '心電圖', '測血糖', '頸圈', '長背板', '包紮', '靜脈注射', '給藥',
];
export const CE_LEVELS = ['EMT-1', 'EMT-2', 'EMT-P'];

export const OVERDUE_HOURS = 12;

export function uuid() {
  return globalThis.crypto.randomUUID();
}

function pad(n, len = 2) {
  return String(n).padStart(len, '0');
}

/** Date → "2026-12-03T14:05:00.000+08:00"（裝置本地時區） */
export function toLocalISO(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** ISO → <input type="datetime-local"> 的值 "2026-12-03T14:05" */
export function toInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> 的值 → 本地 ISO；空字串回傳 null */
export function fromInputValue(value) {
  if (!value) return null;
  return toLocalISO(new Date(value));
}

/** 今天的 "YYYY-MM-DD"（本地） */
export function todayDate(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "HH:mm" 24 小時制 */
export function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026/12/03 14:05" */
export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${formatTime(iso)}`;
}

function base() {
  return { id: uuid(), updatedAt: toLocalISO(), deleted: false };
}

export function newShift(start = toLocalISO()) {
  return { ...base(), start, end: null, note: '' };
}

export function newRun(shiftId, depart = toLocalISO()) {
  return {
    ...base(),
    shiftId,
    depart,
    return: null,
    category: '',
    outcome: '',
    hospital: '',
    interventions: [],
    note: '',
    memo: '',
    complaint: '',
    ageBand: '',
    sex: '',
    good: '',
    improve: '',
    advice: '',
    discuss: false,
    detailDone: false,
    detail: { times: { arrive: null, leave: null, hospital: null }, vitals: [], assess: {} },
  };
}

export function newCeCycle({ level = 'EMT-2', startDate = todayDate(), expiryDate = '', requiredHours = 0 } = {}) {
  return { ...base(), level, startDate, expiryDate, requiredHours: Number(requiredHours) || 0, archived: false };
}

export function newCeCourse(cycleId, { date = todayDate(), name = '', organizer = '', hours = 0, category = '', certNo = '' } = {}) {
  return { ...base(), cycleId, date, name, organizer, hours: Number(hours) || 0, category, certNo };
}
