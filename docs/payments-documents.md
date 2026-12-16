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
  - Private bucket `payment-documents` (PDF, PNG, JPEG, WEBP, 3 MB) with no policy for signed-in people; a file lives at
    `<paper id>/<random id>.<ext>` and opens through a one-minute signed address after `app_payment_document_file`.
- **Server** `api/payments/documents.ts` (logic in `api/_lib/payments/documentsRoute.ts`, client in
  `api/_lib/payments/platformClient.ts`): save a paper's details and file, open a file, read the account back, send the
  papers and send for review. The file type is read from its bytes. Answers, errors and logs carry plain words only:
  never a detail, a path, the provider's own words or the key.
- **Screen** `src/pages/Settings/PaymentDocuments/`: a record page (P13.K1) with four key figures, the papers in the
  main column, the steps and the provider's review in the side column; papers that need action first on a phone, the
  current step's action in the bottom bar; the upload is a centred pop-up. All 48 reason codes are worded in Arabic and
  English (`src/lib/payments/reasons.ts`); website reasons sit on one «الصفحة العامة» line.
- **Rules the review settled (round 1):**
  - **3 MB per file.** The app server refuses any body over 4,500,000 bytes before a route runs (`server/app.ts`
    `MAX_BODY_BYTES`). A file travels as base64 in JSON: 3 MiB is 4,194,304 characters, which leaves about 300 KB for
    the details and the JSON. A unit test builds the largest body (3 MiB file, every address field at 255 letters) and
    holds it under the cap, and checks the constant against `server/app.ts`. The browser, the route, the bucket and the
    table all use 3 MB; the route reads up to the server's cap (`nodeRoute`'s own default, 2 MB, would refuse a 3 MB
    file), and a 413 from the server is shown in the page's own words.
  - **A paper a reason names gets a row** even when the provider's list does not name it, so the owner can upload it.
  - **Details-only papers** (`requires_upload: false`) are ready once their details are saved and are sent without a file.
  - **"Needs a new file"** is decided per paper: it was sent, and the latest review read back by a refresh after it was
    sent (never the send's own answer) still carries a reason that names it. The same reason coming back counts again.
    While the provider's status is `under_review` its reasons are ignored here, so a refresh raises no false alarm.
  - **Provider refusals of Wassel itself** (its key, the linked account not found, an unreadable or refused answer)
    record one system alert (`app_private.lz_alert`, kind `payment_documents_provider`, the problem's kind only). The
    words say "we recorded an alert" only when `app_payment_documents_alert` confirms the alert row exists; otherwise
    they only say to contact Wassel's support.
  - A paper whose file changed during a send is not marked sent (the database checks the path); the copy just sent is
    taken back from the provider, best effort, so a retry does not leave two of it there.
  - The signing link opens only on the provider's or Nafath's hosts (`SIGNING_HOSTS`). Signing is the current step from
    the moment its link arrives until the account is active.
  - An upload can be cancelled while it runs; a failed one can be retried from the pop-up.
- **Who signs for the company** (CEO; reworked in round 2): the provider takes `signatory` and `signatory_count` only
  when the account is opened (create merchant; its update call has no such field). So the question is asked **before
  opening**, in the page's "not opened" state, as choice cards (the owner, a signatory under the articles of association
  `commercial_contract`, or a power of attorney `power_of_attorney`, and how many signatories when it is not the owner;
  on a phone one card per row, without descriptions). It is stored as `app_payment_account.signatory_type` and
  `signatory_count`.
  - **Wassel's opening step** reads it with the service-only `app_payment_account_opening()` (`{signatory,
    signatory_count}`, the count null for the owner) and sends it with the create-merchant call; then it links the account
    (`app_payment_account_link`). That step itself is not built.
  - **Once opened**, the answer is one read-only line («يوقّع: …» / "Signs: …", "Set when the account was opened; to
    change it, contact Wassel's support"); `app_payment_signatory_save` refuses a change (WS409).
  - After opening, the rows follow the provider's `required_documents` and the papers its reasons name; the answer adds
    nothing on top and nothing the provider did not ask for blocks sending. A saved paper is never deleted: one no longer
    asked for is kept and shown as «لم يعد مطلوباً».
- **CR and VAT numbers from the Company profile** (round 1, CEO): fields `app_company_profile.commercial_registration`
  (migration 20261101110000) and `app_company_profile.vat_number` (migration 20261112150000). They are shown read-only
  in their rows and the pop-up with «غيّرها من ملف الشركة» (`/settings/company`); a missing or invalid one is said, with
  the same link, and sending waits for it. The database ignores a typed number and takes the profile's, when the paper
  is saved and again when it is sent; a sent paper keeps the number it went with. When the profile number changes after
  a paper was sent, its row says so and offers «استخدم الرقم الجديد», which makes it ready to send again. The link shows
  only to people who may open the Company profile.
- One lock line on the page: «تذهب الملفات إلى مزود الدفع فقط للمراجعة.»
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
- If taking a just-sent copy back from the provider fails too, that copy stays there until the next replacement removes
  it (the provider id is not kept for a paper that was never recorded as sent).
- A cancelled upload may already have saved the typed details; the list reloads to show what was kept.
- Applying the migration, wiring the secret to Cloud Run, switching anything on.

## Owner decisions (16 Dec 2026)

1. Wassel opens each company's payment account at the provider; the opening step reads the who-signs
   answer through `app_payment_account_opening()`.
2. 3 MB per file stays.
3. The papers keys stay with owners and admins only (the Technical roles that hold `billing.pay`).
4. Status changes come with the refresh button for now; the provider's webhooks come later.
5. The «الصفحة العامة» line links to the Website settings (`/settings/website`), for people who may open them.

## Questions for the owner

1. Who signs can only be changed through Wassel's support once the account is opened: is that the support process the
   owner wants?
