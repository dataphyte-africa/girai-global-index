"use client";

import { Flag } from "lucide-react";
import type { ReactNode } from "react";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import {
  Message,
  MessageActions,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import {
  Sources,
  SourcesContent,
  SourcesTrigger,
} from "@/components/ai-elements/sources";
import { stripCitationMarkers } from "@/lib/ai/citations";
import {
  sanitizeAssistantMarkdown,
  toDisplayableSourceUrl,
} from "@/lib/ai/pdf-sources";
import type { GiraiAgentUIMessage } from "@/lib/ai/agent";
import type { ChatStatus } from "ai";
import Link from "next/link";
import { ComparisonCard } from "./tool-results/comparison-card";
import { CountryTableCard } from "./tool-results/country-table-card";
import { EditionComparisonCard } from "./tool-results/edition-comparison-card";
import { EvidenceListCard } from "./tool-results/evidence-list-card";
import { RegionSummaryCard } from "./tool-results/region-summary-card";
import { LeaderboardChartCard } from "./tool-results/leaderboard-chart-card";
import { extractSourcesFromOutput } from "./tool-results/sources-footer";
import { AiLoadingState } from "./ai-loading-state";
import { assistantMarkdownComponents } from "./assistant-markdown-link";

/** Assistant prose as shown: no citation markers, PDF files or dead links. */
function displayText(text: string, streaming: boolean): string {
  return sanitizeAssistantMarkdown(stripCitationMarkers(text), { streaming });
}

function renderToolOutput(
  toolName: string,
  output: unknown
): ReactNode {
  const sources = extractSourcesFromOutput(output);
  const payload =
    output && typeof output === "object" && "data" in output
      ? (output as { data: unknown }).data
      : output;

  switch (toolName) {
    case "search_countries":
      return (
        <CountryTableCard
          data={payload as Parameters<typeof CountryTableCard>[0]["data"]}
          sources={sources}
        />
      );
    case "get_leaderboard":
      return (
        <LeaderboardChartCard
          data={payload as Parameters<typeof LeaderboardChartCard>[0]["data"]}
          sources={sources}
        />
      );
    case "compare_countries":
      return (
        <ComparisonCard
          data={payload as Parameters<typeof ComparisonCard>[0]["data"]}
          sources={sources}
        />
      );
    case "search_evidence":
      return (
        <EvidenceListCard
          data={payload as Parameters<typeof EvidenceListCard>[0]["data"]}
          sources={sources}
        />
      );
    case "get_edition_comparison":
      return (
        <EditionComparisonCard
          data={payload as Parameters<typeof EditionComparisonCard>[0]["data"]}
          sources={sources}
        />
      );
    case "get_region_summary":
      return (
        <RegionSummaryCard
          data={payload as Parameters<typeof RegionSummaryCard>[0]["data"]}
          sources={sources}
        />
      );
    default:
      return null;
  }
}

function MessageParts({
  message,
  isLastMessage,
  status,
}: {
  message: GiraiAgentUIMessage;
  isLastMessage: boolean;
  status: ChatStatus;
}) {
  const isStreaming = status === "streaming" || status === "submitted";
  const isStreamingThis = isLastMessage && isStreaming;
  const reasoningParts = message.parts.filter((p) => p.type === "reasoning");
  const reasoningText = reasoningParts
    .map((p) =>
      p.type === "reasoning" ? displayText(p.text, isStreamingThis) : ""
    )
    .join("\n\n");
  const hasReasoning = reasoningParts.length > 0;
  const lastPart = message.parts.at(-1);
  const isReasoningStreaming =
    isStreamingThis && lastPart?.type === "reasoning";

  // Only web-search citations (`source-url`) are listed. `source-document`
  // parts are file_search citations of the report PDFs and regional briefs:
  // the API no longer sends them, and older saved chats may still hold them,
  // so they are never rendered. PDF files on GIRAI hosts are dropped too.
  const seenSourceUrls = new Set<string>();
  const sourceLinks = message.parts.flatMap((p) => {
    if (p.type !== "source-url") return [];
    const link = toDisplayableSourceUrl(p.url, p.title);
    if (!link || seenSourceUrls.has(link.href)) return [];
    seenSourceUrls.add(link.href);
    return [link];
  });

  return (
    <>
      {message.role === "assistant" && sourceLinks.length > 0 && (
        <Sources>
          <SourcesTrigger count={sourceLinks.length} />
          <SourcesContent>
            {sourceLinks.map((link, i) => {
              // Web-search citations are external; leave the chat open and
              // let them load in a new tab. Site paths keep client routing.
              const isExternal = /^https?:\/\//.test(link.href);
              return isExternal ? (
                <a
                  key={`${message.id}-src-${i}`}
                  className="flex items-center gap-2 font-medium hover:underline"
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {link.title}
                </a>
              ) : (
                <Link
                  key={`${message.id}-src-${i}`}
                  className="flex items-center gap-2 font-medium hover:underline"
                  href={link.href}
                >
                  {link.title}
                </Link>
              );
            })}
          </SourcesContent>
        </Sources>
      )}

      {hasReasoning && (
        <Reasoning className="w-full" isStreaming={isReasoningStreaming}>
          <ReasoningTrigger />
          <ReasoningContent>{reasoningText}</ReasoningContent>
        </Reasoning>
      )}

      {message.parts.map((part, i) => {
        if (part.type === "text") {
          return (
            <MessageResponse
              components={assistantMarkdownComponents}
              key={`${message.id}-text-${i}`}
            >
              {displayText(part.text, isStreamingThis)}
            </MessageResponse>
          );
        }

        if (part.type.startsWith("tool-")) {
          const toolName = part.type.replace(/^tool-/, "");
          const toolPart = part as {
            type: string;
            state: string;
            input?: unknown;
            output?: unknown;
            errorText?: string;
          };

          const customCard =
            toolPart.state === "output-available"
              ? renderToolOutput(toolName, toolPart.output)
              : null;

          if (customCard) {
            return <div key={`${message.id}-tool-${i}`}>{customCard}</div>;
          }

          // Tools without a dedicated result card (e.g. file_search,
          // lookup_country, lookup_indicator) are not surfaced in the UI —
          // the assistant folds their results into its text response. We
          // deliberately avoid rendering raw JSON tool output here.
          return null;
        }

        return null;
      })}

      {isStreamingThis && message.role === "assistant" && (
        <AiLoadingState />
      )}
    </>
  );
}

export function AiChatMessages({
  messages,
  status,
  onReportMessage,
}: {
  messages: GiraiAgentUIMessage[];
  status: ChatStatus;
  /** `opener` is the Report button, so focus can return to it. */
  onReportMessage?: (
    message: GiraiAgentUIMessage,
    opener: HTMLElement
  ) => void;
}) {
  const isStreaming = status === "streaming" || status === "submitted";
  return (
    <>
      {messages.map((message, index) => {
        const isLastMessage = index === messages.length - 1;
        const canReport =
          onReportMessage &&
          message.role === "assistant" &&
          !(isLastMessage && isStreaming);
        return (
          <Message from={message.role} key={message.id}>
            <MessageContent>
              <MessageParts
                message={message}
                isLastMessage={isLastMessage}
                status={status}
              />
            </MessageContent>
            {canReport && (
              <MessageActions className="-mt-1">
                <Button
                  aria-label="Report this response"
                  className="rounded-full text-muted-foreground hover:text-foreground"
                  onClick={(e) => onReportMessage(message, e.currentTarget)}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  <Flag aria-hidden />
                  Report
                </Button>
              </MessageActions>
            )}
          </Message>
        );
      })}
    </>
  );
}
