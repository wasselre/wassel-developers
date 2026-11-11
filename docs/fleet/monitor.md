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
- `roles: null` and `backup: null`: reserved for a later reviewed monitor milestone.

The migration is `supabase/migrations/20261112600000_fleet_monitor.sql`. Every optional table and the wallet function is read through dynamic SQL after a catalog guard, so a missing optional component does not prevent function creation. `public.fleet_monitor` and the summary are stable, read-only functions with empty search paths.

A missing or wrong token, a missing Vault schema or secret, or a malformed stored hash answers `401 { "error": "unauthorized" }`. Other database failures answer `503 { "error": "unavailable" }` with no database detail. Non-GET methods answer 405. Successful answers carry `Cache-Control: no-store`.

## The token

Each company has a different random monitor token. The fleet makes it; the company's Supabase Vault stores only its lowercase hexadecimal SHA-256 hash under the name `fleet_monitor_token_sha256`. Until that secret exists, every call answers 401.

`public.fleet_monitor` hashes the bearer with the chain's pgcrypto `extensions.digest(..., 'sha256')`, then compares all 32 hash bytes by aggregating their differences rather than using early-exit text equality. The plaintext token is not stored by this migration or logged by the endpoint.

The fleet provisioning helper `scripts/fleet/lib/monitor.mjs` will create and install these hashes in a later task. It is deliberately not part of K4, so this change installs no token in any company and makes no provider call.

## What it never answers

It never returns a person's or company's name, an email address, a phone number, a line or session identifier, message text, error text, provider detail, AI call detail, or any business row. Scheduled-job technical names, state labels, counts, money totals, capacity bytes and timestamps are the only identifying or operational values in the contract. Authentication failures do not reveal whether the Vault, secret or token was the part that failed.

## Capability row

`AGENTS.md` lists this address under **Capabilities as configured in code**: `src/lib/isolation/fleetMonitor.ts` `enabled` gates `fleetMonitorPathEnabled`; the database function is service-role-only and makes no outbound request.

## Checks

- `npx vitest run api/_lib/fleetMonitor.test.ts` covers missing and wrong tokens, unrelated database failures, GET-only behavior, no-store and the response's lack of contact or personal-name fields.
- `npm run test:fleet-monitor:db` uses PGlite and synthetic data with the real assistant boot, company-health migration and this migration. It checks SQLSTATE 28000, wrong and right tokens, role denial, daily/monthly AI totals and ceiling, the response shape, and operation without pg_cron, WhatsApp, AI or health tables.

## Who watches the monitor

**NOT VERIFIED — no service has been chosen.** Use one free external uptime check for `GET /functions/v1/fleet-monitor/health` on the control project. It should alert when the route is unreachable or does not return 200, so a stopped control function does not silence fleet alerts. The external service, request interval and alert destination still require an owner decision; no uptime provider is configured by this repository.

## Alert levels

- **Urgent, at any hour:** every active company is down, or a role check reports a possible data leak. Email and WhatsApp may deliver these alerts when their respective switches are on.
- **Today, during working hours Sunday–Thursday in Saudi time (Asia/Riyadh):** one company is down, a WhatsApp line has been down for more than 30 minutes, a backup failed, a release is stopped, or a wallet is empty. Email may deliver these alerts when enabled; WhatsApp is not used for this level. The exact working-hour window remains an operations setting.
- **Weekly summary:** blocked items, high disk usage, costs, and provider accounts unknown to the registry. These alerts are collected for the summary rather than sent immediately.

## Routine checks

`.github/workflows/fleet-ops-schedule.yml` collects the fleet's routine commands in one workflow. It is **built and OFF**: every run, including a manual one, skips until the owner sets the repository variable `FLEET_OPS_SCHEDULE_ENABLED` to `true`. A manual run also requires both the triggering and current actor to equal `FLEET_ALLOWED_ACTOR`. Scheduled slots are hourly at minute 7, daily at 02:15 UTC, weekly on Sunday at 05:00 UTC, and monthly on the first day at 06:00 UTC. Each slot has its own non-cancelling concurrency group.

The workflow passes the repository secrets as environment variables, gives the job only `contents: read`, and uploads no artifacts. `scripts/fleet/ops-schedule.mjs` prints environment variable names when one is missing, never values. It runs commands directly with `execFile`, without a shell, and passes their output through.

| Slot | Routine command |
| --- | --- |
| Hourly | `node scripts/fleet/ai-report.mjs --alert --send` for the AI services stream's alert delivery |
| Daily | `node scripts/fleet/billing-report.mjs`; the wallet stream's command exits 1 when the billing difference is greater than 2% |
| Daily | `node scripts/fleet/backup-nightly.mjs --apply`, only when `FLEET_BACKUPS_ENABLED=1`; its existing control, encryption and S3 settings are also required |
| Weekly | `node scripts/fleet/defaults-report.mjs` for edition-default drift |
| Monthly | `node scripts/fleet/inventory.mjs --out <temporary file>` and `node scripts/fleet/costs.mjs --month <previous UTC month>` |

A script that has not landed yet is reported as `not available yet` and skipped without affecting the exit status. Missing required environment configuration or a failed command is remembered while the remaining jobs run; the final exit is 1 and lists every failed job. The inventory's temporary output is removed afterwards. Each command keeps its own provider-read and dry-run defaults.

Inspect a slot locally without running its commands:

```sh
node scripts/fleet/ops-schedule.mjs --slot daily --dry-run
```

The offline checks are `npx vitest run scripts/fleet/ops-schedule.test.mjs`. Enabling the workflow does not install a missing stream's script or change any company's feature, integration, worker, or database-cron capability.
