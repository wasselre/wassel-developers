# Unified-number inbox experience

Feature branch: `codex/unified-chat-experience-8604cbcc`. Development preview: `http://127.0.0.1:5228/manychat-inbox-preview.html` (synthetic clients/messages only). Deployment evidence is recorded on the shared session board.

## Source patterns and behavior

Audited Wassel's `origin/main` at `3df1d57ab0a69e26725ffef980f64d0ddc24c0a4`, specifically `ChatDetail.tsx`, `ChatList.tsx`, and `prefChips.ts`. Source was read only; no Wassel production data, credentials, or resources were accessed. Alkhoyool follows its close/reopen actions, client preference chips, and embedded client profile. Per the owner's subsequent instruction, linking is entirely automatic by phone.

- Open/Closed/All filters apply on the server before the 60-contact page limit, together with All/Clients/Other and name/phone search.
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

`node scripts/manychat-inbox/database-checks.mjs` exercises 20 PGlite checks: existing mapping reuse; default state; filters before paging with more than 60 contacts; close/reopen watermarks; stale revisions; inbound versus outgoing/system activity; operator audit; automatic matching for new/changed clients and imported contacts; duplicate/conflicting/suffix rejection and duplicate removal; service-import triggers; unchanged source recipient/history; absence of manual RPCs; private-cache restrictions; non-admin and anonymous denial.

Browser verification uses the synthetic preview, in Arabic and English, desktop and 390px mobile: close/reopen, rapid double-click suppression, inbound reopening, expanded formatted fields, full profile loading, removal of manual linking, and failure visibility. The preview's reply API is disabled and sends no customer messages.

The bound release helper `scripts/manychat-inbox/release.mjs` dry-runs/applies/verifies only these two migrations, preserving source records/history and the CLI migration versions. Release requires fresh main, full checks, the independent Alkhoyool release lock, actual migration-history reconciliation, and caller/production UI verification. Provider sending/collector activation remains separately disabled.
