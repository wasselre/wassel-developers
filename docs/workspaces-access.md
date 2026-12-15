# Workspaces and access

One access layer for the areas that have moved onto it (Marketing, Sales, Projects & Inventory, Technical). People join **workspaces** as **members**. Each workspace defines its own **roles**. Roles hold **permissions** from a catalog defined in code. Scoped permissions carry a visibility level, **own / team / all**, chosen per role in settings.

## Model

| Concept | Table | Notes |
| --- | --- | --- |
| System owner | `app_system_owners` | Above all workspaces. Replaces the hard-coded administrator profile. The last active owner cannot be removed. |
| Workspace kind | `app_workspace_kinds` | One row per kind: names, icon, order. Inserting a row with `is_workspace` is all a new kind takes: the workspace, a manager role and a default role follow, and Settings and `app_access_me` list it. `system` and `any` are catalog groups, not workspaces. |
| Workspace | `app_workspaces` | One per kind for now (`app_workspaces_one_per_kind`); business rows carry `workspace_id` so a split stays possible. `default_role_id` gives every active person that role unless they were removed. |
| Member | `app_workspace_members` | User × workspace: `status` (`invited`/`active`/`removed`), optional `team_id`. |
| Role | `app_workspace_roles`, `app_workspace_role_permissions` | Permissions with `scope` (`own`/`team`/`all`; unscoped keys store `all`). |
| Team | `app_workspace_teams` | Optional. Makes **team** visibility work: members see their team; a leader sees the teams they lead. |
| Task type | `app_task_types`, `app_task_type_roles` | Kind `work` or `approval`, default duration in working days or hours, responsible roles. |
| Workflow | `app_workflows`, `app_workflow_steps` | Ordered steps. Each step sets enabled, duration override, responsible role, assignment (`automatic` by free capacity, `specific`, `pool`) and where "request changes" returns. |
| Capacity | `app_capacity` | Tasks per day per task type (or any type). Role default, personal override. Counted per workspace. |
| Audit | `app_access_audit` | Every configuration change. |

Permission catalog: `app_permission_catalog` (seeded by the first migration; the browser labels come from it).

Record types: `app_model_grants`, one row per model (`20261102100100_model_grants.sql`). It names the workspace and the permissions that open viewing, editing and deleting, and how own and team scope work on that model: through the linked client (`client_field`), a named person (`person_field`) or whoever created the record. A null key means system owners only. `guarded_fields` lists fields that need another key too (unit prices need `prices.edit`). `nav_hidden` models have no keys and no menu row: they have no use for a developer. A model added later starts on the `custom_models.*` keys.

## Rules

1. **Code supplies the options; settings decide.** Permission keys and visibility levels are code; workspace kinds are rows of `app_workspace_kinds`. Roles, teams, workflows and capacity are settings. Who may open, see or do anything is always a role permission, never code alone: every new section, tab, page, action or data scope gets its own catalog permission, seeded by its migration and checked at every layer ("Access comes from workspace roles" in `AGENTS.md`, owner rule 2026-10-29).
2. **Doing work comes from assignment.** An assignee (or anyone holding the role of an unassigned pool task) can open the item and complete their step. Permissions cover managing things and seeing beyond your own work.
3. **Grant only what you hold.** `app_access_save` refuses to grant, edit, assign or remove a role or permission beyond the caller's own access. System owners are unrestricted.

## Checks

- Database: `app_private.can(kind, key)` / `can_in(workspace, key)` return `none`/`own`/`team`/`all`; `has(kind, key)`; `sees(kind, key, owner)` for row visibility; `team_user_ids(workspace)`; `record_allowed(action, model, id, data, creator)` for one record against its grant.
- Browser: `app_access_me()` once per session (`useAccessStore`), `useCan(kind, key)` / `useHas(kind, key)`. `canAccessPage` maps page ids to permissions (`PAGE_GRANTS`, `src/lib/access/pages.ts`); once workspace access loads, it alone decides those pages. Record types follow the `model_grants` in the same payload. System owners are administrators (`isAdmin`).
- Server endpoints: `requirePermission(req, needs)` inside `withAuth`, or `holdsAny` / `hasAnyPermission` with a client acting as the caller (`api/_lib/workspaceAccess.ts`). Edge Functions act as the service role and ask `app_user_holds(user, kind, key)`.
- The build: `scripts/product/check-access.mjs` fails when a route or tab has no page in `PAGE_GRANTS`, an `api/` entry point checks no permission, or a key used in code is not in the catalog. Its short lists of public routes and webhooks each carry a reason.

## Areas

- **Marketing** (`20261008130000_marketing_access.sql`, `20261008140000_content_planning.sql`): `app_marketing` checks permissions per action and runs as definer. New content snapshots the workspace workflow (`mos_content.data.app_steps`); deadlines run backward from the posting date on the Riyadh work week (Fri/Sat and `mos_holidays` skipped); steps are assigned by rule. Content names its placements (`app_placements`); final files must cover exactly the required sizes, checked from `files.width_px/height_px`. Batches (`app_marketing_batch`) expand a date range, weekly pattern and per-day overrides; the preview reports team demand against capacity per day. Since `20261019121000_batch_planner_checks.sql`, preview and create run the same checks (campaign required for paid, campaign and project match, HH:MM times), per-post errors end in `· <day> #<n>`, each post may carry its own `content_type_key`, create replays a plan with the same `id` instead of copying it, and `app_marketing_batch_undo` archives a batch's untouched items (keeping any with finished tasks, files, publications, ads or writing) and stamps `app_content_batches.undone_at`. Since `20261019130000_platform_first_formats.sql` placements decide the format: `app_placements` lists the formats each accepts (image, carousel, video), whether it shows a caption and its carousel slide limit; content stores `format` (and `slides`), allowed only when every placement accepts it, and its content type follows (image → post, carousel → carousel, video → video; a client that sends a type gets that type's format, checked the same way). Captions are required only when a placement shows one, final files must be the format's media (a carousel needs its slides per shape), and publishing is per placement (`mos_publications.placement`): each gets the files of its shape and no caption where it shows none, and the Instagram queue sends only those. Content made before has `format` NULL and keeps the earlier rules. Members read content by `content.view` plus anything they work on. Conflicts raise `WS409`, never `40001`/`40P01`, which PostgREST retries forever (`20261019120000_never_raise_40001.sql`; guarded by `scripts/check-retryable-sqlstate.mjs`).
- **Marketing sections** (`20261102400000_marketing_sections_access.sql`): adds `campaigns.activate`, `campaigns.budget`, `publishing.publish`, `studio.view`, `studio.make`, `studio.approve` and `studio.brand`, each seeded from the key that used to cover it, so no role loses access. Going live and changing a budget each have their own key because both spend money. See `docs/marketing-sections.md`.
- **Technical**: owns connections. Meta and Instagram endpoints check `technical.connections.*`, `marketing.campaigns.*`, `marketing.publishing.schedule` and `marketing.publishing.publish` per route.
- **Sales** (`20261008150000_sales_inventory_access.sql`): legacy `app_sales_agents` rows sync into membership and a personal capacity override; availability and project routing stay there. Follow-up routing uses members holding a role responsible for the `followup` task type, with unchanged routing tiers. Client, follow-up and conversation visibility follows the role's scope. With an own or team scope, a client is in scope while one of the people owns it, holds an open or in-progress follow-up for it, or recorded its latest closed follow-up. When the system closed that follow-up, "recorded" means it was assigned to them. Someone else recording a newer result takes it back out. The last rule dates from `20261025170000_sales_scope_latest_result.sql`: before it, closing a task as «لم يرد» hid the client from the caller at once. `sales_client_scope()` (RPCs, writes, and per-row checks through `response_visible()`) and `sales_scope_client_ids()` (row security on records, once per statement) apply the same three rules. A client's appointments, visits and other client-linked records follow it.
- **Brokers, commissions and collections** (`20261102200000`-`200200`, [details](sales/brokers-and-collections.md)): fifteen Sales permissions, three of them scoped (`brokers.registrations.view`, `commissions.view`, `collections.view`). An action needs its own key and the row inside the matching view scope. Who approves and who marks a commission paid are separate keys. Tables are written only through checked RPCs that refuse with WS4xx codes.
- **Brokers workspace** (`20261117800000_brokers_workspace.sql`, [details](sales/brokers-and-collections.md#the-brokers-workspace-owner-2026-11-17)): broker management left Sales for the `brokers` kind. Sixteen `brokerage.*` keys replaced the Sales `brokers.*` and `commissions.*` keys, seeded to twin roles of the Sales roles that held them (same members and scopes), so no one's access changed; collections stayed in Sales. **Moved permissions:** `app_private.permission_moves` (old kind and key → new kind and key) is read by `app_private.can` and `public.app_user_holds`, so a function or row rule that still names an old key under its old kind is answered from the new key in the new workspace; `src/lib/access/movedKeys.ts` does the same for the browser's `scopeFor`. A moved scoped key's `team` scope keeps the old workspace's teams wherever the old function computes them.
- **WhatsApp workspace** (`20261218400000_whatsapp_workspace.sql`, [details](whatsapp/workspace.md)): WhatsApp setup and campaign work left Sales and Technical for the `whatsapp` kind (owner, 2026-12-15). Twelve Sales keys moved to `whatsapp.*` names, four Technical `whatsapp.*` keys kept theirs, and `connections.alerts.manage` became `whatsapp.alerts.manage` (renamed `whatsapp.alerts.recipients` by `20261225300000`), each recorded in `app_private.permission_moves`. Twin roles kept everyone's access: Sales twins follow their Sales role, Technical twins do not. `conversations.*` stayed in Sales; the workspace's chats open with `whatsapp.inbox.view`, given to every holder of `conversations.view`; since `20261225300000` it is scoped and opens chat rows in the database itself, twins at their Sales role's scope.
- **Projects & Inventory**: everyone joins as **External viewer** (`projects.view`) through the default role. Inventory actions accept `inventory.projects.edit` / `inventory.prices.edit`; commercial and reservation actions accept `sales.reservations.manage`; approving a discount needs `sales.reservations.confirm`. The screens show only what the person can do.
- **Everyday saving** (`20261102100100_model_grants.sql`): `record_save` and `record_delete` check the model's grant with the role's scope, on the stored row and on the new row. Sales models go through `sales_save`, which keeps its server-owned fields and now also asks for the edit key when it differs from the view key. `phone_calls` has no edit key: `sales_save` keeps its own rule for it. The checked inventory action (`app.inventory_action`) runs as before. Row security reads the same grants: `app_sales_read`, `app_projects_read`, and `app_model_grant_read` for every other model.
- **Deals** (`20261102100200_deals_permission.sql`): `deals.view` decides, with own (the caller's clients), team (their team's clients) or all. Changing a deal keeps `reservation_actor_can` and also needs the deal in scope.
- **Owner-only screens** (`20261102100300_feature_permissions.sql`): each has its own key now, which no role holds until the owner gives it. The "sales manager" flag is gone from every check: `workload.manage`, `responses.oversee`, `quality.manage`, `messages.held`, `readiness.view`, `assistant.manage`, `lines.assign`, `conversations.link`, `calls.create`, `calls.recordings_all` and `clients.reassign` went to the roles it covered. `workspace.settings.view` replaced the "holds any workspace administration key" rule of `can_configure`. `users.manage` edits people but never an account type or a system owner (`users_write_guard`).
- **New companies** (`20261102100400_default_roles.sql`): every workspace has a default role with no company's name in it. Marketing, Sales and Technical get «عضو / Member»; Projects & Inventory keeps External viewer. It is set only where the company has nobody but system owners, because a default role reaches every active person.
- **Sales, manager board** (`20261102250000_sales_board_access.sql`): each zone has its own key, `board.attention.view`, `board.performance.view` and `board.alarms.view`, scoped own, team or all; the Deals zone is `sw_deals`. `board.alarms.answer` (scoped), `board.alarms.rule` and `board.settings.manage` cover the actions. `app_private.board_people(key, person)` turns a key into the people a read may show and refuses a person outside them (WS403). The tables have no grants: reads and writes go through the functions. See `docs/sales/manager-board.md`.
- **Projects & Inventory**: everyone joins as **External viewer** (`projects.view`) through the default role. Inventory actions accept `inventory.projects.edit` / `inventory.prices.edit`; commercial and reservation actions accept `sales.reservations.manage`. The administrator check stays first and unchanged.
- **Retirement** (`20261008160000_retire_legacy_access.sql`): the approved profile no longer grants access by itself (holders are recorded as owners first; the migration aborts if no active owner would remain). Sales roles are managed only in the workspace. The Team & Access page drops the Sales jobs and Marketing roles tabs.

## Verification

```powershell
node scripts/test-workspaces-database.mjs
node scripts/test-marketing-access-database.mjs
node scripts/test-content-planning-database.mjs
node scripts/test-sales-database.mjs
node scripts/test-inventory-workspace-access.mjs (Resolve-Path node_modules/@electric-sql/pglite/dist/index.js)
```

`supabase/tests/access_smoke.sql` proves on a test company, in transactions that roll back, that a person with a limited role can save what the role allows, cannot save what it does not, and sees only their scope.

The marketing checks load real table definitions from the reviewed baseline in PGlite. The sales suite runs every existing scenario on the new model. `workspaces-preview.html` (dev only) runs the access migration in an in-browser PGlite database with synthetic people.

## Release order

Migrations are additive until the retirement step and must ship in order under the release lock: `20261008120000` → `20261008130000` → `20261008140000` → `20261008150000` → `20261008160000`. The browser falls back to profile page access while `app_access_me` is unavailable, so the code can deploy before the migrations; the retirement migration should only run after owners and workspace members are confirmed in production.

## Archive

`20261008180000_archive_retired_access.sql` moved retired data into the private `app_archive` schema (not exposed to the API; restore with `ALTER TABLE app_archive.<t> SET SCHEMA public`):

- `profile_page_access`: a copy of every profile's page switches; workspace-owned page keys were then cleared from `profiles.page_access`.
- `sales_agent_roles`: a copy of the legacy agent/manager values. The column stays for the legacy settings RPC and grants nothing.
- Legacy role tables `surface_access` and `mkt_role_grants`; unused planning tables (`mos_user_capacity`, `mos_role_load`, `mos_role_sla`, `mos_step_effort`, `mos_step_rules`, `mos_posting_targets`, `mos_month_template`, `mos_leaves`, `mos_campaign_plans`, `mos_publish_batches`, `mos_content_plan`, `mos_task_reservations`) and the views that read them; and 98 legacy marketing-intelligence `mkt_*` tables. The legacy reservation-release trigger on `mos_content` was dropped.

Kept because live code still uses them: `roles` and `role_capabilities` (file access checks, profile page, record scope filters, translation editor), `mos_manual_tasks` and `mos_task_series` (studio loader and the publication release trigger), and six `mkt_*` tables written by project/developer record triggers (`mkt_organizations`, `mkt_project_organizations`, `mkt_settings`, `mkt_collection_jobs`, `mkt_content_posts`, `mkt_content_enrichment`).

The legacy role screens were archived in code: the People page no longer edits Sales jobs or Marketing roles, the Sales jobs page redirects to Workspaces, and the legacy Marketing roles editor points there.

## Account types

`20261008190000_account_types.sql` reduced access levels (`profiles`) to two account types: **System administrator** (the approved profile) and **Team member**. The retired levels and who held them are copied to `app_archive.retired_profiles` / `retired_profile_assignments`; their people became Team members. System administrator and `app_system_owners` stay in sync both ways (choosing the account type adds or removes the owner; owner changes in Workspaces set the account type), and the last active owner cannot be demoted, deactivated or deleted.

In the browser, once workspace access loads, `resolveActiveProfile` evaluates a profile built from workspace roles (`src/lib/access/workspaceProfile.ts`): record types follow `app_model_grants`, pages follow `PAGE_GRANTS` (including Project Finder, Market Intelligence, Competitor Watch, the financing calculator and marketing automation), and owners are administrators. WhatsApp visibility follows Sales `conversations.view`, which the database already enforces. The Access levels tab is gone; Team & Access is Workspaces and People.

## Known follow-ups

- The content screen (`StudioContent.tsx`, reserved by another session) does not yet list required sizes per slot; the server names missing or extra sizes on upload and submit.
- The library (since 2026-11-04, [library.md](library.md)): All files opens with `files.search`, each shelf with its own key, and the search with any of them; saved views and AI review still need `files.manage`.
- Since 2026-11-03 a file opens to whoever can see the record or property row it is attached to, by that row's own rules (`docs/files-access.md`). `wassell_can_access_file` still answers for editing and deleting only.
- `/m/legacy/*` still reads the retired `wassell_mos_*` capabilities through a marketing API that is not in this product; the routes open with Marketing membership and stay until Marketing replaces them.
- Keys such as `geo.review`, `market.manage`, `operations.view`, `content_intelligence.view` and `competitors.manage` open screens whose API routes this product does not have yet (Phase 2 notes them as dead calls). The permission is in place for when those screens work.

## Procurement, Finance, Legal and HR

Each of these workspaces documents its own permissions, roles and checks in its own page, under
"Access": [Procurement](procurement.md#access), [Finance](finance.md#access),
[Legal](legal.md#access), [HR](hr.md#access). What they share (the party list's keys, handoffs
and who sees them, workspace switches) is in [the shared groundwork](shared-groundwork.md). Their
pages, tabs and sidebar rows live in their own files, which `scripts/product/check-access.mjs`
reads like the shared ones (`WORKSPACE_SLOTS`).
