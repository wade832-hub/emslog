import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/calc.js';

// Node 24: $env:TZ='Asia/Taipei'; node --test tests/*.test.mjs
const iso = (s) => `${s}+08:00`;
const shift = (id, start, end, extra = {}) => ({ id, start: iso(start), end: end ? iso(end) : null, deleted: false, ...extra });
const run = (id, depart, extra = {}) => ({ id, shiftId: 's', depart: iso(depart), return: null, outcome: '送醫', deleted: false, ...extra });
const H = c.HOUR_MS;

test('cross-day duration uses elapsed time, including seconds', () => {
  assert.equal(c.shiftDurationMs(shift('s', '2026-12-03T23:30:00', '2026-12-04T02:45:30')), 3.25 * H + 30000);
});

test('duration rejects open, invalid and reversed shifts; equal times are valid', () => {
  for (const s of [null, {}, { start: 'bad', end: 'bad' }, shift('s', '2026-12-03T10:00', null), shift('s', '2026-12-03T10:00', '2026-12-03T09:00')]) {
    assert.equal(c.shiftDurationMs(s), null);
  }
  assert.equal(c.shiftDurationMs(shift('s', '2026-12-03T10:00', '2026-12-03T10:00')), 0);
});

test('cross-month shift belongs entirely to its start month', () => {
  const ss = [shift('s', '2026-11-30T23:00', '2026-12-01T03:00')];
  assert.equal(c.summarize(ss, [], { year: 2026, month: 11 }).totalMs, 4 * H);
  assert.equal(c.summarize(ss, [], { year: 2026, month: 12 }).totalMs, 0);
});

test('cross-year shift belongs entirely to its start year', () => {
  const ss = [shift('s', '2026-12-31T22:00', '2027-01-01T02:00')];
  assert.equal(c.summarize(ss, [], { year: 2026 }).totalMs, 4 * H);
  assert.equal(c.summarize(ss, [], { year: 2027 }).shiftCount, 0);
});

test('open, deleted and invalid shifts do not enter totals or denominator', () => {
  const ss = [shift('closed', '2026-12-01T08:00', '2026-12-01T10:00'), shift('open', '2026-12-02T08:00', null), shift('deleted', '2026-12-03T08:00', '2026-12-03T10:00', { deleted: true }), shift('bad', '2026-12-04T10:00', '2026-12-04T08:00')];
  const result = c.summarize(ss, []);
  assert.equal(result.totalMs, 2 * H);
  assert.equal(result.shiftCount, 1);
});

test('run attribution uses depart, independently of shift start and return', () => {
  const ss = [shift('s', '2026-12-31T22:00', '2027-01-01T03:00')];
  const rr = [run('old', '2026-12-31T23:55', { return: iso('2027-01-01T00:20') }), run('new', '2027-01-01T00:30')];
  assert.equal(c.summarize(ss, rr, { year: 2026, month: 12 }).runCount, 1);
  const january = c.summarize(ss, rr, { year: 2027, month: 1 });
  assert.equal(january.runCount, 1);
  assert.equal(january.shiftCount, 0);
  assert.equal(january.avgRunsPerShift, 0);
});

test('cancelled runs count; deleted runs do not; average excludes open shifts', () => {
  const ss = [shift('a', '2026-12-01T08:00', '2026-12-01T09:00'), shift('b', '2026-12-02T08:00', '2026-12-02T09:00'), shift('open', '2026-12-03T08:00', null)];
  const rr = [run('a', '2026-12-01T08:10', { shiftId: 'a', category: 'OHCA', interventions: ['CPR', 'AED'] }), run('b', '2026-12-02T08:10', { shiftId: 'b', outcome: '未送醫' }), run('c', '2026-12-03T08:10', { shiftId: 'open', outcome: '取消空跑' }), run('deleted', '2026-12-01T08:10', { shiftId: 'a', deleted: true })];
  const s = c.summarize(ss, rr);
  assert.equal(s.runCount, 3);
  assert.equal(s.avgRunsPerShift, 1);
  assert.equal(s.transportRate, 33);
  assert.equal(s.byOutcome['取消空跑'], 1);
  assert.equal(s.byCategory.OHCA, 1);
  assert.equal(s.byIntervention.CPR, 1);
  assert.equal(s.byIntervention.AED, 1);
  assert.equal(s.byIntervention['給氧'], 0);
});

test('average follows closed shift start period even when depart crosses month', () => {
  // SPEC.md:41: average uses runs of closed shifts, independently of depart.
  const ss = [shift('s', '2026-12-31T22:00', '2027-01-01T03:00')];
  const rr = [run('r', '2027-01-01T01:00')];
  const december = c.summarize(ss, rr, { year: 2026, month: 12 });
  assert.equal(december.runCount, 0);
  assert.equal(december.avgRunsPerShift, 1);
});

test('average rounds to one decimal with several closed shifts', () => {
  const ss = ['a', 'b', 'c'].map((id) => shift(id, '2026-12-03T08:00', '2026-12-03T10:00'));
  const rr = Array.from({ length: 5 }, (_, i) => run(String(i), '2026-12-03T09:00', { shiftId: 'a' }));
  assert.equal(c.summarize(ss, rr).avgRunsPerShift, 1.7);
});

test('empty statistics have finite zero totals', () => {
  const s = c.summarize([], []);
  for (const k of ['totalMs', 'hours', 'shiftCount', 'runCount', 'avgRunsPerShift', 'transportRate']) assert.equal(s[k], 0);
});

test('period matching uses Taipei local date even for UTC input', () => {
  assert.equal(c.inPeriod('2026-12-31T16:00:00Z', { year: 2027, month: 1 }), true);
  assert.equal(c.inPeriod('2026-12-31T16:00:00Z', { year: 2026 }), false);
  assert.equal(c.inPeriod(null, { year: 2026 }), false);
});

test('monthly and yearly series preserve attribution and ignore deleted years', () => {
  const ss = [shift('s', '2026-12-31T23:00', '2027-01-01T01:00'), shift('gone', '2024-01-01T00:00', null, { deleted: true })];
  const rr = [run('r', '2027-01-01T00:10')];
  const months = c.monthlySeries(ss, rr, 2026);
  assert.equal(months.length, 12);
  assert.deepEqual(months[11], { month: 12, hours: 2, runs: 0, shifts: 1 });
  assert.deepEqual(c.yearlySeries(ss, rr), [{ year: 2027, hours: 0, runs: 1, shifts: 0 }, { year: 2026, hours: 2, runs: 0, shifts: 1 }]);
});

test('overlap detects nested intervals, ignores deleted and permits touching endpoints', () => {
  const ss = [shift('c', '2026-12-03T10:00', '2026-12-03T12:00'), shift('b', '2026-12-03T09:00', '2026-12-03T10:00'), shift('a', '2026-12-03T08:00', '2026-12-03T11:00'), shift('gone', '2026-12-03T08:00', '2026-12-03T12:00', { deleted: true })];
  assert.deepEqual(c.findOverlaps(ss), [['a', 'b'], ['a', 'c']]);
});

test('open shift overlaps only until injected now', () => {
  const ss = [shift('open', '2026-12-03T08:00', null), shift('inside', '2026-12-03T09:00', '2026-12-03T09:30'), shift('future', '2026-12-03T10:00', '2026-12-03T11:00')];
  assert.deepEqual(c.findOverlaps(ss, new Date(iso('2026-12-03T10:00'))), [['open', 'inside']]);
});

test('isOverdue is false before and at 12h, true one millisecond after', () => {
  const s = shift('s', '2026-12-03T00:00', null);
  const start = Date.parse(s.start);
  assert.equal(c.isOverdue(s, new Date(start + 12 * H - 1)), false);
  assert.equal(c.isOverdue(s, new Date(start + 12 * H)), false);
  assert.equal(c.isOverdue(s, new Date(start + 12 * H + 1)), true);
  assert.equal(c.isOverdue({ ...s, deleted: true }, new Date(start + 13 * H)), false);
  assert.equal(c.isOverdue({ ...s, end: iso('2026-12-03T01:00') }, new Date(start + 13 * H)), false);
  assert.equal(c.isOverdue(s, new Date(start + 2 * H + 1), 2), true);
});

test('elapsedMs handles midnight and future starts', () => {
  const s = shift('s', '2026-12-03T23:00', null);
  assert.equal(c.elapsedMs(s, new Date(iso('2026-12-04T01:00'))), 2 * H);
  assert.equal(c.elapsedMs(s, new Date(iso('2026-12-03T22:00'))), 0);
});

for (const [label, validate, start, end] of [['shift', c.validateShift, 'start', 'end'], ['run', c.validateRun, 'depart', 'return']]) {
  test(`validate ${label}: required and malformed times`, () => {
    assert.ok(validate({}).length);
    assert.ok(validate({ [start]: 'invalid' }).length);
    assert.ok(validate({ [start]: iso('2026-12-03T10:00'), [end]: 'invalid' }).length);
  });
  test(`validate ${label}: open, equal, cross-day and reversed times`, () => {
    const a = iso('2026-12-03T23:00');
    assert.deepEqual(validate({ [start]: a, [end]: null }), []);
    assert.deepEqual(validate({ [start]: a, [end]: a }), []);
    assert.deepEqual(validate({ [start]: a, [end]: iso('2026-12-04T01:00') }), []);
    assert.ok(validate({ [start]: a, [end]: iso('2026-12-03T22:59') }).length);
    assert.deepEqual(validate({ [start]: a, [end]: '2026-12-03T16:00:00Z' }), []);
  });
}

test('milestones: empty, exact thresholds and all completed', () => {
  assert.deepEqual(c.milestones([], []).runs, { total: 0, reached: [], next: 10 });
  for (const threshold of [10, 50, 100, 200, 300, 500, 1000]) {
    const rr = Array.from({ length: threshold }, (_, i) => run(String(i), '2026-12-03T10:00'));
    const m = c.milestones([], [...rr, { ...rr[0], deleted: true }]).runs;
    assert.equal(m.total, threshold);
    assert.equal(m.reached.at(-1), threshold);
    assert.equal(m.next, c.RUN_MILESTONES.find((n) => n > threshold) ?? null);
  }
  for (const hours of [100, 300, 500, 1000, 2000]) {
    const m = c.milestones([{ start: iso('2026-01-01T00:00'), end: new Date(Date.parse(iso('2026-01-01T00:00')) + hours * H).toISOString() }], []).hours;
    assert.equal(m.reached.at(-1), hours);
    assert.equal(m.next, c.HOUR_MILESTONES.find((n) => n > hours) ?? null);
  }
});

test('hour milestone must not be reached by display rounding below 100h', () => {
  const m = c.milestones([shift('s', '2026-12-01T00:00', '2026-12-05T03:59')], []).hours;
  // 99h59m is still below 100h even though the displayed total rounds to 100.0.
  assert.deepEqual(m.reached, []);
  assert.equal(m.next, 100);
});

const cycle = { id: 'cycle', startDate: '2026-01-01', expiryDate: '2026-12-31', requiredHours: 10 };
test('CE counts only own nondeleted courses within inclusive cycle boundaries', () => {
  const courses = [
    { date: '2026-01-01', hours: '1.5' }, { date: '2026-12-31', hours: 2 },
    { date: '2025-12-31', hours: 50 }, { date: '2027-01-01', hours: 50 },
    { date: '2026-06-01', hours: 50, deleted: true }, { date: '2026-06-01', hours: 50, cycleId: 'other' },
  ].map((r) => ({ cycleId: cycle.id, ...r }));
  assert.deepEqual(c.ceProgress(cycle, courses, new Date(iso('2026-12-03T23:59'))), { doneHours: 3.5, required: 10, remaining: 6.5, percent: 35, daysLeft: 28, expired: false, courseCount: 2 });
});

test('CE expiry day is valid through local midnight boundary', () => {
  assert.equal(c.ceProgress(cycle, [], new Date(iso('2026-12-31T23:59:59'))).daysLeft, 0);
  assert.equal(c.ceProgress(cycle, [], new Date(iso('2026-12-31T23:59:59'))).expired, false);
  const after = c.ceProgress(cycle, [], new Date(iso('2027-01-01T00:00')));
  assert.equal(after.daysLeft, -1);
  assert.equal(after.expired, true);
});

test('CE clamps completed progress and handles no expiry, zero requirement, no cycle', () => {
  const courses = [{ cycleId: 'cycle', date: '2026-01-02', hours: 12 }];
  const p = c.ceProgress(cycle, courses);
  assert.equal(p.remaining, 0);
  assert.equal(p.percent, 100);
  const unbounded = c.ceProgress({ ...cycle, expiryDate: '', requiredHours: 0 }, courses);
  assert.equal(unbounded.daysLeft, null);
  assert.equal(unbounded.expired, false);
  assert.equal(unbounded.percent, 0);
  assert.equal(c.ceProgress(null, []), null);
});

test('active CE cycle is latest nonarchived nondeleted; input is not reordered', () => {
  const cycles = [{ id: 'old', startDate: '2025-01-01' }, { id: 'new', startDate: '2026-01-01' }, { id: 'archived', startDate: '2027-01-01', archived: true }, { id: 'gone', startDate: '2028-01-01', deleted: true }];
  const before = structuredClone(cycles);
  assert.equal(c.activeCeCycle(cycles).id, 'new');
  assert.deepEqual(cycles, before);
  assert.equal(c.activeCeCycle([]), null);
});

test('formatDuration truncates seconds and formats zero, minutes, hours and missing data', () => {
  for (const [ms, expected] of [[0, '0 分'], [59999, '0 分'], [60000, '1 分'], [59 * 60000, '59 分'], [H, '1 小時 0 分'], [3 * H + 12 * 60000 + 59999, '3 小時 12 分'], [25 * H, '25 小時 0 分'], [null, '—'], [undefined, '—'], [NaN, '—'], [Infinity, '—']]) {
    assert.equal(c.formatDuration(ms), expected);
  }
});
