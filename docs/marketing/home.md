# Marketing → «الرئيسية» Home: approvals, market opportunities and the agent's log

Home (`/m`, `overview.view`) keeps its figures, «ما ينتظرك», the week's posts, the projects' journeys and readiness. Two
cards join them, each filtered by the marketing client chosen at the top of Marketing and by the project filter.

Migration: `supabase/migrations/20261220400000_marketing_plans_home.sql`. Code: `src/pages/Marketing/home/`.

## «الاعتمادات» Approvals (`approvals.view`)

One list for everything waiting for approval:

- **Requests** (`app_mkt_approval_requests`): plans, publishing, spend and reports sent for approval, read through
  `app_mkt_approvals_inbox(client)`. Each says what it approves (`scope`), what it does not (`excludes`), why, its amount
  and its project, and where it stands on the client's approval path. A new request for the same thing replaces a
  waiting one.
- **Posts and designs** at an approval step of their workflow, from the studio's own data. They open on their page,
  where the step is decided as before.

What waits on this person comes first with «راجع وقرّر»; what waits on someone else follows, marked so. «قُرّر مؤخرًا»
shows the last decisions with their notes.

Deciding (`app_mkt_approval_request_decide`): approve, ask for changes or turn down; the last two need a reason. With an
approval path, the step's owner decides (`app_mkt_approval_decide`) and the request is approved when the last step is;
without one, the subject's key decides (`plans.approve` for plans, `content.override` for content and reports,
`publishing.publish` for publishing, `campaigns.activate` for spend). Whoever sent it, or a holder of its sending key,
can withdraw it.

## «سجل الوكيل» The agent's log (`agent_log.view`)

Every action of the marketing agent with its reason and outcome: done, proposed (and the decision on it, when it sent a
request), held for a person, or failed. The title counts what it did since yesterday. Only the agent writes the log
(`app_mkt_agent_note`, service role); people read it through
`app_mkt_agent_log_list(client, area, before, limit, project)`, newest first, with «أقدم» for the rest. The chosen
client and project narrow it, and its count since yesterday follows the same filter (migration `20261222400000`).
With a project chosen, both Home cards keep only that project's entries, as Market's page does with `?project=`;
client-wide entries (no project) show under «جميع المشاريع» (owner may reverse).

## «فرص السوق» Market opportunities (Market's `market_watch.opportunities_view`)

The newest four open opportunities, counted by the reader's `counts.open` (with a project chosen, among its newest 300), from Market (`docs/marketing/market.md`), read with Market's own reader
`app_mkt_market_opportunities(client, 'open')`: what it is, the action it proposes (content request, draft campaign,
plan change), why, the competitor and project, and when. The chosen client narrows the read; the chosen project keeps
that project's opportunities only, as Market's page does with `?project=`, and the links carry it; each row opens its opportunity on that page (`#<id>`), and «عرض الكل» is always there. Deciding one happens
on Market's page; the card only links there. It is hidden without the Market permission or the Market module, and adds no permission of its own.

## Permissions

`approvals.view` and `agent_log.view` are seeded to every Marketing role that opens Home (`overview.view`), so no one's
access changes; the owner sets them per role in Roles. Both belong to the `marketing` module.

## For other areas: sending work to the list and hearing back

- `app_mkt_approval_request_open(p jsonb) → jsonb` (signed-in person, or the service role for the agent). Keys of `p`:
  `subject` (`plan|content|publishing|spend|report`), `subject_id` uuid, `title` (required), `summary`, `scope` and
  `excludes` (arrays of up to 10 lines), `reason`, `amount`, `project_id`, `link` (an `/m/…` path), `by_agent` boolean.
  The client comes from the work itself. One waiting request per piece of work: a new one replaces it.
- `app_mkt_agent_note(p jsonb) → jsonb` (service role only). Keys: `area`
  (`plans|presence|studio|market|campaigns|engagement|results`), `outcome` (`done|proposed|held|failed`), `summary_ar`,
  `summary_en`, `reason_ar`, `reason_en`, `subject`, `subject_id`, `project_id`, `request_id`, `link`, `client_id`.
- How a request ended: define `app_private.mkt_on_request_decided(p_request uuid, p_subject text, p_subject_id uuid,
  p_status text)` in the area's own migration. It is called in the same transaction when a request is approved, sent
  back for changes, turned down or withdrawn (`p_status`), for every subject; check `p_subject` and ignore the rest.
