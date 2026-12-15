# Marketing «السوق» (Market)

The Market section of the Marketing workspace (owner, 15 Dec 2026, `research/marketing-product/APPROVED-STRUCTURE.md`):
the competitors a client watches, a file for each competitor over time, district figures from government data, and the
opportunities the agent finds there and turns into ready work for a person to approve.

Database: `supabase/migrations/20261220300000_marketing_market.sql`. Browser: `src/lib/marketWatch/`,
`src/pages/Marketing/market/`. Preview on sample data: `market-preview.html` (`src/dev/marketPreview.tsx`).
Checks: `scripts/test-marketing-market-database.mjs` (PGlite), `scripts/marketing-market-database.test.mjs`.

## Pages

| Address | Page key | Permission | What it holds |
| --- | --- | --- | --- |
| `/m/market` | `marketing_market_competitors` | `market_watch.competitors_view` | «المنافسون»: the list, its figures (advertising now, unwatched for 30 days, with open opportunities, archived), add a competitor |
| `/m/market/competitors/:id` | `marketing_market_competitors` | same | The competitor's file: its projects (latest price, the district's price per metre, our projects it competes with, price over time), everything seen (newest first), its open opportunities |
| `/m/market/opportunities` | `marketing_market_opportunities` | `market_watch.opportunities_view` | «الفرص»: open, approved and dismissed opportunities; approve, dismiss (undoable), reopen; the agent's settings for one client |
| `/m/market/indicators` | `marketing_market_indicators` | `market_watch.indicators_view` | «مؤشرات الأحياء»: the latest figure of each measure per city and district, every row of a place, add one figure or paste a file's rows |
| `/m/market/sources` | `marketing_market_sources` | `market_watch.competitors_view` | The approved sources, in use and not used, with why |

The section itself (`marketing_market`) keeps `market_watch.view`. The old `/m/competitors` link (competitor watch on
`/api/marketing`) stays in the bar and stays hidden while that service is not served (rule 10).

## Permissions (Marketing workspace)

| Key | Opens | Seeded to roles holding (owner may reverse) |
| --- | --- | --- |
| `market_watch.competitors_view` | competitors and their files | `market_watch.view` |
| `market_watch.competitors_manage` | add, change and archive competitors and their projects | `content.plan`, `campaigns.manage` |
| `market_watch.observations_add` | record what was seen | `content.plan`, `campaigns.manage`, External agency |
| `market_watch.opportunities_view` | opportunities | `market_watch.view` |
| `market_watch.opportunities_add` | add an opportunity by hand | `content.plan`, `campaigns.manage` |
| `market_watch.opportunities_decide` | approve, dismiss, reopen | `content.override`, `campaigns.manage` |
| `market_watch.settings` | the agent's settings per client | `content.override`, `campaigns.manage` |
| `market_watch.indicators_view` | district figures | `market_watch.view` |
| `market_watch.indicators_add` | enter and remove district figures | `content.plan`, `campaigns.manage` |

The External agency role gets view, record and opportunities view only. Approving an opportunity also needs the
permission of what it makes: a writer's request (`studio.make`), a draft campaign (`campaigns.manage`) or a plan change
(`content.plan`). Removing an observation is open to whoever recorded it, otherwise `competitors_manage`.

## Clients

Competitors, observations (through their competitor), settings and opportunities belong to a marketing client
(`docs/marketing/clients.md`): write guard `aa_mkt_owner`, the restrictive policy `app_mkt_client_boundary` and
`ab_mkt_links`. The tables are not readable directly: every reader is a SECURITY DEFINER `app_mkt_market_*` function
that filters by `app_private.mkt_visible_clients()` and by the client chosen in the bar (`?client=`). Our projects a
competitor is compared with must be that client's. District figures are company-wide reference data (public figures,
nobody's client).

## Lawful data only

Research: `research/marketing-product/market-data-sources-2026-12-15.md`. A person records what they saw in a public
place, with its source and, for a web page, its link. Nothing is scraped, no outside service is called, no egress or
capability is added, and no person's details are stored (a competitor is a company; an observation has no name or phone).

In use: the competitor's website and public accounts; Meta Ad Library, Google Ads Transparency Center and LinkedIn Ad
Library (viewed by a person: their terms forbid automated collection); listing portals; a visit or exhibition; REGA's ad
licence inquiry; Wafi licensed off-plan projects; REGA's Real Estate Indicators platform; REGA and Ministry of Justice
open data and GASTAT's price index (`open_data`: a file's rows pasted as they are, credited to the source); the Ministry
of Justice Real Estate Exchange (looked up by a person).

Not used, with the reason on the sources page: Meta's Ad Library API (no Saudi commercial ads), TikTok's and Snapchat's
ad libraries (EU ads only), Paseetah (its terms limit data to personal internal use).

## The agent

`app_private.mkt_market_scan` reads the files and writes opportunities with a ready proposal, once each (a dedupe key per
finding). It runs when an observation is recorded and when the opportunities are read (at most hourly per client, or
«افحص الآن»), so there is no scheduled job. Per client (`app_mkt_market_settings`): on/off, price gap (10%), price change
(5%), quiet days (30), recent days (30).

| Finding | Proposal |
| --- | --- |
| `competitor_cheaper` / `we_are_cheaper`: a competing project's latest price against ours, beyond the gap | content request on our value / on our price |
| `price_change`: a project's asking price moved beyond the threshold | plan change |
| `competitor_launch`, `competitor_offer`: recently seen | draft campaign / content request |
| `competitor_quiet`: advertised within 120 days, no ad for the quiet days | draft campaign |
| `manual`: a person's own | what they choose |

It never changes a price, spends, publishes or promises anything. Approving makes a writer's request at its brief (the
person finishes and sends it), a campaign in planning with no budget, or a change recorded against a plan.

## Not reused

`src/pages/CompetitorWatch`, `src/pages/MarketingIntelligence` and their `/api/marketing` routes depend on a service
this product does not serve and on page scraping, which the lawful-data rule refuses; they stay as they are, hidden.
`src/components/market/QualityBadge` rates listings and does not apply to a competitor's file.
