function addWorker(worker) {
  return withWorkforceWriteLock_(function() {
    return addWorker_Unlocked_(worker);
  });
}

function updateWorkerByNo(worker) {
  return withWorkforceWriteLock_(function() {
    return updateWorkerByNo_Unlocked_(worker);
  });
}

function resignWorker(workerNo, workerName, resignDate) {
  return withWorkforceWriteLock_(function() {
    return resignWorker_Unlocked_(workerNo, workerName, resignDate);
  });
}

/*************************************************
 * Lover Legend Workforce ERP
 * Worker.gs
 *************************************************/

function getWorkers() {
  const cached = cacheRead_(WORKFORCE_CACHE_KEYS_.WORKERS);
  if (cached) return cached;

  const sh = db().getSheetByName(SHEETS.WORKERS);
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];

  const headers = values[0];

  const workers = values.slice(1).map((row, index) => {
    const obj = {};

    headers.forEach((h, i) => {
      if (h === "入职日期" || h === "离职日期") {
        obj[h] = formatDateDDMMYYYY_(row[i]);
      } else {
        obj[h] = row[i];
      }
    });

    obj.row = index + 2;
    return obj;
  }).filter(r => r["工人名字"] && r["状态"] !== "离职")
    .sort((a, b) => String(a["工人编号"] || "").localeCompare(String(b["工人编号"] || ""), undefined, { numeric: true }));

  return cacheWrite_(WORKFORCE_CACHE_KEYS_.WORKERS, workers);
}

function getResignedWorkers() {
  const sh = db().getSheetByName(SHEETS.WORKERS);
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0];
  const resigned = values.slice(1).map((row, index) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (h === "入职日期" || h === "离职日期") ? formatDateDDMMYYYY_(row[i]) : row[i]; });
    obj.row = index + 2;
    return obj;
  }).filter(r => r["工人名字"] && String(r["状态"] || "").trim() === "离职");

  // V5.6 compatibility: V5.4 already allowed resignation but did not store a resignation date.
  // For those historical rows only, read the date from the existing AuditLog; do not invent a date.
  const missing = resigned.filter(r => !String(r["离职日期"] || "").trim());
  if (missing.length) {
    const auditSheet = db().getSheetByName(SHEETS.AUDIT);
    const auditValues = auditSheet ? auditSheet.getDataRange().getValues() : [];
    missing.forEach(worker => {
      const no = String(worker["工人编号"] || "").trim();
      for (let i = auditValues.length - 1; i >= 1; i--) {
        if (String(auditValues[i][2] || "").trim() !== "办理离职") continue;
        if (!String(auditValues[i][3] || "").includes(no)) continue;
        const stamp = String(auditValues[i][0] || "").trim();
        const match = stamp.match(/^(\d{2}-\d{2}-\d{4})/);
        if (match) worker["离职日期"] = match[1];
        break;
      }
    });
  }
  return resigned.sort((a, b) => String(b["离职日期"] || "").localeCompare(String(a["离职日期"] || "")));
}

function addWorker_Unlocked_(worker) {
  if (!worker.company) throw new Error("请选择公司");

  if (worker.workerNo) {
    throw new Error("新增工人不能自订工人编号");
  }

  if (!worker.name) throw new Error("请输入工人名字");
  if (worker.name.length > 30) throw new Error("工人名字不能超过30个字");
  if (!worker.salaryType) throw new Error("请选择薪水类型");

  const sh = db().getSheetByName(SHEETS.WORKERS);
  const values = sh.getDataRange().getValues();

  for (let i = 1; i < values.length; i++) {
    const company = String(values[i][1]).trim();
    const name = String(values[i][2]).trim().toUpperCase();
    const status = String(values[i][9]).trim();

    if (
      company === worker.company.trim() &&
      name === worker.name.trim().toUpperCase() &&
      status !== "离职"
    ) {
      throw new Error("这个工人已经存在");
    }
  }

  const workerNo = generateWorkerNo_(values);

  const nextRow = sh.getLastRow() + 1;
  sh.getRange(nextRow, 1, 1, 11).setValues([[
    workerNo,
    worker.company,
    worker.name,
    worker.phone || "",
    worker.ic || "",
    worker.salaryType,
    Number(worker.dailySalary) || "",
    Number(worker.monthlySalary) || "",
    "",
    "在职",
    worker.remark || ""
  ]]);
  const savedJoinDate = writeDateTextCell_(sh, nextRow, 9, worker.joinDate);

  cacheRemove_([WORKFORCE_CACHE_KEYS_.WORKERS, WORKFORCE_CACHE_KEYS_.ADVANCES]);
  touchWorkforceDataRevision_();
  auditLog("新增工人", workerNo + " - " + worker.name);
  return {
    success: true,
    workerNo: workerNo,
    record: {
      "工人编号": workerNo, "公司": worker.company, "工人名字": worker.name,
      "电话": worker.phone || "", "IC / Passport": worker.ic || "",
      "薪水类型": worker.salaryType,
      "日薪": Number(worker.dailySalary) || "", "月薪": Number(worker.monthlySalary) || "",
      "入职日期": savedJoinDate, "状态": "在职", "备注": worker.remark || ""
    }
  };
}

function updateWorkerByNo_Unlocked_(worker) {
  if (!worker.workerNo) throw new Error("缺少工人编号");

  const sh = db().getSheetByName(SHEETS.WORKERS);
  const values = sh.getDataRange().getValues();

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === String(worker.workerNo).trim()) {
      sh.getRange(i + 1, 2, 1, 10).setValues([[
        worker.company,
        worker.name,
        worker.phone || "",
        worker.ic || "",
        worker.salaryType,
        Number(worker.dailySalary) || "",
        Number(worker.monthlySalary) || "",
        "",
        worker.status || "在职",
        worker.remark || ""
      ]]);
      const savedJoinDate = writeDateTextCell_(sh, i + 1, 9, worker.joinDate);

      cacheRemove_([WORKFORCE_CACHE_KEYS_.WORKERS, WORKFORCE_CACHE_KEYS_.ADVANCES]);
      touchWorkforceDataRevision_();
      auditLog("修改工人", worker.workerNo + " - " + worker.name);
      return {
        success: true,
        record: {
          "工人编号": worker.workerNo, "公司": worker.company, "工人名字": worker.name,
          "电话": worker.phone || "", "IC / Passport": worker.ic || "",
          "薪水类型": worker.salaryType,
          "日薪": Number(worker.dailySalary) || "", "月薪": Number(worker.monthlySalary) || "",
          "入职日期": savedJoinDate, "状态": worker.status || "在职", "备注": worker.remark || ""
        }
      };
    }
  }

  throw new Error("找不到工人：" + worker.workerNo);
}

function resignWorker_Unlocked_(workerNo, workerName, resignDate) {
  const sh = db().getSheetByName(SHEETS.WORKERS);
  const values = sh.getDataRange().getValues();
  if (!values.length) throw new Error("工人资料表为空");
  let headers = values[0].map(v => String(v || "").trim());
  let resignDateCol = headers.indexOf("离职日期") + 1;
  if (!resignDateCol) { resignDateCol = headers.length + 1; sh.getRange(1, resignDateCol).setValue("离职日期"); }
  const normalizedDate = normalizeWorkerDateText_(resignDate || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy"));
  if (!/^\d{2}-\d{2}-\d{4}$/.test(normalizedDate)) throw new Error("离职日期格式无效");
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === String(workerNo).trim()) {
      sh.getRange(i + 1, 10).setValue("离职");
      writeDateTextCell_(sh, i + 1, resignDateCol, normalizedDate);
      cacheRemove_([WORKFORCE_CACHE_KEYS_.WORKERS, WORKFORCE_CACHE_KEYS_.ADVANCES]);
      touchWorkforceDataRevision_();
      auditLog("办理离职", workerNo + " - " + workerName + " - " + normalizedDate);
      return { success: true, workerNo: workerNo, resignDate: normalizedDate };
    }
  }
  throw new Error("找不到工人：" + workerNo);
}

function generateWorkerNo_(values) {
  let maxNo = 0;

  for (let i = 1; i < values.length; i++) {
    const no = String(values[i][0] || "").trim();

    if (/^W\d{4}$/.test(no)) {
      const num = Number(no.replace("W", ""));
      if (num > maxNo) maxNo = num;
    }
  }

  return "W" + String(maxNo + 1).padStart(4, "0");
}

function formatDateDDMMYYYY_(value) {
  if (!value) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "dd-MM-yyyy");
  }

  return normalizeWorkerDateText_(value);
}

function normalizeWorkerDateText_(value) {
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