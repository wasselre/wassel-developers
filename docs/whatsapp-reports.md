# Sales WhatsApp reporting

Target: Alkhoyool OS only, Supabase `bcarvwvdwybriatohjoz`, Vercel
`prj_3JCxT3zGMQ1nKh955sobce5A2HAx`, ManyChat account `1569714`.
Local implementation; no live migration, deployment, source mutation, outbound
message, provider activation or release lock by this session.

## Source audit — 7 October 2026

Read-only live queries verified 11,629 contact profiles, 198,715 unique WhatsApp
messages (52,408 incoming; 146,307 outgoing), and 184,419 separate system events.
WhatsApp messages span 21 July 2024 to 7 October 2026. All contacts have complete
retained histories and the inventory-terminal/completeness flags are true. Last
successful publication: 7 October 2026 15:00:47 UTC. These flags establish the
imported retained snapshot, not live synchronization or universal source coverage.
The native/current-number `chat_messages` table contains zero rows.

There are 11,296 outgoing messages with both an explicit `bot=false` value and a
source `senderSource.user_id`. Another 135,011 outgoing messages have no verified
human or bot attribution. Do not label that unknown cohort as automation.
Recorded employee labels can be grouped by source ID, but they do not establish
current CRM ownership, sales performance, duty rosters, or conversion attribution.

There are 4,459 messages with nonempty native `model.error_code` values (codes
0, 1 and 2); their semantics are not established. They are labeled **source error
code**, not failed delivery. No universal delivered/read timestamps or receipt
statuses were found. No delivery/read rate or revenue/conversion metric is exposed.

Content kinds include text, attachments, templates, interactive lists, questions,
images, files, audio, stickers, videos, locations and unsupported content. System
events preserve assignment/reassignment, thread open/close, automation, tags,
custom-field changes and URL clicks; these are excluded from message counts.
Profiles preserve contact identifiers, tags and custom fields. These could support
additional event reports later, after definitions and privacy scope are reviewed.

## Metrics and evidence

Both sections collapse and open on click; only one is open at a time. Panels load
when first opened and preserve their controls when hidden again.

The WhatsApp section covers the unified-number imported snapshot only. It has
Riyadh date presets/custom dates, equal-length preceding-period comparison,
received/sent cards, daily/hourly activity, message-type and recorded-team-sender
tables, and 50-row supporting-record pages.

SQL aggregates one message per `(contact_id, source_message_id)` within the fixed
account/channel. Parts sharing a message ID do not inflate totals. Missing IDs
fall back to their stable source key. System events and other channels are excluded.
The received and sent source directions define message volume. Unique contacts
are contact counts, not native CRM client counts. Their evidence pages use one
representative message per contact and retain the same cohort size.

Reply reporting uses one cohort per contact: its first incoming message **inside
the selected period**, followed by the first explicitly identified team message
strictly later and before the inclusive Riyadh period ends. All nonempty source
error codes are conservatively excluded from reply evidence. Same-timestamp,
bot and unattributed outgoing messages cannot prove a human reply. Average/median
wait uses only matched contacts. Waiting means **no recorded qualifying first
team reply by period end**, not a current unread backlog, first-ever conversation,
per-message SLA, or proof that nobody replied. These definitions are available in
metric tooltips and this document; the dashboard keeps title-only numeric rows.

Counts in evidence are checked against the clicked metric. A changed count shows
a history-changed notice; the two RPCs do not claim one shared snapshot across
separate requests. Contact links open the existing unified history workspace;
no unsupported contact-specific route is invented.

## Permissions and performance

Functions use `SECURITY INVOKER`, fixed empty search paths, the approved foundation
administrator check and existing mirror-table RLS. Public and anonymous execution
is revoked. The application also requires administrator and WhatsApp page/model
access, and remounts/clears results when the authenticated identity changes.
No service key, provider request, business-row write, ownership change, trigger,
outbox, cron, external worker or integration is introduced.

Summaries are computed on the server. The browser fetches small aggregates and
50 evidence rows, never all 198,715 message payloads. The partial time index bounds date scans before message aggregation. SQL has no write statements
inside report functions. Ranges are limited to ten years, evidence offsets are
bounded and SQL filters are typed JSON comparisons without dynamic SQL.

## Local verification and release

`node scripts/whatsapp-reports/database-checks.mjs` exercises the actual migration
in disposable PGlite: deduplication, native/system exclusion, Riyadh boundaries,
sender partitioning, reply timing/error/bot ambiguity, summary/evidence consistency,
empty dates, invalid input, RLS, anonymous/unapproved denial and write denial.
This is synthetic verification, not proof of live installation or live performance.
The synthetic browser preview is `whatsapp-reports-preview.html` on reserved port
5227; its data never reaches providers or the database.

Migration `20261007161502_alkhoyool_whatsapp_reporting.sql` is **unapplied**. It
adds read-only reporting functions, a date-range index and narrowly scoped execution grants, referencing
the already-installed read mirror. Follow AGENTS.md for any explicitly authorized
release: lock, fresh-main rebase, exact candidate verification, live migration
history reconciliation, reviewed one-time migration, live admin/denial/count
checks, performance measurement, push and exact production SHA/alias/UI checks.
Do not reapply mirror/reply/client-link migrations owned by other sessions.
