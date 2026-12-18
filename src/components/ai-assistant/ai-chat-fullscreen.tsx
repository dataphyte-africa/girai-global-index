"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, generateId } from "ai";
import { AnimatePresence, motion } from "motion/react";
import { Flag, History, MessageSquare, SquarePen, Sparkles, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  PromptInput,
  type PromptInputMessage,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import type { GiraiAgentUIMessage } from "@/lib/ai/agent";
import {
  deleteChat,
  deriveChatTitle,
  getChatHistoryServerSnapshot,
  getChatHistorySnapshot,
  restoreChat,
  saveChat,
  setActiveChat,
  subscribeChatHistory,
} from "@/lib/ai/chat-history";
import { cn } from "@/lib/utils";
import { track } from "@/lib/analytics/client";
import { EVENTS } from "@/lib/analytics/events";
import {
  AiChatHistoryPanel,
  CHAT_HISTORY_PANEL_ID,
  type DeletedChatNotice,
} from "./ai-chat-history-panel";
import { AiChatMessages } from "./ai-chat-messages";
import {
  AiReportIssueDialog,
  type ReportIssueContext,
} from "./ai-report-issue-dialog";
import { AiSuggestions } from "./ai-suggestions";

const TITLE_ID = "ai-assistant-title";

export function AiChatFullscreen({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [input, setInput] = useState("");
  const [transport] = useState(
    () => new DefaultChatTransport<GiraiAgentUIMessage>({ api: "/api/chat" })
  );

  // Saved chats live in localStorage. The server snapshot is empty, so the
  // saved conversation is picked up right after hydration, not during it.
  const history = useSyncExternalStore(
    subscribeChatHistory,
    getChatHistorySnapshot,
    getChatHistoryServerSnapshot
  );
  // Id for a fresh chat; it is saved (and becomes active) on its first message.
  const [draftId, setDraftId] = useState(() => generateId());
  const chatId = history.activeId ?? draftId;
  const activeChat = history.chats.find((chat) => chat.id === chatId);

  // A new `id` makes useChat start a new Chat seeded with `messages`, so
  // switching chats restores the full conversation and follow-ups carry it.
  const { messages, sendMessage, stop, status, error } =
    useChat<GiraiAgentUIMessage>({
      id: chatId,
      messages: activeChat?.messages,
      transport,
    });

  const isBusy = status === "submitted" || status === "streaming";
  const isEmpty = messages.length === 0;

  // Persist whenever the conversation settles (not on every streamed token).
  useEffect(() => {
    if (messages.length === 0 || status === "streaming") return;
    saveChat(chatId, messages);
  }, [chatId, messages, status]);

  const rootRef = useRef<HTMLDivElement>(null);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deleted, setDeleted] = useState<
    (DeletedChatNotice & { wasActive: boolean }) | null
  >(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportContext, setReportContext] = useState<ReportIssueContext | null>(
    null
  );
  // Button that opened the report form; focus goes back to it on close.
  const reportOpenerRef = useRef<HTMLElement | null>(null);
  const reportButtonRef = useRef<HTMLButtonElement>(null);

  const focusPrompt = useCallback(() => {
    rootRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, []);

  const closeHistory = useCallback(() => {
    setHistoryOpen(false);
    historyToggleRef.current?.focus();
  }, []);

  /** Stops any reply in flight and saves what is on screen before switching away. */
  const leaveCurrentChat = useCallback(() => {
    if (isBusy) void stop();
    if (messages.length > 0) saveChat(chatId, messages);
  }, [isBusy, stop, messages, chatId]);

  const handleSubmit = useCallback(
    (message: PromptInputMessage) => {
      if (!message.text?.trim()) return;
      sendMessage({ text: message.text });
      track(EVENTS.AI_MESSAGE_SENT, {
        message_length: message.text.trim().length,
        source: "input",
      });
      setInput("");
    },
    [sendMessage]
  );

  const handleSuggestion = useCallback(
    (text: string) => {
      sendMessage({ text });
      track(EVENTS.AI_MESSAGE_SENT, {
        message_length: text.trim().length,
        source: "suggestion",
      });
    },
    [sendMessage]
  );

  const handleNewChat = useCallback(() => {
    leaveCurrentChat();
    setDraftId(generateId());
    setActiveChat(null);
    setInput("");
    focusPrompt();
  }, [leaveCurrentChat, focusPrompt]);

  const handleSelectChat = useCallback(
    (id: string) => {
      if (id !== chatId) {
        leaveCurrentChat();
        setActiveChat(id);
        track(EVENTS.AI_CHAT_RESUMED, {
          message_count:
            history.chats.find((chat) => chat.id === id)?.messages.length ?? 0,
        });
      }
      // The panel covers the conversation on small screens.
      if (!window.matchMedia("(min-width: 768px)").matches) {
        setHistoryOpen(false);
      }
      focusPrompt();
    },
    [chatId, leaveCurrentChat, history.chats, focusPrompt]
  );

  const handleDeleteChat = useCallback(
    (id: string) => {
      const wasActive = id === chatId;
      if (wasActive) {
        if (isBusy) void stop();
        setDraftId(generateId());
      }
      const removed = deleteChat(id);
      if (removed) {
        setDeleted({ chat: removed, wasActive });
        track(EVENTS.AI_CHAT_DELETED, {
          message_count: removed.messages.length,
        });
      }
    },
    [chatId, isBusy, stop]
  );

  const handleUndoDelete = useCallback(() => {
    if (!deleted) return;
    // Reopen it only if nothing new was started in its place.
    restoreChat(deleted.chat, deleted.wasActive && messages.length === 0);
    setDeleted(null);
  }, [deleted, messages.length]);

  const dismissDeleted = useCallback(() => setDeleted(null), []);

  const openReport = useCallback(
    (reportedMessage?: GiraiAgentUIMessage, opener?: HTMLElement | null) => {
      const active = document.activeElement;
      reportOpenerRef.current =
        opener ?? (active instanceof HTMLElement && active !== document.body ? active : null);
      setReportContext({
        chatId,
        chatTitle:
          activeChat?.title ?? (messages.length ? deriveChatTitle(messages) : undefined),
        messages,
        reportedMessage,
      });
      setReportOpen(true);
    },
    [chatId, activeChat?.title, messages]
  );

  // The report form has no Radix Trigger, so Radix would send focus to <body>.
  // This runs after the form's close animation, once it has unmounted.
  const restoreReportFocus = useCallback(
    (event: Event) => {
      event.preventDefault();
      const opener = reportOpenerRef.current;
      reportOpenerRef.current = null;
      // The assistant closed underneath the form; the launcher has focus.
      if (!open) return;
      // A reply's Report button may be gone (e.g. after switching chats).
      const target = [opener, reportButtonRef.current].find(
        (el) => el?.isConnected
      );
      if (target) target.focus();
      else focusPrompt();
    },
    [open, focusPrompt]
  );

  const closeAssistant = useCallback(() => {
    setReportOpen(false);
    onOpenChange(false);
  }, [onOpenChange]);

  useEffect(() => {
    if (open) track(EVENTS.AI_ASSISTANT_OPENED);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Dialogs layered above (report form) handle and claim their own Escape.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (historyOpen) {
        closeHistory();
        return;
      }
      closeAssistant();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeAssistant, historyOpen, closeHistory]);

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            animate={{ opacity: 1 }}
            aria-labelledby={TITLE_ID}
            aria-modal="true"
            className="fixed inset-0 z-[1000] flex flex-col bg-background"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            ref={rootRef}
            role="dialog"
            transition={{ duration: 0.25 }}
          >
            {/* Atmospheric background */}
            <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute -top-1/3 left-1/2 size-[120%] -translate-x-1/2 rounded-full bg-primary/6 blur-3xl" />
              <div className="absolute right-0 bottom-0 size-1/2 translate-x-1/4 translate-y-1/4 rounded-full bg-hero-accent/8 blur-3xl" />
              <div
                className="absolute inset-0 opacity-[0.35] dark:opacity-[0.2]"
                style={{
                  backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E")`,
                }}
              />
            </div>

            <header className="relative z-10 flex shrink-0 items-center justify-between border-b border-border/60 bg-background/70 px-4 py-3 backdrop-blur-md md:px-6">
              <div className="flex items-center gap-3">
                <div className="relative flex size-10 items-center justify-center rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/15 to-hero-accent/10 shadow-sm">
                  <Sparkles className="size-4.5 text-primary" />
                  <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-hero-accent ring-2 ring-background" />
                </div>
                <div>
                  <h2 className="font-semibold text-base tracking-tight" id={TITLE_ID}>
                    GIRAI Assistant
                  </h2>
                  <p className="hidden text-muted-foreground text-xs sm:block">
                    Responsible AI index · live data &amp; reports
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  aria-controls={CHAT_HISTORY_PANEL_ID}
                  aria-expanded={historyOpen}
                  aria-label="Previous chats"
                  className={cn("gap-2 rounded-full", historyOpen && "bg-accent")}
                  onClick={() => (historyOpen ? closeHistory() : setHistoryOpen(true))}
                  ref={historyToggleRef}
                  size="sm"
                  variant="ghost"
                >
                  <History className="size-4" />
                  <span className="hidden sm:inline">Chats</span>
                </Button>
                <Button
                  aria-label="New conversation"
                  className="gap-2 rounded-full"
                  disabled={isEmpty}
                  onClick={handleNewChat}
                  size="sm"
                  variant="ghost"
                >
                  <SquarePen className="size-4" />
                  <span className="hidden sm:inline">New chat</span>
                </Button>
                <Button
                  aria-label="Report an issue with the assistant"
                  className="gap-2 rounded-full"
                  onClick={(e) => openReport(undefined, e.currentTarget)}
                  ref={reportButtonRef}
                  size="sm"
                  variant="ghost"
                >
                  <Flag className="size-4" />
                  <span className="hidden lg:inline">Report issue</span>
                </Button>
                <Button
                  aria-label="Close assistant"
                  className="rounded-full"
                  onClick={closeAssistant}
                  size="icon"
                  variant="ghost"
                >
                  <X className="size-5" />
                </Button>
              </div>
            </header>

            <div className="relative z-10 flex min-h-0 flex-1">
              {historyOpen && (
                <>
                  {/* Small screens: tap outside the panel to close it. */}
                  <div
                    aria-hidden
                    className="absolute inset-0 z-10 bg-background/50 md:hidden"
                    onClick={closeHistory}
                  />
                  <AiChatHistoryPanel
                    activeId={chatId}
                    chats={history.chats}
                    deleted={deleted}
                    onClose={closeHistory}
                    onDelete={handleDeleteChat}
                    onDismissDeleted={dismissDeleted}
                    onSelect={handleSelectChat}
                    onUndoDelete={handleUndoDelete}
                  />
                </>
              )}

              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <Conversation className="relative min-h-0 flex-1">
                  <ConversationContent
                    className={cn(
                      "mx-auto w-full max-w-3xl",
                      isEmpty && "flex min-h-full flex-col justify-center"
                    )}
                  >
                    {isEmpty ? (
                      <div className="flex flex-col items-center gap-8 py-8 md:py-12">
                        <div className="text-center">
                          <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl border border-border/60 bg-card/80 shadow-sm">
                            <MessageSquare className="size-6 text-primary/70" />
                          </div>
                          <h3 className="font-semibold text-lg tracking-tight">
                            What would you like to explore?
                          </h3>
                          <p className="mt-1.5 max-w-sm text-muted-foreground text-sm">
                            Query 135 countries, 39 indicators, and thousands of
                            evidence items.
                          </p>
                        </div>
                        <AiSuggestions disabled={isBusy} onSelect={handleSuggestion} />
                      </div>
                    ) : (
                      <AiChatMessages
                        messages={messages}
                        onReportMessage={openReport}
                        status={status}
                      />
                    )}
                    {error && (
                      <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-center text-destructive text-sm">
                        {error.message}
                      </p>
                    )}
                  </ConversationContent>
                  <ConversationScrollButton />
                </Conversation>

                <div className="relative shrink-0 border-t border-border/60 bg-background/80 px-4 py-4 backdrop-blur-md md:px-6">
                  <PromptInput
                    className="mx-auto w-full max-w-3xl rounded-2xl border border-border/80 bg-card/90 shadow-sm"
                    onSubmit={handleSubmit}
                  >
                    <PromptInputTextarea
                      disabled={isBusy}
                      onChange={(e) => setInput(e.currentTarget.value)}
                      placeholder="Ask about countries, indicators, evidence, or comparisons…"
                      value={input}
                      className="min-h-[52px] resize-none border-0 bg-transparent"
                    />
                    <PromptInputSubmit
                      disabled={!input.trim() || isBusy}
                      status={isBusy ? "streaming" : "ready"}
                    />
                  </PromptInput>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AiReportIssueDialog
        context={reportContext}
        onCloseAutoFocus={restoreReportFocus}
        onOpenChange={setReportOpen}
        open={reportOpen}
      />
    </>
  );
}
