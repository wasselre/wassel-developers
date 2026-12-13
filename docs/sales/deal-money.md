# A cancelled deal's money

Owner request, 13 Dec 2026 (Sales review, points 22 and 23). Before this, a cancelled reservation could be
refunded once, up to its deposit, by one person and with no proof. Instalments already paid could not be
refunded, and a deal nobody asked to refund left the list with the client's money in it.

Migrations `20261213210000_deal_money.sql` (refunds, deductions) and `20261213211000_deal_moves.sql` (moving
money to the client's other unit). They are released together, with the screens.

## The one rule

`available = paid - refunded - moved - approved deductions - what still waits`

*Paid* is the deposit received, plus the instalment payments that were not reversed, plus money moved in from
the client's other deals. What waits for
approval or payout holds its amount, so it cannot be spent twice. Only `app_private.deal_money_rows`
adds this up; every list, card and refusal reads it.

Example: 120,000 paid. 5,000 is kept as a fee and 50,000 refunded: 65,000 is still the client's. The
deal is **settled** only when nothing is available and nothing waits.

| `money_state` | Meaning |
| --- | --- |
| null | The deal is open, or closed with no money in it |
| `decision` | Cancelled or expired with money, or with a payment nobody confirmed, and nobody decided what happens to it |
| `deposit_check` | A typed deposit waits for a second person |
| `deposit_retype` | That person did not agree; type it again |
| `reversal_check` | An instalment payment was reversed and not recorded again; a second person agrees to it |
| `reversal_record` | They did not agree; record the payment again on this card |
| `choose_target` | A move waits for the deal it goes to |
| `to_approve` | A request waits for approval |
| `to_pay` | An approved refund waits for its payout |
| `open` | Nothing waits, but money is left |
| `settled` | Done |

## Cancelling

`app_inventory_action('cancel_reservation', …)` takes `money` beside `reason`:
`{ kind: 'refund' | 'keep' | 'move', target_reservation_id?, transfer_reference?, amount?, reason?, request_id, received_amount?, received_note?, payee?, payee_reason? }`. The
cancellation and the decision are saved together or not at all. With nothing paid, nothing changes. Money
may have arrived when there is a receipt, a confirmation, or a payment status of paid or cheque received:
a reservation with no receipt file still asks.

- A refund without an amount is everything paid. Keeping the money always needs its own reason.
- A deposit that was never confirmed, or saved as 0, is typed (`received_amount`). If the money never
  arrived it is 0. See "A typed deposit" below.
- A refund goes to the client. For somebody else, `payee` and `payee_reason` come with the request, so the
  approver sees them. They cannot change at payout (`payee_fixed`); another payee needs a new request.
- Deciding needs `refunds.request`. Somebody who cancels only through the inventory permission
  (`projects.edit`) can still cancel a deal with nothing paid, but not one with money in it.

## The steps (`app_deal_money_action`)

| Action | Permission | Rules |
| --- | --- | --- |
| `decide` | `refunds.request` | For a deal cancelled before this, or expired |
| `request` | `refunds.request` | Kind `refund`, `deduction` (penalty, admin fee, actual cost, other), `keep` (the rest) or `move`. A reason, and not more than what is available |
| `choose_target` | `refunds.request` | The open deal a waiting move goes to; can change until it is approved |
| `correct_deposit` | `refunds.request` | A typed deposit only, with a reason, never below what is used |
| `approve_deposit`, `reject_deposit` | `refunds.approve` | A waiting typed deposit (`check_id`); rejecting needs a reason |
| `agree_reversal`, `refuse_reversal` | `refunds.approve` | A reversed payment (`payment_id`); refusing needs a reason |
| `approve` | `refunds.approve` | A waiting step |
| `reject` | `refunds.approve` | A step not paid yet, with a reason; frees its amount |
| `withdraw` | `refunds.request` | One's own request, not approved yet |
| `pay` | `refunds.pay` | An approved refund: date (not in the future), method, and a reference or the payer's own receipt |
| `reverse` | `refunds.approve` | A payout or deduction recorded by mistake, with a reason; frees its amount |

Steps are never edited or deleted, whatever path writes. Each is in the commerce log with who, when, the
amount and the reason; the deal's timeline names the step without its amount. Deductions carry
`vat_treatment = 'undecided'` until Finance decides. `request_id` makes a repeated press one step.

An instalment payment on a closed deal cannot be reversed once its money is refunded, kept or waiting
(`void_settled`).

## Moving money to another unit

A move goes to an open reservation (requested or confirmed) of the same client, chosen with the request or
later. It is not more than that deal still needs. Two projects need the reference of the bank transfer
between their accounts. The approver sees the deal and where the money lands, and approves that deal: if
somebody chooses another one meanwhile, the approval is refused (`stale`).

Approved, it covers:

1. the new deal's deposit, when that reservation is still a request with no receipt of its own;
2. then its earliest instalments that are not paid or waived;
3. what is left waits for a schedule, and is placed when the schedule is saved.

A deposit covered in full holds the unit and confirms the reservation as a receipt does
(`deposit_moved_step`). A part of it does not: the client's receipt for the rest is still needed.

The money counts once. It leaves the cancelled deal and is paid on the new one (`moved_in`). The instalment
payments it makes carry `move_step_id` and the method `deal_move`; Collections cannot reverse them
(`payment_moved`). If the new deal is cancelled, the money is available there.

Reversing a move gives everything back, except:
- it is the deposit of a confirmed or sold reservation (`move_in_use`): cancel that one first;
- the other deal closed and the money was refunded, kept or moved there, or waits (`move_spent`).

## A typed deposit

Typing 0, or 20,000 when 100,000 arrived, would keep a client's money without a second person. So a typed
amount waits for somebody else (`app_deal_deposit_checks`) when it is:

- anything but the reservation amount: less, 0 included, or more;
- lower than the amount that counts now;
- any amount, when the reservation amount is 0 or missing;
- any amount at all, when the payment is a cheque or has no receipt (20261215210000). A picture of a cheque is not
  money in the bank.

So a typed amount counts at once in one case only: a receipt is attached, it is not a cheque, and the amount is the
reservation's. A payment that was confirmed on the reservation is never typed, a cheque included. `unconfirmed`
(`cheque`, `receipt`, `none`) tells the card, the window and the list what stands behind a payment nobody confirmed.

It needs a note. The approver sees the typed amount, the reservation amount, the note and the receipt. Until
they agree, the deal is not settled, stays in the list and on the board, and no refund, move or «no refund» is
approved or recorded as paid (`deposit_waiting`). A first amount they do not agree to is typed again; a correction they do not agree to
leaves the old amount. A new amount replaces one still waiting. Each typed amount is kept.

## A payment reversed on the deal

Reversing an instalment payment stays one person's work in Collections, with a reason. But reversed and then
cancelled, that money would no longer count as paid. So on a cancelled deal each reversed payment is one of
(`app_private.deal_reversed_payments`):

| Status | Meaning |
| --- | --- |
| `replaced` | Recorded again after the reversal: at least the same amount, on the same instalment or with the same payment date. One payment replaces one |
| `waiting` | Nobody answered yet |
| `agreed` | Somebody who neither reversed it nor cancelled or decided on the deal agreed |
| `refused` | They did not agree |

While one is waiting or refused the deal is not settled, stays in the list and on the board, and no refund is
recorded as paid (`reversal_waiting`). After a refusal the payment is recorded again from the money card (`collections.record`), once, at its own
amount: the only money a closed deal takes. It then counts as paid and is decided on. This also holds when
everything was reversed and nothing is paid, and for a payment reversed after the cancellation. The cancel
window and the approver see the amount, the date, who reversed it and why (`reversed_payments`).

A reservation's own amount cannot be lowered: it is written when the request is made, and
`app_private.inventory_guard` refuses every other change to a reservation, a system owner's included.

## Two people

On at first, for everyone, system owners included (owner, 13 Dec 2026):

- **Refund:** the same person may ask and approve; somebody else records the payout.
- **Deduction, no refund or move:** somebody other than the one who asked approves it, because
  nobody acts after that approval. For a move, also not the one who chose the deal.
- **Payment reversed on the deal:** somebody other than the one who reversed it, cancelled or decided agrees to it.
- **Typed deposit that needs a check:** somebody other than the one who typed it agrees to it.

`app_refund_settings_save({ two_people })` turns it off for the company. It needs `refunds.settings`, and
the change is logged with the value before. The rule is read when the step is taken.

## Known limit

Somebody who writes a low reservation amount in the request and confirms it alone is not stopped: the app only
knows the amount they wrote. The receipt on the deal is the evidence, so the confirmation shows the two side
by side.

## Who has what at first

`refunds.request` goes to roles holding `reservations.manage`; `refunds.approve` and `refunds.pay` to
`reservations.confirm`; `refunds.settings` to `workspace.settings.manage`. Amounts are seen by whoever sees
the client's instalments, or holds one of the first three and sees the deal. Anyone else who sees the deal gets
`money_state` alone.

## Refunds recorded before

Each becomes one step marked `before_rules` with its own people and dates; the old fields stay on the
reservation, no longer written. One still waiting follows the new rules. A deal cancelled with a receipt
and no refund comes back to the list as `decision`. The actions `request_refund`, `approve_refund` and
`mark_refund_paid` are refused (`use_deal_money`).

## Checks

`node scripts/test-deal-money-database.mjs` (also run with the unit tests by `scripts/deal-money-database.test.mjs`).

## Two people at the same moment

Every action on a deal's money, and every change in Collections (`app_collection_action`: a payment, a reversal, a waiver,
a schedule), locks the unit, then the reservation, and reads the deal's status only after that. A move locks both units,
then both reservations, each pair in id order. So two actions never wait for each other, and a payment is never recorded on
a deal that is being cancelled at that moment: it lands before the cancellation and is counted in it, or it is refused.

Whoever changes these locks runs the pairs again, on two connections. GitHub's checks can't: their database has one. It
needs an empty Postgres on this computer, such as the npm package `@embedded-postgres/<system>` in a folder outside the
repository:

```
initdb -D data -U tester -A trust -E UTF8 --locale=C
pg_ctl -D data -o "-p 54999 -c listen_addresses=127.0.0.1 -c deadlock_timeout=500ms" start
DEAL_MONEY_POSTGRES=postgres://tester@127.0.0.1:54999/postgres ROUNDS=40 node scripts/test-deal-money-database.mjs
```

It runs the normal checks there, then each pair (`scripts/lib/deal-money-two-connections.mjs`). A deadlock fails it.

## No way back to the version before

The two migrations change how a reservation is cancelled and replace the old refund actions. With the app from before them:

- `request_refund`, `approve_refund` and `mark_refund_paid` are refused (`use_deal_money`).
- Cancelling a deal with any sign of money is refused (`money_decision_required`), because the old screen sends only the reason.
- Refunds, deductions and moves recorded since then stay in `app_deal_money_steps`, and the old screens don't show them. A move
  stays in the other deal's instalments, with the method `deal_move`.

Nothing recorded is lost, and cancelling a deal without money works as before. So a fault is fixed forward, with a new version
(docs/fleet/releases.md, "Versions that can't go back").
