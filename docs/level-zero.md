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
- Callback and promise tasks are allocated by the sales routing (with Phase 3, callbacks go to whoever is on shift); a promise is then given to the responder.

### Tests

`node scripts/test-response-database.mjs` (PGlite; loads the real Sales, ManyChat, workspace, coverage and response migrations; synthetic data only): plan scenarios 1–4, 7 and 8, idempotent and failure-safe capture, Lost clients, "no reply needed" validation, promises, visibility, health alerts and catalog consistency. Helpers: `src/lib/levelZero/responses.test.ts`.

## Phase 3 — the configurable next-action engine

Migration `20261010014300_alkhoyool_level_zero_next_action.sql` (not applied). Every next step, delay, cap, variant and supersede rule now comes from the catalog (`alk_sales_policy.catalog`), every timing from `alk_sales_policy.config`, and every hour, timezone and person from the Phase 0 workspace settings and shifts. `src/lib/salesProcess/config.ts` stays the seed: `node scripts/generate-sales-catalog.mjs` writes `config/sales-catalog.json`, which the migration applies once; after that the live catalog is edited in the app.

### Where it is configured (Settings → Team → Workspaces → Sales → **Task types & workflows**)

| What | Stored in | Who edits |
|---|---|---|
| Every sales follow-up type is a task type with responsible roles (who may be routed it) | `alk_task_types` + `alk_task_type_roles` | `workspace.settings.manage` (existing task-type editor) |
| Per type: outcomes, required fields, stage/status effect (read-only), closing flag, next task, delay (value + unit), time of day, assignee, priority, max attempts and what happens at the cap | `alk_sales_policy.catalog` | `workspace.settings.manage` — **Outcomes** button / "Outcomes & next actions" panel |
| What record events cancel and create (appointment, visit, offer, reservation, financing, transfer, customer reply) | `catalog.milestones` | shown read-only; editable through `alk_sales_catalog_save` |
| Sales timings (moved from the Sales settings page) | `alk_sales_policy.config` | "Sales timings & exceptions" panel (`alk_sales_timing_save`) |
| Catalog history and restore | `alk_sales_policy_versions` | "Catalog versions" panel |

Seeded roles: appointment booking calls, missed-call callbacks and inbound responses → Customer service + Agent; quality reviews → Manager; every other (planned) follow-up → Agent. New follow-up types: `evening_intro_call`, `reservation_document_follow_up`, `quality_review` (plus the `inbound_response` task type). Nothing creates the new types yet: the journey that uses them is Phase 4/5 configuration.

### Catalog shape (additions; `src/lib/salesProcess/types.ts`)

`next_action_preview`: `{kind, create_followup_type, delay: {value, unit}, at_time, coverage, assignee, priority, use_field, variants, carry, set, note_*}`.

| Unit | Meaning (always inside the assignee's covered time) |
|---|---|
| `minutes`, `hours` | covered time added to now (pauses outside the assignee's shifts) |
| `days` | today + N at `at_time` (default `config.default_contact_time`), moved to the assignee's next opening; `0` = now |
| `at_time` | today + N (default 0) at `at_time`; already passed today → tomorrow |
| `next_open` | now if the assignee is on shift, else their next opening |
| `next_period` | the start of the assignee's next period after the current one |

Legacy `delay_days: N` is read as `{value: N, unit: days}`. "The assignee's covered time" = the shifts they are on; without shifts, the coverage their role maps to (`config.coverage_by_role`, else `config.default_coverage`); `coverage` on the action forces one. Without any coverage configured the plain time is used.

`assignee`: `owner` (default), `responder` (whoever completed the task) or `role:<key>` (someone holding that Sales role, on shift first). `variants`: the first whose `when: {field, equals | present}` matches the completed task replaces the action. Outcomes add `max_attempts` + `on_max_attempts {status, next_action}`, `attempt_field` (default `followup_number`), `supersedes`, `waiting` (`appointment` / `existing_work` / `customer_reply` — why a non-closing outcome creates no task) and `appointment_status`. Types add `system_outcomes` (recorded only by the engine) and `keep_due` (a promise: never moved).

### Behaviour

| Rule | How it works |
|---|---|
| Next step | `sales_next_action(task data, client, now)` resolves the outcome (variants, cap, assignee, due). The guard stamps `default_next_action {kind, type, due_at, assignee, rule}` on every completed task (including SQL completions such as the WhatsApp sweep); the effects trigger creates the task with `next_action_rule` and `due_explicit`. |
| Changing the next action | The completion screen shows **"Next: <type> <when>, assigned to <person>"** (`alk_sales_next_action_preview`, the same SQL). The employee may change type and time; then `override_reason` (`customer_request`, `better_time`, `waiting_on_customer`, `manager_instruction`, `other` + note) is required. Stored on the completed task with `override_note`, `override_by`, `override_at`; the guard rejects a missing reason, unknown or inactive types, times outside the coming year and changes to closing outcomes; the engine creates the chosen task at the chosen time (never moved) and logs an `override` event. |
| Allocation by role | Routable people hold a role responsible for the task's own type; an unregistered or inactive type falls back to the old `followup` type. |
| Live response | Types in `config.live_response_types` (default: missed-call callback; appointment booking call while the client is still in the first stage) go to whoever is on shift at the due time (primaries before backups, owner first if on shift); outside coverage, to whoever opens next. Nobody staffed → the usual routing. Only people routable for the `followup` type become owners, so customer service answers without owning clients. |
| Planned follow-ups | Stay with the owner (owner / project / overflow tiers as before) and are moved into the assignee's next covered period, recording `original_due_at` and `due_adjusted_rule`. Times a person chose (recontact dates, changed next actions, a scheduled first call) and promises (`keep_due`) are never moved. |
| Absence cover | A task due while its assignee is absent goes to the absence's `cover_user_id` (`routing_reason = absence_cover`, `covering_for`, `coverage = true`); the owner and allocation day are unchanged. |
| Caps | Booking-call no answer: 10 in a row, then WhatsApp the next day (status لا يوجد رد) — previously uncapped. After-visit no answer: 3, then WhatsApp after 2 days (status تعذّر التواصل بعد الزيارة). WhatsApp silence: `no_response` (system outcome) → second WhatsApp, then a booking call with `escalation_reason`. |
| Supersede | `catalog.milestones.<event>.supersedes` (types or `"all"`) and an outcome's `supersedes`; every cancellation is logged (`alk_next_action_events`, kind `superseded`). A customer's WhatsApp reply cancels the types in `milestones.customer_reply.supersedes` (empty until the Phase 4 sequences exist). |
| Invariant backstop | In `alk_ops_tick`: an active (stage with follow-up types, not suspended), non-retired client with no open task and no appointment still inside its no-show grace, quiet for `config.backstop_grace_minutes` (60), gets `config.backstop_followup_type` (WhatsApp follow-up), or `backstop_no_show_type` after a no-show, for the owner; at most `backstop_max_per_tick` (25) per run; logged as a `backstop` event. Switch: `backstop_enabled`. |
| Overdue escalation | In `alk_ops_tick`: open tasks keep their due time; the assignee is notified after `overdue_notify_assignee_minutes` (30) and the supervisor (`ws_supervisor`) after `overdue_escalate_minutes` (240), each once per task and due time (notification `dedupe_key`), logged as events. Tasks waiting for a WhatsApp reply are left to the sweep. |
| Dashboards | `alk_next_action_board()`: clients without a next action now and past the grace, overdue counts (notified / escalated), backstop tasks today. Managers see the team; others their own overdue work. |

Kept in the trigger on purpose: which record changes are events and the stage/status each sets (the lifecycle, read-only in the editor), the rule that never moves a client back a stage, completing the appointment when a visit is recorded, the WhatsApp waiting-state machinery (`sales_wait`, `sales_sweep`; its timers were already settings), and the intake's first task. An outcome that cancels an appointment does not also get the milestone's booking call (it creates its own).

### Saving the catalog

`alk_sales_catalog_save(p_catalog, p_note)` requires `workspace.settings.manage` in Sales. The validator (`sales_catalog_validate`) rejects unknown keys, unknown stages and follow-up types, follow-up types that are not active Sales task types, delays out of range (minutes 0–1440, hours 0–168, days and times of day 0–365; milestone tasks may be up to 30 days before their anchor), bad assignees, a non-closing outcome that yields no next task, waiting state or appointment (also at its cap), and timings that would lose their follow-up types. Each save writes a version and an `alk_access_audit` row (`sales_catalog_save` with the changed types and note). `alk_sales_catalog_versions()` lists versions; `alk_sales_catalog_restore(id, note)` validates and saves an old version as a new one. `alk_sales_catalog()` returns the catalog, timings, task types and roles (Sales members). `scripts/sales-process/release.mjs` now checks that the live catalog **validates** (equality with the file only before this migration exists).

### New timings (`alk_sales_policy.config`, validated by `sales_policy_normalize`)

| Key | Default |
|---|---|
| `default_contact_time` | `10:00` (replaces the fixed 10:00) |
| `live_response_types` / `live_response_new_only` | missed-call callback, booking call / booking call |
| `backstop_enabled`, `backstop_grace_minutes`, `backstop_followup_type`, `backstop_no_show_type`, `backstop_max_per_tick` | true, 60, `whatsapp_follow_up`, `no_show_recovery_call`, 25 |
| `overdue_notify_assignee_minutes`, `overdue_escalate_minutes` | 30, 240 |
| `coverage_by_role`, `default_coverage` | `{customer_service: customer_service}`, `sales` |

`alk_sales_settings_save` (legacy page) merges its policy over the stored one and validates through the same normalizer; `after_visit_attempt_cap` is kept for compatibility but the cap now lives on the outcome.

### Intentional behaviour changes

1. Planned follow-ups are due inside the assignee's coverage (e.g. "tomorrow 10:00" for an evening salesperson is tomorrow 16:00); the original time is kept on the task.
2. New-client booking calls and missed-call callbacks go to whoever is on shift (customer service included); customer service never becomes the owner.
3. People are routed per task type's roles (customer service can receive booking calls and callbacks).
4. Absent assignees' tasks go to their cover.
5. Booking-call no answer is capped at 10; the after-visit cap now ends in a WhatsApp follow-up instead of no task.
6. The allocation day uses the workspace timezone; retrying unassigned work uses the task's own due time instead of 10:00.
7. An answered inbound call keeps the first task with whoever answered when they hold a role for booking calls (before: only legacy "agent" rows).
8. Offer supersedes are logged with the reason `offer_issued` (was `offer_created`); all supersedes are logged.
9. The legacy settings save no longer requires every timing key (missing keys keep their stored values).

### Not activated

`alk_ops_tick` is still not scheduled, so the backstop and overdue escalation do not run. Before scheduling it, check `alk_next_action_board()` (`stranded_past_grace` and overdue counts): the backstop creates at most `backstop_max_per_tick` tasks per minute for historical clients without work, and the first overdue run notifies every assignee with overdue work (consider cleaning old tasks first, or `backstop_enabled = false`). No customer-facing message is sent.

### Known limits

- The next-action line is shown on the follow-up page; the WhatsApp completion modal and the AI call-result popup still complete without it (the database applies the default).
- A changed next action whose type already has an open task for the client reuses that task (as the engine always did); the event records the choice.
- Record events are editable only through the catalog API (the editor shows them read-only); stages are read-only.
- Deactivating a task type the catalog uses blocks catalog saves until it is reactivated or removed from the catalog; allocation meanwhile uses the `followup` type's roles.
- The backstop and overdue queries scan follow-ups each run; fine at current volume, worth an index on `data->>'client_id'` at scale.
- `inbound_response` is registered for configuration; Phase 2 response routing still uses shifts.

### Tests

`node scripts/test-next-action-database.mjs` (PGlite, real migrations, synthetic data; 16 checks): every follow-up type registered with roles; delay units inside coverage (minutes, hours, days, next_open, next_period, at_time, forced coverage, closures, configurable contact time); timings validation, permissions and the legacy save; live response to people on shift (customer service not owner); the Friday-morning follow-up moved into the owner's shift; absence cover; the booking-call cap and variants; after-visit cap and WhatsApp silence; a changed next action (reason and note required, honoured, preview equals default); validator rejections (dead end, unknown type, delay, unit, key, cap, role, inactive type, milestone, timings); scenario 15 (delay 2 → 3 days; responder assignee and hours); supersede rules from the catalog; versions and restore; scenario 16 backstop (grace, once, no-show); overdue escalation (deduplicated, deadline unchanged); the ops tick. The existing suites also run on top of Phase 3: `node scripts/test-sales-database.mjs --level-zero` (45) and `node scripts/test-response-database.mjs --next-action` (18). Helpers: `src/lib/levelZero/nextAction.test.ts`, `src/lib/salesProcess/process.test.ts`. Browser: `workspaces-preview.html` (real migrations in the browser: Sales → Task types & workflows) and `sales-preview.html` (follow-up completion, synthetic next action).
