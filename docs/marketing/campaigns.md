# Marketing «الحملات» (Campaigns)

The Campaigns section of the Marketing workspace: every campaign the company runs, paid or offline, with its
budget, its results to the sale, the agent's work and the rules that watch it. Built on the section bar
(mkt-frame) and the marketing client layer (`docs/marketing/clients.md`).

Migration `20261220100000_marketing_campaigns.sql`. Database test `scripts/test-marketing-campaigns-database.mjs`.

## Screens

| Address | What it is | Page permission |
| --- | --- | --- |
| `/m/campaigns` | The list: figures for the period, «يحتاج قرارك», every campaign with spend, interested, visits, bookings, sales, value and return. The «المنصات» view is the per-platform screen (Meta, Google, TikTok, Snapchat, LinkedIn, X) as before. | `campaigns.view` |
| `/m/campaigns/new` | A new campaign: prepared by the agent, paid, or offline. | `campaigns.view` (each type needs its own key below) |
| `/m/campaigns/:id` | One campaign: performance, ads, links and codes, costs, the agent's work, the proposal, content. | `content.view` or `campaigns.view` |
| `/m/rules` | Rules, now also over our campaigns on every platform, with the alert / suggest / act modes. | `rules.view` |
| `/m/spend` | Ad spend, and above it the budget by campaign, project, platform and plan, with the requests waiting for a decision. | `ads.spend_view` |

Every reader takes the marketing client chosen in the picker (`?client=`) and returns only campaigns of clients the
person sees (`app_private.mkt_visible_clients()`).

## Permissions (Marketing workspace)

| Key | Opens | Seeded from |
| --- | --- | --- |
| `campaigns.offline` | Offline campaigns, their links and codes | `campaigns.manage` |
| `campaigns.agent_request` | Asking the agent for a proposal, editing it | `campaigns.manage` |
| `campaigns.agent_approve` | Approving a proposal, turning the agent on or off, its limits | `campaigns.activate` and `campaigns.budget` |
| `campaigns.actions_decide` | Accepting or refusing a change the agent or a rule suggested | `campaigns.push` |
| `campaigns.budget_plan` | Recording costs, approving or refusing a budget request | `campaigns.budget` and `campaigns.activate` |
| `campaigns.spend_export` | Downloading the budget table | `ads.spend_view` |
| `rules.act` | A rule whose mode is suggest or act | `rules.manage` |

## Money

- **Spend** is per platform: the imported Meta numbers (`app_meta_insights_daily`), the other platforms' imported
  daily numbers (`app_ad_insights_daily` through `app_ad_platform_objects`), and costs a person recorded (`app_mkt_campaign_costs`, offline and production). A platform
  that has not reported the whole period makes the total **unknown**, never zero; the screens show the known part
  with «على الأقل».
- **Approved budget** (`mos_campaigns.budget_approved`) only moves through an approved budget request
  (`app_mkt_campaign_budget_request` / `_decide`) or an approved proposal. Approving needs `campaigns.budget_plan`
  and, when the Plans and Home section's approval list exists, the client's spend approval for that campaign
  (absent, nothing waits). See "The client's spend approval" below.
- Return (`roas`) is sales value over spend. It is not profit. A sale without a price makes the value partial.

## Results to the sale

`app_private.mkt_campaign_funnel(campaigns, from, to)` counts, for each campaign: interested people (attributed
clients, `client_attributions`), visits and bookings (last touch, `app_private.attribution_effective(record, 'last')`, the
stamped attribution the Results section reads), sales and their value. Visits and bookings follow the same attribution the Results
section uses, so both agree.

## Offline: links and codes

A link (`app_mkt_campaign_links`) has an 8-character code. Its public address is `/c/<code>` (rewritten in
`middleware.ts` to `/api/campaign-link?code=<code>` on the app's address, under the same capability checks as any
`/api` path, and never passing the query on; capability `src/lib/isolation/campaignLinks.ts`). Any other address in
`/c/` (a mistyped or made-up code) goes there with no code and is answered 404, never with the app's page:

- **website**: a redirect to the https page with `utm_source=<placement>`, `utm_medium=offline`, `utm_id=wsl-<code>`;
  the website's lead attribution reads `wsl-` and credits the campaign (channel `offline`).
- **whatsapp**: a redirect to `wa.me/<company line>` with the opening text and `(WSL-<code>)`. When the message
  arrives, trigger `zz_mkt_campaign_code` on `chat_messages` records the arrival and credits the client once their
  phone matches.
- **url**: a redirect to any https address.

Each scan is counted per day (`app_mkt_campaign_link_days`); a HEAD request is never counted. The redirect reads
only the link row through `app_mkt_campaign_link_hit` (service role) and makes no outbound request.

## The agent's campaign

1. A person with `campaigns.agent_request` gives a project, a goal, a budget and dates.
2. `app_mkt_campaign_propose` builds the proposal with the deterministic engine `wassel-campaign-1`, from the
   company's own data only: the project's quotable facts and units left (`mw_facts_live`), the company's past
   campaign results (cost per visit, visit to sale, per platform), the connected platforms, the website, and the
   sales team's weekly visits. It writes no model call and spends nothing. Without past results it shows no expected
   numbers, and says so.
3. The proposal holds budget tiers, the split per platform with a 5% reserve, audiences, messages per angle, the
   landing, the agent's limits and the sales-capacity question. A person may edit it (a new version).
   Its messages, its first audience and what the client is asked to approve say the facts in words
   (`20261222900000`): places by the names of their city and district (`public.cities`, `public.districts`), ranges
   with their unit («من 317 إلى 480 م²»), amounts with separators, days by name and platforms by name. A project keeps
   its location as ids and its prices as `{min, max}`; neither is ever shown as stored. Screens word facts through
   `factValue` with `useFactNames()` (the project field's own option labels, and place names), over the wording shared
   with the project's Marketing tab in `src/lib/projects/factWords.ts`; a value nothing names reads «قيمة غير مدرجة». The figures (split,
   reserve, tiers, limits) live in `app_private.mkt_campaign_proposal_figures`; `mkt_campaign_proposal_build` is only
   the wording over them. A change to the figures goes in the first, never by copying the original builder back.
   Proposals made before `20261222900000` keep their stored text; the proposal tab words their raw facts when it shows
   them (`proposalLines.ts`: a range by the proposal's own inventory, a place by name), so no data is rewritten.
4. Approving it (`campaigns.agent_approve`) sets the approved budget and adds one «launch» step per platform, waiting
   for a person (`launch_by_person`). Nothing is created or turned on at a platform by approval.
5. With the agent on, its changes stay within the approved budget (`agent_limits.max_total` is always clamped to it).

## Changes (`app_mkt_campaign_actions`)

A change comes from the agent, a rule or a person: pause, resume, shift budget, raise budget, stop campaign, launch,
note. Its mode is act, suggest or log, and its status proposed → approved → done, or waiting with a reason:

| Waiting for | Means |
| --- | --- |
| `platform_changes_off` | Meta management is off for this company (`APP_META_MANAGE_ENABLED`) |
| `spending_off` | The change would spend more; spending capabilities stay off |
| `launch_by_person` | A person launches from the platform's page and marks it done |
| `not_supported_on_platform` | The platform has no change route in the product |
| `budget_approval` | A raise opens a budget request instead |
| `no_platform_object` | The campaign has no object at the platform to change |

`runDueCampaignActions` (`api/_lib/marketingCampaigns/actions.ts`) runs after each Meta import in
`/api/meta-insights`. It only pauses Meta objects through the existing management path, and only while that
capability is on. **It never turns an ad on, raises a budget or writes an ad.** No spending or ad-writing
capability is switched by this section.

## Rules

`app_marketing_rules` gains the level `app_campaign` (our campaigns on every platform, with cost per visit, cost per
booking, cost per interested person, budget used, pace against the plan and units left) and a mode:

- **alert**: tells the chosen people (as before);
- **suggest** (`rules.act`): also adds a proposed change on the campaign page;
- **act** (`rules.act`): the change is approved at once, but only in a campaign whose budget is approved and whose
  agent is on; otherwise it stays a suggestion. A raise is always a suggestion.

Meta-level rules also read visits and cost per visit. Reads and writes go through `app_mkt_rules_view` /
`app_mkt_rules_act`, which filter by marketing client.

## The client's spend approval

Since `20261224100000` a request in the list may carry its wording in English as well (`title_en`, `summary_en`, `reason_en`,
`scope_en`, `excludes_en`). Campaigns' openers pass it through `mkt_spend_approval_open(…, p_en)`, the eight-argument
form; a request without English, or with empty English, shows its Arabic on the English screen (`requestWords` in
`src/pages/Marketing/home/Approvals.tsx`). Agreed with Plans and Home, who own the list. The summary is cut to the
list's 300 characters and ends with «…» (`mkt_cut`, `20261225500000`), so a long budget reason still opens the
request (it used to fail and stay 'unopened'); the whole reason shows under «السبب». A person types a budget reason
once, so no English reason is kept for it and the English screen shows it as typed.

When the Plans and Home section's approval list exists (`public.app_mkt_approval_request_open`, found through
`to_regprocedure`), every new budget request and every agent proposal opens a «spend» request for the campaign there.

- **Who sends it.** It is sent as the agent only when nobody is signed in (a rule's run). A person's request is the
  person's.
  Any of `campaigns.manage`, `campaigns.offline`, `campaigns.budget_plan` or `campaigns.agent_request` may ask
  (`app_private.mkt_can_request`, widened for spend in `20261220950000`, which stops if Plans and Home's `20261220400000` is not applied).
- **Where it stands.** `approval_status` on the request or proposal records this: `waiting`, `approved`, `changes`,
  `rejected` or `withdrawn`.
- **If the list refuses.** When the list exists but refuses to open the request, the request is `unopened`. Nothing
  can be approved until it is withdrawn and asked again (`app_mkt_campaign_budget_withdraw`, by the person who asked
  or a budget holder; the client's waiting approval is withdrawn with it through `app_mkt_approval_request_withdraw`). The client's approval is never skipped without notice.
- **The answer comes back.** The list calls `app_private.mkt_on_request_decided` in the same transaction as the answer,
  with the answerer's users row:
  - **approved** applies the budget request or the proposal;
  - **rejected** refuses the request;
  - **changes** or **withdrawn** closes a budget request, so it can be asked again.

  A proposal stays blocked until it is edited; a new version asks again.
- **One open request per campaign.** While an agent proposal waits, a separate budget request is refused
  (`proposal_open`), so the two never replace each other's open request.
- **Home's agent log.** Every change the agent or a rule proposes, makes, fails or waits on, and every new proposal,
  is written to Home's agent log (`app_mkt_agent_note`).

A WhatsApp code from someone who is not a client yet is credited when the client record is made or gets that phone
(`zz_mkt_link_arrivals_new_client`, `zz_mkt_link_arrivals_client_phone`). A WhatsApp link may only open a chat with
one of the company's connected lines.

A change waiting on a platform switch (`platform_changes_off`, `spending_off`, `no_platform_object`) can be tried
again from the campaign page once the switch is on.

## Decisions (coordinator decision, owner may reverse)

- The proposal engine is deterministic and reads only the company's own data; no AI provider call, so no AI budget.
- Platform launches stay with a person; the agent pauses, suggests and asks, and never spends more by itself.
- Unknown spend stays unknown; partial totals are labelled.
- A campaign's plan is `mkt_plan_id` (Plans and Home); the legacy `plan_id` is untouched.
