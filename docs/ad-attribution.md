# Customers who come from an ad

Owner request, 19 October 2026. Migration `20261019180000_alkhoyool_ad_leads.sql`.

## How a customer is tied to an ad

Meta Click-to-WhatsApp ads open WhatsApp 920006015, which ManyChat runs. The app
never sees Meta's ad referral on that number, so ManyChat carries it:

1. Each ad has its own ManyChat automation. Its trigger is the ad's Meta ID; it
   adds the ad's own tag (for example `Samma-IG1-G1(3P)`) and then starts the
   normal bot flow.
2. In the app, Marketing → the campaign → **Ad leads**, each tag is linked to its
   Meta ad ID (`alk_ad_tags`). Through the Meta ad ID the app finds its own ad,
   ad set, campaign and project (`mos_resolve_ad`). An ad not yet in the app
   uses the campaign the link was made on.
3. When a customer arrives with a linked tag, `alkhoyool_private.ad_lead_apply`
   runs. Two paths reach it:
   - **Instant:** an External Request step in the ad's automation (right after
     the tag) posts `{"event": "ad", "contact_id": "{{contact_id}}", "tag_id": "<tag ID>"}`
     to `/api/manychat-call-request`. The route reads the contact from ManyChat's
     own API; nothing happens unless the contact really carries a linked ad tag.
   - **Backup:** linking a tag also maps it as a «campaign» signal (Settings →
     ManyChat). The ManyChat sync's `tag_added` event becomes a signal event and
     the trigger `zz_alk_ad_lead_from_signal` runs the same function, usually
     10–20 minutes later. Events older than 12 hours never create leads.
   The same tag for the same contact within 30 minutes counts once, so the two
   paths never double count.

## What happens to the customer

- **Recorded:** one row per arrival in `alk_ad_leads` (ad, Meta ad ID, campaign,
  project, when, which path, what happened, the task).
- **Client:** a new number becomes a client with source `whatsapp_ad`, the
  original campaign and ad (never rewritten later), and the ad's project as
  main project. An existing client gets `whatsapp_ad` added to its sources and
  the latest campaign and ad.
- **Source history:** `client_attributions` gets a `manychat_ad` row: the
  client's first ad touch is `first`, every later one `last`. A client can come
  from several ads and campaigns.
- **Call task, at once:** an appointment booking call, high priority, labelled
  «إعلان: <ad> · <project>», timed and routed by the "new lead first call" rule
  (duty `new_lead_calls`, lead kind `ad`), with a "call now" notification to the
  person who holds it. An open call task is brought forward and relabelled
  instead of adding a second one. Then the normal sales process continues.
- **No task:** test numbers (`alk_task_exclusions`), contacts tagged «تجاهل»,
  and while Level Zero capture is off (the lead and source history are still
  recorded). `settings.ad_leads.handled_hours` (default 0) can skip clients who
  had an answered call in the last N hours.

## Where results show

- **Marketing → campaign → Ad leads:** per ad, customers, new clients and how far
  they got (contacted, reached, booked, visited, reserved — the Sales dashboards'
  funnel), plus the latest arrivals with their call task. Settings managers in
  Sales or Marketing link and edit ads there.
- **Sales → dashboards:** the group «الإعلانات / Ads» picks chosen ads, all of a
  campaign's ads, or everyone who came from an ad in the period. Each linked ad
  is also a ManyChat campaign (its label), so the «ManyChat campaigns» group
  includes it too.
- Meta's own numbers sit next to these (below).

## Meta's numbers in the app

Owner request, 19 October 2026. Migration `20261019230000_alkhoyool_meta_insights.sql`.

**What is imported.** For the whole ad account (act_1516717759052853), by Meta ID,
so ads the app does not hold (like SAMMA Option1) are covered too:

- `alk_meta_objects`: every campaign, ad set and ad — name, delivery status
  (`effective_status`), budgets and budget remaining (major units), learning
  stage, issues.
- `alk_meta_insights_daily`: per object and day (account time zone) at ad, ad set
  and campaign level — spend, impressions, reach, frequency, clicks, link clicks,
  outbound clicks, conversations started, first replies, depth 2 and 3, post
  engagement, reactions, comments, saves, shares, profile visits, video plays
  (25/50/75/95/100 %, ThruPlay, average play time), and every other action Meta
  reports with its cost (`actions`, `costs`). Rates are recomputed from sums when
  shown, so a period adds up correctly.
- `alk_meta_insights_total`: since-start totals per object (reach and frequency do
  not add across days or ads) and the ad rankings.
- `alk_meta_insights_placement`: per ad, day, platform and position (feed,
  stories, reels…).
- `alk_meta_insights_runs`: every import (when, schedule or «تحديث الآن», window,
  counts, warnings, error), kept 30 days.

`mos_ad_metrics_daily` (keyed to app ads, never written) is left as it was.

**When.** `POST /api/meta-insights` (`api/meta-insights.ts`,
`api/_lib/meta/insights/`). The database decides whether a run may start
(`alk_meta_insights_claim`): switched on, one at a time (5-minute lease), due,
not backing off. Each run reads today and the 2 days before it (Meta revises
recent days; each window is replaced whole), plus — once — 90 days back in
30-day windows; then since-start totals. About 11 GET requests a run.
- pg_cron `alk-meta-insights` every 5 minutes calls the route with the vault
  secret only while `alkhoyool_private.meta_insights_due()` — a run every
  15 minutes (`interval_minutes`).
- «تحديث الآن» in the tab: any Ad leads reader, at most one start a minute
  (`manual_spacing_seconds`).
- A Meta rate limit stops the run and both kinds wait as long as Meta asks
  (`next_allowed_at`). A field Meta refuses is read again with the core fields
  and noted in the run's warnings.

**Read only.** The server may only GET the bound account, its campaigns, ad sets,
ads and insights edges with reviewed parameters
(`src/lib/isolation/metaInsights.ts`, wired through `permitsMetaRead`), only
while `ALKHOYOOL_META_INSIGHTS_ENABLED=true`. Every non-GET Graph request stays
blocked (`api/_lib/meta/transport.ts`); `config/meta-ads.json` `writesEnabled`
stays false.

**Switches** (a reviewed capability change; `node scripts/meta-insights/activate.mjs --on`
with the owner's go-ahead, `--off` to stop):
1. Vercel production `ALKHOYOOL_META_INSIGHTS_ENABLED=true` and the sensitive
   `META_INSIGHTS_SYNC_SECRET` (the same value as the vault secret
   `meta_insights_sync_secret`), effective with the next deployment;
2. the pg_cron job `alk-meta-insights`;
3. `alkhoyool_private.meta_insights_state.enabled` (off after the migration).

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
  (`alk_meta_spend`; «everyone who came from an ad» uses the whole account).

## Checks

`node scripts/test-ad-attribution-database.mjs` (PGlite, synthetic data; the bot
call task chain plus stand-ins for the marketing tables).
`node scripts/test-meta-insights-database.mjs` (PGlite: switch, lease, interval,
spacing, back-off, window replacement, the tab's reading, dashboards spend,
access). `npx vitest run api/_lib/meta/insights src/lib/isolation/metaInsights.test.ts src/lib/metaInsights`
(normalising Meta rows, one run end to end with fakes, the read-only allowlist,
the tab's arithmetic).
Live, read only, credential-safe: `node scripts/meta-insights/check-live.mjs`
where the Meta server settings are (prints counts, field coverage and action
types; writes nothing). Release: `node scripts/meta-insights/release.mjs
--dry-run | --apply | --verify` under the release lock.
Preview: `/ad-leads-preview.html` (development only, no requests).
