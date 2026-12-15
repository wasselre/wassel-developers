# Marketing → «الخطط» Plans

Every marketing plan of a company, or of the marketing client chosen at the top of Marketing, on one timeline. It
replaces the old batch planner in Requests: a month's regular posts are now made from that month's plan.

Migration: `supabase/migrations/20261220400000_marketing_plans_home.sql`. Code: `src/lib/marketingPlans/`,
`src/pages/Marketing/plans/`. Database checks: `node scripts/test-marketing-plans-database.mjs` (PGlite, every
migration, synthetic data).

## Four kinds, one model

| Kind | What it holds | Notes |
| --- | --- | --- |
| Annual («سنوية») | The year's budget, its quarters, each project's share | Other plans take their budget from it (`parent_id`); its page shows how much each one took and what is left |
| Project launch («إطلاق مشروع») | One project; stages (teaser, opening, steady sales, last units); work by stage | The stage running now leads the page |
| Seasonal («موسمية») | An idea, the projects in it and each project's share | Ramadan, the national day, a summer offer |
| Monthly («شهرية») | One calendar month: pace per platform, steady themes | Gathers the month's work from every plan of the client, without counting it twice |

All four live in `app_mkt_plans` with `kind`; stages in `app_mkt_plan_stages`, shares in `app_mkt_plan_shares`, lines of
work in `app_mkt_plan_items`, every change in `app_mkt_plan_changes` (with a snapshot when the plan was approved or sent,
so a version can be compared with today).

A plan belongs to one marketing client, so with more than one client New plan offers only the chosen client's projects:
`app_mkt_plan_client_projects(client, projects)` (`plans.view` and sight of that client) keeps those of the given
projects that belong to the client, and only among projects of clients the caller can see. Until it answers, nothing is narrowed or dropped; if it fails, the list shows every project with a note and a retry. Changing the client drops projects that are not its own; `app_mkt_plan_save` still
refuses a project of another client. The rendered check is `scripts/product/rendered/marketing-plans.mjs`.

## Each piece of work belongs to one plan, and its money counts once

- A post (`mos_content.mkt_plan_id`), a campaign (`mos_campaigns.mkt_plan_id`) or a line of work belongs to exactly one plan.
  Linking one that is in another plan is refused (`plan_already`); the page offers «انقله إلى هذه الخطة», which moves it.
- A campaign's dates and budget come from the campaign itself. A line linked to a campaign carries no budget of its own.
- A plan's committed money is its own lines plus its own campaigns. An annual plan's figure is what the plans under it
  took. The Plans page's period total skips a plan whose annual parent is shown too (`plannedBudget`).
- The monthly plan lists what other plans put in its month, with each campaign's share of the month by its days
  (`month_share`), but that money stays on the campaign's own plan.
- A date or budget is stored once, on the plan, stage, line or campaign, and every view reads it from there.

## The agent

- **Warnings** (computed on every read, never stored): two launches at once, a launch inside a season, a plan over its
  annual parent (its own work plus what the plans under it take), lines over the plan's budget (not for an annual plan),
  shares over the budget, a line, a campaign or posts outside the plan's dates, a plan outside its parent's year.
  Campaigns with no budget yet are counted apart («بلا ميزانية بعد») and never as zero. A date clash comes with a suggested date; applying it moves the plan with an undo bar.
- **Drafts** (`plans.suggest`): «اطلب مسودة من الوكيل» in New plan makes a draft with stages, themes and a pace from a
  fixed template (four launch stages, an even split of the budget, three posts a week), marked «مسودة الوكيل», with each
  reason saying it is a template, and records what it did and why in the agent's log. The agent never
  approves or sends a plan.

## Approval and versions

- «أرسل للاعتماد» (`plans.manage`) puts the plan in Home's approvals list. A client with an approval path
  (`docs/marketing/clients.md`) follows that path step by step; without one, `plans.approve` decides.
- Every request starts its path again at step one; answers from a withdrawn or earlier round never carry over. A plan is
  sent only from its page (`app_mkt_plan_send`); opening a 'plan' request directly is refused (`plan_use_send`).
- Approving keeps that version as the approved one. Changing a sent or approved plan's dates, budget, stages, shares or a
  line's money, dates or campaign withdraws the waiting request and opens the next version as a draft; attaching posts or
  moving a line's status does not; the approved version stays in «النسخ والتغييرات», with «قارن بالخطة الآن».
- Asking for changes or turning a plan down needs a reason; the plan page shows it at the top.

## The month's posts (the batch planner's new home)

A monthly plan's «اصنع منشورات الشهر» opens the batch planner for that month (`content.plan` and `plans.manage`). The new
batch is linked to the plan (`app_content_batches.mkt_plan_id`), and its posts join the plan. The plan page lists its
batches with the batch list's undo (which archives only unstarted posts). Requests no longer has a Batches view or
«تخطيط دفعة».

Posts in the month that are in no plan show with a dashed edge, and «ضمّها إلى هذه الخطة» gathers them with an undo bar
(`app_mkt_plan_attach` with `detach` undoes it).

## Permissions

| Key | Opens | Seeded to (no one's access changes) |
| --- | --- | --- |
| `plans.view` | The section and every plan (from `20261217600000`) | Roles that plan content |
| `plans.manage` | Make, edit, move, archive, send; stages and lines | Roles with `content.plan` or `campaigns.manage` |
| `plans.budget` | Budgets and shares | Roles with `campaigns.manage` or `content.override`, not the External agency role |
| `plans.suggest` | Ask the agent for a draft | Roles with `content.plan` or `campaigns.manage` |
| `plans.approve` | Approve plans of clients without an approval path | Roles with `content.override`, not the External agency role |

Every function checks its key and the marketing client (`mkt_require_client`); the page only hides what the person
cannot use. Decisions (owner may reverse): the seeding above, and Requests losing its Batches view.

## The plan on a project's page

`app_mkt_project_plan_brief(project)` gives the project page's Marketing tab (Projects & Inventory) the project's plan
in brief: the one running today (a launch first, then a season, a month, the year), else the next one, else the last.
It returns its name, its approval state, up to six figures (period, budget, committed, spent, goal, reservations aimed
at; an unknown figure is left out) and a link to `/m/plans/<id>`. It returns nothing, and never raises, for someone
without Marketing `plans.view` or a project whose plans belong to clients they do not see.
