# Marketing «التفاعل» (Engagement)

Owner-approved 15 December 2026 (`research/marketing-product/APPROVED-STRUCTURE.md`). One Marketing section with two pages and a settings tab:

- **الوارد (Inbox)** `/m/engagement`: comments and private messages from every connected account in one list, with a conversation page `/m/engagement/:threadId` to reply, hide a comment, assign, mark done, correct the opinion reading, and send the person to Sales.
- **تحليل الآراء (Opinion analysis)** `/m/engagement/analysis`: what people say over 7, 30 or 90 days. It shows opinion shares, a daily chart, topics, platforms and projects, the negative comments and the questions, plus a written summary.
- **Marketing settings → التفاعل**: the company's switch for reading opinions with AI and for reading each comment on arrival, and a table of what each platform allows today.

WhatsApp stays in its own workspace and is not part of this section.

## Data (migration `20261220700000_marketing_engagement.sql`)

| Table | What it holds |
| --- | --- |
| `app_mkt_eng_threads` | One conversation: a comment with its replies under one post, or one private conversation. A Marketing root record with `mkt_client_id`, the client layer's owner trigger, boundary policy and link check (`docs/marketing/clients.md`). |
| `app_mkt_eng_items` | Every comment, reply and message, in and out, with its send state and its opinion reading (`sentiment`, `topics`, `buying_signal`, `is_question`, `read_by` ai/person). |
| `app_mkt_eng_digests` | Written summaries per client and period, matched exactly to the clients they cover. |
| `app_mkt_eng_settings` | `analysis_enabled`, `analysis_on_arrival`, both off. |

People never read the tables directly. Every reader and writer is a `SECURITY DEFINER` function that filters by the caller's visible marketing clients and by the client chosen in the frame.

A thread's opinion is derived from its items:
- **mixed** when it has both positive and negative items;
- otherwise the one that is present;
- **neutral** when items were read but neither positive nor negative;
- **unknown** when nothing was read. Unknown is never shown as neutral.

## Permissions (Marketing workspace)

| Key | Opens | Seeded from (owner may reverse) |
| --- | --- | --- |
| `engagement.view` | the section (existing key) | the frame migration |
| `engagement.inbox` (scoped) | the inbox: own (assigned to me), team (my team's and unassigned) or all | `engagement.view`, at the scope of the role's `content.view` (all when it has none) |
| `engagement.reply` | replying on the platform in the company's name | `publishing.publish` |
| `engagement.moderate` | hiding or showing a comment | `publishing.publish` |
| `engagement.assign` | assigning conversations | `content.assign` |
| `engagement.close` | done / open again | `engagement.view` |
| `engagement.to_sales` | sending a person to Sales | `engagement.view` |
| `engagement.analysis` | the analysis page | `performance.view` |
| `engagement.analysis_run` | AI reading and correcting a reading (uses the AI budget) | `performance.view` plus `studio.make` |
| `engagement.settings` | the settings tab | `studio.brand` |

The External agency role and the workspace's default role get none of these. The default role reaches every active person, so it would also reach an outside agency.

## Sending a person to Sales

`mkt_eng_to_sales` calls `sales_intake('social', …)`. This is the same door as the website form: it finds the client by phone, or it creates the client. The new source `'social'` is accepted alongside `'website'`. The platform, the post link and the note are kept in that client's arrival record (`app_sales_interactions.payload`). The Marketing campaign goes in as `marketing_campaign_id`, never as `campaign_id`, which Sales reads as an ad.

Then `mkt_eng_sales_task` makes the call, as `site_lead_task` does for the website: the new-lead first-call rule and service hours set its time, duty assignment picks the caller (`social_lead`), and the caller gets an in-app notice «من التواصل الاجتماعي (…) — اتصل الآن». The task is labelled «التواصل الاجتماعي: تعليق/رسالة خاصة على <platform> · <project>». When the intake has already opened a first call, that one is used; no second call is made. The answer names who will call.

Only the company's own conversations go to its Sales: a thread under another marketing client's post is refused (`mkt_eng_other_client`), and its project must be one of the company's. A number shared by several Sales clients is refused (`mkt_eng_phone_shared`) until Sales merges them. The thread then links to the client, and a thread is sent only once. The client's name shows in Marketing only to people who hold Sales `clients.view`.

The phone field is filled from the first mobile number the person wrote in their own messages (not a number someone else gave in a reply). Arabic-Indic digits count.

## Who sees and does what

- The inbox scope (`engagement.inbox`): own sees what is assigned to me; team sees my team's and the unassigned; all sees everything. Within it, every list, count, reading and analysis is limited to the marketing clients the person sees.
- A conversation is assigned only to an active member who holds the inbox and sees that conversation's client (`mkt_eng_can_hold`); the list of names on a conversation is exactly those people.
- The analysis counts, negatives and questions follow the same scope. A period summary reads every conversation of the period, so it is written only by someone whose inbox scope is all (`mkt_eng_summary_scope`).

## Opinion reading

The route `/api/marketing-engagement` has two AI actions, both behind the company's switch and its AI budget (feature `marketing_research`):
- `analyse` reads up to 40 unread comments per call with Haiku 5.5.
- `summarise` writes one summary of a period with Sonnet 5.5.

The batch is read under the person who asked (their clients and inbox); the readings and summaries are saved by the server with the service role (`app_mkt_eng_analysis_apply`, `app_mkt_eng_digest_save` are not granted to signed-in people), so nobody can file a reading or summary of their own as the AI's. A summary is filed under the clients the caller's own analysis read reported (`covers`).

Reading stops when the person leaves the page. A person with the inbox can correct any reading by hand, and a reading made by hand is never overwritten by AI.

## The timer (reading on arrival and polling)

`app-mkt-eng-tick` (migration `20261221500000_marketing_engagement_tick.sql`) runs every 30 seconds and posts `{"action":"tick"}` to `/api/marketing-engagement`, following the pattern of `app-wa-agent-tick`. The cron calls `app_mkt_eng_tick_claim()`, which lets it post only when:
- the vault holds `app_origin` and `mkt_eng_tick_secret`;
- no run is under way: the claim takes the run for 10 minutes and the route's note ends it, so runs never overlap and a post that gets no answer (refused before the route, cut off) waits 10 minutes;
- `app_mkt_eng_due()` finds work: an unread comment or message while the company reads on arrival (and reading is not resting), a poll of the switched-on platforms 5 minutes after the last one, or one call an hour so a platform switched on in the code is noticed.

Each comment or message sent to the AI and still unread afterwards is marked (`read_tries`, `read_tried_at`, by `app_mkt_eng_read_tried`, never after a budget refusal). The timer does not resend it for 10 minutes, and gives up after 3 of its own calls the AI answered without reading it (a refused, cut-off or unreadable answer was paid for, so it counts); a call that got no answer only delays it, and a person's read never counts. A person's own read from the analysis page takes every unread item, given up or not. A batch the AI answered without a single reading rests the timer 5 minutes.

The route answers only with `tickEnabled` on in `src/lib/isolation/marketingEngagement.ts` (off) and the bearer `APP_MKT_ENGAGEMENT_TICK_SECRET`. With the switch off it answers 503 and parks the timer for an hour. Otherwise it polls, reads up to 3 batches of 40 (none started 50 s after the request began), and tells the timer when to call again (`app_mkt_eng_tick_note`): 15 minutes after the AI budget refused, 5 after a failed read. The state row and `app_mkt_eng_due`, `app_mkt_eng_tick_claim`, `app_mkt_eng_tick_note` and `app_mkt_eng_read_tried` belong to the service role only; `app_mkt_eng_timer_ready` answers people with `engagement.view` or `engagement.analysis`.

The settings switch «قراءة التعليقات والرسائل فور وصولها» opens only while `tickEnabled` is on and `app_mkt_eng_timer_ready()` says the timer answered with its switch on within 2 hours (so the bearer and the vault secret are set for this company). Until then it shows off and says the Wassel team switches it on.

After each poll the timer keeps the counts per platform (`app_mkt_eng_sync_status`, for people who can see the section); the settings card names the posts no connected account matched, so the company knows which account to connect.

Switching the timer on (TEST first; a reviewed capability change): set `tickEnabled`, set `APP_MKT_ENGAGEMENT_TICK_SECRET` on the deployment, and put the same value in the company's vault as `mkt_eng_tick_secret` (and `app_origin` if missing).

## Platforms (all off)

Each platform action is switched separately in `src/lib/isolation/marketingEngagement.ts`, and every switch is off. A platform request also needs the environment variable `APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED=true`. Calls go through `guardedFetch` with `permitsMarketingEngagementPlatform`, which allows only the reviewed host, method and path for each action. The adapters live in `api/_lib/engagement/platforms.ts`. They are built to each platform's published API and tested against fakes, not observed live.

| Platform | Comments | Messages | Reply | Hide |
| --- | --- | --- | --- | --- |
| Facebook (Graph v26) | yes | yes (24 h window) | yes | yes |
| Instagram (Graph v26) | yes | yes (24 h window) | yes | yes |
| TikTok (Business API) | yes | not offered | yes | yes |
| X (v2) | yes | yes | yes | yes |
| LinkedIn (Community Management 202610) | yes | not offered | yes | not offered |
| Snapchat | not offered | not offered | not offered | not offered |

Snapchat publishes no API for reading or answering a public profile's comments or messages. The screens say so. Owner may reverse once Snap publishes one.

Messages on Meta can be answered only within 24 hours of the person's last message. After that, the reply box says why it is closed.

### Switching a platform on (TEST first)

1. Turn on the platform's actions in `marketingEngagementCapability.platforms`. This is a reviewed capability change.
2. Set `APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED=true` on the deployment.
3. Connect the account in Marketing → publishing accounts (Connect) with the scopes the platform needs to read and answer comments.
4. Meta's webhook: set `metaWebhookEnabled`, `APP_MKT_ENGAGEMENT_META_APP_SECRET` and `APP_MKT_ENGAGEMENT_META_VERIFY_TOKEN`, then subscribe the Page and Instagram account to `feed`, `comments` and `messages`.
5. Comments are read per post with the account of the post's own identity, else of its client; a post with neither is skipped (`no_account`). Never another client's account.
6. TikTok: TikTok's API for Business refuses Indian addresses, so every request to `business-api.tiktok.com` from a deployment goes through the relay in `sin1` (`api/tiktok-ads-relay.ts`, `src/lib/isolation/tiktokAdsRelay.ts`). The relay is open while TikTok ads **or** any TikTok engagement action is on, and its own network guard runs the reviewed rules again, so engagement being on opens no ads call, nor the reverse. The relay path sits in the always-on core module: it is an internal hop signed with the deployment's own secret, and each caller is gated by its own module.
7. Instagram private replies go through the linked Page: `POST /me/messages` with the Page's token (Instagram Messaging through Facebook Login).
8. Polling platforms (TikTok, X, LinkedIn) are read by the timer below, every 5 minutes while their comments are on.

## Decisions (owner may reverse)

- Permission seeding as in the table above.
- Snapchat is not supported.
- The timer exists but its switch stays off; reading on arrival opens with it.
- The TikTok relay is in the core module, so a company with Marketing but without paid ads can use TikTok engagement.
- Only the company's own conversations go to its Sales; other clients' people are passed to that client.
- A summary needs inbox scope all.
- The 24-hour window on Meta messages follows Meta's policy. No message tags are used.
- The inbox scope: own sees what is assigned to me; team sees my team's and the unassigned; all sees everything.

## Polish (15 Dec 2026, migration `20261221600000_marketing_engagement_polish.sql`)

- The number a person gave is taken only from that person's own words: items carry the platform's author id (`author_external_id`), and the hint matches it to the thread's person; older items without the id keep the name rule.
- The thread's person is the author of its first comment. A webhook reply names no person, and a later event renames the person only when it comes from that same person, so a reply by someone else never takes their place.
- The period summary speaks of people only in general: emails, handles and Saudi mobile numbers (in any digits), and any run of 10 or more digits, are taken out of the sample before it reaches the model; prices, dates and unit numbers stay. The model is told never to quote or name anyone.
- The last poll's counts keep a fixed reason for a platform that could not be read (the message stays in the server log); settings says it will try again, and advises connecting an account only to people with `marketing.connections_manage`.
- A reply or hide that did not go through keeps a fixed reason (`switched_off`, `not_connected`, `reconnect`, `refused`, `no_answer`, `failed`); the platform's or server's own text stays in the server log, and the database stores anything else as `failed` (an unclear send as `no_answer`; `app_private.mkt_eng_reason`, migration 20261222600000). The conversation page says why from that reason, and offers «إعادة الإرسال» only when sending again can work; a hide that needs reconnecting says so instead of «أعد المحاولة».
- That migration also repairs existing rows once: free-text reasons become the fixed ones, and a comment thread whose person came from a reply by someone else names the first comment's author again (by the author's id when the item has one; otherwise by name, with the stored id forgotten until the next event sets it; Instagram keeps that author's handle). A comment thread whose first comment is ours or was never stored names no person, as such a thread does today.
- The summary's number cleanup never takes the tail of a longer number, and its fallback takes only unbroken runs of 10 or more digits, so lists of unit numbers and dates stay; Saudi landlines and international numbers (+ or 00) are also removed. A bare 9-digit amount starting with 5 is written exactly like a mobile without its 0 and is removed (privacy first; owner may reverse).
- Counts read as Arabic for one and two («منها واحدة سلبية», «أُرسل واحد منهم»); the summary line says how many comments and messages it was written from.
- The inbox says when colleagues' names for «مسندة إلى» did not load, with a retry; the empty inbox offers to connect accounts only to people with `marketing.connections_manage`.
- The settings platforms table scrolls inside its own frame; a failed timer readiness check shows a retry.
