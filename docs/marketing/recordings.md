# Recordings list for platform reviews

Every recording Wassel needs, per platform. Written 16 November 2026 (B22) from the guides in [docs/app-review/](../app-review/README.md), the status file and the code on `origin/main` (`e37ae1a9`). Switch names, routes and button labels are the ones in the code today. Words like B14, scope and sandbox are explained in the [README glossary](../app-review/README.md#words-used-here).

## Index

| ID | Purpose | Owner needed | Blocked by |
| --- | --- | --- | --- |
| [M-R1](#m-r1-connect-meta-and-choose-accounts) | Meta: connect and choose accounts | Facebook test-user sign-in | — |
| [M-R2](#m-r2-post-to-instagram) | Meta: post to Instagram | — | Publishing cron |
| [M-R3](#m-r3-post-to-the-facebook-page) | Meta: post to the Facebook Page | — | Publishing cron |
| [M-R4](#m-r4-post-results-from-meta) | Meta: post results from Meta | — | TEST activation and live recording |
| [M-R5](#m-r5-create-a-paused-campaign) | Meta: create a paused campaign | Ads Manager sign-in if asked | — |
| [M-R6](#m-r6-turn-on-pause-and-budget) | Meta: turn on, pause, budget | Card on the test ad account; yes and an amount for spend | — |
| [M-R7](#m-r7-numbers-and-the-account-overview) | Meta: numbers and account overview | — | — |
| [M-R8](#m-r8-disconnect-erase-and-metas-deletion-request) | Meta: disconnect, erase, deletion request | Facebook test-user sign-in | Record last |
| [G-R1](#g-r1-connect-google-ads-and-choose-the-account) | Google: connect and choose the account | Google sign-in | Google Ads test advertiser |
| [G-R2](#g-r2-create-a-paused-search-campaign) | Google: paused Search campaign | Clicks in Incognito (Google refuses automated browsers) | Google's `adwords` approval, then E5 stage 1 switches |
| [G-R3](#g-r3-monthly-google-ads-statement) | Google: monthly statement | Clicks in Incognito | As G-R2; real numbers need a real advertiser's spend |
| [T-R1](#t-r1-connect-tiktok) | TikTok: connect | Sandbox test-account sign-in | — |
| [T-R2](#t-r2-post-a-video-with-tiktoks-posting-rules) | TikTok: post a video | — | Publishing cron |
| [T-R3](#t-r3-post-after-the-audit) | TikTok: post after the audit | — | TikTok audit |
| [T-R4](#t-r4-connect-the-tiktok-ad-account) | TikTok: connect the ad account (API for Business) | TikTok for Business sign-in and emailed code; app id and secret | Approved API for Business app |
| [T-R5](#t-r5-create-a-paused-tiktok-campaign) | TikTok: paused campaign, ad group and ad; read the report | Set up in TikTok Ads Manager: SAR ad account, linked TikTok account, one video | T-R4 |
| [X-R1](#x-r1-connect-x) | X: connect | X sign-in | — |
| [X-R2](#x-r2-one-real-post) | X: one real post | Buy credits with an amount | Credits |
| [L-R1](#l-r1-full-oauth-flow) | LinkedIn: full sign-in | LinkedIn sign-in; secret | Owner sign-in |
| [L-R2](#l-r2-post-to-the-page) | LinkedIn: post to the Page | — | L-R1 |
| [L-R3](#l-r3-comments-and-member-data) | LinkedIn: comments | — | L-R2; LinkedIn switch off by default |
| [S-R1](#s-r1-connect-snapchat) | Snapchat: connect | Snapchat sign-in; terms; secret | Owner sign-in |
| [S-R2](#s-r2-before-the-allowlist) | Snapchat: before the allowlist | — | S-R1 |
| [S-R3](#s-r3-post-after-the-allowlist) | Snapchat: Story or Spotlight | Send the allowlist email | Snap allowlist |
| [S-R4](#s-r4-paused-campaign-on-a-test-ad-account) | Snapchat: paused campaign → ad squad → ad on a `test: true` account | Yes to the set-up script, then run it with `--apply` | S-R1 |

## Rules for every recording

- **TEST company only:** `https://wd-test-wassel1.vercel.app`. No customer company in view: check the company switcher, page titles and sample data first.
- **Wassel's own test accounts only.** No real spend without the owner's yes and an amount.
- Sign in to TEST as the recording person with Marketing roles, **not** a system owner.
- **English UI** for Meta and Google. Arabic is fine for the others, with English captions where a step is not obvious.
- Meta: 1080p or better, screen width 1440 or less, app window only, no audio ([submission guide](https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide), read 2026-11-16). TikTok: each video under 50 MB ([app review guidelines](https://developers.tiktok.com/doc/app-review-guidelines), read 2026-11-16). Google: unlisted YouTube, client ID visible in the address bar ([sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), read 2026-11-16).
- No secret, token, password or ID number on screen. Cut it if one appears.

## Who records

**Claude drives every step in the owner's Chrome** and uploads the files. The owner is needed for two things:
- **Sign-in:** when a platform login is not already signed in, Claude stops at that screen and the owner types the password or code.
- **The video file:** Claude's Chrome tools record GIFs, not video files. So **the owner starts and stops the Mac screen recording (Shift-Cmd-5) for each session**, and Claude drives the steps in between.

## Shared preparation (once, before any recording)

1. The owner says "go" for a recording session and is ready to start the Mac screen recording.
2. Claude creates the TEST recording person (and the reviewer person) after the owner's yes; the owner sets the passwords.
3. Claude adds sample data on a reviewer sample project on TEST: one approved organic photo post, one approved organic video, one approved ad creative. All fake.

Technical:
- Relay project `wassel-connect`: `APP_CONNECT_ENABLED=true`, `CONNECT_ALLOWED_ORIGINS=https://wd-test-wassel1.vercel.app` (Claude in Vercel, owner's go).
- wd-test: `APP_CONNECT_ENABLED=true` (`APP_CONNECT_STATE_SECRET` is already set).
- One reviewed capability change on `main` (Kimi writes, Claude reviews), reaching TEST only, no rollout: `config/social-connect.json` `connectEnabled: true`. Each recording's own Technical line names its other switches and environment.

## Meta (App Review, Tech Provider app "Wassel Marketing")

Test assets for every Meta recording: a Facebook test user; a Wassel test Page with a linked Instagram professional account; a Wassel test ad account in a Wassel portfolio.

### M-R1. Connect Meta and choose accounts

For: `public_profile`, `pages_show_list`, `pages_read_engagement`, `business_management`, `instagram_basic`. Screen: `/m/connections`. Record it from `https://test.app.wassel.re`: the connect state returns to the address the flow started from.
1. The Meta card shows not connected. Click «ربط الحساب» / "Connect".
2. Facebook Login for Business: choose the business portfolio, ad account, Page and Instagram account; grant all.
3. Back in Wassel: the green notice, then «اذهب إلى الاختيار» / "Go to the choice".
4. Under «حملاتك في Meta» / "Your Meta campaigns", search and pick the ad account: «استخدم هذا الحساب لحملاتك» / "Use this account for campaigns".
5. Pick the Page and Instagram account: «استخدم هذه الصفحة وهذا الحساب» / "Use this Page and account".
6. The card shows the portfolio, Page and Instagram rows and "Connected by". No token appears.

- **Owner needed:** Facebook test-user sign-in.
- **Blocked by:** nothing.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET` (owner, `set-secret.sh`), `APP_META_CONFIG_ID`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`. The login configuration carries ten permissions without `read_insights`; that is enough while Facebook post results stay off (`metaFacebookPostResultsEnabled`).

### M-R2. Post to Instagram

For: `instagram_content_publish`. Screen: `/m/publishing`.
1. «جدولة منشور» / "Schedule publication".
2. Choose the approved photo (or carousel, Reel). The Instagram channel says it posts through Wassel's own connection.
3. Pick a time a few minutes ahead; «جدولة النشر التلقائي» / "Schedule automatic publishing".
4. It turns «منشور» / "Published"; «فتح المنشور المباشر» / "Open live post".
5. The same post on the test Instagram account.

- **Owner needed:** none.
- **Blocked by:** publishing cron (shared preparation); M-R1.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `APP_META_ORGANIC_ENABLED=true`, `APP_INSTAGRAM_ENABLED=true`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`; `config/social-adapters.json` `metaOrganicEnabled: true`; `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`.

### M-R3. Post to the Facebook Page

For: `pages_manage_posts`. Screen: `/m/publishing`.
1. As M-R2, with the Facebook channel.
2. The live post on the test Page.

- **Owner needed:** none.
- **Blocked by:** as M-R2.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `APP_META_ORGANIC_ENABLED=true`, `APP_INSTAGRAM_ENABLED=true`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`; `config/social-adapters.json` `metaOrganicEnabled: true`; `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`.

### M-R4. Post results from Meta

For: `instagram_manage_insights` (and `read_insights` only once Facebook post results are offered). Screen: `/m/social/results`.
1. Open an Instagram media post published through Wassel's own Meta connection, then press «تحديث الأرقام» / "Update numbers".
2. Show its views, reach and interactions, with Meta as the source and the Riyadh "numbers as of" time. Only once Facebook post results are offered: repeat for a Facebook Page post to show `read_insights` in use. Until then the screen shows no Facebook numbers or Clicks column.
3. Show that a missing number remains a dash, and that an empty answer says Meta may take up to 48 hours rather than inventing zeroes.
4. If Meta refuses a post or asks the app to slow down, show its plain-language state beside that post. Earlier automatic-publishing numbers and their source/time remain visible.

- **Owner needed:** none.
- **Blocked by:** activation on TEST and live observation, not by B10 code. Technical: `config/social-adapters.json` `metaPostResultsEnabled: true` (on since 28 Nov); env `APP_META_POST_RESULTS_ENABLED=true`; the Meta connection must grant `instagram_manage_insights`. Leave `metaFacebookPostResultsEnabled` and `APP_META_FACEBOOK_POST_RESULTS_ENABLED` off: they need `read_insights` in configuration `1761920818632709`, in the app's permissions and in App Review first. M-R2/M-R3 supply the published posts. The implementation and synthetic tests do not prove a live Meta response; record this screen before submitting.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`.

### M-R5. Create a paused campaign

For: `ads_management`, `pages_manage_ads`, `business_management`. Screens: `/m/campaigns`, `/m/campaigns/:id`.
1. «حملة جديدة» / "New campaign" on the sample project, with a lifetime budget and an end date.
2. On the campaign page, choose the destination **website or WhatsApp**. Not the instant form: `leads_retrieval` is not requested.
3. «فحص الملفات وتجهيز الإعلانات» / "Check files and prepare ads".
4. «إنشاء جميع الإعلانات متوقفة» / "Create all ads as paused". The notice says all stay paused.
5. In Meta Ads Manager: the same campaign, ad sets and ads, paused, in the account chosen in M-R1, under the chosen Page.

- **Owner needed:** Ads Manager sign-in, if Chrome asks.
- **Blocked by:** M-R1; approved ad creative.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `META_APP_ID`, `META_APP_SECRET`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`; env `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`.

### M-R6. Turn on, pause and budget

For: `ads_management`. Screen: `/m/campaigns`.
1. On the paused campaign's row, «تشغيل» / "Turn on".
2. The dialog «تشغيل في ميتا» / "Turn on at Meta": goes live at Meta, lifetime budget; «تشغيل وبدء الإنفاق» / "Turn on and start spending".
3. "Meta confirmed the change."
4. «إيقاف» / "Pause" at once.
5. «تغيير الميزانية الكاملة» / "Change the lifetime budget".

Without the owner's yes and an amount, record up to the dialog and cancel.

- **Owner needed:** a card on Wassel's test ad account in Meta; yes and an amount for any spend.
- **Blocked by:** M-R5.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `META_APP_ID`, `META_APP_SECRET`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`; env `APP_META_MANAGE_ENABLED`; `APP_META_SPENDING_ENABLED` only for an approved spend test.

### M-R7. Numbers and the account overview

For: `ads_read`. Screens: `/m/campaigns`, `/m/spend`.
1. «تحديث الأرقام» / "Update numbers": spend and results.
2. «الإنفاق ورسوم وصل» / "Spend and Wassel fees" opens `/m/spend`. Caption: "Wassel charges no fee on Meta spend; Meta bills the client."
3. The Meta account overview: currency, amount spent, spending limit, payment state.
4. «إضافة وسيلة دفع في ميتا» / "Add a payment method in Meta" opens Meta's own pop-up. Close it, then «قراءة الحالة من ميتا مجدداً» / "Check again with Meta".

- **Owner needed:** none.
- **Blocked by:** M-R5. NOT VERIFIED that "Update numbers" reads the client-owned account chosen in M-R1; check first.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `META_APP_ID`, `META_APP_SECRET`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`; env `APP_META_INSIGHTS_ENABLED`; `src/lib/isolation/metaBilling.ts` `overviewEnabled`, `paymentDialogEnabled`, with `APP_META_BILLING_ENABLED`, `VITE_META_APP_ID`, `VITE_META_PAYMENT_DIALOG_ENABLED`, `VITE_META_PAYMENT_DIALOG_ORIGIN`; `metaClientFeeEnabled` stays **off**; the JavaScript SDK setting on in the Meta app (Claude, after the owner's go).

### M-R8. Disconnect, erase and Meta's deletion request

For: data deletion; Data Use Checkup. Screens: `/m/connections`, wassel.re, `connect.wassel.re/data-deletion/status`.
1. «فصل الحساب» / "Disconnect". The warning opens; show it, then «إبقاء الحساب» / "Keep account" (or «فصل الحساب» / "Disconnect account" to go through with it).
2. «حذف البيانات المحفوظة» / "Delete stored data": the list of what is deleted; type the account name; «حذف البيانات» / "Delete data"; the notice with the code.
3. Open https://wassel.re/data-deletion.
4. Remove the app in the Facebook test user's settings; open the status link Meta's callback returns.

- **Owner needed:** Facebook test-user sign-in.
- **Blocked by:** record after M-R1 to M-R7, because this deletes the test connection.
- Technical: wd-test `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`; `config/social-connect.json` `platforms.meta.enabled: true`; `metaAdAccountPickerEnabled: true`; `src/lib/isolation/platformDataDeletion.ts` `enabled: true`; env `APP_PLATFORM_DATA_DELETION_ENABLED=true`; relay `META_DATA_DELETION_ENABLED=true`, `META_APP_SECRET`, `DATA_DELETION_COMPANY_ORIGINS=https://wd-test-wassel1.vercel.app`.

## Google Ads (sensitive-scope verification; Standard access later)

Checked live on 29 November 2026: the consent screen is External and **In production**, the Wassel Marketing brand is verified and shown, and the Cloud project has **Basic** Google Ads API access. There is no test-user list, so any Google user can sign in. Until Google approves the sensitive `adwords` scope, sign-ins count toward Google's 100-user cap (0 used on 29 November) and Google may show its unverified-app screen.

### G-R1. Connect Google Ads and choose the account

For: OAuth verification of `adwords`. Screen: `/m/connections`. Record it from `https://test.app.wassel.re`: the connect state returns to the address the flow started from.
1. English UI. The Google Ads card: pause on the data-use notice above Connect ("Wassel uses Google sign-in to find the Google Ads accounts you can access…" and the privacy-policy link), then Connect.
2. **Pause on the address bar** showing Google's consent URL with `client_id`.
3. The consent screen with the app name "Wassel Marketing" and the Google Ads scope.
4. Allow. Back in Wassel: the Google login row.
5. Under «حملاتك في Google» / "Your Google campaigns", the accounts, with manager accounts marked; «استخدم هذا الحساب لحملاتك» / "Use this account for campaigns".

- **Owner needed:** Google sign-in with the dedicated test identity.
- **Blocked by:** a Google Ads test advertiser (non-manager) that the test identity can reach directly. Brand verification is published (checked 29 November); the data-use notice ships to TEST with this change.
- Technical: wd-test `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET` (set since 16 November); `config/social-connect.json` `platforms.google_ads.enabled: true`.

### G-R2. Create a paused Search campaign

For: Google's second `adwords` review (campaign management). Screen: `/m/campaigns` ("Your Google campaigns"). Updated 29 November 2026: the scene-by-scene script, switch order and checks are in the Google E5 runbook (onboarding folder, `GOOGLE-E5-RUNBOOK.md`).
1. `/m/connections`: "Google campaigns run on: Wassel Ads Test Advertiser (300-022-3874)".
2. `/m/campaigns`: "New Google Search campaign" → fill the form (fake keywords, 3 headlines, 2 descriptions, landing page, lifetime budget, dates) → create. Wassel says "The Google campaign was created paused. No spending has started."
3. Google Ads (as the test sign-in) shows the campaign **Paused** in the test advertiser.
4. Back in Wassel, "Update numbers": zero clicks and cost (Google test accounts never serve ads).

- **Owner needed:** Saad clicks in an Incognito window and Claude films the real screen (the G-R1 method; Google refuses automated browsers). No turn-on in this video.
- **Blocked by:** Google's approval of the first `adwords` review, then E5 stage 1. The test advertiser 300-022-3874 is a Google test account: it can't serve ads or have billing, so a turn-on there is refused (`client_billing_missing`).
- Technical: `config/ad-platforms.json` `platforms.google_ads.adsEnabled: true`; `config/google-ads-wassel-pays.json` `campaignsEnabled: true`; wd-test `APP_GOOGLE_ADS_ENABLED=true`, `APP_GOOGLE_ADS_CAMPAIGNS_ENABLED=true` (plus `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET`, set since 16 November), then redeploy. Customer-pays turn-on adds `clientPaysEnabled` and `APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED`.

### G-R3. Monthly Google Ads statement

For: Google's second review (scope use); third-party policy. Screen: `/m/spend`.
1. "Monthly Google Ads statement": customer ID, Google's cost, clicks, impressions, currency, with no Wassel fee.

- **Owner needed:** Saad clicks in Incognito, Claude films.
- **Blocked by:** as G-R2. "Update numbers" fills the statement for campaigns with no wallet hold too (customer pays). A Google test account reports no cost, so on TEST the month shows "No Google cost is recorded for this month." Real numbers need a real advertiser's spend (Saad's yes and an amount).
- Technical: as G-R2.

## TikTok (app review; Content Posting audit)

Record in the **Developer Portal sandbox** with a Wassel-owned **private** TikTok test account.

### T-R1. Connect TikTok

For: app review (`user.info.basic`). Screen: `/m/connections`. Record it from `https://test.app.wassel.re`: the connect state returns to the address the flow started from.
1. The TikTok card: «ربط الحساب» / "Connect".
2. TikTok's authorisation page lists both scopes; approve.
3. The card «متصل» / "Connected" with the profile row and the account name.

- **Owner needed:** sign-in to the sandbox test account.
- **Blocked by:** nothing. NOT VERIFIED whether the sandbox has its own client key that must replace `APP_TIKTOK_CLIENT_ID` on wd-test.
- Technical: wd-test `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET` (owner, `set-secret.sh`); `config/social-connect.json` `platforms.tiktok.enabled: true`.

### T-R2. Post a video with TikTok's posting rules

For: app review (`video.publish`); audit. Screen: `/m/publishing`.
1. «جدولة منشور», the approved video, channel TikTok on Wassel's own route.
2. The TikTok panel shows:
   - the creator's nickname; the maximum length and the processing note;
   - «من يمكنه المشاهدة» / "Who can watch" with no default (before the audit: forced "Only me", with the notice);
   - «التعليقات» / "Comments", Duet and Stitch unticked, greyed when the account turns them off;
   - «الإفصاح عن محتوى تجاري» / "Disclose commercial content", off; switch it on to show «علامتك — محتوى ترويجي» / "Your brand — Promotional content" and «محتوى بمقابل — شراكة مدفوعة» / "Branded content — Paid partnership"; publishing is blocked until one is ticked;
   - «المحتوى بمقابل لا يمكن أن يكون خاصًا.» / "Branded content cannot be private.";
   - the Music Usage Confirmation line (and the Branded Content Policy line when branded content is ticked).
3. Schedule; it publishes.
4. The post on the private test account in TikTok.

- **Owner needed:** none (TikTok sign-in if the web view asks).
- **Blocked by:** publishing cron; T-R1; approved video.
- Technical: wd-test `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET`, `APP_TIKTOK_ENABLED=true`; `config/social-connect.json` `platforms.tiktok.enabled: true`; `config/ad-platforms.json` `platforms.tiktok.organicEnabled: true`; `tiktokAuditPassed` stays `false`; `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`.

### T-R3. Post after the audit

For: audit follow-up; Wassel's records. Screen: `/m/publishing`.
1. As T-R2. "Who can watch" now shows the account's public options, still with no default.

- **Owner needed:** none.
- **Blocked by:** TikTok's audit.
- Technical: wd-test `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET`, `APP_TIKTOK_ENABLED=true`; `config/social-connect.json` `platforms.tiktok.enabled: true`; `config/ad-platforms.json` `platforms.tiktok.organicEnabled: true`; `tiktokAuditPassed: true` (reviewed change); `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`.

### T-R4. Connect the TikTok ad account

For: TikTok API for Business (advertiser authorization); Wassel's records. Screen: `/m/campaigns` → «حملاتك على تيك توك» / "Your TikTok campaigns". Record it from `https://test.app.wassel.re`. Built 2026-11-17 (B14), switched off, tested with documented-example fakes only.
1. «ربط حساب إعلانات تيك توك» / "Connect a TikTok ad account".
2. TikTok's page lists the app's permissions; agree to the Platform Service Agreement; confirm the emailed code.
3. Back on `/m/campaigns`: «رُبط حساب إعلانات تيك توك واحد.» (or the count), and the account line with its name, currency and «متصل» / "Connected". The same account also shows on `/m/connections` under TikTok as «حساب إعلاني» / "Ad account".

- **Owner needed:** TikTok for Business sign-in and the emailed code; the app id and secret through `set-secret.sh`.
- **Blocked by:** an approved API for Business developer app with `https://connect.wassel.re/callback/tiktok_ads` as an advertiser redirect URL, and the authorization URL generated after adding it.
- Technical: relay redeployed with `tiktok_ads` (`infra/connect-relay`); wd-test `APP_TIKTOK_ADS_APP_ID`, `APP_TIKTOK_ADS_SECRET`, `APP_TIKTOK_ADS_AUTH_URL` (owner), `APP_TIKTOK_ENABLED=true`, `APP_TIKTOK_ADS_AUTH_ENABLED=true`; `config/ad-platforms.json` `platforms.tiktok.adsEnabled: true`; `config/tiktok-snapchat-ads.json` `tiktok.advertiserAuthEnabled: true`; migration `20261117300100` applied to TEST.

### T-R5. Create a paused TikTok campaign

For: TikTok API for Business; Wassel's records. Screen: `/m/campaigns`.
1. «حملة تيك توك جديدة» / "New TikTok campaign": a Wassel campaign, the SAR ad account (shown by name and currency), budget, region, times. «حساب تيك توك الذي يظهر الإعلان باسمه» / "TikTok account the ad shows as" and «الفيديو» / "Video" are chosen from TikTok's own lists (already chosen when there is only one). Ad text, call to action, landing page. «أنشئها متوقفة» / "Create paused".
2. «أُنشئت حملة تيك توك متوقفة. لم يبدأ أي إنفاق.»; the row reads «متوقفة» / "Paused".
3. Show the campaign, ad group and ad as off in TikTok Ads Manager.
4. «تشغيل» / "Turn on" is disabled, with «ينتظر رد تيك توك» / "Waiting for TikTok" under it and the full reason above the table.
5. «تحديث الأرقام» / "Update numbers": TikTok's report for 30 days (zero while paused).

- **Owner needed, before recording (in TikTok's own tools, signed in as Wassel's test advertiser):**
  1. In TikTok Ads Manager, a SAR ad account under Wassel's Business Center (after 1 December 2026 a paused test account in production, spec §3.11). No payment method is needed to create paused campaigns.
  2. Link Wassel's TikTok test account to that ad account for Spark Ads (it then appears in the "TikTok account" list).
  3. Upload one vertical property video to the ad account's library (it then appears in the "Video" list).
  4. Ads Manager sign-in during step 3 of the recording, if asked.
- **Blocked by:** T-R4 and the three set-up steps above. Turning on waits for TikTok's payment answer (T1); it is not built.
- Technical: as T-R4, plus `APP_TIKTOK_ADS_CAMPAIGNS_ENABLED=true` and `config/tiktok-snapchat-ads.json` `tiktok.campaignsEnabled: true`.

## X (no review; Wassel's records)

### X-R1. Connect X

For: Wassel's records; first live check of the B13 exchange. Screen: `/m/connections`.
1. The X card: Connect; X's consent page.
2. Back in Wassel: «متصل» / "Connected" with the profile row.

- **Owner needed:** X sign-in.
- **Blocked by:** nothing.
- Technical: wd-test `APP_X_CLIENT_ID`, `APP_X_CLIENT_SECRET` (owner, `set-secret.sh`); `config/social-connect.json` `platforms.x.enabled: true`.

### X-R2. One real post

For: Wassel's records; the Ads API form. Screen: `/m/publishing`.
1. Schedule the approved photo post to X.
2. The wallet records the cost first; the post turns published.
3. The live post on the test X account.

- **Owner needed:** buy credits with an amount you name, and set a spending limit.
- **Blocked by:** credits.
- Technical: wd-test `APP_X_CLIENT_ID`, `APP_X_CLIENT_SECRET`, `APP_X_ENABLED=true`; `config/social-connect.json` `platforms.x.enabled: true`; `config/ad-platforms.json` `platforms.x.organicEnabled: true`; `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`; price list services `x_post` and `x_post_link` priced on TEST.

## LinkedIn (Community Management Standard tier: one submission only)

LinkedIn has no organic sandbox: posts are real, on Wassel's own Page.

### L-R1. Full OAuth flow

For: Standard tier screencast. Screen: `/m/connections`.
1. The LinkedIn card: Connect.
2. LinkedIn's consent with every scope.
3. Back in Wassel: «متصل» / "Connected" with the Page row.

- **Owner needed:** LinkedIn sign-in; the client secret through `set-secret.sh`.
- **Blocked by:** owner sign-in and the apps. B17 is done: Connect requests the five Community Management scopes, without advertising scopes.
- Technical: wd-test `APP_LINKEDIN_CLIENT_ID`, `APP_LINKEDIN_CLIENT_SECRET` (owner, `set-secret.sh`); `config/social-connect.json` `platforms.linkedin.enabled: true`.

### L-R2. Post to the Page

For: Standard tier screencast. Screen: `/m/publishing`.
1. Schedule the approved photo post to the LinkedIn Page; it publishes.
2. Open it on LinkedIn.

- **Owner needed:** none.
- **Blocked by:** L-R1; publishing cron.
- Technical: wd-test `APP_LINKEDIN_CLIENT_ID`, `APP_LINKEDIN_CLIENT_SECRET`, `APP_LINKEDIN_ENABLED=true`; `config/social-connect.json` `platforms.linkedin.enabled: true`; `config/ad-platforms.json` `platforms.linkedin.organicEnabled: true`; `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`.

### L-R3. Comments and member data

For: Standard tier screencast. Screen: `/m/social/results` → the post's «عرض التعليقات» / "Show comments".
1. Open the comments on the LinkedIn post published in L-R2. Show a member's comment, its text and time, and which commenter fields are shown.
2. Show the author kind: "LinkedIn member", the connected Page's saved display name or "Your Page", or "A LinkedIn Page". No member name, photo, headline, profile link or URN is shown. No Profile API call is made and comments are not stored.
3. If present, show the image note without rendering the image, and the reply count without opening or fetching replies. Open the post on LinkedIn through the existing post link.

- **Owner needed:** none.
- **Blocked by:** B16 is built but switched off; L-R2's published post is still needed. The recording role must hold Marketing `performance.comments` as well as its existing Marketing permissions.
- Technical: wd-test `APP_LINKEDIN_CLIENT_ID`, `APP_LINKEDIN_CLIENT_SECRET`, `APP_LINKEDIN_ENABLED=true`; `config/social-connect.json` `platforms.linkedin.enabled: true`; `config/ad-platforms.json` `platforms.linkedin.organicEnabled: true`. Migration `20261116300200_linkedin_comments.sql` is applied on TEST (release `connector-2026-11-16T22:39:04.511Z-2ea6270dc27a`).

## Snapchat (allowlist; no review)

### S-R1. Connect Snapchat

For: the allowlist email to the Snap contact. Screen: `/m/connections`.
1. The Snapchat card: Connect; Snap's consent.
2. «متصل» / "Connected" with the profile row.

- **Owner needed:** Snapchat sign-in; accept terms; the client secret through `set-secret.sh`.
- **Blocked by:** owner sign-in; Business Manager app; test Public Profile.
- Technical: wd-test `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET` (owner, `set-secret.sh`); `config/social-connect.json` `platforms.snapchat.enabled: true`.

### S-R2. Before the allowlist

For: the Snap contact. Screen: `/m/publishing`.
1. Snapchat is listed without Wassel's own route, with its reason. Exact wording NOT VERIFIED; record what the screen shows.

- **Owner needed:** none.
- **Blocked by:** S-R1.
- Technical: wd-test `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`; `config/social-connect.json` `platforms.snapchat.enabled: true`; `snapchatAllowlisted` stays `false`.

### S-R3. Post after the allowlist

For: Wassel's records. Screen: `/m/publishing`.
1. Schedule an approved vertical video as a Story or Spotlight; it publishes.
2. Show it on the test Public Profile. Story overlays must be Latin text only.

- **Owner needed:** send Claude's drafted allowlist email.
- **Blocked by:** Snap's allowlist.
- Technical: wd-test `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`, `APP_SNAPCHAT_ENABLED=true`; `config/social-connect.json` `platforms.snapchat.enabled: true`; `config/ad-platforms.json` `platforms.snapchat.organicEnabled: true`; `snapchatAllowlisted: true` (reviewed change); `config/bundle-social.json` `automaticPublishingEnabled: true`; `/api/cron/instagram` every 5 minutes in `vercel.json`.

### S-R4. Paused campaign on a test ad account

For: the Snap contact; Wassel's records. Screen: `/m/campaigns` → «حملاتك على سناب شات» / "Your Snapchat campaigns". Built 2026-11-17 (B14), switched off, tested with documented-example fakes only.
1. «إضافة حساب إعلانات» / "Add an ad account": the accounts the Snapchat login reaches; «إضافة» / "Add" on the test account. Its line reads «حساب تجريبي لا يعرض إعلانات أبداً» / "Test account: never serves ads".
2. «حملة سناب شات جديدة» / "New Snapchat campaign": a Wassel campaign, the test account (amounts in its currency), budget (20 or more), maximum bid, times. «الفيديو» / "Video" and «الملف العام الذي يظهر الإعلان باسمه» / "Public Profile the ad shows as" are chosen from Snap's own lists (already chosen when there is only one). Headline, call to action, landing page. «أنشئها متوقفة» / "Create paused".
3. The row reads «متوقفة» / "Paused" with the «حساب تجريبي» / "Test account" tag; show campaign, ad squad and ad `PAUSED` in Ads Manager.
4. «تشغيل» / "Turn on" is disabled, with «ينتظر رد سناب شات» / "Waiting for Snapchat" under it and the full reason above the table.

- **Set-up, before recording (Ads Manager cannot make a test account):** `scripts/marketing/snapchat-test-account.mjs` creates the `test: true` ad account (with `regulations.restricted_delivery_signals: true`) in Wassel's own Organization and uploads one vertical video to its media (snapchat.md §5.3).
  - Claude runs it first without `--apply` and shows the owner the printed requests.
  - On the owner's yes, the **owner** runs it with `--apply` on their Mac, with `SNAP_ACCESS_TOKEN` set from Wassel's own Snapchat login (snapchat.md §1.2–1.3, the S-R1 app). The token stays in the owner's shell; Claude never sees it.
  - The owner gives the Organization id and billing center id from Business Manager → Business Details.
- **Owner needed:** the yes and the `--apply` run above; a Public Profile in Wassel's Organization (Business Manager).
- **Blocked by:** S-R1. Listing Public Profiles may need Snap's Public Profile approval first (NOT CONFIRMED); without a listed profile the ad cannot be created. A live SAR account waits for Snap's answer on SAR (S3); turning on waits for S2 and is not built.
- Technical: wd-test `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`, `APP_SNAPCHAT_ENABLED=true`, `APP_SNAPCHAT_ADS_CAMPAIGNS_ENABLED=true`; `config/social-connect.json` `platforms.snapchat.enabled: true`; `config/ad-platforms.json` `platforms.snapchat.adsEnabled: true`; `config/tiktok-snapchat-ads.json` `snapchat.campaignsEnabled: true`; migration `20261117300100` applied to TEST.

## Order to record

1. **Shared preparation.**
2. **T-R1, T-R2** first: the TikTok app cannot be saved without its sandbox video.
3. **M-R1** (it also logs the API calls Meta needs before review opens), then **M-R5, M-R6, M-R7**, then **M-R2, M-R3**.
4. **G-R1** once the Google Ads test advertiser is ready (brand verification is published), and G-R3 as it stands; **G-R2** after B14.
5. Activate post results on TEST and record **M-R4** for Instagram and Facebook; submit Meta once M-R1 to M-R7 are done.
6. **M-R8** last for Meta: it disconnects and erases the test connection.
7. **X-R1**, then **X-R2** once the owner buys credits.
8. After the owner signs in: **S-R1, S-R2** (then the allowlist email); **L-R1, L-R2** with the reviewed LinkedIn switches and publishing cron on; **L-R3** after L-R2, with `performance.comments` on the recording role (its migration is applied on TEST); submit LinkedIn once. B17 and B16 are built but their live switches stay off until that reviewed activation.
9. **T-R3** after the TikTok audit; **S-R3** after the Snap allowlist.
10. **T-R4, T-R5** once the API for Business app is approved (TikTok's ads sandbox ends 1 December 2026); **S-R4** after S-R1 and the test ad account.

After each session, switch back off whatever the owner does not want left on.
