# Resend API spec (onboarding subset)

Read from Resend's official docs on **2026-11-11**. Docs only; no Resend API was called.

Sources:
- https://resend.com/docs/api-reference/introduction
- https://resend.com/docs/api-reference/api-keys/create-api-key
- https://resend.com/docs/api-reference/api-keys/list-api-keys
- https://resend.com/docs/api-reference/api-keys/delete-api-key
- https://resend.com/docs/api-reference/domains/list-domains
- https://resend.com/docs/api-reference/errors
- https://resend.com/docs/api-reference/rate-limit
- https://resend.com/docs/send-with-smtp
- The `domain_id` field name was confirmed in the rendered HTML of the create-api-key page (the `.md` export leaves the name out) and in Resend's official OpenAPI file: https://github.com/resend/resend-openapi (`resend.yaml`)

## General

| Item | Value |
|---|---|
| Base URL | `https://api.resend.com` (HTTPS only; HTTP is not supported) |
| API version | No version segment in the path. Versioning scheme: NOT DOCUMENTED |
| Auth | `Authorization: Bearer re_xxxxxxxxx` (an API key) |
| Required header | `User-Agent` must be present. Requests without it are rejected with `403`. Example: `User-Agent: my-app/1.0` |
| Content type | `Content-Type: application/json` for bodies |
| Pagination | `limit` (1-100), `after` / `before` (an ID, mutually exclusive, only take effect with `limit`). Without `limit`, everything comes back in one response. |

Permission note: a `sending_access` key can only send emails. A non-sending call with a `sending_access` key gets `401 restricted_api_key`. To create, list or delete keys and to list domains, use a `full_access` key.

## Endpoints

### POST /api-keys (create API key)

Body:

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | Maximum 50 characters |
| `permission` | `full_access` \| `sending_access` | no | `full_access`: create, delete, get and update any resource. `sending_access`: send emails only. Default value: NOT DOCUMENTED |
| `domain_id` | string | no | Restricts the key to sending from one domain. Only used when `permission` is `sending_access`. |

Response `200`:

| Field | Type | Notes |
|---|---|---|
| `id` | string (UUID) | Key ID |
| `object` | string | `"api_key"` |
| `token` | string | The secret key (`re_...`). It is only returned here. Whether it can be retrieved again: NOT DOCUMENTED (the list endpoint does not return it). |

Documented example:

```bash
curl -X POST 'https://api.resend.com/api-keys' \
     -H 'Authorization: Bearer re_xxxxxxxxx' \
     -H 'Content-Type: application/json' \
     -d $'{
  "name": "Production"
}'
```

```json
{
  "id": "dacf4072-4119-4d88-932f-6202748ac7c8",
  "object": "api_key",
  "token": "re_c1tpEyD8_NKFusih9vKVQknRAQfmFcWCv"
}
```

The documented example leaves out `permission` and `domain_id`. A scoped request for our use, built from the documented fields (this is not a docs example): `{"name": "...", "permission": "sending_access", "domain_id": "<wassel.re domain id>"}`.

### GET /api-keys (list API keys)

Query: `limit` (number, 1-100), `after` (string), `before` (string).

Response `200`: `object` (`"list"`), `has_more` (boolean), `data[]` with `id` (string), `name` (string), `created_at` (string timestamp), `last_used_at` (string timestamp). The list does **not** include `token`, `permission` or `domain_id`.

Documented example:

```bash
curl -X GET 'https://api.resend.com/api-keys' \
     -H 'Authorization: Bearer re_xxxxxxxxx'
```

```json
{
  "object": "list",
  "has_more": false,
  "data": [
    {
      "id": "91f3200a-df72-4654-b0cd-f202395f5354",
      "name": "Production",
      "created_at": "2026-04-08 00:11:13.110779+00",
      "last_used_at": "2026-11-01 17:09:51.813959+00"
    }
  ]
}
```

### DELETE /api-keys/{api_key_id} (delete API key)

Path: the API key ID. Body: none.

Response `200`: `object` (`"api_key"`), `id` (string), `deleted` (boolean `true`).

Documented example:

```bash
curl -X DELETE 'https://api.resend.com/api-keys/b6d24b8e-af0b-4c3c-be0c-359bbd97381e' \
     -H 'Authorization: Bearer re_xxxxxxxxx'
```

```json
{
  "object": "api_key",
  "id": "b6d24b8e-af0b-4c3c-be0c-359bbd97381e",
  "deleted": true
}
```

### GET /domains (list domains; find the domain_id for wassel.re)

Query: `limit` (number, 1-100), `after` (string), `before` (string).

Response `200`: `object` (`"list"`), `has_more` (boolean), `data[]` with:

| Field | Type | Notes |
|---|---|---|
| `id` | string | Domain ID. This value goes into `domain_id` on POST /api-keys. |
| `name` | string | e.g. `wassel.re`. Match on this field. |
| `status` | string | e.g. `not_started`. Other values are on https://resend.com/docs/dashboard/domains/manage-domains#understand-a-domain-status (not read here) |
| `created_at` | string | Timestamp |
| `region` | string | e.g. `us-east-1` |
| `open_tracking` | boolean | |
| `click_tracking` | boolean | |
| `capabilities.sending` | string | e.g. `enabled` |
| `capabilities.receiving` | string | e.g. `disabled` |

Name filter as a query parameter: NOT DOCUMENTED. Filter on the client side by `name`.

Documented example:

```bash
curl -X GET 'https://api.resend.com/domains' \
     -H 'Authorization: Bearer re_xxxxxxxxx'
```

```json
{
  "object": "list",
  "has_more": false,
  "data": [
    {
      "id": "d91cd9bd-1176-453e-8fc1-35364d380206",
      "name": "example.com",
      "status": "not_started",
      "created_at": "2026-04-26 20:21:26.347412+00",
      "region": "us-east-1",
      "open_tracking": true,
      "click_tracking": false,
      "capabilities": {
        "sending": "enabled",
        "receiving": "disabled"
      }
    }
  ]
}
```

## SMTP (for Supabase Auth custom SMTP)

| Setting | Value |
|---|---|
| Host | `smtp.resend.com` |
| Port | `25`, `465`, `587`, `2465` or `2587` |
| Security | SMTPS (implicit SSL/TLS): `465`, `2465`. STARTTLS: `25`, `587`, `2587` |
| Username | `resend` |
| Password | A Resend API key |
| Rate limit | The same as the API |
| Idempotency | You can set a `Resend-Idempotency-Key` header on SMTP messages |
| Logs | Resend provides no SMTP server logs. SMTP sends appear in the dashboard emails table. |

Prerequisite: a verified domain. Whether a `sending_access` key with `domain_id` works as the SMTP password: NOT DOCUMENTED explicitly. The SMTP page only says "API key".

## Rate limits and quotas

- The default is **10 requests per second per team**, across all of the team's API keys. Trusted senders can ask for more. Going over returns `429` (`rate_limit_exceeded`).
- Response headers: `ratelimit-limit`, `ratelimit-remaining`, `ratelimit-reset` (seconds), `retry-after` (seconds).
- Email quota headers: `x-resend-daily-quota` (Free plan only), `x-resend-monthly-quota`. Going over returns `429` `daily_quota_exceeded` (Free plan, resets at midnight UTC) or `monthly_quota_exceeded`.

## Error codes

Error response JSON body shape: NOT DOCUMENTED on the errors page (it lists only the status, type and message).

| Status | Type | Meaning |
|---|---|---|
| 400 | `invalid_idempotency_key` | Key must be 1-256 characters |
| 400 | `validation_error` | Invalid field, or the API key is invalid |
| 401 | `missing_api_key` | No Authorization header |
| 401 | `restricted_api_key` | The key is `sending_access` and the call is not a send |
| 401 | `validation_error` | API key is invalid |
| 403 | `invalid_permission` | Token lacks the required scopes |
| 403 | `restricted_api_key` | API key is inactive |
| 403 | `suspended_api_key` | API key is suspended |
| 403 | `validation_error` | Testing mode only sends to your own address, the domain is not verified, the domain is registered to another account, or an inbox or contact quota is reached |
| 403 | `email_above_quota` | Email content is unavailable because it was over quota when received |
| 403 | (no type) | Missing `User-Agent` header (introduction page) |
| 404 | `not_found` | Endpoint does not exist |
| 405 | `method_not_allowed` | Wrong method for this path |
| 409 | `concurrent_idempotent_requests` | A request with the same idempotency key is still in progress |
| 409 | `invalid_idempotent_request` | Idempotency key reused with a different body within 24 hours |
| 409 | `resource_locked` | Another request is updating the resource. Retry. |
| 422 | `invalid_attachment` | Attachment has neither `content` nor `path` |
| 422 | `invalid_parameter` | A parameter is not a valid UUID |
| 422 | `missing_required_field` | A required body field is missing |
| 422 | `missing_required_parameter` | A required parameter is missing |
| 429 | `rate_limit_exceeded` / `daily_quota_exceeded` / `monthly_quota_exceeded` | See rate limits above |
| 500 | `application_error` | Unexpected error. Retry. |
| 503 | `service_unavailable` | Temporarily unavailable. Retry. |
