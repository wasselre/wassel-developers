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
Unanswered request classification is retained. Calling and after-visit follow-up
are activities, not stages. Price offers are no longer part of the sales journey
(owner decision, 2026-10-10; see "Price offers removed" below).

## What advances a client

| Recorded action | Stage | Status and subsequent work |
| --- | --- | --- |
| Call or WhatsApp result: Interested | Interested | Interested; next contact task |
| First appointment booking | Appointment booked | Booked; confirmation tasks |
| First recorded visit | Visited | Visited; after-visit task |
| Agent creates a draft reservation | Requested reservation | Reservation created; reservation documents follow-up |
| Agent manually confirms the reservation | Reservation | Reserved; financing checkpoint (financing), ownership-transfer follow-up (cash), or the documents follow-up asking for the payment method |
| The reservation is cancelled or expires | (unchanged — stays in the reservation stage) | «حجز ملغي» Cancelled reservation / «حجز منتهي» Expired reservation; the owner's cancelled-reservation follow-up the next day |
| Agent creates a financing record | Financing | Financing started or the bank/valuation status; financing follow-up |
| Financing completed, or agent starts ownership transfer | Ownership transfer | Transfer follow-up |
| Agent records Sale completed in transfer follow-up | Closed won | Transfer completed; open follow-ups retired |
| Agent manually saves a completed transfer record | Closed won | Transfer completed; open follow-ups retired |

The first booking and visit are milestones in the agreed pipeline. Confirmations,
cancellations, no-shows, rebooking and repeat visits update the status/activity
without moving the stage backwards. Later contact outcomes such as Interested
also preserve a later milestone. A deliberate Lost/Unqualified result remains
available independently of cancelling an appointment.

A legacy price-offer record (none exist in production) only updates the client's
status: it creates no task, no reservation and retires no appointment confirmation. Sending
a reservation document and recording its payment do not confirm a reservation.
Confirmation uses the existing manual inventory action, including its lock,
availability and permission checks. Recording payment does not start financing
or close the sale. Sale completed requires an agent note and completion time.

Stages may be skipped for a direct or cash buyer. Reports count recorded facts
and server-owned `sales_milestones`, so a cash sale does not imply a visit,
appointment or financing. Transfer creation time is not used as closing time.
Historical clients without a dated closing event have no time-to-close estimate.

## Next actions are configured, not coded (Level Zero, Phase 3)

Since `20261010014300_level_zero_next_action.sql` the stages and statuses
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

## The sales journey (Level Zero, Phase 4)

`20261010023419_level_zero_journey.sql` (not applied) configures the
owner's journey in the same catalog. Stages are unchanged; one client **status**
is added: **Unresponsive / غير متجاوب**.

| Situation | What happens (catalog defaults, all editable) |
| --- | --- |
| Qualification call | Main outcomes Interested / Appointment booked / Contact later / No answer / Not interested (lost reason required: not serious, wrong number or duplicate → Not qualified, any other reason → Lost); Wants rent, Invalid number and Duplicate stay as closing “more outcomes”. |
| Customer service records Interested (and is not the owner) | Evening introduction call by the salesperson in the first sales period the same day; then WhatsApp the next day. |
| A salesperson records Interested | WhatsApp after 2 days, inside the owner's shift. |
| No answer | The same call in the next shift period; after 2 unanswered calls an introduction message, then WhatsApp on days 7, 14, 21, 28 (sequence `unknown_interest`), then **Unresponsive**. |
| An interested client stops answering | WhatsApp on days 0, 3, 7, 14, 21, 28 (sequence `interested_silent`), then **Unresponsive**. |
| The customer replies (WhatsApp or an answered call) | Remaining steps are cancelled; the reply task is created; an Unresponsive client returns to normal handling with the same owner. Appointments, reservations, financing, a closing outcome and the completed sale also end a sequence. |
| WhatsApp conversation closed as Interested | WhatsApp after 5 days. “No message sent” needs a reason and still leaves a next action (the chosen date, else the next shift period). |
| Appointment booked | Project, time and salesperson are required. Day-before confirmation call (as before; none for a same-day booking); the WhatsApp reminder on the day and the same-day call are off (since 2026-10-18 for the reminder). Moving the appointment replaces them; cancelling removes them. No visit by the end of the appointment's day (and at least 120 minutes after it) → no-show the next day and a recovery call for the owner in their next period; a visit recorded later completes the appointment and cancels that call. |
| Visit | Walk-in visits (without an appointment) are allowed; a second visit by the same client to the same project on the same day is refused. |
| After the visit | Interested (an optional reason picks the next action; default WhatsApp after 2 days), Requested reservation (the reservation tool, opened from the task, creates the draft that completes the task), Not interested. |
| Requested reservation | Document follow-up every day while waiting. Confirmation needs: form sent, signed form and payment evidence attached, and the **Confirm reservations** permission (Sales manager). A price below the unit's list price needs the same permission. Refunds (cancelled/expired reservations with payment evidence): requested → approved → paid. |
| Confirmed reservation | Cash: straight to the ownership-transfer follow-up. Financing: a financing checkpoint; every financing status (documents, bank, valuation, approval, cheques, contract, rejected, valuation below price) creates the next one (3 days by default, per-status overrides). A rejection or a low valuation needs an explicit next step: another bank, switch to cash, or cancel. |
| Sale | Only the explicit **Sale completed** outcome closes it and cancels every open task, sequence and held message. Payment alone never closes. |

Sequence steps and reminders run in **task** mode: a task for the owner with the
suggested message. An **automatic** mode exists in the catalog but only writes
held rows (never sent) until messaging is activated in a reviewed change. Details:
[docs/level-zero.md](../level-zero.md#phase-4--the-sales-journey).

## Price offers removed and the payment follow-up retired (2026-10-10)

`20261010200000_sales_remove_offers_and_payment_followup.sql` (not
applied) edits the live catalog in place, keeping every other live edit:

- **No price offers in the journey.** The `offer_follow_up` task type, every
  `request_offer` outcome (WhatsApp follow-up, after-visit "more outcomes"), the
  `offer_issued` record event and the offer context blocks are removed; the
  validator no longer accepts `create_offer` or `offer_issued`; issuing a legacy
  offer creates no follow-up. Production had no offer records or offer tasks.
- **`reservation_payment_follow_up` is retired.** The Reservation process's
  documents follow-up (`reservation_document_follow_up`) takes its places: the
  Requested reservation and Reservation stages, the supersede lists, the task
  for a confirmation without a payment method, and the financing "cancel the
  purchase" step. Production had no such tasks.
- (Superseded by `20261010200100`: a cancelled or expired reservation no longer
  leads back to the after-visit call — see below.)
- Both task types are deactivated (history keeps its rows and labels).

## Process canvases

Settings → Team → Workspaces → Sales → **Task types & workflows** now opens one
canvas per sales process (six journey processes — Lead to appointment,
Appointment & visit, After the visit, Reservation, Financing, Ownership transfer
& closing — and four service processes — Incoming message response, Missed
call, Safety net, Quality review) and an overview map; the table editors remain
as "List view". Details: [docs/level-zero.md](../level-zero.md#sales-process-canvases).

## Monitoring and quality (Level Zero, Phase 5)

`20261010033907_level_zero_monitoring.sql` (not applied) adds the **Level Zero board** (Sales Overview → Level Zero board: answer rate in covered hours, message response, speed to lead, outside-hours handling, clients without a next action, overdue work, connection health, quality reviews and held customer messages; "No data — capture off" when nothing was measured), weekly **quality reviews** for supervisors (rubric + corrections, acknowledged by the employee in My Work), a daily in-app digest, and the go-live switches (escalations `log_only` by default). It also lets agents request reservations for their own clients, lets non-owner Sales managers draft reservations, makes "switch to cash" change the reservation's payment method and makes completion buttons follow the live catalog. Details: [docs/level-zero.md](../level-zero.md#phase-5--monitoring-quality-and-proof).

## Existing clients and database rollout

`20261007101311_sales_process_stages.sql` is a forward migration, not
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

## Reservation cancelled or expired (2026-10-10)

`20261010200100_sales_schedules_service_rules.sql` (not applied):

- The client **stays in the reservation stage** (the stage never moves back; a
  client already in Financing keeps that stage) with the status **«حجز ملغي»
  Cancelled reservation** or **«حجز منتهي» Expired reservation** (new options of
  the client status list; the older «تم إلغاء الحجز» / «انتهت مدة الحجز» stay
  for history). Another active reservation of the same client keeps its status,
  as before.
- The `reservation_closed` record event cancels the open reservation-documents
  and financing checkpoints and creates **«متابعة حجز ملغي» Cancelled reservation
  follow-up** (`cancelled_reservation_follow_up`) for the owner **the next day**
  at the contact time (`default_contact_time`), moved into the owner's working
  schedule. Routable by Agent and Manager.
- Outcomes: **Wants another unit** (opens the reservation tool; the new draft is
  the request, completes the task and starts the document checkpoints),
  **Interested later** (WhatsApp follow-up after 2 days, catalog delay),
  **Not interested** (Lost, lost reason required), **No answer** (again the next
  day, up to 3 times, then WhatsApp the next day), **Contact later** (on the
  chosen date).
- The after-visit call that `20261010200000` used to create here is gone (that
  unapplied migration was edited; the live catalog is edited in place with a
  version row). The financing "Cancel the purchase" step still creates the
  reservation-documents follow-up to cancel and refund; the cancellation then
  creates the new follow-up.
- Process canvas: the Reservation process owns the new type; its exits are
  Financing, Ownership transfer and Lead to appointment (Interested later →
  WhatsApp follow-up). No exit to After the visit.

See also docs/level-zero.md for the working schedules and service rules that
ship in the same migration.

## Duty roster: who answers what, when (2026-10-10)

`20261010200200_sales_duty_roster.sql` (not applied; details in
docs/level-zero.md, "Duty roster"). Sales and customer service work as one team
on one roster:

- **Duties on the schedule.** Every schedule block — a role's default block in
  Settings → Team → Workspaces → Sales → Roles, or a person's override in
  Members → Schedule, projects and number — has days, hours and duties: Official WhatsApp
  replies, Inbound calls (9200), New-lead calls, Missed-call callbacks, Own
  clients' planned follow-ups. Defaults: Customer service Sun–Thu 08–16 with the
  four customer-facing duties; Agent every day 16–22 with all five (so the whole
  sales team holds all four on Fri–Sat evenings, and salespeople hold no inbound
  duty before 16:00). There are no backups.
- **Who gets the work.** New-lead first calls, missed-call callbacks and
  WhatsApp conversations needing a person go to the client's owner when the
  owner holds that duty at that moment, else to the holder with the least open
  work. The holder gets an in-app notification. Work still open when its holder
  goes off duty (before its deadline) moves to whoever holds the duty then.
- **Planned follow-ups** stay with the owner and are due inside the owner's
  own-follow-up hours (16–22 by default; a daytime own-follow-ups block can be
  added for visits).
- **The four standards** (95% each, Sun–Thu 08–22, Fri–Sat 16–22): inbound
  calls answered by a person; missed calls called back within 5 minutes;
  official WhatsApp answered by a person within 5 minutes when a person is
  needed; new leads from ads and broadcast replies called within 5 minutes
  (other new leads still get their first call but are not measured). Each
  points to its duty; misses count against the holder when the deadline passed.
- **Calls** are answered in the Maqsam mobile app; the Coverage tab shows who
  holds Inbound calls (who must be logged in to Maqsam, whose queue is kept in
  line by hand). Missed calls become callback tasks here.
- **My Work** starts with "On duty now: … until 22:00" or "Not on duty — own
  follow-ups only".
