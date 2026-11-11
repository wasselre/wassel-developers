# Incoming Maqsam alerts

> **Current architecture:** Maqsam is one provider of the calling connection. Its API origin and Vault credentials are resolved per company; the incoming and voice manifests are off. See [Calling connection](calling.md). The notes below are historical and do not describe an active release.

The incoming capability is enabled in app configuration for the explicitly
authorized release. The migration starts with routing disabled and no recipient;
deployment selects the approved owner account explicitly. Deployment is separate
from proof of real callback intake or physical phone receipt. No Maqsam voice
routing is changed by the application release.
This is an alert companion to Maqsam, not a replacement voice endpoint. Open Maqsam
opens its existing dialer; Silence only mutes this app's alert, never rejects the call.

## Actual phone behavior

An open app can play a repeating Web Audio ringtone after the user taps Enable call
sound or Test ringing. Reloads and OS audio suspension can require that gesture again.
The audio stops on mute, answer/end updates, expiry, logout, or hiding the app.
Installed iPhone home-screen apps (iOS 16.4+) and supported Galaxy browsers can
receive Web Push while the app is closed, after device permission and registration.
Web Push is an OS notification, not PushKit/CallKit or Android native calling.
Notification sound/vibration, Focus, silent mode, notification channels, network and
power saving remain under device control. There is no web API for a guaranteed,
continuous locked-screen phone ringtone or answering the call from the OS banner.
Keep Maqsam's mobile/PSTN ring path if a genuine background call ringtone is required.

Sources: [WebKit home-screen push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/),
[notification options](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration/showNotification),
[Maqsam IVR webhook step](https://support.maqsam.com/webhook-step),
[Maqsam Calls API](https://portal.maqsam.com/docs/v3/calls).

## Intake and delivery

Dedicated Edge endpoint `maqsam-incoming-alerts` supports:

- `POST {"action":"incoming","call_id":"<Maqsam call ID>"}` with independent
  `MAQSAM_INCOMING_WEBHOOK_SECRET` Bearer authentication.
- `POST {"action":"reconcile"}` with separate independent
  `MAQSAM_INCOMING_SCHEDULER_SECRET` Bearer authentication.
- `POST {"action":"device-status"}` and `POST {"action":"test","endpoint":"<own subscription>"}`
  with the signed-in user's JWT. Tests are limited to that user's registered endpoint
  and one test per 30 seconds. They do not create fake call-history records.

Intake re-reads the call through the authenticated Maqsam Calls API, then resolves
the configured recipient in the database. Webhook-supplied phones, states, recipients
and URLs are ignored. Only fresh inbound initiated/ringing calls create an alert;
outbound, internal, completed, old and future-dated calls do not ring. Each call has a
fixed 90-second expiry; replays never extend it. One delivery per call/device/phase,
leases, short high-urgency push TTLs and a maximum of three attempts bound retries.
An accepted push response means the push service accepted it, not that the phone rang.
Foreground clients receive RLS-filtered Realtime and a visible-page polling fallback.
Late push arrivals show a quiet past-call notice; status updates replace the call's
notification quietly. Every push still displays a visible notification for iOS.

Maqsam documents an IVR Webhook Step with HTTP method, endpoint and headers, but
its public article does not specify the precise JSON payload or promise an agent-
ring lifecycle callback. The `call_id` above is our explicit intake contract, not an
invented Maqsam-native payload. The handler also accepts an unmodified native
callback with the correct webhook Bearer secret after configuring
`MAQSAM_INCOMING_CALL_ID_PATH` as a JSON array of keys observed in the real callback.
It never guesses a path; missing or invalid mappings fail closed. For example, a
synthetic `{"call":{"id":42}}` test uses `["call","id"]`; this is not asserted to be
Maqsam's actual schema. Before activation, verify an actual account callback and
configure its verified ID mapping at the appropriate IVR point.
An IVR arrival does not itself prove an agent's phone rang. The history importer’s
one-minute schedule is not an acceptable real-time ring trigger.

## Activation and proof still required

Follow the repository release process. Apply only the new incoming-alert migration
after reconciling live history, and enable the reviewed `config/maqsam-incoming.json`
and runtime `MAQSAM_INCOMING_ENABLED=true` in the bound independent project.
Existing protected Maqsam importer credentials are reused server-side; no browser
API key or another application's credentials are required. Provision an independent
VAPID pair (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, valid `VAPID_SUBJECT`), retaining
the existing origin's notification key if already registered devices use it. The
device registration refuses silent key replacement or cross-user endpoint takeover.

Configure the webhook using its separate random secret (at least 32 characters),
confirm the callback contract with an actual call, select the intended recipient in
Profile → Incoming call alerts, and explicitly enable routing there. Deploy the
Edge function with gateway JWT verification disabled only because the handler uses
custom webhook/scheduler authentication and verifies device JWTs itself.

Use a narrow 10-second reconciliation job against this exact Edge function to
refresh live call states and drain short-lived delivery retries; do not enable the
general worker or old coupled telephony migration. The supplied scheduler SQL is
executed only in the authorized activation release, after independent secret
provisioning. It invokes the function only while calls or delivery retries need
work. The additive scheduler migration installs pg_cron and pg_net only; it does
not enable jobs or the earlier history importer.

On EACH physical iPhone and Galaxy: install/open the home-screen app, Enable this
device, Test ringing while open, then Test phone notification while locked. Verify
real receipt and sound yourself. Finally place an authorized real inbound test call
with that phone locked, verify callback timing, recipient-only alert, duplicate
suppression, answer/end cleanup, open-app ringtone and unchanged default Maqsam ring.
Test silent/Focus/battery settings and offline expiry. Do not describe the physical
device or provider integration as verified until those tests pass.

## Local checks

`scripts/maqsam-incoming/database-checks.mjs` exercises the actual migration in an
isolated PostgreSQL engine. Handler and service-worker tests verify denial, direction,
expiry, recipient resolution, dedupe/leases and notification clicks. The DEV-only
`/maqsam-incoming-preview.html` exercises the actual controls and ringtone with
clearly synthetic calls, no provider API, no real push, and no production entrypoint.
