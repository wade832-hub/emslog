import test from 'node:test';
import assert from 'node:assert/strict';
import * as d from '../js/detail.js';
import { newRun, INTERVENTIONS } from '../js/model.js';

const T = (hm, day = '27') => `2026-12-${day}T${hm}:00.000+08:00`;
function sample() {
  const r = newRun('shift-1', '2026-12-27T14:05:30.000+08:00');
  Object.assign(r, { return: T('15:10'), category: '內科', outcome: '送醫', hospital: '甲醫院', complaint: '疑似中風', ageBand: '70多歲', sex: '女', memo: '三樓沒電梯' });
  r.detail.vitals = [{ time: '14:15', avpu: '清', sbp: 182, dbp: 100, spo2: 94, o2: '室內空氣', e: 4, v: 5, m: 6 }, { time: '14:20' }];
  r.detail.assess = { limb: '左側', speech: '未評估', face: '無', lastNormal: '' };
  return r;
}

test('title, vitals and assessment text', () => {
  const r = d.finalizeRun(sample());
  assert.equal(d.runTitle(r), '疑似中風｜70多歲女｜左側無力｜甲醫院');
  assert.equal(r.vitalsText, '14:15 意識 清、血壓 182/100、血氧 94%（室內空氣）、GCS E4V5M6＝15');
  assert.equal(r.detail.vitals.length, 1, '只有時間的空白組應移除');
  assert.equal('lastNormal' in r.detail.assess, false);
  assert.deepEqual(d.assessItems(r).map((i) => i.level), ['normal', 'abnormal', 'missed']);
  assert.equal(d.runTitle({}), '尚未填寫案件內容');
});

test('zero is a recorded value, not a blank', () => {
  assert.equal(d.isEmptyVital({ hr: 0 }), false);
  assert.deepEqual(d.vitalParts({ hr: 0 }), [['脈搏', '0']]);
});

test('old records without detail fields still work', () => {
  const old = { id: 'x', depart: T('10:00'), return: T('11:00'), category: '外科', interventions: [] };
  const n = d.normalizeRun(old);
  assert.deepEqual(n.detail, d.emptyDetail());
  assert.equal(d.needsDetail(old), true);
  assert.equal(d.matchesQuery(old, '外科'), true);
});

test('normalizeRun does not share nested objects', () => {
  const r = sample();
  const n = d.normalizeRun(r);
  n.detail.vitals[0].sbp = 1;
  n.detail.assess.limb = '無';
  assert.equal(r.detail.vitals[0].sbp, 182);
  assert.equal(r.detail.assess.limb, '左側');
});

test('pending rule', () => {
  const r = sample();
  assert.equal(d.needsDetail(r), true);
  assert.equal(d.needsDetail({ ...r, detailDone: true }), false);
  assert.equal(d.needsDetail({ ...r, outcome: '取消空跑' }), false);
  assert.equal(d.needsDetail({ ...r, return: null }), false);
});

test('clock times: same minute as departure, midnight, wrong order', () => {
  assert.equal(d.isoFromClock('2026-12-27T14:05:30.000+08:00', '14:05'), T('14:05'));
  assert.equal(d.isoFromClock(T('23:50'), '00:10'), T('00:10', '28'));
  const r = sample();
  r.detail.times = { arrive: T('14:12'), leave: T('14:30'), hospital: T('14:45') };
  assert.deepEqual(d.validateDetail(r), []);
  assert.equal(d.sceneMinutes(r), 18);
  r.detail.times.leave = T('14:10');
  assert.equal(d.validateDetail(r).length, 1);
  r.detail.times = { arrive: d.isoFromClock(r.depart, '14:00'), leave: null, hospital: null };
  assert.equal(d.validateDetail(r).length, 1, '比出發早的時刻會變隔天，要擋下');
});

test('vital sign range checks', () => {
  const r = sample();
  for (const [k, bad] of [['spo2', 120], ['e', 5], ['sbp', 'abc'], ['hr', 80.5]]) {
    r.detail.vitals = [{ [k]: bad }];
    assert.equal(d.validateDetail(r).length, 1, k);
  }
  r.detail.vitals = [{ temp: 36.5, hr: 0, spo2: 100 }];
  assert.deepEqual(d.validateDetail(r), []);
});

test('search combines words and dates', () => {
  const r = d.finalizeRun(sample());
  for (const q of ['', '中風 左側', '12/27', '甲醫院', '電梯', '182/100']) assert.equal(d.matchesQuery(r, q), true, q);
  assert.equal(d.matchesQuery(r, '中風 右側'), false);
});

test('intervention names are safe for the sheet separator', () => {
  for (const i of INTERVENTIONS) assert.doesNotMatch(i, /[、,，]/);
});
