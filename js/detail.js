// 趟次細節：選項、標題、文字摘要、驗證、搜尋（純函式，可在 Node 測試）
//
// run.detail = {
//   times:  { arrive, leave, hospital },              // 本地 ISO 或 null
//   vitals: [{ time:'HH:mm', avpu, sbp, dbp, hr, rr, spo2, o2, e, v, m, glucose, temp }],
//   assess: { [欄位 key]: 選項或文字 }                 // 沒填的 key 不存在；「未評估」是明確的選項
// }

import { toLocalISO, formatTime, formatDateTime } from './model.js';

export const AGE_BANDS = [
  '未滿1歲', '1–5歲', '6–12歲', '13–17歲', '18–29歲', '30多歲', '40多歲',
  '50多歲', '60多歲', '70多歲', '80多歲', '90歲以上',
];
export const SEXES = ['男', '女', '不明'];

export const COMPLAINTS = {
  內科: ['胸痛', '呼吸困難', '意識不清', '疑似中風', '頭暈／暈厥', '抽搐', '腹痛', '發燒', '低血糖', '過敏'],
  外科: ['跌倒', '頭部外傷', '疑似骨折', '切割傷', '燒燙傷', '墜落'],
  OHCA: ['非創傷性', '創傷性'],
  車禍: ['機車', '汽車', '自行車', '行人'],
  其他: ['孕產婦', '溺水', '中毒', '精神／行為', '路倒'],
};

export const NOT_ASSESSED = '未評估';
export const AVPU = ['清', '聲', '痛', '否'];
export const O2_OPTIONS = ['室內空氣', '給氧中'];

export const TIME_FIELDS = [
  ['arrive', '到達現場'],
  ['leave', '離開現場'],
  ['hospital', '到達醫院'],
];

/** [key, 名稱, 單位, 最小, 最大, 可否小數]  範圍只用來擋明顯打錯的數字，不是臨床判斷 */
export const VITAL_FIELDS = [
  ['sbp', '收縮壓', 'mmHg', 0, 350, false],
  ['dbp', '舒張壓', 'mmHg', 0, 250, false],
  ['hr', '脈搏', '次/分', 0, 350, false],
  ['rr', '呼吸', '次/分', 0, 120, false],
  ['spo2', '血氧', '%', 0, 100, false],
  ['glucose', '血糖', 'mg/dL', 0, 2000, false],
  ['temp', '體溫', '°C', 15, 47, true],
  ['e', 'GCS E', '', 1, 4, false],
  ['v', 'GCS V', '', 1, 5, false],
  ['m', 'GCS M', '', 1, 6, false],
];

const TRI = ['無', '有', NOT_ASSESSED];
const SIDE = ['無', '左側', '右側', NOT_ASSESSED];

/** 評估群組。when(run) 為 true 時表單預設展開。 */
export const ASSESS_GROUPS = [
  {
    key: 'stroke',
    title: '中風評估',
    when: (r) => r.complaint === '疑似中風' || (r.category === '內科' && /意識|暈|無力|中風/.test(r.complaint || '')),
    fields: [
      { key: 'face', label: '臉部不對稱', options: SIDE },
      { key: 'limb', label: '單側肢體無力', options: SIDE },
      { key: 'speech', label: '說話異常', options: TRI },
      { key: 'lastNormal', label: '最後正常時間', placeholder: '例：今天 13:30、睡前正常' },
    ],
  },
  {
    key: 'ohca',
    title: 'OHCA',
    when: (r) => r.category === 'OHCA',
    fields: [
      { key: 'witnessed', label: '有無目擊', options: ['無', '有', '不明'] },
      { key: 'bystanderCpr', label: '旁觀者 CPR', options: ['無', '有', '不明'] },
      { key: 'rhythm', label: '初始心律', options: ['AED 建議電擊', 'AED 不建議電擊', 'VF／無脈 VT', 'PEA', 'Asystole', '不明'] },
      { key: 'shocks', label: '電擊次數', placeholder: '例：2' },
      { key: 'rosc', label: 'ROSC', options: ['無', '有', '不明'] },
    ],
  },
  {
    key: 'trauma',
    title: '外傷',
    when: (r) => r.category === '外科' || r.category === '車禍',
    fields: [
      { key: 'mechanism', label: '受傷機轉', placeholder: '例：機車自摔、約 2 公尺墜落' },
      { key: 'site', label: '受傷部位', placeholder: '例：右小腿變形' },
      { key: 'bleeding', label: '明顯外出血', options: TRI },
    ],
  },
  {
    key: 'general',
    title: '其他評估',
    when: () => false,
    fields: [
      { key: 'pupils', label: '瞳孔', options: ['等大有反應', '不等大', '無反應', NOT_ASSESSED] },
      { key: 'triage', label: '檢傷級別', options: ['1', '2', '3', '4', '5'] },
      { key: 'other', label: '其他發現', placeholder: '例：冒冷汗、呼吸有喘鳴音' },
    ],
  },
];

const FIELD_MAP = new Map(ASSESS_GROUPS.flatMap((g) => g.fields.map((f) => [f.key, f])));
const TEXT_KEYS = ['memo', 'complaint', 'ageBand', 'sex', 'good', 'improve', 'advice'];

export function emptyDetail() {
  return { times: { arrive: null, leave: null, hospital: null }, vitals: [], assess: {} };
}

/** 補齊舊紀錄沒有的欄位，並深拷貝 detail，讓表單可以安全修改 */
export function normalizeRun(run) {
  const d = run.detail && typeof run.detail === 'object' ? run.detail : {};
  const out = {
    ...run,
    discuss: run.discuss === true,
    detailDone: run.detailDone === true,
    detail: {
      times: { ...emptyDetail().times, ...(d.times || {}) },
      vitals: Array.isArray(d.vitals) ? d.vitals.map((v) => ({ ...v })) : [],
      assess: { ...(d.assess || {}) },
    },
  };
  for (const k of TEXT_KEYS) out[k] = run[k] || '';
  return out;
}

const has = (v) => v !== null && v !== undefined && v !== '';

export function gcsTotal(v) {
  return has(v.e) && has(v.v) && has(v.m) ? Number(v.e) + Number(v.v) + Number(v.m) : null;
}

export function isEmptyVital(v) {
  return !has(v.avpu) && !has(v.o2) && VITAL_FIELDS.every(([k]) => !has(v[k]));
}

/** 一組生命徵象 → [[名稱, 值], ...]，只列有填的 */
export function vitalParts(v) {
  const p = [];
  if (has(v.avpu)) p.push(['意識', v.avpu]);
  if (has(v.sbp) || has(v.dbp)) p.push(['血壓', `${has(v.sbp) ? v.sbp : '?'}/${has(v.dbp) ? v.dbp : '?'}`]);
  if (has(v.hr)) p.push(['脈搏', `${v.hr}`]);
  if (has(v.rr)) p.push(['呼吸', `${v.rr}`]);
  if (has(v.spo2)) p.push(['血氧', `${v.spo2}%${v.o2 ? `（${v.o2}）` : ''}`]);
  else if (v.o2) p.push(['氧氣', v.o2]);
  if (has(v.e) || has(v.v) || has(v.m)) {
    const t = gcsTotal(v);
    const q = (x) => (has(x) ? x : '?');
    p.push(['GCS', `E${q(v.e)}V${q(v.v)}M${q(v.m)}${t ? `＝${t}` : ''}`]);
  }
  if (has(v.glucose)) p.push(['血糖', `${v.glucose}`]);
  if (has(v.temp)) p.push(['體溫', `${v.temp}°C`]);
  return p;
}

export function vitalsText(run) {
  return (run.detail?.vitals || [])
    .map((v) => `${v.time ? `${v.time} ` : ''}${vitalParts(v).map(([k, x]) => `${k} ${x}`).join('、')}`.trim())
    .join('\n');
}

/** 有填的評估 → [{ label, value, level }]；level：abnormal 有發現／normal／missed 未評估／info */
export function assessItems(run) {
  const out = [];
  for (const g of ASSESS_GROUPS) {
    for (const f of g.fields) {
      const value = run.detail?.assess?.[f.key];
      if (!has(value)) continue;
      let level = 'info';
      if (value === NOT_ASSESSED) level = 'missed';
      else if (f.options === TRI || f.options === SIDE) level = value === '無' ? 'normal' : 'abnormal';
      else if (f.key === 'pupils') level = value === '等大有反應' ? 'normal' : 'abnormal';
      out.push({ group: g.title, label: f.label, value, level });
    }
  }
  return out;
}

export function assessText(run) {
  return assessItems(run).map((i) => `${i.label}：${i.value}`).join('\n');
}

export function timesText(run) {
  return TIME_FIELDS.filter(([k]) => run.detail?.times?.[k])
    .map(([k, label]) => `${label} ${formatTime(run.detail.times[k])}`)
    .join('、');
}

/** 現場停留分鐘數；缺資料回傳 null */
export function sceneMinutes(run) {
  const t = run.detail?.times;
  if (!t?.arrive || !t?.leave) return null;
  const ms = Date.parse(t.leave) - Date.parse(t.arrive);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
}

/** 清單標題，例如「疑似中風｜70多歲女｜左側無力｜○○醫院」 */
export function runTitle(run) {
  const who = `${run.ageBand || ''}${run.sex && run.sex !== '不明' ? run.sex : ''}`;
  const limb = run.detail?.assess?.limb;
  const parts = [
    run.complaint || run.category,
    who,
    limb === '左側' || limb === '右側' ? `${limb}無力` : '',
    run.hospital,
  ].filter(Boolean);
  return parts.length ? parts.join('｜') : '尚未填寫案件內容';
}

/** 已返隊、不是取消空跑、還沒標記補完 */
export function needsDetail(run) {
  return Boolean(run.return) && run.outcome !== '取消空跑' && run.detailDone !== true;
}

/** "HH:mm" → 出發時間之後的第一個該時刻（自動處理跨日） */
export function isoFromClock(departIso, hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  const depart = new Date(departIso);
  depart.setSeconds(0, 0);
  const d = new Date(depart);
  d.setHours(h, m, 0, 0);
  if (d < depart) d.setDate(d.getDate() + 1);
  return toLocalISO(d);
}

/** 檢查細節。回傳錯誤訊息陣列。 */
export function validateDetail(run) {
  const errs = [];
  const times = run.detail?.times || {};
  let prev = Date.parse(run.depart);
  if (Number.isFinite(prev)) prev = Math.floor(prev / 60000) * 60000;
  const limit = prev + 12 * 3600000;
  for (const [k, label] of TIME_FIELDS) {
    if (!times[k]) continue;
    const t = Date.parse(times[k]);
    if (!Number.isFinite(t)) errs.push(`${label}時間無效`);
    else if (t < prev || t > limit) errs.push(`${label}時間順序不對，請檢查`);
    else prev = t;
  }
  (run.detail?.vitals || []).forEach((v, i) => {
    for (const [k, label, , min, max, decimal] of VITAL_FIELDS) {
      if (!has(v[k])) continue;
      const n = Number(v[k]);
      if (!Number.isFinite(n) || n < min || n > max || (!decimal && !Number.isInteger(n))) {
        errs.push(`第 ${i + 1} 組「${label}」的數值不合理（${v[k]}）`);
      }
    }
  });
  return errs;
}

/** 存檔前整理：移除空白項目，並產生試算表上好讀的文字欄 */
export function finalizeRun(run) {
  const r = normalizeRun(run);
  r.detail.vitals = r.detail.vitals.filter((v) => !isEmptyVital(v));
  for (const k of Object.keys(r.detail.assess)) {
    if (!FIELD_MAP.has(k) || !has(r.detail.assess[k])) delete r.detail.assess[k];
  }
  r.timesText = timesText(r);
  r.vitalsText = vitalsText(r);
  r.assessText = assessText(r);
  return r;
}

/** 關鍵字搜尋：空白分隔，全部都要符合 */
export function matchesQuery(run, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const d = new Date(run.depart);
  const text = [
    formatDateTime(run.depart),
    `${d.getMonth() + 1}/${d.getDate()}`,
    `${d.getMonth() + 1}月`,
    runTitle(run),
    run.category, run.outcome, run.note,
    ...TEXT_KEYS.map((k) => run[k]),
    ...(run.interventions || []),
    assessText(run),
    vitalsText(run),
  ].join('\n').toLowerCase();
  return words.every((w) => text.includes(w));
}
