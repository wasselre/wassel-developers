# Normal ManyChat Inbox replies

Evidence: 7 October 2026. Account 1569714, Alkhoyool's ManyChat WhatsApp Inbox.
This is one operator-authored text reply to one existing contact. The application
repository and backend remain independently bound to Alkhoyool.

## What was verified

The existing ManyChat-only cookie Context authenticated a new Browserbase session.
An existing contact with an open WhatsApp customer-service window exposed the
native Reply composer and Send WhatsApp control. With WebSockets closed, service
workers bypassed, write requests blocked and the browser network sealed offline
before the click, the native UI generated:

```text
POST https://app.manychat.com/fb1569714/im/sendWhatsAppMessage?clear_question_context=true
```

The JSON body contains exactly `type: text`, one `user_id`, a source timestamp,
`pause_automation: true` and the operator's `text`. Its cookie and native CSRF/client
headers authenticate the session; no public ManyChat API key is involved. This is
ManyChat's private browser transport and can change without public API guarantees.
The native action pauses automation according to Inbox settings and clears the
current question context. Do not silently remove those effects from a future adapter.

The reusable prototype in `scripts/manychat-mirror/normal-reply.mjs` successfully
rehearsed this flow in a fresh real Browserbase session. Its private receipt states
`rehearsed_unsent`, fresh window validation and zero customer messages sent. A fresh
history read also found zero earlier probe messages. No source send request was
allowed to reach the server during that rehearsal.

At 14:49 UTC, the owner supplied a test phone and authorized arbitrary test text.
A separate, finite browser test verified the exact phone against fresh source
details and an open reply window, then allowed exactly one validated native send
request. ManyChat returned HTTP 200 with `state: true` and top-level `messages`.
A fresh history read found exactly one new outgoing event with the test text,
type `msgout_lc_whatsapp`, and a WhatsApp `wamid` identity. The private test receipt
records `recorded_in_manychat` and one send attempt. No retry was performed.
This verifies source acceptance and conversation recording; handset delivery,
read status, error schemas and uncertain-send recovery remain unverified. Test
recipient, content and message IDs are retained outside the repository.

The module validates one immutable app request ID/contact/text intent, the exact
source account and conversation URL, a fresh source profile and open reply window,
selected WhatsApp/Reply tabs, unchanged operator text and native request fields.
It refuses an existing composer draft, a changed target, extra payload/query
fields, closed/unknown windows and a disabled control. Its rehearsal barrier must
belong to that fresh page; a caller cannot replace it with a no-op barrier.

The module contains no executable live-send mode. The collection read allowlist
still rejects send actions, the app pane remains read-only, and no migration,
outbox, HTTP capability, worker or production deployment was activated.

## Application implementation

1. Authenticate the operator in Alkhoyool and authorize the selected ManyChat
   contact. Submit one exact text intent with a durable unique app request ID to
   an isolated reply outbox. Never accept a provider URL, cookie, recipient array,
   phone-based replacement target or actor identity from the browser.
2. A cloud worker takes one job and the same exclusive ManyChat-session lease used
   by collection. Read fresh source details and validate its WhatsApp window and
   sender permissions immediately before replying. Reuse the saved cookie Context;
   retain refreshed session state and stop for a new cookie export after logout.
3. Use the native Inbox action or its observed authenticated transport. Follow only
   this reviewed account/contact/text flow. Keep cookies and CSRF/client headers
   in the server/browser session, never frontend code or logs.
4. Record the real source acknowledgement and returned message identity. Reconcile
   it into the existing read mirror so the app shows the source-confirmed outgoing
   message. Server acceptance and WhatsApp delivery require separate status evidence.
5. Preserve a durable state before a send attempt. A timeout/disconnection after
   submission is `uncertain`, not an automatic resend. The observed native payload
   has no provider idempotency key; the app UUID alone cannot guarantee provider
   deduplication. Reconcile and review uncertainty before another send.

One cloud controller should coordinate collection and replies. Multiple local
filesystem locks on different computers do not provide distributed exclusion;
cloud activation needs a shared lease and single-consumer outbox. Replies should
take priority over a long historical collection batch. Existing operational
WhatsApp ingest, sales automations and ownership must remain separate.

Normal WhatsApp replies require the open customer-service window; this approach
does not extend that window. Templates/media are separate future contracts, not
accepted by this text-reply intent.

## Validation and next proof

Nine reply checks cover wrong account/contact, bulk or changed requests, window
expiry, Note mode, existing drafts, disabled controls and an unsealed/fabricated
barrier. Together with the original collector/archive/publisher checks, **36 Node
checks pass**. The source-isolation audit, project binding check, application/API
TypeScript checks and production build pass after rebasing onto fresh origin/main.

```powershell
node --test scripts/manychat-mirror/normal-reply-checks.mjs scripts/manychat-mirror/checks.mjs
```

The single owner-authorized test proves that cookie-authenticated Browserbase can
perform a normal reply. The reusable checked-in module remains offline-only;
the finite test helper and receipt are private local artifacts. The application
outbox, composer, distributed lease and cloud integration are still pending.
Further customer sends and production release need their own explicit scope;
this one test does not activate a continuing sender under `AGENTS.md`.

Sources: [ManyChat Inbox](https://help.manychat.com/hc/en-us/articles/14281070478748-Manychat-Inbox),
[messaging windows](https://help.manychat.com/hc/en-us/articles/23358636027932-Understanding-messaging-windows),
[Browserbase Context persistence](https://docs.browserbase.com/platform/browser/core-features/contexts).
