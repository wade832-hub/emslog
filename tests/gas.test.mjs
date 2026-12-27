// 用記憶體模擬試算表執行真正的 gas/Code.gs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { newRun, newShift } from '../js/model.js';
import { finalizeRun } from '../js/detail.js';

class Sheet {
  constructor(name, rows = [], maxCols = 26) { this.name = name; this.rows = rows; this.maxCols = maxCols; }
  getName() { return this.name; }
  getMaxColumns() { return this.maxCols; }
  getMaxRows() { return 1000; }
  insertColumnsAfter(_, n) { this.maxCols += n; }
  setFrozenRows() {}
  getLastRow() { let n = this.rows.length; while (n && !(this.rows[n - 1] || []).some((v) => v !== '' && v != null)) n--; return n; }
  getRange(r, c, h = 1, w = 1) {
    assert.ok(c + w - 1 <= this.maxCols, '超出欄數');
    const range = {
      getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => this.rows[r - 1 + i]?.[c - 1 + j] ?? '')),
      setValues: (vals) => { vals.forEach((row, i) => { const t = (this.rows[r - 1 + i] ??= []); row.forEach((v, j) => (t[c - 1 + j] = v)); }); return range; },
      setNumberFormat: () => range,
      setFontWeight: () => range,
    };
    return range;
  }
}

function backend(sheets = {}) {
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = new Sheet(n)) };
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'SECRET' ? 's' : null) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: {}, createTextOutput: (t) => ({ setMimeType: () => t }) },
    Utilities: { formatDate: () => '2026-12-27T00:00:00.000+08:00' },
  });
  vm.runInContext(fs.readFileSync(new URL('../gas/Code.gs', import.meta.url), 'utf8'), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ secret: 's', ...body }) } }));
  return { post, sheets, sync: (records = []) => post({ action: 'sync', records }) };
}

const OLD_HEAD = ['ID', '出勤ID', '出發', '返隊', '案件類別', '結果', '醫院', '處置', '心得', '更新時間', '已刪除'];
const OLD_ROW = ['run-old-1', 'shift-old', '2026-12-05T10:00:00.000+08:00', '2026-12-05T11:00:00.000+08:00', '車禍', '送醫', '甲醫院', '給氧、固定', '舊心得', '2026-12-05T11:01:00.000+08:00', ''];

function fullRun() {
  const r = newRun('shift-1', '2026-12-27T14:05:00.000+08:00');
  Object.assign(r, { return: '2026-12-27T15:00:00.000+08:00', category: '內科', outcome: '送醫', complaint: '疑似中風', discuss: true, detailDone: true, memo: '記憶點' });
  r.detail.vitals = [{ time: '14:15', sbp: 182, dbp: 100, spo2: 94 }];
  r.detail.assess = { limb: '左側' };
  return finalizeRun(r);
}

test('ping reports schema; wrong secret is rejected', () => {
  const b = backend();
  assert.equal(b.post({ action: 'ping' }).data.schema, 2);
  assert.equal(b.post({ secret: 'x', action: 'ping' }).error, 'unauthorized');
});

test('existing sheet is upgraded without shifting old data', () => {
  const b = backend({ 救護趟次: new Sheet('救護趟次', [[...OLD_HEAD], [...OLD_ROW]], 11) });
  const res = b.sync();
  assert.equal(res.ok, true, res.error);
  const [r] = res.data.runs;
  assert.equal(r.note, '舊心得');
  assert.equal(r.updatedAt, OLD_ROW[9]);
  assert.deepEqual(r.interventions, ['給氧', '固定']);
  assert.equal(r.deleted, false);
  assert.equal(r.detailDone, false);
  assert.deepEqual(b.sheets.救護趟次.rows[0].slice(0, 11), OLD_HEAD);
  assert.deepEqual(b.sheets.救護趟次.rows[1].slice(0, 11), OLD_ROW);
});

test('full run round trips, updates in place, and stays one row', () => {
  const b = backend();
  const run = fullRun();
  assert.deepEqual(b.sync([{ type: 'runs', record: run }]).data.runs, [run]);
  const next = { ...run, advice: '早點通報', updatedAt: '2027-01-01T00:00:00.000+08:00' };
  assert.deepEqual(b.sync([{ type: 'runs', record: next }]).data.runs, [next]);
  assert.equal(b.sheets.救護趟次.getLastRow(), 2);
});

test('damaged detail cell is flagged instead of returned as empty', () => {
  const b = backend();
  b.sync([{ type: 'runs', record: fullRun() }]);
  const sh = b.sheets.救護趟次;
  sh.rows[1][sh.rows[0].indexOf('細節資料（請勿修改）')] = '{壞掉';
  const [r] = b.sync().data.runs;
  assert.equal(r.detailError, true);
  assert.equal('detail' in r, false);
});

test('shifts still compute hours', () => {
  const b = backend();
  const s = { ...newShift('2026-12-01T20:00:00.000+08:00'), end: '2026-12-02T08:30:00.000+08:00' };
  assert.deepEqual(b.sync([{ type: 'shifts', record: s }]).data.shifts, [s]);
  assert.equal(b.sheets.出勤.rows[1][3], '12.5');
});
