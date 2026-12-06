# Shared groundwork for the business workspaces

What Procurement, Finance, Legal, HR and Property Management stand on together (owner, 2026-11-09;
build plan https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "Shared groundwork"). Migration
`supabase/migrations/*_shared_groundwork.sql`; checks `scripts/test-shared-groundwork-database.mjs`
(run with the unit tests by `scripts/shared-groundwork-database.test.mjs`).

## The four workspaces

`app_workspace_kinds` rows `procurement` (33), `finance` (34), `legal` (36) and `hr` (37), after
Property management (32) and around Website (35). Each row made its workspace with a Manager and a default Member role.
Their keys, working roles and screens come in each workspace's own migrations, which give every
new key to the Manager explicitly (the Manager was made before those keys existed). The Member
role holds nothing; Legal's own release lets its default role ask Legal.

Until a workspace's own release, it shows in Settings → Workspaces with its two roles and,
for Procurement and Finance, the party keys below; it has no screens yet, and adding members
gives them nothing to open. Its Manager also holds the keys every workspace kind carries
(workspace administration, imports and exports), as every new kind does.

Some permission labels are long (the party keys name the whole list). Each workspace's own UI
review checks its labels in Roles and its screens at phone width before release.

## Switching a workspace off

A workspace is on unless switched off (`app_workspace_switches`, history in
`app_workspace_switch_log`, which cannot be edited). `app_private.workspace_on(kind)` reads it;
`app_private.workspace_enabled_set(kind, on, reason)` changes it and needs a reason to switch off.
Each workspace calls it from its own settings function, under its own settings key.
`app_workspace_switches()` tells any signed-in person which workspaces are on.

## Outside parties (ruling 2)

One list of companies and people outside the company: `app_parties`, one record per commercial
registration (10 digits) and per VAT number (15 digits, first and last 3), archived ones included.
A name that reads the same as another (case, marks, «ال», «شركة», "Co." ignored) only warns:
parties are never merged. Every change is kept in `app_party_log`.

| Who | Can |
| --- | --- |
| `procurement.suppliers.view`, `procurement.suppliers.manage`, `finance.payees.view`, `finance.payees.bank` | Read the list |
| `procurement.suppliers.manage` | Add parties, edit names, numbers and contact, edit trade details (`trade`, whose shape Procurement decides) |
| `finance.payees.bank` while Procurement is off | Add parties and edit their names, numbers and contact |
| `finance.payees.bank` | Add, verify and retire bank accounts, see full IBANs |
| everyone else who reads the list | Sees IBANs masked (first and last four) and whether a verified account exists |

Bank accounts (`app_party_bank`) are never edited: a change is a new account and the old one
retired with a reason. An IBAN passes the standard modulo-97 check. A change of a party's
name, registration, VAT number or kind sends its verified accounts back to pending (logged as
`bank_unverified`), so a second person checks them again before a payment can use them. Such a
change while an account still waits for its first check is logged against it too
(`bank_party_changed`). The second person is someone other than whoever entered the account,
anyone who changed the party since someone else last verified this account, and whoever set or
changed the party's name, registration, VAT number or kind (adding the party counts) since someone
else last verified any of its accounts (refusal `four_eyes_required`). So in a team of two bank
holders, whoever adds a party also enters its first account and the other verifies it. If the one who
verified later changes the party's identity, neither may verify again: the account is retired and
entered again by the one who changed the party, and the other verifies it (or a third colleague does). Verification
may carry an evidence file the verifier may attach; that file then opens to holders of
`finance.payees.bank` (see Files). An account number also in use on another party is listed on
both (`also_on_parties`).

Browser functions: `app_parties_list`, `app_party_get` (with history), `app_party_similar`,
`app_party_save` (an add carries a request key, a change the version it read),
`app_party_bank_save`, `app_party_bank_verify`, `app_party_bank_retire`. Other workspaces' checked
functions use `app_private.party_exists`, `app_private.party_label` and
`app_private.party_verified_bank`. Client: `src/lib/parties/api.ts`; refusals in Arabic and English:
`src/lib/parties/errors.ts`.

## Handoffs between workspaces

A handoff is one workspace passing something to another: a company-paid repair to buy, an order
to fund, a delivery to match, an agreement to review. `app_handoffs` holds one per source record,
source version and type (a retry returns the same one), a frozen copy of what was passed with its
SHA-256, its status (`open`, `accepted`, `answered`, `refused`, `withdrawn`, `superseded`), the
outcome and answer, and the record the receiver made from it. `app_handoff_events` keeps every
change and cannot be edited.

| Type | From → to | Sender's key | Receiver's key | Evidence key (receiver off) |
| --- | --- | --- | --- | --- |
| `pm_repair_buying` | Property management → Procurement | `pm.repairs.route` | `procurement.requests.view` | `pm.repairs.route` |
| `pm_repair_cost` | Property management → Finance | `pm.repairs.route` | `finance.bills.view` | `pm.repairs.route` |
| `pm_agreement_review` | Property management → Legal | `pm.agreements.manage` | `legal.agreements.view` | `pm.agreements.approve` |
| `pm_contract_request_review` | Property management → Legal | `pm.requests.manage` | `legal.agreements.view` | `pm.agreements.approve` |
| `proc_funding` | Procurement → Finance | `procurement.orders.view` | `finance.reservations.decide` | `procurement.orders.issue` |
| `proc_order_issued` | Procurement → Finance | `procurement.orders.view` | `finance.reservations.decide` | `procurement.orders.issue` |
| `proc_receipt` | Procurement → Finance | `procurement.orders.view` today; `procurement.receiving.inspect` from Procurement's release (decision D-3: inspectors send it and see no prices) | `finance.bills.view` | `procurement.receiving.inspect` |
| `proc_legal` | Procurement → Legal | `procurement.orders.view` | `legal.agreements.view` | `procurement.orders.issue` |
| `legal_hold` | Legal → Finance | `legal.agreements.view` | `finance.bills.view` | `legal.clear` |
| `hr_terms_review` | HR → Legal | `hr.cases.manage` | `legal.agreements.view` | `hr.cases.manage` |
| `hr_access` | HR → Team & Access (Technical) | `hr.cases.manage` | `users.invite` (Technical) | `hr.cases.manage` |

The keys are the workspaces' own and arrive with their releases. Until the receiver's key exists,
the receiving workspace counts as not set up: nobody can answer in the app, so the handoff goes the
evidence path (below) instead of waiting. Several types share a receiving key
(`finance.bills.view`: `pm_repair_cost`, `proc_receipt`, `legal_hold`; `legal.agreements.view`:
`pm_agreement_review`, `pm_contract_request_review`, `proc_legal`, `hr_terms_review`; `finance.reservations.decide`:
`proc_funding`, `proc_order_issued`), and adding the key turns on answering for all of them at
once, so a workspace adds it only in the release whose checked functions answer every one. A
workspace may add types in its own migration.

Rules:

- **Who sees a handoff follows the role's scope** (owner, 2026-11-10, D-6). A role holds the type's
  sending, receiving or evidence key at a scope, set in Roles: at «الكل» / “All” it sees every
  handoff of the type; at «الفريق» / “Team”, those its team sent or worked on; at «الخاص» / “Own”,
  those the person sent or worked on (worked on: any event they recorded on it). A key without
  scopes counts as “All”, whatever scope its role row stores. System owners see every handoff. To
  anyone else `app_handoff_get` answers `not_found`, and so do taking it on, answering, refusing,
  withdrawing and recording evidence, each after its own earlier checks: taking on, answering and
  refusing check `receiver_off`, then `permission_required` (no receiving key), `not_found`,
  `permission_required` (the receiving key does not reach it) and `own_handoff`; withdrawing checks
  `permission_required`, `not_found`, `permission_required`; recording evidence checks `not_found`,
  `permission_required`, `handoff_closed`, `receiver_on` and `evidence_by_sender`. So whoever picks up new incoming handoffs holds the receiving key at
  “All”. At “Team” or “Own”, the receiving side sees a handoff only once someone in its team, or the
  person, has worked on it.
- **Acting follows the acting side's own key** (review R11-B-2): taking on, answering and refusing
  need the receiving key's scope to reach the handoff; withdrawing, the sending key's; recording
  evidence, the evidence key's. Seeing it through another key is not enough (`permission_required`),
  and a handoff's `can.answer` and `can.record_evidence` follow the same rule.
- **A source changes, its version changes.** The same version with other content is refused
  (`handoff_payload_changed`); a newer version supersedes earlier ones still open or accepted.
  An answered handoff stays answered; the receiver settles what its answer made (a reservation,
  a request) when the newer version arrives.
- **Only the receiver takes on, answers or refuses** (`permission_required` for anyone else), and
  never the person who sent it, even holding both keys (`own_handoff`; a system owner may). A
  handoff tells screens `can.answer`, so the sender never sees an Answer button. An answer may be updated
  as the receiver's record moves on (matched, then paid); each update is an event. A refused,
  withdrawn or superseded handoff is closed.
- **Receiver switched off or not set up**: the receiving workspace does not act in the app
  (`receiver_off`); instead a holder of the type's evidence key other than the person who sent it
  (owner, 2026-11-10; `evidence_by_sender`, system owners included) records the date, what was
  seen and optionally a file (`app_handoff_record_evidence`). The date may be up to a year before
  the handoff (an emailed approval can come first), never later than today. The caller is the
  named person. Evidence records only an approval or completion that happened outside the app; an
  outside refusal is a withdrawal with its reason, by the sending side. Its files then stop opening
  to the other side. Evidence settles the handoff; a later answer cannot overwrite it. Every action
  that relies on manual evidence refuses the person who recorded it: Procurement's order issue (its
  `proc_funding` and `proc_legal` evidence), Property's management-agreement approval (its
  `pm_agreement_review` evidence), and any
  later one. Holders of the evidence key see the type's handoffs at their scope, so a payload
  carries nothing they should not see. The sender's own screen shows `EVIDENCE_BY_COLLEAGUE_WORDS`
  (`src/lib/handoffs/api.ts`): a colleague holding the evidence key records it (for a key with levels,
  at “Team” in the sender's team or “All”: `EVIDENCE_BY_COLLEAGUE_SCOPED_WORDS`; most evidence keys
  have none), and if nobody else
  holds that key, it is given to a colleague or the handoff is withdrawn. While the receiver is on,
  evidence is refused (`receiver_on`).
- **Files a handoff names open to whoever sees it**, see Files below. Name a file in a payload under
  a key named `file_id`/`file_ids` or ending in `_file_id`/`_file_ids`, in any letter case and at
  any depth (a key like `profile_id` is not one).
- **Never inside a record save**: the handoff and bank functions raise WS409 for a closed
  handoff, a changed source and a switched-off receiver; the record store reads WS409 as a version
  conflict, so call them from a workspace's own checked function, not from a `records` save.
- **Keep sensitive content out of the payload** (employment terms, legal advice, salaries): pass
  ids and versions, and let the receiver read the content through its own checked function.

Internal functions for the workspaces' own checked functions (not callable from browsers):
`app_private.handoff_open(type, source_table, source_id, source_version, payload)`,
`handoff_accept(id, target_table, target_id)`, `handoff_answer(id, outcome, answer, target_table,
target_id)`, `handoff_refuse(id, code, reason)`, `handoff_withdraw(id, reason)`. Browser functions:
`app_handoffs_list(kind, direction, statuses, limit)`, `app_handoff_get(id)` (with its events),
`app_handoff_record_evidence(id, date, note, file)`. Client: `src/lib/handoffs/api.ts`. A
workspace's own checked function that acts on a handoff for one side checks
`app_private.handoff_side_reaches(h, 'to' | 'from' | 'manual')`; one that only shows it checks
`app_private.handoff_row_visible(h)`. Above an incoming list for someone whose receiving key has
levels and is held below “All”, show `INCOMING_SCOPE_WORDS` («الفريق») or `INCOMING_SCOPE_OWN_WORDS`
(«الخاص»); not for someone who sees the handoffs through the sending key.

**Lists and counts never run these checks per row** (reviews R11-B-1, R15-B-1): `handoff_row_visible`
and `handoff_side_reaches` each look up permissions (about 1 ms per key), so a list of a few hundred
handoffs takes seconds and a signed-in query stops at 8 s. Work out the caller's scope once per call
with `app_private.handoff_key_scope(kind, key)` (and `app_private.handoff_team(kind)` when it is
'team'), then test each row with `app_private.handoff_reached(h, scope, app_private.app_user_id(),
team)`, as `app_handoffs_list` and the file rules do. Put the per-call values in a CTE marked
`MATERIALIZED`: Postgres inlines a CTE referenced once, and the lookups then run per row again
(`*_shared_groundwork_handoff_scope_3.sql`, `*_shared_groundwork_handoff_files_3.sql`). The follow-up
`*_shared_groundwork_handoff_scope_2.sql` adds five functions (`handoff_key_scope`, `handoff_reached`,
`handoff_team`, `handoff_side_reaches`, `handoff_json_base`) and replaces six; its header miscounts them.

## Files: attaching only what one may open

`app_private.file_attachable(file)` is true when nobody is signed in (imports, workers, the service
role), for a system owner, for the file's uploader, and for anyone who can already open the file.
"Can already open" is `app_private.file_visible_now(file)`: the live read rules of `files`, read
from the catalogue, applied as the signed-in person would meet them. A rule that looks up another
protected table (a file follows the records it is attached to) reads that table through its own
rules for the same person, so the answer is the one the person's own query would give (checked
person by person and file by file against real queries). A rule that cannot be read this way
counts as not visible: the attach is refused, never let through.

The guard closes the gap that was listed in `docs/files-access.md`: a record save (any path) that
names a file the record did not name before, or a `document_links` row, is refused with
`file_not_yours` unless `file_attachable` allows it. Files already on a record stay. Every new
workspace uses `file_attachable` in its own attach guards beside its own tables.

Files the groundwork itself passes on (migrations `*_shared_groundwork_handoff_files.sql`,
`*_shared_groundwork_handoff_files_2.sql`, `*_shared_groundwork_handoff_scope.sql` and
`*_shared_groundwork_handoff_files_3.sql`, which works out each type's scopes once per check; read rules
`app_files_follow_groundwork` and, for named papers, `app_files_named_groundwork`):
- **Files named in a handoff** open to whoever sees that handoff at their role's scope (D-6, above),
  not only the person who takes it on; and to system owners. They are the payload's keys named
  `file_id`/`file_ids` or ending in `_file_id`/`_file_ids`, at any depth and in any letter case, and
  the evidence file recorded on it; they are listed in `app_handoff_files`. The sender names only a
  file it can already open (`file_not_yours`), and a value that is not a file id is refused
  (`handoff_invalid`).
- **Named papers travel too** (owner, 2026-11-10, D-4). A file is a named paper (restricted) by its
  document type: today national IDs, reservation forms, sales contracts, payment receipts, bank
  letters, leases, ownership deeds, invoices and owner statements, or when someone marks it so (the
  library shows these as «لأشخاص محددين» / “Named people”). A named paper listed in a handoff opens
  to whoever sees the handoff, **unless Legal or HR sent it**: theirs follow their own rules.
- **Legal's and HR's own papers stay theirs** (review R8-B-2). A file Legal or HR keeps never opens
  through any handoff (Legal's and HR's own included) or a bank verification, whoever names it. Their
  own checked functions and attach guards list each file they keep in `app_file_kept`
  (`app_private.file_keep(file, 'legal' | 'hr')`), and the groundwork's file rules skip it.
- **The evidence file of a bank verification** opens to holders of `finance.payees.bank`. A named
  paper opens this way only when its document type is bank letter (owner, 2026-11-10, D-7); an
  ordinary file always does. The document type is read when the file is opened, so changing the type
  of a file already used as bank evidence changes who opens it.
- **A handoff withdrawn or replaced before anyone took it on** (D-5): one withdrawn (sent by mistake,
  or refused outside the app) or replaced by a newer version before anyone accepted, answered, refused
  or recorded evidence on it no longer opens its files through that handoff; a newer version opens
  the files it names. Once someone has taken it on, answered, refused or recorded evidence on it, its
  files keep opening through it to whoever sees it.
- Call recordings never open this way.

A workspace that lets colleagues open its own files adds its own read rule in its own migration, in
the shape of `app_files_follow_property`.

## Slots in the shared files

Every new workspace has its own files in the shared areas, so no two workspace sessions edit the
same file:

| Shared file | Reads, per workspace |
| --- | --- |
| `src/App.tsx` | `src/pages/<Workspace>/routes.tsx` |
| `src/lib/access/pages.ts` | `src/lib/<workspace>/pageGrants.ts` |
| `src/lib/customPages.ts`, `src/components/layout/Header.tsx` | `src/lib/<workspace>/navigation.ts` |
| `scripts/product/check-access.mjs` | all of the above and `src/pages/<Workspace>/sections.ts` |
| `docs/workspaces-access.md`, `docs/files-access.md` | `docs/<workspace>.md`, sections "Access" and "Files" |

The workspaces are Procurement (`procurement`), Finance (`finance`), Legal (`legal`) and HR (`hr`).

## A refused record save says why (owner, 2026-11-10)

When the database refuses a record save (a permission, a rule, or the record file guard's
`file_not_yours`), the save is no longer queued as if offline and retried until it is dropped.
`isServerRefusal` in `src/stores/appStore.ts` tells a refusal (WS4xx except the version conflict
WS409 and the storm stop WS429, 42501, 22xxx, 23xxx, P0001) from a connection or server failure,
which still queues; the save ends as a terminal `hard_stop` carrying the database's message.
`saveConflictText` (`src/lib/parties/errors.ts`) words it for the person: a permission refusal,
an inactive account, the file guard, the database's own limits, a lost connection and the app's
own stops in Arabic and English; a rule's own sentence that has no words yet is kept, inside a
sentence in the person's language. Only a version conflict speaks of another user's edit. The
record form, its linked-record save, the record modal, bulk edit and the project page's website
tab use it. A save that changed nothing on the server leaves no trace: the row in memory and on
the device goes back to what it was (a refused new row is removed), the form keeps what was typed,
and auto-link while typing links nothing that was not created.

Known follow-ups, all older than this work except bulk edit's repeated subject, which came from 8601c51:
- Fixed 2026-11-10: a linked record created on Save (`src/pages/Records/utils/createMissingLinkedRecords.ts`,
  such as a new client from an appointment's phone) that is refused comes back as `failed`. The form
  does not save the record and says so, with the reason (`linkedCreateFailureText`). A linked record
  this Save created stays linked in the form for the next Save and is named (`linkedCreatedClause`),
  also when the record's own save is then refused or meets another user's change.
- Fixed 2026-11-10: a refused create while typing (`useAutoLink`) says why once. When bulk edit's
  saves are refused it shows one toast (`src/pages/Records/utils/bulkEditOutcome.ts`), counted in
  Arabic and English: when nothing went through it stays open with the values and the list shows no
  "0 updated"; the reason comes once after the count (`saveRefusalReason`; with several refused it is
  said to be the first one's), without the repeated subject from 8601c51; after a partly refused run
  the records that were not updated stay selected, and no reload (which would clear them) is asked for.
- Fixed 2026-11-10: the screens that said "edited elsewhere" for any conflict, showed the database's
  English or said "try again" word a failed save with `saveConflictText` or `saveRefusalReason`,
  among them the visit, appointment, lead intake, add-option, booking preferences and units inventory
  screens (which no longer announces a refused project option as added). The client option saves
  (`src/lib/matching/clientOptions.ts`) and the follow-up completion (`completeFollowup.ts`,
  `logInteractionCompletion.ts`) hand the store's outcome to the screen as `conflict`; a refused new
  option hands back no id; logging an interaction creates its task before cancelling the open one.
  The duplicate-key words say one already exists. `src/pages/refusedSaveWording.test.ts` keeps these
  screens from going back.
- Fixed 2026-11-10 (owner: "Yes, fix it there"): a new client created from an appointment's or a
  visit's typed phone was always refused by the sales rules (no first action). A lookup's
  create-if-missing now carries constants from the field's own settings,
  `auto_link_create_set_fields` beside `auto_link_create_copy_fields`
  (`src/pages/Records/utils/linkedCreate.ts`). The appointments and visits phone fields set
  `initial_action: 'none'` and a `creation_source` ('manual', 'walk_in_visit'), and copy the record's
  project into the client's `main_project_id`, as the visit form does (migrations
  `*_linked_create_set_fields.sql` and `*_linked_create_client_project.sql`, matched by the fields'
  settings; a value already there is kept). The Model Builder is closed, so until it reopens these
  settings change through migrations. The key is declared in `linkedCreate.ts` while
  `src/types/index.ts` is held by another session; move it into `ModelField` once that file is free.
  A typed phone that belongs to a client not in the person's list, and the appointment's project,
  client and date rules, are worded in both languages.
- Fixed 2026-11-10 (owner: "Yes, mark it required"): the appointment form asks for the project
  before Save, as the sales rules already require (migration `*_appointment_project_required.sql`,
  matched by the field's settings), so a phone-first appointment no longer creates its new client
  and then fails for a missing project.
- Open: `src/pages/Chats/components/ChatDetail.tsx` (claimed by another session),
  `src/pages/ProjectFinder/ProjectFinderPage.tsx` and `src/pages/Clients/components/tabs/ClientOptionsTab.tsx`
  say only "could not save" for a refused option change; each can word `res.conflict` with
  `saveConflictText`. `src/pages/Sales/components/AiApprovalsSection.tsx` shows the raw reason, but
  no screen uses it.
- Open: the store adds its own English toast on a version conflict and when saving is paused, and
  every toast leaves after 3 seconds, even a long error (`src/stores/appStore.ts`).
- Open: bulk edit keeps the values only when nothing went through. After a partly refused run the
  records not updated stay selected but their values must be typed again; when another user changed every
  selected record, reviewing their change means cancelling, which clears the values. "Apply again"
  right after such a conflict can meet the store's one re-read per record and stop saving in the tab
  (`appStore.ts`, `reachedReloadCap`); the modal could skip records whose re-read has not landed.
- Open: a client created on Save whose record is then refused keeps `initial_action: 'none'` and no
  task. The record form's message names it and the form keeps the link for the next Save, but if the
  person leaves, nobody is asked to contact it.
- Open (review R14): after a message that asks for a reload (the "same fields" stop, a version
  conflict, saving paused), the created-client sentence should only say the client was created;
  Arabic «أولهما» for two refusals; "A …" sentences keep their capital after the dash;
  QuickVisitModal does not name a client it created when the visit is then refused; the quick visit
  and appointment forms tell an offline save "not saved — try again"
  (`src/pages/Followups/components/QuickVisitModal.tsx`, `QuickAppointmentModal.tsx`).
- Open: the record form keeps no draft and the sidebar does not ask before leaving it, so an
  appointment typed and left to add a client in Sales → New client is lost.

## The shared files read each workspace's slot (owner, 2026-11-10)

`src/App.tsx` renders each workspace's routes, `src/lib/access/pages.ts` and
`src/lib/customPages.ts` spread its page grants and sidebar rows, `Header.tsx` reads its title,
and `scripts/product/check-access.mjs` (`WORKSPACE_SLOTS`) checks all of them and fails when a
slot is not wired in. `docs/workspaces-access.md` and `docs/files-access.md` point to each
workspace's own page.
