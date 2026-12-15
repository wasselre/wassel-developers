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

`mkt_eng_to_sales` calls `sales_intake('social', …)`. This is the same door as the website form: it finds the client by phone, or it creates the client and a first-call task. The new source `'social'` is accepted alongside `'website'`. The platform, the post link and the note are kept in that client's arrival record (`app_sales_interactions.payload`). The thread then links to the client, and a thread is sent only once.

The phone field is filled from the first mobile number the person wrote in the thread. Arabic-Indic digits count.

## Opinion reading

The route `/api/marketing-engagement` has two AI actions, both behind the company's switch and its AI budget (feature `marketing_research`):
- `analyse` reads up to 40 unread comments per call with Haiku 5.5.
- `summarise` writes one summary of a period with Sonnet 5.5.

A person can correct any reading by hand, and a reading made by hand is never overwritten by AI.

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
5. Polling platforms (TikTok, X, LinkedIn) are read by `POST /api/marketing-engagement {"action":"tick"}` with the bearer `APP_MKT_ENGAGEMENT_TICK_SECRET`. No cron calls it yet. Adding one is part of switching on (owner may reverse).

## Decisions (owner may reverse)

- Permission seeding as in the table above.
- Snapchat is not supported.
- No database cron for the tick until a platform is switched on.
- The 24-hour window on Meta messages follows Meta's policy. No message tags are used.
- The inbox scope: own sees what is assigned to me; team sees my team's and the unassigned; all sees everything.
