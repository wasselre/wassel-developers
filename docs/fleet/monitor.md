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

The fleet provisioning helper `scripts/fleet/lib/monitor.mjs` installs the token in control and its hash in the company through injected writers. Dry-run is the default. The CLI reads the selected registry source: `--registry file|control` overrides `FLEET_REGISTRY`, which otherwise selects `control` or defaults to `file`. A control-registry read does not silently fall back to the file.

```sh
# Plan only: no token, provider write or verification request.
node scripts/fleet/monitor-token.mjs --slug <slug>

# Install directly, then verify the new token.
node scripts/fleet/monitor-token.mjs --slug <slug> --registry control --apply --verify

# Test ring only: store the token locally and emit the company's hash write for a SQL connector.
node scripts/fleet/monitor-token.mjs --slug <test-slug> --emit-hash-sql --token-out <private-file>

# Test ring, once control can hold the token: store it there and emit the same hash write.
node scripts/fleet/monitor-token.mjs --slug <test-slug> --registry control --emit-hash-sql --apply
```

`--apply` requires `FLEET_ALLOW_PROVIDER_WRITES=1`. `--verify` follows a direct installation with GET `<versionOrigin or origin>/api/fleet/monitor`, using the new bearer token and requiring HTTP 200 and a JSON object with `ok: true`. It logs only the response's top-level keys, never the token or response values. A failed verification does not undo an installation that already completed.

For a test-ring company, `--emit-hash-sql` prints the connector JSON shape `{ ref, steps: [one statement] }`. That one statement creates or updates only the lowercase SHA-256 hash in the company's Vault. It refuses an unbound database or one whose `fleet.identity` contains another ref; run `apply-chain.mjs --emit-bind` separately first, after independently checking the connector's project ref. Emission does not execute the statement or verify the monitor.

Until the control project's secret store exists, `--token-out` writes the plaintext token to the named file atomically with mode `0600`; an existing file is replaced and its permissions are tightened. The path must not be under `.fleet`, and the token is never printed. Keep this interim file private for later import into control; the control monitor does not read it directly. Connector emission requires either this explicit file destination or `--apply` for a control write, so it cannot emit an unusable hash whose token was discarded. Non-test companies are refused before any token or SQL is produced.

## What it never answers

It never returns a person's or company's name, an email address, a phone number, a line or session identifier, message text, error text, provider detail, AI call detail, or any business row. Scheduled-job technical names, state labels, counts, money totals, capacity bytes and timestamps are the only identifying or operational values in the contract. Authentication failures do not reveal whether the Vault, secret or token was the part that failed.

## Control monitor job

`control/supabase/functions/fleet-monitor` holds only the control project's own URL and service-role key. **It does not hold the master `SUPABASE_ACCESS_TOKEN` and makes no Supabase project-status call.** Instead, without credentials, it reads each company's public `/api/version` (using `versionOrigin`, falling back to `origin`) and `/` sign-in page. The version endpoint is healthy only for HTTP 200 with a non-empty string `sha` in its JSON body. The sign-in page is healthy only for a 2xx response, or a 3xx redirect whose `Location` stays on its own origin; redirects are not followed automatically. In particular, 402 and 404 are down. Both endpoints must fail their tests for `company_down`, and `all_down` applies that same test to every active company.

A missing monitor token, 401, 503, invalid response or timeout raises `monitor_unreachable`, not `company_down`. Public app health and monitor health are recorded separately.

`control_private.monitor_context()` supplies a top-level `releaseStopped` flag and a `companies` object from control records:

- `releaseStopped` follows the latest `fleet_releases` row: `stopped` raises one fleet-level alert with a null slug; `released`, `closed` and other stages resolve it. Per-company entries do not carry release state.
- `backupLastOk` is false for a failed latest nightly row, or a latest nightly older than 26 hours while `control_settings.backups_enabled` is `on`.
- `backupLastAt` is that row's finish time, or start time when unfinished.

`control_private.alert_raise` returns `{ id, sendDue, detail }` and never changes `last_sent_at`. A send is due for a new open alert, an alert never sent, or one last sent more than four hours ago. At least one successful channel calls `control_private.alert_mark_sent(id, failedChannels)` and records any failed channels in `detail.failedChannels`. On a later due pass only those channels are retried; a complete retry clears the list. If every channel fails, `control_private.alert_delivery_failed` records the failures without marking the alert sent, so the next 15-minute pass tries again. A held alert also remains due. The one-argument `alert_mark_sent(id)` remains available and records a completely successful delivery.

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

Arabic alert text uses the brand name **وصل** and Western digits. A configured WhatsApp sender is mandatory: if it is absent while `alert_whatsapp_enabled=on`, delivery refuses that channel, logs `WhatsApp sender not available` once per monitor run, returns `whatsApp: false`, and records `whatsApp` as failed. A successful email in the same delivery is still marked sent; it is not repeated just because WhatsApp is unavailable.

## Who watches the monitor

**NOT VERIFIED — no service has been chosen.** Use one free external uptime check for `GET /functions/v1/fleet-monitor/health` on the control project. It should alert when the route is unreachable or does not return 200, so a stopped control function does not silence fleet alerts. The external service, request interval and alert destination still require an owner decision; no uptime provider is configured by this repository.

## Routine checks

`.github/workflows/fleet-ops-schedule.yml` has only two scheduled slots: daily billing at 02:15 UTC and weekly defaults on Sunday at 05:00 UTC. It is **built and OFF**: the job requires both `FLEET_OPS_SCHEDULE_ENABLED=true` and `github.ref == 'refs/heads/main'`. A manual run also requires both the triggering and current actor to equal `FLEET_ALLOWED_ACTOR`. Each slot has its own non-cancelling concurrency group.

| Slot | Routine command |
| --- | --- |
| Daily | `node scripts/fleet/billing-report.mjs` |
| Weekly | `node scripts/fleet/defaults-report.mjs` |

The hourly AI report is not scheduled. Each company app already shows its own AI alerts; a future fleet-level AI alert must use the control project's alert path rather than a separate email sender in this workflow. Monthly inventory and costs jobs are also absent until the control project can receive their results. Until then the owner runs them by hand each month:

```sh
node scripts/fleet/inventory.mjs --live --out <file>
node scripts/fleet/costs.mjs --month <m>
```

Nightly backup is not a second daily job here: `.github/workflows/backup-nightly.yml` is the one outside-backup path. The report workflow passes only the needed report credential through its step environment, has `contents: read`, and uploads no artifacts. `scripts/fleet/ops-schedule.mjs` prints missing environment variable names, never values.

Inspect a slot locally with `node scripts/fleet/ops-schedule.mjs --slot daily --dry-run`. Enabling a workflow does not change any company's feature, integration, worker, or database-cron capability.

## Checks

- `npx vitest run control/test/monitor.test.mjs control/test/alerts.test.mjs control/test/control-database.test.mjs` covers public health versus monitor reachability, retries, fixed delivery clocks, weekly text, cron SQL, and the complete control migration chain on PGlite.
- `npm run test:fleet-monitor:db` covers the company monitor function itself with PGlite and synthetic data.
