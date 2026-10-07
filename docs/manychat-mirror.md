# ManyChat retained history and read mirror

Source: ManyChat account **1569714**, الخيول العربية. Target: independent Alkhoyool
OS, Supabase **bcarvwvdwybriatohjoz**, Vercel **prj_3JCxT3zGMQ1nKh955sobce5A2HAx**.
Evidence date: 7 October 2026. This worktree is local; no migration, application
import, ongoing runtime, push or deployment has been performed.

## Verified collection

- The owner supplied a ManyChat-only JSON cookie export in Downloads. Ten scoped
  cookies authenticated Browserbase to the correct account. A fresh session reused
  the saved login without Facebook, local Chrome or another cookie import.
- The existing Browserbase project is reused by explicit owner authorization.
  Only its Browserbase settings are selected from the authorized Wassel file.
  No source database, business records or environment copy is used. The Context
  contains only the ManyChat session. Keys/cookies/CSRF headers are never printed
  or checked into Git. Archives and connection state remain outside the checkout.
- Facebook CAPTCHA login and Chrome's repeatedly approved debugging handshake
  were unsuccessful; those routes were stopped. Do not repeat that consent loop.
- A DOM pilot archived **227 distinct message IDs in ten closed WhatsApp threads**.
  A subsequent session reconciled one thread without duplicates. Its stable-top
  stopping heuristic was insufficient: the structured transport found **50 IDs
  where scrolling found 34**, including all 34 DOM IDs and 16 older IDs.
- Observing Inbox requests established an authenticated **internal UI transport**:
  `im/loadThreads`, `im/loadMessages`, `subscribers/details`, scoped to account
  1569714. These are not supported public API endpoints. Cookie/CSRF/client
  headers are derived from that account's actual browser request, kept in memory,
  and used only with these exact paths. No send/read-ack/automation endpoint is
  replayed. Opening the bootstrap closed thread may affect its read state.
- Source message/history cursors advance backwards to an explicit `null` terminal
  value. The ten-thread transport pilot archived **338 messages and 321 system
  events**, plus ten full profiles with phone/channel identities, tags and fields.
  A separate closed fixture verified team-reply models and sender metadata.
- All-chats enumeration returned **11,629 unique contacts** and a terminal cursor.
  This matches the previously observed Contacts-page count but has not been
  reconciled with a fresh authoritative Contacts inventory. Full retained-history
  backfill finished: **198,715 unique messages, 184,419 system events and 11,629
  full profiles**. Every enabled channel reached its oldest retained cursor.
- A fresh Browserbase watcher finished with zero pending reconciliations and no
  new source activity. All baseline message/event identities remained present;
  both normalized exports have zero duplicate keys. All 9,227 source latest-event
  IDs are preserved. Five duplicate channel-message events survive in raw pages
  while the normalized export keeps their stable channel-message identity; 2,402
  conversations have no latest-event ID. No timestamp or account-scope mismatch
  was found. This unchanged-source check does not establish new-message latency.
- The actual full-archive publisher dry run mapped **11,629 contacts and 383,134
  message/system items** to the three independent mirror tables. No writes ran.
- The pilot's **29 attachment references** resolved to **14 original-file URLs**,
  all downloaded successfully from the observed `manybot-files.manychat.io` host.
  Two DOM thumbnails were downloaded separately. Neither result proves coverage
  of every image/audio/video/expired attachment in the account.
- The final media pass covered **41,023 original-file references and 3,005 unique
  reviewed original-file URLs**, stored as **807 distinct content files**, with
  zero download failures. **29,698 thumbnail
  references** resolved to **12 distinct thumbnail URLs**, all saved separately.
  Duplicate bytes are stored once under their SHA-256 filename. Fifty-seven
  `wa_unsupported` messages remain preserved as source models; this does not prove
  universal original-media coverage or recover unavailable source content.

## Archive and ongoing collector

Implementation: `scripts/manychat-mirror/`. The transport collector follows
server cursors rather than scrolling thousands of chat pages. Every response is
validated for source account/contact identity before saving. Raw pages are
immutable and fsynced before checkpoint advancement. The manifest is periodically
saved; restart replays only durable pages absent from its committed file index to
recover checkpoint lag. Existing event IDs are loaded per selected contact/channel.
Source message/event IDs retain repeated identical texts and event parts. System events
remain separate from messages. Native source epoch timestamps, sender metadata,
full message models, buttons/templates/quotes and attachment references are kept.

One session contains up to 24 concurrent read jobs, limited to ten read starts per
second with bounded backoff on 429/5xx responses. History sessions stop after
seventeen minutes within Browserbase's twenty-minute timeout. A finite backfill
controller resumes subsequent sessions, stops after repeated failures, and never
publishes to the app. Archive/Context locks prevent concurrent collectors. Session
release is confirmed; an uncertain release retains the Context lock for inspection.

The bounded transport watcher scans newest All-chats pages through an unchanged
page, compares source activity IDs and reconciles changed/new threads through
known event-ID overlap. It preserves historical terminal checkpoints and raw
versions. Discovered activity stays in a durable pending queue until every required
message window has been saved; restart replays both discovery and reconciliation
markers. An unchanged newest page cannot hide unfinished work from an earlier run.
This does not prove universal event coverage, old edit/deletion detection
or a latency guarantee. Periodic broader reconciliation remains necessary. Do not
replace the existing ManyChat forwarding rules or send messages to create fixtures.

Original downloads omit credentials, reject redirects/unreviewed hosts, cap files
at 512 MiB with a free-disk reserve and store SHA-256 names. Known attachment, incoming media and template
header locations on the two observed ManyChat file hosts are included. Expired/
unavailable objects are recorded. Original
files remain private locally; no app Storage upload is active. The prepared pane
can display allowed source images/previews and link to known original media URLs.
These source URLs may expire; the local archive is the separate retained copy.

## Prepared application path

The migration creates only `alkhoyool_manychat_contacts`,
`alkhoyool_manychat_items`, and `alkhoyool_manychat_sync`. It hard-binds account
1569714, permits approved-foundation-administrator reads, and gives only the server
role insert/update rights. There are no operational triggers, cron jobs or writes
to `chat_messages`, `records`, sales queues, notifications or client ownership.

The publisher validates the independent target URL and a dedicated
`MANYCHAT_MIRROR_WRITE_ENABLED=true` setting. It upserts source identities in
batches and advances its publication watermark only after all writes succeed.
The continuing runtime additionally requires `MANYCHAT_MIRROR_COLLECTOR_ENABLED=true`.
An independently bound server configuration is saved privately outside the
checkout with both settings `false`. A separate finite-import configuration was
authorized for the one-time archive upload; its write switch was disabled again
after verification. The continuing runtime remains inactive.
No general worker or external-action flag changes.

The Chats screen now has **Current number** and **Unified number** tabs (Arabic:
**الرقم الحالي**, **الرقم الموحد**). `?source=unified` opens the unified archive;
the previous `?source=manychat` URL remains compatible. Switching providers
clears the native record/line URL so an identifier cannot carry into another
number's conversation. The current number's native composer and ingest remain
separate. The unified tab is administrator-only and reads these mirror tables.
It shows contact names,
phone identifiers, tags/fields, incoming/outgoing history, file links, previews,
native choice captions, team sender labels, system activity, progress
and last sync. Name/phone search queries the entire imported contact inventory.
History pagination preserves multiple parts at the same event ID. Contacts and
history stay at 60 rows per page with previous/next and older/newer/latest
navigation. Current-page polling is coalesced; an older history page stays fixed
while the operator reads it. Source identities preserve repeated identical text.
The pane is
read-only and separate from the existing WhatsApp composer. No names are used to
automatically link or merge customer records across providers.

Arabic/English synthetic browser preview, older-page loading, tag/field rendering
and 390-pixel mobile navigation were verified. Anonymous and another authenticated
user were denied reads in seven synthetic database checks; the approved administrator
could read but not mutate. The migration was applied under the Alkhoyool release
lock as version **20261007145622** to **bcarvwvdwybriatohjoz**. Live counts match
the archive: **11,629 contacts**, **198,715 messages**, **184,419 system events**,
with all **11,629** histories marked complete for the retained Inbox inventory.
An aggregate fingerprint over every imported source key matches the local
archive. RLS/grants were verified, no mirror-table operational triggers exist,
and `chat_messages` remains at zero rows. The source archive watermark is
7 October 2026 at 13:36:15 UTC; this is a historical upload, not continuous sync.
App publication and real new-message latency remain unverified.

The source-only Wassel comparison used its `ChatList.tsx`, `ChatsSplitPage.tsx`
and `WhatsAppNumbersPage.tsx`. Wassel binds chat records to `device_id` and gives
devices local friendly labels/default/active settings. Alkhoyool's newer native
pane also carries a `line` in its route. The unified adapter follows this source
separation while retaining ManyChat contact/channel/source identities; it does
not copy provider credentials, company data or a Haberchat sender into Alkhoyool.

The full session verification passed **429 app tests**, build/API/worker
typechecks, isolation/service-client audits, **13** synthetic Instagram database
checks, **9** session checks and both dependency audits with zero findings.
Separately, **37** collector/reply/publisher checks pass, including concurrent
write failure, drained in-flight batches, unchanged watermark and safe replay.

## Release boundary

Retained-history backfill and fresh-session/identity validation are complete.
Media downloads and the archive content/hash audit are complete. The Downloads
ZIP `ManyChat-1569714-history-2026-10-07.zip` is **1,408,924,576 bytes** and contains
**45,105 entries**. Every ZIP entry passed CRC validation; all **825 recorded
content hashes** matched. A SHA-256 sidecar accompanies the ZIP. The export
excludes cookie files, browser state, connection URLs, provider configuration and
target credentials; its receipt and integrity audit explain coverage.
The one-time migration/import is complete and verified; the app tab change is
local and pending publication. Further schema changes require fresh Alkhoyool
migration history and the release lock. App publication and continuing activation require the owner's
explicit release request under `AGENTS.md`. Keep the private source archive out of
the bundle and repository. Verify the bound production SHA, UI, permissions,
deduplication and freshness before reporting the feed active.

Useful references: [Browserbase Contexts](https://docs.browserbase.com/platform/browser/core-features/contexts),
[session API](https://docs.browserbase.com/reference/api/create-a-session),
[session metadata](https://docs.browserbase.com/platform/browser/core-features/session-metadata),
[Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

Normal one-to-one replies were separately investigated through the native Inbox.
The blocked-network prototype generated and validated the source reply request.
A later, separately authorized finite test recorded one normal WhatsApp reply in
ManyChat. See [reply evidence and implementation plan](manychat-replies.md).
The read collector and app mirror remain read-only; a live outbox/sender is pending.
