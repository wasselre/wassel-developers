# Meta: Tech Provider App Review (Facebook Login for Business, Pages, Instagram, Marketing API)

Spec: `docs/marketing/platforms/meta.md`. Deletion design: `docs/marketing/providers/meta-data-deletion.md`. Recordings: M-R1 to M-R8 in [recordings.md](../marketing/recordings.md). Rules for TEST, switches and who does what: [README](README.md). Rewritten 16 November 2026.

## 1. Where it stands

| Item | State |
| --- | --- |
| Business portfolio وصل العقارية | **Verified** (plan v1, 13 Nov). |
| Tech Provider | **Yes** (owner, 16 Nov). A Tech Provider is a business with "a legitimate need to access business data owned by other businesses"; without that status, a user with no role on the app cannot grant `ads_management`, `business_management`, `pages_*` or `instagram_*` permissions ([Tech Providers](https://developers.facebook.com/docs/development/release/tech-providers/), read 2026-11-16). |
| App "Wassel Marketing" | App ID 2643950019445026, Business type, owned by the portfolio. Basic Settings filled (privacy, terms and data-deletion links, domain wassel.re, Business category). **Icon not yet uploaded**: `Coding/Docs/build-plans/v1/assets/wassel-app-icon-1024.png`. |
| Facebook Login for Business | Redirect `https://connect.wassel.re/callback/meta`. Configuration "Wassel client connect", ID 1761920818632709, system-user token that does not expire (judgment call recorded 15 Nov: scheduled posts need lasting access; disconnect revokes). Its id goes in `APP_META_CONFIG_ID`. |
| Data deletion callback | `https://connect.wassel.re/data-deletion/meta` registered. Relay answers 503 until `META_DATA_DELETION_ENABLED=true` and `DATA_DELETION_COMPANY_ORIGINS` are set. |
| Permissions requested | The ten in `META_REQUIRED_SCOPES` (`api/_lib/connect/discovery/meta.ts`), the same ten configuration `1761920818632709` carries, plus `public_profile`. `read_insights` (Facebook Page post results) is asked for only while `metaFacebookPostResultsEnabled` is on (`metaRequiredScopes`), so it is not in this submission. `leads_retrieval` is left out until instant-form leads are built (B11). |
| App Review | **Not submitted.** Waits for recordings M-R1 to M-R8. |
| JavaScript SDK for the payment pop-up (B23) | "Login with the JavaScript SDK" and the allowed domain must be on in the app before the pop-up works (status, 15 Nov; spec §9.6). Claude turns them on after the owner's go. |
| Live mode | After App Review. Meta says to keep the app in Development until review is done ([submission guide](https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide), read 2026-11-16). |

Meta post results run for Instagram with the ten: `instagram_manage_insights` is already in the configuration, and with `metaPostResultsEnabled` on a connection without it needs reconnecting. Facebook Page post results have their own switch (`metaFacebookPostResultsEnabled` and `APP_META_FACEBOOK_POST_RESULTS_ENABLED`, off). Before turning it on, add `read_insights` to Facebook Login for Business configuration `1761920818632709`, to the app's permissions and to App Review; clients then see one additional consent line. Until then Wassel neither requires nor reads `read_insights`, and a connection without it stays connected.

## 2. What Meta asks for at submission

From the [submission guide](https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide) (read 2026-11-16):
- **A usage description and a screen recording for each permission.** "Do not copy and paste" descriptions between permissions. A permission without a recording is rejected.
- **At least one successful API call per permission within 30 days** before the "Request advanced access" button opens; the call can take up to 2 days to show. So every recording session is also the API-call evidence.
- Recordings: 1080p or better, screen width 1440 or less, app window only, mouse rather than keyboard, larger cursor, **English UI when possible**, captions where needed, **no audio** ("our reviewers will not listen to it").
- Reviewer instructions in App Verification. Reviewers use their own test accounts; do not give a personal login.
- 1024 × 1024 icon, privacy policy URL, app purpose, category and primary contact email (r.abanumay@wassel.re).
- **Data Handling Questions** if prompted (section 5).
- Accept the Platform Onboarding Terms (the owner accepts when Claude asks).
- Decision "within a week".

Also from the spec (§2, read 2026-11-11 from [permissions](https://developers.facebook.com/docs/permissions) and [access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels)): Facebook Login for Business needs **Advanced Access to `public_profile`** before going Live. Request it in the same submission.

Record in English (Wassel's language switch). Arabic screens may follow in a second cut with captions, but the English cut is the one to upload.

## 3. Permissions: use-case text and the recording for each

Each line is the text to paste in that permission's description box. Every one is different, as Meta asks.

| Permission | Use-case text (draft) | Recording |
| --- | --- | --- |
| `public_profile` | "When a client's marketing manager signs in with Facebook Login for Business, Wassel records the connecting person's Facebook user ID, so it can name who connected the account and delete their data when Meta sends a deletion request." | M-R1 |
| `pages_show_list` | "After signing in, the manager sees the Facebook Pages their business manages and chooses the one Page Wassel posts to and runs ads under. Without the list they cannot choose a Page." | M-R1 |
| `pages_read_engagement` | "Wassel reads the chosen Page's name and its linked Instagram professional account, so the manager can confirm which Page and Instagram account are connected. Wassel does not read Page followers or comments." | M-R1 |
| `business_management` | "Wassel lists the business portfolios the manager allowed and the ad accounts in them, with each account's status, currency and whether a payment method exists, so the manager picks the ad account their campaigns run on. The account stays the client's." | M-R1, M-R5 |
| `instagram_basic` | "Wassel reads the linked Instagram professional account's ID and username, so the manager can choose it as the account Wassel posts to and the identity their ads appear under." | M-R1 |
| `instagram_content_publish` | "A manager schedules an approved photo, carousel or Reel in Wassel; at the chosen time Wassel publishes it to the client's own Instagram professional account and shows the live link." | M-R2 |
| `pages_manage_posts` | "A manager schedules an approved post in Wassel; at the chosen time Wassel publishes it to the client's own Facebook Page and shows the live link." | M-R3 |
| `instagram_manage_insights` | "After Wassel publishes an approved Instagram photo, carousel, Reel or Story through the client's connected account, a marketing manager presses Update numbers to see that media's own views, reach and interactions in Wassel, with the read time and an honest delayed-data or error state." | M-R4 |
| `read_insights` (later) | "For a post Wassel published to the client's Facebook Page, a marketing manager presses Update numbers to read that post's media views, unique viewers, reactions and clicks. Wassel uses the Page token from someone who can analyse the Page and shows the numbers only in that client's workspace." | M-R4 |
| `pages_manage_ads` | "Wassel creates ads that run under the client's chosen Page and Instagram account, including ads that open a WhatsApp chat, from creative the client approved. Every ad is created paused." | M-R5 |
| `ads_management` | "Wassel creates the campaign, ad sets and ads in the client's own ad account, all paused. A person with permission turns a campaign on, pauses it, renames it or changes its lifetime budget. Wassel never turns an ad on by itself." | M-R5, M-R6 |
| `ads_read` | "Wassel reads spend, impressions, clicks and results for the client's campaigns and shows them on the campaign list, and reads the ad account's spend, spending limit and payment state for the client's account overview." | M-R7 |

**Reviewer instructions (draft for App Verification):**
> Wassel is web software for real-estate developers in Saudi Arabia. Open https://wd-test-wassel1.vercel.app and sign in with the reviewer login given in this form. Switch the language to English (top bar). Go to Ads → Connections (/m/connections) and click Connect on the Meta card; sign in with your test Facebook user and choose a business portfolio, ad account, Page and Instagram account. Back in Wassel, choose the ad account and the Page under "Your Meta campaigns". Social → Publishing (/m/publishing) schedules a post; Ads → Campaigns (/m/campaigns) creates paused campaigns; Ads → Spend (/m/spend) shows the account overview. Nothing is turned on or spent without a person's click.

The reviewer login is a TEST person (README). Whether Meta reviewers can complete Facebook Login for Business with their own test users against a Wassel test portfolio is NOT VERIFIED; the submission guide only says reviewers use their own test accounts.

## 4. Data-use answers per permission

Meta's form asks how each permission's data is used; the Data Use Checkup repeats it yearly ([data handling questions](https://developers.facebook.com/docs/development/release/data-handling-questions), read 2026-11-16). These answers match the live [privacy policy](https://wassel.re/privacy) (sections 4 and 9) and the code.

Common to all eleven in this submission (`public_profile` and the ten in `META_REQUIRED_SCOPES`), and to `read_insights` once it is asked for:
- **Where it is stored:** only in the client company's own Supabase project (Mumbai, `ap-south-1`). Companies never share a database (AGENTS.md rule 3). Access tokens are in that project's Vault, never sent to the browser.
- **Who sees it:** people at the client company whose Marketing role allows it. Wassel staff see it only when the client asks for support. NOT VERIFIED: the owner confirms this support-access wording.
- **Retention:** «فصل الحساب» / "Disconnect" deletes the access token at once and keeps a revoked account row for history (shown under «فُصلت سابقاً» / "Disconnected earlier"). Migration `20261112302100` adds a daily purge of revoked client-owned rows within 30 days of disconnect, with their revoked client-owned children; if a campaign on that account still holds wallet money, deletion happens the night after the hold closes. Live and Wassel-managed children stay untouched. Meta holds wait only for campaigns linked to that ad account, and Google holds only for the selected customer or its login, with per-platform waiting when no campaign/account link exists. Spend and billing records are kept as accounting records.
- **Deletion, four ways:**
  1. **30 days after disconnect (automatic retention):** the nightly `app-connection-purge` job deletes eligible rows through the same Vault-and-registry erase helper as in-app erase. It runs at 22:20 UTC with a 29-day `revoked_at` threshold so deletion lands within 30 days; an open linked wallet hold delays it until the night after the hold closes. Live on TEST since 16 November 2026 (release `connector-2026-11-16T20:14:14.037Z-2325be126965`; pg_cron `app-connection-purge` at `20 22 * * *` UTC, 29 days); production companies pending their release. Before giving Meta the 30-day answer, confirm the first nightly run (an `app_platform_data_deletions` row with source `retention_purge`, or the job's `cron.job_run_details` entry).
  2. **In-app erase (B12):** on `/m/connections`, «حذف البيانات المحفوظة» / "Delete stored data" deletes the token and the account record at once, with the accounts under it. It needs `marketing.connections_erase`.
  3. **Meta's callback:** when a person removes the app, Meta posts to `https://connect.wassel.re/data-deletion/meta`; the relay finds every company holding that person's data, deletes it, and returns a status link.
  4. **By email:** https://wassel.re/data-deletion, info@wassel.re.
- **Not done with any of it:** no selling, no sharing with other clients, no ad targeting outside the client's own campaigns, no AI model training. NOT VERIFIED: the owner confirms "no AI training" (the privacy policy says it for Google data only).

| Permission | What data | Why | How it is used |
| --- | --- | --- | --- |
| `public_profile` | The connecting person's Facebook user ID (`GET /me?fields=id`). | To show who connected, and to match Meta deletion requests to stored rows. | Stored with the connection row; used only for "connected by" and deletion. |
| `pages_show_list` | IDs and names of Pages the person manages, and each Page's token (`me/accounts`). | So the client chooses one Page. | Listed on `/m/connections`; the chosen Page's token is kept in Vault. |
| `pages_read_engagement` | The chosen Page's identity and linked Instagram account ID. | To read and pair the Page with its Instagram account. | The Page and linked account are shown in the picker. No Page followers, comments or aggregate Page-post insights are read with this permission; `read_insights` supplies those post metrics. |
| `business_management` | Business portfolio ID and name; ad account ID, name, status, currency and whether a payment method exists (`id,account_id,name,account_status,currency,funding_source`). | So the client chooses its ad account, and Wassel can warn when ads cannot run. | Shown in the picker; the chosen account is stored as client-owned. |
| `instagram_basic` | The Instagram professional account's ID and username. | To show and choose the posting account. | Shown on `/m/connections` and the publishing screen. |
| `instagram_content_publish` | The created media ID, permalink and status of Wassel's own posts. | To publish the approved post and confirm it went out. | Stored on the publication row; the link is shown to the client. |
| `pages_manage_posts` | The created post ID and permalink of Wassel's own Page posts. | Same, for the Facebook Page. | Same. |
| `instagram_manage_insights` | Aggregate `views`, `reach`, `likes`, `comments`, `saved`, `shares` and `total_interactions` for Wassel's own IG media, with the Story subset documented in the platform spec. | To show the client how its published media performed. | New snapshots on `/m/social/results`, with source/read time; empty and failed reads remain distinct and no individual profile is read. |
| `read_insights` (later) | Aggregate `post_media_view`, `post_total_media_view_unique`, `post_reactions_by_type_total` and `post_clicks` for Wassel's own Page posts. | To show the Page post's views, unique viewers, reactions and clicks. | New snapshots on `/m/social/results`; Facebook engagement remains unknown rather than being inferred. |
| `pages_manage_ads` | IDs of ads and creatives Wassel creates under the Page. | To create ads under the client's Page identity. | Stored per campaign so Wassel can pause or report on them. |
| `ads_management` | IDs, names, status and budgets of the campaigns, ad sets and ads Wassel creates; the ad account's spending limit. | To create paused campaigns and change status or lifetime budget on a person's click. | Stored per campaign; shown on `/m/campaigns`. |
| `ads_read` | Spend, impressions, clicks, results per campaign; the account's currency, amount spent, spending limit, balance due, status and payment-method type (B23 overview). | To show results and the account overview. | Shown on `/m/campaigns` and `/m/spend`. No Wassel fee is charged on Meta spend (owner, 16 Nov). |

## 5. Data Handling Questions (draft answers)

The questions, from Meta's [question preview](https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/data-handling-questions/questions-preview) (read 2026-11-16):

| # | Question | Draft answer |
| --- | --- | --- |
| 1 | Do data processors or service providers have access to Platform Data? | Yes. |
| 2 | Their service categories | IT solutions and services (cloud storage and processing): Supabase (database), Vercel (hosting and the connect relay). |
| 3 | Countries where they process it | India (Supabase `ap-south-1`, Vercel `bom1`, AGENTS.md). The relay project `wassel-connect`'s region is NOT VERIFIED; check it in Vercel. |
| 4 | Responsible entity and its country | The legal entity on the privacy policy, Saudi Arabia. **Owner confirms** the exact legal name matches the portfolio. |
| 5 | National security requests in the past 12 months | Owner answers (a legal statement). Expected "No"; NOT VERIFIED. |
| 6 | Policies for requests from public authorities | Owner chooses. Meta's options: legality review, a process to challenge unlawful requests, data minimisation, documenting requests. None is written in Wassel's policy today; NOT VERIFIED. |

## 6. Screencast plan per permission

One upload per permission, as Meta asks. Record each scenario once (M-R1 to M-R8 in [recordings.md](../marketing/recordings.md)), then cut a copy for each permission that starts at the sign-in and shows that permission's use. Whether one file may be uploaded under several permissions is NOT VERIFIED; cutting per permission avoids the question.

| Upload for | Cut from | Must show |
| --- | --- | --- |
| `public_profile` | M-R1 | The Facebook Login for Business dialog, then "Connected by" on the card. |
| `pages_show_list` | M-R1 | The Page list in the dialog and the Page list in Wassel's picker. |
| `pages_read_engagement` | M-R1 | The chosen Page with its linked Instagram account in the picker. |
| `business_management` | M-R1 | The portfolio and ad account lists, then «استخدم هذا الحساب لحملاتك» / "Use this account for campaigns". |
| `instagram_basic` | M-R1 | The Instagram account name in the picker and on the publishing screen. |
| `instagram_content_publish` | M-R2 | Schedule → «منشور» / "Published" → the live post on Instagram. |
| `pages_manage_posts` | M-R3 | Schedule → published → the live post on the Page. |
| `instagram_manage_insights` | M-R4 | Update numbers on an Instagram post, the metrics, source and as-of time. |
| `read_insights` (later) | M-R4, only once Facebook post results are offered | Update numbers on a Facebook Page post, including views, unique viewers, reactions and clicks. |
| `pages_manage_ads` | M-R5 | The paused ad in Ads Manager, under the client's Page. |
| `ads_management` | M-R5, M-R6 | Paused creation, then turn on, pause and budget change. |
| `ads_read` | M-R7 | "Update numbers" and the account overview on `/m/spend`. |

M-R8 (disconnect, erase, deletion callback) is not tied to a permission. Keep it for the Data Use Checkup and any question about deletion.

## 7. Gaps to close before submitting

1. **Insights still need live evidence.** B10 implements the insights edge for both `instagram_manage_insights` and `read_insights`, with the separate `metaPostResultsEnabled` and `APP_META_POST_RESULTS_ENABLED` gates off by default; Facebook Page posts also need `metaFacebookPostResultsEnabled` and `APP_META_FACEBOOK_POST_RESULTS_ENABLED` (off). Synthetic tests are not live API proof. For this submission: activate post results on TEST with the Facebook switch off, confirm `instagram_manage_insights` on the connection, record M-R4 for Instagram, and check that each permission has a successful API call in the last 30 days before submitting.
2. **Closed by migration `20261112302100`, live on TEST (release `connector-2026-11-16T20:14:14.037Z-2325be126965`, 16 November 2026); production companies pending.** The migration adds the daily `app-connection-purge` job and its PGlite coverage, so eligible client-owned rows are deleted within 30 days of disconnect instead of remaining until manual erase or a Meta deletion request; if a campaign on that account still holds wallet money, deletion happens the night after the hold closes. The job is scheduled on TEST (`20 22 * * *` UTC, 29-day threshold). Before giving Meta the 30-day answer, confirm the first nightly run (an `app_platform_data_deletions` row with source `retention_purge`, or the job's `cron.job_run_details` entry).
3. **Access Verification: needed or not?** Meta's Access Verification page says it is "no longer required", while the Tech Providers page still describes it as the way a business is approved as a Tech Provider ([access verification](https://developers.facebook.com/docs/development/release/access-verification), [Tech Providers](https://developers.facebook.com/docs/development/release/tech-providers/); `platform-applications.md` §4.1 item 4 and question M5). The owner reports Tech Provider status on 16 Nov; Claude checks in the App Dashboard whether an Access Verification step is still shown as open before submitting. NOT VERIFIED.
4. **TEST has no approved organic post and no synced Meta campaign** (status, 13 Nov). M-R2, M-R3, M-R5 and M-R6 need sample data on a reviewer sample project first.
5. **Publishing needs the cron** (`/api/cron/instagram`) and the publishing switches (README, "Posting routes").
6. **`ads_read` with a client-owned account.** The insights import checks the deployment's own Meta ad account (`metaInsightsPathEnabled` needs `binding.adAccountId`). Whether "Update numbers" reads the account chosen in the picker is NOT VERIFIED; check before recording M-R7.
7. **The payment pop-up** needs the JavaScript SDK setting in the Meta app. Whether `FB.ui({ method: 'ads_payment' })` works for Saudi accounts in SAR is NOT VERIFIED (spec §9; plan question M10).
8. **Icon** not uploaded.

## 8. What the app does not do (for reviewers' questions)

- It never shows or sends a token to the browser.
- It creates campaigns, ad sets and ads paused and never turns one on by itself. Generic Graph writes are off (`writesEnabled: false`); only pause, resume, rename and lifetime budget, one object at a time.
- It does not pay Meta and charges no fee on Meta spend; Meta bills the client's own payment method.
- It does not check licences or approve ads; each client answers for its own (terms, section 5).
- It does not read Page followers, Messenger conversations, comments or lead data.
- It does not create business portfolios or ad accounts.

## 9. After approval

- Switch the app to **Live**.
- **Marketing API Full Access**: at least 500 Marketing API calls in 15 days with under 15% errors, then App Review (spec §2).
- Second submission: `leads_retrieval` and `pages_manage_metadata` once instant-form leads (B11) are built.
- Data Use Checkup once a year ([data use checkup](https://developers.facebook.com/docs/development/maintaining-data-access/data-use-checkup), cited in `platform-applications.md` §4.1).
