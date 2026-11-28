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

## Database migrations

Apply these in order, only to `wd-control`, after fleet-ops' core migration:

1. `control/supabase/migrations/20261112000500_whatsapp_gateways.sql` — gateway and tenant registries.
2. `control/supabase/migrations/20261112000510_whatsapp_phones.sql` — phone inventory, locked transitions, provider audit, and daily usage.
3. `control/supabase/migrations/20261112000520_whatsapp_line_service.sql` — assisted orders and event history.
4. `control/supabase/migrations/20261112000530_whatsapp_ops.sql` — permission keys, alerts, and operator reads/writes.
5. `control/supabase/migrations/20261116300000_whatsapp_caps.sql` — Wassel-line limits for HQ, the limits outbox, and the automation's hand-over record (Sales V1 S3; not applied anywhere).

All tables have RLS enabled with no anon/authenticated table policies. Operators use SECURITY DEFINER functions guarded by `control_private.can`: `whatsapp.ops.view` for reads and `whatsapp.ops.lines` for checklist work. `whatsapp.ops.stock` is registered for stock administration. The migrations are currently unapplied and depend on `20261112000000_control_core.sql` from fleet-ops, which is not on this branch.

## Required to run live

Wassel must provide:

- A DuoPlus API key and a funded DuoPlus balance, with reviewed purchase, renewal, and power price ceilings.
- A funded DataImpulse reseller account and reviewed proxy country and traffic-unit settings.
- The separate `wd-control` Supabase project, fleet-ops' core migration, and the four migrations above. No migration has been applied to a live project.
- Vault entries for provider credentials, every tenant relay key, each company's line-service/webhook signing keys, and each proxy password. Database rows contain references, not those secrets.
- Service wiring that injects the `wd-control` database, Vault reader/writer, provider `fetch`, company callback `fetch`, and tenant-key resolver. The standalone CLIs deliberately do not discover production credentials.
- An HTTPS receiver around `companyForRequest()` and `receive()`, transaction-safe operator service wiring, and reviewed schedulers for stock, usage, power, and the minute probe. No scheduler is installed by this work.
- Real gateway health/relay endpoints and the relay-only bundle update process. Applying a tenant plan does not perform host operations.

The company sender matches this receiver. `api/_lib/whatsappLineOrders.ts` signs every line-service request with this HMAC scheme (`signedLineServiceHeaders`, since 2026-11-12) and names its origin in `x-wassel-company` (2026-11-28). A contract test in `api/_lib/__tests__/whatsappLineOrderRoutes.test.ts` passes the company's real create request to `companyForRequest()` and `receive()`. The company-side `POST /api/whatsapp/line-probe` endpoint exists (`api/whatsapp/line-probe.ts`). What remains is the HTTPS receiver itself and its wiring, listed above.

## Tests

From the repository root:

```sh
node --test control/whatsapp/
```

The suite uses `node:test`, `@electric-sql/pglite`, and fake provider/HTTP responses built from the documented examples. `test/database.node.mjs` contains a clearly marked test-only stub of exactly fleet-ops' `fleet_companies`, `fleet_permission_catalog`, and `control_private.can`; it is not a production migration. Tests cover concurrent phone reservation, migration permissions and RLS, provider limits and redaction, usage units, power and wipe safety, assisted HMAC handling, screen fixtures, tenant placement, operator callbacks, and probe failure/recovery.
