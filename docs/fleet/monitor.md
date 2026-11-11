# Fleet monitor address

The control project is Wassel's fleet monitor, separate from every company's project. It can read each company every 15 minutes through one machine-only address:

```http
GET /api/fleet/monitor
Authorization: Bearer <that company's monitor token>
Cache-Control: no-store
```

The route makes no outbound request. It calls `public.fleet_monitor(text)` with the guarded service client; the function is executable by `service_role` only, not by `PUBLIC`, `anon` or `authenticated`. No person uses the route, so it has no workspace role permission. Its entry in the access check's public list records that reason.

## What it answers

A successful call returns JSON with exactly these top-level fields:

- `ok: true`.
- `version`: the SHA from the company's latest `fleet.releases` row, or `null` when there is none.
- `pendingMigrations: null`: the database cannot know which migration files the running code carries. The control project must compare files separately.
- `blocked`: the number of entries in `app_private.health_report()`'s `blocked` array, or `null` when that report is unavailable.
- `jobs`: scheduled-job technical names, the latest run's start time and whether it succeeded. A job with no run has null run fields. Without pg_cron this is an empty array.
- `whatsapp.byState`: line-state counts, including `UNKNOWN` for a registered line with no reported state. `whatsapp.downSince` contains only outage-start timestamps for lines whose state is not `WORKING`; it contains no line identifier. The timestamp comes from `app_whatsapp_line_state.down_since`, which the line's one writer takes from the status-change time.
- `ai.spentToday`: billed AI use for the current database day. `ai.spentMonth` is billed AI use for the current database month, and `ai.monthCeiling` is that month's ceiling. `ai.trippedBreakers` counts automatic breaker pauses (failures, rejected key or quota), not an administrator's manual pause. The whole `ai` value is `null` when AI billing is absent.
- `wallet`: the result of `app_private.wallet_monitor_summary()` when that later function exists, expected to contain `{ balance, daysLeft }`; otherwise `null`.
- `disk.bytes`: `pg_database_size(current_database())`. `disk.usedPct` is `null` because the database has no filesystem capacity figure.
- `roles: null` and `backup: null`: reserved on this company response. Release and backup state comes from the control project's own records, not this response.

The migration is `supabase/migrations/20261112600000_fleet_monitor.sql`. Every optional table and the wallet function is read through dynamic SQL after a catalog guard, so a missing optional component does not prevent function creation. `public.fleet_monitor` and the summary are stable, read-only functions with empty search paths.

A missing or wrong token, a missing Vault schema or secret, or a malformed stored hash answers `401 { "error": "unauthorized" }`. Other database failures answer `503 { "error": "unavailable" }` with no database detail. Non-GET methods answer 405. Successful answers carry `Cache-Control: no-store`.

## The token

Each company has a different random monitor token. The fleet makes it; the company's Supabase Vault stores only its lowercase hexadecimal SHA-256 hash under the name `fleet_monitor_token_sha256`. Until that secret exists, every call answers 401.

`public.fleet_monitor` hashes the bearer with the chain's pgcrypto `extensions.digest(..., 'sha256')`, then compares all 32 hash bytes by aggregating their differences rather than using early-exit text equality. The plaintext token is not stored by this migration or logged by the endpoint.

The fleet provisioning helper `scripts/fleet/lib/monitor.mjs` installs the token in control and its hash in the company through injected writers. Dry-run is the default.

## What it never answers

It never returns a person's or company's name, an email address, a phone number, a line or session identifier, message text, error text, provider detail, AI call detail, or any business row. Scheduled-job technical names, state labels, counts, money totals, capacity bytes and timestamps are the only identifying or operational values in the contract. Authentication failures do not reveal whether the Vault, secret or token was the part that failed.

## Control monitor job

`control/supabase/functions/fleet-monitor` holds only the control project's own URL and service-role key. **It does not hold the master `SUPABASE_ACCESS_TOKEN` and makes no Supabase project-status call.** Instead, without credentials, it reads each company's public `/api/version` (using `versionOrigin`, falling back to `origin`) and `/` sign-in page. Only a company whose two endpoints are both unreachable or answer 5xx is `company_down`. A non-5xx HTTP response means the app answered. `all_down` applies that same test to every active company.

A missing monitor token, 401, 503, invalid response or timeout raises `monitor_unreachable`, not `company_down`. Public app health and monitor health are recorded separately.

`control_private.monitor_context()` supplies per-company state from control records:

- `releaseStopped` follows the latest `fleet_releases` row: `stopped` raises; `released`, `closed` and other stages resolve.
- `backupLastOk` is false for a failed latest nightly row, or a latest nightly older than 26 hours while `control_settings.backups_enabled` is `on`.
- `backupLastAt` is that row's finish time, or start time when unfinished.

`control_private.alert_raise` returns `{ id, sendDue }` and never changes `last_sent_at`. A send is due for a new open alert, an alert never sent, or one last sent more than four hours ago. `control_private.alert_mark_sent(id)` runs only after every requested delivery channel succeeded. A failure or a held alert therefore remains due and is retried on the next 15-minute pass.

## Schedules and weekly summary

The optional `monitor_schedule=on` setting installs both jobs through `control_private.monitor_schedule_apply()`:

- `fleet-monitor`: every 15 minutes;
- `fleet-monitor-weekly`: Sunday at 05:00 UTC.

Their `cron.job.command` values call only `control_private.monitor_dispatch('monitor'|'weekly')`. The dispatch function reads `control_origin` and `monitor_cron_secret` from Vault at run time and posts through pg_net. Neither secret is stored in the cron command.

The weekly mode collects open weekly alerts, this month's cost per company, inventory whose `registry_slug` is null, and active companies whose latest restore test is older than 35 days. `control_private.weekly_context()` supplies those rows. The function sends one bilingual summary through the normal email delivery path when `alert_email_enabled=on`; email off means no send. WhatsApp is not used for the digest.

## Alert levels

- **Urgent, at any hour:** every active company is publicly down, or a role check reports a possible data leak. Email and WhatsApp may deliver these alerts when their respective switches and injected senders are available.
- **Today, Sunday–Thursday 08:00–18:00 Asia/Riyadh:** monitor unreachable, one company publicly down, a WhatsApp line down for more than 30 minutes, backup failed, release stopped, negative known margin, or wallet empty. Outside that exact window the alert is held and not marked sent; a later scheduled pass delivers it at the next window. Email may deliver this level; WhatsApp is not used.
- **Weekly summary:** blocked items, high disk usage, costs, provider accounts unknown to the registry, and overdue restore tests. Individual weekly alerts are collected rather than sent immediately.

Arabic alert text uses the brand name **وصل** and Western digits. A configured WhatsApp sender is mandatory: if it is absent, delivery logs `WhatsApp sender not available`, returns `whatsApp: false`, and is not marked complete.

## Who watches the monitor

**NOT VERIFIED — no service has been chosen.** Use one free external uptime check for `GET /functions/v1/fleet-monitor/health` on the control project. It should alert when the route is unreachable or does not return 200, so a stopped control function does not silence fleet alerts. The external service, request interval and alert destination still require an owner decision; no uptime provider is configured by this repository.

## Routine checks

`.github/workflows/fleet-ops-schedule.yml` collects the fleet's routine commands in one workflow. It is **built and OFF**: every run, including a manual one, skips until the owner sets the repository variable `FLEET_OPS_SCHEDULE_ENABLED` to `true`. A manual run also requires both the triggering and current actor to equal `FLEET_ALLOWED_ACTOR`. Scheduled slots are hourly at minute 7, daily at 02:15 UTC, weekly on Sunday at 05:00 UTC, and monthly on the first day at 06:00 UTC. Each slot has its own non-cancelling concurrency group.

The workflow passes repository secrets as environment variables, gives the job only `contents: read`, and uploads no artifacts. `scripts/fleet/ops-schedule.mjs` prints environment variable names when one is missing, never values.

| Slot | Routine command |
| --- | --- |
| Hourly | `node scripts/fleet/ai-report.mjs --alert --send` |
| Daily | `node scripts/fleet/billing-report.mjs` |
| Daily | `node scripts/fleet/backup-nightly.mjs --apply`, only when `FLEET_BACKUPS_ENABLED=1` |
| Weekly | `node scripts/fleet/defaults-report.mjs` |
| Monthly | inventory and previous-month cost reports |

Inspect a slot locally with `node scripts/fleet/ops-schedule.mjs --slot daily --dry-run`. Enabling a workflow does not change any company's feature, integration, worker, or database-cron capability.

## Checks

- `npx vitest run control/test/monitor.test.mjs control/test/alerts.test.mjs control/test/control-database.test.mjs` covers public health versus monitor reachability, retries, fixed delivery clocks, weekly text, cron SQL, and the complete control migration chain on PGlite.
- `npm run test:fleet-monitor:db` covers the company monitor function itself with PGlite and synthetic data.
