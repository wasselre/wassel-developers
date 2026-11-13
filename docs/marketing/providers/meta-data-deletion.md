# Meta data deletion callback (B12)

Build item B12 of the platform applications plan: Meta's **Data Deletion Request Callback** on the connect
relay, deleting the person's stored platform data in each company, a status page, and an in-app way for a
company admin to delete everything stored for one connection.

**Status: built to the published spec, not observed live.** Everything is off by default (§7).

## 1. Sources (read 13 November 2026)

| Source | What it gives |
| --- | --- |
| [Data Deletion Request Callback](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback) | Method, `signed_request`, parsing, payload example, response `{ url, confirmation_code }`, status page rule, 21-day list (FAQ) |
| [Fields in signed_request](https://developers.facebook.com/docs/reference/login/signed-request) | `algorithm` ("normally HMAC-SHA256"), `issued_at` (number), `user_id` (string) |
| [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business) | Token types (user token, business integration system user token); `GET /me` returns an `id` labelled `<APP_SCOPED_ID>` |
| [Basic settings](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings?locale=en_US) | Field for the deletion callback URL or instructions URL |

The page shows no "last updated" date. Meta's page has a PHP sample only.

## 2. What Meta sends and expects

- **Request:** HTTPS `POST` to the URL in App Dashboard → Settings → Basic → **Data Deletion Request URL**,
  with form field `signed_request`.
- **Format:** `<signature>.<payload>`, both base64url (`-`→`+`, `_`→`/`). Split on the first `.`.
- **Signature:** HMAC-SHA256 with the **app secret**, over the **encoded** payload string, raw bytes; compare with
  the decoded signature. Reject on mismatch.
- **Payload example from Meta's page:** `{ "algorithm": "HMAC-SHA256", "expires": 1291840400, "issued_at": 1291836800, "user_id": "218471" }`.
  `user_id` is the app-scoped user id.
- **Response:** `Content-Type: application/json`, `{ "url": "<status page>", "confirmation_code": "<alphanumeric>" }`.
  The code is unique per request. The status page must give a human-readable status, including a justification
  if deletion is refused.
- **Not documented:** retries, timeouts, or what Meta does with a failed callback.
- **Backstop:** Meta also emails a list of user ids every 21 days, downloadable from App → Advanced settings →
  "User Data Deletion Requests" for 60 days. Ids not in our records can be ignored.

What we check, in this order: exactly one `.`; both parts base64url (padding tolerated); the signature (constant time)
**before reading any field**; payload is a JSON object; `algorithm` is `HMAC-SHA256` (Meta's sample does not check it;
we do); `user_id` is a string of 1–32 digits; `issued_at` is a positive integer. `expires` is not used: it is the
expiry of a login token, not of the request. No freshness check is needed because a repeat is idempotent (§4).

## 3. How a company knows a Meta person's data

Today the registry (`app_social_connections`) did not record who at Meta granted a login: a Meta login's own row
uses the Wassel user id as `external_id`. So:

- After a Meta login stores its rows, `api/connect/callback.ts` reads `GET /{version}/me?fields=id` with the login token
  (`api/_lib/platformData/metaIdentity.ts`, egress permit `permitsMetaIdentity`: exactly that GET, only while Meta Connect
  and data deletion are on) and records the id against every row that login stored, in
  `app_social_connection_identities` (`app_social_identity_link`).
- This never fails a connection. If the id cannot be read, Meta's request will not find those rows; the admin erase (§6)
  and Meta's 21-day list are the fallback.
- **NOT CONFIRMED:** with a *business integration system user* token, whether `/me`'s app-scoped id is the same id Meta
  puts in the deletion `signed_request` for the person who removed the app. Check it on the first live test.

## 4. Routing: the stateless relay fans out (design)

The relay stores nothing (status/marketing.md judgment call 3) and the control project does not exist yet, so the
relay cannot look up which company holds a person. It asks every company:

1. Meta posts to `https://connect.wassel.re/data-deletion/meta`.
2. The relay verifies `signed_request` with `META_APP_SECRET`, then computes
   `confirmation_code = first 20 hex of HMAC-SHA256(K, "meta:<user_id>:<issued_at>")`, where
   `K = HMAC-SHA256(APP_CONNECT_STATE_SECRET, "wassel/platform-data-deletion/v1")`. The same request always gets the
   same code, so a retry finds the first result. No company or id is in the code.
3. It posts, concurrently (10 s timeout each), to `<origin>/api/platform-data/deletion` of every origin in
   `DATA_DELETION_COMPANY_ORIGINS`:
   `{"action":"delete","platform":"meta","provider_user_id":"<user_id>","confirmation_code":"<code>","requested_at":"<issued_at ISO>"}`
   with header `X-Wassel-Deletion-Signature: t=<unix>,v1=<hex HMAC-SHA256(K, "<t>.<body>")>`. Companies accept ±300 s.
   `K` is derived, so these signatures can never pass as Connect state tokens signed with the same secret.
4. Every company deletes what it holds (possibly nothing) and records the code; it answers `{ "known": true, "status": "completed" }`.
5. Only when **every** company answered `completed` does the relay answer Meta 200
   `{ "url": "https://connect.wassel.re/data-deletion/status?code=<code>", "confirmation_code": "<code>" }`.
   Otherwise it answers 502 `{ "error": "deletion_incomplete" }`: Meta never gets a confirmation for data still held.

Why this design: it needs no new store and no new secret, it reuses the relay's company-origin rule
(`https://company.app.wassel.re` or `CONNECT_ALLOWED_ORIGINS`), and each company still decides only about its own
database. The cost: every company learns the app-scoped id of a deletion request, even when it held nothing for
that person. They are all Wassel's own deployments and the id is deleted again with nothing kept (the log has the code only).

`DATA_DELETION_COMPANY_ORIGINS` is the list of every company deployment (fleet operations keeps it in step with the
fleet registry; up to 200). When `wd-control` exists, a small lookup there can replace the fan-out.

## 5. In each company

- `POST /api/platform-data/deletion` (`api/platform-data/deletion.ts`, `api/_lib/platformData/deletion.ts`): machine-only,
  timestamped HMAC as above. In the always-on core module, so a deletion works even if the plan drops marketing.
  Answers `{ known, status }` only, never accounts or counts.
- `app_platform_data_delete_person(platform, provider_user_id, code, requested_at)`: idempotent on the code (advisory
  lock + log row). Deletes every connection linked to that person, plus the accounts under them
  (an Instagram account under its Page), dropping each Vault token (`app_private.social_connections_erase`).
  The identity rows go with them (`ON DELETE CASCADE`). Writes one `app_platform_data_deletions` row:
  code, platform, source `platform_request`, status, `connections_deleted`, times. **No user id.**
- `{"action":"status","confirmation_code":...}` → `app_platform_data_deletion_status(code)`.
- What is deleted: tokens in Vault, registry rows, the discovered Pages and Instagram accounts (the discovery cache is
  those rows), identity links. What stays: ad spend, holds, insights and billing rows (business and financial records,
  no personal data), and the one-use Connect nonces (random values, no personal data, they expire).

## 6. Admin: delete all stored data for one connection

- `POST /api/connect/erase` with `{ id }` (`api/connect/erase.ts`), permission **`marketing.connections_erase`**
  ("Delete all stored data for a connected account"), seeded to the roles that hold `marketing.connections_manage`.
- `app_social_connection_erase(id, by)`: drops the token, deletes the row and the accounts under it, records a log row
  with source `company_admin` and `requested_by`; returns the confirmation code.
- Disconnect is unchanged (drops the token, keeps a `revoked` row for history). Erase removes the row too.
- Screen: `src/components/platformData/EraseConnectionData.tsx` (button + confirmation, hidden without the permission
  or while `/api/connect/erase` is off). **Not yet placed on `/m/connections`**: another session is changing that page.
  Place it next to «فصل الحساب» in `ConnectionCard`'s account list (live and revoked rows) with
  `onErased={code => { setNotice(...code...); void load(); }}` once that work lands.

## 7. Switches and environment

| Where | Switch | Default |
| --- | --- | --- |
| Company | `src/lib/isolation/platformDataDeletion.ts` `enabled` (serves `/api/platform-data/deletion`, `/api/connect/erase`) | `false` |
| Company | env `APP_PLATFORM_DATA_DELETION_ENABLED=true`, and `APP_CONNECT_STATE_SECRET` | not set |
| Company | `/me` read also needs `APP_CONNECT_ENABLED=true` and Meta enabled in `config/social-connect.json` | off |
| Relay | env `META_DATA_DELETION_ENABLED=true`, `META_APP_SECRET`, `APP_CONNECT_STATE_SECRET`, `DATA_DELETION_COMPANY_ORIGINS`; optional `CONNECT_RELAY_ORIGIN` (default `https://connect.wassel.re`) | not set |

`META_APP_SECRET` is the secret of the Meta app that holds the callback (the planned "Wassel Marketing" app). It lives
only on the relay and is never logged or returned.

## 8. Status page

`GET https://connect.wassel.re/data-deletion/status?code=<20 hex>`: the relay asks every company for the code and shows,
in Arabic and English, one of: deletion complete (all companies completed); in progress (a company did not answer or
does not know the code yet); not completed (a company reported failure: contact us with the code); request not found.
It never names a company. It links the public page https://wassel.re/data-deletion. A malformed code asks no company.
Each view asks every company once; if the page is abused, add a short cache or a rate limit on the relay.

## 9. To register in Meta's App Dashboard (owner)

- **Data Deletion Request URL:** `https://connect.wassel.re/data-deletion/meta`
- Privacy policy and the public page `https://wassel.re/data-deletion` as before.

## 10. Proving it live (owner, not done)

1. Deploy the relay with the environment in §7 and the company with its switches on (test company only).
2. Connect a Wassel test Facebook account through Meta Connect on the test company; confirm a row in
   `app_social_connection_identities`.
3. Remove the app from that Facebook account's settings (Settings → Apps and websites) so Meta calls the callback;
   open the returned status link. Confirm the rows and Vault secrets are gone.
4. Record whether the `/me` id matched the `user_id` Meta sent (§3, NOT CONFIRMED).

## 11. Tests

- `infra/connect-relay/api/deletion.test.ts`: Meta's documented payload signed as documented; valid, bad signature,
  tampered payload, wrong algorithm, malformed requests; fan-out and its signature; incomplete deletion → 502; switches;
  status page states; shared signature vector.
- `api/_lib/platformData/deletion.test.ts`: the same vector, request parsing, signature, stale and unsigned requests, status.
- `api/_lib/platformData/metaIdentity.test.ts`, `erase.test.ts`, `src/components/platformData/EraseConnectionData.test.tsx`.
- `api/_lib/platformData/platformDataDeletion.database.test.ts` (PGlite): the migration, deletion with Vault and children,
  idempotency, status, admin erase, and no access for signed-in people.
