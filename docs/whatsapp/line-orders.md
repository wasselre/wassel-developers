# Add a WhatsApp line: orders, billing and usage

This is the line-order path in Settings → WhatsApp → **Add a line**. It covers new line orders; the existing connection and activation screens still own pairing and activating a registered line. Migrations `20261112700000_whatsapp_line_orders.sql` and `20261112700100_whatsapp_usage.sql` add the company-database tables and functions.

**Automatic setup (Sales V1 S3).** When the line service runs an order on automation (`code_entry: app`), the client types WhatsApp's SMS code (and the two-step PIN, if asked) in this screen and the line service types it on the cloud phone; a Wassel person steps in only when the automation stops, and the order then shows `needs_help` with the step it stopped at. See "Automatic setup" below. Without automation the first version stays **person-assisted**:

The first version is **person-assisted**. Code switches allow the order API and its signed callback, but each company's `app_whatsapp_line_service_settings.ordering_enabled` starts as `false`. Wassel enables ordering only after provisioning that company. If the line service has no server URL or key, an order is still created and moves straight to `needs_help`; a Wassel person finishes the setup and contacts the customer.

## The two lines

- **Official line** is Meta's official WhatsApp platform. The client's own card pays Meta's per-message charges directly to Meta (billing route 3). The wallet pays Wassel only the official-line monthly subscription. The sign-up button has a designated slot in `WhatsAppAddLinePanel`; while `officialSignupEnabled` is false, the card only says that sign-up opens after Meta's approval.
- **Wassel line** is normal WhatsApp on a cloud phone that Wassel runs. It has a flat monthly subscription, with cloud-phone connectivity included rather than a separate proxy-GB charge. Before ordering, the customer must accept that this is unofficial, WhatsApp may restrict or permanently ban the number, a ban has no refund, Wassel cannot appeal it, and the line must not be used for broadcasts or marketing. Marketing belongs on an official line.

Prices are data in the wallet price list. Neither the screen nor the API supplies a price. If no readable price exists, the screen says **“Price set by Wassel before the first charge”** / **«يحدد وصل السعر قبل أول خصم»**.

## Who may do what

All three permissions belong to the Technical workspace and are seeded to every role that already holds `connections.manage`. The owner can change them in that workspace's Roles settings.

| Permission | What it opens |
| --- | --- |
| `whatsapp.lines.order` | See orders and prices; create an order; submit its six-digit WhatsApp code or PIN. |
| `whatsapp.lines.cancel` | See orders and prices; cancel an order. A live cancellation ends its subscription. |
| `whatsapp.usage.view` | See orders and prices; read a month's WhatsApp usage. |

The settings tab uses `settings_whatsapp_add_line` in `PAGE_GRANTS`; any of the three keys can open it. It is hidden when `/api/whatsapp/line-order` is not served or the company ordering flag is off. The browser hides controls, but the database functions and API enforce the permissions.

`app_whatsapp_line_orders`, its event table, the service-settings row and daily usage have no direct authenticated table grants. People read through the order-list and usage-month functions. Only the service role can advance an order, record usage or change the service settings. System ownership does not bypass those function grants.

## Order states

The normal path is:

`ordered → phone_ready → number_sent → waiting_for_code → code_checking → registered → linking → checking_number → live`

`pin_needed` can occur between `code_checking` and `registered`. It returns to `code_checking` after the PIN is supplied. The screen shows these steps in plain Arabic or English and refreshes them every five seconds while it is open.

The other states are:

- `wrong_code`: WhatsApp refused the code. A new `waiting_for_code` event allows another attempt. The third wrong attempt becomes `needs_help` instead of offering unlimited guesses.
- `code_expired`: the code expired; the next state is `waiting_for_code` for a new code.
- `needs_help`: a Wassel person is completing the setup. The service can move the order to any forward setup state, including `live`, after that work.
- `number_banned`: terminal. WhatsApp banned the number; the risk notice explains the refund and appeal rules.
- `cancelled`: terminal. Any non-terminal order can be cancelled. Repeating a cancellation makes no further change.

Only `app_whatsapp_line_order_advance` moves an order through these transitions. It runs with the service role, takes a lock on the order and stores each `event_id`. A replay of that event returns the current row without applying the payload again, including a replay whose first delivery repeated an already-current state. An invalid transition is refused rather than skipped.

At most one non-terminal order exists for a normalized E.164 phone number. Saudi local mobile input is normalized to `+966…`; valid international numbers are accepted too. Cancelling or banning an order frees the number for a new order.

## API and the line service

`POST /api/whatsapp/line-order` accepts `create`, `cancel`, `send_code`, `send_pin`, `get` and `list`. Each action has its own `requirePermission` check. Create and cancel use the caller-scoped database client, so the signed-in person's workspace grants decide the operation.

The line service uses server-only `APP_WHATSAPP_LINE_SERVICE_URL` and `APP_WHATSAPP_LINE_SERVICE_KEY`. The URL must be a credential-free HTTPS origin. `permitsWhatsAppLineService` and the server egress guard allow only POST requests to:

`/v1/line-orders/<order uuid>/(create|cancel|code|pin)`

No other host, path, method, query or credential-bearing URL is allowed. The request uses the line-service key as its bearer token and has a 15-second timeout. Provider response bodies are ignored. A failed configured create becomes `needs_help`; a failed configured cancel stays cancelled in the company database and reports a warning. Code or PIN submission while the service is unconfigured answers `409 NOT_CONFIGURED`. Undelivered create and cancel requests wait in `app_whatsapp_line_order_outbox` and are retried with back-off; a cancel is never handed out while its order's create is undelivered, so the line service always hears of an order before its cancellation (`20261112701100_whatsapp_line_service_fixes.sql`). A request that delivers a create reads the outbox once more, so a waiting cancel goes out in the same request. A create the line service rejects with 400, 409, 410 or 422 is marked `line_service_rejected`: it no longer holds its cancel, and once the order has a cancel it is never sent again. 401, 403, 404 and other failures stay temporary. Cancelling while the order still has an undelivered row answers with the `LINE_SERVICE_UNAVAILABLE` warning.

Codes and PINs are exactly six digits, are checked against the order's current state, and are sent once per browser submission. The browser clears the controlled input when submission starts and never writes either value to local storage or session storage. The server never logs, stores or echoes them. Callback `detail` is not stored wholesale: the migration extracts only setup failure, connection and billing fields.

### Signed callbacks

`POST /api/whatsapp/line-order-callback` accepts `{event_id, order_id, state, detail}` and calls the advance function with the service client. Its two headers are:

- `x-wassel-timestamp`: Unix time in seconds, within five minutes of the server clock;
- `x-wassel-signature`: 64-character hex HMAC-SHA256 of `timestamp + '.' + rawBody`, using `APP_WHATSAPP_LINE_SERVICE_KEY`.

WebCrypto verifies the signature in constant time. Missing, malformed, stale or incorrect authentication gets 401 before JSON processing or database work. Valid replays get 200 with the unchanged current row. The callback is listed as a signed webhook in `scripts/product/check-access.mjs`; it has no workspace-permission check because no person calls it.

## Automatic setup (Sales V1 S3)

The line service (`control/whatsapp/lineService/`) taps the phone with no person in the loop, through DuoPlus's device-control API (`docs/whatsapp/providers/duoplus.md`, "AI-controlled cloud phone"): reserve a stock phone and power it on within the configured price ceiling, open WhatsApp Business, enter the number, then — once the client types the SMS code here — type the code, the PIN if asked, the business profile, open Linked devices and type the gateway's pairing code. The company moves the order to `live` itself when the gateway reports WORKING.

- **What the client sees:** in `waiting_for_code` the code box says the cloud phone enters the code for them; `code_checking` says the phone is entering it. `wrong_code` and `code_expired` show no code box (the line service moves straight back to `waiting_for_code`, resending the SMS for an expired code); the third wrong code goes to a person.
- **When automation stops** (a screen it does not know, WhatsApp asking for an update or to wait, no stock phone, no power allowed, a lost answer from the phone), the line service sets its own queue to `assisted`, keeps the step and screen on its order (`wa_line_service_orders.automation.help`) and sends `needs_help` with `reason: automation:<step>:<why>` and `code_entry: person`. The client's screen names the step in plain words ("The automatic setup stopped while entering your number in WhatsApp") and says a Wassel person will contact them; it never shows the raw reason. Wassel HQ lists these orders (`hq_wa_lines_needing_help`, `whatsapp.ops.view`).
- **Codes and PINs** still pass once: the company forwards them to `POST /v1/line-orders/<uuid>/(code|pin)`, the line service answers at once and types them in the background, and stores only their arrival time.
- **Built to the published DuoPlus spec, not observed live.** Every WhatsApp Business screen label and resource id is marked "ASSUMED — confirm with DuoPlus" in `lineService/screens.mjs`; the tests replay synthetic scripts (`lineService/fixtures/scripts.mjs`), not recordings. Recordings from a real DuoPlus phone need a DuoPlus account (owner step).

## Limits from Wassel HQ

Wassel HQ sets each Wassel-line limit once for every client, with an override per client and per number (`hq_wa_caps`, `hq_wa_caps_set` on `wd-control`, permissions `whatsapp.caps.view` / `whatsapp.caps.manage`): daily new contacts, the gentle period and its cap, project sends per hour, included proxy GB and grace days. The effective value is the number's, else the client's, else the global one.

The line service pushes a client's effective limits to that client's app through the signed callback above: `{event_id, action: 'line_caps', version, caps: {client, numbers: [{phone_e164, caps}]}}`. `app_whatsapp_line_caps_apply` (service role only, migration `20261116800000_whatsapp_line_caps.sql`) keeps only a newer version: the company values go to `app_whatsapp_line_service_settings` (with the new `project_sends_per_hour`), and each number that has its own values gets a row of `app_whatsapp_line_caps`. `app_private.wa_line_caps(session)` answers a line's limits (its number's row, else the company's); the new-contact gate (`wa_agent_new_contact_cap`) and the project-send limit (`app_project_send_prepare`, 30 an hour until HQ says otherwise) read it. The order list returns each ordered number's own limits as `line_caps`, and the screen shows "Limits for this line" under the selected order. No person calls the push, so it has no workspace permission: the signature is its access check, as for every line-service callback; reading the limits follows the order list's permissions.

### Review round 1 (Sales V1 S3, migration `20261116950000_whatsapp_line_caps_round1.sql`)

Defaults the orchestrator chose for the owner (reversible):
- **Grace days** are the days a Wassel line keeps sending automated messages while the wallet is owed (`app_wallet.grace_since`). After them the assistant's new messages wait (`line_paused_billing`); replies to a customer who wrote in the last 24 hours and people's own messages never stop. The wallet's own rule that pauses the WhatsApp line subscription after 30 days owed (`20261112100003`) is a different rule and is unchanged.
- **Included data** is shown per line in the usage card (the number's own figure, else the company's), with a warning at 80% and at 100%. Going over costs nothing extra and does not slow the line.
- **The daily new-contact limit is the assistant's**: «محادثات جديدة يبدؤها المساعد في اليوم». When it is reached the assistant's first messages wait until tomorrow; replies and people's own messages are never stopped.
- **The gentle period** starts at the order's first `live` event. A line connected without an order starts it at the first time it was seen WORKING (`app_whatsapp_line_state.first_working_at`, set by a trigger for a line never seen WORKING before; a line already working before this release uses its first recorded message, and with none it has no gentle period).

The client sees which wrong code it was («لم يقبل واتساب الرمز الأخير (المحاولة n من 3)…»), which wrong PIN it was (`wrong_pins`, from the callback's `pin_attempt`), and can say «لا أتذكر الرمز السري» (`pin_forgotten`, `whatsapp.lines.order`: the same access as typing the PIN), which sends `{forgotten: true}` to `/v1/line-orders/<uuid>/pin` and hands the order to a person at once; the second wrong PIN does the same. The screen lists what will happen before ordering, puts the code box right under the order, shows only the current step (all steps on request), and folds the new-line form while a line is being set up. A person who takes over phones the client during working hours (Sunday to Thursday, 8 am to 6 pm Riyadh) and asks for any code on that call.

### Recheck 1 (migration `20261116970000_whatsapp_line_caps_recheck1.sql`)

- On the day a Wassel line's grace days run out while the wallet is owed, the line banner (Chats and the Sales workspace) shows «رسائل المساعد الجديدة على هذا الخط تنتظر حتى شحن المحفظة؛ الردود ورسائلكم أنتم مستمرة.» It reads `app_whatsapp_lines_billing_wait()` (the down-line banner's permissions), and one rule, `app_private.wa_line_billing_wait`, decides both this notice and the assistant's wait.
- The wallet's 7-day notice for a Wassel line no longer says it "is still active"; it says what happens when the line's grace days end. The rest of the wallet renewal is unchanged.
- A retry a Wassel person asks for in HQ after three wrong codes or two wrong PINs starts both counts again, in the line service and in the company order (`reset_attempts` in the callback detail, `app_whatsapp_line_order_reset_attempts`, service role only). HQ's «تم» is accepted only after the order has moved on from `needs_help`.

## Wallet boundary

Only the SQL adapter in `app_private` calls the wallet, and `api/_lib/whatsappBilling.ts` is the only TypeScript module containing the WhatsApp item and meter keys. The adapter detects the contract-v1 functions with `to_regprocedure` and calls them dynamically:

1. **Order pre-flight:** `wa_wallet_can_spend(item)` reads the current wallet price and calls `app_wallet_can_spend(text, numeric)`. `ok: false` with `reason: insufficient_funds` refuses the order with `insufficient_funds`; no order is created.
2. **Live:** `wa_subscription_activate(item, 'wa_line:<order id>', meta)` calls `app_subscription_activate(text, integer, text, jsonb)` once. The order lock, subscription reference and event idempotency prevent a callback retry from activating it again. Nothing else is activated here; the existing line-activation path owns messaging activation.
3. **Cancellation or removal:** cancelling a live order, or a live callback ending in cancellation or a ban, calls `wa_subscription_end('wa_line:<order id>')`. Before live there is no subscription to end. Repeating cancellation does not end it again.

When a wallet function is absent, the adapter returns `{ok:true, mode:'absent', charged_sar:0}`. Wallet `shadow` mode is also success and moves no money. These modes do not block setup and are not reported as billing errors.

The optional editions gate uses `app_private.module_on(text)`: `whatsapp_line` for a Wassel line and `whatsapp_official` for an official one. Until that function exists, both are treated as on.

Sending pauses only when the wallet marks the line's subscription `paused` (after 30 days owed). The agent block reason `line_paused_billing` makes automated messages wait, like `line_down`; replies inside an open customer conversation are never stopped, and the 7-day grace keeps the line running. Stopping a live line (cancel) pauses its connection and ends the fee at the end of the current period; closing or deleting the connection in Settings does the same. Editions: on companies that existed before editions, every module (including `whatsapp_line` and `whatsapp_official`) was grandfathered on, so the module gate does not change their lines.

## Usage

`app_whatsapp_usage` stores one row per line and day. `line` can be a cloud-phone session name or an official cloud-line id. The row records proxy GB, Meta marketing/utility/authentication/service counts, billable count and an optional cost.

The service role calls `app_whatsapp_usage_record` for each provider reading. Its upsert adds counts, proxy GB and any supplied cost to the existing day; a null cost leaves the previous cost unchanged. `app_whatsapp_usage_month(p_month)` returns per-line and whole-month aggregates for the calendar month containing the supplied date, behind `whatsapp.usage.view`.

The company service-settings row also carries the owner-approved defaults for new-contact caps, the gentle period, included proxy GB and grace days. Wassel HQ now sets them (see "Limits from Wassel HQ"); until the first push these defaults apply.

## Onboarding

`scripts/fleet/lib/whatsappOnboarding.mjs` exports the `whatsapp` onboarding step for the onboarding session to add after `hosting`. It sets only missing Vercel server variables, for both production and preview, and never prints their values:

- `APP_WHATSAPP_TENANT`: up to eight readable lowercase letters/digits from the company slug followed by eight hexadecimal characters from the full slug's SHA-256. The deterministic suffix separates slugs whose punctuation or truncated readable parts collide, and the result stays within the gateway's 2–16-character tenant rule.
- `APP_WHATSAPP_LINE_SERVICE_URL`: copied from the fleet's `WD_WHATSAPP_LINE_SERVICE_URL`; if that value is absent, this variable is skipped with a note.
- `APP_WHATSAPP_LINE_SERVICE_KEY`: a new random 32-byte hexadecimal key per company, reused from the fleet secret store on a retry. If `scripts/fleet/lib/secrets.mjs` is unavailable, the variable is skipped with a **needs the secret manager** note.
- `WAHA_WEBHOOK_SECRET`: generated only when the project does not already have it.

A dry run prints only the variable names that would be considered. Existing values always win. This step deliberately does **not** register a gateway tenant: the first Wassel-line order performs that registration so a company with no line has no idle tenant (W1.4).

The optional first-run item is `whatsapp_line`, in the Technical workspace at sort order 40. Its browser registration handoff is `docs/whatsapp/onboarding-item.ts.txt`; it opens `/settings/whatsapp` and is gated by the `whatsapp_line` module and `/api/whatsapp/line-order` service. Migration `20261112700900_whatsapp_setup_item.sql` completes the item only from real evidence: an active, paired `app_whatsapp_connections` row, including an active official line joined to `app_whatsapp_cloud_lines`. A draft, an inactive line, or a line whose paired number does not match its registered number does not complete it.

## Checks

- `node --test scripts/fleet/lib/whatsappOnboarding.node.mjs` checks tenant naming, name-only dry runs, rerun idempotency and missing fleet configuration. It also applies the setup migration to disposable PGlite and checks both line kinds and blank-database guards.
- `npx vitest run api/_lib/whatsappLineOrderDatabase.test.ts` applies both real migrations to disposable PGlite and checks permissions, transitions, replay, wallet absence/shadow/refusal, subscription activation/end, risk acceptance, phone uniqueness, editions and usage.
- `npx vitest run api/_lib/__tests__/whatsappLineOrderRoutes.test.ts` checks route permissions, callback authentication and replay, assisted setup, and code/PIN redaction with all I/O mocked.
- `npx vitest run src/lib/isolation/whatsappLineService.test.ts` checks the route and exact egress allowlists.
- `npx vitest run src/pages/Settings/components/WhatsAppAddLinePanel.render.test.tsx` covers every state in both languages, a 360px layout, risk and price wording, permissions, five-second polling, no storage write for a code or PIN, the automatic-setup wording, the stopped step and the line's limits.
- `npx vitest run api/_lib/whatsappLineCaps.database.test.ts` applies the limits migration to PGlite: versions, number-then-company limits, the new-contact gate, the order list and the project-send limit.
- `node --test control/whatsapp/` covers the DuoPlus device-control client, the scripted-phone automation, hand-overs, and the HQ limits on the real control chain.
- `node scripts/product/rendered/whatsapp-line-order.mjs` opens `whatsapp-line-order-preview.html` at 360, 390 and 1366 px in Arabic and English.

Live provider provisioning and the wallet migration's final price-list shape are external prerequisites (Meta approved the official sign-up permissions on 2026-11-17); these tests use synthetic stubs and make no network calls.
