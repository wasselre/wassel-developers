# Our own messaging layer on Meta's official WhatsApp platform

Started 2026-11-02, when the owner moved it ahead of the pilot. It replaces the cloud setup (cloud phone and WAHA gateway) one line at a time and gives each company what ManyChat gave Alkhoyool: a shared inbox, automated flows, broadcasts and tags, on Meta's official platform. Each company holds its own WhatsApp account and pays Meta directly.

## Rules that do not bend

- **Wassel's `sales` and `wassel_ops` numbers never go on the official platform**, and neither does any number linked to a gateway today. Moving one unlinks the gateway. Official lines use new numbers only (owner, 2026-11-01).
- **One company, one project.** A company's official number, token, messages and webhooks live in that company's own deployment and database, like everything else (`AGENTS.md`, rule 3).
- **Nobody types a token into chat or code.** Tokens and the app secret are server environment values, set by the owner in that company's Vercel project.
- **Switched on by a reviewed change, inert without a company's own values.** The switches in `whatsappCloudCapability` (`src/lib/isolation/whatsappCloud.ts`) shipped off; the owner switched every part on on 2026-11-03 to test on the test company. A company without its four values (below) and a registered, active official line cannot reach Meta at all: the routes fail closed and the egress guard allows only registered lines' numbers and accounts. The switches sit in code rather than `config/` because the middleware loads that module natively.
- **Every part has its own permission**, editable per role (below).

## What Meta holds and what it needs

Set up on 2026-11-01 under Wassel's verified portfolio:

| Asset | Id | Notes |
| --- | --- | --- |
| Meta app "Wassel Messaging" | `1763285098117044` | Tech Provider, Independent. App Review for `whatsapp_business_messaging` and `whatsapp_business_management` submitted 2026-11-01, in review |
| Test number +1 555 194 5085 | phone number id `1417581324770534` | Sends only to phones added in the app's API setup |
| Test WhatsApp account | `1444133197851144` | |
| Test Messaging account | `1439883334198119` | Templates `visit_reminder`, `visit_reminder_review`, `visit_reminder_1` approved |

What waits for App Review (Meta's own pages, read 2026-11-01): only reaching accounts Wassel does not own, which means other companies connecting through Embedded Signup. A business on its own accounts needs no App Review, so steps 1 to 7 can be tested on the test number now.

Not yet known: Meta says some webhooks are not sent while the app is in development mode, without saying which. Inbound on the test number is the first thing to try once the endpoint is live.

## How a company's messages reach its own deployment

One Meta app serves every company, and the app has one default callback URL. Meta lets each WhatsApp account, or each number, override it (`POST /<WABA_ID>/subscribed_apps` with `override_callback_uri` and `verify_token`, or `webhook_configuration` on the number; read 2026-11-02, Graph API v26.0). So each company's account is pointed at its own deployment's `/api/webhook/whatsapp-cloud`, and a company never receives another company's messages. The override covers messages and statuses. Template status and account updates always go to the app's default URL, so those are read by polling the company's own account, not from the webhook.

## What is built (branch `claude/official-whatsapp-f988fcec`)

### Step 1: the connection

- **Registry.** An official line is a row of `app_whatsapp_connections` with `provider = 'meta_cloud'`, and its Meta number is a row of `app_whatsapp_cloud_lines` (migration `20261103210000_whatsapp_official_lines.sql`). `app_whatsapp_cloud_line_save` adds or edits one (Technical `connections.manage`). It is opened with `app_whatsapp_pairing_set`, like any line. `POST /api/whatsapp/cloud-line` then asks Meta about the number with the company's token and, only when Meta's number is the registered phone, calls `app_whatsapp_cloud_line_activate`. The gateway's own draft save and activation refuse an official line (migration `20261103210100`), and its Settings panel lists gateway lines only.
- **Receiving.** `/api/webhook/whatsapp-cloud` answers Meta's subscription check, verifies `X-Hub-Signature-256` over the raw body, and files each message through the gateway's own ingest (`chat_messages`, the conversation record, ad attribution, the sales intake). Receipts move the ack forward; a failure keeps Meta's reason in `meta.send_error`. What cannot be filed goes to `haberchat_webhook_dlq` with a reason, and a failed write answers 503 so Meta retries. A message seen for the first time then goes to opt-out words and flows (`api/_lib/whatsappCloud/automation.ts`); neither can fail the filing.
- **Sending.** `sendMessage` and `sendOnLine` (`api/_lib/whatsappGateway.ts`) hand an official line's sends to `api/_lib/whatsappCloud/send.ts`: text, files (Meta fetches the same short-lived signed link the gateway uses), templates, reply buttons and lists. Meta's refusals become plain answers (the 24-hour window closed, the customer can't receive, slow down, the line itself refused), and a line refusal marks the line down.
- **Guards.** `whatsappCloudPathEnabled` opens each route with its own switch. `permitsWhatsAppCloud` allows only a number's messages edge, reads of one Meta object, a received file from Meta's file host (`lookaside.fbsbx.com`), and an account's templates; the egress guard also asks the registry that the number or account belongs to an open line (`permitsWhatsAppCloudLine`); the Meta write guard (`api/_lib/meta/transport.ts`) lets these through. The access check (`scripts/product/check-access.mjs`) lists the webhook as signed by Meta, and the timer's route as a service that needs its own secret.

### Step 2: the inbox on an official line

Above the composer (`src/pages/WhatsAppCloud/OfficialChatBar.tsx`): how long free-form replies remain (Meta's 24-hour window), **Send a template** once it has closed (`POST /api/whatsapp/cloud-send`, authorised and recorded like the composer), the conversation's tags, and the flow running in it with **Stop**, or **Start a flow** for flows set to be started by a person. Opening the conversation marks the customer's latest message read (`/api/whatsapp/cloud-read`). A received file is named `wc_<Meta's id>` and the bubble fetches it through `/api/whatsapp/cloud-media`, which downloads it from Meta once and keeps a copy in storage. A failed message shows Meta's reason in words. Settings → WhatsApp → **Official lines** adds, opens, checks and pauses lines (`src/pages/WhatsAppCloud/OfficialLinesPanel.tsx`).

### Step 3: templates

Settings → WhatsApp → **Templates** (`templates.manage`): the account's templates with Meta's review status, a form that submits a new one (title, body with `{{1}}` values and their examples, footer, up to three reply buttons) and delete. The copy lives in `app_whatsapp_templates`; `/api/whatsapp/cloud-templates` refreshes it from Meta, and the timer re-reads accounts with templates still in review.

### Step 4: tags

Settings → WhatsApp → **Tags** (`tags.manage`); tagging in the inbox (`conversations.tag`). `app_whatsapp_chat_tags` is read and written through the conversation's own row security, so a tag never shows a customer the person cannot open. Flows tag through the service role.

### Step 5: broadcasts

Sales → **Broadcasts** (`broadcasts.view`, `broadcasts.send`): one approved template to the conversations holding any of the chosen tags and none of the excluded ones, optionally only customers who wrote within some days. There is no "everyone". Scheduling runs as the sender, so the audience is frozen as they see it, minus opt-outs (`app_whatsapp_opt_outs`: a customer's stop word, or a person). The timer claims recipients in batches (`app_whatsapp_broadcast_claim`), sends, keeps Meta's message id, and receipts move each recipient forward; results show per broadcast. Stop words (`stop`, `unsubscribe`, «إيقاف», «الغاء الاشتراك») record an opt-out and confirm it; «اشتراك» or `start` undoes it.

### Step 6: flows

Sales → **Flows** (`automations.view`, `automations.manage`): a canvas builder (`src/pages/WhatsAppCloud/flows/`) on the app's flow library, with steps for a message, reply buttons, a menu list, a question (text, number, phone or email, with retries), a picture or file, a condition (tag, saved answer, Riyadh time of day, weekday), tags, a wait, an approved template, remembering a value, handing to a person, and the end. Triggers: a keyword (exact, starting with, or containing, folding Arabic spelling), the first message, a default reply with a cooldown, an ad, a template's button, or a person. The engine (`src/lib/whatsappFlows/engine.ts`) is pure and shared with the builder's checks (`validate.ts`); switching a flow on (`/api/whatsapp/cloud-flow`) runs the same checks, so nothing broken runs. The runner (`api/_lib/whatsappCloud/flows.ts`) keeps one leased live run per customer per line, sends each step and records it in the inbox; a person's message, or pausing the flow, stops it; an exact keyword, an ad or a template button replaces a running flow.

### Step 7: ads

A Click-to-WhatsApp message keeps its ad in `meta.ad` and creates the lead as on the gateway (step 1). A flow can start from any ad or chosen ads, picked by name from the ads the app knows (`app_meta_objects`) or by id.

### The timer

`app-whatsapp-cloud-tick` (migration `20261103210200`) calls `POST /api/whatsapp/cloud-tick` every minute, only while flow steps, broadcast messages or template reviews are due and the company's vault holds `app_origin` and `whatsapp_cloud_tick_secret`. The route needs the same secret as `APP_WA_CLOUD_TICK_SECRET`.

### Seeing the screens without a database

`whatsapp-official-preview.html` (`src/dev/whatsappOfficialPreview.tsx`) draws every screen above with sample data: run `npm run dev` and open `/whatsapp-official-preview.html`. It hands the screens an in-memory stand-in for the database and answers the `/api/whatsapp/cloud-*` routes itself (`setPreviewBackend` in `src/lib/whatsappCloud/client.ts`, development only). `?lang=en`, `?role=viewer` and `?switches=off` show the other states. Nothing it does reaches Meta or a database.

## Permissions

| Key (Sales) | What it allows | Seeded to |
| --- | --- | --- |
| `conversations.tag` | Tag conversations | roles that send messages |
| `tags.manage` | Create, rename and delete tags | roles that assign lines |
| `templates.manage` | Create and delete templates | roles that assign lines |
| `automations.view` / `automations.manage` | See flows; build and switch them on | roles that assign lines |
| `broadcasts.view` / `broadcasts.send` | See broadcasts; prepare and send them | roles that assign lines |

Settings → WhatsApp opens for holders of its existing grant (`settings_whatsapp`); someone with only `templates.manage` or `tags.manage` needs that grant widened in `src/lib/access/pages.ts`, which another session holds at the moment.

## Switches and environment

| Switch (`whatsappCloudCapability`) | Opens |
| --- | --- |
| `inboundEnabled` | the webhook; checking a line |
| `sendingEnabled` | replies, templates from the inbox, read receipts |
| `templateSendingEnabled` | sending templates (inbox, broadcasts, flows) |
| `mediaEnabled` | received files, sending files |
| `templateManagementEnabled` | creating, deleting and refreshing templates |
| `flowsEnabled` | flows (also needs sending) |
| `broadcastsEnabled` | broadcasts (also needs sending and template sending) |

| Variable, per company deployment | What it is |
| --- | --- |
| `APP_WA_CLOUD_APP_SECRET` | The Wassel Messaging app secret, for checking webhook signatures |
| `APP_WA_CLOUD_VERIFY_TOKEN` | A random value this deployment answers Meta's subscription check with |
| `APP_WA_CLOUD_TOKEN` | A system-user token for this company's own WhatsApp account only |
| `APP_WA_CLOUD_TICK_SECRET` | The timer's secret, the same value as the vault's `whatsapp_cloud_tick_secret` |

## Not built yet

- **Step 8, other companies through Embedded Signup.** Each company has its own deployment, so for now the owner sets that company's token as above. Embedded Signup needs the app's login configuration, a server exchange of the code for the company's token, a safe place to keep that token per company, subscribing the account with the override, and registering the number. Real use waits for App Review.
- A customer who hides their number arrives with only a business-scoped id. The inbox keys threads by phone, so such a message waits in the dead-letter queue.
- Assigning a conversation from a flow: the engine knows the step, the builder does not offer it, and the runner skips it.
- The AI assistant does not answer on an official line: the webhook never queues it.

## Release to the test company (2026-11-03)

1. Done: migrations `20261103210000`, `20261103210100` and `20261103210200` applied to the test company under the release lock (release `20261103-official-whatsapp-532ad36`).
2. Done: the four variables in the test company's Vercel project (the app secret and token set by the owner, marked Sensitive) and `whatsapp_cloud_tick_secret` in its vault, next to `app_origin`.
3. Done: a reviewed change switched every part on.
4. Point Meta's app (or the test account's override) at `https://wd-test-wassel1.vercel.app/api/webhook/whatsapp-cloud` with the verify token, and subscribe to `messages`.
5. Add the test number in Settings → WhatsApp → Official lines, open it, and check it with Meta.

Another company follows the same steps once it has its own WhatsApp account and number. Until then its official-line screens show, but nothing can reach Meta for it.
