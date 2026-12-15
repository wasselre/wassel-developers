# Each campaign's cost per signed reservation

Owner approval, 2026-11-02: build plan wave 5, whose gate is "cost per signed reservation shows for each campaign". Nuzul audit tests M01 and R01. Migration `20261103400300_campaign_attribution.sql`.

## Where it shows

Marketing → Paid ads → «تكلفة الحجز», for roles holding `campaigns.cost_report` («عرض تكلفة الحجز الموقّع لكل حملة»), seeded to the Marketing roles that already see performance (`performance.view`: Manager, Content Writer and Designer by default). The period follows the page's period picker (7, 30 or 90 days).

For each app campaign: Meta spend over the period, people who arrived from its ads, visits, signed reservations (and how many were later cancelled), sales, and the cost per signed reservation. Meta campaigns with spend that no app campaign holds get their own line. A line opens the signed reservations behind it, read by the same rules over the same period, shown by reservation number, project and unit only (no client details).

Since migration `20261220900000_marketing_results.sql` the report takes an optional marketing client (`p_client`): the cost section on Marketing → Results passes the frame's chosen client, and with none it counts every client the person sees. The wider Results section (sales value, return on spend, sources, journeys, reports) is described in [marketing/results.md](marketing/results.md).

## The definitions

- **Signed reservation**: the client signed on the link (`app_reservation_signatures`, party client), or the agent attached the paper-signed form. It counts on the day it was signed. A confirmed or sold reservation was signed (confirmation requires it); if its signing time was never kept it is counted apart, "signed with no time recorded", never placed in a period by guess.
- **Sale**: the reservation is sold (`reservation_status = 'sold'`), on the day of `sold_at`.
- **Last touch** (default): the most recent campaign that touched the client at or before the visit or reservation was made, as recorded by then.
- **First touch**: the client's first recorded touch, as known when the visit or reservation was made.
- **Arrivals**: the campaign's ad arrivals in `app_ad_leads` (test numbers and errors left out), on the day they arrived.
- **Visits**: visit records credited to the campaign, on the day they were recorded.

## Spend is known, partial or unknown, never invented

Spend comes from `app_meta_insights_daily` (campaign level), over the Meta campaigns of the app campaign (`app_private.meta_campaigns_of`).

| Spend | When | Cost per signed reservation |
| --- | --- | --- |
| Known | Meta's numbers were imported for the whole period, and every Meta campaign of the app campaign is in the connected ad account. A day with no row is a day with no delivery. | spend ÷ signed reservations, or empty with "no signed reservations" |
| Partial | The period reaches beyond what was imported. The known part shows as "at least". | Empty: "spend only partly known" |
| Unknown | Meta's numbers were never imported, the campaign has no Meta campaign, or a linked Meta campaign is not in the account. Shown as a dash with the reason. | Empty: "spend unknown" |

## Campaign identity stays with each visit and reservation (M01)

`app_attribution_stamps` keeps, for every visit and reservation record (keyed by its id), the client's first and last touch as known when the record was made. Each touch is a full identity: the app campaign and its name, the execution, the ad row, the content and its version round, the Meta ad, ad set and campaign, and the project. Sales are reservations that reached the sale, so they carry the reservation's stamp.

- "As known then" means only touches recorded by the record's creation, with a correction to the source history counting only if it too was recorded by then. A stamp taken late is therefore the stamp that would have been taken at once.
- A stamp is made once and cannot be changed or deleted. Renaming a campaign, relinking an ad to another campaign or correcting the source history later never rewrites it.
- Stamps are taken by `app_private.attribution_sweep`, which every report call runs first. No trigger is added to sales records; the reservation lane may later stamp at creation by calling `app_private.attribution_stamp(record_id)`, which gives the same result.
- A person holding `attribution.override` («تصحيح الحملة التي تُنسب إليها زيارة أو حجز», seeded to roles holding `campaigns.manage`) can correct which campaign one record is credited to, with a reason (`app_attribution_correct`). The correction is added on top: the report uses it and shows the original beside it, with who corrected it and when. Corrections cannot be changed either.

## What waits on others

- Website leads are credited since 2026-11-03 (`20261103610000_website_lead_attribution.sql`, `docs/website.md`). Each request handed to Sales records one `client_attributions` touch: `paid_ad` with the app's campaign, execution and ad only when the request carries a Meta ad id the app holds, or a Meta campaign id exactly one app campaign holds; first if the client has none, otherwise last. A paid click the app cannot trace is `other`, never `paid_ad`. Organic, referral and direct are recorded only as a new client's first touch, so a later visit never takes the credit from the ad that brought the client. The app's own Meta ads carry no ids in their links yet: until ad creation adds Meta's URL parameters (`ad_id={{ad.id}}&campaign_id={{campaign.id}}`), a visit from one of them lands as `other`.
- Spend needs Meta's numbers imported for the company (a reviewed capability change, `docs/ad-attribution.md`). Until then every line reads "spend unknown".

## Checks

`node scripts/test-broker-campaigns-database.mjs`: stamps with the full identity as known then, a touch recorded later left out, later changes never rewriting a stamp, corrections on top with who and why, spend unknown before any import and never zero, known spend and its cost, partial spend for a period beyond the import, a campaign with no Meta campaign or one outside the account, a Meta campaign no app campaign holds, first touch against last touch, the rows behind a line matching its count, and a signing time never kept counted apart. `npx vitest run src/lib/campaignResults`: the page never turns an unknown spend into a number.
