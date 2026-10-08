# Unified-number inbox experience

Current follow-up branch: `codex/unified-chat-list-749d9e1f`; prior inbox release: `codex/unified-chat-experience-8604cbcc`. Development preview: `http://127.0.0.1:5228/manychat-inbox-preview.html` (synthetic clients/messages only). Deployment evidence is recorded on the shared session board.

## Continuous inbox follow-up

Branch `codex/unified-chat-list-749d9e1f` audits Wassel's local `origin/main` at `aaad55a484d9a4e99708551632b0722d2c5446e9` (`ChatList.tsx` and `MessageThread.tsx`). It adopts compact filters, avatars, last-message text/time, day separators, and scroll anchoring. No source data or credentials are copied.

Conversation rows load the next 60 as the list reaches the bottom; no page numbers or Previous/Next controls. Background refresh updates the newest rows while retaining older loaded rows. Filter changes dispose old requests. Older messages append to the same timeline, retain the current scroll position and continue receiving newest updates. ResizeObserver keeps the latest bubble visible while pinned, including media/font reflow. Scrolling upward unpins; Jump to latest re-pins.

Forward migration `20261008064741_alkhoyool_manychat_inbox_previews.sql` replaces only the private administrator-guarded list function. Its indexed latest-message lookup excludes system activity and uses sort/part/source-key ordering. It returns the actual message text, timestamp, direction and media kind in the same filtered 60-row batch. Sorting and search use the written last message. Existing public invoker RPC, permission grants, source data and provider settings remain intact. Apply this new migration before releasing this UI; the older two inbox migrations are already installed and must not be replayed. The release helper applies only the pending reviewed versions.

Local checks: 23 database checks plus 6 feed/presentation tests cover actual latest text/time, newer system/contact activity, multipart order, no-message contacts, search, paging/refresh, disposed-request races, duplicate scroll triggers, failed-load retries and Riyadh day boundaries. Preview fixtures contain 135 contacts and 125 messages per conversation. Sender integration is still disabled; the preview cannot send.

## Source patterns and behavior

Audited Wassel's `origin/main` at `3df1d57ab0a69e26725ffef980f64d0ddc24c0a4`, specifically `ChatDetail.tsx`, `ChatList.tsx`, and `prefChips.ts`. Source was read only; no Wassel production data, credentials, or resources were accessed. Alkhoyool follows its close/reopen actions, client preference chips, and embedded client profile. Per the owner's subsequent instruction, linking is entirely automatic by phone.

- Open/Closed/All filters apply on the server before the 60-contact batch limit, together with All/Clients/Other and name/phone/last-message search.
- Close chat preserves all imported history. Reopen returns it to the open queue. A newly imported inbound message after the close watermark makes the conversation open again; outgoing messages and system activity do not.
- These are **Alkhoyool inbox states**. They do not alter native ManyChat open/closed status.
- The conversation header presents the automatically matched client, original conversation number, preference chips, and profile access. Expanded details present model-labeled CRM fields plus imported ManyChat tags and custom fields.
- Matching uses normalized full phone numbers and updates the authoritative `alkhoyool_manychat_client_links` table used by client history. Manual Link/Change/Unlink controls and their RPC are absent. If phone variants point to different clients, or multiple clients share a number, no client is chosen. Source numbers and reply recipients are preserved.
- The full existing `ClientDetailPage` opens over the conversation from its name, avatar, or Profile action. The conversation stays available underneath. Missing client records are loaded through the existing caller-authenticated store read.
- The scoped history viewer inside a client profile retains its injected archive API and does not recursively embed inbox/profile controls.

## Storage and authorization

Migration `20261007165234_alkhoyool_manychat_inbox.sql` adds inbox state, operator audit entries, and a partial inbound-message index. Manual-link implementation was removed before its first live application; the existing phone-only mapping constraint stays intact.

Authenticated foundation administrators call narrow RPCs. Private definer functions fix their search path and validate the caller. Direct browser writes, anonymous access, non-admin access, and service-role invocation of the new inbox RPCs are denied. Concurrent state changes use a revision check and lock. Failure is displayed and current state reloaded rather than reporting success.

Migration `20261007172251_alkhoyool_manychat_automatic_links.sql` adds private indexed phone caches. Initial reconciliation changes only derived links. Database hooks update matches on imported contact inserts/phone changes and client inserts/phone changes/deletions; irrelevant client edits skip matching. Changes use one short transaction lock, acquired before delete row locks/cascades to avoid inverted lock order. Duplicate removal can restore a unique match. Source identities, client data, and message rows are not rewritten. The caches are inaccessible to browser and service roles, and helper functions cannot be directly invoked by them. No worker or remote provider call is introduced.

## Local verification

`node scripts/manychat-inbox/database-checks.mjs` exercises 23 PGlite checks: existing mapping reuse; default state; filters before batching with more than 60 contacts; close/reopen watermarks; stale revisions; inbound versus outgoing/system activity; operator audit; automatic matching for new/changed clients and imported contacts; duplicate/conflicting/suffix rejection and duplicate removal; service-import triggers; unchanged source recipient/history; absence of manual RPCs; private-cache restrictions; non-admin and anonymous denial; actual latest-message previews, search/order, multipart tie-breaks and empty conversations.

Browser verification uses the synthetic preview, in Arabic and English, desktop and 390px mobile: close/reopen, rapid double-click suppression, inbound reopening, expanded formatted fields, full profile loading, removal of manual linking, and failure visibility. The preview's reply API is disabled and sends no customer messages.

The bound release helper `scripts/manychat-inbox/release.mjs` dry-runs/applies only pending versions of these three reviewed migrations and verifies all three, preserving source records/history and the CLI migration versions. Release requires fresh main, full checks, the independent Alkhoyool release lock, actual migration-history reconciliation, and caller/production UI verification. Provider sending/collector activation remains separately disabled.
