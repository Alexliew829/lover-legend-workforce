
/**
 * V1.88: Prevent simultaneous phones from writing over each other.
 */
function withWorkforceWriteLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}



/*************************************************
 * Lover Legend Workforce ERP
 * Advance data reader — V2.3
 *
 * Kept in Database.gs so API, Payroll and Dashboard
 * always share one globally available getAdvances().
 *************************************************/
function getAdvances() {
  const cached = cacheRead_(WORKFORCE_CACHE_KEYS_.ADVANCES);
  if (cached) return cached;

  const sh = db().getSheetByName(SHEETS.ADVANCE);
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];

  // 欠款历史以工人编号为准，显示时读取工人资料里的最新名字和公司。
  // 这样修改工人资料后，不需要逐笔修改旧欠款记录。
  const workerMap = {};
  const workers = typeof getWorkers === "function" ? getWorkers() : [];
  workers.forEach(worker => {
    const workerNo = String(worker["工人编号"] || "").trim();
    if (workerNo) workerMap[workerNo] = worker;
  });

  const headers = values[0];
  const advances = values.slice(1).map((row, index) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = h === "日期时间" ? normalizeDateText_(row[i]) : row[i];
    });

    const workerNo = String(obj["工人编号"] || "").trim();
    const latestWorker = workerMap[workerNo];
    if (latestWorker) {
      obj["工人名字"] = latestWorker["工人名字"] || obj["工人名字"];
      obj["公司"] = latestWorker["公司"] || obj["公司"];
    }

    if (obj["项目"] === "其他" || obj["项目"] === "医疗") obj["项目"] = "支粮";
    obj.row = index + 2;
    return obj;
  }).filter(r => r["工人编号"]);

  return cacheWrite_(WORKFORCE_CACHE_KEYS_.ADVANCES, advances);
}

/*************************************************
 * Lover Legend Workforce ERP
 * Database.gs
 *************************************************/

function setupDatabaseV2() {
  const ss = db();

  createSheet_(ss, SHEETS.COMPANY, ["公司名称", "状态"]);

  createSheet_(ss, SHEETS.WORKERS, [
  "工人编号",
  "公司",
  "工人名字",
  "电话",
  "IC / Passport",
  "薪水类型",
  "日薪",
  "月薪",
  "入职日期",
  "状态",
  "备注",
  "离职日期"
]);

  createSheet_(ss, SHEETS.ADVANCE, [
    "日期时间", "公司", "工人编号", "工人名字", "项目", "金额", "备注"
  ]);

  createSheet_(ss, SHEETS.ATTENDANCE, [
    "月份", "公司", "工人名字", "工作天", "缺席天", "备注"
  ]);

  createSheet_(ss, SHEETS.PAYROLL, [
    "月份", "公司", "工人编号", "工人名字", "薪水类型", "工作天数",
    "日薪", "月薪", "基本薪水", "津贴", "缺席天数", "缺席处理", "缺席应扣金额",
    "缺席扣款", "支粮扣款", "准证扣款", "医疗扣款", "欠款其他扣款",
    "其他工资扣款", "总扣款", "实发薪水", "欠款余额", "扣款明细JSON", "备注"
  ]);

  createSheet_(ss, SHEETS.PAYSLIP, []);
  createSheet_(ss, SHEETS.DASHBOARD, []);

  createSheet_(ss, SHEETS.AUDIT, [
    "日期时间", "使用者", "动作", "内容"
  ]);

  seedCompany_();

  Logger.log("Database V2 setup completed");
}

function createSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);

  if (!sh) {
    sh = ss.insertSheet(name);
  }

  sh.clear();

  if (headers.length > 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length).setFontWeight("bold");
    sh.getRange(1, 1, 1, headers.length).setBackground("#d9ead3");
    sh.setFrozenRows(1);
    sh.autoResizeColumns(1, headers.length);
  }
}

function seedCompany_() {
  const ss = db();
  const sh = ss.getSheetByName(SHEETS.COMPANY);

  sh.getRange(2, 1, 2, 2).setValues([
    ["Lover Legend Adenium", "Active"],
    ["Lover Legend Gardening", "Active"]
  ]);
}

function autoResizeWorkforceSheets_() {
  const ss = db();
  ss.getSheets().forEach(sh => {
    const lastColumn = sh.getLastColumn();
    if (lastColumn <= 0) return;

    sh.autoResizeColumns(1, lastColumn);
    sh.getRange(1, 1, 1, lastColumn).setWrap(true);

    for (let column = 1; column <= lastColumn; column++) {
      const currentWidth = sh.getColumnWidth(column);
      if (currentWidth < 90) sh.setColumnWidth(column, 90);
      if (currentWidth > 260) sh.setColumnWidth(column, 260);
    }
  });
  return true;
}


/**
 * V1.72: Formats existing sheets only once after deployment.
 * Amounts: 1,000.00 (without RM)
 * Dates: dd-MM-yyyy
 * Columns: auto-resized once, then constrained to 90-260 px.
 */
function applyWorkforceSheetFormattingOnce_() {
  const properties = PropertiesService.getScriptProperties();
  const key = "WORKFORCE_SHEET_FORMAT_V172";
  if (properties.getProperty(key) === "DONE") return false;

  const ss = db();
  const moneyHeaders = [
    "日薪", "月薪", "金额", "基本薪水", "津贴", "缺席应扣金额", "缺席扣款",
    "支粮扣款", "准证扣款", "医疗扣款", "欠款其他扣款", "其他工资扣款",
    "总扣款", "实发薪水"
  ];
  const dateHeaders = ["日期时间", "日期", "扣款日期", "发薪日期", "入职日期", "离职日期"];

  ss.getSheets().forEach(sh => {
    const lastColumn = sh.getLastColumn();
    if (lastColumn <= 0) return;

    const headers = sh.getRange(1, 1, 1, lastColumn).getValues()[0]
      .map(value => String(value || "").trim());
    const rowsToFormat = Math.max(sh.getMaxRows() - 1, 1);

    headers.forEach((header, index) => {
      const column = index + 1;
      if (moneyHeaders.includes(header)) {
        sh.getRange(2, column, rowsToFormat, 1).setNumberFormat("#,##0.00");
      }
      if (dateHeaders.includes(header)) {
        sh.getRange(2, column, rowsToFormat, 1).setNumberFormat("dd-MM-yyyy");
      }
    });

    sh.getRange(1, 1, 1, lastColumn).setFontWeight("bold").setBackground("#d9ead3").setWrap(true);
    sh.setFrozenRows(1);
    sh.autoResizeColumns(1, lastColumn);
    for (let column = 1; column <= lastColumn; column++) {
      const width = sh.getColumnWidth(column);
      if (width < 90) sh.setColumnWidth(column, 90);
      if (width > 260) sh.setColumnWidth(column, 260);
    }
  });

  properties.setProperty(key, "DONE");
  return true;
}

function resetWorkforceSheetFormattingFlag_() {
  PropertiesService.getScriptProperties().deleteProperty("WORKFORCE_SHEET_FORMAT_V172");
  return true;
}


/**
 * V1.86: Write a date as plain dd-MM-yyyy text.
 * This prevents Google Sheets locale from reversing day and month.
 */
function writeDateTextCell_(sheet, row, column, value) {
  const text = normalizeSystemDateText_(value);
  const cell = sheet.getRange(row, column);
  cell.setNumberFormat("@");
  cell.setValue(text);
  return text;
}

function normalizeSystemDateText_(value) {
  if (!value) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "dd-MM-yyyy");
  }

  const text = String(value).trim();

  let match = text.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
  if (match) return match[1] + "-" + match[2] + "-" + match[3];

  match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return match[3] + "-" + match[2] + "-" + match[1];

  return text;
}

function clearSheetBody_(sheet) {
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, Math.max(sheet.getLastColumn(), 1)).clearContent();
  }
}

function getSheetSnapshot_(sheetName) {
  const sheet = db().getSheetByName(sheetName);
  if (!sheet) return { name: sheetName, values: [] };

  const range = sheet.getDataRange();
  const values = range.getValues().map(row =>
    row.map(value => {
      if (Object.prototype.toString.call(value) === "[object Date]") {
        return Utilities.formatDate(value, Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss");
      }
      return value;
    })
  );

  return { name: sheetName, values: values };
}

function restoreSheetSnapshot_(snapshot) {
  if (!snapshot || !snapshot.name) return;

  const ss = db();
  let sheet = ss.getSheetByName(snapshot.name);
  if (!sheet) sheet = ss.insertSheet(snapshot.name);

  sheet.clearContents();

  const values = Array.isArray(snapshot.values) ? snapshot.values : [];
  if (!values.length) return;

  const width = Math.max.apply(null, values.map(row => row.length));
  const normalized = values.map(row => {
    const copy = row.slice();
    while (copy.length < width) copy.push("");
    return copy;
  });

  sheet.getRange(1, 1, normalized.length, width).setValues(normalized);

  const headers = normalized[0].map(value => String(value || "").trim());
  headers.forEach((header, index) => {
    const column = index + 1;
    const rows = Math.max(normalized.length - 1, 1);

    if (["日期时间", "日期", "扣款日期", "发薪日期", "入职日期", "离职日期"].includes(header)) {
      sheet.getRange(2, column, rows, 1).setNumberFormat("@");
    }

    if ([
      "日薪", "月薪", "金额", "基本薪水", "津贴", "缺席应扣金额", "缺席扣款",
      "支粮扣款", "准证扣款", "医疗扣款", "欠款其他扣款", "其他工资扣款",
      "总扣款", "实发薪水", "欠款余额"
    ].includes(header)) {
      sheet.getRange(2, column, rows, 1).setNumberFormat("#,##0.00");
    }
  });

  if (width > 0) {
    sheet.getRange(1, 1, 1, width).setFontWeight("bold").setBackground("#d9ead3");
    sheet.setFrozenRows(1);
  }
}
