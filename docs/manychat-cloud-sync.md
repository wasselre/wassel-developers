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
