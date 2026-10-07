# Unified-number inbox experience

Local feature branch: `codex/unified-chat-experience-8604cbcc`. Development preview: `http://127.0.0.1:5228/manychat-inbox-preview.html` (synthetic clients/messages only). The migration is not applied to production.

## Source patterns and behavior

Audited Wassel's `origin/main` at `3df1d57ab0a69e26725ffef980f64d0ddc24c0a4`, specifically `ChatDetail.tsx`, `ChatList.tsx`, and `prefChips.ts`. Source was read only; no Wassel production data, credentials, or resources were accessed. The resulting Alkhoyool behavior follows its close/reopen actions, client preference chips, explicit linking, and embedded client profile.

- Open/Closed/All filters apply on the server before the 60-contact page limit, together with All/Clients/Other and name/phone search.
- Close chat preserves all imported history. Reopen returns it to the open queue. A newly imported inbound message after the close watermark makes the conversation open again; outgoing messages and system activity do not.
- These are **Alkhoyool inbox states**. They do not alter native ManyChat open/closed status.
- The conversation header presents the linked client, original conversation number, preference chips, profile access, and linking controls. Expanded details present model-labeled CRM fields plus imported ManyChat tags and custom fields.
- Client selection uses the existing client picker. Selecting a result does not save: Confirm link is required. Change and Unlink use the authoritative `alkhoyool_manychat_client_links` table already deployed by the history session. The original source number and reply recipient are preserved.
- The full existing `ClientDetailPage` opens over the conversation from its name, avatar, or Profile action. The conversation stays available underneath. Missing client records are loaded through the existing caller-authenticated store read.
- The scoped history viewer inside a client profile retains its injected archive API and does not recursively embed inbox/profile controls.

## Storage and authorization

Forward migration `20261007165234_alkhoyool_manychat_inbox.sql` adds inbox state, operator audit entries, and a partial inbound-message index. It extends the mapping method constraint to distinguish manual selections from the existing exact-phone backfill. It does not rewrite the original backfill or imported payloads.

Authenticated foundation administrators call narrow RPCs. Private definer functions fix their search path and validate the caller. Direct browser writes, anonymous access, non-admin access, and service-role invocation of the new RPCs are denied. Concurrent state changes use a revision check and lock; mapping changes compare the previous client under a row lock. Failure is displayed and current state reloaded rather than reporting success.

Any future automated mapping refresh must preserve manual choices and consult unlink audit entries before rematching an explicitly unlinked contact. No ongoing automated remapping is introduced here.

## Local verification

`node scripts/manychat-inbox/database-checks.mjs` exercises 13 PGlite checks: existing mapping reuse; default state; filters before paging; close/reopen watermarks; stale revisions; inbound versus outgoing/system activity; operator audit; first-link/change/unlink; invalid client rejection; unchanged source phone/history; direct write restrictions; non-admin and anonymous denial.

Browser verification uses the synthetic preview, in Arabic and English, desktop and 390px mobile: close/reopen, rapid double-click suppression, inbound reopening, expanded formatted fields, full profile loading, explicit link confirmation, unlink, failure visibility, and unchanged conversation recipient after relinking. The preview's reply API is disabled and sends no customer messages.

Before release, rebase onto fresh main, run `scripts/verify-session.ps1`, acquire the independent Alkhoyool release lock, inspect live migration history, apply the new migration once, and verify caller authorization plus the production UI. Deployment and activation require a new explicit release request.
