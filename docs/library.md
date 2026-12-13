# The library

Files stay in one store. Each workspace has a shelf shaped like its job, every file carries one label for how far it may go, and every shelf and action has a permission each role can be given in that workspace's settings. Owner approved the plan on 2026-11-04 (https://claude.ai/artifact/RiTsn7tfGmx1ovY6HFpQC5). Migrations `20261109100000_library_reach.sql` and `20261110115000_library_review_fixes.sql`; the 33 checks are in `supabase/tests/library_reach_smoke.sql`. Who opens a file is in [files-access.md](files-access.md).

## The label: how far a file may go (`files.reach`)

| Label | Who sees it | Where it may go |
| --- | --- | --- |
| `public` | anyone | the website, ads |
| `clients` | staff who see what it is attached to | chat links, tracked links, the broker portal (with the project's broker approval) |
| `staff` | staff who see what it is attached to | nowhere outside |
| `named` | the uploader, system owners, holders of the deal papers permission for that client in scope, property staff and portals by the property rules | nowhere outside |

- **Set from the type.** `file_document_types.default_reach` gives each type its starting label. A client-facing label holds only when the person adding the file may approve that kind of file; anyone else's file waits at `staff` with `reach_waiting`. Price lists and payment plans (`always_review`) always wait.
- **Approvers by shelf** (`app_private.file_can_approve`): project material `project_files.approve`, marketing `assets.approve`, company papers `company_files.manage`. Loosening named papers needs a system owner or `files.manage`. Tightening is open to whoever looks after the file.
- **Never loosens by itself.** Retyping to a stricter type tightens at once; nothing widens a label except a person who may.
- **One way out.** `app_private.file_may_leave(file, 'clients' | 'public')` decides every exit: `share_file_ok` and `customer_file_ok` (tracked links, the broker portal and its approvals) and `project_sendable_files` (sending a project from a conversation). An archived file or one past `valid_until` never leaves. Exits are already logged: `tracked_link_events`, `app_broker_portal_events`, `app_project_sends`.
- **Old columns stay in step.** `confidentiality` and `usage_rights` are written by the trigger `files_reach_set` from the label, so older readers keep working. An older writer can only tighten through them, except an approver marking a file approved. A writer with nobody signed in (the file AI) can never loosen.
- **Changing it:** `app_file_reach_set(file, reach)` (the detail panel's "Who can see this file", Project material's approval list).

## Shelves

| Workspace | Shelf | Page id → permission | Where |
| --- | --- | --- | --- |
| Projects & Inventory | Project material: per project, brochure, photos and video, price list, unit plans, files waiting; then the approval list | `project_material` → `project_files.view` | `/projects-inventory/material` (`app_project_material`) |
| Sales | Sales kit: what may go to clients, by project, including files linked to that project's units, read-only | `sales_kit` → `sales_kit.view` | `/sales-workspace/kit` |
| Sales | Deal papers: ID, reservation form, contract, receipt, on a client and what hangs on it | `deal_papers.view` (own / team / all), adding `deal_papers.manage` | the record's Files panel |
| Property management | Papers: every attachment on a property row the person can see | `pm_papers` → `pm.papers.view` | `/property-management/papers` (`app_pm_papers`) |
| Marketing | Marketing material: every Marketing asset | `marketing_library` → `assets.library` | `/m/library` |
| Technical | Company papers: brand kit, templates, licences, commercial registration | `company_files` → `company_files.view`, changing `company_files.manage` | `/settings/company-files` |
| Across workspaces | All files: search everything the person can see | `files_library` → `files.search` (or `files.manage`) | `/files`, and the menu item |

A shelf is a fixed view in code over the same search (`src/lib/files/views.ts`, `SHELF_VIEWS`), so nobody saves views. The saved-views rail and save controls are gone; existing stored rows are untouched. A system view key in the URL applies that view's fixed filters and defaults on a direct load, while explicit query parameters still take precedence. `business_files_search` opens with any library permission (`app_private.file_library_open`) and still returns only what row security allows. Its new filters: `reach`, `waiting`, `shelf`, `marketing`. Its project scope, and therefore the Sales kit, includes files linked to a project's units as well as files linked directly to the project.

Marketing material (`shelf.material`, `src/pages/Files/library/materialAddress.ts`) always searches with `marketing`, from its first search and after Clear all, and follows the workspace's project picker: `?project=<record id>` is sent as `record_id` (with the `all_projects` `model_id` once the models are loaded). It finds files linked directly to the project in `file_links`, not those linked only to its units.

An upload there is saved as any file, then put on the page by `app_marketing_material_add(files, project)` (migration `20261213204000`), under the project that was picked when the upload started. It needs its own permission, `assets.add`, without which there is no Upload. A person adds only files they uploaded themselves, never one kept for named people; a file already on the page stays under its project. If that step fails, the file is kept and the page offers Try again (`useMaterialUpload.ts`). Files uploaded there before this release are not added.

## Changing a file

The detail panel leads with who can see the file, its validity, where it is used and its type. Classification, asset nature, production state, owner and the other advanced metadata sit in its collapsed "More details" section; all fields use the same save. Search failures show a short localized reason and Try again, never raw technical text or a stack trace; diagnostics go to the console.

`app_file_edit(file, changes)` is the one way to change a file's details (title, type and its types, description, tags, dates, status, nature, source, production state; `owner_user_id` for system owners and `files.manage`). Allowed for a system owner, `files.manage`, the uploader, or whoever looks after the shelf of its type (`project_files.manage`, `assets.approve`, `company_files.manage`, `deal_papers.manage`); retyping onto another shelf needs that shelf too. `app_file_rights(files)` tells the screens who may edit, approve, look after and delete, so buttons match what the server will allow. Deleting asks `wassell_can_access_file(id, 'delete')`: a system owner, or the uploader for their own file.

## Permissions and who got them at release

Seeded from the access people already had, so nobody lost any: `project_files.view` from `projects.view`; `project_files.manage` from `projects.edit`; `project_files.approve` from `prices.edit` (the Inventory Manager); `sales_kit.view` from `clients.view` or `conversations.send`; `assets.approve` from `studio.approve`; `pm.papers.view` from any property view key; `files.search` from `files.manage`; `company_files.view` from `company.profile.manage` or `health.view`; `company_files.manage` from `company.profile.manage`. Deal papers are new reach: the owner chose a salesperson's own clients (role `agent`, scope own) and all for the Sales manager (holders of `workspace.settings.manage`); customer service none.

## Where a file is used

`app_file_uses(file)` lists every use the caller can see (record links, property rows, broker approvals, marketing content) and how many there are in all; "Used in" says how many it cannot show. `app_private.file_use_count` drives "unlinked" and the use count in the search.

## Types

New types and their starting label: project material (master plan, brochure, specifications, construction update: clients; price list, payment plan: clients after approval); deal papers (national ID, reservation form, sales contract, payment receipt, bank letter: named); property papers (lease, ownership deed, invoice, owner statement: named; inspection report, repair photo: staff); marketing (raw footage, design, ad: staff until approved); company (logo: public; brand guide, template, licence, commercial registration: staff). The photo tags (exterior, kitchen, majlis…) stay as secondary types and start at clients. An upload can carry its type (`uploadFile(…, { documentType })`), which the deal papers checklist uses.

## Also in this change

- Type labels, vocabularies, subjects and provenance are readable by everyone signed in (they were owner-only, so other people saw files with no type names).
- The Files menu item, the AI review tab and the folder tabs show only to those who may use them; folder creation buttons are gone (creation was already frozen in the database).
- One name per shelf in Arabic and English; the chat's project button is the Sales kit.
- Signing many files is one read plus one signing call per bucket (`privateFileUrls`).

## Known follow-ups

- A record's file fields can still name any file id (the limit in [files-access.md](files-access.md)); closing it means `record_save` checking each file id it names, a change to a shared function left for its own release.
- Five tables still record attachments separately (record links, property attachments, broker approvals, marketing links, website media). `app_file_uses` and `file_use_count` read all but website media; folding them into `file_links` sources is a later step.
- The website's media library stays its own public store (decision 5 of the plan).
