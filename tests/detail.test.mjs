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

test('review warnings flag likely typos without blocking the save', () => {
  assert.deepEqual(d.vitalWarnings({ sbp: 120, dbp: 80, hr: 88, rr: 18, spo2: 98, temp: 36.5, glucose: 110 }), []);
  assert.deepEqual(d.vitalWarnings({ hr: 180 }), ['脈搏 180 次/分 偏離常見範圍']);
  assert.deepEqual(d.vitalWarnings({ spo2: 85, temp: 39.5 }), ['血氧 85% 偏離常見範圍', '體溫 39.5°C 偏離常見範圍']);
  assert.deepEqual(d.vitalWarnings({ sbp: 80, dbp: 120 }), ['舒張壓 120 不應大於或等於收縮壓 80，是否填反']);
  assert.deepEqual(d.vitalWarnings({ avpu: '清', e: 3, v: 5, m: 6 }), ['意識記為「清」，但 GCS 睜眼是 E3']);
  assert.deepEqual(d.vitalWarnings({ avpu: '否', e: 1, v: 1, m: 4 }), ['意識記為「否」，但 GCS 總分是 6']);
  assert.deepEqual(d.vitalWarnings({ avpu: '否', e: 1, v: 1, m: 1 }), []);
  // 明顯不可能的數字交給 validateDetail 擋，這裡不重複提醒
  assert.deepEqual(d.vitalWarnings({ hr: 999, sbp: 'abc' }), []);
  // 0 是有填的值
  assert.deepEqual(d.vitalWarnings({ hr: 0 }), ['脈搏 0 次/分 偏離常見範圍']);

  const r = sample();
  r.detail.vitals = [{ hr: 90 }, { sbp: 70, dbp: 40 }];
  assert.deepEqual(d.reviewWarnings(r), ['第 2 組：收縮壓 70 mmHg 偏離常見範圍']);
  assert.deepEqual(d.validateDetail(r), [], '提醒不算錯誤');
  assert.deepEqual(d.reviewWarnings({}), []);
});

test('trends need at least two readings of the same item', () => {
  const r = sample();
  r.detail.vitals = [
    { time: '14:15', sbp: 182, dbp: 100, hr: 96, spo2: 94, e: 4, v: 5, m: 6 },
    { time: '' },
    { time: '14:25', sbp: 170, hr: 90, temp: 36.8, e: 4, v: 4, m: 6 },
    { time: '14:40', sbp: 165, dbp: 92, hr: 'x', e: 4, v: 5 },
  ];
  const t = d.vitalTrends(r);
  assert.deepEqual(t.map((x) => x.key), ['sbp', 'dbp', 'hr', 'gcs']);
  const sbp = t[0];
  assert.deepEqual(sbp.points, [
    { index: 0, time: '14:15', value: 182 },
    { index: 1, time: '14:25', value: 170 },
    { index: 2, time: '14:40', value: 165 },
  ]);
  assert.equal(sbp.delta, -17);
  assert.deepEqual(t[1].points.map((p) => p.index), [0, 2], '空白組不佔位置，沒量的那組跳過');
  assert.deepEqual(t[2].points.map((p) => p.value), [96, 90], '非數字不畫');
  assert.deepEqual(t[3].points.map((p) => p.value), [15, 14], 'GCS 三項都有才算總分');
  assert.deepEqual(d.vitalTrends({}), []);
  assert.deepEqual(d.vitalTrends({ detail: { vitals: [{ hr: 80 }] } }), []);
});

test('previous value skips sets where the item was not measured', () => {
  const vitals = [{ hr: 96 }, { sbp: 120 }, { hr: null }];
  assert.equal(d.previousValue(vitals, 2, 'hr'), 96);
  assert.equal(d.previousValue(vitals, 2, 'sbp'), 120);
  assert.equal(d.previousValue(vitals, 0, 'hr'), null);
  assert.equal(d.previousValue(vitals, 2, 'temp'), null);
});

test('assessment groups follow the category and complaint', () => {
  const run = (category, complaint = '', assess = {}) => {
    const r = newRun('s', T('14:05'));
    Object.assign(r, { category, complaint });
    r.detail.assess = assess;
    return r;
  };
  assert.deepEqual(d.relevantGroupKeys(run('車禍', '機車')), ['trauma', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('外科', '跌倒')), ['trauma', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('內科', '胸痛')), ['sample', 'opqrst', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('內科', '腹痛')), ['sample', 'opqrst', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('內科', '呼吸困難')), ['sample', 'breathing', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('內科', '低血糖')), ['sample', 'glucose', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('內科', '意識不清')), ['stroke', 'sample', 'glucose', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('內科', '疑似中風')), ['stroke', 'sample', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('OHCA', '非創傷性')), ['ohca', 'general']);
  assert.deepEqual(d.relevantGroupKeys(run('其他', '溺水')), ['general']);
  assert.deepEqual(d.relevantGroupKeys(run('', '')), ['general']);
  // 已經填過的群組不會因為類別不符就被藏起來
  assert.deepEqual(d.relevantGroupKeys(run('車禍', '機車', { sampleA: '否認' })), ['trauma', 'sample', 'general']);

  const trauma = d.ASSESS_GROUPS.find((g) => g.key === 'trauma');
  const keys = (r) => d.visibleFields(trauma, r).map((f) => f.key);
  assert.equal(keys(run('車禍')).includes('protect'), true);
  assert.equal(keys(run('外科')).includes('protect'), false, '安全帽／安全帶只在車禍顯示');
  assert.equal(keys(run('外科', '', { protect: '有' })).includes('protect'), true);

  const all = d.ASSESS_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
  assert.equal(new Set(all).size, all.length, '欄位 key 不可重複');
});

test('new assessment fields are kept, labelled and searchable', () => {
  const r = sample();
  Object.assign(r, { category: '車禍', complaint: '機車' });
  r.detail.assess = { mechanism: '機車自摔', protect: '有', loc: '有', cmsBefore: '正常', cmsAfter: '異常', pain: '7', sampleA: '否認', painScore: '', bogus: 'x' };
  const f = d.finalizeRun(r);
  assert.deepEqual(Object.keys(f.detail.assess).sort(), ['cmsAfter', 'cmsBefore', 'loc', 'mechanism', 'pain', 'protect', 'sampleA']);
  const items = d.assessItems(f);
  const level = Object.fromEntries(items.map((i) => [i.label, i.level]));
  assert.equal(level['曾短暫失去意識'], 'abnormal');
  assert.equal(level['固定前末梢（循環／感覺／活動）'], 'normal');
  assert.equal(level['固定後末梢（循環／感覺／活動）'], 'abnormal');
  assert.equal(level['安全帽／安全帶'], 'info');
  assert.equal(items.find((i) => i.label === '受傷機轉').text, true);
  assert.equal(items.find((i) => i.label === '疼痛分數 0–10').text, false);
  assert.equal(items.find((i) => i.label === 'A 過敏').group, 'SAMPLE 病史');
  assert.match(f.assessText, /受傷機轉：機車自摔/);
  assert.equal(d.matchesQuery(f, '自摔 否認'), true);
});
