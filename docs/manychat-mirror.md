# ManyChat history and ongoing message mirror

Assessment date: 7 October 2026. Source account: ManyChat 1569714, الخيول العربية.
Target application: independent Alkhoyool OS, Supabase `bcarvwvdwybriatohjoz`,
Vercel `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`.

This contains the feasibility assessment and a local collector prototype. No
Browserbase history collection job, ManyChat automation change, production import, migration,
deployment or ongoing sync was executed. The earlier contact-export task is not
part of this fork. The owner subsequently requested reuse of the existing
Browserbase setup structure and no new Browserbase project.

## Decision

Use a dedicated authenticated browser collector for history and reconciliation.
Browserbase is a suitable host, with one ManyChat-specific persistent Context in
the existing authorized Browserbase project. Use deterministic browser selectors
and DOM extraction, rather than an LLM interpreting every conversation. Authenticate
once through Browserbase Live View. Reuse the session/Context API structure in
`worker/src/portals/browserbase.ts`; this CLI creates no new project or Context.
Source-company database access and environment copying remain outside this task.

For continuing sync, monitor the latest activity across all chat states/channels,
then fetch the conversations that changed. ManyChat External Request hooks can
wake the collector sooner where their coverage has been verified. They are a
supplement, not a proven universal inbound/outbound event feed.

## Evidence collected

- The source Contacts page showed 11,629 contacts during this assessment. This is
  a contact count, not a verified conversation or message count.
- Inbox offers Open, Closed and All chats filters, newest/oldest ordering and
  channel selection. Closed conversations are accessible separately from the two
  currently open conversations.
- One existing closed WhatsApp conversation rendered 14 message blocks carrying
  `data-mid` attributes with actual `wamid.*` message IDs. Incoming/outgoing
  direction appears in the surrounding message wrapper; bot output has a separate
  wrapper marker. System events also appear, but some have no message ID.
- Message wrappers expose a date tooltip such as `06 Oct 2026, 18:00`. The observed
  DOM timestamp has minute precision. Preserve its original text and precision;
  do not claim seconds or infer timezone solely from the developer machine.
- The history list is a scrolling container with more content than the viewport.
  Loading every older page, establishing a terminal history boundary and capturing
  media were not verified. Shared browser-extension pointer actions were unreliable
  during those checks; a dedicated browser pilot remains necessary.
- Existing history includes rules named `Sheet Sync - Incoming Messages` and
  `Sheet Sync - Team Reply`. The incoming rule is active and fires when the custom
  field `User_Message_Date (AA)` changes, forwarding to an existing Apps Script
  endpoint. No action was tested or changed. The team-reply rule name was observed,
  but its actual trigger and body were not verified.
- A custom field change is not inherently an event for every message. Coverage
  depends on what updates that field, how rapid messages are handled, automation
  pauses and whether repeated values generate a change. Do not replace the
  existing forwarding configuration until the new path is validated.

## Backfill procedure

1. Start activity monitoring and record a backfill start watermark before crawling
   older messages. Buffer new activity while backfill runs.
2. Enumerate conversation links from All chats across connected channels and both
   open/closed states. Reconcile them with an authoritative contact inventory if
   available: automation-only contacts and conversations without recent messages
   must not disappear from the inventory. Record contacts with no retained history
   separately. A single recent Inbox page is not an inventory.
3. Process a bounded queue of conversations in one browser session. Test a small
   number of tabs before increasing concurrency; Browserbase advises avoiding
   simultaneous sessions on the same Context. Save progress after each history page.
4. Capture every message page while navigating backwards to a verified earliest
   boundary. Store source ID, channel, contact ID, direction, text, original date,
   timestamp precision, author/bot markers, visible buttons/templates, quotes,
   attachment references and source order wherever exposed. Preserve system events
   separately from customer messages.
5. Deduplicate by account, channel and source message ID. Repeated identical texts
   in the same minute remain separate messages. Missing-ID items need an explicit
   fallback identity and confidence marker; do not silently merge them by text/date.
6. Preserve a private raw archive plus normalized records. Download attachments
   that are actually available through the authenticated browser into private
   Alkhoyool storage; record expired/unavailable bytes instead of implying a media
   URL is a durable backup. Attachment retrieval has not yet been proven.
7. Report discovered/completed/failed conversations, messages, earliest boundaries,
   attachment outcomes and remaining gaps. Estimate total time after a measured
   pilot. Browserbase does not provide an instant bulk download or recover messages
   ManyChat has already removed or no longer exposes.

## Continuing sync

Keep an activity watcher on the All chats list. Scan a recent overlapping window
on a configurable interval, initially targeting 30–60 seconds, and enqueue any
conversation with changed activity. This is a target to measure, not a verified
latency guarantee. Include outgoing team/bot messages and closed conversations;
watching only Unread or Open chats loses coverage.

Fetch changed conversations and append missing IDs. Preserve observed edits and
revocations as changes to the same source message, with provenance. Absence from
one partially loaded page is not evidence of deletion. Reconcile an overlapping
window after each restart and periodically revisit older activity to detect gaps.

Verified ManyChat External Requests may serve as wake-up signals containing the
contact ID; the worker can then fetch the authoritative thread. Default Reply and
mutable last-input fields alone do not demonstrate complete history, media or
outgoing-message coverage. Add hooks without replacing the user's customer flows.

On login expiry or account mismatch, stop collection and show a stale-sync state.
Renew the browser session through a user login; do not silently switch accounts.
Measure browser time and transfer volume before enabling continuous operation.

## Alkhoyool integration

The app already loads paginated message rows and subscribes to live changes in
`src/stores/appStore.ts`; `src/pages/Chats/ChatsSplitPage.tsx` activates the chat
subscription. `src/lib/haberchat/clientHistory.ts` aggregates conversations linked
to a client. The existing adapters are currently designed around WAHA identities.

Introduce a separately identified ManyChat source with account/channel/contact
mapping, preserving the existing `CHATS_NAMESPACE` and gateway IDs. Link a client
only by a verified phone/channel identity or explicit user selection. Keep unmatched
contacts visible as unmatched, rather than guessing from names. Resolve physical
message duplicates across providers only when a verified cross-source identity exists.

Stage raw and normalized ManyChat data in isolated mirror tables, then add a read
adapter to the current Chats and client-history components. Apply the existing
Alkhoyool account and conversation visibility rules to reads, media and Realtime.
Browser/API/service secrets stay server-side. Display import progress, last sync,
coverage gaps and the ManyChat source; keep composition separate from this read mirror.

Do not bulk insert old messages through the current operational ingest path. The
tracked foundation has message triggers for unretiring clients, campaign replies,
outcome queues, push notifications, outreach and project updates. Actual live trigger
state has not been audited here. History needs a path that cannot replay those sales
effects. New-message mirroring also does not authorize sending or AI replies.

Current `config/isolation.json` keeps external actions and workers disabled, and
`config/whatsapp.json` keeps inbound/send/media-worker capabilities off. Enabling a
new collector, receiver, database path and UI integration requires a scoped capability
change and the repository's normal release verification; broad flags must not be
enabled to make a prototype work.

## First implementation milestone

The local prototype now lives in `scripts/manychat-mirror/`. It provides an
executable Browserbase pilot, bounded incremental watcher, immutable raw JSONL
page archives, normalized message export, checkpoints and coverage receipts. Thirteen
local checks pass for ID deduplication, crash recovery, overlap reconciliation,
source/account guards and project isolation. No app adapter has been added yet.

A subsequent Chrome UI probe inspected ten existing closed WhatsApp conversations.
Nine initial windows contained 111 message IDs combined. The tenth thread expanded
from 14 to 34 IDs after scrolling, reaching 4 October 2026. Applying the extraction
fields to another real thread yielded 12 message IDs, no unknown directions or
missing timestamp tooltips, and eight ID-less observations. This verifies browser
DOM extraction signals and one older-page load, not a complete Browserbase pilot.
No media elements were found in these sampled message blocks.

Run a ten-conversation read-only pilot in a dedicated Browserbase session, spanning
long/old threads, incoming text, bot/team replies, rapid repeated messages, attachments
and multiple channels where available. Verify earliest history boundaries, stable IDs,
direction, timezone/precision, unread/assignment effects, media bytes and restart
deduplication. Do not send customer messages to generate fixtures.

The pilot should produce a private JSONL archive and a counts/coverage receipt.
Then test the app adapter with synthetic data and prove anonymous/cross-user denial.
Only after these checks should the full backfill and continuing collector be activated.
The owner later authorized locating the existing Browserbase settings in Wassel
files. Its `.env.local` contains a working Browserbase key/project; a live project
check returned HTTP 200. The login helper reads only the Browserbase entries for
use and saves no copy of that environment or key. A ManyChat-only Context and
twenty-minute manual-login session are prepared in that existing project. The
remote ManyChat login page was visibly verified. Facebook sign-in reached repeated CAPTCHA
challenges before code-delivery choices. The owner stopped that route; the session
was released and its API status verified as COMPLETED. Sign-in remains pending;
no history collection or app feed has run. The local helper starts the closed-thread
pilot after the user opens the correct account's Inbox. The owner selected an
alternative: transfer only ManyChat cookies from the authenticated Chrome profile
into this existing Context. `cookie-sync.mjs` is prepared, with a strict domain
allowlist and no cookie-file output. This transfer has not run; Chrome remote
debugging was enabled manually, and the owner repeatedly approved Chrome's prompt.
Chrome 154's connector still timed out before connection, cookie reads or transfer,
including a three-minute attempt using Chrome's published endpoint. All attempts
stopped without creating a new Browserbase session. The precise handshake failure
remains unresolved. The browser tool blocked navigation to Chrome settings, so no
settings workaround was attempted. The helper now accepts `--cookie-file` for a
ManyChat-only JSON export kept outside the checkout. It normalizes cookie-editor
expiry/same-site fields and rejects mixed-site files. This manual import has not
run; authentication, archive pilot, context reuse and app feed remain unverified.

## Primary references

- [ManyChat Inbox and history](https://help.manychat.com/hc/en-us/articles/14281070478748-Manychat-Inbox)
- [ManyChat External Requests](https://help.manychat.com/hc/en-us/articles/14281285374364-Dev-Tools-External-request)
- [ManyChat custom rules and field-change triggers](https://help.manychat.com/hc/en-us/articles/14281170185628-How-to-set-custom-rules-with-Triggers-Conditions-and-Actions)
- [ManyChat Default Reply and last text input](https://help.manychat.com/hc/en-us/articles/14281159586588-Default-Reply-in-Manychat)
- [Browserbase persistent Contexts](https://docs.browserbase.com/platform/browser/core-features/contexts)
- [Browserbase authentication and Live View](https://docs.browserbase.com/platform/identity/authentication)
- [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)
