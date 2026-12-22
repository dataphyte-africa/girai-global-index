# GIRAI Assistant — turning it on and off

**Status (22 Dec 2026): offline in production**, pending GCG review and
sign-off (expected after 4 Jan 2027). All of the assistant's code remains in
place. One code constant hides it.

## The switch

`src/lib/ai/feature-flag.ts`:

```ts
export const AI_ASSISTANT_ENABLED: boolean = false;
```

It is a plain constant in the code, not an environment variable, so it ships
through the normal PR/merge/deploy flow and behaves the same on any host. No
hosting settings are involved. While it is `false`:

| Surface | Behaviour |
|---|---|
| Launcher button and chat panel (`AiAssistantProvider`) | Not rendered on any page |
| `POST /api/chat` | `404`, before any OpenAI call or rate-limit bookkeeping |
| `POST /api/chat/report` | `404`, nothing is written to the issue-report sheet |

The rest of the site does not depend on the assistant and works as usual.
Saved chats stay in each visitor's browser (localStorage) and come back
when the assistant is turned back on.

## Re-enable (one step)

In `src/lib/ai/feature-flag.ts`, change `AI_ASSISTANT_ENABLED` from `false` to
`true`, open a PR, then merge and deploy.

No other change is needed. `OPENAI_API_KEY`, `OPENAI_VECTOR_STORE_ID` and the
issue-report Apps Script settings are untouched and still configured.

For local development, flip the same constant and restart `pnpm dev` (don't
commit it unless you mean to re-enable production).

## Turn it off again

Set `AI_ASSISTANT_ENABLED` back to `false`, open a PR, then merge and deploy.

## Check after a deploy

- Homepage: the launcher button (bottom right) is shown when enabled and
  absent when disabled.
- `curl -i -X POST https://www.global-index.ai/api/chat -H 'content-type: application/json' -d '{"messages":[]}'`
  returns `404` when disabled, and `400 messages must be an array`-style
  validation errors (never `404`) when enabled.
