# The manager board

Owner decision, 2026-11-02: one board for the sales manager. It joins Alkhoyool's Level Zero measures and Wassel's Command Center, and replaces Sales Overview. Sales → «لوحة المدير» (`/sales-workspace/overview`). Code: `src/pages/Sales/board/`, `src/lib/salesBoard/`. Migrations `20261102250000` to `20261102250300`.

## The screen

| Zone | Key | What it shows |
| --- | --- | --- |
| What needs you now | `board.attention.view` | Open rulings, escalated alarms, tasks past the supervisor's line (`overdue_escalate_minutes`), connection faults. Live, whatever the period. |
| How sales is going | `board.performance.view` | The pipeline, outcomes against targets, Level Zero's service measures, one row per salesperson. Period picker and a person filter. |
| Deals | `sw_deals` | The existing deals board, as a view of this screen (`?view=deals`). `/sales-workspace/deals` still opens it. |
| Alarms | `board.alarms.view` | Open, resolved in the period, exceptions and disputes (`?view=alarms`). |

The section opens for anyone who holds one zone. Actions have their own keys: `board.alarms.answer` (scoped), `board.alarms.rule`, `board.settings.manage`. The Roles screen lists them all.

Seeded: every zone with **all** to roles that held `workspace.reports.view`, and with **own** to roles that work follow-ups. Ruling and settings go to roles with `workspace.settings.manage`. The owner changes this per role.

**Long lists.** Each group under "What needs you now" and in the alarms shows its first 10 items, most urgent first, then the oldest, then by id, and «عرض المزيد» adds 20 (`BoardGroup`, on the shared `ShortList`). Headings and counters count every item, shown or not. How far a group is open stays in the address (`?more=overdue-30`), so an action, a refresh or coming back does not close it.

**Scope.** `app_private.board_people(key, person)` turns a key into the people a read may show: nobody extra for all, the team for team, the caller for own. Asking for a person outside that is refused (WS403). An alarm nobody owns, and a connection fault, belong to an all view. The tables have no grants; every read and write goes through a function.

## "No data"

- A rate with nothing behind it is `NULL`, shown as «لا توجد بيانات», never 0 or 100.
- Under 10 cases a rate reads "3 of 3", not 100%.
- While capture is off the first zone says calls and messages are not covered, and Level Zero's cards read "No data — capture off".
- "Nothing needs you" shows only when the checks ran in the last 20 minutes. Otherwise the screen says they did not.

## The pipeline

`app_private.board_events` is the one list of what happened: one row per new lead, qualified client, call to a lead, appointment, visit, reservation, sale and task due, with its client, person and time. The pipeline, the outcomes, the salesperson table and every list behind a figure read it, so a figure and its list cannot disagree. Test numbers are left out.

| Stage | A client counts when, in the period |
| --- | --- |
| New leads | The client was created (imports excluded) |
| Qualified | The client first moved into a stage from «مهتم» up to «مغلق ناجح» |
| Visited | A visit was recorded |
| Reserved | A reservation was confirmed (requests sit beside it) |
| Sold | The sale was recorded (`sold_at`) |

Conversion shows for periods of 28 days or more. Tasks count as on time when done by the end of their due day. Attendance is attended ÷ (attended + no-show), with those still awaiting a result shown beside it.

**Every number opens its rows** (migration `20261103300400`, Nuzul audit R01): a stage opens its unique clients (`board_stage_rows`, which `board_pipeline` also adds up), its "reached the next stage" and "where they are now" figures open theirs, a rate opens its denominator with each row's result, each part of a figure opens its own list, every salesperson's cell opens that person's rows, and the previous period opens the previous period's rows. The list states its period and scope, and says so if it ever disagrees with its figure. Details: [lead-to-keys.md](lead-to-keys.md).

## Alarms

The rule that opens an alarm checks it again at every sweep. When the problem is gone the alarm closes itself and records what fixed it. There is no "resolved" button.

| Rule | Opens when (default) | Urgency |
| --- | --- | --- |
| `customer_waiting` | A reply obligation is past its deadline | now |
| `missed_call` | A missed-call callback is past its deadline, with no call tap | now |
| `new_lead_waiting` | A new lead's first call is past its deadline, with no call tap | now |
| `task_overdue` | Any other open task is 24 hours late | today |
| `task_postponed` | A person moved one open task later 3 times (`app_record_history`) | today |
| `visit_result_missing` | 3 hours after an appointment, no visit or no-show | today |
| `no_next_step` | `sales_stranded`, past 60 minutes | today |
| `reservation_hold_ending` | A hold ends within 3 days, or has ended | now |
| `reservation_unconfirmed` | A receipt has waited 2 hours for confirmation | now |
| `financing_decision` | The bank refused, or the valuation is below the price | now |
| `financing_stalled` | No financing step for 7 days | today |
| `transfer_overdue` | A scheduled transfer date has passed | now |
| `handover_overdue` | A planned handover date has passed | now |
| `handover_unplanned` | Sold 3 days ago, no handover date | today |
| `refund_pending` | A refund unpaid for 3 days | today |
| `deal_stalled` | No step on an open deal for 7 days | today |
| `contact_unlinked` | A contact in the last 7 days could not be tied to a client | today |

On a client with an open deal, the task, visit and next-step rules become **now**.

**Left out from the Command Center.** Handover and AI rules: this product has no handover lane. The AI's "to check" alarms and root-cause codes: they need the weekly review and a model. Voice notes on answers.

**States.** Open, snoozed (an exception until a review date), disputed, closed. Exceptions and disputes stay hidden until `answers_enabled` is on. A rule switched off closes its alarms as `rule_off`, because it fixed nothing.

**Escalation.** Once per alarm, after the rule's `escalate_after_minutes` of covered time from when the alarm opened, so a backlog just found still gets its time; or at a client's third alarm in 14 days (settings). The supervisor (`ws_supervisor`) gets one message per sweep in covered time, kind `sales_board_escalation`, through `lz_notify`, so `log_only` only logs.

**Sweep.** pg_cron job `app-sales-board-sweep`, every 5 minutes, `app_private.board_sweep_job()`. A failure raises a `sales_board_sweep_failed` system alert, which shows in the first zone. It does not depend on `app_ops_tick` being scheduled.

## Settings

Sales settings → «لوحة المدير», or «القواعد والأهداف» on the board, with `board.settings.manage`. Saves go through `app_sales_board_settings_save` and are audited.

- **Rules:** on or off, threshold, urgency, escalation time (`app_sales_alarm_rules`).
- **Answers:** exceptions and disputes on or off, repeat-alarm escalation (`app_sales_board_state`).
- **Targets** (`app_sales_targets`): per team, role or person. A person's wins over their role's (the highest of their roles), and a role's over the team's. A percentage then falls back to the team's and to the service rule's own target. A monthly count never falls back: the team's number is not one person's. Without a team row, the team's count is the sum of its people's. Counts are per month, scaled to the period by calendar days.

Seeded: tasks on time 95%, attendance 80%. Count targets start empty, and a measure without a target shows no verdict.

## The daily briefing

Left out. Wassel's AI briefing needs a model call on a schedule, and this product has no such path for it: a new route, a cron, a secret and an egress permission, which is a reviewed capability change. Level Zero's daily digest stays: a template notification whose numbers come from the report.

## Moved and removed

- `AppOverview.tsx` is gone. Its team pulse is replaced by the alarms and the measures; daily allocations, retrying unassigned work and the assistant's settings moved to `BoardTools.tsx`.
- `LevelZeroBoard.tsx` became `board/LevelZeroMeasures.tsx`, without its own period picker. `level-zero-preview.html` went with it; `manager-board-preview.html` replaced it, and is now itself replaced by `design-standard-managerboard-preview.html`.
- The Level Zero report takes a list of people (`lz_report_people`), so team scope works. The old names are wrappers. `app_level_zero_report` now follows `board.performance.view`.

## Checks

- `node scripts/test-sales-board-database.mjs` (PGlite, 11 checks), also run by `npx vitest run` through `scripts/sales-board-database.test.mjs`.
- `node scripts/test-lead-to-keys-database.mjs`: every figure on "How sales is going" equals the rows its list opens, for a manager, a person picked by the manager and an agent.
- `src/lib/salesBoard/labels.test.ts`: wording against the migrations, "Nothing needs you", "No data", links, the period.
- `design-standard-managerboard-preview.html` (DEV, no backend): busy, quiet and empty days, manager or agent, Arabic or English.
