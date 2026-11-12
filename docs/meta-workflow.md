# Paused Instagram advertising workflow

A campaign's detail page takes it from campaign to ad set, media, creative and ad, all created paused in the company's own ad account. The steps are:

1. Create and verify the paused parent campaign ([meta-ads.md](meta-ads.md)).
2. Choose approved paid content and review the destination, targeting, lifetime budget and end date.
3. Run the original-file check, then review the measured exports and the confirmed caption.
4. Create the ad sets and ads, paused.

Each request runs one durable step, so stopping or closing the tab leaves the recorded result to resume from. No worker, cron, organic post or turn-on runs here. Turning on is a separate change from Paid ads, behind its own checks.

## Supported settings and files

- **Placements:** Instagram only, with a feed ad set and a Stories/Reels ad set. The company's paid ad settings (`app_marketing_ad_settings`) can choose which variants are used and whether to stay mobile-only.
- **Targeting:** Saudi Arabia, one verified Saudi city at 25 km, or a Saved Audience from the connected account. A Saved Audience may carry only what housing ads allow: ages 18 to 65, no gender, and no placements of its own.
- **Budget:** a lifetime budget in SAR with a future end date on every ad set, split between the two ad sets. The minimum comes from the company's ad settings (stored as `min_daily_budget`, SAR 40 by default, but applied to the lifetime budget), and the maximum is SAR 100,000 in total, at most SAR 50,000 per ad set. Daily budgets are not offered.
- **Destinations:** website (awareness, traffic, engagement), an existing Page instant form (leads) and a `wa.me` link to the company's connected WhatsApp number. Sales, pixel and app conversions need more conversion setup, so they are blocked rather than mapped to another objective.
- **Images:** the actual approved bytes are measured and hashed. JPEG or PNG, at most 30 MB and at least 1080 px wide. A carousel takes 2 to 10 approved cards, and every card has to be in the approval snapshot.
- **Video:** one H.264 MP4 per placement, 1 to 90 seconds, at least 1080 px wide and at most 100 MB. These are the product's conservative limits, not a claim about every Meta placement.
- **Approval:** the current final approval and a matching confirmed caption are required. Open revisions, superseded slots and changed files or bytes stop the workflow. The ads keep the approved caption and the company's bound Page and Instagram identity.

Automated checks cannot prove that property claims are true, that music and images are licensed, or that Meta's policy is met. The person preparing the ads reviews those, and Meta still runs its own review. A paused object that Meta accepts may still be refused or fail to deliver later.

## Persistence, access and recovery

Migration `20261007105121_meta_full_workflow.sql` adds the plan and step ledger (`app_meta_workflows`, `app_meta_workflow_steps`). A service-only RPC locks campaign, plan and step, claims each step before the HTTP call, keeps provider IDs and refuses stale or conflicting replies. Browser roles can read but cannot invoke transitions. The API checks workspace permissions: `campaigns.view` to read and `campaigns.push` to run a step. Private attempt tokens never appear in API responses.

Created objects are mirrored as paused into `mos_campaign_executions`, `mos_ad_sets` and `mos_execution_ads`, with their parent links. An ad execution counts as done only when both placements are verified. Publication and activation timestamps stay empty, and no metrics are invented.

A timeout or unclear result is only reconciled. It never repeats a create. A Meta validation, auth or permission rejection allows a manual retry, at most five times. A rate-limited check keeps the same receipt and waits out a server-enforced cooldown, and video processing rechecks the same upload. Once a step has started, the settings and existing approved snapshots cannot change. New approved content can be added without resetting earlier steps, and changing existing content means resolving its revision first: it never overwrites an ad that already exists.

## Egress

Every POST is checked whole against `validWorkflowPayload` (`src/lib/metaConnection/workflowPolicy.ts`) and goes only to the company's own `act_<id>`, through the ad-account guard in `api/_lib/meta/egress.ts`. Ad sets and ads must be `PAUSED`. Video uploads may point only at a signed URL in the company's own storage. The workflow sends nothing unless `pausedWorkflowEnabled` is on and the server has `APP_META_WORKFLOW_ENABLED=true`.

## Checks

```sh
node scripts/verify.mjs
node scripts/meta-ads/test-database.mjs
node scripts/meta-ads/test-workflow-database.mjs
node scripts/meta-ads/check-native.mjs
node scripts/meta-ads/check-workflow-live.mjs
```

The last command reads only, unless you pass `--create-paused-fixture`. That flag is a real Meta write test for the company whose settings are present (`--format=image|carousel|video`). It resumes a private journal, never makes a replacement after an unclear result, and never turns anything on. `--retry-rejected` retries only a definite rejection. Never print or commit the journals or secrets. The development fixture `meta-workflow-preview.html` uses synthetic APIs and is left out of the production build.
