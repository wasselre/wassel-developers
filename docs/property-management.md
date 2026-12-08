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
| `20261110110000_pm_fixes_intake.sql` | Fixes, part 1 (November 2026): search before creating, safe retries, a unit always has someone in charge, a sold unit's buyer as owner, one bill per repair, the assignee opens their repair. See "Fixes of November 2026" below |
| `20261111140200_pm_fixes_r9.sql` | Fixes, part 1, corrections from the post-release reviews (R9): edits and moves are searched like additions, every way a bill opens is checked, and Finance lists posted bills left on cancelled repairs |
| `20261111160000_pm_routing.sql` | Fixes, part 2: who pays routes a repair (Procurement, Finance, the warranty or the tenant), contractors on the shared supplier list, Legal's review of an agreement, and a new repair's request key. See "Part 2" under "Fixes of November 2026" |
| `20261111164000_pm_fixes_r21.sql` | Fixes, part 2, corrections from the post-release reviews (R21): cancelling a repair takes its handoffs with it, a handoff Procurement or Finance acted on is undone there, both ways start from an approved quote, and Legal's clearance covers the terms. See "Corrections after release (R21)" |
| `20261111168000_pm_fixes_r24.sql` | Fixes, part 2, corrections from the recheck (R24): a repair Procurement ordered or whose bill Finance approved stays and is completed, a refused review is sent again, resends compare the whole content, and Legal sees the terms. See "Corrections after release (R24)" |
| `20261111170000_pm_fixes_r27.sql` | Fixes, part 2, the owner's last small round (R27, on the final recheck R26): a cancelled Procurement request is never "committed", Finance's committed refusal names the bill, withdrawing a handoff already settled is done, and the terms note for Legal keeps each line's direction. See "Last round (R27)" |

All of them are additive and backward compatible. Every table has row security on and no grants: browsers read and write only through the `app_pm_*` functions, which check the permission and the caller's scope, write to `app_pm_log` (append-only), and refuse with a stable code before a colon (`unit_not_found: …`) and a `WS4xx` SQLSTATE. `src/lib/propertyManagement/labels.ts` (`pmError`) words every refusal in Arabic and English.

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
| `pm.repairs.route` | | Send a repair the company pays to Procurement or Finance, and withdraw it (part 2) |
| `pm.warranty.manage` | | Record a repair's warranty claim and the warranty's answer (part 2) |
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

## Fixes of November 2026

The owner approved the business workspace build on 9 November 2026 (build plan https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "Property Management"). Part 1 fixes what the review of the live workspace found; it needs nothing from the other workspaces and works with money on or off. No new permission: each step is checked by the key that already decides it.

| Fix | What happens | Where |
| --- | --- | --- |
| Search before creating | Before a new building, or a new unit in no inventory, is saved, the form lists what it may repeat (`app_pm_property_matches`): the same building number (in the same city when both name one), the same name in the same district (when both name one), the same unit number in the same building, the same unit name in the same building. Names and numbers are compared loosely (`pm_norm`: case, alef and yaa forms, taa marbuta, Arabic digits, marks and spacing do not count). One the person may not open is counted, not named. Saving anyway needs a reason of at least 3 characters (`duplicate_reason`), kept in the history as `created_despite_matches`; without one the save is refused `possible_duplicate`. Creates take a workspace lock, so two people adding the same building at once meet each other. | `app_pm_property_action` `building_save`, `unit_save`; `BuildingForm`, `UnitForm` |
| Saving is safe to retry | Building and unit saves, and adding a buyer as owner, carry a `request_key` of 8 to 80 characters (`requestKey()`; a longer or shorter key is refused `request_key`, never cut); a repeat by the same person returns the first result with `repeated: true` (`app_pm_request_keys`). Someone else's key is refused `request_key_used`. A refused save keeps nothing, so a retry after a refusal saves normally. When a unit saves but adding its buyer fails, the form says the unit is saved and where to add the owner. | `app_private.pm_key_seen`, `pm_key_keep` |
| A unit always has someone in charge | A unit whose own manager and building's manager are both empty is saved only with `confirm_no_manager: true` (refusal `unit_no_manager`). On the first press the form shows, together with any likely duplicates, who will see it (`app_pm_unit_viewers`): the people whose role shows every unit (`pm.properties.view` at all) and the system owners, or "everyone" when the default role shows every unit, and tells someone who will not see it themselves (`you_see`). A building the person cannot open, and anyone outside property staff, are not named. The confirmation is logged (`no_manager_confirmed`). The unit's "Who is in charge" section sets its manager and building later (`unit_assign`, `pm.properties.manage`, the same confirmation, logged `unit_assigned`). Only property staff (`app_private.pm_is_staff`) run a building or a unit, whichever form saves it (`manager_not_staff`), and the manager pickers (`app_pm_staff`) offer exactly them. Taking a building's manager away when its units have none of their own needs the same confirmation. Imports keep their own path. | `unit_save`, `unit_assign`, `building_save`; `NoManagerNotice`, `AssignForm` |
| A sold unit's buyer is offered as the owner | For a developer's unit, `app_pm_sold_buyer` reads the client on its latest sold reservation in Sales (`reservation_status = 'sold'`), and names them only to someone who sees that client in Sales (`sales_client_scope(…, 'clients.view')`); anyone else learns that a buyer is recorded. It also says who in People already has the buyer's phone (`phone_match`), the owners recorded from the sale day (`owners`, `free_share`) and the day the share starts (`from`: the sale day in Riyadh, else today). `buyer_owner_add` (needs `pm.ownership.manage`, and `pm.parties.manage` when a person record must be made) finds the person linked to that client, else asks: someone already on file with the phone (named only to someone who may see them in People) is linked only when the user says it is the buyer (`phone_match: "same"`; refused `buyer_phone_linked` when they belong to another Sales client), otherwise the buyer's record is made without that phone (`"different"`); without an answer it is refused `buyer_phone_on_file`. With `end_current` the owners still open end the day before the buyer's share starts (a resale, or the developer still recorded as owner); an ownership whose recorded end already falls after the sale is left as it is and refused `ownership_ends_after_sale`, to be corrected by hand. The share (the free share, else 100) and its start day are shown to confirm; a future day is refused. Repeating it adds nothing. The unit form offers it when a sold unit is linked; the unit's Owners section offers it while the buyer is not an owner. | `buyer_owner_add`; `BuyerOffer`, `BuyerFields` |
| One bill per repair | A repair has at most one bill owed (draft or posted) at a time (`app_pm_bills_one_open`, refusal `bill_open_exists`); the repair shows the open bill instead of offering another. A new bill defaults to what is left of the approved quote. Every bill naming a repair, however it is made, is checked when it is made and again when it is posted: the repair's bills that are not cancelled never come to more than the approved quote (`bill_over_approved`, trigger `app_pm_bills_request_guard`), and none is made or posted while no quote is approved (`quote_not_approved`). A new quote, or the approval of one, below what is already billed is refused (`quote_below_billed`). A repair billed in full is refused `repair_billed`. The bill is Finance's step: `pm.finance.manage` alone makes it, also for a completed or closed repair (an invoice often comes later), from the repair or from Finance's "Repairs to bill" list (`app_pm_repairs_to_bill`, finished work first, each marked whether the work is done). Cancelling a repair cancels its draft bill with it; a posted bill is owed already, so the repair is cancelled all the same and the screen says Finance corrects that bill with an adjustment (`posted_bills`); no bill is made or posted for a cancelled repair. The repair shows its bills to whoever holds `pm.finance.view` or `pm.finance.manage`. Before the index is made, the migration stops with `pm_fixes_open_bills` if any repair already has two open bills. | `bill_from_request`; `RequestPanel`, `RepairsToBill` |
| The assigned person opens their repair | Rule 2 of `docs/workspaces-access.md`: the person a repair is assigned to opens it (`pm_request_visible`), sees its files (`pm_entity_visible`), finds it under "Repairs assigned to you" on the Today page, adds the after photo and completes it (not while a quote waits for approval), without `pm.maintenance.view` or `pm.maintenance.manage`. They see the work and its price, not the office's limit or who approved it and how. Only property staff are assigned (`app_private.pm_is_staff`: a system owner, or an active member with a working role that opens Today; refusal `assignee_not_staff`), the picker lists the same people (`app_pm_assignees`), and someone who leaves the workspace no longer opens it. Every other action keeps its key. Someone neither assigned nor holding the key is refused as before; the scope rules for everyone else are unchanged. | `app_pm_request`, `app_pm_maintenance` (`assigned: "me"`), `app_pm_maintenance_action` `photo_link`, `complete`; `TodayPage` |

**Corrections after release (R9, 2026-11-10).** An edit or a move is searched like an addition: a building whose number, name, district or city changes, a unit whose building, number or name changes, and a unit moved into a building (`unit_assign`) show what they may repeat and need a reason to go ahead (logged `changed_despite_matches`); a form that meets a duplicate someone saved meanwhile searches again and asks for the reason instead of refusing over and over. A new quote replaces the old one and is the repair's whole price, so it is never less than what is already billed; the quote form says so, and the refusals show the amounts. The bill guard also checks a cancelled bill opened again and a bill written already paid. Posted bills still owed on a cancelled repair are listed on Finance (`app_pm_cancelled_repair_bills`, `pm.finance.view` or `pm.finance.manage`) to be corrected with an adjustment. Every action the property history records has words (`historyWord`), and the sentences the database stores in English (a resale's end of ownership, a bill cancelled with its repair) read in Arabic on Arabic screens (`storedText`). The Finance tab, its page and the repair screens' link to it read «مالية الأملاك» / "Property finance", so they are not mistaken for the Finance workspace (UI-6).

### Part 2: where a repair goes, shared contractors and Legal's review

Built on 10 November 2026 on the shared groundwork (handoffs and the shared party list, `docs/shared-groundwork.md`). Two new keys, `pm.repairs.route` and `pm.warranty.manage`, seeded `all` to the Manager and the Maintenance coordinator, who held the repair keys before; the owner moves them per role in Roles.

| Fix | What happens | Where |
| --- | --- | --- |
| Who pays routes the repair | The owner's and the tenant's repairs keep the quote, approval and owners'-bill path above. The company's (`cost_bearer` `office`) go out one way only: to Procurement to buy (`send_buying`, handoff `pm_repair_buying`: unit, project, building, scope, need-by day, and the approved cost when there is one) or, once a quote is approved, to Finance to pay the contractor (`send_cost`, handoff `pm_repair_cost`: the contractor's shared party, the amount as `{before_vat, vat_rate, vat, total}` worked out by the database from the approved quote and whether it includes VAT, the repair's files and the quote's version). Sending again returns the same handoff (`repeated`); a newer approved quote is a new version that replaces an older one still waiting. Every `pm_repair_cost` names the repair as `repair_id`, equal to the handoff's source, in each version: Finance keeps one live bill per repair on that key and corrects its bill rather than make a second (Finance's R17-B-6). An answered cost handoff (billed by Finance) cannot be withdrawn, so who pays stays fixed once Finance has billed it. The other way is refused while one is live (`repair_routed`), an owner- or tenant-paid repair is refused (`not_company_paid`), and a company-paid repair is never billed here (`cost_bearer`), so no repair is billed on both paths (R9-B-6). The sender withdraws with a reason (`withdraw`), also when it was refused outside the app. Who pays is fixed while the repair is routed (`repair_routed`), while a warranty claim stands (`warranty_claim_open`), and once the owners' account is billed (`bearer_billed`). | `app_pm_route_action`, `app_pm_request_routing`; `RoutingSection` in `MaintenancePage` |
| Outside evidence while the receiver is not set up | Where Procurement, Finance or Legal is not set up (on the test company all three are, so this path and D-2 are dormant there), each handoff waits for evidence: a colleague of the sender holding the type's evidence key (`pm.repairs.route`) records the date, what happened and an optional proof file (`app_handoff_record_evidence`; never the sender, `evidence_by_sender`). The panel shows the receiver's state, the evidence form only where the handoff itself allows it (`can.record_evidence`), the handoff's history, and the request and order numbers that come back to everyone who sees the repair. | `HandoffList` in `parts.tsx` |
| Warranty claims | A repair on the warranty records its claim against the contractor, the developer or the supplier, with their reference and date (`open`, one live claim per repair), the warranty's answer (`answer`: covered, or refused with its reason) and, once fixed under it, `close`. While the claim stands the repair is not billed and who pays does not change; once refused, the repair takes the ordinary path. | `app_pm_warranty_action`, `app_pm_warranty_claims`; `WarrantyClaim`, `WarrantyAnswer` |
| A tenant-paid repair is charged to the tenant | Billed through the owners' account like an owner's repair, then charged once to the tenant's running lease as a `service` due that pays back the owners' account (`charge_tenant`: `pm.finance.manage`, money on, up to what was billed, `charge_over`; one per repair, `app_pm_dues.request_id`). | `app_pm_maintenance_action` `charge_tenant`; `ChargeForm` |
| Contractors on the shared supplier list | A contractor is linked to its party on the shared list (`app_pm_contractor_link`, `app_pm_parties.party_id`) by someone who holds `pm.parties.manage` and may read that list (`party_reader`: Procurement's supplier keys or Finance's payee keys); `can_link_shared` tells the screen. Everyone who sees the contractor sees the linked name; the CR and VAT numbers only the list's readers. The cost goes to Finance only for a linked contractor (`contractor_not_linked`). | `SharedLink` in `PeoplePage` |
| Legal reviews an agreement | `pm.agreements.manage` sends the exact version to Legal (`app_pm_agreement_review_action` `send`, handoff `pm_agreement_review`: ids, version, number, owner, dates, files and the latest terms; Legal reads the rest itself) and withdraws it with a reason. Once sent, activating waits for Legal's answer on that version (`legal_review_open`), refuses a version changed since (`legal_review_stale`) and Legal's `changes_required` (`legal_changes_required`), and, when Legal's answer was recorded as outside evidence, refuses the person who recorded it (`evidence_recorder`, owner decision D-2: the evidence key is `pm.agreements.approve`). An agreement never sent to Legal is activated as before. The answer words follow Legal's own: cleared, cleared with conditions, changes required. | trigger `app_pm_agreements_legal_gate`, `app_pm_agreement_review`; `LegalReviewSection` in `AgreementsPage` |
| A new repair is safe to retry | `request_save` for a new repair carries a `request_key` (one per opening of the form): a repeat by the same person returns the first repair (`repeated`), someone else's key is refused `request_key_used` (R9-B-5). | `app_private.pm_request_create` |
| A posted bill on a cancelled repair is corrected (R13-B-1) | Property finance corrects it in one step (`app_pm_bill_correct`, `pm.finance.manage`, money on, a reason of at least 3 letters): the bill's own entry is reversed (`pm_reverse`: the owners' account gets the amount back and the supplier is owed nothing), the bill is marked corrected (`corrected_at`, `correction_journal_id`, logged `bill_corrected`) and leaves the list to correct; corrected ones stay listed apart for 90 days. A corrected bill is not paid or changed afterwards (trigger `app_pm_bills_corrected_guard`, `bill_corrected`). A bill already partly paid is refused (`bill_partly_paid`, with the amount paid): money went to the supplier, so it is settled with them first. | `CancelledRepairBills`, `CorrectForm` in `FinancePage` |
| Finished work takes a new quote only once reopened (R13-B-2) | `quote_add` on a completed repair is refused (`request_state`), as on a closed one, so the reopen's reason, history and cleared completion are never skipped. | `app_pm_maintenance_action` |

The parent's recheck of R9 (round R13) also brought small screen fixes into part 2: a dropdown whose current contractor, assignee or manager is no longer listed shows that person, marked and not choosable again, instead of the first choice (R13-U-1); the assignee's note says the repair "is recorded as done" and names a cancelled repair as cancelled (R13-U-2); «أُنشئت فاتورة المورد» and «عُرضت معاينة الاستيراد» (R13-U-3); a reason of spaces does not count on the screen, as on the server (R13-B-3); a repair's open bill says a posted one is paid, never cancelled, and that a bill no longer owed is corrected once the repair is cancelled (R13-B-4; Property finance has no adjustment screen, so the correction is the reversal above). Part 2 keeps that naming: its repair screens say "Property finance" for Property Management's own ledger (the tab and page renamed with R9, UI-6) and "Finance" only for the Finance workspace a company-paid cost goes to.

**Corrections after release (R21, 2026-11-10).** The parent's three reviews of 4062de1 (release PASS; UI and business PASS WITH FINDINGS) brought these into `20261111164000_pm_fixes_r21.sql`:

| Fix | What happens | Where |
| --- | --- | --- |
| Cancelling a routed repair (R21-B-1) | `cancel` takes what went to Procurement or Finance with it. A handoff still waiting is withdrawn with the cancel's reason ("Repair cancelled: …"); that takes `pm.repairs.route`, so someone without it is refused `route_withdraw_key`. One Procurement or Finance already acted on (its request or bill still stands) refuses the cancel with `route_acted_on`, naming the request number, until it is cancelled there. One recorded as done outside the app stays as a record. The answer counts what was withdrawn (`withdrawn`) and what was done outside (`outside`), and the screen says so. | `app_pm_maintenance_action` `cancel` |
| A handoff already acted on (R21-B-2) | A routed handoff holds the repair while it waits, and once answered until Procurement or Finance cancels or rejects what it made: its target, a request in `app_proc_requests` or a bill in `app_fin_bills`, read by name (`pm_handoff_target_status`, `pm_route_live`). Withdrawing it, changing who pays or sending the other way then says where to undo it (`route_acted_on`: Procurement's request number, or Finance's bill), or that it was recorded as done outside the app (`route_outside`), instead of "withdraw that first". Once the receiver cancels its record, the repair is sent again (a new version), changes who pays, or is cancelled. The panel marks each handoff `live` and `receiver_cancelled` and words both. | `app_pm_route_action`, `pm_request_routed`, `pm_handoff_row`; `HandoffItem` |
| Both ways start from an approved quote (R21-B-6) | `send_buying` needs an approved quote, as `send_cost` does, so Property approves the work (office limit or owner) before Procurement records the request as approved by Property. Its payload carries the approved cost and the quote's version. | `app_pm_route_action` |
| A resend with another amount (R21-B-7) | A send is the same handoff only for the same quote version and the same amount; another VAT reading (or rate) is a new version. | `app_pm_route_action` |
| Legal's clearance covers the terms (R21-B-4) | A review covers the agreement as it stands: its version and its latest terms that are not rejected (`pm_agreement_terms_now`, `pm_agreement_review_covers`). Terms added after Legal saw it hold activation (`legal_review_stale`). | `pm_agreement_legal_gate`, `pm_agreement_legal_hold` |
| A review Legal refused (R21-B-5) | A refused latest review holds activation (`legal_review_refused`) until it is sent again. Each send is now the handoff's next version (the agreement's own version and terms in the payload, shown as the version), so a review withdrawn or refused can be sent again; before, sending the same agreement version returned the closed handoff. While a review covers the agreement, sending returns it; one asking for changes waits for the changes (`legal_changes_required`). | `app_pm_agreement_review_action`, `app_pm_agreement_review` (`hold`, `current`) |
| Wording (R21-U-1 to U-8, R21-B-8, B-9) | A Legal answer recorded by hand reads «سُجّل الرد يدوياً» / "Recorded by hand", not a clearance. `request_state` (reopen first), `agreement_state` (what goes to Legal) and `contractor_not_found` (the approved quote names none) have their own sentences. Once billed through the owners' account only the company and the warranty are locked in the who-pays box, and the words say a draft bill is cancelled, a posted one paid, and one no longer owed corrected once the repair is cancelled. Activation words say activate. The send-to-Legal button hides while the latest review covers the agreement, including one asking for changes. The cost form no longer mentions the database. A warranty claim needs its reference unless the contractor gives the warranty. `cost_bearer` says owner or tenant. Linking a contractor needs `pm.parties.manage` and a shared-list read key on one role; in the seeded roles none has both, so the owner gives one role both in Roles, or a system owner links it. A corrected bill's journal note reads in Arabic. | `labels.ts`, `MaintenancePage`, `AgreementsPage`, `PeoplePage`, `parts.tsx` |

**Corrections after release (R24, 2026-11-10).** The parent's recheck of 2b6fc55 (three PASS WITH FINDINGS, no majors) brought these into `20261111168000_pm_fixes_r24.sql`:

| Fix | What happens | Where |
| --- | --- | --- |
| A repair the receiver committed stays (R24-U-2, R24-B-4; owner proposal by the parent, agreed) | Once Procurement has ordered a repair (its answer `ordered` or `received`) or Finance has approved its bill (past `ready`: `approved`, `exported`, `posted`, `part_paid`, `paid`, which Finance no longer cancels), the repair is not cancelled, re-routed or given another payer: it stays as it is and is completed. Cancelling, changing who pays, withdrawing and sending the other way are refused with `route_committed`, naming the order. Before that point, `route_acted_on` still asks them to cancel their record there. The panel marks the handoff `committed`. | `pm_route_committed`, `pm_route_acted`, `pm_handoff_row` |
| Cancel says why it waits (R24-U-1) | The Cancel button is disabled, with the reason under it, when the server would refuse: the receiver committed it, the receiver acted on it, or a handoff waits and the person may not withdraw it. | `MaintenancePage` |
| A refused review is sent again (R24-B-1) | A refused latest review never covers the agreement: sending opens a new review, and the panel's `current` is false, even when rejecting new terms put the agreement back as Legal last cleared it. | `app_pm_agreement_review_action`, `app_pm_agreement_review` |
| A resend is the same handoff only with the same content (R24-B-3) | `send_buying` and `send_cost` return the live handoff only when the whole computed payload is equal; a corrected scope, need-by day, amount or file list is a new version. | `app_pm_route_action` |
| Legal sees the terms (R24-B-5) | The review's payload carries the terms next to `terms_id`: the start day, fee basis, percentage or fixed fee, VAT, the rights to collect rent, sign leases and market, the repair limit, the reserve and the terms' status; and the same terms in words, Arabic then English, in the payload's `note`, which Legal's request shows (the fee, the rights to collect rent and sign leases, the repair limit, the start day; no names). | `pm_agreement_terms_json`, `pm_agreement_terms_note` |
| The supplier bill takes the repair's contractor (R24-U-3) | `bill_from_request` uses the quote's contractor, else the repair's, as `send_cost` does. | `app_pm_maintenance_action` |
| The receivers' answers in words | A repair's handoff shows Procurement's and Finance's answer (`request_created`, `ordered`, `received`, `bill_registered`, `approved`, `posted`, `paid`, and Finance's `billed_earlier`, saying when the new cost is below the bill). | `REPAIR_OUTCOME`, `HandoffItem` |
| Smaller points (R24-U-4, simplicity) | A warranty claim against the contractor needs its reference until a contractor is picked; the Legal intro and `legal_review_stale` mention the terms; `request_state` has its own words for "complete first" and "only finished work reopens". A row reads the receiver's record once, and `rejected` is gone: neither receiver rejects what it made from a repair, so a cancelled record is what frees it. | `labels.ts`, `MaintenancePage`, `AgreementsPage`, `pm_route_live_as` |

**Last round (R27, 2026-11-11).** The owner approved one small round on the final recheck R26 ("Yes, fix them"), in `20261111170000_pm_fixes_r27.sql` and the screens:

| Fix | What happens | Where |
| --- | --- | --- |
| "Issued the order" (R26-U-3) | Where Procurement has ordered, the Arabic says «أصدرت المشتريات أمر الشراء» (it issued the order), in the refusal, the who-pays note and the handoff line. | `labels.ts`, `MaintenancePage`, `parts.tsx` |
| Finance's earlier bill, named (R26-U-5) | A `billed_earlier` answer shows the contractor's bill number, its total and the cost approved now. Below the bill: «التكلفة الجديدة أقل من الفاتورة؛ تقرّر المالية معالجة الفرق» / "Finance decides how the difference is handled"; above it: the difference is not billed in this version. Finance's `route_committed` names the bill's number, read by name from Finance's bill (`pm_handoff_target_number`). | `parts.tsx`, `pm_route_acted` |
| A cancelled request is not committed (R26-B-3) | A buying handoff counts as committed only while Procurement's request is not cancelled. | `pm_route_committed` |
| Withdrawing what is settled (R26-B-2) | Withdrawing an answered handoff whose receiver cancelled what it made answers `settled` (nothing is held, so nothing is withdrawn), not a raw `handoff_closed`. | `app_pm_route_action` |
| Direction in the terms note (R26-U-6) | The Arabic line of the terms note for Legal ends with U+200F and the English line with U+200E, so each line's full stop stays at its end on either screen. | `pm_agreement_terms_note` |

The owner's open questions (a bank letter for bank verification, a seeded role that links contractors, and how a higher later cost is billed) are not in this round.

The two lists share one scope function, `pm_handoff_reach(types)` (the caller's scope on each type's three keys and their teams, once per call), and one row, `pm_handoff_row` (R21-B-10). Finance's own corrections (its 162000) keep one live bill per repair across cost versions (R17-B-6, R21-B-3).

The assignee change is made in the repair's own visibility (`pm_request_visible`), not in the shared `pm_sees`, because `pm_sees` is also handed a row's creator in place of an assignee (leases, inspections, unassigned repairs) and widening it would open those rows to their creators without a key.

### Access

Part 1 adds no key; part 2's two keys are above. `app_pm_property_matches`, `app_pm_unit_viewers` and `unit_assign` need `pm.properties.manage`; `app_pm_sold_buyer` needs `pm.properties.manage` or `pm.ownership.manage`, and names the buyer only under the caller's Sales scope; `buyer_owner_add` needs `pm.ownership.manage` (and `pm.parties.manage` to make a person); `app_pm_assignees` needs `pm.maintenance.manage`; making a repair's bill and `app_pm_repairs_to_bill` need `pm.finance.manage` (the maintenance keys are no longer also required for the bill). An assignee's access to their repair comes from the assignment, not a key, and only while they are property staff. Part 2: routing and withdrawing need `pm.repairs.route`; warranty steps `pm.warranty.manage`; the tenant charge `pm.finance.manage` with money on; the contractor link `pm.parties.manage` and a shared-list read key; sending an agreement to Legal `pm.agreements.manage`; `app_pm_request_routing` and `app_pm_agreement_review` read under the repair's and the agreement's own visibility, and a handoff's full answer only for those who see the handoff at their role's scope (D-6). Both work out the caller's scopes once per call in a `MATERIALIZED` CTE (`handoff_key_scope`, `handoff_team`) and test each handoff with `handoff_reached`, never `handoff_row_visible` per row (docs/shared-groundwork.md, R11-B-1, R15-B-1); the test counts the lookups. Withdrawing follows the sending key's own reach (the groundwork's `handoff_withdraw`; `pm.repairs.route` and `pm.agreements.manage` are unscoped, so holders reach every one).

Every refusal these screens can reach (the fixes' migration, the portfolio and maintenance doors and a repair's bill step) has Arabic and English words in `labels.ts`; `src/lib/propertyManagement/fixes.test.ts` fails on one that has none. `src/lib/propertyManagement/refusalWords.test.ts` covers every property management migration (Ejar's included), the property functions other migrations define (the plan gate `pm_require`, `app_pm_papers`) and the shared functions they call, and fails on any refusal code without words.

### Files

A repair's photos and its quotes' files now open for the person the repair is assigned to (`pm_entity_visible` follows `pm_request_visible`), as well as for those who see the repair under `pm.maintenance.view`.

## Contract requests (طلبات التعاقد), 2026-12-05

Processes 1 and 2 of the owner's prototype: starting a management agreement with an owner who is not
in the system yet. Migration `20261205140000_pm_contract_requests.sql`; database checks
`scripts/test-pm-contract-requests-database.mjs`.

- **The request** (`app_pm_contract_requests`) holds the would-be owner (or an owner already in
  People, `owner_party_id`), up to 20 buildings with their shared facilities (`common_areas`), up to
  200 units each marked leased, vacant and ready, or needs preparation, the terms (the agreement's
  own fields, `pm_terms_check`, plus start and end), the responsible employee and an assessment
  note. Nothing reaches People or Properties until approval. Typing an owner whose phone or identity
  is already on file is refused (`request_owner_on_file`): choose them instead.
- **Versions** (`app_pm_contract_request_versions`): every save is the next version with what
  changed, its data and, optionally, its contract file. The app also writes each version's contract
  itself ("Download the contract", printed through the browser so Arabic shapes correctly): the
  parties, the property and units, the term, the fee, the office's authority and limits, then the
  office's own legal wording from the Property setting `contract_clauses` (Settings → standard
  clauses), then the signatures. Each version goes to Legal by itself through the
  `pm_contract_request_review` handoff; Legal takes it on as a management agreement
  (`app_legal_intake`) and answers in the Legal workspace. Until the contract text arrives, the
  contracts officer uploads each version's contract file (owner decision, 5 Dec 2026).
- **Status**: `open` (shown as "under legal review" until Legal clears the current version, then
  "awaiting the owner"), `approved`, or `owner_declined` (reason required; open reviews withdrawn;
  nothing moves).
- **Signed copy**: uploaded on the current, cleared version with the responsibility start date
  (`sign`). A later version makes it stale.
- **Approve contract**: `pm.agreements.approve` (the Manager), only with Legal's clearance and the
  signed copy on the current version and at least one unit. It creates or links the owner, creates
  the buildings and units (owned 100% by the owner, the responsible employee in charge, occupancy
  occupied or vacant; "vacant and ready" becomes ready only when the keys allow it), and an active
  agreement numbered as the request with approved terms; the contract files and signed copy move to
  the agreement. What could not be set (a leased unit's lease, keys, the owner's phone or identity)
  is listed on the request to enter later, by hand or by import.
- **Start**: the responsible employee sees the approved request on Today ("ready to start
  management") and ticks a start checklist (keys received, units inspected, current leases entered,
  rent collection set up; `start_step`), then marks the management started. The prototype's
  process 3 may refine these steps.
- **Keys and roles**, as the prototype names them: `pm.requests.view` (scoped: own = started it or
  responsible for it); `pm.requests.manage` (open a request and send it to Legal; the Property
  manager, and the sending key of the handoff); `pm.requests.negotiate` (new versions, the signed
  copy, the owner's decline, withdrawing a review). A new working role, the Contracts officer
  («مسؤول التعاقد»), holds all three plus agreement, people and history views; the Manager holds every
  key and alone approves.
- **Files**: each version's contract, the signed copy and inspection papers are `app_pm_files` rows
  with entity `contract_request`; `pm_entity_visible` decides who opens them, as for every other
  property row.

## Lease, tenant and owner pages (prototype 3), 2026-12-06

Layout and steps only: lease statuses, approval and the Ejar number, recording a payment then the accountant's
verification, owner payouts and the office repair limit work exactly as before. Nothing is sent automatically.
Migration `20261206160000_pm_lease_tenant_owner_pages.sql`; database checks `scripts/test-pm-lease-pages-database.mjs`;
rendered check `scripts/product/rendered/pm-lease.mjs` on `design-standard-pm-lease-preview.html`.

- **Lease stages** (`lease/LeaseStageStrip.tsx`, `StageStrip` in the standard `StageBar`): Draft → Approved (Ejar number)
  → Active → Move-out → Settlement, always all shown. The current stage holds its commands, the next usable one as
  the page's main button (on a running lease, "Record payment" in the schedule instead; ending a lease or correcting
  its Ejar number is never the main button, and the Ejar correction sits in the Active stage); later stages show their first command greyed out with what it waits for
  (`lease/leaseStages.ts`, built on `leaseActionAvailable`). A fixed header holds Refresh, Change history, Edit the draft or
  Amend (new version), and Cancel (before the lease starts) or Terminate. A cancelled lease shows its status only.
- **Rent schedule on the lease** (`lease/LeaseRentSchedule.tsx`, `app_pm_lease_schedule`): every due in date order with
  days late, the recorded payments, and "Record payment", which opens the Rent section's unchanged `RentReceiptTask`.
  Shown from approval on, and only with the rent switch on.
- **Tenant and owner pages** on one person record (`PeoplePage` tabs Person | As tenant | As owner, kept in the address as
  `pm-people-x-role`): the tenant's leases, balance and latest 20 payments (`app_pm_tenant_page`); the owner's current
  units, management agreements with fee, repair limit and reserve, balance and payouts (`app_pm_owner_page`), linking to
  owner balances in Finance. A tab shows only for that role and permission.
- **Leasing request from a vacant unit** (`lease/VacantLeaseTask.tsx`, opened by `pm-leasing-x-from_unit=<unit>` on the
  Leasing page): unit and rent (the unit's latest rent and cycle as a starting value), tenant, period and payments, review.
  The address parameter is read once and removed (Back returns to the unit, a reload opens nothing); an unknown or hidden
  unit opens the same form at a vacant-unit chooser. `app_pm_lease_request_from_unit` refuses a unit that is not vacant
  or already has a pending or active lease (`unit_in_use`) and enters the usual leasing-application chain
  (`application_save`); approval, the draft lease and the Ejar number follow as before. A dropped reply is checked
  against the person's own open request for the unit (`my_open_request` in `app_pm_lease_request_prefill`) before
  anything is sent again. The prefill's last rent and open request follow the leasing feed's own/team/all scope.
- **Links**: every name opens its record, with a breadcrumb on a computer (`lease/links.ts`, `lease/PmTrail.tsx`).

| Key | Opens | Seeded to roles holding |
| --- | --- | --- |
| `pm.leases.schedule_view` | The rent schedule on the lease page | `pm.rent.view` |
| `pm.parties.tenant_page` | A person's tenant page | `pm.parties.view` |
| `pm.parties.owner_page` | A person's owner page | `pm.parties.view` |
| `pm.leasing.request_from_unit` | The leasing request from a vacant unit | `pm.leasing.manage` |

The unit page's button that opens the request (`leaseFromUnitHref`, behind `pm.leasing.request_from_unit`) belongs to the
buildings work and is not on the unit page yet.

## Create a lease in one task, 2026-12-06

Owner, 6 Dec 2026: a lease no longer needs an enquiry first. «إنشاء عقد» on Leasing and contracts (always shown to
holders of `pm.leasing.create_lease`, whatever the list's filter) opens one task: tenant, building, unit, details,
review. From a vacant unit (`?pm-leasing-x-from_unit=<unit>`) the building and unit are already chosen, so it is
tenant, details, review; people without the key still get the leasing-request form from prototype 3.

- **Database** (`20261206200000_pm_lease_create_direct.sql`): key `pm.leasing.create_lease` (property, not scoped),
  seeded to every property role that holds `pm.leasing.manage`, so no one's access changes.
  `app_pm_lease_create_options(p_building, p_unit, p_unbuilt)` lists buildings with unit and available counts, the
  available units of one building (or of none), and one unit's facts, last rent and the caller's own latest lease
  there. `app_pm_lease_create(payload)` refuses `unit_not_found`, `unit_not_vacant`, `unit_has_draft`, `unit_in_use`,
  `party_not_found`, `lease_number_taken` and the usual term checks; makes the lease with the existing
  `pm_lease_create`, submits version 1, and, when the caller holds `pm.leases.approve`, approves it in the same save
  through the existing `pm_version_approve`. If that approval is refused (no agreement lets the office sign, or an
  overlapping lease) the lease stays waiting for approval and the reply names why. An Ejar number is optional,
  needs `pm.ejar.record`, is checked like `ejar_record` and is written only on an approved lease. With no number
  typed, the lease is numbered `L-<year>-<n>`.
- **Unchanged**: approval, the Ejar number, recording payments, payouts and the repair limit work as before. No
  message is sent. The enquiry, viewing and application pipeline stays for leads.
- **Rent schedule on approval**: `pm_version_approve` now makes the rent schedule (`pm_dues_generate`, which skips
  periods that exist and replaces unpaid dues of older versions) whenever a version is approved in the app and rent
  is switched on, so a lease approved in the task, a waiting lease approved later and an approved amendment all have
  their dues at once. Imported versions are left out: historic leases arrive with their opening balances.
- **Amendments keep money and closed months**: replacing an older version's dues skips any due with an allocation
  (receipt or credit) not reversed, an open dispute, or a due or posting month that is closed; a kept due keeps its
  period, so no second due is made for it.
- **Numbering**: the automatic `L-<year>-<n>` is chosen under a per-workspace advisory lock, so two creates on different
  units never pick the same number.
- **People list speed** (deployed check, 6 Dec): `app_pm_parties` reads the scope, the person, their team and the units
  they manage once per call instead of per person (2.6-3.6 s for 182 people had reached the 8 s limit under load).
  `pm_party_visible` stays for single reads; a change to one must be made to both. Rows are built by
  `pm_party_json`, which `pm_party_row` also uses.
- **After the save**: a lease approved cleanly opens its record at once. A lease left waiting (or whose Ejar number
  was not recorded) shows a result card that says why and who can approve. Both functions also need
  `pm.leasing.view`.
- **A lost reply**: before saving, the task notes the person's own latest lease on the unit; if the reply is lost it
  reads that again, and a new lease there for the same tenant is taken as the saved one, so nothing is created twice.
- **Leasing list**: enquiries, viewings, applications and leases are one list with a Stage column. The four stages
  are filter chips with counts (All first); status chips appear for enquiries and applications to holders of
  `pm.leasing.request_views`. «إنشاء عقد» and «استفسار» do not change with the filter. A record address with a plain
  id still opens a lease, or the record of the stage the address names (`pm-leasing-view=viewings`).
- **Add in place**: the tenant picker offers «إضافة» to holders of `pm.parties.manage`; it adds the person by name
  to People.
- **Checks**: `scripts/test-pm-lease-create-database.mjs` (11 checks on the real migrations),
  `src/pages/PropertyManagement/lease/createLease.test.ts`, and `PM-LEASE-CREATE-1` in
  `scripts/product/rendered/pm-lease.mjs` (`?view=create`); the leasing subsets of `property.mjs` follow the chips.

## Places (owner decision 2026-12-06)

The owner approved the map on 6 Dec 2026 (OWNER-UI-RULES rule 15): Property management has **eight places**, in this order. On 8 Dec 2026 the owner added a ninth, the Dashboard, before Today; Today stays the landing place.

| Place | Address | Opened by | What lives in it |
|---|---|---|---|
| لوحة المؤشرات · Dashboard | `dashboard` | `pm.dashboard.view` | Read-only figures and charts on the whole of property management, each section only with its own place's key and scope (`docs/pm-dashboard.md`). |
| اليوم · Today | `today` | `pm.today.view`, `pm.agreements.view` or `pm.requests.view` (below) | The day's feed and money cards (`pm.today.view`), plus «اتفاقيات بانتظار الاعتماد» (`pm.agreements.view`: drafts and agreements whose terms wait for approval, with «اتفاقية جديدة»), «طلبات التعاقد» (`pm.requests.view`: requests still with Legal or the owner, with «طلب تعاقد جديد») and «اتفاقيات تنتهي قريباً». The Ejar feed links to Leasing's «إيجار» view, and its rows open the lease. |
| الأملاك · Properties | `properties` | `pm.properties.view` | Buildings and units. «استيراد» on the buildings list (`pm.import`). On the building page, the owners card lists each owner's agreements and offers «اتفاقية جديدة», and the building's papers can be attached. A unit whose next step waits for an agreement offers «اتفاقية جديدة» to holders of `pm.agreements.manage`. |
| الأشخاص · People | `people` | `pm.parties.view` | People. As owner: «اتفاقيات الإدارة», where each agreement opens its record, with «اتفاقية جديدة» for `pm.agreements.manage`. |
| التأجير والعقود · Leasing | `leasing` | `pm.leasing.view` | Enquiries, viewings, applications and leases. The «إيجار» view (`?pm-leasing-view=ejar`) holds every Ejar step, the waiting ones first, with its own search (`pm-leasing-ejar-q`), «خطوة جديدة» and a read-only «ما يدعمه إيجار». Each lease shows its own Ejar steps. |
| التحصيل · Collections | `rent` | `pm.rent.view` | Rent, receipts, deposits. |
| مالية الأملاك · Property finance | `finance` | `pm.finance.view` | Property management's own ledger. |
| الصيانة · Maintenance | `maintenance` | `pm.maintenance.view` | Repairs, contractors, bills. |
| الإعدادات · Settings | `settings` | any of its cards' keys (below) | Office settings (`pm.settings`). «ربط المكتب بإيجار» (`pm.ejar.office` or `pm.ejar.send`). «جاهزية العقود لإيجار» (`pm.ejar.send`). «ما يدعمه إيجار» (read with `pm.leasing.view`, updated with `pm.settings`). «الاستيرادات السابقة» with «استيراد جديد» (`pm.import`). «الأوراق», the all-papers list (`pm.papers.view`), for now. |

**The rule.** A new place, tab or section in Property management needs the owner's yes first. A new screen goes into one of these places, or opens over one as a task page.

**A place opens for anyone holding one of its cards' keys** (coordinator, 6 Dec 2026). Settings opens for `pm.settings`, `pm.import`, `pm.papers.view`, `pm.ejar.office` or `pm.ejar.send`. Today opens for `pm.today.view`, `pm.agreements.view` or `pm.requests.view` (coordinator, 6 Dec 2026): «اتفاقيات بانتظار الاعتماد» needs `pm.agreements.view`, «طلبات التعاقد» needs `pm.requests.view` (the key its read checks, as the old requests list did), and the feed and money keep `pm.today.view`. Without `pm.today.view` Today shows only the cards the person holds a key for, with no empty feed or money boxes, and makes none of Today's other reads. This keeps the seeded contracts officer (مسؤول التعاقد, which has no `pm.today.view`) at its lists, and its first open of Property management lands on Today. None of the three keys means no Today. Property management itself still opens only for the keys in its route guard (`property_management` in `src/lib/access/pages.ts`). `pm.requests.view`, `pm.ejar.office` and `pm.ejar.send` are not among them, so a role holding only one of those reaches Today or Settings only together with another Property management key; widening the guard would be an access change and needs the owner's decision. Each card still checks its own key, and the database decides every read and save. No key was granted or seeded for the move.

**What left the bar.** Four sections retired as places. Their page grants and keys are unchanged and still open their records.
- **Agreements** (`pm_agreements`, `pm.agreements.view`). No portfolio list (coordinator, Q1). Agreements are found from the building, the owner and Today. The record, «اتفاقية جديدة», terms approval and Legal review open over whichever place is showing: `?pm-agreements-x-record=<id>`, `?pm-agreements-x-adding=new`, `?pm-agreements-x-request=<id>`, `?pm-agreements-x-requesting=new` (`places.tsx`). A contract request opens for `pm.requests.view` or `pm.agreements.view` (who could open it inside the old section, such as the responsible person from Today's «جاهزية بدء الإدارة»); the database's read decides what shows. Contract requests live on Today until «مبنى جديد» takes them.
- **Ejar** (`pm_ejar`, `pm.leasing.view`). Steps go to Leasing's «إيجار» view. The office link, readiness and «ما يدعمه إيجار» go to Settings.
- **Papers** (`pm_papers`, `pm.papers.view`). Papers are attached and found on their records (`RecordPapers` attaches; `RecordPaperCard` is the shared read-only card). The building and agreement pages show theirs. The all-papers list stays as a Settings card until every record kind shows its papers (application, inspection, repair, quote, receipt, deposit, bill, statement, settlement), then retires.
- **Import** (`pm_imports`, `pm.import`). «استيراد» is on the buildings list (`?pm-import-x-new=1`). Earlier imports and each import's page are in Settings.

**Old addresses** redirect (replace), keeping the open record and the return address (`movedAddress`, `places.tsx`):

| Old | New |
|---|---|
| `/agreements` (any view or search) | `/today` |
| `/agreements?pm-agreements-x-record=<id>` (also `-request`, `-requesting`) | `/properties?…` with the same record |
| `/ejar` (`?pm-ejar-x-record`, the list's search `?pm-ejar-operations-q`) | `/leasing?pm-leasing-view=ejar` with the step and the search |
| `/ejar?pm-ejar-view=capabilities` | `/settings#pm-ejar-supports` |
| `/imports` (`?pm-import-x-record`) | `/settings#pm-imports` with the import |
| `/papers?pm-papers-x-paper=<entity>:<id>:<file>` | that record's page (unit, building, lease, person, agreement) when the person may open its place; any other kind, or without that place, goes to `/settings#pm-papers` with the paper |

**Data.** Migration `20261207200000_pm_places_building.sql` adds, without changing anything already returned:
- `agreements` to `app_pm_building`: draft or active agreements on the building's units, with owner, units here, fee summary and pending terms. It is null without `pm.agreements.view`, and only the agreements that key lets the person see are included.
- `can.agreements`, `can.agreements_manage` and `can.attach` (`pm.properties.manage`).
- `'building'` in `app_pm_record_paper_link` (attach, `pm.properties.manage`) and `app_pm_record_papers`. A building's papers list only to holders of `pm.properties.files_view` and `pm.papers.view`, the keys that already list them on the building page.

`scripts/test-pm-places-database.mjs` checks it on PGlite (7 checks). `scripts/product/rendered/pm-places.mjs` drives the preview at real addresses (`&at=`, `&deny=`, `&only=`, `&places=1`) at 390 and 1366 in Arabic and English.

## Screens

`/property-management/:section` (`src/pages/PropertyManagement/`), one sidebar row. The eight places of «Places» above: Today, Properties, People, Leasing and leases, Collections, Property finance («مالية الأملاك», Property Management's own ledger, named apart from the Finance workspace), Maintenance, Settings. Each opens by its own key (`pm_*` in `PAGE_GRANTS`) and shows only the actions the role holds; the old Agreements, Ejar, Papers and Import addresses redirect to their new homes. `/property-portal` is the portal. Rent and Finance say they are off until the switch is on.

Every screen reads and writes through `PmApi` (`src/lib/propertyManagement/api.ts`), one RPC per method, provided by `PmApiContext`. The preview, `property-management-preview.html` (`src/dev/propertyManagementPreview.tsx`), injects an in-memory API with synthetic data; `?section=`, `?lang=ar|en` and `?rent=0|1` switch what it shows, and `?assignee=1` shows a repair's assignee with no maintenance keys. Part 2's repairs: "Broken window" is the company's (with Procurement), "Cracked tile" is on the warranty, "Broken blind" is the tenant's (charge it with `?rent=1`); agreements MA-002 and MA-003 wait for Legal and show the D-2 refusal; the contractor in People links to the shared list. In the preview a building named "Narjis" or numbered B1, and a unit named or numbered 12, look like ones on file.

## Checks

```powershell
node scripts/test-property-management-database.mjs   # 48 checks on PGlite, PM01 to PM22 included
node scripts/test-pm-fixes-database.mjs              # 39 checks on PGlite for the fixes of November 2026 (parts 1 and 2, R21 and R24), over the groundwork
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
- When Procurement and Finance answer repair handoffs themselves, the repair shows their request and order numbers; anything else they answer shows only to those who see the handoff.
