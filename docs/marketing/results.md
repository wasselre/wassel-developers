# Marketing «النتائج» (Results)

The Marketing workspace's Results section: from spend to sales value and return on ad spend, first and last source,
each client's journey, and reports for the company or a marketing client. Migration
`20261220900000_marketing_results.sql`; checks `scripts/test-marketing-results-database.mjs`.

Every reader filters by marketing client (`app_private.mkt_visible_clients()`, docs/marketing/clients.md): the frame's
client picker (`?client=`) narrows to one client, and no choice means every client the person sees. The frame's project
filter (`?project=`) narrows to one project.

## Views and permissions

| Address | What it shows | Permission (Marketing unless said) |
| --- | --- | --- |
| `/m/results` «النتائج والعائد» | Key figures, what changed against the same length before, the funnel, each month, and a table by campaign, source, project or month; the signed reservations behind each campaign (and correcting one) for `campaigns.cost_report` | `performance.funnel_view` |
| `/m/results/sources` «المصادر» | First and last source side by side, who moved between them, and what each source led to | `performance.sources_view` |
| `/m/results/journeys` «رحلة العميل» | The most common paths (first source → furthest step) and a paged list; `/m/results/journeys/:clientId` one client's steps | `performance.journey_view` |
| `/m/results/reports` «التقارير» | Reports and their issues; `/reports/:id` a report, `/reports/issues/:id` an issue with print, note, approval and withdraw | `performance.reports_view`; preparing and issuing `performance.reports_manage` |
| Projects & Inventory → a project → «التسويق» | Who markets it, demand each month and by source, its campaigns, and the last 90 days' results; links into Marketing only for the parts the role opens | Projects & Inventory `projects.marketing_view`, then each Marketing key |
| Sales settings → Selling → «مصدر العميل» | Whether «كيف عرفت عنا؟» is required, and whether the campaign is asked | Sales `clients.source_rule` |

Each key is seeded by the migration to the roles that already held `performance.view` (and the Projects & Inventory and
Sales roles that configure), so the release changes no one's access.

## The numbers

- **Counting.** «ما حدث في الفترة» counts each step on its own day. «عملاء الفترة حتى اليوم» follows the clients who
  arrived in the period to today, so a sale counts for its campaign even months later.
- **Credit.** «آخر حملة قبل الخطوة» credits each step to the client's last touch as of that step
  (`app_private.attribution_asof`); «أول حملة» to the touch they first came from.
- **Steps.** New interested clients, visits, signed reservations (cancelled ones shown apart), sales and their value
  from the sale's price. A sale with no price leaves the value «غير معروف», never zero.
- **Spend.** Meta's imported daily spend, plus spend recorded on a campaign's other executions
  (`app_private.mkt_results_other_spend`, the extension point for offline spend). Outside Meta's imported days, or for a
  campaign with no recorded spend, spend is partial or unknown and the page says so; the return is then «على الأقل» or
  missing, with the reason.
- **Sources.** A recorded touch (ad, campaign, channel), else the client's answer to «كيف عرفت عنا؟», else
  «غير مسجّل». Nothing is guessed from how the client was added.

## Journeys and names

A client's name shows only to someone who can see that client in Sales; anyone else sees «عميل» and a short code. A
report never carries a Sales client's name.

## Reports

A report keeps its choices (audience, scope, period, counting, credit, sections, introduction). Each issue freezes its
numbers the day it is made, so a sent report never changes. A client's approval path for reports (Clients → the client →
approvals, subject `report`) makes an issue wait until the path is done; while it waits, its note can change and it can
be withdrawn. Print uses the browser's print (paper or PDF). A report of every client belongs to the company itself.

## The source rule in Sales

With «الإجابة مطلوبة» on, the three ways to add a client (new client, from a chat, a walk-in visit) refuse to save a new
client until the answer is chosen, and the answer cannot be taken off. With «اسأل عن الحملة» on, an exhibition,
billboard or ad answer also asks which campaign (only the marketing clients the person sees); the campaign is recorded
as the client's first touch right after it is created (`app_sales_source_campaign_set`, refused later). A client an ad
made needs no answer.

## Decisions (coordinator, owner may reverse)

- The source rule is enforced in the three forms; the database does not refuse a client without an answer, so imports
  and ad capture are never blocked.
- Offline spend enters through `mkt_results_other_spend`; no spend is ever estimated.
- Sales' campaign picker lists only the marketing clients the person sees.
- Journey names are masked for people outside Sales; reports carry no client names.
- `/m/results` moved from `performance.view` to `performance.funnel_view`, which the page and its database reader both require (release review F1, 15 Dec: an `or` on the page alone showed a role a page its reader refused). A role with only `performance.view` keeps «نتائج المنشورات» and the older Marketing pages; giving it the funnel's money figures is the owner's call, by granting `performance.funnel_view` in Roles. Reports likewise open with `performance.reports_view` alone.
