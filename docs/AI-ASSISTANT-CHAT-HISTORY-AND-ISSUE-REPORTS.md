# GIRAI Assistant: Chat History & Issue Reports

Two features of the on-site assistant (`src/components/ai-assistant/`):

1. **Chat history.** Conversations are saved in the visitor's browser, survive refreshes and closing the tab, and can be reopened, continued or deleted from a **Chats** panel.
2. **Report issue.** Visitors can report a problem with the assistant from the chat header or from a specific reply. Each report becomes a row in a Google Sheet.

---

## 1. Report issue

### Where reports go, and why

Reports go to a **dedicated Google Sheet through an Apps Script web app**, the same pattern as the data-download form (`docs/google-apps-script-data-download.js`), using a **separate** script and env var.

Sanity was considered and not chosen:

- Writing to Sanity from the live site would need an Editor-level `SANITY_API_WRITE_TOKEN` deployed at runtime. The CMS setup deliberately never deploys the write token ([SANITY-CMS-INTEGRATION.md §4](SANITY-CMS-INTEGRATION.md#4-environment-variables)), and on the current plan that token could edit every page of the site.
- Sanity is the editorial CMS. Feedback rows would clutter Studio for content editors. A sheet is easier to triage, filter and share.

A separate sheet and URL keeps reports apart from download submissions, so each can be shared with different people.

### Setup (one-off)

1. **Create the sheet.** Make a new Google Sheet, for example "GIRAI Assistant – issue reports", in the account that owns the download sheet.
2. **Add the script.** In the sheet, go to **Extensions → Apps Script**, replace the editor contents with [`docs/google-apps-script-chat-issues.js`](google-apps-script-chat-issues.js), and save.
3. **Deploy it.** Go to **Deploy → New deployment**, choose type **Web app**, set *Execute as* to **Me** and *Who has access* to **Anyone**, then **Deploy**. Authorise when prompted and copy the **Web app URL** (it ends in `/exec`).
   - The URL is the only credential. Treat it as a secret: don't commit it or paste it into chats or tickets.
   - The `Chat issues` tab and its header row are created on the first report.
4. **Configure the app.** Set the env var on every environment that should accept reports:

   | Variable | Type | Value |
   |----------|------|-------|
   | `GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL` | **Secret** (server-only) | The `/exec` URL from step 3 |

   - **Local:** add it to `.env.local` and restart `pnpm dev`.
   - **Firebase App Hosting (production):**
     ```bash
     firebase apphosting:secrets:set GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL --data-file - --force
     # paste the /exec URL, then Ctrl-D
     ```
     Then add it to `apphosting.yaml` next to `GOOGLE_SHEETS_WEB_APP_URL`, and redeploy:
     ```yaml
     - variable: GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL
       secret: GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL
       availability:
         - RUNTIME
     ```
     If the deploy reports a permissions error for the secret, run `firebase apphosting:secrets:grantaccess GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL --backend <backend-id>`.
   - **Other preview hosts (for example Vercel):** add it as a server-side environment variable. Do **not** prefix it with `NEXT_PUBLIC_`.
5. **Updating the script later:** use **Deploy → Manage deployments → Edit (pencil) → Version: New version**. This keeps the same URL. A *New deployment* creates a new URL, which you would then have to set again.

### When the variable isn't set

This is expected on preview and dev environments that haven't been configured.

- `POST /api/chat/report` returns **503** with a friendly message: *"Issue reporting isn't available right now. Please try again later."* The form shows it inline and the user can keep chatting.
- The server logs `[chat/report] GOOGLE_SHEETS_CHAT_ISSUES_WEB_APP_URL is not set — issue report was NOT stored.` In `development` it also logs the unsaved report, so you can test locally without a sheet.
- If Apps Script fails, the route returns **502** with *"We couldn't send your report. Please try again."* and logs the error. Failures include a wrong URL, a script error that returns `{ ok: false }`, an HTML error page, or a 10-second timeout. The error is also captured to PostHog.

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
- The Apps Script stores every value as plain text, prefixing `= + - @` so nothing is evaluated as a formula. It caps cells under the Sheets limit and uses a script lock for concurrent appends.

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

1. Without the env var: submit a report. You should see the friendly "isn't available right now" message, the server log line, and the chat still working.
2. With the env var: submit from the header and from a reply's **Report** button. Check you see "Sending…", then "Thanks for the report", and a new row in the **Chat issues** tab with timestamp, page URL, chat title, the reported message and the transcript.
3. A description under 5 characters shows an inline error and is announced by screen readers (`role="alert"`).
4. Escape, **Cancel**, the close button and **Back to chat** close the report form without closing the assistant, and focus returns to the button that opened it (the header **Report issue** button, or the reply's **Report** button). If that reply's button is no longer on screen, focus goes to **Report issue**.
5. Reporting a reply: the "Response being reported" preview reads as plain text, with no `[tools: …]` note, link targets or markdown symbols. The saved report still has the raw text and the tools note.
6. Closing the assistant (Escape or X) returns focus to the launcher button.
7. Six reports in quick succession: the sixth is rate-limited with a friendly message.
