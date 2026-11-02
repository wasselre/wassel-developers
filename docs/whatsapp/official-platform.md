# Our own messaging layer on Meta's official WhatsApp platform

Started 2026-11-02, when the owner moved it ahead of the pilot. It replaces the cloud setup (cloud phone and WAHA gateway) one line at a time and gives each company what ManyChat gave Alkhoyool: a shared inbox, automated flows, broadcasts and tags, on Meta's official platform. Each company holds its own WhatsApp account and pays Meta directly.

## Rules that do not bend

- **Wassel's `sales` and `wassel_ops` numbers never go on the official platform**, and neither does any number linked to a gateway today. Moving one unlinks the gateway. Official lines use new numbers only (owner, 2026-11-01).
- **One company, one project.** A company's official number, token, messages and webhooks live in that company's own deployment and database, like everything else (`AGENTS.md`, rule 3).
- **Nobody types a token into chat or code.** Tokens and the app secret are server environment values, set by the owner in that company's Vercel project.
- **Ships dark.** Every switch in `whatsappCloudCapability` (`src/lib/isolation/whatsappCloud.ts`) starts off: inbound, sending, templates and media. Turning one on is a reviewed capability change, as for every other integration. The switches sit in code rather than `config/` because the middleware loads that module natively.

## What Meta holds and what it needs

Set up on 2026-11-01 under Wassel's verified portfolio:

| Asset | Id | Notes |
| --- | --- | --- |
| Meta app "Wassel Messaging" | `1763285098117044` | Tech Provider, Independent. App Review for `whatsapp_business_messaging` and `whatsapp_business_management` submitted 2026-11-01, in review |
| Test number +1 555 194 5085 | phone number id `1417581324770534` | Sends only to phones added in the app's API setup |
| Test WhatsApp account | `1444133197851144` | |
| Test Messaging account | `1439883334198119` | Templates `visit_reminder`, `visit_reminder_review`, `visit_reminder_1` approved |

What waits for App Review (Meta's own pages, read 2026-11-01): only reaching accounts Wassel does not own, which means other companies connecting through Embedded Signup. A business on its own accounts needs no App Review, so everything below can be built and tested on the test number now.

Not yet known: Meta says some webhooks are not sent while the app is in development mode, without saying which. Inbound on the test number is the first thing to try once the endpoint is live.

## How a company's messages reach its own deployment

One Meta app serves every company, and the app has one default callback URL. Meta lets each WhatsApp account, or each number, override it (`POST /<WABA_ID>/subscribed_apps` with `override_callback_uri` and `verify_token`, or `webhook_configuration` on the number; read 2026-11-02, Graph API v26.0). So each company's account is pointed at its own deployment's `/api/webhook/whatsapp-cloud`, and a company never receives another company's messages. The override covers messages and statuses. Template status and account updates always go to the app's default URL, so those are read by polling the company's own account, not from the webhook.

## The connection (milestone 1, branch `claude/official-whatsapp-f988fcec`)

- **Registry.** An official line is a row of `app_whatsapp_connections` with `provider = 'meta_cloud'`, and its Meta number is a row of `app_whatsapp_cloud_lines` (migration `20261102800000_whatsapp_official_lines.sql`). `app_whatsapp_cloud_line_save` adds or edits one (Technical `connections.manage`; a gateway line can never be turned into one). It is opened with `app_whatsapp_pairing_set`, like any line. `POST /api/whatsapp/cloud-line` then asks Meta about the number with the company's token and, only when Meta's number is the registered phone, calls `app_whatsapp_cloud_line_activate`: the line joins `whatsapp_numbers` (provider `meta_cloud`) and its line health reads WORKING.
- **Receiving.** `/api/webhook/whatsapp-cloud` answers Meta's subscription check, verifies `X-Hub-Signature-256` over the raw body, and files each message through the gateway's own ingest (`chat_messages`, the conversation record, ad attribution, the sales intake). Receipts move the ack forward; a failure keeps Meta's reason in `meta.send_error`. What cannot be filed goes to `haberchat_webhook_dlq` with a reason, and a failed write answers 503 so Meta retries.
- **Sending.** `sendMessage` and `sendOnLine` (`api/_lib/whatsappGateway.ts`) hand an official line's sends to `api/_lib/whatsappCloud/send.ts`; every other line goes to the gateway exactly as before, and while sending is off no registry read is added. Meta's refusals become plain answers (the 24-hour window closed, the customer can't receive, slow down, the line itself refused), and a line refusal marks the line down.
- **Guards.** `whatsappCloudPathEnabled` opens the two routes, `permitsWhatsAppCloud` allows only a number's messages edge and reads of one Meta object, the egress guard also asks the registry that a send's number is an open line (`permitsWhatsAppCloudLine`), and the Meta write guard (`api/_lib/meta/transport.ts`) lets these messages through as it does the reservation templates.
- `api/_lib/whatsappCloud/webhook.ts` and `graph.ts` hold the parsing, the requests and the meaning of Meta's error codes (Meta's error-code reference, read 2026-11-02).

Not in milestone 1, so refused or kept aside with a reason rather than half-done:

- A customer who hides their number arrives with only a business-scoped id. The inbox keys threads by phone, so such a message waits in the dead-letter queue until milestone 2.
- Received files are described on the message (`meta.cloud_media`) but not saved yet, and a file cannot be sent; templates cannot be sent from the inbox yet.
- No screen yet: the line is added through the database function above. Settings → WhatsApp gains it in milestone 2.
- The AI assistant does not answer on an official line: it sends through the gateway.
- `scripts/product/check-access.mjs` must list `api/webhook/whatsapp-cloud.ts` as a signed webhook. That file is reserved by another session, so the line waits for it (the only failing check).

Environment, per company deployment:

| Variable | What it is |
| --- | --- |
| `APP_WA_CLOUD_APP_SECRET` | The Wassel Messaging app secret, for checking webhook signatures |
| `APP_WA_CLOUD_VERIFY_TOKEN` | A random value this deployment answers Meta's subscription check with |
| `APP_WA_CLOUD_TOKEN` | A system-user token for this company's own WhatsApp account only |

## Milestones

1. **Connection.** Receive and send through Meta on the test number, into the same inbox and tables as the gateway, behind its own capability and the company's line registry.
2. **Inbox for the official line.** The 24-hour window shown in the composer, templates offered when it is closed, read receipts, media download, failure reasons on the bubble.
3. **Templates.** A template manager in Settings: list, create, submit and follow approval, with its own permission.
4. **Tags.** Labels on conversations, a filter in the inbox, set by people and by flows.
5. **Broadcasts.** An audience from tags and filters, an approved template, a schedule, a cost estimate before sending, opt-outs honoured, and each recipient's status from the webhook.
6. **Flow builder.** Triggers (first message, keyword, ad, button reply), steps (send, ask with buttons or a list, wait for the answer, branch, tag, assign, hand to a person, wait, ask the assistant) and a runner driven by the webhook and a timer.
7. **Ads.** Click-to-WhatsApp leads attributed from the webhook's `referral`, and an ad as a flow's trigger.
8. **Other companies.** Embedded Signup in each company's Settings, exchanging the code for that company's own token, subscribing its account with the override above and registering its number. Real use waits for App Review.
