// 紀錄分頁：出勤清單、時間重疊警告、展開趟次、補登／編輯／刪除

import * as service from '../service.js';
import * as calc from '../calc.js';
import { el, clear, formatDateWithWeekday, formatTimeRange, confirmDialog, showToast } from './dom.js';
import { openShiftForm, openRunForm, openFixEndTimeModal } from './forms.js';
import { openDetailForm, openRunView, runSummary } from './detail.js';
import { matchesQuery, needsDetail } from '../detail.js';
import { CATEGORIES } from '../model.js';

const nowInit = new Date();
const state = {
  filterMode: 'month', // 'month' | 'all' | 'runs'
  runFilter: '', // '' | 'pending' | 'discuss' | 案件類別
  query: '',
  year: nowInit.getFullYear(),
  month: nowInit.getMonth() + 1,
  expandedIds: new Set(),
  visibleLimit: 20,
};

function stepMonth(delta) {
  let m = state.month + delta;
  let y = state.year;
  if (m < 1) {
    m = 12;
    y -= 1;
  } else if (m > 12) {
    m = 1;
    y += 1;
  }
  state.year = y;
  state.month = m;
}

/** 跳到「找案件」並只看待補細節的趟次（出勤頁的提醒用） */
export function showPendingRuns() {
  state.filterMode = 'runs';
  state.runFilter = 'pending';
  state.query = '';
  state.visibleLimit = 20;
  window.location.hash = 'records';
}

/** 找案件：搜尋＋篩選。輸入時只重畫清單，不重建輸入框。 */
function renderRunSearch(container, runs) {
  const listEl = el('div', { className: 'list-stack' });
  const pending = runs.filter(needsDetail).length;
  const filters = [
    ['', '全部'],
    ['pending', `待補（${pending}）`],
    ['discuss', '想再討論'],
    ...CATEGORIES.map((c) => [c, c]),
  ];
  const filterEl = el('div', { className: 'chip-list' });

  const paint = () => {
    for (const b of filterEl.children) {
      const on = b.dataset.value === state.runFilter;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const f = state.runFilter;
    const found = runs.filter(
      (r) =>
        (!f || (f === 'pending' ? needsDetail(r) : f === 'discuss' ? r.discuss : r.category === f)) &&
        matchesQuery(r, state.query)
    );
    clear(listEl);
    listEl.appendChild(el('div', { className: 'text-muted', role: 'status', text: `找到 ${found.length} 趟` }));
    for (const run of found.slice(0, state.visibleLimit)) {
      listEl.appendChild(
        el('div', { className: 'text-muted run-date', text: formatDateWithWeekday(run.depart) })
      );
      listEl.appendChild(renderRunRow(run.shiftId, run));
    }
    if (found.length > state.visibleLimit) {
      listEl.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-block',
          text: `載入更多（還有 ${found.length - state.visibleLimit} 趟）`,
          onClick: () => {
            state.visibleLimit += 20;
            paint();
          },
        })
      );
    }
  };

  for (const [value, label] of filters) {
    filterEl.appendChild(
      el('button', {
        type: 'button',
        className: 'chip-btn',
        dataset: { value },
        text: label,
        onClick: () => {
          state.runFilter = value;
          state.visibleLimit = 20;
          paint();
        },
      })
    );
  }

  container.appendChild(
    el('input', {
      type: 'search',
      id: 'run-search',
      className: 'input',
      'aria-label': '搜尋案件',
      placeholder: '搜尋：中風、12/27、醫院、左側…',
      value: state.query,
      onInput: (e) => {
        state.query = e.target.value;
        state.visibleLimit = 20;
        paint();
      },
    })
  );
  container.appendChild(filterEl);
  container.appendChild(listEl);
  paint();
}

function renderRunRow(shiftId, run) {
  const isOpen = !run.return;
  const tags = [];
  if (isOpen) tags.push(el('span', { className: 'badge badge-primary', text: '未返隊' }));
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
    'div',
    { className: `run-card ${isOpen ? 'is-open' : ''}` },
    el(
      'div',
      { className: 'run-card-top' },
      el('span', { className: 'run-time', text: formatTimeRange(run.depart, run.return) }),
      el(
        'div',
        { className: 'btn-row', style: { gap: '6px' } },
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: isOpen ? '返隊' : '查看',
          onClick: () => (isOpen ? openRunForm({ shiftId, run, isFinish: true }) : openRunView(run)),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: isOpen ? '記細節' : needsDetail(run) ? '補細節' : '編輯',
          onClick: () => openDetailForm(run),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-danger btn-sm',
          text: '刪除',
          onClick: async () => {
            const ok = await confirmDialog({
              title: '刪除救護趟次',
              message: '確定要刪除這趟救護紀錄？',
              confirmText: '確定刪除',
              danger: true,
            });
            if (!ok) return;
            await service.deleteRun(run.id);
            showToast('已刪除救護趟次', 'success');
          },
        })
      )
    ),
    isOpen ? null : runSummary(run),
    tags.length ? el('div', { className: 'tag-row' }, ...tags) : null,
    run.note ? el('div', { className: 'note-preview', text: run.note }) : null
  );
}

export async function renderRecordsView(container, dock) {
  const [shifts, overlapIds] = await Promise.all([service.listShifts(), service.overlappingShiftIds()]);
  const rerender = () => renderRecordsView(container, dock);
  const allRuns = state.filterMode === 'runs' ? await service.listRuns() : [];
  // 背景同步會重畫畫面；記住搜尋框的焦點與游標
  const oldSearch = document.getElementById('run-search');
  const caret = oldSearch && document.activeElement === oldSearch ? oldSearch.selectionStart : null;

  clear(container);
  clear(dock);

  // 模式切換
  const modeBar = el(
    'div',
    { className: 'segmented' },
    el('button', {
      type: 'button',
      className: `segmented-btn ${state.filterMode === 'month' ? 'is-active' : ''}`,
      text: '按月份',
      onClick: () => {
        state.filterMode = 'month';
        rerender();
      },
    }),
    el('button', {
      type: 'button',
      className: `segmented-btn ${state.filterMode === 'all' ? 'is-active' : ''}`,
      text: `全部（${shifts.length}）`,
      onClick: () => {
        state.filterMode = 'all';
        state.visibleLimit = 20;
        rerender();
      },
    }),
    el('button', {
      type: 'button',
      className: `segmented-btn ${state.filterMode === 'runs' ? 'is-active' : ''}`,
      text: '找案件',
      onClick: () => {
        state.filterMode = 'runs';
        state.visibleLimit = 20;
        rerender();
      },
    })
  );
  container.appendChild(modeBar);

  if (state.filterMode === 'runs') {
    dock.hidden = true;
    container.classList.remove('has-dock');
    renderRunSearch(container, allRuns);
    if (caret != null) {
      const input = document.getElementById('run-search');
      input.focus({ preventScroll: true });
      input.setSelectionRange(caret, caret);
    }
    return;
  }

  if (state.filterMode === 'month') {
    container.appendChild(
      el(
        'div',
        { className: 'period-nav' },
        el('button', {
          type: 'button',
          className: 'btn-icon',
          'aria-label': '上個月',
          text: '‹',
          onClick: () => {
            stepMonth(-1);
            rerender();
          },
        }),
        el('span', { className: 'period-label', text: `${state.year} 年 ${state.month} 月` }),
        el('button', {
          type: 'button',
          className: 'btn-icon',
          'aria-label': '下個月',
          text: '›',
          onClick: () => {
            stepMonth(1);
            rerender();
          },
        })
      )
    );
  }

  // 重疊出勤全域提醒
  if (overlapIds.size > 0) {
    container.appendChild(
      el('div', {
        className: 'card card-warn',
        role: 'alert',
        text: `偵測到 ${overlapIds.size} 筆出勤紀錄有時間重疊，請檢查下方標示「時間重疊」的項目。`,
      })
    );
  }

  const filtered =
    state.filterMode === 'month'
      ? shifts.filter((s) => calc.inPeriod(s.start, { year: state.year, month: state.month }))
      : shifts;

  const visible = state.filterMode === 'all' ? filtered.slice(0, state.visibleLimit) : filtered;
  const runsPerShift = await Promise.all(visible.map((s) => service.getRunsForShift(s.id)));

  if (visible.length === 0) {
    container.appendChild(
      el(
        'div',
        { className: 'card empty-state' },
        el('div', { className: 'empty-state-title', text: '此期間沒有出勤紀錄' }),
        el('div', { text: '可點擊下方「補登出勤」手動新增歷史紀錄。' })
      )
    );
  } else {
    const listEl = el('div', { className: 'list-stack' });
    visible.forEach((shift, idx) => {
      const runs = runsPerShift[idx];
      const hasOverlap = overlapIds.has(shift.id);
      const isOpen = !shift.end;
      const overdue = calc.isOverdue(shift);
      const expanded = state.expandedIds.has(shift.id);
      const durText = isOpen
        ? `出勤中 ${calc.formatDuration(calc.elapsedMs(shift))}`
        : calc.formatDuration(calc.shiftDurationMs(shift));

      const badges = [el('span', { className: 'badge badge-neutral', text: `${runs.length} 趟` })];
      if (isOpen) badges.push(el('span', { className: 'badge badge-primary', text: '出勤中' }));
      if (overdue) badges.push(el('span', { className: 'badge badge-danger', text: '超過 12 小時' }));
      if (hasOverlap) badges.push(el('span', { className: 'badge badge-warn', text: '時間重疊' }));

      const cardHead = el(
        'div',
        { className: 'shift-card-head' },
        el(
          'div',
          { className: 'shift-card-title-row' },
          el(
            'div',
            null,
            el('div', { className: 'shift-date', text: formatDateWithWeekday(shift.start) }),
            el('div', { className: 'meta-line tabular', text: formatTimeRange(shift.start, shift.end) })
          ),
          el('div', { className: 'shift-duration', text: durText })
        ),
        el('div', { className: 'tag-row' }, ...badges),
        shift.note ? el('div', { className: 'note-preview', text: shift.note }) : null,
        el(
          'div',
          { className: 'shift-card-actions' },
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: expanded ? `收合趟次（${runs.length}）` : `查看趟次（${runs.length}）`,
            onClick: () => {
              if (expanded) state.expandedIds.delete(shift.id);
              else state.expandedIds.add(shift.id);
              rerender();
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: '+ 趟次',
            onClick: () => {
              state.expandedIds.add(shift.id);
              openRunForm({ shiftId: shift.id, isNew: true });
            },
          }),
          overdue
            ? el('button', {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                text: '修正下班',
                onClick: () => openFixEndTimeModal(shift),
              })
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: '編輯',
            onClick: () => openShiftForm({ shift }),
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: '刪除',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '刪除出勤紀錄',
                message: `確定要刪除 ${formatDateWithWeekday(shift.start)} 的出勤紀錄？\n此出勤底下的 ${runs.length} 趟救護紀錄也會一併刪除。`,
                confirmText: '確定刪除',
                danger: true,
              });
              if (!ok) return;
              await service.deleteShift(shift.id);
              showToast('已刪除出勤與底下趟次', 'success');
            },
          })
        )
      );

      const card = el('article', { className: `shift-card ${hasOverlap ? 'has-overlap' : ''}` }, cardHead);

      if (expanded) {
        const panel = el('div', { className: 'shift-runs-panel' });
        if (runs.length === 0) {
          panel.appendChild(el('div', { className: 'text-muted', text: '這次出勤沒有救護趟次。' }));
        } else {
          for (const run of runs) panel.appendChild(renderRunRow(shift.id, run));
        }
        card.appendChild(panel);
      }

      listEl.appendChild(card);
    });

    container.appendChild(listEl);

    if (state.filterMode === 'all' && filtered.length > visible.length) {
      container.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-block',
          text: `載入更多（還有 ${filtered.length - visible.length} 筆）`,
          onClick: () => {
            state.visibleLimit += 20;
            rerender();
          },
        })
      );
    }
  }

  // 底部單手補登按鈕
  dock.hidden = false;
  container.classList.add('has-dock');
  dock.appendChild(
    el('button', {
      type: 'button',
      className: 'btn btn-primary btn-lg btn-block',
      text: '+ 補登出勤',
      onClick: () => openShiftForm({ isNew: true }),
    })
  );
}
