# Digital reservation signing

Owner request, 2026-10-19. Built on branch `claude/reservation-form-v2-7649c837`; **not released** (migration `20261020090000_reservation_signing.sql` is not applied, official WhatsApp and SMS sending are not switched on).

Owner decisions: one-time codes go by **official WhatsApp through Meta's Cloud API** (not ManyChat, owner 2026-10-19), SMS only as an optional backup; the **agent** confirms the payment (not accounting, for now); confirming applies the **company signature automatically**; a reservation with an uploaded receipt **does not expire** until confirmed or cancelled; fee and duration are a **company default with optional per-project values**. Legal review of OTP + drawn signature + audit trail: done by the owner.

## The process

| Step | Who | Client status | Unit |
| --- | --- | --- | --- |
| Create the request (client ID, phone, email only) | Agent | تم إنشاء طلب حجز | طلب حجز (open for sale) |
| Send: «إرسال الرابط للعميل» (official WhatsApp template, else SMS), «من واتسابي» (the agent's own WhatsApp), copy link, or download the PDF | Agent | تم إرسال نموذج الحجز | طلب حجز |
| Open the link, verify the phone with a one-time code | Customer | (unchanged; `opened_at` on the reservation) | طلب حجز |
| Sign on screen (or the agent attaches a paper-signed form) | Customer / agent | تم توقيع نموذج الحجز | طلب حجز |
| Upload the payment receipt (or the agent attaches it); the reservation is now held | Customer / agent | تم استلام دفعة الحجز | طلب حجز |
| Confirm payment received → company signature and stamp applied, signed PDF saved | Agent (own request) or `reservations.confirm` | تم تأكيد الحجز | حجز (reserved) |
| Send the signed copy: official WhatsApp template (else SMS), the agent's WhatsApp, or manually | Agent | — | حجز |

The progress card (unit → Commercial actions, and the client's follow-up task page) shows every step with its time and the actions for it. Cancellation, expiry, refunds, sale and the cash/financing next steps are unchanged.

After the receipt is uploaded (or once the reservation is confirmed) the customer's link shows only a thank-you page: the project, unit, reservation number and fee, and the reservation's status (signed, receipt, company confirmation, signed copy), with a refresh button and the signed copy's download once it is ready (owner, 2026-10-25). The form and the steps are no longer shown.

## Settings: Sales → Settings → Reservation form

`app_reservation_form_versions`: title, terms (1–40), bank (name, account name, Saudi IBAN), default fee and duration, per-project fee/duration, signatory name and title, signature (drawn or uploaded PNG/JPEG under 500 KB) and stamp. Only admins and holders of `workspace.settings.manage` in Sales can save (`app_reservation_form_save`, with a stale-version check); every save is a new immutable version. The seed (version 1) is the owner's Word form «نموذج حجز وحدة» with Al Rajhi bank details, fee 20,000 and 2 days. **No reservation can be confirmed until the signatory and signature are set.**

## What agents can change

`reservation_document` now takes the form text, fee, duration and bank details from the current settings version (per project), freezes them in the snapshot (`snapshot.form`, `bank_*`, `reservation_days`, `reservation_amount`) and ignores anything the browser sends for them. Agents enter only the client's ID number, phone and email; the unit, price (checked against inventory) and date stay server-side. The template is stored as a marker (`reservationLayout: v3`); the renderer builds the page from the snapshot. `document_hash` (SHA-256 of the frozen template + snapshot) is stored on the reservation.

## Security of the customer link

- Link: 256-bit random token, stored only as a SHA-256 hash, one active link per reservation (a new link revokes the old one). It works only while the request is open (or held), or after confirmation to download the signed copy.
- One-time code: 6 digits, sent by official WhatsApp (an approved authentication template with a copy-code button), or by SMS if WhatsApp is not set up, **only to the phone frozen on the reservation** (Saudi mobile numbers only), stored hashed, valid 5 minutes, 5 tries per code, 60 seconds between codes, at most 8 codes per link and 12 per phone per day, 15 wrong tries per hour lock the link.
- **The code is on again since 2026-10-29** (`APP_RESERVATION_CODE=required` in Vercel, after WhatsApp started sending from 9200 18322). History: **from 2026-10-25 to 2026-10-29 there was no code (owner).** WhatsApp template sends are refused by Meta with #200 because the WhatsApp account «الخيول العربية» pays through ManyChat's credit line (Billing hub: «Credit line · ManyChat Inc · Default»; Meta refuses to make another card default), so only ManyChat's app can send on it. Until that is solved, opening the secret link starts the session directly (`app_reservation_open_session`, migration `20261025140000`, service role only, same state checks). It is recorded as «فتح الرابط دون رمز» (`link_opened`), never as a verified phone, and the signing record says "via the client's private link sent to the phone". Set the Vercel variable `APP_RESERVATION_CODE=required` (and redeploy) to bring the code back once WhatsApp or SMS can send. Anyone holding the link can open and sign while the code is off, so agents send it only to the client's own phone.
- Session: 30 minutes, random token in an http-only, Secure, SameSite=Strict cookie scoped to `/api/reservation-link`, stored hashed.
- The customer sees the frozen document only. Signing requires the document fingerprint the customer saw to match the stored one. Signatures (client and company) are immutable rows with signer name, time, phone, IP, device and the document fingerprint. Automatic sends by staff (WhatsApp template or SMS) are capped at 5 per reservation per day.
- Receipt: PDF/JPEG/PNG/WebP/HEIC up to 10 MB, uploaded straight to private storage with a one-time URL into the sales agent's file area (`<agent auth id>/<file id>.<ext>`); the server checks the stored object's size and type before linking it.
- Every database step for the public side runs through `app_reservation_public`, executable only by the service role; the tables have RLS on and no grants to `anon`/`authenticated`.
- Every step is recorded in `app_reservation_link_events` and the unit's transaction history; the signed PDF ends with a "سجل التوقيع الإلكتروني" page (signatures, times, IPs, devices, fingerprint).

## Capability change (reviewed with this branch)

- New public route `/api/reservation-link` (`src/lib/isolation/reservationLink.ts`, added to `apiPathEnabled` and `config/api-isolation-inventory.json`).
- Outbound requests, each behind its own switch: a POST to `graph.facebook.com/v26.0/<APP_WA_PHONE_NUMBER_ID>/messages` (template messages only) while `APP_WA_TEMPLATES_ENABLED=true`; a POST to the chosen SMS provider while `APP_SMS_ENABLED=true`. The Meta advertising guard (`api/_lib/meta/transport.ts`) lets only that messages edge through; every other Meta change stays blocked.
- The customer page `/r/:token` (`src/pages/ReservationLink`).

## Switching on official WhatsApp (Meta Cloud API)

**Since 2026-10-29 the codes and links go from a WhatsApp account of their own:** «الخيول العربية» **1805342337505924**, owned by Alkhoyool Alarabia.
- **Why a separate account:** the first account bills through ManyChat's credit line, so Meta refused every send from this app with #200.
- **Billing:** the new account bills the company's Visa ending 9161 (default; Saudi riyal; Riyadh time). It has no partner.
- **Number:** +966 9200 18322, **Phone number ID 1432074449983898**. It was deleted from the old account, added here, verified by voice call and registered (the owner chose the PIN). Its display name was in review at the switch.
- **Templates (all approved):** `reservation_code`, `reservation_link_v2` and `reservation_signed_copy_v2`, the same text as before.
- **App:** the system user app-reservations has full access, and the app is subscribed.
- **Vercel:** `APP_WA_PHONE_NUMBER_ID` = 1432074449983898.
- **Test:** the first test code to a staff phone was accepted by Meta.

06015 stays in the ManyChat account, untouched.

**Done on 2026-10-19 (owner's Chrome, owner approved each submit):** the WhatsApp account «الخيول العربية» (ID 501357543062916) is owned by the business Alkhoyool Alarabia; sending number +966 9200 06015, **Phone number ID 571204222741608** (the same number ManyChat uses). Templates: `reservation_code` (Authentication, Arabic, copy code, 5-minute expiry and validity) — active; `reservation_link` and `reservation_signed_copy` (Utility, Arabic, dynamic button `https://sign.app.com/r/{{1}}`, Meta link tracking off) — in review.

**Customer address:** `https://demo.app.wassel.re` for now (`publicOrigin` in `src/lib/isolation/reservationLink.ts`; owner 2026-10-19, no access to app.com DNS yet). It is also the staff address, so nothing is redirected. The first link templates (`reservation_link`, `reservation_signed_copy`) point to `sign.app.com` and are not used; the ones in use point to `https://demo.app.wassel.re/r/{{1}}`. Moving to an app.com address later means new templates with that URL and changing `publicOrigin`.

In Meta Business Manager, in the business that owns the WhatsApp Business Account:

1. **Templates** (WhatsApp Manager → Message templates), Arabic:
   - `reservation_code` — category **Authentication**, with the **Copy code** button. Meta writes the text ("… هو رمز التحقق الخاص بك") and adds the security note and expiry if you tick them (5 minutes).
   - `reservation_link` (optional) — category **Utility**, e.g. «نموذج حجز الوحدة من الخيول العربية جاهز للمراجعة والتوقيع.», with a **Visit website** button, dynamic URL `https://<production domain>/r/{{1}}`.
   - `reservation_signed_copy` (optional) — category **Utility**, e.g. «نسختك الموقعة من نموذج حجز الوحدة جاهزة.», same dynamic URL button.
2. **Access**: Business settings → System users → add a system user, assign the WhatsApp account with full control, generate a **permanent token** with `whatsapp_business_messaging`.
3. **Number**: WhatsApp Manager → Phone numbers → copy the **Phone number ID** of the sending number. The number ManyChat uses should also be able to send through the Cloud API if its WhatsApp account belongs to your own business (check under Business settings → Accounts → WhatsApp accounts; ManyChat keeps working). Not yet tested with this account. If the account is not in your business, register a second number for codes.

Vercel Production variables, set by the owner (never in chat):

| Variable | Value |
| --- | --- |
| `APP_WA_TEMPLATES_ENABLED` | `true` |
| `APP_WA_TOKEN` | the system user's permanent token |
| `APP_WA_PHONE_NUMBER_ID` | the Phone number ID |
| `APP_WA_CODE_TEMPLATE` | `reservation_code` |
| `APP_WA_LINK_TEMPLATE` | `reservation_link_v2` (optional; the wassel address) |
| `APP_WA_COPY_TEMPLATE` | `reservation_signed_copy_v2` (optional; the wassel address) |
| `APP_WA_TEMPLATE_LANGUAGE` | `ar` (default) |

Without the link templates, the code still goes by WhatsApp and agents send the link from their own WhatsApp or by copying it. Meta charges per delivered template message (authentication and utility rates). After switching on, send one code to a staff phone before telling agents.

## SMS backup (optional)

Vercel Production variables, set by the owner:

| Variable | Value |
| --- | --- |
| `APP_SMS_ENABLED` | `true` |
| `APP_SMS_PROVIDER` | `taqnyat`, `unifonic` or `msegat` |
| `APP_SMS_API_KEY` | Taqnyat bearer token / Unifonic AppSid / Msegat apiKey |
| `APP_SMS_SENDER` | the registered sender name |
| `APP_SMS_USERNAME` | Msegat only |

`APP_URL` must be the production origin (links in texts). The provider request shapes are in `api/_lib/sms.ts`; confirm them against the provider's current documentation with the real account before switching on, and send one test code to a staff phone.

## Since 2026-11-03 (wave 4)

[docs/sales/lead-to-keys.md](sales/lead-to-keys.md): when another reservation of the unit is confirmed, this request's link says the unit is no longer available and takes no signature or receipt (`unit_taken`), and no new link can be sent for it. Withdrawing a link needs a reason. A request without a receipt expires on its date as the system, with its reason; a confirmed reservation whose hold ends waits for a manager instead of expiring.

## Release

Migration release under the release lock (AGENTS.md): `node scripts/verify.mjs --full`, `node scripts/test-reservation-signing-database.mjs`, apply `20261020090000` (built from the live bodies of `inventory_action`, `reservation_document`, `inventory_own_draft`, `inventory_reconcile` and `sales_effects` checked by md5 on 2026-10-19 — re-check them before applying; `scripts/reservation-signing/generate-migration.py` rebuilds it), then push. After release: a sales manager sets the signatory, signature and stamp in settings. `20261025140000` (link without a code) is additive (one new function) and goes through the same script: `--history`, `--dry-run`, `--apply`, `--verify`.

## Checks

- `node scripts/test-reservation-signing-database.mjs` — 15 PGlite checks (including opening without a code): settings and versions, the agent lock, links and revocation, codes and limits, signing and the fingerprint, receipt upload, the hold, confirmation by the agent with the company signature, signed copy, manual route, expiry and cancellation, non-Saudi phones.
- `npx vitest run api/_lib/reservationLink.test.ts src/lib/reservations` — capability, SMS requests, codes and hashes, the form.
- `reservation-signing-preview.html` (DEV, no backend; code 123456): settings, the progress card and the customer page end to end, including the generated signed PDF.
