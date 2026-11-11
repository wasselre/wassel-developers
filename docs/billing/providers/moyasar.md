# Moyasar — provider spec for wallet top-ups

Read 2026-11-11 by build-wallet from the official docs. Built to the published spec, **not observed live**
(tonight only test mode is allowed, and the card switch stays off).

Sources: https://docs.moyasar.com/api/authentication, https://docs.moyasar.com/api/invoices/01-create-invoice,
https://docs.moyasar.com/api/invoices/04-show-invoice

## Version, base and auth
- Base URL `https://api.moyasar.com/v1` (from the docs' examples). HTTPS only; HTTP is rejected.
- HTTP Basic Auth: username = secret key, password empty. Secret key is server-only.
- Key prefixes: test `sk_test_` / `pk_test_` (no live data, no banking network); live `sk_live_` / `pk_live_`.
  The wallet code refuses a `sk_live_` key unless the switch is on AND `APP_MOYASAR_LIVE_OK=true` (wallet rule tonight: test mode only).

## Create invoice — `POST /v1/invoices` (application/json)
| Field | Type | Req | Notes |
|---|---|---|---|
| amount | integer | yes | smallest unit; SAR 1.00 = 100 halalas; must be ≥ 100 |
| currency | string | yes | ISO-4217, `SAR` |
| description | string | yes | shown on the invoice |
| callback_url | uri | no | Moyasar POSTs the invoice object when paid (notification only) |
| success_url | uri | no | browser redirect when paid |
| back_url | uri | no | browser redirect on back |
| expired_at | ISO 8601 | no | payment blocked after |
| metadata | object of strings | no | returned on fetch |

201 → invoice object: `id` (uuid), `status`, `amount`, `currency`, `description`, `amount_format`, `url` (hosted checkout page), `callback_url`, `success_url`, `back_url`, `expired_at`, `created_at`, `updated_at`, `payments[]`, `metadata`.

## Fetch invoice — `GET /v1/invoices/:id`
200 → same invoice object. Invoice `status`: `initiated`, `paid`, `failed`, `refunded`, `canceled`, `on_hold`, `expired`, `voided`.
`payments[]`: `id`, `status` (`initiated`, `paid`, `authorized`, `failed`, `refunded`, `captured`, `voided`, `verified`), `amount` (int, halalas), `fee` (int, estimated incl. VAT), `currency`, `refunded`, `captured`, `invoice_id`, `source.type` (`creditcard`, `applepay`, `samsungpay`, `stcpay`), `metadata`.

## Errors
| HTTP | type | message |
|---|---|---|
| 400 | invalid_request | `errors` maps fields to messages |
| 401 | authentication_error | Invalid authorization credentials |
| 403 | api_error | User not authorized |
| 404 | record_not_found | The … record you were looking for was not found. |

## Rules the wallet keeps
- Credit only after the server fetches the invoice back: invoice `status = paid` and a payment with `status` `paid` or `captured` whose `amount` equals the expected gross in halalas exactly. Anything else is not credited.
- The callback body is never trusted for money; it only triggers the fetch.
- Egress allowlist: only `POST /v1/invoices` and `GET /v1/invoices/<uuid>` on `api.moyasar.com` (same as `permitsAiBillingPayments`).
- Not used: refunds API (refunds at contract end are recorded by `billing.mjs refund`; the card refund itself is done by Wassel in Moyasar's dashboard until a refund spec is written).

## Refunds (read 2026-11-11, https://docs.moyasar.com/api/payments/05-refund-payment) — documented, NOT called by code tonight
- `POST /v1/payments/:id/refund`, body `{ "amount": <int, optional; ≤ payment amount or captured; omitted = full> }` (unit inferred halalas from the example).
- 200 → payment object with `status` `refunded`, `refunded`, `refunded_at`. Errors 400 invalid_request, 401, 403, 404 record_not_found.
- No documented time limit. Partial refunds supported.
- Wallet rule: refunds happen only at contract end (BUILD-DECISIONS §4). `billing.mjs refund --to card` records the wallet side and prints the Moyasar payment id(s) to refund; the card refund call itself is not wired tonight (no provider action allowed, and the egress allowlist does not include this path).

## Webhooks / callback
- The invoice's `callback_url` receives a POST with the invoice object when it is paid (create-invoice page). The docs read tonight have no separate webhook signature scheme for invoices, so the route authenticates its own callback with a secret token in the callback URL path/query that Wassel sets (`APP_MOYASAR_WEBHOOK_TOKEN`), as the existing AI route does, and then fetches the invoice back. The body is never trusted for money.

## Idempotency (read 2026-11-11, https://docs.moyasar.com/api/idempotency)
- Moyasar's idempotency is a body field `given_id` (UUID v4) on payment creation; a repeat returns the same result. It is documented for payments, not invoices. The wallet does not rely on it: idempotency is the wallet's own payment row id + unique ledger ref `pay:<id>`.
