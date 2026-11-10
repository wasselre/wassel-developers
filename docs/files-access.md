# Who can open a file

A file opens to whoever can see what it is attached to. Owner request, 2026-11-03: the code the property portals waited for. Migration `20261103700000_file_access_scopes.sql`; checks `scripts/test-file-access-database.mjs` (also run by `npm test`).

## The rules

| A signed-in person opens a file when | Decided by |
| --- | --- |
| They uploaded it | `app_workspace_read` (unchanged) |
| It is attached to a record they can see: `files.record_id`, or a `file_links` row | The record's own row security (model grants, Sales scopes, projects), through `app_private.file_record_ids` |
| It hangs on a property management row they can see as staff | The scope rule of the screen that shows that row: `app_private.pm_entity_visible` |
| It hangs on a row one of their open portals shows | `app_private.pm_entity_portal_visible`, only while that portal is switched on |
| A handoff between workspaces names it (its payload or its recorded evidence), and they see that handoff at their role's scope («الخاص» / “Own”, «الفريق» / “Team” or «الكل» / “All”) | `app_files_follow_groundwork` (`app_private.file_groundwork_visible`) and, for named papers, `app_files_named_groundwork` (`app_private.file_groundwork_named_visible`) ([shared groundwork](shared-groundwork.md#files-attaching-only-what-one-may-open)): a named paper opens this way unless Legal or HR sent it; a file Legal or HR keeps never opens this way; a handoff withdrawn or replaced before anyone took it on, answered, refused or recorded evidence opens nothing; never a call recording |
| It is the evidence of a bank account's verification, and they hold `finance.payees.bank`: an ordinary file, or a named paper whose document type is bank letter; never a file Legal or HR keeps | The same two rules |
| It is a marketing file, a call recording, or they are a system owner | The rules those already had (unchanged) |

The stored object follows the file row: the storage read rule for `wassel-files` asks whether the person can see a `files` row for that object.

Viewing only. Changing a file's details goes through `app_file_edit` (system owners, `files.manage`, the uploader, or whoever looks after the shelf of its type) and its label through `app_file_reach_set`; deleting asks `wassell_can_access_file` (system owners, the uploader). See [library.md](library.md).

Call recordings never open through what they are attached to. Since 2026-11-04 (migration `20261109100000_library_reach.sql`, [library.md](library.md)) restricted files are the **named** label: they open through a record to holders of the deal papers permission (`deal_papers.view`) for that record's client in their scope, and through a property row by that row's rules, portals included. Marketing's broad rules never open them.

### Property management, row by row

| Attached to | Opens to staff with | Opens through a portal to |
| --- | --- | --- |
| Unit | `pm.properties.view` for that unit | Its owner today |
| Building | `pm.properties.view`: all, the building's manager, or someone who sees one of its units | Nobody |
| Person | `pm.parties.view` for that person | Nobody |
| Agreement (and its signed copy) | `pm.agreements.view` for it | Nobody |
| Lease | `pm.leasing.view` (who drafted it, or the unit's manager) | Its tenant; the unit's owner while the lease is approved or active |
| Application | `pm.leasing.view` | Nobody |
| Inspection | `pm.properties.view` (who started it, or the unit's manager) | Nobody |
| Repair request, quote | `pm.maintenance.view` (who it is assigned to, or the unit's manager); and the person it is assigned to, without that key, while they are property staff ([property-management.md](property-management.md#files), 2026-11-10) | The unit's owner; the tenant who reported it or whose lease it is on; the contractor while the job is open |
| Receipt, deposit evidence | `pm.rent.view`, only while rent is on | Nobody |
| Bill, statement, settlement | `pm.finance.view`, only while rent is on | Statements: their owner, while rent is on |
| Ownership evidence | `pm.properties.view` for the unit | Nobody |

A company-paid repair's files sent to Finance (`pm_repair_cost`, `evidence_file_ids`) and an agreement's files sent to Legal (`pm_agreement_review`, `agreement_file_ids`) are named in the handoff, so they also open to those who see the handoff at their role's scope, under the groundwork's handoff-file rule ([shared-groundwork.md](shared-groundwork.md); [property-management.md](property-management.md#part-2-where-a-repair-goes-shared-contractors-and-legals-review), part 2).

A removed attachment (`removed_at`) opens nothing.

The portal page lists what it may open with `app_pm_portal_files()`; nothing else reaches that list.

## Attaching

Attaching now opens a file to everyone who sees the row, so a property row takes only a file its attacher uploaded (trigger `app_private.pm_file_attach_guard` on `app_pm_files`, agreements' signed copy and ownership evidence; refusal `file_not_yours`). A system owner may attach any file.

## Uploading

Any active person uploads into their own folder (`<auth uid>/…` in `wassel-files`): rules `app_staff_upload` and `app_staff_file_insert`. A file attached at upload goes only on a record the person can see. Library folders keep their own rules: this rule adds files outside folders. An uploader reads, and can clear, what is in their own folder.

On the test company and Mena every workspace has a default role, so every active person was already a Marketing participant and could upload through the marketing rule. The new rule matters for portal accounts, which belong to no other workspace, and for any company that removes Marketing's default role.

## Known limits

- The marketing upload rule (a Marketing participant) still lets a file be attached at upload to a record the uploader cannot see. That only shows the uploader's own file to that record's viewers.
- A property manager holds no `pm.properties.manage`, so only the workspace's manager can attach files to a unit; managers attach to leases, inspections and repairs.

## A record names only files its saver may open (shared groundwork)

A record's file fields could name any file id, and `file_links` follows them, so a person who knew
the id of a file they could not see could put it on a record they edit and open it there. Since the
shared groundwork, a record save by any path (trigger `zz_records_file_guard`) and a hand-made
`document_links` row (trigger `zz_document_links_file_guard`) that name a file not named before
are refused with `file_not_yours`, unless the saver uploaded it, can already open it, or is a
system owner; nobody signed in (imports, workers) is not stopped. Files already on a record stay.
"Can already open" applies the live read rules of `files` as the person meets them
(`app_private.file_visible_now`, [shared groundwork](shared-groundwork.md#files-attaching-only-what-one-may-open)).

New workspaces attach files through `app_private.file_attachable` in their own guards, beside
these rules and without changing Property Management's; their own file rules are in their pages,
under "Files": [Procurement](procurement.md#files), [Finance](finance.md#files),
[Legal](legal.md#files), [HR](hr.md#files).
