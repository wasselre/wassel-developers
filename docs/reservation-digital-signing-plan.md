# Digital reservation signing — build plan (draft, 2026-10-19)

Status: proposal for the owner's approval. Nothing here is built or live yet.

## Owner decisions (2026-10-19)

- One-time codes go by **SMS** (needs a Saudi SMS provider account and a registered sender name).
- When the agent confirms the payment, the **company signature is applied automatically**; every confirmation records who did it.
- Once the customer uploads a receipt, the reservation **does not expire on its own** until staff confirm or cancel it.
- Reservation fee and duration: **company default, with optional per-project values**.
- For now the **sales agent** confirms that the payment was received (not accounting).

## The process

| # | Step | Who | Client status | Unit status |
| - | --- | --- | --- | --- |
| 1 | Create request (customer details only) | Agent | تم إنشاء طلب حجز | طلب حجز (in progress, still open for sale) |
| 2 | Send link by SMS/WhatsApp, or download PDF and send it ourselves | Agent | تم إرسال نموذج الحجز | طلب حجز |
| 3 | Customer opens link, enters SMS code | Customer | فتح العميل النموذج | طلب حجز |
| 4 | Customer signs on screen | Customer (or staff attach a paper-signed copy) | تم توقيع نموذج الحجز | طلب حجز |
| 5 | Customer uploads payment receipt (expiry is paused from here) | Customer (or staff attach it) | تم استلام إيصال الدفع | طلب حجز |
| 6 | Agent confirms payment received → reserved, company signature + stamp applied | Agent | تم تأكيد الحجز | محجوزة |
| 7 | Signed PDF delivered by link and/or message | Automatic, or staff send it | تم إرسال النموذج الموقّع | محجوزة |

Cancelled and expired keep today's behaviour. Every step is visible on the client, the unit's reservation card and the inventory list.

## Phase 1 — Reservation form settings (Sales workspace)

- New section «نموذج الحجز» in Sales → Settings, visible only with `workspace.settings.manage` (admin, Sales Manager).
- Holds: form text (title, terms; starts from the owner's Word form already on branch `claude/reservation-form-v2-7649c837`), bank details, default fee and duration, per-project overrides, company signatory name, signature image, stamp image.
- Each save is a new immutable version; an issued reservation stores the version it used. Signature and stamp images live in private storage, readable only by the document renderer and settings managers.
- The reservation tool drops the template, bank, fee and duration fields. Agents edit only ID number, phone and email.
- The server (`reservation_document`) stops accepting fee, duration, terms or bank values from the browser: it reads them from the current settings version, and rejects anything else. Price stays locked to inventory (already enforced).

## Phase 2 — Clear progress for client and unit

- New reservation fields and events: `link_sent_at`, `opened_at`, `client_signed_at`, `receipt_uploaded_at`, `payment_confirmed_at/_by`, `company_signed_at`, `signed_copy_sent_at`, each recorded in the unit's transaction history.
- New client statuses for steps 3, 5 and 7; the unit stays `requested_reservation` until step 6, then `reserved`.
- A progress line on the reservation card (unit) and on the client page showing the current step, who did it and when.
- Expiry skips reservations that have a receipt but are not yet confirmed.
- Agents may confirm payment for their own clients (new grant; today only `reservations.confirm` holders can).

## Phase 3 — Customer link (public page)

Security design:
- Link = random 256-bit token, stored only as a hash; scoped to one reservation; stops working when the reservation is cancelled or expired, and after the signed copy is delivered (then it only shows the final PDF).
- Opening the link asks for an SMS code sent to the phone frozen on the reservation (no other number can be entered). 6 digits, stored hashed, valid 5 minutes, 5 attempts, 60-second resend wait, daily cap per reservation and per phone.
- A verified visit gets a short session (30 minutes, http-only cookie) limited to that reservation.
- The page shows the frozen document only; nothing on it can change the terms.
- Signing: drawn signature + typed full name + tick «أقر بأني قرأت ووافقت». Stored with time, IP, device, and a SHA-256 fingerprint of the exact document content.
- Receipt upload: PDF/JPG/PNG, up to 10 MB, through a one-time upload URL into private storage.
- Audit trail of every event (link opened, code sent, code verified, viewed, signed, receipt uploaded) attached to the reservation.

Platform changes (each a reviewed capability change per AGENTS.md):
- A new public API path `/api/reservation-link/*` added to the isolation allowlist, with its own rate limits. It is the first page reachable without an account, so it is limited to this flow only.
- SMS sending through the chosen provider, used only for these codes (and optionally the link and the final copy). Requires the provider account, API key in Vercel and a registered sender name.

## Phase 4 — Company signature and the final PDF

- On payment confirmation the app renders the final PDF: the frozen document, the customer's signature, the company signatory's signature and stamp, and an audit page (events, times, document fingerprint).
- Saved once, immutable (same guards as issued documents today). The customer's link switches to «download signed copy»; staff can also send the PDF or link by WhatsApp.
- PDF rendering: done in the confirming staff member's browser with the existing renderer (no new server needed), and checked against the stored fingerprint before saving.

## Phase 5 — Manual route at every step

- Download the unsigned PDF and send it ourselves (marks «sent», channel = manual).
- Attach the customer's paper-signed form and/or the receipt they sent us (exists today; kept).
- Confirm payment → the company signature is still added: on a PDF we issued, it goes into the representative box; for photos/scans, a signed confirmation page is appended.

## Releases

Each phase ships separately (migration release with the release lock for phases 1–4). Phase 1 includes the new Word form text. Nothing sends messages automatically until phase 3 is switched on deliberately.

## Needed from the owner

1. SMS provider account (e.g. Unifonic, Taqnyat, Msegat) with a registered sender name, and its API key added to Vercel by the owner.
2. The company signatory's name, a signature image and a stamp image (PNG with transparent background).
3. Legal review that OTP + drawn signature + audit trail is sufficient for reservation forms (Saudi Electronic Transactions Law). Nafath can be added later for stronger identity.
