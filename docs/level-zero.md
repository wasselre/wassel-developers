# Level Zero — reliable sales and customer-service operation

Level Zero means: every incoming call or message is captured, someone is responsible for answering it, every active customer has a responsible person + next action + due time, and the manager can verify all of this in the app.

Everything time- or person-related is configured in **Settings → Team → Workspaces → Sales**. Nothing in the engine hard-codes hours, a timezone, delays, people or role names.

## Phase 0 — Calendar and coverage

Migration `20261010005256_alkhoyool_level_zero_coverage.sql`.

### Configuration (Sales → **Coverage** tab)

| Setting | Stored in | Permission |
|---|---|---|
| Shifts: coverage kind (`customer_service` / `sales`), days, start–end, people as primary or backup | `alk_shifts`, `alk_shift_members` | `workspace.capacity.manage` |
| Holidays and exceptional closures (whole day or a time range, all coverage or one kind, date ranges) | `alk_workspace_closures` | `workspace.capacity.manage` |
| Absences with an optional cover | `alk_member_absences` | `workspace.capacity.manage` |
| Timezone, response targets, escalation, outside-hours behaviour | `alk_workspaces.settings` (`timezone`, `targets`, `escalation`, `outside_hours`) | `workspace.settings.manage` |

Writes go only through `alk_coverage_save(workspace, action, payload)` (actions `ops_settings_save`, `shift_save|delete`, `closure_save|delete`, `absence_save|delete`). Every write is recorded in `alk_access_audit` and appears in General → Recent changes. `alk_coverage_workspace(workspace)` returns the configuration and the next seven days of coverage.

Seeded for Alkhoyool (people are assigned in the screen):

| Shift | Coverage | Days | Hours |
|---|---|---|---|
| Customer service | customer_service | Sun–Thu | 08:00–16:00 |
| Sales evening | sales | every day | 16:00–22:00 |

A **Customer service** role is seeded in Sales: sees and edits all clients, sees all follow-ups and conversations, replies, listens to recordings; cannot reassign owners.

Default operating settings: replies within 5 minutes, first call within 5, missed-call callback within 5, inbound answer-rate target 95%, overnight backlog due 5 minutes after opening, backup warned 2 minutes before a deadline, supervisor = holder of the `manager` role, real-time alerts for new leads and active customers, digest every 120 minutes, outside-hours callback 15 minutes after opening. The outside-hours auto-reply is **off**; customer-facing sending stays disabled until a reviewed capability change.

### Time functions (`alkhoyool_private`)

| Function | Meaning |
|---|---|
| `ws_tz(ws)` | Workspace timezone (default Asia/Riyadh) |
| `ws_windows(ws, coverage, from, to)` | Covered windows (shift occurrences minus closures); `coverage` NULL = any |
| `ws_covered(ws, coverage, at)` | Is anyone on shift at `at` |
| `ws_next_open(ws, coverage, at)` | `at` if covered, else the next opening (31-day horizon) |
| `ws_period_after(ws, coverage, at)` | Start of the next period after the current one (with NULL coverage, morning customer service → evening sales) |
| `ws_add_covered(ws, coverage, at, minutes)` | Deadline counting only covered minutes |
| `ws_on_shift(ws, coverage, at)` | People on shift, primaries first; absent people replaced by their cover |
| `ws_supervisor(ws, user)` | Escalation contact: configured person → team leader → supervisor role → system owner |

### Reports

The calls dashboard counts "working hours" from the coverage windows (`alk_coverage_windows`), limited to the coverage kinds selected in `targets.call_answer_coverages` (default both). Until loaded, or if no shifts exist, it falls back to the legacy 8 AM–4 PM Riyadh window.

### Scheduler

`alk_ops_tick(now)` (service role only) is the single entry point for timed work. **It is not scheduled.** Scheduling it every minute is a reviewed capability change; with approval, on the bound project:

```sql
-- requires the pg_cron extension, enabled by the owner
select cron.schedule('alk-ops-tick', '* * * * *', $$select public.alk_ops_tick()$$);
```

### Tests

`node scripts/test-coverage-database.mjs` (PGlite, synthetic data).

## Phases 1 and 2 — capture every contact, connection health, the response engine

Migration `20261010011140_alkhoyool_level_zero_response.sql` (not applied). Everything reads the Phase 0 settings and coverage functions; no hours, timezone, delays, people or role names are hard-coded.

### What was built

| Piece | What it does |
|---|---|
| `alk_contacts` | One row per captured contact (WhatsApp via the ManyChat mirror, calls via `call_logs`): channel, direction, company line, canonical customer phone (`ksa_phone_canon`), arrival time, source table/id (unique → idempotent), client, owner, responder, outcome (`message`, `reply`, `automated`, `answered`, `missed`, `outbound_answered`, `outbound_unanswered`), resulting obligation/task, and an `exception` when the contact could not be linked (e.g. several clients share the phone). |
| WhatsApp capture | Trigger `zz_alk_capture_contact` on `alkhoyool_manychat_items` (after insert, WhatsApp messages only). Inbound: the client is found or created with the same rules as any WhatsApp intake (`sales_intake('whatsapp')`, event `manychat:<account>:<contact>:<event>`), so New, Lost, Closed-won and retired clients attach to their record; ambiguous phones are logged with no client and an `assignment_exception`. Reactions and protocol events are logged but open no obligation. Outbound: a person's live-chat message (`bot=false` with a sender, no error) is a `reply`; flows, broadcasts and automation are `automated`. Any failure becomes a `system_alerts` row (`level_zero_capture_failed`); the collector's insert never fails. |
| Call capture | Trigger `zz_alk_capture_call` on `call_logs` (insert or status change, finished calls only). Inbound calls go through the intake with the exact events the Maqsam mirror uses (`maqsam:<id>:answered|missed`), so a later mirror of the same call is a no-op. Answered calls satisfy the customer's open message obligations. Missed calls: a known client gets a `missed_call_callback` task; a new number becomes a client whose first call (already flagged `missed_call_id`, high priority) is the callback, re-dated to the callback deadline. |
| `alk_response_obligations` | One open obligation per (company line, customer phone). Later messages attach (`source_ids`); the oldest unanswered message keeps the deadline; a message after a response opens a new one; a message collected after its reply attaches to the obligation that reply resolved. Statuses `open`, `late_open`, `responded`, `late_responded`, `no_reply_needed`; `late_at` keeps when the deadline passed; `events` is the audit trail of every automatic step and the rule that caused it. |
| Deadlines | Covered: `ws_add_covered(ws, any coverage, first arrival, targets.message_response_minutes)`, so customer service hands over to sales seamlessly; the coverage kind is customer service while it is covered, else sales. Outside coverage: `ws_next_open + targets.backlog_due_after_opening_minutes`, and, when `outside_hours.ack_enabled`, an acknowledgement row in `alk_customer_outbox` with status `held_capability_off` (one per thread per opening). Nothing reads that table. Missed-call callbacks: `targets.missed_call_callback_minutes` of covered time, or the next opening plus `outside_hours.call_callback_after_opening_minutes`. |
| Routing | Coverage on duty → the client's owner if on that shift, else the first primary on shift (absences replaced by their cover; absent without cover → next person, then the backup). The backup is the first backup on shift. Nobody on shift → unassigned until a tick inside coverage. |
| Satisfaction | Only a person's message on the same line, or an answered call (inbound or outbound) with the customer, after the first arrival. Automatic acknowledgements, flows and sequence sends never count. Answers after the deadline are `late_responded`. |
| People's actions | `alk_obligation_no_reply_needed(id, reason, note)`: reasons `thanks_or_emoji`, `spam`, `duplicate`, `not_sales`, `other` (note required). `alk_obligation_promise(id, due_at, note)`: creates a `promised_answer` follow-up for the responder (owner and allocation slot unchanged) and records the obligation as answered with `promised_task_id`. Allowed for the assignee, the backup, anyone on shift, and those who assign work. `alk_response_board(all)` returns what My Work and the Overview show, filtered to what the caller may see (RLS on both tables follows the same rule: managers see all, others their own work and the clients whose conversations they see). |
| Escalation (`alk_ops_tick`) | Reassigns open work when the assignee is no longer on shift (deadline unchanged); warns the backup at `due_at − escalation.warn_backup_before_minutes`; at `due_at` marks it late and notifies the supervisor (`ws_supervisor`) at once for the `escalation.realtime_for` categories (new lead = no client or still New; active customer = any open stage), otherwise in a digest at most every `digest_every_minutes`. In-app `notifications` rows only, deduplicated. The deadline never moves. |
| Connection health | `public.alk_channel_health` (view over `alkhoyool_private.channel_health`): ManyChat collector heartbeat and error, ManyChat history sync, ManyChat reply sender (heartbeat, uncertain sends), Maqsam sync when its table exists (never run = off), WhatsApp registry lines. Status `ok`/`stale`/`error`/`off`; stale after `health.stale_minutes`. The tick raises one `system_alerts` row per unhealthy enabled channel (kind `level_zero_channel:<key>`), notifies the supervisor, and resolves the alert on recovery. |
| Catalog | Follow-up types `missed_call_callback` (outcomes: reached; no answer → WhatsApp follow-up; recontact later) and `promised_answer` (answer given; recontact later), defined in `src/lib/salesProcess/config.ts`, generated into `config/sales-catalog.json` and appended to the live catalog by the migration. Neither changes the client's stage or status. The new `call_result` and `followup_type` options are appended to the follow-ups model. |
| Screens | My Work: "Messages waiting for a reply" at the top with a live countdown, Open conversation, No reply needed, I'll get back by…; managers' Team view shows every open and late obligation. Sales Overview: cards "Unanswered messages (open)", "Late responses today", "Missed calls awaiting callback", "Channel health", and a "Data may be incomplete since HH:MM" banner when an enabled channel is stale or failing. Coverage settings: stale-after minutes, acknowledgement template, capture status (read-only). |

### New settings (`alk_workspaces.settings`, validated by `ops_settings_normalize`)

| Key | Default | Meaning |
|---|---|---|
| `outside_hours.ack_template` | `outside_hours_ack` | Template key stored on held acknowledgements |
| `health.stale_minutes` | 10 | A connection without a good update for this long is stale |
| `capture.enabled` / `capture.since` | false / NULL | Activation switch for contact capture; contacts before `since` are history |

A settings save that omits `health` or `capture` keeps the stored values.

### Deliberately NOT activated

- **Capture is off.** With `capture.enabled = false` the triggers return immediately: no contacts, obligations, callbacks or intake records are created.
- **`alk_ops_tick` is not scheduled**, so no reassignment, warnings, late marks or health alerts run on their own.
- **No customer-facing message is sent.** Acknowledgements are only held rows in `alk_customer_outbox`.
- The Maqsam telephony migration `20261006060144` stays unapplied; ManyChat collector and reply workers stay disabled; no isolation allowlist, cron, webhook or worker was changed.

### Activation requires (each a reviewed change, in order)

1. Apply `20261010005256` and `20261010011140` in a locked migration release (one version per apply).
2. Assign people to the shifts and choose the supervisor in Settings → Workspaces → Sales → Coverage.
3. Enable capture on the bound project:
   ```sql
   update public.alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', now())) where kind = 'sales';
   ```
4. Schedule `alk_ops_tick` every minute (pg_cron, see Phase 0) after the isolation review.
5. For call capture, Maqsam must be live (apply `20261006060144`, enable its sync and the webhook allowlist).
6. Sending the outside-hours acknowledgement needs a sender for `alk_customer_outbox`, built on the reviewed ManyChat sender, and the owner's explicit approval.

### Known limits

- ManyChat replies are attributed by the agent's label only (`responder_label`); ManyChat users are not mapped to app users, so `responded_by` is empty for WhatsApp replies.
- The official WhatsApp line is identified as `manychat:<account>`, not by its phone number.
- WhatsApp gateway lines have no heartbeat yet, so they report `ok`/`off` from the registry only.
- Callback and promise tasks are allocated by the existing sales routing (Phase 3 moves allocation to shifts); a promise is then given to the responder.

### Tests

`node scripts/test-response-database.mjs` (PGlite; loads the real Sales, ManyChat, workspace, coverage and response migrations; synthetic data only): plan scenarios 1–4, 7 and 8, idempotent and failure-safe capture, Lost clients, "no reply needed" validation, promises, visibility, health alerts and catalog consistency. Helpers: `src/lib/levelZero/responses.test.ts`.
