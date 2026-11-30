/*************************************************
 * Lover Legend Workforce ERP
 * Audit.gs
 *************************************************/

function auditLog(action, detail) {
  const sh = db().getSheetByName(SHEETS.AUDIT);

  const nextRow = sh.getLastRow() + 1;
  const timestamp = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    "dd-MM-yyyy HH:mm:ss"
  );
  const range = sh.getRange(nextRow, 1, 1, 4);
  range.setNumberFormat("@");
  range.setValues([[
    timestamp,
    getCurrentUser_(),
    action,
    detail
  ]]);
}

function getCurrentUser_() {
  const email = Session.getActiveUser().getEmail();
  return email || "Unknown";
}