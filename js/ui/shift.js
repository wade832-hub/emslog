// 出勤分頁（大按鍵版）：上方黑色狀態區、最大一塊是當下該按的動作、其餘用色塊排開

import * as service from '../service.js';
import * as calc from '../calc.js';
import { needsDetail, runTitle } from '../detail.js';
import { formatTime } from '../model.js';
import { el, clear, showToast } from './dom.js';
import { openShiftForm, openRunForm, openFixEndTimeModal, tryEndShift } from './forms.js';
import { openDetailForm, openRunView } from './detail.js';
import { showPendingRuns } from './records.js';

/** 色塊按鈕：上面一行小字說明，下面大字是動作。kind：go 綠、start 主色、warn 黃、dashed 虛線、plain 白 */
function tile({ kind = 'plain', big = false, sub, subAttrs = null, label, onClick }) {
  return el(
    'button',
    { type: 'button', className: `tile tile-${kind}${big ? ' tile-big' : ''}`, onClick },
    el('span', { className: 'tile-sub', ...(subAttrs || {}), text: sub }),
    el('span', { className: 'tile-label', text: label })
  );
}

function slab(...children) {
  return el('section', { className: 'hero-slab' }, ...children);
}

function runRow(shiftId, run) {
  const isOpen = !run.return;
  const dur = isOpen ? null : Math.max(0, Date.parse(run.return) - Date.parse(run.depart));
  return el(
    'button',
    {
      type: 'button',
      className: 'run-row',
      onClick: () => (isOpen ? openRunForm({ shiftId, run }) : openRunView(run)),
    },
    el('span', { className: 'run-row-time tabular', text: formatTime(run.depart) }),
    el(
      'span',
      { className: 'run-row-title' },
      isOpen ? '進行中' : runTitle(run),
      !isOpen && needsDetail(run) ? el('span', { className: 'badge badge-warn', text: '待補' }) : null
    ),
    isOpen
      ? el('span', {
          className: 'run-row-dur is-live tabular',
          dataset: { runSince: run.depart, prefix: '' },
          text: calc.formatDuration(Math.max(0, Date.now() - Date.parse(run.depart))),
        })
      : el('span', { className: 'run-row-dur tabular', text: calc.formatDuration(dur) })
  );
}

export async function renderShiftView(container, dock) {
  const openShift = await service.getOpenShift();
  clear(container);
  clear(dock);
  // 大按鍵版不用底部固定列：該按的那一塊就在畫面最上面
  dock.hidden = true;
  container.classList.remove('has-dock');

  if (!openShift) {
    const now = new Date();
    const monthStats = await service.getStats({ year: now.getFullYear(), month: now.getMonth() + 1 });
    const pendingCount = (await service.listPendingRuns()).length;

    container.appendChild(
      slab(
        el('div', { className: 'hero-meta', text: `${now.getMonth() + 1} 月已收班 ${monthStats.hours} 小時・${monthStats.runCount} 趟` }),
        el('h1', { className: 'elapsed-display', text: '目前未出勤' })
      )
    );

    container.appendChild(
      tile({
        kind: 'start',
        big: true,
        sub: '按一下就開始計時',
        label: '開始出勤',
        onClick: async () => {
          await service.startShift();
          showToast('已開始出勤，值勤平安！', 'success');
        },
      })
    );

    container.appendChild(
      el(
        'div',
        { className: 'tile-grid' },
        pendingCount
          ? tile({ kind: 'warn', sub: '趁記得時補一下', label: `補細節 ${pendingCount} 趟`, onClick: showPendingRuns })
          : null,
        tile({ kind: 'dashed', sub: '忘了按開始', label: '補登出勤', onClick: () => openShiftForm({ isNew: true }) })
      )
    );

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
            { className: 'kpi-card' },
            el('span', { className: 'kpi-label', text: '已收班時數' }),
            el('span', { className: 'kpi-value', text: `${monthStats.hours} h` }),
            el('span', { className: 'kpi-sub', text: `${monthStats.shiftCount} 次出勤` })
          ),
          el(
            'div',
            { className: 'kpi-card' },
            el('span', { className: 'kpi-label', text: '救護趟數' }),
            el('span', { className: 'kpi-value', text: `${monthStats.runCount} 趟` }),
            el('span', { className: 'kpi-sub', text: `送醫率 ${monthStats.transportRate}%` })
          )
        )
      )
    );
    return;
  }

  // 正在出勤中
  const runs = (await service.getRunsForShift(openShift.id)).slice().sort((a, b) => Date.parse(b.depart) - Date.parse(a.depart));
  const openRuns = runs.filter((r) => !r.return);
  const pending = runs.filter((r) => needsDetail(r));
  const activeRun = openRuns[0] || null;
  const overdue = calc.isOverdue(openShift);

  container.appendChild(
    slab(
      el(
        'div',
        { className: 'hero-top' },
        el('span', {
          className: `hero-meta${overdue ? ' is-overdue' : ''}`,
          text: overdue ? `已超過 12 小時未收班・${formatTime(openShift.start)} 開始` : `出勤中・${formatTime(openShift.start)} 開始`,
        }),
        el('button', { type: 'button', className: 'btn-slab', text: '編輯出勤', onClick: () => openShiftForm({ shift: openShift }) })
      ),
      el('h1', {
        className: 'elapsed-display',
        dataset: { shiftStart: openShift.start },
        text: calc.formatDuration(calc.elapsedMs(openShift)),
      }),
      openShift.note ? el('div', { className: 'hero-note', text: openShift.note }) : null,
      overdue
        ? el('button', {
            type: 'button',
            className: 'btn btn-warn-solid btn-block',
            text: '修正下班時間並收班',
            onClick: () => openFixEndTimeModal(openShift),
          })
        : null
    )
  );

  if (activeRun) {
    const nth = runs.length - runs.indexOf(activeRun);
    const prefix = `第 ${nth} 趟・${formatTime(activeRun.depart)} 出發・已 `;
    container.appendChild(
      tile({
        kind: 'go',
        big: true,
        sub: prefix + calc.formatDuration(Math.max(0, Date.now() - Date.parse(activeRun.depart))),
        subAttrs: { dataset: { runSince: activeRun.depart, prefix } },
        label: '返隊填寫',
        onClick: () => openRunForm({ shiftId: openShift.id, run: activeRun, isFinish: true }),
      })
    );
  } else {
    container.appendChild(
      tile({
        kind: 'start',
        big: true,
        sub: '出車時按一下，記下出發時間',
        label: '開始趟次',
        onClick: async () => {
          await service.startRun(openShift.id);
          showToast('已記錄出發時間', 'success');
        },
      })
    );
  }

  container.appendChild(
    el(
      'div',
      { className: 'tile-grid' },
      activeRun ? tile({ sub: '這一趟', label: '記生命徵象', onClick: () => openDetailForm(activeRun, { focus: 'vitals' }) }) : null,
      activeRun ? tile({ sub: '到場／離場／到院', label: '記時間點', onClick: () => openDetailForm(activeRun, { focus: 'times' }) }) : null,
      pending.length
        ? tile({
            kind: 'warn',
            sub: pending.length === 1 ? `${formatTime(pending[0].depart)} 那一趟` : '趁記得時補一下',
            label: `補細節 ${pending.length} 趟`,
            onClick: () => (pending.length === 1 ? openDetailForm(pending[0]) : showPendingRuns()),
          })
        : null,
      tile({ kind: 'dashed', sub: '忘了按出發', label: '補登趟次', onClick: () => openRunForm({ shiftId: openShift.id, isNew: true }) })
    )
  );

  container.appendChild(
    el(
      'section',
      { className: 'card run-list' },
      el('h2', { className: 'run-list-title', text: `本次 ${runs.length} 趟` }),
      runs.length
        ? runs.map((r) => runRow(openShift.id, r))
        : el('div', { className: 'text-muted', text: '還沒有趟次。出車時按上面的「開始趟次」，返隊後再補填。' })
    )
  );

  container.appendChild(
    el('button', { type: 'button', className: 'btn btn-outline btn-lg btn-block', text: '結束出勤', onClick: () => tryEndShift(openShift) })
  );
}

/** 每 30 秒更新出勤頁中的即時經過時間 */
export function tickShiftView(container) {
  const now = new Date();
  const shiftNode = container.querySelector('[data-shift-start]');
  if (shiftNode?.dataset.shiftStart) {
    shiftNode.textContent = calc.formatDuration(calc.elapsedMs({ start: shiftNode.dataset.shiftStart }, now));
  }
  for (const node of container.querySelectorAll('[data-run-since]')) {
    const ms = Math.max(0, now.getTime() - Date.parse(node.dataset.runSince));
    node.textContent = (node.dataset.prefix || '') + calc.formatDuration(ms);
  }
}
