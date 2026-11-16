# Google Ads: API access and OAuth app verification

Spec: `docs/marketing/platforms/google-ads.md` (OAuth section read 2026-11-15). Recordings: G-R1 to G-R3 in [recordings.md](../marketing/recordings.md). Rules for TEST and who does what: [README](README.md). Rewritten 16 November 2026.

Two separate approvals matter, and neither replaces the other:
1. **Google Ads API access level** of the Cloud project (Test, Explorer, Basic, Standard).
2. **OAuth app verification** of the consent screen, so people outside the test-user list can sign in.

## 1. Where it stands (status file, 16 Nov)

| Item | State |
| --- | --- |
| Cloud project | "Wassel Marketing" (`wassel-marketing`), organisation wassel.re. Owner turned on 2-step verification first. |
| Google Ads API | Enabled. |
| API access level | **Explorer, granted 16 Nov** (2,880 operations a day on production accounts; no account creation, user management or billing). **Basic needs brand verification first.** |
| Developer token | **None, and none is used.** Google retired developer tokens on 2026-09-09; access belongs to the Cloud project that owns the OAuth client ([developer token](https://developers.google.com/google-ads/api/docs/api-policy/developer-token), read 2026-11-11, spec §2). The code sends no `developer-token` header. |
| Google Auth Platform | Audience **External**, publishing status **Testing**, support email r.abanumay@wassel.re. Owner approved the User Data Policy. |
| OAuth web client | "Wassel connect relay", redirect `https://connect.wassel.re/callback/google_ads`. `APP_GOOGLE_ADS_CLIENT_ID` and `APP_GOOGLE_ADS_CLIENT_SECRET` are set on wd-test. An older secret is disabled; re-enable it only if the first sign-in fails with `invalid_client`. |
| Manager account | "Wassel Marketing" 952-512-3282 (Saudi Arabia, Riyadh, SAR). **Not needed for API access**; usable later for client links. |
| Connect in the app (B13) | Built and released to TEST, switched off. The client signs in with Google, then chooses the campaign account on `/m/connections` («حملاتك في Google» / "Your Google campaigns"). |
| Paused Search campaign, statement import | Not built end to end (B14, B15). |

## 2. What Testing mode means

From [Manage App Audience](https://support.google.com/cloud/answer/15549945) (read 2026-11-16):
- A Testing project is "limited to up to 100 test users" listed on the consent screen.
- Test users' authorisations, **and their refresh tokens, expire after seven days**. So a connection made in Testing stops working a week later. Recordings in Testing are fine; real clients are not.
- After "Publish app" (In production), any Google user can authorise, but sensitive or restricted scopes still need verification, and until then users may see an unverified-app warning.

## 3. Is `adwords` sensitive or restricted?

**CONFLICT, check the console.**
- Google Ads' own page says: "The OAuth 2.0 scope for the Google Ads API is classified as a restricted scope", and to "complete the OAuth app verification process before productionizing your application" ([secure credentials](https://developers.google.com/google-ads/api/docs/productionize/secure-credentials), read 2026-11-16).
- The Ads API forum has called it sensitive since October 2020 ([forum post](https://groups.google.com/g/adwords-api/c/BLQ8E4hZdsU), cited in `platform-applications.md` §7.1).
- Google's scope list describes it as "See, edit, create, and delete your Google Ads accounts and data" and shows no class ([OAuth 2.0 scopes](https://developers.google.com/identity/protocols/oauth2/scopes), read 2026-11-16).

**What to check:** in the Cloud console, Google Auth Platform → Data Access, add `https://www.googleapis.com/auth/adwords`. The console shows it under "Your sensitive scopes" or "Your restricted scopes". That label decides the path:

| If the console says | Needed | Time |
| --- | --- | --- |
| Sensitive | Brand verification, then data access verification with a justification and a demo video | "can take up to 10 days" ([sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), read 2026-11-16) |
| Restricted | The same, plus a **security assessment** by a Google-approved assessor (CASA) if restricted data is stored or sent through a server, which Wassel does; re-assessed at least every 12 months | "can potentially take several weeks" ([restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), read 2026-11-16). The assessment cost is not on the page; NOT VERIFIED. |

`openid` is also requested (it gives the Google user id that keys one login row per Google user). It is a basic identity scope and needs no review ([Manage App Audience](https://support.google.com/cloud/answer/15549945)).

## 4. Steps, in order

1. **Search Console ownership of `wassel.re`** by a project owner or editor (brand verification needs every authorised domain verified: [brand verification](https://support.google.com/cloud/answer/13464321), read 2026-11-16). Claude does it in the owner's Chrome; the DNS TXT record goes in Hostinger (owner signs in).
2. **Branding page:** app name "Wassel Marketing", support email, logo (`Coding/Docs/build-plans/v1/assets/wassel-app-icon-1024.png`), home page `https://wassel.re`, privacy policy `https://wassel.re/privacy`, terms `https://wassel.re/terms`, authorised domain `wassel.re`. The privacy link must be the same on the home page and the consent screen, and the home page cannot be only a sign-in page ([brand verification](https://support.google.com/cloud/answer/13464321)).
3. **Verify branding, then Publish branding.** A passing result is valid for 7 days; publish within that window ([sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)).
4. **Billing tier:** brand-verified projects on the Free Trial, or with suspended billing, are rejected for Basic or Explorer (known issue, spec §2). The project's billing state is NOT VERIFIED; the owner pays if a paid tier is needed.
5. **Basic access** from the Google Ads API page once brand verification passes (spec §2: needs Explorer plus brand verification; 15,000 operations a day). Needed for account creation and billing setup if Wassel ever pays Google (B18).
6. **Data Access:** add the `adwords` scope (and `openid`), write the justification below, record G-R1 and G-R2, upload the video, submit. Then **Publish app** (Testing → In production).
7. Answer Google's Trust & Safety emails (Claude drafts; owner sends from r.abanumay@wassel.re).
8. **Standard access** only above 15,000 operations a day (spec §2: manual audit, about 10 business days).

## 5. Verification answers (drafts)

**Scope justification for `https://www.googleapis.com/auth/adwords`:**
> Wassel is web software for real-estate developers in Saudi Arabia. A developer's marketing manager signs in with Google inside Wassel to connect the developer's own Google Ads account. Wassel uses this scope to (1) list the Google Ads accounts the signed-in user can access, with each account's name, currency and whether it is a manager account, so the manager chooses the account their campaigns run on; (2) create Search campaigns in that account, always paused, which a person then turns on; and (3) read each campaign's cost, clicks and impressions to show the developer a monthly statement. The Google Ads API offers only this one OAuth scope; there is no narrower or read-only Google Ads scope, so a narrower scope would stop account selection and campaign creation. Wassel requests no other Google API scope except openid, used only to tell one Google login from another.

Google asks for "the narrowest scopes" and an explanation of why a narrower one would not work ([sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)). That `adwords` is the only Google Ads scope is inferred from Google's multi-user guide, which names only this scope ([multi-user authentication](https://developers.google.com/google-ads/api/docs/oauth/multi-user-authentication), search result read 2026-11-16); NOT VERIFIED as an explicit statement.

**Privacy policy link:** `https://wassel.re/privacy`. Section 5 has the Limited Use statement for Google user data (checked 2026-11-16). The policy must say how the app "accesses, uses, stores, and shares Google user data" ([brand verification](https://support.google.com/cloud/answer/13464321)).

**Home page:** `https://wassel.re`.

**Demo video plan** (unlisted on YouTube; the OAuth grant shown in English), from [sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) and [brand verification](https://support.google.com/cloud/answer/13464321):
1. Wassel in English on `https://wd-test-wassel1.vercel.app/m/connections`.
2. Click Connect on Google Ads. **The browser address bar shows Google's consent URL with the OAuth client ID** (`client_id=…`). Pause on it.
3. The consent screen shows the app name "Wassel Marketing" and the exact Google Ads scope. Pause on it.
4. Grant. Back in Wassel: the Google login row, then the account list; choose «استخدم هذا الحساب لحملاتك» / "Use this account for campaigns".
5. Each use of the scope: the paused Search campaign appearing in the Google Ads account (G-R2, once B14 is built), and the monthly statement on `/m/spend` (G-R3).

A video showing only steps 1 to 4 does not show campaign creation. Whether Google accepts the account choice alone as the scope's use, until B14 exists, is NOT VERIFIED. Plan to submit once G-R2 can be recorded, or submit with G-R1 and G-R3 and describe campaigns as coming next; Google warns against requesting data "for future features", so the first is safer.

## 6. Google's third-party policy (when Wassel charges a fee)

Only where Wassel pays Google and charges a fee (B18, B20). Clients who link their own account and pay Google directly have no Wassel fee on Google spend unless the owner decides otherwise. Policy points (spec §10, [6086450](https://support.google.com/adspolicy/answer/6086450)): one Google Ads account per client; the fee disclosed in writing before the first purchase and on every invoice; monthly cost, clicks and impressions per account, with Google's cost excluding Wassel's fee; the customer ID on request. The `/m/spend` statement («كشف Google Ads الشهري» / "Monthly Google Ads statement") shows these; nothing imports Google cost yet (B15).

## 7. What the app does not do

- It sends no developer token.
- It creates campaigns paused; a person turns them on.
- It does not create Google Ads accounts or change billing today.
- It never adds Wassel's fee into the Google cost it shows.
- It runs Search campaigns only.

## 8. Gaps

- Classification of `adwords` (section 3).
- B14 (paused Search campaign from a screen) and B15 (cost import) are not built, so G-R2 and a filled G-R3 cannot be recorded yet.
- Follow-ups before switching Google on (status, B13): reconnect one revoked customer from the screen; revoke at Google on disconnect.
- Whether wassel.re is already a Search Console property is NOT VERIFIED.
