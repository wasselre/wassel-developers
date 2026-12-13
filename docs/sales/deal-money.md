# A cancelled deal's money

Owner request, 13 Dec 2026 (Sales review, points 22 and 23). Before this, a cancelled reservation could be
refunded once, up to its deposit, by one person and with no proof. Instalments already paid could not be
refunded, and a deal nobody asked to refund left the list with the client's money in it.

Migration `20261213170000_deal_money.sql`. Moving money to another unit is the next migration; until
then it is refused (`move_not_ready`).

## The one rule

`available = paid - refunded - moved - approved deductions - what still waits`

*Paid* is the deposit received plus the instalment payments that were not reversed. What waits for
approval or payout holds its amount, so it cannot be spent twice. Only `app_private.deal_money_rows`
adds this up; every list, card and refusal reads it.

Example: 120,000 paid. 5,000 is kept as a fee and 50,000 refunded: 65,000 is still the client's. The
deal is **settled** only when nothing is available and nothing waits.

| `money_state` | Meaning |
| --- | --- |
| null | The deal is open, or closed with no money in it |
| `decision` | Cancelled with money, and nobody decided what happens to it |
| `deposit_check` | A typed deposit waits for a second person |
| `deposit_retype` | That person did not agree; type it again |
| `to_approve` | A request waits for approval |
| `to_pay` | An approved refund waits for its payout |
| `open` | Nothing waits, but money is left |
| `settled` | Done |

## Cancelling

`app_inventory_action('cancel_reservation', …)` takes `money` beside `reason`:
`{ kind: 'refund' | 'keep', amount?, reason?, request_id, received_amount?, received_note?, payee?, payee_reason? }`. The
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
| `request` | `refunds.request` | Kind `refund`, `deduction` (penalty, admin fee, actual cost, other) or `keep` (the rest). A reason, and not more than what is available |
| `correct_deposit` | `refunds.request` | A typed deposit only, with a reason, never below what is used |
| `approve_deposit`, `reject_deposit` | `refunds.approve` | A waiting typed deposit (`check_id`); rejecting needs a reason |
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

## A typed deposit

Typing 0, or 20,000 when 100,000 arrived, would keep a client's money without a second person. So a typed
amount waits for somebody else (`app_deal_deposit_checks`) when it is:

- below the reservation amount, 0 included;
- lower than the amount that counts now;
- any amount, when the reservation amount is 0 or missing.

It needs a note. The approver sees the typed amount, the reservation amount, the note and the receipt. Until
they agree, the deal is not settled, stays in the list and on the board, and no refund is recorded as paid
(`deposit_waiting`). A first amount they do not agree to is typed again; a correction they do not agree to
leaves the old amount. A new amount replaces one still waiting. Each typed amount is kept.

## Two people

On at first, for everyone, system owners included (owner, 13 Dec 2026):

- **Refund:** the same person may ask and approve; somebody else records the payout.
- **Deduction or no refund** (and later a move): somebody other than the one who asked approves it, because
  nobody acts after that approval.
- **Typed deposit that needs a check:** somebody other than the one who typed it agrees to it.

`app_refund_settings_save({ two_people })` turns it off for the company. It needs `refunds.settings`, and
the change is logged with the value before. The rule is read when the step is taken.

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
