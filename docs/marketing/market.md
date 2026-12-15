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
| `market_watch.observations_add` | record what was seen (and, with `competitors_manage`, add a project from there) | `content.plan`, `campaigns.manage`, External agency |
| `market_watch.opportunities_view` | opportunities | `market_watch.view` |
| `market_watch.opportunities_add` | add an opportunity by hand | `content.plan`, `campaigns.manage` |
| `market_watch.opportunities_decide` | approve, dismiss, reopen | `content.override`, `campaigns.manage` |
| `market_watch.settings` | the agent's settings per client | `content.override`, `campaigns.manage` |
| `market_watch.indicators_view` | district figures | `market_watch.view` |
| `market_watch.indicators_add` | enter and remove district figures | `content.plan`, `campaigns.manage` |

The External agency role gets view, record and opportunities view only: it neither adds nor dismisses opportunities.
Approving an opportunity also needs the permission of what it makes: a writer's request (`studio.make`), a draft
campaign (`campaigns.manage`) or a plan change (`plans.manage`, the key of «الخطط», `docs/marketing/plans.md`).
Removing an observation is open to whoever recorded it, otherwise `competitors_manage`. The sources page opens with
`competitors_view` or `indicators_view`; a competitor's open-opportunity count shows only with `opportunities_view`.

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

`app_private.mkt_market_scan` reads the files and writes opportunities with a ready proposal. Each card has a topic (a
pair of projects and a direction, a project's new price, an offer's text, a launch, a competitor's silence): while a card
on the same topic is open, or was decided within the client's recent days, no other is written, so the same price or
offer recorded twice, or by two people, makes one card. Prices are compared like with like: a price seen for one unit
type, or a project of other types, is not compared with our project when both types are known (our project's
`unit_types`, `unit_type` or `project_type`). It runs when an observation is recorded and when the opportunities are read (at most hourly per client, or
«افحص الآن»), so there is no scheduled job. Per client (`app_mkt_market_settings`): on/off, price gap (10%), price change
(5%), quiet days (30), recent days (30).

| Finding | Proposal |
| --- | --- |
| `competitor_cheaper` / `we_are_cheaper`: a competing project's latest price against ours, beyond the gap | content request on our value / draft campaign on our price |
| `price_change`: a project's asking price moved beyond the threshold | plan change |
| `competitor_launch`, `competitor_offer`: recently seen | draft campaign / content request |
| `competitor_quiet`: advertised within 120 days, no ad for the quiet days | draft campaign |
| `manual`: a person's own | what they choose |

It never changes a price, spends, publishes or promises anything. Approving makes a writer's request at its brief (the
person finishes and sends it), a campaign in planning with no budget, or a change added to a chosen plan's history as a
market suggestion (`app_mkt_plan_changes`, kind `market_suggestion`, shown on the plan by «الخطط») for whoever prepares
the plan; the plan itself is not changed.
A plan change is refused (`market_plans_missing`) where «الخطط» is not in the chain yet or does not take that kind. Every new card is also written to
the agent's log on «الرئيسية» (`app_mkt_agent_note`, area `market`, outcome `proposed`) once that log exists.

Both lists follow the workspace's project picker (`?project=`): «الفرص» shows that project's opportunities, «المنافسون»
the competitors competing with it (linked to one of their projects, else in the same city and district, as the agent
pairs them).

## Not reused

`src/pages/CompetitorWatch`, `src/pages/MarketingIntelligence` and their `/api/marketing` routes depend on a service
this product does not serve and on page scraping, which the lawful-data rule refuses; they stay as they are, hidden.
`src/components/market/QualityBadge` rates listings and does not apply to a competitor's file.

## On a project's Marketing tab

`app_mkt_project_competition_brief(project)` (migration `20261221300000`) gives Projects & Inventory → a project →
«التسويق» a short competition brief: competitors on the project (paired as the agent pairs them), the lowest of
their projects' latest prices seen in the last 180 days, our starting price, the gap (like with like, as the agent compares), their ads in 30 days on the
competing projects (null when none was ever recorded) and, with `indicators_view`, the district's price per metre.
Each item has `kind` (`count`, `money` in riyals, `percent`) and, for a seen price, `as_of`. It needs
`market_watch.competitors_view` and the project's marketing client; otherwise, or with no competitor, it
answers null. Its link opens «المنافسون» filtered to the project (`/m/market?project=`).

## How our projects are read

The agent, the brief and the competitor list read our projects as the records hold them (`mkt_market_our_projects`,
replaced in `20261221300000` after the TEST check found the first version read fields records do not have):
- price from `available_price_range.min`, else `price_range.min`, else an older flat `min_price`; a project whose
  available range is empty while its full range is known is sold out and is not compared;
- city and district from the `location.city` / `location.district` ids in `cities` / `districts`;
- unit kinds from the `unit_types` keys only (not `project_type`).

Places meet by one spelling: a district or city typed for a competitor project or a district figure is kept as the
app's own name for it (`_geo_norm_ar`: «الاندلس» → «الأندلس», «حي النرجس» → «النرجس»), and our projects take the
same names. Unit kinds meet by whole words in groups, as the app's own matching does (`unitScore.ts`): «شقه» is an
apartment, «فيلا دورين» is a villa and not a floor, «بنتهاوس» is not a townhouse; when either side names no kind we
know, they are not kept apart.

Both lists follow the workspace bar's project: Competitors' figures count the competitors on that project; a project
with nothing says so by name.

The place-name lookup is indexed on `public.districts` and `public.cities` (`*_mkt_market_place_key`, on the
self-contained `app_private.mkt_market_place_key`); dropping that function later needs those indexes dropped first.
