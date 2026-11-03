# From lead to keys (wave 4)

Owner request, 2026-11-02: build wave 4 of the build plan ("Build plan: Wassel for Developers and property management"), the in-app part, plus wave 2's reminders fix. Gate: the first reservation started on the website reaches confirmation; when two people reserve one unit, only one wins; a receipt alone never marks a unit sold; the manager board's counts match their rows. Acceptance tests from section 10 of the Nuzul audit: I02, I03, D01, D02, D03, C01, R01, R02.

Migrations `20261103300000` to `20261103300500`. Each patches the current body of the functions it changes (`pg_get_functiondef`) and stops if a patched text is not found exactly once, so a company whose functions differ fails loudly instead of half-applying. Checks: `node scripts/test-lead-to-keys-database.mjs` (25 PGlite checks on the real chain). Like the reservation and collection suites it runs on its own, not inside `npx vitest run`: in parallel with the unit tests its load makes a timing test miss its limit. Run it for any change to these functions and at release.

## One winner per unit (I02)

The unit row is locked first on every path (the commercial lock order), and the unique index `app_one_confirmed_reservation` allows one confirmed reservation per unit. What changed:

- The second confirmation is refused with `WS409 unit_taken`, naming the reservation that holds the unit ("This unit is already reserved for another client (reservation 2026-11-03-ABCD1234)…"). Screens word it in Arabic and English (`src/lib/deals/errors.ts`).
- The winner's confirmation writes a `unit_taken` event on every other open request for the unit, with who confirmed the winner, which one and when. The losing request stays a request: if its client paid, a person cancels it with a reason and the refund follows.
- The losing request's customer link stops: opening it says the unit is no longer available, and signing or uploading a receipt is refused. No new link can be sent for it. The deal shows the flag «الوحدة محجوزة لعميل آخر» and the reason.

`reservation_unit_holder(tx)` says which reservation holds a request's unit.

## The unit and its reservations agree; expiry and release (I03)

- **The unit follows its reservations.** `inventory_reconcile` no longer reads the clock for reservations: a reservation holds the unit until its expiry is processed, and processing changes the reservation and the unit in one transaction.
- **Expiry, as approved** (`docs/reservation-signing.md` 2026-10-19, `docs/sales/deals.md` 2026-10-25):
  - A request without a receipt expires on its date.
  - A request with a receipt never expires on its own.
  - A confirmed reservation whose hold ends waits for a manager, who extends it (with a reason) or cancels it (with a reason). Its deal steps and its sale wait meanwhile; the unit stays reserved for the client; the board's `reservation_hold_ending` alarm says so.
- **Before**, a confirmed reservation past its date was expired by whoever next opened the inventory page or wrote to the unit. That closed its instalment schedule and cancelled its commission, so a paid deal could lose its unit without anyone deciding it. *The owner confirmed the new rule on 2026-11-03:* a confirmed deal is never released automatically, not even after a grace period; a manager extends or cancels it.
- **Expiry is the system's.** `reservation_expire_due(unit, now, via)` is the one implementation: the event has no person, `by: system`, the reason (`request_expired`, `offer_expired`) and the due time, whatever triggered it (`write`, `refresh` or `tick`). The reservation keeps `expired_at` and `expired_reason`.
- **On time.** `reservation_expiry_tick` is a new step of `app_ops_tick`, after collections. It switches nothing on: the tick runs only where its schedule (`app-ops-tick`) exists, and nothing here adds or removes a schedule. Without the tick, expiry still happens before any write on the unit and when the inventory page refreshes, as before.
- **Consistency of the steps.** `app_deal_action` now locks the unit before the reservation, the order every other path keeps, so a deal step and a unit action on one deal can no longer deadlock. Management holds keep their own rule (block or unblock with a reason).

## Reasons and evidence (D01, D02, D03)

| Step | Kept |
| --- | --- |
| Cancelling a reservation | who, when, and the reason (required; `cancel_reason`, and on the event) |
| Withdrawing a customer link | who, when, and the reason (required); a new link replacing the old one is recorded as `replaced_by_new_link` |
| A price below the list price on a request | who approved it, when, and why (required; `discount_reason`) |
| Approving an offer's discount | who, when, and why (required; `approval_reason`) |
| Extending a hold | who, when, why, from and until (unchanged) |
| Expiry | the system, the reason and the due time |
| Bank financing completed | the bank's name, and its approval or contract reference or the bank's letter (required) |
| The title transfer completed, which is the sale | the deed or sale-contract number, or the transfer document uploaded to the deal (required) |
| Keys handed | who received them and when (unchanged) |

- **One sale, everywhere.** `reservation_sale_complete` records the transfer and the sale together. The deal's transfer step and the unit drawer's «تسجيل البيع» both go through it, under the same rules: a confirmed reservation whose hold has not ended, the payment method chosen, bank financing completed when the client finances, and the evidence above. Who sold it, when and on what evidence is kept on the reservation (`sold_by`, `sold_at`, `sale_evidence`) and in the transfer's steps.
- **A guard on the rows.** No reservation becomes sold unless it was confirmed and carries that evidence, whatever path writes it (`a1_app_reservation_sale_guard`). A receipt, a signature or a payment never sells a unit; a receipt alone confirms nothing.
- **Older screens.** Screens from before this release send `notes` for some of these; `notes` is still read as the reason. The unit drawer's cancel and sale and the offer approval now ask for the reason or the number; the deal panel asks for the financing reference and the deed or document. Between the migration and the app's deploy, an old screen that sends no reason is refused with a clear message.

## Collections (C01)

What `app_collection_action` already did is kept; these close its gaps:

- **Exact amounts.** A schedule from a plan adds up to the deal less the fee to the halala, on any price (checked on 1,234,567.89). A schedule never adds up to more than the deal less the fee, even with "must match the deal" off.
- **One payment per request.** Every payment carries its form's request id (`request_required` otherwise). The same request again returns the payment it made and writes no second event. The same id on another instalment or amount is refused (`WS409 request_reused`), also when two such requests arrive at once.
- **Overpayment** stays refused per instalment (`payment_over`).
- **History.** A recorded payment is never deleted or edited; it changes once, when it is reversed with a reason. A trigger on `app_instalment_payments` enforces it whatever path writes. Removing a person's account still clears their name (`ON DELETE SET NULL`).

## Reminders only from the tick (R02, wave 2)

- Opening Collections no longer runs the reminder step. `app_collection_reminders_run()` now only reports; screens from before this release still call it and it creates nothing. Reminders are made only by `app_ops_tick`. Switching the tick on is the owner's decision; nothing here changes it.
- Each run of the step is recorded (`app_collection_reminder_runs`), with its last failure, which also raises the `collection_reminder_failed` alert without stopping the tick's other steps.
- `app_collection_reminder_status()` (`collections.view`) gives the Collections page its status line (`TickStatus.tsx`): whether the tick is scheduled (pg_cron's `app-ops-tick` and its last run, where installed), when the step last ran and what it made, how many reminders are due and waiting for it, and when the schedules and payments last changed. It reads "running" only after a run in the last 5 minutes.
- `collection_reminders_due` is the one implementation of which reminders are due: the step makes them, the status counts them.

## The manager board's counts match their rows (R01)

- The pipeline counts unique clients, and its lists now do too: `board_stage_rows` is one row per client and stage, and `board_pipeline` adds it up. A stage opens `stage:<stage>`, its "reached the next stage" figure `stage:<stage>:moved`, each "where they are now" figure `stage:<stage>:now:<bucket>`.
- A rate opens its denominator, each row with its result: attendance `attendance:decided` (attended or no-show), tasks `task_due:counted` (on time, late or not done). The parts open too.
- Each salesperson's cell opens that person's rows. The previous period opens the previous period's rows. Service misses per person open the person's view, where each service card lists its cases.
- Every list states its period and that it has the figure's scope. If a list ever disagrees with its figure, it says so instead of hiding it.
- An unknown denominator stays unknown: a rate with nothing behind it is `NULL` ("No data"), unchanged.
- The deals view: each stage chip and "needs action" count exactly what they show under the other filters (`stageCounts(rows, now, filters)`).

## Reservation requests from the company website

The in-app side. The website's form and visit booking are the website session's phase 2.

- **Where it plugs in.** In `app_private.site_lead_to_sales` (the website's file), after `app_private.sales_intake` returns the client, for a lead of kind `reservation`:

  ```sql
  PERFORM app_private.reservation_request_create(jsonb_build_object(
    'client_id', cid, 'unit_id', l.unit_id, 'source', 'website', 'source_ref', 'website:' || l.id,
    'name', l.name, 'phone', l.phone, 'message', l.message, 'lang', l.lang, 'requested_at', l.created_at));
  ```

  `app_site_leads.kind` needs `'reservation'` in its check. The function never raises for a business reason: a unit no longer open keeps the request as `unit_unavailable`, so the client is still called. The same `source_ref` twice keeps one request. When the client has no open task, the client's owner gets one (`sales_request`); when that cannot be made, the request says so (`task_error`) and the `reservation_request_task_failed` alert is raised.
- **In Sales.** Deals shows «طلبات الحجز من الموقع» to holders of `reservation_requests.view` (own, team or all by the client's owner, seeded with the same scope as `deals.view`). «بدء الحجز» opens the reservation tool on the request's client and unit; the draft carries `source_request_id`, which marks the request started and links the two (`reservation_requests.manage`). «رفض» needs a reason, kept with who and when.
- **From there** it is the usual chain: the customer link, the signature, the receipt, the confirmation. The deal shows «طُلب من الموقع».

| Key | Scoped | Opens | Seeded to |
| --- | --- | --- | --- |
| `reservation_requests.view` | Yes | The website requests in Deals | Every role with `deals.view`, with the same scope |
| `reservation_requests.manage` | | Starting or declining one | Every role with `deals.view` |

## Checks

`node scripts/test-lead-to-keys-database.mjs`, 25 checks:

- **I02:** two confirmations, one winner and one named conflict on the loser's record; a forced second confirmed row is refused by the index; the losing customer link refuses signing and receipts.
- **I03:** a request expires on its date as the system with its reason, by the tick or by a write; a request with a receipt waits; a confirmed hold that ends keeps its unit until a manager extends or cancels it; cancelling keeps both consistent; the deal step's lock order.
- **D02:** reasons for cancellation, link withdrawal (and replacement), discount on a request and on an offer.
- **D03 and D01:** a receipt alone confirms and sells nothing, by any path; the sale is the transfer with its evidence from the drawer and from the deal; financing, transfer and keys each keep their own evidence, in order.
- **C01:** exact sums on an awkward price, never more than the deal, one payment and one event per request, a reused id refused, overpayment refused, a reversal keeps the payment and nothing edits or deletes one.
- **R02:** opening Collections makes nothing, the tick does and is recorded, staleness shows, a failing step is recorded and alerted while the tick goes on.
- **R01:** for the manager, a person picked by the manager and an agent, every figure on "How sales is going" (pipeline, its moved and where-now figures, every outcome and its parts, open work, the previous period, every salesperson's cells) equals the rows its list opens.
- **Gate:** a request from the website reaches confirmation through the customer link (opened, signed, receipt uploaded, confirmed by the agent); an unavailable unit keeps the request; declining needs a reason; a request with no task says so.

Unit tests: `npx vitest run src/lib/deals src/lib/salesBoard`. Previews (DEV, no backend): `deals-preview.html` (website requests, the losing request's notice, evidence on the transfer step, counts under filters), `manager-board-preview.html` (every figure's lists, the previous period, the salesperson cells), `brokers-collections-preview.html` (the reminders status), `reservation-signing-preview.html` (the "unit taken" customer page).

**Not proven here:** two confirmations racing on two real database connections. PGlite has one connection, so the race is covered by the unit lock and the unique index, which Postgres enforces across connections; a two-connection run belongs to the release check on the test company.
