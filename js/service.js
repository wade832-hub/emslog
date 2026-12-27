// UI 呼叫的高階 API。所有寫入都會更新 updatedAt、標記 _dirty，並發出 bus 的 'change' 事件。

import * as store from './store.js';
import * as calc from './calc.js';
import * as detail from './detail.js';
import { newShift, newRun, newCeCycle, newCeCourse, toLocalISO, TYPES } from './model.js';

/** 資料變動事件：bus.addEventListener('change', e => e.detail = { type, id }) */
export const bus = new EventTarget();

export class OpenRunsError extends Error {
  constructor(runs) {
    super('還有趟次尚未返隊');
    this.name = 'OpenRunsError';
    this.runs = runs;
  }
}

export class ValidationError extends Error {
  constructor(errors) {
    super(errors.join('；'));
    this.name = 'ValidationError';
    this.errors = errors;
  }
}

function emit(type, id) {
  bus.dispatchEvent(new CustomEvent('change', { detail: { type, id } }));
}

async function write(type, record) {
  const rec = { ...record, updatedAt: toLocalISO(), _dirty: true };
  await store.putRaw(type, rec);
  emit(type, rec.id);
  return rec;
}

const byNewest = (key) => (a, b) => Date.parse(b[key]) - Date.parse(a[key]);

// ---------- 出勤 ----------

export async function listShifts() {
  return (await store.getAll('shifts')).sort(byNewest('start'));
}

export async function getShift(id) {
  const s = await store.get('shifts', id);
  return s && !s.deleted ? s : null;
}

/** 目前未收班的出勤（若有多筆，取最新） */
export async function getOpenShift() {
  return (await listShifts()).find((s) => !s.end) ?? null;
}

export async function startShift(start = toLocalISO()) {
  const open = await getOpenShift();
  if (open) return open;
  return write('shifts', newShift(start));
}

/**
 * 收班。若有趟次未返隊，丟出 OpenRunsError（err.runs 為那些趟次）。
 * force=true 時忽略未返隊的趟次。
 */
export async function endShift(id, end = toLocalISO(), { force = false } = {}) {
  const shift = await getShift(id);
  if (!shift) throw new Error('找不到這筆出勤');
  const openRuns = (await getRunsForShift(id)).filter((r) => !r.return);
  if (openRuns.length && !force) throw new OpenRunsError(openRuns);
  const updated = { ...shift, end };
  const errs = calc.validateShift(updated);
  if (errs.length) throw new ValidationError(errs);
  return write('shifts', updated);
}

/** 新增或編輯出勤（補登用）。shift 可以是 newShift() 的結果或既有記錄。 */
export async function saveShift(shift) {
  const errs = calc.validateShift(shift);
  if (errs.length) throw new ValidationError(errs);
  return write('shifts', shift);
}

/** 建立一筆空白出勤物件（尚未存檔），給補登表單用 */
export function draftShift(start = toLocalISO()) {
  return newShift(start);
}

/** 刪除出勤並一併刪除底下趟次（UI 應先確認） */
export async function deleteShift(id) {
  const shift = await store.get('shifts', id);
  if (!shift) return;
  for (const r of await getRunsForShift(id)) await write('runs', { ...r, deleted: true });
  await write('shifts', { ...shift, deleted: true });
}

/** 與其他出勤時間重疊的出勤 id 集合 */
export async function overlappingShiftIds() {
  const pairs = calc.findOverlaps(await store.getAll('shifts'));
  return new Set(pairs.flat());
}

// ---------- 救護趟次 ----------

export async function getRunsForShift(shiftId) {
  return (await store.getAll('runs')).filter((r) => r.shiftId === shiftId).sort(byNewest('depart'));
}

export async function getRun(id) {
  const r = await store.get('runs', id);
  return r && !r.deleted ? r : null;
}

/** 開始一趟（出發時間＝現在） */
export async function startRun(shiftId, depart = toLocalISO()) {
  return write('runs', newRun(shiftId, depart));
}

/** 建立空白趟次物件（尚未存檔），給補登表單用 */
export function draftRun(shiftId, depart = toLocalISO()) {
  return newRun(shiftId, depart);
}

/** 返隊：寫入返隊時間與其他欄位 */
export async function finishRun(id, fields = {}) {
  const run = await getRun(id);
  if (!run) throw new Error('找不到這趟');
  return saveRun({ ...run, return: toLocalISO(), ...fields });
}

/** 新增或編輯趟次 */
export async function saveRun(run) {
  const errs = [...calc.validateRun(run), ...detail.validateDetail(run)];
  if (errs.length) throw new ValidationError(errs);
  return write('runs', { ...detail.finalizeRun(run), interventions: [...(run.interventions || [])] });
}

export async function deleteRun(id) {
  const run = await store.get('runs', id);
  if (run) await write('runs', { ...run, deleted: true });
}

/** 全部趟次（新到舊） */
export async function listRuns() {
  return (await store.getAll('runs')).sort(byNewest('depart'));
}

/** 還沒補完細節的趟次（新到舊） */
export async function listPendingRuns() {
  return (await listRuns()).filter(detail.needsDetail);
}

/** 曾填過的醫院，依使用次數排序 */
export async function knownHospitals() {
  const counts = new Map();
  for (const r of await store.getAll('runs')) {
    const h = (r.hospital || '').trim();
    if (h) counts.set(h, (counts.get(h) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h);
}

// ---------- 繼續教育 ----------

export async function listCeCycles() {
  return (await store.getAll('ceCycles')).sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
}

export async function getActiveCeCycle() {
  return calc.activeCeCycle(await store.getAll('ceCycles'));
}

export function draftCeCycle(fields) {
  return newCeCycle(fields);
}

export async function saveCeCycle(cycle) {
  if (!cycle.startDate) throw new ValidationError(['請填週期開始日']);
  if (cycle.expiryDate && cycle.expiryDate < cycle.startDate) throw new ValidationError(['到期日早於開始日']);
  return write('ceCycles', { ...cycle, requiredHours: Number(cycle.requiredHours) || 0 });
}

/** 換證：封存舊週期 */
export async function archiveCeCycle(id) {
  const c = await store.get('ceCycles', id);
  if (c) await write('ceCycles', { ...c, archived: true });
}

export async function deleteCeCycle(id) {
  const c = await store.get('ceCycles', id);
  if (!c) return;
  for (const course of await listCeCourses(id)) await write('ceCourses', { ...course, deleted: true });
  await write('ceCycles', { ...c, deleted: true });
}

export async function listCeCourses(cycleId) {
  return (await store.getAll('ceCourses'))
    .filter((c) => c.cycleId === cycleId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function draftCeCourse(cycleId, fields) {
  return newCeCourse(cycleId, fields);
}

export async function saveCeCourse(course) {
  if (!course.name) throw new ValidationError(['請填課程名稱']);
  if (!(Number(course.hours) > 0)) throw new ValidationError(['時數需大於 0']);
  return write('ceCourses', { ...course, hours: Number(course.hours) });
}

export async function deleteCeCourse(id) {
  const c = await store.get('ceCourses', id);
  if (c) await write('ceCourses', { ...c, deleted: true });
}

/** 目前週期的進度（沒有週期回傳 null） */
export async function getCeProgress(now = new Date()) {
  const cycle = await getActiveCeCycle();
  if (!cycle) return null;
  return { cycle, ...calc.ceProgress(cycle, await store.getAll('ceCourses'), now) };
}

// ---------- 統計 ----------

/** period: { year } / { year, month } / null(全部) */
export async function getStats(period) {
  const [shifts, runs] = await Promise.all([store.getAll('shifts'), store.getAll('runs')]);
  return calc.summarize(shifts, runs, period);
}

export async function getMonthlySeries(year) {
  const [shifts, runs] = await Promise.all([store.getAll('shifts'), store.getAll('runs')]);
  return calc.monthlySeries(shifts, runs, year);
}

export async function getYearlySeries() {
  const [shifts, runs] = await Promise.all([store.getAll('shifts'), store.getAll('runs')]);
  return calc.yearlySeries(shifts, runs);
}

export async function getMilestones() {
  const [shifts, runs] = await Promise.all([store.getAll('shifts'), store.getAll('runs')]);
  return calc.milestones(shifts, runs);
}

// ---------- 備份 ----------

/** 匯出完整備份物件（含已刪除，方便還原）。UI 自行轉成 JSON 檔下載。 */
export async function exportBackup() {
  const data = { app: 'emslog', version: 1, exportedAt: toLocalISO() };
  for (const t of TYPES) data[t] = (await store.getAllRaw(t)).map(({ _dirty, ...r }) => r);
  return data;
}

/** 匯入備份：逐筆以 updatedAt 較新者為準，匯入的記錄標記為待同步。回傳匯入筆數。 */
export async function importBackup(data) {
  if (!data || data.app !== 'emslog') throw new Error('不是本 App 的備份檔');
  let n = 0;
  for (const t of TYPES) {
    for (const rec of data[t] || []) {
      if (!rec || typeof rec.id !== 'string') continue;
      const local = await store.get(t, rec.id);
      if (local && Date.parse(local.updatedAt) >= Date.parse(rec.updatedAt)) continue;
      await store.putRaw(t, { ...rec, _dirty: true });
      n++;
    }
  }
  if (n) emit('all', null);
  return n;
}
