// 出勤分頁：開始／結束出勤、即時經過時間、本次出勤趟次管理

import * as service from '../service.js';
import * as calc from '../calc.js';
import { needsDetail } from '../detail.js';
import { formatDateTime } from '../model.js';
import { el, clear, formatTimeRange, showToast } from './dom.js';
import { openShiftForm, openRunForm, openFixEndTimeModal, tryEndShift } from './forms.js';
import { openDetailForm, openRunView, runSummary } from './detail.js';
import { showPendingRuns } from './records.js';

function renderRunCard(shiftId, run) {
  const isOpen = !run.return;
  const durMs =
    run.depart && run.return ? Math.max(0, Date.parse(run.return) - Date.parse(run.depart)) : null;

  const elapsedBadge = isOpen
    ? el('span', {
        className: 'badge badge-primary tabular',
        dataset: { runDepart: run.depart },
        text: `出勤中 ${calc.formatDuration(Math.max(0, Date.now() - Date.parse(run.depart)))}`,
      })
    : el('span', { className: 'badge badge-neutral tabular', text: calc.formatDuration(durMs) });

  const tags = [];
  if (run.category) tags.push(el('span', { className: 'badge badge-accent', text: run.category }));
  if (run.outcome) {
    const cls = run.outcome === '送醫' ? 'badge-success' : run.outcome === '取消空跑' ? 'badge-warn' : 'badge-neutral';
    tags.push(el('span', { className: `badge ${cls}`, text: run.outcome }));
  }
  if (run.hospital) tags.push(el('span', { className: 'badge badge-neutral', text: run.hospital }));
  for (const iv of run.interventions || []) {
    tags.push(el('span', { className: 'badge badge-neutral', text: iv }));
  }

  return el(
    'article',
    { className: `run-card ${isOpen ? 'is-open' : ''}` },
    el(
      'div',
      { className: 'run-card-top' },
      el('span', { className: 'run-time', text: formatTimeRange(run.depart, run.return) }),
      elapsedBadge
    ),
    isOpen ? null : runSummary(run),
    tags.length ? el('div', { className: 'tag-row' }, ...tags) : null,
    run.note ? el('div', { className: 'note-preview', text: run.note }) : null,
    el(
      'div',
      { className: 'btn-row' },
      isOpen
        ? el('button', {
            type: 'button',
            className: 'btn btn-success btn-sm btn-flex-2',
            text: '返隊填寫',
            onClick: () => openRunForm({ shiftId, run, isFinish: true }),
          })
        : el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm btn-flex-1',
            text: '查看',
            onClick: () => openRunView(run),
          }),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm btn-flex-1',
        text: isOpen ? '記細節' : needsDetail(run) ? '補細節' : '編輯細節',
        onClick: () => openDetailForm(run),
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm btn-flex-1',
        text: '編輯',
        onClick: () => openRunForm({ shiftId, run }),
      })
    )
  );
}

function renderPendingCard(count) {
  return el(
    'section',
    { className: 'card card-warn' },
    el('div', { style: { fontWeight: '700', marginBottom: '10px' }, text: `有 ${count} 趟還沒補細節，趁記得時補一下` }),
    el('button', { type: 'button', className: 'btn btn-secondary btn-block', text: '去補細節', onClick: showPendingRuns })
  );
}

export async function renderShiftView(container, dock) {
  const openShift = await service.getOpenShift();
  const pendingCount = openShift ? 0 : (await service.listPendingRuns()).length;
  clear(container);
  clear(dock);

  if (!openShift) {
    const now = new Date();
    const monthStats = await service.getStats({ year: now.getFullYear(), month: now.getMonth() + 1 });

    container.appendChild(
      el(
        'section',
        { className: 'card card-hero' },
        el('span', { className: 'badge badge-neutral', text: '目前未出勤' }),
        el('h1', {
          style: { margin: '10px 0 6px', fontSize: '1.35rem', fontWeight: '800' },
          text: '準備好值勤了嗎？',
        }),
        el('p', {
          className: 'text-muted',
          style: { margin: '0 0 14px' },
          text: '點擊下方「開始出勤」即刻記錄開始時間，值勤期間可單手快速記錄每一趟救護。',
        }),
        el(
          'div',
          { className: 'btn-row' },
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: '補登過去出勤',
            onClick: () => openShiftForm({ isNew: true }),
          })
        )
      )
    );

    if (pendingCount) container.appendChild(renderPendingCard(pendingCount));

    container.appendChild(
      el(
        'section',
        { className: 'card' },
        el(
          'div',
          { className: 'section-header' },
          el('h2', { className: 'section-title', text: `${now.getMonth() + 1} 月累積概況` }),
          el('span', { className: 'section-sub', text: `${now.getFullYear()} 年` })
        ),
        el(
          'div',
          { className: 'kpi-grid' },
          el(
            'div',
            { className: 'kpi-card', style: { background: 'var(--surface-2)' } },
            el('span', { className: 'kpi-label', text: '已收班時數' }),
            el('span', { className: 'kpi-value', text: `${monthStats.hours} h` }),
            el('span', { className: 'kpi-sub', text: `${monthStats.shiftCount} 次出勤` })
          ),
          el(
            'div',
            { className: 'kpi-card', style: { background: 'var(--surface-2)' } },
            el('span', { className: 'kpi-label', text: '救護趟數' }),
            el('span', { className: 'kpi-value', text: `${monthStats.runCount} 趟` }),
            el('span', { className: 'kpi-sub', text: `送醫率 ${monthStats.transportRate}%` })
          )
        )
      )
    );

    dock.hidden = false;
    container.classList.add('has-dock');
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-lg btn-block',
        text: '開始出勤',
        onClick: async () => {
          await service.startShift();
          showToast('已開始出勤，值勤平安！', 'success');
        },
      })
    );
    return;
  }

  // 正在出勤中
  const runs = await service.getRunsForShift(openShift.id);
  const openRuns = runs.filter((r) => !r.return);
  const closedRuns = runs.filter((r) => Boolean(r.return));
  const overdue = calc.isOverdue(openShift);

  const heroCard = el(
    'section',
    { className: `card ${overdue ? 'card-warn' : 'card-active'}` },
    el(
      'div',
      { className: 'section-header', style: { marginBottom: '4px' } },
      el('span', {
        className: `badge ${overdue ? 'badge-danger' : 'badge-primary'}`,
        text: overdue ? '已超過 12 小時未收班' : '出勤中',
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        text: '編輯出勤',
        onClick: () => openShiftForm({ shift: openShift }),
      })
    ),
    el('div', {
      className: 'elapsed-display',
      dataset: { shiftStart: openShift.start },
      text: calc.formatDuration(calc.elapsedMs(openShift)),
    }),
    el(
      'div',
      { className: 'meta-line' },
      el('span', { text: `開始：${formatDateTime(openShift.start)}` }),
      el('span', { text: `本次 ${runs.length} 趟` })
    ),
    openShift.note ? el('div', { className: 'note-preview', style: { marginTop: '10px' }, text: openShift.note }) : null,
    overdue
      ? el(
          'div',
          { style: { marginTop: '12px' } },
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-block',
            text: '修正下班時間並收班',
            onClick: () => openFixEndTimeModal(openShift),
          })
        )
      : null
  );
  container.appendChild(heroCard);

  // 本次出勤的救護趟次
  const runsHeader = el(
    'div',
    { className: 'section-header' },
    el('h2', { className: 'section-title', text: `本次救護趟次（${runs.length}）` }),
    el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      text: '+ 補登趟次',
      onClick: () => openRunForm({ shiftId: openShift.id, isNew: true }),
    })
  );

  const runsSection = el('section', { className: 'list-stack' }, runsHeader);

  if (runs.length === 0) {
    runsSection.appendChild(
      el(
        'div',
        { className: 'card empty-state' },
        el('div', { className: 'empty-state-title', text: '尚無救護趟次' }),
        el('div', { text: '出車時點擊下方「開始趟次」，返隊後再補填類別、結果與處置。' })
      )
    );
  } else {
    for (const r of openRuns) runsSection.appendChild(renderRunCard(openShift.id, r));
    for (const r of closedRuns) runsSection.appendChild(renderRunCard(openShift.id, r));
  }

  container.appendChild(runsSection);

  // 單手底部主按鈕列
  dock.hidden = false;
  container.classList.add('has-dock');

  if (openRuns.length > 0) {
    const activeRun = openRuns[0];
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-success btn-lg btn-flex-2',
        text: '返隊填寫',
        onClick: () => openRunForm({ shiftId: openShift.id, run: activeRun, isFinish: true }),
      })
    );
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-lg btn-flex-1',
        text: '結束出勤',
        onClick: () => tryEndShift(openShift),
      })
    );
  } else {
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-lg btn-flex-2',
        text: '開始趟次',
        onClick: async () => {
          await service.startRun(openShift.id);
          showToast('已記錄出發時間', 'success');
        },
      })
    );
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-lg btn-flex-1',
        text: '結束出勤',
        onClick: () => tryEndShift(openShift),
      })
    );
  }
}

/** 每 30 秒更新出勤頁中的即時經過時間 */
export function tickShiftView(container) {
  const now = new Date();
  const shiftNode = container.querySelector('[data-shift-start]');
  if (shiftNode) {
    const start = shiftNode.dataset.shiftStart;
    if (start) {
      shiftNode.textContent = calc.formatDuration(calc.elapsedMs({ start }, now));
    }
  }
  for (const runNode of container.querySelectorAll('[data-run-depart]')) {
    const depart = runNode.dataset.runDepart;
    if (depart) {
      const ms = Math.max(0, now.getTime() - Date.parse(depart));
      runNode.textContent = `出勤中 ${calc.formatDuration(ms)}`;
    }
  }
}
