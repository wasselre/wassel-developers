# Meta app review (Facebook, Instagram, Marketing API)

Spec: `docs/marketing/platforms/meta.md` (read from Meta's documentation on 2026-11-11). Plan: Phase 0 item 0.1, tasks M1–M5. Everything below happens on the test company only (see [README](README.md)).

## 1. What the owner creates and submits

### Accounts and app
- [ ] **Business verification** of Wassel's business portfolio. Documents (plan 0.1): commercial registration, VAT certificate, an address document, and a website on `wassel.re` showing the same legal name. Advanced Access to any permission requires it.
- [ ] **One Meta app, Business type**, owned by that verified portfolio. Add the products **Facebook Login for Business**, **Instagram** (the Facebook Login variant) and **Marketing API**.
- [ ] A **Facebook Login for Business configuration**. It produces the `config_id` that goes in `APP_META_CONFIG_ID`. It lists the permissions below. The spec recommends a system-user-token configuration for server work; the user must then log in through a business portfolio, from the web.
- [ ] **Redirect URI:** `https://connect.wassel.re/callback/meta`.
- [ ] **App settings pages:** privacy policy URL, terms URL, **data-deletion** URL or callback, app icon, category. **None of these Wassel pages exist yet** (see the README). The exact fields are **NOT VERIFIED — check the platform's form**.
- [ ] A **system user** in Wassel's portfolio with the app installed and assets assigned (spec §7.4, step 6).
- [ ] A real **ad account with a payment method** for any delivery test. Spending needs the owner's yes and an amount.
- [ ] For organic Instagram: a **Wassel test Instagram Business or Creator account linked to a Wassel test Facebook Page**.
- [ ] A **reviewer login** on the test company (owner creates it), with sample data.
- [ ] After review: switch the app to **Live** mode.

### Permissions and use-case wording to paste
The list is the one the Connect flow requests today (`META_REQUIRED_SCOPES` in `api/_lib/connect/discovery/meta.ts`, the same as plan 0.1). Meta asks for one recording **per permission** (plan 0.1). The wording is a draft for the owner to adapt.

| Permission | Use-case wording (draft) | Recording |
| --- | --- | --- |
| `pages_show_list` | "A real-estate developer's marketing manager signs in with Facebook Login for Business in Wassel, and Wassel lists the Facebook Pages they manage so they can choose which Page to connect." | R1 |
| `pages_read_engagement` | "Wassel reads the connected Page's basic details and the Page's linked Instagram account so the manager sees which accounts are connected." | R1, R2 |
| `pages_manage_posts` | "After a post is approved inside Wassel, the manager schedules it, and Wassel publishes it to the connected Facebook Page at the chosen Riyadh time and shows the live link." | R3 (see gap) |
| `instagram_basic` | "Wassel reads the linked Instagram professional account's name so the manager can choose it as a publishing destination." | R1, R2 |
| `instagram_content_publish` | "Wassel publishes approved photo, carousel and Reel posts to the connected Instagram professional account at the scheduled time." | R3 |
| `instagram_manage_insights` | "Wassel shows each published post's views and engagement on the Post results screen." | R4 (see gap) |
| `pages_manage_ads` | "Wassel creates paused ads that promote the connected Page, including Click-to-WhatsApp ads, from creative approved in Wassel." | R5 |
| `ads_management` | "Wassel creates the campaign, ad sets and ads in the developer's ad account, always paused; a person with permission turns them on after a pre-publication check, and can pause, rename or change the lifetime budget." | R5, R6 |
| `ads_read` | "Wassel reads spend, impressions, clicks and results for its campaigns every 15 minutes and shows them with the spend statement." | R7 |
| `business_management` | "Wassel's business portfolio manages the ad accounts and Pages its client developers connect, and assigns them to the system user that runs their campaigns." | R1, R5 |
| `leads_retrieval` | "Wassel reads which published lead forms exist on the Page so an ad can use one as its destination." | R5 (see gap) |

Extra permissions the spec lists as needed by the endpoints: `publish_video` (video Page posts; the spec records a **CONFLICT** about it), `pages_manage_metadata` (Page tokens; also needed by the partner-access request), and `pages_manage_engagement` / `pages_read_user_engagement`. They are **not** in the Connect request today. Whether to request them is **NOT VERIFIED — check the platform's form**. Meta rejects permissions the app does not use (spec §2), so request only what the recordings show.

### Other Meta items
- [ ] **Marketing API Full Access** (formerly Standard): at least 500 calls in 15 days with under 15% errors, then an upgrade request (spec §2). It comes after the paused campaigns are in use.
- [ ] **Two-tier business manager** (a child business account per client, plan M2): ask a Meta representative for access, open a parent-owned shareable credit line, and get `business_management` through App Review. Before that, only 2 child businesses can be created (spec §7.1). Who may use it is NOT VERIFIED (plan A2).
- [ ] **Credit line or monthly invoicing** (plan 0.2), applied for in Business Settings after months of spend. NOT VERIFIED.
- [ ] **HOUSING special ad category decision** (spec §6.3). Saudi campaigns to Saudi audiences may opt in or out. This is an owner policy decision.

## 2. Recording scripts

Before recording, on the test company only:
- Config: `config/social-connect.json` `connectEnabled: true` and `platforms.meta.enabled: true`; `config/social-adapters.json` `metaOrganicEnabled: true`, `"instagram": "meta"`, `"facebook": "meta"`; `config/ads-billing.json` `holdsEnabled: true` for R6. `config/meta-ads.json` is already on; keep `writesEnabled: false`.
- Environment names: `APP_ORIGIN`, `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `APP_META_ORGANIC_ENABLED`, `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, `APP_META_INSIGHTS_ENABLED`, `APP_ADS_HOLDS_ENABLED`. Add `APP_META_SPENDING_ENABLED` only for an owner-approved spend test. The legacy server binding names are `META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID`, `META_INSTAGRAM_ID` and `META_GRAPH_VERSION`.
- The relay at `connect.wassel.re` is live and lists the test company address in `CONNECT_ALLOWED_ORIGINS`.
- Sign in as a test person holding the Marketing permissions in the README, **not** a system owner. The browser shows the test company address throughout.

**R1. Connect (pages_show_list, pages_read_engagement, instagram_basic, business_management)**
1. Open `https://wd-test-wassel1.vercel.app/m/connections` (Ads → Connections).
2. Show the Meta card: «غير متصل» / "Not connected".
3. Click «ربط الحساب» / "Connect". Show the browser go to Facebook Login for Business.
4. Sign in with the Wassel test Facebook user. Choose the Wassel test business portfolio, the test Page and the linked test Instagram account. Grant every permission.
5. Back on `/m/connections`, show the green notice that Meta is connected and its accounts were discovered.
6. **The reviewer must see:** the Meta card «متصل» / "Connected", the business row, the Page ("Facebook Page") and the Instagram account ("Instagram account"), each with its status. Point out that no token is shown.

**R2. Account list and reconnect**
1. On `/m/connections`, click «تحديث الحالة» / "Refresh status".
2. Optional: remove one permission in Facebook settings, then refresh. **The reviewer sees** «يحتاج إعادة ربط» / "Needs reconnect" with the missing grant named, and the «إعادة الربط» / "Reconnect" button.
3. Click «فصل الحساب» / "Disconnect" on a row and show the confirmation text (the token is deleted from the company workspace; the platform account is not deleted). Click «إبقاء الحساب» / "Keep account" unless you mean to reconnect.

**R3. Publish a post (instagram_content_publish, pages_manage_posts)**
1. Prepare an approved post on a test project with a test REGA licence number.
2. Open `/m/publishing` (Social → Publishing) and click «جدولة منشور» / "Schedule publication".
3. Choose the approved creative, the channel «إنستغرام» / Instagram, the placement and a Riyadh time a few minutes ahead.
4. Show the pre-publication check reach «جاهز» / "Ready".
5. Click «جدولة النشر التلقائي» / "Schedule automatic publishing".
6. Wait for the post to turn «منشور» / "Published". Open the details and click «فتح المنشور المباشر» / "Open live post".
7. **The reviewer must see:** the post on the Wassel test Instagram account with the same caption and the licence number on the creative.
8. Facebook Page post: **cannot be recorded today**. The publishing screen offers only Instagram, TikTok and Snapchat as channels (`PUBLISHED_PLATFORMS` in `src/pages/Marketing/StudioPublishing.tsx`).

**R4. Insights (instagram_manage_insights)**
1. Open `/m/social/results` (Social → Post results).
2. **The reviewer must see:** the published post's views and engagement. Whether these numbers come from Meta's insights with this permission, rather than from bundle.social, is NOT VERIFIED (see gaps).

**R5. Create a paused campaign (ads_management, pages_manage_ads, business_management, leads_retrieval)**
1. Open `/m/campaigns` (Ads → Campaigns) and click «حملة جديدة» / "New campaign". Fill it in on a test project with a lifetime budget and an end date.
2. Open the campaign page. In the Instagram ad sets section, choose the destination: «موقع إلكتروني» / Website, «نموذج فوري» / Instant form (click «جلب النماذج المنشورة» / "Load published forms"), or «واتساب» / WhatsApp.
3. Select the approved content, tick the housing and rights confirmation, and click «فحص الملفات وتجهيز الإعلانات» / "Check files and prepare ads".
4. Click «إنشاء جميع الإعلانات متوقفة» / "Create all ads as paused".
5. **The reviewer must see:** the notice that every ad set, creative and ad was created and verified and stays paused. Then open Meta Ads Manager and show the same campaign, ad sets and ads there, all paused.

**R6. Turn on with pre-flight and review (ads_management)**
Only with the owner's yes and an amount (suggested SAR 40 for one day). Otherwise record up to the dialog and click «إلغاء» / "Cancel".
1. On `/m/campaigns`, on the paused campaign's row, click «تشغيل» / "Turn on".
2. **The reviewer must see** in the dialog: the warning that it goes live at Meta and spending can start at once, the lifetime budget, the advertising licence field with «أؤكد أن رقم الترخيص ظاهر في إعلانات هذه الحملة» / "I confirm the licence number is shown in this campaign's ads", and the wallet hold notice.
3. A company's first campaign, or one at or above the review threshold (SAR 5,000), needs Wassel review. Click «إرسال للمراجعة» / "Send for review".
4. As a Wassel system owner who also holds `ads.review` (a different person from the one who asked for the review), open `/m/ad-reviews`. Show the licence, caption, landing page and budget, click «اعتماد الإعلان» / "Approve ad" and confirm.
5. Back as the first person, click «تشغيل وبدء الإنفاق» / "Turn on and start spending". Show «أكدت ميتا التغيير.» / "Meta confirmed the change."
6. Show «إيقاف» / "Pause" straight after, unless the test day was approved.

**R7. Results and the spend statement (ads_read)**
1. On `/m/campaigns`, click «تحديث الأرقام» / "Update numbers". Show spend, conversations and leads.
2. Click «الإنفاق ورسوم وصل» / "Spend and Wassel fees" to open `/m/spend`.
3. **The reviewer must see:** per campaign, platform spend, Wassel's fee as its own line, the total, clicks and impressions. The statement adds no tax.

## 3. What the app does NOT do (limits reviewers ask about)
- It never shows or sends a token to the browser; tokens stay in the company's vault.
- It creates campaigns, ad sets and ads paused. It never turns an ad on by itself. Generic Graph writes are off (`writesEnabled: false`); only pause, resume, rename and lifetime budget, one object at a time.
- It turns on and raises lifetime budgets only, never daily budgets.
- A property post or ad without a REGA advertising licence number cannot be scheduled or turned on.
- Its rules watch spend and results and tell people; they never change anything at Meta.
- It does not read Page followers' personal data, Messenger conversations or comments.
- It does not create child business accounts or ad accounts today. That step is a dry-run plan only (`scripts/fleet/ads-accounts.mjs`).
- The partner-access request to a client Page (`requestPartnerAccess`) is prepared but never sent.

## 4. Status today in this code
| Piece | Status |
| --- | --- |
| Connect with Meta, Page and Instagram discovery, disconnect (`/m/connections`) | Built, switched off. Never run against Meta. |
| Paused campaign and full paused workflow | Built and switched on in config. Live-tested on an earlier company's ad account in October (plan §1). It runs on the company's own Meta binding, or on registry rows when a managed account exists. |
| Pause, resume, rename, lifetime budget | Built. Turning on and budgets also need `APP_META_SPENDING_ENABLED`. |
| Insights import every 15 minutes | Built, off until switched on per company. |
| Direct Meta organic publishing (Instagram, Facebook) | Built behind `metaOrganicEnabled` and `APP_META_ORGANIC_ENABLED`, off. Instagram is still on bundle.social; Facebook is not selected. |
| Wallet hold before turning on | Built, off. |
| Pre-flight and Wassel ad review (`/m/ad-reviews`) | Built. |
| Spend statement (`/m/spend`) | Built, read-only. |
| Child business account per client (M2) | Library and dry-run plan only. |

## Gaps to settle before submitting
- **Publishing still depends on bundle.social.** The publish route (`api/_lib/instagram/http.ts`) refuses unless the bundle.social runtime is set up, and it takes destinations from the bundle.social team. A direct Meta post from `/m/publishing` is therefore NOT VERIFIED to work, even with the Meta switches on.
- **No Facebook channel on the publishing screen**, so `pages_manage_posts` has no recording.
- **`instagram_manage_insights` and `leads_retrieval`.** The app lists lead forms but never retrieves lead data, and post results may come from bundle.social. Decide whether to drop these two permissions, or build the use first.
- **The Connect token is not yet the one that creates campaigns** unless managed registry rows exist. Make sure the R5 recording uses the connected account.
- **Wassel privacy policy, terms and data-deletion pages** do not exist.
