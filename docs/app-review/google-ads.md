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

## 3. `adwords` is a sensitive scope (settled 16 November)

**The console decides it.** On 16 Nov, Google Auth Platform → Data Access for `wassel-marketing` listed `openid` as non-sensitive and `https://www.googleapis.com/auth/adwords` as **sensitive**, not restricted. So Wassel needs **sensitive-scope verification**: brand verification, then a justification and a demo video. No security assessment (CASA) is needed. Review "can take up to 10 days" ([sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), read 2026-11-16).

For the record, Google's pages disagree: Google Ads' own page says the scope "is classified as a restricted scope" ([secure credentials](https://developers.google.com/google-ads/api/docs/productionize/secure-credentials), read 2026-11-16), and the Ads API forum has called it sensitive since October 2020 ([forum post](https://groups.google.com/g/adwords-api/c/BLQ8E4hZdsU)). The console is what Google's verification follows. If Google later reclassifies it as restricted, a yearly security assessment by a Google-approved assessor would be added ([restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), read 2026-11-16).

`openid` is requested too (it gives the Google user id that keys one login row per Google user). It needs no review.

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

**Submit only after B14 (paused Search campaign from a screen) and B15 (cost import) are built**, so the video shows every use named below. Google asks apps not to request data "for future features" ([brand verification](https://support.google.com/cloud/answer/13464321)).

**Scope justification for `https://www.googleapis.com/auth/adwords` (full, after B14 and B15):**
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

**Shorter variant, only if the owner decides to submit before B14 and B15:**
> Wassel is web software for real-estate developers in Saudi Arabia. A developer's marketing manager signs in with Google inside Wassel to connect the developer's own Google Ads account. Wassel uses this scope to list the Google Ads accounts the signed-in user can access, with each account's name, currency and whether it is a manager account, so the manager chooses the account Wassel will run their campaigns on. The Google Ads API offers only this one OAuth scope; there is no narrower or read-only Google Ads scope. Wassel requests no other Google API scope except openid, used only to tell one Google login from another.

With this variant the video ends at step 4. Whether Google accepts account choice alone as the scope's use is NOT VERIFIED, and Google may ask for a new review when campaigns are added (also NOT VERIFIED). The full version is safer.

## 6. Google's third-party policy (when Wassel charges a fee)

Only where Wassel pays Google and charges a fee (B18, B20). Clients who link their own account and pay Google directly have no Wassel fee on Google spend unless the owner decides otherwise. Policy points (spec §10, [6086450](https://support.google.com/adspolicy/answer/6086450)): one Google Ads account per client; the fee disclosed in writing before the first purchase and on every invoice; monthly cost, clicks and impressions per account, with Google's cost excluding Wassel's fee; the customer ID on request. The `/m/spend` statement («كشف Google Ads الشهري» / "Monthly Google Ads statement") shows these; nothing imports Google cost yet (B15).

## 7. What the app does not do

- It sends no developer token.
- It creates campaigns paused; a person turns them on.
- It does not create Google Ads accounts or change billing today.
- It never adds Wassel's fee into the Google cost it shows.
- It runs Search campaigns only.

## 8. Gaps

- B14 (paused Search campaign from a screen) and B15 (cost import) are not built, so G-R2 and a filled G-R3 cannot be recorded yet.
- Re-adding one revoked customer from the screen is built (B13): the person marks it, completes Google sign-in, and sees the named result. Revoking at Google on disconnect is also built but remains off because every company shares one OAuth client; revoking one company's grant could remove other companies' grants for the same Google user. Until per-company OAuth clients exist, the person removes Wassel's access in their Google Account.
- Whether wassel.re is already a Search Console property is NOT VERIFIED.
