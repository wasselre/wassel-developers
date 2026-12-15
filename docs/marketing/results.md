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
| Projects & Inventory → a project → «التسويق» | Who markets it, demand each month and by source, its campaigns, and the last 90 days' results; links into Marketing only for the parts the role opens | Projects & Inventory `projects.marketing_view` or Marketing `performance.project_tab_view`, then each Marketing key |
| Sales settings → Selling → «مصدر العميل» | Whether «كيف عرفت عنا؟» is required, and whether the campaign is asked | Sales `clients.source_rule` |

The migration seeds each key to the roles that already saw what it shows, so the release changes no one's access:
`performance.funnel_view` and `performance.journey_view` to the roles holding `campaigns.cost_report` (they already saw
cost per reservation); `performance.sources_view` and `performance.reports_view` to the roles holding `performance.view`;
the project tab's key to the Projects & Inventory roles holding `projects.edit`; `clients.source_rule` to the Sales roles
holding `board.settings.manage`.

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
be withdrawn. A request for changes returns it (`20261226700000`): the issue is withdrawn and marked `returned`, the
lists say «أُعيد للتعديل», and whoever prepared it gets Plans/Home's «أُعيد إليك للتعديل» notice with the note
(`app_private.mkt_notify_returned`, sent only once that helper exists), to change the report and issue it again. A
person's own withdrawal is not a return. When the preparer is gone (deleted, inactive, or no longer allowed to prepare
reports or to see the client) or asked for the changes themselves, up to 25 active people who may prepare that client's
reports (`performance.reports_manage` and the client; its own staff first) are told instead, never the asker; with
nobody else, the system owners. A notice that cannot be written never undoes the client's decision
(`20261227100000`, coordinator decision 2026-12-15). Print uses the browser's print (paper or PDF). A report of every client belongs to the company itself.

## The source rule in Sales

The rule is off until a company switches it on (migration `20261220900100`: required defaults to false, and a company
that never changed it is put back to off).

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
- Review round, 15 Dec (business-workflow and UI reviewers; migration `20261220900100_marketing_results_review.sql`):
  - Approving results reports is a subject on the client's approval path («تقارير النتائج»). A change request needs its
    note, which the report then shows; the last approval issues the report by itself (`mkt_report_issue_on_approval`),
    and «إصدار» stays visible with the reason while it waits.
  - The source rule is off by default (above). A named offline campaign (an exhibition, a billboard) is recorded as an
    `other` touch, kept apart by the answer (`answer:exhibition`, `answer:billboard`); an ad campaign as `paid_ad`.
  - The journey's reservation counts on its signing day.
  - The project's «التسويق» tab is the project's one marketing page: it shows the facts marketing quotes and whether they
    are approved as they stand, the plan's summary and the comparison with competitors (when Plans and Market watch
    publish `app_mkt_project_plan_brief(uuid)` and `app_mkt_project_competition_brief(uuid)`, each read only with its
    own key), demand, campaigns and results. Each part links to the Marketing workspace with «فتح في التسويق».
  - Spend that is partial with nothing known reads «غير معروف», never «at least 0». Where spend is incomplete the cost
    and return cells show «—», explained once above the table.
  - A printed issue prints the issue alone, with every column and row.
  - The period and the filters share one row; the page-level refresh is gone (the frame has one).
  - A report can be limited to one project. The issue pop-up names the period without «to today».
  - Each new-client form reads the campaign list afresh; a named campaign the database refuses for a moment is tried
    again for about a minute.
  - The journeys list keeps its page in the address, so Back returns to it.
- The project's «التسويق» tab is for marketing people too (coordinator, 15 Dec; owner may reverse). Roles belong to one
  workspace, so Marketing has its own key, `performance.project_tab_view`, seeded to the Marketing roles holding
  `performance.funnel_view` (migration `20261221700000`). The reader `app_mkt_project_marketing` and the project page
  accept it or Projects & Inventory's `projects.marketing_view`. The page itself still opens only for someone who can
  open Projects & Inventory.
- Polish (daily batch): the period and the filters share one row on a computer; the English choices are shorter
  («Last campaign before the step», «Client’s first campaign»).
