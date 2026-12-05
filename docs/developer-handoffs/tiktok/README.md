# TikTok developer handoff

Observed 22 November 2026, Asia/Riyadh. This work covers two applications. TikTok for Developers governs Login Kit, Content Posting and the Direct Post audit. TikTok API for Business governs advertiser authorization, campaign management and reporting.

## Start here

- [Provider forms, scope map, review copy, recording procedure and T1 questions](../../app-review/tiktok.md)
- [TikTok API implementation reference](../../marketing/platforms/tiktok.md)
- [Studio publishing preview and consent proposal](proposals/studio-publishing-preview.patch)
- [Bundle publishing eligibility proposal](proposals/bundle-tiktok-renewal.patch)
- [Generate the public app icon and original synthetic video](prepare-fixtures.py)

The source branch contains the TikTok audience/consent controls and strict granted-scope and token-refresh handling for organic profiles. The Ads path filters out explicit Spark push denial, sends ads-only creative and keeps each object paused at creation. On 29 November 2026 both proposals were integrated on `claude/tiktok-fixes-main-95fe0099` after rebasing onto main `7665cafa`; the patch files stay here as the record of what was proposed.

## Provider state

| Track | Observed state |
| --- | --- |
| TikTok for Developers, Production | **Wassel Marketing** is a draft under `wasseltech`. Its Production URL Properties lists `wassel.re` as verified. App settings and review recording still need to be completed. [Manage apps](https://developers.tiktok.com/portal/apps) |
| TikTok for Developers, Sandbox | **Wassel Content Posting Review** exists. Its typed Web, Login Kit and Direct Post settings were unsaved because the icon was required. The owner approved the public icon upload and draft save. Browser file access blocked automation. The separate sandbox DNS check could not find its signature. The target-user list was empty. |
| Direct Post audit | The signed-in form opened to General Information. Later steps are API client information, supporting documents and review. No submission or approval observed. [Audit form](https://developers.tiktok.com/application/content-posting-api) |
| TikTok API for Business | My Apps redirected to sign-in, and the Developers email was not recognized by the Business login. The Business signup form was opened and inspected. Registration, app status, credential validity and grants remain unverified. [Business My Apps](https://business-api.tiktok.com/portal/apps) |

## Integration and submission order

1. Finish the sandbox draft with the regenerated public icon. In its URL Properties, verify the sandbox-specific DNS signature alongside the existing Production TXT, or use the provider's URL-prefix method. Use the static web callback `https://connect.wassel.re/callback/tiktok`. The sandbox product makes `video.upload` visible by default. Establish whether it can be excluded from Production review. The direct OAuth flow requests `user.info.basic` and `video.publish`.
2. Coordinate the two proposed patches before modifying their files. The Studio proposal applies at repository main `9b28d859bce2` and was also checked on the design owner's `92a5a667`. Extend the existing route so the confirmation is tied to the exact approved content, media, caption, placement and account. Check the signed video preview, caption edit/reapproval, preview failure and retry, and revocation of earlier consent after any change. The Bundle proposal was prepared at `71fdb180` and also checked at the Bundle owner's `cf813234a7da`. It retains that branch's X renewal route. Integrate after the TikTok OAuth changes are present, then check expiry and narrowed grants end to end. Both proposals passed `git apply --check` on their stated bases. **Integrated 29 November 2026:** the design owner's work is on main and `StudioPublishing.tsx` had not changed since, so the Studio proposal applied unchanged. The Bundle proposal did not apply, because its X renewal line exists only on the unmerged Bundle branch; only its TikTok rule was ported to main's `registryConnections` (main already filters health in the query), and the X part stays with that branch. The end-to-end checks above (signed preview, caption reapproval, expiry and narrowed grants on TEST) are still to do.
3. Fix the outbound media origin before using Direct Post. The current publishing runner signs a native Supabase Storage URL. Serve the approved bytes over HTTPS on the exact sandbox-verified media property without redirects, with enough lifetime for TikTok to fetch them. Coordinate the shared runner and any storage, routing, capability or credential changes. Verify provider revocation on disconnect. [Media transfer guide](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide)
4. With scoped authority, use a dedicated TEST marketing reviewer and a Wassel-controlled private TikTok sandbox target. Verify actual sandbox credentials, provider consent and explicit scope grants. Use the original fixture through the normal creative upload and approval workflow. Record the exact callback return, successful creator read, video preview, manually selected **Only me**, express consent, provider processing and `PUBLISH_COMPLETE`. Keep public posting off. Prepare an end-to-end review recording that uses the matching website property and demonstrates every requested scope, then obtain separate authority for upload and final submission. Use current scope and truthful usage evidence for the Direct Post audit.
5. In TikTok for Business, have the owner verify the correct account or complete signup. Review any existing developer application before starting a new one. Use the separate advertiser callback `https://connect.wassel.re/callback/tiktok_ads` and the permission map in the submission package. Secure the approved app ID, secret and portal-issued authorization URL in the bound TEST settings. Use one designated SAR test advertiser, eligible linked Spark identity and test library video. Confirm approved read access first. If explicitly authorized, verify all three created objects are disabled, creative is ads-only, and reporting shows zero delivery and spend. Obtain separate authority for provider application submission and terms where prompted. The Saudi payer and independent control agreement in T1 remains a provider dependency for wallet-funded ads.

## TEST and release state

| Item | Last confirmed |
| --- | --- |
| Repository main and served TEST version | `9b28d859bce2cf321fffae508598a9eaa367c3a3` and matching prefix from the public version endpoint. |
| App | Vercel `wassel1/wd-test`, project `prj_pYDUGd3nDa8hEw2qgHe5CAqwEZA0`, deployment `dpl_GoSnBJ1TtmLQYALbcy2eRbi7Xu24`. [TEST app](https://test.app.wassel.re) |
| Relay | Vercel `wassel1/wassel-connect`, project `prj_IpsOnwCNpTKS2mQnhsaH4PbIq0G7`, deployment `dpl_53KXsEscxKgBSqgeUdeFHy3b9gTh`. Both TikTok callbacks answered HTTP 400 without a valid callback. [Connect relay](https://connect.wassel.re) |
| TEST database | The served TEST browser bundle identifies Supabase project `rcuynkyurmclemfbccvj`, matching the previous verified TEST binding (the hosted project is now deleted; TEST runs on its own stack in Dammam with the same ref as its id). Confirm the backend tenant/database/storage binding before authorized TEST writes. |
| Capabilities | TEST TikTok Ads and publishing probes both returned HTTP 503. TEST environment metadata showed the Login Kit settings and none of the separate advertiser settings. Keep public posting, paid activation and wallet-funded advertising off until authorized and verified. |

### Checks and review

- Local implementation `9154364fa4b9ae22a0bd1b924b61526975d9e3c5` passed 148 targeted tests, 15 local database lease tests, TypeScript, project source guards, the bilingual Marketing rendered check and four synthetic TikTok panel checks at 390 and 1366 px. The exact branch verifier passed its five non-screen gates. Its broader cross-workspace screen sweep was stopped while the live integration was blocked.
- The handoff fixture script regenerated both assets. FFprobe confirmed the PNG dimensions and an eight-second 720 × 1280, 30 fps H.264 MP4 with only a video stream.
- No current independent acceptance review, deployment, private TikTok post, advertiser API access or paused live campaign was verified. The older three-role Marketing activation sign-off belongs to `28a162a8cd7f37b5cf207e525fb3ceb79a84545e`. Keep that record and its reviewed scope.
- The Product Design session `claude/ds-wave4-rollout` reserves `src/pages/Marketing/StudioPublishing.tsx`. The Bundle session `codex/bundle-bridge-c05a57ec` reserves `api/_lib/instagram`. Check the current session board before making edits. Shared OAuth and configuration changes also use exact claims.
- Some legacy review-job metadata predates the current initializer. Preserve its history and use an approved compatibility fix when the real integration is ready. Establish actual TEST readiness before commissioning the three independent GPT-6.1 Sol medium roles. Use one initial round and up to two focused rechecks under the existing review policy. For an authorized future deployment, all three roles verify the actual deployed revision.

## Generate test assets

Run this from the repository root with Python 3 and FFmpeg with `libx264`. Output goes to the directory you choose.

```sh
python3 docs/developer-handoffs/tiktok/prepare-fixtures.py --output-dir /path/to/tiktok-fixtures
```

The script produces a 1024 × 1024 PNG of the existing public Wassel app icon and an 8-second, 720 × 1280 H.264 MP4 showing an original fictional floor plan. The MP4 is source material for a test post or paused advertiser creative. The required review video is a separate recording of the completed provider workflow.
