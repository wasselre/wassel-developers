# Connect relay

A stateless Vercel Edge Function for the social and ad account OAuth return address. It verifies the company-signed state and redirects back to that company. It has no database, sets no cookies, and never logs the authorization code or state.

## Required environment

- `APP_CONNECT_ENABLED`: must be exactly `true`; every other value refuses the request.
- `APP_CONNECT_STATE_SECRET`: the same random HMAC secret configured on the company deployments. Use at least 32 random bytes and rotate it through the fleet process.
- `CONNECT_ALLOWED_ORIGINS`: optional comma-separated additional HTTPS origins. Company origins such as `https://company.app.wassel.re` need no entry. HTTP, credentials, ports, paths, queries and fragments are refused even when listed.

Do not put platform client secrets on this relay. Token exchange happens only on the company deployment.

## Route

Register this single callback with each provider, replacing `<platform>` with `meta`, `tiktok`, `snapchat`, `google_ads`, `linkedin`, or `x`:

```text
https://connect.wassel.re/callback/<platform>
```

`vercel.json` rewrites that path to the one function in `api/index.ts`. A valid return redirects to `<company origin>/api/connect/callback`. Invalid, expired, forged, cross-platform and unknown-origin states receive a static Arabic/English error page. Provider `error`, `error_reason` and `error_description` parameters are forwarded without logging them.

## Local checks

```bash
npm install
npm run typecheck
npm test
```

Tests use local fixtures only and make no provider requests. Deployment and secret rotation are fleet-operations steps; this package does not create or configure a Vercel project.
