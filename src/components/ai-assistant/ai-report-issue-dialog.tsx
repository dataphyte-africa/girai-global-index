"use client";

import { CheckCircle2, ChevronDown, Flag, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { GiraiAgentUIMessage } from "@/lib/ai/agent";
import {
  buildReportedMessage,
  buildTranscript,
  ISSUE_CATEGORIES,
  ISSUE_LIMITS,
  type IssueCategory,
  type IssueReportPayload,
  toPreviewText,
} from "@/lib/ai/issue-report";
import { track } from "@/lib/analytics/client";
import { EVENTS } from "@/lib/analytics/events";
import { cn } from "@/lib/utils";

export type ReportIssueContext = {
  chatId: string;
  chatTitle?: string;
  messages: GiraiAgentUIMessage[];
  /** Set when reporting from a specific assistant reply. */
  reportedMessage?: GiraiAgentUIMessage;
};

/**
 * "Report issue" form for the assistant. Rendered above the fullscreen chat
 * (z-[1000]), so the overlay and content sit on higher layers than the shared
 * DialogContent defaults. Radix traps focus and closes on Escape. It is opened
 * without a Radix Trigger, so the caller returns focus to whichever button
 * opened it through `onCloseAutoFocus`.
 */
export function AiReportIssueDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  context,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs once the close animation ends; call preventDefault() to move focus yourself. */
  onCloseAutoFocus?: (event: Event) => void;
  context: ReportIssueContext | null;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPortal>
        <DialogOverlay className="z-[1010]" />
        <DialogPrimitive.Content
          onCloseAutoFocus={onCloseAutoFocus}
          className="fixed top-1/2 left-1/2 z-[1011] flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-2xl border border-border/60 bg-background shadow-2xl duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          {/* Mounted only while open, so every report starts from a clean form. */}
          {context && (
            <ReportIssueForm
              context={context}
              onClose={() => onOpenChange(false)}
            />
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "success" }
  /** `invalid` marks a problem with the description itself. */
  | { kind: "error"; message: string; invalid?: boolean };

function ReportIssueForm({
  context,
  onClose,
}: {
  context: ReportIssueContext;
  onClose: () => void;
}) {
  const ids = {
    category: useId(),
    description: useId(),
    hint: useId(),
    count: useId(),
    error: useId(),
  };
  const [category, setCategory] = useState<IssueCategory | "">("");
  const [description, setDescription] = useState("");
  const [state, setState] = useState<SubmitState>({ kind: "idle" });

  const trimmedLength = description.trim().length;
  const isSubmitting = state.kind === "submitting";
  const reported = context.reportedMessage
    ? buildReportedMessage(context.reportedMessage)
    : undefined;
  // The payload keeps the raw text; the preview drops markdown and tool notes.
  const reportedPreview = reported ? toPreviewText(reported.text) : "";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    if (trimmedLength < ISSUE_LIMITS.descriptionMin) {
      setState({
        kind: "error",
        message: "Please describe the issue in a few words.",
        invalid: true,
      });
      return;
    }

    const payload: IssueReportPayload = {
      description: description.trim(),
      category: category || undefined,
      pageUrl: window.location.href,
      chatId: context.chatId,
      chatTitle: context.chatTitle,
      reportedMessage: reported,
      transcript: buildTranscript(context.messages),
    };

    setState({ kind: "submitting" });
    try {
      const response = await fetch("/api/chat/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!response.ok || !result.ok) {
        throw new Error(
          result.error ?? "We couldn't send your report. Please try again."
        );
      }
      track(EVENTS.AI_ISSUE_REPORTED, {
        category: category || undefined,
        from_message: Boolean(reported),
        message_count: context.messages.length,
      });
      setState({ kind: "success" });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "We couldn't send your report. Please try again.";
      track(EVENTS.AI_ISSUE_REPORT_FAILED, { error_message: message });
      setState({ kind: "error", message });
    }
  };

  if (state.kind === "success") {
    return (
      <div className="flex flex-col items-center gap-4 px-6 py-10 text-center" role="status">
        <div className="flex size-14 items-center justify-center rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/15 to-hero-accent/10">
          <CheckCircle2 aria-hidden className="size-6 text-primary" />
        </div>
        <div>
          <DialogTitle className="font-semibold text-lg tracking-tight">
            Thanks for the report
          </DialogTitle>
          <DialogDescription className="mt-1.5">
            The GIRAI team will look into it. You can carry on with your
            conversation.
          </DialogDescription>
        </div>
        <Button autoFocus className="rounded-full" onClick={onClose}>
          Back to chat
        </Button>
      </div>
    );
  }

  const describedBy = [
    ids.hint,
    ids.count,
    state.kind === "error" ? ids.error : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <form className="flex flex-col gap-5 p-6" noValidate onSubmit={handleSubmit}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/15 to-hero-accent/10">
            <Flag aria-hidden className="size-4 text-primary" />
          </div>
          <div>
            <DialogTitle className="font-semibold text-base tracking-tight">
              {reported ? "Report this response" : "Report an issue"}
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              Tell us what went wrong so we can improve the assistant.
            </DialogDescription>
          </div>
        </div>
        <DialogPrimitive.Close asChild>
          <Button
            aria-label="Close report form"
            className="-mt-1 -mr-2 rounded-full"
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <X className="size-4" />
          </Button>
        </DialogPrimitive.Close>
      </div>

      {reportedPreview && (
        <figure className="rounded-xl border border-border/60 bg-muted/40 px-3.5 py-3">
          <figcaption className="font-medium text-muted-foreground text-xs">
            Response being reported
          </figcaption>
          <blockquote className="mt-1 line-clamp-3 whitespace-pre-line text-foreground/90 text-sm">
            {reportedPreview}
          </blockquote>
        </figure>
      )}

      <div className="flex flex-col gap-1.5">
        <label className="font-medium text-sm" htmlFor={ids.category}>
          Category <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        {/* Native select: the Radix Select popover is unreliable inside a Radix Dialog (see data-download-modal). */}
        <div className="relative">
          <select
            className={cn(
              "h-10 w-full appearance-none rounded-lg border border-input bg-background px-3 pr-9 text-sm outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50",
              !category && "text-muted-foreground"
            )}
            id={ids.category}
            onChange={(e) => setCategory(e.target.value as IssueCategory | "")}
            value={category}
          >
            <option value="">Choose a category</option>
            {ISSUE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="font-medium text-sm" htmlFor={ids.description}>
          What happened?
        </label>
        <Textarea
          aria-describedby={describedBy}
          aria-invalid={(state.kind === "error" && state.invalid) || undefined}
          aria-required
          autoFocus
          className="max-h-60 min-h-28 resize-y"
          id={ids.description}
          maxLength={ISSUE_LIMITS.descriptionMax}
          onChange={(e) => {
            setDescription(e.target.value);
            if (state.kind === "error") setState({ kind: "idle" });
          }}
          placeholder="e.g. The score for Kenya doesn't match the country page."
          // readOnly rather than disabled while sending, so focus stays put.
          readOnly={isSubmitting}
          value={description}
        />
        <div className="flex items-start justify-between gap-3 text-muted-foreground text-xs">
          <p id={ids.hint}>
            Your report includes this conversation and the page address. Please
            don&apos;t include personal information.
          </p>
          <p className="shrink-0 tabular-nums" id={ids.count}>
            <span className="sr-only">Characters used: </span>
            {description.length}/{ISSUE_LIMITS.descriptionMax}
          </p>
        </div>
      </div>

      {state.kind === "error" && (
        <p
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive text-sm"
          id={ids.error}
          role="alert"
        >
          {state.message}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <DialogPrimitive.Close asChild>
          <Button className="rounded-full" type="button" variant="ghost">
            Cancel
          </Button>
        </DialogPrimitive.Close>
        <Button
          aria-disabled={isSubmitting || undefined}
          className="rounded-full aria-disabled:opacity-70"
          type="submit"
        >
          {isSubmitting ? (
            <>
              <Loader2 aria-hidden className="size-4 animate-spin" />
              Sending…
            </>
          ) : (
            "Send report"
          )}
        </Button>
      </div>
    </form>
  );
}
