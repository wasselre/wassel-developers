# Snapchat access for Wassel

Verified 22 November 2026 against Wassel TEST revision `9b28d859bce2` and current Snap documentation. **Status: preparation complete for the next console check. Public Profile access request unsent.**

## Access paths

Snap documents the Marketing API as self-serve. An Organization Admin can create the OAuth client in **Business Manager → Business Details** after accepting the applicable Snap terms. Marketing API access is exercised using the authorizing user's account and role grants. The Public Profile API requires separate allowlisting of that Business Manager client ID through a Snap contact. Ask for the Content Management entitlement and the precise profile role for Story and Spotlight publishing. [Marketing API](https://developers.snap.com/marketing-api/home) · [OAuth setup](https://developers.snap.com/marketing-api/Ads-API/authentication) · [Public Profile access](https://developers.snap.com/marketing-api/Public-Profile-API/GetStarted#access-request) · [Supported content actions](https://developers.snap.com/marketing-api/Public-Profile-API/ProfileAssetManagement)

The existing Bundle channel is an independent publishing connection. Its consent, account availability and publish outcomes establish evidence only for the Bundle route.

| Setting | Value or verification |
| --- | --- |
| Business Manager OAuth name, if a new app is required | Wassel |
| Redirect URI | `https://connect.wassel.re/callback/snapchat` |
| Direct connection's requested scopes on this revision | `snapchat-marketing-api`, `snapchat-profile-api`, space separated. Verify each entitlement using an authorized API response. |
| TEST app secrets | `APP_SNAPCHAT_CLIENT_ID` and `APP_SNAPCHAT_CLIENT_SECRET` in Vercel scope `wassel1`, project `wd-test`. Provision the secret securely in project settings. Token exchange occurs on TEST. The relay verifies and forwards the callback. |
| Snap terms to verify | [Snap Developer Terms](https://www.snap.com/terms/developer?lang=en-US) and [Snap Business Tools Terms](https://www.snap.com/terms/snap-business-tools?lang=en-US). Record existing acceptance or get action-specific approval if Snap prompts. |
| Wassel public pages | [Privacy](https://wassel.re/en/privacy) · [Terms](https://wassel.re/en/terms) · [Data deletion](https://wassel.re/en/data-deletion) |

## Current evidence

- The existing Wassel Google sign-in attempt at Snapchat Business returned a temporary unusual-activity restriction. Business organization, OAuth clients, existing terms, administrative roles, Public Profiles and ad assets remain unverified in the console. Connected Gmail showed welcome and account email confirmations. No Marketing API approval, allowlist or partner reply was found. [Snapchat Business Manager](https://business.snapchat.com/) · [Snap sign-in recovery](https://help.snapchat.com/hc/en-us/articles/14367237269780-My-access-to-my-Snapchat-account-has-been-temporarily-disabled)
- Both TEST aliases served the same revision. `wd-test` was verified as the named Vercel project and Supabase project `rcuynkyurmclemfbccvj`. A read-only Vercel settings inventory found no `APP_SNAPCHAT_*` entries in `wd-test` or the Connect relay. The public relay path recognized Snapchat and rejected a request without callback parameters (HTTP 400). The TEST Ads route returned HTTP 503 `CAPABILITY_DISABLED`. The marketing-manager reviewer saw **Snapchat → Not available yet** in Accounts. In `/m/social`, Snapchat was **Unavailable** with a connected handle present. TEST displayed that automatic publishing was off. No Bundle connection was changed. These observations establish the current off state.
- The November 17 and 18 reviews verified older revisions with provider activation disabled. The direct OAuth exchange, actual granted entitlements, posting permission, test ad-account fixtures and paused campaign creation at Snap remain unverified.
- The current [English terms](https://wassel.re/en/terms) describe converting foreign-currency Snapchat spend to SAR. That copy conflicts with the current activation policy and the no-conversion decision. Coordinate the terms copy with the website and legal owner before using it to describe an ads payment offering.

## Resume from Business Manager

1. Sign in as the Wassel Organization Admin. Inventory the Wassel organization, existing Business Manager OAuth apps, callbacks, accepted terms, roles, Public Profiles, visible ad accounts and any Snap contact or case reference. Record evidence with secrets and unrelated assets out of frame. Use the existing client when it serves the intended Wassel app and callback. Register the callback if it is missing and the change is authorized.
2. Check the existing Vercel entries again before provisioning. If values are needed, use secure TEST project settings with an independently authorized deployment. The legacy `Tools/set-secret.sh` changes a Vercel Production environment entry and immediately triggers a deployment. Schedule secrets, TEST-only switches and deployment together under the existing release process.
3. Verify the Marketing API with an authorized organization/ad-account read for this client and login. Verify the Public Profile entitlement independently after Snap confirms the allowlist. Capture status and the minimum returned organization or profile information. A Connected label can show requested scopes because Snap's token response may omit scope.
4. Use the assigned Snap contact for Public Profile access. If there is no assigned contact, use Ads Manager Help or the [Partner & Ad Support form](https://businesshelp.snapchat.com/s/global-partner-form?language=en_US) to request routing to the Public Profile API team. The separate [Partners Program](https://forbusiness.snapchat.com/partners/apply) is for partner recognition. Send the request only with the verified client ID, verified recipient and specific authorization. Save the actual case reference or reply when one exists.

## Public Profile draft

**Subject** — Wassel Public Profile API access for Story and Spotlight publishing

Hello Snap team,

Wassel provides marketing workflow software for real-estate developers in Saudi Arabia. With the requested access, a marketing manager would sign in on Snapchat and choose a business Public Profile they manage. They would approve and schedule branded property videos for that profile in Wassel, including Stories and Spotlight where supported. Wassel would keep access credentials on its servers and use the selected Public Profile for the approved publishing job. This request covers content and profile identification for publishing.

- Business Manager OAuth client ID — [verified client ID]
- Redirect URI — `https://connect.wassel.re/callback/snapchat`
- Product — https://wassel.re
- Privacy — https://wassel.re/en/privacy
- Data deletion — https://wassel.re/en/data-deletion

Please confirm the Content Management entitlement for that client, the profile roles and grants needed to create media and publish Stories or Spotlight, and any identifier or evidence you need. Is an owned test profile or a non-public verification path available?

Thank you,

Wassel

## Ads partner draft

**Subject** — Saudi ad-account currency and payer controls for Wassel

Hello Snap team,

Wassel is preparing a Marketing API integration for Saudi real-estate developers. We would appreciate written confirmation of the following for a Saudi housing advertiser. These questions are for planning and do not authorize account creation or spend.

1. **S2 — payer and funding.** Can Wassel act as payer for a dedicated advertiser account through a partner account, prepaid funds or a line of credit? Which organization owns the account and funding source, which party is legally billed, and how can our service verify the payer and account binding before each activation? Can the client's team view campaigns without the ability to create or activate ads, increase caps, remove funding controls or resume paused campaigns in Ads Manager or through API access?
2. **S2 — enforcement and reconciliation.** Which account, campaign and ad squad caps are enforced for this arrangement, what maximum excess spend can remain after a cap or pause, and when does a pause become effective for billing? What API/status and invoice evidence proves stopped delivery, final billed spend, currency and any later adjustments? How long should an integration wait before reconciling the final charge?
3. **S3 — SAR.** Can a Saudi advertiser or designated Saudi partner provision a live account with account currency, billing, invoices and API spend all in SAR? Please identify the eligible account type, billing and funding arrangement, any geography or contract restrictions and the supported setup through Business Manager or the API. Your ad squad reference lists SAR bids and the Ad Accounts currency table omits SAR.

Thank you,

Wassel

The documented SAR bid limits establish a supported denomination for that table. Wassel's live Saudi SAR account and payer arrangement still require provider proof. A disposable fixture may use an account currency supported for that fixture. The wallet flow stays off. [Ad Accounts](https://developers.snap.com/marketing-api/Ads-API/ad-accounts) · [Ad Squad bid limits](https://developers.snap.com/marketing-api/Ads-API/ad-squads#currency-specific-bids) · [Funding sources](https://developers.snap.com/marketing-api/Ads-API/funding-sources) · [Delivery status](https://developers.snap.com/marketing-api/Ads-API/delivery-status) · [Reporting](https://developers.snap.com/marketing-api/Ads-API/measurement)

## S-R1 through S-R4 evidence

Snap's public access instructions request the client ID and intended use. The following checks are the Wassel evidence to collect. Attach recordings only when required or specifically requested, with no credentials, consent codes, customer information or unrelated account data in frame.

| Evidence | Collection and pass condition |
| --- | --- |
| **S-R1 · Direct consent and entitlement** | From `/m/connections` as a permitted TEST reviewer, open Snapchat's official consent and return to Wassel. Record Marketing access using `GET /v1/me/organizations?with_ad_accounts=true` and record a Public Profile read separately when authorized, for example `GET /v1/public_profiles/my_profile`. A consent return, scope label, or bare relay response alone cannot prove access. |
| **S-R2 · Before the allowlist** | With direct consent available and direct publishing disabled, show the Snapchat card in `/m/social` and the destination state in the `/m/publishing` schedule flow. If the Bundle account is available, record the Bundle route as observed and leave the connection intact. The existing off-state capture is preliminary evidence while direct consent is unavailable. |
| **S-R3 · Direct Story** | Obtain Snap's written entitlement, a verified owned profile, the shared routing and renewal fix below, an authorized deployment and specific permission to publish the approved synthetic clip. Schedule it through the normal Wassel approval workflow, observe one direct job and capture the Story on the owned profile with the matching receipt. Use a Story initially. Evidence of a live Spotlight would need its own approved test and a working locale handoff. |
| **S-R4 · Paused paid draft** | After direct OAuth, inventory the Wassel organization through the Marketing API and fetch the prospective ad account by ID. Proceed only with explicit provider `test: true`, the housing flag, a READY vertical video and a real owned Public Profile visible to the flow. With the authorized TEST draft capability enabled, create one draft through `/m/campaigns`. Capture the campaign, ad squad and ad as `PAUSED` at Snap, along with the Wassel test label and verified activation refusal. Skip creation if the same fixture already exists. |

Current paths and capability names are in the [Snapchat implementation spec](../marketing/platforms/snapchat.md). Snap's [test-ad-account example](https://developers.snap.com/marketing-api/Ads-API/ad-accounts#ad-account---setting-up-a-test-ad-account) describes a test account that cannot deliver and omits funding source IDs. Its regular ad-account reference lists funding sources. Confirm actual test prerequisites with Snap if the fixture is absent. The local helper `scripts/marketing/snapchat-test-account.mjs` defaults to dry run and requires a billing center ID. Its `--apply` mode creates an account and uploads media. Use it only after checking for a reusable fixture and obtaining specific authority for those requests. Stop on any unknown response and reconcile the provider objects before retrying.

## Direct publishing release dependency

The direct Snapchat callback can save the Wassel actor ID as the `profile` connection's external ID. The organic route currently treats the connection's external ID as a Snap destination. It also excludes expired tokens while the adapter only renews X. A verified Snapchat Public Profile destination and token renewal must be wired before S-R3. Preserve the paid-token holder and the Bundle fallback while making that change.

The release requires coordinated edits to the shared Connect callback, tightly scoped discovery egress, registry and publishing-route lookups, token loading and matching regression tests. Reject provider-denied, absent or ambiguous profile choices. Test paid-only scope, legacy actor-ID rows, token refresh, reconnect/disconnect, direct Story access, Bundle continuity and queued destination consistency. Keep live direct publishing off until all three independent reviews and the authorized TEST verification have passed.
