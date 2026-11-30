function restoreYearlyBackup(backup, jobId) {
  return withWorkforceWriteLock_(function() {
    return restoreYearlyBackup_Unlocked_(backup, jobId);
  });
}

function restorePayrollPayslipBackup(backup, jobId) {
  return withWorkforceWriteLock_(function() {
    return restorePayrollPayslipBackup_Unlocked_(backup, jobId);
  });
}

function yearEndClose(year, confirmation) {
  return withWorkforceWriteLock_(function() {
    return yearEndClose_Unlocked_(year, confirmation);
  });
}

/*************************************************
 * Lover Legend Workforce ERP
 * Maintenance.gs — V5.8 Enterprise Stable
 *************************************************/

const WORKFORCE_JOB_PREFIX_ = "WORKFORCE_MAINTENANCE_JOB_";

function updateWorkforceMaintenanceJob_(jobId, patch) {
  if (!jobId) return null;
  const props = PropertiesService.getScriptProperties();
  const key = WORKFORCE_JOB_PREFIX_ + String(jobId);
  let current = {};
  try { current = JSON.parse(props.getProperty(key) || "{}"); } catch (_) {}
  const next = Object.assign({}, current, patch || {}, {
    jobId: String(jobId),
    updatedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss")
  });
  props.setProperty(key, JSON.stringify(next));
  return next;
}

function getWorkforceMaintenanceJob(jobId) {
  if (!jobId) return null;
  const raw = PropertiesService.getScriptProperties().getProperty(WORKFORCE_JOB_PREFIX_ + String(jobId));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { return null; }
}

function createYearlyBackupWithJob(year, jobId) {
  updateWorkforceMaintenanceJob_(jobId, { type: "backup", status: "running", step: "正在读取 Google Sheet 资料", startedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"), error: "" });
  try {
    updateWorkforceMaintenanceJob_(jobId, { step: "正在建立完整 Backup" });
    const backup = createYearlyBackup(year);
    updateWorkforceMaintenanceJob_(jobId, { status: "success", step: "Backup 已完成", completedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"), verification: backup.verification || {} });
    return backup;
  } catch (error) {
    updateWorkforceMaintenanceJob_(jobId, { status: "failed", step: "Backup 失败", error: error && error.message ? error.message : String(error) });
    throw error;
  }
}

const WORKFORCE_BACKUP_SHEETS_ = [
  SHEETS.COMPANY,
  SHEETS.WORKERS,
  SHEETS.ADVANCE,
  SHEETS.PAYROLL,
  SHEETS.PAYSLIP,
  SHEETS.DASHBOARD,
  SHEETS.AUDIT
];

function createYearlyBackup(year) {
  const backupYear = Number(year) || new Date().getFullYear();
  const createdAt = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    "dd-MM-yyyy HH:mm:ss"
  );

  const sheets = WORKFORCE_BACKUP_SHEETS_.map(getWorkforceBackupSnapshot_);
  const verification = buildWorkforceBackupVerification_(sheets);

  return {
    app: "Lover Legend Workforce ERP",
    version: "5.8",
    schemaVersion: "3.7-backup",
    backupYear: backupYear,
    backupType: "manual",
    backupMonth: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "MM-yyyy"),
    createdAt: createdAt,
    spreadsheetId: SPREADSHEET_ID,
    sheets: sheets,
    verification: verification
  };
}

function restoreYearlyBackup_Unlocked_(backup, jobId) {
  updateWorkforceMaintenanceJob_(jobId, { type: "restore", status: "running", step: "正在检查 Backup", startedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"), error: "" });
  validateWorkforceBackup_(backup);
  updateWorkforceMaintenanceJob_(jobId, { step: "正在建立 Restore 前回滚点" });

  // V3.4：Restore 前自动保存当前数据状态。
  // 若 Restore 后任何 Payroll 验证失败，自动恢复到 Restore 前状态。
  const rollback = {
    sheets: WORKFORCE_BACKUP_SHEETS_.map(getWorkforceBackupSnapshot_)
  };

  try {
    updateWorkforceMaintenanceJob_(jobId, { step: "正在恢复 Worker / Advance / Payroll / Payslip 等资料" });
    backup.sheets.forEach(function(snapshot) {
      updateWorkforceMaintenanceJob_(jobId, { step: "正在恢复：" + String(snapshot && snapshot.name || "资料") });
      restoreWorkforceBackupSnapshot_(snapshot);
    });
    SpreadsheetApp.flush();
    clearWorkforceCache_();

    updateWorkforceMaintenanceJob_(jobId, { step: "正在验证 Worker / Advance / Payroll / Payslip" });
    const verification = verifyRestoredWorkforceBackup_(backup);

    auditLog(
      "恢复备份",
      "Backup：" + (backup.createdAt || "") +
      "；Payroll：" + verification.payrollRows +
      "；Advance：" + verification.advanceRows +
      "；验证通过"
    );

    updateWorkforceMaintenanceJob_(jobId, { status: "success", step: "Restore 已完成并验证", completedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"), verification: verification, backupCreatedAt: String(backup.createdAt || "") });

    return {
      success: true,
      restoredSheets: backup.sheets.length,
      backupCreatedAt: String(backup.createdAt || ""),
      verified: true,
      verification: verification
    };
  } catch (error) {
    try {
      rollback.sheets.forEach(restoreWorkforceBackupSnapshot_);
      SpreadsheetApp.flush();
      clearWorkforceCache_();
      auditLog(
        "Restore 自动回滚",
        error && error.message ? error.message : String(error)
      );
    } catch (rollbackError) {
      throw new Error(
        "Restore 失败，而且自动回滚也失败。请立即停止操作并使用 Google Sheet Version History。原错误：" +
        (error && error.message ? error.message : String(error)) +
        "；回滚错误：" +
        (rollbackError && rollbackError.message ? rollbackError.message : String(rollbackError))
      );
    }

    updateWorkforceMaintenanceJob_(jobId, { status: "failed", step: "Restore 失败，已自动回滚", error: error && error.message ? error.message : String(error), completedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss") });

    throw new Error(
      "Restore 失败，系统已自动回滚到 Restore 前状态。原因：" +
      (error && error.message ? error.message : String(error))
    );
  }
}

function restorePayrollPayslipBackup_Unlocked_(backup, jobId) {
  updateWorkforceMaintenanceJob_(jobId, { type: "payrollRestore", status: "running", step: "正在检查 Payroll / Payslip Backup", startedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"), error: "" });
  validateWorkforceBackup_(backup);

  const payrollSnapshot = findBackupSheet_(backup, SHEETS.PAYROLL);
  const payslipSnapshot = findBackupSheet_(backup, SHEETS.PAYSLIP);

  if (!payrollSnapshot) {
    throw new Error("这份 Backup 没有 Payroll 资料，不能执行紧急恢复。");
  }

  const rollbackPayroll = getWorkforceBackupSnapshot_(SHEETS.PAYROLL);
  const rollbackPayslip = getWorkforceBackupSnapshot_(SHEETS.PAYSLIP);

  try {
    restoreWorkforceBackupSnapshot_(payrollSnapshot);
    if (payslipSnapshot) restoreWorkforceBackupSnapshot_(payslipSnapshot);

    SpreadsheetApp.flush();
    clearWorkforceCache_();

    const verification = verifyRestoredPayrollSnapshot_(
      payrollSnapshot,
      payslipSnapshot
    );

    auditLog(
      "紧急恢复 Payroll/Payslip",
      "Backup：" + (backup.createdAt || "") +
      "；Payroll：" + verification.payrollRows +
      "；验证通过"
    );

    return {
      success: true,
      verified: true,
      backupCreatedAt: String(backup.createdAt || ""),
      verification: verification
    };
  } catch (error) {
    restoreWorkforceBackupSnapshot_(rollbackPayroll);
    restoreWorkforceBackupSnapshot_(rollbackPayslip);
    SpreadsheetApp.flush();
    clearWorkforceCache_();

    throw new Error(
      "Payroll / Payslip 紧急恢复失败，已自动回滚。原因：" +
      (error && error.message ? error.message : String(error))
    );
  }
}


function getWorkforceBackupSnapshot_(sheetName) {
  const sheet = db().getSheetByName(sheetName);
  if (!sheet) return { name: sheetName, values: [] };

  const raw = sheet.getDataRange().getValues();
  if (!raw.length) return { name: sheetName, values: [] };

  const headers = raw[0].map(function(value) {
    return String(value || "").trim();
  });

  const values = raw.map(function(row, rowIndex) {
    return row.map(function(value, columnIndex) {
      if (rowIndex === 0) return value;

      const header = headers[columnIndex] || "";

      // Payroll 月份必须备份成稳定的 MM-yyyy 文字。
      if (sheetName === SHEETS.PAYROLL && header === "月份") {
        return normalizeBackupPayrollMonth_(value);
      }

      // Payroll 发薪日期保留 dd-MM-yyyy。
      if (sheetName === SHEETS.PAYROLL && header === "发薪日期") {
        return normalizeBackupDate_(value);
      }

      // 打印时间保留秒数，避免 Restore 后“已打印”状态失去对应时间。
      if (sheetName === SHEETS.PAYROLL && header === "打印时间") {
        return normalizeBackupDateTime_(value);
      }

      // 其他系统日期统一保存为文字，避免 Locale 在 Restore 后翻转日/月。
      if (["日期时间", "日期", "扣款日期", "入职日期", "离职日期"].includes(header)) {
        return normalizeBackupDate_(value);
      }

      if (Object.prototype.toString.call(value) === "[object Date]") {
        return normalizeBackupDateTime_(value);
      }

      return value;
    });
  });

  return { name: sheetName, values: values };
}

function normalizeBackupPayrollMonth_(value) {
  if (!value) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "MM-yyyy");
  }

  const text = String(value).trim();
  let match = text.match(/^(\d{2})-(\d{4})$/);
  if (match) return match[1] + "-" + match[2];

  match = text.match(/^(\d{4})-(\d{2})(?:-\d{2})?/);
  if (match) return match[2] + "-" + match[1];

  // 旧 Backup 可能是 01-07-2026 00:00:00。
  match = text.match(/^\d{2}-(\d{2})-(\d{4})(?:\s|$)/);
  if (match) return match[1] + "-" + match[2];

  match = text.match(/^\d{2}\/(\d{2})\/(\d{4})(?:\s|$)/);
  if (match) return match[1] + "-" + match[2];

  return text;
}

function normalizeBackupDate_(value) {
  if (!value) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "dd-MM-yyyy");
  }

  const text = String(value).trim();

  let match = text.match(/^(\d{2})[-\/](\d{2})[-\/](\d{4})/);
  if (match) return match[1] + "-" + match[2] + "-" + match[3];

  match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return match[3] + "-" + match[2] + "-" + match[1];

  return text;
}

function normalizeBackupDateTime_(value) {
  if (!value) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(
      value,
      Session.getScriptTimeZone(),
      "dd-MM-yyyy HH:mm:ss"
    );
  }

  return String(value).trim();
}

function normalizeSnapshotBeforeRestore_(snapshot) {
  if (!snapshot || !snapshot.name) return snapshot;

  const values = Array.isArray(snapshot.values)
    ? snapshot.values.map(function(row) { return Array.isArray(row) ? row.slice() : []; })
    : [];

  if (!values.length) return { name: snapshot.name, values: [] };

  const headers = values[0].map(function(value) {
    return String(value || "").trim();
  });

  values.slice(1).forEach(function(row) {
    headers.forEach(function(header, columnIndex) {
      if (snapshot.name === SHEETS.PAYROLL && header === "月份") {
        row[columnIndex] = normalizeBackupPayrollMonth_(row[columnIndex]);
      } else if (snapshot.name === SHEETS.PAYROLL && header === "发薪日期") {
        row[columnIndex] = normalizeBackupDate_(row[columnIndex]);
      } else if (snapshot.name === SHEETS.PAYROLL && header === "打印时间") {
        row[columnIndex] = normalizeBackupDateTime_(row[columnIndex]);
      } else if (["日期时间", "日期", "扣款日期", "入职日期", "离职日期"].includes(header)) {
        row[columnIndex] = normalizeBackupDate_(row[columnIndex]);
      }
    });
  });

  return { name: snapshot.name, values: values };
}

function restoreWorkforceBackupSnapshot_(snapshot) {
  const clean = normalizeSnapshotBeforeRestore_(snapshot);
  if (!clean || !clean.name) return;

  const ss = db();
  let sheet = ss.getSheetByName(clean.name);
  if (!sheet) sheet = ss.insertSheet(clean.name);

  sheet.clearContents();

  const values = Array.isArray(clean.values) ? clean.values : [];
  if (!values.length) return;

  const width = Math.max.apply(null, values.map(function(row) { return row.length; }));
  const normalized = values.map(function(row) {
    const copy = row.slice();
    while (copy.length < width) copy.push("");
    return copy;
  });

  const headers = normalized[0].map(function(value) {
    return String(value || "").trim();
  });

  const rowsToFormat = Math.max(normalized.length - 1, 1);

  // 关键文字栏先设成 Plain Text，再写值，避免 Google Sheets 自动转换月份/日期。
  headers.forEach(function(header, index) {
    const column = index + 1;

    if (
      header === "月份" ||
      header === "发薪日期" ||
      header === "打印时间" ||
      ["日期时间", "日期", "扣款日期", "入职日期", "离职日期"].includes(header)
    ) {
      sheet.getRange(2, column, rowsToFormat, 1).setNumberFormat("@");
    }
  });

  sheet.getRange(1, 1, normalized.length, width).setValues(normalized);

  headers.forEach(function(header, index) {
    const column = index + 1;

    if ([
      "日薪", "月薪", "金额", "基本薪水", "津贴", "直播佣金",
      "缺席应扣金额", "缺席扣款", "支粮扣款", "准证扣款",
      "医疗扣款", "欠款其他扣款", "其他工资扣款",
      "总扣款", "实发薪水", "欠款余额"
    ].includes(header)) {
      sheet.getRange(2, column, rowsToFormat, 1).setNumberFormat("#,##0.00");
    }
  });

  if (width > 0) {
    sheet.getRange(1, 1, 1, width)
      .setFontWeight("bold")
      .setBackground("#d9ead3");
    sheet.setFrozenRows(1);
  }
}

function findBackupSheet_(backup, sheetName) {
  return (Array.isArray(backup && backup.sheets) ? backup.sheets : [])
    .find(function(snapshot) {
      return snapshot && String(snapshot.name || "") === String(sheetName || "");
    }) || null;
}

function backupSnapshotRowCount_(snapshot) {
  const values = Array.isArray(snapshot && snapshot.values)
    ? snapshot.values
    : [];
  return Math.max(0, values.length - 1);
}


function countBackupRecordsByHeader_(snapshot, keyHeader) {
  const values = Array.isArray(snapshot && snapshot.values)
    ? snapshot.values
    : [];

  if (values.length <= 1) return 0;

  const headers = values[0].map(function(value) {
    return String(value || "").trim();
  });

  const keyIndex = headers.indexOf(keyHeader);
  if (keyIndex < 0) {
    throw new Error(
      "Backup " + String(snapshot && snapshot.name || "") +
      " 缺少栏位：" + keyHeader
    );
  }

  return values.slice(1).filter(function(row) {
    return String(row[keyIndex] || "").trim();
  }).length;
}

function countLiveSheetRecordsByHeader_(sheetName, keyHeader) {
  const sheet = db().getSheetByName(sheetName);
  if (!sheet) return 0;

  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return 0;

  const headers = values[0].map(function(value) {
    return String(value || "").trim();
  });

  const keyIndex = headers.indexOf(keyHeader);
  if (keyIndex < 0) {
    throw new Error(
      sheetName + " 缺少栏位：" + keyHeader
    );
  }

  return values.slice(1).filter(function(row) {
    return String(row[keyIndex] || "").trim();
  }).length;
}

function verifyWorkerSnapshotIdentity_(workerSnapshot) {
  const snapshotValues = Array.isArray(workerSnapshot && workerSnapshot.values)
    ? workerSnapshot.values
    : [];

  if (snapshotValues.length <= 1) return true;

  const expectedHeaders = snapshotValues[0].map(function(value) {
    return String(value || "").trim();
  });

  const expectedNoIndex = expectedHeaders.indexOf("工人编号");
  const expectedStatusIndex = expectedHeaders.indexOf("状态");

  if (expectedNoIndex < 0) {
    throw new Error("Backup 工人资料缺少工人编号栏位");
  }

  const expectedMap = {};
  snapshotValues.slice(1).forEach(function(row) {
    const workerNo = String(row[expectedNoIndex] || "").trim();
    if (!workerNo) return;

    expectedMap[workerNo] = expectedStatusIndex >= 0
      ? String(row[expectedStatusIndex] || "").trim()
      : "";
  });

  const sheet = db().getSheetByName(SHEETS.WORKERS);
  if (!sheet) throw new Error("Restore 后找不到工人资料 Sheet");

  const actualValues = sheet.getDataRange().getValues();
  if (actualValues.length <= 1 && Object.keys(expectedMap).length) {
    throw new Error("Restore 后工人资料为空");
  }

  const actualHeaders = actualValues[0].map(function(value) {
    return String(value || "").trim();
  });

  const actualNoIndex = actualHeaders.indexOf("工人编号");
  const actualStatusIndex = actualHeaders.indexOf("状态");

  if (actualNoIndex < 0) {
    throw new Error("Restore 后工人资料缺少工人编号栏位");
  }

  const actualMap = {};
  actualValues.slice(1).forEach(function(row) {
    const workerNo = String(row[actualNoIndex] || "").trim();
    if (!workerNo) return;

    actualMap[workerNo] = actualStatusIndex >= 0
      ? String(row[actualStatusIndex] || "").trim()
      : "";
  });

  Object.keys(expectedMap).forEach(function(workerNo) {
    if (!Object.prototype.hasOwnProperty.call(actualMap, workerNo)) {
      throw new Error("Worker 验证失败：缺少 " + workerNo);
    }

    if (actualMap[workerNo] !== expectedMap[workerNo]) {
      throw new Error(
        "Worker 状态验证失败：" +
        workerNo + " · " +
        actualMap[workerNo] + "/" + expectedMap[workerNo]
      );
    }
  });

  return true;
}

function buildWorkforceBackupVerification_(sheets) {
  const byName = {};
  (Array.isArray(sheets) ? sheets : []).forEach(function(snapshot) {
    if (snapshot && snapshot.name) byName[snapshot.name] = snapshot;
  });

  const payrollSnapshot = byName[SHEETS.PAYROLL];
  const payrollExpected = buildExpectedPayrollVerification_(payrollSnapshot);

  return {
    workerRows: countBackupRecordsByHeader_(byName[SHEETS.WORKERS], "工人编号"),
    advanceRows: countBackupRecordsByHeader_(byName[SHEETS.ADVANCE], "工人编号"),
    payrollRows: payrollExpected.length,
    payslipRows: backupSnapshotRowCount_(byName[SHEETS.PAYSLIP]),
    dashboardRows: backupSnapshotRowCount_(byName[SHEETS.DASHBOARD]),
    auditRows: backupSnapshotRowCount_(byName[SHEETS.AUDIT]),
    payrollMonths: Array.from(new Set(
      payrollExpected.map(function(item) { return item.month; }).filter(Boolean)
    )).sort()
  };
}

function buildExpectedPayrollVerification_(snapshot) {
  const clean = normalizeSnapshotBeforeRestore_(snapshot);
  const values = clean && Array.isArray(clean.values) ? clean.values : [];
  if (values.length <= 1) return [];

  const headers = values[0].map(function(value) {
    return String(value || "").trim();
  });

  const monthIndex = headers.indexOf("月份");
  const companyIndex = headers.indexOf("公司");
  const workerIndex = headers.indexOf("工人编号");
  const printedIndex = headers.indexOf("已打印");
  const payDateIndex = headers.indexOf("发薪日期");

  if (monthIndex < 0 || companyIndex < 0 || workerIndex < 0) {
    throw new Error("Backup Payroll 栏位不完整，缺少月份 / 公司 / 工人编号。");
  }

  return values.slice(1).filter(function(row) {
    return String(row[workerIndex] || "").trim();
  }).map(function(row) {
    return {
      company: String(row[companyIndex] || "").trim(),
      workerNo: String(row[workerIndex] || "").trim(),
      month: normalizeBackupPayrollMonth_(row[monthIndex]),
      printed: printedIndex >= 0 ? String(row[printedIndex] || "").trim() : "",
      payDate: payDateIndex >= 0 ? normalizeBackupDate_(row[payDateIndex]) : ""
    };
  });
}

function validateWorkforceBackup_(backup) {
  if (!backup || backup.app !== "Lover Legend Workforce ERP") {
    throw new Error("备份文件无效");
  }

  if (!Array.isArray(backup.sheets) || !backup.sheets.length) {
    throw new Error("备份文件没有可恢复的资料");
  }

  const required = [
    SHEETS.WORKERS,
    SHEETS.ADVANCE,
    SHEETS.PAYROLL,
    SHEETS.PAYSLIP,
    SHEETS.DASHBOARD,
    SHEETS.AUDIT
  ];

  const missing = required.filter(function(sheetName) {
    return !findBackupSheet_(backup, sheetName);
  });

  if (missing.length) {
    throw new Error("Backup 缺少工作表：" + missing.join("、"));
  }

  // 提前确认 Payroll schema 可理解，避免写入后才发现备份坏掉。
  buildExpectedPayrollVerification_(findBackupSheet_(backup, SHEETS.PAYROLL));
  return true;
}

function verifyRestoredPayrollSnapshot_(payrollSnapshot, payslipSnapshot) {
  clearWorkforceCache_();

  const expectedPayrolls = buildExpectedPayrollVerification_(payrollSnapshot);
  const actualPayrolls = getPayrolls();

  if (actualPayrolls.length !== expectedPayrolls.length) {
    throw new Error(
      "Payroll 数量验证失败：" +
      actualPayrolls.length + "/" + expectedPayrolls.length
    );
  }

  const actualMap = {};
  actualPayrolls.forEach(function(payroll) {
    const key = [
      String(payroll["公司"] || "").trim(),
      String(payroll["工人编号"] || "").trim(),
      normalizeBackupPayrollMonth_(payroll["月份"])
    ].join("__");

    actualMap[key] = {
      printed: String(payroll["已打印"] || "").trim(),
      payDate: normalizeBackupDate_(payroll["发薪日期"])
    };
  });

  expectedPayrolls.forEach(function(expected) {
    const key = [
      expected.company,
      expected.workerNo,
      expected.month
    ].join("__");

    const actual = actualMap[key];

    if (!actual) {
      throw new Error(
        "Payroll 读取验证失败：" +
        expected.workerNo + " · " + expected.month
      );
    }

    if (actual.printed !== expected.printed) {
      throw new Error(
        "Payroll 已打印状态验证失败：" +
        expected.workerNo + " · " + expected.month
      );
    }

    if (actual.payDate !== expected.payDate) {
      throw new Error(
        "Payroll 发薪日期验证失败：" +
        expected.workerNo + " · " + expected.month
      );
    }
  });

  const payslipSheet = db().getSheetByName(SHEETS.PAYSLIP);
  const actualPayslipRows = payslipSheet
    ? Math.max(0, payslipSheet.getLastRow() - 1)
    : 0;
  const expectedPayslipRows = backupSnapshotRowCount_(payslipSnapshot);

  if (actualPayslipRows !== expectedPayslipRows) {
    throw new Error(
      "Payslip 数据验证失败：" +
      actualPayslipRows + "/" + expectedPayslipRows
    );
  }

  return {
    payrollRows: expectedPayrolls.length,
    payslipRows: expectedPayslipRows,
    payrollMonths: Array.from(new Set(
      expectedPayrolls.map(function(item) { return item.month; }).filter(Boolean)
    )).sort()
  };
}

function verifyRestoredWorkforceBackup_(backup) {
  const workerSnapshot = findBackupSheet_(backup, SHEETS.WORKERS);
  const advanceSnapshot = findBackupSheet_(backup, SHEETS.ADVANCE);
  const payrollSnapshot = findBackupSheet_(backup, SHEETS.PAYROLL);
  const payslipSnapshot = findBackupSheet_(backup, SHEETS.PAYSLIP);
  const dashboardSnapshot = findBackupSheet_(backup, SHEETS.DASHBOARD);
  const auditSnapshot = findBackupSheet_(backup, SHEETS.AUDIT);

  const payrollVerification = verifyRestoredPayrollSnapshot_(
    payrollSnapshot,
    payslipSnapshot
  );

  // V3.6：不能用 getWorkers() 验证 Restore。
  // getWorkers() 是给前端使用的业务读取，会主动排除“离职”工人。
  // Backup/Restore 必须验证 Google Sheet 的真实物理资料，包括离职工人。
  const expectedWorkers = countBackupRecordsByHeader_(workerSnapshot, "工人编号");
  const expectedAdvances = countBackupRecordsByHeader_(advanceSnapshot, "工人编号");

  const actualWorkers = countLiveSheetRecordsByHeader_(SHEETS.WORKERS, "工人编号");
  const actualAdvances = countLiveSheetRecordsByHeader_(SHEETS.ADVANCE, "工人编号");

  if (actualWorkers !== expectedWorkers) {
    throw new Error(
      "Worker 资料验证失败：" +
      actualWorkers + "/" + expectedWorkers
    );
  }

  if (actualAdvances !== expectedAdvances) {
    throw new Error(
      "Advance 资料验证失败：" +
      actualAdvances + "/" + expectedAdvances
    );
  }

  verifyWorkerSnapshotIdentity_(workerSnapshot);

  return {
    workerRows: expectedWorkers,
    advanceRows: expectedAdvances,
    payrollRows: payrollVerification.payrollRows,
    payslipRows: payrollVerification.payslipRows,
    dashboardRows: backupSnapshotRowCount_(dashboardSnapshot),
    auditRows: backupSnapshotRowCount_(auditSnapshot),
    payrollMonths: payrollVerification.payrollMonths
  };
}

function yearEndClose_Unlocked_(year, confirmation) {
  const closingYear = Number(year);
  if (!closingYear || closingYear < 2020 || closingYear > 2100) {
    throw new Error("年度无效");
  }

  const expected = "CLOSE " + closingYear;
  if (String(confirmation || "").trim().toUpperCase() !== expected) {
    throw new Error("确认文字不正确，请输入：" + expected);
  }

  const backup = createYearlyBackup(closingYear);
  const carryovers = buildOutstandingDebtCarryovers_(closingYear + 1);

  // 清空当前年度前，先将完整资料保存到 Google Sheet 历史归档。
  archiveYearEndSheets_(closingYear);

  const ss = db();
  clearSheetBody_(ss.getSheetByName(SHEETS.ADVANCE));
  clearSheetBody_(ss.getSheetByName(SHEETS.PAYROLL));
  clearSheetBody_(ss.getSheetByName(SHEETS.PAYSLIP));
  clearSheetBody_(ss.getSheetByName(SHEETS.DASHBOARD));
  clearSheetBody_(ss.getSheetByName(SHEETS.AUDIT));

  if (carryovers.length) {
    const advanceSheet = ss.getSheetByName(SHEETS.ADVANCE);
    const startRow = 2;
    const values = carryovers.map(item => [
      "",
      item.company,
      item.workerNo,
      item.workerName,
      item.type,
      item.amount,
      item.remark
    ]);

    advanceSheet.getRange(startRow, 1, values.length, 7).setValues(values);
    carryovers.forEach((item, index) => {
      writeDateTextCell_(advanceSheet, startRow + index, 1, item.date);
    });
  }

  clearWorkforceCache_();

  return {
    success: true,
    closedYear: closingYear,
    newYear: closingYear + 1,
    carriedDebtRecords: carryovers.length,
    archived: true,
    backup: backup
  };
}

function archiveYearEndSheets_(closingYear) {
  const ss = db();
  const archivedAt = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    "dd-MM-yyyy HH:mm:ss"
  );

  [
    SHEETS.ADVANCE,
    SHEETS.PAYROLL,
    SHEETS.PAYSLIP,
    SHEETS.DASHBOARD,
    SHEETS.AUDIT
  ].forEach(function(sheetName) {
    const source = ss.getSheetByName(sheetName);
    if (!source || source.getLastRow() <= 1) return;

    const sourceValues = source.getDataRange().getValues();
    const sourceHeaders = sourceValues[0].map(function(h) { return String(h || "").trim(); });
    const archiveName = "历史_" + sheetName;
    let archive = ss.getSheetByName(archiveName);
    if (!archive) archive = ss.insertSheet(archiveName);

    const requiredHeaders = ["归档年度", "归档时间"].concat(sourceHeaders);
    let archiveHeaders;
    if (archive.getLastRow() === 0) {
      archiveHeaders = requiredHeaders;
      archive.getRange(1, 1, 1, archiveHeaders.length).setValues([archiveHeaders]);
      archive.getRange(1, 1, 1, archiveHeaders.length)
        .setFontWeight("bold")
        .setBackground("#d9ead3");
      archive.setFrozenRows(1);
    } else {
      archiveHeaders = archive.getRange(1, 1, 1, archive.getLastColumn()).getValues()[0]
        .map(function(h) { return String(h || "").trim(); });
      const missing = requiredHeaders.filter(function(h) { return !archiveHeaders.includes(h); });
      if (missing.length) {
        archive.getRange(1, archiveHeaders.length + 1, 1, missing.length).setValues([missing]);
        archiveHeaders = archiveHeaders.concat(missing);
      }
    }

    const sourceIndex = {};
    sourceHeaders.forEach(function(h, i) { sourceIndex[h] = i; });
    const rows = sourceValues.slice(1).map(function(row) {
      return archiveHeaders.map(function(header) {
        if (header === "归档年度") return closingYear;
        if (header === "归档时间") return archivedAt;
        return Object.prototype.hasOwnProperty.call(sourceIndex, header)
          ? row[sourceIndex[header]]
          : "";
      });
    });

    if (rows.length) {
      archive.getRange(archive.getLastRow() + 1, 1, rows.length, archiveHeaders.length)
        .setValues(rows);
    }
  });
}


function buildOutstandingDebtCarryovers_(newYear) {
  const advances = getAdvances();
  const payrolls = getPayrolls();
  const workers = getWorkers();

  const totals = {};

  advances.forEach(item => {
    const type = normalizeCarryoverDebtType_(item["项目"] || item["类型"]);
    if (!["支粮", "准证"].includes(type)) return;

    const workerNo = String(item["工人编号"] || "").trim();
    if (!workerNo) return;

    const key = workerNo + "__" + type;
    if (!totals[key]) totals[key] = 0;
    totals[key] += Number(item["金额"]) || 0;
  });

  payrolls.forEach(item => {
    const workerNo = String(item["工人编号"] || "").trim();
    if (!workerNo) return;

    [
      [
        "支粮",
        Number(item["支粮扣款"] || 0) +
          Number(item["欠款其他扣款"] || 0) +
          Number(item["医疗扣款"] || 0)
      ],
      ["准证", item["准证扣款"]]
    ].forEach(entry => {
      const type = entry[0];
      const amount = Number(entry[1]) || 0;
      const key = workerNo + "__" + type;
      if (!totals[key]) totals[key] = 0;
      totals[key] -= amount;
    });
  });

  const workerMap = {};
  workers.forEach(worker => {
    workerMap[String(worker["工人编号"] || "").trim()] = worker;
  });

  const carryovers = [];
  Object.keys(totals).forEach(key => {
    const amount = Math.max(0, Number(totals[key]) || 0);
    if (amount <= 0) return;

    const parts = key.split("__");
    const workerNo = parts[0];
    const type = parts[1];
    const worker = workerMap[workerNo] || {};

    carryovers.push({
      date: "01-01-" + newYear,
      company: worker["公司"] || "",
      workerNo: workerNo,
      workerName: worker["工人名字"] || "",
      type: type,
      amount: amount,
      remark: "上年度欠款结转 / Baki hutang tahun sebelumnya"
    });
  });

  return carryovers;
}

function normalizeCarryoverDebtType_(type) {
  const text = String(type || "").trim();
  return text === "医疗" || text === "其他" ? "支粮" : text;
}
