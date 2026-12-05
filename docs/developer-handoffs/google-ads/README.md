# Google Ads developer handoff

**Observed 22 November 2026.** Finish the Google Ads sensitive-scope review for Wassel Marketing Cloud and release the bilingual Google data-use notice to the isolated Wassel TEST app when the project gates pass.

**Update, 29 November 2026.** Rechecked live: Basic access, External and In production, brand verified and shown, `adwords` review not submitted. The notice was cherry-picked onto current `main` (no conflicts) and released to TEST with the recordings and app-review updates; step 1's Marketing Controls readiness fix was already on `main`. Steps 3 to 5 remain.

## Provider status

| Area | Verified state and remaining work |
| --- | --- |
| Ads API | **Basic active** on Google Cloud project `wassel-marketing` (project number `786306927705`). The Ads API Overview and provider approval agreed. Google manages Ads API access at the project level. [Ads API Overview](https://console.cloud.google.com/google/ads-apis/overview?project=wassel-marketing) · [Ads access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels) |
| Branding | Search Console verified ownership of `wassel.re`. Google verified and published the **Wassel Marketing** brand. Audience is **External / In production**. The existing OAuth web client redirects to `https://connect.wassel.re/callback/google_ads`. |
| OAuth scope review | Google lists `openid` as non-sensitive and `https://www.googleapis.com/auth/adwords` as sensitive. The verification form asks for a scope justification and an unlisted YouTube demo. The draft is prepared. Google still needs the real recording before the scope application can be filed. [Verification Center](https://console.cloud.google.com/auth/verification?project=wassel-marketing) · [Google demo requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) |
| Funded ads | The Google Ads manager view showed **zero linked payer profiles**. The Cloud project has no linked Cloud Billing account. Agency-paid delivery still requires approved Ads monthly invoicing, an eligible SAR payer, and a dedicated renewable manager credential. [Google Ads billing](https://developers.google.com/google-ads/api/docs/billing/overview) |

The [app-review package](../../app-review/google-ads.md) holds the provider form copy, recording outline and draft support replies. The [Google Ads API specification](../../marketing/platforms/google-ads.md) documents the implementation and limitations.

## Wassel TEST binding and branch scope

| Resource | Binding observed on 22 November |
| --- | --- |
| TEST app | [test.app.wassel.re](https://test.app.wassel.re/) and [wd-test-wassel1.vercel.app](https://wd-test-wassel1.vercel.app/). Both served `9b28d859bce2`. |
| TEST deployment | Vercel scope `wassel1`, project `wd-test` (`prj_pYDUGd3nDa8hEw2qgHe5CAqwEZA0`), Supabase `wd-test` (`rcuynkyurmclemfbccvj`; the hosted project is deleted, TEST runs on its own stack in Dammam with the same ref as its id). |
| OAuth relay | Vercel project `wassel-connect` (`prj_IpsOnwCNpTKS2mQnhsaH4PbIq0G7`) at [connect.wassel.re](https://connect.wassel.re/). A callback without OAuth state returned 400. |
| Existing TEST behavior | Anonymous Google Ads account selection returned 401. The authorized Marketing manager's native Connect start returned 200. The response was checked for Google authorization, the expected project and redirect, both scopes, signed state, PKCE S256 and offline consent. Actual Google consent, callback token exchange and saved advertiser selection still need live evidence. |
| Campaign and billing boundaries | The campaign route returned 503. Campaign and payer flags remain off in [ad-platforms.json](../../../config/ad-platforms.json) and [google-ads-wassel-pays.json](../../../config/google-ads-wassel-pays.json). Keep customer rollout, live campaigns, Ads spend and payer changes outside this handoff. |

This feature branch contains the bilingual disclosure in [ConnectionsPage.tsx](../../../src/pages/Marketing/connections/ConnectionsPage.tsx), its scoped [component tests](../../../src/pages/Marketing/connections/ConnectionsPage.test.tsx), and the Google documents. The notice describes access, storage and use before the native Connect action and links to the public privacy policy. The app and test files are byte-identical to the earlier local candidate that passed all three focused checks. This branch still needs release verification. There are no schema changes.

## Developer continuation

1. **Clear the shared TEST release gate.** The baseline [Marketing Controls rendered check](../../../scripts/product/rendered/marketing-controls.mjs) times out waiting for the *Ad sets (2)* tab. The design-standard session owns the campaign-data readiness fix and reported it passing in isolation. Coordinate through the project session board and wait for that fix to land on main. Rebase the Google work through the [session process](../../session-process.md) and run the canonical verifier on the resulting exact revision.
2. **Close the remaining review finding.** The later docs-only round found one billing-support draft line that still described Explorer (BW-1). The branch corrects it to active Basic. The two normal focused rounds are used, and the extra business-workflow documentation confirmation awaits owner approval. Preserve the prior findings and receipts. Complete the project release gate before any promotion and obtain all three independent deployed checks after an authorized TEST release.
3. **Use a dedicated Google test sign-in and an eligible direct advertiser.** The fixture needs a Google identity outside the production manager and a disposable non-manager advertiser the identity can access directly. Google’s [test-account setup](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts) supports a no-spend separate hierarchy. The owner authorized fixture preparation. Secure sign-in still needs their participation.
4. **Record the real English consent flow on the reviewed TEST deployment.** In Marketing → Ads → Connections, show the disclosure, then Google's consent screen with the public OAuth client ID visible as required. Grant with the authorized Google test identity, select the disposable advertiser and reload to show persistence. Exclude passwords, security codes, callback URLs and token values. Use the connection-only justification for this recording. Obtain specific approval for uploading and filing it after it has been checked.
5. **Handle funded ads separately.** Give each advertiser its own approved arrangement. After the owner approves Google Ads monthly invoicing and the SAR payer, verify the independently renewable manager access and active payer before any funded test. Store configuration in the correct project settings. Keep campaign, billing and provider writes disabled until the authorized release.

Project claims for this handoff cover the two Google documents, the exact Connections component and its test, and this guide. The shared rendered check belongs to the design-standard work. Coordinate expanded scope through the session board.

## Checks and evidence limits

- **Local:** 328 focused tests passed before the documentation-only updates. The independent release verifier reran 57 Connections tests. The Marketing rendered suite and clean standalone Chats and LinkedIn comments checks passed. The full verifier remains blocked on the shared Marketing Controls readiness failure.
- **Independent roles:** UI, business workflow and release verification passed the earlier corrected local application source. Later documentation review found BW-1, whose text correction still needs confirmation. No deployed approval exists for the disclosure.
- **Actual TEST:** The deployed baseline served the status codes and authorization-request shape above. The Google-hosted steps behind the OAuth URL, advertiser selection on reload, Ads billing, campaign activation and actual spend remain unverified.

Useful local commands from an isolated clone with the project's synthetic development settings:

```sh
npm ci
npm test -- src/pages/Marketing/connections/ConnectionsPage.test.tsx api/_lib/connect api/_lib/googleAds
node scripts/product/rendered/marketing-controls.mjs --campaign-only
node scripts/verify.mjs
```

For implementation details, read [Connect start](../../../api/connect/start.ts), [OAuth platform settings](../../../api/_lib/connect/platforms.ts), [callback](../../../api/connect/callback.ts), [Google Ads account selection](../../../api/connect/google-ads-account.ts) and [Google campaign and billing gates](../../../src/lib/isolation/googleAdsWasselPays.ts).
