# Paused Instagram advertising workflow

The campaign detail now has the complete campaign → ad set → media → creative → ad path. First create and verify its paused housing campaign. Select approved paid content, review the destination/targeting/budget and run original-file preflight. Review the measured exports and confirmed caption, then explicitly create the ad sets and ads as paused. Each request runs one durable step; stopping or closing the tab leaves the recorded result available for resumption. No worker, cron, organic post, ad activation or spending command runs.

## Adaptation from Wassel

Read-only source comparison used local Wassel `origin/main` at caf0d356, specifically `metaPush.ts`, `metaSkeleton.ts`, `metaAutoAd.ts` and `worker/src/runMetaAdJob.ts`. The detached source checkout was stale, so it was not used as the current implementation. No source environment, credentials, database or business media were accessed. Adapted patterns are paired placements, approved snapshots, image byte uploads, private video URLs, video readiness/thumbnails and persisted provider IDs. Wassel's scheduled activation was intentionally excluded under the owner's paused-only instruction.

The live Graph v26 tests exposed two normalization details (account-qualified image IDs and suffixed creative names), a generated video thumbnail hash, and rejection of the deprecated `standard_enhancements` setting. The Alkhoyool implementation uses individual feature opt-outs and verifies normalized remote evidence. Feature names are published in Meta's [official SDK schema](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/adcreativefeaturesspec.py).

## Supported settings and files

- Instagram mobile only: a feed ad set and a Stories/Reels ad set, explicit Saudi country or a verified Saudi city. No demographic filters, custom audiences or implicit country fallback.
- SAR account only; total planned daily budget ≥ SAR 40 split between the two ad sets. No automatic budget increase. No launch/schedule/activation control.
- Website destinations for awareness, traffic/visits and engagement; existing published Page instant forms for leads; connected WhatsApp destinations for supported objectives. HTTPS links are reviewed. Sales/pixel/app conversions require additional conversion configuration and are blocked rather than silently mapped to another objective.
- Actual approved bytes are measured and SHA-256 hashed. JPEG/PNG: ≤30 MB, ≥1080 px width, square/4:5 feed and separate 9:16 vertical. Carousel payloads accept 2–10 approved image cards, square feed cards and vertical exports. This requires the content approval snapshot to include every card; extra unapproved files are never substituted.
- Video: one H.264 MP4 per placement, AAC audio or silent, ≥1080 px width, 1–90 seconds and ≤100 MB in this operator upload lane. Rotation and track metadata are read from the original MP4. The export limits are a conservative Alkhoyool contract, not a claim that every Meta placement has identical limits.
- Both design variants, current final approval and matching confirmed caption are required. Open revisions, superseded final slots, changed asset/file metadata and changed bytes block continuation. Carousel/image/video payloads preserve the approved caption and bound Page/Instagram identity.

Automated checks cannot establish truthful property claims, music/image rights, legibility, safe areas or Meta policy approval. The operator reviews those before preparation; Meta still performs its own review. Synthetic paused API acceptance does not prove that a real campaign will be approved or deliver.

## Persistence, access and recovery

Migration `20261007105121_alkhoyool_meta_full_workflow.sql` adds the plan and step ledger. A service-only RPC locks campaign → plan → step, claims before HTTP, preserves provider IDs and refuses stale/conflicting replies. Administrator browser roles may read; they cannot invoke transitions or write receipts. API authorization uses the existing authenticated marketing administrator gate. Private attempt tokens are omitted from API responses.

Created campaign/ad-set/ad mirrors populate `mos_campaign_executions`, `mos_ad_sets` and `mos_execution_ads` as paused, preserving their parent links. Approved ad execution succeeds only when both placements are verified. Publication and activation timestamps remain null, and no metrics are invented.

Timeouts and ambiguous results only reconcile; they never blindly repeat a create. Meta validation/auth/permission rejection allows an explicit retry, capped at five attempts. Rate-limited verification retains the same receipt and a server-enforced cooldown. Video processing requires rechecking the same upload. Once any operation has started, settings and existing approved snapshots are immutable; new approved content can be appended without resetting prior steps/IDs. Changes to existing approved content require resolving its revision; they do not overwrite the existing remote ad.

## Verified 2026-10-07

Live tests used only the bound Alkhoyool account, synthetic QA images/videos and private durable journals. All advertising objects were created PAUSED.

| Format | Campaign | Feed ad | Vertical ad | Result |
| --- | --- | --- | --- | --- |
| Single image | 120252226473990732 | 120252226599040732 | 120252226602200732 | 8/8 steps verified |
| Two-card carousel | 120252226611070732 | 120252226614760732 | 120252226619400732 | 10/10 steps verified |
| H.264 + AAC video | 120252226610490732 | 120252226656160732 | 120252226673680732 | 8/8 steps verified |

The rate-limited/video-processing tests resumed existing IDs. Six ads were verified across the three fixtures, without activating anything. Temporary synthetic Supabase video uploads were removed after successful processing; clearly labeled paused Meta fixtures and private journals are retained for evidence. Lead-form reads returned Meta error 200 with the current token; instant forms stay blocked until the Page permissions and published form are available. Website flow is live-tested; WhatsApp and instant-form payloads have local contract tests but no live destination creation test.

Local verification: focused Meta tests, actual-byte parser tests, service RPC/RLS/dependency/revision/duplicate tests, native Node API graph, full session verification and Chrome UI exercises. The development UI fixture (`meta-workflow-preview.html`) uses synthetic APIs and makes no Meta actions; it is excluded from the production entry.

## Release state and commands

This migration is **not applied live**, and the workflow runtime flag is **not installed in production** in this build-only task. On an explicitly requested release, hold the Alkhoyool release lock, fetch/rebase, reconcile the bound project's migration history, apply only this pending migration, set `ALKHOYOOL_META_WORKFLOW_ENABLED=true` in the bound Vercel project and verify its deployed SHA/API/browser flow. Existing campaign creation stays compatible while the migration is pending. Activation/global workers remain disabled.

```powershell
powershell -NoProfile -File scripts/verify-session.ps1
node scripts/meta-ads/test-database.mjs
node scripts/meta-ads/test-workflow-database.mjs
node scripts/meta-ads/check-native.mjs
node scripts/meta-ads/check-workflow-live.mjs
```

The last command is read-only by default. `--create-paused-fixture` is an explicit real Meta write test; it resumes a private journal, never creates a replacement after an ambiguous result, and never activates. Formats are `--format=image|carousel|video`; video fixtures must be locally generated before that test. `--retry-rejected` retries only a definite rejection, not an uncertain operation. Never print or commit private journals/secrets.
