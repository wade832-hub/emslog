/**
 * 救護值勤紀錄 — Google Apps Script 後端
 *
 * 安裝：見 SETUP.md。部署為網頁應用程式：「執行身分：我」、「存取權：任何人」。
 * 密鑰存在「指令碼屬性」SECRET，只有你看得到（試算表選單「救護紀錄 → 顯示密鑰」）。
 */

const TZ = 'Asia/Taipei';
const OVERDUE_HOURS = 12;
const MAX_RECORDS_PER_REQUEST = 2000;
const MAX_TEXT = 2000;
const MAX_JSON = 45000; // 試算表單一儲存格上限為 50000 字
const SCHEMA = 2; // 欄位有增加時加 1，App 會檢查

// 欄位：[key, 試算表標題, 型別]   型別：s 字串、n 數字、b 布林、a 陣列、c 計算欄（只寫不讀）、j JSON
// 新欄位只能加在最後面，否則既有資料會錯位
const SHEETS = {
  shifts: {
    name: '出勤',
    cols: [
      ['id', 'ID', 's'],
      ['start', '開始', 's'],
      ['end', '結束', 's'],
      ['hours', '時數', 'c'],
      ['note', '備註', 's'],
      ['updatedAt', '更新時間', 's'],
      ['deleted', '已刪除', 'b'],
    ],
  },
  runs: {
    name: '救護趟次',
    cols: [
      ['id', 'ID', 's'],
      ['shiftId', '出勤ID', 's'],
      ['depart', '出發', 's'],
      ['return', '返隊', 's'],
      ['category', '案件類別', 's'],
      ['outcome', '結果', 's'],
      ['hospital', '醫院', 's'],
      ['interventions', '處置', 'a'],
      ['note', '心得', 's'],
      ['updatedAt', '更新時間', 's'],
      ['deleted', '已刪除', 'b'],
      ['memo', '記憶點', 's'],
      ['complaint', '主訴', 's'],
      ['ageBand', '年齡層', 's'],
      ['sex', '性別', 's'],
      ['timesText', '時間點（檢視用）', 's'],
      ['vitalsText', '生命徵象（檢視用）', 's'],
      ['assessText', '評估（檢視用）', 's'],
      ['good', '做得好的', 's'],
      ['improve', '下次改進', 's'],
      ['advice', '學長建議', 's'],
      ['discuss', '想再討論', 'b'],
      ['detailDone', '細節已補完', 'b'],
      ['detail', '細節資料（請勿修改）', 'j'],
    ],
  },
  ceCycles: {
    name: '繼續教育週期',
    cols: [
      ['id', 'ID', 's'],
      ['level', '證照等級', 's'],
      ['startDate', '週期開始', 's'],
      ['expiryDate', '到期日', 's'],
      ['requiredHours', '需要時數', 'n'],
      ['archived', '已封存', 'b'],
      ['updatedAt', '更新時間', 's'],
      ['deleted', '已刪除', 'b'],
    ],
  },
  ceCourses: {
    name: '繼續教育課程',
    cols: [
      ['id', 'ID', 's'],
      ['cycleId', '週期ID', 's'],
      ['date', '日期', 's'],
      ['name', '課程名稱', 's'],
      ['organizer', '主辦單位', 's'],
      ['hours', '時數', 'n'],
      ['category', '課程類別', 's'],
      ['certNo', '證明字號', 's'],
      ['updatedAt', '更新時間', 's'],
      ['deleted', '已刪除', 'b'],
    ],
  },
};

// ---------------- 時間工具 ----------------

function nowISO_() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss.SSSXXX");
}

function parseTime_(s) {
  if (!s) return NaN;
  return new Date(s).getTime();
}

// ---------------- 試算表 ----------------

/**
 * 綁定在試算表上的專案直接用目前的試算表；
 * 獨立專案則用「指令碼屬性」SHEET_ID 指定的試算表。
 */
function ss_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('找不到試算表：請在「專案設定 → 指令碼屬性」新增 SHEET_ID（試算表網址 /d/ 後面那串）');
  return SpreadsheetApp.openById(id);
}

function sheet_(type) {
  const def = SHEETS[type];
  const ss = ss_();
  let sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
  }
  const headers = def.cols.map((c) => c[1]);
  const missing = headers.length - sh.getMaxColumns();
  if (missing > 0) sh.insertColumnsAfter(sh.getMaxColumns(), missing);
  const first = sh.getRange(1, 1, 1, headers.length);
  if (first.getValues()[0].join('') !== headers.join('')) {
    first.setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // 全部設為純文字，避免試算表把時間字串自動轉成日期
    sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@');
  }
  return sh;
}

function toCell_(type, key, kind, rec) {
  if (kind === 'c') {
    if (type === 'shifts' && key === 'hours') {
      const ms = parseTime_(rec.end) - parseTime_(rec.start);
      return isFinite(ms) && ms >= 0 ? String(Math.round((ms / 3600000) * 100) / 100) : '';
    }
    return '';
  }
  const v = rec[key];
  if (kind === 'b') return v === true ? 'TRUE' : '';
  if (kind === 'j') return v && typeof v === 'object' ? JSON.stringify(v) : '';
  if (kind === 'a') return (Array.isArray(v) ? v : []).map(String).join('、');
  if (v === null || v === undefined) return '';
  return String(v).slice(0, MAX_TEXT);
}

function fromRow_(type, row) {
  const rec = {};
  SHEETS[type].cols.forEach(([key, , kind], i) => {
    const raw = row[i];
    const s = raw === null || raw === undefined ? '' : String(raw).trim();
    if (kind === 'c') return;
    if (kind === 'j') {
      if (!s) return;
      try {
        rec[key] = JSON.parse(s);
      } catch (err) {
        rec[key + 'Error'] = true; // 被手動改壞：告訴 App 保留手機上的版本
      }
      return;
    }
    if (kind === 'b') rec[key] = s.toUpperCase() === 'TRUE' || s === '是' || s === '1';
    else if (kind === 'n') rec[key] = s === '' ? 0 : Number(s) || 0;
    else if (kind === 'a') rec[key] = s ? s.split(/[、,，]/).map((x) => x.trim()).filter(Boolean) : [];
    else rec[key] = s === '' && (key === 'end' || key === 'return') ? null : s;
  });
  return rec;
}

function readAll_(type) {
  const sh = sheet_(type);
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  const width = SHEETS[type].cols.length;
  return sh
    .getRange(2, 1, n, width)
    .getValues()
    .filter((r) => String(r[0]).trim())
    .map((r) => fromRow_(type, r));
}

function validRecord_(type, rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (typeof rec.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(rec.id)) return false;
  if (!isFinite(parseTime_(rec.updatedAt))) return false;
  if (type === 'shifts' && !isFinite(parseTime_(rec.start))) return false;
  if (type === 'runs' && !isFinite(parseTime_(rec.depart))) return false;
  if (rec.deleted !== undefined && typeof rec.deleted !== 'boolean') return false;
  if (rec.archived !== undefined && typeof rec.archived !== 'boolean') return false;
  if (rec.discuss !== undefined && typeof rec.discuss !== 'boolean') return false;
  if (rec.detailDone !== undefined && typeof rec.detailDone !== 'boolean') return false;
  if (rec.detail !== undefined && rec.detail !== null) {
    if (typeof rec.detail !== 'object' || JSON.stringify(rec.detail).length > MAX_JSON) return false;
  }
  if (rec.interventions !== undefined && !Array.isArray(rec.interventions)) return false;
  return true;
}

/** 以 updatedAt 較新者為準寫入 */
function upsert_(type, records) {
  if (!records.length) return;
  const sh = sheet_(type);
  const cols = SHEETS[type].cols;
  const width = cols.length;
  const n = Math.max(0, sh.getLastRow() - 1);
  const values = n ? sh.getRange(2, 1, n, width).getValues() : [];
  const index = {};
  values.forEach((r, i) => (index[String(r[0]).trim()] = i));
  const updIdx = cols.findIndex((c) => c[0] === 'updatedAt');

  // 同一批內相同 ID 只留 updatedAt 最新的一筆
  const latest = {};
  records.forEach((rec) => {
    const cur = latest[rec.id];
    if (!cur || parseTime_(rec.updatedAt) >= parseTime_(cur.updatedAt)) latest[rec.id] = rec;
  });

  const appended = [];
  Object.keys(latest).forEach((id) => {
    const rec = latest[id];
    const row = cols.map(([key, , kind]) => toCell_(type, key, kind, rec));
    const i = index[id];
    if (i === undefined) {
      appended.push(row);
    } else if (parseTime_(rec.updatedAt) >= parseTime_(values[i][updIdx])) {
      // 只寫回有變動的那一列，避免蓋掉其他列的人工編輯
      sh.getRange(i + 2, 1, 1, width).setValues([row]);
    }
  });

  if (appended.length) sh.getRange(values.length + 2, 1, appended.length, width).setNumberFormat('@').setValues(appended);
}

function allData_() {
  const out = { schema: SCHEMA };
  Object.keys(SHEETS).forEach((t) => (out[t] = readAll_(t)));
  return out;
}

// ---------------- Web API ----------------

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({ ok: true, app: 'emslog' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || body.secret !== secret) return json_({ ok: false, error: 'unauthorized' });

  if (body.action === 'ping') return json_({ ok: true, data: { time: nowISO_(), schema: SCHEMA } });
  if (body.action !== 'sync') return json_({ ok: false, error: 'unknown_action' });

  const records = Array.isArray(body.records) ? body.records : [];
  if (records.length > MAX_RECORDS_PER_REQUEST) return json_({ ok: false, error: 'too_many_records' });

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ ok: false, error: 'busy' });
  }
  try {
    const byType = {};
    Object.keys(SHEETS).forEach((t) => (byType[t] = []));
    records.forEach((item) => {
      if (item && SHEETS[item.type] && validRecord_(item.type, item.record)) byType[item.type].push(item.record);
    });
    Object.keys(byType).forEach((t) => upsert_(t, byType[t]));
    SpreadsheetApp.flush();
    return json_({ ok: true, data: allData_() });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------------- 直接編輯試算表 ----------------

/** 使用者直接修改試算表時，更新該列「更新時間」（與出勤時數），下次同步會拉回手機 */
function onEdit(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  const type = Object.keys(SHEETS).find((t) => SHEETS[t].name === sh.getName());
  if (!type) return;
  const cols = SHEETS[type].cols;
  const updCol = cols.findIndex((c) => c[0] === 'updatedAt') + 1;
  const firstRow = Math.max(2, e.range.getRow());
  const lastRow = e.range.getLastRow();
  if (lastRow < firstRow) return;
  // 只改「更新時間」欄本身時不處理
  if (e.range.getColumn() === updCol && e.range.getNumColumns() === 1) return;
  const now = nowISO_();
  for (let r = firstRow; r <= lastRow; r++) {
    const row = sh.getRange(r, 1, 1, cols.length).getValues()[0];
    if (!String(row[0]).trim()) continue;
    sh.getRange(r, updCol).setValue(now);
    if (type === 'shifts') {
      const rec = fromRow_(type, row);
      const hoursCol = cols.findIndex((c) => c[0] === 'hours') + 1;
      sh.getRange(r, hoursCol).setValue(toCell_(type, 'hours', 'c', rec));
    }
  }
}

// ---------------- 選單與設定 ----------------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('救護紀錄')
    .addItem('初始化（第一次使用）', 'setup')
    .addItem('顯示密鑰', 'showSecret')
    .addItem('更換密鑰', 'rotateSecret')
    .addItem('立即檢查未收班', 'checkOpenShifts')
    .addToUi();
}

function setup() {
  Object.keys(SHEETS).forEach((t) => sheet_(t));
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', newSecret_());
  // 每小時檢查未收班
  ScriptApp.getProjectTriggers()
    .filter((t) => ['checkOpenShifts', 'onEdit', 'onOpen'].indexOf(t.getHandlerFunction()) >= 0)
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkOpenShifts').timeBased().everyHours(1).create();
  // 獨立專案沒有簡易觸發條件，改裝可安裝的觸發條件（綁定專案不需要，避免重複執行）
  if (!SpreadsheetApp.getActiveSpreadsheet()) {
    ScriptApp.newTrigger('onEdit').forSpreadsheet(ss_()).onEdit().create();
    ScriptApp.newTrigger('onOpen').forSpreadsheet(ss_()).onOpen().create();
  }
  const def = ss_().getSheetByName('工作表1') || ss_().getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss_().getSheets().length > 1) ss_().deleteSheet(def);
  alert_('初始化完成！\n\n密鑰：' + props.getProperty('SECRET') + '\n\n接下來請依 SETUP.md 部署為網頁應用程式。');
}

function newSecret_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function showSecret() {
  alert_('密鑰：' + (PropertiesService.getScriptProperties().getProperty('SECRET') || '（尚未初始化）'));
}

function rotateSecret() {
  const s = newSecret_();
  PropertiesService.getScriptProperties().setProperty('SECRET', s);
  alert_('已更換密鑰，舊密鑰立即失效。\n\n新密鑰：' + s + '\n\n請到 App 的「設定」貼上新密鑰。');
}

function alert_(msg) {
  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch (e) {
    Logger.log(msg);
  }
}

// ---------------- 未收班提醒 ----------------

/** 每小時執行：開始超過 12 小時仍未收班，寄 Gmail 提醒（每筆出勤只寄一次） */
function checkOpenShifts() {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  const email = Session.getEffectiveUser().getEmail();
  readAll_('shifts')
    .filter((s) => !s.deleted && !s.end && isFinite(parseTime_(s.start)))
    .filter((s) => now - parseTime_(s.start) > OVERDUE_HOURS * 3600000)
    .forEach((s) => {
      const key = 'notified_' + s.id;
      if (props.getProperty(key)) return;
      const startText = Utilities.formatDate(new Date(parseTime_(s.start)), TZ, 'yyyy/MM/dd HH:mm');
      MailApp.sendEmail(
        email,
        '【救護值勤紀錄】出勤超過 ' + OVERDUE_HOURS + ' 小時尚未收班',
        '你從 ' + startText + ' 開始的出勤已超過 ' + OVERDUE_HOURS + ' 小時還沒按「結束出勤」。\n\n' +
          '如果其實早就下班了，請打開 App，在出勤頁按「修正下班時間」填入實際時間。'
      );
      props.setProperty(key, '1');
    });
}
