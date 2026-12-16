# Dispute evidence kept with every card payment

Settings → Online payments → Card payments (`/settings/online-payments/payments`). When a cardholder disputes a card
payment (a chargeback), the payment provider asks for evidence and gives **3 business days** to send it; a dispute left
unanswered is lost and the amount is taken back. So every card payment keeps the evidence, ready to export in one go.
The screen never names the provider and never shows a fee or a price.

## What is kept, and from where

| Item the provider asks for | Where it comes from |
| --- | --- |
| Masked card number (and brand) | The provider's payment object, read back by the server after it confirmed the payment (`source.number`, or `source.dpan` for Apple Pay and Samsung Pay). Kept as first six and last four digits only; the database refuses anything else. |
| Transaction approval code (and reference number) | `source.authorization_code`, `source.reference_number` |
| Transaction date | `created_at` of the provider's payment; else when this database recorded the payment |
| Amount | The payment row in this database (the server already checked it equals the provider's amount to the halala) |
| Description of the service | The provider's `description`; else the kind of payment («شحن المحفظة · Wallet top-up», AI credit, AI invoice) |
| Requester's name and address | The buyer the payment was billed to (`app_wallet_payments.buyer`, the AI invoice's `buyer`, or the AI billing settings' `buyer` for AI credit); the cardholder's name from `source.name` as well |
| Merchant invoice | The wallet's tax invoice record (`app_wallet_tax_exports`) or the AI invoice (`app_ai_invoices`); AI credit has none |
| Payment-confirmation email | `app_payment_evidence_email` records when and to whom it was sent with a copy of its subject and text. **No flow sends one today**, so this item is missing for every payment until one does (owner question 1). |
| Proof of delivery | Recorded by the payment flow itself (wallet credited, AI credit added, AI invoice settled, with the time), and anything added by hand: a note, or a PDF, PNG, JPEG or WEBP file up to 3 MB |

Each item the payment lacks is **named as missing**: in the list («ينقص 3 بنود» and the first items in words), in the
payment's checklist (all ten), and in the pack.

## How it is built

- **Migration** `supabase/migrations/20261228700000_payment_dispute_evidence.sql` (not applied anywhere):
  - Technical keys `payments.disputes.view` (see the list, the payer's details masked) and `payments.disputes.edit`
    (add proof, download the pack, which holds the payer's details whole), seeded only to the Technical roles that
    already hold `billing.pay` (owners and administrators). System owners pass every check.
  - `app_payment_evidence`: one row per card payment, keyed by kind and the payment's own id: `wallet_topup`
    (`app_wallet_payments`), `ai_payment` (`app_ai_payments`), `payment_link` (the payment links at pay.wassel.re, not
    built yet: their payments fit this table with no new one). `app_payment_evidence_proofs`: proof added by hand, with
    who added it and when. Row security on both; signed-in holders of the view key may read only the columns with no
    personal data, no provider id and no storage path.
  - Writes: `app_payment_evidence_capture` (service role only, the payment flow), `app_payment_evidence_email` (service
    role only), `app_payment_evidence_proof_add` (a signed-in person adds a note under their own access with the edit
    key; the server adds a file at the proof's own path for the person it verified), `app_payment_evidence_slot`.
  - Reads: `app_payment_disputes_read` (the list, masked: a name's first word and dots, an email's first letter and
    domain) and `app_payment_evidence_pack` (whole, service role only, for a holder of the edit key).
  - A paid card payment with no evidence row (a capture that failed) is still listed, with every item missing.
  - Private bucket `payment-evidence` (3 MB, PDF/PNG/JPEG/WEBP), no policy for signed-in people; a file lives at
    `<evidence id>/<proof id>.<ext>`.
- **Capture** (`api/_lib/payments/disputeCapture.ts`): called by `settleWalletPayment` (`api/_lib/walletPayments.ts`)
  and `settleAiPayment` (`api/_lib/moyasar.ts`) right after the database credited the payment, with the payment object
  from the invoice the server already reads back (never anything the browser sent). Each field is checked on its own
  (`providerEvidence` in `src/lib/payments/disputeEvidence.ts`); one that fails is left out and named missing. A capture
  that fails never fails or undoes the payment: it records one system alert `payment_evidence_capture` (the kind of
  problem only) and, if even that fails, one log line with no payment, payer or card detail.
- **Dispute pack** (`POST /api/payments/disputes`, `api/_lib/payments/disputesRoute.ts`, `disputePack.ts`, `zip.ts`): one
  ZIP: `00-summary.txt` (the ten items in English and Arabic, each with its value or «MISSING · ناقص», the missing
  ones listed, the notes added by hand), `01-payment.json`, `02-invoice.json` (when the payment has an invoice record),
  `03-confirmation-email.txt` (when recorded) and `04-proof-<n>-<name>` per file. Built from this company's own
  database and storage only; **nothing is emailed or sent anywhere**. The same route adds proof (`action: 'proof'`).
- **Switch**: no new one. The route is served only while card payments are on, behind the existing billing switches
  (`src/lib/isolation/paymentDisputes.ts`: wallet card top-ups or AI card payments). Both are **off**, so the route
  answers 503 and the Settings card is hidden.
- **Screen** `src/pages/Settings/PaymentDisputes/`: a list page (P13.K2): four key figures that filter the list (all,
  evidence missing, complete, with proof added), one line saying the pack stays with the company, then every payment:
  date, amount, card, evidence status chip and the missing items; actions «إضافة إثبات التسليم» (a centred pop-up) and
  «تنزيل ملف الاعتراض». Opening a payment shows its ten items as a checklist. Without the edit key both actions are
  left out and the line says why.

## Tests

- `scripts/test-payment-disputes-database.mjs` (PGlite, run by `scripts/payment-disputes-database.test.mjs`).
- `src/lib/payments/disputeEvidence.test.ts`, `api/_lib/payments/__tests__/disputeCapture.test.ts`,
  `api/_lib/payments/__tests__/disputesRoute.test.ts`, `src/lib/isolation/paymentDisputes.test.ts`.
- Rendered check `scripts/product/rendered/payment-disputes.mjs` on `design-standard-payment-disputes-preview.html`.

## Not done

- Applying the migration; switching card payments on.
- **No payment-confirmation email is sent today**, by any flow: the item is missing for every payment until a sender
  calls `app_payment_evidence_email`.
- The invoice's `payments[]` is the only provider read. If the provider leaves `source` out of an invoice's payments,
  the card, approval code and reference stay missing; reading `GET /v1/payments/<id>` would need its own reviewed
  egress rule (owner question 2).
- The provider's dispute notices (webhooks) and any automatic reply to them; reminders of the 3-day limit.
- Opening a proof file from the screen (it is in the pack); deleting a proof.
- Payment links (pay.wassel.re): their flow should call `app_payment_evidence_capture('payment_link', …)` with the payer,
  invoice and `delivered_at` it knows.

## Questions for the owner

1. Should every card payment send the payer a confirmation email (from Wassel, in the company's name), so the pack always
   has one? Today none is sent.
2. Is reading each payment back by its own id (`GET /v1/payments/<id>`) approved, in case an invoice's payments come
   without the card details?
3. Wallet top-ups and AI payments are paid **to Wassel**, so a dispute about them reaches Wassel, not the company: should
   their packs also be available to Wassel's own team, or only in each company's app as built here?
4. Who in the company should be told when a payment is disputed, once the provider's dispute notices are connected?
