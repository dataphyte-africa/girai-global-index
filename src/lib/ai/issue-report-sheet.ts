import "server-only";

/**
 * Stores GIRAI Assistant issue reports as rows in a Google Sheet through an
 * Apps Script web app (docs/google-apps-script-chat-issues.js).
 *
 * It is a separate deployment from the data-download sheet
 * (GOOGLE_SHEETS_WEB_APP_URL) so reports never mix with download
 * submissions and the two can be shared with different people.
 */

export const CHAT_ISSUES_ENV_VAR = "GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL";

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
  return process.env.GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL?.trim() || null;
}

export async function appendIssueReport(
  webAppUrl: string,
  row: IssueReportRow
): Promise<void> {
  const response = await fetch(webAppUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(row),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `Chat issues Apps Script returned ${response.status}: ${(await response.text()).slice(0, 300)}`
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
    throw new Error(
      `Chat issues Apps Script rejected the report: ${body.slice(0, 300)}`
    );
  }
}
