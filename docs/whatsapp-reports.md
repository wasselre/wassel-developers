# Sales WhatsApp reporting

Target: Alkhoyool OS only, Supabase `bcarvwvdwybriatohjoz`, Vercel
`prj_3JCxT3zGMQ1nKh955sobce5A2HAx`, ManyChat account `1569714`.
Reports read the imported history without changing clients or messages.
Installation and production verification are recorded on the shared session board.
The release helper verifies the bound project, exact migration history and access.
Deploying reports does not activate providers, models, workers or message sending.

## Current scope

Calls and WhatsApp are exclusive collapsible sections under Sales Dashboard.
Panels load on first opening and preserve their filters when collapsed.
WhatsApp shows only:

1. Clients contacting us: distinct incoming WhatsApp contact IDs during the period,
   split into replies to our broadcasts and clients who contacted us on their own
   (the latter split again into first-time and returning).
2. What clients ask about: topics and project names recognized in incoming text/menu
   selections, counted as distinct contacts per category.
3. Average wait after requesting a salesperson: first recognized request per
   contact in the period to the first identified human reply strictly after it.
   A flow sent from ManyChat Live Chat counts as a human reply (see below).
   Answered and unmatched clients appear separately, with request/reply evidence.

There are no message-volume cards/charts, sender leaderboards or quality scores.
Date presets/custom dates, Riyadh boundaries, previous-period comparison and
50-client supporting-record pages remain available.

## Definitions and limits

Human reply (`20261012121341`, owner 2026-10-12): a message whose source names a
staff sender, or a flow a staff member sent from ManyChat Live Chat. The flow's
own messages carry no sender, so the reply time is the `flow_send_from_lc` event.
The person is the `assigned_by` on the `seq_resume` event up to 2 minutes before
it, else «ManyChat Live Chat». This is the same rule Level Zero uses
(`capture_flow_from_live_chat`, `20261012170000`). Automatic flow and bot
messages never count. On 2026-10-11 the change moved answered/waiting sales
requests from 5/7 to 11/1.

First-time means the earliest incoming message in the imported retained history
falls in the selected period. Outbound-only, system and non-WhatsApp records do
not establish arrival. This is an observed WhatsApp contact count; it does not
prove a newly created CRM client, marketing acquisition, unique person across
phone numbers, or qualified sales lead. CRM linking is owned by another session.

Broadcast reply (`20261012091244`, owner 2026-10-12): the contact's first incoming
message in the period came within 7 days after a WhatsApp template we sent them,
with no incoming message from them in between. Templates are the only
business-initiated WhatsApp messages (broadcasts and template outreach), so this
separates replies to us from clients reaching out. The mirror only imports
conversations with activity, so unanswered broadcast sends never appear here; the
broadcast's own results page counts recipients. A client who wrote before the
broadcast in the same period counts as contacting us on their own. The 2026-10-11
Sama Al Khoyool broadcast produced 76 of 82 contacts that week; before the split
24 existing customers replying to it showed as first-time.

Classification v1 normalizes Arabic diacritics, tatweel, alif variants and digits.
Topics cover projects/details, availability, price, finance/instalments, visits,
maintenance and salesperson contact. A contact can appear in several categories;
category counts are not additive. Unclassified means the contact has no recognized
topic or project anywhere in their incoming messages in this period.
Menu navigation beginning with “العودة”/“عودة” is excluded from topics.
Topic keywords show subjects mentioned, not a full semantic interpretation or a
verified statement of purchase intent. Audio/images are not transcribed/analyzed.

Project recognition covers observed “الخيول N” references (including multiple
explicit numbered references in one message), سكينة, أبتاون لايت, سما الخيول and
فيلا 9. These are historical source mentions, not verified inventory/project links.
Unrecognized spelling variants or other projects may be missed.

Sales requests include the audited menu choices “التحدث مع المبيعات” and
“تحدث مع المبيعات”, plus conservative explicit contact-request patterns in
Arabic/English. Merely mentioning sales, or declining contact, is excluded.
The rule list and limitations are visible in the dashboard, and clicked evidence
shows the matching source text. This is a rule-based lower-coverage cohort, not
proof every human request was captured. A request in media may be missed.

Repeated requests by the same contact do not inflate the client count or restart
the timer: the first in-period request is used. A response before that request
does not qualify. Wait is elapsed calendar time, including off-hours. Observation
ends at the earliest of inclusive Riyadh period end, now and last successful
import. A reply after observation end is excluded. Requests that began before
the selected period are not included. Unmatched requests are excluded from the
average and shown separately; they are not a live unread backlog.

Replies require a source sender ID and the collector's `bot=false` marker,
which comes from ManyChat `msgout_lc_whatsapp` live-chat events. This is not
a native explicit bot flag. All nonempty source error codes are conservatively
excluded, including code 0. Unknown/bot senders and equal-timestamp messages cannot
prove a reply. A qualifying recorded reply does not establish delivery/read,
resolution, helpfulness or that its sender is the currently assigned salesperson.
The evidence includes the recorded staff label and reply excerpt; simultaneous
identified replies share the earliest time and are not arbitrarily assigned.

## Source audit — 7 October 2026

Read-only live queries verified 11,629 imported contact profiles, 198,715 unique
WhatsApp messages (52,408 incoming; 146,307 outgoing) and 184,419 separate system
events. Source records span 21 July 2024–7 October 2026. Completeness and inventory
terminal flags are true; last successful import was 7 October 2026 15:00:47 UTC.
These establish the imported retained snapshot, not continuous live synchronization.
Native/current-number `chat_messages` contained zero rows.

11,296 outgoing records have identifiable human source senders; 135,011 have
unverified sender provenance. Do not call that unknown cohort automation.
Seven staff source IDs span different periods and workloads; volume is not a
fair performance ranking. There are 4,459 nonempty native source error codes
(0/1/2), whose delivery semantics are unverified.

Live text audit verified 2,777 “التحدث مع المبيعات” selections and 453
“تحدث مع المبيعات” selections. Other observed choices include projects, unit
availability, project details, visits, maintenance and named projects. These
audits ground the initial rules; dashboard values are calculated per selected
period and count contacts rather than raw selections.

## Implementation, permissions and checks

`20261007161502_alkhoyool_whatsapp_reporting.sql` supplies read-only message
helpers, legacy activity RPCs and a partial account/time index. Message parts
share a stable contact/message identity; their text is concatenated in source
part order for classification. `20261007164428_alkhoyool_whatsapp_client_insights.sql`
adds the classification/cohort helpers and the two client-insight RPCs used by
the current UI. Neither
introduces writable tables, triggers, providers, outboxes, schedules or workers.

All functions use SECURITY INVOKER and empty search paths. Existing mirror RLS
and the approved foundation-admin check are authoritative. Public/anonymous
execution is revoked; only authenticated callers receive execution grants.
The UI also requires administrator and WhatsApp page/model access, and clears
results when auth identity changes. No privileged browser key is introduced.
The server computes aggregates; browsers receive small summaries and paged
evidence. Supporting records use one representative per matching contact.
Changed evidence totals show a history-changed notice; separate RPC requests
do not claim a shared database snapshot. No unsupported contact deep-link is used.

Feature checks:
`node scripts/whatsapp-reports/database-checks.mjs` (10 legacy/helper checks) and
`node scripts/whatsapp-reports/insight-checks.mjs` (13 client-insight checks).
The latter tests first/new/returning and broadcast/own-contact counts, channel/system exclusion, multipart
deduplication, Arabic normalization, explicit/negative/ambiguous requests, timing,
multiple project mentions, evidence consistency, paging, observation cutoff,
empty dates, invalid filters and admin/anonymous/RLS boundaries in disposable
PGlite. Synthetic tests do not establish live installation or live performance.

The DEV-only preview `whatsapp-reports-preview.html` on reserved port 5227 uses
synthetic data and no database/provider calls.
For any explicitly authorized release, follow AGENTS.md: fresh-main rebase,
release lock, full verification, live migration-history reconciliation,
one-time reviewed pending migrations, live authorization/count/performance checks,
and exact production SHA/deployment/UI checks. Do not reapply mirror/reply/client
link migrations owned by other sessions.

Release transport: `node scripts/whatsapp-reports/release.mjs --inspect` is
read-only and reconciles the bound project's live history. Under this session's
release lock, `--dry-run` rolls back the reviewed DDL, `--apply` installs only the reviewed pending
CLI-generated versions in one transaction, and `--verify` checks invoker
permissions, existing-admin reads, unapproved/anonymous denial and all displayed
October client/topic/project/request evidence totals. Only the reviewed historical
client-call permission digest and intentionally deferred Maqsam migration are
exceptions to ordinary file/history matching. Application/deployment/CI evidence
must be verified before normal unlock; database installation alone is insufficient.

Historical-query forward correction (`20261007173954`): scalar projection removes
native JSON before the multipart sort; normalization/request classification are
evaluated once; the summary reuses the classified stream for reply timing. A
partial incoming-history index supports first-time/returning lookups. Reporting
operations use a function-scoped 64 MB work-memory allowance, and the two client
RPCs have a bounded 30-second REST timeout. Global/role database settings stay
unchanged. This follows the supported function-level timeout configuration:
https://supabase.com/docs/guides/database/postgres/timeouts#function-level
The release rehearsal and post-install verification also exercise all history.
