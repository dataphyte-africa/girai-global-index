/**
 * GIRAI — Download logger & chat issue reports (Google Apps Script)
 * ------------------------------------------------------------------
 * Receives POSTs from the site (via the GOOGLE_SHEETS_WEB_APP_URL env var)
 * and appends one row to the correct spreadsheet.
 *
 * Downloads, from /api/data-download, are routed by `assetType`:
 *
 *   assetType "report"      -> Report Downloads sheet, "Submissions" tab
 *   assetType "data"        -> Dataset Downloads sheet, "Submissions" tab
 *   assetType "methodology" -> Methodology Downloads sheet, "Submissions" tab
 *
 * GIRAI Assistant issue reports, from /api/chat/report, are sent with
 * `type: "chat_issue"`:
 *
 *   type "chat_issue"       -> Report Downloads sheet, "Chat issues" tab
 *                              (tab and header row created on first report)
 *
 * HOW TO DEPLOY
 * ------------------------------------------------------------------
 * 1. Go to https://script.google.com  ->  New project.
 * 2. Delete the sample code and paste this whole file.
 * 3. Deploy  ->  New deployment  ->  type: Web app.
 *      - Description:      GIRAI download logger
 *      - Execute as:       Me  (your Google account — must own/can edit all 3 sheets)
 *      - Who has access:   Anyone
 * 4. Click Deploy, authorize when prompted, and copy the Web app URL
 *    (it ends in /exec). That URL is GOOGLE_SHEETS_WEB_APP_URL.
 * 5. Test it by opening the /exec URL in a browser — you should see
 *    {"ok":true,"status":"GIRAI download logger is running"}.
 *
 * NOTE: after any code edit you must Deploy -> Manage deployments ->
 * edit -> "New version" for the change to take effect (the /exec URL
 * stays the same).
 */

// assetType -> spreadsheet ID (from the three Google Sheets you shared)
var SHEET_IDS = {
  report: "1Ycz7kLPzqHL9lztC100gz4x5UL50F24-LkivjQPbZaE", // Report Downloads
  data: "1FSxJvt4EC3HZC3klcOaApiGzaCmXIHC_v-aJPMNgMSI", // Dataset Downloads
  methodology: "1eiAMSZ3wWSF0914hx8S-KcY7su_sVCACgD-lSxhqse8", // Methodology Downloads
};

// Tab (worksheet) name written to inside each spreadsheet.
var TAB_NAME = "Submissions";

var HEADERS = [
  "Timestamp",
  "Full Name",
  "Email",
  "Organization",
  "Role",
  "Reason",
  "Edition",
  "Asset Type",
  "Source",
  // Added later — kept LAST so existing columns don't shift. Only filled for
  // the 2026 report (English / Español / Français); blank otherwise.
  "Language",
];

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    if (data.type === CHAT_ISSUE_TYPE) {
      return logChatIssue(data);
    }

    var spreadsheetId = SHEET_IDS[data.assetType];

    if (!spreadsheetId) {
      return jsonOut({ ok: false, error: "Unknown assetType: " + data.assetType });
    }

    var ss = SpreadsheetApp.openById(spreadsheetId);
    var sheet = ss.getSheetByName(TAB_NAME) || ss.insertSheet(TAB_NAME);

    // Add a header row the first time we write to an empty sheet.
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
    } else {
      ensureTrailingHeaders(sheet);
    }

    sheet.appendRow([
      data.timestamp || new Date().toISOString(),
      data.fullName || "",
      data.email || "",
      data.organization || "",
      data.role || "",
      data.reason || "",
      data.edition || "",
      data.assetType || "",
      data.source || "",
      data.language || "",
    ]);

    return jsonOut({ ok: true });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

// Sheets created before a column was appended to HEADERS are missing its
// header cell; fill in any blanks at the end of row 1 without touching the rest.
function ensureTrailingHeaders(sheet) {
  var row = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  for (var i = 0; i < HEADERS.length; i++) {
    if (row[i] === "") {
      sheet.getRange(1, i + 1).setValue(HEADERS[i]);
    }
  }
}

// ------------------------------------------------------------------
// GIRAI Assistant issue reports ("Report issue" in the chat)
// ------------------------------------------------------------------

var CHAT_ISSUE_TYPE = "chat_issue";
var CHAT_ISSUES_TAB_NAME = "Chat issues";

// Header label and the JSON field /api/chat/report sends for each column.
var CHAT_ISSUE_COLUMNS = [
  ["Timestamp (UTC)", "timestamp"],
  ["Category", "category"],
  ["Description", "description"],
  ["Page URL", "pageUrl"],
  ["Chat ID", "chatId"],
  ["Chat title", "chatTitle"],
  ["Reported message role", "reportedMessageRole"],
  ["Reported message", "reportedMessage"],
  ["Transcript (recent turns)", "transcript"],
  ["User agent", "userAgent"],
];

// Google Sheets rejects cells longer than 50,000 characters.
var MAX_CELL_CHARS = 49000;

function logChatIssue(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getChatIssuesSheet();
    sheet.appendRow(
      CHAT_ISSUE_COLUMNS.map(function (column) {
        return toPlainTextCell(data[column[1]]);
      })
    );
    return jsonOut({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function getChatIssuesSheet() {
  var ss = SpreadsheetApp.openById(SHEET_IDS.report);
  var sheet =
    ss.getSheetByName(CHAT_ISSUES_TAB_NAME) || ss.insertSheet(CHAT_ISSUES_TAB_NAME);
  if (sheet.getLastRow() === 0) {
    var headers = CHAT_ISSUE_COLUMNS.map(function (column) {
      return column[0];
    });
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  }
  return sheet;
}

// Report text is user-supplied: store it as plain text. Values starting with
// = + - @ (or a tab / line break) would otherwise be evaluated as formulas,
// so prefix them with an apostrophe.
function toPlainTextCell(value) {
  var text = value == null ? "" : String(value);
  if (text.length > MAX_CELL_CHARS) {
    text = text.slice(0, MAX_CELL_CHARS) + "…";
  }
  return /^[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
}

// Lets you sanity-check the deployment by visiting the /exec URL in a browser.
function doGet() {
  return jsonOut({ ok: true, status: "GIRAI download logger is running" });
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
