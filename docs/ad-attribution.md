# Customers who come from an ad

Owner request, 19 October 2026. Migration `20261019180000_ad_leads.sql`.

## How a customer is tied to an ad

A Meta Click-to-WhatsApp ad opens WhatsApp on one of the company's sales lines. The opening message carries the ad's referral, which the WAHA webhook keeps on `chat_messages.meta.ad` (ad ID, title, click ID, and the ad as the app knows it). An ad lead whose referral has no ad ID is attributed from its greeting when that names one live campaign.

The message reaches the capture queue (docs/level-zero.md), and `app_private.ad_lead_apply` runs with the message as its `source_key`. Nothing has to be linked by hand: the first customer from an ad adds it to `app_ad_tags` (one row per Meta ad) with its title, campaign and project, as `mos_resolve_ad` finds them. In Marketing → the campaign → **Ad leads**, a manager can rename an ad, set its project or switch it off (`app_ad_tags_save`); a switched-off ad stops its leads and tasks. The same ad for the same customer within 30 minutes counts once.

## What happens to the customer

- **Recorded:** one row per arrival in `app_ad_leads` (ad, Meta ad ID, campaign, project, phone, when, what happened, the task).
- **Client:** a new number becomes a client with source `whatsapp_ad`, the original campaign and ad (never rewritten later), and the ad's project. An existing client gets `whatsapp_ad` added to its sources and the latest campaign and ad.
- **Source history:** `client_attributions` gets a `whatsapp_ad` row: the client's first ad touch is `first`, every later one `last`. A client can come from several ads and campaigns.
- **Call task, at once:** an appointment booking call, high priority, labelled «إعلان: <ad> · <project>», timed and routed by the "new lead first call" rule (duty `new_lead_calls`, lead kind `ad`), with a "call now" notification to the person who holds it. An open call task is brought forward and relabelled instead of adding a second one. Then the normal sales process continues.
- **No task:** test numbers (`app_task_exclusions`) and while Level Zero capture is off (the lead and source history are still recorded). `settings.ad_leads.handled_hours` (default 0) can skip clients who had an answered call in the last N hours.

## Where results show

- **Marketing → campaign → Ad leads:** per ad, customers, new clients and how far they got (contacted, reached, booked, visited, reserved — the Sales dashboards' funnel), plus the latest arrivals with their call task.
- **Sales → dashboards:** the group «الإعلانات / Ads» picks chosen ads, all of a campaign's ads, or everyone who came from an ad in the period.
- Meta's own numbers sit next to these (below).

## Meta's numbers in the app

Owner request, 19 October 2026. Migration `20261019230000_meta_insights.sql`.

**What is imported.** For the company's whole ad account (the one its deployment is
bound to, [meta-ads.md](meta-ads.md#which-ad-account)), by Meta ID, so ads created
outside the app are covered too:

- `app_meta_objects`: every campaign, ad set and ad — name, delivery status
  (`effective_status`), budgets and budget remaining (major units), learning
  stage, issues.
- `app_meta_insights_daily`: per object and day (account time zone) at ad, ad set
  and campaign level — spend, impressions, reach, frequency, clicks, link clicks,
  outbound clicks, conversations started, first replies, depth 2 and 3, post
  engagement, reactions, comments, saves, shares, profile visits, video plays
  (25/50/75/95/100 %, ThruPlay, average play time), and every other action Meta
  reports with its cost (`actions`, `costs`). Rates are recomputed from sums when
  shown, so a period adds up correctly.
- `app_meta_insights_total`: since-start totals per object (reach and frequency do
  not add across days or ads) and the ad rankings.
- `app_meta_insights_placement`: per ad, day, platform and position (feed,
  stories, reels…).
- `app_meta_insights_runs`: every import (when, schedule or «تحديث الآن», window,
  counts, warnings, error), kept 30 days.

`mos_ad_metrics_daily` (keyed to app ads, never written) is left as it was.

**When.** `POST /api/meta-insights` (`api/meta-insights.ts`,
`api/_lib/meta/insights/`). The database decides whether a run may start
(`app_meta_insights_claim`): switched on, one at a time (5-minute lease), due,
not backing off. Each run reads today and the 2 days before it (Meta revises
recent days; each window is replaced whole), plus — once — 90 days back in
30-day windows; then since-start totals. About 11 GET requests a run.
- pg_cron `app-meta-insights` every 5 minutes calls the route with the vault
  secret only while `app_private.meta_insights_due()` — a run every
  15 minutes (`interval_minutes`).
- «تحديث الآن» in the tab: any Ad leads reader, at most one start a minute
  (`manual_spacing_seconds`).
- A Meta rate limit stops the run and both kinds wait as long as Meta asks
  (`next_allowed_at`). A field Meta refuses is read again with the core fields
  and noted in the run's warnings.

**Read only.** The import may only GET the bound account, its campaigns, ad sets,
ads and insights edges with reviewed parameters
(`src/lib/isolation/metaInsights.ts`, wired through `permitsMetaRead`), only
while `APP_META_INSIGHTS_ENABLED=true` and `config/meta-ads.json` `writesEnabled`
stays false. Any other account is refused by the ad-account guard
(`api/_lib/meta/egress.ts`). The only POSTs to Meta are the reviewed paused
creates and changes in [meta-ads.md](meta-ads.md), checked one by one in
`api/_lib/meta/transport.ts`.

**Switches** (a reviewed capability change, per company;
`node scripts/meta-insights/activate.mjs --on` with the owner's go-ahead, `--off` to stop):
1. the company deployment's `APP_META_INSIGHTS_ENABLED=true` and the sensitive
   `META_INSIGHTS_SYNC_SECRET` (the same value as the company's vault secret
   `meta_insights_sync_secret`), effective with its next deployment;
2. the pg_cron job `app-meta-insights`;
3. `app_private.meta_insights_state.enabled` (off after the migration).

**Where it shows.**
- Marketing → campaign → **Ad leads**: «أرقام Meta» with the last update time and
  «تحديث الآن»; the campaign in Meta since it started (spend, spent today,
  impressions, reach, frequency, link clicks, CTR, CPC, CPM, conversations, cost
  per conversation, replies 2×/3×); the app's customers and funnel; cost per ad
  customer, booking, visit and reservation. «كل إعلان»: every ad of the
  campaign's Meta campaigns by ad set (status, budget remaining, learning) with
  Meta's numbers, its customers and funnel, and cost per customer, booking and
  reservation; tap an ad for everything Meta reports and the cost of each app
  step. Then day by day and placements. The tab re-reads every 5 minutes. A
  campaign's Meta campaigns are its executions' `platform_campaign_id` plus the
  Meta campaigns of the ads linked to it.
- Sales → dashboards: an «ads» funnel card shows Meta spend for the same ads and
  period and the cost per client, booking, visit and reservation
  (`app_meta_spend`; «everyone who came from an ad» uses the whole account).

## Settlement

Only for Wassel-managed ad accounts with an open wallet hold ([meta-ads.md](meta-ads.md#wallet-hold)),
and only while `config/ads-billing.json` `holdsEnabled` and `settlementEnabled` and
`APP_ADS_HOLDS_ENABLED=true` are all on (off today). Client-owned accounts are never held or settled.

- **Daily, after each import.** The campaign-level daily rows of each run go to
  `settleMetaDailyRows` (`api/_lib/ads/billing.ts`), which calls `app_ad_spend_record` once per day
  per open hold. A day is charged at its spend × the hold's frozen margin. The fee is kept apart
  from the spend (`app_ad_spend_daily.fee`). One hold's failure never stops the import or the others;
  it is retried on the next run, without charging twice.
- **Revised spend.** Meta revises recent days. A higher figure is charged on the next import. A lower
  figure is kept on the statement, but the wallet is never settled below what it has already
  charged: the difference goes to `app_ad_holds.revised_down_sar`, owed back to the company.
- **Over the hold.** When the charged total reaches the amount held, the campaign is paused at Meta.
  If the pause is not confirmed, the settlement reports it.
- **Final close.** `closeDueHolds` runs after every import, including runs that brought no campaign
  rows. It closes each open hold whose campaign ended 3 or more days ago: the last spend is settled,
  the rest of the hold returns to the wallet, and `revised_down_sar` is fixed at its final value.
- **Refused turn-on.** When Meta refuses a turn-on, the hold is cancelled at once. The database
  refuses to cancel a hold once any spend is recorded.

The statement is `/m/spend` (`ads.spend_view`): platform spend and Wassel's fee as separate lines,
with no VAT added (it is collected at wallet top-up).

## Cost per signed reservation (2026-11-02)

Each visit and reservation now keeps the campaign, ad set, ad and version that touched the client before it, as known then (`app_attribution_stamps`), and Marketing → Paid ads → «تكلفة الحجز» shows each campaign's cost per signed reservation from the Meta spend above. Unknown spend stays unknown. Details: [campaign-results.md](campaign-results.md).

## Checks

`node scripts/test-whatsapp-capture-database.mjs` (PGlite, synthetic data; the marketing
tables are stand-ins).
`node scripts/test-meta-insights-database.mjs` (PGlite: switch, lease, interval,
spacing, back-off, window replacement, the tab's reading, dashboards spend,
access). `npx vitest run api/_lib/meta/insights src/lib/isolation/metaInsights.test.ts src/lib/metaInsights`
(normalising Meta rows, one run end to end with fakes, the read-only allowlist,
the tab's arithmetic).
Live, read only, credential-safe: `node scripts/meta-insights/check-live.mjs`
where the Meta server settings are (prints counts, field coverage and action
types; writes nothing). Release: the migration chain
(`node scripts/fleet/apply-chain.mjs --ref <project ref>`, one company at a time).
Preview: `/ad-leads-preview.html` (development only, no requests).
