# Google Ads verification package

Updated on 22 November 2026 for Wassel Marketing Cloud, Google Cloud project `wassel-marketing`. Google approved Basic API access and published branding. This package contains the separate sensitive-scope review draft and its evidence plan.

**Rechecked live on 29 November 2026:** Basic Google Ads API access is active; the consent screen is External and In production with the verified brand shown; the separate `adwords` data-access review has not been submitted.

## Evidence and current status

| Item | Observed state |
| --- | --- |
| Google Ads API | Basic is active for project number `786306927705`. The Google Ads API Overview and the approval email both confirmed activation on 22 November. The previous tier was Explorer. The Overview still showed Basic (15,000 operations a day) on 29 November. [Ads API Overview](https://console.cloud.google.com/google/ads-apis/overview?project=wassel-marketing) |
| Developer token | Google retired developer tokens on 9 September 2026 and determines access from the Cloud project that owns the OAuth client. The Wassel REST v26 integration follows that model. [Google developer-token transition](https://developers.google.com/google-ads/api/docs/api-policy/developer-token) |
| Search Console | Settings for the `wassel.re` domain property confirmed verified ownership for the intended Google account on 22 November. Google auto-verified through the existing DNS configuration. [Domain property settings](https://search.google.com/search-console/settings?resource_id=sc-domain%3Awassel.re) |
| Branding, audience and scopes | The audience is External and In production. Google verified and published the Wassel Marketing brand on `wassel.re`, with the homepage, privacy and terms links below. Data Access shows `openid` as non-sensitive and `adwords` as sensitive. Verification Center requires a scope justification and YouTube demo link for the separate data-access review. On 29 November the Audience page still showed External and In production with 0 of 100 users counted toward the cap, and Verification Center showed the brand verified and the data access not verified (no review submitted). [Google Auth Platform](https://console.cloud.google.com/auth/overview?project=wassel-marketing) |
| Website | The public homepage links to `/privacy`. The privacy, terms and data-deletion pages were reachable and the privacy policy covers Google Ads data and Limited Use. [Home](https://wassel.re/) · [Privacy](https://wassel.re/privacy) · [Terms](https://wassel.re/terms) · [Data deletion](https://wassel.re/data-deletion) |
| Deployed TEST app and relay | Both TEST app aliases and the relay's Vercel deployment matched revision `9b28d859bce2` on 22 November. The anonymous account-selection request returned 401, the campaign API returned 503, and the relay rejected a callback without OAuth state. A completed Google consent and account selection still need evidence. On 29 November `wd-test` held no Google connections; the data-use notice reaches TEST with this change. |
| OAuth credentials | Vercel metadata confirms the existing client ID and client secret are present on the TEST project. The live web client is “Wassel connect relay” in `wassel-marketing` with redirect `https://connect.wassel.re/callback/google_ads`. A real consent and token exchange remain to be verified. On 29 November the Clients page warned that this client has more than one secret; remove the unused one only after a live Connect proves which secret TEST uses. |
| Wassel-funded billing | Basic is active with no linked Cloud Billing account. The separate Wassel Marketing Google Ads manager showed zero linked payment profiles, zero sent/received link requests and an empty billing-setup view. The TEST environment still needs the dedicated manager ID, payments-account ID and independently renewable manager refresh credential. Google-side payment approval and live verification are pending. |

## Branding draft

Use the published consent-screen name verbatim in the video. The configured app name is **Wassel Marketing**. The native product name is **Wassel Marketing Cloud**.

| Console field | Proposed value |
| --- | --- |
| Audience | External, In production |
| App name | Wassel Marketing |
| Support and developer contact | Existing monitored `wassel.re` address. Confirm the current selections in Console. |
| App logo | Optional existing Wassel app icon, `public/assets/icon-512.png`. Use Google's accepted file size and dimensions if the logo is added. |
| App homepage | `https://wassel.re/` |
| Privacy policy | `https://wassel.re/privacy` |
| Terms of service | `https://wassel.re/terms` |
| Authorized domain | `wassel.re`. Check all actual branding URLs, OAuth origins and redirects for additional top private domains. |
| Client | Existing web client “Wassel connect relay” |
| Authorized redirect | `https://connect.wassel.re/callback/google_ads` |
| Runtime scopes | `https://www.googleapis.com/auth/adwords` and `openid` |

The Search Console verified owner also holds Google Cloud's Owner role on the project. Google confirms the verified brand is being shown on consent. The remaining OAuth step is data-access review for the sensitive Google Ads scope. [Google Ads brand verification](https://developers.google.com/google-ads/api/docs/api-policy/brand-verification) · [Google Auth Platform branding](https://support.google.com/cloud/answer/15549049)

## Sensitive-scope form draft

**Decision, 29 November 2026: Google gets the connection-only text** (the second quote below, 477 characters, within the form's 1,000). Reason: reviewers can only exercise what is switched on in TEST, and Google campaigns are off there, so the G-R1 recording shows connection and account choice only. The full text below is kept for a later review once campaigns are switched on in TEST; ask Google in the case whether that needs a new submission.

**Scope** `https://www.googleapis.com/auth/adwords`

Full text (for the second review, after campaigns are switched on in TEST; 801 characters; updated 29 November 2026 for the "customer pays Google" decision in `docs/marketing/wassel-pays.md`):

> An authorized team member connects their Google Ads access inside Wassel Marketing Cloud. The app uses the Google Ads API to read the IDs, names, currencies and manager status of Ads accounts the person can directly access, and the team selects one advertiser account for its workspace. Authorized team members can then create Search campaigns, which are always created paused, and pause or end them. Starting a campaign is a separate action that first confirms the advertiser has its own approved Google Ads billing; Google bills the advertiser's own account. Wassel reads cost, clicks and impressions to show campaign results and a monthly statement in the workspace. Encrypted OAuth credentials support renewal of the connection. The Google Ads API provides a single Ads scope for these operations.

Before submitting it, tell Google in the open case that campaign management is being enabled in TEST (our submission said it was off), and ask whether to add the new demos to that review or submit a new one. Demos: G-R2 (paused campaign) and G-R3 (monthly statement) in `docs/marketing/recordings.md`.

**Non-sensitive scope** `openid`

> Wassel uses the Google Account subject identifier to keep one OAuth grant for each connected Google sign-in and link it to the Ads accounts returned by Google.

The recording and form must agree with the enabled features the reviewer can exercise. If verification is limited to the deployed connection flow, use this draft for that scope of review and ask Google in the case whether to resubmit when campaign management is introduced.

Connection-only text (**chosen; submit this** for `adwords`):

> An authorized team member connects their Google Ads access inside Wassel Marketing Cloud. The app uses the Google Ads API to read the IDs, names, currencies and manager status of Ads accounts the signed-in person can directly access. The team can select an eligible advertiser account for its workspace and manage the connection. Encrypted OAuth credentials support renewal of that connection. The Google Ads API provides a single Ads scope for this account-discovery workflow.

Keep `openid` and `adwords` classifications aligned with Data Access. The November record showed `adwords` as sensitive. Follow the Verification Center if Google requests any further assessment. [Sensitive-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) · [Google Ads OAuth](https://developers.google.com/google-ads/api/rest/auth)

## Review recording

Use a dedicated Wassel TEST marketing role and a disposable Google test advertiser directly accessible to a dedicated Google identity. Google test accounts can exercise the account-selection flow without billing or serving ads. Wassel requires a non-manager advertiser for selection. The new test hierarchy setup awaits sign-in with a Google account outside the existing production manager. [Google Ads test accounts](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts)

| Scene | Record | Evidence condition |
| --- | --- | --- |
| G-R1 | In English on `https://test.app.wassel.re/m/connections`, show the Google Ads disclosure before Connect. Record the exact public consent-screen brand, English grant and OAuth client ID in Google's address bar. Grant with the approved test identity, return to Wassel, choose the disposable advertiser and reload to show persistence. | Ready to record after the reviewed disclosure is deployed and the test identity and eligible advertiser are confirmed. Avoid recording the login challenge, OAuth codes, token values, private data or passwords. |
| G-R2 | On `/m/campaigns`, open or create the disposable Wassel campaign, create a paused Google Search campaign and re-open it. Show the resulting status in Google Ads without turning it on. | Implemented; the switches are off until Google approves the first review. The SAR test advertiser 300-022-3874 is chosen on TEST (29 November). A Google test account can't serve ads or have billing, so a turn-on there is refused (`client_billing_missing`); the video shows creation only. |
| G-R3 | On `/m/spend`, show the Google monthly statement. If authorized historical results exist for a disposable fixture, show that data and how it was obtained. | "Update numbers" now imports Google's daily numbers for campaigns with no wallet hold too (customer pays), but a Google test account reports no cost, so on TEST the statement shows its empty month. An empty statement is evidence of the empty state only. |

Produce the recording through the real flow, check it for secrets and unrelated account details, and obtain approval before uploading the unlisted YouTube video or submitting it in Verification Center. The Data Access form has a 1,000-character justification field and requires the demo URL before Save is available. The separate scope application remains pending. [Google's demo instructions](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)

## Google Ads access and funded billing

- **Basic is active.** It allows 15,000 operations per rolling 24 hours and satisfies the project-level access requirement for the Ads billing services used by Wassel. Standard is for demonstrated usage beyond Basic capacity. [Google Ads API Overview](https://console.cloud.google.com/google/ads-apis/overview?project=wassel-marketing) · [Basic and Standard rules](https://developers.google.com/google-ads/api/docs/api-policy/access-levels)
- **Google Ads monthly invoicing is a separate requirement.** Confirm eligibility with Google, including a Saudi monthly-invoiced SAR payer and the link-management type that permits direct billing setup. Google-managed links can require Google support for new billing setups. The current manager's Payments profiles and Billing setups screens are empty. [Billing API](https://developers.google.com/google-ads/api/docs/billing/overview) · [Payments profile links](https://support.google.com/google-ads/answer/15758513) · [Monthly invoicing eligibility](https://support.google.com/google-ads/answer/2375377)
- **Verify independent payer access.** The deployed code expects `APP_GOOGLE_ADS_MANAGER_ID`, `APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID` and `APP_GOOGLE_ADS_MANAGER_REFRESH_TOKEN` through the existing project OAuth client. Once the owner and Google approve the arrangement, use a dedicated, authorized Google manager identity with the required passkey. Prove that it can renew independently and read the intended manager link and payer metadata before any billing mutation. Keep credentials in project settings. [Google Ads OAuth security](https://developers.google.com/google-ads/api/docs/oauth/security-requirements) · [Shared manager identity guidance](https://developers.google.com/google-ads/api/docs/productionize/shared-aliases)

**Basic access application description prepared for the approval**

> Wassel Marketing Cloud gives staff at Saudi real-estate companies a web interface to connect their Google Ads account, create and manage Search campaigns, and see Google Ads performance and cost reporting inside their company workspace. We are requesting Basic access for the Google Cloud project wassel-marketing to support approved manager-linked billing and account budgets for a dedicated SAR advertiser account for each participating company, subject to Google's monthly-invoicing approval and the advertiser's acceptance. The operator workflow creates Search campaigns paused and requires a separate authorized action to activate them. A Wassel-funded campaign requires the correct active payer, spending protections and a wallet hold before activation. Google Ads media cost is reported separately from any Wassel fee.

## Draft messages for provider follow-up

**OAuth Trust & Safety** (reply in the actual project case after the evidence is available)

> Hello Google OAuth Verification team,
>
> We are submitting verification for Wassel Marketing Cloud in the Google Cloud project wassel-marketing. The consent screen uses the verified wassel.re domain. Our homepage is https://wassel.re/ and our privacy policy, including how we handle Google Ads data and the Google Limited Use disclosure, is at https://wassel.re/privacy.
>
> The Google Ads scope supports authorized account discovery and advertiser selection inside a customer's Wassel workspace. The openid scope supplies a stable Google Account identifier for that connection. The English demo shows the complete Google consent request and the Ads account selection in the product. [Insert the reviewed unlisted demo link and mention campaign management or reporting only if demonstrated.]
>
> Please let us know if you need any additional evidence for this case.
>
> Wassel Marketing team

**Google Ads billing support (done differently, 29 November 2026).** Google's "Apply for monthly invoicing" contact form is a credit-line application: the commercial registration upload, legal name, company representative, billing contact, at least USD 5,000 a month expected spend, a client account ID and a legal certification, for an account active at least a year. Wassel's manager isn't eligible, and decision C has customers pay Google directly first, so nothing was applied for. Four technical questions went to Google Ads API support instead (support.google.com/google-ads/contact/google_ads_api), as dev1@wassel.re: which payments-profile link type lets BillingSetupService create billing setups; whether AccountBudgetProposalService works on a manager-paid account; what happens to an approved billing setup when the advertiser unlinks; and whether an API operation ends a started billing setup. **Case 3-1552000040877**, answer pending.

**Google's checklist email (30 November 2026).** Google's Third Party Data Safety team sent its standard checklist (scopes, demo video, reviewer access, privacy policy, Limited Use) to the consent-screen contact. It asks for a reply that confirms each item. The full audit and the draft reply are in the private evidence folder. Code facts the audit relied on: the code asks only for `adwords` and `openid`, and `openid` gives only the Google account ID (`sub`). No Google Ads data goes to AI providers, analytics or logs. Customer apps on `release` have no Connect code. TEST is invite-only with email and password sign-in, so the reviewer needs a login made for them. One gap against the privacy policy: when access is removed in the Google Account rather than in Wassel, Wassel only learns of it at the next key renewal (`api/_lib/connect/refresh.ts`). It then marks the connection "Needs reconnect", and the key and account details stay until someone presses Disconnect. With campaigns off, no renewal ever runs.

## Submission record

Record the reviewed TEST revision, demo duration and link, action-specific approval, Google case ID, exact submitted scopes and status in the private evidence folder. Confirm those fields in the live console before reporting a submission or approval. [Google Auth Platform](https://console.cloud.google.com/auth/overview?project=wassel-marketing)
