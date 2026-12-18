# GIRAI Assistant: Chat History & Issue Reports

Two features of the on-site assistant (`src/components/ai-assistant/`):

1. **Chat history.** Conversations are saved in the visitor's browser, survive refreshes and closing the tab, and can be reopened, continued or deleted from a **Chats** panel.
2. **Report issue.** Visitors can report a problem with the assistant from the chat header or from a specific reply. Each report becomes a row in the `Chat issues` tab of the Report Downloads Google Sheet.

---

## 1. Report issue

### Where reports go, and why

Reports go to a **"Chat issues" tab in the "GIRAI 2026 Report Downloads" spreadsheet** (the same spreadsheet whose `Submissions` tab logs report downloads). They are sent through the **existing download-logger Apps Script** ([`scripts/google-sheets-download-logger.gs`](../scripts/google-sheets-download-logger.gs)) and its existing `GOOGLE_SHEETS_WEB_APP_URL`.

`/api/chat/report` posts JSON with `type: "chat_issue"`. The script sends those posts to the `Chat issues` tab. Everything else is still routed by `assetType` to the `Submissions` tabs exactly as before, so download logging is unchanged.

Sanity was considered and not chosen:

- Writing to Sanity from the live site would need an Editor-level `SANITY_API_WRITE_TOKEN` deployed at runtime. The CMS setup deliberately never deploys the write token ([SANITY-CMS-INTEGRATION.md §4](SANITY-CMS-INTEGRATION.md#4-environment-variables)), and on the current plan that token could edit every page of the site.
- Sanity is the editorial CMS. Feedback rows would clutter Studio for content editors. A sheet is easier to triage, filter and share.

### Setup (one-off): update the existing Apps Script

**No new env vars, secrets or `apphosting.yaml` changes are needed.** Production already has `GOOGLE_SHEETS_WEB_APP_URL`. Only the deployed script needs updating:

1. Open the existing **GIRAI download logger** project at [script.google.com](https://script.google.com). This is the project whose web app URL is `GOOGLE_SHEETS_WEB_APP_URL`.
2. Replace the editor contents with the latest [`scripts/google-sheets-download-logger.gs`](../scripts/google-sheets-download-logger.gs) and save.
3. Publish it with **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. This keeps the same `/exec` URL. Do **not** use *New deployment*, which creates a new URL.
4. Submit a test report from the assistant. A `Chat issues` tab (bold, frozen header row) appears in the Report Downloads spreadsheet with the report as its first row.

Until step 3 is done, the old script answers report posts with `{ ok: false, error: "Unknown assetType: undefined" }` and writes nothing. The route treats that as a failure (see below) and its log line says the script needs republishing.

**Optional override.** To store reports through a different Apps Script deployment, set `GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL` (server-only secret, never `NEXT_PUBLIC_`). When set, it takes precedence over `GOOGLE_SHEETS_WEB_APP_URL` for issue reports only. That deployment must handle `type: "chat_issue"` posts the same way. Most setups should leave it unset.

The web app URL is the only credential. Treat it as a secret: don't commit it or paste it into chats or tickets.

### When no URL is configured, or the script rejects a report

Missing configuration is expected on preview and dev environments.

- If neither `GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL` nor `GOOGLE_SHEETS_WEB_APP_URL` is set (empty values count as unset), `POST /api/chat/report` returns **503** with a friendly message: *"Issue reporting isn't available right now. Please try again later."* The form shows it inline and the user can keep chatting.
- The server logs `[chat/report] Neither GOOGLE_SHEETS_WEB_APP_URL nor GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL is set — issue report was NOT stored.` In `development` it also logs the unsaved report, so you can test locally without a sheet.
- If Apps Script fails, the route returns **502** with *"We couldn't send your report. Please try again."* and logs the error. Apps Script often answers HTTP 200 even on failure, so the route also checks the body and requires `{ "ok": true }`. Failures include a wrong URL, a non-200 status, `{ ok: false }` (for example `Unknown assetType: undefined` from a script without the `chat_issue` branch, which adds a republish hint to the log), an HTML or other non-JSON page, or a 10-second timeout. The error is also captured to PostHog.

### What each report contains

| Column | Source |
|--------|--------|
| Timestamp (UTC) | Server time, ISO 8601 |
| Category | Optional: incorrect answer, links or sources, chart or table, error or no response, off-topic, something else |
| Description | Required, 5–2,000 characters |
| Page URL | The page the chat was opened on |
| Chat ID / Chat title | Local chat id, and a title taken from the first question |
| Reported message role / Reported message | The reply the user flagged (up to 4,000 characters). Blank when reported from the header |
| Transcript (recent turns) | Last 12 turns, up to 1,500 characters each and 12,000 in total. Tool names are noted as `[tools: …]` |
| User agent | Browser string, up to 300 characters |

The form tells users that the conversation and page address are included, and asks them not to add personal information. No IP address, name or email is stored.

### Validation and abuse protection

All of this lives in `src/app/api/chat/report/route.ts`:

- A Zod schema validates the body. Control characters are stripped and line endings normalised.
- The description is length-checked. Context fields are truncated rather than rejected.
- The page URL must be `http(s)`.
- Bodies over 64 KB are rejected.
- Rate limit: 5 reports per IP per 10 minutes, kept in memory like `/api/chat`.
- The Apps Script (`logChatIssue` in `scripts/google-sheets-download-logger.gs`) stores every value as plain text, prefixing values that start with `= + - @` or a tab or line break with an apostrophe so nothing is evaluated as a formula. It caps cells at 49,000 characters, under the Sheets limit, and uses a script lock for concurrent appends.

---

## 2. Local chat history

### Behaviour

- The current conversation is saved to `localStorage` (key `girai-assistant-chats`) whenever it settles: when a question is sent, a reply finishes, or a reply is stopped or fails. It is not saved on every streamed token.
- After a refresh, or after closing and reopening the tab, the assistant opens on the last conversation.
- **New chat** starts a fresh conversation. The previous one stays in **Chats**.
- **Chats** (header) lists saved conversations, newest first, with a title from the first question and a relative time ("5 minutes ago", "yesterday", "12 Nov"). Selecting one restores it, and follow-up questions carry that conversation's context to the model.
- **Delete** (bin icon) removes a chat at once and shows **Undo** for 8 seconds.
- Chats are per-browser. Nothing is sent to a server except as part of normal `/api/chat` requests.

### Bounds

- At most **20 chats**. The oldest by last activity are dropped.
- At most **40 messages per chat**, the same as `MAX_MESSAGES` in `/api/chat`, which never sends older turns to the model anyway.
- About **1.5M characters** in total. If that is exceeded, or the browser reports `QuotaExceededError`, the oldest non-active chats are dropped until it fits.

### Robustness

- **SSR and hydration:** the store is read through `useSyncExternalStore` with an empty server snapshot, so server HTML and the first client render match. Saved chats load right after hydration. `window` and `localStorage` are only touched in the browser.
- **Corrupted or foreign JSON:** the store parses defensively, dropping invalid chats and messages and resetting on an unknown version. It never throws.
- **Storage unavailable** (private mode, disabled storage): history still works in memory for the current page.
- **Multiple tabs:** a `storage` listener refreshes the list from other tabs without switching the conversation this tab is showing.
- **Replaying old chats safely:** the saved copy leaves out incomplete tool calls, OpenAI-hosted tool steps (`file_search`, `web_search`) and provider metadata. Otherwise a resumed chat would reference items stored on OpenAI's side that can expire, and follow-ups to an old chat would fail. Answer text, sources and GIRAI tool results (tables and charts) are kept.

---

## 3. QA checklist

**Chat history**

1. Ask a question and wait for the answer. Refresh the page and reopen the assistant: the conversation is still there. Ask a follow-up such as "and how does that compare to Ghana?" and check that the answer uses the earlier context.
2. Click **New chat** and ask something else. Open **Chats**: both conversations are listed with readable titles and times, and the current one is marked "Current".
3. Select the first chat: it is restored. Send a follow-up: it continues correctly and the chat moves to the top.
4. Delete a chat, then click **Undo**: it comes back. Delete again and wait 8 seconds: it stays deleted.
5. Delete the chat you are viewing: the view resets to an empty new chat.
6. In DevTools, set `localStorage["girai-assistant-chats"]` to `{bad json` and reload: the assistant opens empty, with no errors.
7. Keyboard: Tab to **Chats** and press Enter. Focus moves to the current chat. Tab through the list (each chat has its own delete button), Enter opens a chat, and Escape closes the panel and returns focus to **Chats**. A second Escape closes the assistant.

**Report issue**

1. With neither env var set: submit a report. You should see the friendly "isn't available right now" message, the server log line, and the chat still working.
2. With `GOOGLE_SHEETS_WEB_APP_URL` set and the updated script published: submit from the header and from a reply's **Report** button. Check you see "Sending…", then "Thanks for the report", and a new row in the **Chat issues** tab with timestamp, page URL, chat title, the reported message and the transcript.
3. A description under 5 characters shows an inline error and is announced by screen readers (`role="alert"`).
4. Escape, **Cancel**, the close button and **Back to chat** close the report form without closing the assistant, and focus returns to the button that opened it (the header **Report issue** button, or the reply's **Report** button). If that reply's button is no longer on screen, focus goes to **Report issue**.
5. Reporting a reply: the "Response being reported" preview reads as plain text, with no `[tools: …]` note, link targets or markdown symbols. The saved report still has the raw text and the tools note.
6. Closing the assistant (Escape or X) returns focus to the launcher button.
7. Six reports in quick succession: the sixth is rate-limited with a friendly message.
