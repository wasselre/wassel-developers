# Property management

Owner decision, 2026-11-02: build the whole of property management from the build plan (the Claude Doc "Build plan: Wassel for Developers and property management", https://claude.ai/artifact/V96Wa1VmhdjtQpuu5wd1Fz). It is a new workspace kind, `property`, for a company that manages units for their owners: owners, tenants, leases, inspections, repairs, deposits and, once an accountant has set the rules, rent and owner money. The research behind it is in [`research/property-management-competitor-inspection-2026-11-02.md`](research/property-management-competitor-inspection-2026-11-02.md), and Codex's first plan, which placed it in the CRM, is kept in [`specs/property-management-build-plan.md`](specs/property-management-build-plan.md) for its acceptance scenarios.

Migrations, in order:

| File | Stage |
| --- | --- |
| `20261103100000_property_management_foundations.sql` | The workspace kind, 32 `pm.*` permissions, roles, settings, people, buildings, managed units, ownership, agreements, the change log, file links and import keys |
| `20261103100100_property_management_portfolio.sql` | 1, the portfolio: reads and writes for people, buildings, units, ownership and agreements; the rental states and what blocks them |
| `20261103100200_property_management_leasing.sql` | 2, leasing: enquiries, viewings, applications, lease versions, inspections, the portfolio import, and the buyer assistant's `property_contact` reason |
| `20261103100300_property_management_money.sql` | 3, rent and owner money, **switched off** |
| `20261103100400_property_management_maintenance.sql` | 4, repairs with versioned quotes and approval limits, and deposits at move-out |
| `20261103100500_property_management_ejar_portals.sql` | 5, the Ejar ledger (manual), 6, the owner, tenant and contractor portals, and the Today page |

All six are additive and backward compatible. Every table has row security on and no grants: browsers read and write only through the `app_pm_*` functions, which check the permission and the caller's scope, write to `app_pm_log` (append-only), and refuse with a stable code before a colon (`unit_not_found: …`) and a `WS4xx` SQLSTATE. `src/lib/propertyManagement/labels.ts` (`pmError`) words every refusal in Arabic and English.

## Status and what waits

| Piece | State | Waits on |
| --- | --- | --- |
| Workspace, portfolio, leasing, inspections, import, maintenance, Today | Released on 3 November 2026 to `main` and the test company (release `20261103-pm-00453f0`, the six migrations). The live write run below passed there as the system owner and kept nothing | Mena, through the staged rollout. The property workspace has its nine roles and no members until the owner adds people |
| Rent and owner money | Built, **off** (`rent_enabled` false) | An accountant's posting rules. The switch refuses to turn on without `rent_rules_note` naming who approved them |
| Ejar | A ledger of steps people take on Ejar's own site (`ejar_mode` `manual`); the connector mode refuses | Ejar's answer on how a system joins its integration programme. The owner sent the enquiry on 3 November 2026 (draft: Claude Doc "Ejar integration enquiry (draft)", https://claude.ai/artifact/48wUbn7ngiuHXkxwXC4AfA) |
| Owner, tenant and contractor portals | Built, all three **off** | Statements and dues also need rent on. Files are not shown in the portals until file access follows role scopes |
| Routes and page grants | Three routes in `src/App.tsx`, thirteen entries in `src/lib/access/pages.ts` | Released with the owner's approval on 3 November 2026 (both files were claimed by other sessions when this was built) |

## Model

| Area | Tables | Notes |
| --- | --- | --- |
| People | `app_pm_parties` | One record per person or company. They can be owner, tenant, contractor and a Sales buyer at once; their roles come from what they are linked to. Phone and identity number are unique. A link to a Sales client is made only when the caller sees that client. |
| Property | `app_pm_buildings`, `app_pm_units` | A managed unit is the property layer over a developer's unit (read, never written: its sales status `unit_status` never changes) or a unit of its own. Four rental states live here: occupancy, lease, readiness and marketing, plus who holds the keys. |
| Ownership | `app_pm_ownership` | Shares with effective dates; on any day they add up to 100 percent or less. |
| Agreements | `app_pm_agreements`, `app_pm_agreement_units`, `app_pm_agreement_terms` | Terms (fee basis and amount, VAT on the fee, whether the office may market, sign leases and collect rent, the repair limit and a reserve) are effective-dated rows approved before they apply, so a fee change never rewrites what an earlier receipt was charged. Two active agreements never cover one unit. |
| Leasing | `app_pm_enquiries`, `app_pm_viewings`, `app_pm_applications`, `app_pm_leases`, `app_pm_lease_parties`, `app_pm_lease_versions` | An amendment is a new version; the agreed one is kept and marked superseded. |
| Inspections | `app_pm_inspection_templates`, `app_pm_inspections` | Versioned checklists; every company starts with move-in, move-out and routine templates. |
| Money (off) | `app_pm_accounts`, `app_pm_periods`, `app_pm_journals`, `app_pm_journal_lines`, `app_pm_dues`, `app_pm_receipts`, `app_pm_allocations`, `app_pm_fees`, `app_pm_promises`, `app_pm_disputes`, `app_pm_bills`, `app_pm_bill_parts`, `app_pm_bill_payments`, `app_pm_settlements`, `app_pm_openings`, `app_pm_statements` | Double entry; posted entries never change. |
| Maintenance | `app_pm_requests`, `app_pm_quotes`, `app_pm_deposit_settlements` | |
| Ejar | `app_pm_ejar_capabilities`, `app_pm_ejar_operations`, `app_pm_ejar_events` | |
| Records | `app_pm_log`, `app_pm_files`, `app_pm_imports`, `app_pm_source_keys` | The log cannot be changed. Source keys make a repeated import add nothing twice. |

## Permissions and roles

Every key is in `app_permission_catalog` with both labels and is changed per role in the workspace's Roles settings. Scoped keys let a role pick own, team or all. "Own" means rows assigned to the person or on units they manage (`manager_user_id`); "team" adds their team's (`app_private.pm_sees`).

| Key | Scoped | Opens |
| --- | --- | --- |
| `pm.today.view` | yes | The Today page |
| `pm.properties.view` | yes | Buildings and units |
| `pm.properties.manage` | | Add and edit buildings and units, and assign their managers |
| `pm.states.manage` | | Correct a unit's occupancy, readiness or keys, with a reason |
| `pm.marketing.approve` | | Approve, publish, pause or withdraw a unit for rent |
| `pm.parties.view` | yes | Owners, tenants and contractors |
| `pm.parties.manage` | | Add and edit people and link them to Sales clients |
| `pm.parties.identity` | | See identity numbers (hidden otherwise) |
| `pm.ownership.manage` | | Record ownership and changes of ownership |
| `pm.agreements.view` | yes | Management agreements |
| `pm.agreements.manage` | | Draft agreements and their terms |
| `pm.agreements.approve` | | Approve agreements and fee changes |
| `pm.leasing.view` | yes | Enquiries, viewings, applications, leases, and the Ejar page |
| `pm.leasing.manage` | | Work enquiries, viewings, applications and lease drafts |
| `pm.leases.approve` | | Approve lease versions, start and end leases |
| `pm.ejar.record` | | Type an Ejar contract number and record Ejar steps |
| `pm.inspections.manage` | | Carry out move-in, move-out and routine inspections |
| `pm.rent.view` | yes | Rent dues, receipts and balances |
| `pm.rent.record` | | Record receipts, promises to pay and disputes |
| `pm.rent.verify` | | Verify or reject receipts |
| `pm.finance.view` | | Owner statements, journals and reconciliation |
| `pm.finance.manage` | | Post bills, shared costs and adjustments, and close months |
| `pm.finance.settle` | | Record settlements paid to owners |
| `pm.maintenance.view` | yes | Repair requests |
| `pm.maintenance.manage` | | Create, assign and complete requests and record quotes |
| `pm.maintenance.approve` | | Approve quotes within the office's limit |
| `pm.import` | | Import a portfolio |
| `pm.history.view` | | The change history |
| `pm.settings` | | Property management settings, including the money and portal switches |
| `pm.portal.owner`, `pm.portal.tenant`, `pm.portal.contractor` | | The portal for that kind of outside person |

Roles, seeded by the foundations migration:

| Role | Holds |
| --- | --- |
| Manager | Every key except the portal keys, at all |
| Property manager | Its own units' Today, properties, people, agreements, leasing, rent and maintenance; may manage states, people, ownership, agreement drafts, leasing, Ejar steps, inspections, receipts and repairs, and see the history |
| Leasing agent | Today and leasing (own), every unit, people; works enquiries to lease drafts and inspections |
| Maintenance coordinator | Today, units, people and repairs (all); manages repairs and inspections |
| Accountant | Today, units, people with identity numbers, agreements, rent, finance (all); records and verifies receipts, posts, settles |
| Member (default role) | Nothing, so a portal account or a newcomer never sees the workspace |
| Owner, Tenant, Contractor (portal) | Their one portal key |

No working role holds an approval key: `pm.agreements.approve`, `pm.leases.approve`, `pm.marketing.approve` and `pm.maintenance.approve` stay with the Manager until the owner gives them to a role.

## Settings

`app_workspaces.settings->'property'` over the product defaults (`app_private.pm_settings()`):

```json
{"rent_enabled": false, "rent_rules_note": "", "portals": {"owner": false, "tenant": false, "contractor": false},
 "ejar_mode": "manual", "reminder_days": [3, 0], "lease_notice_days": 60, "agreement_notice_days": 60}
```

`app_pm_settings_save` needs `pm.settings` and logs the change. It saves only `rent_enabled`, `rent_rules_note`, `portals`, `reminder_days`, `lease_notice_days` and `agreement_notice_days`, and refuses `rent_enabled: true` until `rent_rules_note` (at least 20 characters) says who approved the posting rules and when. `ejar_mode` is not editable: an Ejar step recorded in `connector` mode is refused with `ejar_connector_unavailable`. An open Ejar step is stale after 24 hours (`ejar_stale_hours`, read from the settings but not yet editable on screen).

## Rules

- **Rental states change only by a recorded step.** `app_private.pm_state_blockers` names what stops a unit becoming ready, approved or published: occupancy not vacant or unknown, a lease still running, keys not returned, a move-out still open or its inspection missing, an open repair that blocks letting, no owner, manager or agreement, or no authority to market. The screens word each code (`state_blocked`). Ending a lease changes no other state (PM22). The tenant handing back the keys makes the unit vacant; a completed move-out inspection sets its readiness. A correction by hand needs `pm.states.manage` and a reason.
- **Marketing a unit needs authority.** It is approved only under agreement terms that let the office market it (`can_market`), and published only when ready. Nothing here publishes to the public website.
- **Leasing reuses what is known.** An enquiry (website, WhatsApp, a call or a Sales client) carries its unit and person into the viewing, application and lease draft. Two leases never hold one unit on the same day (`pm_lock_unit` serialises the check). A lease version is drafted, submitted and approved, and approved only under an agreement that lets the office sign.
- **Inspections are checked in the database.** Move-in needs a completed move-in inspection. An inspection completes only when every required item has its condition, reading and photo (`app_private.pm_inspection_missing`), however it is called (PM10). A template change is a new version; a running inspection keeps the one it started with.
- **The Ejar number is typed, never confirmed.** A named person with `pm.ejar.record` types it, and it is kept as typed (`ejar_source` `typed`). With no connection, the Ejar page records each step taken on Ejar's own site: one live operation per lease and kind, an `unknown` outcome blocks a new submission until someone records what Ejar shows (PM13), and an open step not checked for 24 hours is flagged (PM14). Every operation in the capability matrix starts "awaiting confirmation"; only `pm.settings` changes it, citing a source.
- **Money, when switched on.** Rent accrues when due, split between owners by their shares that day (PM08). A receipt is evidence until someone with `pm.rent.verify` verifies it; verifying allocates it oldest first, moves the tenant's balance and charges the fee under the terms in force on the day received (PM05). Rent the owner took in their own bank moves the balances with no cash at the office (PM21). Every journal balances; a correction is a reversing entry (PM18). Request ids and external payment keys are unique, so a retry or a repeated bank line makes one receipt (PM03, PM19). Supplier bills are owed when posted and paid separately (PM06); shared costs split exactly with their basis and denominator stored (PM07). A closed month refuses entries dated in it until reopened with a reason (PM20). Reconciliation reads every row and fails when the tenant ledger and the journals disagree (PM16, PM17). Settlements and opening balances need a second person. Nothing moves money: a settlement records a payment the company made from its own bank. These rules are a proposal for the accountant to confirm or change.
- **Repairs.** The office approves a quote up to the agreement's repair limit; above it the owner's approval is recorded with its evidence. A changed quote is a new version that needs its own approval (PM09). An emergency may pass the limit only with a written reason. Completion needs an "after" photo and a note, and completing is not paying: the supplier bill (money on) comes from the approved quote and cannot exceed it.
- **Deposits.** Each deduction names its reason and evidence, a second person approves, a disputed deposit stays held, and nothing is forfeited by a timer (PM11). Settling moves deductions to the owners. Deposits belong to rent and owner money: the amount held comes from the rent ledger (`pm_deposit_held`), so the list and every deposit step refuse with `rent_off` until money is on.
- **The buyer assistant leaves property contacts alone.** `wa_agent_block` gains the reason `property_contact` for a tenant, owner or rental enquirer, and `wa_agent_followup_tick` stops their follow-ups (PM15). Nothing changes for anyone else.
- **Portals.** A portal needs the person's sign-in linked to their record (`app_pm_portal_link`), the portal role, and that portal switched on. Linking refuses anyone with staff access elsewhere and marks the person removed from other workspaces, so no default role reaches them. Owner A never reaches owner B's units, requests, quotes or statements, even by guessing ids (PM12).
- **Imports.** `app_pm_import_preview` → `app_pm_import_apply` → `app_pm_import_revert`. Preview first; a file with errors is refused; a repeated row adds nothing (source keys); an import is undone only while nothing has been done to what it made. Columns: `IMPORT_COLUMNS` in `src/lib/propertyManagement/csv.ts`.

## Screens

`/property-management/:section` (`src/pages/PropertyManagement/`), one sidebar row. Sections: Today, Properties, People, Management agreements, Leasing and leases, Rent, Finance, Maintenance, Ejar, Import, Settings. Each opens by its own key (`pm_*` in `PAGE_GRANTS`) and shows only the actions the role holds. `/property-portal` is the portal. Rent and Finance say they are off until the switch is on.

Every screen reads and writes through `PmApi` (`src/lib/propertyManagement/api.ts`), one RPC per method, provided by `PmApiContext`. The preview, `property-management-preview.html` (`src/dev/propertyManagementPreview.tsx`), injects an in-memory API with synthetic data; `?section=`, `?lang=ar|en` and `?rent=0|1` switch what it shows.

## Checks

```powershell
node scripts/test-property-management-database.mjs   # 48 checks on PGlite, PM01 to PM22 included
npx vitest run src/lib/propertyManagement            # labels, refusals, CSV parsing
node scripts/verify.mjs --full
```

On 2026-11-03 the 48 database checks and every repo check passed except `npm audit`, which reports a moderate `minimatch` advisory through `exceljs` that predates this branch. Every section was walked at 375 px in Arabic and English with money on and off: no overflow, no raw codes. A read-only check the same day on the test company (`wd-test`) and Mena (`wd-mena`): the two functions the leasing migration patches (`wa_agent_block`, `wa_agent_followup_tick`) are byte-identical there to the test chain's (same `pg_get_functiondef` md5), each patch text occurs exactly once, the access helpers exist, and no `property` kind, `app_pm_*` object or `pm.*` key exists yet. Then all six migrations ran on the test company in one transaction that ends in a deliberate error, followed by a smoke run as its system owner through the public functions (a building, a unit, an owner, a tenant and a contractor, ownership, an approved agreement, unit states, a lease drafted, approved and given an Ejar number, an enquiry, a repair with an approved quote, an import applied and undone, and every read). It reported 41 tables, 45 public functions, 32 keys and 9 roles; both assistant functions patched; rent, finance, deposits and reminders refusing `rent_off`; the portal `portal_closed`; and the rent switch `rent_rules_required`. A read afterwards found nothing kept and both shared functions unchanged.

At the release the same day the six migrations were applied to the test company for good (about 2 seconds each; 219 files recorded, none pending), the live role checks passed 4 of 4 (every new table has row security), and the same smoke run, as the system owner and rolled back, gave the same result. A read afterwards found no units, people, leases or log rows kept.

## Known follow-ups

- Files now follow the rows they hang on, for staff and for open portals, and the portal page lists them under "My files" (2026-11-03, `docs/files-access.md`). A property manager cannot attach files to a unit (that needs `pm.properties.manage`, held by the workspace's manager): decide whether they should.
- The Ejar connector, once Ejar answers; until then `ejar_mode` stays `manual`.
- Turn money on only with the accountant's written rules in `rent_rules_note`.
- Reminders (`app_pm_reminders`) list who is due; nothing sends them yet.
