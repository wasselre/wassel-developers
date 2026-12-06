# Property management: owner money flows

Owner rule 13 says one job happens in one place. Steps stay separate only where a different person must act. Two
Finance jobs were split across several screens; each is now one task page with sections and a progress strip (owner
decision, 6 Dec 2026). Source: `pm-osool-ui-study`, "fragmented operations", rows 6 and 10.

1. **Owner statement → owner payment.** Issuing a statement continues straight into its payment. The amount starts at
   the statement's closing balance. Someone else, holding a different permission, approves the payment and records
   the bank reference in one step. The statement and the payment point to each other.
2. **Month close.** Book the rent that fell due, then read the reconciliation, then close. Close stays greyed, with
   its reason, until both earlier stages pass (owner rule 3).

Nothing here moves money. A proposal transfers nothing. Recording writes down a bank transfer that was already made,
and posts its journal entry: debit owner payable, credit office cash.

Migration: `supabase/migrations/20261206210000_pm_owner_money.sql`. It is additive and backward compatible: one
nullable column, one partial unique index, one trigger, one key and seven new functions. `app_pm_finance_action` and
`app_pm_finance` are unchanged.
Database checks: `scripts/test-pm-owner-money-database.mjs` (PGlite, through `scripts/pm-owner-money-database.test.mjs`).
Stage logic: `src/pages/PropertyManagement/ownerMoney/ownerMoneyStages.ts`, with its unit tests.
Rendered check: `scripts/product/rendered/pm-owner-money.mjs`.

## Permissions

| Key | What it opens | Seeded to |
| --- | --- | --- |
| `pm.finance.settle` (existing, relabelled) | Propose an owner payment from an issued statement; cancel a proposal | unchanged |
| `pm.finance.settle_approve` (new) | Approve an owner payment and record its bank transfer in one step; cancel a proposal | every property role holding `pm.finance.settle` |
| `pm.finance.view` (existing) | Read the statements, payments and a month's close state | unchanged |
| `pm.finance.manage` (existing) | Book due rent, close a month, reopen it with a reason | unchanged |

Seeding the new key to the roles that hold `pm.finance.settle` today means the release changes no one's access. The
owner can then give proposing and approving to different roles in the workspace's Roles settings.

The database enforces both keys, not only the browser.

- `app_pm_owner_payment_action` checks the key for each action.
- The trigger `pm_settlement_duties` on `app_pm_settlements` covers every path, including the older
  `settlement_approve` and `settlement_record` actions. A payment becomes approved or recorded only by someone holding
  `pm.finance.settle_approve`, and never by the person who proposed it. System owners are excepted, as before. A job
  with no signed-in person is not stopped.

## The payment flow

The page is `ownerMoney/OwnerPaymentTask.tsx`. It opens from:

- the end of issuing a statement (`PmStatementTask`);
- a row of the owner record's "Issued statements and their payments" (`ownerMoney/OwnerStatements.tsx`);
- a row of Finance → Owner payments.

| Stage | What the person does | Greyed when |
| --- | --- | --- |
| 1 Statement | Reads the issued version's saved values | — (read only; a payment proposed before this change shows "proposed without a statement") |
| 2 Payment proposal | Checks the amount: the closing balance, lowered to what can be paid now if that is less, with the reason shown; then proposes | no `pm.finance.settle`, nothing owed, nothing payable now, already proposed |
| 3 Approval and transfer | Types the bank reference and the paid-on date, then approves and records | no `pm.finance.settle_approve`, the person proposed it themself, nothing proposed yet |

The database refuses the same things on its own:

- `statement_paid`: the statement already has a live payment.
- `settlement_over_statement`: the amount is above the closing balance.
- `settlement_over`: the amount is above what can be paid now.
- `four_eyes`: the proposer tried to approve.
- `payment_reference`: the reference is missing.
- `date_future`: the paid-on date is in the future.

A proposal can be cancelled with a reason. It stays on the statement as cancelled, and a new one can be proposed.

The owner record no longer offers "Propose a payment" without a statement: payments start from an issued statement.
The older database action still works for payments made before this change.

## The month close flow

The page is `ownerMoney/MonthCloseTask.tsx`. It opens from Finance → "Close a month", which defaults to last month,
and from a row of Finance → Months.

1. **Book due rent:** `accrue_dues` up to the month's end, or up to today while the month is still running.
2. **Reconciliation:** the whole-ledger checks and their exceptions. "Check again" reads them again.
3. **Close:** `period_close`. When the month is closed, it can be reopened with a reason (`period_reopen`).

Close is greyed with one reason at a time, in the order `period_close` checks them:

1. the month is already closed;
2. no `pm.finance.manage`;
3. the month has not ended;
4. due rent is not booked yet;
5. the reconciliation has differences.

## Replies that are lost

Every write uses the receipt pattern (`usePmReceipt`). If a reply is lost, the button turns into "Check the earlier
…". That reads the flow again and confirms the write only if it is on record, so nothing is sent twice:

- a proposal is confirmed when it was made by this person, for the same amount;
- a recording is confirmed when it was made by this person, with the same reference;
- a close is confirmed when the month reads as closed.

## Checked here, and not

- **PGlite:** seeding and labels; proposing from a statement and its caps; separation of duties on both paths; cancel
  and propose again; month close: read, book, close and reopen; grants; a job with no signed-in person.
- **Rendered:** at 390 × 844 and 1366 × 900, in Arabic and English, on sample data:
  - the payment stages and their grey reasons;
  - approve and record in one step;
  - the proposer's own approval refused, with its reason;
  - a dropped proposal reply, checked once;
  - view-only access;
  - an owner with no statements, and a failed list read with retry;
  - month close: stages, differences, check again, close, reopen;
  - a dropped close reply;
  - view-only month close.
- **Not covered in the preview:** the loading state of the owner's statement list. The owner record cannot open while
  the Finance read is still loading; the list uses the standard `ScreenState` loading shapes.
