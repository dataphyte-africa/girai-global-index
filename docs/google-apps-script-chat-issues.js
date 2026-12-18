/**
 * Google Apps Script for GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL.
 *
 * Receives "Report issue" submissions from the GIRAI Assistant
 * (POST /api/chat/report) and appends one row per report.
 *
 * Setup (full steps in docs/AI-ASSISTANT-CHAT-HISTORY-AND-ISSUE-REPORTS.md):
 * 1. Create a NEW Google Sheet (keep it separate from the data-download sheet).
 * 2. Extensions → Apps Script → replace the editor contents with this file → Save.
 * 3. Deploy → New deployment → type "Web app".
 *    Execute as: Me | Who has access: Anyone
 * 4. Copy the web app URL (ends in /exec) into GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL.
 *
 * The "Chat issues" tab and its header row are created on the first report.
 * After editing this script, publish via Deploy → Manage deployments → Edit →
 * Version: New version, so the URL stays the same.
 */

var SHEET_NAME = "Chat issues";

var HEADERS = [
  "Timestamp (UTC)",
  "Category",
  "Description",
  "Page URL",
  "Chat ID",
  "Chat title",
  "Reported message role",
  "Reported message",
  "Transcript (recent turns)",
  "User agent",
];

var FIELDS = [
  "timestamp",
  "category",
  "description",
  "pageUrl",
  "chatId",
  "chatTitle",
  "reportedMessageRole",
  "reportedMessage",
  "transcript",
  "userAgent",
];

/** Google Sheets rejects cells longer than 50,000 characters. */
var MAX_CELL_CHARS = 49000;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Apps Script entry point
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var data = JSON.parse(e.postData.contents);
    lock.waitLock(10000);

    var sheet = getSheet();
    sheet.appendRow(
      FIELDS.map(function (field) {
        return toCell(data[field]);
      })
    );

    return json({ ok: true });
  } catch (error) {
    return json({ ok: false, error: String(error) });
  } finally {
    lock.releaseLock();
  }
}

function getSheet() {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight("bold");
  }
  return sheet;
}

/**
 * Plain-text cell value. Text starting with = + - @ would otherwise be
 * evaluated as a formula, so prefix it with an apostrophe.
 */
function toCell(value) {
  var text = value == null ? "" : String(value);
  if (text.length > MAX_CELL_CHARS) {
    text = text.slice(0, MAX_CELL_CHARS) + "…";
  }
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function json(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
    ContentService.MimeType.JSON
  );
}
