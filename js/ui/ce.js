// 繼續教育分頁：目前證照週期進度、課程管理、換證封存與歷史週期

import * as service from '../service.js';
import * as calc from '../calc.js';
import { CE_LEVELS, todayDate } from '../model.js';
import {
  el,
  clear,
  formatYmdSlash,
  openModal,
  closeModal,
  confirmDialog,
  showToast,
} from './dom.js';

// 台灣 EMT 常見換證時數建議（僅作新建週期快捷預設，使用者可自由修改）
const DEFAULT_HOURS_BY_LEVEL = {
  'EMT-1': 24,
  'EMT-2': 72,
  'EMT-P': 96,
};

const QUICK_COURSE_CATEGORIES = ['一般課程', '創傷', '內科', 'OHCA', '法規與倫理'];
const QUICK_COURSE_HOURS = [1, 2, 4, 6, 8];

const state = {
  expandedArchivedIds: new Set(),
};

function addYearsYmd(ymd, years = 3) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y + years, m - 1, d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function isCourseInCycleRange(course, cycle) {
  if (!cycle || !course.date) return false;
  if (cycle.startDate && course.date < cycle.startDate) return false;
  if (cycle.expiryDate && course.date > cycle.expiryDate) return false;
  return true;
}

/** 建立或編輯繼續教育週期彈窗 */
function openCycleForm({ cycle = null, isNew = false, preset = null } = {}) {
  const creating = isNew || !cycle;
  const initialStart = preset?.startDate || todayDate();
  const initialLevel = preset?.level || 'EMT-2';
  const editing = cycle
    ? { ...cycle }
    : service.draftCeCycle({
        level: initialLevel,
        startDate: initialStart,
        expiryDate: preset?.expiryDate ?? addYearsYmd(initialStart, 3),
        requiredHours: preset?.requiredHours ?? DEFAULT_HOURS_BY_LEVEL[initialLevel] ?? 24,
      });

  let selectedLevel = CE_LEVELS.includes(editing.level) ? editing.level : 'EMT-2';
  let userEditedHours = !creating;

  const errBox = el('div', { className: 'form-error', hidden: true });

  const startInput = el('input', {
    type: 'date',
    className: 'input',
    value: editing.startDate || '',
  });

  const expiryInput = el('input', {
    type: 'date',
    className: 'input',
    value: editing.expiryDate || '',
  });

  const hoursInput = el('input', {
    type: 'number',
    className: 'input',
    min: '0',
    step: '0.5',
    inputmode: 'decimal',
    placeholder: '例：24、72、96',
    value: editing.requiredHours != null ? String(editing.requiredHours) : '',
  });
  hoursInput.addEventListener('input', () => {
    userEditedHours = true;
  });

  const levelGrid = el('div', { className: 'choice-grid' });
  const renderLevels = () => {
    clear(levelGrid);
    for (const lv of CE_LEVELS) {
      const active = selectedLevel === lv;
      levelGrid.appendChild(
        el('button', {
          type: 'button',
          className: `choice-btn ${active ? 'is-selected-accent' : ''}`,
          'aria-pressed': String(active),
          text: lv,
          onClick: () => {
            selectedLevel = lv;
            if (creating && !userEditedHours && DEFAULT_HOURS_BY_LEVEL[lv]) {
              hoursInput.value = String(DEFAULT_HOURS_BY_LEVEL[lv]);
            }
            renderLevels();
          },
        })
      );
    }
  };
  renderLevels();

  const archivedCheckbox = el('input', {
    type: 'checkbox',
    checked: Boolean(editing.archived),
  });

  const body = el(
    'div',
    { className: 'form-stack' },
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '證照等級' }), levelGrid),
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '週期開始日' }), startInput),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '證照到期日' }),
      el(
        'div',
        { className: 'input-row' },
        expiryInput,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '+3 年',
          onClick: () => {
            const base = startInput.value || todayDate();
            expiryInput.value = addYearsYmd(base, 3);
          },
        })
      )
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '規定應修時數（小時）' }),
      hoursInput,
      el('div', {
        className: 'text-muted',
        text: '參考：EMT-1 常見 24 小時、EMT-2 72 小時、EMT-P 96 小時（可依實際規範調整）',
      })
    ),
    !creating
      ? el(
          'label',
          { className: 'check-pill', style: { justifyContent: 'flex-start' } },
          archivedCheckbox,
          el('span', { text: '標記為已封存週期' })
        )
      : null,
    errBox,
    !creating
      ? el(
          'div',
          { style: { paddingTop: '6px' } },
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-block',
            text: '刪除此週期（含底下課程）',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '刪除繼續教育週期',
                message: `確定要刪除「${editing.level}（${formatYmdSlash(editing.startDate)} ～ ${formatYmdSlash(editing.expiryDate)}）」？\n此週期底下的所有課程紀錄也會一併刪除。`,
                confirmText: '確定刪除',
                danger: true,
              });
              if (!ok) {
                openCycleForm({ cycle: editing, isNew: false });
                return;
              }
              await service.deleteCeCycle(editing.id);
              showToast('已刪除週期與底下課程', 'success');
            },
          })
        )
      : null
  );

  const handleSave = async () => {
    errBox.hidden = true;
    const nextCycle = {
      ...editing,
      level: selectedLevel,
      startDate: startInput.value,
      expiryDate: expiryInput.value,
      requiredHours: Number(hoursInput.value) || 0,
      archived: creating ? false : archivedCheckbox.checked,
    };
    try {
      await service.saveCeCycle(nextCycle);
      closeModal();
      showToast(creating ? '已建立繼續教育週期' : '已更新繼續教育週期', 'success');
    } catch (err) {
      errBox.textContent = err.message || '儲存失敗';
      errBox.hidden = false;
    }
  };

  const footer = [
    el('button', { type: 'button', className: 'btn btn-secondary btn-flex-1', text: '取消', onClick: closeModal }),
    el('button', { type: 'button', className: 'btn btn-primary btn-flex-2', text: '儲存週期', onClick: handleSave }),
  ];

  openModal({
    title: creating ? '建立繼續教育週期' : '編輯繼續教育週期',
    body,
    footer,
  });
}

/** 新增或編輯課程彈窗 */
function openCourseForm({ cycleId, course = null, isNew = false } = {}) {
  const creating = isNew || !course;
  const editing = course ? { ...course } : service.draftCeCourse(cycleId);

  const errBox = el('div', { className: 'form-error', hidden: true });

  const dateInput = el('input', {
    type: 'date',
    className: 'input',
    value: editing.date || todayDate(),
  });

  const nameInput = el('input', {
    type: 'text',
    className: 'input',
    placeholder: '例：EMT-2 繼續教育複訓課程',
    value: editing.name || '',
  });

  const hoursInput = el('input', {
    type: 'number',
    className: 'input',
    min: '0.5',
    step: '0.5',
    inputmode: 'decimal',
    placeholder: '請輸入時數',
    value: editing.hours ? String(editing.hours) : '',
  });

  const hoursChips = el(
    'div',
    { className: 'chip-list' },
    ...QUICK_COURSE_HOURS.map((h) =>
      el('button', {
        type: 'button',
        className: 'chip-btn',
        text: `${h} 小時`,
        onClick: () => {
          hoursInput.value = String(h);
        },
      })
    )
  );

  const categoryInput = el('input', {
    type: 'text',
    className: 'input',
    placeholder: '選填：例如創傷、內科、法規',
    value: editing.category || '',
  });

  const categoryChips = el('div', { className: 'chip-list' });
  const renderCategoryChips = () => {
    clear(categoryChips);
    const cur = categoryInput.value.trim();
    for (const cat of QUICK_COURSE_CATEGORIES) {
      const active = cur === cat;
      categoryChips.appendChild(
        el('button', {
          type: 'button',
          className: `chip-btn ${active ? 'is-selected' : ''}`,
          text: cat,
          onClick: () => {
            categoryInput.value = active ? '' : cat;
            renderCategoryChips();
          },
        })
      );
    }
  };
  categoryInput.addEventListener('input', renderCategoryChips);
  renderCategoryChips();

  const organizerInput = el('input', {
    type: 'text',
    className: 'input',
    placeholder: '選填：例如消防局、醫護學會',
    value: editing.organizer || '',
  });

  const certNoInput = el('input', {
    type: 'text',
    className: 'input',
    placeholder: '選填：結業證明字號',
    value: editing.certNo || '',
  });

  const body = el(
    'div',
    { className: 'form-stack' },
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '上課日期' }), dateInput),
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '課程名稱（必填）' }), nameInput),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '時數（必填）' }),
      hoursInput,
      hoursChips
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '課程類別（選填）' }),
      categoryInput,
      categoryChips
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '主辦單位（選填）' }), organizerInput),
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '證明字號（選填）' }), certNoInput),
    errBox,
    !creating
      ? el(
          'div',
          { style: { paddingTop: '6px' } },
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-block',
            text: '刪除此筆課程',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '刪除繼續教育課程',
                message: `確定要刪除課程「${editing.name}」？`,
                confirmText: '確定刪除',
                danger: true,
              });
              if (!ok) {
                openCourseForm({ cycleId, course: editing, isNew: false });
                return;
              }
              await service.deleteCeCourse(editing.id);
              showToast('已刪除課程紀錄', 'success');
            },
          })
        )
      : null
  );

  const handleSave = async () => {
    errBox.hidden = true;
    const nextCourse = {
      ...editing,
      cycleId,
      date: dateInput.value || todayDate(),
      name: nameInput.value.trim(),
      hours: Number(hoursInput.value),
      category: categoryInput.value.trim(),
      organizer: organizerInput.value.trim(),
      certNo: certNoInput.value.trim(),
    };
    try {
      await service.saveCeCourse(nextCourse);
      closeModal();
      showToast(creating ? '已新增繼續教育課程' : '已更新課程紀錄', 'success');
    } catch (err) {
      errBox.textContent = err.message || '儲存失敗';
      errBox.hidden = false;
    }
  };

  const footer = [
    el('button', { type: 'button', className: 'btn btn-secondary btn-flex-1', text: '取消', onClick: closeModal }),
    el('button', { type: 'button', className: 'btn btn-primary btn-flex-2', text: '儲存課程', onClick: handleSave }),
  ];

  openModal({
    title: creating ? '新增繼續教育課程' : '編輯繼續教育課程',
    body,
    footer,
  });
}

function renderCourseCard(cycle, course) {
  const inRange = isCourseInCycleRange(course, cycle);
  const tags = [el('span', { className: 'badge badge-neutral tabular', text: formatYmdSlash(course.date) })];
  if (course.category) tags.push(el('span', { className: 'badge badge-accent', text: course.category }));
  if (course.organizer) tags.push(el('span', { className: 'badge badge-neutral', text: course.organizer }));
  if (!inRange) tags.push(el('span', { className: 'badge badge-warn', text: '日期不在週期內（不計入）' }));

  return el(
    'article',
    { className: 'run-card' },
    el(
      'div',
      { className: 'run-card-top' },
      el('span', { className: 'run-time', text: course.name }),
      el('span', { className: 'badge badge-primary tabular', text: `${course.hours} 小時` })
    ),
    el('div', { className: 'tag-row' }, ...tags),
    course.certNo
      ? el('div', { className: 'text-muted tabular', text: `證明字號：${course.certNo}` })
      : null,
    el(
      'div',
      { className: 'btn-row', style: { gap: '8px' } },
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm btn-flex-1',
        text: '編輯',
        onClick: () => openCourseForm({ cycleId: cycle.id, course }),
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-danger btn-sm',
        text: '刪除',
        onClick: async () => {
          const ok = await confirmDialog({
            title: '刪除繼續教育課程',
            message: `確定要刪除「${course.name}」（${course.hours} 小時）？`,
            confirmText: '確定刪除',
            danger: true,
          });
          if (!ok) return;
          await service.deleteCeCourse(course.id);
          showToast('已刪除課程紀錄', 'success');
        },
      })
    )
  );
}

async function handleRenewCycle(activeCycle) {
  const ok = await confirmDialog({
    title: '換證並開啟新週期',
    message: `將封存目前的「${activeCycle.level}（${formatYmdSlash(activeCycle.startDate)} ～ ${formatYmdSlash(activeCycle.expiryDate)}）」週期，並建立新的繼續教育週期。\n舊週期與課程紀錄仍會保留在下方歷史清單。`,
    confirmText: '封存並開新週期',
  });
  if (!ok) return;
  await service.archiveCeCycle(activeCycle.id);
  showToast('已封存舊週期', 'success');
  const nextStart = todayDate();
  openCycleForm({
    isNew: true,
    preset: {
      level: activeCycle.level,
      startDate: nextStart,
      expiryDate: addYearsYmd(nextStart, 3),
      requiredHours: activeCycle.requiredHours || DEFAULT_HOURS_BY_LEVEL[activeCycle.level] || 24,
    },
  });
}

export async function renderCeView(container, dock) {
  const [progress, allCycles] = await Promise.all([service.getCeProgress(), service.listCeCycles()]);
  const rerender = () => renderCeView(container, dock);

  clear(container);
  clear(dock);

  const activeCycle = progress?.cycle ?? null;
  const otherCycles = allCycles.filter((c) => !activeCycle || c.id !== activeCycle.id);

  if (!activeCycle) {
    container.appendChild(
      el(
        'section',
        { className: 'card card-hero' },
        el('span', { className: 'badge badge-neutral', text: '尚未設定目前週期' }),
        el('h1', {
          style: { margin: '10px 0 6px', fontSize: '1.3rem', fontWeight: '800' },
          text: '追蹤 EMT 繼續教育時數',
        }),
        el('p', {
          className: 'text-muted',
          style: { margin: '0' },
          text: '建立您的證照等級與有效期間，紀錄每堂繼續教育課程，自動計算還差幾小時與剩餘天數。',
        })
      )
    );

    dock.hidden = false;
    container.classList.add('has-dock');
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-lg btn-block',
        text: '+ 建立繼續教育週期',
        onClick: () => openCycleForm({ isNew: true }),
      })
    );
  } else {
    const activeCourses = await service.listCeCourses(activeCycle.id);
    const isComplete = progress.required > 0 && progress.remaining === 0;
    const isUrgent =
      progress.expired || (progress.daysLeft != null && progress.daysLeft <= 90 && !isComplete);

    const statusBadge = isComplete
      ? el('span', { className: 'badge badge-success', text: '已達標' })
      : progress.expired
        ? el('span', { className: 'badge badge-danger', text: `已過期 ${Math.abs(progress.daysLeft)} 天` })
        : progress.daysLeft != null
          ? el('span', {
              className: `badge ${progress.daysLeft <= 90 ? 'badge-warn' : 'badge-accent'} tabular`,
              text: `剩 ${progress.daysLeft} 天`,
            })
          : el('span', { className: 'badge badge-neutral', text: '未設到期日' });

    const remainText =
      progress.required > 0
        ? progress.remaining > 0
          ? `還差 ${progress.remaining} 小時`
          : '已完成規定時數'
        : '未設定規定時數';

    const heroCard = el(
      'section',
      { className: `card ${isUrgent ? 'card-warn' : 'card-active'}` },
      el(
        'div',
        { className: 'section-header', style: { marginBottom: '6px' } },
        el(
          'div',
          { className: 'tag-row' },
          el('span', { className: 'badge badge-primary', text: activeCycle.level }),
          statusBadge
        ),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '編輯週期',
          onClick: () => openCycleForm({ cycle: activeCycle }),
        })
      ),
      el(
        'div',
        { className: 'elapsed-display', style: { fontSize: '1.75rem' } },
        `${progress.doneHours} / ${progress.required} 小時`
      ),
      el(
        'div',
        { className: 'progress-track', style: { margin: '8px 0' } },
        el('div', {
          className: `progress-fill ${isComplete ? 'is-complete' : ''}`,
          style: { width: `${progress.percent}%` },
        })
      ),
      el(
        'div',
        { className: 'hbar-head', style: { marginBottom: '8px' } },
        el('span', { text: remainText }),
        el('span', { className: 'hbar-count', text: `${progress.percent}%` })
      ),
      el(
        'div',
        { className: 'meta-line tabular' },
        el('span', {
          text: `效期：${formatYmdSlash(activeCycle.startDate)} ～ ${activeCycle.expiryDate ? formatYmdSlash(activeCycle.expiryDate) : '未設定'}`,
        }),
        el('span', { text: `有效課程 ${progress.courseCount} 堂` })
      ),
      el(
        'div',
        { className: 'btn-row', style: { marginTop: '12px' } },
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm btn-flex-1',
          text: '換證（封存並開新週期）',
          onClick: () => handleRenewCycle(activeCycle),
        })
      )
    );
    container.appendChild(heroCard);

    // 本週期課程列表
    const courseSection = el(
      'section',
      { className: 'list-stack' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: `本週期課程（${activeCourses.length}）` }),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '+ 新增課程',
          onClick: () => openCourseForm({ cycleId: activeCycle.id, isNew: true }),
        })
      )
    );

    if (activeCourses.length === 0) {
      courseSection.appendChild(
        el(
          'div',
          { className: 'card empty-state' },
          el('div', { className: 'empty-state-title', text: '尚無繼續教育課程' }),
          el('div', { text: '點擊下方「新增課程」記錄已完成的繼續教育時數。' })
        )
      );
    } else {
      for (const course of activeCourses) {
        courseSection.appendChild(renderCourseCard(activeCycle, course));
      }
    }
    container.appendChild(courseSection);

    dock.hidden = false;
    container.classList.add('has-dock');
    dock.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-lg btn-block',
        text: '+ 新增繼續教育課程',
        onClick: () => openCourseForm({ cycleId: activeCycle.id, isNew: true }),
      })
    );
  }

  // 歷史／已封存週期
  if (otherCycles.length > 0) {
    const otherCoursesList = await Promise.all(otherCycles.map((c) => service.listCeCourses(c.id)));
    const historySection = el(
      'section',
      { className: 'list-stack' },
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-title', text: `歷史／其他週期（${otherCycles.length}）` })
      )
    );

    otherCycles.forEach((cycle, idx) => {
      const courses = otherCoursesList[idx];
      const prog = calc.ceProgress(cycle, courses);
      const expanded = state.expandedArchivedIds.has(cycle.id);

      const head = el(
        'div',
        { className: 'shift-card-head' },
        el(
          'div',
          { className: 'shift-card-title-row' },
          el(
            'div',
            null,
            el('div', {
              className: 'shift-date',
              text: `${cycle.level} · ${formatYmdSlash(cycle.startDate)} ～ ${cycle.expiryDate ? formatYmdSlash(cycle.expiryDate) : '未設定'}`,
            }),
            el('div', {
              className: 'meta-line tabular',
              text: `已完成 ${prog.doneHours} / ${prog.required} 小時（${prog.percent}%）· ${courses.length} 堂課`,
            })
          ),
          el('span', {
            className: `badge ${cycle.archived ? 'badge-neutral' : 'badge-warn'}`,
            text: cycle.archived ? '已封存' : '舊週期',
          })
        ),
        el(
          'div',
          { className: 'shift-card-actions' },
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: expanded ? `收合課程（${courses.length}）` : `查看課程（${courses.length}）`,
            onClick: () => {
              if (expanded) state.expandedArchivedIds.delete(cycle.id);
              else state.expandedArchivedIds.add(cycle.id);
              rerender();
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: '編輯',
            onClick: () => openCycleForm({ cycle }),
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: '刪除',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '刪除繼續教育週期',
                message: `確定要刪除「${cycle.level}（${formatYmdSlash(cycle.startDate)} ～ ${formatYmdSlash(cycle.expiryDate)}）」？\n此週期底下的 ${courses.length} 堂課程也會一併刪除。`,
                confirmText: '確定刪除',
                danger: true,
              });
              if (!ok) return;
              await service.deleteCeCycle(cycle.id);
              showToast('已刪除週期與底下課程', 'success');
            },
          })
        )
      );

      const card = el('article', { className: 'shift-card' }, head);
      if (expanded) {
        const panel = el('div', { className: 'shift-runs-panel' });
        if (courses.length === 0) {
          panel.appendChild(el('div', { className: 'text-muted', text: '此週期沒有課程紀錄。' }));
        } else {
          for (const course of courses) {
            panel.appendChild(renderCourseCard(cycle, course));
          }
        }
        card.appendChild(panel);
      }

      historySection.appendChild(card);
    });

    container.appendChild(historySection);
  }
}
