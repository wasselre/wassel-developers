# Level Zero — Phase 6 (salespeople's numbers) and Phase 7 (go-live)

Phases 0–5 are built and tested locally (see `docs/level-zero.md`). This document covers the two phases that cannot be finished in code alone: Phase 6 needs an owner decision, and Phase 7 needs the reviewed release, live staff and a real working week.

## Phase 6 — salespeople's 05 numbers (blocked on a decision)

### What already works without it

- The response engine is keyed by **company number + customer phone**, so any number added as a connected line gets the same obligations, deadlines, routing and reporting.
- Until salespeople's numbers are connected, every sequence step and reminder is a **task** for the owner (they send it themselves, from whatever number they use). The board's message-response card measures **connected numbers only**; the dashboard says so, it never implies coverage it does not have.

### The decision

| Question | Options | Recommendation |
|---|---|---|
| Who owns the numbers? | Company SIMs issued to salespeople / salespeople's personal numbers | **Company SIMs.** Personal numbers leave with the employee, with every customer conversation on them. |
| How are they connected? | Official: WhatsApp Business Platform in coexistence mode (phone app keeps working) through a provider / Unofficial: WhatsApp Web gateway (WAHA, as Wassel uses) | **Official.** The unofficial route works but the number can be banned, and automated sends make that more likely. Confirm the provider (ManyChat or another) supports coexistence per number. |
| Who covers a salesperson's inbox when they are off? | The other on-shift salesperson / customer service / the shift backup | Default built in: the **on-shift responder for that coverage**, then the shift backup (Coverage settings). |
| Monitoring notice (PDPL) | — | Customers: a recording notice in the call greeting. Staff: monitoring of company numbers in employment terms. Required before capture is enabled. |

### Work once decided (est. one session)

1. Register each number in the connections registry with its owner (add `owner_user_id` to `alk_whatsapp_connections` or the chosen provider's settings) — Technical workspace → Connections.
2. Ingest its inbound/outbound messages into `alk_contacts` exactly like the official line (the ManyChat trigger is the template); the company number becomes the line identity.
3. Route obligations on a salesperson's number to that salesperson when on shift, otherwise to the configured inbox cover.
4. Allow sequence steps and the introduction to send from the owner's number (still `task` mode until automatic sending is approved).
5. Extend the board's message card with a per-number breakdown.

## Phase 7 — go-live runbook

Every step below is a reviewed, owner-approved action. Nothing in the repository does any of it automatically.

### 1. Release the schema (locked migration release)

Follow `docs/session-process.md` → *Migration release*: take the lock, rebase, `node scripts/verify.mjs --full`, reconcile live history, then apply **one version at a time, in order**, each first in a rolled-back dry run on the bound project:

| Order | Migration | Contents |
|---|---|---|
| 1 | `20261010005256_alkhoyool_level_zero_coverage` | Shifts, closures, absences, operating settings, time functions, Coverage tab data |
| 2 | `20261010011140_alkhoyool_level_zero_response` | Contacts, connection health, response obligations, callbacks (capture **off**) |
| 3 | `20261010014300_alkhoyool_level_zero_next_action` | Catalog-driven engine, task types, shift-aware routing, overrides, backstop, overdue escalation |
| 4 | `20261010023419_alkhoyool_level_zero_journey` | Qualification flow, sequences, Unresponsive, reminders, reservation gates, financing checkpoints |
| 5 | `20261010033907_alkhoyool_level_zero_monitoring` | Board, quality reviews, digest, readiness, escalation `log_only`, indexes (brief write lock on `records`) |

After each: verify history, functions and grants; smoke-test the Sales pages. Code ships with the same release (the screens expect the RPCs). Migration 4 changes live behaviour immediately (see the *Intentional behaviour changes* lists in `docs/level-zero.md`), so release on a quiet evening and brief the team first.

### 2. Configure (Settings → Team → Workspaces → Sales)

- **Members/Roles:** Ahmed → Customer service; Yusuf, Nora → Agent; the manager → Manager (also holds `reservations.confirm`).
- **Coverage:** assign people to *Customer service* (Ahmed primary, backup chosen) and *Sales evening* (Yusuf, Nora primary, backup chosen); add Fri/Sat or extra shifts if the hours change; add upcoming holidays; pick the supervisor.
- **Task types & workflows:** review the outcome → next action table, sequences, reminders and reservation/financing timings; the seeded defaults follow the agreed journey.
- **Go-live readiness** (Sales Overview → Level Zero board): check shifts without people, historical clients the backstop would touch (turn the backstop off until they are triaged if the number is large), overdue tasks that would notify.

### 3. Turn on capture and the tick

1. Maqsam live (apply `20261006060144`, enable its sync and webhook — its own reviewed change) for call capture; ManyChat collector already runs.
2. Recording notice live in the call greeting (PDPL).
3. Enable capture: `update public.alk_workspaces set settings = jsonb_set(settings,'{capture}',jsonb_build_object('enabled',true,'since',now())) where kind='sales';`
4. After the isolation review, schedule the tick: `select cron.schedule('alk-ops-tick','* * * * *',$$select public.alk_ops_tick()$$);` (pg_cron enabled by the owner). Readiness should then show the job.

### 4. Baseline week (escalations in `log_only`)

Run one full week including Friday and Saturday. Escalations are written to `alk_escalation_log` but nobody is pinged. Each day: open the Level Zero board, check connection health, read the escalation log to see who *would* have been alerted, and tune shifts/targets.

### 5. Live scenario test (test numbers, before switching to live)

Run with a test phone against the official line; each line maps to the plan's acceptance scenarios:

1. Message on a weekday in customer-service hours → obligation to the CS primary, due in 5 min; backup warning logged before; late logged at 5 min.
2. Three messages in a row, one reply → one obligation, clock from the first.
3. Message at 21:58 → deadline crosses the shift end and is kept; reassigned at the next opening.
4. Friday 09:00 message → held outside-hours acknowledgement + due 16:05.
5. New lead late at night → qualification call next day from 12:00 (or next covered period).
6. Missed call → callback task due in 5 min; unanswered callback → follow-up.
7. CS records Interested → owner's evening intro call; owner unchanged.
8. Interested customer silent → sequence tasks; reply → remaining steps cancelled.
9. Appointment booked → reminders; no visit within grace → recovery task.
10. Reservation: confirm blocked until sent + signed form + payment evidence, and only for a permitted person.
11. Change a delay in Settings → next created task uses it (no deploy).
12. Stop the ManyChat collector briefly → health alert within the stale threshold; board shows incomplete data.

### 6. Train the team (one short session per role)

- **Customer service:** the response queue and countdown, "No reply needed" (reason), "I'll get back by…", qualification outcomes, never changing ownership.
- **Salespeople:** My Work order, the "Next:" line and changing it with a reason, sequence tasks with suggested messages, reservation gates, financing checkpoints, explicit "Sale completed".
- **Manager:** the Level Zero board, readiness and switches, quality reviews (3 calls + 3 conversations per person weekly), absences and cover.

### 7. Switch escalations to Live

Board → Go-live readiness and switches → escalation mode **Live**. Already-logged items do not re-notify.

### 8. Declare Level Zero

One full working week (Sunday–Saturday) after going live where the board shows, with capture on throughout:

- inbound answer rate in covered hours ≥ target (95%),
- every message requiring a response answered within 5 minutes (late items explained),
- new-lead first calls within 5 minutes in covered periods,
- outside-hours contacts handled by their deadlines,
- zero unexplained active customers without a next action,
- overdue tasks visible with an owner and recovery action,
- quality reviews done for every employee,
- no unresolved connection alerts.

### Rollback switches (no deploy needed)

| Problem | Switch |
|---|---|
| Too many alerts | Escalation mode → `log_only` (readiness panel) |
| Backstop creating unwanted tasks | `backstop_enabled` → off (readiness panel) |
| Overdue notices noisy | `overdue_notify_enabled` → off |
| Capture misbehaving | `capture.enabled` → false (SQL above with `false`) |
| Tick misbehaving | `select cron.unschedule('alk-ops-tick');` |
| Catalog edit broke the journey | Task types & workflows → versions → restore the previous version |
