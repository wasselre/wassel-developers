# Calling connection

The server and database foundation supports one non-archived, company-owned phone connection. Hatif receives completed-call webhooks, retries private recordings, maps phone staff and optionally syncs client names. Maqsam uses the same connection and call-ingest path for polling, recordings and dialer adapters. Settings → Calling provides the bilingual wizard, staff mapping, health, transcription handoff and guarded wallet accounting. Changing provider means removing the existing connection and connecting the other provider.

**Everything is off.** `config/telephony.json` has `enabled: false` and both providers disabled. No deployment, migration application, scheduler activation, provider capability change or live provider call is part of this work. The interface remains hidden until its service is enabled and the caller has the required permission.

The provider evidence, payload examples and unverified behavior are in [Hatif's specification](calling/providers/hatif.md) and [Maqsam's specification](calling/providers/maqsam.md). Those documents distinguish published contracts from observed behavior; synthetic tests do not establish live delivery.

## Switches and network boundary

- `telephony.enabled` opens `/api/telephony/connection`. `telephony.providers.hatif.enabled` and `telephony.providers.maqsam.enabled` select a provider. All start false.
- Each calling Edge Function additionally requires `TELEPHONY_ENABLED=true`. Maqsam retains its `MAQSAM_*_ENABLED` switches and manifests.
- Hatif server traffic goes only to `https://api.voxa.sa`, on the explicit paths in `supabase/functions/_shared/hatif.ts` and `api/_lib/telephony/egress.ts`. Requests time out and refuse redirects.
- A Maqsam connection stores its own `https://api.<account-middle>.maqsam.com` origin. The portal is derived by replacing `api.` with `portal.`; no account origin is held in shared configuration. API, autologin and recording paths remain allowlisted, and server egress asks the service-only stored-origin RPC before every request.
- Status and mapping responses contain no decrypted credentials. Server/Edge credential decryption is service-role-only. Browser roles cannot execute the connection-mutating RPC: the API reads the caller's actor ID, checks workspace permission, and invokes the service-only authorized mutation.

- `telephony.partnerOnboarding.enabled` (default **false**) opens the onboarding flow, `POST /api/telephony/connection?flow=onboarding` (the same entry point, so no new API route), and only together with `telephony.enabled`; while off that flow answers 503 `CAPABILITY_DISABLED`. The live Hatif Partner adapter additionally needs server env `HATIF_PARTNER_ENABLED=true`, `HATIF_PARTNER_CLIENT_ID` and `HATIF_PARTNER_CLIENT_SECRET` (Wassel's partner key from `partners.hatif.io`), and `partnerOnboarding.industryCode` set to Hatif's real-estate industry code. None of these exists yet. See "Automatic Hatif onboarding" below.

Turning on a switch is a separate reviewed capability and release action. It does not create a provider workspace, issue credentials, configure a webhook, enable paid calls or prove microphone/audio behavior.

## Permissions

The migration adds these Technical workspace permissions, in Arabic and English, and seeds them to roles that already hold `connections.manage`:

| Key | Arabic | English | Controls |
| --- | --- | --- | --- |
| `calls.connection_manage` | إدارة ربط الاتصال | Manage the phone connection | Create, check, pause, resume, archive, credentials, channels and webhook keys |
| `calls.agents_map` | ربط موظفي الاتصال بالمستخدمين | Link phone staff to users | Read the narrow staff view; confirm or choose app-user mappings |
| `calls.contact_sync_manage` | مزامنة أسماء العملاء مع نظام الهاتف | Sync client names to the phone system | Change the client-name sync setting |
| `calls.transcription_manage` | تفريغ المكالمات بالذكاء الاصطناعي | Transcribe calls with AI | Change the own-transcription setting |

Migration `20261116200000_calling_hatif_onboarding.sql` adds four more Technical permissions for automatic Hatif onboarding, seeded to roles that hold `calls.connection_manage`. Their keys sit under `calls.connection_manage.` so the module map's existing `calling` prefix owns them:

| Key | Arabic | English | Controls |
| --- | --- | --- | --- |
| `calls.connection_manage.hatif_register` | فتح حساب هاتف: بيانات الشركة ورموز التحقق | Open a Hatif account: company details and verification codes | Company details, Hatif's terms, mobile and email codes, creating the account (the workspace key goes to Vault), cancelling before the account exists |
| `calls.connection_manage.hatif_plan` | اختيار باقة هاتف وفتح رابط الدفع | Choose the Hatif plan and open its payment link | Reading plans, choosing one, making the payment link, checking payment |
| `calls.connection_manage.hatif_number` | اختيار رقم هاتف | Choose the Hatif phone number | Listing available numbers and choosing one |
| `calls.connection_manage.hatif_contract` | فتح عقد هاتف ومتابعته | Open and follow the Hatif contract | Getting the activation (contract) link and checking the number's status |

`calls.recordings` and `calls.recordings_all` remain separate Sales permissions. Recording visibility also follows the existing task/call visibility rule. A Technical connection manager does not gain recording playback.

The page opens with `calls.connection_manage` **or** `calls.agents_map`. A mapping-only holder sees only staff mapping, not connection state, credentials, channels, options or provider actions. `agents_status` and `map_agent` return only connection ID, staff and name proposals. Direct URL access, the endpoint and database enforce these same boundaries; system-owner behavior follows the existing access rules.

## Data and functions

The eight Calling migrations are `20261112200000` through `20261112200700` in `supabase/migrations/`. Optional onboarding, editions, AI-worker and wallet objects may arrive separately: every integration checks for them and a blank database replays without them.

- `public.app_telephony_connections`: provider, lifecycle state, validated Maqsam origin, non-secret status and Vault secret **names**. A partial unique index permits only one non-archived connection in a company database. `test_started_at` marks the current provider check; `calling_live_period_id` identifies the current wallet subscription period.
- `public.app_telephony_channels`: provider channel identity, number, signing-key Vault name and webhook confirmation time.
- `public.app_telephony_agents`: provider identity/email/name and explicit app-user mapping. Exact email can map automatically. Normalized Arabic **or** English names are compared separately; only a name belonging to exactly one app user becomes a proposal, and `name_confirmed` repeats that rule. Inactive app users remain mappable.
- `public.app_calling_settings`: contact sync, own transcription and silent-hours threshold. Both optional behaviors default off.
- `public.call_logs.connection_id` and `provider_call_id`: the connection-owned idempotency key. `app_private.telephony_ingest_call` merges repeat/richer events without erasing intelligence or regressing terminal calls, writes the shared `phone_calls`/`call_logs` shape, matches clients by normalized phone and enters the existing capture pipeline. New provider staff are upserted from calls, and an unmapped provider name remains visible until mapped.
- `app_private.app_hatif_recording_queue`: the only recording-work table holding Hatif's provider recording URL. Claims are leased; expired downloads can be reclaimed. Completed audio becomes a normal Files attachment.
- `app_private.app_hatif_call_retries`: service-only normalized call payload after an authenticated Hatif delivery fails ingest. Recording URL is a separate restricted column, not embedded in the payload or browser-readable call. Claims are leased and failures back off. Three failed attempts surface Calling health. The tenth failure parks the row so it is no longer claimed or scheduled; another delivery does not automatically unpark it. A successful retry finishes by deleting the row.
- `app_private.app_hatif_contact_items`: desired/sent names, provider contact identity, sync state, backoff and parked numbers.
- `app_private.maqsam_auto_import.connection_id`: links the existing importer to the same connection and shared ingest path. A successful check enables it; pause and archive disable it. Its first window starts at the check time rather than 48 hours earlier. Calls before `test_started_at` ingest as history only in `client_link_only` mode, so they create no call-result/call-back tasks or missed-call apologies. Only a call at or after the check completes the test wait.

Vault names are derived from the connection UUID: `telephony/<id>/client_id`, `client_secret`, `webhook_secret`, and `telephony/<id>/channels/<channel-uuid>/signing_key`. Values never go into application table columns. Replacements use `vault.update_secret(id, value)`, not a raw Vault-table update. Status contains only whether secrets are saved and, at most, the client ID's last four characters.

## Connecting a provider

`POST /api/telephony/connection` accepts `create_draft`, `save_credentials`, `save_channel_signing_key`, `check`, `list_channels`, `list_agents`, `map_agent`, `pause`, `resume`, `archive`, `rotate_webhook_secret`, `status`, and `agents_status`. Mapping actions require `calls.agents_map`; the others require `calls.connection_manage`.

For Hatif:

1. Create the draft and save the workspace client ID and secret from Hatif **Settings → API Connect**. They are written to Vault, never returned by status.
2. Run `check`, which requests an OAuth client-credentials token with scope `VoxaAPI` and reads the phone channels. A provider outage, unreadable response or empty channel list offers another check without retyping saved keys; rejected keys return to the credential fields.
3. Paste signing keys for the channels in use. At least one channel must be signed; unused channels may remain unsigned and can be repaired from the live overview. Each key authenticates only its channel.
4. Configure Hatif's post-call **Call Completed** webhook on each channel at `/functions/v1/hatif-call/<connection-uuid>` on that company's Supabase project. HMAC is primary authentication. The overview retains the copyable address and per-channel repair form without changing live status.
5. Make an owner-approved test call. The first authenticated valid call moves `waiting_for_test_call` to `live` and confirms the named channel.
6. Read staff and confirm mappings. Live **Refresh staff and channels** repeats both provider reads and reports failures. New staff in call deliveries also appear for mapping.

If a channel has no saved signing key, an unsigned delivery can use `/hatif-call/<connection-uuid>/<url-secret>` as fallback. Once a channel has a key, a valid URL secret does not bypass its required HMAC. The URL secret is Vault-only; configuring this fallback is a server-side setup operation. The operations-only `rotate_webhook_secret` remains available through the endpoint but has no admin-screen button and never changes a live connection's status.

For Maqsam, create the draft with the account's own API origin, save its API access key ID/secret and run `check`. The check uses the documented Agents API and the existing default channel; there is no invented channel-list endpoint. A trailing slash and surrounding whitespace on the API origin are trimmed before validation. A successful check links and enables the automatic importer. Its timeout text refers to the Maqsam API address and a new call on the same account, not Hatif webhook keys. The dialer derives its portal and autologin origin from the authenticated connection.

### Legacy Maqsam fallback

Only when **no Maqsam connection exists**, existing Edge/server adapters may call `app_maqsam_legacy_bind` with a valid legacy `MAQSAM_API_BASE`, `MAQSAM_AUTO_IMPORT_ACCESS_KEY_ID` and `MAQSAM_AUTO_IMPORT_ACCESS_SECRET`. The service-only RPC atomically creates and links a connection and moves those values to Vault. Subsequent reads use the connection. An invalid/missing legacy origin or credential fails closed.

## Hatif webhook behavior

`hatif-call` uses `verify_jwt=false`; its handler performs custom authentication before parsing or writing:

- `X-Voxa-Signature` must be lowercase hex HMAC-SHA256 of the **raw body**, compared in constant time with the named channel's signing key.
- The URL-secret fallback applies only to an unsigned channel without a saved signing key.
- Malformed requests and failed authentication return 4xx and store nothing.
- After authentication, always acknowledge with 2xx, including non-call lifecycle events, paused/switched-off connections, documented payload drift and processing failures. This prevents Hatif's three-non-2xx disable rule from switching off the integration.
- A processing failure stores the normalized payload and separate recording URL for retry; it is no longer only logged and dropped.
- Repeat deliveries upsert on `callId`. Envelopes, snake_case names and optional transcript `role` follow the provider contract. Missing, empty, unknown and out-of-range statuses become `unknown`, never guessed as `active` or `failed`. Timestamps already carrying a zone keep it; zone-less timestamps are UTC and receive `Z`, matching Hatif §4.3.
- Recording URLs are recursively removed before raw provider data reaches browser-readable calls.

Hatif has no published call-list/get-one API. This implementation does not invent backfill. Delivery retry behavior is documented in the provider spec.

## Private recordings and playback

The recording worker accepts only HTTPS URLs on `api.voxa.sa` or a true `.voxa.sa` subdomain, without embedded credentials, custom ports, fragments or redirects. It checks audio MIME type and enforces 25 MiB both from `Content-Length` and while streaming. Audio is hashed with SHA-256 and stored at `telephony/<connection>/<call>/<file>.<ext>` in the private `call-recordings` bucket.

The migration changes the legacy bucket to private, applies its 25 MiB/audio-MIME limits and removes the inherited public-read policy. `app_hatif_recording_finish` creates the Files row and link atomically with ready state. Late audio retries with backoff; permanent or exhausted failures park without blocking another recording.

Playback reuses `signViewUrl` / `privateFileUrl`: the signed-in caller reads Files metadata and creates a **300-second** signed URL with that same caller. Files and `storage.objects` RLS both require `calls.recordings` or `calls.recordings_all` and existing call visibility. Expanded Hatif rows in `CallHistoryPanel` use the existing authorized `CallRecordingPlayer` when its Files attachment exists. The Maqsam recording endpoint continues to authorize its exact archive path; no public recording route or provider URL is exposed.

**Not live-verified:** the lifetime/host variants of Hatif recording URLs and whether they require authentication. The downloader deliberately does not forward workspace credentials to an unverified URL. An unapproved host or unexpected authentication response remains retryable/parked rather than weakening egress.

## Contact, recording and Maqsam schedulers

`hatif-contact-sync` requires a constant-time Bearer scheduler token plus exact project binding. Its body is only `{"job":"contacts"}` or `{"job":"recordings"}`; responses contain counts, not secrets or provider payloads. A recordings tick first drains due durable Hatif call retries, then processes recording downloads, returning `{retries, recordings}`.

One-minute pg_cron entries invoke `app_calling_tick`. It returns without HTTP unless relevant live work exists and Vault contains both `app_origin` and a `hatif_scheduler_secret` of at least 32 characters. Contact sync additionally requires `app_calling_settings.contact_sync=true`; recording ticks also wake for due, pending call retries. Recording downloads and call retries must both have a free or expired lease, and parked call retries never wake the tick. The matching Edge secret is `HATIF_SCHEDULER_SECRET`. Contact sync runs only for Hatif; its option is not offered for Maqsam.

Contacts use three workers and at most 45 attempted provider writes per tick. The label is `name · code`. A person-entered Hatif name is preserved. A 400 parks that number; a 429 stops the tick and honors `Retry-After`; rejected credentials stop the batch; transient errors retry with backoff. Contact/recording jobs fail independently.

The guarded `app-maqsam-auto-import` pg_cron entry invokes `app_maqsam_auto_import_tick`. It returns without HTTP unless the importer is enabled for a live or waiting Maqsam connection and Vault holds `project_url` plus `maqsam_auto_import_sync_secret`. The Edge Function independently requires its config switches and `TELEPHONY_ENABLED=true` / `MAQSAM_AUTO_IMPORT_ENABLED=true`. Installing the guard does not activate those capabilities or provision secrets.

## Settings → Calling

`/settings/calling` is a service-gated Technical page protected by `calls.connection_manage` or `calls.agents_map`. Its Settings card uses the same service/page grant. The module manifest assigns this page and `/api/telephony/` to `calling`; the connection action explicitly runs `requireModule('calling')` before permission, database or provider work. Database jobs use the guarded `app_private.module_on('calling')` helper and default to allowed only when the helper itself is absent.

The Arabic/English wizard numbers only the steps used by the selected provider. During setup it precedes the overview. It validates individual fields, retains saved credentials for retryable check failures, and gives a Hatif timeout a route back to webhook/signing review. Instructions agree in both languages and say that the 10-minute wait can run while the person works elsewhere. Test completion uses server `test_started_at`, so an older event cannot complete a new wait.

The overview names the provider in its heading, keeps status in a localized chip and uses shared phone/date/duration formatting with no raw provider IDs. Once credentials are saved and the connection leaves draft, it shows the copyable Hatif webhook address and provider refresh. Channel repair refers to that one address rather than repeating it. Health warnings on the page and header use the same text; a live connection with a health problem is not presented as fully healthy. Rotation is not an admin-screen control.

Only `calls.agents_map` holders see mapping controls. Confirming or choosing a user gives a saved-link message; only viewers without that permission see the hint to ask the workspace owner for it. Contact sync is Hatif-only. Contact-sync and transcription switches save immediately with visible feedback; retention has its own explicit save action. Empty retention (`NULL`) keeps recordings, values from 1 through 3650 days require `calls.connection_manage`, and the three-argument settings RPC remains compatible. **No automatic deletion job exists yet.**

## First-run setup

`app_private.setup_check_calling_connected()` checks for a live connection and `app_telephony_setup_state()` exposes only `{connected:boolean}` to signed-in users. The guarded `calling_connected` setup row has kind `technical`, `settings_key='calls.connection_manage'`, its check function, `calling` module and service. `src/lib/setup/items/calling.ts` registers the same Technical definition at order 60 through the shared `src/lib/setup/items/index.ts` registry, including its Calling module and telephony service.

## Transcription handoff

When own transcription is on, an active audio file in `call-recordings` for a call without either provider transcript creates one `app_telephony_transcription_queue` row. A guarded trigger wakes `app_private.ai_worker_wake()` only if that function exists. The AI lane owns claiming work, its model and AI-budget hold under feature `transcription`; Calling does not meter transcription again.

Service-only `app_private.telephony_transcript_save(queue_id,text)` writes the shared call and record transcript fields once and marks the item done. It never replaces an existing transcript; a transcript that arrives first makes the queued item skipped. The AI worker consuming this queue belongs to the AI-services stream, not this implementation.

## Connection health

`calling_channel_health` joins the existing `app_channel_health` union without replacing its other sources. It measures elapsed Sunday–Thursday 08:00–17:00 time in Riyadh, not wall-clock silence. A live connection becomes stale at the company's `silent_hours_alert` threshold; three consecutive provider authentication failures produce an error requiring credential review. Three failed call-processing attempts produce an automatic-retry warning while work remains pending. A parked call produces a health error saying retries stopped after 10 attempts; `call_processing_parked` counts those rows in channel detail and `app_telephony_health`. Other failed provider checks have their own wording. A valid provider event resets authentication failures.

Holders of `calls.connection_manage` see a service-gated in-app banner that polls `app_telephony_health` and links to Calling settings. The page uses the same health text. Fleet health reads the same channel rows. No WhatsApp notification is sent for Calling health.

## Wallet accounting

The wallet migration seeds `calling_connection_month` and `calling_recording_gb_month` only when optional wallet tables exist. Both are protected `core` services with a 30% margin. Price rows deliberately have `fixed_price_sar=NULL`, zero fixed cost and `is_active=false`: no selling price was approved or invented. `calling_minute` belongs to the wallet stream and is not price-seeded here.

Each transition into live stores a fresh `calling_live_period_id` and activates `app_subscription_activate('calling_connection_month',1,'calling_connection:<id>:<period id>')`, at most once per live period. The stored period gives pause and archive that exact reference to end: pause at period end, archive immediately. A new live period never reactivates an ENDED reference. Repeated live events and live-preserving rotation do not activate again, and resume waits for a test call without activating. Each newly completed call records rounded-up minutes once with provider call ID as reference.

The guarded daily job sums active recording bytes and records **bytes/GiB divided by the number of days in that Riyadh month**, with reference `rec_gb:<YYYY-MM-DD>`. A month's daily quantities therefore sum to GiB-months rather than charging a whole month each day. Repeating a day uses the wallet idempotency reference. All wallet calls are checked with `to_regprocedure`; failures and shadow-mode outcomes never block calls or recordings.

## Automatic Hatif onboarding (Sales V1 S6)

**Switched off.** Built against a fake Hatif partner; Wassel holds no partner key and no partner agreement. The provider contract is `docs/calling/providers/hatif.md` §9, read from Hatif's published Partner API on 2026-11-16. Every point the reference leaves open is marked **ASSUMED — confirm with Hatif** there and in `api/_lib/telephony/hatifPartner.ts`:

- the partner token's scope (`PartnerAPI`, while the endpoint pages say `VoxaAPI`);
- which token the catalog, quote and available-number calls take (we use the workspace token);
- the real-estate `industry` code (`partnerOnboarding.industryCode` is `null`; the live adapter refuses to register until it is set);
- the quote `status` words that mean paid (`paid`, `completed`, `succeeded`, `success`, any case);
- how a customer "grants the partner access" (we show "waiting for Hatif" on `Voxa:Partners:AccessNotGranted`);
- that error bodies carry the `Voxa:…` code as text;
- the address of Hatif's terms of service (the screen links `https://hatif.io`). Further open questions: `docs/calling/providers/hatif.md` §9.6.

**Flow.** Settings → Calling offers «افتح حساب هاتف» to a company with no phone connection. The steps, all resumable after a reload because the state is the company's own `app_telephony_onboarding` row:

1. Company details (Arabic/English name, optional CR number, team size, owner's name, email, Saudi mobile) and the owner's acceptance of Hatif's terms → `POST /v1/partner-api/registrations` (partner token).
2. The mobile code, typed in Wassel (resend available) → `verify-mobile`, then `email-otp` at once.
3. The email code, typed in Wassel → `verify-email`. If Hatif says the email already belongs to this mobile's account, this step is skipped. A refused detail (CR number or email in use) is corrected in the same form and sent again (`PUT` the registration, then `email-otp`).
4. The workspace key: `complete` returns `apiCredential.clientSecret` once. The server passes it straight to the service-only `app_telephony_onboarding_apply('completed', …)`, which creates a **Hatif draft connection** and writes `telephony/<connection>/client_id` and `client_secret` with `telephony_secret_write`. The key is never in a table column, a response, a log or the browser. A failed save is recovered by calling `complete` again, which Hatif answers with a new key.
5. Plan: Hatif's catalog (prices in milli-SAR, shown as ريال before VAT). The chosen plan's price is read from Hatif again on the server, never from the browser.
6. Number: type (landline needs a region, mobile, 9200, 800) and one of Hatif's available numbers; it goes into the quote and is held until the quote expires.
7. Payment: `POST /workspace/quotes` returns `paymentUrl`; the screen shows amount, VAT and total and opens Hatif's page in a new tab (`noopener`). **Wassel never sees or takes card details.** The quote is polled every `partnerOnboarding.statusPollSeconds` (20 s) while the screen is open, because Hatif's payment event webhook is "not available yet". An expired unpaid link offers a new one; the plan and number can change until payment.
8. Contract: `POST /workspace/activation-link` (only after payment) gives the contract link, opened in a new tab; `GET /v1/channels/service-account` `phoneNumberStatus` is polled: 5 waiting for the signature, 6 signed and in Hatif's review, 2 active.
9. Signed (6 or 2) hands over to the existing wizard at its **check** step for the new draft connection. The call webhook and channel signing keys stay the **guided manual step** documented above, because Hatif has no API for them yet.

**Honest states.** Each failure is recorded on the row (`last_error`, `consecutive_failures`) and shown in plain words after a reload. "Waiting for Hatif" is shown for a missing partner key or industry code (`not_configured`), no partner agreement (409 on `complete`) and partner access not granted. A wrong or expired code and too many codes are not counted as failures. Three other failures in a row, or an unknown registration, a revoked contract link, a mobile registered with another partner or an unreadable answer, mark the step **needs help** (يحتاج مساعدة). Nothing typed is lost, and nothing is paid inside Wassel.

**Server and database.** `POST /api/telephony/connection?flow=onboarding` (`onboardingRoute` in `api/_lib/telephony/onboarding.ts`) checks the onboarding switch, then requires the `calling` module, then the one permission each action needs (`requirePermission`), then calls the adapter, then records the result through `app_telephony_onboarding_apply(p_actor, …)`, which checks the actor's own permission for that action again and enforces the step order. Browsers read only `app_telephony_onboarding_status()`; the table, the writer and `app_telephony_onboarding_handles()` are service-only. One open onboarding per company; a company that already has an open phone connection cannot start one.

**Egress stays closed.** The partner paths are in no live allowlist: `permitsTelephony` covers only the workspace paths, and the reviewed `permitsHatifPartner` (`api/_lib/telephony/hatifPartner.ts`) is deliberately not wired into `api/_lib/networkIsolation.ts`. Even wired, it refuses unless the config switch and `HATIF_PARTNER_ENABLED=true` are both on.

**Review round 1 (migration `20261116200100_calling_hatif_onboarding_round1.sql`).**
- Every action needs `calls.connection_manage` **and** its step permission, at the endpoint and in SQL; refreshing payment or contract status needs the parent and any one step permission.
- A way out at every step: before the account exists «التوقف والبدء من جديد» (cancel); afterwards «التوقف هنا والمتابعة يدوياً» (`abandon`, with a confirmation) ends the card, keeps the draft connection and its Vault key, and hands over to the manual wizard. An expired registration restarts from the saved details («إعادة إرسال رمز الجوال»).
- Changing the plan or number after a payment link exists keeps that earlier unpaid link (up to 10, `earlier_quotes`); the screen warns first and offers «الإبقاء على الباقة الحالية» / «الإبقاء على الرقم الحالي». A payment on any kept link wins and sets its own plan, number and amount.
- Choosing the number makes the payment link at once; a detected payment fetches the contract link at once; the buttons remain only as retries. The link's expiry is shown («ينتهي الرابط …») and worked out on screen.
- The card finishes by itself when its connection goes live or is removed (trigger `telephony_onboarding_connection_done`), and a new onboarding may start after a removal. After the contract it shrinks to one line and keeps reading the number status until it is active.
- The details form starts from the company profile (legal or display name, a 10-digit CR number) and the signed-in person; the CR number must be 10 digits. "Waiting for Hatif" shows before anything is sent (`partner_ready` in the status answer). "Needs help" offers a support reference (`HATIF-<id>-<error>`, no personal data). A wrong or too-frequent code is shown at the code box and the typed code is kept.
- Not done: notifying plan-permission holders when a register-only person finishes their part.

**Questions for Hatif and owner decisions** are listed in `docs/calling/providers/hatif.md` §9.6–9.7 (existing customers, quote voiding and double payment, registration expiry, terms on the owner's behalf, owner sign-in, the full number status list, refunds and invoices, sandbox, limits and 403 codes; discount, revenue share, consent).

**Activation checklist (owner and Hatif):** the partner agreement in force; a partner key in server env; Hatif's answers to every ASSUMED line above; `industryCode`; wire `permitsHatifPartner` into `networkIsolation.ts`; switch `partnerOnboarding.enabled` and `telephony.enabled` on in a reviewed capability change; a first live registration with an owner-approved mobile and email and no payment.

## Follow-ups beyond this phase

- Build the recording-retention deletion job; storing the day limit does not delete files.
- C3.4 / S6 automatic Hatif onboarding is built against the fake and switched off (above); the webhook stays manual until Hatif offers an API. S6b (calling inside Wassel's apps) waits for Hatif's reply.
- C2.6 Maqsam IVR/incoming-call behavior remains unbuilt and unverified.
- C6 AI calling remains a later optional capability with its own resources, permissions and billing.
- The AI-services stream supplies the transcription worker.
- The shared `ConfirmModal` styling issue is explicitly excluded from this fix round and was not edited.

## Local preview

With no database configured, run `npm run dev -- --port 5207 --strictPort` and open <http://localhost:5207/calling-preview.html>. The entry refuses production mode or a configured database. It renders the real Calling page, access guards and health banner against an in-memory backend; provider, API and database requests are blocked. Sample credentials never leave the browser.

Use `?lang=en` for English. `?role=viewer` exercises refusal; `?role=mapper` opens the actual mapping-only view with a narrow staff backend; `?role=manager` has connection management without mapping permission; the owner role has management and mapping permissions. `?switches=off` hides the page and preview navigation entry. The toolbar switches these without editing the URL.

`?state=<name>` accepts `none`, `credentials`, `check`, `wrong-key`, `no-channels`, `webhook`, `waiting`, `timeout`, `staff`, `live`, `maqsam-waiting`, `maqsam`, `paused`, `failed`, `unhealthy`, `retry-health`, `retry-parked`, and `duration`. Live Hatif has mixed channel readiness, proposed and confirmed mappings, an inactive linked user and a last call. Maqsam waiting has an in-memory import simulation that advances to green. Failure, stale-health, pending and parked call-processing states exercise health wording and repair actions; `duration` shows the Arabic 15-minute singular form.

In Hatif waiting, **Simulate the first test call** signs the full synthetic Call Completed example and passes it through `createHatifWebhookHandler` and its normalizer in memory. The reducer advances to staff only after the resulting call is read. `staff` performs the same delivery automatically; polling is accelerated to 250 ms. In timeout, retry the wait or review webhook/signing before simulating again.

### Onboarding preview

Open <http://localhost:5212/calling-onboarding-preview.html> (any free port). It renders the real Calling page with the onboarding against the fake Hatif partner (codes are always `1234`); nothing leaves the browser. `?state=` accepts `none`, `details`, `mobile_code`, `registration_expired`, `email_refused`, `email_code`, `no_agreement`, `plan`, `number`, `payment_new`, `payment`, `payment_expired`, `payment_earlier`, `contract_new`, `contract`, `review`, `active`, `needs_help`, `waiting` and `other_connection`; `?role=register_only` shows the later steps shut with their reason; `?lang=en`. The toolbar simulates payment, signing and the end of Hatif's review. `node scripts/product/rendered/calling-onboarding.mjs` walks the whole flow at 360, 390 and 1366 px in Arabic and English.

## Verification and remaining live work

Local-only checks use PGlite, fake project origins and synthetic credentials. Run:

```bash
node scripts/test-calling-database.mjs
node scripts/test-calling-onboarding-database.mjs
npx vitest run api/_lib/telephony/hatifPartner.test.ts api/_lib/telephony/onboarding.test.ts src/pages/Settings/Calling/onboarding.test.ts --maxWorkers=2
node scripts/product/rendered/calling-onboarding.mjs
npx vitest run scripts/calling-database.test.mjs --maxWorkers=2
npx vitest run src/pages/Settings/Calling src/components/CallingHealthBanner.test.tsx api/_lib/telephony/connection.test.ts supabase/functions/_shared/hatif.test.ts --maxWorkers=2
npx vitest run supabase/functions/hatif-contact-sync/*.test.ts supabase/functions/hatif-call/*.test.ts --maxWorkers=2
npm run typecheck
node scripts/verify.mjs
node scripts/product/check-access.mjs
node scripts/product/check-services.mjs
node scripts/product/check-neutral.mjs
node scripts/audit-isolation.mjs
```

The database test covers permission denials, mapper-only narrow responses, distinct name proposals, Vault save-twice/readback, one open company connection, history-only Maqsam import, ingest-created staff, unmapped names, equivalent provider rows and capture tasks, private Files attachments, retries, contact backoff, optional-module gates, health, setup, transcript preservation and wallet lifecycle/meters. A recording HTTP stub proves that held leases and parked retries do not wake the scheduler, ten failures park a call, and successful processing clears it. Its blank replay creates a second disposable PGlite database from the existing bootstrap, selected real prerequisites and all eight Calling migrations. It is **not** a replay of the repository's entire historical migration chain, a remote database test or a live Vault encryption test.

Vitest covers provider failure codes, service-authorized mutations, mapper endpoints, wizard recovery and server test-start behavior, permission/service gates, staff feedback, auto-saving options, live channel repair, UTC timestamps, retry draining and health messages. Tests use synthetic data and mocked providers; they do not establish provider delivery, a live AI worker or a real wallet charge.

Before real activation, follow the owner-input checklists in both provider specs. Verify OAuth credentials, each channel signing key, raw signed deliveries, workspace-user ID join, status codes 8/9, recording host/authentication/lifetime, approved test calls, private playback under allowed and denied roles, scheduler secrets and pg_cron execution. A rolled-back save-twice/decrypt check against real Vault is still required before release. No real provider, Supabase project, deployment or live browser session was contacted for this implementation.
