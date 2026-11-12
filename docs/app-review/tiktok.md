# TikTok app review and Content Posting audit

Spec: `docs/marketing/platforms/tiktok.md` (read 2026-11-11). Plan: Phase 0 item 0.3, tasks T1–T2. Test company only (see [README](README.md)).

TikTok has **two separate developer programs with separate apps and credentials** (spec §0): TikTok for Developers for login and posting, and TikTok API for Business for ads.

## 1. What the owner creates and submits

### A. Organic posting (TikTok for Developers, `developers.tiktok.com`)
- [ ] A TikTok for Developers account and **app**. Its `client_key` and `client_secret` go in `APP_TIKTOK_CLIENT_ID` and `APP_TIKTOK_CLIENT_SECRET`.
- [ ] **Redirect URI:** `https://connect.wassel.re/callback/tiktok`. It must be static HTTPS with no query and no fragment, at most 10 per app.
- [ ] Products: **Login Kit** and **Content Posting API** with **Direct Post** enabled.
- [ ] Scopes, with use-case wording (draft):
  - `user.info.basic`: "Wassel shows the connected TikTok account's name on the posting screen so the person knows which account will post."
  - `video.publish`: "A marketing manager publishes an approved property video to the developer's own TikTok account from Wassel, choosing who can see it and declaring commercial content, as TikTok's posting rules require."
- [ ] **Website** with visible Privacy Policy and Terms links. The demo domain must match the website URL (spec §2.11). The Wassel pages do not exist yet (README).
- [ ] **Media domain verification** only for `PULL_FROM_URL`. The app uses `FILE_UPLOAD`, so it is not needed.
- [ ] **A developer sandbox** with up to 10 Wassel-owned **private** test TikTok accounts. First-time submissions must record the demo video in a sandbox (spec §2.11).
- [ ] **App review:** a demo video of the full flow showing every scope and the UX in spec §2.9. Time: "several days to two weeks" (plan, NOT VERIFIED).
- [ ] **Content Posting API audit**, so posts can be public. Until it passes, every post is private to its poster, at most 5 users may post per 24 hours, and the posting account must be private. The audit form and process are **NOT VERIFIED — check the platform's form** (not in the pages read). Time: 2–6 weeks (plan, NOT VERIFIED).

### B. Ads (TikTok API for Business, `business-api.tiktok.com`)
- [ ] A TikTok for Business account, developer registration and a **developer app that TikTok approves**. Approval criteria: **NOT VERIFIED — check the platform's form**.
- [ ] An advertiser redirect URL, and the portal-generated **advertiser authorization URL**.
- [ ] A **verified Business Center** with Wassel's user as **Admin**. Creating ad accounts by API is open in Saudi Arabia (spec §3.3). Choose Agency or Direct; Agency needs `qualification_info` with the company website.
- [ ] A real ad account with a payment method or Business Center credit before any delivery test. Campaigns are created with `operation_status: DISABLE`.
- [ ] For Spark Ads on accounts created after 2026-01-15: link the TikTok account to the Business Center.
- [ ] Note: **the ads sandbox ends on 2026-12-01** (spec §3.11). After that, testing uses a paused test ad account in production.
- [ ] Watch the deprecation notice: from 2027-01-01, Legacy Manual campaign creation ends for Sales, App Promotion and Lead Generation objectives (spec §0).

## 2. Recording scripts

Before recording, on the test company only:
- Config: `config/social-connect.json` `connectEnabled: true`, `platforms.tiktok.enabled: true`; `config/ad-platforms.json` `tiktok.organicEnabled: true`, with `tiktokAuditPassed: false` until the audit passes; `config/social-adapters.json` `"tiktok": "tiktok"`.
- Environment names: `APP_ORIGIN`, `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET`, `APP_TIKTOK_ENABLED`.
- Use a Wassel-owned **private** TikTok test account in the developer sandbox.

**R1. Connect (user.info.basic)**
1. Open `https://wd-test-wassel1.vercel.app/m/connections`.
2. On the TikTok card «تيك توك», click «ربط الحساب» / "Connect".
3. Sign in to TikTok with the test account and approve both scopes.
4. **The reviewer must see:** back on `/m/connections`, the TikTok card «متصل» / "Connected", showing the profile row («الملف التجاري» / "Business profile").

**R2. Post a video with TikTok's posting rules (video.publish), the audit demo**
**This recording cannot be made today** (see section 4). When the posting screen is in the schedule flow, record:
1. Open `/m/publishing`, click «جدولة منشور» / "Schedule publication", and choose an approved video with the channel «تيك توك».
2. The TikTok posting panel «نشر فيديو تيك توك» / "TikTok video posting" opens. **The reviewer must see:**
   - the account's nickname («الحساب:» / "Account:");
   - the maximum video length, and that processing takes several minutes;
   - before the audit, the notice «المنشورات خاصة حتى توافق TikTok على التدقيق» / "Posts stay private until TikTok approves the audit", with «أنا فقط» / "Only me" forced;
   - after the audit, "Who can watch" with the account's own options and **no default**;
   - Comments, Duet and Stitch unticked, and greyed out when the account disables them;
   - the switch «الإفصاح عن محتوى تجاري» / "Disclose commercial content", off by default, with "Your brand — Promotional content" and "Branded content — Paid partnership"; and that publishing stays blocked until one is chosen;
   - "Branded content cannot be private";
   - the music-rights confirmation, and the Branded Content Policy confirmation when branded content is ticked.
3. Schedule the post, wait for it to publish, and open it in the TikTok app on the private test account.

**R3. Ads (TikTok API for Business)**
**Cannot be recorded today.** No screen or route reaches the TikTok ads adapter. Later: connect the advertiser, create a campaign → ad group → ad from the TikTok settings form with `operation_status: DISABLE`, and show it paused in TikTok Ads Manager.

## 3. What the app does NOT do
- It never posts publicly before the audit passes. Privacy is forced to "Only me", the account must be private, at most 5 posting users per 24 hours, and branded content is refused.
- After the audit, it never picks a privacy option for the person; they must choose one of the account's own options.
- It does not add a watermark. It uploads one chunk only, up to 64 MiB.
- It does not delete posts, read organic metrics, or use multi-chunk upload. These are refused where the reviewed contract is incomplete.
- It does not use Custom Identity or Spark `AUTH_CODE` posts, and it does not update a campaign's budget.
- It never treats an HTTP 200 with a non-zero TikTok `code` as success.

## 4. Status today in this code
| Piece | Status |
| --- | --- |
| Connect (Login Kit) | Built, switched off. Fakes only; never run against TikTok. |
| Direct organic adapter (`api/_lib/social/adapters/tiktok.ts`) | Built, off. bundle.social is still the selected TikTok adapter. |
| Creator info (`tiktok_creator_info` on `/api/instagram`) | Built, off. |
| Posting screen (`src/pages/Marketing/social/TikTokPostingScreen.tsx`) | Built and tested, but **not mounted on any screen**. The schedule request cannot carry its settings yet (see the comment in `SocialPage.tsx`). |
| Ads adapter (`api/_lib/ads/adapters/tiktok.ts`) | **Library only, no route or screen.** Fakes only. |
| Ad-account creation in the Business Center | Dry-run plan only (`scripts/fleet/ads-accounts.mjs`). |

## Gaps to settle before submitting
- Mount the posting screen in the schedule flow and let the schedule request carry its settings. Without it there is no demo video for app review or the audit.
- Publishing goes through the bundle.social-gated publish route (see the Meta gaps). A direct TikTok post is NOT VERIFIED.
- Whether Direct Post works in the developer sandbox is not in TikTok's documentation (spec §2.11).
- The audit form and the API for Business app approval criteria are not documented in the pages read.
- The mapping of "Your brand" to `brand_organic_toggle` and "Branded content" to `brand_content_toggle` is inferred (spec §2.9); confirm it.
- Wassel privacy policy and terms pages do not exist.
