# Recordings list for platform reviews

One entry per recording per platform. Written 16 November 2026 (B22) from the guides in [docs/app-review/](../app-review/README.md), the status file and the code on `origin/main` (`e37ae1a9`). Switch names, routes and button labels are the ones in the code today.

## Rules for every recording

- **TEST company only:** `https://wd-test-wassel1.vercel.app`. No customer company in view: check the company switcher, page titles and sample data before pressing record.
- **Wassel's own test accounts only** on each platform. No real spend without the owner's yes and an amount.
- Sign in to TEST as the recording person with Marketing roles, **not** a system owner ([README](../app-review/README.md#the-recording-person-on-test)).
- **English UI** for Meta and Google (Meta asks for English where possible; Google needs the consent screen in English). Arabic is fine for TikTok, X, LinkedIn and Snapchat, with English captions where a step is not obvious.
- Meta: 1080p or better, screen width 1440 or less, app window only, no audio ([submission guide](https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide), read 2026-11-16). TikTok: each video under 50 MB ([app review guidelines](https://developers.tiktok.com/doc/app-review-guidelines), read 2026-11-16). Google: unlisted YouTube, client ID visible in the address bar ([sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), read 2026-11-16).
- No secret, token, password or ID number on screen. Pause or cut if one appears.

## Who records

**Claude in the owner's Chrome** drives every step and uploads the file, unless the row says otherwise. Two things need the owner:
- **Sign-in:** a platform login (Facebook test user, Google, TikTok test account, X, LinkedIn, Snapchat) that is not already signed in in Chrome needs the owner to type the password or code. Claude stops at that screen, the owner signs in, and recording continues.
- **The video file:** whether Claude's Chrome tools can produce a 1080p video file (rather than a GIF) is NOT VERIFIED. If they cannot, the owner starts and stops the macOS screen recording (QuickTime, or Shift-Cmd-5) and Claude drives the steps in between.

## Shared preparation (once, before any row)

| Step | Who |
| --- | --- |
| Relay: `APP_CONNECT_ENABLED=true` and `CONNECT_ALLOWED_ORIGINS=https://wd-test-wassel1.vercel.app` on Vercel project `wassel-connect` | Claude in Vercel, owner's go |
| wd-test: `APP_CONNECT_ENABLED=true` (`APP_CONNECT_STATE_SECRET` is already set) | Claude in Vercel, owner's go |
| `config/social-connect.json` `connectEnabled: true` and the platform's `platforms.<name>.enabled: true` | Reviewed capability change on `main` (Kimi writes, Claude reviews); reaches TEST only, no rollout |
| Publishing: `config/bundle-social.json` `automaticPublishingEnabled: true`, env `APP_INSTAGRAM_ENABLED=true`, `/api/cron/instagram` every 5 minutes in `vercel.json` | Same reviewed change; env by Claude with the owner's go |
| Sample data: a reviewer sample project with one **approved organic photo post**, one **approved organic video**, and one **approved ad creative** | Claude on TEST (the groundwork session's fake data); nothing real |
| Recording person on TEST with the Marketing roles; a separate reviewer person for forms that ask for a login | Claude creates on TEST after the owner's yes; owner sets passwords |

## Meta (App Review for the Tech Provider app "Wassel Marketing")

Extra switches for all Meta rows: env `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID` on wd-test (secret by the owner); `config/social-connect.json` `metaAdAccountPickerEnabled: true`. Test assets: a Facebook test user, a Wassel test Page with a linked Instagram professional account, and a Wassel test ad account in a Wassel portfolio.

| ID | What the reviewer must see | Screen | Switches and env on TEST first | Must exist first | Who | For |
| --- | --- | --- | --- | --- | --- | --- |
| M-R1 | 1. `/m/connections`, Meta card not connected. 2. «ربط الحساب» / "Connect". 3. Facebook Login for Business: choose the business portfolio, ad account, Page and Instagram account; grant all. 4. Back in Wassel: the green notice, then «اذهب إلى الاختيار» / "Go to the choice". 5. Under «حملاتك في Meta» / "Your Meta campaigns": search, pick the ad account, «استخدم هذا الحساب لحملاتك» / "Use this account for campaigns". 6. Pick the Page and Instagram account, «استخدم هذه الصفحة وهذا الحساب» / "Use this Page and account". 7. The card shows the portfolio, Page and Instagram rows, "Connected by", no token. | `/m/connections` | Shared Connect, Meta platform on, picker on | Test portfolio, ad account, Page + Instagram | Claude; owner signs in to the Facebook test user | `public_profile`, `pages_show_list`, `pages_read_engagement`, `business_management`, `instagram_basic` |
| M-R2 | 1. `/m/publishing`, «جدولة منشور» / "Schedule publication". 2. Choose the approved photo (or carousel, Reel); channel Instagram shows "Posts through Wassel's own connection". 3. Time a few minutes ahead; «جدولة النشر التلقائي» / "Schedule automatic publishing". 4. It turns «منشور» / "Published"; «فتح المنشور المباشر» / "Open live post". 5. The same post on the test Instagram account. | `/m/publishing` | M-R1's, plus `config/social-adapters.json` `metaOrganicEnabled: true`, env `APP_META_ORGANIC_ENABLED=true`, publishing switches and cron | M-R1 done; approved photo post | Claude | `instagram_content_publish` |
| M-R3 | Same as M-R2 with channel Facebook; the live post on the test Page. | `/m/publishing` | Same as M-R2 | M-R1 done; approved post | Claude | `pages_manage_posts` |
| M-R4 | Post results with views and engagement read from Meta. **BLOCKED:** no insights call exists (B10 not built). Build it, or drop `instagram_manage_insights` before submitting. | `/m/social/results` | Same as M-R2 | B10 built | Claude | `instagram_manage_insights` |
| M-R5 | 1. `/m/campaigns`, «حملة جديدة» / "New campaign" on the sample project, lifetime budget and end date. 2. On the campaign page choose a destination (website, instant form, WhatsApp). 3. «فحص الملفات وتجهيز الإعلانات» / "Check files and prepare ads". 4. «إنشاء جميع الإعلانات متوقفة» / "Create all ads as paused". 5. The notice that all stay paused. 6. Meta Ads Manager: the same campaign, ad sets and ads, paused, in the account chosen in M-R1, under the chosen Page. | `/m/campaigns`, `/m/campaigns/:id` | M-R1's, plus env `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED` | M-R1 done; approved ad creative | Claude; owner signs in to Ads Manager if asked | `ads_management`, `pages_manage_ads`, `business_management` |
| M-R6 | 1. On the paused campaign's row, «تشغيل» / "Turn on". 2. The dialog: goes live at Meta, lifetime budget, «تشغيل وبدء الإنفاق» / "Turn on and start spending". 3. "Meta confirmed the change." 4. «إيقاف» / "Pause" at once. 5. Change the lifetime budget. Without the owner's yes and an amount, record up to the dialog and cancel. | `/m/campaigns` | M-R5's, plus `APP_META_MANAGE_ENABLED`; `APP_META_SPENDING_ENABLED` only for an approved spend test | M-R5 done; a payment method on the test ad account (owner) | Claude; owner adds the card in Meta | `ads_management` |
| M-R7 | 1. `/m/campaigns`, «تحديث الأرقام» / "Update numbers": spend and results. 2. «الإنفاق ورسوم وصل» / "Spend and Wassel fees" opens `/m/spend`. 3. The Meta account overview: currency, amount spent, spending limit, payment state. 4. «إضافة وسيلة دفع في ميتا» / "Add a payment method in Meta" opens Meta's own pop-up; close it; «قراءة الحالة من ميتا مجدداً» / "Check again with Meta". | `/m/campaigns`, `/m/spend` | M-R5's, plus `APP_META_INSIGHTS_ENABLED`; `metaBilling.ts` `overviewEnabled`, `paymentDialogEnabled` with `APP_META_BILLING_ENABLED`, `VITE_META_APP_ID`, `VITE_META_PAYMENT_DIALOG_ENABLED`, `VITE_META_PAYMENT_DIALOG_ORIGIN`; `metaClientFeeEnabled` stays **off**. JavaScript SDK login and allowed domain on in the Meta app | M-R5 done; NOT VERIFIED that "Update numbers" reads the chosen client-owned account | Claude | `ads_read` |
| M-R8 | 1. `/m/connections`, «فصل الحساب» / "Disconnect" and its warning; «إبقاء الحساب» / "Keep account". 2. «حذف البيانات المحفوظة» / "Delete stored data": the list of what is deleted, type the account name, «حذف البيانات» / "Delete data", the notice with the code. 3. https://wassel.re/data-deletion. 4. Remove the app in the Facebook test user's settings; open the status link Meta's callback returns. | `/m/connections`, wassel.re, `connect.wassel.re/data-deletion/status` | `platformDataDeletion.ts` `enabled: true`, env `APP_PLATFORM_DATA_DELETION_ENABLED=true`; relay `META_DATA_DELETION_ENABLED=true`, `DATA_DELETION_COMPANY_ORIGINS=https://wd-test-wassel1.vercel.app` | M-R1 to M-R7 recorded first (this deletes the connection) | Claude; owner signs in to the Facebook test user | Data deletion; Data Use Checkup |

## Google Ads (OAuth app verification; Standard access later)

Extra switches for all Google rows: `platforms.google_ads.enabled: true` in `config/social-connect.json`; `config/ad-platforms.json` `platforms.google_ads.adsEnabled: true`, env `APP_GOOGLE_ADS_ENABLED=true`. The Google account used must be a test user on the consent screen while the app is in Testing.

| ID | What the reviewer must see | Screen | Switches and env on TEST first | Must exist first | Who | For |
| --- | --- | --- | --- | --- | --- | --- |
| G-R1 | 1. `/m/connections` in English, Google Ads card, Connect. 2. **Pause on the address bar showing Google's consent URL with `client_id`.** 3. The consent screen with the app name "Wassel Marketing" and the Google Ads scope. 4. Allow. 5. Back in Wassel: the Google login row; under «حملاتك في Google» / "Your Google campaigns" the accounts, manager accounts marked; «استخدم هذا الحساب لحملاتك» / "Use this account for campaigns". | `/m/connections` | Above | Brand verification published; a Google Ads test account the Google user can reach | Claude; owner signs in to Google | OAuth verification (`adwords`) |
| G-R2 | Create a paused Search campaign from Wassel; show it `PAUSED` in the Google Ads account; turn it on only with the owner's yes. **BLOCKED:** no route or screen yet (B14). | `/m/campaigns` | Above | B14 built | Claude | OAuth verification; Standard access |
| G-R3 | `/m/spend`, «كشف Google Ads الشهري» / "Monthly Google Ads statement": customer ID, actual Google cost, clicks, impressions, currency. Nothing imports Google cost yet (B15), so it shows the empty-month text. | `/m/spend` | Above | B15 built for real numbers | Claude | OAuth verification (scope use); third-party policy |

## TikTok (app review; Content Posting audit)

Extra switches: `platforms.tiktok.enabled: true` (connect); `config/ad-platforms.json` `platforms.tiktok.organicEnabled: true`, env `APP_TIKTOK_ENABLED=true`; `tiktokAuditPassed` stays `false` until the audit passes. Record in the **developer sandbox** with a Wassel-owned **private** TikTok test account.

| ID | What the reviewer must see | Screen | Switches and env on TEST first | Must exist first | Who | For |
| --- | --- | --- | --- | --- | --- | --- |
| T-R1 | 1. `/m/connections`, TikTok card, «ربط الحساب» / "Connect". 2. TikTok's authorisation page listing both scopes; approve. 3. The card «متصل» / "Connected" with the profile row and the account name. | `/m/connections` | Connect for TikTok | Sandbox with the test account; NOT VERIFIED whether the sandbox client key must replace `APP_TIKTOK_CLIENT_ID` | Claude; owner signs in to the TikTok test account | App review (`user.info.basic`) |
| T-R2 | 1. `/m/publishing`, «جدولة منشور», the approved video, channel TikTok on Wassel's own route. 2. The TikTok panel: creator nickname; maximum length and processing note; «من يمكنه المشاهدة» / "Who can watch" with no default (forced "Only me" before the audit, with the notice); Comments, Duet, Stitch unticked and greyed when off; «محتوى تجاري» / "Commercial content" off, then "Your brand" / "Branded content", publish blocked until one is ticked; branded content cannot be private; the Music Usage Confirmation (and Branded Content Policy) line. 3. Schedule; it publishes. 4. The post on the private test account in TikTok. | `/m/publishing` | T-R1's, plus own posting route and publishing switches | T-R1 done; approved video | Claude; owner opens TikTok on the test account if the web view needs a sign-in | App review (`video.publish`); audit |
| T-R3 | Same as T-R2 after the audit: "Who can watch" shows the account's public options, still no default. | `/m/publishing` | `tiktokAuditPassed: true` (reviewed change) | Audit passed | Claude | Audit follow-up; Wassel's records |

## X (no review; Wassel's records)

Extra switches: `platforms.x.enabled: true` (connect); `config/ad-platforms.json` `platforms.x.organicEnabled: true`, env `APP_X_ENABLED=true`.

| ID | What the reviewer must see | Screen | Switches and env on TEST first | Must exist first | Who | For |
| --- | --- | --- | --- | --- | --- | --- |
| X-R1 | `/m/connections`, X card, Connect; X's consent page; back in Wassel the card «متصل» / "Connected" with the profile row. | `/m/connections` | Connect for X | Wassel's test X account | Claude; owner signs in to X | Wassel's records; first live check of the B13 exchange |
| X-R2 | Schedule the approved photo post to X; the wallet records the cost first; the post turns published; the live post on the test X account. | `/m/publishing` | X-R1's, plus own posting route and publishing switches; `x_post` and `x_post_link` priced on TEST | Credits bought (owner, with an amount) | Claude; **owner buys credits** | Wassel's records; Ads API form |

## LinkedIn (Community Management Standard tier: one submission only)

Extra switches: `platforms.linkedin.enabled: true` (connect); `config/ad-platforms.json` `platforms.linkedin.organicEnabled: true`, env `APP_LINKEDIN_ENABLED=true`. LinkedIn has no organic sandbox: posts are real, on Wassel's own Page.

| ID | What the reviewer must see | Screen | Switches and env on TEST first | Must exist first | Who | For |
| --- | --- | --- | --- | --- | --- | --- |
| L-R1 | The full OAuth flow: `/m/connections`, LinkedIn card, Connect; LinkedIn's consent with every scope; back in Wassel, «متصل» / "Connected" with the Page row. | `/m/connections` | Connect for LinkedIn | Owner signed in; apps made; scope fix B17 | Claude; owner signs in to LinkedIn | Standard tier screencast |
| L-R2 | Schedule the approved photo post to the LinkedIn Page; it publishes; open it on LinkedIn. | `/m/publishing` | L-R1's, plus own posting route and publishing switches | L-R1 done | Claude | Standard tier screencast |
| L-R3 | A member's comment on that post shown in Wassel, and which commenter fields are shown. **BLOCKED:** comment display not built (B16). Or state in the form that no comments are shown (NOT VERIFIED that LinkedIn accepts it). | post detail | — | B16 built | Claude | Standard tier screencast |

## Snapchat (allowlist; no review)

Extra switches: `platforms.snapchat.enabled: true` (connect); `config/ad-platforms.json` `platforms.snapchat.organicEnabled: true`, env `APP_SNAPCHAT_ENABLED=true`; `snapchatAllowlisted: true` only after Snap confirms.

| ID | What the reviewer must see | Screen | Switches and env on TEST first | Must exist first | Who | For |
| --- | --- | --- | --- | --- | --- | --- |
| S-R1 | `/m/connections`, Snapchat card, Connect; Snap's consent; the card «متصل» / "Connected" with the profile row. | `/m/connections` | Connect for Snapchat | Owner signed in; Business Manager app; test Public Profile | Claude; owner signs in to Snapchat | Snap contact (allowlist email) |
| S-R2 | Before the allowlist: on `/m/publishing`, Snapchat is listed without Wassel's own route, with its reason. Exact wording NOT VERIFIED; record what the screen shows. | `/m/publishing` | S-R1's | S-R1 done | Claude | Snap contact |
| S-R3 | After the allowlist: schedule an approved vertical video as a Story or Spotlight; it publishes; show it on the test Public Profile. Story overlays must be Latin text only. | `/m/publishing` | `snapchatAllowlisted: true`, own posting route and publishing switches | Allowlist confirmed | Claude | Wassel's records |

## Order to record

1. **Shared preparation** (above), then one switch change on `main` turning on Connect, the Meta picker, publishing (with the cron) and the platforms being recorded, for TEST only.
2. **T-R1, T-R2** first: the TikTok app cannot even be saved without its sandbox video.
3. **M-R1** (it also makes the API calls Meta needs logged before review opens), then **M-R5, M-R6, M-R7**, then **M-R2, M-R3**.
4. **G-R1** once brand verification is published (and G-R3 as it stands); **G-R2** after B14.
5. Decide **M-R4** (build B10 or drop the permission); submit Meta once M-R1 to M-R7 are done.
6. **M-R8** last for Meta: it disconnects and erases the test connection.
7. **X-R1**, then **X-R2** once the owner buys credits.
8. After the owner signs in: **S-R1, S-R2** (send the allowlist email), then **L-R1, L-R2** once B17 is fixed; **L-R3** after B16; submit LinkedIn once.
9. **T-R3** after the TikTok audit; **S-R3** after the Snap allowlist.

After each session, switch back off whatever the owner does not want left on.

## Summary: who records each

| ID | Recorded by | Owner needed for |
| --- | --- | --- |
| M-R1 | Claude | Facebook test user sign-in |
| M-R2, M-R3, M-R4, M-R5, M-R7 | Claude | — (Ads Manager sign-in if asked) |
| M-R6 | Claude | Card on the test ad account; yes and an amount for any spend |
| M-R8 | Claude | Facebook test user sign-in |
| G-R1 | Claude | Google sign-in |
| G-R2, G-R3 | Claude | — |
| T-R1 | Claude | TikTok test account sign-in |
| T-R2, T-R3 | Claude | — |
| X-R1 | Claude | X sign-in |
| X-R2 | Claude | Buying credits, with an amount |
| L-R1 | Claude | LinkedIn sign-in |
| L-R2, L-R3 | Claude | — |
| S-R1 | Claude | Snapchat sign-in |
| S-R2, S-R3 | Claude | — |

Every row also needs the owner to start and stop the screen recording if Claude's tools cannot make the video file (see "Who records").
