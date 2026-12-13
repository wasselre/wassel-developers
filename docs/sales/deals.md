# Deals: from reservation to keys handover

Owner request, 2026-10-25: after a reservation there was no place to see all
reservations, follow a deal, or record what happens next. The deals view of the
manager board (`/sales-workspace/overview?view=deals`, `docs/sales/manager-board.md`)
lists every reservation by stage; `/sales-workspace/deals` still opens it. A deal
panel takes it from the request to the keys.

Owner decisions:
- The deal ends at the **keys handover**.
- ~~Only the **payment method** is tracked (cash or bank financing), not an instalment schedule.~~ Superseded on 2026-11-01: a deal can carry a dated schedule, shown in the deal panel ([brokers-and-collections.md](brokers-and-collections.md)). The payment method stays as described here.
- **The role decides how many deals someone sees.** «عرض الصفقات» (`deals.view`) is own, team or all in Roles settings. It was seeded so nobody's access changed: all for roles with `reservations.manage`, own for the others.

## Stages

Stages are worked out from recorded facts only (`dealStage` in `src/lib/deals/deals.ts`):

| Stage | When |
| --- | --- |
| طلب حجز Requested | The reservation is a draft: sending, signing, receipt and confirmation are on its progress card |
| حجز مؤكد Confirmed | Confirmed, no payment method chosen yet |
| تمويل Financing | Bank financing chosen; financing not completed |
| الإفراغ Title transfer | Cash, or financing completed, until the transfer is done |
| التسليم Handover | Title transferred (the sale is recorded) until the keys are handed over |
| مكتمل Completed | Keys handed over |
| استرداد Refund | Cancelled or expired with a refund requested or approved |
| منتهي أو ملغي Closed | Cancelled or expired (shown for 180 days) |

"Needs action" flags:
- A hold ending within 3 days, or already ended
- A form not sent, or a receipt waiting for confirmation
- No payment method chosen
- No financing update for 7 days, or a bank refusal or low valuation needing a decision
- A transfer or handover date that has passed, or no handover date set
- A refund not paid yet

## The steps (database, `app_deal_action`)

Migration `20261025200000_deals.sql` is additive: `app_deals()`, `app_deal_action(action, tx, payload)` and the helper `deal_record`. Nothing existing is replaced. Writing needs the client's agent (the reservation's `sales_rep`) or `reservations.manage`. Reading needs the client in the caller's scope.

| Action | Rules |
| --- | --- |
| `set_method` | Cash or financing; a confirmed or sold deal; locked once the transfer is done |
| `financing_step` | Financing chosen. Steps: documents, submitted to the bank, valuation, approval, cheques, contract, completed. A refusal or a valuation below the price is recorded as a step. Kept in the deal's `financing` record (`reservation_id`), with steps, bank, amount, submitted and approval dates. **Completed needs the bank's name and its approval or contract reference, or the bank's letter** (since 2026-11-03, [lead-to-keys.md](lead-to-keys.md)) |
| `transfer_step` | Cash, or financing completed. Steps: form issued, scheduled, completed, with date and deed number. Kept in the deal's `ownership_transfer` record. **Completed records the sale:** the reservation becomes `sold` and the unit `sold`, through the same function as the unit drawer's «تسجيل البيع» (`reservation_sale_complete`). It needs the deed or sale-contract number, or the transfer document uploaded to the deal, kept as `sale_evidence` |
| `handover` | After the transfer. Planned date, inspection and snag notes, and an optional signed report (a file uploaded to the reservation). Keys handed, with who received them and the date, completes the deal |
| `extend_hold` | Holders of «تأكيد الحجوزات» (`reservations.confirm`) only. Sets a confirmed reservation's end to the end of a chosen day (after today, within a year), with a reason |
| `note` | Any deal; a line on the timeline |
| `state` | One deal with its financing, transfer, handover and timeline |

A confirmed reservation's hold ends on its reservation date (from settings) unless it is sold. While the hold has ended, no step and no sale can be recorded until a manager extends it, or it is cancelled with a reason. Since 2026-11-03 it no longer expires by itself: before, whoever next opened the inventory page expired it, which closed its schedule and cancelled its commission ([lead-to-keys.md](lead-to-keys.md)). Every step is a row in `app_inventory_events` (`deal_<action>`), shown on the deal's timeline with who and when.

The financing and transfer records carry `client_id`, `project_id`, `unit_id`, `sales_rep` and `reservation_id`, so the existing sales automation runs unchanged:
- Client stages move تمويل → الإفراغ → مغلق ناجح, with their follow-up tasks (`docs/sales/process.md`).
- The «تم إتمام البيع» outcome on a transfer follow-up still closes the client without touching the deal. Record the transfer in the deal so the unit shows sold.

## Screens

- **The tab** (`src/pages/Sales/Deals/DealsPage.tsx`):
  - A row of stages with counts. Each count is exactly what its chip shows under the other filters.
  - Reservation requests from the company website above it, for holders of `reservation_requests.view` ([lead-to-keys.md](lead-to-keys.md)).
  - The header is one row: the title, its explanation behind ⓘ, and refresh. The stages wrap on a tablet and swipe on a phone.
  - Filters on one row: search by client, phone, project or unit; needs action; and, in the sheet, project, agent (managers) and payment method.
  - One card per deal: client, project and unit, stage, days in the stage, price, method and bank, and two lines on every card: «الحالة الآن» Status now and «بانتظار» Waiting for (`dealLines` in `src/lib/deals/deals.ts`, from the facts `app_deals` already sends). The chips under them keep only what is about time: a hold ending or ended, a late transfer or handover, no financing update for 7 days.
  - The tab uses page id `sw_deals` (`deals.view`). It is hidden in the phone simple view, like Clients.
  - The view uses page id `sw_deals`. It is hidden in the phone simple view, like Clients.
- **The deal panel** (`DealPanel.tsx`):
  - The reservation's progress card (`ReservationGates`), with the hold and extension.
  - Payment method, the instalment schedule (with `collections.view`), bank financing, الإفراغ and the handover, each showing its recorded steps and the form for the next one.
  - Notes and the timeline.
- **Links:** «فتح الصفقة» on the client's reservation card (follow-up page) and in the unit drawer opens `/sales-workspace/deals?deal=<id>`, which lands on the board's deals view.

## Checks

- `node scripts/test-reservation-signing-database.mjs` — the deals checks:
  - scopes for agent, other agent and manager
  - financing steps and the single financing record
  - client stages
  - the transfer recording the sale
  - the handover rules
  - the hold and the manager's extension
  - notes on a request
- `npx vitest run src/lib/deals` — stages, flags, filters and counts.
- `design-standard-brokers-preview.html` (DEV, no backend; it replaced the old `deals-preview.html`): the tab and the panel on synthetic deals in every stage, Arabic and English, as a manager or an agent.
- Release under the lock with `scripts/reservation-signing/release.mjs` (`--history`, `--dry-run`, `--apply`, `--verify`).
