# Our own messaging layer on Meta's official WhatsApp platform

Started 2026-11-02, when the owner moved it ahead of the pilot. It replaces the cloud setup (cloud phone and WAHA gateway) one line at a time and gives each company a shared inbox, automated flows, broadcasts and tags on Meta's official platform. Each company holds its own WhatsApp account and, by default, pays Meta directly.

## Rules that do not bend

- **Wassel's `sales` and `wassel_ops` numbers never go on the official platform**, and neither does any number linked to a gateway today. Moving one unlinks the gateway. Official lines use new numbers only (owner, 2026-11-01).
- **One company, one project.** A company's official number, token, messages and webhooks live in that company's own deployment and database, like everything else (`AGENTS.md`, rule 3).
- **Nobody types a token into chat or code.** New sign-up tokens and registration PINs are written to that company's own Supabase Vault by service-role functions. The legacy `APP_WA_CLOUD_TOKEN` is only a fallback for a line whose `token_secret_name` is null, principally the existing test line. The app secret remains a server environment value.
- **Switched on by a reviewed change, inert without a company's own values.** The original connection switches in `whatsappCloudCapability` (`src/lib/isolation/whatsappCloud.ts`) were enabled for the test company on 2026-11-03. Sign-up (`signupEnabled`, with `officialSignupEnabled`) is **on** after Meta's App Review approval, and does nothing on a company until that company's own sign-up values are set (the readiness check lists them). Its two Graph writes (subscribing the new line's account, registering its number) pass both server guards, `permitsWhatsAppCloudLine` and the global Meta write guard in `api/_lib/meta/transport.ts`, only for an account or number of an open line. A failed attempt can be retried on the same number, and an attempt cut off mid-way after 10 minutes (migration `20261128150000`, see "Still to do"). Coexistence and wallet-paid Meta messages are separate switches and are **off**. Local usage recording is on, but makes no outbound call. A route without its switch answers 503, and the sign-up SDK is never loaded while its switch is off.
- **Every part has its own permission**, editable per role (below).
- **Meta contract:** `docs/whatsapp/providers/meta-whatsapp.md`, read from Meta's official documentation on 2026-11-11, is the only source for new Meta fields, events and endpoints. `GRAPH_VERSION` is the single source of `v27.0`.

## What Meta holds and what it needs

Set up on 2026-11-01 under Wassel's verified portfolio:

| Asset | Id | Notes |
| --- | --- | --- |
| Meta app "Wassel Messaging" | `1763285098117044` | Tech Provider, Independent. App Review for `whatsapp_business_messaging` and `whatsapp_business_management` submitted 2026-11-01 and **approved 2026-11-17**; the app was published on 2026-11-22 ([issue #2](https://github.com/wasselre/wassel-developers/issues/2)) |
| Test number +1 555 194 5085 | phone number id `1417581324770534` | Sends only to phones added in the app's API setup |
| Test WhatsApp account | `1439883334198119` | Corrected 2026-11-28: this table and the test company's line record had `1444133197851144`. Meta lists the test number under `1439883334198119` (its API setup page and each webhook's `entry.id`). Subscribed to Wassel Messaging on 2026-11-28 (see "Release to the test company") |
| Test Messaging account | `1439883334198119` | Templates `visit_reminder`, `visit_reminder_review`, `visit_reminder_1` approved |

What App Review unlocks (Meta's own pages, read 2026-11-01): reaching accounts Wassel does not own, which means other companies connecting through Embedded Signup. Since the approval, that waits only on Wassel's own set-up ("Approval day" below) and one live pilot. A business on its own accounts needs no App Review, so the manual connection can be tested on the test number.

Meta says some webhooks are not sent while an app is in development mode, without saying which; publishing the app on 2026-11-22 took it out of development mode. Live inbound delivery on a connected company's number still needs verification (the pilot in issue #2).

## How a company's messages reach its own deployment

One Meta app serves every company, and the app has one default callback URL. The onboarding code calls `POST /<WABA_ID>/subscribed_apps` with `override_callback_uri` set to this company's `APP_ORIGIN + '/api/webhook/whatsapp-cloud'` and `verify_token` set to `APP_WA_CLOUD_VERIFY_TOKEN`. So each company's account is pointed at its own deployment, and a company never receives another company's messages. The override covers messages and statuses. Template status and account updates go to the app's default URL, so the template manager also polls the company's own account.

## What is built

### Step 1: the connection

- **Registry.** An official line is a row of `app_whatsapp_connections` with `provider = 'meta_cloud'`, and its Meta number is a row of `app_whatsapp_cloud_lines` (migration `20261103210000_whatsapp_official_lines.sql`). `app_whatsapp_cloud_line_save` adds or edits one (Technical `connections.manage`). It is opened with `app_whatsapp_pairing_set`, like any line. `POST /api/whatsapp/cloud-line` asks Meta about the number with that line's token and, only when Meta's number is the registered phone, calls `app_whatsapp_cloud_line_activate`. The gateway's own draft save and activation refuse an official line, and its Settings panel lists gateway lines only.
- **Receiving.** `/api/webhook/whatsapp-cloud` answers Meta's subscription check, verifies `X-Hub-Signature-256` over the raw body, and files each message through the gateway's own ingest (`chat_messages`, the conversation record, ad attribution, the sales intake). Receipts move the ack forward; a failure keeps Meta's reason in `meta.send_error`. What cannot be filed goes to `haberchat_webhook_dlq` with a reason, and a failed write answers 503 so Meta retries. A message seen for the first time then goes to opt-out words and flows; neither can fail the filing.
- **Sending.** `sendMessage` and `sendOnLine` (`api/_lib/whatsappGateway.ts`) hand an official line's sends to `api/_lib/whatsappCloud/send.ts`: text, files, templates, reply buttons and lists. Meta's refusals become plain answers, and a line refusal marks the line down.
- **Guards.** `whatsappCloudPathEnabled` opens each route with its own switch. `permitsWhatsAppCloud` allows only the documented Graph edges and media host, and `permitsWhatsAppCloudLine` asks the registry that the number or account belongs to an open line. The Meta write guard lets these through. The access check lists the webhook as signed by Meta, and the timer as a service needing its own secret.

### Step 2: the inbox on an official line

Above the composer (`src/pages/WhatsAppCloud/OfficialChatBar.tsx`): how long free-form replies remain, **Send a template** once that window has closed, conversation tags, and a running flow with **Stop**, or **Start a flow** for flows set to be started by a person. Opening the conversation marks the customer's latest message read. A received file is named `wc_<Meta's id>` and fetched through `/api/whatsapp/cloud-media`, which downloads it once and keeps a copy in storage. A failed message shows Meta's reason in words. Settings → WhatsApp → **Official lines** adds, opens, checks and pauses lines.

### Step 3: templates

Settings → WhatsApp → **Templates** (`templates.manage`): the account's templates with Meta's review status, a form that submits a new one and delete. The copy lives in `app_whatsapp_templates`; `/api/whatsapp/cloud-templates` refreshes it from Meta, and the timer re-reads accounts with templates still in review.

### Step 4: tags

Settings → WhatsApp → **Tags** (`tags.manage`); tagging in the inbox (`conversations.tag`). `app_whatsapp_chat_tags` is read and written through the conversation's own row security, so a tag never shows a customer the person cannot open. Flows tag through the service role.

### Step 5: broadcasts

Settings → WhatsApp → **Broadcasts** (moved from the Sales workspace in Sales V1 S0.3; `broadcasts.view`, `broadcasts.send`): one approved template to conversations holding any of the chosen tags and none of the excluded ones, optionally only customers who wrote within some days. There is no "everyone". Scheduling runs as the sender, so the audience is frozen as they see it, minus opt-outs. The timer claims recipients in batches, sends, keeps Meta's message id, and receipts move each recipient forward. Stop words record an opt-out for every chat of that customer and confirm it once; a start word undoes it. The gateway's lines do the same whoever has the chat (`api/_lib/whatsappStop.ts`, migration `20261214100100_whatsapp_stop_everywhere.sql`). A retired client is left out of the audience, and one retired before the send is skipped when the broadcast is due (migration `20261213170000_whatsapp_broadcasts_skip_retired.sql`).

Below the list, **Paid messages at Meta this month** (`BroadcastSpendCard.tsx`) reads `app_whatsapp_broadcast_spend_month` (migration `20261112701200_whatsapp_broadcast_spend.sql`; Sales `broadcasts.view` or `broadcasts.send`, the people on this screen). It returns company totals over the official lines only, never a line, a customer or a message: each Meta message counted once (Meta prices several statuses of one message), in the Riyadh month, paid messages by category (marketing first), the free ones (customer replies and every `free_*` type) and those Meta has not priced yet. Per-line usage stays behind Technical `whatsapp.usage.view`. The card says "Meta charges your card directly … Wassel holds no amount and charges nothing for broadcasts", and **Card and invoices at Meta** links each WhatsApp account to `https://business.facebook.com/billing_hub/payment_settings/?asset_id=<WABA id>` in a new tab (`noopener`). The money amount is on Meta's invoice. The cost review links to the same page ("Check the card at Meta before sending") and says Meta does not deliver marketing messages without a working card. Both are hidden while `walletMetaBillingEnabled` is on. The `billing_hub` path and its `asset_id` come from vendor help pages, as for ad accounts (`docs/marketing/platforms/meta.md` 9.5): **not confirmed** in Meta's developer docs; check it on the test account. Meta documents no pop-up for a WhatsApp account's payment method, so this is a link, not `FB.ui`.

Before scheduling, the screen saves the draft and asks `/api/whatsapp/cloud-broadcast` for an estimate. The database counts recipients and returns two prices; the server shows one by `basis`. **Route 3 (default), `meta_list`:** Meta's list rate, the price list's recorded USD cost for `whatsapp_official_marketing` × `usd_to_sar`, **with no Wassel margin or discount** (`meta_price_sar`, `meta_total_sar`), shown as "About, at Meta's list rate … ≈ …; the final amount is on Meta's invoice, in Meta's currency". With no recorded USD rate the screen shows the count only and links to Meta's price list. **The recorded USD 0.05 is a placeholder** from the wallet seed (`20261112100001`), not Saudi Arabia's published marketing rate: set the real rate in the price list (HQ) before relying on the figure. **Route 1, `wallet`:** Wassel's wallet price (`price_for`, margin included), which the hold uses: `count × price_sar = total_sar`, or **Estimate unavailable**. No price is invented. **Review cost** does not schedule; **Confirm schedule** is a separate action.

With the default route 3, an unavailable estimate does not stop scheduling: the customer's card pays Meta, and no Wassel wallet hold is opened. With `walletMetaBillingEnabled` deliberately on, scheduling requires a readable estimate and calls `app_wallet_hold_open('whatsapp_official_marketing', total, 'wa_bcast:<broadcast id>')`. A refused hold (`ok=false`) refuses the broadcast. Failed scheduling releases its hold. Final settlement uses actual completed pricing records and waits for both terminal recipient states and wallet completion, regardless of their arrival order. Failed and skipped recipients need no pricing event. This route-1 path is opt-in only. If the hold closes before every message is priced (it expired or was released), `20261112701000_whatsapp_broadcast_settle_late.sql` counts the wallet's `hold_closed`, `already` and `below_previous_sar` answers as settled, records a message priced after that as plain usage (`app_whatsapp_cloud_usage_unhold`, then `app_meter_record` under `<Meta message id>:late` with no hold), and never lets settlement fail a recipient status update. A deferred settlement is recorded on the broadcast (`wallet_settle_error`, `wallet_settle_attempted_at`) and retried by `app_whatsapp_cloud_settle_deferred` after every later wallet entry. The hold total counts each message once, because Meta prices sent, delivered and read separately and the wallet answers each with the same charge. Built to the published wallet contract, exercised on PGlite, not observed with a live wallet.

### Step 6: flows

Settings → WhatsApp → **Flows** (moved from the Sales workspace in Sales V1 S0.3; `automations.view`, `automations.manage`): a canvas builder with steps for messages, reply buttons, menu lists, questions, pictures/files, conditions, tags, waits, approved templates, remembering a value, handing to a person, and ending. Triggers include keywords, the first message, a default reply with cooldown, an ad, a template button, or a person. The engine is shared with the builder's checks; switching a flow on runs the same checks. The runner keeps one leased live run per customer per line, sends each step and records it in the inbox; a person's message, or pausing the flow, stops it. A retired client's run also ends when its next timed step is due; if they write, they are still answered. A customer's stop ends every run that started before it, also between two messages; a flow they start afterwards runs on.

### Step 7: ads

A Click-to-WhatsApp message keeps its ad in `meta.ad` and creates the lead as on the gateway. A flow can start from any ad or chosen ads, picked by name from the ads the app knows or by id.

### Step 8: Facebook sign-up and coexistence

`src/lib/whatsappCloud/signup.ts` loads **only** `https://connect.facebook.net/en_US/sdk.js`, lazily after a click on **Connect with Facebook**. The import alone does nothing. The click requires `signupEnabled`, Technical `whatsapp.official.connect`, and both public configuration values `VITE_WA_CLOUD_APP_ID` and `VITE_WA_CLOUD_CONFIG_ID`. `withWhatsAppCloudSdk` opens the browser network permit only for that exact address, and closes it afterwards. That permit belongs to the browser's `fetch` guard (`src/lib/isolation/browser.ts`). The SDK itself arrives as a `<script>` tag, which that guard does not see, and there is no Content-Security-Policy. So what actually keeps the SDK away is the click path above (switch, permission, configuration). The SDK never loads on another screen or while sign-up is off; the button retains **Official sign-up opens after Meta's approval.** while disabled.

`FB.init` uses v27.0. `FB.login` uses `response_type: 'code'`, `override_default_response_type: true`, `config_id` and `extras.setup`. The optional `extras.featureType: 'whatsapp_business_app_onboarding'` is sent only when `coexistenceEnabled` is on and the person chose **Keep using WhatsApp Business on your phone**. The message listener follows Meta's documented `event.origin.endsWith('facebook.com')` and `data.type === 'WA_EMBEDDED_SIGNUP'` rules. It handles `FINISH`, `FINISH_ONLY_WABA`, `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, `FINISH_GRANT_ONLY_API_ACCESS`, `CANCEL` and `ERROR`.

Only a finished result with a code, WABA id, phone number id and business id is exchanged. A WABA-only finish is not treated as a connected number. The 30-second deadline starts after code issuance, not while the person is still choosing in the popup. The code goes at once to `POST /api/whatsapp/cloud-signup`; it is not stored in browser storage or rendered. The route checks `whatsapp.official.connect` again and calls the same preparation RPC with the caller's scoped client.

The server sends only `{code, waba_id, phone_number_id}` to `APP_WHATSAPP_CONTROL_URL + '/v1/cloud-signup/exchange'`, with `x-wassel-company` set to this deployment's `APP_ORIGIN` and signed using `APP_WHATSAPP_LINE_SERVICE_KEY`: `x-wassel-signature` is HMAC-SHA256 over `<x-wassel-timestamp>.<raw body>`. `permitsWhatsAppCloudSignup` permits that one HTTPS address, path and POST only while sign-up is enabled. A returned token is never included in the browser response or logs.

**The exchange service (Sales V1 S2, 2026-11-16).** wd-control's Edge Function `cloud-signup` (`control/supabase/functions/cloud-signup/`: `exchange.mjs` holds all logic, `index.ts` only wires Deno, the registry and Vault). It holds the Wassel Messaging app secret; company deployments never need it for sign-up.
- It finds the company by its registered `fleet_companies.origin` from `x-wassel-company`, reads that company's signing key from wd-control's Vault as `line_service/<slug>` (through `public.cloud_signup_company_key`, service role only and `line_service/` names only, control migration `20261128120000`, because Supabase's API serves only `public` and refuses `control_private` with 406; the same value as the company's `APP_WHATSAPP_LINE_SERVICE_KEY`, copied there by `scripts/fleet/whatsapp-signup-key.mjs`), and checks the signature in a five-minute window. Unknown, inactive or keyless companies and bad signatures all answer 401 with no detail, before Meta is called.
- It takes exactly `{code, waba_id, phone_number_id}` (at most 4 KB), then makes Meta's documented exchange: `GET https://graph.facebook.com/v27.0/oauth/access_token?client_id=<META_APP_ID>&client_secret=<META_APP_SECRET>&code=<code>` (provider spec section 2), no redirects, 10 seconds.
- It answers `{access_token, token_type, waba_id, phone_number_id}` once, `Cache-Control: no-store`, server to server. The company stores the token at once in **its own Vault** (`app_whatsapp_cloud_token_store`), so the browser only ever sees the line's ids. wd-control stores nothing: no code, no token and no company credential (it never holds a company's service key, so it cannot write a company's Vault itself; the token passes through it once). Its log line carries the company slug, the two Meta ids and Meta's error code only.
- Meta's refusal answers 502 with Meta's numeric error code; no answer in time 504; missing `META_APP_ID`/`META_APP_SECRET` 503; switch `CLOUD_SIGNUP_EXCHANGE_ENABLED` not `true` 503.
- `GET …/v1/cloud-signup/health`, signed over an empty body, answers a verified company with `{exchange_enabled, meta_app_id, meta_app_secret}` as true/false and `company_key: 'verified'`. A verified answer proves both sides hold the same key without showing it.
- Supabase serves it at `https://<wd-control ref>.supabase.co/functions/v1/cloud-signup/…`, so a company's `APP_WHATSAPP_CONTROL_URL` is `https://<wd-control ref>.supabase.co/functions` (a base address with a short path prefix is accepted; the guard compares the whole URL). Deploy it with `--no-verify-jwt`: companies hold no wd-control session; the HMAC is the authentication.
- Tests: `node --test control/supabase/functions/cloud-signup/exchange.node.mjs` (the service against fakes of Meta's documented answers) and `api/_lib/whatsappCloud/signupControl.test.ts` (the company's real signer against the real handler). **Built to Meta's published spec; deployed to wd-control on 2026-11-28 (version 1, JWT check off); the exchange itself is not yet observed live.** Not done: checking the returned token against the WABA (Meta's `debug_token` is not in the provider spec), and a one-use record of codes (Meta's code is single use; the five-minute signature window limits replay).

After the exchange, onboarding subscribes the WABA as above, then registers an ordinary number with `messaging_product: 'whatsapp'` and a server-generated six-digit PIN. `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` skips registration. Token and PIN each get a line-specific Vault name, set on `app_whatsapp_cloud_lines`; secret-name columns are not browser-selectable. Documented registration failures, including `133016` and its 72-hour pause, leave the line inactive with an Arabic/English `signup_error`. The final number check and activation reuse `activateCloudLine`, not a second activation path.

Route-1 credit-line attachment is a `NOT_ENABLED` stub behind `walletMetaBillingEnabled`; the default route 3 performs no such call.

### Step 9: a token for each line

`tokenForLine(line)` reads `app_whatsapp_cloud_token_read(line.id)` through the service role when `token_secret_name` is present. Sending, activation, media, templates and onboarding use this one resolver. A secret name on one line cannot select another line's secret. The deployment fallback `APP_WA_CLOUD_TOKEN` applies only when `token_secret_name` is null, preserving today's test company. Tokens never become browser line fields.

### Step 10: Meta usage and the monthly Wassel fee

The cloud webhook reads `statuses[].pricing.pricing_model`, `pricing.type`, `pricing.category`, and the deprecated `pricing.billable` into `app_whatsapp_usage_events`. The unique key is `(message_id, status)`, so retrying the same receipt does not increment usage twice. `regular` is billable; every documented `free_*` type is not. The deprecated flag is kept as provider evidence, not used to decide a charge. An undocumented type is recorded defensively with unknown billability.

Known category meters are `whatsapp_official_marketing`, `whatsapp_official_utility`, `whatsapp_official_authentication`, and `whatsapp_official_service`. Other categories remain usage facts without a wallet meter. The associated chat message's `send_source` is copied to the usage event so statements can separate `agent` sends.

`usageMeteringEnabled: true` means local recording only. While `walletMetaBillingEnabled: false`, no wallet metering call is made. Only with that switch on does a billable receipt call `app_meter_record(meter, 1, '<Meta message id>')` through the SQL adapter, with the broadcast hold ref where one exists.

Activating a line calls the adapter's `wa_subscription_activate('whatsapp_line_official', 'wa_line:<cloud line id>')`. Deleting it, or setting it inactive and closed (a permanent pause), calls `wa_subscription_end` with the same reference. A temporary pause leaves the subscription alone, and repeat activation is idempotent. The adapter is a no-op where the wallet functions are not installed; a wallet failure warns but never takes a working line down.

### Step 11: customers whose phone number is hidden

Meta's documented `contacts[].user_id` / `messages[].from_user_id` example, without `wa_id` or `from`, creates a `bsuid:<user_id>` conversation rather than entering the dead-letter queue. Its message has `from_phone: null`, its chat record has no phone, and it does not create a phone-based sales lead. Phone-addressed conversations retain their existing identity.

Replies to that existing conversation use `{recipient_type: 'individual', recipient: '<BSUID>'}` without `to`. The caller must be able to see the existing conversation and hold `conversations.send`; knowing a raw BSUID never starts a conversation. Outbound history stores `to_phone: null`, not the BSUID as a phone. Flows, broadcasts, automation and recipient constraints accept the same thread form.

The sign-up, Vault, control-plane, metering, wallet and hidden-number additions are **built to the published spec, not observed live**.

### The timer

`app-whatsapp-cloud-tick` calls `POST /api/whatsapp/cloud-tick` every minute, only while flow steps, broadcast messages, template reads (`app_whatsapp_templates_due_accounts`, migration `20261222400000`) or line-health reads are due and the company's vault holds `app_origin` and `whatsapp_cloud_tick_secret`. New companies and each fleet rollout set that secret and the deployment's matching variable as a standard step (`scripts/fleet/lib/cloudTick.mjs`, `docs/fleet/releases.md`). The route needs the same secret as `APP_WA_CLOUD_TICK_SECRET`. The W5 migrations do not replace `app_whatsapp_cloud_due`.

### Seeing the screens without a database

`whatsapp-official-preview.html` (`src/dev/whatsappOfficialPreview.tsx`) draws the platform screens with sample data: run `npm run dev` and open `/whatsapp-official-preview.html`. Its in-memory backend does not reach Meta or a database. The disabled sign-up state is also covered by server-side render tests; the real SDK requires the switch and both public values.

## Permissions

| Key | What it allows | Seeded to |
| --- | --- | --- |
| Technical `whatsapp.official.connect` | Connect an official WhatsApp line / «ربط واتساب الرسمي» | roles that held `connections.manage` |
| Sales `conversations.tag` | Tag conversations | roles that send messages |
| Sales `tags.manage` | Create, rename and delete tags | roles that assign lines |
| Sales `templates.manage` | Create and delete templates | roles that assign lines |
| Sales `automations.view` / `automations.manage` | See flows; build and switch them on | roles that assign lines |
| Sales `broadcasts.view` / `broadcasts.send` | See broadcasts; review cost, prepare and send them | roles that assign lines |

Settings → WhatsApp opens for holders of its existing grant (`settings_whatsapp`). Someone with only one feature permission also needs the relevant page grant. The browser hides unavailable controls; the API and database enforce the permission.

## Switches and environment

| Switch (`whatsappCloudCapability`) | Default | Opens |
| --- | --- | --- |
| `inboundEnabled` | on for the existing test path | the webhook; checking a line |
| `sendingEnabled` | on for the existing test path | replies, templates from the inbox, read receipts |
| `templateSendingEnabled` | on for the existing test path | sending templates (inbox, broadcasts, flows) |
| `mediaEnabled` | on for the existing test path | received files, sending files |
| `templateManagementEnabled` | on for the existing test path | creating, deleting and refreshing templates |
| `flowsEnabled` | on for the existing test path | flows (also needs sending) |
| `broadcastsEnabled` | on for the existing test path | broadcasts (also needs sending and template sending) |
| `signupEnabled` | **on** (with `officialSignupEnabled`) | SDK loading, `/api/whatsapp/cloud-signup`, the one control-plane exchange, WABA subscription and number registration |
| `coexistenceEnabled` | **off** | the opt-in Business-app onboarding feature, only after the person chooses it; while off, the server refuses its finish event (`FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`) with 409 before preparing anything (`onboard.ts`) |
| `usageMeteringEnabled` | **on** | local, idempotent provider usage recording; no network or wallet call by itself |
| `walletMetaBillingEnabled` | **off** | route-1 wallet metering and broadcast holds; route 3 remains the default |

| Variable, per company deployment | What it is |
| --- | --- |
| `VITE_WA_CLOUD_APP_ID` | Public Meta app id used by the opt-in sign-up SDK |
| `VITE_WA_CLOUD_CONFIG_ID` | Public Embedded Signup configuration id |
| `APP_WHATSAPP_CONTROL_URL` | HTTPS base of the exchange service (origin, or origin plus a short path such as `/functions`); only `<base>/v1/cloud-signup/exchange` (POST, sign-up on) and `<base>/v1/cloud-signup/health` (GET, readiness) are permitted |
| `APP_WHATSAPP_LINE_SERVICE_KEY` | Existing line-service signing key, reused for the signed control-plane exchange |
| `APP_WA_CLOUD_APP_SECRET` | The Wassel Messaging app secret, for checking webhook signatures |
| `APP_WA_CLOUD_VERIFY_TOKEN` | The random value this deployment answers Meta's subscription check with |
| `APP_WA_CLOUD_TOKEN` | Legacy fallback only for an official line with no Vault token name |
| `APP_WA_CLOUD_TICK_SECRET` | The timer's secret, the same value as the vault's `whatsapp_cloud_tick_secret` |

## Migrations and remaining follow-ups

W5 adds exactly `20261112700600_whatsapp_cloud_signup.sql` and `20261112700700_whatsapp_cloud_bsuid_threads.sql`. They are additive and replayable, and their new RPCs call an optional `whatsapp_official` module gate through a helper that treats an absent module hook as enabled. They were exercised on a synthetic database with Vault and wallet stubs. **Applied to the test company** on 2026-11-12 (release `connector-2026-11-12T02:16:08.711Z-924688ca1dc0`; ledger hashes match the files, checked 2026-11-16). They stay inert while `signupEnabled` is false. It is on in code since 2026-11-28: the test company follows `main`, and other companies get it only when `release` moves and their own sign-up values are set.

Still to do: live Meta onboarding validation (one pilot business; App Review itself was approved on 2026-11-17). **Retrying a sign-up (fixed 2026-11-28, migration `20261128150000`, applied to the test company):**
- **Secrets:** a retry reuses the failed line's id, and each line's secrets are named by that id. Vault keeps one secret per name, so `app_private.whatsapp_cloud_secret_store` now replaces an existing secret (`vault.update_secret`) instead of creating a duplicate. The sign-up test Vault refuses duplicate names as Supabase's does; it used to upsert, which hid this.
- **PIN:** a retry reuses the stored PIN (`app_whatsapp_cloud_pin_read`, service role only). If an earlier attempt's registration reached Meta, Meta keeps that PIN as the number's two-step PIN and refuses a new one (133005).
- **Cut-off attempts:** `app_whatsapp_cloud_signup_begin` also takes over a line stuck in progress (exchanging, subscribing, registering, verifying) that has not moved for 10 minutes; active and manual lines never. A line already receiving messages is never taken over, even if its last state write was lost. The exchange (12 s), subscribe and register (10 s each) have time limits, so most hangs end as a failure that can be retried at once. Activation's number check has none, and the sum can still pass the edge runtime's roughly 25 s; the 10-minute takeover covers that.
- **Two-step PIN already set (133005):** the number already has its own PIN, and there is nowhere to type it in. The message now says to turn two-step verification off for the number in WhatsApp Manager, then start again. Also still to do: real Vault integration, real wallet/price-list validation, and assigning a conversation from the flow builder. The exchange service on wd-control passed the test company's readiness check on 2026-11-28. The existing official connection was retested the same day: one message in and one reply out on the test number (see "Release to the test company"). Graph `v27.0` is retained because it is the current version in `docs/whatsapp/providers/meta-whatsapp.md`. The official webhook queues filed messages for the assistant, but the assistant's own switches still decide whether it answers.

## Release to the test company (existing manual connection, 2026-11-03)

1. Done: migrations `20261103210000`, `20261103210100` and `20261103210200` applied to the test company under the release lock (release `20261103-official-whatsapp-532ad36`).
2. Done: the four original variables in the test company's Vercel project and `whatsapp_cloud_tick_secret` in its vault, next to `app_origin`.
3. Done: a reviewed change switched the original connection parts on.
4. Point Meta's app (or the test account's override) at the test deployment's `/api/webhook/whatsapp-cloud` with the verify token, and subscribe to `messages`. **Done only on 2026-11-28.** The app's callback was set and verified, with `messages` subscribed. But Meta sends an account's events only to apps subscribed to that account, and the test account `1439883334198119` had only Meta's own test viewer ("WA DevX Webhook Events 1P App"), so no message had ever reached the test company. It was subscribed with `POST /v27.0/1439883334198119/subscribed_apps` and no override, so the app's callback is used. The next message reached the test company two seconds after it was sent.
5. Add the test number in Settings → WhatsApp → Official lines, open it, and check it with Meta. Done 2026-11-04 (line `app_official`) and corrected 2026-11-28:
   - Its WhatsApp account id was `1444133197851144` and is now `1439883334198119` (pause, edit, save, open, check with Meta).
   - The line has no Vault token, so it uses the deployment's legacy `APP_WA_CLOUD_TOKEN`. The 2026-11-03 token could read the number but not send for the test account (Meta error 10, "Viewer cannot access the provided Paid Message Account"). On 2026-11-28 it was replaced with Meta's temporary test token. That token lasts about a day; after it, this line needs a lasting token or retirement.
   - Retest 2026-11-28: one message in, one reply out, delivered and read.

These old release notes do not claim that W5 is released. Enabling Embedded Signup or wallet-paid Meta billing is a new reviewed capability change, not a side effect of deploying these files.

## Readiness check

Settings → WhatsApp → Official lines shows **Ready for official sign-up?** (`OfficialReadinessCard.tsx`) to holders of Technical `whatsapp.official.connect`, the people who press Connect with Facebook. It reads `GET /api/whatsapp/cloud-line?view=readiness` (`api/_lib/whatsappCloud/readiness.ts`; the same permission is checked there). It changes nothing and names settings without showing a value:

| Item | Ready when |
| --- | --- |
| The three secrets | `APP_WA_CLOUD_APP_SECRET`, `APP_WA_CLOUD_VERIFY_TOKEN`, `APP_WHATSAPP_LINE_SERVICE_KEY` are set on this deployment |
| Public ids and address | `VITE_WA_CLOUD_APP_ID` and `VITE_WA_CLOUD_CONFIG_ID` are numeric, `APP_WHATSAPP_CONTROL_URL` is a valid HTTPS base, `APP_ORIGIN` is set |
| Exchange service | one signed GET to its health address answers, accepts this company's key, has `META_APP_ID` and `META_APP_SECRET`, and its exchange switch is on (reachable with the switch off shows **Waiting**; while this company's own settings are missing it shows **Waiting** without repeating them and is not counted) |
| Meta's webhook check | the webhook's own subscription answer echoes a fresh challenge with the verify token, receiving is on, and the callback address fits Meta's 200 characters |
| Database changes | `app_health()` lists both sign-up files (needs Technical `health.view`); without it, the first file is confirmed by its columns and the second shows as not confirmed |
| Sign-up switch | `signupEnabled` and `officialSignupEnabled` are both on (the last step; **Waiting** until then) |

"Ready to switch on" means every item but the switch is ready. The health GET is a new outbound request: `permitsWhatsAppCloudSignupHealth` allows only GET `<APP_WHATSAPP_CONTROL_URL>/v1/cloud-signup/health`, carries no customer data, and works while sign-up is off. Local preview: `whatsapp-official-s2-preview.html` (`?state=waiting|ready|failed`, `?screen=broadcasts`, `?use=off`, `?lang=en`); rendered check `node scripts/product/rendered/whatsapp-official-s2.mjs`.

## Approval day (owner runbook)

Two stages. Nobody types a secret into chat, code or an SQL editor.

**Status (2026-11-28):** Meta approved App Review on 2026-11-17 (submitted 2026-11-01), and the app was published on 2026-11-22 ([issue #2](https://github.com/wasselre/wassel-developers/issues/2)), so step 6 of stage 1 is no longer needed. On the test company on 2026-11-28:

- Step 1, the secrets were entered: the test company's Vercel `APP_WHATSAPP_CONTROL_URL` and a new test-only `APP_WHATSAPP_LINE_SERVICE_KEY` (the test company never had a line-service key, so there was none to reuse), and on wd-control `META_APP_ID`, `META_APP_SECRET`, `CLOUD_SIGNUP_EXCHANGE_ENABLED=true` and the Vault secret `line_service/test`.
- Step 2, `cloud-signup` was deployed to wd-control (version 1, JWT check off).
- Step 3, `https://test.app.wassel.re/` was added to the Meta app's allowed domains for the JavaScript SDK and its valid OAuth redirect URIs.
- Step 4, the readiness check ran. Its exchange row failed because the deployment's global egress guard refused the signed health GET; the change "WhatsApp readiness: let the exchange-service health GET through the global egress guard" fixes that. Check again once it is deployed, then step 5 and stage 2.
- Step 4 again, after that fix reached the test company: the signed health GET now reached wd-control, which answered 503. The function found the company (its registry read answered 200), but its Vault read went to `control_private` through Supabase's API, which serves only `public` (PostgREST 406). Control migration `20261128120000_cloud_signup_company_key.sql` adds the service-role-only wrapper the function now calls; apply it to wd-control, redeploy `cloud-signup`, then check again.
- Then, the same day: the migration was applied to wd-control (grants checked: `postgres` and `service_role` only), and `cloud-signup` was redeployed as version 2. At 07:09 UTC the readiness check showed every item but the switch **Ready**. The existing official connection was then retested, one message each way (see "Release to the test company").
- Step 5, the switch, went to `main` with this note on 2026-11-28, with the owner's go. Stage 2 (other companies) still waits for the pilot.

**The three secrets.**

| Secret | Where it goes |
| --- | --- |
| 1. Wassel Messaging **app secret** (Meta App Dashboard → App settings → Basic) | wd-control Edge Function secret `META_APP_SECRET`, and the company's Vercel `APP_WA_CLOUD_APP_SECRET` (the test company has had it since 2026-11-03) |
| 2. **Line-service signing key** | the company's Vercel `APP_WHATSAPP_LINE_SERVICE_KEY`, and wd-control's Vault as `line_service/<company slug>`, which only the exchange service reads. **Reuse the company's existing key from the fleet secret store** (`whatsappLineServiceKey`, set by the WhatsApp onboarding step): a new value would break that company's line orders and callbacks. Copy it into wd-control with `FLEET_ALLOW_PROVIDER_WRITES=1 FLEET_CONTROL_REF=<wd-control ref> node scripts/fleet/whatsapp-signup-key.mjs --slug <slug> --apply` (dry run without `--apply`; it never prints the value and never makes a new key). The control line service finds its key through each company's own `key_secret_name`, not this name. |
| 3. **Webhook verify token** (a random value) | the company's Vercel `APP_WA_CLOUD_VERIFY_TOKEN` (the test company has it) |

### Stage 1: the test company (Wassel admins and testers only)

1. **Enter the secrets** above. Also set wd-control function secrets `META_APP_ID=1763285098117044` and `CLOUD_SIGNUP_EXCHANGE_ENABLED=true`, and the test company's Vercel `APP_WHATSAPP_CONTROL_URL=https://<wd-control ref>.supabase.co/functions`, `VITE_WA_CLOUD_APP_ID`, `VITE_WA_CLOUD_CONFIG_ID` (Meta App Dashboard → WhatsApp → Embedded Signup → configuration id). Check that the test company's row in wd-control `fleet_companies` has its exact `origin` (its `APP_ORIGIN`). Redeploy the test company so new variables are read.
2. **Deploy the exchange service** to wd-control (a separate owner go; it writes to wd-control). Once per wd-control, first apply control migration `control/supabase/migrations/20261128120000_cloud_signup_company_key.sql` (the function's only way to read a company's key). wd-control keeps no migration history, so check it by hand: `SELECT proacl FROM pg_proc WHERE proname = 'cloud_signup_company_key'` must return `{postgres=X/postgres,service_role=X/postgres}`. If the readiness check still gets 503 right after, reload the API's schema cache with `NOTIFY pgrst, 'reload schema';`: a stale cache looks exactly like the missing function. Then load the function on Control's stack: since Switch 1a, bundle Control's functions with `node scripts/fleet/stack-functions.mjs --control` and load them with the stack's install step (docs/hq/dev-space.md), never the Supabase CLI's functions deploy while `scripts/jobs/control-binding.json` says moved (`index.ts`, `exchange.mjs`).
3. **Meta dashboard settings** for app Wassel Messaging: Business Verification done and the app a Tech Provider; Facebook Login for Business → Client OAuth settings → **Login with JavaScript SDK: Yes**, and the test company's origin under **Allowed domains for the JavaScript SDK** and **Valid OAuth redirect URIs**; App settings → privacy policy URL, data-deletion URL and app icon.
4. **Run the readiness check**: Settings → WhatsApp → Official lines → **Ready for official sign-up?** Every item but the switch must say **Ready**. Fix what it names, then **Check again**.
5. **Switch sign-up on for the test company**: a reviewed code change sets `signupEnabled: true` in `src/lib/isolation/whatsappCloud.ts` and `officialSignupEnabled: true` in `config/whatsapp-line-service.json`, shipped to `main` (the test company). Leave `coexistenceEnabled` and `walletMetaBillingEnabled` off. Other companies follow `release`, which only `rollout.mjs` moves, so they stay off.
6. **App Review**: done. Meta approved both permissions on 2026-11-17, so no screencast or submission is left.

### Stage 2: after the switch (Meta approved on 2026-11-17)

1. **Connect one client number** on the test company through Connect with Facebook, with a Meta user who has no role on the Wassel Messaging app ([issue #2](https://github.com/wasselre/wassel-developers/issues/2)), send and receive one message, and check that Meta's billing page asks for the client's own card. Record the result in this file. A failed attempt can be retried on the same number, with the same PIN; an attempt cut off mid-way can be retried after 10 minutes (migration `20261128150000`, 2026-11-28).
2. **Other companies**: per company, the three secrets (key copied with the script above), its origin in the Meta app's allowed domains, its `fleet_companies.origin`, then a reviewed `release` rollout that carries the switch.

**Know before any rollout (from the 2026-11-28 review):**
- `scripts/fleet/rollout.mjs` takes the current `main`, sign-up switch included, to every active and suspended company. Nothing in code makes Stage 2 wait for the pilot. Sign-up stays inert on a company until its own values are set (the readiness check lists them), but the button's slot and the readiness card change.
- The Meta app's default webhook callback points at the test company. A signed-up account's messages go to its own deployment through `override_callback_uri`. But template and account events that use the app's callback would reach the test company for other companies' accounts. Settle that before Stage 2.

**Rollback** at any point: set wd-control's `CLOUD_SIGNUP_EXCHANGE_ENABLED=false` (the exchange answers 503 at once, no Meta call) and revert the switch change (`signupEnabled`, `officialSignupEnabled` back to false). Lines already connected keep working; their tokens stay in each company's Vault.

The live test of the manual connection with a real phone (steps 4 and 5 of "Release to the test company" above) was done on 2026-11-28: one message in, one reply out, delivered and read.
