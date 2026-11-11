# Calling connection

Phase 1 adds the server and database foundation for one company-owned phone connection per provider. Hatif receives completed-call webhooks, retries private recordings, maps phone staff and optionally syncs client names. Maqsam uses the same connection and call-ingest path for its existing polling, recordings and dialer adapters.

**Everything is off.** `config/telephony.json` has `enabled: false` and both providers disabled. No Settings interface, deployment, migration application, scheduler activation or live provider call is part of this phase. Phase 2 is the Settings → Calling interface; Phase 3 is wallet metering. Neither is included here.

The provider evidence, payload examples and unverified behavior are in [Hatif's specification](calling/providers/hatif.md) and [Maqsam's specification](calling/providers/maqsam.md). Those documents distinguish published contracts from observed behavior; the synthetic tests do not establish live delivery.

## Switches and network boundary

- `telephony.enabled` opens the decided `/api/telephony/connection` API path. `telephony.providers.hatif.enabled` and `telephony.providers.maqsam.enabled` select a provider. All start false.
- Each calling Edge Function additionally requires `TELEPHONY_ENABLED=true`. Existing Maqsam functions retain their own `MAQSAM_*_ENABLED` switches and manifests.
- Hatif server traffic goes only to `https://api.voxa.sa`, on the explicit paths in `supabase/functions/_shared/hatif.ts` and `api/_lib/telephony/egress.ts`. Requests time out and refuse redirects.
- A Maqsam connection stores its own `https://api.<account-middle>.maqsam.com` origin. The portal is derived by replacing `api.` with `portal.`; no account origin is held in shared configuration. API, autologin and recording paths remain allowlisted, and server egress asks the service-only stored-origin RPC before every request.
- The connection RPCs and browser status expose no decrypted credentials. Server/Edge credential decryption is service-role-only.

Turning on a switch is a separate reviewed capability and release action. It does not create a provider workspace, issue credentials, configure a webhook, enable paid calls or prove microphone/audio behavior.

## Permissions

The migration adds these Technical workspace permissions, in Arabic and English, and seeds them to roles that already hold `connections.manage`:

| Key | Arabic | English | Controls |
| --- | --- | --- | --- |
| `calls.connection_manage` | إدارة ربط الاتصال | Manage the phone connection | Create, check, pause, resume, archive, credentials, channels and webhook keys |
| `calls.agents_map` | ربط موظفي الاتصال بالمستخدمين | Link phone staff to users | Confirm or choose app-user mappings |
| `calls.contact_sync_manage` | مزامنة أسماء العملاء مع نظام الهاتف | Sync client names to the phone system | Change the client-name sync setting |
| `calls.transcription_manage` | تفريغ المكالمات بالذكاء الاصطناعي | Transcribe calls with AI | Change the own-transcription setting |

`calls.recordings` and `calls.recordings_all` remain separate Sales permissions. Recording visibility also follows the existing task/call visibility rule. A Technical connection manager does not gain recording playback.

The endpoint checks permission with the caller's JWT. The browser RPCs and RLS repeat the checks; decrypted credentials, shared ingest, scheduler and recording RPCs are revoked from browser roles. System-owner behavior follows the existing access rules.

## Data and functions

The four new migrations are `20261112200000` through `20261112200300` in `supabase/migrations/`.

- `public.app_telephony_connections`: provider, lifecycle state, validated Maqsam origin, non-secret status and Vault secret **names**. A partial unique index permits only one non-archived connection per provider in a company database.
- `public.app_telephony_channels`: provider channel identity, number, signing-key Vault name and webhook confirmation time.
- `public.app_telephony_agents`: provider identity/email/name and explicit app-user mapping. Exact email can map automatically; a matching name is only a proposal until confirmed as `name_confirmed`. Inactive app users remain mappable.
- `public.app_calling_settings`: contact sync, own transcription and silent-hours threshold. Both optional behaviors default off.
- `public.call_logs.connection_id` and `provider_call_id`: the connection-owned idempotency key. `app_private.telephony_ingest_call` merges repeat/richer events without erasing intelligence or regressing terminal calls, writes the shared `phone_calls`/`call_logs` shape, matches clients by normalized phone and enters the existing capture pipeline.
- `app_private.app_hatif_recording_queue`: the only table holding Hatif's provider recording URL. Claims are leased; expired downloads can be reclaimed. Completed audio becomes a normal Files attachment.
- `app_private.app_hatif_contact_items`: desired/sent names, provider contact identity, sync state, backoff and parked numbers.
- `app_private.maqsam_auto_import.connection_id`: links the existing importer to the same connection and shared ingest path. Legacy imported rows retain their identity and notes.

Vault names are derived from the connection UUID: `telephony/<id>/client_id`, `client_secret`, `webhook_secret`, and `telephony/<id>/channels/<channel-uuid>/signing_key`. Values never go into application table columns. The admin-facing status contains only whether they are saved and, at most, the client ID's last four characters.

## Connecting a provider

`POST /api/telephony/connection` accepts `create_draft`, `save_credentials`, `save_channel_signing_key`, `check`, `list_channels`, `list_agents`, `map_agent`, `pause`, `resume`, `archive`, `rotate_webhook_secret`, and `status`. `map_agent` requires `calls.agents_map`; the others require `calls.connection_manage`.

For Hatif:

1. Create the draft and save the workspace client ID and secret. They are written to Vault, never returned by status.
2. Run `check`, which requests an OAuth client-credentials token with scope `VoxaAPI` and reads the phone channels. Save the returned channels through the service action.
3. Paste each channel's own signing key through `save_channel_signing_key`. A channel key authenticates only that channel. Hatif's dashboard, not Wassel, issues this key.
4. In Hatif, configure the post-call **Call Completed** webhook on each channel. The callback route is `/functions/v1/hatif-call/<connection-uuid>` on that company's own Supabase project. HMAC is the primary authentication mode.
5. Make an owner-approved test call. The first authenticated valid call moves `waiting_for_test_call` to `live` and confirms the named channel.
6. Read the staff list and confirm mappings. If the unverified workspace-user join does not supply email, the adapter leaves a name proposal instead of guessing.

If a channel has no saved signing key, an unsigned delivery can use `/hatif-call/<connection-uuid>/<url-secret>` as the fallback. Once a channel has a key, a valid URL secret does not bypass its required HMAC. The URL secret is Vault-only; configuring this fallback is a server-side setup operation, not a credential displayed in browser status. `rotate_webhook_secret` requires reconfiguring any fallback URL still in use.

For Maqsam, create the draft with the account's own API origin, save its API access key ID/secret and run `check`. The check uses the documented Agents API and the existing default channel; there is no invented channel-list endpoint. A successful check also links the automatic importer. The dialer derives its portal and autologin origin from the authenticated connection.

### Legacy Maqsam fallback

Only when **no Maqsam connection exists**, existing Edge/server adapters may call `app_maqsam_legacy_bind` with a valid legacy `MAQSAM_API_BASE`, `MAQSAM_AUTO_IMPORT_ACCESS_KEY_ID` and `MAQSAM_AUTO_IMPORT_ACCESS_SECRET`. The service-only RPC atomically creates and links a connection and moves those values to Vault. Subsequent reads use the connection. An invalid/missing legacy origin or credential fails closed. This preserves an unmigrated disabled deployment without restoring shared account origins in config.

## Hatif webhook behavior

`hatif-call` uses `verify_jwt=false` in `supabase/config.toml`; its handler performs custom authentication before parsing or writing:

- `X-Voxa-Signature` must be lowercase hex HMAC-SHA256 of the **raw body**, compared in constant time with the named channel's signing key.
- The URL-secret fallback applies only to an unsigned channel without a saved signing key.
- Malformed requests and failed authentication return 4xx and store nothing.
- After authentication, always acknowledge with 2xx, including non-call lifecycle events, paused/switched-off connections, documented payload drift and processing failures. This prevents Hatif's three-non-2xx disable rule from switching off the integration.
- Repeat deliveries upsert on `callId`. Envelopes, snake_case names, optional transcript `role`, missing status and zone-less timestamps (treated as Asia/Riyadh) follow the addendum and provider spec. Unknown status codes are logged and saved as `unknown`, never dropped or converted to `failed`.
- Recording URLs are recursively removed before raw provider data reaches browser-readable calls.

Hatif has no published call-list/get-one API. This implementation does not invent backfill. Delivery retry behavior is documented in the provider spec.

## Private recordings and playback

The recording worker accepts only HTTPS URLs on `api.voxa.sa` or a true `.voxa.sa` subdomain, without embedded credentials, custom ports, fragments or redirects. It checks the audio MIME type and enforces 25 MiB both from `Content-Length` and while streaming. Audio is hashed with SHA-256 and stored at `telephony/<connection>/<call>/<file>.<ext>` in the private `call-recordings` bucket.

The calling migration changes the legacy bucket to private, applies its 25 MiB/audio-MIME limits and removes the inherited public-read policy. `app_hatif_recording_finish` creates the Files row and link atomically with the ready state. Late audio retries with backoff; permanent or exhausted failures park without blocking another recording.

Playback reuses `signViewUrl` / `privateFileUrl` in `src/lib/files/`: the signed-in caller reads the Files metadata and creates a **300-second** signed URL with that same caller. Files and `storage.objects` RLS both require `calls.recordings` or `calls.recordings_all` and existing call visibility. There is no new public recording route and no provider URL in a browser-readable call record. The existing Maqsam recording endpoint continues to authorize its own exact archive path before signing.

**Not live-verified:** the lifetime/host variants of Hatif recording URLs and whether they require authentication. The downloader deliberately does not forward workspace credentials to an unverified URL. An unapproved host or unexpected authentication response remains retryable/parked rather than weakening egress. Confirm this with an owner-approved test before activation.

## Contact-name scheduler

`hatif-contact-sync` also uses `verify_jwt=false` and requires a constant-time Bearer scheduler token plus exact project binding. Its body is only `{"job":"contacts"}` or `{"job":"recordings"}`; responses contain counts, not secrets or provider payloads.

The migration installs one-minute pg_cron entries for both jobs. `app_calling_tick` returns immediately without an HTTP request unless relevant live work exists and Vault contains both `app_origin` and a `hatif_scheduler_secret` of at least 32 characters. Contact sync additionally requires `app_calling_settings.contact_sync=true`. The matching Edge secret name is `HATIF_SCHEDULER_SECRET`; no value is stored in this repository.

Contacts use three workers and at most 45 attempted provider writes per tick. The label is `name · code`. A person-entered Hatif name is preserved. A 400 parks that number; a 429 stops the tick and honors `Retry-After`; rejected credentials stop the batch; transient errors retry with backoff. One recording failure does not prevent the next job, and contact/recording jobs fail independently.

## Verification and remaining live work

Local-only checks use PGlite, fake project origins and synthetic credentials. Run:

```bash
node scripts/test-calling-database.mjs
npx vitest run scripts/calling-database.test.mjs --maxWorkers=2
npx vitest run supabase/functions/hatif-contact-sync/*.test.ts supabase/functions/hatif-call/*.test.ts supabase/functions/_shared/hatif.test.ts --maxWorkers=2
node scripts/verify.mjs
node scripts/product/check-access.mjs
node scripts/product/check-services.mjs
node scripts/product/check-neutral.mjs
node scripts/audit-isolation.mjs
```

The database test covers permission denials, Vault-only secrets, one open provider connection, shared/idempotent ingest, equivalent Maqsam/Hatif call rows and capture tasks, private Files attachments, expired recording leases, contact retry/park behavior and guarded no-op ticks. Its blank replay creates a second disposable PGlite database from the existing test bootstrap, selected real prerequisite migrations and all four calling migrations. It is **not** a replay of the repository's entire historical migration chain and not a remote database test.

Before a real activation, follow the owner-input checklists in both provider specs. At minimum verify the Developers OAuth credentials, each channel signing key, raw signed deliveries, the workspace-user ID join, status codes 8/9, recording host/authentication/lifetime, approved test calls in both directions, private playback under allowed and denied roles, scheduler secrets and pg_cron execution. No real provider, Supabase project or deployment was contacted for Phase 1.
