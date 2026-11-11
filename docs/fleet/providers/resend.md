# Resend Email API: contract for fleet code

- API: Resend REST API, base URL `https://api.resend.com` (HTTPS only; HTTP is not supported). No version segment in the path.
- Read on: 2026-11-11
- Sources (official):
  - https://resend.com/docs/api-reference/emails/send-email
  - https://resend.com/docs/api-reference/introduction
  - https://resend.com/docs/api-reference/errors
  - https://resend.com/docs/api-reference/rate-limit
  - https://resend.com/docs/api-reference/pagination (error body example)

## Authentication

- `Authorization: Bearer re_xxxxxxxxx` (API keys start with `re_`).
- **`User-Agent` header is required** on every request. Without it the request is rejected with 403 (error code `1010`). Set e.g. `User-Agent: wassel-fleet/1.0`. Use a generic product name; no personal details.
- A "sending access" key can only send emails (`restricted_api_key` on other endpoints).

## POST https://api.resend.com/emails

Headers: `Authorization`, `Content-Type: application/json`, `User-Agent`, optional `Idempotency-Key` (1 to 256 chars, unique per request, kept for 24 hours).

Body fields used here:

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | string | yes | `"Name <email@example.com>"` allowed. Domain must be verified in Resend. |
| `to` | string or string[] | yes | Max 50 recipients. |
| `subject` | string | yes | |
| `html` | string | no | HTML body. |
| `text` | string | no | Plain text. If omitted, generated from `html`; send `""` to opt out. |
| `reply_to` | string or string[] | no | |
| `cc`, `bcc` | string or string[] | no | |
| `headers` | object | no | Custom email headers. |
| `tags` | array of `{name, value}` | no | ASCII letters, digits, `_`, `-`; max 256 chars each. |
| `attachments` | array | no | Max 40 MB per email after Base64. Items: `content` or `path`, `filename`, `content_type`, `content_id`. |

Documented example request (quoted, trimmed):

```bash
curl -X POST 'https://api.resend.com/emails' \
  -H 'Authorization: Bearer re_xxxxxxxxx' \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-1042-confirmation' \
  -d '{
    "from": "Acme <onboarding@resend.dev>",
    "to": ["delivered@resend.dev"],
    "subject": "Your order is confirmed",
    "html": "<p>Thanks for your order!</p>",
    "reply_to": "support@example.com"
  }'
```

Response 200 (quoted):

```json
{ "id": "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }
```

`id` (string, UUID) is the only documented field. A 200 means accepted for sending, not delivered.

## Errors

Body format (documented example from the pagination page):

```json
{ "name": "validation_error", "statusCode": 422, "message": "The pagination limit must be a number between 1 and 100." }
```

Branch on `name` (string) and the HTTP status; `message` is human text.

Types relevant to sending:

| `name` | Status | Meaning / action |
|---|---|---|
| `validation_error` | 400 | A field is invalid. Fix, do not retry. |
| `invalid_idempotency_key` | 400 | Key not 1 to 256 chars. |
| `missing_api_key` | 401 | No key. |
| `validation_error` | 401 | Invalid API key (sending endpoints). |
| `restricted_api_key` | 401 / 403 | Key can only send / key not active. |
| `suspended_api_key` | 403 | Key suspended. |
| `validation_error` | 403 | `from` domain not verified; or testing mode (only to own address). |
| (code `1010`) | 403 | Missing `User-Agent`. |
| `not_found` | 404 | Endpoint does not exist. |
| `method_not_allowed` | 405 | |
| `concurrent_idempotent_requests` | 409 | Same key in progress; retry later. |
| `invalid_idempotent_request` | 409 | Same key reused with a different body within 24 h. |
| `invalid_attachment` | 422 | Attachment needs `content` or `path`. |
| `missing_required_field` | 422 | Missing `from`/`to`/`subject`. |
| `rate_limit_exceeded` | 429 | Too many requests per second; retry after `retry-after`. |
| `daily_quota_exceeded` | 429 | Daily quota; resets at midnight UTC. Do not retry before then. |
| `monthly_quota_exceeded` | 429 | Monthly quota. Do not retry. |
| `application_error` | 500 | Retry with backoff. |
| `service_unavailable` | 503 | Retry with backoff. |

Docs guidance: 400 and 422 should be fixed, not retried.

## Rate limits

- Default **10 requests per second per team**, shared by all of the team's API keys (can be raised for trusted senders).
- Over the limit: 429.
- Headers: `ratelimit-limit` (max per window), `ratelimit-remaining`, `ratelimit-reset` (seconds until reset), `retry-after` (seconds to wait).
- Sending quotas (daily/monthly) are separate from the rate limit and also answer 429 (see above).

Pagination: not applicable to sending.

## Not documented / uncertain

- The send-email page does not print the exact field names for scheduling and topics (`scheduled_at`, `topic_id` are likely but unconfirmed); not needed here.
- The introduction maps 401 = missing key and 403 = invalid key, while the errors page lists an invalid key on sending endpoints as 401 `validation_error`. Treat both 401 and 403 as auth failures.
- The only full error-body example (`name`, `statusCode`, `message`) comes from the pagination page; the errors page has no JSON example. Assume the same shape for send errors.
- No 429 body example is documented.
