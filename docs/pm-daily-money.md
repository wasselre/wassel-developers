# Property management: daily money

Prototype 4 of the Osool UI study, changes 8, 9, 10 and 11. Only the layout and the steps change. The data, the
calculations and the controls stay as they were:

- a payment is recorded, then the accountant verifies it;
- an owner payout is proposed, approved, then recorded;
- lease approval and the Ejar number are unchanged;
- the office limit on repairs is unchanged.

Nothing here sends a message. Reminders on the company's line and receipts on WhatsApp are separate capabilities that
need their own reviewed change.

Migration: `supabase/migrations/20261206170500_pm_daily_money.sql`. It is additive and backward compatible: new keys,
new functions, and one write that adds log rows only. No table and no existing function body changes.
Database checks: `scripts/test-pm-daily-money-database.mjs` (PGlite, through `scripts/pm-daily-money-database.test.mjs`).
Rendered check: `scripts/product/rendered/pm-money.mjs`.

## Permissions

Every new card, tab, section and button has its own key. The migration seeds each key to the property roles that
already held the access it depends on, so a release changes nobody's access.

| Key | What it opens | Seeded to roles holding |
| --- | --- | --- |
| `pm.today.money` | The four money figures on Today | `pm.today.view` and `pm.rent.view` |
| `pm.today.late_rent` | The late rent card on Today | `pm.today.view` and `pm.rent.view` |
| `pm.today.receipts` | The payments-awaiting-verification card | `pm.today.view` and `pm.rent.view` |
| `pm.today.payouts` | The owner payouts card | `pm.today.view` and `pm.finance.view` |
| `pm.rent.views` | Collections status tabs with counts | `pm.rent.view` |
| `pm.rent.by_building` | The building filter ranked by late amount and late leases (the former "By building" view) | `pm.rent.view` |
| `pm.rent.follow_up_log` | The lease's follow-up log | `pm.rent.view` |
| `pm.rent.contact_log` | Log contact | `pm.rent.record` |
| `pm.rent.reminder_text` | Reminder text (copy only) | `pm.rent.view` |
| `pm.rent.payment_preview` | Where a payment goes, before saving or verifying | `pm.rent.record` or `pm.rent.verify` |
| `pm.rent.tenant_receipt` | The tenant's receipt for a verified payment | `pm.rent.view` |
| `pm.finance.bill_views` | Supplier bill status tabs | `pm.finance.view` |
| `pm.leasing.request_views` | Enquiry and application status tabs | `pm.leasing.view` |
| `pm.rent.urgency` | Collections in order of urgency: the order, the reason and late-history lines and the work chips | `pm.rent.view` (migration `20261207100000`) |
| `pm.rent.by_owner` | The owner filter on Collections | `pm.rent.view` and `pm.properties.view` (migration `20261207100000`) |

The database enforces seven of these keys in their own functions (`pm_require` or `pm_holds`): the four `pm.today.*`
keys, `pm.rent.follow_up_log`, `pm.rent.contact_log` and `pm.rent.tenant_receipt`. The other six are layout keys over
data the person already reads under an existing key: `pm.rent.views`, `pm.rent.by_building`, `pm.rent.reminder_text`,
`pm.rent.payment_preview`, `pm.finance.bill_views` and `pm.leasing.request_views`. They decide whether a tab, a view, a
copy sheet or a preview is drawn from rows that `pm.rent.view`, `pm.finance.view` or `pm.leasing.view` already returned,
so no server function has anything more to refuse. This is a recorded exception to "no check only in the browser"
(review job pm-build-money, BW-R1-05), and it needs the owner's decision at shipping. A role without one of these keys
reads the same data as before, without that presentation. The Today repairs card is the existing feed in a new place,
so it stays under `pm.today.view`.

## Today starts with money (change 9)

`app_pm_today_money()` is read only (STABLE) and needs `pm.today.view`. It returns `money`, `late_rent`, `receipts`
and `payouts`. Each part is null unless rent is on and the person holds that part's key. The figures are sums of the
existing data:

- late total and late leases: from the lease balance;
- due and collected this month: this month's dues and what was allocated to them;
- payable to owners: what can be paid now, as Finance shows it under "Can be paid now". That is each owner's
  `pm_owner_position` available amount: the book balance less rent not yet collected, the reserve and payouts already
  proposed. It is shown only to people with `pm.finance.view`.

The order on screen is: the figures, late rent, payments awaiting verification, repairs, then owner payouts. Each card
has one button. The button names the step ("Collect now", "Verify now") only for someone holding `pm.rent.record` or
`pm.rent.verify`; anyone else gets "Open Collections". The old "Rent and finance" card on Today leaves out the counts a
money card already shows. Every name opens its record: the tenant's page, the unit, the lease's collection page, the payout. An
empty card stays on screen with "Nothing right now". If this read fails, the rest of Today still works.
Code: `src/pages/PropertyManagement/money/MoneyToday.tsx`.

## Status tabs with counts (change 8)

Collections, supplier bills, enquiries and applications use the shared `ListControls` views. Every status always
shows, even at zero (a zero count is drawn faded). The counts are taken from the rows the person's own read returned,
so they follow own, team or all exactly as the list does.

On a phone the list shows three tabs and "More" (P6.1). More opens the rest in a sheet, and the chosen tab always
stays in the row. This is built into `ListControls` for every list that passes four or more views.
`phoneViewSplit` holds the rule.

When a read holds only part of a status, the tab says so instead of showing a false zero:

- closed enquiries (won, lost) carry no count until "Show closed" is on, and choosing one of those tabs turns it on;
- paid and cancelled bills are labelled "90 days" (the last 90 days);
- decided applications are labelled "60 days" (the last 60 days).

Collections tabs are: late, this week, partly paid, promise to pay, awaiting verification, paid to date, and
all. A lease can be in more than one tab. "Partly paid" stays because the app accepts partial payments today; ticket
#20 is separate. Bills use the existing bill statuses, and enquiries and applications use their own.
Code: `money/rentViews.ts` and `money/statusViews.ts`. Maintenance tabs belong to the repairs work (pm-repairs).

## Collections as an account (change 10)

`app_pm_rent_accounts(lease default null)` (STABLE, `pm.rent.view`) gives each visible lease, or only the one asked
for (the lease page reads only its own):

- since when it is late, and whether it is partly paid;
- this month's due and paid;
- what is due within 7 days;
- the next due date and its amount;
- the last verified payment;
- payments waiting for verification;
- the open promise;
- the building.

Above the tabs, four figures sum the visible accounts: late (with the number of leases late), due this month (with the
share paid), payments awaiting verification, and promises due by today. Late is counted as Today counts it: a running
or finished lease with overdue rent, not an approved lease that has not started. Recording a payment starts from a
lease, so the list has no separate "Record payment" button; the lease page has it in its button row.

Each row reads as an account. Opening a row opens the lease's collection page. On a computer the unit and building in
each row are links of their own; on a phone the row card opens the lease.

### Collections in order of urgency (item 1)

Migration `supabase/migrations/20261207100000_pm_collections_urgency.sql`; database checks
`scripts/test-pm-collections-urgency-database.mjs` (through `scripts/pm-collections-urgency-database.test.mjs`).

- **The order** (`pm.rent.urgency`), unless the person chooses a column sort:
  1. a promise whose day has come, or a broken promise on a late lease with no contact logged since;
  2. a late lease whose follow-up day is today or past, earliest first;
  3. late with no follow-up and nothing awaiting verification, most days late first, then the larger late amount;
  4. late with a later follow-up, earliest first, or with a payment awaiting the accountant's check;
  5. not late, nearest next due first.

  The follow-up day is the open promise's day or the day set on the latest logged contact, whichever comes first, and
  it exists only while the lease is late: once a lease is paid, an old follow-up day no longer ranks it. Each row of
  groups 1 to 4 says why it is there, with the day ("Promise to pay due today · 10 days late", "Next follow-up Sunday
  13 December", "No follow-up · 70 days late", "Payment awaiting verification"). After a column sort, "Order by
  urgency" (and "Clear all") brings the urgency order back. Without the key the list keeps the read's order (late
  first), with no reason or history line and no chips.
- **The history line:** «متأخر في 3 من 12 دفعة خلال 12 شهراً», or «سدّد في الموعد خلال 12 شهراً» when none was late,
  with Arabic counting (دفعتين, 3 دفعات, 12 دفعة). M is the instalments that fell due in the last 12 months: one due
  day counts once, so rent, VAT and service charge on the same day are one payment. N is those with any part still
  unpaid or paid after the due day. A due's payment day is the latest live allocation: the receipt's received date, or,
  for credit applied later, the day it was applied in the workspace's time zone. Reversed allocations do not count.
  Deposits and opening balances are left out.
- **The work chips,** the only filter (rule 5) in the one filter row (rule 12): promise date reached, no follow-up
  (leaving out leases with a payment awaiting verification), over 30 days late, often late (late on 3 or more of the
  last 12 months). They combine with the status tabs and the search.
- **Building and owner filters,** in the filter row's sheet, each shown as a removable chip:
  - Buildings (`pm.rent.by_building`) are ranked most late first with their late amount and late leases. A role without
    the key gets no building filter; building names stay in the rows and the search.
  - Owners (`pm.rent.by_owner`) are the current owners of each lease's unit, ranked by their share of the late amount
    (a 50% owner carries half). A unit with two owners counts as a lease under each.
  - Both narrow the four figures, the tab counts, the list and the "Who to remind now" card. They need the account
    details: while those are loading or failed, the list is shown unfiltered. They replace the former "By building"
    view; an old `?pm-rent-view=buildings` link opens the accounts list.
- **Log contact** takes an optional next follow-up day, from today to 90 days ahead (`contact_follow_up` otherwise). A
  future follow-up day already set on the lease is filled in, so logging another contact keeps it unless it is changed
  or cleared. It is kept in the log row's details and shown in the follow-up log.
- **The thresholds** (30 days, 3 of 12, 12 months, 90 days) sit in one place, `app_private.pm_collections_rules()`, and
  the read returns them as `rules`, so the screen never repeats them. Follow-up: make them PM rules settings beside
  `rules_notice_days` once pm-places' Settings work has landed.
- **Seeding:** `pm.rent.urgency` goes to roles holding `pm.rent.view`; `pm.rent.by_owner` to roles holding both
  `pm.rent.view` and `pm.properties.view`, the key that already shows owners on a unit, so no role newly sees owner names.
- The server returns each key's fields only to its holders. A person without them reads exactly what they read before.

### The lease collection page

- **Who:** the tenant, unit, building and lease, each a link, plus how late the lease is.
- **The fixed button row:** record payment, promise to pay, log contact, reminder text, use credit balance. They never
  move or hide. A button that cannot be used now stays grey and says why (P1.5, W7): no permission, nothing late, no
  credit, or an open step to finish first. The existing schedule and dispute actions sit beside them in the same way.
- **Reminder text:** ready-to-copy text with the amount and the date it became late, signed with the company's name from
  its profile. It sends nothing.
- **Log contact:** `app_pm_rent_contact_log(payload)` is the only new write. It needs `pm.rent.contact_log` and adds
  one `app_pm_log` row (entity `lease`, action `contact_logged`, the channel and the note). It is idempotent per
  request id and person, so a retry never logs the contact twice.
- **Follow-up log:** `app_pm_rent_followups(lease)` (STABLE) lists promises (added, kept, broken, cancelled) and
  logged contacts, newest first, with who recorded each one. A broken promise is marked.

## Payment preview and tenant receipt (change 11)

**Payment preview.** `money/paymentPreview.ts` is display only. It mirrors `app_private.pm_allocate`'s automatic order:

- open dues by due date, then opening balance, deposit, rent, VAT and other, then id;
- each due takes what is left of it;
- the rest becomes tenant credit.

The preview shows on the record-payment form as the amount is typed, and on the accountant's verify step for the same
receipt. Verification is unchanged and still makes the real split. When other payments are waiting for verification,
the preview says that verifying one of them first changes the split.

**Tenant receipt.** `app_pm_rent_receipt_document(receipt)` (STABLE, `pm.rent.tenant_receipt`) refuses a receipt that
is not verified (`receipt_not_verified`). It returns:

- the receipt;
- the tenant, unit and lease;
- what the receipt paid, from its own allocations made at verification;
- any credit it added;
- the lease balance on the day it is printed, with that date.

`money/receiptDocument.ts` builds the page with the company's identity from its profile: logo or name, legal name,
address, phone, email and website. It never shows Wassel's identity (product rule 4). If the profile has no company name, "Print or save as PDF" stays
grey and says to add it first. Before verification, the receipt view shows one line saying the receipt comes after
verification. The browser prints it, as the
management contract is printed. "Print or save as PDF" is the one action. Sending it on WhatsApp is not part of this
change. The record has no separate receipt number, so the receipt's reference is the start of its id.

## Read replica

The new reads only call STABLE helpers and write nothing. They are not in `READ_ONLY_RPCS` yet, like the existing
property management reads (`app_pm_today`, `app_pm_rent`). Add them together with those, once the replica is used for
property management.

## Follow-ups after the sibling sessions land

- Building links: point "By building" and the lease's building link to the building page once pm-buildings lands.
- Person links: these add `pm-people-x-role=tenant`, which pm-lease's role tabs read. Until that lands, the link opens
  the person page.
- Maintenance status tabs belong to pm-repairs, which can now pass `views` to `ListControls` and get P6.1.
