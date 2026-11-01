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

## WhatsApp follow-ups open their chat (2026-10-18)

Owner decision. In My Work a WhatsApp follow-up says why it exists and opens the client's chat on the rep's sales line:

- **Reason:** `src/lib/salesProcess/followupReason.ts` reads the task's `next_action_rule`, sequence step, attempt and WhatsApp state: marked interested on the booking call (2-day check-in), didn't answer two calls (introduction), never reached (message N of 5, day D), interested then silent (message N of 6, day D), no reply to our message (second attempt), missed call we could not return, the client replied. A sequence step also shows the catalog's suggested message, with `{{salesperson}}` filled in. The card, the chat's task bar, the new-conversation popup and the result form all show it.
- **Chat popup:** clicking the card or its WhatsApp button opens the client's latest sales-line conversation (`ChatThreadModal`); with none, the new-conversation popup (`openChatComposer`, with the reason as `note`) and then the conversation. The small «المهمة» link still opens the task page.
- **Result:** «إنهاء المحادثة» in that popup (or closing the chat in the Chats view) opens «إنهاء متابعة واتساب» for the client's open WhatsApp follow-up, as before. A message sent on the sales line also marks the due follow-up sent (migration 20261018140000).

Preview: `sales-preview.html` → WhatsApp messages: Noura's task opens a synthetic conversation, Munira's opens the new-conversation popup.

## One popup per WhatsApp follow-up: context first, the right number (2026-10-18)

Owner decision: a client who replied on the unified number (ManyChat) is answered there; a message we start (after a call, an introduction, a sequence step, a second attempt, a missed call) goes from the rep's sales number. Before writing, the rep sees why.

`TaskChatModal` (My Work → a WhatsApp task) has:

- **Context** (`FollowupContextPanel`): the reason and suggested message, which number to answer on, the due time; the step that led to the task (`previous_followup_id`: type, result, notes) with its recorded call (recording, summary, transcript, `TaskCallsCard`) when there is one; and the client's timeline (`app_client_timeline`: unified-number messages, bot taps, broadcasts, calls, tasks and results, appointments, visits).
- **Two tabs**: «رقمك (المبيعات)» (the latest sales-line conversation with its message box, or «اكتب أول رسالة من رقمك» for a new one) and «الرقم الموحد (ManyChat)» (`ClientManyChatThread`, the unified-number conversation with «فتح في ManyChat»). `answerLine` picks the tab and marks it «ردّ هنا»: the unified number for a «العميل ردّ» task with no client message on the sales line at or after the reply; the sales line otherwise.
- **«سجّل النتيجة»**: the result form on either number (no sales-line chat is needed for a unified-number reply). The popup closes when the task is done.

Checks: `src/lib/salesProcess/followupReason.test.ts` (reason and `answerLine`). In `sales-preview.html` the timeline and the unified-number tab show their "could not load" state (no backend).
