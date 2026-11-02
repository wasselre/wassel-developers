# Property management workspace build plan

Last updated: 2026-11-02

> **Superseded, kept for reference (2026-11-03).** Codex wrote this plan for the Wassel CRM. On 2026-11-02 the owner asked for the whole build from a later plan that places property management in Wassel for Developers instead: the Claude Doc "Build plan: Wassel for Developers and property management" (https://claude.ai/artifact/V96Wa1VmhdjtQpuu5wd1Fz). What was built is described in [`../property-management.md`](../property-management.md). The acceptance scenarios PM01 to PM22 below are still the ones the database test checks. The "Repository implementation approach" section names CRM files and does not apply to this repository.

Status: Proposed implementation plan based on competitor trial inspection and repository source review. No property-management code, migrations, integrations, financial operations or production capabilities are activated by this document.

## Product decision

Add **إدارة الأملاك** as a dedicated workspace in Wassel CRM, with proposed route `/property-management/*`. It serves Wassel's team managing long-term residential and commercial properties for multiple owners. Owners, tenants and contractors get narrowly scoped portals when access isolation has been proven.

The outcome is connected control of property inventory, leasing, collections, maintenance and owner reporting. Marketing and sales infrastructure should support the rental lifecycle through explicit links and approved actions. The workspace does not create a property-management mandate, grant marketing rights, publish a unit, or authorise spending merely because a record exists.

Independent management companies using their own accounts are a separate company-isolation release, not implied by multi-owner management. Accommodation bookings, owners' association voting, rent financing and a general-purpose ERP are outside the first release.

## Competitor baseline and intended advantage

The [inspection report](../research/property-management-competitor-inspection-2026-11-02.md) separates observed screens, exercised behavior and unverified capabilities. Osool already exposes meaningful owner accounting, expense distribution, reconciliation and lifecycle controls. This plan does not claim a competitive advantage simply by adding those same features.

| Baseline to match | Proposed improvement | Proof required |
|---|---|---|
| Related properties, units, contracts and collections | One unit history spanning readiness, approved marketing, enquiries, tenancy and service | Complete a vacancy-to-lease scenario without re-entering unit/party details |
| Today tasks and collection queues | Every exception has an owner, due time, amount/context, reason, next action and resolution history | No unexplained or unassigned critical exception at pilot sign-off |
| Financial controls and reports | Explain every payable and distinguish booked, collected, cleared, reserved, disputed and paid amounts | Drill from owner balance to source evidence and matching journals |
| Demo Ejar references and contract statuses | Live confirmed Ejar state with freshness, operation status and reconciliation | Approved partner access and live feature-specific verification |
| Maintenance notes and owner approval | Versioned quote approval, evidence rules, scope changes, completion and settlement as separate stages | A changed quote invalidates the old approval and cannot silently post |
| Configurable checklists | Mobile inspection with evidence, meter/key records, defects and reusable template versions | Complete a handover on a phone with an auditable report |
| CSV and document import | Preview, relationship matching, opening-balance verification, duplicate detection and controlled reversal | Repeat a source import without duplicate liabilities, leases or payments |

All improvements above are proposed. Relative superiority must be measured on the same workflows and portfolio, rather than inferred from screenshots or demo warnings.

## Workspace structure

Use Wassel's established identity, Arabic first, English available, with accessible RTL/LTR behavior. Default to the user's assigned portfolio. Managers can select the full authorised portfolio. A role-appropriate Today page is the initial destination.

| Section | Main content and actions |
|---|---|
| **اليوم** Today | Arrears, promises to pay, near-term contract decisions, urgent/unassigned repairs, owner approvals, settlement blockers, failed/stale Ejar operations |
| **الأملاك** Properties | Portfolio, buildings, units, occupancy/readiness, map, property/unit history, documents, cost and collection context |
| **التأجير والعقود** Leasing and contracts | Rental enquiries, viewings, applications, draft/review, official contract actions, instalments, amendments, renewal and exit |
| **التحصيل** Collections | Receivables, received payments, evidence verification, allocation, collector assignment, promises/disputes, reminders, receipts |
| **الصيانة والتسليم** Maintenance and handovers | Repairs, preventive schedules, contractors, quotes/approvals, inspection checklists, meters/keys, completion evidence |
| **الملاك** Owners | Parties, effective ownership, management agreements, fees, spending authority, statements, payable/reserved balances, payout requests/history |
| **المالية والتقارير** Finance and reports | Owner/tenant subledgers, agency revenue, supplier bills/payments, deposits, reconciliation, journals, ageing, period closing and export |
| **إيجار والإعدادات** Ejar and settings | Connections, supported operations, sync exceptions, staff/portal scope, templates, approvals, import runs and policy configuration |

Documents and communications live in their related context. Detailed ledger and administrative tools should not dominate the property manager's daily navigation.

### Property and unit detail

A unit opens with its physical identity, readiness, current/future tenancy, rent schedule, open balances, last verified external sync and outstanding service work. Secondary tabs contain timeline, files, inspections, parties, financial entries and marketing history. Every amount links to its source records.

Track four independent dimensions:

- **Physical occupancy:** vacant, occupied, unknown.
- **Lease lifecycle:** draft, under review, pending official action/parties, confirmed, active, expired, terminated; effective dates determine when a tenancy applies.
- **Readiness:** inspection required, repair/cleaning, ready, blocked.
- **Marketing:** not authorised, approved, published, paused, withdrawn.

Rules prevent overlapping possession commitments for the same unit. Future leases and separate authorised uses need explicit modeling, not an overloaded available flag. Rental changes must not overwrite sales inventory state or publish to the public website automatically.

### Interaction requirements

Preserve filters and return position when opening a detail. Support deep links from an alert to its exact transaction/request. Bulk actions show scope and preview consequences. Phone layouts prioritise Today, collection follow-up, camera evidence, inspection, and repair updates; accountant tables can scroll with clear column context. Show empty, loading, partial, stale, permission-denied and failed states separately. Never present unavailable records as zero or none.

## Core workflows and controls

### Owner and portfolio onboarding

Register a person or organisation once, then assign roles such as owner, tenant or authorised representative. Capture management agreements with scope, term, covered properties, fee basis, collection authority, payout policy, approval limits and attached evidence. Record ownership shares and authority effective dates. Separate a person's multiple relationships without merging their financial accounts accidentally.

Import uses upload → parse → validate → match → preview → approve → apply → reconcile. Document extraction is a proposed draft with source references and confidence per field; it does not create an official contract or post balances. Require explicit review of uncertain identities, dates and amounts. Support a signed-off opening snapshot for dues, deposits, owner balances and supplier liabilities at the migration cutover.

Keep an import manifest and row-level outcomes. Idempotent source keys prevent repeated imports from duplicating records. Before posting, a failed import can be reversed as a batch; after dependent financial activity, use controlled compensating entries rather than destructive rollback. Retain the original source privately.

### Leasing and renewal

Vacancy/notice → inspection and readiness → management/marketing authority check → approved listing → enquiry/viewing → reviewed application → lease draft → official documentation/party approval → verified contract → handover.

Reuse verified property and party data. Show rent per payment cycle, total contract value, service charges, deposits, due dates, tax classification and fees explicitly. Warn about overlap and missing authority. Changes to effective dates, unit, rent or charges create a version/amendment with its approval history; historical schedules are not silently rewritten.

Renewal decision timing and permissible actions are configurable policies reviewed against current Saudi rules, location and contract type. No automatic rent increase, termination, deposit forfeiture or eviction decision. The contract ending is separate from physical move-out, financial settlement and the unit becoming ready to re-let.

### Collections and receivables

Generate a traceable schedule from approved contract versions. Distinguish contractual dues, invoices, approved receipts, payment allocation, cleared settlements, tenant credits and disputed amounts. A contractual amount must not disappear from operational dues merely because an invoice has not been generated. Missing invoice is an actionable exception.

Payment evidence can come from supported official integration, bank statement, authorised manual entry or a tenant upload. Preserve source, external reference and verification state. A screenshot/receipt uploaded by a tenant is evidence awaiting verification, not automatic settlement.

Support partial payments, a payment covering several instalments, several payments covering one instalment, overpayment credits, refunds and reversals. Default allocation can be oldest due first, but must be previewed and policy-governed. A collector can record a promise to pay, next action or dispute with reason; these do not change the legal balance.

Separate drafting, approval, posting and bank clearance. A recorded payment mode such as SADAD is not proof of a live connection. Rent received directly by an owner must be represented for reporting/fee calculation without inventing cash passing through Wassel's bank.

### Maintenance and procurement

Request for unit/common area → triage and assignment → quote(s) → authority/threshold check → approved scope → scheduled work → completed work with evidence → supplier bill → allocation → payment/settlement → closure or reopen.

Request fields include source, location, affected asset, urgency, assignee, contractor, scheduled/due times, cost bearer and estimated cost. Owner approval captures quote version, amount, approving party, time and evidence. An increase in price or change in work scope requires reapproval. Emergency work follows a predefined documented authority path; it cannot silently bypass spending authority.

Estimated cost, actual supplier liability and cash payment remain separate. Common-area costs use an effective-dated allocation basis: equal units, specified units, agreed ownership shares or approved custom allocation. Preview recipients, basis, date and rounding. Preserve the denominator at posting, including which units were occupied/vacant if that basis is used. Allocations sum exactly to the source amount.

Cancellation requires a reason and preserves history. Completion requires the configured checklist/evidence and does not imply the contractor has been paid. Reopened work retains prior evidence and may be linked to a warranty/repeat fault. Preventive maintenance can be scheduled later using the same request lifecycle.

### Entry, exit and deposits

Checklist templates have Arabic/English labels, applicability, required evidence, relative dates and version. Each tenancy stores the template version used, actor and completion time. Capture room/asset condition, timestamped photos, meters, keys and unresolved defects. Required steps are checked server-side, including API and bulk completion paths.

Deposit liability is separate from earned rent. Proposed deductions link to evidence and an approved basis; disputed amounts remain distinct. Deposit settlement includes approvals, refund/offset records and remaining liability. After exit, explicit readiness and marketing approval determine re-letting, not a timer.

### Owner statement and settlement

For each owner and property, explain opening balance, rent collected, refunds, fees, tax where applicable, approved expenses, other authorised adjustments, payouts, closing balance, reserves and disputes. Support co-ownership and effective-dated distribution without changing historical entitlement.

Use separate labels for accounting payable and cash available for payout. A positive ledger balance is not proof that cash has cleared. Settlement proposal → validation → approval → recorded external payment → verified reconciliation. Actual money transfer is an explicit, separately authorised provider workflow, not enabled by the first bookkeeping release.

Statements are snapshots of a defined period and posting cut-off, generated from the same calculations as the UI. Retain statement version and source references. Later corrections appear as new entries/reissued statements, not silent changes to a previously issued PDF.

## Financial foundation

Implement a controlled financial subledger and balanced posting model. Define the accounting policy and posting matrix with a qualified accountant before implementing tax/recognition. A complete corporate ERP is not required to make owner and tenant balances reliable.

Core entities: instalment obligations, invoices/charge lines, receipts, payment allocations, tenant credits, deposits, supplier bills, expense allocations, fee assessments, journals/lines, reconciliations, owner settlement proposals, payout records and period closes.

Invariants:

1. Exact money representation with a documented SAR minor-unit and rounding policy. No floating-point arithmetic as posting authority.
2. Journal debits equal credits per posted journal; posted entries are immutable and corrected by linked reversal/adjustment.
3. Receipt allocations cannot exceed the available receipt amount; unallocated amounts are explicit credits/suspense.
4. Recognition, cash movement and clearing status are distinct. A balanced journal does not substitute for subledger reconciliation.
5. Unique external event/payment keys and named idempotent commands prevent double-posting across retries or devices.
6. Fee basis, rate, ownership shares, tax treatment and allocation denominator are captured with the effective transaction context.
7. Owner/tenant liabilities and agency revenue are separate; client money is never displayed as agency earnings.
8. Approval/posting/settlement require fresh server authorisation. Offline work can save a draft, not claim financial success.
9. A closed period rejects backdated posting except through an authorised reopen/adjustment workflow with reason and audit.
10. Dashboard, statement, export and portal calculations share server-side definitions and scope.

### Explainable reconciliation

Reconcile journals to aggregates, tenant obligations to receivables/collections, owner liabilities to owner statements, deposits to deposit records, supplier liabilities to bills/payments, and bank movements to saved matches. Declare any accounting-policy difference between operational dues and recognised AR rather than hiding it.

Every check records period, as-of time, expected population, processed population, result, unresolved exceptions and drill-down. Checks over large portfolios run as paginated jobs with progress; a bounded scan cannot return an unqualified pass. Missing sources, late provider responses, failed reads and incomplete checks remain unknown/pending.

Period close requires reviewed reconciliations, unresolved-item treatment, tax review where applicable, approvals and a retained closing package. The product must identify the responsible person and action for every blocker.

## Ejar workstream and launch gate

Ejar integration is essential to the requested product. Current research did not establish an official public API specification or self-service partner application. Do not invent endpoints, credentials, supported operations, fees or approval timelines. Office registration and software integration are separate processes.

Before a delivery commitment, obtain written eligibility requirements, application route, commercial terms, security/hosting requirements, supported authorisation model, technical documentation, test environment and production acceptance process. Use the official [Ejar contact channels](https://www.ejar.sa/ar/contact-channels). No enquiry or application has been sent by this plan.

Maintain a capability matrix for importing existing records, parties/properties/units, contract creation/documentation, renewals/amendments/termination, instalments/payment status, documents, webhooks/polling, limits, and multiple authorised office accounts. Each capability is confirmed supported, unsupported or awaiting confirmation.

Connector design:

- Separate local ID, Ejar ID, account/authority scope, contract version and external status.
- Preserve immutable inbound events and operation attempts with redacted payload references.
- Operation states: requested, submitting, awaiting parties/provider, confirmed, refused, failed, unknown.
- A timeout after submission becomes unknown until reconciled. Never blindly recreate the contract.
- Idempotent event application, replay protection, bounded retry, rate-limit handling and a per-connection kill switch.
- Latest successful sync, stale threshold and discrepancy resolution visible on affected records.
- Field authority rules: official documentation status comes from confirmed official evidence; internal notes, assignees and service work remain local. Financial discrepancies enter review rather than replacing posted entries.

Internal construction can proceed with an explicitly simulated adapter. A demonstration/import-only release is labelled as such. The full requested product cannot be declared launched until required Ejar operations have feature-specific live proof. If partner access does not support the requested scope, revise the release promise before continuing, rather than substituting browser scraping as an undisclosed connector.

## Repository implementation approach

Reuse current foundations with domain boundaries:

| Current source | Reuse | New work required |
|---|---|---|
| `src/App.tsx`, `src/pages/ProjectsInventory/ProjectsInventoryWorkspace.tsx`, `src/lib/customPages.ts` | Lazy workspace routing and profile-managed page access | PM sections and action/portfolio scope |
| `src/lib/permissions.ts`, `src/lib/scopeFilters.ts` | Internal permission concepts | Server-enforced PM authorisation, approvals and external memberships |
| `src/stores/appStore.ts` | Existing ordinary record CRUD where appropriate | Finance command API; no replay of stale whole financial records |
| `src/lib/salesStandards/useSalesQuery.ts` | Scoped server reads and stale-response protection | PM paginated queries and server summaries |
| `src/lib/bootReadiness.ts`, record/cache modules | Readiness/error conventions | Keep large payment/journal/history collections out of boot |
| Files/document infrastructure | Private attachments, generation and existing file identity | Owner/tenant/contractor file scope and immutable statement versions |
| Worker and claimed-job patterns | Asynchronous import, export, reconciliation and sync | New lanes, progress, idempotency, watchdogs and cancellation |
| `api/_lib/handover/ownedGuard.ts` and current sender infrastructure | Existing send protections | Explicit PM purpose/context; no default routing of owners/tenants into buyer automation |
| `worker/src/projectUpdates/reconcile.ts` | Source-backed identity/reconciliation lessons | Stable rental unit IDs, mapping and separate lifecycle state |

Use explicit PM data/services for contractual and financial state. Descriptive model fields may reuse ordinary record paths. Any frozen-model integration follows the repository's regeneration/view/policy contract. Proposed implementation folders are `src/pages/PropertyManagement/`, `src/lib/propertyManagement/`, API shared domain helpers, matching worker lanes, and additive migrations. Final names and live model mappings follow a current database audit before implementation.

The current access-control PRD documents a single-company application and does not establish a general per-record business audit. Build a dedicated PM event trail with actor, authority, source, request ID, before/after or linked event, timestamp and reason. Audit coverage must include imports, API commands, provider events and worker writes.

Portal access is a new server boundary. An owner sees authorised assets and financial shares, a tenant their own tenancy, and a contractor assigned work with minimal necessary context. Test APIs, file links, exports and identifiers independently of hidden navigation. Independent companies require a separate approved tenancy design.

## Communications and AI

Every conversation/message carries explicit purpose and related property/tenancy/party context. The same person may be a buyer, owner and tenant; a matching phone number alone cannot choose the financial account or automation lane. Preserve human pause/ownership, opt-out, line-down behavior, claims and deduplication.

AI can propose document extraction, repair categorisation, summaries and drafts, with evidence links and review. It cannot invent payment confirmation, approve its own spending, rewrite a posted balance, determine tenant eligibility, or make legal termination decisions. Sensitive owner/tenant data must not reach an unrelated sales context. Meter calls through existing AI-usage infrastructure.

Reminders and escalation policies need templates, recipient review, scheduling and delivery outcomes. Missing, partial, disputed and promised payments require different follow-up. Never send a fresh arrears reminder based on stale/unconfirmed payment data.

## Releases and dependencies

| Release | Deliverable | Acceptance gate |
|---|---|---|
| **0 Domain and access** | Current live model audit, sample portfolio, mandates/fees/ownership policy, accounting posting matrix, Ejar capability/access request package | Agreed scenarios and no invented external capability |
| **1 Property and tenancy foundation** | Workspace shell, scoped properties/parties/agreements, unit identity/readiness, imports and contract versions | Duplicate/overlap protection, valid opening snapshot, RTL/LTR and phone workflows |
| **2 Financial vertical slice** | Obligations → verified receipt → allocations → fee/expense → owner statement; reversals, supplier liabilities, deposits and audit | Balanced journals and full subledger reconciliation, concurrency and retry tests |
| **3 Maintenance and handover** | Request, versioned quote approval, work evidence, supplier bill, allocations, entry/exit and deposit settlement | Authority and evidence enforcement; repair completion separate from payment |
| **4 Ejar integration** | Approved connector, supported official actions, external events, reconciliation and sync queue | Live supported operations confirmed; unknown outcomes and duplicates handled |
| **5 Portals and communications** | Scoped owner/tenant access, contractor view as needed, statements and safe reminders | API/file isolation and message-context tests; no accidental buyer automation |
| **6 Controlled pilot** | Bounded real portfolio, import sign-off, one billing/owner reporting cycle, trained operators | No unexplained balances, reviewed exceptions, rollback/kill switches, live release proof |

Ejar commercial/onboarding work begins with Release 0 and runs alongside internal construction; Release 4's position is not a reason to defer access. Public product launch depends on it. Release 5 can be developed in isolation but cannot expose live data before its access gate passes.

Do not commit calendar dates or a budget until Ejar terms, opening-balance condition, portfolio scale, finance scope and external access requirements are known. Cost drivers include integration fees, messaging, storage/evidence retention, accounting review, document extraction and reconciliation support. Track these separately from development effort.

## Acceptance scenarios

All amounts below are invented acceptance fixtures, not business data or a prescribed accounting/tax policy.

| ID | Scenario | Required result |
|---|---|---|
| PM01 | Receive SAR 10,000; effective fee 7%; approved owner expense SAR 300; tax excluded for this fixture | SAR 700 agency fee and SAR 9,000 owner payable, with links to receipt/fee/expense; payout eligibility separately reflects clearing/reserves |
| PM02 | SAR 5,000 due; receive SAR 2,000 | SAR 3,000 outstanding; instalment partially paid; reminders use residual due |
| PM03 | Same external payment arrives twice, including concurrently | One receipt/posting and duplicate event recorded without financial duplication |
| PM04 | Two users allocate the same remaining receipt at once | Atomic allocation ceiling; one valid result or clear conflict, no negative residual |
| PM05 | Fee changes from 7% to 8% after a receipt posts | Historical receipt retains 7%; eligible later receipt uses effective new agreement |
| PM06 | Unpaid supplier bill later paid | Liability and payment are distinct; owner expense/cash is not counted twice |
| PM07 | SAR 100 common expense divided over three eligible units | Rounded allocations sum exactly to SAR 100; basis/recipients/rounding retained |
| PM08 | Ownership or occupied-unit population changes after allocation | Original posting retains original effective shares and denominator |
| PM09 | Repair quote exceeds threshold; later quote increases | Approval needed; approval of old quote does not authorise changed quote |
| PM10 | Required inspection photo missing | Completion refused consistently in UI and API, with specific missing requirement |
| PM11 | Deposit refund/deduction/dispute at exit | Deposit liability, deduction basis, approval and refund/offset remain traceable; no automatic forfeiture |
| PM12 | Owner A guesses Owner B's record/file/export identifier | No disclosure through API, signed files, statements or portal navigation |
| PM13 | Ejar submission times out after provider might have accepted it | Unknown/reconcile state; no duplicate submission and no false registered status |
| PM14 | Ejar status is stale or provider unavailable | Visible freshness/failure; local records preserved and affected decisions gated |
| PM15 | Same person is buyer and tenant | Correct context and financial account; tenant reminder cannot activate buyer assistant |
| PM16 | More than 2,000 transactions or 1,000 source rows | All pages processed or incomplete status; no silently truncated reconciliation/report |
| PM17 | Journal balances but tenant AR record is missing | Relevant reconciliation fails; overall finance check cannot report all-clear |
| PM18 | Import repeated; then correction discovered after posting | No duplicates; source preview shows differences; correction uses controlled adjustments |
| PM19 | Offline user records draft, then retries after reconnect | UI says pending/draft until server confirms; named idempotent command avoids duplicate posting |
| PM20 | Backdated posting into closed period | Refused or follows authorised reopen/adjustment; audit includes reason |
| PM21 | Owner received rent directly in their own bank | Collection/fee accounted for without fabricating cash held by Wassel |
| PM22 | Lease has ended but keys/inspection remain incomplete | Physical occupancy/readiness do not automatically become vacant/ready/published |

## How to measure better

Run an identical synthetic portfolio and task script in both products before claiming superiority. Record meaningful actions, completion time, errors, help needed and accounting differences. Targets below are proposed acceptance goals, not measured competitor results.

| Outcome | Measurement |
|---|---|
| Less duplicate entry | Repeated property/party fields per enquiry-to-contract journey; target none after verified master data |
| Explainable owner statement | Every statement line drills to source evidence/posting; unexplained differences target zero |
| Faster collection follow-up | Time to identify overdue account, verify balance/context and record next action |
| Reliable close | Full-population reconciliation completion; no hidden scan limits; unresolved items assigned |
| Faster handover/repair | Phone task time, required evidence completion, approval wait, rework/reopen rate |
| Lower vacancy loss | Days from actual vacancy to ready, from ready to approved marketing, and to new tenancy |
| Trustworthy integration | Required operations with live proof, sync freshness, duplicate prevention, unknown-outcome resolution time |
| Lower service burden | Owner statement preparation time and owner/tenant enquiries per managed unit |

Use pilot baselines before setting numerical improvement percentages. A generic health score or recommendation is secondary to a correct balance and an executable next action.

## Decisions to settle before implementation

Recommended defaults: Wassel internal multi-owner operations first; long-term rentals; bookkeeping/settlement records without automatic bank transfer; Arabic-first internal workspace; owner/tenant portals after isolation; Ejar mandatory for the full launch.

Resolve with business inputs: initial portfolio size/type, whether rent goes to owner or manager accounts, effective fees and tax treatment, management authority and reserve policy, existing accounting software/export needs, required Ejar operations, retention/hosting requirements, and whether separate customer companies are an immediate objective. These refine scope and estimates; they do not prevent the research-backed plan from being reviewed now.
