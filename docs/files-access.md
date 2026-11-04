# Who can open a file

A file opens to whoever can see what it is attached to. Owner request, 2026-11-03: the code the property portals waited for. Migration `20261103700000_file_access_scopes.sql`; checks `scripts/test-file-access-database.mjs` (also run by `npm test`).

## The rules

| A signed-in person opens a file when | Decided by |
| --- | --- |
| They uploaded it | `app_workspace_read` (unchanged) |
| It is attached to a record they can see: `files.record_id`, or a `file_links` row | The record's own row security (model grants, Sales scopes, projects), through `app_private.file_record_ids` |
| It hangs on a property management row they can see as staff | The scope rule of the screen that shows that row: `app_private.pm_entity_visible` |
| It hangs on a row one of their open portals shows | `app_private.pm_entity_portal_visible`, only while that portal is switched on |
| It is a marketing file, a call recording, or they are a system owner | The rules those already had (unchanged) |

The stored object follows the file row: the storage read rule for `wassel-files` asks whether the person can see a `files` row for that object.

Viewing only. Changing a file's details goes through `app_file_edit` (system owners, `files.manage`, the uploader, or whoever looks after the shelf of its type) and its label through `app_file_reach_set`; deleting asks `wassell_can_access_file` (system owners, the uploader). See [library.md](library.md).

Call recordings never open through what they are attached to. Since 2026-11-04 (migration `20261104950000_library_reach.sql`, [library.md](library.md)) restricted files are the **named** label: they open through a record to holders of the deal papers permission (`deal_papers.view`) for that record's client in their scope, and through a property row by that row's rules, portals included. Marketing's broad rules never open them.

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
| Repair request, quote | `pm.maintenance.view` (who it is assigned to, or the unit's manager) | The unit's owner; the tenant who reported it or whose lease it is on; the contractor while the job is open |
| Receipt, deposit evidence | `pm.rent.view`, only while rent is on | Nobody |
| Bill, statement, settlement | `pm.finance.view`, only while rent is on | Statements: their owner, while rent is on |
| Ownership evidence | `pm.properties.view` for the unit | Nobody |

A removed attachment (`removed_at`) opens nothing.

The portal page lists what it may open with `app_pm_portal_files()`; nothing else reaches that list.

## Attaching

Attaching now opens a file to everyone who sees the row, so a property row takes only a file its attacher uploaded (trigger `app_private.pm_file_attach_guard` on `app_pm_files`, agreements' signed copy and ownership evidence; refusal `file_not_yours`). A system owner may attach any file.

## Uploading

Any active person uploads into their own folder (`<auth uid>/…` in `wassel-files`): rules `app_staff_upload` and `app_staff_file_insert`. A file attached at upload goes only on a record the person can see. Library folders keep their own rules: this rule adds files outside folders. An uploader reads, and can clear, what is in their own folder.

On the test company and Mena every workspace has a default role, so every active person was already a Marketing participant and could upload through the marketing rule. The new rule matters for portal accounts, which belong to no other workspace, and for any company that removes Marketing's default role.

## Known limits

- A record's file fields can name any file id, and `file_links` follows them. A person who knew the id of a file they could not see could put it on a record they edit and open it there. File ids are random and appear only on rows the person can already see; closing this needs the record save to check each file it names.
- The marketing upload rule (a Marketing participant) still lets a file be attached at upload to a record the uploader cannot see. That only shows the uploader's own file to that record's viewers.
- A property manager holds no `pm.properties.manage`, so only the workspace's manager can attach files to a unit; managers attach to leases, inspections and repairs.
