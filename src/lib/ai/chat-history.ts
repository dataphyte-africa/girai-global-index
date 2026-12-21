import type { GiraiAgentUIMessage } from "./agent";

/**
 * Local (this-browser-only) history of GIRAI Assistant conversations.
 *
 * A small external store over localStorage, read through
 * `useSyncExternalStore`: the server snapshot is always empty, so server HTML
 * and the first client render match and saved chats appear right after
 * hydration. Every storage access is wrapped in try/catch — localStorage is
 * missing during SSR, throws in some private-browsing modes, and can hit its
 * quota. When it is unavailable the history still works in memory for the
 * current page.
 */

const STORAGE_KEY = "girai-assistant-chats";
const STORAGE_VERSION = 1;

/** Oldest chats are dropped beyond this. */
export const MAX_SAVED_CHATS = 20;
/** Matches MAX_MESSAGES in /api/chat — older turns never reach the model anyway. */
export const MAX_MESSAGES_PER_CHAT = 40;
/**
 * Serialized-size budget (UTF-16 chars). Browsers allow roughly 5M chars per
 * origin, shared with every other key, so stay well under it.
 */
const MAX_STORAGE_CHARS = 1_500_000;
const TITLE_MAX_CHARS = 60;

export type SavedChat = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: GiraiAgentUIMessage[];
};

export type ChatHistoryState = {
  /** The chat this tab is showing; null means a fresh, unsaved chat. */
  activeId: string | null;
  /** Most recently updated first. */
  chats: SavedChat[];
};

type StoredState = ChatHistoryState & { v: typeof STORAGE_VERSION };

const EMPTY_STATE: ChatHistoryState = { activeId: null, chats: [] };

let cache: ChatHistoryState | null = null;
const listeners = new Set<() => void>();

/* -------------------------------------------------------------------------- */
/* Message helpers                                                            */
/* -------------------------------------------------------------------------- */

type LoosePart = Record<string, unknown> & { type: string };

const FINAL_TOOL_STATES = new Set(["output-available", "output-error"]);

/** Plain text of a message (text parts only). */
export function getMessageText(message: GiraiAgentUIMessage): string {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter(Boolean)
    .join("\n\n");
}

/** Readable title from the first user message. */
export function deriveChatTitle(messages: GiraiAgentUIMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  const text = firstUser ? getMessageText(firstUser).replace(/\s+/g, " ").trim() : "";
  if (!text) return "Untitled chat";
  return text.length > TITLE_MAX_CHARS
    ? `${text.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…`
    : text;
}

/**
 * Copy of a part that is safe to persist and replay to /api/chat later.
 *
 * - Incomplete tool calls (stream interrupted or stopped) are dropped: a call
 *   without a result is rejected by the model on the next turn.
 * - Provider-executed tools (file_search, web_search) and provider metadata
 *   are dropped: on replay they become references to items stored on OpenAI's
 *   side, which expire, so an old chat could no longer be continued. The
 *   answer text and our own tool results carry the context instead.
 * - file_search citations (`source-document`: report PDFs, regional briefs)
 *   are dropped; they are never shown.
 */
function toStorablePart(part: LoosePart): LoosePart | null {
  if (part.type === "source-document") return null;
  const isTool = part.type.startsWith("tool-") || part.type === "dynamic-tool";
  if (isTool) {
    if (part.providerExecuted === true) return null;
    if (!FINAL_TOOL_STATES.has(String(part.state))) return null;
  }
  const copy: LoosePart = { ...part };
  delete copy.providerMetadata;
  delete copy.callProviderMetadata;
  if (copy.state === "streaming") copy.state = "done";
  return copy;
}

function toStorableMessages(
  messages: GiraiAgentUIMessage[]
): GiraiAgentUIMessage[] {
  const storable: GiraiAgentUIMessage[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const parts = (message.parts as unknown as LoosePart[])
      .map(toStorablePart)
      .filter((p): p is LoosePart => p !== null);
    const hasContent = parts.some((p) => p.type !== "step-start");
    if (!hasContent) continue;
    storable.push({
      id: message.id,
      role: message.role,
      parts,
    } as unknown as GiraiAgentUIMessage);
  }
  return storable.slice(-MAX_MESSAGES_PER_CHAT);
}

/* -------------------------------------------------------------------------- */
/* Parsing (guards against corrupted or foreign JSON)                          */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMessage(value: unknown): GiraiAgentUIMessage | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string") return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  if (!Array.isArray(value.parts)) return null;
  const parts = value.parts.filter(
    (p): p is LoosePart =>
      isRecord(p) &&
      typeof p.type === "string" &&
      // Chats saved before PDF citations were filtered may still hold them.
      p.type !== "source-document"
  );
  if (parts.length === 0) return null;
  return { id: value.id, role: value.role, parts } as unknown as GiraiAgentUIMessage;
}

function parseChat(value: unknown): SavedChat | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !value.id) return null;
  if (!Array.isArray(value.messages)) return null;
  const messages = value.messages
    .map(parseMessage)
    .filter((m): m is GiraiAgentUIMessage => m !== null);
  if (messages.length === 0) return null;
  const updatedAt = Number.isFinite(value.updatedAt) ? Number(value.updatedAt) : 0;
  return {
    id: value.id,
    title:
      typeof value.title === "string" && value.title.trim()
        ? value.title
        : deriveChatTitle(messages),
    createdAt: Number.isFinite(value.createdAt) ? Number(value.createdAt) : updatedAt,
    updatedAt,
    messages,
  };
}

function parseState(value: unknown): ChatHistoryState {
  if (!isRecord(value) || value.v !== STORAGE_VERSION || !Array.isArray(value.chats)) {
    return EMPTY_STATE;
  }
  const seen = new Set<string>();
  const chats = value.chats
    .map(parseChat)
    .filter((c): c is SavedChat => {
      if (!c || seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SAVED_CHATS);
  const activeId =
    typeof value.activeId === "string" && chats.some((c) => c.id === value.activeId)
      ? value.activeId
      : null;
  return { activeId, chats };
}

function readStorage(): ChatHistoryState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    return parseState(JSON.parse(raw));
  } catch {
    return EMPTY_STATE;
  }
}

/* -------------------------------------------------------------------------- */
/* Writing (bounded, quota-safe)                                              */
/* -------------------------------------------------------------------------- */

function serialize(state: ChatHistoryState): string {
  const stored: StoredState = { v: STORAGE_VERSION, ...state };
  return JSON.stringify(stored);
}

/** Drops the oldest chat other than the active one; false when none left. */
function dropOldest(state: ChatHistoryState): ChatHistoryState | null {
  for (let i = state.chats.length - 1; i >= 0; i--) {
    if (state.chats[i].id !== state.activeId) {
      return { ...state, chats: state.chats.filter((_, j) => j !== i) };
    }
  }
  return null;
}

function commit(next: ChatHistoryState): void {
  let state: ChatHistoryState = {
    ...next,
    chats: [...next.chats]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SAVED_CHATS),
  };

  let serialized = serialize(state);
  while (serialized.length > MAX_STORAGE_CHARS) {
    const smaller = dropOldest(state);
    if (!smaller) break;
    state = smaller;
    serialized = serialize(state);
  }

  try {
    for (;;) {
      try {
        window.localStorage.setItem(STORAGE_KEY, serialized);
        break;
      } catch (error) {
        // Quota exceeded: shed old chats and retry. Anything else (storage
        // disabled) falls through to the in-memory-only path below.
        const smaller = isQuotaError(error) ? dropOldest(state) : null;
        if (!smaller) throw error;
        state = smaller;
        serialized = serialize(state);
      }
    }
  } catch {
    // Not persisted; keep the in-memory state so this page still works.
  }

  cache = state;
  emit();
}

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

/* -------------------------------------------------------------------------- */
/* Store API                                                                  */
/* -------------------------------------------------------------------------- */

function emit(): void {
  for (const listener of listeners) listener();
}

function current(): ChatHistoryState {
  if (cache === null) cache = readStorage();
  return cache;
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  // Another tab changed the list. Pick up its chats but keep showing the chat
  // this tab is on, so a second tab never swaps the conversation underneath.
  const activeId = current().activeId;
  cache = { ...readStorage(), activeId };
  emit();
}

export function subscribeChatHistory(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function getChatHistorySnapshot(): ChatHistoryState {
  return current();
}

export function getChatHistoryServerSnapshot(): ChatHistoryState {
  return EMPTY_STATE;
}

/**
 * Saves a conversation and marks it active. A no-op when nothing changed, so
 * reopening an old chat does not bump it to the top of the list.
 */
export function saveChat(id: string, messages: GiraiAgentUIMessage[]): void {
  const storable = toStorableMessages(messages);
  if (storable.length === 0) return;

  const state = current();
  const existing = state.chats.find((c) => c.id === id);
  if (existing && JSON.stringify(existing.messages) === JSON.stringify(storable)) {
    if (state.activeId !== id) commit({ ...state, activeId: id });
    return;
  }

  const now = Date.now();
  const chat: SavedChat = {
    id,
    title: existing?.title ?? deriveChatTitle(storable),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    messages: storable,
  };
  commit({
    activeId: id,
    chats: [chat, ...state.chats.filter((c) => c.id !== id)],
  });
}

export function setActiveChat(id: string | null): void {
  const state = current();
  if (state.activeId === id) return;
  commit({ ...state, activeId: id });
}

/** Removes a chat and returns it so the caller can offer undo. */
export function deleteChat(id: string): SavedChat | null {
  const state = current();
  const removed = state.chats.find((c) => c.id === id) ?? null;
  if (!removed) return null;
  commit({
    activeId: state.activeId === id ? null : state.activeId,
    chats: state.chats.filter((c) => c.id !== id),
  });
  return removed;
}

export function restoreChat(chat: SavedChat, makeActive = false): void {
  const state = current();
  commit({
    activeId: makeActive ? chat.id : state.activeId,
    chats: [chat, ...state.chats.filter((c) => c.id !== chat.id)],
  });
}

/* -------------------------------------------------------------------------- */
/* Display helpers                                                            */
/* -------------------------------------------------------------------------- */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5 minutes ago", "yesterday", or a date for older chats. */
export function formatChatTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  if (diff < MINUTE) return "just now";
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), "minute");
  if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), "hour");
  if (diff < 7 * DAY) return rtf.format(-Math.floor(diff / DAY), "day");
  const date = new Date(timestamp);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year:
      date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric",
  });
}
