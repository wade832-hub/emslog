import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../js/model.js';

test('test environment is Taipei', () => {
  assert.equal(new Date('2026-12-03T00:00:00Z').getTimezoneOffset(), -480);
});

test('toLocalISO preserves instant, milliseconds and local offset across year boundary', () => {
  const d = new Date('2026-12-31T16:05:06.007Z');
  assert.equal(m.toLocalISO(d), '2027-01-01T00:05:06.007+08:00');
  assert.equal(Date.parse(m.toLocalISO(d)), d.getTime());
  assert.equal(m.toLocalISO(d.toISOString()), m.toLocalISO(d));
});

test('datetime-local round trips at minute precision, including leap day and midnight', () => {
  for (const value of ['2026-12-03T14:05', '2027-01-01T00:00', '2028-02-29T23:59']) {
    const iso = m.fromInputValue(value);
    assert.equal(iso, `${value}:00.000+08:00`);
    assert.equal(m.toInputValue(iso), value);
    assert.equal(m.toLocalISO(new Date(iso)), iso);
  }
});

test('input conversion translates UTC and intentionally drops seconds and milliseconds', () => {
  const value = m.toInputValue('2026-12-31T16:05:59.999Z');
  assert.equal(value, '2027-01-01T00:05');
  assert.equal(m.fromInputValue(value), '2027-01-01T00:05:00.000+08:00');
  assert.equal(m.fromInputValue(''), null);
  assert.equal(m.toInputValue(null), '');
  assert.equal(m.toInputValue(''), '');
});

test('date and time display uses local date and 24-hour clock', () => {
  const iso = '2026-12-31T16:05:00Z';
  assert.equal(m.todayDate(new Date(iso)), '2027-01-01');
  assert.equal(m.formatTime(iso), '00:05');
  assert.equal(m.formatDateTime(iso), '2027/01/01 00:05');
  assert.equal(m.formatTime(null), '');
  assert.equal(m.formatDateTime(null), '');
});

test('factories create distinct UUIDs, timestamped nondeleted records and open shifts/runs', () => {
  const start = '2026-12-03T08:00:00.000+08:00';
  const s = m.newShift(start);
  const r = m.newRun(s.id, start);
  for (const rec of [s, r]) {
    assert.match(rec.id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
    assert.ok(Number.isFinite(Date.parse(rec.updatedAt)));
    assert.match(rec.updatedAt, /\+08:00$/);
    assert.equal(rec.deleted, false);
  }
  assert.notEqual(s.id, r.id);
  assert.equal(s.start, start);
  assert.equal(s.end, null);
  assert.equal(r.shiftId, s.id);
  assert.equal(r.depart, start);
  assert.equal(r.return, null);
  assert.deepEqual(r.interventions, []);
  r.interventions.push('CPR');
  assert.deepEqual(m.newRun(s.id).interventions, []);
});

test('CE factories preserve fields and normalize numeric hours', () => {
  const cycle = m.newCeCycle({ level: 'EMT-P', startDate: '2026-01-01', expiryDate: '2028-12-31', requiredHours: '24' });
  assert.equal(cycle.requiredHours, 24);
  assert.equal(cycle.archived, false);
  assert.equal(cycle.level, 'EMT-P');
  assert.equal(cycle.expiryDate, '2028-12-31');
  const course = m.newCeCourse(cycle.id, { date: '2026-12-03', name: '訓練', hours: '2.5', certNo: 'ABC' });
  assert.equal(course.cycleId, cycle.id);
  assert.equal(course.hours, 2.5);
  assert.equal(course.name, '訓練');
  assert.equal(course.certNo, 'ABC');
  assert.equal(m.newCeCycle().requiredHours, 0);
  assert.equal(m.newCeCourse(cycle.id).hours, 0);
});
