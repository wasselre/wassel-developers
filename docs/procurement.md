# Procurement

A site team asks for what it needs, a buyer compares supplier quotes, an approver awards, and the
order goes out only once Finance has reserved the money and Legal's terms are clear. The receiving
inspector then records what was accepted, so Finance can match the supplier's bill. Procurement
buys company-paid work only (ruling 1). Built from the workspace build plan
(https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "Procurement") on the shared groundwork
([shared-groundwork.md](shared-groundwork.md)).

Migrations `*_procurement_foundations.sql` (keys, roles, tables, helpers, file rule),
`*_procurement_orders.sql` (requests, packages, quotes, awards, orders, variations) and
`*_procurement_receiving.sql` (receiving and the screens' functions). Checks:
`scripts/test-procurement-database.mjs` (PGlite, run with the unit tests by
`scripts/procurement-database.test.mjs`) and `src/lib/procurement/procurement.test.ts`. Screens:
`src/pages/Procurement`, one file per section; client `src/lib/procurement`. Local QA on synthetic
data: `procurement-preview.html?section=orders&lang=en&role=inspector` (roles manager, buyer,
approver, requester, inspector).

## What happens

1. **Request.** A requester raises a request (project, building, cost code, need-by date, lines).
   A repeated submit with the same request key returns the same request. Someone other than its
   requester approves the need (`own_request`).
2. **Package.** A buyer groups approved requests of one project and one cost code under one scope
   (a note and a file). Changing the scope or the requests is a new scope version and voids the
   awards made on the earlier one.
3. **Quotes and comparison.** Each supplier's quote is kept exactly as received (its lines, whether
   its prices include VAT, the rate, lead time, validity, exclusions, the original file); a revised
   price is a new version and voids an award on the earlier one. The comparison shows each
   supplier's original lines beside the adjusted total compared; adjustments are separate rows
   with a reason. The lowest complete quote on the current scope is marked.
4. **Award.** The buyer recommends one quote version for the current scope version, with a reason
   (and, with only one quote, why no other was sought, unless the setting is off). Someone other
   than the recommender and the package's requesters approves it.
5. **Order.** The buyer drafts the order from the approved award; a draft follows a new award as
   a new order version. Every version change withdraws what was sent for the earlier version.
6. **The gates on issuing**, for the current order version:
   1. **Award**: approved for the current scope and quote versions.
   2. **Funding**: Finance answered `proc_funding` with `reserved`, or (Finance off or not set up)
      a colleague recorded dated evidence.
   3. **Legal**: the automatic exemption (the order is on Legal's current approved standard
      purchase terms, that exact version, and its total with VAT is within the limit; the limit
      starts empty, so every order goes to Legal, ruling 12), or Legal's clearance of this exact
      version (`cleared` or `cleared_with_conditions`), or dated evidence while Legal is off.
   4. **File**: the issued order file is saved first (made in the browser as a PDF with the
      company's identity, or a signed file chosen by the issuer); only then does the order show
      Issued.
   Whoever recorded the outside evidence for that order's funding or legal handoff does not issue
   it (owner ruling D-2, `evidence_recorder_issues`). The order screen names what blocks issue:
   Awaiting Finance, Awaiting Legal, Awaiting file, and the rest in `BLOCKERS`.
7. **Priced change.** After issue, a change of quantities or prices (or a new line) is proposed
   with a reason and approved by someone other than its proposer; it makes a new order version
   that goes through funding, Legal and issue again. A quantity never goes below what was already
   accepted.
8. **Receiving.** The inspector records each delivery: delivered, accepted, held and rejected. A
   draft moves nothing. Finalising needs a delivery note or photo; accepted never passes what the
   issued order holds, and the excess is held (deliver 13 against 12: 12 accepted, 1 held). A
   holder of `procurement.receiving.correct` (and `.inspect`) corrects a final receipt with a
   reason: a new receipt version, sent to Finance again. After a priced change is issued, a
   correction can accept what was held.

Amounts are always shown in four parts: before VAT, VAT rate, VAT and total (ruling 8). Dates are
Riyadh dates. Everything Procurement changes is in `app_proc_log`, which cannot be edited.

## Handoffs

On the shared handoff record, so a retry reuses the same handoff
([shared groundwork](shared-groundwork.md#handoffs-between-workspaces)).

| Type | When | Payload | Comes back |
| --- | --- | --- | --- |
| `pm_repair_buying` (in) | Property management hands over a company-paid repair | `{repair_id, unit_id, project_id, building_id, scope, need_by, approved_cost?}`; `approved_cost` is an amount `{before_vat, vat_rate, vat, total}` (a plain figure from an earlier sender also reads), written into the request's note as an Arabic line and an English line with grouped figures, and refreshed when a newer version of the repair arrives (a version with no `need_by` keeps the request's date) | `request_created {request_id, request_number}`, then `ordered {order_id, order_number}`, then `received {order_number, accepted: true}` |
| `proc_funding` | Send, per order version (sending a version again returns its requests while they still say what the version says, line numbers aside; otherwise `sent_content_changed`) | `{order_id, order_number, order_version, project_id, cost_code, supplier_party_id, amount, lines:[{line_id, line_no, description, qty, unit, unit_price, amount}]}` | `reserved {reservation_id, amount, basis}` or `held {reason}` |
| `proc_legal` | Send, per order version, unless exempt | `{order_id, order_number, version, supplier_party_id, total, amount, terms_mode, terms_file_id, standard_terms_version}` | `cleared`, `cleared_with_conditions`, `changes_required` |
| `proc_order_issued` | Issue, per issued version | `{order_id, order_number, order_version, funding_handoff_id, issued_file_id, amount, lines:[{line_id, line_no, description, qty, unit, unit_price, amount}]}`; lines with a quantity above zero, each with its order line number | `committed {...}` |
| `proc_receipt` | Finalising or correcting a receipt, per receipt version | `{receipt_id, order_id, order_number, order_version, lines:[{order_line_id, accepted_qty}], evidence_file_ids}`, **no prices** | `matching`, `matched`, `payable`, `paid` |

- `proc_receipt` is sent by the receiving inspector: Procurement's migration sets its sender key to
  `procurement.receiving.inspect` (parent decision D-3, 2026-11-10). Finance prices its lines from
  the `proc_order_issued` handoff of the same order and version.
- Repairs: a buyer takes on an open `pm_repair_buying` (one request per repair; a retry returns
  it). The repair as it stands decides who pays: anything but company-paid (`office` or `company`)
  is refused with `not_company_paid`, and a repair already in a package with
  `repair_in_progress`. A buyer may refuse one for another reason (`refused_by_procurement`). The
  request is approved by Property management's approval. Issue and receiving tell Property
  management `ordered` and `received`; someone who cannot answer it (an inspector without
  `procurement.requests.view`) leaves the update waiting, the request shows it, and a buyer sends
  it with «إبلاغ إدارة الأملاك / Update Property management».
- **Acting follows the acting side's own key** (groundwork, 20261111140400). Taking on, refusing
  and updating a repair needs `procurement.requests.view` to reach that handoff
  (`handoff_side_reaches(h, 'to')`; taking on a new one needs it at `all`). A new order version and
  a cancellation withdraw what the order has waiting with Finance and Legal, so they need
  `procurement.orders.view`, the sending key, to reach those handoffs: at `own` the ones you sent or
  worked on, at `team` your team's. Answered ones count too while they answer the order's current
  version (R17-B-2), so an `own` editor does not cancel a colleague's order once Finance or Legal
  has answered it. Otherwise they are refused with `sent_out_of_reach`, the order
  shows why, and its new-version and cancel buttons stay hidden; a delivery note, which withdraws
  nothing, can still be changed. Procurement does not withdraw them signed out on the editor's
  behalf, which would leave the handoff without who withdrew it: give order editors
  `procurement.orders.view` at `all` (the seeded Buyer, Project approver and Manager have it).
  Evidence is recorded on the groundwork's own function, which checks the evidence key.
- **Cancelling releases Finance's reservation** (R17-B-1, agreed with Finance). Open funding and
  legal requests are withdrawn; then Procurement calls Finance's `app_private.fin_order_cancelled(order,
  reason)` (Finance's 20261111162000), which releases every reservation of the order, in any version,
  that is still reserved or held, logs it in Finance's history, and works whether Finance is on or off.
  If Finance holds a commitment for the order it refuses (`order_committed`) and the cancel rolls back.
  Finance's answer on the funding handoff stays as given. The order's history records how many
  reservations were released. The call is looked up when it runs, so a database without Finance cancels
  as before.
- Files named in payloads use keys ending `_file_id` / `_file_ids`. They are not restricted files
  (Procurement's files open only when not restricted, below).

## Settings

In `app_workspaces.settings->'procurement'`, changed by holders of `procurement.settings`
(`app_proc_settings_save`, every change logged): the Legal exemption limit in SAR with VAT (empty:
every order goes to Legal), whether a single-source award needs a reason (default yes), the usual VAT
rate (15), and the number prefixes (`PO`, `PR`, `RFQ`, `GRN`; numbers are prefix-year-sequence).
The same screen switches Procurement off (with a reason) or on; while it is off every change is
refused with `procurement_off` and other workspaces' handoffs to it go the evidence path.

## Supplier trade details

Procurement's part of the shared party list, `app_parties.trade`, written by
`app_proc_supplier_trade_save` (it checks the shape, then saves through `app_party_save`):
`{status: approved|provisional|suspended, status_reason (required when suspended), categories[]
(up to 12), lead_time_days, payment_terms_days, contact_name, contact_phone, notes}`. A suspended
or archived supplier gets no new quote, award or order (`supplier_suspended`,
`supplier_archived`). Bank details are Finance's; the Suppliers screen only shows whether a
verified account exists.

## Access

Every key is a row of `app_permission_catalog` (kind `procurement`) with Arabic and English labels,
checked in the database functions (`app_private.proc_require`, `proc_holds`, `proc_sees`) and
opened in the browser by `PROCUREMENT_PAGE_GRANTS` (`src/lib/procurement/pageGrants.ts`). The
browser only hides what the database refuses. Acting on an order follows the same scope as seeing
it: an order outside your `procurement.orders.view` scope is not found for any action either.

Each list follows its own key and that key's scope alone (R17-B-7): Requests by
`procurement.requests.view`, Orders by `procurement.orders.view`, and their pages open by those
keys. Holding `procurement.packages.manage`, `procurement.requests.approve` or
`procurement.awards.approve` does not widen them. What a buyer or approver needs from other rows comes
through their own lists: a package shows its requests, Approvals shows what waits for the approver
(with the order behind a priced change), and an approver can still open that order.

Lists work out the caller's scope on every Procurement key, their team, and what the orders' gates
read (Legal's current terms, the exemption limit, whether Finance and Legal are on) once per call
(`app_private.proc_ctx`, `proc_gate_ctx`), then test each row with plain lookups (`proc_reaches`,
`proc_has`), as the groundwork's handoff list does (20261111140450). The PGlite checks prove each
list shows exactly the rows its own key's scope covers, each with the same content as its own read.

| Key | Scoped | Opens | Seeded to |
| --- | --- | --- | --- |
| `procurement.today.view` | own / team / all | Today | requester (own), buyer, approver, inspector (own), Manager |
| `procurement.requests.view` | own (raised by you) / team / all | Requests; at `all` with `procurement.packages.manage`, taking on repairs (it is the receiving key of `pm_repair_buying`, and handoffs follow the role's scope, D-6) | requester (own), buyer, approver, Manager |
| `procurement.requests.create` | | Raise requests, edit them until approved | requester, Manager |
| `procurement.requests.approve` | | Approve or reject the need | approver, Manager |
| `procurement.packages.manage` | | Packages, quotes, comparison, recommendation; set a request's project and cost code before packaging | buyer, Manager |
| `procurement.awards.approve` | | Approve awards and priced changes | approver, Manager |
| `procurement.orders.view` | own (drafted or issued by you, or carrying your requests) / team / all | Orders with prices; sender key of `proc_funding`, `proc_order_issued`, `proc_legal`. Order editors who change or cancel orders their colleagues sent for funding need it at `all` (`team` covers a teammate's): see "Acting follows the acting side's own key" | buyer, approver, Manager |
| `procurement.orders.issue` | | Draft, send, issue and change orders; evidence key of `proc_funding`, `proc_order_issued`, `proc_legal` | buyer, Manager |
| `procurement.receiving.inspect` | | Deliveries without prices; sender and evidence key of `proc_receipt` | inspector, Manager |
| `procurement.receiving.correct` | | Correct a final receipt with a reason | Manager |
| `procurement.history.view` | | Change history on every row | buyer, approver, Manager |
| `procurement.settings` | | Settings, the exemption limit, switching Procurement off | Manager |
| `procurement.suppliers.view` / `.manage` | | The shared party list / trade details (groundwork keys) | buyer (both), approver (view), Manager |

Working roles: Site requester, Buyer, Project approver, Receiving inspector; the Manager holds
every Procurement key; the default Member holds nothing. Second-person rules, enforced in the
database whatever the roles: a requester does not approve their own need or an award on a package
holding their request (`own_request`); a recommender does not approve their recommendation and a
proposer not their change (`own_recommendation`); whoever recorded outside evidence for an order
does not issue it (`evidence_recorder_issues`); the sender of a handoff does not record its
evidence (groundwork, `evidence_by_sender`).

The receiving inspector holds no key that shows prices: deliveries and receipts list quantities
only (`app_proc_deliveries`, `app_proc_receipt`), and the only handoffs inspectors see are
receipt handoffs, which carry no prices.
A receiving inspector needs only `procurement.receiving.inspect` (plus `procurement.today.view`
for the Today page): it opens Deliveries, records and finalises receipts, and sends `proc_receipt`
(its sender and evidence key). The inspector who sent a receipt does not record evidence for it;
another inspector does (D-2). Every issued order version opens `proc_order_issued` with its lines
and prices, whether Finance is on or off, so Finance can price any receipt from it.

## Files

- **Attaching.** Every file a Procurement row carries is linked in `app_proc_files` (request
  specification, package scope, a quote's original, order terms, the issued order, delivery notes
  and evidence). The trigger `app_proc_files_attach_guard` refuses a file the attacher neither
  uploaded nor can already open (`file_not_yours`, through `app_private.file_attachable`). Files
  that are part of what was sent or received (a quote's original, order terms, the issued order,
  the files of a final receipt) are not removed (`file_locked`).
- **Opening.** The read rule `app_files_follow_procurement` on `public.files` opens a file that is
  not restricted and not a call recording to whoever sees the row it hangs on
  (`app_private.file_proc_visible` → `proc_entity_visible`): requests to their viewers under
  `procurement.requests.view` (by scope) and to buyers and approvers; packages and quotes to
  `procurement.packages.manage` and `procurement.awards.approve`; orders and changes to
  `procurement.orders.view` (by scope) and approvers; receipts to inspectors and
  `procurement.orders.view` (by scope). A restricted file never opens through this rule. The rule
  is additive: no existing rule on `files` changes.
- **Finance and Legal** open only the files a handoff names (`terms_file_id` in `proc_legal`,
  `issued_file_id` in `proc_order_issued`, `evidence_file_ids` in `proc_receipt`), through the
  groundwork's own rule (`app_files_follow_groundwork`), and only while that handoff is live or was
  acted on: a draft order cancelled before anyone answered closes its terms to Legal again. Finance
  never sees an order's terms. Under owner decision D-4 that rule also carries a restricted paper a
  handoff names.
- The PGlite checks prove that `file_visible_now` and `file_attachable` equal each person's own
  query for these files.

## Not in v1

Stock and warehouses, a supplier portal or messages, e-signature, connections to purchasing
systems, bills of quantities with progress certificates and retention (the plan's list). Also not
here: closing an issued order short (cancel works on drafts only), and telling Finance about it.
