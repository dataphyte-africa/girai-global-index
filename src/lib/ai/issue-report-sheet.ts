import "server-only";

/**
 * Stores GIRAI Assistant issue reports as rows in the "Chat issues" tab of
 * the Report Downloads spreadsheet, through the same Apps Script web app as
 * the download logger (scripts/google-sheets-download-logger.gs). The script
 * routes on `type: "chat_issue"`, so download rows are never affected.
 *
 * GOOGLE_SHEETS_WEB_APP_URL is used by default. Set
 * GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL only to send reports to a different
 * deployment.
 */

export const CHAT_ISSUES_ENV_VARS = [
  "GOOGLE_SHEETS_WEB_APP_URL",
  "GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL",
] as const;

/** Discriminator the Apps Script uses to tell issue reports from downloads. */
const CHAT_ISSUE_TYPE = "chat_issue";

const REQUEST_TIMEOUT_MS = 10_000;

export type IssueReportRow = {
  timestamp: string;
  category: string;
  description: string;
  pageUrl: string;
  chatId: string;
  chatTitle: string;
  reportedMessageRole: string;
  reportedMessage: string;
  transcript: string;
  userAgent: string;
};

export function getChatIssuesWebAppUrl(): string | null {
  return (
    process.env.GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL?.trim() ||
    process.env.GOOGLE_SHEETS_WEB_APP_URL?.trim() ||
    null
  );
}

export async function appendIssueReport(
  webAppUrl: string,
  row: IssueReportRow
): Promise<void> {
  const response = await fetch(webAppUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: CHAT_ISSUE_TYPE, ...row }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `Chat issues Apps Script returned HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`
    );
  }

  // Apps Script answers 200 even when the script itself fails, with either
  // { ok: false } or an HTML error page, so check the body too.
  const body = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(
      `Chat issues Apps Script returned a non-JSON response: ${body.slice(0, 300)}`
    );
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { ok?: unknown }).ok !== true
  ) {
    // A deployment that predates the chat_issue branch treats the report as a
    // download with no assetType.
    const hint = body.includes("Unknown assetType")
      ? " The deployed Apps Script has no chat_issue branch yet: paste the latest " +
        "scripts/google-sheets-download-logger.gs and publish a new version " +
        "(Deploy → Manage deployments → Edit → New version)."
      : "";
    throw new Error(
      `Chat issues Apps Script rejected the report: ${body.slice(0, 300)}${hint}`
    );
  }
}
