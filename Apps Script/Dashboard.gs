/*************************************************
 * Lover Legend Workforce ERP
 * Dashboard.gs — V5.8 Enterprise Stable
 *************************************************/

const DASHBOARD_COMPANIES_ = [
  "Lover Legend Adenium",
  "Lover Legend Gardening"
];

function getDashboardSummary(monthKey) {
  const normalizedMonth = normalizePayrollMonthText_(monthKey);
  if (!/^\d{2}-\d{4}$/.test(normalizedMonth)) throw new Error("月份格式无效");

  const cacheKey = dashboardCacheKey_(normalizedMonth) + "_payroll_summary_v570";
  const cached = cacheRead_(cacheKey);
  if (cached) return cached;

  const workers = getWorkers();
  const resignedWorkers = getResignedWorkers();
  const advances = getAdvances();
  const payrolls = getPayrolls();
  const selectedMonthNumber = dashboardMonthNumber_(normalizedMonth);

  const monthPayrolls = payrolls.filter(item =>
    normalizePayrollMonthText_(item["月份"]) === normalizedMonth
  );

  const paidWorkerNos = {};
  monthPayrolls.forEach(item => {
    const no = String(item["工人编号"] || "").trim();
    if (no) paidWorkerNos[no] = true;
  });

  const workerCount = workers.length;
  const paidCount = workers.filter(worker => paidWorkerNos[String(worker["工人编号"] || "").trim()]).length;
  const unpaidCount = Math.max(0, workerCount - paidCount);
  const totalNet = sumField_(monthPayrolls, "实发薪水");
  const totalDeduction = sumField_(monthPayrolls, "总扣款");
  // V5.6：工资总数 = 已保存 Payroll 的实发 + 已保存总扣款。
  const totalGross = totalNet + totalDeduction;
  const payrollPercent = workerCount > 0 ? Math.round((paidCount / workerCount) * 100) : 0;

  let absenceDays = 0;
  advances.forEach(item => {
    if (String(item["项目"] || item["类型"] || "") !== "缺席") return;
    if (advanceMonthNumber_(item["日期时间"] || item["日期"] || item["扣款日期"]) === selectedMonthNumber) {
      absenceDays += 1;
    }
  });

  let absenceDeductDays = 0;
  let absenceWaivedDays = 0;

  monthPayrolls.forEach(item => {
    const days = Number(item["缺席天数"]) || 0;
    if (days <= 0) return;

    if (String(item["缺席处理"] || "扣薪") === "免扣") {
      absenceWaivedDays += days;
    } else {
      absenceDeductDays += days;
    }
  });

  // 尚未保存 Payroll 的缺席，不应默认当成“扣薪”。
  // 只有 Payroll 已保存后，才归类为扣薪或免扣。
  const processedAbsenceDays = absenceDeductDays + absenceWaivedDays;
  const absencePendingDays = Math.max(0, absenceDays - processedAbsenceDays);

  // V4.9 performance: calculate every worker debt in two passes instead of
  // scanning all Advance + Payroll rows again for each worker.
  // Formula is unchanged: 支粮/准证累计欠款 - 截至所选月份的 Payroll 已扣金额。
  const debtTotalsByWorker = {};
  workers.forEach(worker => {
    const no = String(worker["工人编号"] || "").trim();
    if (no) debtTotalsByWorker[no] = { "支粮": 0, "准证": 0 };
  });

  advances.forEach(item => {
    const no = String(item["工人编号"] || "").trim();
    if (!debtTotalsByWorker[no]) return;

    const itemMonth = advanceMonthNumber_(item["日期时间"] || item["日期"] || item["扣款日期"]);
    if (itemMonth && itemMonth > selectedMonthNumber) return;

    let type = String(item["项目"] || item["类型"] || "");
    if (type === "医疗" || type === "其他") type = "支粮";
    if (Object.prototype.hasOwnProperty.call(debtTotalsByWorker[no], type)) {
      debtTotalsByWorker[no][type] += Number(item["金额"]) || 0;
    }
  });

  payrolls.forEach(item => {
    const no = String(item["工人编号"] || "").trim();
    if (!debtTotalsByWorker[no]) return;
    if (dashboardMonthNumber_(item["月份"]) > selectedMonthNumber) return;

    debtTotalsByWorker[no]["支粮"] -= Number(item["支粮扣款"]) || 0;
    debtTotalsByWorker[no]["支粮"] -= Number(item["欠款其他扣款"]) || 0;
    debtTotalsByWorker[no]["支粮"] -= Number(item["医疗扣款"]) || 0;
    debtTotalsByWorker[no]["准证"] -= Number(item["准证扣款"]) || 0;
  });

  const debtByWorker = {};
  Object.keys(debtTotalsByWorker).forEach(no => {
    const totals = debtTotalsByWorker[no];
    debtByWorker[no] =
      Math.max(0, Number(totals["支粮"]) || 0) +
      Math.max(0, Number(totals["准证"]) || 0);
  });

  const companies = DASHBOARD_COMPANIES_.map(company => {
    const companyWorkers = workers.filter(worker => String(worker["公司"] || "") === company);
    const companyPayrolls = monthPayrolls.filter(item => String(item["公司"] || "") === company);
    return {
      company,
      workerCount: companyWorkers.length,
      netSalary: sumField_(companyPayrolls, "实发薪水"),
      debtBalance: companyWorkers.reduce((sum, worker) => {
        const no = String(worker["工人编号"] || "").trim();
        return sum + (Number(debtByWorker[no]) || 0);
      }, 0)
    };
  });

  const totalDebt = Object.keys(debtByWorker).reduce((sum, no) => sum + (Number(debtByWorker[no]) || 0), 0);
  // V5.6: resignation records use their own dd-mm-yyyy parser.
  // Do not reuse Advance date parsing here; Dashboard must reliably show a worker
  // who resigned in the selected month while keeping active-worker totals unchanged.
  const resignedThisMonth = resignedWorkers.filter(worker =>
    dashboardResignationMonthKey_(worker["离职日期"]) === normalizedMonth
  ).map(worker => ({
    workerNo: String(worker["工人编号"] || ""),
    name: String(worker["工人名字"] || ""),
    company: String(worker["公司"] || ""),
    resignDate: formatDateDDMMYYYY_(worker["离职日期"])
  }));

  return cacheWrite_(cacheKey, {
    month: normalizedMonth,
    workerCount,
    paidCount,
    unpaidCount,
    totalNet,
    totalDeduction,
    totalGross,
    payrollPercent,
    totalDebt,
    absenceDays,
    absenceDeductDays,
    absenceWaivedDays,
    absencePendingDays,
    resignedCount: resignedThisMonth.length,
    resignedWorkers: resignedThisMonth,
    companies,
    generatedAt: new Date().toISOString()
  }, 600);
}

function getWorkerOutstandingBalanceForDashboard_(workerNo, selectedMonthNumber, advances, payrolls) {
  const totals = { "支粮": 0, "准证": 0 };

  advances.forEach(item => {
    if (String(item["工人编号"] || "").trim() !== workerNo) return;
    const itemMonth = advanceMonthNumber_(item["日期时间"] || item["日期"] || item["扣款日期"]);
    if (itemMonth && itemMonth > selectedMonthNumber) return;

    let type = String(item["项目"] || item["类型"] || "");
    if (type === "医疗" || type === "其他") type = "支粮";
    if (Object.prototype.hasOwnProperty.call(totals, type)) totals[type] += Number(item["金额"]) || 0;
  });

  payrolls.forEach(item => {
    if (String(item["工人编号"] || "").trim() !== workerNo) return;
    if (dashboardMonthNumber_(item["月份"]) > selectedMonthNumber) return;
    totals["支粮"] -= Number(item["支粮扣款"]) || 0;
    totals["支粮"] -= Number(item["欠款其他扣款"]) || 0;
    totals["支粮"] -= Number(item["医疗扣款"]) || 0;
    totals["准证"] -= Number(item["准证扣款"]) || 0;
  });

  return Object.keys(totals).reduce((sum, type) => sum + Math.max(0, totals[type]), 0);
}

function dashboardResignationMonthKey_(value) {
  if (!value) return "";
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "MM-yyyy");
  }
  const text = String(value).trim();
  let match = text.match(/^(\d{2})[-\/](\d{2})[-\/](\d{4})$/);
  if (match) return match[2] + "-" + match[3];
  match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (match) return match[2] + "-" + match[1];
  return "";
}

function dashboardMonthNumber_(value) {
  const normalized = normalizePayrollMonthText_(value);
  const match = normalized.match(/^(\d{2})-(\d{4})$/);
  return match ? Number(match[2]) * 100 + Number(match[1]) : 0;
}

function advanceMonthNumber_(value) {
  const text = normalizeDateText_(value);
  const match = String(text || "").match(/^\d{2}-(\d{2})-(\d{4})$/);
  return match ? Number(match[2]) * 100 + Number(match[1]) : 0;
}

function sumField_(rows, field) {
  return rows.reduce((sum, row) => sum + (Number(row[field]) || 0), 0);
}


function getWorkforceSystemStatus_() {
  const issues = [];
  let workers = [], advances = [], payrolls = [], sheetConnected = false;
  try {
    const ss = db();
    const required = [SHEETS.WORKERS, SHEETS.ADVANCE, SHEETS.PAYROLL];
    required.forEach(name => { if (!ss.getSheetByName(name)) issues.push("缺少 Google Sheet 工作表：" + name); });
    sheetConnected = issues.length === 0;
    workers = getWorkers(); advances = getAdvances(); payrolls = getPayrolls();
  } catch (err) {
    issues.push("Google Sheet 无法读取：" + err.message);
  }
  const seen = {};
  workers.forEach(w => { const no=String(w["工人编号"]||"").trim(); if(!no) return; if(seen[no]) issues.push("工人编号重复："+no); seen[no]=true; });
  let missingPayDate = 0;
  payrolls.forEach(p => { if (!String(p["发薪日期"] || "").trim()) missingPayDate++; });
  if (missingPayDate) issues.push("Payroll 有 " + missingPayDate + " 笔记录缺少 Payment Date");
  return {
    level: issues.length ? "error" : "ok",
    issues: issues,
    sheetConnected: sheetConnected,
    workerCount: workers.length,
    advanceCount: advances.length,
    payrollCount: payrolls.length,
    resignedWorkerCount: getResignedWorkers().length,
    previousRevision: String(Math.max(0, (Number(getWorkforceDataRevision_()) || 0) - 1)),
    revision: getWorkforceDataRevision_(),
    checkedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"),
    version: "V5.8 Enterprise Stable",
    apiVersion: "5.8.0"
  };
}


/** V5.8: monthly worker financial history, including year-end archived rows. */
function getWorkerFinancialHistoryData_() {
  const ss = db();
  function historyValue(h,v) {
    if(h==='月份') return normalizePayrollMonthText_(v);
    if(h==='日期时间'||h==='日期') return normalizeDateText_(v);
    if(v instanceof Date) return Utilities.formatDate(v,Session.getScriptTimeZone(),'dd-MM-yyyy HH:mm:ss');
    return v;
  }
  function readCurrent(name) {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return [];
    const v = sh.getDataRange().getValues();
    const headers = v[0].map(x => String(x || '').trim());
    return v.slice(1).map(row => { const o = {}; headers.forEach((h,i)=>{if(h)o[h]=historyValue(h,row[i]);}); return o; });
  }
  function readArchive(name) {
    const sh = ss.getSheetByName('历史_' + name);
    if (!sh || sh.getLastRow() < 2) return [];
    const v = sh.getDataRange().getValues();
    const headers = v[0].slice(2).map(x => String(x || '').trim());
    return v.slice(1).map(row => { const o = { '归档年度': row[0] }; headers.forEach((h,i)=>{if(h)o[h]=historyValue(h,row[i+2]);}); return o; });
  }
  const advances = readCurrent(SHEETS.ADVANCE).concat(readArchive(SHEETS.ADVANCE));
  const payrolls = readCurrent(SHEETS.PAYROLL).concat(readArchive(SHEETS.PAYROLL));
  return { workers: getWorkers().concat(getResignedWorkers()), advances, payrolls };
}
