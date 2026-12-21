import type { GiraiAgentUIMessage } from "./agent";
import { getMessageText } from "./chat-history";
import { stripCitationMarkers } from "./citations";
import { sanitizeAssistantMarkdown } from "./pdf-sources";

/**
 * Contract for "Report issue" submissions from the GIRAI Assistant, shared by
 * the chat UI and POST /api/chat/report. The server re-validates and
 * re-truncates everything; the client limits only keep payloads small.
 */

export const ISSUE_CATEGORIES = [
  { value: "inaccurate", label: "Incorrect or misleading answer" },
  { value: "sources", label: "Missing or broken links or sources" },
  { value: "visualisation", label: "Chart or table problem" },
  { value: "no-response", label: "Error or no response" },
  { value: "inappropriate", label: "Off-topic or inappropriate reply" },
  { value: "other", label: "Something else" },
] as const;

export type IssueCategory = (typeof ISSUE_CATEGORIES)[number]["value"];

export const ISSUE_LIMITS = {
  descriptionMin: 5,
  descriptionMax: 2000,
  chatTitleMax: 200,
  pageUrlMax: 2000,
  /** Characters kept from the reported message. */
  reportedMessageMax: 4000,
  /** Most recent turns included in the transcript. */
  transcriptTurns: 12,
  /** Characters kept from each transcript turn. */
  transcriptTurnMax: 1500,
  /** Characters kept from the whole transcript. */
  transcriptMax: 12000,
} as const;

export type IssueTranscriptTurn = {
  role: "user" | "assistant";
  text: string;
};

export type IssueReportPayload = {
  description: string;
  category?: IssueCategory;
  pageUrl: string;
  chatId?: string;
  chatTitle?: string;
  reportedMessage?: { id: string; role: "user" | "assistant"; text: string };
  transcript: IssueTranscriptTurn[];
};

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Message text for a report. Tool results render as cards rather than text,
 * so name the tools used to show what the reporter saw.
 */
function reportText(message: GiraiAgentUIMessage): string {
  const text = getMessageText(message);
  const tools = Array.from(
    new Set(
      message.parts
        .filter((p) => p.type.startsWith("tool-"))
        .map((p) => p.type.replace(/^tool-/, ""))
    )
  );
  const toolNote = tools.length ? `[tools: ${tools.join(", ")}]` : "";
  return [toolNote, text].filter(Boolean).join("\n").trim();
}

/** Most recent turns, newest last, bounded per turn and in total. */
export function buildTranscript(
  messages: GiraiAgentUIMessage[]
): IssueTranscriptTurn[] {
  const turns: IssueTranscriptTurn[] = [];
  let total = 0;
  const recent = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-ISSUE_LIMITS.transcriptTurns)
    .reverse();
  for (const message of recent) {
    const text = truncate(reportText(message), ISSUE_LIMITS.transcriptTurnMax);
    if (!text) continue;
    if (total + text.length > ISSUE_LIMITS.transcriptMax) break;
    total += text.length;
    turns.unshift({ role: message.role as "user" | "assistant", text });
  }
  return turns;
}

export function buildReportedMessage(
  message: GiraiAgentUIMessage
): IssueReportPayload["reportedMessage"] {
  return {
    id: message.id,
    role: message.role === "user" ? "user" : "assistant",
    text: truncate(reportText(message), ISSUE_LIMITS.reportedMessageMax),
  };
}

/**
 * Plain-text version of a reported message for the form's preview. Display
 * only: the report itself keeps the raw text, including the `[tools: …]` note
 * and any PDF citation the model wrote, so reviewers see what it produced.
 */
export function toPreviewText(text: string): string {
  return (
    // Same cleaning as the chat: no PDF file names or regional-brief citations.
    sanitizeAssistantMarkdown(stripCitationMarkers(text))
      // Tool note added by reportText().
      .replace(/^\[tools: [^\]\n]*\]$/gm, "")
      // File-search citations, e.g. 【4:0†source】, and numeric refs like [1].
      .replace(/[ \t]*【[^】\n]*】/g, "")
      .replace(/[ \t]*\[\d+(?:,\s*\d+)*\](?!\()/g, "")
      // Fenced code: drop the fences, keep the code.
      .replace(/^[ \t]*(```|~~~).*$/gm, "")
      // Images and links keep their text: ![alt](src), [text](href), <https://…>.
      .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1")
      .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
      // Block syntax: headings, quotes, bullets, rules, table dividers.
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
      .replace(/^[ \t]*>[ \t]?/gm, "")
      .replace(/^[ \t]*([-*_][ \t]*){3,}$/gm, "")
      .replace(/^[ \t]*[-*+][ \t]+/gm, "")
      .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$\n?/gm, "")
      // Table rows read as "a · b".
      .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, cells: string) =>
        cells
          .split("|")
          .map((cell) => cell.trim())
          .join(" · ")
      )
      // Inline emphasis and code. Underscores only count at word edges, so
      // names like get_leaderboard survive.
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
      .replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, "$1")
      .replace(/(^|[^\w])_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g, "$1$2")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}
