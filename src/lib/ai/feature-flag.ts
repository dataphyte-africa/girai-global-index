/**
 * Master switch for the GIRAI Assistant.
 *
 * Offline since Dec 2026 pending GCG sign-off. Setting this to `true` brings
 * back the launcher, the chat panel, /api/chat and /api/chat/report. It is a
 * plain code constant (no env variable), so re-enabling is a normal PR that
 * ships on any host — see docs/AI-ASSISTANT-ENABLE-DISABLE.md.
 *
 * Typed as `boolean` so the disabled code paths still type-check.
 */
export const AI_ASSISTANT_ENABLED: boolean = false;
