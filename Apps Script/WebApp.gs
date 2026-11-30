function doGet(e) {
  return jsonOutput({
    success: true,
    message: "LL Workforce API V5.8 Enterprise Stable Running",
    version: "5.8.0"
  });
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents || "{}");
    const action = data.action;
    if (action === "getWorkers") {
      return jsonOutput({ success: true, data: getWorkers() });
    }

    if (action === "getResignedWorkers") {
      return jsonOutput({ success: true, data: getResignedWorkers() });
    }

    if (action === "addWorker") {
      return jsonOutput({ success: true, data: addWorker(data.worker), message: "工人已新增" });
    }

    if (action === "updateWorkerByNo") {
      return jsonOutput({ success: true, data: updateWorkerByNo(data.worker), message: "工人资料已更新" });
    }

    if (action === "resignWorker") {
      return jsonOutput({ success: true, data: resignWorker(data.workerNo, data.workerName, data.resignDate), message: "工人已离职" });
    }


    if (action === "getAdvanceBootstrap") {
      return jsonOutput({
        success: true,
        data: {
          workers: getWorkers(),
          advances: getAdvances(),
          payrollAbsenceStatuses: getPayrollAbsenceStatuses()
        }
      });
    }

    if (action === "getWorkerFinancialHistory") {
      return jsonOutput({ success: true, data: getWorkerFinancialHistoryData_() });
    }

    if (action === "getDashboardSummary") {
      return jsonOutput({ success: true, data: getDashboardSummary(data.month) });
    }

    if (action === "getSystemStatus") {
      return jsonOutput({ success: true, data: getWorkforceSystemStatus_() });
    }

    if (action === "getAdvances") {
      return jsonOutput({ success: true, data: getAdvances() });
    }

    if (action === "getAdvanceLedger") {
      return jsonOutput({ success: true, data: getAdvanceLedger() });
    }

    if (action === "addAdvance") {
      return jsonOutput({ success: true, data: addAdvance(data.item) });
    }

    if (action === "updateAdvance") {
      return jsonOutput({ success: true, data: updateAdvance(data.item) });
    }

    if (action === "deletePendingAbsence") {
      return jsonOutput({ success: true, data: deletePendingAbsence(data.row) });
    }

    if (action === "getPayrolls") {
      return jsonOutput({ success: true, data: getPayrolls() });
    }

    if (action === "getPayrollAbsenceStatuses") {
      return jsonOutput({ success: true, data: getPayrollAbsenceStatuses() });
    }

    if (action === "getPayrollBootstrap") {
      return jsonOutput({
        success: true,
        data: {
          workers: getWorkers(),
          advances: getAdvances(),
          payrolls: getPayrolls()
        }
      });
    }

    if (action === "getPayrollData") {
      return jsonOutput({
        success: true,
        data: { advances: getAdvances(), payrolls: getPayrolls() }
      });
    }


    if (action === "clearCache") {
      return jsonOutput({ success: true, data: clearWorkforceCache_() });
    }

    if (action === "autoResizeAllSheets") {
      autoResizeWorkforceSheets_();
      return jsonOutput({ success: true, data: true });
    }

    if (action === "translatePayrollRemarks") {
      return jsonOutput({
        success: true,
        data: translatePayrollRemarks(data.remarks || [])
      });
    }

    if (action === "savePayroll") {
      return jsonOutput({ success: true, data: savePayroll(data.payroll) });
    }

    if (action === "deletePayroll") {
      return jsonOutput({ success: true, data: deletePayroll(data.key) });
    }

    if (action === "updatePayrollPaymentDate") {
      return jsonOutput({ success: true, data: updatePayrollPaymentDate(data.key, data.payDate) });
    }

    if (action === "markPayrollPrinted") {
      return jsonOutput({ success: true, data: markPayrollPrinted(data.key) });
    }


    if (action === "getMaintenanceJob") {
      return jsonOutput({ success: true, data: getWorkforceMaintenanceJob(data.jobId) });
    }

    if (action === "createYearlyBackup") {
      return jsonOutput({ success: true, data: createYearlyBackupWithJob(data.year, data.jobId) });
    }

    if (action === "restoreYearlyBackup") {
      return jsonOutput({ success: true, data: restoreYearlyBackup(data.backup, data.jobId) });
    }

    if (action === "restorePayrollPayslipBackup") {
      return jsonOutput({
        success: true,
        data: restorePayrollPayslipBackup(data.backup, data.jobId)
      });
    }

    if (action === "yearEndClose") {
      return jsonOutput({
        success: true,
        data: yearEndClose(data.year, data.confirmation)
      });
    }

    return jsonOutput({
      success: false,
      message: "Unknown action: " + action
    });
  } catch (err) {
    return jsonOutput({
      success: false,
      message: err.message
    });
  }
}

function jsonOutput(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
