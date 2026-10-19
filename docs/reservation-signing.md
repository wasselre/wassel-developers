# Digital reservation signing

Owner request, 2026-10-19. Built on branch `claude/reservation-form-v2-7649c837`; **not released** (migration `20261020090000_alkhoyool_reservation_signing.sql` is not applied, SMS is not switched on).

Owner decisions: one-time codes go by **SMS**; the **agent** confirms the payment (not accounting, for now); confirming applies the **company signature automatically**; a reservation with an uploaded receipt **does not expire** until confirmed or cancelled; fee and duration are a **company default with optional per-project values**. Legal review of OTP + drawn signature + audit trail: done by the owner.

## The process

| Step | Who | Client status | Unit |
| --- | --- | --- | --- |
| Create the request (client ID, phone, email only) | Agent | تم إنشاء طلب حجز | طلب حجز (open for sale) |
| Send: SMS link, WhatsApp, copy link, or download the PDF and send it yourself | Agent | تم إرسال نموذج الحجز | طلب حجز |
| Open the link, verify the phone with a one-time code | Customer | (unchanged; `opened_at` on the reservation) | طلب حجز |
| Sign on screen (or the agent attaches a paper-signed form) | Customer / agent | تم توقيع نموذج الحجز | طلب حجز |
| Upload the payment receipt (or the agent attaches it); the reservation is now held | Customer / agent | تم استلام دفعة الحجز | طلب حجز |
| Confirm payment received → company signature and stamp applied, signed PDF saved | Agent (own request) or `reservations.confirm` | تم تأكيد الحجز | حجز (reserved) |
| Send the signed copy: SMS, WhatsApp, or manually | Agent | — | حجز |

The progress card (unit → Commercial actions, and the client's follow-up task page) shows every step with its time and the actions for it. Cancellation, expiry, refunds, sale and the cash/financing next steps are unchanged.

## Settings: Sales → Settings → Reservation form

`alk_reservation_form_versions`: title, terms (1–40), bank (name, account name, Saudi IBAN), default fee and duration, per-project fee/duration, signatory name and title, signature (drawn or uploaded PNG/JPEG under 500 KB) and stamp. Only admins and holders of `workspace.settings.manage` in Sales can save (`alk_reservation_form_save`, with a stale-version check); every save is a new immutable version. The seed (version 1) is the owner's Word form «نموذج حجز وحدة» with Al Rajhi bank details, fee 20,000 and 2 days. **No reservation can be confirmed until the signatory and signature are set.**

## What agents can change

`reservation_document` now takes the form text, fee, duration and bank details from the current settings version (per project), freezes them in the snapshot (`snapshot.form`, `bank_*`, `reservation_days`, `reservation_amount`) and ignores anything the browser sends for them. Agents enter only the client's ID number, phone and email; the unit, price (checked against inventory) and date stay server-side. The template is stored as a marker (`reservationLayout: v3`); the renderer builds the page from the snapshot. `document_hash` (SHA-256 of the frozen template + snapshot) is stored on the reservation.

## Security of the customer link

- Link: 256-bit random token, stored only as a SHA-256 hash, one active link per reservation (a new link revokes the old one). It works only while the request is open (or held), or after confirmation to download the signed copy.
- One-time code: 6 digits, sent by SMS **only to the phone frozen on the reservation** (Saudi mobile numbers only), stored hashed, valid 5 minutes, 5 tries per code, 60 seconds between codes, at most 8 codes per link and 12 per phone per day, 15 wrong tries per hour lock the link.
- Session: 30 minutes, random token in an http-only, Secure, SameSite=Strict cookie scoped to `/api/reservation-link`, stored hashed.
- The customer sees the frozen document only. Signing requires the document fingerprint the customer saw to match the stored one. Signatures (client and company) are immutable rows with signer name, time, phone, IP, device and the document fingerprint. Staff SMS sends are capped at 5 per reservation per day.
- Receipt: PDF/JPEG/PNG/WebP/HEIC up to 10 MB, uploaded straight to private storage with a one-time URL into the sales agent's file area (`<agent auth id>/<file id>.<ext>`); the server checks the stored object's size and type before linking it.
- Every database step for the public side runs through `alk_reservation_public`, executable only by the service role; the tables have RLS on and no grants to `anon`/`authenticated`.
- Every step is recorded in `alk_reservation_link_events` and the unit's transaction history; the signed PDF ends with a "سجل التوقيع الإلكتروني" page (signatures, times, IPs, devices, fingerprint).

## Capability change (reviewed with this branch)

- New public route `/api/reservation-link` (`src/lib/isolation/reservationLink.ts`, added to `apiPathEnabled` and `config/api-isolation-inventory.json`).
- One outbound request: a POST to the chosen SMS provider's send endpoint, only while `ALKHOYOOL_SMS_ENABLED=true`.
- The customer page `/r/:token` (`src/pages/ReservationLink`).

## Switching on SMS (owner provides the account)

Vercel Production variables, set by the owner:

| Variable | Value |
| --- | --- |
| `ALKHOYOOL_SMS_ENABLED` | `true` |
| `ALKHOYOOL_SMS_PROVIDER` | `taqnyat`, `unifonic` or `msegat` |
| `ALKHOYOOL_SMS_API_KEY` | Taqnyat bearer token / Unifonic AppSid / Msegat apiKey |
| `ALKHOYOOL_SMS_SENDER` | the registered sender name |
| `ALKHOYOOL_SMS_USERNAME` | Msegat only |

`APP_URL` must be the production origin (links in texts). The provider request shapes are in `api/_lib/sms.ts`; confirm them against the provider's current documentation with the real account before switching on, and send one test code to a staff phone. Until SMS is on, the link can be copied or sent by WhatsApp, but the customer cannot receive a code — use the manual route.

## Release

Migration release under the release lock (AGENTS.md): `node scripts/verify.mjs --full`, `node scripts/test-reservation-signing-database.mjs`, apply `20261020090000` (built from the live bodies of `inventory_action`, `reservation_document`, `inventory_own_draft`, `inventory_reconcile` and `sales_effects` checked by md5 on 2026-10-19 — re-check them before applying; `scripts/reservation-signing/generate-migration.py` rebuilds it), then push. After release: a sales manager sets the signatory, signature and stamp in settings.

## Checks

- `node scripts/test-reservation-signing-database.mjs` — 14 PGlite checks: settings and versions, the agent lock, links and revocation, codes and limits, signing and the fingerprint, receipt upload, the hold, confirmation by the agent with the company signature, signed copy, manual route, expiry and cancellation, non-Saudi phones.
- `npx vitest run api/_lib/reservationLink.test.ts src/lib/reservations` — capability, SMS requests, codes and hashes, the form.
- `reservation-signing-preview.html` (DEV, no backend; code 123456): settings, the progress card and the customer page end to end, including the generated signed PDF.
