# Normal ManyChat replies from Alkhoyool

This companion feature belongs to `codex/manychat-replies-5710fd46`, development
port 5225. The separate history session owns the WhatsApp tabs, ManyChat mirror
and export. This branch changes none of those files and writes no mirror rows.
It is bound only to Alkhoyool Supabase `bcarvwvdwybriatohjoz` and source account
1569714. No source-company database, customer data or credentials are copied.

## What is implemented

`ManyChatReplyComposer` queues one exact operator-authored text for one source
contact using the caller's Supabase session. The queue derives the actor from
`auth.uid()` and requires the existing foundation administrator guard. Public
RPC wrappers run as the caller; their privileged implementations live in the
private schema with explicit execution grants. Direct browser and service-role
outbox updates are denied. The script service client has its own identity tag.

The companion migration requires the history owner's contacts table. It creates
only reply settings, the reply outbox and a shared browser lease. Both request
and worker capabilities start **disabled**. There are no operational chat writes,
sales triggers, notifications, cron jobs or general worker activation.

The browser adapter uses the saved ManyChat cookie Context in the existing
authorized Browserbase project. It verifies the project, exact source account,
contact and stored WhatsApp recipient. It reads a fresh source reply window and
history baseline; selects the native WhatsApp Reply composer; refuses an existing
draft; and forwards exactly one validated native text-reply POST. WebSockets and
other mutating HTTP actions are blocked, and service workers are bypassed.
The Inbox action pauses automation according to its settings and clears question
context, matching the observed native reply. No API key, cookie or CSRF header
is returned to the browser app or printed in logs.

The previous finite test accepted one normal native reply (HTTP 200, `state:true`)
and a fresh source history read recorded `msgout_lc_whatsapp` with a WhatsApp
message ID. The newly implemented outbox/worker has **not** sent a live message.
Source acceptance is separate from handset delivery or read status; those
statuses are not claimed by this feature.

## Composer experience

The composer follows the inspected Wassel `src/pages/Chats/components/Composer.tsx`
patterns: an expanding text area, a visible send control, busy feedback and
focus returned after completion. It uses Alkhoyool's existing `copper` brand
token; the undefined `primary` color token previously made its white icon
invisible. The Send button now includes text, stays visible when disabled and
has a 44-pixel minimum touch target.

Sending requires clicking Send or pressing Ctrl/Cmd+Enter in the text area.
Enter inserts a line break. Typing, blur, contact selection, status polling and
history updates cannot enqueue a reply. All controls have explicit button
types; a synchronous guard also rejects repeated clicks before React renders.

After queue acknowledgement, the exact text immediately appears in a Queued
receipt and the text box clears. Source confirmation alone promotes it to Sent.
A blocked reply restores the draft; a lost acknowledgement retains the same
locked draft and immutable request identity for explicit recovery. Both states
avoid silently sending a second request. The preview's request counter and
slow/blocked scenarios expose these transitions using synthetic data only.

## Queue state and recovery

The normal path is `queued → preparing → attempting → confirmed`. A pre-send
failure becomes `blocked`; a submitted attempt without conclusive source history
becomes `uncertain`. The worker commits `attempting` before forwarding the POST.
It never retries a source send, including after a lost database acknowledgement.
Queue requests expire after five minutes to avoid delayed surprise replies.

One UUID identifies one immutable actor/contact/text request. Losing the enqueue
response is recoverable by checking that UUID or submitting the exact same
request; changed content under that UUID is rejected. A second request for a
contact with an active or uncertain reply is denied. Drafts are isolated by
contact and remain locked while the request's outcome is unresolved.

Confirmation requires exactly one new source event outside the persisted
baseline, with the exact text, native outgoing type, timestamp near the attempt
and a WhatsApp message ID. Native outgoing text is read from `content.text` as
well as the plain text variant. Identical older messages are never confirmation.
When the native acknowledgement returns complete source events, their IDs also
constrain the history match. A rejected acknowledgement never counts as success.
If acknowledgement identities are unavailable, confirmation uses the exact new
history event; simultaneous identical replies from other ManyChat operators can
remain ambiguous and require review.

`reconcile` reads source history without clicking or arming the send control.
It can change an uncertain request to confirmed only with a new source identity;
absence of an event does not automatically authorize another send. No reset or
resend capability is exposed to the app. Recovery after a killed process or lost
lease requires inspecting the Browserbase session and durable job first.

### Database outages (since 2026-10-12)

On 2026-10-11 the ManyChat collector exited on a database outage, Fly gave up
after 3 restarts and it stayed down for about 16 hours. The sender had the same
exit-on-any-error loop. Now `supervisor.mjs` runs the worker:

- **Before a reply is claimed** (startup probe, lease acquire, heartbeat, claim,
  idle release), failures are retried inside the process: 5 s, 10 s, 20 s …
  capped at 5 minutes. The collector holding the shared lease at startup is
  waited out the same way. While `requests_enabled` or `worker_enabled` is
  false, the worker waits for the gates every minute instead of exiting. It does
  so without the lease or a browser, and probes the source again once both are on.
- **A lost lease or claim reply** may still have committed. The failed cycle's
  token is kept, and before the next cycle any reply it claimed is blocked
  (`preparation_failed`). The browser was never opened for it, so it was never
  sent. Then the lease is released.
- **Once a reply is claimed**, a failure still records it and stops the worker,
  as before. If the database is down at that moment, recording and the lease
  release are retried first, so the lease is not left held. A send result that
  was known but could not be written is written as it was, and the worker then
  continues. Without a result, `preparing` becomes `blocked` and `attempting`
  becomes `uncertain`. A lost `begin` reply therefore yields `uncertain`, even
  though the gate never forwarded the POST. `reconcile` resolves it.
- Recovery only writes outcomes and frees the lease. It never opens a browser,
  arms the gate or sends.
- An unconfirmed browser close still stops immediately and keeps the lease.
- `infra/manychat-replies/fly.toml` uses `[[restart]] policy = 'always'`. Each
  remaining exit leaves the claimed reply recorded, and only `queued` replies are
  ever claimed, so a restart cannot resend it. A restart after a retained lease
  keeps waiting (`browser_busy`) without sending, until the lease is released.
- While the worker backs off, its heartbeat ages past 60 seconds and enqueue
  answers `worker_offline`, so no reply waits silently. After 10 minutes the
  `manychat_replies` channel alert raises an alert and sends a push. Hourly
  reminders follow (`20261012120000_alkhoyool_channel_outage_reminders.sql`).

Checks: `npx vitest run scripts/manychat-replies/supervisor.test.mjs`.

## Hook for the history session

The production integration replaces the read-only footer for the selected
unified-number contact with:

```tsx
import ManyChatReplyComposer from './ManyChatReplyComposer';

<ManyChatReplyComposer
  accountId="1569714"
  contactId={selected.contact_id}
  isAr={isAr}
  mirroredEventIds={items.map(item => item.payload.sourceEventId).filter(Boolean)}
  onRecorded={() => refreshSelectedHistory()}
/>
```

The mirror payload type exposes `sourceEventId`; the bounded refresh callback
coalesces in-flight reads and respects the selected history page. `onRecorded` is a refresh signal, not a
request to append another message or replay ingestion. Passing mirrored source
event IDs removes corresponding confirmation receipts from the composer once
the archive view catches up. Neither contact names nor phone numbers substitute
for source contact identity. The current-number composer remains independent.

Because the mirror is collected separately, the sender's source-confirmed receipt
appears immediately; the history owner then reconciles that source event through
the same authoritative history path. This branch does not assume a stale import
is a running cloud sync.
The history collector must refresh source contact details when new activity
opens a reply window. The initial imported profile alone may have an expired
cached window; the composer uses the database's window decision, not the laptop
clock, and the sender independently validates fresh ManyChat details.

## Browser lease and cloud deployment

### Scoped sender activation, 8 October 2026

The owner explicitly requested normal-reply activation. The reviewed sender
configuration is enabled; general workers and external actions stay disabled.
`infra/manychat-replies/fly.toml` binds a dedicated Alkhoyool sender, with one
512 MiB machine, no public service, and an allowlisted Docker build context.
Its secrets use the independently bound Alkhoyool target and the existing
Browserbase project and ManyChat-only Context already authorized by the owner.
No collector, broadcasts, templates or attachments are enabled by this change.

Use `node scripts/manychat-replies/deploy.mjs` from the committed worktree.
The wrapper stages only explicit sender files in a temporary build directory;
`--build-only` verifies the image without launching a sender. This avoids
Windows Fly configuration-relative paths and uploading unrelated monorepo
files when its ignorefile handling differs. Runtime secrets are staged through
the Fly secrets API, never included in the Docker build or command arguments.

Before announcing readiness, the process obtains the shared database lease and
performs a source-history read with the write-sealed adapter. It never fills or
clicks the composer during this probe. Idle heartbeats are issued only while the
lease is obtainable, so a killed process with a retained lease cannot masquerade
as a ready sender after a restart. Graceful shutdown clears readiness. A stopped
or ambiguous source operation needs inspection; no automatic source send retry
is introduced. A process crash may restart the machine, but cannot reclaim the
retained lease or repeat an attempted reply.
Database outages are retried in-process (see "Database outages" above).

Release order: verify source login and tests; deploy the committed capability;
provision the dedicated app's secrets; enable only the account1569714 database
gates with an empty outbox and free lease; deploy one sender machine; verify its
startup source probe and fresh database heartbeat, then inspect the app composer.
If startup fails, disable both database gates and preserve any retained lease
for recovery. Collector activation requires the same lease protocol first.
ManyChat cookies can still expire and require a fresh owner-provided export.

The regional connection host returned by the authorized Browserbase API is
`connect.usw2.browserbase.com` for `us-west-2`; the sender accepts that exact
host and the original `connect.browserbase.com`, rather than any subdomain.

Deployment and activation evidence are recorded on the session board after
verification. No customer test message is implied by activating the worker.

The source Context has a machine-wide local lock compatible with the collector
and a **shared Postgres lease**. Every cloud collector/manual Context user must
adopt `alkhoyool_manychat_browser_lease(token,action)` before concurrent activation.
Take `acquire`, renew while working and release only after Browserbase reports a
terminal session. Lease ownership never expires automatically. An uncertain
session creation or release keeps both lease/lock and stops the worker.

The history owner's current machine lock is insufficient across hosts. Do not
activate this cloud sender alongside an uncoordinated collector. The intended
controller gives replies priority and lets collection use the same lease between
jobs. No deployment or recurring activation occurs in this branch.

The dedicated Dockerfile can run this worker on a cloud host without the PC.
It copies explicit code/configuration paths and no environment or cookie files.
Before a scoped release, verify current main/migration history under the Alkhoyool
release lock, integrate the mirror hook and shared lease, apply the companion
migration, provision independent server settings, then deliberately enable all
three gates: reviewed `config/manychat-replies.json.senderEnabled`, server
`MANYCHAT_REPLY_SENDER_ENABLED=true`, and database request/worker settings.
Keep general workers/external-action flags false. The runtime also requires
`MANYCHAT_BROWSER_LEASE_PROTOCOL=postgres-v1` as an explicit protocol acknowledgement.

Server-only environment:

```text
SUPABASE_URL=https://bcarvwvdwybriatohjoz.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<independently issued Alkhoyool credential>
BROWSERBASE_API_KEY=<existing authorized project credential>
BROWSERBASE_PROJECT_ID=<existing authorized project>
MANYCHAT_BROWSERBASE_CONTEXT_ID=<saved ManyChat-only cookie Context>
MANYCHAT_REPLY_SENDER_ENABLED=false
MANYCHAT_BROWSER_LEASE_PROTOCOL=postgres-v1
```

```powershell
# Disabled until the complete scoped release is authorized and verified.
node scripts/manychat-replies/worker.mjs once <private-runtime.env>
node scripts/manychat-replies/worker.mjs watch <private-runtime.env>
node scripts/manychat-replies/worker.mjs reconcile <private-runtime.env> <request-uuid>
```

Cookies can expire or be revoked. A source logout blocks the reply; renew the
ManyChat-only cookies manually when required. Browserbase persistence retains
valid refreshed cookies after terminal release; it does not guarantee permanent
authentication or bypass Facebook verification.

## Verification

The local preview uses synthetic contacts and messages only:
`http://127.0.0.1:5225/manychat-replies-preview.html`. Scenarios cover normal reply,
lost enqueue response, closed window, worker offline, inactive capability and
uncertain send. It never uses the source browser or production database.

```powershell
node --test scripts/manychat-replies/checks.mjs
node scripts/manychat-replies/database-checks.mjs
npm test -- --run src/lib/manychatReplies/client.test.ts --maxWorkers=2
powershell -NoProfile -File scripts/verify-session.ps1
```

Source protocol/recovery tests and synthetic database permission/state tests
must pass before release. Real cloud lease cooperation, end-to-end app delivery,
provider failures, process-kill recovery and handset delivery require a scoped
live verification after integration. Customer records and credentials remain
outside the repository and preview.

Local verification on 7 October 2026: 12 sender/protocol checks, 11 synthetic
database checks and 3 frontend intent checks passed. The full session verification
also passed. Browser checks covered Arabic/English, queued-to-confirmed sample
replies, lost enqueue recovery, contact-switch draft isolation, closed/offline/
inactive/uncertain guards and a 390-pixel viewport with no horizontal overflow.
The development preview cleans up its React root during hot reloads.

Composer follow-up QA: typing, Enter and clicking the conversation header left
the visible synthetic request counter at zero across status polls. Clicking the
labeled Send button immediately showed one queued receipt. A double-click with
a slow acknowledgement still created one request; Ctrl+Enter explicitly queued
one reply; a blocked queued request restored the original draft; and lost
acknowledgement recovered to confirmed with the counter still at one. English
390-by-844 layout kept the 44-pixel Send button on screen with no horizontal
overflow. The composer is integrated into the unified-number view. The reviewed
application release installs the disabled outbox; the dedicated cloud sender
and continuing collector still require their separate coordinated activation.
