// 統計分頁：月／年／全部切換、KPI、12 個月長條圖（SVG）、類別／結果／處置分布、里程碑

import * as service from '../service.js';
import * as calc from '../calc.js';
import { CATEGORIES, OUTCOMES, INTERVENTIONS } from '../model.js';
import { el, clear, svgEl } from './dom.js';

const nowInit = new Date();
const state = {
  mode: 'month', // 'month' | 'year' | 'all'
  year: nowInit.getFullYear(),
  month: nowInit.getMonth() + 1,
  chartMetric: 'runs', // 'runs' | 'hours'
};

function stepPeriod(delta) {
  if (state.mode === 'year') {
    state.year += delta;
    return;
  }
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

function renderDistributionCard(title, counts, orderedKeys, fillVariant = '') {
  const keys = [...orderedKeys];
  for (const k of Object.keys(counts || {})) {
    if (!keys.includes(k)) keys.push(k);
  }
  const values = keys.map((k) => counts?.[k] || 0);
  const total = values.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...values);

  const list = el('div', { className: 'hbar-list' });
  for (const key of keys) {
    const val = counts?.[key] || 0;
    const pct = total > 0 ? Math.round((val / total) * 100) : 0;
    const widthPct = val > 0 ? Math.max(4, Math.round((val / max) * 100)) : 0;
    const fillClass =
      fillVariant === 'outcome'
        ? key === '送醫'
          ? 'hbar-fill is-success'
          : key === '取消空跑'
            ? 'hbar-fill is-warn'
            : 'hbar-fill'
        : fillVariant === 'primary'
          ? 'hbar-fill is-primary'
          : 'hbar-fill';

    list.appendChild(
      el(
        'div',
        { className: 'hbar-row' },
        el(
          'div',
          { className: 'hbar-head' },
          el('span', { text: key }),
          el('span', { className: 'hbar-count', text: total > 0 ? `${val} 次（${pct}%）` : `${val} 次` })
        ),
        el(
          'div',
          { className: 'hbar-track' },
          el('div', { className: fillClass, style: { width: `${widthPct}%` } })
        )
      )
    );
  }

  return el(
    'section',
    { className: 'card' },
    el('div', { className: 'section-header' }, el('h2', { className: 'section-title', text: title })),
    list
  );
}

function renderMonthlyBarChart(series, metric, activeMonth, onSelectMonth) {
  const W = 360;
  const H = 178;
  const padTop = 26;
  const padBottom = 28;
  const padX = 10;
  const plotH = H - padTop - padBottom;
  const slotW = (W - padX * 2) / 12;
  const barW = Math.max(14, slotW - 8);

  const values = series.map((item) => (metric === 'hours' ? item.hours : item.runs));
  const maxVal = Math.max(1, ...values);

  const svg = svgEl('svg', {
    class: 'bar-chart-svg',
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': `12 個月${metric === 'hours' ? '時數' : '趟數'}長條圖`,
  });

  // 基準線與中線
  svg.appendChild(
    svgEl('line', {
      x1: padX,
      y1: padTop + plotH,
      x2: W - padX,
      y2: padTop + plotH,
      stroke: 'var(--border)',
      'stroke-width': '1',
    })
  );
  svg.appendChild(
    svgEl('line', {
      x1: padX,
      y1: padTop + plotH / 2,
      x2: W - padX,
      y2: padTop + plotH / 2,
      stroke: 'var(--border-subtle)',
      'stroke-dasharray': '3 3',
      'stroke-width': '1',
    })
  );

  series.forEach((item, idx) => {
    const val = metric === 'hours' ? item.hours : item.runs;
    const h = val > 0 ? Math.max(4, Math.round((val / maxVal) * plotH)) : 2;
    const x = padX + idx * slotW + (slotW - barW) / 2;
    const y = padTop + plotH - h;
    const isHighlight = activeMonth === item.month;

    const g = svgEl('g', { style: 'cursor:pointer' });
    g.addEventListener('click', () => onSelectMonth(item.month));

    g.appendChild(
      svgEl('rect', {
        x: x.toFixed(1),
        y: y.toFixed(1),
        width: barW.toFixed(1),
        height: h.toFixed(1),
        rx: '4',
        fill: val === 0 ? 'var(--surface-3)' : isHighlight ? 'var(--primary)' : 'var(--accent)',
      })
    );

    if (val > 0) {
      g.appendChild(
        svgEl('text', {
          x: (x + barW / 2).toFixed(1),
          y: (y - 6).toFixed(1),
          'text-anchor': 'middle',
          'font-size': '9.5',
          'font-weight': '700',
          fill: isHighlight ? 'var(--primary)' : 'var(--text-2)',
          text: String(val),
        })
      );
    }

    g.appendChild(
      svgEl('text', {
        x: (x + barW / 2).toFixed(1),
        y: (H - 8).toFixed(1),
        'text-anchor': 'middle',
        'font-size': '10.5',
        'font-weight': isHighlight ? '800' : '600',
        fill: isHighlight ? 'var(--primary)' : 'var(--text-3)',
        text: `${item.month}`,
      })
    );

    svg.appendChild(g);
  });

  return svg;
}

function renderMilestoneBlock(label, unit, info, list) {
  const pct = info.next ? Math.min(100, Math.round((info.total / info.next) * 100)) : 100;
  const remain = info.next ? Math.max(0, Math.round((info.next - info.total) * 10) / 10) : 0;

  return el(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
    el(
      'div',
      { className: 'hbar-head' },
      el('span', { text: `${label}：${info.total} ${unit}` }),
      el('span', {
        className: 'hbar-count',
        text: info.next ? `距 ${info.next} ${unit} 還差 ${remain} ${unit}` : '已達成全部里程碑！',
      })
    ),
    el(
      'div',
      { className: 'progress-track' },
      el('div', {
        className: `progress-fill ${info.next ? '' : 'is-complete'}`,
        style: { width: `${pct}%` },
      })
    ),
    el(
      'div',
      { className: 'milestone-chips' },
      ...list.map((m) => {
        const reached = info.reached.includes(m);
        const isNext = info.next === m;
        const cls = reached ? 'milestone-chip is-reached' : isNext ? 'milestone-chip is-next' : 'milestone-chip';
        return el('span', { className: cls, text: `${reached ? '✓ ' : ''}${m}${unit}` });
      })
    )
  );
}

export async function renderStatsView(container, dock) {
  dock.hidden = true;
  clear(dock);
  container.classList.remove('has-dock');

  const period =
    state.mode === 'month'
      ? { year: state.year, month: state.month }
      : state.mode === 'year'
        ? { year: state.year }
        : null;

  const [stats, monthly, yearly, ms] = await Promise.all([
    service.getStats(period),
    service.getMonthlySeries(state.year),
    service.getYearlySeries(),
    service.getMilestones(),
  ]);

  const rerender = () => renderStatsView(container, dock);
  clear(container);

  // 月／年／全部切換
  container.appendChild(
    el(
      'div',
      { className: 'segmented' },
      el('button', {
        type: 'button',
        className: `segmented-btn ${state.mode === 'month' ? 'is-active' : ''}`,
        text: '月統計',
        onClick: () => {
          state.mode = 'month';
          rerender();
        },
      }),
      el('button', {
        type: 'button',
        className: `segmented-btn ${state.mode === 'year' ? 'is-active' : ''}`,
        text: '年統計',
        onClick: () => {
          state.mode = 'year';
          rerender();
        },
      }),
      el('button', {
        type: 'button',
        className: `segmented-btn ${state.mode === 'all' ? 'is-active' : ''}`,
        text: '歷年累計',
        onClick: () => {
          state.mode = 'all';
          rerender();
        },
      })
    )
  );

  if (state.mode !== 'all') {
    container.appendChild(
      el(
        'div',
        { className: 'period-nav' },
        el('button', {
          type: 'button',
          className: 'btn-icon',
          'aria-label': '上一段期間',
          text: '‹',
          onClick: () => {
            stepPeriod(-1);
            rerender();
          },
        }),
        el('span', {
          className: 'period-label',
          text: state.mode === 'month' ? `${state.year} 年 ${state.month} 月` : `${state.year} 年`,
        }),
        el('button', {
          type: 'button',
          className: 'btn-icon',
          'aria-label': '下一段期間',
          text: '›',
          onClick: () => {
            stepPeriod(1);
            rerender();
          },
        })
      )
    );
  }

  // 4 個核心 KPI
  container.appendChild(
    el(
      'section',
      { className: 'kpi-grid' },
      el(
        'div',
        { className: 'kpi-card' },
        el('span', { className: 'kpi-label', text: '總值勤時數' }),
        el('span', { className: 'kpi-value', text: `${stats.hours} h` }),
        el('span', { className: 'kpi-sub', text: `${stats.shiftCount} 次已收班出勤` })
      ),
      el(
        'div',
        { className: 'kpi-card' },
        el('span', { className: 'kpi-label', text: '救護總趟數' }),
        el('span', { className: 'kpi-value', text: `${stats.runCount} 趟` }),
        el('span', { className: 'kpi-sub', text: '含取消空跑' })
      ),
      el(
        'div',
        { className: 'kpi-card' },
        el('span', { className: 'kpi-label', text: '平均每次出勤' }),
        el('span', { className: 'kpi-value', text: `${stats.avgRunsPerShift} 趟` }),
        el('span', { className: 'kpi-sub', text: '趟數 ÷ 已收班次數' })
      ),
      el(
        'div',
        { className: 'kpi-card' },
        el('span', { className: 'kpi-label', text: '送醫率' }),
        el('span', { className: 'kpi-value', text: `${stats.transportRate}%` }),
        el('span', { className: 'kpi-sub', text: `送醫 ${stats.byOutcome['送醫'] || 0} 趟` })
      )
    )
  );

  // 12 個月長條圖
  const chartSection = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'section-header' },
      el('h2', { className: 'section-title', text: `${state.year} 年各月分布` }),
      el(
        'div',
        { className: 'btn-row', style: { gap: '6px' } },
        el('button', {
          type: 'button',
          className: `btn btn-sm ${state.chartMetric === 'runs' ? 'btn-accent' : 'btn-secondary'}`,
          text: '趟數',
          onClick: () => {
            state.chartMetric = 'runs';
            rerender();
          },
        }),
        el('button', {
          type: 'button',
          className: `btn btn-sm ${state.chartMetric === 'hours' ? 'btn-accent' : 'btn-secondary'}`,
          text: '時數',
          onClick: () => {
            state.chartMetric = 'hours';
            rerender();
          },
        })
      )
    ),
    el(
      'div',
      { className: 'chart-wrap' },
      renderMonthlyBarChart(
        monthly,
        state.chartMetric,
        state.mode === 'month' ? state.month : null,
        (clickedMonth) => {
          state.mode = 'month';
          state.month = clickedMonth;
          rerender();
        }
      )
    ),
    el('div', {
      className: 'text-muted',
      style: { marginTop: '6px', textAlign: 'center', fontSize: '0.78rem' },
      text: '點選月份長條可切換該月明細（橫軸為 1–12 月）',
    })
  );
  container.appendChild(chartSection);

  // 若為歷年累計且有跨年資料，列出各年度摘要
  if (state.mode === 'all' && yearly.length > 0) {
    const yearList = el(
      'div',
      { className: 'list-stack' },
      ...yearly.map((y) =>
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: '8px',
              background: 'var(--surface-2)',
            },
          },
          el('strong', { className: 'tabular', text: `${y.year} 年` }),
          el('span', {
            className: 'tabular text-muted',
            text: `${y.hours} 小時 · ${y.runs} 趟 · ${y.shifts} 班`,
          })
        )
      )
    );
    container.appendChild(
      el(
        'section',
        { className: 'card' },
        el('div', { className: 'section-header' }, el('h2', { className: 'section-title', text: '各年度一覽' })),
        yearList
      )
    );
  }

  // 類別、結果、處置分布
  container.appendChild(renderDistributionCard('案件類別分布', stats.byCategory, CATEGORIES, 'primary'));
  container.appendChild(renderDistributionCard('救護結果分布', stats.byOutcome, OUTCOMES, 'outcome'));
  container.appendChild(renderDistributionCard('處置執行統計', stats.byIntervention, INTERVENTIONS.filter((k, i) => i < 5 || stats.byIntervention[k])));

  // 里程碑進度
  container.appendChild(
    el(
      'section',
      { className: 'card' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: '累計里程碑' }),
        el('span', { className: 'section-sub', text: '全部歷史累計' })
      ),
      el(
        'div',
        { className: 'form-stack' },
        renderMilestoneBlock('累計救護趟數', '趟', ms.runs, calc.RUN_MILESTONES),
        el('div', { className: 'divider' }),
        renderMilestoneBlock('累計值勤時數', '小時', ms.hours, calc.HOUR_MILESTONES)
      )
    )
  );
}
