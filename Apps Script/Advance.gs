function addAdvance(item) {
  return withWorkforceWriteLock_(function() {
    return addAdvance_Unlocked_(item);
  });
}

function updateAdvance(item) {
  return withWorkforceWriteLock_(function() {
    return updateAdvance_Unlocked_(item);
  });
}


function deletePendingAbsence(row) {
  return withWorkforceWriteLock_(function() {
    const sh = db().getSheetByName(SHEETS.ADVANCE);
    const targetRow = Number(row);
    if (!Number.isInteger(targetRow) || targetRow < 2 || targetRow > sh.getLastRow()) {
      throw new Error("找不到要删除的缺席记录");
    }

    const values = sh.getRange(targetRow, 1, 1, 7).getValues()[0];
    const dateText = normalizeDateText_(values[0]);
    const company = String(values[1] || "").trim();
    const workerNo = String(values[2] || "").trim();
    const workerName = String(values[3] || "").trim();
    const type = normalizeAdvanceType_(values[4]);
    const amount = Number(values[5]) || 0;

    if (type !== "缺席") {
      throw new Error("只允许删除待处理的缺席记录");
    }

    const match = String(dateText || "").match(/^\d{2}-(\d{2})-(\d{4})$/);
    if (!match) throw new Error("缺席日期格式无效，无法安全删除");
    const month = match[1] + "-" + match[2];

    const processed = getPayrollAbsenceStatuses().some(function(item) {
      return String(item["公司"] || "").trim() === company &&
        String(item["工人编号"] || "").trim() === workerNo &&
        normalizePayrollMonthText_(item["月份"]) === month;
    });

    if (processed) {
      throw new Error("这笔缺席已经由 Payroll 处理，不能删除");
    }

    sh.deleteRow(targetRow);
    cacheRemove_(WORKFORCE_CACHE_KEYS_.ADVANCES);
    touchWorkforceDataRevision_();
    auditLog(
      "删除待处理缺席",
      workerNo + " - " + workerName + " - " + dateText + " - RM" + amount.toFixed(2)
    );

    return {
      success: true,
      row: targetRow,
      date: dateText,
      workerNo: workerNo,
      workerName: workerName,
      amount: amount
    };
  });
}

/*************************************************
 * Lover Legend Workforce ERP
 * Advance.gs — V5.7 Enterprise Stable
 *************************************************/

function getAdvanceLedger() {
  const ledger = getAdvances().map(item => ({
    ...item,
    "交易来源": "新增",
    "显示金额": Number(item["金额"]) || 0
  }));

  const payrolls = typeof getPayrolls === "function" ? getPayrolls() : [];

  payrolls.forEach(payroll => {
    let allocations = [];

    try {
      allocations = JSON.parse(String(payroll["扣款明细JSON"] || "[]"));
    } catch (error) {
      allocations = [];
    }

    if (Array.isArray(allocations) && allocations.length) {
      allocations.forEach(item => {
        const value = Number(item && item.deducted) || 0;
        if (value <= 0) return;

        const type = String(item.type || "支粮");
        const sourceRemark = String(item.remark || "").trim();
        const payrollMonth = String(payroll["月份"] || "");

        ledger.push({
          "日期时间": payroll["发薪日期"] || payrollMonthEndDate_(payrollMonth),
          "公司": payroll["公司"],
          "工人编号": payroll["工人编号"],
          "工人名字": payroll["工人名字"],
          "项目": type,
          "金额": -value,
          "显示金额": -value,
          "备注": "Payroll " + payrollMonth + " 扣回" +
            (sourceRemark ? " · " + sourceRemark : "") +
            " · 原欠款日期 " + String(item.date || ""),
          "交易来源": "Payroll",
          "原欠款记录": String(item.key || "")
        });
      });
      return;
    }

    // 兼容没有逐笔 JSON 的旧 Payroll。
    [
      [
        "支粮",
        Number(payroll["支粮扣款"] || 0) +
          Number(payroll["欠款其他扣款"] || 0) +
          Number(payroll["医疗扣款"] || 0)
      ],
      ["准证", payroll["准证扣款"]]
    ].forEach(([type, amount]) => {
      const value = Number(amount) || 0;
      if (value <= 0) return;

      ledger.push({
        "日期时间": payroll["发薪日期"] || payrollMonthEndDate_(payroll["月份"]),
        "公司": payroll["公司"],
        "工人编号": payroll["工人编号"],
        "工人名字": payroll["工人名字"],
        "项目": type,
        "金额": -value,
        "显示金额": -value,
        "备注": "Payroll " + payroll["月份"] + " 扣回" + payrollDeductionRemark_(payroll, type),
        "交易来源": "Payroll"
      });
    });
  });

  return ledger;
}

function payrollDeductionRemark_(payroll, type) {
  const map = {
    "支粮": payroll["支粮扣款说明"] || payroll["其他扣款说明"],
    "准证": ""
  };
  const text = String(map[type] || "").trim();
  return text ? " · " + text : "";
}

function addAdvance_Unlocked_(item) {
  item.type = normalizeAdvanceType_(item.type);
  validateAdvanceItem_(item);

  const amount = Number(item.amount);
  const sh = db().getSheetByName(SHEETS.ADVANCE);
  const values = sh.getDataRange().getValues();
  const duplicate = findDuplicateAdvance_(values, item);

  if (amount === 0 && duplicate) {
    const deletedRow = Number(duplicate.row);
    const originalAmount = Number(duplicate.amount) || 0;

    sh.deleteRow(deletedRow);
    cacheRemove_(WORKFORCE_CACHE_KEYS_.ADVANCES);
    touchWorkforceDataRevision_();

    auditLog(
      "删除错误欠款",
      item.workerNo + " - " + item.workerName +
      " - " + item.type +
      " - 原金额 RM" + originalAmount.toFixed(2) +
      " → RM0.00（删除）"
    );

    return {
      success: true,
      deleted: true,
      row: deletedRow,
      originalAmount: originalAmount
    };
  }

  if (amount === 0) {
    throw new Error("新欠款金额必须大于 RM 0.00");
  }

  if (duplicate) {
    const row = Number(duplicate.row);
    const updatedDate = String(item.deductDate).trim();

    sh.getRange(row, 1, 1, 7).setValues([[
      "",
      item.company,
      item.workerNo,
      item.workerName,
      item.type,
      amount,
      item.remark || ""
    ]]);
    writeDateTextCell_(sh, row, 1, updatedDate);

    cacheRemove_(WORKFORCE_CACHE_KEYS_.ADVANCES);
    touchWorkforceDataRevision_();
    auditLog("修改扣款", item.workerNo + " - " + item.workerName + " - " + item.type + " RM" + amount);

    return {
      success: true,
      duplicate: true,
      updated: true,
      row: row,
      record: {
        "日期时间": updatedDate, "公司": item.company, "工人编号": item.workerNo,
        "工人名字": item.workerName, "项目": item.type, "金额": amount,
        "备注": item.remark || "", "row": row, "交易来源": "新增", "显示金额": amount
      }
    };
  }

  const nextRow = sh.getLastRow() + 1;
  const newDate = String(item.deductDate).trim();
  sh.getRange(nextRow, 1, 1, 7).setValues([[
    "",
    item.company,
    item.workerNo,
    item.workerName,
    item.type,
    amount,
    item.remark || ""
  ]]);
  writeDateTextCell_(sh, nextRow, 1, newDate);

  cacheRemove_(WORKFORCE_CACHE_KEYS_.ADVANCES);
  touchWorkforceDataRevision_();
  auditLog("新增扣款", item.workerNo + " - " + item.workerName + " - " + item.type + " RM" + amount);

  return {
    success: true,
    duplicate: false,
    record: {
      "日期时间": newDate, "公司": item.company, "工人编号": item.workerNo,
      "工人名字": item.workerName, "项目": item.type, "金额": amount,
      "备注": item.remark || "", "row": nextRow, "交易来源": "新增", "显示金额": amount
    }
  };
}

function updateAdvance_Unlocked_(item) {
  item.type = normalizeAdvanceType_(item.type);
  validateAdvanceItem_(item);
  if (!item.row) throw new Error("找不到要修改的记录");

  const amount = Number(item.amount);
  const sh = db().getSheetByName(SHEETS.ADVANCE);
  const row = Number(item.row);

  // V3.3：修改已有记录为 RM0 = 删除这笔手误欠款。
  // 删除前读取原金额，AuditLog 永久保留修正轨迹。
  if (amount === 0) {
    const originalAmount = Number(sh.getRange(row, 6).getValue()) || 0;

    sh.deleteRow(row);
    cacheRemove_(WORKFORCE_CACHE_KEYS_.ADVANCES);
    touchWorkforceDataRevision_();

    auditLog(
      "删除错误欠款",
      item.workerNo + " - " + item.workerName +
      " - " + item.type +
      " - 原金额 RM" + originalAmount.toFixed(2) +
      " → RM0.00（删除）"
    );

    return {
      success: true,
      deleted: true,
      row: row,
      originalAmount: originalAmount
    };
  }

  sh.getRange(row, 1, 1, 7).setValues([[
    "",
    item.company,
    item.workerNo,
    item.workerName,
    item.type,
    amount,
    item.remark || ""
  ]]);
  writeDateTextCell_(sh, row, 1, item.deductDate);

  cacheRemove_(WORKFORCE_CACHE_KEYS_.ADVANCES);
  touchWorkforceDataRevision_();
  auditLog("修改扣款", item.workerNo + " - " + item.workerName + " - " + item.type + " RM" + amount);

  return {
    success: true,
    record: {
      "日期时间": String(item.deductDate).trim(), "公司": item.company, "工人编号": item.workerNo,
      "工人名字": item.workerName, "项目": item.type, "金额": amount,
      "备注": item.remark || "", "row": row, "交易来源": "新增", "显示金额": amount
    }
  };
}

function findDuplicateAdvance_(values, item) {
  const newDate = String(item.deductDate).trim();
  const newWorkerNo = String(item.workerNo).trim();
  const newType = String(item.type).trim();

  for (let i = 1; i < values.length; i++) {
    const rowDate = normalizeDateText_(values[i][0]);
    const rowWorkerNo = String(values[i][2] || "").trim();
    const rowType = String(values[i][4] || "").trim();

    if (rowDate === newDate && rowWorkerNo === newWorkerNo && rowType === newType) {
      return { row: i + 1, amount: Number(values[i][5]) || 0 };
    }
  }
  return null;
}

function validateAdvanceItem_(item) {
  if (!item.company) throw new Error("请选择公司");
  if (!item.workerNo) throw new Error("请选择工人");
  if (!item.workerName) throw new Error("请选择工人");
  if (!item.type) throw new Error("请选择项目");
  if (!item.deductDate) throw new Error("请选择日期");

  if (item.amount === "" || item.amount === null || item.amount === undefined) {
    throw new Error("请输入金额");
  }

  const amount = Number(item.amount);
  if (!Number.isFinite(amount)) throw new Error("金额格式不正确");
  if (amount < 0) throw new Error("金额不能小于 0");
}

function sortAdvanceSheet_(sh) {
  const lastRow = sh.getLastRow();
  const lastColumn = sh.getLastColumn();
  if (lastRow <= 2) return;

  sh.getRange(2, 1, lastRow - 1, lastColumn).sort([
    { column: 2, ascending: true },
    { column: 3, ascending: true },
    { column: 1, ascending: true }
  ]);
}

function payrollMonthEndDate_(monthValue) {
  const text = String(monthValue || "").trim();
  const match = text.match(/^(\d{2})-(\d{4})$/);
  if (!match) return text;
  const month = Number(match[1]);
  const year = Number(match[2]);
  const day = new Date(year, month, 0).getDate();
  return String(day).padStart(2, "0") + "-" + match[1] + "-" + match[2];
}

function normalizeDateText_(value) {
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

function normalizeAdvanceType_(type) {
  const text = String(type || "").trim();
  return text === "其他" || text === "医疗" ? "支粮" : text;
}
