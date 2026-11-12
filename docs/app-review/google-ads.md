# Google Ads API access (Cloud project, Basic and Standard)

Spec: `docs/marketing/platforms/google-ads.md` (read 2026-11-11). Plan: Phase 0 item 0.7, tasks G1–G3. Test company only (see [README](README.md)).

**Developer tokens were retired on 2026-09-09.** Access now belongs to the Google Cloud project that owns the OAuth client. Do not apply through the old API Center, and do not create a developer token (spec §2).

## 1. What the owner creates and submits

- [ ] A **Google Cloud project on a paid billing tier**, not the Free Trial. Brand-verified projects on the Free Trial are rejected for Basic and Explorer (a known issue, spec §2).
- [ ] **Enable the Google Ads API** in that project. Test access is granted automatically.
- [ ] A **web OAuth client** in that project. Its credentials go in `APP_GOOGLE_ADS_CLIENT_ID` and `APP_GOOGLE_ADS_CLIENT_SECRET`.
  - Redirect URI: `https://connect.wassel.re/callback/google_ads`.
  - Scope on the consent screen: `https://www.googleapis.com/auth/adwords`.
  - **Publish the consent screen to production.** In Testing mode, refresh tokens expire after 7 days.
  - Privacy policy and home page links on the consent screen: Wassel's pages do not exist yet (README). The exact consent-screen fields are **NOT VERIFIED — check the platform's form**.
- [ ] **Brand verification** of the Cloud project.
- [ ] **Explorer access** from the project's Google Ads API Overview page, "usually reviewed automatically". Explorer **cannot create accounts**.
- [ ] **Basic access** (needs Explorer plus brand verification). Required to create client accounts. 15,000 operations per day.
- [ ] **Standard access** only when more than 15,000 operations per day are needed: a manual audit, about 10 business days, with a description of the tool and a demo login (plan 0.7).
- [ ] A Google Ads **manager (MCC) account** for Wassel. To create client accounts it needs **more than $1,000 USD lifetime spend and good standing** (spec §4). Until then, clients link their existing accounts.
- [ ] A **test manager account**, made from a Google Account not linked to the production manager, for the paused-campaign recording (spec §9). Test accounts never serve and show empty cost, clicks and impressions.
- [ ] **Third-party policy duties** (spec §10):
  - a separate Google Ads account per developer company;
  - Wassel's management fee disclosed in writing before the first purchase and listed on every invoice;
  - monthly cost, clicks and impressions per account, with cost exactly as Google charged and excluding Wassel's fee;
  - the customer ID shown or given on request;
  - if 80% or more of customers spend under $1,000 USD a month, share and link Google's "Advertiser guide: Working with third parties".

Use-case wording for the access forms (draft):
> "Wassel is software for Saudi real-estate developers. Wassel manages one Google Ads account per developer under Wassel's manager account. From Wassel, a manager creates a paused Search campaign with keywords and a responsive search ad for an approved property page. A person with permission turns it on after a pre-publication check and a wallet hold. Wassel reads monthly cost, clicks and impressions per account and shows them to the developer, separate from Wassel's service fee."

## 2. Recording scripts

Before recording, on the test company only:
- Config: `config/social-connect.json` `connectEnabled: true`, `platforms.google_ads.enabled: true`; `config/ad-platforms.json` `google_ads.adsEnabled: true`.
- Environment names: `APP_ORIGIN`, `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET`, `APP_GOOGLE_ADS_ENABLED`.

**R1. Connect**
**Cannot be recorded today.** On `/m/connections` the Google Ads card «إعلانات جوجل» starts and exchanges with `spec_gap`: the spec does not document Google's web authorize URL or code exchange. The page shows «ربط هذه المنصة غير متاح بعد» / "Connecting this platform is not available yet". Once fixed: Connect, sign in with the Google Account holding the test manager, and show the card «متصل» / "Connected" with the «حساب العميل الإعلاني» / "Ad customer" row.

**R2. Create a paused Search campaign**
**Cannot be recorded today.** No screen or route reaches the Google ads adapter. Later: create on a test client account, then show it `PAUSED` in the Google Ads web interface of the test manager.

**R3. Spend transparency statement (for Standard access and the third-party policy)**
1. Open `https://wd-test-wassel1.vercel.app/m/spend` as a person with `ads.spend_view`.
2. Scroll to «كشف Google Ads الشهري» / "Monthly Google Ads statement" and choose a month.
3. **The reviewer must see:** per account, the Google customer ID, «التكلفة الفعلية من Google» / "Actual Google cost", «رسوم خدمة وصل (30%)» / "Wassel service fee (30%)" as a separate figure, clicks, impressions and currency.
4. Today the section shows «لا توجد تكلفة مسجلة من Google في هذا الشهر.» / "No Google cost is recorded for this month." Nothing imports Google reporting yet, and test accounts return empty metrics.

## 3. What the app does NOT do
- It sends no developer token.
- It creates campaigns paused; turning on goes through the wallet hold and the campaign's end date.
- It never includes Wassel's fee in the Google cost it shows, and it adds no tax on this statement.
- It runs Search campaigns only. There is no Google organic posting.
- It does not create client accounts today. Account creation is a dry-run plan that refuses to execute until the Phase 0 approvals exist.

## 4. Status today in this code
| Piece | Status |
| --- | --- |
| Connect | Built but **blocked by a spec gap** (`spec_gap`, no network request). Switched off. |
| Ads adapter (`api/_lib/ads/adapters/google.ts`): atomic paused Search campaign, total budget, keywords, RSA | **Library only, no route or screen.** Fakes only. |
| Monthly transparency statement (`/m/spend`, `GoogleTransparency.tsx`) | Built, read-only. No data source writes to it yet. |
| Client account under the manager (`CreateCustomerClient`) | Dry-run plan only. |

## Gaps to settle before submitting
- Add Google's web OAuth authorize and code-exchange steps to the spec from Google's official reference, then lift the `spec_gap`.
- A route and a screen for creating and turning on a Search campaign.
- A job that imports Google cost, clicks and impressions into the statement.
- The $1,000 USD manager-account spend condition for creating accounts.
- Wassel privacy policy and terms pages for the consent screen.
