# Finance

The Finance workspace (owner, 2026-11-09; workspace build plan
https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "Finance"). The Finance controller sets
project budgets by cost code and reserves money before an order goes out; the AP accountant matches
each supplier bill to its order and its accepted delivery; approved bills go to the company's
accounting system as an import file; the accounting system's bill number and the bank's payment
evidence come back. **Wassel never moves money.** It is its own workspace kind (`finance`, sort 34),
separate from Property Management's Finance tab, which keeps owners' and tenants' money.

Migrations `*_finance_foundations.sql`, `*_finance_bills.sql`, `*_finance_payments.sql` (block
130000). Database checks: `scripts/test-finance-database.mjs` (PGlite, the real migrations, synthetic
data; run with the unit tests by `scripts/finance-database.test.mjs`). Screens: `src/pages/Finance`;
client: `src/lib/finance`; local preview with synthetic data: `/finance-preview.html?section=bills&lang=en&role=ap`
(`role`: manager, controller, ap, treasury; `procurement=off` shows the manual path).

## VAT, shown everywhere

Every amount Finance stores and shows has four parts: before VAT, the VAT rate, VAT and the total.
VAT is worked out in one place, `app_private.fin_amount`: the amount before VAT times the rate, rounded
to the halala. Amounts leave the database as strings with two decimals; the browser only shows them
(`src/lib/finance/money.ts`), and previews a form's VAT with the same rule before the database answers.
Amounts another workspace sends (`{before_vat, vat_rate, vat, total}`) are kept as sent, once before VAT
plus VAT equals the total.

Whether VAT counts against the budget is the **budget basis**, a company setting (Controls) that starts
as the total including VAT. A project may override it (Project costs). Every budget table shows both
columns, the basis in force is printed above it, and "available" follows the basis.

## Who uses it

| Role (seeded) | Holds | Never |
| --- | --- | --- |
| Finance controller | Today, project costs, drafting and approving budget versions, funding decisions and commitments, bills (all), bill approval within its limit, cost codes, approval limits, history, payees and bank details | Approves a budget or bill it prepared |
| AP accountant | Today (own), project costs, bills (all), registering and correcting bills, resolving price, no-order and duplicate holds, exports, postings, payment requests, history, payees and bank details | Approves bills or payments |
| Treasury approver | Today, bills (all, so its steps update the handoffs), payment approval and evidence, payees (masked) | Bank details, approving its own request |
| Manager | Every Finance key, settings included | — |
| Member (default) | Nothing | — |

Payroll is outside the app in v1; HR's payroll reviewer works in HR.

## Sections

One route, `/finance/:section`, each section opened by its own page grant (`src/lib/finance/pageGrants.ts`):

- **Today** — what needs the person now, in their keys and scope (`app_fin_today`).
- **Project costs** — per project and cost code: approved budget, reserved, committed, approved but not
  posted, posted, paid and billed outside orders, each before VAT and total, and available on the basis
  (`app_fin_costs`). Budget versions (`app_fin_budget*`). Procurement's funding requests and issued
  orders (`app_fin_funding`, `app_fin_funding_decide`, `app_fin_commit`).
- **Bills** — accepted deliveries, company-paid repairs and legal holds sent to Finance
  (`app_fin_bill_inbox`, `app_fin_receipt_take`, `app_fin_repair_take`, `app_fin_legal_hold_take`); the bill
  list; registering a bill; a bill's page with ordered, accepted and billed quantities side by side, every
  hold with its owner, its versions, approvals and files (`app_fin_bill*`, `app_fin_hold_resolve`).
- **Payments** — posted bills to request payment for, requests waiting for a second person's approval,
  approved payments waiting for evidence (`app_fin_payment*`).
- **Exports & reconcile** — the export file, typing or importing the accounting system's numbers, and what
  is stuck between steps (`app_fin_export*`, `app_fin_posting_record`, `app_fin_postings_import`, `app_fin_reconcile`).
- **Payees** — the shared party list as payees; bank details owned by Finance (`partiesApi`).
- **Controls** — settings, approval limits, the export layout, cost codes, switching Finance off, history.

## The money's path

1. **Budget.** A cost code list (`app_fin_cost_codes`; codes are retired with a reason, never deleted). A
   project's budget is versioned: a draft is prepared by one person and approved by another
   (`four_eyes_required`); approving a new version marks the earlier one replaced, which stays as it was.
2. **Funding (`proc_funding`).** The controller reserves the order's amount against the approved budget
   line for its cost code (refused `budget_exceeded` above what is available on the basis), or holds it with a
   reason Procurement sees. A request whose cost code Finance does not know can be given one; a request
   Finance cannot read is refused (`funding_invalid`). Retrying the request is the same handoff and the same
   reservation. A new order version releases what the earlier one reserved. Cancelling a draft order in
   Procurement releases every reservation still reserved or held for it, in the same transaction: Procurement's
   cancel calls `app_private.fin_order_cancelled(order_id, reason)` (R17-B-1), which logs each release with the
   reason, releases nothing a second time, and refuses `order_committed` for an order Finance has committed.
   Answers: `reserved {reservation_id, amount, basis}` or `held {reason}`.
3. **Issued order (`proc_order_issued`).** Its reservation becomes one commitment (one per order version) and
   any remainder is released; the order's lines and prices are copied onto the commitment for matching. An
   order whose funding was settled by evidence while Finance was off is committed without a reservation and
   marked so. An order whose issue was settled by evidence while Finance was off is committed once Finance is back
   (its handoff stays as the evidence settled it); until then its bills match the issued order's lines and take
   their project and cost code from its funding request, and such a bill counts against the budget as a bill
   outside an order until the commitment absorbs it. Answer: `committed {commitment_id, reservation_id, released_remainder}`.
4. **Delivery (`proc_receipt`, no prices).** Taken on when Finance knows the issued order and version (a
   `proc_order_issued` handoff for the same `order_id` and `order_version`, whatever its answer mode), else refused
   `receipt_order_unknown`. Prices always come from the issued order's lines, through Finance's own row.
5. **Bill.** Registered once per supplier and normalised bill number (case, spaces, punctuation, Arabic digits
   and leading zeros ignored; refused `bill_duplicate`), with its file. A corrected bill is a new version.
   Matching sets holds:
   - quantity: more billed (here and on other bills of the order) than accepted — cleared only by a corrected
     bill or a further delivery;
   - price: a unit price above the order's (plus the company's tolerance), or a repair bill above its approved
     cost — resolved with a reason;
   - no order: a bill outside any order while Procurement runs — resolved with a reason;
   - possible duplicate: same supplier, total and date — resolved with a reason;
   - legal: a Legal hold in force on the supplier — cleared only when Legal lifts it. Approval reads the holds
     in force even before Finance applies the handoff.

   Approval runs matching again, needs every hold resolved, is within the approver's limit, and is never by
   whoever registered or corrected the bill. Each delivery is answered from the bills that cover it only: per
   order line, the deliveries' accepted quantities (earliest first) are taken by the bills' quantities (earliest
   registered first). A delivery is `matching {bill_id, bill_ids}` while a covering bill awaits approval or part of
   it has no bill yet, then `matched` (approved), `payable` (posted), `paid` (paid in full); a delivery no bill covers
   is left as it is, and one whose bill was cancelled goes back to `matching` with no bill. A repair is answered
   `bill_registered`, `approved`, `posted {accounting_bill_number}`, `paid {paid_total}`. One repair has one live
   bill, whichever handoff version or sender names its `repair_id` (`repair_billed`; the existing bill is corrected
   instead, R17-B-6). Property sends a new approved cost as a new version of the same repair: the inbox shows the
   repair's bill next to it, and taking it on moves a bill not yet approved onto the new version, matches it again
   against the new cost and answers the new version `bill_registered`. A bill approved before the new cost stays as it
   is, and the new version is answered `billed_earlier {bill_id, bill_ref, bill_number, bill_status, bill_total,
   approved_total, below_bill}` so Property management hears back (R22-B-1). The bill keeps Property's latest approved
   total (`repair_cost_now`), and the bill page and the payable list flag it when that total is below the bill: a
   credit note, or paying only up to the approved cost, is Finance's call. A further bill for a difference is not in v1. Deliveries and the matching table show each order line's number and description, taken from
   the issued order's lines (R17-U-1).
6. **Export.** The browser builds the file in the company's layout from `app_fin_export_prepare`, saves it
   through the normal upload, and records the batch (`app_fin_export_record`). The same bills (same versions,
   same layout version) return the same batch; a bill goes in one batch only.
7. **Posting.** The accounting system's number and date, typed or imported from its file by Finance's reference
   (`FB-000123`); one posting per bill and one bill per number. A date on or before the closed-until date is
   flagged, never moved. Only a posting makes a cost show as posted.
8. **Payment.** A request on a posted bill, up to what is outstanding (open requests count), to the supplier's
   verified bank account and not while Legal holds the supplier; approved by someone other than the requester
   (refused if the account is no longer verified); then the evidence: date, the bank's or accounting system's
   reference and optionally its file. Recording the evidence checks again that Legal does not hold the supplier and
   that the account is still verified (R17-B-4); the screen offers it only then, and says the next step otherwise
   (wait for Legal or cancel; cancel, have the account verified and ask again; R22-U-1). A payment never exceeds what is outstanding. Approving a bill or a
   payment takes a second step that restates the amount (and, for a payment, the account).

With **Procurement switched off** (or not set up) a bill is registered against uploaded order and receipt files
and marked manual (`source = 'manual'`). With **Finance switched off** (Controls, with a reason) Finance does
not act in the app (`finance_off`), and handoffs to it go the shared evidence path.

**Legal holds** must name the supplier (`party_id`): a hold that names only an agreement is refused
`hold_party_required`, because Finance's bills are per supplier.

## Settings

`app_workspaces.settings->'finance'` over product defaults (`app_private.fin_settings`): `budget_basis`
(`total`), `default_vat_rate` (`15.00`), `approval_limits` per role key (empty: no limit), `price_tolerance`
(`0.00`), `closed_until` (none), `currency` (`SAR`), `export_layout` (`version`, `file_type` csv or xlsx,
`delimiter`, `date_format`, `columns` with headers). A layout change is a new layout version; a batch keeps
the layout it was made with. The layout waits for a sample import file from the company's accounting
system; the default is a CSV with common columns.

## Access

Keys (`app_permission_catalog`, kind `finance`), seeded to the Manager and the working roles in the same
migrations. The database checks every one in Finance's functions (`app_private.fin_require`); the browser
only hides what the person cannot use.

| Key | Scoped | Opens | Seeded to |
| --- | --- | --- | --- |
| `finance.today.view` | yes | Today (`finance_today`) | Controller (all), AP (own), Treasury (all) |
| `finance.costs.view` | | Project costs (`finance_costs`) | Controller, AP |
| `finance.budgets.manage` / `.approve` | | Drafting / approving budget versions | Controller |
| `finance.reservations.decide` | yes (D-6: requests and orders sent or worked on by you or your team) | Funding answers and commitments (receiving key of `proc_funding`, `proc_order_issued`) | Controller (all) |
| `finance.bills.view` | yes (own: bills you registered) | Bills (`finance_bills`); receiving key of `pm_repair_cost`, `proc_receipt`, `legal_hold` | Controller, AP, Treasury (all) |
| `finance.bills.register` / `.resolve` / `.approve` | | Registering and correcting; resolving holds; approving within limit | AP / AP / Controller |
| `finance.exports.run` | | Exports & reconcile (`finance_exports`) | AP |
| `finance.postings.record` | | The accounting system's numbers | AP |
| `finance.payments.request` / `.approve` / `.record` | | Payments (`finance_payments`) | AP / Treasury / Treasury |
| `finance.payees.view` / `.bank` (shared groundwork) | | Payees (`finance_payees`); bank details | Controller, AP, Treasury (view); Controller, AP (bank) |
| `finance.cost_codes.manage` | | Cost codes | Controller |
| `finance.limits.manage` | | Approval limits | Controller |
| `finance.history.view` | | Change history | Controller, AP |
| `finance.settings` | | Settings, export layout, switching Finance off, a project's basis | Manager |

Handoffs follow the owner's rule D-6 through Finance's receiving key. Finance's lists and Today's counts show, and
its actions (taking a handoff on, registering a repair's bill, applying a legal hold, deciding funding, committing an
order) act on, what that key reaches: with `finance.bills.view` at 'all' every delivery, repair cost and legal hold
sent to Finance; at 'team' those the person's Finance team sent or worked on; at 'own' those they sent or worked on,
so an own-scope clerk does not see new ones. A handoff someone sees only through another workspace's key (a Property
router who is also an own-scope Finance clerk, say) stays in that workspace's list and the groundwork's
`app_handoffs_list`; taking it on in Finance is refused `permission_required` (`app_private.fin_may_act`, which checks
`app_private.handoff_side_reaches(h, 'to')`, beside the groundwork's own checks). Whoever takes incoming handoffs on
holds the key at 'all' (all three seeded roles do); a lead can take them on and an own-scope clerk then works the bill.
`finance.reservations.decide` is scoped since R17-B-5, so funding requests and issued orders follow D-6 too; the
seeded roles hold it at 'all'. `finance.costs.view` alone does not reach them, so it shows Finance's own commitments
but not the requests.

The lists and counts work out each type's receiving scope and the caller's team once per call
(`app_private.fin_reach_of`, a plpgsql function the planner never runs per row) and test each row with the
groundwork's `app_private.handoff_reached` (`fin_receives`, `fin_handoff_row`), the way `app_handoffs_list` does;
check F21 holds the number of scope lookups steady as rows are added. Bills are seen at the scope of
`finance.bills.view` against whoever registered them: the bills, payments, reconcile, export and Today lists work
that scope and team out once per call (`app_private.fin_bill_reach`, `fin_bill_reached`) instead of asking per row;
the inbox builds the issued orders once per call, and the funding list works out each project and cost code's
available amount once (R17-B-3, check F23).

The workspace page `finance` opens for whoever holds any of these; each section checks its own page. The
receiving keys arrived with the functions that answer every type naming them. Other workspaces' checked
functions may call `app_private.fin_cost_code_active(code)` and `app_private.fin_cost_code_list()`.

## Files

A Finance file is attached by a Finance function after `app_private.file_attachable` (the person uploaded it
or can already open it): a bill's copy and, for a manual bill, its order and receipt; a payment's evidence;
an export file; a postings import file. Each is a row of `app_fin_files`. The read rule
`app_files_follow_finance` on `files` opens such a file to whoever sees what it hangs on
(`app_private.file_finance_visible`): a bill under `finance.bills.view` (own or all); a payment to holders of a
payment key or `finance.bills.view`; an export or import file to `finance.exports.run` or
`finance.postings.record`. Restricted files and call recordings never open this way. Finance's files are not
uploaded as restricted.

Files another workspace names in a handoff (a delivery's evidence, an issued order's file, a repair's
photos, under any key ending `file_id` or `file_ids`) open through the shared groundwork rules
`app_files_follow_groundwork` and, for named papers such as invoices and delivery notes,
`app_files_named_groundwork` (owner, D-4), to whoever sees the handoff; a handoff withdrawn or replaced before
anyone took it on stops opening them (D-5). Finance lists them with the groundwork's own reader
(`app_private.handoff_payload_file_ids`); its screens show each by name and say "ask the sender for access" when
it cannot be opened. A restricted bank letter used as bank-verification evidence opens to `finance.payees.bank`
holders through the groundwork.

## Tests

`scripts/test-finance-database.mjs` covers the plan's acceptance scenarios: reserving SAR 10,000 and
retrying (one reservation, one commitment); 40 panels received and 100 billed (a 60-panel quantity hold,
approval refused); a corrected bill for 40 approved, exported twice (one batch), posted twice (one posting),
paid SAR 2,000 with SAR 2,000 outstanding; switching the basis (both columns, totals follow); the preparer
approving their own bill and Legal approving funds (both refused); a repeated bill number (refused); a manual
bill with Procurement off. It also covers price, duplicate, no-order and legal holds, repairs, limits, the own
scope, the file rule (`file_visible_now` and `file_attachable` equal the person's own query), exports,
postings in a closed period, payments and Finance switched off, and the R17 corrections (F22–F25: cancelling
releases the reservation, scoped funding, scope worked out once per call, line numbers, the payment re-checks, one
bill per repair). The joint `scripts/test-purchase-to-pay-database.mjs` runs Procurement and Finance together.
Unit tests: `src/lib/finance/finance.test.ts`.

## Known follow-ups

- The export layout's default columns wait for a sample import file from the company's accounting system.
- A live connection to the accounting system, bank transfers, e-invoicing, retention and progress claims,
  foreign currency and payroll are not in v1.
- New Finance read functions read from the primary (they are not in `READ_ONLY_RPCS`).
- Bank verification takes no evidence, or any file (R17-B-8): whether it must be a bank letter is the owner's
  decision, recorded by the parent.
