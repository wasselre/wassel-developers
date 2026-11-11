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

Turning on a switch is a separate reviewed capability and release action. It does not create a provider workspace, issue credentials, configure a webhook, enable paid calls or prove microphone/audio behavior.

## Permissions

The migration adds these Technical workspace permissions, in Arabic and English, and seeds them to roles that already hold `connections.manage`:

| Key | Arabic | English | Controls |
| --- | --- | --- | --- |
| `calls.connection_manage` | إدارة ربط الاتصال | Manage the phone connection | Create, check, pause, resume, archive, credentials, channels and webhook keys |
| `calls.agents_map` | ربط موظفي الاتصال بالمستخدمين | Link phone staff to users | Read the narrow staff view; confirm or choose app-user mappings |
| `calls.contact_sync_manage` | مزامنة أسماء العملاء مع نظام الهاتف | Sync client names to the phone system | Change the client-name sync setting |
| `calls.transcription_manage` | تفريغ المكالمات بالذكاء الاصطناعي | Transcribe calls with AI | Change the own-transcription setting |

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

`app_private.setup_check_calling_connected()` checks for a live connection and `app_telephony_setup_state()` exposes only `{connected:boolean}` to signed-in users. The guarded `calling_connected` setup row has kind `technical`, `settings_key='calls.connection_manage'`, its check function, `calling` module and service. `src/lib/setup/items/calling.ts` mirrors that Technical definition. The shared `src/lib/setup/items/index.ts` registry is not on this branch, so the item is **not wired into the live checklist yet**; the onboarding stream must register it when that registry lands.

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

## Follow-ups beyond this phase

- Build the recording-retention deletion job; storing the day limit does not delete files.
- C3.4 automatic Hatif workspace/key/webhook provisioning still needs Hatif's partner API and approval.
- C2.6 Maqsam IVR/incoming-call behavior remains unbuilt and unverified.
- C6 AI calling remains a later optional capability with its own resources, permissions and billing.
- Wire the setup registry import when that shared stream lands; the AI-services stream supplies the transcription worker.
- The shared `ConfirmModal` styling issue is explicitly excluded from this fix round and was not edited.

## Local preview

With no database configured, run `npm run dev -- --port 5207 --strictPort` and open <http://localhost:5207/calling-preview.html>. The entry refuses production mode or a configured database. It renders the real Calling page, access guards and health banner against an in-memory backend; provider, API and database requests are blocked. Sample credentials never leave the browser.

Use `?lang=en` for English. `?role=viewer` exercises refusal; `?role=mapper` opens the actual mapping-only view with a narrow staff backend; `?role=manager` has connection management without mapping permission; the owner role has management and mapping permissions. `?switches=off` hides the page and preview navigation entry. The toolbar switches these without editing the URL.

`?state=<name>` accepts `none`, `credentials`, `check`, `wrong-key`, `no-channels`, `webhook`, `waiting`, `timeout`, `staff`, `live`, `maqsam-waiting`, `maqsam`, `paused`, `failed`, `unhealthy`, `retry-health`, `retry-parked`, and `duration`. Live Hatif has mixed channel readiness, proposed and confirmed mappings, an inactive linked user and a last call. Maqsam waiting has an in-memory import simulation that advances to green. Failure, stale-health, pending and parked call-processing states exercise health wording and repair actions; `duration` shows the Arabic 15-minute singular form.

In Hatif waiting, **Simulate the first test call** signs the full synthetic Call Completed example and passes it through `createHatifWebhookHandler` and its normalizer in memory. The reducer advances to staff only after the resulting call is read. `staff` performs the same delivery automatically; polling is accelerated to 250 ms. In timeout, retry the wait or review webhook/signing before simulating again.

## Verification and remaining live work

Local-only checks use PGlite, fake project origins and synthetic credentials. Run:

```bash
node scripts/test-calling-database.mjs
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
