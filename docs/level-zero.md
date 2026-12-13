# Level Zero — reliable sales and customer-service operation

Level Zero means: every incoming call or message is captured, someone is responsible for answering it, every active customer has a responsible person + next action + due time, and the manager can verify all of this in the app.

Everything time- or person-related is configured in **Settings → Team → Workspaces → Sales**. Nothing in the engine hard-codes hours, a timezone, delays, people or role names.

## WhatsApp capture without ManyChat (2026-11-01)

There is no ManyChat. Migration `20261101100000_remove_manychat.sql` removed it, and the sections below that mention it are history. What holds today:

| Piece | How it works |
|---|---|
| What is captured | Every direct message on a line of purpose `sales` that is approved for inbound (`app_private.capture_line_of`): shared lines and a person's own line alike. Groups, operations lines, the office-outreach line and reactions stay out, as they do in the webhook. |
| The trigger | `zz_alk_capture_line` on `chat_messages` only inserts into `app_capture_queue` (`chat_message_id`), and only while capture is on, so the webhook's write never holds the sales lock and never fails. An ad referral is queued even with capture off, so the lead is still recorded. |
| The drain | `app_private.capture_drain()` (pg_cron `app-capture-drain`, every 15 seconds): calls first, then messages in the order they were sent, committing after each. A failed item retries (5 attempts) with a `level_zero_capture_failed` alert. Deadlines count from the message's own time. |
| Inbound | `capture_line_message` finds or creates the client through `sales_intake('whatsapp')` with the webhook's event key (`whatsapp:<message id>`), so one message is one intake whichever runs first. An `app_contacts` row (`source_table` `chat_messages`) and a reply obligation follow (`response_arrival`): routed by duty on a shared line, kept by the owner on a person's own line. |
| Outbound | `chat_human_source` decides who wrote it: typed in the app or on the phone, or a project a salesperson sent, is a person (outcome `reply`, it satisfies the obligation). The assistant, workflows, bulk and document sends are `automated` and answer nothing; a failed send is not a contact. An echo with no source while an assistant job runs for that chat counts as the assistant. |
| Who answered | `chat_messages.meta.sent_by` (the app's send path); else the line's owner; else the line's name in `responder_label`, with `responded_by` empty (typed on a shared phone). |
| The clock | The first message. There is no bot to ask for a salesperson, so the `clock_signal` setting and response signals are gone. A new lead counts as an ad lead by its source or its ad fields (`lead_kind`), not by a tag. |
| Lines | `company_number` is `waha:<session>` for every line. `wa_line_owned` tells a person's own line apart: the tick moves only shared lines at a shift change, rule 1 measures only shared lines, and «الأهم» shows `rep` or `main`. |
| With capture on | A message from a known client opens no «متابعة واتساب»: reply tracking handles it (the owner's rule of 2026-10-12, now for every line). With capture off the follow-up still does. |

Checks: `node scripts/test-whatsapp-capture-database.mjs` (PGlite, the real migration on the historic chain; 16 checks). Activation is unchanged: capture stays off until `settings.capture.enabled`.

## Phase 0 — Calendar and coverage

Migration `20261010005256_level_zero_coverage.sql`.

### Configuration (Sales → **Coverage** tab)

| Setting | Stored in | Permission |
|---|---|---|
| Shifts: coverage kind (`customer_service` / `sales`), days, start–end, people as primary or backup | `app_shifts`, `app_shift_members` | `workspace.capacity.manage` (replaced by working schedules in `20261010200100`, see “Operating rules” below) |
| Holidays and exceptional closures (whole day or a time range, all coverage or one kind, date ranges) | `app_workspace_closures` | `workspace.capacity.manage` |
| Absences with an optional cover | `app_member_absences` | `workspace.capacity.manage` |
| Timezone, response targets, escalation, outside-hours behaviour | `app_workspaces.settings` (`timezone`, `targets`, `escalation`, `outside_hours`) | `workspace.settings.manage` |

Writes go only through `app_coverage_save(workspace, action, payload)` (actions `ops_settings_save`, `shift_save|delete`, `closure_save|delete`, `absence_save|delete`). Every write is recorded in `app_access_audit` and appears in General → Recent changes. `app_coverage_workspace(workspace)` returns the configuration and the next seven days of coverage.

Seeded for Alkhoyool (people are assigned in the screen):

| Shift | Coverage | Days | Hours |
|---|---|---|---|
| Customer service | customer_service | Sun–Thu | 08:00–16:00 |
| Sales evening | sales | every day | 16:00–22:00 |

A **Customer service** role is seeded in Sales: sees and edits all clients, sees all follow-ups and conversations, replies, listens to recordings; cannot reassign owners.

Default operating settings: replies within 5 minutes, first call within 5, missed-call callback within 5, inbound answer-rate target 95%, overnight backlog due 5 minutes after opening, backup warned 2 minutes before a deadline, supervisor = holder of the `manager` role, real-time alerts for new leads and active customers, digest every 120 minutes, outside-hours callback 15 minutes after opening. The outside-hours auto-reply is **off**; customer-facing sending stays disabled until a reviewed capability change.

### Time functions (`app_private`)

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

The calls dashboard counts "working hours" from the coverage windows (`app_coverage_windows`), limited to the coverage kinds selected in `targets.call_answer_coverages` (default both). Until loaded, or if no shifts exist, it falls back to the legacy 8 AM–4 PM Riyadh window.

### Scheduler

`app_ops_tick(now)` (service role only) is the single entry point for timed work. **It is not scheduled.** Scheduling it every minute is a reviewed capability change; with approval, on the bound project:

```sql
-- requires the pg_cron extension, enabled by the owner
select cron.schedule('app-ops-tick', '* * * * *', $$select public.app_ops_tick()$$);
```

### Tests

`node scripts/test-coverage-database.mjs` (PGlite, synthetic data).

## Phases 1 and 2 — capture every contact, connection health, the response engine

Migration `20261010011140_level_zero_response.sql` (not applied). Everything reads the Phase 0 settings and coverage functions; no hours, timezone, delays, people or role names are hard-coded.

### What was built

| Piece | What it does |
|---|---|
| `app_contacts` | One row per captured contact (WhatsApp via `chat_messages`, calls via `call_logs`): channel, direction, company line, canonical customer phone (`ksa_phone_canon`), arrival time, source table/id (unique → idempotent), client, owner, responder, outcome (`message`, `reply`, `automated`, `answered`, `missed`, `outbound_answered`, `outbound_unanswered`), resulting obligation/task, and an `exception` when the contact could not be linked (e.g. several clients share the phone). |
| WhatsApp capture | See «WhatsApp capture without ManyChat» at the top of this file. |
| Call capture | Trigger `zz_alk_capture_call` on `call_logs` (insert or status change, finished calls only). Inbound calls go through the intake with the exact events the Maqsam mirror uses (`maqsam:<id>:answered|missed`), so a later mirror of the same call is a no-op. Answered calls satisfy the customer's open message obligations. Missed calls: a known client gets a `missed_call_callback` task; a new number becomes a client whose first call (already flagged `missed_call_id`, high priority) is the callback, re-dated to the callback deadline. |
| `app_response_obligations` | One open obligation per (company line, customer phone). Later messages attach (`source_ids`); the oldest unanswered message keeps the deadline; a message after a response opens a new one; a message collected after its reply attaches to the obligation that reply resolved. Statuses `open`, `late_open`, `responded`, `late_responded`, `no_reply_needed`; `late_at` keeps when the deadline passed; `events` is the audit trail of every automatic step and the rule that caused it. |
| Deadlines | Covered: `ws_add_covered(ws, any coverage, first arrival, targets.message_response_minutes)`, so customer service hands over to sales seamlessly; the coverage kind is customer service while it is covered, else sales. Outside coverage: `ws_next_open + targets.backlog_due_after_opening_minutes`, and, when `outside_hours.ack_enabled`, an acknowledgement row in `app_customer_outbox` with status `held_capability_off` (one per thread per opening). Nothing reads that table. Missed-call callbacks: `targets.missed_call_callback_minutes` of covered time, or the next opening plus `outside_hours.call_callback_after_opening_minutes`. |
| Routing | Coverage on duty → the client's owner if on that shift, else the first primary on shift (absences replaced by their cover; absent without cover → next person, then the backup). The backup is the first backup on shift. Nobody on shift → unassigned until a tick inside coverage. |
| Satisfaction | Only a person's message on the same line, or an answered call (inbound or outbound) with the customer, after the first arrival. Automatic acknowledgements, flows and sequence sends never count. Answers after the deadline are `late_responded`. |
| People's actions | `app_obligation_no_reply_needed(id, reason, note)`: reasons `thanks_or_emoji`, `spam`, `duplicate`, `not_sales`, `other` (note required). `app_obligation_promise(id, due_at, note)`: creates a `promised_answer` follow-up for the responder (owner and allocation slot unchanged) and records the obligation as answered with `promised_task_id`. Allowed for the assignee, the backup, anyone on shift, and those who assign work. `app_response_board(all)` returns what My Work and the Overview show, filtered to what the caller may see (RLS on both tables follows the same rule: managers see all, others their own work and the clients whose conversations they see). |
| Escalation (`app_ops_tick`) | Reassigns open work when the assignee is no longer on shift (deadline unchanged); warns the backup at `due_at − escalation.warn_backup_before_minutes`; at `due_at` marks it late and notifies the supervisor (`ws_supervisor`) at once for the `escalation.realtime_for` categories (new lead = no client or still New; active customer = any open stage), otherwise in a digest at most every `digest_every_minutes`. In-app `notifications` rows only, deduplicated. The deadline never moves. |
| Connection health | `public.app_channel_health` (view over `app_private.channel_health`): Maqsam sync when its table exists (never run = off), WhatsApp lines from their reported state ([line-alerts.md](whatsapp/line-alerts.md)). Status `ok`/`stale`/`error`/`off`; stale after `health.stale_minutes`, which does not apply to a WhatsApp line, because a quiet line is not a dead one. The tick raises one `system_alerts` row per unhealthy enabled channel (kind `level_zero_channel:<key>`), notifies the supervisor (for a WhatsApp line, the people chosen in the Technical settings), and resolves the alert on recovery. |
| Catalog | Follow-up types `missed_call_callback` (outcomes: reached; no answer → WhatsApp follow-up; recontact later) and `promised_answer` (answer given; recontact later), defined in `src/lib/salesProcess/config.ts`, generated into `config/sales-catalog.json` and appended to the live catalog by the migration. Neither changes the client's stage or status. The new `call_result` and `followup_type` options are appended to the follow-ups model. |
| Screens | My Work: "Messages waiting for a reply" at the top with a live countdown, Open conversation, No reply needed, I'll get back by…; managers' Team view shows every open and late obligation. Sales Overview: cards "Unanswered messages (open)", "Late responses today", "Missed calls awaiting callback", "Channel health", and a "Data may be incomplete since HH:MM" banner when an enabled channel is stale or failing. Coverage settings: stale-after minutes, acknowledgement template, capture status (read-only). |

### New settings (`app_workspaces.settings`, validated by `ops_settings_normalize`)

| Key | Default | Meaning |
|---|---|---|
| `outside_hours.ack_template` | `outside_hours_ack` | Template key stored on held acknowledgements |
| `health.stale_minutes` | 10 | A connection without a good update for this long is stale |
| `capture.enabled` / `capture.since` | false / NULL | Activation switch for contact capture; contacts before `since` are history |

A settings save that omits `health` or `capture` keeps the stored values.

### Deliberately NOT activated

- **Capture is off.** With `capture.enabled = false` the triggers return immediately: no contacts, obligations, callbacks or intake records are created.
- **`app_ops_tick` is not scheduled**, so no reassignment, warnings, late marks or health alerts run on their own.
- **No customer-facing message is sent.** Acknowledgements are only held rows in `app_customer_outbox`.
- The Maqsam telephony migration `20261006060144` stays unapplied; ManyChat collector and reply workers stay disabled; no isolation allowlist, cron, webhook or worker was changed.

### Activation requires (each a reviewed change, in order)

1. Apply `20261010005256` and `20261010011140` in a locked migration release (one version per apply).
2. Assign people to the shifts and choose the supervisor in Settings → Workspaces → Sales → Coverage.
3. Enable capture on the bound project:
   ```sql
   update public.app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', now())) where kind = 'sales';
   ```
4. Schedule `app_ops_tick` every minute (pg_cron, see Phase 0) after the isolation review.
5. For call capture, Maqsam must be live (apply `20261006060144`, enable its sync and the webhook allowlist).
6. Sending the outside-hours acknowledgement needs a sender for `app_customer_outbox`, built on the reviewed ManyChat sender, and the owner's explicit approval.

### Known limits

- ManyChat replies are attributed by the agent's label only (`responder_label`); ManyChat users are not mapped to app users, so `responded_by` is empty for WhatsApp replies.
- The official WhatsApp line is identified as `manychat:<account>`, not by its phone number.
- ~~WhatsApp gateway lines have no heartbeat yet~~ — since 2026-11-02 a line reports its own state ([line-alerts.md](whatsapp/line-alerts.md)). The tick still cannot reach the gateway, so a gateway that dies whole is seen only when a send fails or someone opens the app.
- Callback and promise tasks are allocated by the sales routing (with Phase 3, callbacks go to whoever is on shift); a promise is then given to the responder.

### Tests

`node scripts/test-response-database.mjs` (PGlite; loads the real Sales, ManyChat, workspace, coverage and response migrations; synthetic data only): plan scenarios 1–4, 7 and 8, idempotent and failure-safe capture, Lost clients, "no reply needed" validation, promises, visibility, health alerts and catalog consistency. Helpers: `src/lib/levelZero/responses.test.ts`.

## Phase 3 — the configurable next-action engine

Migration `20261010014300_level_zero_next_action.sql` (not applied). Every next step, delay, cap, variant and supersede rule now comes from the catalog (`app_sales_policy.catalog`), every timing from `app_sales_policy.config`, and every hour, timezone and person from the Phase 0 workspace settings and shifts. `src/lib/salesProcess/config.ts` stays the seed: `node scripts/generate-sales-catalog.mjs` writes `config/sales-catalog.json`, which the migration applies once; after that the live catalog is edited in the app.

### Where it is configured (Settings → Team → Workspaces → Sales → **Task types & workflows**)

| What | Stored in | Who edits |
|---|---|---|
| Every sales follow-up type is a task type with responsible roles (who may be routed it) | `app_task_types` + `app_task_type_roles` | `workspace.settings.manage` (existing task-type editor) |
| Per type: outcomes, required fields, stage/status effect (read-only), closing flag, next task, delay (value + unit), time of day, assignee, priority, max attempts and what happens at the cap | `app_sales_policy.catalog` | `workspace.settings.manage` — **Outcomes** button / "Outcomes & next actions" panel |
| What record events cancel and create (appointment, visit, offer, reservation, financing, transfer, customer reply) | `catalog.milestones` | shown read-only; editable through `app_sales_catalog_save` |
| Sales timings (moved from the Sales settings page) | `app_sales_policy.config` | "Sales timings & exceptions" panel (`app_sales_timing_save`) |
| Catalog history and restore | `app_sales_policy_versions` | "Catalog versions" panel |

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
| Changing the next action | The completion screen shows **"Next: <type> <when>, assigned to <person>"** (`app_sales_next_action_preview`, the same SQL). The employee may change type and time; then `override_reason` (`customer_request`, `better_time`, `waiting_on_customer`, `manager_instruction`, `other` + note) is required. Stored on the completed task with `override_note`, `override_by`, `override_at`; the guard rejects a missing reason, unknown or inactive types, times outside the coming year and changes to closing outcomes; the engine creates the chosen task at the chosen time (never moved) and logs an `override` event. |
| Allocation by role | Routable people hold a role responsible for the task's own type; an unregistered or inactive type falls back to the old `followup` type. |
| Live response | Types in `config.live_response_types` (default: missed-call callback; appointment booking call while the client is still in the first stage) go to whoever is on shift at the due time (primaries before backups, owner first if on shift); outside coverage, to whoever opens next. Nobody staffed → the usual routing. Only people routable for the `followup` type become owners, so customer service answers without owning clients. |
| Planned follow-ups | Stay with the owner (owner / project / overflow tiers as before) and are moved into the assignee's next covered period, recording `original_due_at` and `due_adjusted_rule`. Times a person chose (recontact dates, changed next actions, a scheduled first call) and promises (`keep_due`) are never moved. |
| Absence cover | A task due while its assignee is absent goes to the absence's `cover_user_id` (`routing_reason = absence_cover`, `covering_for`, `coverage = true`); the owner and allocation day are unchanged. |
| Caps | Booking-call no answer: 10 in a row, then WhatsApp the next day (status لا يوجد رد) — previously uncapped. After-visit no answer: 3, then WhatsApp after 2 days (status تعذّر التواصل بعد الزيارة). WhatsApp silence: `no_response` (system outcome) → second WhatsApp, then a booking call with `escalation_reason`. |
| Supersede | `catalog.milestones.<event>.supersedes` (types or `"all"`) and an outcome's `supersedes`; every cancellation is logged (`app_next_action_events`, kind `superseded`). A customer's WhatsApp reply cancels the types in `milestones.customer_reply.supersedes` (empty until the Phase 4 sequences exist). |
| Invariant backstop | In `app_ops_tick`: an active (stage with follow-up types, not suspended), non-retired client with no open task and no appointment still inside its no-show grace, quiet for `config.backstop_grace_minutes` (60), gets `config.backstop_followup_type` (WhatsApp follow-up), or `backstop_no_show_type` after a no-show, for the owner; at most `backstop_max_per_tick` (25) per run; logged as a `backstop` event. Switch: `backstop_enabled`. |
| Overdue escalation | In `app_ops_tick`: open tasks keep their due time; the assignee is notified after `overdue_notify_assignee_minutes` (30) and the supervisor (`ws_supervisor`) after `overdue_escalate_minutes` (240), each once per task and due time (notification `dedupe_key`), logged as events. Tasks waiting for a WhatsApp reply are left to the sweep. |
| Dashboards | `app_next_action_board()`: clients without a next action now and past the grace, overdue counts (notified / escalated), backstop tasks today. Managers see the team; others their own overdue work. |

Kept in the trigger on purpose: which record changes are events and the stage/status each sets (the lifecycle, read-only in the editor), the rule that never moves a client back a stage, completing the appointment when a visit is recorded, the WhatsApp waiting-state machinery (`sales_wait`, `sales_sweep`; its timers were already settings), and the intake's first task. An outcome that cancels an appointment does not also get the milestone's booking call (it creates its own).

### Saving the catalog

`app_sales_catalog_save(p_catalog, p_note)` requires `workspace.settings.manage` in Sales. The validator (`sales_catalog_validate`) rejects unknown keys, unknown stages and follow-up types, follow-up types that are not active Sales task types, delays out of range (minutes 0–1440, hours 0–168, days and times of day 0–365; milestone tasks may be up to 30 days before their anchor), bad assignees, a non-closing outcome that yields no next task, waiting state or appointment (also at its cap), and timings that would lose their follow-up types. Each save writes a version and an `app_access_audit` row (`sales_catalog_save` with the changed types and note). `app_sales_catalog_versions()` lists versions; `app_sales_catalog_restore(id, note)` validates and saves an old version as a new one. `app_sales_catalog()` returns the catalog, timings, task types and roles (Sales members). `scripts/sales-process/release.mjs` now checks that the live catalog **validates** (equality with the file only before this migration exists).

### New timings (`app_sales_policy.config`, validated by `sales_policy_normalize`)

| Key | Default |
|---|---|
| `default_contact_time` | `10:00` (replaces the fixed 10:00) |
| `live_response_types` / `live_response_new_only` | missed-call callback, booking call / booking call |
| `backstop_enabled`, `backstop_grace_minutes`, `backstop_followup_type`, `backstop_no_show_type`, `backstop_max_per_tick` | true, 60, `whatsapp_follow_up`, `no_show_recovery_call`, 25 |
| `overdue_notify_assignee_minutes`, `overdue_escalate_minutes` | 30, 240 |
| `coverage_by_role`, `default_coverage` | `{customer_service: customer_service}`, `sales` |

`app_sales_settings_save` (legacy page) merged its policy over the stored one and validated through the same normalizer; since `20261011090000` it refuses (the page is gone — see *Sales settings in the workspace*). `after_visit_attempt_cap` is kept for compatibility but the cap now lives on the outcome.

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

`app_ops_tick` is still not scheduled, so the backstop and overdue escalation do not run. Before scheduling it, check `app_next_action_board()` (`stranded_past_grace` and overdue counts): the backstop creates at most `backstop_max_per_tick` tasks per minute for historical clients without work, and the first overdue run notifies every assignee with overdue work (consider cleaning old tasks first, or `backstop_enabled = false`). No customer-facing message is sent.

### Known limits

- The next-action line is shown on the follow-up page and (since Phase 4) in the WhatsApp completion modal; the AI call-result popup still completes without it (the database applies the default).
- ~~A changed next action whose type already has an open task reuses that task at its old time~~ — fixed in Phase 4: that task is moved to the chosen time (event `reused_open_task`).
- Record events are editable only through the catalog API (the editor shows them read-only); stages are read-only.
- Deactivating a task type the catalog uses blocks catalog saves until it is reactivated or removed from the catalog; allocation meanwhile uses the `followup` type's roles.
- The backstop and overdue queries scan follow-ups each run; fine at current volume, worth an index on `data->>'client_id'` at scale.
- `inbound_response` is registered for configuration; Phase 2 response routing still uses shifts.

### Tests

`node scripts/test-next-action-database.mjs` (PGlite, real migrations, synthetic data; 16 checks): every follow-up type registered with roles; delay units inside coverage (minutes, hours, days, next_open, next_period, at_time, forced coverage, closures, configurable contact time); timings validation, permissions and the legacy save; live response to people on shift (customer service not owner); the Friday-morning follow-up moved into the owner's shift; absence cover; the booking-call cap and variants; after-visit cap and WhatsApp silence; a changed next action (reason and note required, honoured, preview equals default); validator rejections (dead end, unknown type, delay, unit, key, cap, role, inactive type, milestone, timings); scenario 15 (delay 2 → 3 days; responder assignee and hours); supersede rules from the catalog; versions and restore; scenario 16 backstop (grace, once, no-show); overdue escalation (deduplicated, deadline unchanged); the ops tick. The existing suites also run on top of Phase 3: `node scripts/test-sales-database.mjs --level-zero` (45) and `node scripts/test-response-database.mjs --next-action` (18). Helpers: `src/lib/levelZero/nextAction.test.ts`, `src/lib/salesProcess/process.test.ts`. Browser: `workspaces-preview.html` (real migrations in the browser: Sales → Task types & workflows) and `sales-preview.html` (follow-up completion, synthetic next action).

## Phase 4 — the sales journey

Migration `20261010023419_level_zero_journey.sql` (not applied). The owner's journey is catalog configuration on top of Phase 3, plus a few records (sequence runs, reservation gates, refund fields). Every timing, person and role still comes from the catalog, `app_sales_policy.config` and the workspace settings and shifts. **No customer-facing message is sent**: sequence steps and reminders are tasks for a person ("task" mode, the only active mode); "auto" mode only writes held rows to `app_customer_outbox` (`held_capability_off`).

### Where it is configured (Settings → Team → Workspaces → Sales → Task types & workflows)

| Panel | What | Stored in |
| --- | --- | --- |
| Outcomes & next actions | Per outcome: next task **or sequence**, delay, assignee, cap and what happens at the cap (also a sequence); **exceptions** (variants) with a condition on a task field, the client stage, or who recorded it (a Sales role, and whether that person is the owner) — each may set its own next action and client status; “Under More outcomes” (secondary); the outcome's **choice** (e.g. interest reason) shown | `catalog.followup_types[].allowed_outcomes[]` (`next_action_preview.variants`, `secondary`, `choice`) |
| Sequences | Steps (day, time, task/automatic mode, template key, Arabic/English suggested message), task type of the steps, end status, end after N days | `catalog.sequences` |
| Appointment reminders | Day-before call, same-day call, WhatsApp on the day: on/off, timing relative to the appointment day, channel, mode, template and message | `catalog.appointment.reminders` |
| Reservation and financing checkpoints | Reservation document follow-up every N days; financing checkpoint days (default and per status) and the client status per financing status | `catalog.reservation`, `catalog.financing` |
| Sales timings | `no_show_grace_minutes` (replaces the 24 h no-show) and the live-response list (now includes the evening introduction call) | `app_sales_policy.config` |
| Held automatic messages | What "auto" mode would send (managers; read-only; nothing is sent) | `app_customer_outbox` via `app_sales_held_messages()` |
| Roles (existing screen) | New permission **Confirm reservations, approve discounts and refunds** (`reservations.confirm`), seeded to the Sales Manager role | `app_permission_catalog` |

`app_sales_catalog_save` validates all of it (`sales_catalog_validate`, extended): unknown keys, sequence steps (whole days 0–365, increasing, `channel` whatsapp, `mode` task|auto, template keys, messages ≤ 1000), referenced sequences exist, reminders (keys unique, `days`/`at_time` units only, an automatic reminder is a WhatsApp message with a template), reservation/financing days in range and only known financing statuses, choices (field, 1–12 options, required flag), variant conditions (known fields/stages/roles), milestone `when` (event-record fields only) and `ends_sequences`. A non-closing outcome must still yield a next task, an appointment, **a sequence**, or a waiting state.

### Catalog shape (additions; `src/lib/salesProcess/types.ts`)

- Next-action kinds `start_sequence` (`sequence: <key>`) and `continue_sequence`; `delay_ref` (`reservation.followup_days` | `financing.checkpoint_days`) takes the delay from a catalog setting; a variant may set `client_status`.
- Variant `when`: `field` + `equals` | `present`, `client_stage`, `client_status`, `recorded_by_role`, `recorded_by_owner` (all given parts must hold). The recorder is the completing person (`completed_by_user`, stamped by the guard when missing).
- Outcome `secondary`, `choice {field, options, required}`; requires `reservation_id`.
- Milestones `reservation_sent`, `reservation_confirmed` (creates with `when` on the event record, e.g. `payment_method`), `ends_sequences`.
- `sequences{key: {label_en, label_ar, task_type, steps[{day, channel, mode, template_key, at_time?, message_ar?, message_en?}], end_status, end_after_days}}`, `appointment.reminders[]`, `reservation.followup_days`, `financing{checkpoint_days, statuses{status: {client_status?, checkpoint_days?}}}`.

### The journey (seeded defaults)

| Situation | Behaviour |
| --- | --- |
| Qualification (`appointment_booking_call`) | Main: Interested, Appointment booked, Contact later, No answer, Not interested (lost reason required). Secondary closing: Wants rent, Invalid number, Duplicate. Since 13 Dec 2026 the reason of Not interested decides the stage, on every task before a visit: not serious, wrong number or duplicate → Not qualified; any other reason, a company’s own included → Lost (`client_update_preview.stage_by_lost_reason`, migration 20261213200000). |
| Interested by customer service, not the owner | Variant `{recorded_by_role: customer_service, recorded_by_owner: false}` → `evening_intro_call`, `next_open` in **sales** coverage (the first sales period; scenario 9: Tuesday 11:00 → 16:00). The intro call is a live-response type: the owner when on shift, else whoever is on shift (owner unchanged). Intro outcomes → WhatsApp +1 day. |
| Interested by a salesperson | WhatsApp after 2 days, moved into the owner's shift. |
| No answer | Same call at `next_period` (coverage any). `max_attempts` 2 → sequence `unknown_interest` (introduction day 0, then days 7, 14, 21, 28) → status **غير متجاوب / Unresponsive**. Variants: campaign leads and calls escalated from WhatsApp silence → WhatsApp next day; an **interested** client → sequence `interested_silent` (days 0, 3, 7, 14, 21, 28). |
| WhatsApp | Closed conversation Interested → WhatsApp after 5 days. **No message sent** needs a note; next WhatsApp on the chosen date, else `next_period`; on a sequence step the sequence continues. |
| After visit (`follow_up_call_after_visit`) | Main: **Interested** with optional `interest_reason` (still interested → WhatsApp +2 days; needs financing info → after-visit call +2 days; family discussion → +3 days; requested another visit → booking call; visited another project → after-visit call +1 day, at-risk status), **Requested reservation** (`reservation_id` required; completed by the reservation tool), **Not interested** (lost). Secondary: no answer (cap 3 → WhatsApp), contact later, request offer, invalid number. The old outcome values stay in `OUTCOME_CATALOG` for history but are no longer offered here. |
| Appointments | People's appointments (`app_sales_record_save`) need client, project, time and salesperson (default: the owner). Reminders from `appointment.reminders`: day-before confirmation call (owner's shift, on), same-day call (off), WhatsApp reminder task at 09:00 on the day (exact workspace time; only when before the appointment). Moving the appointment cancels its reminder tasks/held messages (`appointment_booked:moved`) and creates new ones; cancel, no-show and the visit remove them. |
| No-show | `app_sales_sweep`: not visited `no_show_grace_minutes` (120) after the appointment → no-show → `no_show_recovery_call` at the owner's `next_period`. |
| Visits | Walk-ins (no appointment) allowed; the same client cannot have two visits to the same project on one day (workspace timezone). A visit completes the nearest open appointment, the same project first. |
| Reservations | See [reservation-tool.md](reservation-tool.md): sent → signed form + payment evidence → confirmation with `reservations.confirm`; document checkpoints every `reservation.followup_days`; discounts below list need `reservations.confirm`; refunds requested → approved → paid. Confirmation: cash → ownership-transfer follow-up; financing → financing checkpoint; no method → reservation follow-up (as before). |
| Financing | Every `financing_status` (documents_required, bank_submitted, valuation, approval, checks, contract, rejected, valuation_below_price) supersedes the open checkpoint and creates the next `financing_follow_up` after `financing.checkpoint_days` (3; rejected and valuation below price: 1), with the client status from `financing.statuses`. Outcomes `financing_rejected` / `valuation_below_price` require `financing_next_step`: other bank → financing continues; switch to cash → ownership transfer; cancel → reservation follow-up to cancel and refund. |
| Completion | `sale_completed` (explicit, with notes) is closing: every open task, the running sequence and held messages are cancelled. Payment received → the next ownership checkpoint, never closure. |

### Sequences (`app_sales_sequence_runs`)

One running sequence per client; `definition` is the catalog sequence at start. A step in task mode is a `whatsapp_follow_up` (or the sequence's task type) for the owner with `sequence_run_id`, `sequence_step`, `suggested_template`, `suggested_message_ar/en` (shown on the follow-up page with a copy button). Due: anchor date + day at the step time (default contact time), inside the owner's coverage; day 0 = now (or the owner's next opening).

- **Next step**: when the step task is resolved without a reply (the WhatsApp sweep's `no_response`, or *No message sent*) the next step is created (future-dated). A step nobody did is cancelled (`sequence_step_missed`) by `app_ops_tick` when the next step is due; a step sent and waiting for a reply is left to the sweep.
- **End**: after the last step (resolved, or `end_after_days` after it) the client gets `end_status` (Unresponsive; the previous status is kept in `dormant_previous_status`), open step tasks are cancelled and outreach stops. The invariant backstop skips clients in a sequence end status and clients with a running sequence.
- **Cancel**: a customer reply (WhatsApp intake or answered inbound call in `app_sales_intake`, and any captured `app_contacts` row that is an inbound message or an answered call, inbound or outbound), another outcome recorded on a step, a changed next action, milestones with `ends_sequences` (appointment, visit, reservation, financing, transfer, customer reply) and closing outcomes. The reply task is created as usual.
- **Reactivation**: a reply from an Unresponsive client restores the previous status (`reactivated_at`, event `reactivated`), keeps the owner, and the reply task and (with capture on) the Phase 2 response obligation follow.
- **Auto mode**: each step is a held `app_customer_outbox` row (`kind` `sequence_step`, `scheduled_for`, payload with the message); the next step fires at once; the run ends at `last step + end_after_days`. Status is only `held_capability_off` or `cancelled` — the table has no sent state.

Every automatic step is logged in `app_next_action_events` (kinds `sequence`, `reactivated`, `reminder`) and in the run's `events`.

### Fixes

- Phase 3 gap: a changed next action whose type already has an open task now moves that task to the chosen time (`override_applied_from`, `original_due_at`, event `reused_open_task`).
- The WhatsApp completion modal (chat Done / task bar) shows the "Next: …" line with change-with-reason, and its "Waiting for reply" uses the checked engine action (`app_sales_mark_waiting`) — the old direct save was refused by `app_sales_record_save`.
- WhatsApp-channel tasks other than the WhatsApp follow-up (promised answers, appointment reminders) record their outcome directly instead of the send → wait flow.

### Intentional behaviour changes

1. Booking-call no answer: retried in the next shift period (was next day) and capped at **2** (was 10), then the unknown-interest sequence (was WhatsApp next day). Interested clients go to the interested-silent sequence on the first no-answer.
2. Booking-call Interested → WhatsApp after **2** days (was 1); customer service → evening introduction call.
3. `evening_intro_call` is added to `live_response_types`.
4. Same-day confirmation call is off by default; a WhatsApp reminder task at 09:00 on the appointment day is added; the day-before call stays.
5. No-show after **120 minutes** (`no_show_grace_minutes`; was `no_show_hours` 24).
6. No-show recovery at the owner's next period (was "now" moved into coverage).
7. People's appointments require a project and get a salesperson; the quick appointment form always requires the project.
8. Same-day duplicate visits to the same project are refused.
9. After-visit outcomes replaced by Interested (+ reason) / Requested reservation / Not interested; old values history-only.
10. A requested reservation is followed by `reservation_document_follow_up` (was `reservation_payment_follow_up`); confirmation needs sent + signed form + payment evidence + `reservations.confirm`; confirmation no longer adds the legacy local reservation follow-up record; cash buyers go to the ownership transfer at confirmation.
11. Every financing status change creates a checkpoint (was: only the first record), with per-status client statuses for approval, cheques, contract, rejected and valuation below price.
12. "No message sent" no longer requires a date.
13. Discounts below the list price on a reservation draft need `reservations.confirm`.

### Not activated

Nothing new is scheduled or sent. `app_ops_tick` (now also running `sales_sequence_tick`) is still unscheduled, so missed steps and the end-after-days transition only happen when it runs; steps resolved by people or by the sweep still advance. No sender reads `app_customer_outbox`.

**Activating automatic messages** (each a reviewed capability change, after Phases 0–4 are applied): (1) build a sender for `app_customer_outbox` rows of kind `sequence_step` / `appointment_reminder` on the reviewed ManyChat sender (`manychat-api-bdb3cf98`), sending only rows whose `scheduled_for` has passed and whose run/appointment is still active, and adding a `sent` status in a forward migration; (2) add it to the isolation allowlist and schedule it; (3) approved templates per `template_key`; (4) only then switch steps or reminders to "Automatic" in Settings. Until then "Automatic" rows stay held.

### Known limits / risks

- ~~The completion page computes the default next action from the code seed for the buttons~~ — fixed in Phase 5: buttons, required fields and validation follow the live catalog (seed fallback).
- ~~A Sales manager who is not a system owner cannot draft reservations (foundation `record_save`)~~ and ~~agents need `reservations.manage` to open the reservation tool from a follow-up~~ — both fixed in Phase 5.
- Attached files are checked for existence in `files`, not for being linked to the reservation (the UI only offers the reservation's own files).
- ~~"Switch to cash" does not change the reservation's `payment_method`~~ — fixed in Phase 5.
- When the tick is not scheduled, an unanswered step that nobody marks as sent stays open (overdue escalation applies once the tick runs).
- The financing checkpoint after a follow-up outcome uses the client's latest financing record's status.

### Tests

`node scripts/test-journey-database.mjs` (PGlite; loads Sales, Inventory, reservation documents and entry controls, workspaces and Level Zero phases 0–4; synthetic data; 22 checks): seed, permission, options and timings; scenario 9 (CS → evening intro 16:00; salesperson → WhatsApp +2 days in shift; CS owner); no answer → next period; no answer ×2 → unknown_interest steps on days 0/7/14/21/28 (sent → sweep, then missed steps) → Unresponsive, backstop skips; day-40 message through the real ManyChat capture → previous status, same owner, reply task, obligation; scenario 10 (interested-silent, reply on day 8 cancels the rest); answered call ends a sequence; scenario 12 reminders (day-before call, WhatsApp 09:00, reschedule replaces, cancel removes, auto mode → held row) and no-show after 120 minutes → recovery in the next period; appointment requirements; walk-in + duplicate guard; after-visit outcomes and the reservation tool completing the task; scenario 13 gates (sent, signed, payment, permission; manager confirms; cash skips financing; financing buyers get a checkpoint); discount control; refunds; scenario 14 and every financing status → next checkpoint, per-status override, required choice, switch to cash; sale completed cancels everything; auto mode only held rows (never sent); the Phase 3 gap fix; "No message sent"; validator rejections; the ops tick. The Phase 4 migration is also loaded by `node scripts/test-sales-database.mjs --level-zero` (45) and `node scripts/test-response-database.mjs --next-action` (18). Browser: `workspaces-preview.html` (real migrations: Sequences, Appointment reminders, Reservation and financing checkpoints, exceptions, held messages; save and validator errors), `reservation-tool-preview.html` (gate and refund cards), `sales-preview.html` (after-visit outcomes with reason and the reservation tool, the sequence step's suggested message, qualification "More outcomes").

## Phase 5 — monitoring, quality and proof

Migration `20261010033907_level_zero_monitoring.sql` (not applied). Every figure is computed in the database from the Phase 0–4 data, the workspace settings and the sales timings; nothing is scheduled, sent or activated by it.

### The Level Zero board

Since 2026-11-02 these measures are the service section of the manager board (`docs/sales/manager-board.md`). Who sees what follows `board.performance.view` (own, team or all), not the rule in the next paragraph.

`app_level_zero_report(p_from, p_to)` (SECURITY DEFINER; range at most 93 days) returns everything the board shows. Managers and holders of `followups.assign` see everyone's work; everyone else sees their own (calls they answered or of clients they own, obligations assigned to or answered by them, leads and stranded clients they own, their overdue tasks, quality reviews about or by them). Ranges: today, this week (from Sunday), last 7 days, this month, custom — computed in the workspace timezone. Each card shows the actual figure, the standard, a Meets / Below / No data pill and the unresolved and late counts; every card opens the records behind it.

| Card | Definition | Standard |
| --- | --- | --- |
| Inbound answer rate | Inbound calls whose start falls in the covered windows of `targets.call_answer_coverages` (and in captured time): human-answered (an agent recorded) ÷ all. Missed, abandoned (`abandoned`/`dropped`), callbacks done/pending and **missing evidence** (completed with no agent recorded) are counted separately; outbound callbacks never count as answered; calls outside coverage are listed as excluded. | `targets.inbound_answer_rate_pct` |
| Message response | Obligations whose oldest message arrived in covered time: on time (answered, or "no reply needed", before the deadline) ÷ all that are resolved or past their deadline; open, late-unanswered and answered-late lists; median minutes from the **oldest** message to the answer. | `targets.message_response_minutes` |
| Speed to lead | New clients whose arrival (creation, or the intake's contact time when earlier) is in covered, captured time: first human contact (answered call, a person's WhatsApp reply, or the completed first task with a real conversation outcome) − arrival; median, within/over target and the over-target list (including never contacted). | `targets.first_call_minutes` |
| Outside-hours handling | Outside-hours obligations (backlog) and outside-hours missed-call callbacks against their deadlines after opening. | deadlines from Phase 2 |
| Active customers without a next action | `sales_stranded` now (the invariant), with the past-grace count. A `quality_review` task never counts as a client's next action. | 0 |
| Overdue tasks | Open tasks past their due time now, by assignee, age and escalation state (new / assignee notified / escalated, and whether an escalation was recorded). | 0 |
| Connection health | `app_channel_health` plus open `system_alerts` (managers). | every enabled connection updating |
| Quality reviews | Reviews done ÷ sampled subjects for weeks starting in the range; open corrections. | every sampled subject reviewed |
| Customer messages held | `app_customer_outbox` rows created in the range (managers): what would have been sent. | — |

**"Not measured" is never success.** `app_capture_log` records when `settings.capture.enabled` was switched (trigger on `app_workspaces`; seeded with the current state). The report intersects the range with the captured periods: with no captured time every contact-based card shows **No data — capture off** (never 0% or 100%), and a partially captured range shows a banner with the share covered.

### Quality reviews

- Tables: `app_quality_weeks` (one row per employee and week: the idempotency ledger with requested and found counts), `app_quality_assignments` (one per sampled call or conversation, with its task and review) and `app_quality_reviews(employee_user_id, reviewer_user_id, subject_kind call|conversation, subject_id, reviewed_at, scores, corrections, ai_flags, status open|acknowledged)`. Scores: `identified_self_company`, `answered_question`, `accurate_information`, `clear_next_step`, `accurate_record`, each `pass | fail | na`; every point must be scored and a failed point needs corrections. `ai_flags` is optional assistant input; the reviewer's scores are the result.
- RLS: managers and holders of `followups.assign` read all; reviewers what they reviewed; employees their own. Changes only through `app_quality_review_save` and `app_quality_review_acknowledge` (the employee); nobody reviews their own work.
- **Weekly generation** (`quality_tick` in `app_ops_tick`): on `settings.quality.weekday` (default Thursday), once the day's first covered window has opened, for every active member holding one of `settings.quality.roles` (default customer service and agent): sample `calls_per_week` answered calls (inbound or outbound) they took and `conversations_per_week` WhatsApp obligations they answered (or that were assigned to them and answered from the official line) since Sunday, deterministic pseudo-random. Each subject becomes a `quality_review` follow-up for the employee's supervisor (`ws_supervisor`; the engine names the reviewer through `alk.sales_assign_to`), linked to the subject's client and due at the end of that day's coverage, plus one in-app notification per employee-week to the reviewer. Idempotent per employee and week; at most 50 employees per tick; without a supervisor (or when the employee is their own supervisor) the week is recorded as `no_supervisor` and nothing is created.
- **Review form**: from the quality_review task (follow-up page → "Open the review form", every subject of that task) and from the board (Quality card → Review). Saving the last subject of a task completes it with `review_completed`. The employee gets an in-app notification and sees open corrections at the top of **My Work** ("I have read this" acknowledges).
- Settings: Settings → Team → Workspaces → Sales → Coverage → **Quality reviews and daily digest** (on/off, calls and conversations per person per week 0–20, review day, roles, daily digest). Validated by `ops_settings_normalize`; a save that omits `quality`, `digest` or `escalation.mode` keeps the stored values.

### Daily digest

`lz_digest_tick` (in `app_ops_tick`): once per day, after the first covered window of the day opens, an in-app notification to the supervisor (`ws_supervisor(ws, NULL)`) with yesterday's answer rate, replies on time, median speed to lead, clients without a next action, overdue tasks and quality reviews done/required — "No data — capture off" where nothing was measured. Deduplicated per day (`level_zero_daily_digest:<workspace>:<date>`); a day without coverage sends nothing. Switch: `settings.digest.daily_enabled`. It is a report, not an escalation, so it is created in both escalation modes.

### Go-live safety (Phase 7 baseline week)

- **`settings.escalation.mode`: `log_only` (default) | `live`.** Escalations — backup warnings, late replies (real-time and digest), overdue notices to the assignee and the supervisor — are always written to `app_escalation_log` (kind, person, text, `dedupe_key`, mode, notified). In `log_only` no `notifications` row is created; in `live` the notification is created too. A key already logged in `log_only` never notifies later, so switching to live produces no burst of old alerts. Connection-health alerts, quality and digest notifications are not escalations and stay on. **Behaviour change:** once this migration is applied, Phase 2/3 escalations stop notifying until the owner selects *Live* (Coverage → Response targets and escalation, or the readiness panel).
- `app_sales_policy.config`: `overdue_notify_enabled` (true; off = overdue tasks are only counted) and `overdue_max_per_tick` (100 new notices per run). `backstop_enabled` (true) and `backstop_max_per_tick` (25) are unchanged.
- `app_level_zero_readiness()` (Sales managers): capture on/since, escalation mode, whether pg_cron is installed (`to_regclass('cron.job')`) and a job named `app-ops-tick` exists, historical clients the backstop would give tasks to (and minutes to clear at the per-tick cap), overdue tasks that would notify / escalate, active shifts and those without a primary person, upcoming closures, held outbox rows by kind, escalations logged so far, quality and digest settings. `app_level_zero_switches_save({escalation_mode, backstop_enabled, overdue_notify_enabled})` needs `workspace.settings.manage` and is audited (`level_zero_switches_save`). Board → **Go-live readiness and switches**.

### Gap fixes from phases 3 and 4

1. **Completion buttons from the live catalog.** `useLiveSalesProcess()` (`src/lib/levelZero/liveCatalog.ts`) loads `app_sales_catalog` once per session; the follow-up page, the outcome panel (buttons, revealed fields, validation) and the WhatsApp completion modal use it, falling back to the seed when the catalog is unavailable or a type is missing from it.
2. **Agents' own reservation requests.** `inventory_own_draft` widens the entry checks of `inventory_action` (`draft_reservation` — new drafts as themselves, or their own drafts — `mark_reservation_sent`, `attach_reservation_file`, `set_payment_method`), `reservation_document` (generation from the tool) and `inventory_attach_document` (the PDF copy) for a Sales member who **owns the client**. Confirm, cancel, refunds, blocks, offers and every other action still need `reservations.manage` / `reservations.confirm`. The reservation tool lets the client's owner submit when opened from a follow-up; `app_reservation_document_read` returns the generated document when the caller cannot read the whole inventory snapshot. Only the guard lines are replaced, in place (as `20261008150000` did).
3. **record_save for non-owner Sales managers.** `app_private.record_save` is re-created from its latest body (`20261005161532` + the administrator check of `20261005163030`); the administrator check also accepts the checked inventory action (`app.inventory_action = on`, set only inside `inventory_action` after its own permission check) for `offer_prices`, `reservations` and `followups`. Direct calls and every other model are unchanged.
4. **Switch to cash.** Trigger `zz_alk_switch_to_cash`: a completed financing outcome with `financing_next_step = switch_to_cash` sets the client's latest draft/confirmed reservation to `payment_method = cash` (`payment_method_previous`, `payment_method_rule`, `payment_method_followup_id`) and records a `set_payment_method` inventory event; the catalog variant creates the ownership-transfer checkpoint as before.
5. **Indexes and per-tick caps.** On `records`: `(model_id, coalesce(followup_status,'open'))`, `(model_id, coalesce(appointment_status,'scheduled'))`, `(model_id, sales_id(client_id))`, `(data->>'sales_event_key')`; plus `app_contacts(workspace_id, channel, arrived_at)`, `app_response_obligations(workspace_id, first_arrival_at)`, `app_customer_outbox(workspace_id, created_at)`, `app_sales_interactions(client_id)`. Caps: backstop 25 per tick (existing), overdue notices `overdue_max_per_tick`, quality generation 50 employees per tick, digest once a day. The index builds take a brief write lock on `records` while the migration is applied.

### Intentional behaviour changes

1. Escalation notifications are **log-only** by default (see above).
2. The invariant (backstop, board, readiness) ignores `quality_review` tasks; so does the Overview's "Clients without next action" card.
3. Overdue notices are capped per tick and can be switched off.
4. Agents can request reservations for their own clients; non-owner Sales managers can draft through the reservation tool.
5. "Switch to cash" changes the reservation's payment method.
6. Completion buttons follow the live catalog.

### Not activated

`app_ops_tick` remains unscheduled, so quality samples, the daily digest, escalation logging and the backstop only run when it does. Capture stays off. No customer message is sent. Activation order: apply the five Level Zero migrations, staff the shifts, check **Go-live readiness**, enable capture, schedule the tick, run the baseline week in `log_only`, then switch escalations to *Live*.

### Known limits

- Non-managers see only their own work; missed calls belong to nobody until a callback is assigned, so an agent's answer rate counts only calls they answered or of clients they own.
- Speed to lead uses the client's creation (or intake) time; leads entered manually long after the first contact understate it.
- WhatsApp replies from ManyChat carry no app user, so conversation samples rely on the obligation's assignee.
- An agent who may not upload files gets the reservation request and document but not the PDF copy; a manager saves the copy (Retry saving PDF). Storage/file permissions for agents were not changed.
- `quality_review` tasks belong to clients (the Phase 3 type); a terminal outcome on the client cancels them like any other open task, and the assignment stays required.
- `app_capture_log` starts when this migration is applied; earlier capture switches are unknown (capture has never been enabled in production).
- The answer-rate denominator relies on the provider's call statuses; a completed call with no agent is "missing evidence", not answered.

### Tests

`node scripts/test-level-zero-report-database.mjs` (PGlite; real migrations including the inventory and reservation ones and the real foundation `record_save` body; 17 checks): settings validation and defaults; answer rate in covered windows (outside-coverage calls excluded, callbacks never answered, missing evidence, abandoned, callbacks done/pending, coverage kinds); capture off → no data, partial → banner; message response from the oldest message (median, late lists, outside hours); speed to lead; the invariant (quality tasks ignored, own scope); overdue by assignee and state; health, alerts and held messages; log_only vs live (no burst after the switch, the overdue switch); quality generation (weekday, before opening, idempotent per employee-week, tasks for the supervisor, form validation, task completion) and RLS (employees see and acknowledge their own only); the daily digest (once per day, after opening, "No data — capture off"); readiness; agents' own-client drafts (not confirm/cancel/block, not other clients or as someone else, document generation and read); non-owner manager drafts with the real `record_save` (direct saves unchanged); switch to cash. The earlier suites also run on top of Phase 5: `node scripts/test-response-database.mjs --monitoring` (18) and `node scripts/test-journey-database.mjs --monitoring` (22), with escalations set to live. Helpers: `src/lib/levelZero/report.test.ts`, `src/lib/levelZero/liveCatalog.test.ts`. Browser: `level-zero-preview.html` (real migrations in the browser with synthetic contacts from yesterday; view as manager, customer service or agent; English/Arabic) and `workspaces-preview.html` (Coverage → escalation mode, Quality reviews and daily digest).

## Sales process canvases

Settings → Team → Workspaces → Sales → **Task types & workflows** opens on n8n-style canvases, **one per process**, plus an overview map; the previous table editors stay available as **List view** (advanced fields: conditions of exceptions, held messages, the full Sales timings). Marketing's workflow screens are unchanged.

### The processes (`src/lib/salesProcess/processes.ts`)

| # | Process | Trigger | Members | Exits |
| --- | --- | --- | --- | --- |
| 1 | Lead to appointment | New lead (WhatsApp / call / ad): the intake creates the booking call | `appointment_booking_call`, `evening_intro_call`, `whatsapp_follow_up`; sequences `unknown_interest`, `interested_silent`; milestone `customer_reply` | Appointment booked → 2 |
| 2 | Appointment & visit | `appointment_booked` (with the reminders) | `appointment_confirmation_call`, `appointment_reminder`, `same_day_appointment_confirmation`, `no_show_recovery_call`; `appointment_no_show`, `appointment_cancelled` | Visit recorded → 3; cancelled (rebook) → 1 |
| 3 | After the visit | `visit_recorded` (walk-ins too) | `follow_up_call_after_visit` | Requested reservation → 4; WhatsApp follow-up / another visit → 1 |
| 4 | Reservation | `reservation_created` (draft) | `reservation_document_follow_up`, `cancelled_reservation_follow_up`; `reservation_sent`, `reservation_confirmed`, `reservation_closed` | Confirmed with financing → 5; cash → 6; cancelled — interested later → 1 (a cancelled/expired reservation stays here) |
| 5 | Financing | `financing_started` (every status) | `financing_follow_up`; `financing_completed` | Completed or switch to cash → 6; cancel the purchase → 4 (cancel and refund the reservation) |
| 6 | Ownership transfer & closing | `transfer_started` (also reached from financing completed and a cash confirmation) | `ownership_transfer_follow_up`; `transfer_completed` | Sale completed → Closed won |
| 7 | Incoming message response | A customer message on a connected number | steps from the operating settings; `promised_answer` | — |
| 8 | Missed call | A missed inbound call | `missed_call_callback` | No answer → WhatsApp follow-up (1) |
| 9 | Safety net | `app_ops_tick` every minute (**not scheduled yet**) | backstop, overdue notices, escalation mode | Backstop tasks → 1 / 2 |
| 10 | Quality review | The review weekday | sample, `quality_review`, form, acknowledgement | — |

Every catalog task type, milestone and sequence belongs to exactly one process (`processes.test.ts` fails when the catalog gains one without a process; in the app such an item is listed as a problem and stays editable in the list view). A sequence added in the app follows the process of the task that starts it.

### What a canvas shows (`src/lib/salesProcess/graph.ts`)

- **Trigger** (indigo), **task** boxes with the channel icon, who does it (the task type's roles) and one row per outcome, each with its own output handle — main outcomes first, the secondary ones under "More outcomes (n)", engine-only outcomes in italics.
- **Lines** in plain words: timing (`+2 days at 10:00`, `next shift`, `next opening`, `on chosen date`, `→ on shift` for live-response types, `→ on-shift Customer service` for a role assignee), `up to N×` on capped outcomes plus a dashed `after N×` line, dotted exceptions labelled with their condition (`if recorded by Customer service (not the owner)`, `if reason = Family discussion`), dashed "waits" lines, faded switched-off reminders. Hovering (or the side panel) gives the full sentence: "If Interested → WhatsApp follow-up +2 days at 10:00, assigned to the owner."
- **Record events**, **sequences** (days, task/held mode, "a reply stops it", their end status), **endings** (Closed won green, Lost/Unqualified grey-red, Unresponsive amber) and **"Go to …" boxes** wherever a result continues in another process (click to open it).
- Service processes show their steps with the live settings on the boxes (e.g. "Reply within 5 min", "Warn the backup 2 min before", "Supervisor: Manager").
- Each outcome row says the next step in words ("Interested → WhatsApp Follow-up · +2 days at 10:00"). An outcome that creates the **same task again** (no answer → try again, contact later, checkpoint loops) draws no line back into its box: the row shows a pill "↻ again next shift · up to 2×, then → …" and only the "then" part keeps its dashed line. Outcomes of one task that lead to the same box with the same timing (or to the same ending) share **one line** labelled with all their names ("Not interested · Invalid number · Duplicate"); every row keeps its own handle.
- Pills of outcome lines appear on hover/selection (the row already says it); the other pills are always shown at zoom ≥ 0.6 and are placed so they never overlap each other or a box (moved up/down, else shown on hover). Hovering a box or an outcome row highlights its lines and dims the rest. Text on boxes is at least 13px at 100%.
- Layout: deterministic left to right (trigger and record events, then breadth-first, endings and "go to" boxes last), mirrored for Arabic; nothing overlaps. A canvas opens **readable** — never below 0.7 (desktop) / 0.55 (phones): the whole process when it fits, else at 0.85 / 0.6 with the trigger and first steps at the top of the side the process starts from; **Fit all** shows everything. The overview map is compact (journey 1–3 / 4–6 in two rows, the service processes below, each box listing its exits) and opens whole at about 0.78 at 1024 px. Boxes a person drags keep their place per process and language in `localStorage` (`alk.salesProcessCanvas.v1.*`, ignored when storage is unavailable) until **Re-arrange**.

### Editing (needs `workspace.settings.manage`; everyone else sees it read-only)

- Click a box, an outcome row or a line → side panel (a bottom sheet on phones): **Then** (a task of this process or of another process, start a sequence, book the appointment — only for outcomes that record one, continue the running sequence, or wait for the appointment / the customer's reply / other work), delay value and unit (minutes, hours, days, at a time, next shift, next opening) and time of day, "ask the employee for the date", assignee (owner / whoever recorded it / an on-shift role), priority, "try up to N times, then …", and each exception's target and timing. Closing outcomes and stage/status effects are read-only.
- **Drag from an outcome's handle onto a box** re-routes that outcome, keeping its delay (task, "go to" box of a task, sequence, appointment); a refused drop explains why (closing outcome, ending, running sequence, switched-off type…).
- Record events: the timing of the tasks they create; the appointment reminders (on/off, day and time, task or held message, template and messages). Sequences: steps (day, time, mode, template, Arabic/English message), end status, end after N days. Reservation/financing: checkpoint days and per-status client status/days.
- Service settings are edited on their boxes and saved through the store that owns them: `app_coverage_save('ops_settings_save')` for response targets, escalation, outside hours and quality; `app_sales_timing_save` for the backstop, overdue notices and the missed-call live-response switch. No new store.
- Top bar: "Unsaved changes", **Save** (asks for a note: the catalog through `app_sales_catalog_save` — a new version —, then the timings, then the operating settings), **Discard**, **Versions** (list and restore through `app_sales_catalog_versions` / `app_sales_catalog_restore`), **Search**, **Legend**, **Re-arrange**, and the problems list.
- Live validation: `catalogValidate.ts` is the browser twin of `sales_catalog_validate` (same messages, Arabic and English); problems mark boxes, rows and lines in red. A failed save lists the database's own messages. Edits never mutate the loaded catalog and a no-op edit returns the same object, so a save without real changes sends byte-identical JSON (the Save button is enabled only when something changed).

### Tests

`src/lib/salesProcess/processes.test.ts` (registry coverage, exits), `graph.test.ts` (every process derives in both languages; one primary line (possibly shared), a "↻ again" row or an explicit "no next step" per outcome; no line back into its own box; bundled lines; declared exits ⇔ "go to" boxes; plain-word labels; deterministic, non-overlapping layout; immutable edits and byte-identical no-ops; drag validation; service settings), `catalogValidate.test.ts`. Browser: `workspaces-preview.html` → Sales → Task types & workflows (real migrations in the browser, including `20261010200000`; `window.previewAs(n)` to view as another person, `window.previewSql(sql)` for synthetic setup).

## Operating rules: working schedules, service rules, call taps (2026-10-10)

Migration `20261010200100_sales_schedules_service_rules.sql` (not applied; ships with `20261010200000` in one release, after the five Level Zero migrations). Everything is edited in Settings → Team → Workspaces → Sales; nothing is hard-coded. Nothing is sent, scheduled or activated.

### Working schedules (who is on duty)

Schedules replace "shifts with member lists" as the source of who is on duty.

| What | Stored in | Edited in | Permission |
| --- | --- | --- | --- |
| A role's coverage (`customer_service` / `sales` / `none`) and level (primary / backup) | `app_role_coverage` | Roles → the role → **Default working schedule** | `workspace.capacity.manage` |
| A role's default week (several day/hour ranges, up to 24:00) | `app_role_schedules` | same panel | `workspace.capacity.manage` |
| A person's overrides: **own days and hours** (replace their roles' week on the days the override is valid), **works another role on these days** (e.g. a salesperson covers Customer service on Thursday 08–16), **time off**; recurring, or dated with valid from/to; optional level | `app_member_schedules` | Members → the calendar button → **schedule and number** | `workspace.capacity.manage` |
| Holidays/closures, absences with a cover | unchanged | Coverage | `workspace.capacity.manage` |

Rules: only explicit roles of active members of active accounts count (never the workspace's default role). A dated own-hours override wins over a recurring one on its days. Time off is cut out of the person's windows. Closures cut every window of their coverage (or all). An absent person is replaced by their cover. Seeded: Customer service Sun–Thu 08:00–16:00, Agent every day 16:00–22:00, Manager no coverage (backup level). The migration copies the active seeded shifts into the role schedules (customer-service shifts → Customer service, sales shifts → Agent) and every shift member into a "works <role> on these days" override with their level; production shifts had no members. `app_shifts` / `app_shift_members` stay as read-only history (Coverage → "Earlier shifts"); `shift_save` / `shift_delete` refuse with directions.

Functions (same signatures as Phase 0/3): `ws_duty(ws, from, to)` (new: every duty window, per role and per person, with its source `role` / `role_default` / `personal` / `role_on_day`); `ws_windows` = the coverage roles' own hours plus people's personal and other-role windows (so `ws_covered`, `ws_next_open`, `ws_period_after`, `ws_add_covered` follow); `ws_on_shift` = people on duty at a time (primaries first, then by membership age; absences → cover); `sales_windows` (a person's planned-work time) = their own duty windows, else their roles' coverage, else `config.default_coverage`. Coverage → **The week: who is on duty when** shows the next seven days per coverage kind: the roles' hours, each person on duty with their times (own hours / other role / backup / covering), holidays and absences.

### Service rules

`app_service_rules` (one row per rule; at most one enabled rule per kind), saved through `app_coverage_save('service_rule_save', rule)` with `workspace.settings.manage`: validated by `sr_normalize`, audited in `app_access_audit`, and every save writes a snapshot to `app_service_rule_versions`. Coverage → **Service rules** edits them (name, on/off, day/hour ranges, minutes, %, responsible, clock start and the ManyChat signal, outside-hours handling, official call numbers, the held apology) and shows the owner's examples computed from the rule.

| Rule (seed) | Hours | Target | Responsible | Clock starts | Done when | Outside the hours |
| --- | --- | --- | --- | --- | --- | --- |
| Reply on the official WhatsApp (`message_reply`) | every day 08:00–21:00 | 5 min, 95% | Customer service (the rule's hours decide, not the role's schedule) | the customer asks for a salesperson | a person replies (bot/flow never) | measured: due 15 min after the next opening (22:00 → 08:15) |
| First call to a new lead (`new_lead_first_call`) | Sun–Thu 08:00–22:00, Fri–Sat 16:00–22:00 | 5 min, 95% | whoever is on duty | the lead arrives | the Call-button tap (else the result time, flagged) | next working day: scheduled not before 12:00, due 13:00 — or 5 min after that day's opening if later (Sun 02:00 → 12:00/13:00; Thu 23:00 → Fri 16:05; Fri 10:00 → Fri 16:05; Sun 07:30 → 12:00/13:00) |
| Call back a missed call (`missed_call_callback`) | as above | 5 min, 95% | whoever is on duty | the call is missed | the Call-button tap (else an outbound call, else the result time) | the same window; plus a WhatsApp apology held for every missed call |
| Inbound calls answered (`inbound_call_answer`) | Sun–Thu 08:00–16:00 | ≥ 95% answered by a person | Customer service | the call comes in | a person answers | not measured (listed as excluded) |

Inside the hours a deadline counts minutes of the rule's hours (it pauses at closing). Closures for every coverage, or for the coverage of the responsible role, close the rule's hours too. Personal numbers are never in scope; calls can be limited to listed official numbers (empty = every company line).

What reads the rules: `response_due` (message deadlines), `callback_due`, `response_route` and `response_eligible` (who answers; the escalation tick keeps a holder of the responsible role instead of reassigning at a schedule change — only that condition of `response_tick` is replaced in place), `capture_call` (callback timing, apology), and a new `BEFORE INSERT` trigger `ab_alk_service_task_timing` on `records` that times every new lead's first call (`initial:<client>` booking call) and every missed-call callback (`scheduled_datetime` = when it may be done, `service_due_at` = the deadline, `service_inside_hours`, `service_rule`). A time a person chose (`due_explicit`) is never re-timed. **Fallback:** with a rule switched off (or missing) the Phase 0 targets apply exactly as before; they stay editable under Coverage → "Earlier targets".

### Routing

Each rule's **responsible** is `on_duty` or `role:<key>`. Messages: a holder of the responsible role (the client's owner when they hold it, else one on duty, else any holder; absent → cover); the backup is another holder, else someone on duty; nobody holds the role → the Phase 2 on-duty routing. Calls (rules 2 and 3): `on_duty` keeps the live-response allocation (whoever is on duty and holds a role of the task type, `app_task_type_roles`, editable in Task types & workflows; customer service never becomes the owner); a role makes trigger `zzz_alk_service_task_assign` hand the allocated task to a holder of that role (on duty first; the owner is unchanged; `routing_reason = service_rule_role:<key>`).

### Call-button tap

`public.app_followup_call_tap(task)` (assignee, Sales managers and holders of `followups.assign`): the first tap is `call_started_at` (+ `call_started_by`, kept), every tap is appended to `call_taps` (server time; a repeat within 2 s by the same person is the same tap; at most 50); closed tasks are left unchanged. The Call button on the follow-up page and on My Work task cards (`PhoneCallButton` with `taskId`) logs the tap first and opens `tel:` when the request returns or after 700 ms, whichever is first (`src/lib/levelZero/callTap.ts`). Rule 2 measures the first tap against `service_due_at`; without a tap the result time is used and the board flags it "result time".

### ManyChat: the customer asks for a salesperson

**Finding.** The mirror stores, per contact, the profile snapshot (`app_manychat_contacts.profile`: tags and custom fields, not time-stamped) and, as `app_manychat_items` with `item_kind = 'system'`, ManyChat's non-message events with their source type (`payload.sourceEventType`, e.g. `tag_added`, and `payload.model`, e.g. `{tag_id}`), time-stamped and live. Messages carry `msgin_*` / `msgout_*` types; a person's live-chat reply is `msgout_lc_*` (`bot = false`, a sender), flows and broadcasts are automated. The thread's live-chat status and assigned agent exist only in the collector's private `conversations.jsonl` (`last_lc_event`, channel states) and are **not published** to the database. So the reliable, time-stamped signal available today is a **tag added by the ManyChat flow** (or another system event), not the live-chat switch.

**Implementation.** The rule's `clock_signal`: `kind` `tag` (the tag's name or ID; event type `tag_added`) or `event` (any `sourceEventType`, optionally a `field` of the event model with a `value`), plus `human_session_hours` (24). The mirror trigger now also reads system items (`capture_manychat_signal`): a matching event marks the rule's `signal_seen_at` and opens the obligation of the messages waiting since the last person's reply, with the clock at the request (`clock_basis = salesperson_requested`); a request captured before the message is kept (`app_response_signals`) and starts the clock of the next message. While a person is already talking with the customer (a person's reply within `human_session_hours`), a new message starts the clock at once (`human_conversation`). Messages in a bot conversation without a request wait (`app_contacts.detail.awaiting_signal`), counted on the board. **Until the signal is configured and has been seen once**, the first message starts the clock (`first_message_fallback`), shown on the board and in readiness. Bot and flow messages never satisfy an obligation. Changing the signal resets "seen".

**What must be configured in ManyChat (owner):** in the flow where the customer chooses to talk to a salesperson (the "talk to sales" button / live-chat handover step), add an action **Add tag** with a dedicated tag, e.g. `طلب موظف مبيعات` / `Sales request`, and keep it on the contact. Then in Settings → Workspaces → Sales → Coverage → Service rules → Reply on the official WhatsApp → Signal = "A tag the flow adds", Tag = that name (or its numeric ID). The collector already archives and publishes `tag_added` events; nothing else changes. (If ManyChat later exposes a live-chat-opened event in the mirror, choose "Another ManyChat event" with its type.)

### Missed-call apology (held)

Every missed call on an official line inserts one `app_customer_outbox` row of kind `missed_call_apology` (`status = held_capability_off`, `template` = the rule's template key, payload with the Arabic/English text and the call), deduplicated per call. There is no sender and no "sent" status. **Activation path** (each a reviewed capability change, owner approval first): (1) a sender for `app_customer_outbox` kinds `missed_call_apology` (with the sequence/reminder kinds) built on the reviewed ManyChat sender, sending only rows still relevant, adding a `sent` status in a forward migration; (2) an approved WhatsApp template per `template` key (outside the 24-hour window a template is required); (3) isolation allowlist and schedule; (4) only then is the held row sent.

### Personal / work numbers

`app_member_profiles.work_whatsapp` per Sales member (Members → schedule and number; `workspace.members.manage`), validated as a KSA mobile and stored as `9665XXXXXXXX`. Stored only: calls on such a number are not captured and no rule or standard applies.

### The board and readiness

`app_level_zero_report` now also returns `service_rules` (`lz_service_rules`; the Phase 5 report is kept as `lz_report_core`): per rule the total, on time, late, pending, % on time vs its target (Meets / Below), the inside/outside-hours split, misses per person, how the time was measured (clock basis; tap / outbound call / result time) and the items behind it; "No data — capture off" is preserved (unmeasured time gives no percentage). The board shows one card per enabled rule; an enabled rule replaces the Phase 5 card for the same work (inbound answer rate, message response, speed to lead). Readiness lists the coverage roles with their holders (`shifts`, `shifts_without_primary` = roles with hours and no primary holder), `on_duty_now`, and each rule (on/off, responsible staffed, signal configured/seen).

### Intentional behaviour changes

1. Who is on duty comes from role schedules and personal overrides; every holder of a coverage role is on duty in its hours unless an override says otherwise (shifts no longer list people).
2. `shift_save` / `shift_delete` are refused; the Coverage tab no longer edits shifts.
3. Official-WhatsApp messages are owned by Customer service in 08–21 every day (Phase 2: whoever was on shift), with deadlines from the rule's hours; outside, 15 minutes after opening (was 5).
4. The WhatsApp clock starts at the salesperson request once the signal is configured and seen; until then the first message (flagged).
5. A new lead or a missed-call callback outside the rule's hours is scheduled on the next working day not before 12:00 and due 13:00 (or opening + 5) — no night or morning calls; before, a night lead's first call was due at arrival.
6. A held apology row is written for every missed call (never sent).
7. Calls on members' personal numbers are not captured.
8. A cancelled/expired reservation keeps the stage with «حجز ملغي» / «حجز منتهي» and creates `cancelled_reservation_follow_up` the next day; no after-visit call; the reservation closing also cancels the open financing checkpoint.
9. The calls dashboard's "working hours configured" flag reads the role schedules.

### Not activated

Capture stays off, `app_ops_tick` unscheduled, no sender. `20261010200000` and `20261010200100` were applied after the five Level Zero migrations (live); the duty roster below builds on them. After applying: check Roles (the default weeks), Members (overrides), Coverage (the week), Service rules (configure the ManyChat tag), then readiness.

### Tests

`node scripts/test-service-rules-database.mjs` (PGlite, real migrations, synthetic data; 14 checks): seeds; schedules driving `ws_on_shift` (role defaults, own hours, a salesperson covering Customer service on Thursday, dated override, time off, backups, holidays, absences, settings permissions); every rule's due-time maths (the four night-lead examples, the missed-call window, WhatsApp 22:00 → 08:15, covered minutes, holidays); rule edits changing due times with no code change, validation, versions, audit and permission; new-lead timing through the intake (never before 12:00); missed calls (timing, one held apology per call, no sent state, switch off) and personal numbers (validation, permission, not captured); the WhatsApp clock (fallback, configured-not-seen, tag by name or ID, waiting messages, bot replies never satisfy, person's reply, human conversation, request before the message, outside hours, no reassignment of an eligible holder); the call tap (permission, idempotent first tap, server time, closed tasks) and rule-2 measurement from the tap with the result-time fallback; inbound answers counted only in Customer-service hours; callbacks from the tap; reservation cancel/expire (stage kept, statuses, next-day follow-up, financing kept, no after-visit call) and every outcome; the catalog edit (idempotent, keeps live edits, validated, versioned); routing by a role; readiness. Updated suites: journey (± `--monitoring`), report, response `--next-action` / `--monitoring` and sales `--level-zero` load this migration (schedules replace shift setups; the report, response and legacy sales suites switch the rules off to keep asserting the Phase 0 targets). Unit tests: `src/lib/levelZero/schedules.test.ts`, `serviceRules.test.ts` (the same examples computed client-side), `callTap.test.ts`. Browser: `workspaces-preview.html` (role schedule, person override and number, the week, the rule editor, the Reservation canvas), `sales-preview.html` (Call taps logged on My Work and the follow-up page), `level-zero-preview.html` (rule cards).

## Duty roster: who holds which duty when (2026-10-10)

Migration `20261010200200_sales_duty_roster.sql` (not applied; on top of the live `20261010200100`). Sales and customer service are one team on one roster. Everything is edited in Settings → Team → Workspaces → Sales; nothing is sent, scheduled or enabled.

### Duties

A fixed list (`app_private.duty_keys()`, labels in `src/lib/levelZero/duties.ts`):

| Key | English | Arabic |
| --- | --- | --- |
| `whatsapp_replies` | Official WhatsApp replies | ردود واتساب الرسمي |
| `inbound_calls` | Inbound calls (9200) | المكالمات الواردة (9200) |
| `new_lead_calls` | New-lead calls | الاتصال بالعملاء الجدد |
| `missed_call_callbacks` | Missed-call callbacks | معاودة الاتصال بالمكالمات الفائتة |
| `own_followups` | Own clients' planned follow-ups | متابعات عملائه المخططة |

The first four are the customer-facing duties (`inbound_duties()`).

### Duties on the schedule (replaces "coverage kind + responsible role" as the source of responsibility)

| What | Stored in | Edited in |
| --- | --- | --- |
| A role's default blocks: days + hours + **duties** | `app_role_schedules.duties` | Roles → the role → **Default schedule and duties** (duty chips per block) |
| A person's overrides | `app_member_schedules` (`mode`, `duties`) | Members → **Schedule, projects and number** |

Override kinds: **takes extra duties** (`mode add`, duties required), **drops duties** (`mode remove`, duties required), **works another role on these days** (`mode work` + `role_id`; duties empty = that role's duties, or a chosen subset), **own days and hours** (`mode work`, no role; replaces the roles' week as before; duties empty = their roles' duties), **time off** (`mode off`). Each is weekly or dated (from/to). Closures cut blocks (every coverage, or the coverage the block's role counts as — the role's coverage stays only for holidays/reports and the Phase 0 fallback). Absences: the cover holds the absent person's duties.

Seeds (forward, in place): existing role blocks get the duties their coverage meant (Customer service → the four customer-facing duties; Sales/Agent → all five); a role without blocks gets the owner's defaults — **Customer service Sun–Thu 08:00–16:00 → WhatsApp, inbound calls, new leads, missed calls; Agent every day 16:00–22:00 → all four + own follow-ups**. So salespeople hold no customer-facing duty before 16:00, and on Fri–Sat 16–22 the whole sales team holds all four. Daytime visits/follow-ups for agents are modelled as **own-follow-ups-only blocks** (none seeded); per-person exceptions go in Members.

**No backups.** `level` (primary/backup) stays on the tables for compatibility but the roster ignores it and the screens no longer show it. The pre-deadline warning goes to the duty holder (the assignee; an unassigned obligation: everyone holding the duty now), kind `level_zero_due_soon` (an escalation kind: always logged, notified only in *Live* mode); at the deadline late → supervisor exactly as before (log-only by default).

Functions (`app_private`): `ws_roster(ws, from, to, user?)` — every duty a person holds, merged per person and duty, with its sources (`role_default`, `personal`, `role_on_day`, `added`); `duty_holders(ws, duty, at)` — holders now (absences → cover, active accounts); `duty_load`, `duty_route`, `duty_route_at`, `duty_next_start`; `duty_now(ws, at)` and `duty_gaps(ws, from, to)` for the screens. `ws_duty` / `ws_windows` / `ws_on_shift` keep their meaning for the Phase 0–3 fallbacks, counting only blocks that carry a customer-facing duty. `sales_windows` (planned work) = the person's **own-follow-ups** hours; a person with no own-follow-up hours in the next two weeks (Customer service, someone off) keeps the previous behaviour.

### Routing within a duty

Each service rule points to a duty (`responsible = 'duty:<key>'`; legacy `on_duty` / `role:<key>` still validate and route as before but the screens only offer duties). Responsibility = the people holding that duty at that moment:

1. **the client's owner**, when they hold the duty now;
2. else **the holder with the least open work** — open WhatsApp obligations assigned to them + open tasks of the same kind (new-lead first calls for `new_lead_calls`, missed-call callbacks for `missed_call_callbacks`); ties by membership age, then user id (deterministic);
3. nobody holds it now (outside its hours) → the holder at the next time someone does.

Applies to WhatsApp obligations (`response_route`), new-lead first calls and missed-call callbacks (trigger `zzz_alk_service_task_assign` → `duty_assign_task`; the client's owner never changes; `routing_reason` `duty_owner:<duty>` / `duty_least_busy:<duty>`, `service_duty`, `service_duty_holder` on the task). **Handover:** the escalation tick reassigns an open obligation whose assignee no longer holds the duty while someone else does (as before, now by duty); the new `duty_tick` hands over an open call task whose time has come and whose deadline has not passed. **Attribution:** a WhatsApp miss is recorded on `app_response_obligations.late_user_id` (the assignee when the deadline passed; a later handover does not move it); a call-task miss stays with its assignee (tasks are not handed over after their deadline). The board's misses per person use these.

### The four standards

Live rows edited in place (labels, hours, 95 %, 5 minutes, duty; the ManyChat signal, apology, official numbers and on/off switches kept) with a version row "Duty roster standards …":

| Rule | Duty | Hours | Target | Outside the hours (unchanged) |
| --- | --- | --- | --- | --- |
| Inbound calls answered by a person (9200) | `inbound_calls` | Sun–Thu 08:00–22:00, Fri–Sat 16:00–22:00 | 95 % answered by a person | not measured (excluded) |
| Missed calls called back within 5 minutes | `missed_call_callbacks` | same | 5 min, 95 % (from the Call-button tap) | next working day 12:00–13:00, or 5 min after opening if later |
| Official WhatsApp: a person replies within 5 minutes | `whatsapp_replies` | same | 5 min, 95 % | due 15 min after the next opening |
| New leads (ads and broadcast replies) called within 5 minutes | `new_lead_calls` | same | 5 min, 95 % (from the Call-button tap) | next working day 12:00–13:00, or 5 min after opening if later |

Examples: WhatsApp Sunday 21:30 → due 21:35 (now inside the hours); Friday 10:00 → due 16:15. New lead / missed call Friday 10:00 → 16:00, due 16:05; Thursday 23:00 → Friday 16:00, due 16:05; Sunday 02:00 → 12:00, due 13:00. "A person is needed" on WhatsApp is still the configurable "asks for a salesperson" ManyChat signal with its first-message fallback.

### Rule 4: ad leads and broadcast replies only

`app_service_rules.lead_markers` (validated by `sr_normalize`, edited under the rule in Coverage → Service rules):

| Marker | Default | Meaning |
| --- | --- | --- |
| `ad_sources` | `campaign`, `lead_form`, `whatsapp_ad` | intake sources that are ads (`client.creation_source`: Meta lead forms, campaign leads, click-to-WhatsApp ads through the gateway intake) |
| `ad_fields` | true | the client carries ad data (`ad_id`, `form_id` or `campaign_id`, as the intake stores them) |
| `ad` | none | ManyChat markers for ad leads |
| `broadcast` | none — **must be configured** | ManyChat markers for broadcast replies |
| `window_hours` | 24 | how close a time-stamped marker must be to the message |

A ManyChat marker is a **tag** (`{kind: tag, value: name or ID}`, matched on `tag_added` events and on the contact's profile tags), a **custom field** on the contact's profile (`{kind: field, field: caption, value: '' = any}`), or another **event** (`{kind: event, event_type, field?, value?}`, matched on the mirror's system items).

How it works: when a new lead's first call is created its kind is decided (`lead_kind`: source → ad data → a captured marker within the window → the profile's tags/fields) and stored as `service_lead_kind` (`ad`, `broadcast`, `other`). A marker event captured later (tag added after the message) re-classifies the open first call (`app_lead_marks`, `lead_mark_event`); a marker captured before the message waits up to `window_hours` (`lead_mark_message`). A **broadcast reply from an existing client** gets a first call too (`lead_call_task`: their open booking call is re-timed from the reply, else a new one), routed **owner first**. `other` leads keep their first call, timing and routing but are **not counted** in this standard: the board shows "Other new leads not measured: N" and lists them. Leads created before this migration have no kind and count as not measured. Measuring still starts at the Call-button tap.

**What must be set in ManyChat (owner):**
- **Broadcast replies:** in each broadcast (or the keyword/reply flow it triggers), add an action **Add tag** with one dedicated tag, e.g. `رد على البث` / `Broadcast reply`, when the customer replies; or set a custom field (e.g. `Broadcast` = `replied`). Then in Coverage → Service rules → New leads → Broadcast replies add a marker: *ManyChat tag* = that tag (name or ID), or *Custom field* = that field and value. Remove the tag after the conversation if the same contact may later message for another reason (the profile snapshot is not time-stamped; the time-stamped `tag_added` event is used when it is captured).
- **WhatsApp ad leads:** in the click-to-WhatsApp ad's growth tool / default reply flow, add **Add tag** `إعلان` / `Ad lead` and add it as an *Ad leads* tag marker (ManyChat's own ad referral data is not mirrored into the app; Meta lead forms and gateway CTWA leads are recognised by their intake source without any ManyChat setting).
- The "asks for a salesperson" tag (rule 3) is configured as before.

### Calls answered in the Maqsam app; tasks and notifications from this app

- Staff answer 9200 calls in the **Maqsam mobile app**. The Coverage tab's **Right now** panel names who should be logged in to Maqsam now (the `inbound_calls` holders). **Maqsam's own queue must mirror the roster by hand — there is no automatic Maqsam queue sync.**
- **Imported calls.** Main's importer (`20261010145241`) mirrors Maqsam calls into `call_logs` without side effects (its transaction skips `zz_alk_capture_call`). The ops tick's new duty step (`capture_imported_calls`, inside `app_ops_tick`) captures those calls afterwards — only while capture is on, from the capture start, at most two days back and 100 per run. A **missed** call becomes a callback task for the routed `missed_call_callbacks` holder (owner first) plus the held apology as before; an **answered** call records who answered from the call's Maqsam agents (their Maqsam login in `app_maqsam_voice_agents`, else the account e-mail; the agent's name as the responder label), so rule 1 can count it as answered by a person.
- **In-app notifications** (`notifications` rows, kinds `level_zero_duty_whatsapp` and `level_zero_duty_call`; assignments, not escalations, so they are written in both escalation modes; deduplicated per item and person): a WhatsApp conversation needing a person → its routed holder (and the new holder after a handover); a missed call → its callback's holder; a new **ad / broadcast** lead → its first call's holder. No web push: the only reviewed push path for these users is the incoming-call alert below; no new channel is enabled.
- **Incoming-call alerts** (main's recipient-scoped alerts, `20261010170529`): new column `app_maqsam_incoming_settings.recipient_scope` = `inbound_calls_duty` (default) | `fixed`. With `inbound_calls_duty` a ringing call is delivered, in addition to the configured recipient, to the registered devices of everyone holding `inbound_calls` at that moment (`app_maqsam_incoming_recipients`, fixed when the call starts; they can read their call through RLS). `fixed` = only the configured recipient (before). The `enabled` switch, the recipient requirement, the freshness checks, the leases and the Edge function are unchanged; nothing is enabled. Only the recipient lines of `app_maqsam_incoming_stage` are replaced in place.

### Screens

- **Roles** → Default schedule and duties: blocks with duty chips; "For holidays and reports" keeps the role's coverage kind; no level.
- **Members** → Schedule, projects and number: the roles' blocks with their duties; overrides (extra duties, drop duties, another role with its duties, own hours with chosen duties, time off).
- **Coverage**: **Right now** (each duty, who holds it until when, who is next, red when nobody holds it inside its standard's hours; who must be logged in to Maqsam; the alert scope) with this week's real **gaps**, and the **Duty roster: the week** (people × seven days, blocks labelled by duty; stacked on phones). The escalation panel says "Warn the person on duty before the deadline".
- **Service rules**: each rule shows its duty, hours, target, outside-hours rule; rule 4 shows and edits its ad/broadcast markers; the responsible field is a duty.
- **My Work**: "On duty now: WhatsApp · Inbound calls · New leads · Missed calls · and your follow-ups until 22:00", or "Not on duty — own follow-ups only" with the next duty (`public.app_my_duty(p_at)`, own data, any Sales member).
- **Level Zero board**: each rule card shows on-time % vs 95 %, its duty and the misses per duty holder; rule 4 also shows ads / broadcast replies and the not-measured count (drill-down lists them). The process canvases say "Warn the person on duty".

### Intentional behaviour changes

1. Responsibility comes from duties on the schedule; the service rules point to duties (seeded rules moved from `role:customer_service` / `on_duty`).
2. The standards' hours are Sun–Thu 08–22, Fri–Sat 16–22 for all four (WhatsApp was every day 08–21; inbound calls Sun–Thu 08–16): e.g. a WhatsApp at 21:30 Sunday is due 21:35 (was 08:15 the next day); a WhatsApp at Friday 10:00 is due 16:15 (was 10:05).
3. Inside a duty: owner first, else least busy (was: owner, else the first holder by membership age; calls: the live-response allocation).
4. No backups: the warning before the deadline goes to the holder (kind `level_zero_due_soon`, was `level_zero_backup_warning` to the backup); new duty obligations have no backup.
5. WhatsApp misses are attributed to the holder at the deadline (`late_user_id`).
6. Rule 4 measures only ad leads and broadcast replies; broadcast replies of existing clients get a first call (their open booking call is re-timed).
7. Open call tasks are handed to the current holder when theirs goes off duty before the deadline.
8. Imported Maqsam calls are captured by the tick (capture on only).
9. Planned follow-ups are placed in own-follow-up hours (same as before with the defaults).
10. Incoming-call alerts also go to the `inbound_calls` holders (when routing is enabled).
11. Holder notifications for new duty work (always written, not log-only).

### Not activated

Capture stays off, `app_ops_tick` unscheduled (so no handover, warning or imported-call capture runs on its own), escalations log-only, incoming-call routing off, no sender. Release: apply `20261010200200` alone (`scripts/level-zero/release.mjs` lists only it). After applying: check Roles (blocks and duties), Members (overrides), Coverage (Right now, the week, gaps), Service rules (configure the broadcast and ad markers and the "asks for a salesperson" tag, enter the 9200 number as an official number if other company lines exist), then readiness.

### Known limits / gaps

- The in-app ringing overlay of the incoming-call alerts (`src/components/MaqsamIncomingAlerts.tsx`, `src/lib/maqsamIncoming/client.ts`, reserved by the Maqsam session) still shows only for the configured recipient (it compares the settings' recipient with the user and filters calls by `recipient_id`); duty holders get the Web Push notification on their registered devices and can read their call through RLS. Changing the client to rely on RLS (drop the `recipient_id` filters, ring when a recipients row exists) is a small follow-up for that session.
- `duty_gaps` ignores absences (an absence without a cover shows on its day in the roster, and "Right now" flags it as a gap while it lasts).
- Readiness still lists coverage roles; for duty rules "responsible staffed" is always true (see Right now and the gaps instead).
- Call tasks are not handed over after their deadline; a missed WhatsApp keeps reassigning to the current holder (the miss stays with the earlier holder).
- ManyChat profile tags are a snapshot without time: a broadcast tag left on a contact would mark a later new lead from the same contact; the time-stamped `tag_added` event is preferred when captured.
- Imported calls carry no pickup time; the responder is matched from the Maqsam agents' e-mail.

### Tests

`node scripts/test-duty-roster-database.mjs` (PGlite, real migrations incl. the Maqsam incoming alerts and voice mapping; synthetic data, explicit times; 14 checks): seeds (role blocks with duties, the four standards, versions); who holds which duty (Customer service mornings, no agent inbound duty before 16:00 on any day, all four 16–22 incl. Fri–Sat, Fri–Sat mornings nobody); overrides (add, remove, another role's duties, dated, own hours with chosen duties, time off, validation, permissions, settings payload); the shared hours (Sunday 21:30 → 21:35, Friday 10:00 → 16:15, the window rule); routing (owner first, least busy, membership-age tie-break, next opening); a missed call → callback + notification for the morning holder; rule 4 (lead form, ManyChat ad tag, plain lead not measured, broadcast tag after the message, broadcast field, board counts); handover and attribution (holder warned, no backup warning, miss attributed at the deadline, reassigned at 16:00); the evening (broadcast replies of existing clients owner first, tag before/after the message, missed call to the owner, call-task handover); imported Maqsam calls captured by the tick; the board; My Work's line, planned-work windows, right now and gaps; incoming-call recipients = `inbound_calls` holders now (pinned around the real clock, `fixed` scope, RLS, replay). The service-rules, report, journey (± `--monitoring`), response (`--next-action`, `--monitoring`) and sales `--level-zero` suites load this migration too. Unit: `src/lib/levelZero/duties.test.ts`, `schedules.test.ts`. Browser: `workspaces-preview.html` (role duty chips, person overrides, Right now, the week, rule 4 markers; EN/AR, 375 px), `sales-preview.html` (My Work line; `?duty=off`), `level-zero-preview.html` (rule cards with duty, misses and not measured).

## Sales settings in the workspace (2026-10-11)

The legacy **Sales → Sales Settings** page is gone (migration `20261011090000`). Its team list rewrote workspace roles and per-person capacity through the `app_sales_agent_sync` trigger, and removing someone there removed them from the workspace. Everything it still owned moved into **Settings → Team → Workspaces → Sales**:

| What | Stored in | Edited in |
| --- | --- | --- |
| Takes new work (`available`) — off: no new work is routed to them, not even for their own clients | `app_sales_agents.available` | Members → Schedule, projects and number → *new leads and projects* |
| Project teams — the client's project team gets new work after the owner | `app_sales_agents.project_ids` | same panel |
| Project interest signals (lead form / campaign / ad → project) | `app_sales_project_mappings` | General → *Project interest and routing* |
| A client with no known project: anyone available / unassigned for the manager | `app_sales_policy.config.unknown_project` | same panel |
| Cancelled tasks count towards the day's capacity | `app_sales_policy.config.cancelled_tasks_count` | same panel |
| Maqsam agent mapping and sync (when Maqsam is enabled) | Maqsam settings | General |

Daily limits and roles were already workspace settings (Capacity, Roles); `app_sales_agents.role` and `daily_limit` are retired and no longer read. RPCs: `public.app_sales_routing_workspace(p_workspace)` (anyone who can configure the workspace) and `public.app_sales_routing_save(p_workspace, p_action, p_payload)` with `member_routing_save` (`workspace.members.manage`) and `interest_save` (`workspace.settings.manage`); both write `app_access_audit` with the previous values and never touch membership, roles or capacity. The trigger is dropped and `app_sales_settings_save` raises `feature_not_supported`.

**Sales → Settings** stays for Sales managers who are not system administrators (Settings → Team is admin-only): it now shows the Sales workspace's own settings — the same screen, Sales only — and appears for whoever may configure the Sales workspace. Checks: `scripts/test-sales-routing-settings-database.mjs`.

## WhatsApp button taps (2026-10-11)

Most inbound messages on the official line are taps on the automated flows' buttons, lists and broadcast templates. Migration `20261011160000` stops them from opening reply obligations. On the last 7 days of real messages (248 inbound): 165 taps and 30 answers to the bot's questions open nothing, 26 first typed messages wait for the bot, 27 typed after our answer open the 5-minute clock.

- **A tap** is a message that answers one of our messages (`model.reply`) with exactly one of that message's button or list labels; for a broadcast template (whose buttons are not mirrored) a reply of at most 25 characters (WhatsApp's quick-reply limit) without a question mark (`app_private.mc_is_button_tap`). A tap never opens an obligation by itself: it joins one already open, and it waits for a sales request like any message in a bot conversation (`detail.button_tap`, `detail.awaiting_signal`), so a tap ManyChat tags as a sales request still starts the clock.
- **An answer to the bot's own question** (a ManyChat user-input block — stored as an outbound message of `model.type` `question`: registration name, mobile number, …) is the bot's turn too (`mc_answers_bot_question`, `detail.bot_question_answer`).
- **A typed message** (text, voice, photo, file) in a bot conversation waits for the bot the first time; when the customer writes again after our side has answered them within the rule's session hours, the clock starts at that message (basis `first_message`, event `typed_after_bot`).
- A mapped sales request, a conversation with a person (`human_conversation`) and the first-message fallback (signal not configured or not seen yet) work as before, except that taps never open in any mode.

Checks: `scripts/test-button-taps-database.mjs` (8); the ManyChat signals (16), service rules (14), duty roster (14) and response (18) suites pass with the migration loaded.

## Calls credited by duty; recordings in the calls dashboard (2026-10-11)

Maqsam names no agent for calls answered on a forwarded mobile (segments say "external"): none of the answered inbound Maqsam calls had an agent. Migration `20261011210000` credits an answered inbound call (`maqsam_state` serviced / `call_logs.status` completed) that Maqsam did not attribute to the person holding the **inbound_calls** duty at that moment (`app_private.call_duty_holder`) — only when exactly one person held it, and only while capture is on (no roster existed before go-live). The phone_calls record gets `agent_name` (+ `agent_credit` = `duty:inbound_calls`), the call log `agent_user_id` / `agent_name`; a credit survives later imports. The calls dashboard shows these agents with «حسب المناوبة» (Maqsam named nobody, an agent is set).

The call drilldown plays the recording in place (`CallRecordingPlayer`): the audio file stored on the call record, signed under the viewer's own access like opening it from the call's files: system administrators and, since `20261011235000`, Sales managers (`sales_manager()`: the Manager role's workspace.settings.manage) — read-only policies on the call-recordings files rows and storage objects (`scripts/test-call-recordings-access-database.mjs`).

Checks: `scripts/test-call-duty-credit-database.mjs` (3).

## ManyChat capture queue (2026-10-12)

Since go-live every new ManyChat message ran the whole Level Zero capture inside the collector's page write (find/create the client by scanning every client's phone, the obligation, routing, notifications): 0.6–17 s per message against the collector's 10-second page budget. After the 2026-10-11 evening burst every page timed out and was retried whole, so the mirror stopped at 19:01 Riyadh and the WhatsApp numbers showed "no reply" for chats answered in ManyChat. Migration `20261012100000`:

- `app_records_model_phone_canon` on `records (model_id, ksa_phone_canon(data->>'phone_number'))` — the phone lookup in `sales_intake` / `lz_client_by_phone` no longer scans every client.
- The ManyChat item trigger only inserts into `app_capture_queue`; the inline signals trigger (`zz_alk_manychat_signals`) is dropped. `CALL app_private.capture_drain()` (pg_cron `app-capture-drain`, every 15 seconds, one run at a time, 45-second budget) processes items in ManyChat order — `capture_manychat_process` (the old capture trigger body) then `mc_item_process` (the old signals trigger body, whose reply credit needs the capture first) — committing after each item, so the sales transaction lock is held per item. Deadlines still count from `occurred_at`.
- Failed items: 5 attempts with `level_zero_capture_failed`; a queue older than 5 minutes raises `level_zero_capture_lag`.

Maqsam calls (`20261012110000`): the automatic import stages up to 100 calls per database call within 8 seconds, and each call log ran the capture inline (~1.1 s; the phone_calls record itself ~8 ms), so every page since 2026-10-11 18:55 timed out. The call-log trigger now only queues `app_capture_queue.call_log_id` (still deciding the client-link-only import mode at save time; a status change queues it again) and `capture_drain_one()` runs `capture_call` on the stored row — calls first in save order, then ManyChat items in ManyChat order.

Checks: `scripts/test-capture-queue-database.mjs` (6); the duty-roster (14), ManyChat signals (16) and button-tap (8) suites pass with every call and item processed through the queue.

## Flows sent from ManyChat Live Chat are replies (2026-10-12)

The team often answers by sending a ready-made flow from Live Chat (134 times to 100 customers in a week). ManyChat records a `flow_send_from_lc` system event (the person is named on the `seq_resume` just before it, `model.assigned_by`) and the flow's messages look like bot messages, so obligations and sales requests stayed open after the customer had been answered. Migration `20261012170000`: `app_private.capture_flow_from_live_chat` records each such event as a reply exactly like a typed one (an outbound `app_contacts` row with outcome `reply`, `detail.kind` = `flow_from_live_chat`, then `response_satisfy`), credited to the named person — the app user when their ManyChat agent is linked by email, otherwise their ManyChat name. It runs in the capture queue for system events; flows sent since capture went on were recorded by the migration. Checks: `scripts/test-capture-queue-database.mjs` (8).

## ManyChat messages no longer open WhatsApp follow-ups (2026-10-12)

Every WhatsApp message from an existing client — typed or a button tap — went through `sales_intake('manychat:…', 'whatsapp')`, which opened or reopened a `whatsapp_follow_up` task marked «العميل رد — دورك». Nothing closed it when we replied; only recording a result by hand did, so it duplicated the reply tracking above (145 open, all since go-live, 110 already answered). Migration `20261012190000`: `sales_intake` no longer creates the task for an event from ManyChat (`manychat:` / `manychat_catch_up:`); a WhatsApp follow-up made on purpose (after a call, from the app) is still marked replied, and other sources (the sales lines) are unchanged. The ManyChat-made tasks still open were cancelled with `cancel_reason` = `reply_tracking`. Checks: `scripts/test-manychat-no-wa-followups-database.mjs` (5).

## Sales request tasks close on their answer (2026-10-12)

A «طلب موظف مبيعات» task stayed open after its request was answered (11 of 12 open ones had been) because only recording a result closed it. Migration `20261012200000`: when a request is answered by a ManyChat reply (typed or a flow from Live Chat) or an answered call, the trigger `zz_alk_sales_request_answered` completes its task (`call_result` `callback_reached`, at the reply time, `closed_by_reply`, credited to the replier when known); an unanswered call or a call tap still leaves it to the person, and a task shared by several requests closes when all are answered. `response_satisfy` now requires the reply to be at or after the obligation's clock start: a reply the collector delivered after a later sales request had closed that request's obligation (two customers on 2026-10-11). Those obligations were reopened and answered by the first later reply, if any. Checks: `scripts/test-sales-request-close-database.mjs` (5).

## Booking appointments from a task (2026-10-13)

The app numbers a new appointment (`appointments.app_id`) and a new client (`clients.client_code`) with `public.record_assign_auto_id` before saving. That function was closed to app users and only honoured the legacy Wassel model permission, so every appointment booked from a task since go-live was refused before reaching the database (the last appointment was the 2026-10-08 import), while the booking form still said «تم إنشاء الموعد»; the «تم حجز موعد» result was then refused with "Outcome evidence belongs to another client" and the task stayed open. Migration `20261013160000`: a Sales member may number records of the Sales models (the record is still checked by `app_sales_record_save`), and `authenticated` may execute the function (anon may not). `QuickAppointmentModal` and `QuickVisitModal` now treat any save that did not reach the database as not saved. Checked on production in a rolled-back transaction: before, permission denied; after, number → appointment → task result saved.

## A booking completes its task (2026-10-13)

Booking an appointment from a task (the form passes `source_followup_id`) reached the `appointment_booked` milestone, which cancelled the client's open booking work — that task included — with `cancel_reason` `appointment_booked`; the result was never recorded, so lists and reports never counted the booking. Migration `20261013210000`: `app_private.sales_complete_from_appointment` completes the source task with `call_result` `appointment_booked`, the `appointment_id` and the booking time (`completed_by_appointment`), as `sales_complete_from_reservation` does for reservations; `sales_effects` calls it on the appointment insert, before the milestone cancels the other open work. Today's three bookings were completed the same way at their booking time. Checked on production in a rolled-back transaction (backfill: 3 completed, no new tasks; a new booking completes the task, links the appointment, client → «موعد زيارة»).

## Appointments: no WhatsApp reminder, the no-show the next day (2026-10-18)

Owner decision. Migration `20261018120000`:

- **No WhatsApp reminder on the day.** The catalog reminder `appointment.reminders[day_whatsapp]` is switched off (catalog version row; it can be switched back on in Task types & workflows). Open «تذكير بالموعد» tasks were cancelled (`owner_request`). The day-before confirmation call is unchanged.
- **The no-show waits for the next day.** `sales_sweep` marks an appointment `no_show` (`no_show_rule` `next_day`) once its day has ended in the workspace timezone and `no_show_grace_minutes` has passed, so the recovery call is created the next day, only when no visit was recorded by then. `app_private.appointment_at` reads a time saved without an offset (`2026-10-15T19:00`, as the booking form saves it) as workspace time for this rule. `sales_stranded` (the safety net, switched off) still uses the grace alone.
- **A later visit clears the no-show.** Trigger `zz_alk_visit_clears_no_show` (after the engine): a visit that completed no appointment completes the client's latest no-show appointment from the 30 days before it (same project first; `completed_by_visit_id`, `no_show_cleared_at`) and cancels its recovery call (`visit_recorded`), also for a client in a closed stage. The engine's `visit_recorded` milestone already cancelled the client's open recovery calls.
- **Old appointments closed.** The 65 appointments from before go-live (2025-07-20 → 2026-02-14, created before `task_scope.automatic_since`) still «مجدول / مؤكد / معاد جدولته» became «منتهي» (`completed`) with `closed_reason` `legacy_unresolved` and `status_before_close`. `completed` is the quiet status: no milestone, client status or task (a cancellation would start a booking call). Checked on production in a rolled-back transaction: 65 closed, follow-ups unchanged.

Checks: `node scripts/test-appointment-noshow-database.mjs` (9).

## A WhatsApp message from us handles a due WhatsApp follow-up (2026-10-18)

Owner decision. A «متابعة واتساب» task stayed open until the rep recorded a result, even after they had messaged the client. Migration `20261018140000`, trigger `zz_alk_whatsapp_followup_sent` on `app_contacts`:

- **What counts:** a person's WhatsApp message to the client (`channel` whatsapp, `direction` outbound, `outcome` reply): typed in ManyChat Live Chat, a flow sent from Live Chat, or a sales line on the gateway (including a project send). Bot messages, flows and broadcasts (`automated`) do not.
- **Which tasks:** the client's open WhatsApp follow-ups made before the message and due on or before its day (workspace timezone), including ones the client replied to.
- **What happens:** the task is marked sent exactly as a send from the app: `whatsapp_state` message_sent_waiting_response, `in_progress`, `sent_at`, `first_whatsapp_sent_at`, `sent_by_contact_id`, and a reply deadline `whatsapp_wait_hours` (24) later. The engine takes the next step: a client reply marks it «العميل رد»; no reply by the deadline completes it as `no_response` (`sales_sweep`), which creates the configured next step (the sequence's next message, the second attempt, or the booking call). Until then it shows «بانتظار رد العميل» in the WhatsApp tab.
- **Backfill:** open follow-ups that already had such a message were marked from the latest one, unless the client wrote after it. On production that was 1 task: the recorded messages to the other open tasks were sent before their due day (the project files sent during the call).
- Only captured messages count: a reply typed on a phone the gateway does not record is not seen.

Checks: `node scripts/test-whatsapp-followup-sent-database.mjs` (8).

## What counts as a WhatsApp reply; a reached call replaces check-ins (2026-10-18)

Owner decision. Migration `20261018210000`:

- **Only a message after the task.** `sales_intake` marks a WhatsApp follow-up «العميل ردّ» only with a client message sent at or after the task was made. The ManyChat copy can arrive late: on 2026-10-13 a 20:01 tap was captured at 20:26 and marked the check-in made at 20:24 (after a «مهتم» call) as replied and due at once.
- **Taps are not replies.** `capture_manychat` passes `bot_tap` (`mc_is_button_tap` or `mc_answers_bot_question`); for those, `sales_intake` marks no follow-up, ends no sequence and supersedes nothing (reply tracking already ignored them).
- **A reached call replaces older check-ins.** Trigger `zz_alk_reached_call_checkins` (before `zz_alk_sales_effects`): when a call-channel task is completed with a result other than `no_answer`, `invalid_number` or `caller_unreached`, the client's open WhatsApp follow-ups are cancelled (`call_reached`, `replaced_by_call_task`) and their WhatsApp sequence ends. The engine then creates the result's own next step fresh (for «مهتم», a new 2-day check-in).
- **Data.** The 2 follow-ups marked replied by an older message went back to normal check-ins at their planned time (`reply_marking_corrected`); then the rule above was applied to open check-ins a later reached call had answered (2 on production, one of them a corrected one).

Checks: `node scripts/test-whatsapp-reply-rules-database.mjs` (8).

## A client's owner stays put (2026-10-20)

Owner decision. Migration `20261020110000`: the inherited `recalc_client_derived_data`, merged into every client save, set `client_owner` to the rep of the client's latest task. Overflow (owner at capacity), absence cover and reassignments therefore moved clients silently (51 changes between 15 and 20 Oct). The owner is now filled from tasks only while the client has none. Allocation and the new-client save still set it then, and transfers are a sales manager's.

- A walk-in client created from a visit stays with the rep who recorded it. Its after-visit call can still go to someone else when that rep is at capacity.
- Restored on production (`owner_restored` on each client): 8 clients back to Yousef Saleh (the 19 Oct exception), and 9 to their earliest owner in the change history. Clients whose earliest owner is an imported names-only rep (not on the sales team) kept their current owner.

## «التالي» names who will get the task (2026-10-21)

Owner report. Migration `20261021120000`: the next-step line on a task («التالي: … مسندة إلى …», `sales_next_action_preview`) named the client's owner for every "owner" next action. Allocation gives the owner the task only while they are an available sales agent with room that day, so the line was wrong whenever someone else got it. Examples are a client owned by an imported names-only rep (Yousef Al-Mujadaa: the call went to Yousef Saleh, `overflow`), and Ahmed's clients' agent-only calls, which go to Yousef Saleh.

- Allocation's choice of person now lives in `sales_allocate_pick` (reads only). `sales_allocate` calls it and is otherwise unchanged. The preview asks it, then moves the time into that person's covered period unless the time is fixed, as allocation does. Nobody picked → «يُوزَّع تلقائياً».
- Owners are unchanged (the rule above).
- Checked on production in rolled-back transactions: the previewed person and time equal the task created when the outcome is saved (client of Yousef Al-Mujadaa → Yousef Saleh, same time; Ahmed's client → Yousef Saleh, 10:00 moved to 16:00).

Checks: `node scripts/test-next-action-database.mjs` (17, the new case included).

## The minute clock (`app_ops_tick`)

The database timer `app-ops-tick` calls it every minute. Its steps: `sales_sweep`, `responses`, `health`, `sequences`, `next_action`, `overdue`, `quality`, `digest`, `duty`, `collections`, `reservations`. Each runs in its own safety block; all but `health` wait while Sales is switched off.

- **Never write the whole function again from an older text.** That is how `duty`, `collections` and `reservations` stopped on 11 November 2026 without an alert; 20261215200000 put them back. Add a step by patching the current text. `scripts/test-sales-clock-database.mjs` names every step and fails when one is missing.
- The first step takes the sales lock and keeps it for the whole round, so the last three steps never wait for a person: a busy unit, task or client is skipped and taken the next minute.
- Collection reminders whose day passed before `app_private.sales_clock_from()` make no task.
