# ManyChat cloud sync

Account 1569714 uses the independent `alkhoyool-manychat-sync` Fly singleton to
refresh Alkhoyool's existing ManyChat mirror. The owner's PC is not required.
The historical import stays in Supabase; it is not uploaded or scraped again.

The collector starts only with the reviewed config gate, both mirror environment
gates, `MANYCHAT_BROWSER_LEASE_PROTOCOL=postgres-v1`, and the database collector
gate. General workers and external-action flags remain false.

It takes the existing Postgres browser lease before opening the saved ManyChat
Context. It checks the reply queue before connection and between reads. Bounded
15-second read batches (45-second total session budget) yield the browser, then
wait 30 seconds before polling again.
Browser/network initialization or a slow read may extend the cycle. History reads
use the existing validated account-specific Inbox transport. All provider writes,
WebSockets and service-worker interception are blocked; the collector cannot send.

Thread discovery is paginated until an unchanged page overlaps the imported
baseline. Changed contacts refresh their full source profile, enabled channels,
messages and system events. Whole source pages are upserted using the original
archive's stable identities. Existing history overlaps avoid a repeat backfill;
new conversations continue to a terminal cursor. Incomplete conversations rotate
after each page so a long new history cannot monopolize the pending batch.
Durable server-only checkpoints
advance after successful writes, and a conversation activity watermark advances
only after all enabled channels finish. Restarts replay unfinished pages safely.
Existing client-link triggers handle matching refreshed/new contacts.

The collector closes its Browserbase session, confirms a terminal status and
waits for Context persistence before releasing the shared lease. An uncertain
creation/release retains the lease and stops; never steal or expire it by age.
The reply sender continues unchanged in its own singleton.

Server settings are provisioned only from the existing Alkhoyool sender-only
runtime file: independent Supabase URL/key and the explicitly authorized
Browserbase project/key/ManyChat Context. No source-company env is read, no cookies
are bundled, and no credentials or customer payloads are logged. The explicit
deployment staging list excludes all local archives and env files.

Health evidence: collector heartbeat/source-read/cycle timestamps, sync counts,
source-identity equality and the separate sender heartbeat. Pausing the collector
uses its database `enabled=false` gate or stops only the sync Fly machine. No
customer message is needed for verification. A later source logout needs renewed
ManyChat cookies; cloud Context persistence cannot override authentication expiry.

This covers retained Inbox history and new conversation activity. It does not
claim source deletion propagation, a full audit of edits without activity, or
continuous copying of original media bytes. Attachment references/models remain
in the mirrored message data.

References: [Browserbase Context persistence](https://docs.browserbase.com/platform/browser/core-features/contexts),
[Supabase upsert](https://supabase.com/docs/reference/javascript/upsert).

Release history reconciliation: `20261006095900_client_call_history_phone_permission`
was already applied by the client-samples owner. Its source is committed in
`ddf3cdf44789688da0934a1f1cc6bfb0d3007447` on that owner's retained branch, which
contains unrelated unshipped AI work. The release helper pins the exact live SQL
digest after verifying it against that committed source, without publishing the
other branch or replaying the migration. Any other missing history entry stops
the release for reconciliation.

## Outages (since 2026-10-12)

On 2026-10-11 a database outage made the worker exit with `database_unavailable`;
Fly's `on-failure` policy gave up after 3 restarts and the collector stayed down
for about 16 hours. Now:

- The worker treats database, lease and source failures as transient and retries
  inside the process (`cloud-retry.mjs`): 5 s, 10 s, 20 s … capped at 5 minutes,
  back to the normal poll interval after a successful cycle.
- A lease that a failed cycle could not release (or an acquire whose reply was
  lost) is released with the same token before the next cycle, and once more on
  SIGTERM. An uncertain browser release still stops the worker and keeps the
  lease, as above.
- The failure is written to `alkhoyool_manychat_collector.error_code` only after it
  has lasted 2 minutes, so short blips do not raise alerts. Longer outages also
  show as a stale heartbeat after `health.stale_minutes` (10).
- `fly.toml` uses `[[restart]] policy = 'always'`, so any exit restarts.
  A config error therefore restarts in a loop; the health alert shows it.
- `enabled=false` keeps the worker running and polls the gate every minute.
  It no longer exits.
- The ops tick (`health_tick`) still raises one alert and one push per channel.
  While any channel alert stays open, the supervisor also gets one combined
  "still down" reminder every hour (`level_zero_channel_reminder:<alert>:<hour>`).
  The supervisor is the system owner when no supervisor is configured.

Checks: `npx vitest run scripts/manychat-mirror/cloud-retry.test.mjs`,
`node --test scripts/manychat-mirror/cloud-checks.mjs`,
`node scripts/test-channel-outage-reminders-database.mjs`.

## Coverage and throughput (migration `20261015160000`, 15 October 2026)

Measured from the database on 15 October (Fly logs were not reachable): a run every ~80 s; the Inbox scan stayed busy for the whole 10-minute sample (queue 7 → 1 → 27) after two ManyChat field-update broadcasts (223 and 140 contacts); watched contacts only ran when the Inbox was idle, so 130 were overdue. A 1,959-contact field-update broadcast on 14 October matches that day's long ingestion tail (p90 ≈ 4.8 h).

Each run now, in order:
1. **ManyChat broadcast status** (≤ `broadcastReadsPerCycle` = 6 reads): find app broadcasts' ManyChat broadcasts (`broadcasting/loadHistory`) or read a page of a sent/delivered/read/clicked list (`subscribers/search`, POST — the only POST besides `im/loadThreads` the network barrier allows). A list that fails is set aside and retried; it never stops message collection. Skipped while a reply is queued.
2. **Watched contacts** (≤ `watchPerCycle` = 4), queued before the Inbox work.
3. **Inbox scan and changed conversations**, as before.

Budgets: `cycleBudgetMs` 30 s (was 15 s) and `maxReadsPerCycle` 48 (was 24), inside the unchanged 45 s session budget.

New mirror items get `first_observed_at` (first insert; the upsert never overwrites it). Items imported before 15 October keep it empty: their first ingestion time is unknown. `observed_at` remains the last time an item was seen.
