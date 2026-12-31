let dashboardRequestToken = 0;
let latestDashboardData = null;

const DASHBOARD_COMPANIES = [
  "Lover Legend Adenium",
  "Lover Legend Gardening"
];

const MAINTENANCE_JOB_KEY = "ll-workforce-maintenance-job-v360";
// V5.6: permanent, version-independent terminal notice history.
// Future upgrades must keep this key unchanged.
const MAINTENANCE_NOTICE_STORE_KEY = "ll-workforce-maintenance-terminal-notices";

function readMaintenanceNoticeStore() {
  try {
    const value = JSON.parse(localStorage.getItem(MAINTENANCE_NOTICE_STORE_KEY) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch (_) {
    return {};
  }
}

function writeMaintenanceNoticeStore(store) {
  try {
    localStorage.setItem(MAINTENANCE_NOTICE_STORE_KEY, JSON.stringify(store || {}));
  } catch (_) {}
}

function hasMaintenanceTerminalNoticeBeenShown(jobId) {
  if (!jobId) return false;
  const id = String(jobId);
  const store = readMaintenanceNoticeStore();
  if (store[id]) return true;

  // Migrate any older V3.x/V4.x one-time keys if they already acknowledged this Job.
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i) || "";
      if (
        key.startsWith("ll-workforce-maintenance-notice-") &&
        key.endsWith(":" + id) &&
        localStorage.getItem(key) === "1"
      ) {
        store[id] = Date.now();
        writeMaintenanceNoticeStore(store);
        return true;
      }
    }
  } catch (_) {}
  return false;
}

function markMaintenanceTerminalNoticeShown(jobId) {
  if (!jobId) return;
  const store = readMaintenanceNoticeStore();
  store[String(jobId)] = Date.now();

  // Keep only the latest 50 terminal Jobs.
  const ids = Object.keys(store).sort((a, b) => Number(store[b]) - Number(store[a]));
  ids.slice(50).forEach(id => delete store[id]);
  writeMaintenanceNoticeStore(store);
}

function clearMaintenanceTerminalNotice(jobId) {
  if (!jobId) return;
  const store = readMaintenanceNoticeStore();
  delete store[String(jobId)];
  writeMaintenanceNoticeStore(store);
}

let maintenanceJobPollTimer = null;
let maintenanceOperationActive = false;

document.addEventListener("DOMContentLoaded", () => {
  setupDashboardPeriod();
  document.getElementById("dashboardMonth").addEventListener("change", loadDashboard);
  document.getElementById("dashboardYear").addEventListener("change", loadDashboard);
  document.getElementById("exportDashboardExcelBtn").addEventListener("click", exportDashboardExcel);

  document.getElementById("yearlyBackupBtn").addEventListener("click", handleYearlyBackup);
  document.getElementById("restoreBackupBtn").addEventListener("click", () => {
    document.getElementById("restoreBackupFile").click();
  });
  document.getElementById("restoreBackupFile").addEventListener("change", handleRestoreBackup);

  document.getElementById("restorePayrollPayslipBtn").addEventListener("click", () => {
    document.getElementById("restorePayrollPayslipFile").click();
  });
  document.getElementById("restorePayrollPayslipFile").addEventListener(
    "change",
    handleRestorePayrollPayslip
  );

  document.getElementById("yearEndCloseBtn").addEventListener("click", handleYearEndClose);

  document.getElementById("yearEndRecoveryBtn").addEventListener("click",handleYearEndRecovery);
  refreshYearEndRecovery();
  resumeMaintenanceJob();
  window.addEventListener("beforeunload", event => {
    if (!maintenanceOperationActive) return;
    event.preventDefault();
    event.returnValue = "Backup / Restore / 年结仍在进行中。";
  });
  loadDashboard();
  loadDashboardSystemInfo();
});

function setupDashboardPeriod() {
  const now = new Date();
  const monthSelect = document.getElementById("dashboardMonth");
  const yearSelect = document.getElementById("dashboardYear");

  monthSelect.innerHTML = Array.from({ length: 12 }, (_, index) => {
    const value = String(index + 1).padStart(2, "0");
    return `<option value="${value}">${value}</option>`;
  }).join("");

  const startYear = 2025;
  const endYear = now.getFullYear() + 5;
  yearSelect.innerHTML = Array.from({ length: endYear - startYear + 1 }, (_, index) => {
    const year = startYear + index;
    return `<option value="${year}">${year}</option>`;
  }).join("");

  monthSelect.value = String(now.getMonth() + 1).padStart(2, "0");
  yearSelect.value = String(now.getFullYear());
}

async function loadDashboard() {
  const monthKey = getDashboardMonthKey();
  const token = ++dashboardRequestToken;

  const sessionCached = readDashboardBrowserCache(monthKey);
  const apiCached = typeof getApiCachedData === "function"
    ? getApiCachedData("getDashboardSummary", { month: monthKey })
    : null;
  const cached = sessionCached || apiCached;

  if (cached) {
    renderDashboard(cached);
    showStatus("status", "Dashboard 已显示，正在后台同步最新资料", true);
  } else {
    document.getElementById("dashboard").innerHTML =
      '<div class="dashboard-loading">正在载入资料...</div>';
    showStatus("status", "正在读取 Dashboard...", true);
  }

  try {
    const summary = cached && typeof refreshReadWithRetry_ === "function"
      ? await refreshReadWithRetry_("getDashboardSummary", { month: monthKey })
      : await api("getDashboardSummary", { month: monthKey });

    if (token !== dashboardRequestToken) return;

    writeDashboardBrowserCache(monthKey, summary);
    renderDashboard(summary);
    showStatus("status", summary.archived?"历史归档 · 只读":"Dashboard 已更新", true);
  } catch (error) {
    if (token !== dashboardRequestToken) return;

    if (cached) {
      showStatus(
        "status",
        "Dashboard 已显示最近成功资料；最新同步稍后再试",
        true
      );
      return;
    }

    showStatus("status", error.message, false);
    document.getElementById("dashboard").innerHTML =
      `<div class="dashboard-loading dashboard-error">${escapeDashboardHtml(error.message)}</div>`;
  }
}

function renderDashboard(data) {
  latestDashboardData = data || null;
  const container = document.getElementById("dashboard");
  const companies = Array.isArray(data?.companies) ? data.companies : [];

  const companyCards = DASHBOARD_COMPANIES.map(company => {
    const item = companies.find(row => row.company === company) || {};
    return `
      <article class="dashboard-card dashboard-company-card">
        <div class="dashboard-card-label">${escapeDashboardHtml(company)}</div>
        <div class="dashboard-company-row"><span>工人数</span><strong>${Number(item.workerCount) || 0}</strong></div>
        <div class="dashboard-company-row"><span>本月实发</span><strong>${formatDashboardCurrency(item.netSalary)}</strong></div>
        <div class="dashboard-company-row dashboard-debt-row"><span>欠款余额</span><strong>${formatDashboardCurrency(item.debtBalance)}</strong></div>
      </article>
    `;
  }).join("");

  const payrollPercent = Math.max(0, Math.min(100, Number(data?.payrollPercent) || 0));

  container.innerHTML = `
    <article class="dashboard-card dashboard-highlight dashboard-payroll-summary-card">
      <div class="dashboard-card-label">${escapeDashboardHtml(data?.month || getDashboardMonthKey())} · 两间公司本月工资总数</div>
      <div class="dashboard-big-money">${formatDashboardCurrency(data?.totalGross)}</div>
      <div class="dashboard-payroll-summary-row dashboard-payroll-deduction-row">
        <span>总共扣款</span><strong>${formatDashboardCurrency(data?.totalDeduction)}</strong>
      </div>
      <div class="dashboard-payroll-summary-row dashboard-payroll-net-row">
        <span>实发工资总数</span><strong>${formatDashboardCurrency(data?.totalNet)}</strong>
      </div>
    </article>

    <div class="dashboard-stat-row">
      <article class="dashboard-card dashboard-mini-card"><div class="dashboard-card-label">总工人数</div><div class="dashboard-big-number">${Number(data?.workerCount) || 0}</div></article>
      <article class="dashboard-card dashboard-mini-card"><div class="dashboard-card-label">已出粮</div><div class="dashboard-big-number dashboard-paid">${Number(data?.paidCount) || 0}</div></article>
      <article class="dashboard-card dashboard-mini-card"><div class="dashboard-card-label">未出粮</div><div class="dashboard-big-number dashboard-unpaid">${Number(data?.unpaidCount) || 0}</div></article>
    </div>

    ${companyCards}

    <article class="dashboard-card dashboard-debt-card">
      <div class="dashboard-card-label">全部欠款余额</div>
      <div class="dashboard-big-money dashboard-debt-money">${formatDashboardCurrency(data?.totalDebt)}</div>
      <div class="dashboard-card-note">支粮 · 准证</div>
    </article>

    <article class="dashboard-card">
      <div class="dashboard-card-label">本月 Payroll 进度</div>
      <div class="dashboard-progress-meta"><strong>${Number(data?.paidCount) || 0} / ${Number(data?.workerCount) || 0} 人</strong><strong>${payrollPercent}%</strong></div>
      <div class="dashboard-progress"><div class="dashboard-progress-bar" style="width:${payrollPercent}%"></div></div>
    </article>

    <article class="dashboard-card">
      <div class="dashboard-card-label">本月缺席</div>
      <div class="dashboard-big-number">${formatDashboardDay(data?.absenceDays)} 天</div>
      <div class="dashboard-absence-grid">
        <div><span>扣薪</span><strong>${formatDashboardDay(data?.absenceDeductDays)} 天</strong></div>
        <div><span>免扣</span><strong>${formatDashboardDay(data?.absenceWaivedDays)} 天</strong></div>
        <div><span>待处理</span><strong>${formatDashboardDay(data?.absencePendingDays)} 天</strong></div>
      </div>
    </article>
    ${Array.isArray(data?.resignedWorkers) && data.resignedWorkers.length ? `<article class="dashboard-card dashboard-resigned-card"><div class="dashboard-card-label">本月离职</div><div class="dashboard-big-number">${data.resignedWorkers.length} 人</div><div class="dashboard-resigned-list">${data.resignedWorkers.map(worker=>`<div class="dashboard-resigned-row"><strong>${escapeDashboardHtml(worker.workerNo)} · ${escapeDashboardHtml(worker.name)}</strong><span>${escapeDashboardHtml(worker.company)} · ${escapeDashboardHtml(worker.resignDate)}</span></div>`).join("")}</div></article>` : ""}
  `;
}

function getDashboardMonthKey() {
  return `${document.getElementById("dashboardMonth").value}-${document.getElementById("dashboardYear").value}`;
}

const DASHBOARD_BROWSER_CACHE_PREFIX = "ll-dashboard-v630-";
const DASHBOARD_BROWSER_CACHE_MAX_AGE = 12 * 60 * 60 * 1000;

function readDashboardBrowserCache(monthKey) {
  try {
    const raw = localStorage.getItem(DASHBOARD_BROWSER_CACHE_PREFIX + monthKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data) return null;
    if (Date.now() - Number(parsed.time || 0) > DASHBOARD_BROWSER_CACHE_MAX_AGE) {
      localStorage.removeItem(DASHBOARD_BROWSER_CACHE_PREFIX + monthKey);
      return null;
    }
    return parsed.data;
  } catch (_) {
    return null;
  }
}

function writeDashboardBrowserCache(monthKey, data) {
  try {
    localStorage.setItem(
      DASHBOARD_BROWSER_CACHE_PREFIX + monthKey,
      JSON.stringify({ data, time: Date.now() })
    );
  } catch (_) {}
}


async function exportDashboardExcel() {
  const data = latestDashboardData || readDashboardBrowserCache(getDashboardMonthKey());
  if (!data) {
    showStatus("status", "Dashboard 资料尚未载入，暂时无法导出 Excel", false);
    return;
  }

  const button = document.getElementById("exportDashboardExcelBtn");
  const originalText = button.textContent;
  try {
    button.disabled = true;
    button.textContent = "正在读取所有工人欠款并导出...";

    // V5.6: export every worker debt record (including cleared records),
    // while keeping Dashboard calculations untouched.
    const ledger = await refreshReadWithRetry_("getAdvanceLedger", {}, 900);
    const month = String(data.month || getDashboardMonthKey());
    const companies = Array.isArray(data.companies) ? data.companies : [];
    const now = new Date();

    const summaryRows = [
      ["Lover Legend Workforce ERP - Dashboard"],
      ["月份", month],
      ["导出日期", now],
      [],
      ["工资汇总", "数值"],
      ["两间公司本月工资总数", Number(data.totalGross) || 0],
      ["总共扣款", Number(data.totalDeduction) || 0],
      ["实发工资总数", Number(data.totalNet) || 0],
      [],
      ["Payroll 进度", "数值"],
      ["总工人数", Number(data.workerCount) || 0],
      ["已出粮", Number(data.paidCount) || 0],
      ["未出粮", Number(data.unpaidCount) || 0],
      ["Payroll 进度 %", Number(data.payrollPercent) || 0],
      [],
      ["公司", "工人数", "本月实发", "欠款余额"]
    ];

    companies.forEach(item => summaryRows.push([
      String(item.company || ""),
      Number(item.workerCount) || 0,
      Number(item.netSalary) || 0,
      Number(item.debtBalance) || 0
    ]));

    summaryRows.push(
      [],
      ["全部欠款余额", Number(data.totalDebt) || 0],
      [],
      ["本月缺席", "天数"],
      ["缺席总数", Number(data.absenceDays) || 0],
      ["扣薪", Number(data.absenceDeductDays) || 0],
      ["免扣", Number(data.absenceWaivedDays) || 0],
      ["待处理", Number(data.absencePendingDays) || 0], [], ["本月离职人数", Number(data.resignedCount) || 0]
    );

    const debtRows = buildDashboardDebtExportRows_(Array.isArray(ledger) ? ledger : [], month);
    const debtSheetRows = [
      ["全部工人欠款记录（截至 " + month + "）"],
      ["工人编号", "工人姓名", "公司", "项目", "欠款日期", "原欠款金额", "已清金额", "当前未清余额", "状态", "还款记录", "备注"],
      ...debtRows
    ];

    const summaryXml = dashboardExcelWorksheetXml_("Dashboard " + month, summaryRows, {
      moneyLabels: new Set(["两间公司本月工资总数", "总共扣款", "实发工资总数", "全部欠款余额"]),
      companies
    });
    const debtXml = dashboardExcelWorksheetXml_("欠款记录", debtSheetRows, {
      moneyColumns: new Set([5, 6, 7]),
      dateColumns: new Set([4]),
      headerRows: new Set([1])
    });

    const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="Default"><Alignment ss:Vertical="Center"/><Font ss:FontName="Arial" ss:Size="11"/></Style>
<Style ss:ID="Title"><Font ss:FontName="Arial" ss:Size="14" ss:Bold="1"/></Style>
<Style ss:ID="Header"><Font ss:FontName="Arial" ss:Size="11" ss:Bold="1"/></Style>
<Style ss:ID="Money"><NumberFormat ss:Format="#\\,##0.00"/></Style>
<Style ss:ID="Number"><NumberFormat ss:Format="0.##"/></Style>
<Style ss:ID="Date"><NumberFormat ss:Format="dd-mm-yyyy"/></Style>
</Styles>
${summaryXml}${debtXml}
</Workbook>`;

    const blob = new Blob(["\ufeff", xml], { type: "application/vnd.ms-excel;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Lover_Legend_Dashboard_${month}.xls`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showStatus("status", `Dashboard Excel 已导出（含 ${debtRows.length} 笔工人欠款记录）`, true);
  } catch (error) {
    showStatus("status", "Excel 导出失败：" + error.message, false);
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

function buildDashboardDebtExportRows_(ledger, monthKey) {
  const cutoff = dashboardExcelMonthNumber_(monthKey);
  const groups = new Map();

  (ledger || []).forEach((item, index) => {
    let type = String(item["项目"] || item["类型"] || "").trim();
    if (type === "缺席") return;
    if (type === "医疗" || type === "其他") type = "支粮";
    if (type !== "支粮" && type !== "准证") return;

    const amount = Number(item["显示金额"] ?? item["金额"]) || 0;
    if (!amount) return;
    const dateText = dashboardExcelNormalizeDate_(item["日期时间"] || item["日期"] || item["扣款日期"]);
    const dateMonth = dashboardExcelDateMonthNumber_(dateText);
    if (dateMonth && dateMonth > cutoff) return;

    const company = String(item["公司"] || "").trim();
    const workerNo = String(item["工人编号"] || "").trim();
    const workerName = String(item["工人名字"] || item["工人姓名"] || "").trim();
    const groupKey = [company, workerNo, workerName].join("__");
    if (!groups.has(groupKey)) groups.set(groupKey, { company, workerNo, workerName, borrows: [], payments: [] });
    const group = groups.get(groupKey);

    if (amount > 0 && String(item["交易来源"] || "新增") !== "Payroll") {
      const row = Number(item.row) || 0;
      const key = [dateText, type, amount.toFixed(2), row || index + 1].join("|");
      group.borrows.push({
        key,
        dateText,
        type,
        amount,
        remark: String(item["备注"] || "").trim(),
        payments: []
      });
    } else if (amount < 0 || String(item["交易来源"] || "") === "Payroll") {
      group.payments.push({
        dateText,
        type,
        amount: Math.abs(amount),
        originalKey: String(item["原欠款记录"] || "").trim(),
        remark: String(item["备注"] || "").trim()
      });
    }
  });

  const output = [];
  [...groups.values()]
    .sort((a, b) => a.company.localeCompare(b.company) || a.workerNo.localeCompare(b.workerNo, undefined, { numeric: true }))
    .forEach(group => {
      const byKey = new Map(group.borrows.map(b => [b.key, b]));
      const legacy = [];

      group.payments
        .sort((a, b) => dashboardExcelDateNumber_(a.dateText) - dashboardExcelDateNumber_(b.dateText))
        .forEach(payment => {
          if (payment.originalKey && byKey.has(payment.originalKey)) {
            byKey.get(payment.originalKey).payments.push({ ...payment });
          } else {
            legacy.push(payment);
          }
        });

      // Match old Payroll rows without per-record JSON exactly like Advance page:
      // oldest repayment first, newest open debt first.
      const allocationOrder = [...group.borrows].sort((a, b) =>
        dashboardExcelDateNumber_(b.dateText) - dashboardExcelDateNumber_(a.dateText)
      );
      legacy.forEach(payment => {
        let remainingPayment = payment.amount;
        allocationOrder.forEach(record => {
          if (remainingPayment <= 0) return;
          const alreadyPaid = record.payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
          const open = Math.max(0, record.amount - alreadyPaid);
          if (open <= 0) return;
          const applied = Math.min(open, remainingPayment);
          record.payments.push({ ...payment, amount: applied });
          remainingPayment -= applied;
        });
      });

      group.borrows
        .sort((a, b) => dashboardExcelDateNumber_(a.dateText) - dashboardExcelDateNumber_(b.dateText))
        .forEach(record => {
          const paid = Math.min(record.amount, record.payments.reduce((sum, p) => sum + Number(p.amount || 0), 0));
          const remaining = Math.max(0, record.amount - paid);
          const repayments = record.payments
            .sort((a, b) => dashboardExcelDateNumber_(a.dateText) - dashboardExcelDateNumber_(b.dateText))
            .map(p => `${p.dateText} -${dashboardExcelMoneyText_(p.amount)}`)
            .join("；");

          output.push([
            group.workerNo,
            group.workerName,
            group.company,
            record.type,
            dashboardExcelDateValue_(record.dateText),
            record.amount,
            paid,
            remaining,
            remaining > 0.005 ? "未清" : "已清",
            repayments,
            record.remark
          ]);
        });
    });

  return output;
}

function dashboardExcelWorksheetXml_(sheetName, rows, options = {}) {
  const moneyLabels = options.moneyLabels || new Set();
  const companies = options.companies || [];
  const moneyColumns = options.moneyColumns || new Set();
  const dateColumns = options.dateColumns || new Set();
  const headerRows = options.headerRows || new Set();

  const xmlRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, colIndex) => {
      let type = "String";
      let style = rowIndex === 0 ? "Title" : (headerRows.has(rowIndex) ? "Header" : "Default");
      let cellValue = value == null ? "" : value;

      if (value instanceof Date) {
        type = "DateTime";
        style = "Date";
        cellValue = dashboardExcelDateTime_(value);
      } else if (typeof value === "number") {
        type = "Number";
        const label = String(row[0] || "");
        const isCompanyMoney = rowIndex > 0 && companies.some(item => String(item.company || "") === label) && colIndex >= 2;
        const isMoney = moneyColumns.has(colIndex) || ((moneyLabels.has(label) && colIndex === 1) || isCompanyMoney);
        style = isMoney ? "Money" : "Number";
      } else if (!headerRows.size && (rowIndex === 4 || rowIndex === 9 || rowIndex === 15 || rowIndex === rows.length - 5)) {
        style = "Header";
      }

      return `<Cell ss:StyleID="${style}"><Data ss:Type="${type}">${escapeDashboardExcelXml_(cellValue)}</Data></Cell>`;
    }).join("");
    return `<Row>${cells}</Row>`;
  }).join("");

  const widths = dashboardExcelColumnWidths_(rows);
  const columns = widths.map(width => `<Column ss:AutoFitWidth="0" ss:Width="${width}"/>`).join("");
  return `<Worksheet ss:Name="${escapeDashboardExcelXml_(sheetName)}"><Table>${columns}${xmlRows}</Table></Worksheet>`;
}

function dashboardExcelMonthNumber_(value) {
  const match = String(value || "").trim().match(/^(\d{2})-(\d{4})$/);
  return match ? Number(match[2]) * 100 + Number(match[1]) : 0;
}

function dashboardExcelNormalizeDate_(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${String(value.getDate()).padStart(2, "0")}-${String(value.getMonth() + 1).padStart(2, "0")}-${value.getFullYear()}`;
  }
  const text = String(value || "").trim();
  let match = text.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  return text;
}

function dashboardExcelDateMonthNumber_(value) {
  const match = dashboardExcelNormalizeDate_(value).match(/^\d{2}-(\d{2})-(\d{4})$/);
  return match ? Number(match[2]) * 100 + Number(match[1]) : 0;
}

function dashboardExcelDateNumber_(value) {
  const match = dashboardExcelNormalizeDate_(value).match(/^(\d{2})-(\d{2})-(\d{4})$/);
  return match ? Number(match[3]) * 10000 + Number(match[2]) * 100 + Number(match[1]) : 0;
}

function dashboardExcelDateValue_(value) {
  const match = dashboardExcelNormalizeDate_(value).match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return String(value || "");
  return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function dashboardExcelMoneyText_(value) {
  return (Number(value) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dashboardExcelDateTime_(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T00:00:00.000`;
}

function dashboardExcelColumnWidths_(rows) {
  const maxColumns = rows.reduce((max, row) => Math.max(max, row.length), 1);
  return Array.from({ length: maxColumns }, (_, colIndex) => {
    let maxLength = 10;
    rows.forEach(row => {
      const value = row[colIndex];
      const text = value instanceof Date ? "dd-mm-yyyy" : String(value == null ? "" : value);
      const visualLength = Array.from(text).reduce((sum, char) => sum + (/[^\x00-\xff]/.test(char) ? 2 : 1), 0);
      maxLength = Math.max(maxLength, visualLength);
    });
    return Math.min(260, Math.max(75, maxLength * 7.2 + 18));
  });
}

function escapeDashboardExcelXml_(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatDashboardCurrency(value) {
  return "RM " + (Number(value) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDashboardDay(value) {
  const number = Number(value) || 0;
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

function escapeDashboardHtml(value) {
  return String(value || "").replace(/[&<>\"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '\"': "&quot;" }[char]));
}


async function handleYearlyBackup() {
  const year = Number(document.getElementById("dashboardYear").value);
  const button = document.getElementById("yearlyBackupBtn");

  try {
    button.disabled = true;
    button.textContent = "正在准备备份...";

    const jobId = beginMaintenanceJob("backup");
    showStatus("maintenanceStatus", "Backup 进行中 · 当前步骤：正在准备 Backup · 请勿关闭或 Refresh 页面", true);
    startMaintenanceJobPolling(jobId);
    const backup = await api("createYearlyBackup", { year, jobId });
    downloadBackupJson(backup);
    await finishMaintenanceJobFromServer(jobId);

    const verify = backup.verification || {};
    const months = Array.isArray(verify.payrollMonths)
      ? verify.payrollMonths.join(", ")
      : "-";

    showStatus(
      "maintenanceStatus",
      `✅ Backup 已完成 · Payroll ${Number(verify.payrollRows) || 0} 笔 · Payslip ${Number(verify.payslipRows) || 0} 笔 · ${backup.createdAt || ""}`,
      true
    );

    alert([
      "✅ Backup 已完成",
      `时间：${backup.createdAt || "-"}`,
      `Worker：${Number(verify.workerRows) || 0}`,
      `Advance：${Number(verify.advanceRows) || 0}`,
      `Payroll：${Number(verify.payrollRows) || 0}`,
      `Payslip：${Number(verify.payslipRows) || 0}`,
      `Payroll 月份：${months}`
    ].join("\n"));
  } catch (error) {
    await markCurrentMaintenanceFailure(error.message);
    showStatus("maintenanceStatus", "❌ Backup 失败：" + error.message, false);
    alert("❌ Backup 失败：" + error.message);
  } finally {
    button.disabled = false;
    button.textContent = "💾 手动备份 / Backup Now";
  }
}

async function handleRestoreBackup(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  if (!file) return;

  const button = document.getElementById("restoreBackupBtn");

  try {
    const text = await file.text();
    const backup = JSON.parse(text);

    const confirmed = confirm([
      "Restore 会覆盖目前的数据。",
      "",
      `Backup 时间：${backup.createdAt || "-"}`,
      "",
      "Restore 只恢复 Google Sheet 数据，不会改变网页程序、排版或计算公式。",
      "只有看到“✅ Restore 已完成并验证”才算真正成功。",
      "",
      "确定继续吗？"
    ].join("\n"));

    if (!confirmed) return;

    button.disabled = true;
    button.textContent = "正在恢复...";
    showStatus(
      "maintenanceStatus",
      "正在 Restore，请不要关闭页面……",
      true
    );

    const jobId = beginMaintenanceJob("restore");
    startMaintenanceJobPolling(jobId);
    const result = await api("restoreYearlyBackup", { backup, jobId });

    await finishMaintenanceJobFromServer(jobId);

    if (!result?.verified) {
      throw new Error("服务器没有返回 Restore 验证成功状态。");
    }

    if (typeof clearApiReadCache === "function") clearApiReadCache(["*"]);
    sessionStorage.clear();
    Object.keys(localStorage).filter(k=>k.startsWith(DASHBOARD_BROWSER_CACHE_PREFIX)).forEach(k=>localStorage.removeItem(k));

    const verify = result.verification || {};
    const months = Array.isArray(verify.payrollMonths)
      ? verify.payrollMonths.join(", ")
      : "-";

    showStatus(
      "maintenanceStatus",
      `✅ Restore 已完成并验证 · Payroll ${Number(verify.payrollRows) || 0} 笔 · ${result.backupCreatedAt || ""}`,
      true
    );

    alert([
      "✅ Restore 已完成并验证",
      `恢复来源：${result.backupCreatedAt || "-"}`,
      `Worker：${Number(verify.workerRows) || 0}`,
      `Advance：${Number(verify.advanceRows) || 0}`,
      `Payroll：${Number(verify.payrollRows) || 0}`,
      `Payslip：${Number(verify.payslipRows) || 0}`,
      `Payroll 月份：${months}`
    ].join("\n"));

    await loadDashboard();
  } catch (error) {
    const message = "❌ Restore 失败：" + error.message;
    showStatus("maintenanceStatus", message, false);
    alert(message);
  } finally {
    button.disabled = false;
    button.textContent = "♻ Restore / 恢复";
  }
}

async function handleRestorePayrollPayslip(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  if (!file) return;

  const button = document.getElementById("restorePayrollPayslipBtn");

  try {
    const text = await file.text();
    const backup = JSON.parse(text);

    const confirmed = confirm([
      "这是紧急修复工具。",
      "只恢复 Backup 内的 Payroll / Payslip 数据。",
      "不会覆盖 Worker、Advance / 欠款及其他当前资料。",
      "",
      `Backup 时间：${backup.createdAt || "-"}`,
      "",
      "确定继续吗？"
    ].join("\n"));

    if (!confirmed) return;

    button.disabled = true;
    button.textContent = "正在恢复 Payroll...";
    showStatus(
      "maintenanceStatus",
      "正在紧急恢复 Payroll / Payslip，请不要关闭页面……",
      true
    );

    const jobId = beginMaintenanceJob("payrollRestore");
    startMaintenanceJobPolling(jobId);
    const result = await api("restorePayrollPayslipBackup", { backup, jobId });

    if (!result?.verified) {
      throw new Error("服务器没有返回 Payroll / Payslip 验证成功状态。");
    }

    if (typeof clearApiReadCache === "function") clearApiReadCache(["*"]);
    sessionStorage.clear();

    const verify = result.verification || {};
    const months = Array.isArray(verify.payrollMonths)
      ? verify.payrollMonths.join(", ")
      : "-";

    showStatus(
      "maintenanceStatus",
      `✅ Payroll / Payslip 恢复完成并验证 · Payroll ${Number(verify.payrollRows) || 0} 笔`,
      true
    );

    alert([
      "✅ Payroll / Payslip 恢复完成并验证",
      `恢复来源：${result.backupCreatedAt || "-"}`,
      `Payroll：${Number(verify.payrollRows) || 0}`,
      `Payslip：${Number(verify.payslipRows) || 0}`,
      `Payroll 月份：${months}`
    ].join("\n"));

    await loadDashboard();
  } catch (error) {
    const message = "❌ Payroll / Payslip 恢复失败：" + error.message;
    showStatus("maintenanceStatus", message, false);
    alert(message);
  } finally {
    button.disabled = false;
    button.textContent = "🧾 恢复 Payroll / Payslip（紧急修复）";
  }
}

let pendingYearEndPreview = null;
function setYearEndBusy(busy) {
  maintenanceOperationActive=busy;
  document.querySelectorAll(".maintenance-actions button,#yearEndConfirmBtn,#yearEndCancelBtn").forEach(b=>b.disabled=busy);
}
async function handleYearEndClose() {
  if(maintenanceOperationActive)return;
  const year=Number(document.getElementById("dashboardYear").value);
  const panel=document.getElementById("yearEndPreview");
  pendingYearEndPreview=null;panel.hidden=true;
  try{
    setYearEndBusy(true);
    showStatus("maintenanceStatus","正在预览年结，尚未修改任何资料…",true);
    const p=await api("previewYearEndClose",{year});
    pendingYearEndPreview=p;
    const total=p.balances.reduce((s,b)=>s+b.advance+b.permit,0);
    panel.innerHTML=`<h3>${p.year} 年结预览 / Year-End Preview</h3>
      <p>归档指定年度；其他资料保留。下一年结转：<strong>${formatDashboardCurrency(total)}</strong>（${p.carriedDebtRecords} 笔）</p>
      <ul>${p.counts.map(c=>`<li>${escapeDashboardHtml(c.sheet)}：归档 ${c.archive} 笔 · 保留 ${c.retain} 笔</li>`).join("")}</ul>
      <div style="overflow-x:auto"><table style="width:100%;text-align:left"><thead><tr><th>工人</th><th>还欠支粮</th><th>还欠准证</th><th>合计</th></tr></thead><tbody>${p.balances.map(b=>`<tr><td>${escapeDashboardHtml(b.workerNo+" "+b.workerName)}</td><td>${formatDashboardCurrency(b.advance)}</td><td>${formatDashboardCurrency(b.permit)}</td><td>${formatDashboardCurrency(b.advance+b.permit)}</td></tr>`).join("")}</tbody></table></div>
      ${p.warnings.length?`<div class="status warn">${p.warnings.map(escapeDashboardHtml).join("；")}<br>请修正后重新预览。</div>`:""}
      <button id="yearEndDownloadBtn" class="btn secondary" type="button">下载结转前完整 Backup</button>
      <label><input id="yearEndBackupChecked" type="checkbox" disabled> 已确认 Backup 文件下载，并核对上述账目</label>
      <button id="yearEndConfirmBtn" class="btn danger" type="button" disabled>确认结转 ${p.year}</button>
      <button id="yearEndCancelBtn" class="btn secondary" type="button">取消</button>`;
    panel.hidden=false;
    const check=document.getElementById("yearEndBackupChecked"), confirmBtn=document.getElementById("yearEndConfirmBtn");
    document.getElementById("yearEndDownloadBtn").onclick=()=>{downloadBackupJson(p.backup);check.disabled=false;};
    check.onchange=()=>{confirmBtn.disabled=!check.checked||p.warnings.length>0;};
    confirmBtn.onclick=confirmYearEndClose;
    document.getElementById("yearEndCancelBtn").onclick=()=>{pendingYearEndPreview=null;panel.hidden=true;};
    showStatus("maintenanceStatus","预览完成，尚未修改 Google Sheet。",true);
  }catch(e){showStatus("maintenanceStatus",e.message,false);await refreshYearEndRecovery();}
  finally{setYearEndBusy(false);const b=document.getElementById("yearEndConfirmBtn");if(b)b.disabled=true;}
}
async function confirmYearEndClose(){
  const p=pendingYearEndPreview;
  if(!p||p.warnings.length||!document.getElementById("yearEndBackupChecked").checked||maintenanceOperationActive)return;
  const required="CLOSE "+p.year;
  if(String(prompt("确认已下载完整 Backup，并完成本年度工资？请输入："+required)||"").trim()!==required)return;
  try{
    setYearEndBusy(true);
    showStatus("maintenanceStatus","正在执行年结及验证，请勿关闭页面…",true);
    const result=await api("yearEndClose",{year:p.year,confirmation:required,token:p.token});
    pendingYearEndPreview=null;document.getElementById("yearEndPreview").hidden=true;
    sessionStorage.clear();
    document.getElementById("dashboardYear").value=String(result.newYear);
    document.getElementById("dashboardMonth").value="01";
    showStatus("maintenanceStatus",`${p.year} 年结完成并验证，已结转 ${result.carriedDebtRecords} 笔未还欠款。历史资料仍可查询。`,true);
    await loadDashboard();
  }catch(e){pendingYearEndPreview=null;document.getElementById("yearEndPreview").hidden=true;showStatus("maintenanceStatus",e.message,false);await refreshYearEndRecovery();}
  finally{setYearEndBusy(false);}
}
async function refreshYearEndRecovery(){
  try{
    const s=await api("getYearEndCloseStatus",{});
    document.getElementById("yearEndRecoveryBtn").hidden=!s.pending;
    if(s.pending)showStatus("maintenanceStatus","检测到未完成的年结。请先恢复，再进行其他操作。",false);
  }catch(_){}
}
async function handleYearEndRecovery(){
  if(maintenanceOperationActive||prompt("恢复会撤销未完成的年结。请输入 RECOVER")!=="RECOVER")return;
  try{setYearEndBusy(true);const r=await api("recoverPendingYearEndClose",{confirmation:"RECOVER"});showStatus("maintenanceStatus",r.recovered?"年结恢复并验证完成。":"没有待恢复的年结。",true);await loadDashboard();}
  catch(e){showStatus("maintenanceStatus",e.message,false);}
  finally{setYearEndBusy(false);await refreshYearEndRecovery();}
}

function downloadBackupJson(backup) {
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Kuala_Lumpur",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(now).map(p=>[p.type,p.value]));
  const filename = `Lover Legend Workforce Backup_${parts.year}-${parts.month}-${parts.day}_V${window.LL_CONFIG?.VERSION || "6.3"}_${parts.hour}-${parts.minute}-${parts.second}.json`;

  const blob = new Blob(
    [JSON.stringify(backup, null, 2)],
    { type: "application/json;charset=utf-8" }
  );

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


function createMaintenanceJobId(type) {
  return `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function beginMaintenanceJob(type) {
  const job = { jobId: createMaintenanceJobId(type), type, status: "running", step: "正在连接服务器", startedAt: new Date().toISOString() };
  clearMaintenanceTerminalNotice(job.jobId);
  localStorage.setItem(MAINTENANCE_JOB_KEY, JSON.stringify(job));
  maintenanceOperationActive = true;
  return job.jobId;
}

function readLocalMaintenanceJob() {
  try { return JSON.parse(localStorage.getItem(MAINTENANCE_JOB_KEY) || "null"); } catch (_) { return null; }
}

function writeLocalMaintenanceJob(job) {
  if (!job) return;
  localStorage.setItem(MAINTENANCE_JOB_KEY, JSON.stringify(job));
  maintenanceOperationActive = job.status === "running";
}

function maintenanceTypeLabel(type) {
  if (type === "backup") return "Backup";
  if (type === "payrollRestore") return "Payroll / Payslip Restore";
  return "Restore";
}

function renderMaintenanceJob(job, alertTerminal) {
  if (!job) return;

  writeLocalMaintenanceJob(job);
  const label = maintenanceTypeLabel(job.type);

  if (job.status === "running") {
    showStatus(
      "maintenanceStatus",
      `${label} 进行中 · 当前步骤：${job.step || "处理中"} · 请勿关闭或 Refresh 页面`,
      true
    );
    return;
  }

  stopMaintenanceJobPolling();

  const alreadyShown = hasMaintenanceTerminalNoticeBeenShown(job.jobId);

  if (job.status === "success") {
    const msg =
      `✅ ${label} 成功 · ${job.step || "已完成"}` +
      `${job.completedAt ? " · " + job.completedAt : ""}`;

    showStatus("maintenanceStatus", msg, true);

    // V3.8：成功/失败只弹一次。
    // Job 状态仍保留；重新进入 Dashboard 只显示状态条，不再重复 alert。
    if (alertTerminal && !alreadyShown) {
      markMaintenanceTerminalNoticeShown(job.jobId);
      alert(msg);
    }
  } else if (job.status === "failed") {
    const msg =
      `❌ ${label} 失败 · ${job.step || "处理失败"}` +
      `${job.error ? "\n原因：" + job.error : ""}`;

    showStatus("maintenanceStatus", msg.replace("\n", " · "), false);

    if (alertTerminal && !alreadyShown) {
      markMaintenanceTerminalNoticeShown(job.jobId);
      alert(msg);
    }
  }
}
async function fetchMaintenanceJob(jobId) {
  if (!jobId) return null;
  try { return await api("getMaintenanceJob", { jobId }, { forceRefresh: true }); } catch (_) { return null; }
}

function startMaintenanceJobPolling(jobId, alertTerminalOnFinish = false) {
  stopMaintenanceJobPolling();
  maintenanceOperationActive = true;
  maintenanceJobPollTimer = setInterval(async () => {
    const job = await fetchMaintenanceJob(jobId);
    if (!job) return;

    const terminal = job.status === "success" || job.status === "failed";
    renderMaintenanceJob(job, Boolean(alertTerminalOnFinish && terminal));

    if (terminal) {
      stopMaintenanceJobPolling();
    }
  }, 2500);
}

function stopMaintenanceJobPolling() {
  if (maintenanceJobPollTimer) clearInterval(maintenanceJobPollTimer);
  maintenanceJobPollTimer = null;
  maintenanceOperationActive = false;
}

async function finishMaintenanceJobFromServer(jobId) {
  const job = await fetchMaintenanceJob(jobId);

  if (job) {
    renderMaintenanceJob(job, false);

    // The initiating Backup / Restore handler already shows its own final
    // success/failure message. Mark this terminal Job as acknowledged so
    // reopening Dashboard does not show the same alert again.
    if (job.status === "success" || job.status === "failed") {
      markMaintenanceTerminalNoticeShown(job.jobId);
    }
  } else {
    stopMaintenanceJobPolling();
  }
}

async function markCurrentMaintenanceFailure(message) {
  const local = readLocalMaintenanceJob();
  if (!local || local.status !== "running") return;
  const server = await fetchMaintenanceJob(local.jobId);
  if (server) renderMaintenanceJob(server, false);
  else renderMaintenanceJob(Object.assign({}, local, { status: "failed", step: "请求失败", error: message }), false);
}

async function resumeMaintenanceJob() {
  const local = readLocalMaintenanceJob();
  if (!local || !local.jobId) return;

  const server = await fetchMaintenanceJob(local.jobId);
  const job = server || local;

  // Reopening Dashboard with an already-completed Job restores the status line only.
  // A historical terminal Job must never pop up again.
  renderMaintenanceJob(job, false);

  if (job.status === "running") {
    startMaintenanceJobPolling(job.jobId, true);
  }
}


async function loadDashboardSystemInfo() {
  const box = document.getElementById("systemInfo");
  if (!box) return;
  try {
    const data = await api("getSystemStatus", {}, { forceRefresh: true });
    const rows = [
      ["版本", "V6.3 Enterprise Stable"],
      ["API 版本", String(data?.apiVersion || "未知")],
      ["Revision（上次 → 当前）", `${data?.previousRevision ?? "-"} → ${data?.revision ?? "-"}`],
      ["储存方式", "Google Sheet 自动同步"],
      ["Google Sheet", data?.sheetConnected ? "已连接 Google Web App" : "连接异常"],
      ["工人数", String(data?.workerCount ?? "-")],
      ["Payroll 记录", String(data?.payrollCount ?? "-")],
      ["欠款记录", String(data?.advanceCount ?? "-")],
      ["检查时间", String(data?.checkedAt || "-")]
    ];
    box.innerHTML = rows.map(([k,v]) => `<div class="system-info-row"><span>${k}</span><strong>${v}</strong></div>`).join("");
  } catch (_) {
    box.innerHTML = `<div class="system-info-row"><span>版本</span><strong>V6.3 Enterprise Stable</strong></div><div class="system-info-row"><span>API 版本</span><strong>未确认</strong></div><div class="system-info-row"><span>Google Sheet</span><strong>连接异常</strong></div>`;
  }
}
