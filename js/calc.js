// 時數、統計、里程碑、繼續教育計算（純函式，可在 Node 測試；時區依執行環境本地時間）

import { CATEGORIES, OUTCOMES, INTERVENTIONS, OVERDUE_HOURS } from './model.js';

export const HOUR_MS = 3600000;
export const RUN_MILESTONES = [10, 50, 100, 200, 300, 500, 1000];
export const HOUR_MILESTONES = [100, 300, 500, 1000, 2000];

const alive = (r) => r && !r.deleted;

/** 已收班出勤的毫秒數；未收班或資料錯誤回傳 null */
export function shiftDurationMs(shift) {
  if (!shift || !shift.start || !shift.end) return null;
  const ms = Date.parse(shift.end) - Date.parse(shift.start);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** 出勤中經過的毫秒數 */
export function elapsedMs(shift, now = new Date()) {
  if (!shift || !shift.start) return 0;
  return Math.max(0, now.getTime() - Date.parse(shift.start));
}

/** ms → "3 小時 12 分" */
export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} 小時 ${m} 分` : `${m} 分`;
}

/** ms → 小時（小數一位） */
export function toHours(ms) {
  return Math.round((ms / HOUR_MS) * 10) / 10;
}

/**
 * period: { year } 或 { year, month }（month 1–12）；null/undefined 表示全部
 * 依裝置本地時間判斷
 */
export function inPeriod(iso, period) {
  if (!period) return true;
  if (!iso) return false;
  const d = new Date(iso);
  if (d.getFullYear() !== period.year) return false;
  return period.month == null || d.getMonth() + 1 === period.month;
}

function countBy(list, keys, pick) {
  const out = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const item of list) {
    const vals = [].concat(pick(item) || []);
    for (const v of vals) {
      if (!v) continue;
      out[v] = (out[v] || 0) + 1;
    }
  }
  return out;
}

/** 期間統計。出勤依 start 歸屬，趟次依 depart 歸屬。 */
export function summarize(shifts, runs, period) {
  const ss = shifts.filter(alive).filter((s) => inPeriod(s.start, period));
  const closed = ss.filter((s) => shiftDurationMs(s) != null);
  const rr = runs.filter(alive).filter((r) => inPeriod(r.depart, period));
  const totalMs = closed.reduce((a, s) => a + shiftDurationMs(s), 0);
  const transported = rr.filter((r) => r.outcome === '送醫').length;
  // 平均趟數用「期間內已收班出勤」底下的趟次計算，避免跨月出勤造成誤差
  const closedIds = new Set(closed.map((s) => s.id));
  const runsOfClosed = runs.filter(alive).filter((r) => closedIds.has(r.shiftId)).length;
  return {
    totalMs,
    hours: toHours(totalMs),
    shiftCount: closed.length,
    runCount: rr.length,
    avgRunsPerShift: closed.length ? Math.round((runsOfClosed / closed.length) * 10) / 10 : 0,
    transportRate: rr.length ? Math.round((transported / rr.length) * 100) : 0,
    byCategory: countBy(rr, CATEGORIES, (r) => r.category),
    byOutcome: countBy(rr, OUTCOMES, (r) => r.outcome),
    byIntervention: countBy(rr, INTERVENTIONS, (r) => r.interventions),
  };
}

/** 某年 12 個月的序列 [{ month, hours, runs, shifts }] */
export function monthlySeries(shifts, runs, year) {
  return Array.from({ length: 12 }, (_, i) => {
    const s = summarize(shifts, runs, { year, month: i + 1 });
    return { month: i + 1, hours: s.hours, runs: s.runCount, shifts: s.shiftCount };
  });
}

/** 有資料的年份（由新到舊） */
export function yearsWithData(shifts, runs) {
  const set = new Set();
  for (const s of shifts.filter(alive)) if (s.start) set.add(new Date(s.start).getFullYear());
  for (const r of runs.filter(alive)) if (r.depart) set.add(new Date(r.depart).getFullYear());
  return [...set].sort((a, b) => b - a);
}

/** 每年的序列 [{ year, hours, runs, shifts }]（由新到舊） */
export function yearlySeries(shifts, runs) {
  return yearsWithData(shifts, runs).map((year) => {
    const s = summarize(shifts, runs, { year });
    return { year, hours: s.hours, runs: s.runCount, shifts: s.shiftCount };
  });
}

/** 時間重疊的出勤配對 [[idA, idB], ...]；未收班視為持續到 now */
export function findOverlaps(shifts, now = new Date()) {
  const list = shifts
    .filter(alive)
    .filter((s) => s.start)
    .map((s) => ({ id: s.id, a: Date.parse(s.start), b: s.end ? Date.parse(s.end) : now.getTime() }))
    .sort((x, y) => x.a - y.a);
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length && list[j].a < list[i].b; j++) {
      pairs.push([list[i].id, list[j].id]);
    }
  }
  return pairs;
}

/** 是否超過 12 小時未收班 */
export function isOverdue(shift, now = new Date(), limitHours = OVERDUE_HOURS) {
  return alive(shift) && !shift.end && elapsedMs(shift, now) > limitHours * HOUR_MS;
}

/** 檢查一筆出勤（補登／編輯用）。回傳錯誤訊息陣列，空陣列表示沒問題。 */
export function validateShift(shift) {
  const errs = [];
  if (!shift.start || !Number.isFinite(Date.parse(shift.start))) errs.push('開始時間無效');
  if (shift.end) {
    if (!Number.isFinite(Date.parse(shift.end))) errs.push('結束時間無效');
    else if (Date.parse(shift.end) < Date.parse(shift.start)) errs.push('結束時間早於開始時間');
  }
  return errs;
}

/** 檢查一趟救護。回傳錯誤訊息陣列。 */
export function validateRun(run) {
  const errs = [];
  if (!run.depart || !Number.isFinite(Date.parse(run.depart))) errs.push('出發時間無效');
  if (run.return) {
    if (!Number.isFinite(Date.parse(run.return))) errs.push('返隊時間無效');
    else if (Date.parse(run.return) < Date.parse(run.depart)) errs.push('返隊時間早於出發時間');
  }
  return errs;
}

/** 里程碑：{ runs: { total, reached:[], next }, hours: { total, reached:[], next } } */
export function milestones(shifts, runs) {
  const all = summarize(shifts, runs, null);
  const build = (total, list) => ({
    total,
    reached: list.filter((m) => total >= m),
    next: list.find((m) => total < m) ?? null,
  });
  // 時數用精確值判斷是否達成（避免 99.96 小時被四捨五入成 100）
  const hours = build(all.totalMs / HOUR_MS, HOUR_MILESTONES);
  return { runs: build(all.runCount, RUN_MILESTONES), hours: { ...hours, total: all.hours } };
}

/** 目前週期：未封存、未刪除、startDate 最新 */
export function activeCeCycle(cycles) {
  return (
    cycles
      .filter(alive)
      .filter((c) => !c.archived)
      .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))[0] ?? null
  );
}

function dateOnlyMs(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

/** 繼續教育進度 */
export function ceProgress(cycle, courses, now = new Date()) {
  if (!cycle) return null;
  const valid = courses
    .filter(alive)
    .filter((c) => c.cycleId === cycle.id)
    .filter((c) => c.date >= cycle.startDate && (!cycle.expiryDate || c.date <= cycle.expiryDate));
  const doneHours = Math.round(valid.reduce((a, c) => a + (Number(c.hours) || 0), 0) * 10) / 10;
  const required = Number(cycle.requiredHours) || 0;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const daysLeft = cycle.expiryDate ? Math.round((dateOnlyMs(cycle.expiryDate) - today) / 86400000) : null;
  return {
    doneHours,
    required,
    remaining: Math.max(0, Math.round((required - doneHours) * 10) / 10),
    percent: required ? Math.min(100, Math.round((doneHours / required) * 100)) : 0,
    daysLeft,
    expired: daysLeft != null && daysLeft < 0,
    courseCount: valid.length,
  };
}
