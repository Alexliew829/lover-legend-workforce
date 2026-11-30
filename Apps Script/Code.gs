function autoResizeWorkforceSheets() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  const sheetNames = [
    "工人资料",
    "支粮费用",
    "Payroll",
    "Payslip",
    "AuditLog"
  ];

  sheetNames.forEach(name => {
    const sh = ss.getSheetByName(name);

    if (!sh) {
      Logger.log("找不到工作表：" + name);
      return;
    }

    const lastColumn = sh.getLastColumn();

    Logger.log(name + "：共有 " + lastColumn + " 栏");

    if (lastColumn > 0) {
      sh.autoResizeColumns(1, lastColumn);
    }
  });

  Logger.log("所有有资料的工作表栏宽已自动调整");
}