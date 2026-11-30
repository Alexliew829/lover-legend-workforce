function savePayroll(payroll) {
  return withWorkforceWriteLock_(function() {
    return savePayroll_Unlocked_(payroll);
  });
}

function deletePayroll(key) {
  return withWorkforceWriteLock_(function() {
    return deletePayroll_Unlocked_(key);
  });
}

function markPayrollPrinted(key) {
  return withWorkforceWriteLock_(function() {
    return markPayrollPrinted_Unlocked_(key);
  });
}

/*************************************************
 * Lover Legend Workforce ERP
 * Payroll.gs — V3.3 Stable
 *************************************************/

const PAYROLL_HEADERS_V162_ = [
  "发薪日期", "月份", "公司", "工人编号", "工人名字", "薪水类型", "工作天数",
  "日薪", "月薪", "基本薪水", "津贴", "直播佣金", "年终花红", "缺席天数", "缺席处理", "缺席应扣金额",
  "缺席扣款", "支粮扣款", "支粮扣款说明", "支粮马来文说明",
  "准证扣款", "准证扣款说明", "准证马来文说明",
  "医疗扣款", "欠款其他扣款", "其他扣款说明", "其他马来文说明",
  "其他工资扣款", "总扣款", "实发薪水", "欠款余额", "扣款明细JSON", "已打印", "打印时间", "备注"
];

function getPayrolls() {
  const cached = cacheRead_(WORKFORCE_CACHE_KEYS_.PAYROLLS);
  if (cached) return cached;

  const sh = ensurePayrollSheet_();

  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];

  const headers = values[0];
  const payrolls = values.slice(1).map((row, index) => {
    const obj = {};
    headers.forEach((header, i) => {
      if (header === "发薪日期") {
        obj[header] = normalizePayrollDateText_(row[i]);
      } else if (header === "月份") {
        obj[header] = normalizePayrollMonthText_(row[i]);
      } else {
        obj[header] = row[i];
      }
    });
    obj.row = index + 2;
    return obj;
  }).filter(row => row["工人编号"] && row["工人名字"]);

  return cacheWrite_(WORKFORCE_CACHE_KEYS_.PAYROLLS, payrolls);
}


/**
 * V3.3：提供 Advance 页面所需的缺席处理状态。
 * 每个工人同一个月份统一为：已扣薪 / 免扣。
 * 没有 Payroll 的月份由前端显示“待处理”。
 */
function getPayrollAbsenceStatuses() {
  return getPayrolls().map(function(payroll) {
    const absenceAction = String(payroll["缺席处理"] || "").trim();
    const absenceDeduction = Number(payroll["缺席扣款"] || 0);
    return {
      "公司": String(payroll["公司"] || "").trim(),
      "工人编号": String(payroll["工人编号"] || "").trim(),
      "月份": normalizePayrollMonthText_(payroll["月份"]),
      "状态": absenceAction === "免扣"
        ? "免扣"
        : (absenceAction === "扣薪" || absenceDeduction > 0 ? "已扣薪" : "免扣")
    };
  }).filter(function(item) {
    return item["公司"] && item["工人编号"] && item["月份"];
  });
}

function savePayroll_Unlocked_(payroll) {
  validatePayroll_(payroll);

  const sh = ensurePayrollSheet_();
  const values = sh.getDataRange().getValues();
  const headers = values[0];
  const rowData = buildPayrollRow_(headers, payroll);

  let targetRow = 0;
  let wasUpdated = false;

  const companyIndex = headers.indexOf("公司");
  const monthIndex = headers.indexOf("月份");
  const workerNoIndex = headers.indexOf("工人编号");
  const normalizedCompany = String(payroll.company || "").trim();
  const normalizedMonth = normalizePayrollMonthText_(payroll.month);
  const normalizedWorkerNo = String(payroll.workerNo || "").trim();

  const originalCompany = String(payroll.originalCompany || "").trim();
  const originalMonth = normalizePayrollMonthText_(payroll.originalMonth || "");
  const originalWorkerNo = String(payroll.originalWorkerNo || "").trim();

  // V2.3：编辑 Payroll 只能修改当月工资内容，不能更换公司、工人或月份。
  if (
    (originalCompany && originalCompany !== normalizedCompany) ||
    (originalWorkerNo && originalWorkerNo !== normalizedWorkerNo) ||
    (originalMonth && originalMonth !== normalizedMonth)
  ) {
    throw new Error("编辑 Payroll 时不能修改公司、工人或月份。请删除后重新建立。");
  }

  validatePayrollDebtAllocations_(payroll);

  // V2.3：同一公司、工人、月份永远覆盖同一笔 Payroll。
  const lookupCompany = normalizedCompany;
  const lookupMonth = normalizedMonth;
  const lookupWorkerNo = normalizedWorkerNo;

  const duplicateRows = [];
  for (let i = 1; i < values.length; i++) {
    if (
      String(values[i][companyIndex] || "").trim() === lookupCompany &&
      normalizePayrollMonthText_(values[i][monthIndex]) === lookupMonth &&
      String(values[i][workerNoIndex] || "").trim() === lookupWorkerNo
    ) {
      if (!targetRow) {
        targetRow = i + 1;
      } else {
        duplicateRows.push(i + 1);
      }
    }
  }

  // 旧版本若曾留下重复记录，保存时自动清理，只保留一笔。
  duplicateRows.sort((a, b) => b - a).forEach(row => sh.deleteRow(row));

  const isEditRequest = Boolean(originalCompany && originalWorkerNo && originalMonth);
  if (targetRow && !isEditRequest) {
    throw new Error("这份 Payroll 已经保存。请到 Payroll 列表点击‘编辑 Payroll’后再修改。");
  }

  if (targetRow && isEditRequest) {
    const printedIndex = headers.indexOf("已打印");
    const wasPrinted = printedIndex >= 0 &&
      String(values[targetRow - 1][printedIndex] || "").trim() === "是";

    if (wasPrinted && payroll.confirmPrintedUpdate !== true) {
      throw new Error("这份工资单已经打印，必须确认后才能修改。");
    }
  }

  // 每次保存 Payroll，都同步更新该工人的默认津贴。
  // 即使 Payroll 恢复原状并被删除，默认津贴改成 0 也必须保存。
  if (payroll.updateDefaultAllowance !== false) {
    updateWorkerDefaultAllowance_(
      payroll.company,
      payroll.workerNo,
      payroll.allowance
    );
  }

  const shouldDeletePayroll = isPayrollOriginalState_(payroll);

  if (shouldDeletePayroll) {
    if (targetRow) {
      sh.deleteRow(targetRow);

      auditLog(
        "删除 Payroll",
        payroll.month + " - " + payroll.workerNo + " - " + payroll.workerName +
          "（恢复原状）"
      );
    }

    cacheRemove_([WORKFORCE_CACHE_KEYS_.PAYROLLS]);
    touchWorkforceDataRevision_();

    return {
      success: true,
      deleted: true,
      updated: Boolean(targetRow),
      row: targetRow || 0,
      record: null
    };
  }

  const payDateColumn = headers.indexOf("发薪日期") + 1;
  const savedPayDate = normalizePayrollDateText_(payroll.payDate);
  if (!/^\d{2}-\d{2}-\d{4}$/.test(savedPayDate)) {
    throw new Error("发薪日期不能为空，请选择正确的 Payment Date");
  }

  if (targetRow) {
    wasUpdated = true;
  } else {
    targetRow = sh.getLastRow() + 1;
  }

  if (payDateColumn > 0) {
    rowData[payDateColumn - 1] = savedPayDate;
    sh.getRange(targetRow, payDateColumn).setNumberFormat("@");
  }

  // 更新已打印的 Payroll 时保留打印状态与打印时间。
  if (wasUpdated) {
    ["已打印", "打印时间"].forEach(function(header) {
      const columnIndex = headers.indexOf(header);
      if (columnIndex >= 0) rowData[columnIndex] = values[targetRow - 1][columnIndex];
    });
  }

  // 整笔 Payroll 一次写入，避免先写整行、再单独写日期。
  sh.getRange(targetRow, 1, 1, headers.length).setValues([rowData]);

  auditLog(
    wasUpdated ? "更新 Payroll" : "保存 Payroll",
    payroll.month + " - " + payroll.workerNo + " - " + payroll.workerName
  );

  cacheRemove_([WORKFORCE_CACHE_KEYS_.PAYROLLS]);
  touchWorkforceDataRevision_();

  const savedRecord = {};
  headers.forEach((header, index) => savedRecord[header] = rowData[index]);
  savedRecord.row = targetRow;

  return { success: true, updated: wasUpdated, row: targetRow, record: savedRecord };
}


function updatePayrollPaymentDate(key, payDate) {
  return withWorkforceWriteLock_(function() {
    if (!key) throw new Error("缺少 Payroll 资料");
    const company = String(key.company || "").trim();
    const workerNo = String(key.workerNo || "").trim();
    const month = normalizePayrollMonthText_(key.month);
    const normalizedPayDate = normalizePayrollDateText_(payDate);
    if (!company || !workerNo || !month) throw new Error("Payroll 资料不完整");
    if (!/^\d{2}-\d{2}-\d{4}$/.test(normalizedPayDate)) throw new Error("发薪日期格式无效");

    const sh = ensurePayrollSheet_();
    const values = sh.getDataRange().getValues();
    const headers = values[0];
    const companyIndex = headers.indexOf("公司");
    const workerNoIndex = headers.indexOf("工人编号");
    const monthIndex = headers.indexOf("月份");
    const payDateColumn = headers.indexOf("发薪日期") + 1;
    if (payDateColumn <= 0) throw new Error("Payroll 缺少发薪日期栏位");

    for (let i = 1; i < values.length; i++) {
      if (String(values[i][companyIndex] || "").trim() === company &&
          String(values[i][workerNoIndex] || "").trim() === workerNo &&
          normalizePayrollMonthText_(values[i][monthIndex]) === month) {
        const row = i + 1;
        sh.getRange(row, payDateColumn).setNumberFormat("@").setValue(normalizedPayDate);
        cacheRemove_([WORKFORCE_CACHE_KEYS_.PAYROLLS]);
        touchWorkforceDataRevision_();
        auditLog("修改发薪日期", month + " - " + workerNo + " - " + normalizedPayDate);
        return { success: true, row: row, "发薪日期": normalizedPayDate };
      }
    }
    throw new Error("找不到这笔 Payroll");
  });
}

function deletePayroll_Unlocked_(key) {
  if (!key) throw new Error("缺少 Payroll 资料");

  const company = String(key.company || "").trim();
  const workerNo = String(key.workerNo || "").trim();
  const month = normalizePayrollMonthText_(key.month);

  if (!company || !workerNo || !month) {
    throw new Error("Payroll 删除资料不完整");
  }

  const sh = ensurePayrollSheet_();
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) throw new Error("找不到要删除的 Payroll");

  const headers = values[0];
  const companyIndex = headers.indexOf("公司");
  const monthIndex = headers.indexOf("月份");
  const workerNoIndex = headers.indexOf("工人编号");
  const workerNameIndex = headers.indexOf("工人名字");

  for (let i = 1; i < values.length; i++) {
    if (
      String(values[i][companyIndex] || "").trim() === company &&
      normalizePayrollMonthText_(values[i][monthIndex]) === month &&
      String(values[i][workerNoIndex] || "").trim() === workerNo
    ) {
      const workerName = workerNameIndex >= 0
        ? String(values[i][workerNameIndex] || "").trim()
        : "";

      sh.deleteRow(i + 1);
      cacheRemove_([WORKFORCE_CACHE_KEYS_.PAYROLLS]);
      touchWorkforceDataRevision_();
      auditLog("删除 Payroll", month + " - " + workerNo + " - " + workerName);

      return {
        success: true,
        deleted: true,
        company: company,
        workerNo: workerNo,
        month: month
      };
    }
  }

  throw new Error("找不到要删除的 Payroll");
}

function updateWorkerDefaultAllowance_(company, workerNo, allowance) {
  const ss = db();
  const sh = ss.getSheetByName(SHEETS.WORKERS);

  if (!sh) {
    throw new Error("找不到工人资料工作表");
  }

  let lastColumn = sh.getLastColumn();
  let headers = sh.getRange(1, 1, 1, lastColumn).getValues()[0];

  let allowanceColumn = headers.indexOf("默认津贴") + 1;

  // 如果工作表还没有“默认津贴”栏，自动加到最后。
  if (!allowanceColumn) {
    allowanceColumn = lastColumn + 1;
    sh.getRange(1, allowanceColumn).setValue("默认津贴");
    sh.getRange(1, allowanceColumn)
      .setFontWeight("bold")
      .setBackground("#d9ead3");

    lastColumn = allowanceColumn;
    headers = sh.getRange(1, 1, 1, lastColumn).getValues()[0];
  }

  const workerNoColumn = headers.indexOf("工人编号") + 1;
  const companyColumn = headers.indexOf("公司") + 1;

  if (!workerNoColumn || !companyColumn) {
    throw new Error("工人资料缺少公司或工人编号栏");
  }

  const lastRow = sh.getLastRow();
  if (lastRow <= 1) {
    throw new Error("工人资料没有记录");
  }

  const values = sh.getRange(2, 1, lastRow - 1, lastColumn).getValues();

  for (let i = 0; i < values.length; i++) {
    const rowCompany = String(values[i][companyColumn - 1] || "").trim();
    const rowWorkerNo = String(values[i][workerNoColumn - 1] || "").trim();

    if (
      rowCompany === String(company || "").trim() &&
      rowWorkerNo === String(workerNo || "").trim()
    ) {
      const savedAllowance = Number(allowance) || 0;
      const currentAllowance =
        Number(values[i][allowanceColumn - 1]) || 0;

      // 默认津贴没有改变时不再写 Google Sheet，减少保存等待时间。
      if (currentAllowance === savedAllowance) {
        return savedAllowance;
      }

      sh.getRange(i + 2, allowanceColumn)
        .setNumberFormat("#,##0.00")
        .setValue(savedAllowance);

      cacheRemove_(WORKFORCE_CACHE_KEYS_.WORKERS);
      return savedAllowance;
    }
  }

  throw new Error("找不到工人：" + workerNo);
}

function isPayrollOriginalState_(payroll) {
  // V2.3：Payroll 一经保存永久保留，方便历史查询及重印工资单。
  return false;
}

function markPayrollPrinted_Unlocked_(key) {
  if (!key) throw new Error("缺少工资单打印资料");

  const company = String(key.company || "").trim();
  const workerNo = String(key.workerNo || "").trim();
  const month = normalizePayrollMonthText_(key.month);

  if (!company || !workerNo || !month) {
    throw new Error("工资单打印资料不完整");
  }

  const sh = ensurePayrollSheet_();
  const values = sh.getDataRange().getValues();
  const headers = values[0];

  const companyIndex = headers.indexOf("公司");
  const workerNoIndex = headers.indexOf("工人编号");
  const monthIndex = headers.indexOf("月份");
  const printedColumn = headers.indexOf("已打印") + 1;
  const printedAtColumn = headers.indexOf("打印时间") + 1;

  for (let i = 1; i < values.length; i++) {
    if (
      String(values[i][companyIndex] || "").trim() === company &&
      String(values[i][workerNoIndex] || "").trim() === workerNo &&
      normalizePayrollMonthText_(values[i][monthIndex]) === month
    ) {
      const row = i + 1;
      sh.getRange(row, printedColumn).setValue("是");
      sh.getRange(row, printedAtColumn).setNumberFormat("@").setValue(
        Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss")
      );

      cacheRemove_([WORKFORCE_CACHE_KEYS_.PAYROLLS]);
      touchWorkforceDataRevision_();
      auditLog("打印工资单", month + " - " + workerNo);

      return { success: true, row: row, printed: true };
    }
  }

  throw new Error("找不到要标记打印的 Payroll");
}

function validatePayrollDebtAllocations_(payroll) {
  let allocations = [];

  try {
    allocations = JSON.parse(String(payroll.debtAllocationJson || "[]"));
  } catch (error) {
    throw new Error("扣款明细格式无效");
  }

  if (!Array.isArray(allocations)) {
    throw new Error("扣款明细格式无效");
  }

  const totals = { "支粮": 0, "准证": 0 };
  const seenKeys = {};

  allocations.forEach((item, index) => {
    const key = String(item && item.key || "").trim();
    const type = String(item && item.type || "").trim();
    const deducted = Number(item && item.deducted) || 0;
    const originalAmount = Number(item && item.originalAmount) || 0;

    if (!key) throw new Error("第 " + (index + 1) + " 笔扣款缺少记录编号");
    if (seenKeys[key]) throw new Error("同一笔欠款不能重复扣除");
    seenKeys[key] = true;

    if (!Object.prototype.hasOwnProperty.call(totals, type)) {
      throw new Error("扣款项目无效：" + type);
    }
    if (deducted <= 0) throw new Error("扣款金额必须大于 0");
    if (deducted > originalAmount) throw new Error("扣款金额不能超过该笔欠款余额");

    totals[type] += deducted;
  });

  const advanceTotal =
    Number(payroll.advanceDeduction || 0) +
    Number(payroll.debtOtherDeduction || 0) +
    Number(payroll.medicalDeduction || 0);

  if (Math.abs(totals["支粮"] - advanceTotal) > 0.005) {
    throw new Error("支粮扣款总额与逐笔扣款明细不一致");
  }

  if (Math.abs(totals["准证"] - Number(payroll.permitDeduction || 0)) > 0.005) {
    throw new Error("准证扣款总额与逐笔扣款明细不一致");
  }

  return true;
}

function validatePayroll_(payroll) {
  if (String(payroll.clientDevice || "").toLowerCase() === "mobile") {
    throw new Error("手机只能查看Payroll 资料。新增、修改及保存只能在电脑进行。");
  }

  if (!payroll.month) throw new Error("请选择月份");
  if (!payroll.company) throw new Error("请选择公司");
  if (!payroll.workerNo || !payroll.workerName) throw new Error("请选择工人");
  if (String(payroll.salaryType || "") === "日薪" && Number(payroll.workDays) <= 0) {
    throw new Error("日薪工人必须填写本月计薪天数");
  }
  if (Number(payroll.basicSalary) <= 0) throw new Error("本月工资必须大于 0");
  if (!["扣薪", "免扣"].includes(String(payroll.absenceAction || "扣薪"))) {
    throw new Error("缺席处理无效");
  }
  const payableSalary =
    Number(payroll.basicSalary || 0) +
    Number(payroll.allowance || 0) +
    Number(payroll.liveCommission || 0) +
    Number(payroll.annualBonus || 0);

  if (Number(payroll.totalDeduction) > payableSalary) {
    throw new Error("总扣款不能超过本月工资、津贴和直播佣金总额");
  }
}

function buildPayrollRow_(headers, payroll) {
  const map = {
    "发薪日期": payroll.payDate || formatDateDDMMYYYYPayroll_(new Date()),
    "月份": normalizePayrollMonthText_(payroll.month),
    "公司": payroll.company,
    "工人编号": payroll.workerNo,
    "工人名字": payroll.workerName,
    "薪水类型": payroll.salaryType,
    "工作天数": Number(payroll.workDays) || 0,
    "日薪": Number(payroll.salaryRate) || 0,
    "月薪": Number(payroll.monthlySalary) || 0,
    "基本薪水": Number(payroll.basicSalary) || 0,
    "津贴": Number(payroll.allowance) || 0,
    "直播佣金": Number(payroll.liveCommission) || 0,
    "年终花红": Number(payroll.annualBonus) || 0,
    "缺席天数": Number(payroll.absenceDays) || 0,
    "缺席处理": payroll.absenceAction || "扣薪",
    "缺席应扣金额": Number(payroll.absenceExpectedAmount) || 0,
    "缺席扣款": Number(payroll.absenceDeduction) || 0,
    "支粮扣款": Number(payroll.advanceDeduction) || 0,
    "支粮扣款说明": payroll.advanceDeductionRemark || "",
    "支粮马来文说明": payroll.advanceDeductionMalayRemark || "",
    "准证扣款": Number(payroll.permitDeduction) || 0,
    "准证扣款说明": "",
    "准证马来文说明": "",
    "医疗扣款": 0,
    "欠款其他扣款": 0,
    "其他扣款说明": "",
    "其他马来文说明": "",
    "其他工资扣款": 0,
    "总扣款": Number(payroll.totalDeduction) || 0,
    "实发薪水": Number(payroll.netSalary) || 0,
    "欠款余额": Number(payroll.debtBalance) || 0,
    "扣款明细JSON": payroll.debtAllocationJson || "[]",
    "已打印": "否",
    "打印时间": "",
    "备注": payroll.remark || ""
  };

  return headers.map(header => Object.prototype.hasOwnProperty.call(map, header) ? map[header] : "");
}

function ensurePayrollSheet_() {
  const ss = db();
  let sh = ss.getSheetByName(SHEETS.PAYROLL);
  let changed = false;
  if (!sh) {
    sh = ss.insertSheet(SHEETS.PAYROLL);
    changed = true;
  }

  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, PAYROLL_HEADERS_V162_.length).setValues([PAYROLL_HEADERS_V162_]);
    changed = true;
  } else {
    const existingHeaders = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const missingHeaders = PAYROLL_HEADERS_V162_.filter(header => !existingHeaders.includes(header));
    if (missingHeaders.length) {
      sh.getRange(1, existingHeaders.length + 1, 1, missingHeaders.length).setValues([missingHeaders]);
      changed = true;
    }
  }

  if (changed) {
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight("bold").setBackground("#d9ead3");
    sh.setFrozenRows(1);
  }
  return sh;
}

function cleanupPayrollDuplicates_(sh) {
  const values = sh.getDataRange().getValues();
  if (values.length <= 2) return;

  const headers = values[0];
  const companyCol = headers.indexOf("公司");
  const monthCol = headers.indexOf("月份");
  const workerCol = headers.indexOf("工人编号");
  const nameCol = headers.indexOf("工人名字");
  if (monthCol < 0 || workerCol < 0) return;

  const latestRowByKey = {};
  for (let i = 1; i < values.length; i++) {
    const workerNo = String(values[i][workerCol] || "").trim();
    const workerName = nameCol >= 0 ? String(values[i][nameCol] || "").trim() : "";
    const month = normalizePayrollMonthText_(values[i][monthCol]);
    if (!workerNo || !month || !workerName) continue;
    const company = companyCol >= 0 ? String(values[i][companyCol] || "").trim() : "";
    latestRowByKey[company + "__" + workerNo + "__" + month] = i + 1;
  }

  const rowsToDelete = [];
  for (let i = 1; i < values.length; i++) {
    const workerNo = String(values[i][workerCol] || "").trim();
    const workerName = nameCol >= 0 ? String(values[i][nameCol] || "").trim() : "";
    const month = normalizePayrollMonthText_(values[i][monthCol]);
    if (!workerNo || !month || !workerName) continue;
    const company = companyCol >= 0 ? String(values[i][companyCol] || "").trim() : "";
    const key = company + "__" + workerNo + "__" + month;
    if (latestRowByKey[key] !== i + 1) rowsToDelete.push(i + 1);
  }

  rowsToDelete.sort((a, b) => b - a).forEach(row => sh.deleteRow(row));
}

function sortPayrollSheet_(sh) {
  const lastRow = sh.getLastRow();
  const lastColumn = sh.getLastColumn();
  if (lastRow <= 2) return;

  const headers = sh.getRange(1, 1, 1, lastColumn).getValues()[0];
  const companyCol = headers.indexOf("公司") + 1;
  const workerCol = headers.indexOf("工人编号") + 1;
  const monthCol = headers.indexOf("月份") + 1;
  if (!companyCol || !workerCol || !monthCol) return;

  sh.getRange(2, 1, lastRow - 1, lastColumn).sort([
    { column: companyCol, ascending: true },
    { column: workerCol, ascending: true },
    { column: monthCol, ascending: true }
  ]);
}

function normalizePayrollMonthText_(value) {
  if (!value) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "MM-yyyy");
  }

  const text = String(value).trim();
  let match = text.match(/^(\d{2})-(\d{4})$/);
  if (match) return match[1] + "-" + match[2];

  match = text.match(/^(\d{4})-(\d{2})/);
  if (match) return match[2] + "-" + match[1];

  const parsed = new Date(text);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, Session.getScriptTimeZone(), "MM-yyyy");
  }
  return text;
}

function normalizePayrollDateText_(value) {
  if (!value) return "";
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "dd-MM-yyyy");
  }

  const text = String(value).trim();
  if (/^\d{2}-\d{2}-\d{4}/.test(text)) return text.substring(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const parts = text.substring(0, 10).split("-");
    return parts[2] + "-" + parts[1] + "-" + parts[0];
  }
  return text;
}

function formatDateDDMMYYYYPayroll_(value) {
  return Utilities.formatDate(value, Session.getScriptTimeZone(), "dd-MM-yyyy");
}


function translatePayrollRemarks(remarks) {
  if (!Array.isArray(remarks)) return [];

  return remarks.map(value => {
    const text = String(value || "").trim();
    if (!text) return "";

    try {
      return LanguageApp.translate(text, "", "ms");
    } catch (error) {
      return text;
    }
  });
}
