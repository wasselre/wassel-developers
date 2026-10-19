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
- Spend and cost per lead from Meta are not imported yet (a separate,
  read-only capability to review).

## Checks

`node scripts/test-ad-attribution-database.mjs` (PGlite, synthetic data; the bot
call task chain plus stand-ins for the marketing tables).
Preview: `/ad-leads-preview.html` (development only, no requests).
