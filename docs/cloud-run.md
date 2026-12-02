# Running a company on Google Cloud (Dammam)

Wassel is moving every company from Supabase and Vercel in Mumbai to Google Cloud in Dammam (`me-central2`): Supabase's own open-source stack on one server per company, and this app on Cloud Run behind a regional load balancer. The plan is in the onboarding folder (`gcp-migration/ACTION-PLAN.md`, Version A).

**Everything here sits behind settings.** With them unset, which is every Vercel deployment today, the code behaves exactly as before. A company switches on the night it moves.

## The settings

| Setting | Where | What it does |
|---|---|---|
| `APP_DATA_ORIGIN`, `VITE_APP_DATA_ORIGIN` | server, browser build, worker, Edge Function secrets | The company's own stack, for example `https://test-data.app.wassel.re`. Replaces `https://<ref>.supabase.co` everywhere. Server and browser must be equal. |
| `APP_ENVIRONMENT` | server, build | `production` on a real company. Vercel's `VERCEL_ENV` wins where it exists. |
| `APP_COMMIT_SHA`, `APP_DEPLOYED_AT` | image | What `/api/version` reports, in place of `VERCEL_GIT_COMMIT_SHA` and `VERCEL_DEPLOYMENT_CREATED_AT`. |
| `APP_INSTANCE` | server | The `x-wassel-instance` tag on database calls, in place of `VERCEL_REGION`. |
| `APP_BEHIND_LOAD_BALANCER` | image (`true`) | The caller's address is taken from Google's load balancer (below). |
| `PORT` | Cloud Run | The port the server listens on. |

`APP_PROJECT_REF` stays the company's identity: its old Supabase ref. It still names the device caches, the release ledger and the credentials (below).

## The address rule

`assertProjectUrl` (`src/lib/isolation/policy.ts`) and its copies in the worker, the Edge Functions and the scripts accept one database address per deployment:

- **`APP_DATA_ORIGIN` unset:** `https://<APP_PROJECT_REF>.supabase.co`, as before.
- **`APP_DATA_ORIGIN` set:** that exact address, plain https. Every hosted project, the company's own included, is refused, so a forgotten Mumbai address cannot write to the old database after the switch. `VITE_SUPABASE_READ_URL` (the hosted read replica) must stay unset and is ignored.
- **Malformed:** everything is refused. There is no fallback to the hosted address.
- **Outside production** only test addresses are allowed (`.example`, `.test`, `.invalid`, `localhost`), as only fake refs are.

The browser and the server use the same public address, so the links the server signs (files, sign-in) are links users can open.

## The app server (`server/`)

`server/app.ts` does for one deployment what Vercel does:

1. `middleware.ts` runs first, for the paths its `config.matcher` names. Its `next()` and `rewrite()` from `@vercel/functions` are headers on the Response (`x-middleware-next`, `x-middleware-rewrite`), read by the server. A rewrite to another origin is refused.
2. `/api/...` goes to its route file. A file with `runtime: 'edge'` gets a Web `Request`; any other gets Node's request and response, as on Vercel's Node runtime (the routes read the body themselves when `req.body` is unset). Each route is loaded on first use.
3. Everything else is a file of `dist/`, or `index.html` for the single-page app (the `vercel.json` rewrite). Vite's hashed `assets/` are cached for a year; `sw.js` is never cached; text files are sent compressed (`server/precompress.mjs` writes `.br` and `.gz` when the image is built).

`waitUntil()` from `@vercel/functions` works: the server provides the request context it reads and, on `SIGTERM`, waits up to 8 seconds for that work. **Cloud Run must keep the CPU between requests** (instance-based billing, "CPU always allocated"), or the work handed to `waitUntil()` after an answer is starved.

Callers cannot set platform headers. The server removes any `x-vercel-*`, `x-middleware-*` and `x-client-region` header a caller sends, then sets:
- `x-real-ip` and `x-forwarded-for` to the caller's address. Google's load balancer appends `<client>, <load balancer>` to `X-Forwarded-For`, so the client is the second entry from the end; anything before it came from the caller.
- `x-forwarded-host` to the `Host` the load balancer received.
- `x-vercel-ip-country` from the load balancer's custom request header `X-Client-Region: {client_region}` (set on the backend service), for the company website's visit counts.

Build and run it locally against a built `dist/` (fake settings from `.env.example`):

```bash
npx vite build && node server/build.mjs
node server/dist/index.js --check-routes   # every route loads, or the build fails
PORT=5197 node server/dist/index.js
```

## The image (`Dockerfile`): one per company

The browser's settings are fixed when the app is built, so each company gets its own image, built with its own `VITE_` values passed as build arguments: `APP_PROJECT_REF`, `VITE_APP_PROJECT_REF`, `APP_ORIGIN`, `APP_DATA_ORIGIN`, `VITE_APP_DATA_ORIGIN`, `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public), and the optional public `VITE_` keys. The build runs `scripts/check-isolation.mjs` first, so an image for mismatched settings is never built. No server key enters the image: Cloud Run reads `SUPABASE_SERVICE_ROLE_KEY` and the provider keys from Secret Manager when the app starts.

The runtime image holds only `dist/` and the bundled server (`server/dist/`), and runs as the `node` user.

## What the company's stack needs

- **Gateway address.** GoTrue's `API_EXTERNAL_URL` and Storage's public URL are the stack's public address (`APP_DATA_ORIGIN`), so sign-in links and file links point there.
- **Edge Functions.** The functions container gets `SUPABASE_URL` set to the public address (a self-run stack gives it `http://kong:8000` by default) and the secret `APP_DATA_ORIGIN`. Each function compares the two (`supabase/functions/_shared/projectOrigin.ts`) and refuses to act otherwise. "Verify JWT" is one setting for every function on a self-run stack: it is off, and each function checks the token itself.
- **Keys.** Mint the stack's anon and service keys with a `ref` claim equal to the company's `APP_PROJECT_REF`, as hosted keys carry one. The AI worker refuses a service key whose `ref` is not its own.
- **Rate limits.** The app's server calls the stack through the load balancer, from Cloud Run's address. A sign-in rate limit on the load balancer must not count those calls as one noisy client.

## The database: reads, releases and the tool for sessions

The Supabase connector and the Management API cannot reach a company's own stack. Its Postgres is reached directly, through Google's IAP tunnel (the server has no public address), as the person signed in to `gcloud`. A target is a company value, so it comes from the shell:

```
<project>/<zone>/<server>/<password secret>[/<user>[/<database>[/<port>]]]
```

The zone must be in `me-central2`. The password is read from Secret Manager into memory only (`scripts/fleet/lib/directDb.mjs`). `<secret>#KEY` reads one line of a secret that holds a settings file, such as the stack's own (`POSTGRES_PASSWORD`). On a compose stack the database is reached through its connection pooler: the user is `postgres.<POOLER_TENANT_ID>`, port 5432.

The tunnel is SSH through IAP (port 22, the only port the stack's firewall opens to IAP) with the database port forwarded from the server itself, so no database port is ever opened. `FLEET_DB_TUNNEL=port` uses IAP's TCP tunnel straight to the database port instead, which needs that port open to IAP.

**Every direct connection proves which company it reached** before it is used for a release or a write: the database's `fleet.identity` must hold exactly that company's ref, or the connection is refused. A database not bound yet passes only for a company's first release (`FLEET_DB_ALLOW_UNBOUND=<ref>`), which binds it.

- **Sessions: `node scripts/db.mjs "<sql>"`, with `DB_TOOL_TARGET`** (never the releases' variables, so a target left in the shell by a release is not picked up).
  - Reading is the default. Only `SELECT`, `WITH`, `TABLE`, `VALUES`, `SHOW` and `EXPLAIN` are accepted. They run in one read-only transaction that is rolled back, each statement sent alone over the extended protocol, so Postgres itself refuses a second statement and a `COMMIT` can never be slipped in. The reader treats comments, quotes, nested comments and `$` inside names as Postgres does.
  - A write needs four things: `--write`, `--step <release>:<step>`, `--ref <APP_PROJECT_REF>`, and `--confirm-target <project>` (the target's project typed again). It runs only after the database proves it is that company, prints the target and the identity first, and runs as one transaction named in the database (`application_name`).
  - Every run is logged before it runs and again with its outcome, with the identity, in `.fleet/db-log/<date>.jsonl` (or `DB_TOOL_LOG`). The log never holds the password.
  - For a third wall, read as a role whose transactions are read-only by default.
- **Releases: `apply-chain.mjs`, `rollout.mjs` and the other fleet scripts as before**, with each moved company's target in `FLEET_DB_TARGETS` (JSON, `{"<ref>": "<target>"}`; `FLEET_DB_TARGET` with `FLEET_DB_REF` is the shorthand for one).
  - `runSql` (`scripts/fleet/lib/supabase.mjs`) keeps one direct connection per company, checked as above and opened again if it drops. Every other company stays on the Management API.
  - A company that has moved must never fall back to its old hosted copy. So list it in `FLEET_DB_MOVED` wherever releases run, and on the switch night mark the old project retired (`CREATE TABLE fleet.moved_to (target text, moved_at timestamptz default now())`). The Management API path refuses a retired project, whatever the shell says.

For example, the sandbox (2 Dec 2026):

```
DB_TOOL_TARGET='wassel-dammam-test-1130/me-central2-a/sandbox-supabase/sandbox-stack-env#POSTGRES_PASSWORD/postgres.sandbox/postgres/5432'
FLEET_DB_TARGETS='{"rcuynkyurmclemfbccvj": "<the same target>"}'
```
