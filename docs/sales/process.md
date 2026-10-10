# Sales process

The active buyer stages are:

1. New / جديد
2. Interested / مهتم
3. Appointment booked / تم حجز موعد (stored as `موعد زيارة`)
4. Visited / زار المشروع (stored as `زيارة`)
5. Requested reservation / طلب حجز
6. Reservation / حجز
7. Financing / تمويل
8. Ownership transfer / الإفراغ
9. Closed won / مغلق ناجح

Lost, Unqualified and Wants rent remain separate exits. The suspended historical
Unanswered request classification is retained. Calling, after-visit follow-up and
price offers are activities, not stages.

## What advances a client

| Recorded action | Stage | Status and subsequent work |
| --- | --- | --- |
| Call or WhatsApp result: Interested | Interested | Interested; next contact task |
| First appointment booking | Appointment booked | Booked; confirmation tasks |
| First recorded visit | Visited | Visited; after-visit task |
| Agent creates a draft reservation | Requested reservation | Reservation created; reservation follow-up |
| Agent manually confirms the reservation | Reservation | Reserved; reservation follow-up |
| Agent creates a financing record | Financing | Financing started or the bank/valuation status; financing follow-up |
| Financing completed, or agent starts ownership transfer | Ownership transfer | Transfer follow-up |
| Agent records Sale completed in transfer follow-up | Closed won | Transfer completed; open follow-ups retired |
| Agent manually saves a completed transfer record | Closed won | Transfer completed; open follow-ups retired |

The first booking and visit are milestones in the agreed pipeline. Confirmations,
cancellations, no-shows, rebooking and repeat visits update the status/activity
without moving the stage backwards. Later contact outcomes such as Interested
also preserve a later milestone. A deliberate Lost/Unqualified result remains
available independently of cancelling an appointment.

Issuing or accepting a quotation updates its record/status and quotation work.
It does not create a reservation or retire an appointment confirmation. Sending
a reservation document and recording its payment do not confirm a reservation.
Confirmation uses the existing manual inventory action, including its lock,
availability and permission checks. Recording payment does not start financing
or close the sale. Sale completed requires an agent note and completion time.

Stages may be skipped for a direct or cash buyer. Reports count recorded facts
and server-owned `sales_milestones`, so a cash sale does not imply a visit,
appointment or financing. Transfer creation time is not used as closing time.
Historical clients without a dated closing event have no time-to-close estimate.

## Next actions are configured, not coded (Level Zero, Phase 3)

Since `20261010014300_alkhoyool_level_zero_next_action.sql` the stages and statuses
above are unchanged, but what each outcome and record event creates next, when,
for whom, how often it may repeat and what it cancels is read from the live
catalog and timings, edited in Settings → Team → Workspaces → Sales → Task types
& workflows (validated, versioned, restorable). Delays are resolved inside the
assignee's shifts; planned work stays with the owner and is moved into their
next covered period; new-lead booking calls and missed-call callbacks go to
whoever is on shift; an absent person's work goes to their cover. Booking-call
no answers are capped at 10 (then WhatsApp), and the after-visit cap now ends in
a WhatsApp follow-up instead of no task. The completion screen shows the next
action and lets the employee change it with a reason. Details, defaults and
every intentional change: [docs/level-zero.md](../level-zero.md#phase-3--the-configurable-next-action-engine).

## Existing clients and database rollout

`20261007101311_alkhoyool_sales_process_stages.sql` is a forward migration, not
an edit to installed migration history. It replaces the active catalog and engine
functions, changes only the client-stage options, appends new statuses and the
Sale completed outcome, and preserves field IDs and other model fields.

The backfill classifies existing clients from their linked records. Terminal
classifications stay intact. Old after-visit stages become Visited; quotation
stages become Interested unless a later recorded milestone exists. Old automatic
Financing classification becomes Reservation when a confirmed reservation exists
and there is no financing record. Original changed stages are stored once in
`sales_stage_before_v2`. Completed activities remain unchanged and the backfill
does not manufacture new follow-ups. Only actual linked activity dates are added
to the milestone history. Milestone metadata cannot be edited through client-save
RPCs.

Production publication requires an explicit request, fresh main,
migration-history reconciliation, and the Alkhoyool release lock. Keep the
inherited `records_supersede_followups` trigger disabled, as established by the
sales operating-model migration; `zz_alk_sales_effects` is the active engine.

## Verification and local preview

Run from the sales-process worktree:

```powershell
node scripts/sales-process/generate.mjs
node scripts/test-sales-database.mjs
node scripts/sales-process/test-commercial.mjs
npm test -- --maxWorkers=2
powershell -NoProfile -File scripts/verify-session.ps1
npm run dev -- --port 5204 --strictPort
```

The generator rebuilds the local catalog, preserves legacy enum values and
assembles this unreleased forward migration. Do not regenerate that migration
after it has been applied; use a new migration for subsequent changes.

Open `http://localhost:5204/sales-process-preview.html`. The preview uses the real
follow-up outcome component with synthetic local records, supports Arabic and
English, and refuses to run with a configured database or outside development.
The PostgreSQL fixture tests exercise the actual migration/engine, including
authorization, ownership, no regression, payments, manual closing, skipped stages
and historical backfill. UI fixture saves are local simulations.
The combined commercial fixture also runs the real draft and manual-confirmation
actions, checks inventory availability/locking, records a payment, and starts
financing through the checked agent RPC.

`node scripts/sales-process/release.mjs --dry-run` installs the pending migration
and runs rollback-only real-database checks under this worktree's release lock.
`--apply` commits only the reviewed migration and its exact CLI-created history
version in one transaction, verifying that existing activity records are
unchanged. `--verify` checks the installed catalog, private helper permissions,
RLS and the real agent/inventory workflow using fixtures that roll back. The
helper uses the independently held Supabase management token without printing it.
Release status and production verification belong in the shared session board.

The booking-call, client-profile and dashboard sessions retain their own UI
files. Their existing components consume the shared sales catalog; this change
does not modify their reserved files. Future integration should rebase their
branches onto the released catalog and forward migration.
