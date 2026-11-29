# WhatsApp control plane

These modules are the Wassel-only WhatsApp control plane for the `wd-control` project. They keep operational state in `wd-control`, reference companies by their `fleet_companies.slug`, and do not read or write a company's database. All implementation code is plain Node ESM and uses injected database, Vault, and `fetch` clients.

**DuoPlus/DataImpulse behaviour is built to the published spec, not observed live.** No provider, company, gateway, database, or scheduler was contacted while building or testing this code. Tests use synthetic responses from the documented examples.

## What each part does

- `placement.mjs` chooses a gateway. The default is one dedicated gateway per company: it returns the company's existing dedicated gateway or `needs_new_dedicated`. When the owner enables `sharedPoolEnabled`, it can choose an active, non-dedicated gateway in the preferred region with capacity and less than 80% fill. A legacy tenant always remains alone. An exhausted pool returns `needs_new_shared`; the 80% boundary is the signal to add a server.
- `tenant.mjs` provides `add` and `remove` planning and registry writes. Adding generates a tenant key only when applying through a Vault writer, stores only its Vault reference in `wa_gateway_tenants`, and prints the remaining bundle-secret and relay-only restart steps. Removing lists only that tenant's sessions and media to delete. It never runs `gcloud`, SSH, or a host restart. A removal without a registry client is explicitly an empty-inventory dry-run, not confirmation that there is nothing to delete.
- `lib/duoplus.mjs` covers the documented purchase, renewal, startup purchase/list, startup mode, power, status, list, information, ADB, app install, proxy initialization/add/check, resource-list, and team-balance calls. It uses the documented URL, header, and JSON POST requests, a one-request-per-second queue for each endpoint, read-only retries, and a 10-second ADB timeout. It enforces documented batch limits: power on 100; power off, ADB, and install 20; proxy add 20; list page size 100. Per-item failures inside a successful envelope are errors.
- `lib/dataimpulse.mjs` caches the 24-hour token and provides documented sub-user creation, reading, updating, password reset and pool settings, usage reads, balances, locations, and pool statistics. `stickySession()` builds the documented username, port, and session format. The Saudi country code marked unverified in the spec is not hard-coded: a reviewed `countryCode` setting is required.
- `stock.mjs` plans a top-up to three stock phones by default and renewal of in-use phones seven days before `renew_on`. It never renews retired phones. `reservePhone()` locks an available stock phone with `FOR UPDATE SKIP LOCKED`, transitions it to `reserved`, and attaches it to one order. `wa_phone_move()` enforces phone transitions with a row lock.
- `usage.mjs` reads DataImpulse usage by sub-user and writes `wa_usage_daily` idempotently. The spec does not establish the traffic unit, so the default stores the raw number with unit `unknown` and leaves `proxy_bytes` null. Only a reviewed unit setting of `bytes` or `gb` permits conversion. Alerts fire at twice the configured expected daily usage. `planUsagePush()` only builds per-company, per-day payloads; no company push callback is installed.
- `power.mjs` records `phone_seen_at` observations. Sleep mode is **off by default** and acts only when both `sleep_mode_enabled` is true and the phone has `power_mode = 'sleep'`. It plans N-day/M-minute cycles, next-hour retry of a missed cycle, and protects setup, re-linking, and the 24 hours after a restriction from power-off. Phone power defaults to `always_on`.
- `wipe.mjs` plans logout after checking the screen, `pm clear com.whatsapp.w4b`, WhatsApp Business reinstall, and proxy-login reset with the password kept only in Vault. A released phone follows `in_use → wiping → stock`, or `in_use → wiping → retired` when `banned_at` is set.
- `lineService/` finds the calling company from `x-wassel-company` (`companyForRequest()`), verifies company requests, keeps the assisted checklist, records arrival metadata for codes and PINs, and sends signed company callbacks. `automation.mjs` is only a screen-checked tap scaffold: it reads `uiautomator dump` through DuoPlus ADB, requires an expected clickable element, and returns `needs_help` for an unexpected screen rather than tapping blindly. Automation is **off by default** (`automation_enabled: false`). The XML files under `lineService/fixtures/` are labelled **fixture, not recorded from a device**.
- **Automatic setup (Sales V1 S3).** `lib/duoplusAgent.mjs` is the client for DuoPlus's device-control gateway (`docs/whatsapp/providers/duoplus.md`). `lineService/device.mjs` reads the screen and taps, types and opens apps through it; `lineService/screens.mjs` names the WhatsApp Business screens and controls (every label ASSUMED until recordings exist); `lineService/runner.mjs` runs one step (enter number, type code, type PIN, set profile, link device, resend code) reading the screen before and after every action and never tapping an unknown screen; `lineService/automate.mjs` maps outcomes to company states. `receive()` takes an `automation` option ({ `deviceFor`, `getPairingCode`, `profile`/`profileFor`, `defer`, `runOptions` }): for an order in the `automation` queue it answers the company at once and types the code or PIN in the background. `startLineAutomation()` reserves a stock phone, powers it on only within the configured price ceiling, and enters the number. Any failure calls `handOver()`: queue `assisted`, `automation.help` = { step, reason, screen, at }, and `needs_help` with `reason: automation:<step>:<why>` to the company. `lineService/fakeDevice.mjs` and `lineService/fixtures/scripts.mjs` are a scripted phone for tests — **synthetic, not recorded from a device**.
- **Review round 1.** Wrong PINs are counted (`automation.wrong_pins`); the second, or the client's «لا أتذكر الرمز السري» (`{forgotten: true}` on `/pin`), hands the order to a person. HQ can take an order (`hq_wa_line_take`), mark it done with a note (`hq_wa_line_done`) or ask for an automatic retry from the stopped step (`hq_wa_line_retry`); `runRetries()` takes each request once (`control_private.wa_line_retry_take`) and resumes it (`automateRetry`). The create request's `requester_display_name` is kept as `requester_name` for the operator's call. All three need `whatsapp.ops.lines`.
- **Limits from Wassel HQ.** `control/supabase/migrations/20261116300000_whatsapp_caps.sql` adds the global, per-client and per-number limits, `hq_wa_caps`, `hq_wa_caps_set` (audited, reason required, second factor), `hq_wa_lines_needing_help`, and an outbox of versions per client. `lineService/caps.mjs` `deliverCaps()` pushes each due client's effective limits through the signed `line_caps` callback and records the acknowledgement. No scheduler is installed: the line service's receiver must call it on a timer.
- `probe.mjs` plans the minute-by-minute active-gateway health and tenant-session checks. `diffProbe()` reports state changes; two consecutive failures produce `UNREACHABLE`. Changes produce signed company probe callbacks and `wa_ops_alerts` rows. No scheduler is installed.
- `ops.mjs` prints open orders, all line states, and gateways through permission-checked database functions. `order <id> step <name> done` records an operator checklist step and advances the company order. Without a database client every CLI command is a dry-run. Applying a checklist step requires injected company callback wiring.

`lib/security.mjs` implements the company HMAC scheme and redacts secrets. `lib/audit.mjs` enforces price ceilings and writes provider audit entries. Neither logs credentials.

## Dry-run and spending safety

Provider mutations are dry-run by default and return the redacted request that would be sent. Nothing buys, renews, or powers a phone unless all of these are true:

1. The caller passes `apply: true`.
2. The caller supplies a positive `priceCeilingUsd` no higher than the ceiling configured for that endpoint in control-plane settings.
3. The supplied `estimatedPriceUsd` is within that requested ceiling.

A real provider call also needs an injected `fetch` client. Purchase, renewal, and power attempts require a database client and write a redacted result to `wa_provider_audit`; the database stores no provider key, proxy password, WhatsApp code, or PIN. Planning functions return actions with `apply: false`; they do not execute those actions themselves.

For example, tenant and operator inspection commands are safe to run without service clients:

```sh
node control/whatsapp/tenant.mjs add --company example --gateway gw-01
node control/whatsapp/ops.mjs orders
node control/whatsapp/ops.mjs lines
node control/whatsapp/ops.mjs gateways
node control/whatsapp/ops.mjs order <control-order-id> step reserve_phone done
```

## Assisted line orders and callbacks

New orders enter the `assisted` queue. Their checklist is: reserve phone, power on, enter number in WhatsApp Business, wait for the client's SMS code, type the code, enter a PIN if asked, set the profile, open Linked devices, type the gateway pairing code, and confirm the number.

`receive()` accepts only `create`, `code`, `pin`, and `cancel` at `/v1/line-orders/<uuid>/<action>`. It verifies `x-wassel-timestamp` and `x-wassel-signature`, where the signature is hex HMAC-SHA256 of `timestamp + '.' + rawBody` using the company's key, within a five-minute window. Every company calls the same address, so the request names its deployment origin in `x-wassel-company`; `companyForRequest({ headers, resolveCompany })` looks the company up by that origin (`resolveCompany` reads `fleet_companies`) and returns the `company` that `receive()` takes, with its key read from Vault as `line_service/<slug>` (the same name and value wd-control's cloud-signup service uses). Unknown, inactive or malformed companies get 401 with no detail, a failed lookup 503, and a request naming another company fails that company's signature check. Codes and PINs go directly to the injected phone step. Only their arrival timestamps and event metadata are stored.

`advance()` posts `{event_id, order_id, state, detail}` to the company's `/api/whatsapp/line-order-callback`, signed with the same scheme and a unique event id. Probe callbacks similarly post `{event_id, session, status, at, source: 'probe'}` to `/api/whatsapp/line-probe`.

## HTTPS home and timers (Edge Function `line-orders`, 2026-11-29)

**Where.** `control/supabase/functions/line-orders/` on wd-control: `handler.mjs` (all logic, plain JavaScript, runs in Deno and in node:test) and `index.ts` (the Deno wiring). Deployed to wd-control on 2026-11-29; the same day the receiver was switched on (`LINE_SERVICE_RECEIVER_ENABLED=true`) and the test company pointed at it (its `APP_WHATSAPP_LINE_SERVICE_URL`), and the timers `caps`, `power`, `probe` and `stock` scheduled (pg_cron and pg_net enabled, Vault `control_origin` and `line_service_cron_secret` set), with company ordering, `retries`, `usage` and automation still off (from the repository root: `supabase functions deploy line-orders --project-ref <wd-control ref> --no-verify-jwt --use-api --workdir control`; redeploy after changing it or anything it imports). The name is the address: with a company's `APP_WHATSAPP_LINE_SERVICE_URL` set to `https://<wd-control ref>.supabase.co/functions`, its `POST <base>/v1/line-orders/<uuid>/<action>` reaches this function, the way `APP_WHATSAPP_CONTROL_URL` reaches cloud-signup. The company side accepts that base since this change (`lineServiceOrigin`, `permitsWhatsAppLineService` in `src/lib/isolation/whatsappLineService.ts`: an origin or an origin plus a short path prefix; the egress guard still admits only the four exact order paths).

**Why an Edge Function, and its limit.** It is what wd-control already runs (cloud-signup, fleet-monitor), it needs no new host, bill or credential, and Supabase gives it the database (`SUPABASE_DB_URL`, used through postgres.js so the modules keep `db.query` and transactions) and HTTPS. The one need it does not cover fully is time on the phone: a worker lives at most 400 seconds on wd-control's Pro plan, counted from the worker's start, while DuoPlus allows one phone action up to about 300 seconds. So every background phone run has a deadline inside the worker's life (60 seconds kept back for the hand-over), each phone action checks it before it starts, and each DuoPlus request is cut at it. A run that would pass it hands the order to a person with `automation:<step>:time_budget`, never dies silently; HQ's "retry automatically" (`hq_wa_line_retry`) resumes it from that step in a fresh run. If recordings show steps that often pass the deadline, the smallest next step is to move only the phone runs to a small always-on Node worker; the receiver and timers can stay here.

**Routes.** `POST /line-orders/<uuid>/(create|code|pin|cancel)`: `companyForRequest()` then `receive()`, with company keys read only through `public.cloud_signup_company_key` (`line_service/<slug>`). Answers: 200 `{ok:true}` (no phone number), 400/409 for a request the company should not retry, 401 with no detail for an unknown, inactive or badly signed company, 404 while an order is not there yet, 413 above 16 KB, 503 for anything temporary. The first `create` of an automatic order starts `startLineAutomation()` once (`automation.started_at` is claimed atomically, so a retried create cannot reserve a second phone). `POST /line-orders/timers/<job>`: Bearer `line_service_cron_secret` from Vault, compared in constant time.

**Switches, all off by default** (function secrets): `LINE_SERVICE_RECEIVER_ENABLED=true` (otherwise 503 `line service off`); `LINE_SERVICE_TIMERS` (comma list of jobs the function will run); `LINE_SERVICE_AUTOMATION_COMPANIES` (slugs whose orders the robot takes; everyone else's go to a person) together with `DUOPLUS_API_KEY`; `DATAIMPULSE_LOGIN` and `DATAIMPULSE_PASSWORD` for the usage timer; optional `LINE_SERVICE_WORKER_LIMIT_MS` (only lowers the 400 s, e.g. 150000 on a free plan). HQ settings for the planners and power-on ceilings live in `control_settings.line_service_settings` (one JSON object; absent means the modules' safe defaults, and power-on stays refused). The WhatsApp Business profile name is the company's registered name (`fleet_companies.name_ar`, else `name_en`) — **ASSUMED, Saad to confirm**.

**Timers** (control migration `20261129120000_line_service_timers.sql`). Nothing is scheduled until `control_settings.line_service_timers` lists jobs and `control_private.line_service_schedule_apply()` runs; each job then calls `control_private.line_service_dispatch(<job>)`, which reads `control_origin` and `line_service_cron_secret` from Vault at run time and posts through pg_net (scheduled commands carry no secret). A job runs only when both the schedule and `LINE_SERVICE_TIMERS` name it.

| Job | Schedule (UTC) | Does |
| --- | --- | --- |
| `retries` | every minute | one HQ "retry automatically" order per tick, in the background with its own deadline (needs automation) |
| `probe` | every minute | gateway and session health; remembers sessions in `wa_line_probe_state`; signed `line-probe` callbacks and `wa_ops_alerts` on changes |
| `caps` | every 5 minutes | `deliverCaps()`: each company's newest HQ limits through its signed callback |
| `power` | every 15 minutes | records when powered phones were seen; power changes stay a plan (sleep mode is off) |
| `usage` | 00:20 daily | DataImpulse usage into `wa_usage_daily`, alerts at twice the expected use |
| `stock` | 00:40 daily | stock and renewal **plan only**; buying or renewing spends money and stays a person's decision |

The function's files, for a deploy that lists them (paths from `control/`): `supabase/functions/line-orders/index.ts`, `supabase/functions/line-orders/handler.mjs`, `whatsapp/lib/{audit,dataimpulse,duoplus,duoplusAgent,security}.mjs`, `whatsapp/lineService/{automate,caps,checklist,device,index,runner,screens}.mjs`, `whatsapp/{power,probe,stock,usage}.mjs`. The CLI uploads exactly these. First deploy, 2026-11-29: it booted under Deno (23 ms), answered 503 `line service off` to an unsigned order and 401 to unsigned timer calls (a 401 there also proves its database connection, which would otherwise answer 503), and 404 elsewhere.

## Database migrations

Apply these in order, only to `wd-control`, after fleet-ops' core migration:

1. `control/supabase/migrations/20261112000500_whatsapp_gateways.sql` — gateway and tenant registries.
2. `control/supabase/migrations/20261112000510_whatsapp_phones.sql` — phone inventory, locked transitions, provider audit, and daily usage.
3. `control/supabase/migrations/20261112000520_whatsapp_line_service.sql` — assisted orders and event history.
4. `control/supabase/migrations/20261112000530_whatsapp_ops.sql` — permission keys, alerts, and operator reads/writes.
5. `control/supabase/migrations/20261116300000_whatsapp_caps.sql` — Wassel-line limits for HQ, the limits outbox, and the automation's hand-over record (Sales V1 S3; on wd-control since 2026-11-29, session G6). The receiver needs it: `receive()` writes `requester_name` and the robot uses `automation`.
6. `control/supabase/migrations/20261129120000_line_service_timers.sql` — the timers' dispatch and schedule (off until `control_settings.line_service_timers` lists jobs) and the probe's `wa_line_probe_state` (applied to wd-control on 2026-11-29; function bodies checked against this file). The timers also need the `pg_cron` and `pg_net` extensions (enabled on wd-control on 2026-11-29).
7. `control/supabase/migrations/20261129130000_control_cron_history_trim.sql` — hourly `control-cron-history-trim`: deletes the scheduler's finished runs older than 7 days, keeping each job's newest 10 (the company chain's rule; the minute probe adds about 1,440 runs a day).

All tables have RLS enabled with no anon/authenticated table policies. Operators use SECURITY DEFINER functions guarded by `control_private.can`: `whatsapp.ops.view` for reads and `whatsapp.ops.lines` for checklist work. `whatsapp.ops.stock` is registered for stock administration. They depend on `20261112000000_control_core.sql`. On wd-control (checked read-only 2026-11-29) all six are applied (1 to 4 earlier, 5 and 6 on 2026-11-29); the WhatsApp tables had no rows.

## Required to run live

Wassel must provide:

- A DuoPlus API key and a funded DuoPlus balance, with reviewed purchase, renewal, and power price ceilings.
- A funded DataImpulse reseller account and reviewed proxy country and traffic-unit settings.
- The `wd-control` Supabase project (it exists) with migrations 1 to 6 above (all applied by 2026-11-29).
- Vault entries for provider credentials, every tenant relay key, each company's line-service/webhook signing keys, and each proxy password. Database rows contain references, not those secrets.
- Service wiring that injects the `wd-control` database, Vault reader/writer, provider `fetch`, company callback `fetch`, and tenant-key resolver. The standalone CLIs deliberately do not discover production credentials.
- The HTTPS receiver and timers are built and deployed (Edge Function `line-orders`, section above; the timers migration is applied, 2026-11-29). The receiver is on and the test company points at it; the timers caps, power, probe and stock run (2026-11-29); retries, usage and automation are off. Going live needs: `pg_cron` and `pg_net` enabled, Vault `control_origin` and `line_service_cron_secret`, the function deployed with `--no-verify-jwt` and its switches set, each company's `APP_WHATSAPP_LINE_SERVICE_URL` (`https://<wd-control ref>.supabase.co/functions`) and key. Transaction-safe operator service wiring (HQ's checklist steps sending callbacks) is still separate.
- Real gateway health/relay endpoints and the relay-only bundle update process. Applying a tenant plan does not perform host operations.

The company sender matches this receiver. `api/_lib/whatsappLineOrders.ts` signs every line-service request with this HMAC scheme (`signedLineServiceHeaders`, since 2026-11-12) and names its origin in `x-wassel-company` (2026-11-28). Contract tests in `api/_lib/__tests__/whatsappLineOrderRoutes.test.ts` pass the company's real create request to `companyForRequest()` and `receive()`, and, with the `/functions` base, through the `line-orders` handler itself. The company-side `POST /api/whatsapp/line-probe` endpoint exists (`api/whatsapp/line-probe.ts`).

## Tests

From the repository root:

```sh
node --test control/whatsapp/
node --test control/supabase/functions/line-orders/handler.node.mjs
```

`handler.node.mjs` drives the HTTPS home against PGlite with the real WhatsApp, caps, sign-up-key and timers migrations: off by default, company identity and refusals, automatic start once and hand-over, the time budget, each timer, and the schedule's gating with stubbed `pg_cron`/`pg_net`.

The suite uses `node:test`, `@electric-sql/pglite`, and fake provider/HTTP responses built from the documented examples. `test/database.node.mjs` contains a clearly marked test-only stub of exactly fleet-ops' `fleet_companies`, `fleet_permission_catalog`, and `control_private.can`; it is not a production migration. Tests cover concurrent phone reservation, migration permissions and RLS, provider limits and redaction, usage units, power and wipe safety, assisted HMAC handling, screen fixtures, tenant placement, operator callbacks, and probe failure/recovery.
