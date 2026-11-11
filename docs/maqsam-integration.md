# Maqsam calls in Wassel for Developers

> **Current architecture:** Maqsam is one provider of the company-owned calling connection. Origins and Vault credentials now come from `app_telephony_connections`, and imports use shared telephony ingest. See [Calling connection](calling.md) and the [Maqsam provider specification](calling/providers/maqsam.md). The historical account, activation and implementation notes below are not current setup instructions.

Implemented locally on `codex/maqsam-98fe19db`. Activation remains off. No live migration, outbound call, recording upload, production push or deployment was performed.

## Verified account and APIs

The account is `alkhyool`, with account-specific API origin `https://api.mq.maqsam.com` and portal origin `https://portal.mq.maqsam.com`. The supplied OS access-key ID and secret passed read-only agent/call requests. They are saved only in ignored `.env.local`; the example configuration contains no credentials.

Read-only checks on 2026-10-06 confirmed HTTP 200 for agents, call listing and one authenticated MP3 response. The response body of that recording was discarded, with no archive created. Active outbound agents include `a.alansari@app.com` and `a.alnumani@app.com`. `r.abanumay@app.com` was inactive with outbound calling disabled. Activate that account in Maqsam if Rayyan will call; map users explicitly rather than borrowing another agent's identity. Alkhoyool currently has one active foundation administrator; create Sales users/memberships through the existing authorized administration flow as needed.

Official contracts used:

- [Calls API v3](https://portal.maqsam.com/docs/v3/calls): Basic server authentication; `message` holds calls; numeric epoch-second timestamps; Arabic/English summary maps and transcript/segments are supported.
- [Recordings API v3](https://portal.maqsam.com/docs/v3/recordings): authenticated `GET /v3/recording/id/{id}` returns MP3. A temporary 404 after a call is retryable.
- [Autologin v2](https://portal.maqsam.com/docs/v2/autologin) and [autodial](https://portal.maqsam.com/docs/v1/auto-dial): a 60-second agent token opens the embedded dialer with a destination number. Browser microphone permission, provider login/cookie behavior and call controls remain Maqsam's responsibility.
- [Agent directory](https://portal.maqsam.com/docs/v1/agents): explicit app-user mapping and active/outbound checks precede token generation.

The public Hatif implementation in the Wassel checkout was used as a code reference only. No Wassel production, business data or credentials were accessed. Improvements include verified response parsing, private MP3 archives instead of persistent public recording URLs, explicit agent identities, atomic call/evidence saves, and visible retry/progress state. Maqsam is the human calling provider here.

## User flow

1. A client or follow-up call button requests a dialer for the signed-in user's mapped agent. The server verifies active Sales access (or foundation administrator), the caller's RLS-visible unique client phone, and the agent's outbound capability. A browser-supplied email cannot select an agent.
2. The embedded dialer stays mounted across navigation and minimization. Clicking again expands the existing dialer. Closing asks whether the call has ended. The separate-window link opens the ordinary dialer without a second autodial request.
3. Call sync saves the provider call header and Sales evidence in one transaction. It preserves user notes and later summaries/transcripts, prevents identity changes and terminal-to-active regression, and feeds the existing Sales callback/client-intake flow. Unmapped agents have no guessed app attribution. Internal calls are skipped.
4. Completed call audio is downloaded server-side into the independent private `maqsam-recordings` bucket. The archive records size/hash and freezes ready assets. Leases prevent concurrent writers; failures and provider delays remain retryable independently of the call cursor.
5. Client call history, linked follow-up evidence and call-result review expose the recording. Playback first verifies caller-visible call evidence and signs only that call's exact archive path, for five minutes. Public or provider recording URLs are never stored.

## Receiving incoming calls

Click **Receive calls** in the global phone control or Sales telephony settings. The server verifies the user's trusted mapping and the agent's `active` and `incomingEnabled` flags, then opens Maqsam's ordinary dialer without any auto-dial number. Outbound permission is not required for receiving. Set the real Maqsam phone to **Available** and allow microphone and sound. Maqsam's routing/queues must send the company's number to that agent. Incoming audio/ringing and Answer/Decline belong to the real embedded Maqsam dialer, as described in [Maqsam's dialer guide](https://support.maqsam.com/getting-started/the-dialer).

The phone remains mounted across navigation and minimization. The visible bar reports account-level Maqsam availability/busy state, with incoming-permission and browser-offline warnings; a provider state alone is not proof that this particular iframe has successfully registered its audio connection. Status checks use authenticated GET requests and never mint additional login tokens. Test sound checks local speakers/browser audio, rather than claiming that a provider call arrived. The iframe explicitly delegates microphone and autoplay; [browser autoplay rules](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay) still apply.

Opt-in is remembered per user in this browser tab's project-scoped session storage. Only the boolean preference is stored, never a login URL/token. Refresh reconnects the idle phone with a fresh short-lived token. Sign-out, user changes and confirmed Disconnect clear opt-in and unmount the phone; stale requests cannot reopen it. A unload warning discourages closing/reloading an active phone, subject to browser support. A closed app/tab cannot receive calls through this iframe. Maqsam's other devices/mobile routing are governed by the provider's settings.

Selecting an outbound client while the phone is already connected preserves that phone and shows the destination with Copy number. Paste/dial it in the connected Maqsam interface. The app avoids reloading a receiver or ongoing call to auto-dial another number. A new phone opened directly from a client still uses the existing one-time auto-dial flow.

Receiving mode syncs this user's mapped-agent calls every 30 seconds while visible, using a server-enforced email filter; staff cannot select another agent or request account-wide sync. The global scheduler still handles missed/unassigned inbound calls and closed-app archives. Provider browser pop-up notifications require Maqsam/browser configuration; no undocumented cross-origin events or fake production ring notifications were added. Live acceptance must cover inbound sound/Answer while minimized, microphone audio, queue assignment, permissions, reload/reconnect, sign-out and incoming recording archive. Synthetic ringing only establishes the component lifecycle and browser test sound, not real telephony delivery.

## Sync and operational limits

Account sync is leased, paginated and resumable, initially covering 48 hours with a one-hour overlap thereafter. A partially ingested page is replayed rather than skipped. Each request has a 45-second work budget and at most ten global pages; repeat until complete. Long active calls and old recording retries are refreshed outside the moving creation-time window, with a separate budget before call pages. Failed retries do not stall new call discovery. Phone-scoped sync covers the last 48 hours, at most three pages per request, and requires caller access to that client.

While a dialer is open, its client calls sync every 30 seconds when the app is visible. Call history refreshes every 30 seconds and receives database realtime updates. Managers can request account sync in Sales settings. Without an external scheduler, closed-app calls and delayed recordings wait for the next manual/open-app sync. Historical backfill beyond the initial 48-hour window is not included in this release.

The scheduler endpoint is prepared: `GET /api/maqsam/sync-calls` with `Authorization: Bearer <MAQSAM_SYNC_SECRET>`. It requires an independent random secret of at least 32 characters. Do not place secrets in query strings. At activation, schedule requests every minute against the verified production origin, monitor `app_maqsam_sync.last_success_at/last_error/page` and recording queue age, and verify that repeat runs finish a multi-page window. Vercel cron can be used by setting `CRON_SECRET` to the same independently generated value, adding the single exact route at `* * * * *`, and reviewing the setup-only cron audit's explicit exception in that release. Current `vercel.json` keeps all scheduled jobs off.

Ordinary call-webhook authentication/payloads lack a verified contract. The old guessed webhook was replaced with a disabled response and remains outside the allowlist. Calls API polling is authoritative. Retell/Hatif/WhatsApp/workflows and general external network actions remain disabled.

Audio is capped at 25 MiB per recording, MP3 only. Larger audio produces a visible archive error and requires a reviewed size-limit/storage change. Calls without provider audio can remain pending; a 404 is not proof that audio will become available. Transcripts/summaries depend on Maqsam account features. No retention/deletion policy was invented; align archive retention with the company's configured operational policy before long-term use.

## Current release: deployed for review, activation off

The owner requested deployment without activation. The Sales workspace displays a Maqsam card immediately below its navigation tabs, with a clear Not activated status. Open Maqsam opens the existing account's external dialer. Client call buttons also open the external dialer with the selected international number; the provider handles the call in its own tab using the existing Maqsam login. No app session token or provider API is requested for these links.

Keep `config/maqsam.json.enabled=false`, all integration routes blocked, workers and schedules off. Do not provision production Maqsam secrets, apply migration `20261006060144`, change provider agent permissions/routing, map users or start an embedded receiver in this release. The private-recording and incoming-call implementation is shipped as disabled code. The future activation steps below are a separate change requiring explicit authorization.

## Future activation and release

Follow [the shared session release process](session-process.md), only after the user explicitly asks to publish/deploy.

1. Acquire the Alkhoyool release lock, fetch/rebase fresh `origin/main`, rerun checks and verify bindings: Supabase `bcarvwvdwybriatohjoz`, Vercel `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`. Recheck the live migration history. Apply only `20261006060144_maqsam_telephony.sql` if still pending, after reconciling all other history. Do not reapply marketing migrations.
2. Verify the new tables/RPC grants/RLS and private bucket in the independent project. This additive migration leaves existing disabled integrations untouched. It must precede enabled code.
3. Provision server-only settings from `config/maqsam.env.example` using the locally held credentials, independent Alkhoyool server keys and scheduler secret. Never expose credentials through browser build variables or logs.
4. Set `config/maqsam.json.enabled=true` and server `MAQSAM_ENABLED=true` in a reviewed activation change. Keep `config/isolation.json.externalActionsEnabled` and `workersEnabled` false. The narrow provider allowlist permits only token, agent, call-read and recording-read endpoints on this account's API origin; redirects are rejected.
5. Activate the intended Maqsam agents, map each eligible active app user under Sales settings, and verify inactive/unmapped users are denied. Enabling a mapping alone does not activate a provider account.
6. Configure the reviewed scheduler described above, deploy the committed SHA under the lock, and verify deployment/alias `/api/version` plus app sign-in. Keep the lock until release verification completes.
7. Use a user-approved test destination for one real call. Verify microphone permission, audio both ways, minimize/navigation continuity, provider agent attribution, exactly one call/evidence record, delayed recording retry, private playback and unauthorized-user denial. Never use a customer's number for a smoke test without authorization. Test incoming calls and one closed-app scheduled sync. The synthetic preview does not establish any of these live outcomes.
8. Record release SHA, deployment, migration, scheduler and smoke evidence on the session board. Disable the narrow config/server switches if rollback is needed; the additive database/archive can remain intact. Do not delete recordings as a code rollback.

## Local verification

`powershell -NoProfile -File scripts/verify-session.ps1` covers build, API types, unit tests, session checks, isolation/service-client guards, worker types and dependency audits. `node scripts/verify-maqsam.mjs` runs the actual migration and Sales ingest path in a disposable PGlite database, including RPC denials, RLS, atomic rollback, idempotence, notes preservation, archive leases/backoff and partial-page cursor resumption.

At development port 5186, `/maqsam-preview.html` uses real components with clearly labeled synthetic data and mocked transport. It makes no Maqsam calls and has no usable audio. It is not a production build entry. Arabic/English, desktop/mobile, inactive mappings, private recording states, minimized dialer and navigation continuity are reviewable there.
