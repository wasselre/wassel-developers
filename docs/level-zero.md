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
