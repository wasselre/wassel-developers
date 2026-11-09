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
`bank_unverified`), so a second person checks them again before a payment can use them: neither
the person who entered the account nor the person whose change sent it back may verify it. An
account number also in use on another party is listed on both (`also_on_parties`). The person who entered an
account never verifies it (refusal `four_eyes_required`); verification may carry an evidence file
the verifier may attach.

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
| `proc_funding` | Procurement → Finance | `procurement.orders.view` | `finance.reservations.decide` | `procurement.orders.issue` |
| `proc_order_issued` | Procurement → Finance | `procurement.orders.view` | `finance.reservations.decide` | `procurement.orders.issue` |
| `proc_receipt` | Procurement → Finance | `procurement.orders.view` | `finance.bills.view` | `procurement.receiving.inspect` |
| `proc_legal` | Procurement → Legal | `procurement.orders.view` | `legal.agreements.view` | `procurement.orders.issue` |
| `legal_hold` | Legal → Finance | `legal.agreements.view` | `finance.bills.view` | `legal.clear` |
| `hr_terms_review` | HR → Legal | `hr.cases.manage` | `legal.agreements.view` | `hr.cases.manage` |
| `hr_access` | HR → Team & Access (Technical) | `hr.cases.manage` | `users.invite` (Technical) | `hr.cases.manage` |

The keys are the workspaces' own and arrive with their releases; until a key exists only system
owners hold it. A workspace may add types in its own migration.

Rules:

- **Only the two sides see a handoff**: holders of the sender's key or the receiver's key, and
  system owners. To anyone else `app_handoff_get` answers `not_found`.
- **A source changes, its version changes.** The same version with other content is refused
  (`handoff_payload_changed`); a newer version supersedes earlier ones still open or accepted.
  An answered handoff stays answered; the receiver settles what its answer made (a reservation,
  a request) when the newer version arrives.
- **Only the receiver takes on, answers or refuses** (`permission_required` for anyone else), and
  never the person who sent it, even holding both keys (`own_handoff`; a system owner may). A
  handoff tells screens `can.answer`, so the sender never sees an Answer button. An answer may be updated
  as the receiver's record moves on (matched, then paid); each update is an event. A refused,
  withdrawn or superseded handoff is closed.
- **Receiver switched off**: the receiving workspace does not act in the app (`receiver_off`);
  instead a holder of the type's evidence key records the date, what was seen and optionally a
  file (`app_handoff_record_evidence`). The date may be up to a year before the handoff (an
  emailed approval can come first), never later than today. The caller is the named person. Evidence
  settles the handoff; a later answer cannot overwrite it. While the receiver is on, evidence is
  refused (`receiver_on`).
- **Keep sensitive content out of the payload** (employment terms, legal advice, salaries): pass
  ids and versions, and let the receiver read the content through its own checked function.

Internal functions for the workspaces' own checked functions (not callable from browsers):
`app_private.handoff_open(type, source_table, source_id, source_version, payload)`,
`handoff_accept(id, target_table, target_id)`, `handoff_answer(id, outcome, answer, target_table,
target_id)`, `handoff_refuse(id, code, reason)`, `handoff_withdraw(id, reason)`. Browser functions:
`app_handoffs_list(kind, direction, statuses, limit)`, `app_handoff_get(id)` (with its events),
`app_handoff_record_evidence(id, date, note, file)`. Client: `src/lib/handoffs/api.ts`.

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

## Known limits (open owner decisions, 2026-11-09)

- **A refused record save is shown wrongly.** When the database refuses a record save, the record
  screens do not show the refusal: for Sales records the form says the record "was just edited by
  another user"; for other records the save is queued as if offline and dropped after five retries
  (`src/stores/appStore.ts`, record save). This holds for every server refusal, and the record
  file guard above (`file_not_yours`) is one more. It is rare for the guard: file pickers offer only
  files the person can open, and uploaders and system owners pass. It can still happen with a save
  queued offline after the person lost access to a file, an import run by a person, or a stale
  device copy. The fix belongs in `appStore.ts`, reserved by another session; it waits for the
  owner. No workspace screen should save file fields outside the pickers until it is fixed.
- **The shared files are not wired yet.** The workspaces' slot files exist, but `src/App.tsx`,
  `src/lib/access/pages.ts`, `src/lib/customPages.ts`, `scripts/product/check-access.mjs` and the
  shared docs do not read them yet (other sessions hold those files); `docs/files-access.md` still
  lists the gap this guard closes.
