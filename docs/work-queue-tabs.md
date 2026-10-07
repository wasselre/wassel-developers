# Work queue and phone access

The work queue has three categories: Calls, WhatsApp messages, and Appointments.
Calls retain the existing priority order and include first contact, callbacks,
and overdue calls. WhatsApp includes actionable messages and messages waiting
for the customer, including future-dated waiting tasks. Scope, task drill-ins,
and appointment/no-show records remain unchanged. Search now also filters
appointments by client name or phone.

The Maqsam workspace banner is omitted on `/sales-workspace/work-queue`.
Other existing Sales sections retain it. The task Call action uses a normalized
`tel:` link through `PhoneCallButton`. The old `MaqsamCallButton` import is a
compatibility export, so existing follow-up pages use the same native calling
action without editing another session's page. No Maqsam API or external dialer
is invoked by this button. The phone opens its native dialer; Android requires
the user to tap Call to place the call. A native call does not produce Maqsam
recordings, call logs, or an automatically completed follow-up. The existing
result entry workflow remains the way to record the outcome.

The existing standalone web app manifest retains its stable ID and start URL.
Square 192px/512px icons, a maskable 512px icon, and a dedicated 180px Apple
touch icon use the supplied Alkhoyool mark on the brand cream background.
The source mark is unchanged. No offline cache or notification activation is
added.

On iPhone, open the deployed app in Safari and choose Share > Add to Home Screen,
enable Open as Web App if shown, then Add. On Android (including Galaxy), open
the app in Chrome and choose More > Add to home screen > Install. Browser and
OS versions may change the wording. Install from the deployed HTTPS app, not
the synthetic sales preview.

Local UI review: `npm run dev -- --port 5205 --strictPort`, then open
`http://localhost:5205/sales-preview.html`. This development-only preview uses
synthetic records and disables database writes. It exercises three category
counts, new/callback/overdue calls, replied and waiting WhatsApp messages, and an
appointment. Do not click a phone link as part of routine desktop QA.

Verification covers Arabic/English, mobile 390px layout, empty/search results,
native link destinations, banner visibility, manifest/PNG dimensions, and the
full session checks. Actual installation and dialer launch on physical iPhone
and Android devices have not been tested. No migration, push, deployment,
integration activation, or live call is part of this change.

Sources:
- Apple: https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios
- Chrome: https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en
- Installability: https://web.dev/articles/install-criteria
- Android native dialer: https://developer.android.com/guide/components/intents-common#Phone
