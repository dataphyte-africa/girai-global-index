"use client";

import { History, MessageSquare, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";
import {
  formatChatTime,
  MAX_SAVED_CHATS,
  type SavedChat,
} from "@/lib/ai/chat-history";
import { cn } from "@/lib/utils";

export const CHAT_HISTORY_PANEL_ID = "ai-chat-history";

export type DeletedChatNotice = { chat: SavedChat };

/** How long the "Chat deleted · Undo" notice stays up. */
const UNDO_TIMEOUT_MS = 8000;

/**
 * List of chats saved in this browser. Opens beside the conversation on wide
 * screens and over it on small ones. On open, focus moves to the current
 * chat (or the first one); the parent handles Escape and returns focus to the
 * toggle.
 */
export function AiChatHistoryPanel({
  ref,
  chats,
  activeId,
  deleted,
  onSelect,
  onDelete,
  onUndoDelete,
  onDismissDeleted,
  onClose,
}: {
  ref?: Ref<HTMLElement>;
  chats: SavedChat[];
  activeId: string;
  deleted: DeletedChatNotice | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onUndoDelete: () => void;
  onDismissDeleted: () => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  // Relative times are computed on the client only (the panel never renders
  // on the server), refreshed each minute while the panel is open.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  /** Current chat, else the first chat, else the close button. */
  const focusList = (chatId?: string) => {
    const list = listRef.current;
    const target =
      (chatId
        ? list?.querySelector<HTMLButtonElement>(`[data-chat-select="${CSS.escape(chatId)}"]`)
        : null) ??
      list?.querySelector<HTMLButtonElement>('[aria-current="true"]') ??
      list?.querySelector<HTMLButtonElement>("[data-chat-select]") ??
      closeRef.current;
    target?.focus();
  };

  // Move focus into the panel when it opens.
  useEffect(() => {
    focusList();
  }, []);

  // Deleting removes the focused row, so hand focus to the Undo button, and
  // take it back to the list if the notice times out while focused.
  useEffect(() => {
    if (!deleted) return;
    undoRef.current?.focus();
    const timer = window.setTimeout(() => {
      const undoWasFocused = document.activeElement === undoRef.current;
      onDismissDeleted();
      if (undoWasFocused) window.requestAnimationFrame(() => focusList());
    }, UNDO_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [deleted, onDismissDeleted]);

  const handleUndo = () => {
    const chatId = deleted?.chat.id;
    onUndoDelete();
    window.requestAnimationFrame(() => focusList(chatId));
  };

  return (
    <aside
      aria-labelledby={`${CHAT_HISTORY_PANEL_ID}-title`}
      className="absolute inset-y-0 left-0 z-20 flex w-full max-w-xs flex-col border-r border-border/60 bg-background/95 shadow-xl backdrop-blur-md md:relative md:z-auto md:w-72 md:shadow-none"
      id={CHAT_HISTORY_PANEL_ID}
      ref={ref}
    >
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
        <h3
          className="flex items-center gap-2 font-semibold text-sm tracking-tight"
          id={`${CHAT_HISTORY_PANEL_ID}-title`}
        >
          <History aria-hidden className="size-4 text-primary" />
          Previous chats
        </h3>
        <Button
          aria-label="Close chat history"
          className="rounded-full"
          onClick={onClose}
          ref={closeRef}
          size="icon-sm"
          variant="ghost"
        >
          <X className="size-4" />
        </Button>
      </div>

      {chats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <MessageSquare aria-hidden className="size-5 text-muted-foreground" />
          <p className="text-muted-foreground text-sm">
            No saved chats yet. Your conversations will appear here.
          </p>
        </div>
      ) : (
        <ul className="flex-1 space-y-1 overflow-y-auto px-2 pb-2" ref={listRef}>
          {chats.map((chat) => {
            const isActive = chat.id === activeId;
            const time = formatChatTime(chat.updatedAt, now);
            return (
              <li
                className={cn(
                  "group/chat flex items-center gap-1 rounded-xl transition-colors",
                  isActive ? "bg-primary/10" : "hover:bg-accent"
                )}
                key={chat.id}
              >
                <button
                  aria-current={isActive ? "true" : undefined}
                  className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  data-chat-select={chat.id}
                  onClick={() => onSelect(chat.id)}
                  type="button"
                >
                  <span
                    className={cn(
                      "block truncate text-sm",
                      isActive ? "font-semibold text-foreground" : "font-medium"
                    )}
                  >
                    {chat.title}
                  </span>
                  <span className="mt-0.5 block text-muted-foreground text-xs">
                    <time dateTime={new Date(chat.updatedAt).toISOString()}>
                      {time.charAt(0).toUpperCase() + time.slice(1)}
                    </time>
                    {isActive && <span> · Current</span>}
                  </span>
                </button>
                <Button
                  aria-label={`Delete chat: ${chat.title}`}
                  className="mr-1 shrink-0 rounded-full text-muted-foreground opacity-100 hover:text-destructive focus-visible:opacity-100 md:opacity-0 md:group-focus-within/chat:opacity-100 md:group-hover/chat:opacity-100"
                  onClick={() => onDelete(chat.id)}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Trash2 className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <div aria-live="polite" className="px-3" role="status">
        {deleted && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-card px-3 py-2 text-sm shadow-sm">
            <span className="min-w-0 truncate">Chat deleted</span>
            <Button
              className="h-7 rounded-full px-3"
              onClick={handleUndo}
              ref={undoRef}
              size="sm"
              variant="outline"
            >
              Undo
            </Button>
          </div>
        )}
      </div>

      <p className="border-t border-border/60 px-4 py-3 text-muted-foreground text-xs">
        Chats are saved only in this browser. The {MAX_SAVED_CHATS} most
        recent are kept.
      </p>
    </aside>
  );
}
