# Connect relay

A stateless Vercel Edge Function for the social and ad account OAuth return address. It verifies the company-signed state and redirects back to that company. It has no database, sets no cookies, and never logs the authorization code or state.

## Required environment

- `APP_CONNECT_ENABLED`: must be exactly `true`; every other value refuses the request.
- `APP_CONNECT_STATE_SECRET`: the same random HMAC secret configured on the company deployments. Use at least 32 random bytes and rotate it through the fleet process.
- `CONNECT_ALLOWED_ORIGINS`: optional comma-separated additional HTTPS origins. Company origins such as `https://company.app.wassel.re` need no entry. HTTP, credentials, ports, paths, queries and fragments are refused even when listed.

Do not put platform client secrets on this relay. Token exchange happens only on the company deployment.

## Route

Register this callback with each provider, replacing `<platform>` with `meta`, `tiktok`, `tiktok_ads`, `snapchat`, `google_ads`, `linkedin`, or `x`:

```text
https://connect.wassel.re/callback/<platform>
```

TikTok Login Kit uses `tiktok`. The separate advertiser authorization uses `tiktok_ads` and forwards `auth_code` to the company callback. The company's advertiser sign-in switch must also be enabled before that flow can start.

`vercel.json` rewrites that path to the one function in `api/index.ts`. A valid return redirects to `<company origin>/api/connect/callback`. Invalid, expired, forged, cross-platform and unknown-origin states receive a static Arabic/English error page. Provider `error`, `error_reason` and `error_description` parameters are forwarded without logging them.

## Meta data deletion callback

Spec and design: `docs/marketing/providers/meta-data-deletion.md`.

- `POST /data-deletion/meta`: register `https://connect.wassel.re/data-deletion/meta` as the **Data Deletion Request URL** in the Meta app's Basic Settings. It verifies `signed_request` with the app secret, forwards a signed deletion to every company in `DATA_DELETION_COMPANY_ORIGINS` (`/api/platform-data/deletion`), and answers `{ url, confirmation_code }` only when every company recorded it (finished, or held for a check by hand); otherwise 502, and `scripts/fleet/meta-data-deletion-replay.mjs` replays it.
- `GET /data-deletion/status?code=<code>`: the person's status page. It asks the companies again and links `https://wassel.re/data-deletion`.

Environment, all required for these routes (they answer 503 without them):

- `META_DATA_DELETION_ENABLED`: exactly `true`.
- `META_APP_SECRET`: the Meta app's secret. Only used to check `signed_request`; never logged or returned.
- `APP_CONNECT_STATE_SECRET`: as above; the deletion signing key is derived from it.
- `DATA_DELETION_COMPANY_ORIGINS`: comma-separated company origins, each allowed by the same origin rule as the OAuth return.
- `CONNECT_RELAY_ORIGIN`: optional, default `https://connect.wassel.re`, used in the status link.

## Local checks

```bash
npm install
npm run typecheck
npm test
```

Tests use local fixtures only and make no provider requests. Deployment and secret rotation are fleet-operations steps; this package does not create or configure a Vercel project.
