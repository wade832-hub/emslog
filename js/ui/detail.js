// 趟次細節：補細節表單、案件回顧頁，以及各分頁共用的趟次摘要

import * as service from '../service.js';
import * as d from '../detail.js';
import { formatTime } from '../model.js';
import { el, svgEl, clear, openModal, closeModal, showToast, formatDateWithWeekday, formatTimeRange } from './dom.js';
import { openRunForm } from './forms.js';

const MAX_TEXT = 2000;
// 評估的文字欄短一點：全部塞進同一格 JSON，試算表單格有上限
const ASSESS_TEXT_MAX = 500;

function clockNow() {
  return formatTime(new Date());
}

function field(label, ...children) {
  return el('div', { className: 'field' }, el('span', { className: 'field-label', text: label }), ...children);
}

/** 單選 chips（再點一次取消）。用 aria-pressed 更新，不重建 DOM，避免捲動跳動。 */
function chips(options, value, onChange, label) {
  let current = value || '';
  const box = el('div', { className: 'chip-list', role: 'group', 'aria-label': label });
  const paint = () => {
    for (const b of box.children) {
      const on = b.dataset.value === current;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  for (const o of options) {
    box.appendChild(
      el('button', {
        type: 'button',
        className: 'chip-btn',
        dataset: { value: o },
        text: o,
        onClick: () => {
          current = current === o ? '' : o;
          paint();
          onChange(current);
        },
      })
    );
  }
  paint();
  return { node: box, set: (v) => { current = v || ''; paint(); } };
}

function textInput(obj, key, placeholder, multiline = false, max = MAX_TEXT) {
  return el(multiline ? 'textarea' : 'input', {
    ...(multiline ? {} : { type: 'text' }),
    className: multiline ? 'textarea textarea-sm' : 'input',
    maxlength: max,
    placeholder,
    value: obj[key] || '',
    onInput: (e) => { obj[key] = e.target.value.trim(); },
  });
}

function section(title, open, ...children) {
  return el('details', { className: 'fold', open }, el('summary', { text: title }), el('div', { className: 'fold-body' }, ...children));
}

// ---------- 生命徵象 ----------

function numInput(vital, [key, label, unit, , , decimal]) {
  return el('input', {
    type: 'text',
    inputmode: decimal ? 'decimal' : 'numeric',
    className: 'input',
    'aria-label': unit ? `${label}（${unit}）` : label,
    value: vital[key] ?? '',
    onInput: (e) => {
      const raw = e.target.value.trim();
      const n = Number(raw);
      vital[key] = raw === '' ? null : Number.isFinite(n) ? n : raw;
    },
  });
}

const VF = Object.fromEntries(d.VITAL_FIELDS.map((f) => [f[0], f]));

function vitalCard(vital, index, onRemove, vitals = []) {
  const small = (label, ...nodes) =>
    el('div', { className: 'vital-cell' }, el('span', { className: 'vital-label', text: label }), ...nodes);
  // 標題後面附上同一項目上一組的數值，方便比對有沒有變化
  const withPrev = (label, ...keys) => {
    const prev = keys.map((k) => d.previousValue(vitals, index, k));
    if (prev.every((n) => n === null)) return label;
    return [label, el('span', { className: 'vital-prev', text: `前次 ${prev.map((n) => (n === null ? '?' : n)).join('/')}` })];
  };
  const cell = (label, ...nodes) => el('div', { className: 'vital-cell' }, el('span', { className: 'vital-label' }, label), ...nodes);
  const warnBox = el('ul', { className: 'vital-warn', role: 'status', hidden: true });
  const refreshWarn = () => {
    const warns = d.vitalWarnings(vital);
    warnBox.replaceChildren(...warns.map((w) => el('li', { text: `${w}，請再確認` })));
    warnBox.hidden = !warns.length;
  };
  const timeInput = el('input', {
    type: 'time',
    className: 'input',
    'aria-label': '測量時間',
    value: vital.time || '',
    onInput: (e) => { vital.time = e.target.value; },
  });
  const card = el(
    'div',
    { className: 'vital-card' },
    el(
      'div',
      { className: 'vital-head' },
      el('strong', { text: `第 ${index + 1} 組` }),
      timeInput,
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        text: '現在',
        onClick: () => { timeInput.value = clockNow(); vital.time = timeInput.value; },
      }),
      el('button', { type: 'button', className: 'btn btn-danger btn-sm', text: '移除', onClick: onRemove })
    ),
    small('意識', chips(d.AVPU, vital.avpu, (v) => { vital.avpu = v; refreshWarn(); }, '意識').node),
    el(
      'div',
      { className: 'vital-grid' },
      cell(withPrev('血壓 mmHg', 'sbp', 'dbp'), el('div', { className: 'bp-row' }, numInput(vital, VF.sbp), el('span', { text: '/' }), numInput(vital, VF.dbp))),
      cell(withPrev('脈搏 次/分', 'hr'), numInput(vital, VF.hr)),
      cell(withPrev('呼吸 次/分', 'rr'), numInput(vital, VF.rr)),
      cell(withPrev('血氧 %', 'spo2'), numInput(vital, VF.spo2)),
      cell(withPrev('血糖 mg/dL', 'glucose'), numInput(vital, VF.glucose)),
      cell(withPrev('體溫 °C', 'temp'), numInput(vital, VF.temp))
    ),
    small('測血氧時', chips(d.O2_OPTIONS, vital.o2, (v) => { vital.o2 = v; }, '測血氧時').node),
    small(
      'GCS（E / V / M）',
      el('div', { className: 'gcs-row' }, numInput(vital, VF.e), numInput(vital, VF.v), numInput(vital, VF.m))
    ),
    warnBox
  );
  card.addEventListener('input', refreshWarn);
  refreshWarn();
  return card;
}

// ---------- 趨勢圖 ----------

const fmtDelta = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '持平');

/** 一個項目的小折線圖：橫軸是第幾組，縱軸依該項目自己的最小／最大值 */
function trendCard(t, setCount) {
  const W = 160;
  const H = 44;
  const PAD = 6;
  const values = t.points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i) => PAD + (setCount > 1 ? (i / (setCount - 1)) * (W - PAD * 2) : (W - PAD * 2) / 2);
  const y = (v) => (max === min ? H / 2 : H - PAD - ((v - min) / (max - min)) * (H - PAD * 2));
  const xy = t.points.map((p) => [Math.round(x(p.index) * 10) / 10, Math.round(y(p.value) * 10) / 10]);
  const unit = t.unit === '%' || t.unit === '°C' ? t.unit : '';
  return el(
    'figure',
    { className: 'trend-card' },
    el(
      'figcaption',
      null,
      el('span', { className: 'vital-label', text: t.unit && !unit ? `${t.label} ${t.unit}` : t.label }),
      el('b', { className: 'tabular', text: `${values.join(' → ')}${unit}` }),
      el('span', { className: 'trend-delta tabular', text: fmtDelta(t.delta) })
    ),
    svgEl(
      'svg',
      { viewBox: `0 0 ${W} ${H}`, class: 'trend-svg', role: 'img', 'aria-label': `${t.label}依序 ${values.join('、')}` },
      svgEl('polyline', { points: xy.map((p) => p.join(',')).join(' ') }),
      ...xy.map(([cx, cy]) => svgEl('circle', { cx, cy, r: 3 }))
    )
  );
}

// ---------- 補細節表單 ----------

/** focus：'vitals' 或 'times'，開啟後直接捲到那一段 */
export function openDetailForm(run, { focus = null } = {}) {
  const r = d.normalizeRun(run);
  const assess = r.detail.assess;
  const errBox = el('div', { className: 'form-error', role: 'alert', hidden: true });

  // 主訴：依類別給常用選項，也可自填
  const complaintInput = textInput(r, 'complaint', '自填，或點下方選項');
  const complaintChips = chips(
    d.COMPLAINTS[r.category] || Object.values(d.COMPLAINTS).flat(),
    r.complaint,
    (v) => {
      r.complaint = v;
      complaintInput.value = v;
      openRelevant();
    },
    '主訴'
  );
  complaintInput.addEventListener('input', () => { complaintChips.set(r.complaint); openRelevant(); });

  // 時間點
  const clocks = {};
  const timeRows = d.TIME_FIELDS.map(([key, label]) => {
    const original = r.detail.times[key];
    const input = el('input', { type: 'time', className: 'input', 'aria-label': label, value: original ? formatTime(original) : '' });
    clocks[key] = input;
    return field(
      label,
      el(
        'div',
        { className: 'input-row' },
        input,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '現在',
          onClick: () => { input.value = clockNow(); },
        })
      )
    );
  });

  // 生命徵象
  const vitals = r.detail.vitals;
  const newVital = () => ({ time: r.return ? '' : clockNow() });
  if (!vitals.length) vitals.push(newVital());
  const vitalList = el('div', { className: 'form-stack' });
  const renderVitals = () => {
    clear(vitalList);
    vitals.forEach((v, i) =>
      vitalList.appendChild(
        vitalCard(v, i, () => {
          if (!d.isEmptyVital(v) && !window.confirm(`確定移除第 ${i + 1} 組生命徵象？`)) return;
          vitals.splice(vitals.indexOf(v), 1);
          renderVitals();
        }, vitals)
      )
    );
  };
  renderVitals();

  // 評估
  // 跟這趟有關的群組直接顯示；其餘收進「其他類型的評估」，主訴改了會跟著搬動
  const groups = d.ASSESS_GROUPS.map((g) => {
    const node = section(
      g.title,
      d.groupFilled(g, r) || g.when(r),
      g.hint ? el('div', { className: 'text-muted', text: g.hint }) : null,
      ...d.visibleFields(g, r).map((f) =>
        field(
          f.label,
          f.options
            ? chips(f.options, assess[f.key], (v) => { assess[f.key] = v; }, f.label).node
            : textInput(assess, f.key, f.placeholder, f.multiline === true, ASSESS_TEXT_MAX)
        )
      )
    );
    return { g, node };
  });
  const assessMain = el('div', { className: 'form-stack' });
  const assessOtherBody = el('div', { className: 'fold-body' });
  const assessOther = el('details', { className: 'fold fold-quiet' }, el('summary', { text: '其他類型的評估' }), assessOtherBody);
  function openRelevant() {
    const keys = new Set(d.relevantGroupKeys(r));
    for (const { g, node } of groups) {
      (keys.has(g.key) ? assessMain : assessOtherBody).appendChild(node);
      if (g.when(r)) node.open = true;
    }
    assessOther.hidden = !assessOtherBody.children.length;
  }
  openRelevant();

  const discussBox = el('input', {
    type: 'checkbox',
    checked: r.discuss,
    onChange: (e) => { r.discuss = e.target.checked; },
  });

  let vitalsSection = null;
  let timesSection = null;
  const body = el(
    'div',
    { className: 'form-stack' },
    el('div', { className: 'text-muted', text: `${formatDateWithWeekday(r.depart)} ${formatTime(r.depart)} 出發・全部選填，記得多少填多少` }),
    el('div', { className: 'privacy-hint', text: '請勿寫姓名、地址、身分證、電話等可辨識病患的內容。' }),
    field('記憶點（一句話，讓你日後認得這一件）', textInput(r, 'memo', '例：三樓沒電梯、左手舉不起來')),
    field('主訴', complaintInput, complaintChips.node),
    field('年齡層', chips(d.AGE_BANDS, r.ageBand, (v) => { r.ageBand = v; }, '年齡層').node),
    field('性別', chips(d.SEXES, r.sex, (v) => { r.sex = v; }, '性別').node),
    (vitalsSection = section(
      '生命徵象',
      true,
      vitalList,
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-block',
        text: '+ 再加一組',
        onClick: () => { vitals.push(newVital()); renderVitals(); },
      })
    )),
    assessMain,
    assessOther,
    (timesSection = section('時間點', d.TIME_FIELDS.some(([k]) => r.detail.times[k]) || !r.return, ...timeRows)),
    section(
      '檢討',
      true,
      field('做得好的', textInput(r, 'good', '', true)),
      field('下次要改進的', textInput(r, 'improve', '', true)),
      field('學長的建議', textInput(r, 'advice', '', true)),
      el('label', { className: 'check-line' }, discussBox, el('span', { text: '想再討論' }))
    ),
    errBox
  );

  const snapshot = () => JSON.stringify([r, d.TIME_FIELDS.map(([k]) => clocks[k].value)]);
  const before = snapshot();

  const save = async (done) => {
    errBox.hidden = true;
    for (const [key] of d.TIME_FIELDS) {
      const old = r.detail.times[key];
      const val = clocks[key].value;
      if (!val) r.detail.times[key] = null;
      else if (!old || formatTime(old) !== val) r.detail.times[key] = d.isoFromClock(r.depart, val);
    }
    // 明顯打錯的先擋下；只是偏離常見範圍的列出來問一次，照使用者輸入的存，不自動修改
    const errs = d.validateDetail(r);
    if (errs.length) {
      errBox.textContent = errs.join('\n');
      errBox.hidden = false;
      errBox.scrollIntoView({ block: 'nearest' });
      return;
    }
    const warns = d.reviewWarnings(r);
    if (warns.length && !window.confirm(`以下數值請再確認：\n\n${warns.map((w) => `・${w}`).join('\n')}\n\n數值會照你輸入的儲存。確定儲存？`)) return;
    try {
      // 表單開著時背景同步可能更新過這筆：以最新版為底，只覆寫本表單的欄位
      const latest = await service.getRun(r.id);
      if (!latest) throw new Error('這趟紀錄已在別處刪除，無法儲存');
      const { memo, complaint, ageBand, sex, good, improve, advice, discuss, detail } = r;
      await service.saveRun({ ...latest, memo, complaint, ageBand, sex, good, improve, advice, discuss, detail, detailDone: done });
      closeModal();
      showToast(done ? '細節已補完' : '已儲存，可以之後再補', 'success');
    } catch (err) {
      errBox.textContent = err.message || '儲存失敗';
      errBox.hidden = false;
      errBox.scrollIntoView({ block: 'nearest' });
    }
  };

  // 內容多，不讓點背景就關掉
  openModal({
    title: '案件細節',
    dismissible: false,
    body,
    footer: [
      el('button', {
        type: 'button',
        className: 'btn btn-ghost',
        text: '取消',
        onClick: () => {
          if (snapshot() !== before && !window.confirm('剛才填的內容還沒儲存，確定要離開？')) return;
          closeModal();
        },
      }),
      // 還沒返隊不能算補完
      r.return
        ? el('button', { type: 'button', className: 'btn btn-secondary btn-flex-1', text: '先存著', onClick: () => save(false) })
        : null,
      el('button', {
        type: 'button',
        className: 'btn btn-success btn-flex-2',
        text: r.return ? '補完了' : '儲存',
        onClick: () => save(Boolean(r.return)),
      }),
    ],
  });

  const target = focus === 'times' ? timesSection : focus === 'vitals' ? vitalsSection : null;
  if (target) {
    target.open = true;
    requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
  }
}

// ---------- 案件回顧 ----------

const LEVEL_CLASS = { abnormal: 'badge-danger', normal: 'badge-success', missed: 'badge-warn', info: 'badge-neutral' };

export function openRunView(run) {
  const r = d.normalizeRun(run);
  const block = (title, ...nodes) => el('section', { className: 'view-block' }, el('h3', { text: title }), ...nodes);
  const text = (label, value) =>
    value ? el('div', { className: 'view-text' }, el('span', { className: 'vital-label', text: label }), el('div', { text: value })) : null;

  const vitals = r.detail.vitals.filter((v) => !d.isEmptyVital(v));
  const trends = d.vitalTrends(r);
  const items = d.assessItems(r);
  const mins = d.sceneMinutes(r);
  const times = d.timesText(r);

  const body = el(
    'div',
    { className: 'form-stack' },
    el(
      'div',
      null,
      el('div', { className: 'view-title', text: d.runTitle(r) }),
      el('div', { className: 'text-muted', text: `${formatDateWithWeekday(r.depart)} ${formatTimeRange(r.depart, r.return)}` }),
      r.memo ? el('div', { className: 'run-memo', text: r.memo }) : null
    ),
    el(
      'div',
      { className: 'tag-row' },
      ...[r.category, r.outcome, ...(r.interventions || [])].filter(Boolean).map((t) => el('span', { className: 'badge badge-neutral', text: t })),
      r.discuss ? el('span', { className: 'badge badge-warn', text: '想再討論' }) : null
    ),
    block(
      '生命徵象',
      ...(vitals.length
        ? vitals.map((v) =>
            el(
              'div',
              { className: 'vital-card' },
              el('strong', { text: v.time || '未記時間' }),
              el(
                'div',
                { className: 'vital-read' },
                ...d.vitalParts(v).map(([k, x]) =>
                  el('div', null, el('span', { className: 'vital-label', text: k }), el('b', { className: 'tabular', text: x }))
                )
              )
            )
          )
        : [el('div', { className: 'text-muted', text: '沒有紀錄' })])
    ),
    trends.length
      ? block(
          '變化',
          el('div', { className: 'trend-grid' }, ...trends.map((t) => trendCard(t, vitals.length))),
          el('div', { className: 'text-muted trend-note', text: '橫軸是第幾組，每張圖的高低只跟自己比。' })
        )
      : null,
    items.length
      ? block(
          '評估',
          ...items.flatMap((i, n) => [
            n === 0 || items[n - 1].group !== i.group ? el('div', { className: 'assess-group', text: i.group }) : null,
            i.text
              ? text(i.label, i.value)
              : el('div', { className: 'assess-row' }, el('span', { text: i.label }), el('span', { className: `badge ${LEVEL_CLASS[i.level]}`, text: i.value })),
          ])
        )
      : null,
    times ? block('時間點', el('div', { text: times }), mins != null ? el('div', { className: 'text-muted', text: `現場停留 ${mins} 分鐘` }) : null) : null,
    r.good || r.improve || r.advice || r.note
      ? block('檢討', text('做得好的', r.good), text('下次要改進的', r.improve), text('學長的建議', r.advice), text('心得備註', r.note))
      : null
  );

  openModal({
    title: '案件回顧',
    body,
    footer: [
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-flex-1',
        text: '編輯基本資料',
        onClick: () => openRunForm({ shiftId: r.shiftId, run, isFinish: !run.return }),
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-flex-1',
        text: d.needsDetail(run) ? '補細節' : '編輯細節',
        onClick: () => openDetailForm(run),
      }),
    ],
  });
}

// ---------- 清單卡片共用 ----------

/** 標題、記憶點、狀態標籤 */
export function runSummary(run) {
  const tags = [];
  if (d.needsDetail(run)) tags.push(el('span', { className: 'badge badge-warn', text: '待補細節' }));
  if (run.discuss) tags.push(el('span', { className: 'badge badge-primary', text: '想再討論' }));
  return el(
    'div',
    { className: 'run-summary' },
    el('div', { className: 'run-title', text: d.runTitle(run) }),
    run.memo ? el('div', { className: 'run-memo', text: run.memo }) : null,
    tags.length ? el('div', { className: 'tag-row' }, ...tags) : null
  );
}
