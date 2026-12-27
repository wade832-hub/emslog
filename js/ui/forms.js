// 出勤、收班（含 OpenRunsError 與修正下班時間）與救護趟次表單

import * as service from '../service.js';
import * as calc from '../calc.js';
import {
  CATEGORIES,
  OUTCOMES,
  INTERVENTIONS,
  toLocalISO,
  toInputValue,
  fromInputValue,
  formatDateTime,
} from '../model.js';
import { el, clear, openModal, closeModal, confirmDialog, showToast } from './dom.js';

function isOpenRunsError(err) {
  return err instanceof service.OpenRunsError || err?.name === 'OpenRunsError';
}

function isValidationError(err) {
  return err instanceof service.ValidationError || err?.name === 'ValidationError';
}

/**
 * 嘗試收班。若遇到 OpenRunsError，彈窗列出未返隊趟次，讓使用者先處理或強制收班。
 * 回傳 true 表示成功收班，false 表示中止或轉去處理未返隊趟次。
 */
export async function tryEndShift(shift, endIso = toLocalISO()) {
  try {
    await service.endShift(shift.id, endIso);
    showToast('已結束出勤', 'success');
    return true;
  } catch (err) {
    if (isOpenRunsError(err)) {
      openUnfinishedRunsDialog(shift, endIso, err.runs || []);
      return false;
    }
    if (isValidationError(err)) {
      showToast(err.message, 'error', 3500);
      return false;
    }
    showToast(err.message || '收班失敗', 'error', 3500);
    return false;
  }
}

/** 列出未返隊趟次，讓使用者選擇先處理返隊或強制收班 */
function openUnfinishedRunsDialog(shift, endIso, openRuns) {
  const listEl = el(
    'div',
    { className: 'list-stack' },
    ...openRuns.map((run) => {
      const infoParts = [`出發：${formatDateTime(run.depart)}`];
      if (run.category) infoParts.push(run.category);
      if (run.hospital) infoParts.push(run.hospital);
      return el(
        'div',
        { className: 'run-card is-open' },
        el(
          'div',
          { className: 'run-card-top' },
          el('span', { className: 'run-time', text: infoParts.join(' · ') }),
          el('span', { className: 'badge badge-primary', text: '未返隊' })
        ),
        run.note ? el('div', { className: 'text-muted', text: run.note }) : null,
        el('button', {
          type: 'button',
          className: 'btn btn-accent btn-sm btn-block',
          text: '先處理這趟（填寫返隊）',
          onClick: () => {
            closeModal();
            openRunForm({ shiftId: shift.id, run, isFinish: true });
          },
        })
      );
    })
  );

  const body = el(
    'div',
    { className: 'form-stack' },
    el('div', {
      className: 'card card-warn',
      text: `目前還有 ${openRuns.length} 趟救護尚未填寫返隊時間。建議先填寫返隊，或確認要直接強制收班。`,
    }),
    listEl
  );

  const footer = [
    el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-flex-1',
      text: '取消',
      onClick: closeModal,
    }),
    el('button', {
      type: 'button',
      className: 'btn btn-danger-solid btn-flex-1',
      text: '強制收班',
      onClick: async () => {
        try {
          await service.endShift(shift.id, endIso, { force: true });
          closeModal();
          showToast('已強制收班（略過未返隊趟次）', 'success');
        } catch (err) {
          showToast(err.message || '強制收班失敗', 'error', 3500);
        }
      },
    }),
  ];

  openModal({
    title: '尚有趟次未返隊',
    body,
    footer,
  });
}

/** 修正下班時間彈窗（超過 12 小時忘記收班，或手動指定收班時間用） */
export function openFixEndTimeModal(shift) {
  const errBox = el('div', { className: 'form-error', hidden: true });
  const endInput = el('input', {
    type: 'datetime-local',
    className: 'input',
    value: toInputValue(toLocalISO()),
  });

  const setOffsetHours = (hours) => {
    const startMs = Date.parse(shift.start);
    if (!Number.isFinite(startMs)) return;
    endInput.value = toInputValue(toLocalISO(new Date(startMs + hours * calc.HOUR_MS)));
  };

  const quickChips = el(
    'div',
    { className: 'chip-list' },
    el('button', { type: 'button', className: 'chip-btn', text: '開始後 4 小時', onClick: () => setOffsetHours(4) }),
    el('button', { type: 'button', className: 'chip-btn', text: '開始後 8 小時', onClick: () => setOffsetHours(8) }),
    el('button', { type: 'button', className: 'chip-btn', text: '開始後 12 小時', onClick: () => setOffsetHours(12) }),
    el('button', {
      type: 'button',
      className: 'chip-btn',
      text: '設為現在',
      onClick: () => {
        endInput.value = toInputValue(toLocalISO());
      },
    })
  );

  const body = el(
    'div',
    { className: 'form-stack' },
    el(
      'div',
      { className: 'card card-warn' },
      el('div', { style: { fontWeight: '700' }, text: `開始時間：${formatDateTime(shift.start)}` }),
      el('div', {
        style: { marginTop: '4px', fontSize: '0.88rem' },
        text: `目前已經過 ${calc.formatDuration(calc.elapsedMs(shift))}，請填入實際下班時間以完成收班。`,
      })
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '實際下班時間' }), endInput),
    el('div', { className: 'field' }, el('span', { className: 'field-label', text: '快速設定' }), quickChips),
    errBox
  );

  const submit = async () => {
    errBox.hidden = true;
    const endIso = fromInputValue(endInput.value);
    if (!endIso) {
      errBox.textContent = '請選擇下班時間';
      errBox.hidden = false;
      return;
    }
    try {
      await service.endShift(shift.id, endIso);
      closeModal();
      showToast('已修正下班時間並收班', 'success');
    } catch (err) {
      if (isOpenRunsError(err)) {
        openUnfinishedRunsDialog(shift, endIso, err.runs || []);
        return;
      }
      errBox.textContent = err.message || '無法收班';
      errBox.hidden = false;
    }
  };

  const footer = [
    el('button', { type: 'button', className: 'btn btn-secondary btn-flex-1', text: '取消', onClick: closeModal }),
    el('button', { type: 'button', className: 'btn btn-primary btn-flex-2', text: '儲存並收班', onClick: submit }),
  ];

  openModal({
    title: '修正下班時間',
    body,
    footer,
  });
}

/** 補登或編輯出勤表單 */
export function openShiftForm({ shift = null, isNew = false } = {}) {
  const editing = shift ? { ...shift } : service.draftShift();
  const creating = isNew || !shift;

  const errBox = el('div', { className: 'form-error', hidden: true });

  const startInput = el('input', {
    type: 'datetime-local',
    className: 'input',
    value: toInputValue(editing.start),
  });

  const endInput = el('input', {
    type: 'datetime-local',
    className: 'input',
    value: toInputValue(editing.end),
  });

  const noteInput = el('textarea', {
    className: 'textarea',
    placeholder: '選填：例如值勤分隊、協勤備註…',
    value: editing.note || '',
  });

  const body = el(
    'div',
    { className: 'form-stack' },
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '開始時間' }),
      el(
        'div',
        { className: 'input-row' },
        startInput,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '現在',
          onClick: () => {
            startInput.value = toInputValue(toLocalISO());
          },
        })
      )
    ),
    el(
      'div',
      { className: 'field' },
      el(
        'label',
        { className: 'field-label' },
        el('span', { text: '結束時間（留空代表出勤中）' })
      ),
      el(
        'div',
        { className: 'input-row' },
        endInput,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '現在',
          onClick: () => {
            endInput.value = toInputValue(toLocalISO());
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: '清除',
          onClick: () => {
            endInput.value = '';
          },
        })
      )
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label', text: '備註' }), noteInput),
    errBox,
    !creating
      ? el(
          'div',
          { style: { paddingTop: '6px' } },
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-block',
            text: '刪除此筆出勤（含底下趟次）',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '刪除出勤紀錄',
                message: '確定要刪除此筆出勤紀錄？此出勤底下的救護趟次也會一併刪除。',
                confirmText: '確定刪除',
                danger: true,
              });
              if (!ok) {
                openShiftForm({ shift: editing, isNew: false });
                return;
              }
              await service.deleteShift(editing.id);
              showToast('已刪除出勤與底下趟次', 'success');
            },
          })
        )
      : null
  );

  const handleSave = async () => {
    errBox.hidden = true;
    const nextShift = {
      ...editing,
      start: fromInputValue(startInput.value),
      end: fromInputValue(endInput.value),
      note: noteInput.value.trim(),
    };
    try {
      await service.saveShift(nextShift);
      closeModal();
      showToast(creating ? '已新增出勤紀錄' : '已更新出勤紀錄', 'success');
    } catch (err) {
      errBox.textContent = err.message || '儲存失敗';
      errBox.hidden = false;
    }
  };

  const footer = [
    el('button', { type: 'button', className: 'btn btn-secondary btn-flex-1', text: '取消', onClick: closeModal }),
    el('button', { type: 'button', className: 'btn btn-primary btn-flex-2', text: '儲存出勤', onClick: handleSave }),
  ];

  openModal({
    title: creating ? '補登出勤' : '編輯出勤',
    body,
    footer,
  });
}

/** 新增、返隊或編輯救護趟次表單 */
export async function openRunForm({ shiftId, run = null, isNew = false, isFinish = false, onSaved = null } = {}) {
  const hospitals = await service.knownHospitals();
  const creating = isNew || !run;
  const editing = run ? { ...run, interventions: [...(run.interventions || [])] } : service.draftRun(shiftId);

  let selectedCategory = editing.category || '';
  let selectedOutcome = editing.outcome || '';
  const selectedInterventions = new Set(editing.interventions || []);

  const errBox = el('div', { className: 'form-error', hidden: true });

  const departInput = el('input', {
    type: 'datetime-local',
    className: 'input',
    value: toInputValue(editing.depart),
  });

  const initialReturnIso = isFinish && !editing.return ? toLocalISO() : editing.return;
  const returnInput = el('input', {
    type: 'datetime-local',
    className: 'input',
    value: toInputValue(initialReturnIso),
  });

  // 類別大按鈕單選
  const categoryGrid = el('div', { className: 'choice-grid' });
  const renderCategories = () => {
    clear(categoryGrid);
    for (const cat of CATEGORIES) {
      const active = selectedCategory === cat;
      categoryGrid.appendChild(
        el('button', {
          type: 'button',
          className: `choice-btn ${active ? 'is-selected' : ''}`,
          'aria-pressed': String(active),
          text: cat,
          onClick: () => {
            selectedCategory = active ? '' : cat;
            renderCategories();
          },
        })
      );
    }
  };
  renderCategories();

  // 結果大按鈕單選
  const outcomeGrid = el('div', { className: 'choice-grid' });
  const renderOutcomes = () => {
    clear(outcomeGrid);
    for (const out of OUTCOMES) {
      const active = selectedOutcome === out;
      const activeClass = out === '送醫' ? 'is-selected-success' : 'is-selected-accent';
      outcomeGrid.appendChild(
        el('button', {
          type: 'button',
          className: `choice-btn ${active ? activeClass : ''}`,
          'aria-pressed': String(active),
          text: out,
          onClick: () => {
            selectedOutcome = active ? '' : out;
            renderOutcomes();
          },
        })
      );
    }
  };
  renderOutcomes();

  // 後送醫院（常用快速選擇 + 自填）
  const hospitalInput = el('input', {
    type: 'text',
    className: 'input',
    placeholder: '輸入醫院名稱，或點選下方常用醫院',
    value: editing.hospital || '',
  });

  const hospitalChips = el('div', { className: 'chip-list' });
  const renderHospitalChips = () => {
    clear(hospitalChips);
    const current = hospitalInput.value.trim();
    for (const h of hospitals.slice(0, 12)) {
      const active = current === h;
      hospitalChips.appendChild(
        el('button', {
          type: 'button',
          className: `chip-btn ${active ? 'is-selected' : ''}`,
          text: h,
          onClick: () => {
            hospitalInput.value = active ? '' : h;
            renderHospitalChips();
          },
        })
      );
    }
  };
  hospitalInput.addEventListener('input', renderHospitalChips);
  renderHospitalChips();

  // 處置勾選
  const interventionGrid = el('div', { className: 'check-grid' });
  const renderInterventions = () => {
    clear(interventionGrid);
    for (const item of INTERVENTIONS) {
      const checked = selectedInterventions.has(item);
      const cb = el('input', {
        type: 'checkbox',
        checked,
        onChange: (e) => {
          if (e.target.checked) selectedInterventions.add(item);
          else selectedInterventions.delete(item);
          renderInterventions();
        },
      });
      interventionGrid.appendChild(
        el('label', { className: `check-pill ${checked ? 'is-checked' : ''}` }, cb, el('span', { text: item }))
      );
    }
  };
  renderInterventions();

  // 心得備註 + 隱私提醒
  const noteInput = el('textarea', {
    className: 'textarea',
    placeholder: '記錄處置心得、學習重點或設備耗材提醒…',
    value: editing.note || '',
  });

  const body = el(
    'div',
    { className: 'form-stack' },
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '案件類別' }),
      categoryGrid
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '救護結果' }),
      outcomeGrid
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '後送醫院（選填）' }),
      hospitalInput,
      hospitals.length ? hospitalChips : null
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '執行處置（可複選）' }),
      interventionGrid
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '出發時間' }),
      el(
        'div',
        { className: 'input-row' },
        departInput,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '現在',
          onClick: () => {
            departInput.value = toInputValue(toLocalISO());
          },
        })
      )
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '返隊時間（留空代表出勤中）' }),
      el(
        'div',
        { className: 'input-row' },
        returnInput,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: '現在',
          onClick: () => {
            returnInput.value = toInputValue(toLocalISO());
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: '清除',
          onClick: () => {
            returnInput.value = '';
          },
        })
      )
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label', text: '心得備註' }),
      el('div', {
        className: 'privacy-hint',
        text: '隱私提醒：請勿寫可辨識病患的內容（姓名、地址、身分證、電話）。',
      }),
      noteInput
    ),
    errBox,
    !creating
      ? el(
          'div',
          { style: { paddingTop: '6px' } },
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-block',
            text: '刪除此趟紀錄',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '刪除救護趟次',
                message: '確定要刪除這趟救護紀錄？',
                confirmText: '確定刪除',
                danger: true,
              });
              if (!ok) {
                openRunForm({ shiftId, run: editing, isNew: false, isFinish, onSaved });
                return;
              }
              await service.deleteRun(editing.id);
              showToast('已刪除救護趟次', 'success');
            },
          })
        )
      : null
  );

  const handleSave = async () => {
    errBox.hidden = true;
    const departIso = fromInputValue(departInput.value);
    const returnIso = fromInputValue(returnInput.value);
    const fields = {
      depart: departIso,
      return: returnIso,
      category: selectedCategory,
      outcome: selectedOutcome,
      hospital: hospitalInput.value.trim(),
      interventions: [...selectedInterventions],
      note: noteInput.value.trim(),
    };
    try {
      let saved;
      if (isFinish && !creating && returnIso) {
        saved = await service.finishRun(editing.id, fields);
      } else {
        // 表單開著時背景同步可能更新過這筆：以最新版為底，只覆寫本表單的欄位
        const latest = creating ? editing : await service.getRun(editing.id);
        if (!latest) throw new Error('這趟紀錄已在別處刪除，無法儲存');
        saved = await service.saveRun({ ...latest, ...fields });
      }
      closeModal();
      showToast(isFinish ? '已完成返隊紀錄' : creating ? '已新增救護趟次' : '已更新救護趟次', 'success');
      if (onSaved) onSaved(saved);
    } catch (err) {
      errBox.textContent = err.message || '儲存失敗';
      errBox.hidden = false;
    }
  };

  const title = isFinish ? '返隊填寫' : creating ? '新增救護趟次' : '編輯救護趟次';
  const saveLabel = isFinish ? '確認返隊並儲存' : '儲存趟次';

  const footer = [
    el('button', { type: 'button', className: 'btn btn-secondary btn-flex-1', text: '取消', onClick: closeModal }),
    el('button', { type: 'button', className: 'btn btn-primary btn-flex-2', text: saveLabel, onClick: handleSave }),
  ];

  openModal({
    title,
    body,
    footer,
  });
}
