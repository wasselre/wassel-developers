# Workspaces and access

One access layer for the areas that have moved onto it (Marketing, Sales, Projects & Inventory, Technical). People join **workspaces** as **members**. Each workspace defines its own **roles**. Roles hold **permissions** from a catalog defined in code. Scoped permissions carry a visibility level, **own / team / all**, chosen per role in settings.

## Model

| Concept | Table | Notes |
| --- | --- | --- |
| System owner | `app_system_owners` | Above all workspaces. Replaces the hard-coded administrator profile. The last active owner cannot be removed. |
| Workspace | `app_workspaces` | `kind` is `marketing`, `sales`, `inventory` or `technical`. One per kind for now (`app_workspaces_one_per_kind`); business rows carry `workspace_id` so a split stays possible. `default_role_id` gives every active person that role unless they were removed. |
| Member | `app_workspace_members` | User × workspace: `status` (`invited`/`active`/`removed`), optional `team_id`. |
| Role | `app_workspace_roles`, `app_workspace_role_permissions` | Permissions with `scope` (`own`/`team`/`all`; unscoped keys store `all`). |
| Team | `app_workspace_teams` | Optional. Makes **team** visibility work: members see their team; a leader sees the teams they lead. |
| Task type | `app_task_types`, `app_task_type_roles` | Kind `work` or `approval`, default duration in working days or hours, responsible roles. |
| Workflow | `app_workflows`, `app_workflow_steps` | Ordered steps. Each step sets enabled, duration override, responsible role, assignment (`automatic` by free capacity, `specific`, `pool`) and where "request changes" returns. |
| Capacity | `app_capacity` | Tasks per day per task type (or any type). Role default, personal override. Counted per workspace. |
| Audit | `app_access_audit` | Every configuration change. |

Permission catalog: `app_permission_catalog` (seeded by the first migration; the browser labels come from it).

## Rules

1. **Code supplies the options; settings decide.** Workspace kinds, permission keys and visibility levels are code. Roles, teams, workflows and capacity are settings. Who may open, see or do anything is always a role permission, never code alone: every new section, tab, page, action or data scope gets its own catalog permission, seeded by its migration and checked at every layer ("Access comes from workspace roles" in `AGENTS.md`, owner rule 2026-10-29).
2. **Doing work comes from assignment.** An assignee (or anyone holding the role of an unassigned pool task) can open the item and complete their step. Permissions cover managing things and seeing beyond your own work.
3. **Grant only what you hold.** `app_access_save` refuses to grant, edit, assign or remove a role or permission beyond the caller's own access. System owners are unrestricted.

## Checks

- Database: `app_private.can(kind, key)` / `can_in(workspace, key)` return `none`/`own`/`team`/`all`; `has(kind, key)`; `sees(kind, key, owner)` for row visibility; `team_user_ids(workspace)`.
- Browser: `app_access_me()` once per session (`useAccessStore`), `useCan(kind, key)` / `useHas(kind, key)`. `canAccessPage` maps workspace-owned page ids to permissions (`src/lib/access/pages.ts`); once workspace access loads, it alone decides those pages. System owners are administrators (`isAdmin`).
- Server endpoints: `app_authorize(kind, key)` via `api/_lib/workspaceAccess.ts`.

## Areas

- **Marketing** (`20261008130000_marketing_access.sql`, `20261008140000_content_planning.sql`): `app_marketing` checks permissions per action and runs as definer. New content snapshots the workspace workflow (`mos_content.data.app_steps`); deadlines run backward from the posting date on the Riyadh work week (Fri/Sat and `mos_holidays` skipped); steps are assigned by rule. Content names its placements (`app_placements`); final files must cover exactly the required sizes, checked from `files.width_px/height_px`. Batches (`app_marketing_batch`) expand a date range, weekly pattern and per-day overrides; the preview reports team demand against capacity per day. Since `20261019121000_batch_planner_checks.sql`, preview and create run the same checks (campaign required for paid, campaign and project match, HH:MM times), per-post errors end in `· <day> #<n>`, each post may carry its own `content_type_key`, create replays a plan with the same `id` instead of copying it, and `app_marketing_batch_undo` archives a batch's untouched items (keeping any with finished tasks, files, publications, ads or writing) and stamps `app_content_batches.undone_at`. Since `20261019130000_platform_first_formats.sql` placements decide the format: `app_placements` lists the formats each accepts (image, carousel, video), whether it shows a caption and its carousel slide limit; content stores `format` (and `slides`), allowed only when every placement accepts it, and its content type follows (image → post, carousel → carousel, video → video; a client that sends a type gets that type's format, checked the same way). Captions are required only when a placement shows one, final files must be the format's media (a carousel needs its slides per shape), and publishing is per placement (`mos_publications.placement`): each gets the files of its shape and no caption where it shows none, and the Instagram queue sends only those. Content made before has `format` NULL and keeps the earlier rules. Members read content by `content.view` plus anything they work on. Conflicts raise `WS409`, never `40001`/`40P01`, which PostgREST retries forever (`20261019120000_never_raise_40001.sql`; guarded by `scripts/check-retryable-sqlstate.mjs`).
- **Technical**: owns connections. Meta and Instagram endpoints check `technical.connections.*`, `marketing.campaigns.*` and `marketing.publishing.schedule` per route.
- **Sales** (`20261008150000_sales_inventory_access.sql`): legacy `app_sales_agents` rows sync into membership and a personal capacity override; availability and project routing stay there. Follow-up routing uses members holding a role responsible for the `followup` task type, with unchanged routing tiers. Client, follow-up and conversation visibility follows the role's scope. With an own or team scope, a client is in scope while one of the people owns it, holds an open or in-progress follow-up for it, or recorded its latest closed follow-up. When the system closed that follow-up, "recorded" means it was assigned to them. Someone else recording a newer result takes it back out. The last rule dates from `20261025170000_sales_scope_latest_result.sql`: before it, closing a task as «لم يرد» hid the client from the caller at once. `sales_client_scope()` (RPCs, writes, and per-row checks through `response_visible()`) and `sales_scope_client_ids()` (row security on records, once per statement) apply the same three rules. A client's appointments, visits and other client-linked records follow it.
- **Brokers, commissions and collections** (`20261102200000`-`200200`, [details](sales/brokers-and-collections.md)): fifteen Sales permissions, three of them scoped (`brokers.registrations.view`, `commissions.view`, `collections.view`). An action needs its own key and the row inside the matching view scope. Who approves and who marks a commission paid are separate keys. Tables are written only through checked RPCs that refuse with WS4xx codes.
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

In the browser, once workspace access loads, `resolveActiveProfile` evaluates a profile built from workspace roles (`src/lib/access/workspaceProfile.ts`): record types follow `MODEL_GRANTS`, pages follow `PAGE_GRANTS` (including Project Finder, Market Intelligence, Competitor Watch, the financing calculator and marketing automation), and owners are administrators. WhatsApp visibility follows Sales `conversations.view`, which the database already enforces. The Access levels tab is gone; Team & Access is Workspaces and People.

## Known follow-ups

- The content screen (`StudioContent.tsx`, reserved by another session) does not yet list required sizes per slot; the server names missing or extra sizes on upload and submit.
- Inventory screens do not yet hide actions a viewer cannot take; the server refuses them.
- Access still decided in code, against rule 1:
  - Sales «الصفقات» (`sw_deals`) opens with `clients.view`. `app_deals()` (`20261025200000_deals.sql`) lists every deal to `reservations.manage` and only own-client deals to everyone else, whatever scope the role has. It needs its own scoped permission.
  - Sales «البث» shows to anyone holding a workspace-administration permission (`can_configure`, `src/pages/Sales/SalesWorkspace.tsx`), not by a permission of its own.
