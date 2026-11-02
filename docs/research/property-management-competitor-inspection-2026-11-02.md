# Saudi property management competitor inspection

Date: 2026-11-02, Asia/Riyadh. Scope: product research for Wassel's proposed إدارة الأملاك workspace. This report records inspected interface behavior; it is not a security audit, accounting certification, or proof of live government integration.

## Conclusion

Osool provides a substantial operational and financial baseline. A competitive Wassel release needs property and tenancy records, collections, owner accounting, maintenance, document access, and handovers working together. A longer feature list or an AI assistant alone would not establish an advantage. The proposed advantage is less duplicate entry across marketing and leasing, explainable balances, an actionable exception queue, and consistent mobile execution.

## Evidence scope

The research used an authorised Osool trial containing a generated sample portfolio: four properties, sixteen units, and twelve active leases. The dashboard explicitly labels messages, collections, and integrations as simulations. Displayed Ejar references are demo values. A sample status called registered does not establish an external registration.

Evidence levels used here:

- **Observed:** a page, form, option, or explanation was inspected inside the trial.
- **Exercised:** a named interaction was completed and its visible result verified.
- **Unverified:** production behavior, server enforcement, or an external dependency was not tested.

The latest pass exercised a synthetic maintenance request. It did not execute a payment, transfer funds, post a supplier expense, connect Ejar, invite external parties, or send a message. The synthetic request was cancelled through its ordinary lifecycle, preserving its audit history. No customer data was uploaded. Screenshots of the test remain local outside the repository; account details and credentials are intentionally excluded from this report.

## Inspected workflows

| Area | Trial evidence | What it establishes | What it does not establish |
|---|---|---|---|
| Dashboard | Demo banner, collections, owner liabilities, agency income, occupancy, and Today tasks | Combined financial and operational overview | Independent correctness of all displayed metrics |
| Property list and detail | Occupied/vacant units, rent due, arrears, links to tenants/contracts, maintenance, files, and map | A building is an operational hub, not just a descriptive record | Full property lifecycle enforcement |
| Lease creation | Tenant → property → unit → details → review wizard | Guided entry and related-record selection | Every downstream validation or Ejar submission |
| Lease detail | Rent cycles marked paid, overdue, upcoming; deposits; agency commissions; tenant documents; entry/exit tasks; demo Ejar status | Contract operations connect to receivables and service history | Live document registration or official status sync |
| Payment entry | Amount, receipt date, payment method, reference, draft and record options; explanation of oldest-open-invoice allocation | Allocation intent and a draft/posted distinction exist in the interface | Ledger mutation, approval enforcement, reversal safety, or real settlement |
| Collections | Overdue, partial payment, paid, today/week filters; property/owner filters; assigned collector; reminders; missing-invoice alert | Follow-up is organised around actionable accounts | Delivery of reminders or correctness at large portfolio scale |
| Owner detail | Collected rent, fees, expenses, net balance, payout/statement actions, historical fee treatment, portal invite, maintenance approval limit | Owner-level financial and service context | Portal isolation, actual payout execution, or document export accuracy |
| Expense form | Unpaid supplier invoice versus paid expense; owner pass-through versus agency expense; due date, vendor, tax option, distribution preview | Supplier liability is distinguished from cash payment | Actual postings, applicable tax treatment, or approval enforcement |
| Expense allocation | Property-level, all units, occupied units, vacant units, divided by owners, selected owner, selected unit | Multiple allocation bases are exposed | Historical denominator snapshots, rounding correctness, or ownership-change handling |
| Maintenance | Priority, source, assignee, contractor, scheduled/due dates, cost bearer, estimate/actual, owner approval, timeline, internal/tenant/owner audiences | A connected repair workflow and audience controls are present | Attachment authorisation, supplier payment, or actual external delivery |
| Checklist settings | Bilingual entry/exit steps; relative days; required/enabled flags; evidence requirement | Configurable handover preparation exists | Whether all completion paths enforce attachments |
| Staff settings | Manager, staff, accountant, assistant, viewer and agency owner descriptions | Operational roles are exposed | API-level authorisation or multi-company isolation |
| Financial centre | Trust/operating balances, owner/tenant liabilities, agency funds, exception links | Client money and agency money are conceptually separated | Actual safeguarding arrangements or bank balances |
| Accountant assurance | Journal aggregates, owner liabilities, deposits, tax checks, bank reconciliation, tenant AR warnings | Reconciliation and incomplete coverage are visibly acknowledged | Accounting certification or correctness of the production implementation |
| Bank reconciliation | Prior reconciliations and new reconciliation account/start/end selection | A reconciliation workflow exists | Statement parsing and match quality; no reconciliation submitted |
| Lease import | CSV template and PDF/Word scanning; name-based relationship hints; stated 200-contract CSV limit | Structured and assisted import paths are exposed | Actual parsing quality or safe rollback; no file imported |

## Deeper financial findings

The accountant assurance page showed successful journal aggregate reconciliation while other checks remained unresolved. In particular, it described tenant ageing as operational/cash-basis and tenant AR as not fully accrual-posted. It also said that a closing pack and policy-signature functionality were not open on the new system. The exception scan disclosed a 2,000-transaction limit.

These are **demo observations and interface disclosures**, not evidence of production defects. They raise useful design requirements for Wassel:

1. A balanced journal is not sufficient proof that every tenant receivable is represented.
2. Operational dues, recognised receivables, cash collection, and cleared cash need separate labels and defined relationships.
3. Financial checks must disclose their period, population, completion and failures. A partial scan must not produce an unqualified all-clear.
4. A period closing workflow needs explicit blockers, exceptions and accountable resolution.
5. Corrections and changes to management fees or ownership must retain the original financial context.

The supplier invoice form explicitly said saving an unpaid bill does not register payment or post a cash expense. Its distribution options support several unit/owner bases. Wassel should preserve that distinction and make the distribution preview explain its basis, effective date and rounding before approval.

## Exercised maintenance request

Created a clearly labelled synthetic property-level request with:

- No tenant, contractor or assigned technician.
- No cost, supplier bill or outgoing message.
- Ordinary priority and an automatically suggested due date.
- An explicit description saying it was a research test only.

The saved request displayed a creation event. Opening completion required a completion note; completion was not submitted. Cancellation required a reason and stated that the record would remain in history. After cancellation, the detail page showed cancelled status, the reason, an audit event and a reopen action. This is the only newly created business object in the trial during this research pass.

Useful baseline to match: traceable lifecycle transitions with required reasons. Proposed extension: conditional evidence requirements, responsibility, elapsed time, approval version, actual-cost settlement, and a separate reopen path for failed repairs.

## Onboarding and usability observations

The sample welcome screen continued to display preparation while the separate dashboard was already usable. This suggests an opportunity to make onboarding progress resumable and to distinguish setup complete, import running, partial success and retry needed. It does not establish the cause of the welcome-screen behavior.

Navigation exposes many separate operational, financial, AI and investment entries. Wassel should organise the property manager's day around a small number of work areas and context links, while keeping detailed ledgers and administration available. No timed task comparison has yet been measured, so fewer clicks or faster operation remain design targets rather than proven advantages.

Browser navigation later suffered a connection reset. Remaining uninspected paths include the full lease wizard, completed export documents, live portal sessions, production reminders, real payment processing, production Ejar connection, tax submissions, permission enforcement, and full-scale import. Do not infer their absence or quality from this session.

## Competitor source routes

Trial pages require the authorised account; these links identify the inspected surfaces without storing account or business identifiers.

- [Osool dashboard and demo notice](https://www.osool.estate/dashboard)
- [Properties](https://www.osool.estate/dashboard/properties)
- [Leases and import](https://www.osool.estate/dashboard/leases)
- [Collections](https://www.osool.estate/dashboard/collections)
- [Owners](https://www.osool.estate/dashboard/owners)
- [Maintenance](https://www.osool.estate/dashboard/maintenance)
- [Expenses](https://www.osool.estate/dashboard/expenses)
- [Receipts](https://www.osool.estate/dashboard/receipts)
- [Financial centre](https://www.osool.estate/dashboard/ledger/finance-controls)
- [Accountant assurance](https://www.osool.estate/dashboard/ledger/accountant-assurance)
- [Bank reconciliation](https://www.osool.estate/dashboard/reconciliation)
- [Handover checklists](https://www.osool.estate/dashboard/agency/checklists)
- [Staff permissions](https://www.osool.estate/dashboard/agency/users)
- [Financial settings](https://www.osool.estate/dashboard/agency/financial)

Earlier public-site research also reviewed [Simaat](https://simaat.app/), [Mogod](https://www.mogod.sa/), and [Sanad](https://sanadpm.com/). Those observations remain vendor claims, not hands-on trial evidence. Mogod's trial action opened a contact request rather than immediate self-service access.

## Recommended competitive position

Build dependable connected operations: a vacancy becomes a ready and approved listing, the enquiry becomes a tenancy, collections and repairs feed the same owner account, and every important exception has a responsible person and resolution path. Match the core financial/operational baseline before adding advanced AI, market-investment tools, or owners' association features.

See [the proposed workspace build plan](../specs/property-management-build-plan.md) for scope, architecture, releases, acceptance scenarios and success measures, and [`../property-management.md`](../property-management.md) for what was built.
