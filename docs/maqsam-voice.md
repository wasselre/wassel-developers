# Maqsam receiving phone

> **Current architecture:** Maqsam is one provider of the calling connection. Dialer, autologin and agent lookups resolve the company's stored API origin and Vault credentials; the voice manifest is off. See [Calling connection](calling.md). The account and device notes below are historical, not activation evidence.

The Home Screen web app can embed the existing Maqsam dialer. Maqsam owns the
Answer/Hang up/Mute controls and voice connection. This feature adds no custom
voice SDK, SIP implementation, background microphone, or native lock-screen call
UI. It does not promise receiving while the web app is closed. An incoming push
is an alert; opening the app still needs a live, correctly routed Maqsam session.

Official contracts verified 2026-10-10:
- https://portal.mq.maqsam.com/docs/v1/auto-dial explicitly supports an iframe.
- https://portal.mq.maqsam.com/docs/v2/autologin documents server-created one-minute
  agent tokens and `continue_path`.
- https://support.maqsam.com/getting-started/the-dialer documents receiving while
  online and Available, using the provider's Answer/Hang up controls.

## Reviewed boundary

`config/maqsam-voice.json` is separate from the disabled legacy Maqsam capability.
The existing incoming-alert Edge handler requires `MAQSAM_VOICE_ENABLED=true` for
both `voice-status` and `voice-session`. Each request verifies the Auth JWT and
the active public user. Its provider identity comes exclusively from
`public.app_maqsam_voice_agents`; browser-supplied user/email/number fields are
rejected. A fresh provider agent lookup must confirm active/incoming permissions
before a login is issued. Status checks never create login tokens or drain pushes.

Only `/v1/agents/page/N` and POST `/v2/token` are used by the voice adapter. The
existing independently issued Maqsam API credentials stay server-side. A session
always continues to `/phone/dialer` without any auto-dial number. Login issuance
is atomically throttled per user to once per 20 seconds. Only the bound account's
exact autologin URL is accepted by the browser, and login URLs are memory-only.
No provider agent/routing permission is modified.

The global phone keeps one iframe mounted through app navigation and minimizing.
Expanding an existing phone never reauthenticates or navigates it. Disconnecting
asks first; logout/account changes discard the iframe and any delayed token.
Provider status is account state, not proof this particular iframe has audio.
Network/status errors keep the phone mounted so a recovery does not sever a call.
The ordinary Maqsam link remains a fallback if mobile cookies/audio block embedding.

The owner's physical iPhone PWA test on 2026-10-10 failed embedded login with
Maqsam's explicit cookie-blocked message. Browser framing support alone did not
prove an iPhone Home Screen session. iPhone/iPad therefore prepare a fresh
authenticated login, then show an explicit second-tap link opening the phone in a
separate browser window. This is a browser fallback, not in-app iPhone audio or
native/background answering. Existing embedded sessions are never replaced by
this device detection. Desktop/Android retain the embedded flow.

The fallback reuses the authenticated voice-session endpoint and owner mapping;
it never reuses the earlier iframe token. The short-lived URL stays in memory,
is erased after opening/cancellation/account changes, and expires conservatively
before the provider's one-minute deadline. Expiry is checked again on tap because
backgrounded web apps can suspend timers. A delayed response after logout or
cancel cannot open another account's phone. No browser privacy setting changes,
cookie proxies, passwords, automatic retries, provider routing changes, or new
server credentials are involved. Maqsam would need to support an appropriate
embedded-authentication mechanism to restore in-app iPhone use; see WebKit's
https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/.

The additive migration `20261010175946_maqsam_voice_receiving.sql` seeds
only the requested owner's mapping (app `r.abanumay@wassel.re`, provider
`r.abanumay@app.com`) **disabled**. Browsers cannot change mappings or mint
tokens. Reads are own-active-user or foundation administrator; context and token
throttle RPCs are service-only invokers. No old telephony migration/history importer
is activated and no call data is created by this migration.

## Release and acceptance

Build authorization does not replace the explicit deployment request required by
AGENTS.md. Until the owner requests deployment: do not apply the migration, change
Edge secrets, enable the mapping, change provider routing, or push main.

On an authorized release, follow `docs/session-process.md`: take this project's
release lock, fresh-main rebase, full verification, reconcile live migration
history, and apply only this new migration once. Deploy the updated
`maqsam-incoming-alerts` function with its existing custom authentication; preserve
all existing incoming/push secrets. Set only `MAQSAM_VOICE_ENABLED=true` for voice.
Validate that the owner provider email still exists, is active and has incoming
permission before enabling the owner mapping. Never borrow another agent or
silently change Maqsam permissions. Existing incoming-routing callback remains a
separate unfinished item; this phone alone does not configure it.

Publish the reviewed UI, confirm the bound READY deployment/SHA and live version,
then open Profile → Incoming call phone → Open receiving phone. Verify the real
provider phone loads, grants microphone and becomes Available. An owner-controlled
inbound call is required for physical verification: Answer, two-way audio, mute,
minimize/navigate without disconnect, hang up, and safe disconnect. Repeat on an
installed iPhone PWA and Galaxy PWA. Check original Maqsam session/ringing behavior
at the same time; multiple-device behavior is not assumed. Keep normal Maqsam
calling available until these checks pass.

Local validation:
`npx vitest run supabase/functions/maqsam-incoming-alerts/handler.test.ts supabase/functions/maqsam-incoming-alerts/voice.test.ts src/lib/maqsamVoice`
`node scripts/maqsam-voice/database-checks.mjs`
`node scripts/verify.mjs --full`

The synthetic preview verifies UI lifecycle/layout only, not audio, agent routing,
provider framing, cookie behavior, or native/background calls.
