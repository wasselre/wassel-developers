# TikTok submission package

Verified 22 November 2026 against remote main `9b28d859bce2`, the TikTok portals, and current official documentation.

**Update, 24 December 2026:** the ads app "Wassel Advertiser Management" was approved on 7 December and the posting app "Wassel Marketing" on 24 December (TikTok's approval email). The Direct Post audit has not been requested, so posts stay private. Next steps: [test-switch-on.md](../marketing/test-switch-on.md), "TikTok after both approvals". The table below is the state on 22 November, kept as history.

## Current state

| Track | Recorded evidence |
| --- | --- |
| Developer Production | **Draft**. Wassel Marketing, app `7708322412571576341`, organisation `wasseltech`. The freshly opened draft retained the app name and the creation event. Basic metadata, products, scopes and review video were empty. URL Properties listed `wassel.re` as verified for Production. [Production draft](https://developers.tiktok.com/app/7708322412571576341/pending) |
| Developer Sandbox | Created **Wassel Content Posting Review**. Entered Web, Business, description, official policies, TEST URL, Login Kit, Direct Post and the exact web callback. Apply changes returned **App icon is required**. The owner approved the public icon upload and draft save. Chrome's automated file chooser still requires its file-access permission. The sandbox exists and its edited fields need a successful save. The target user list was empty. The sandbox's own URL Properties view now lists `wassel.re` as unverified. Its verifier did not find the sandbox's TXT signature in DNS. [Sandbox](https://developers.tiktok.com/app/7708322412571576341/sandbox/7710927885384763400) |
| API for Business | My Apps redirected to **TikTok Ads login**. Business login did not recognize the Developers email. The optional new-account form is open and asks for email, a new password and agreement to TikTok's Commercial Terms of Service. Registration, developer approval, app verification, permissions and advertiser grants require authenticated inspection. A scoped provider-mail search found only the Developer account verification email from 15 November. [API for Business My Apps](https://business-api.tiktok.com/portal/apps) |
| TEST | `https://test.app.wassel.re/api/version` served `9b28d859bce2`. Vercel reported the `wd-test` and Connect relay deployments as Ready. TEST environment metadata listed the Login Kit client settings, with no TikTok Ads app ID, secret or authorization URL entries. Publishing and TikTok Ads returned HTTP 503. No TikTok permission grant, posting request, advertiser read or campaign result was observed. |

No review or audit submission receipt exists for this work. The shared Bundle bridge has its own consent and release record.

## 1. Developer app and private Direct Post

### Form values

| Field | Value |
| --- | --- |
| App name and category | **Wassel Marketing**, **Business** |
| Icon | The existing Wassel app icon, packaged as a 1024 × 1024 PNG, 40,553 bytes |
| Description | Wassel helps property marketing teams manage and publish approved video content to their own connected TikTok accounts. |
| Platform | Web |
| Public website | `https://wassel.re/` |
| Review and sandbox app | `https://test.app.wassel.re/` |
| Terms and privacy | `https://wassel.re/terms` and `https://wassel.re/privacy` |
| Web Login Kit redirect | `https://connect.wassel.re/callback/tiktok` |
| Products | Login Kit and Content Posting API with Direct Post |
| OAuth request | `user.info.basic` and `video.publish` |

The public site and policy pages returned HTTP 200, with the policy links visible in the public footer. The review rules require a developed public site and a domain match for the recording. The TEST app is on a first-party `wassel.re` subdomain. Keep the official site as the public URL and identify the exact TEST hostname in reviewer instructions. Confirm that the portal accepts this relationship before submission. A bare TEST sign-in page would fail TikTok's public website criteria. [App review guidelines](https://developers.tiktok.com/docs/en/app-review-guidelines)

The sandbox product automatically displayed **video.upload** as included with Content Posting API, alongside **video.publish** after Direct Post was enabled. Wassel's consent flow requests the two scopes in the table. Before submitting Production, check whether the portal lets us exclude the bundled Upload permission from review. If it requires evidence of the bundled permission despite the narrower OAuth request, resolve this with TikTok before submitting. The draft uploader and its TikTok inbox flow are distinct capabilities. [Direct Post](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post) · [Upload](https://developers.tiktok.com/docs/en/content-posting-api-reference-upload-video)

### Review explanation

> Wassel is a web application for property marketing teams at independent real-estate companies. Authorized staff connect a TikTok account their company controls and publish original, approved property videos from the Wassel Marketing workspace.
>
> Login Kit requests user.info.basic to identify and display the connected TikTok account in Accounts. With video.publish, an authorized publisher selects an approved video and explicitly confirms what will be shared, the destination account, audience and TikTok disclosures. Wassel reads creator-specific options, submits the confirmed post, and shows TikTok's processing and result. The first-review sandbox demonstration uses a private test account and the Only me audience.
>
> Public product information and policies are at https://wassel.re/. The first-party sandbox demonstration runs at https://test.app.wassel.re/. The Login Kit callback is https://connect.wassel.re/callback/tiktok.

Paste this only after the observed demo matches it. Describe reviewer access in the portal's provided secure field using a dedicated TEST marketing role. The account should reopen Accounts and Publishing without administrative access. Use the supported reviewer-session workflow and agree a reviewer-access method with TikTok if a persistent credential is required.

### Sandbox evidence and recording

1. Finish the sandbox form with the packaged icon. In the sandbox's **URL properties**, continue verification for `wassel.re` using the sandbox signature as a separate apex TXT record. Keep the existing Production TXT record. The provider also offers URL-prefix verification through a file placed at that exact prefix. Verify the actual serving property for media separately. Add one Wassel-controlled private TikTok target account through the console. The account holder signs in to TikTok and handles any developer terms and consent. TikTok says a target can take up to an hour to become usable. Keep sandbox keys in the isolated TEST secret store. Verify the running connection uses the sandbox credential set before recording. [Sandbox setup](https://developers.tiktok.com/docs/en/add-a-sandbox)
2. On the bound TEST app as the authorized marketing reviewer, open Accounts at `/m/connections`, select Wassel's direct TikTok connection, capture TikTok's consent without showing credentials, and return to the named connected account. Reload to prove persistence. Check exact granted scopes. Confirm **Only me** is available on the private test creator.
3. In `/m/publishing`, select a synthetic, approved vertical MP4 with no company or customer data, music or watermark. Show the matching creator nickname, exact video and caption, the approved-caption edit and reapproval path, available audience with no selection, duration limit, interaction flags and commercial disclosures. Select **Only me**, confirm the TikTok declaration, and schedule only the specifically authorized test post. Capture processing, the provider's `PUBLISH_COMPLETE` and actual private visibility in the test account. A private completion can lack a publicly viewable post ID. [Content sharing guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) · [Status fetch](https://developers.tiktok.com/docs/en/content-posting-api-reference-get-video-status)
4. Record through an authorized TEST review browser or a consented screen recording if the actual OAuth UI requires the account holder. Cover both scopes in one end-to-end video or split into two short videos. Export readable H.264 MP4 under 50 MB per file, up to five files. Inspect for passwords, one-time codes, secrets, token-bearing URLs, private account data and other company data before upload. Record time, TEST and relay revisions, explicit scopes, and redacted provider log/publish identifiers alongside the files. Synthetic previews establish UI behavior only.
5. Populate the Production draft to match the recording. Upload approved review material, confirm the exact scope list and any declarations, and submit through the portal with action-specific authority. Record actual status and provider receipt. Continue the [Direct Post audit](https://developers.tiktok.com/application/content-posting-api) using the same current evidence and truthful third-party usage estimates. Keep the audit flag off until TikTok approves. [App review FAQ](https://developers.tiktok.com/docs/en/getting-started-faq)

### Audit form

The signed-in auditor page opens a four-step application. **General Information** asks for the applicant's full name, organization name and website, work related to TikTok, and a TikTok representative's email if Wassel has one. Use the authorized applicant and the actual legal organization name, `https://wassel.re/`, and the description below. Leave the optional contact blank unless the relationship is confirmed. **API client information**, **Supporting documents** and **Review** appear as later steps. Verify their actual fields after the required applicant facts are available. [Audit application](https://developers.tiktok.com/application/content-posting-api)

> Wassel provides a web workspace for real-estate marketing teams at independent companies. Authorized customers connect their own TikTok profile and use Wassel to publish original property videos after their creative approval. The publisher previews the approved video and caption, selects the TikTok account's audience and disclosure settings, and expressly consents before Wassel sends the video. Wassel shows TikTok's processing and completion status.

### Engineering and release conditions for that recording

| ID | Condition and evidence |
| --- | --- |
| TT-D1 | Direct Posting requires a manually chosen audience even before audit. Local TikTok changes require **Only me** before audit, show provider options and declarations, and invalidate stale creator options on refresh. Since 29 November 2026 the shared scheduling entry (`src/pages/Marketing/StudioPublishing.tsx`, the Studio proposal) shows the signed video preview and the approved caption with its edit path, and binds consent to the account, content version, placement, file and caption: any change, or a preview failure, clears it. Still to check on TEST with a real sandbox account. |
| TT-D2 | Built 29 November 2026 (see "Video address" below). A post through Wassel's own TikTok connection now gives TikTok `<APP_ORIGIN>/api/tiktok-media/<file id>.<expiry>.<signature>` instead of a signed Supabase Storage URL. The route streams the approved file over HTTPS with no redirect. The link is signed, lasts 90 minutes (TikTok gives a pull one hour) and is bound to the exact file row, and the bucket stays private. Bridge (Bundle) posts keep the storage URL, because Bundle fetches files itself. The adapter refuses to send TikTok any other address. Still to do: verify the TEST prefix in the sandbox's URL properties, deploy, and check one private download on TEST. [Media transfer](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide) |
| TT-D3 | The task branch adds organic renewal under the existing token lease, preserving rotated credentials, returned expiries and the actual scope grant for the same profile. Local tests cover missing and narrowed grants. Since 29 November 2026 the shared route's expiry filter (`registryConnections` in `api/_lib/instagram/route.ts`) keeps a connected, client-owned TikTok profile eligible after its first expiry, so posts reach that renewal instead of falling back to the bridge. Reconcile local disconnect with TikTok token revocation and verify both on TEST. [OAuth management](https://developers.tiktok.com/docs/en/oauth-user-access-token-management) |
| TT-D4 | Scope direct TEST enablement, approved video fixture and the publishing worker run with the shared owners. Show the route actually picks a single eligible direct TikTok account, the app records a real result, and retry reconciles the same publish ID. Keep public posting unavailable in this test. |
| TT-D5 | Official Direct Post is for broad external use by creators publishing original content. Demonstrate the independent client company's normal workflow using a synthetic TEST tenant and its own test account. Explain Wassel's existing content approval gates truthfully. [Content sharing guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) |

### Video address (TT-D2)

TikTok's `PULL_FROM_URL` downloads a video only from a domain or URL prefix the app has verified. The video must be on HTTPS, with no redirects, at a link that lasts long enough for the download. Each deployment therefore serves its approved videos from its own address:

| Address | What it serves |
| --- | --- |
| `<APP_ORIGIN>/api/tiktok-media/<file id>.<expiry>.<signature>` | One approved video, streamed from the deployment's own storage through a one-minute storage address TikTok never sees. A single byte range is passed on, and HEAD returns the length. The link opens only while TikTok posting is on (`organicEnabled` and `APP_TIKTOK_ENABLED`), for 90 minutes (TikTok gives a pull one hour, `docs/marketing/platforms/tiktok.md` §2.6), and only while its HMAC still matches the file row's project, bucket, path, type, size and etag. The key is derived from `APP_CONNECT_STATE_SECRET` (`api/_lib/tiktokMedia/link.ts`). Every other name answers the same 404. |
| `<APP_ORIGIN>/api/tiktok-media/<APP_TIKTOK_VERIFY_FILE_NAME>` | TikTok's URL-prefix verification file. Its text is `APP_TIKTOK_VERIFY_FILE_CONTENT`. It is served whether or not posting is on, so the prefix can be verified first. |

`middleware.ts` hands `/api/tiktok-media/<name>` to `api/tiktok-media.ts` as `?f=<name>`. The function is public (`check-access.mjs`), in the social publishing module, Node runtime, `maxDuration` 800 s. It streams, so Vercel's 4.5 MB response limit does not apply, and the 1 GB TikTok cap in `platformRules.ts` fits. The publishing runner makes the link only for an in-house TikTok video. The TikTok adapter refuses a `PULL_FROM_URL` post whose address is anything else, before any TikTok call.

**Verifying the TEST prefix (sandbox "Wassel Content Posting Review"):**

1. In the sandbox's **URL properties**, add a **URL prefix**: `https://test.app.wassel.re/api/tiktok-media/` (with the final slash). TikTok offers a verification file for it.
2. Download that file. Put its exact name in TEST's Vercel environment as `APP_TIKTOK_VERIFY_FILE_NAME` (for example `tiktok….txt`), and the text inside it as `APP_TIKTOK_VERIFY_FILE_CONTENT`. Neither is secret: TikTok reads them publicly.
3. Deploy TEST with this change. Then open `https://test.app.wassel.re/api/tiktok-media/<that file name>`: it must show the file's text.
4. Click **Verify** in the sandbox. Keep the variables set afterwards, so TikTok can check the file again.

TikTok's domain verification (a DNS TXT signature) covers the domain and its subdomains (`docs/marketing/platforms/tiktok.md` §2.6). So the sandbox's own TXT record for `wassel.re` (Phase A), added beside Production's and never replacing it, is the other route: it covers `test.app.wassel.re` with no file and no deployment. Production's already-verified `wassel.re` covers every customer's `companyname.app.wassel.re/api/tiktok-media/`, so customers need neither variable.

## 2. TikTok API for Business

### Developer registration and app fields

Open [My Apps](https://business-api.tiktok.com/portal/apps) as Wassel's authorized Business user. Read the developer profile and existing apps first. If registration is required, select **Technology Company** if the registered business facts match, use the verified company-domain contact and official `https://wassel.re/` website, and supply the real primary developer-team location. Use contact and legal details confirmed through the owner. The official documentation indicates up to three business days for developer registration, then two to three business days for app review. [Register as a developer](https://business-api.tiktok.com/portal/docs/register-as-a-developer/v2.0) · [Create an app](https://business-api.tiktok.com/portal/docs/create-a-developer-app/v1.3)

Proposed separate name **Wassel Advertiser Management**. Use `https://connect.wassel.re/callback/tiktok_ads` exactly, including the underscore and no query or trailing slash.

> Wassel is a Saudi software provider for real-estate developers. An authorized customer connects its own TikTok advertiser account. Wassel reads the account name, currency and status, and lists eligible linked advertiser identities and existing advertiser-library videos. Authorized users can create a paused website-traffic campaign, ad group and ad and read TikTok's delivery report. Testing uses one Wassel-controlled test advertiser and paused objects. Customer ownership and existing TikTok billing remain with the advertiser.

Select permissions against the actual approved use case and endpoint map. [Permission scope](https://business-api.tiktok.com/portal/docs/permission-scope/v1.3)

| Permission ID | Use |
| --- | --- |
| `100` | Advertiser info and account discovery. |
| `693`, `610` | Read linked Spark identities and search videos already in the advertiser's library. |
| `201`, `211`, `221` | Create campaign, ad group and ad with all three initially disabled. These groups include update methods. |
| `200`, `210`, `220` | Read the campaign, group and ad when proving the full provider-side paused chain by API or for the existing lifecycle controls. |
| `44` | Integrated report for campaign results. |

App creation's **Confirm** sends the app for verification. Obtain scoped approval before that action or an agreement acceptance. After approval, secure the API for Business **app ID, secret and portal-generated authorization URL** in `APP_TIKTOK_ADS_APP_ID`, `APP_TIKTOK_ADS_SECRET` and `APP_TIKTOK_ADS_AUTH_URL` for the bound TEST app. The Login Kit app uses a separate credential set. Record My Apps verification state and exact approved scopes before requesting advertiser consent. [Advertiser authorization](https://business-api.tiktok.com/portal/docs/marketing-api-authorization/v1.3)

### Advertiser evidence with no spend

- TikTok's legacy Business sandbox retires by **1 December 2026**. Its reports are mock data and it cannot prove the complete advertiser authorization and creative-picker flow. Use TikTok's documented successor, a dedicated test advertiser on the production API. [Business sandbox](https://business-api.tiktok.com/portal/docs/sandbox-accounts/v1.3)
- Approve the actual test advertiser before use. It must be SAR with a linked TikTok **Business Account** eligible for Spark video pushes and a test library video. Keep activation disabled. Read advertiser info, identity and library before any writes. Preserve the advertiser's official permission screen and redacted response request IDs.
- For an explicitly approved paused-creation run, use one synthetic project and video in Wassel Campaigns. Confirm the campaign, group and ad each show `DISABLE` in TikTok and Spark creative is ads-only. Read the actual report and check zero delivery and spend. Check reopen and repeated create against the same Wassel campaign. Keep the advertiser evidence separate from organic sandbox evidence. [Identity eligibility](https://business-api.tiktok.com/portal/docs/get-the-identity-list/v1.3) · [Ad creation](https://business-api.tiktok.com/portal/docs/create-ads/v1.3)
- The activation and monitoring implementation exists behind its own gates. The current TEST endpoint is disabled. Wallet-funded TikTok rejects funding until the independently renewable payer/control contract below is established. [Marketing activation](../marketing/activation-engineering.md)

### T1 request for TikTok Business support or the partner representative

> Wassel plans to serve independent Saudi real-estate advertisers through its own Marketing API app. Can Wassel be invoiced in SAR for accounts that those customers continue to own in their own Business Centers? Identify the actual agency or payer scheme, Saudi eligibility and contracting requirements, payer/account linkage and evidence, and customer authorization steps. If the scheme requires common legal ownership, please describe supported alternatives and who owns the advertiser.
>
> While Wassel is liable, which independently renewable credential and roles remain usable if the customer's OAuth grant or Business Center sharing is removed? Specify the credential issuer and account binding, required scopes, grant and rotation, revocation behavior, and how Wassel can detect loss of authority. Identify the supported endpoints to verify payer and currency, read and enforce an account spend ceiling, discover campaigns created outside Wassel, stop them and verify delivery state, remove or transfer payer responsibility and confirm when the change becomes effective.
>
> Please identify the applicable reports, invoices, credits, fees and VAT fields and the final correction window for residual costs. Can this complete billing and revoke-access workflow be tested on a designated Saudi test advertiser without delivery or spend, and what is the supported test protocol?

TikTok's documented Advanced Payment Portfolio and its link endpoint impose same-entity or same-client boundaries. Those docs establish the reason to ask about the cross-entity arrangement. This request is prepared for review. [Payment Portfolio](https://ads.tiktok.com/resources/help/article/about-payment-portfolio?lang=en) · [Link API](https://business-api.tiktok.com/portal/docs/link-ad-accounts-to-a-payment-portfolio/v1.3)
