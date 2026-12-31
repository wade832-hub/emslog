# 救護值勤紀錄 — 規格（三方共用）

個人用 PWA，使用者是台灣救護義消，Android Chrome。程式碼放在 GitHub Pages（公開），資料同步到使用者自己的 Google 試算表（Google Apps Script 後端）。**不收可直接識別病患的資料（姓名、地址、身分證、電話）；案件細節供本人檢討學習用。**

## 技術原則
- 純 HTML/CSS/原生 JS ES modules，**不需要建置工具**，直接放 GitHub Pages。
- 所有路徑用相對路徑（GitHub Pages 會放在 `/<repo>/` 子路徑下）。
- 資料先存手機 IndexedDB，有網路再同步。程式碼內不得放密鑰；密鑰只存在手機 IndexedDB 的 meta。
- 時間一律存「帶時區的本地 ISO 字串」，例如 `2026-12-03T14:05:00.000+08:00`（`model.toLocalISO()`）。比較時間一律用 `Date.parse`。
- 畫面一律 24 小時制、繁體中文。

## 檔案與負責人
| 檔案 | 負責 | 說明 |
|---|---|---|
| `SPEC.md` | Claude | 本文件 |
| `gas/Code.gs` | Claude | Apps Script 後端 |
| `js/model.js` | Claude | 常數、記錄工廠、時間工具（純函式） |
| `js/calc.js` | Claude | 時數／統計／里程碑／繼續教育計算（純函式，可在 Node 測試） |
| `js/store.js` | Claude | IndexedDB 存取 |
| `js/service.js` | Claude | UI 要呼叫的高階 API（**UI 只呼叫這層和 sync.js**） |
| `js/sync.js` | Claude | 同步佇列與 GAS 用戶端 |
| `index.html`, `css/styles.css`, `js/app.js`, `js/ui/*.js` | Antigravity | 介面 |
| `sw.js`, `manifest.webmanifest`, `icons/*` | Antigravity | PWA 離線與安裝 |
| `tests/*.test.mjs` | Codex | `node --test` 測試（以 `TZ=Asia/Taipei` 執行） |

## 資料模型
共同欄位：`id`（UUID）、`updatedAt`（本地 ISO）、`deleted`（布林，軟刪除）、`_dirty`（僅本地，尚未同步）。

- **shift 出勤**：`start`, `end`（未收班為 `null`）, `note`
- **run 救護趟次**：`shiftId`, `depart` 出發, `return` 返隊（進行中為 `null`）, `category` 案件類別, `outcome` 結果, `hospital`, `interventions`（字串陣列）, `note` 心得、以及細節欄位（見下）
  - 類別：內科、外科、OHCA、車禍、其他
  - 結果：送醫、未送醫、取消空跑（取消／空跑也算一趟）
  - 處置：見 `js/model.js` 的 `INTERVENTIONS`（名稱不可含「、」或逗號）
  - 細節（全部選填）：`memo` 記憶點, `complaint` 主訴, `ageBand` 年齡層, `sex`, `good`, `improve`, `advice`, `discuss` 想再討論, `detailDone` 已補完, `detail`（時間點、多組生命徵象、評估；結構見 `js/detail.js`）
  - `timesText`／`vitalsText`／`assessText`：存檔時由 `detail` 產生，只供在試算表上閱讀
  - 待補＝已返隊、非取消空跑、`detailDone` 不為 true
  - 評估依類別與主訴切換（`detail.ASSESS_GROUPS` 的 `when`）：外科／車禍 → 外傷；內科 → SAMPLE；主訴含「痛」→ OPQRST；呼吸困難 → 呼吸評估；意識不清／低血糖 → 血糖相關；疑似中風、OHCA 各自一組。有關的直接顯示，其餘收進「其他類型的評估」，全部選填。新欄位都存在 `detail.assess`，試算表不用加欄。
  - 生命徵象檢查分兩層：超出 `VITAL_FIELDS` 可記錄範圍 → 擋下不存；落在 `VITAL_REVIEW` 常見範圍外、舒張壓 ≥ 收縮壓、意識與 GCS 對不上 → 只提醒，使用者確認後照原樣存（`detail.vitalWarnings`）。都只是抓打錯，不是臨床判斷。
  - 同一項目量過兩次以上 → 案件回顧顯示變化小圖（`detail.vitalTrends`）；表單在欄位標題旁顯示「前次」數值。
- **ceCycle 繼續教育週期**：`level` 證照等級（EMT-1／EMT-2／EMT-P）, `startDate`, `expiryDate`（`YYYY-MM-DD`）, `requiredHours`, `archived`
- **ceCourse 課程**：`cycleId`, `date`, `name`, `organizer` 主辦單位, `hours`, `category` 課程類別, `certNo` 證明字號

## 計算規則
- 出勤時數 = `end - start`，**未收班不計入統計**（畫面另外即時顯示「出勤中 X 小時 Y 分」）。
- 跨月／跨年出勤：整筆時數算在 **開始時間** 所屬的月份／年份（依裝置本地時間）。
- 趟次歸屬：依 `depart` 時間所屬月份／年份。
- 每次出勤平均趟數 = 期間內已收班出勤底下的趟數 ÷ 期間內已收班出勤次數（趟次跟著所屬出勤走，不看 depart）。
- 出勤時間重疊 → 警告（`calc.findOverlaps`）。
- 開始後超過 12 小時未收班 → 開 App 時提醒；GAS 每小時檢查，寄 Gmail 提醒（每筆只寄一次）。
- 收班時若有趟次尚未返隊 → `service.endShift` 丟出 `OpenRunsError`，UI 須先請使用者處理。
- 刪除出勤 → 一併軟刪除底下趟次（UI 先確認）。
- 里程碑：累計趟數 10／50／100／200／300／500／1000；累計時數 100／300／500／1000／2000。
- 繼續教育：目前週期 = 未封存、未刪除、`startDate` 最新的一筆。已完成時數 = 該週期內、日期介於 `startDate`～`expiryDate` 的課程時數總和。顯示還差幾小時、剩幾天。換證時封存舊週期、建立新週期。

## 同步協定（`sync.js` ↔ `gas/Code.gs`）
- `POST <GAS 網址>`，`Content-Type: text/plain`（避免 CORS 預檢），body 為 JSON。
- `{"secret": "...", "action": "ping"}` → `{"ok": true}`
- `{"secret": "...", "action": "sync", "records": [{"type": "shifts", "record": {...}}]}` → GAS 以 `updatedAt` 較新者為準寫入，回傳 `{"ok": true, "data": {"shifts": [...], "runs": [...], "ceCycles": [...], "ceCourses": [...]}}`（全部資料）。
- 用戶端合併：伺服器那筆 `updatedAt` 較新 → 採用；本地有未同步修改且較新 → 保留本地，下次推送。
- 使用者直接改試算表時，`onEdit` 會更新該列的「更新時間」，下次同步就會拉回手機。
- 後端資料版本：`ping` 回傳 `schema`。App 需要 2 以上，否則不推送（舊後端會丟掉新欄位）。試算表新欄位只能加在最後面。
- 密鑰錯誤 → `{"ok": false, "error": "unauthorized"}`。

## UI 需求（Antigravity）
- Android 手機、單手操作。**大按鍵版**：底色淺灰、內容是白色圓角塊；出勤頁最上面是黑色狀態區，接著最大一塊是當下該按的動作（開始出勤／開始趟次／返隊填寫），其餘用色塊排開（黑＝主要、綠＝完成這一趟、黃＝待處理、虛線＝補登）。按鈕至少 44px，主要動作 56px 以上；深色模式（跟隨系統，也可手動切換）。樣式集中在 `css/styles.css` 最後的「大按鍵版」區段。
- 畫面頂部固定顯示出勤狀態（出勤中＋經過時間），以及同步狀態（已同步／待同步 N 筆／離線／錯誤）＋「立即同步」。
- 分頁：**出勤**（開始／結束出勤、本次出勤的趟次、開始趟次／返隊）、**紀錄**（出勤清單、補登／編輯／刪除）、**統計**（月／年切換、時數、趟數、平均、類別與結果分布圖、里程碑）、**繼續教育**、**設定**（GAS 網址與密鑰、測試連線、從試算表還原、匯出／匯入備份、深色模式）。
- 趟次表單：類別、結果用大按鈕單選；醫院選單用 `service.knownHospitals()` 常用清單＋可自填；處置用勾選；心得欄旁顯示「請勿寫可辨識病患的內容（姓名、地址、身分證、電話）」。
- 所有時間欄可手動修改（補登用 `datetime-local`）。
- 圖表用 SVG／CSS 自己畫，不引用外部函式庫（離線也要能用）。
