// 趟次細節：補細節表單、案件回顧頁，以及各分頁共用的趟次摘要

import * as service from '../service.js';
import * as d from '../detail.js';
import { formatTime } from '../model.js';
import { el, clear, openModal, closeModal, showToast, formatDateWithWeekday, formatTimeRange } from './dom.js';
import { openRunForm } from './forms.js';

const MAX_TEXT = 2000;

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

function textInput(obj, key, placeholder, multiline = false) {
  return el(multiline ? 'textarea' : 'input', {
    ...(multiline ? {} : { type: 'text' }),
    className: multiline ? 'textarea textarea-sm' : 'input',
    maxlength: MAX_TEXT,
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

function vitalCard(vital, index, onRemove) {
  const small = (label, ...nodes) =>
    el('div', { className: 'vital-cell' }, el('span', { className: 'vital-label', text: label }), ...nodes);
  const timeInput = el('input', {
    type: 'time',
    className: 'input',
    'aria-label': '測量時間',
    value: vital.time || '',
    onInput: (e) => { vital.time = e.target.value; },
  });
  return el(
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
    small('意識', chips(d.AVPU, vital.avpu, (v) => { vital.avpu = v; }, '意識').node),
    el(
      'div',
      { className: 'vital-grid' },
      small('血壓 mmHg', el('div', { className: 'bp-row' }, numInput(vital, VF.sbp), el('span', { text: '/' }), numInput(vital, VF.dbp))),
      small('脈搏 次/分', numInput(vital, VF.hr)),
      small('呼吸 次/分', numInput(vital, VF.rr)),
      small('血氧 %', numInput(vital, VF.spo2)),
      small('血糖 mg/dL', numInput(vital, VF.glucose)),
      small('體溫 °C', numInput(vital, VF.temp))
    ),
    small('測血氧時', chips(d.O2_OPTIONS, vital.o2, (v) => { vital.o2 = v; }, '測血氧時').node),
    small(
      'GCS（E / V / M）',
      el('div', { className: 'gcs-row' }, numInput(vital, VF.e), numInput(vital, VF.v), numInput(vital, VF.m))
    )
  );
}

// ---------- 補細節表單 ----------

export function openDetailForm(run) {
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
  complaintInput.addEventListener('input', () => complaintChips.set(r.complaint));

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
        })
      )
    );
  };
  renderVitals();

  // 評估
  const groups = d.ASSESS_GROUPS.map((g) => {
    const filled = g.fields.some((f) => assess[f.key]);
    const node = section(
      g.title,
      filled || g.when(r),
      ...g.fields.map((f) =>
        field(
          f.label,
          f.options
            ? chips(f.options, assess[f.key], (v) => { assess[f.key] = v; }, f.label).node
            : textInput(assess, f.key, f.placeholder)
        )
      )
    );
    return { g, node };
  });
  function openRelevant() {
    for (const { g, node } of groups) if (g.when(r)) node.open = true;
  }

  const discussBox = el('input', {
    type: 'checkbox',
    checked: r.discuss,
    onChange: (e) => { r.discuss = e.target.checked; },
  });

  const body = el(
    'div',
    { className: 'form-stack' },
    el('div', { className: 'text-muted', text: `${formatDateWithWeekday(r.depart)} ${formatTime(r.depart)} 出發・全部選填，記得多少填多少` }),
    el('div', { className: 'privacy-hint', text: '請勿寫姓名、地址、身分證、電話等可辨識病患的內容。' }),
    field('記憶點（一句話，讓你日後認得這一件）', textInput(r, 'memo', '例：三樓沒電梯、左手舉不起來')),
    field('主訴', complaintInput, complaintChips.node),
    field('年齡層', chips(d.AGE_BANDS, r.ageBand, (v) => { r.ageBand = v; }, '年齡層').node),
    field('性別', chips(d.SEXES, r.sex, (v) => { r.sex = v; }, '性別').node),
    section(
      '生命徵象',
      true,
      vitalList,
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-block',
        text: '+ 再加一組',
        onClick: () => { vitals.push(newVital()); renderVitals(); },
      })
    ),
    ...groups.map((x) => x.node),
    section('時間點', d.TIME_FIELDS.some(([k]) => r.detail.times[k]) || !r.return, ...timeRows),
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
        className: 'btn btn-primary btn-flex-1',
        text: r.return ? '補完了' : '儲存',
        onClick: () => save(Boolean(r.return)),
      }),
    ],
  });
}

// ---------- 案件回顧 ----------

const LEVEL_CLASS = { abnormal: 'badge-danger', normal: 'badge-success', missed: 'badge-warn', info: 'badge-neutral' };

export function openRunView(run) {
  const r = d.normalizeRun(run);
  const block = (title, ...nodes) => el('section', { className: 'view-block' }, el('h3', { text: title }), ...nodes);
  const text = (label, value) =>
    value ? el('div', { className: 'view-text' }, el('span', { className: 'vital-label', text: label }), el('div', { text: value })) : null;

  const vitals = r.detail.vitals.filter((v) => !d.isEmptyVital(v));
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
    items.length
      ? block(
          '評估',
          ...items.map((i) =>
            el('div', { className: 'assess-row' }, el('span', { text: i.label }), el('span', { className: `badge ${LEVEL_CLASS[i.level]}`, text: i.value }))
          )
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
