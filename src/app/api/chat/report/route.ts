import { NextResponse } from "next/server";
import { z } from "zod";
import { AI_ASSISTANT_ENABLED } from "@/lib/ai/feature-flag";
import {
  ISSUE_CATEGORIES,
  ISSUE_LIMITS,
  truncate,
} from "@/lib/ai/issue-report";
import {
  appendIssueReport,
  CHAT_ISSUES_ENV_VARS,
  getChatIssuesWebAppUrl,
  type IssueReportRow,
} from "@/lib/ai/issue-report-sheet";
import { captureServerException } from "@/lib/analytics/server";

/** Reject anything bigger outright; real reports are a few KB. */
const MAX_BODY_BYTES = 64 * 1024;

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60_000;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count += 1;
  return true;
}

/** Drops control characters (keeping tabs and newlines) and normalises line endings. */
function clean(value: string): string {
  let out = "";
  for (const ch of value.replace(/\r\n?/g, "\n")) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || (code >= 32 && code !== 127)) out += ch;
  }
  return out.trim();
}

/** Context fields are truncated rather than rejected — they are best-effort. */
const contextText = (max: number) =>
  z.string().transform((value) => truncate(clean(value), max));

const reportSchema = z.object({
  description: z
    .string()
    .transform(clean)
    .pipe(
      z
        .string()
        .min(ISSUE_LIMITS.descriptionMin, "Please describe the issue in a few words.")
        .max(
          ISSUE_LIMITS.descriptionMax,
          `Please keep the description under ${ISSUE_LIMITS.descriptionMax} characters.`
        )
    ),
  category: z
    .enum(ISSUE_CATEGORIES.map((c) => c.value) as [string, ...string[]])
    .optional(),
  pageUrl: z
    .string()
    .max(ISSUE_LIMITS.pageUrlMax)
    .refine((value) => {
      try {
        const { protocol } = new URL(value);
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    }, "Invalid page URL"),
  chatId: contextText(100).optional(),
  chatTitle: contextText(ISSUE_LIMITS.chatTitleMax).optional(),
  reportedMessage: z
    .object({
      id: contextText(100),
      role: z.enum(["user", "assistant"]),
      text: contextText(ISSUE_LIMITS.reportedMessageMax),
    })
    .optional(),
  transcript: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: contextText(ISSUE_LIMITS.transcriptTurnMax),
      })
    )
    .max(ISSUE_LIMITS.transcriptTurns * 2)
    .default([]),
});

type ParsedReport = z.infer<typeof reportSchema>;

function formatTranscript(transcript: ParsedReport["transcript"]): string {
  const text = transcript
    .slice(-ISSUE_LIMITS.transcriptTurns)
    .map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.text}`)
    .join("\n\n");
  // Keep the most recent end of the conversation if it is still too long.
  return text.length > ISSUE_LIMITS.transcriptMax
    ? `…${text.slice(-(ISSUE_LIMITS.transcriptMax - 1))}`
    : text;
}

function categoryLabel(value: string | undefined): string {
  return ISSUE_CATEGORIES.find((c) => c.value === value)?.label ?? "";
}

function json(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status });
}

export async function POST(request: Request) {
  // The assistant is offline: answer as if the route did not exist.
  if (!AI_ASSISTANT_ENABLED) {
    return new Response(null, { status: 404 });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!checkRateLimit(ip)) {
    return json(
      { error: "You've sent several reports in a short time. Please try again in a few minutes." },
      429
    );
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return json({ error: "Report is too large." }, 413);
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return json({ error: "Report is too large." }, 413);
    }
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }

  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return json(
      {
        error:
          fieldErrors.description?.[0] ?? "Some report details were invalid.",
        details: fieldErrors,
      },
      400
    );
  }

  const report = parsed.data;
  const row: IssueReportRow = {
    timestamp: new Date().toISOString(),
    category: categoryLabel(report.category),
    description: report.description,
    pageUrl: report.pageUrl,
    chatId: report.chatId ?? "",
    chatTitle: report.chatTitle ?? "",
    reportedMessageRole: report.reportedMessage?.role ?? "",
    reportedMessage: report.reportedMessage?.text ?? "",
    transcript: formatTranscript(report.transcript),
    userAgent: truncate(clean(request.headers.get("user-agent") ?? ""), 300),
  };

  const webAppUrl = getChatIssuesWebAppUrl();
  if (!webAppUrl) {
    console.error(
      `[chat/report] Neither ${CHAT_ISSUES_ENV_VARS.join(" nor ")} is set — issue report was NOT stored. ` +
        "See docs/AI-ASSISTANT-CHAT-HISTORY-AND-ISSUE-REPORTS.md to configure it."
    );
    if (process.env.NODE_ENV === "development") {
      console.info("[chat/report] Unsaved report (development only):", {
        ...row,
        transcript: `${row.transcript.length} chars`,
      });
    }
    return json(
      {
        error:
          "Issue reporting isn't available right now. Please try again later.",
      },
      503
    );
  }

  try {
    await appendIssueReport(webAppUrl, row);
    return json({ ok: true }, 200);
  } catch (error) {
    console.error("[chat/report] failed to store issue report:", error);
    await captureServerException(error, undefined, {
      route: "/api/chat/report",
    });
    return json(
      { error: "We couldn't send your report. Please try again." },
      502
    );
  }
}
