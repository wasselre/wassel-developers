# Payment account documents

Settings → Online payments → Payment account documents (`/settings/online-payments/documents`). Before a company can
take online card payments through Wassel, the payment provider opens a payment account for it and reviews the
company's papers. This page collects them, sends them for review and follows the review to the Nafath signature.
The screen never names the provider and never shows a fee or a price: it says «حساب الدفع» and «مزود الدفع».

## What is built

- **Migration** `supabase/migrations/20261228600000_payment_account_documents.sql` (not applied anywhere):
  - Technical keys `payments.documents.view` and `payments.documents.edit`, seeded only to Technical roles that already
    hold `billing.pay` (the owners and administrators who pay Wassel by card). System owners pass every check.
  - `app_payment_account` (one row: the provider's status, reason codes, required papers, signature status and link,
    last read) and `app_payment_account_documents` (type and number for repeated types, typed details, file, state).
  - Row security on both; signed-in holders of the view key may read only the columns without personal data or a
    storage path. Every write goes through `SECURITY DEFINER` functions with a fixed `search_path`; the provider's
    answers are written by service-role functions only.
  - **Masking (decision: strict, no exception).** ID numbers, IBANs, dates of birth, mobiles and an owner's or
    signatory's address are stored whole only to be sent to the provider. Every read the app gets masks them
    (`app_private.payment_doc_masked`); no key unmasks them, because nobody needs them back from Wassel. The only
    whole read is `app_payment_documents_to_send`, service role only, used by the server right before sending.
  - Private bucket `payment-documents` (PDF, PNG, JPEG, WEBP, 4 MB) with no policy for signed-in people; a file lives at
    `<paper id>/<random id>.<ext>` and opens through a one-minute signed address after `app_payment_document_file`.
- **Server** `api/payments/documents.ts` (logic in `api/_lib/payments/documentsRoute.ts`, client in
  `api/_lib/payments/platformClient.ts`): save a paper's details and file, open a file, read the account back, send the
  papers and send for review. The file type is read from its bytes. Answers, errors and logs carry plain words only:
  never a detail, a path, the provider's own words or the key.
- **Screen** `src/pages/Settings/PaymentDocuments/`: a record page (P13.K1) with four key figures, the papers in the
  main column, the steps and the provider's review in the side column; papers that need action first on a phone, the
  current step's action in the bottom bar; the upload is a centred pop-up. All 48 reason codes are worded in Arabic and
  English (`src/lib/payments/reasons.ts`); website reasons sit on one «الصفحة العامة» line.
- **No AI.** The papers are not rows of `public.files`, so no file reader or AI worker sees them. Nothing leaves the
  server except the four calls to the provider's host.

## The switch: OFF

- `src/lib/isolation/paymentDocuments.ts` `enabled: false`: `/api/payments/documents` answers 503 and the Settings card
  is hidden.
- The server reaches the provider only with `APP_PAYMENT_DOCUMENTS_ENABLED=true`, `APP_MOYASAR_PLATFORM_ORIGIN` (the
  sandbox `https://apimig.moyasar.com` or production `https://api.moyasar.com`, a setting and never code) and
  `APP_MOYASAR_PLATFORM_KEY` (only `platform_` keys are accepted).
- Egress (`permitsPaymentDocuments`): GET `/v1/merchants/<uuid>`, POST `/v1/merchants/<uuid>/documents`,
  DELETE `/v1/merchants/<uuid>/documents/<uuid>`, POST `/v1/merchants/<uuid>/review`, on the configured host only.
- Infrastructure is not part of this change: TEST's platform key is in Secret Manager as
  `wd-test-app-moyasar-platform-key` and is **not** wired to Cloud Run.

## Tests

- `scripts/test-payment-documents-database.mjs` (PGlite; run by `scripts/payment-documents-database.test.mjs`).
- `api/_lib/payments/__tests__/documentsRoute.test.ts` against a fake provider (`fakePlatform.ts`).
- `src/lib/payments/payments.test.ts`, `src/lib/isolation/paymentDocuments.test.ts`.
- Rendered check `scripts/product/rendered/payment-documents.mjs` on `design-standard-payments-preview.html`.

## Not done

- Opening the account at the provider (create merchant) and linking it: `app_payment_account_link` exists for Wassel's
  fleet; no script or screen calls it yet.
- The provider's webhooks (status changes arrive only when someone presses refresh), the merchant's own secret keys,
  removing a paper without a replacement, adding optional papers the provider did not ask for.
- Applying the migration, wiring the secret to Cloud Run, switching anything on.

## Questions for the owner

1. Who opens the payment account at the provider, and when: a Wassel step per company, or a screen later?
2. Is 4 MB per file right? (The provider published no limit.)
3. Should the papers keys go to anyone besides the roles that pay Wassel by card?
4. Should status changes come by themselves (the provider's webhooks) instead of the refresh button?
5. The «الصفحة العامة» reasons: should that line open the company's website settings?
