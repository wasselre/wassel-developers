# Supabase API spec (onboarding subset)

Read from Supabase's official docs and official specs on **2026-11-11**. Docs only; no Supabase API was called.

Sources:
- Management API intro, auth and rate limits: https://supabase.com/docs/reference/api/introduction
- Management API OpenAPI (the docs' own spec): https://github.com/supabase/supabase/blob/master/apps/docs/spec/api_v1_openapi.json (rendered at https://supabase.com/docs/reference/api/v1-get-auth-service-config, `v1-update-auth-service-config`, `v1-get-project-api-keys`)
- Custom SMTP guide: https://supabase.com/docs/guides/auth/auth-smtp
- Email templates guide: https://supabase.com/docs/guides/auth/auth-email-templates
- Auth rate limits: https://supabase.com/docs/guides/auth/rate-limits
- API keys guide: https://supabase.com/docs/guides/api/api-keys
- Email OTP and link expiry: https://supabase.com/docs/guides/auth/auth-email-passwordless
- Auth error codes: https://supabase.com/docs/guides/auth/debugging/error-codes
- Auth (GoTrue) OpenAPI and README: https://github.com/supabase/auth/blob/master/openapi.yaml, https://github.com/supabase/auth/blob/master/README.md
- Auth source, for `redirect_to` handling: https://github.com/supabase/auth/blob/master/internal/utilities/request.go
- supabase-js admin client: https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/GoTrueAdminApi.ts, `.../lib/fetch.ts`

---

## (a) Management API v1

| Item | Value |
|---|---|
| Base URL | `https://api.supabase.com` (HTTPS only). Paths start with `/v1/`. |
| Spec version | OpenAPI `info.version` `1.0.0`, title "Supabase API (v1)" |
| Auth | `Authorization: Bearer <access_token>`, with either a personal access token (PAT, scoped or classic) or an OAuth2 token |
| OAuth scopes | `auth:read` (GET config/auth), `auth:write` (PATCH config/auth), `secrets:read` (GET api-keys) |
| Path `ref` | string, exactly 20 characters, `^[a-z]+$` |

### Rate limits

- **120 requests per minute**, counted per user, per project or organization, and per endpoint. Going over returns `429` until the window resets.
- Requests are tracked by OAuth app ID, otherwise by user ID (for PATs), otherwise by IP. All PATs of one user share that user's limit.
- Headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (seconds). Back off exponentially.
- None of the endpoints below has a stricter limit (the stricter ones are logs, usage, database/context, custom-hostname and vanity-subdomain).

### GET /v1/projects/{ref}/config/auth

Operation `v1-get-auth-service-config`. Response `200`: `AuthConfigResponse` (238 properties, every one marked required, most nullable). Errors: `401` Unauthorized, `403` Forbidden action, `429` Rate limit exceeded, `500` Failed to retrieve project's auth config.

### PATCH /v1/projects/{ref}/config/auth

Operation `v1-update-auth-service-config`. Body: `UpdateAuthConfigBody` (235 properties, all optional; send only what changes). Response `200`: `AuthConfigResponse`. Errors: as for GET, with `500` reading "Failed to update project's auth config".

Requested fields. Every one exists under exactly this name in both the GET response and the PATCH body:

| Field | Type | PATCH constraints | Meaning (source) |
|---|---|---|---|
| `disable_signup` | boolean, nullable | | When true, the only way to create users is through invites (GoTrue README `DISABLE_SIGNUP`) |
| `site_url` | string, nullable | pattern `^[^,]+$` (one URL) | Base URL used in emails. Any URI on the same host is a valid `redirect_to`. |
| `uri_allow_list` | string, nullable | | **Comma-separated** URIs allowed as `redirect_to`. Supports globs such as `https://*.foo.example.com` and `https://foo.example.com/*` (README `URI_ALLOW_LIST`). |
| `password_min_length` | integer, nullable | 6 to 32767 | Minimum password length (default 6) |
| `password_hibp_enabled` | boolean, nullable | | Leaked-password (HaveIBeenPwned) check. The name is still `password_hibp_enabled`. |
| `external_email_enabled` | boolean, nullable | | Email provider on or off |
| `smtp_admin_email` | string (email), nullable | email pattern | The From address |
| `smtp_host` | string, nullable | | |
| `smtp_port` | **string**, nullable | | A string, not an integer (for example `"587"`) |
| `smtp_user` | string, nullable | | |
| `smtp_pass` | string, nullable | | Whether GET returns it in clear or masked: NOT DOCUMENTED |
| `smtp_sender_name` | string, nullable | | Defaults to the admin email (README) |
| `smtp_max_frequency` | integer, nullable | 0 to 32767 | Minimum number of seconds between signup-confirmation or reset emails (README default 900) |
| `rate_limit_email_sent` | integer, nullable | 1 to 2147483647 | Emails per hour for the project. Only configurable with custom SMTP or the Send Email hook. Starts at 30 per hour once custom SMTP is set (built-in provider: 2 per hour). |
| `mailer_subjects_invite` | string, nullable | | Default "You've been invited" |
| `mailer_subjects_recovery` | string, nullable | | Default "Reset your password" |
| `mailer_templates_invite_content` | string, nullable | | HTML. Go template. |
| `mailer_templates_recovery_content` | string, nullable | | HTML. Go template. |
| `mailer_otp_exp` | integer (**not nullable**) | 0 to 2147483647 | Seconds an email OTP or link is valid. It covers magic links and the confirmation, **recovery, email-change and invitation links**. Default 1 hour. More than 86400 is "strongly discouraged" and can only be set through this API. |

Related fields that exist (not requested): `mailer_autoconfirm`, `mailer_secure_email_change_enabled`, `mailer_otp_length`, `mailer_subjects_{confirmation,magic_link,email_change,reauthentication}`, the matching `mailer_templates_*_content` fields, `password_required_characters`, `rate_limit_{otp,verify,token_refresh,sms_sent,anonymous_users,web3}`, `security_sb_forwarded_for_enabled`.

Documented example (custom SMTP guide):

```bash
curl -X PATCH "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "external_email_enabled": true,
    "mailer_secure_email_change_enabled": true,
    "mailer_autoconfirm": false,
    "smtp_admin_email": "no-reply@example.com",
    "smtp_host": "smtp.example.com",
    "smtp_port": "587",
    "smtp_user": "your-smtp-user",
    "smtp_pass": "your-smtp-password",
    "smtp_sender_name": "Your App Name"
  }'
```

Documented example (email templates guide; excerpt with the invite and recovery fields):

```bash
curl -X PATCH "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
      "mailer_subjects_recovery": "Reset your password",
      "mailer_templates_recovery_content": "<h2>Reset your password</h2><p>We received a request to reset your password. Follow the link below to choose a new one.</p><p><a href=\"{{ .ConfirmationURL }}\">Reset password</a></p><p>If you didn't request this, you can safely ignore this email.</p>",
      "mailer_subjects_invite": "You've been invited",
      "mailer_templates_invite_content": "<h2>You've been invited</h2><p>You've been invited to create an account. Follow the link below to accept.</p><p><a href=\"{{ .ConfirmationURL }}\">Accept invitation</a></p>"
  }'
```

Documented GET (templates guide): `curl -X GET "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"`. The docs give no example of the full GET response body.

### GET /v1/projects/{ref}/api-keys?reveal=true

Operation `v1-get-project-api-keys`, tag Secrets. Query `reveal`: a boolean string. Truthy values are `true`, `1`, `yes`, `on`, `y`, `enabled`; falsy values are `false`, `0`, `no`, `off`, `n`, `disabled`. With `reveal=true`, the response includes the key values. Required permissions: OAuth `secrets:read`, or a scoped PAT with API Keys Read, **plus API Key Secrets Read for reveal**. Without them the call returns `403`.

Response `200`: an array of `ApiKeyResponse`:

| Field | Type |
|---|---|
| `api_key` | string, nullable (the value) |
| `id` | string, nullable |
| `type` | `legacy` \| `publishable` \| `secret` \| null |
| `prefix` | string, nullable |
| `name` | string (required) |
| `description` | string, nullable |
| `hash` | string, nullable |
| `secret_jwt_template` | object, nullable |
| `inserted_at`, `updated_at` | date-time, nullable |

Errors: `401`, `403`, `429`. What `api_key` holds without `reveal`: NOT DOCUMENTED.

Documented example (API keys guide). Its `jq` filter drops the values, and the guide advises writing them straight into a secret store, never to stdout:

```bash
curl -X GET "https://api.supabase.com/v1/projects/$PROJECT_REF/api-keys?reveal=true" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  | jq '.[] | {name, type}'
```

The docs give no example response body.

---

## (b) Auth (GoTrue) on `https://<ref>.supabase.co/auth/v1`

| Item | Value |
|---|---|
| Base URL | `https://{project}.supabase.co/auth/v1` (OpenAPI `servers`). Version: `latest` (no version in the path) |
| Auth | Header `apikey: <Supabase API key>` on every call, plus `Authorization: Bearer <service_role / secret key or admin JWT>` for the admin endpoints (`/invite`, `/admin/*`) |
| Error body | `{ code?: int, msg?: string, error_code?: string, error?: string, error_description?: string, weak_password?: {reasons: [length\|characters\|pwned]} }`. The spec says 400 and 422 are used interchangeably; identify errors by `error_code`. |

### Where `redirect_to` goes (checked)

Auth reads `redirect_to` from the **`redirect_to` request header**, then from `r.Form` (the **query string** or a form-encoded body). A `redirect_to` key in a **JSON body is ignored** by `/invite` and `/recover`: their params are only `email`, `data` / `email`, `code_challenge`, `code_challenge_method`. supabase-js sends `redirectTo` as the query `?redirect_to=...`. If the value is not on the `site_url` host and not in `uri_allow_list`, Auth falls back to the Referer header and then to `site_url`, with no error (`GetReferrer`). Only `/admin/generate_link` takes `redirect_to` in its JSON body (supabase-js also adds it as a query parameter there).

### POST /invite (admin): sends the **Invite user** template

- Query: `redirect_to` (see above). Body: `email` (string, required), `data` (object, stored in `user_metadata`, available as `{{ .Data }}`).
- `200`: User object. `400` bad request. `422`: "User already exists and has confirmed their address" (`email_exists` / `user_already_exists`).
- Example (GoTrue README):

```json
{
  "email": "email@example.com"
}
```

```json
{
  "id": "11111111-2222-3333-4444-5555555555555",
  "email": "email@example.com",
  "confirmation_sent_at": "2016-05-15T20:49:40.882805774-07:00",
  "created_at": "2016-05-15T19:53:12.368652374-07:00",
  "updated_at": "2016-05-15T19:53:12.368652374-07:00",
  "invited_at": "2016-05-15T19:53:12.368652374-07:00"
}
```

### POST /recover: sends the **Reset password** template

- Auth: `apikey` only (not an admin endpoint). Query: `redirect_to`. Body: `email` (string, email, required), `code_challenge` (string), `code_challenge_method` (`plain` \| `s256`), `gotrue_meta_security` (CAPTCHA token object).
- `200`: `{}`, returned whether or not the address exists. `400`. `422`: email could not be validated. `429` rate limit.
- Limits: one request per user every 60 seconds by default, and 30 requests per 5 minutes per IP.
- Example (README): request `{"email": "email@example.com"}`, response `{}`.

### POST /admin/users (admin): **sends no email**

- Body (GoTrue `AdminUserParams` and README): `id`, `aud`, `role`, `email`, `phone`, `password`, `password_hash`, `email_confirm` (bool), `phone_confirm` (bool), `user_metadata` (object), `app_metadata` (object), `ban_duration` (Go duration or `"none"`). Response: User. (The OpenAPI file documents only GET on this path; POST is documented in the README and in supabase-js `createUser`.)
- Example (README):

```js
{
  "role": "test-user",
  "email": "email@example.com",
  "phone": "12345678",
  "password": "secret", // only if type = signup
  "email_confirm": true,
  "phone_confirm": true,
  "user_metadata": {},
  "app_metadata": {},
  "ban_duration": "24h" or "none" // to unban a user
}
```

Response example: NOT DOCUMENTED.

### GET /admin/users (admin)

- Query: `page` (int, min 1, default 1), `per_page` (int, min 1, default 50).
- `200`: `{ aud (deprecated), users: User[] }`. The headers `x-total-count` and `link` carry pagination (supabase-js parses them). `401`, `403`.
- Example response: NOT DOCUMENTED (README shows only `GET /admin/users/4acde936-82dc-4552-b851-831fb8ce0927/` for a single user).

### POST /admin/generate_link (admin; used by the repo): **sends no email**

- Body: `type` (`magiclink` \| `signup` \| `recovery` \| `email_change_current` \| `email_change_new`; the README also lists `invite`, and the repo uses it), `email` (required), `new_email`, `password`, `data`, `redirect_to` (uri).
- `200`: User fields plus `action_link`, `email_otp`, `hashed_token`, `verification_type`, `redirect_to`. `404` no such user. `422` user exists, weak password, or secure email change disabled.
- Response example (README): `{"action_link": "http://localhost:9999/verify?token=TOKEN&type=TYPE&redirect_to=REDIRECT_URL", "email_otp": "EMAIL_OTP", "hashed_token": "TOKEN", "verification_type": "TYPE", "redirect_to": "REDIRECT_URL", ...}`

### Template variables (Go `text/template`)

| Variable | Meaning |
|---|---|
| `{{ .ConfirmationURL }}` | Full verify link, e.g. `https://project-ref.supabase.co/auth/v1/verify?token={{ .TokenHash }}&type=email&redirect_to=https://example.com/path` |
| `{{ .Token }}` | 6-digit OTP |
| `{{ .TokenHash }}` | Hash of the token, for building your own link |
| `{{ .SiteURL }}` | The `site_url` setting |
| `{{ .RedirectTo }}` | The redirect passed to `signUp`, `signInWithOtp`, `signInWithOAuth`, `resetPasswordForEmail` or `inviteUserByEmail` |
| `{{ .Data }}` | `auth.users.user_metadata` (for an invite, its `data` body) |
| `{{ .Email }}` | The user's original email |
| `{{ .NewEmail }}` | Change-email template only |
| `{{ .OldEmail }}`, `{{ .Phone }}`, `{{ .OldPhone }}`, `{{ .Provider }}`, `{{ .FactorType }}` | Security notification templates only |

Docs caveats: link prefetchers such as Microsoft Safe Links can consume `{{ .ConfirmationURL }}`, so the user hits "Token has expired or is invalid". The workaround is an OTP, or a link to your own page that carries `token_hash` and `type` and calls `verifyOtp`. Also turn off email-provider **link tracking**, because it rewrites the links (relevant for Resend `click_tracking`).

### Auth rate limits (sections relevant here)

| What | Scope | Default |
|---|---|---|
| Emails sent by Auth | Project | 2 per hour on the built-in provider. Configurable (`rate_limit_email_sent`) with custom SMTP; 30 per hour right after enabling it. |
| `/recover`, `/signup`, `/otp`, `/magiclink`, `/resend`, `/user` | IP | 30 per 5 minutes, bursts up to 30 |
| Password reset `/recover` | User | 60-second window |
| `/verify` | IP | 30 per 5 minutes |

Over the limit returns `429`. To rate-limit by the end user's IP, send `Sb-Forwarded-For` with a secret key and turn on `security_sb_forwarded_for_enabled`.

### Auth error codes relevant here

`email_exists`, `user_already_exists`, `user_not_found`, `signup_disabled`, `email_provider_disabled`, `email_address_invalid`, `email_address_not_authorized` (default SMTP only delivers to organization members, so custom SMTP is required), `over_email_send_rate_limit`, `over_request_rate_limit`, `not_admin`, `no_authorization`, `bad_jwt`, `bad_json`, `validation_failed`, `weak_password`.

---

## How the repo invites today (read-only summary)

Files: `supabase/functions/invite-user/index.ts` and `handler.ts`, with config from `config/team-invitations.json` merged with `deploymentBinding()`.

1. The handler accepts only `POST` from approved origins, with a `Bearer` token. `auth.getUser(token)` identifies the caller. If the user has verified MFA factors, the claims must show `aal2`. The caller needs `app_user_holds(..., 'technical', 'users.invite')`. It fails closed (503) unless `SUPABASE_URL` is `https://<config.supabaseProjectRef>.supabase.co`.
2. The body is `{ email, delivery: 'email' | 'copy_link', redirect_to? }`. The redirect is **always** `config.appOrigin + config.redirectPath`. A client `redirect_to` is only checked against `allowedOrigins`. The target must be an active `users` row.
3. **`delivery: 'email'`**, through Auth's custom SMTP, with the service-role client:
   - New login: `auth.admin.inviteUserByEmail(email, { redirectTo })`, which is `POST /auth/v1/invite?redirect_to=<redirect>` with body `{ email }` (no `data`). That sends the **invite** template.
   - If that returns `email_exists`: `auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo } })`, only to learn the user id (no email). Then `auth.resetPasswordForEmail(email, { redirectTo })`, which is `POST /auth/v1/recover?redirect_to=...`. That sends the **recovery** template.
   - Existing bound login: checks `getUserById` matches the email, then `resetPasswordForEmail`, which sends the **recovery** template.
4. **`delivery: 'copy_link'`**: `auth.admin.generateLink({ type: auth_uid ? 'recovery' : 'invite', email, options: { redirectTo } })` (on `email_exists`, retries as `recovery`). It returns `action_link` only if the link's origin is the project URL, its path is `/auth/v1/verify` and its `redirect_to` equals the redirect. No email is sent.
5. Finally it binds `users.auth_uid` to the Auth user id with an optimistic `UPDATE`.

Implications: invite and recovery emails depend on `site_url` or `uri_allow_list` admitting `appOrigin + redirectPath`; otherwise Auth falls back to `site_url` without an error. They also depend on `mailer_otp_exp` for how long the link lives, and on `rate_limit_email_sent` and `smtp_max_frequency` for throughput.
