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
- **The keys name the company.** A hosted address carries the ref; a stack's address does not. So on a stack, the keys must carry a `ref` claim equal to `APP_PROJECT_REF`, and every guard checks it: the build (`VITE_SUPABASE_ANON_KEY`, required for a production build), the server (`deploymentBound()` and the service client), the browser, the scripts' service client, and each Edge Function's service client. A deployment whose four addresses and keys all name another company's stack is refused.

The browser and the server use the same public address, so the links the server signs (files, sign-in) are links users can open.

## The app server (`server/`)

`server/app.ts` does for one deployment what Vercel does:

1. `middleware.ts` runs first, for the paths its `config.matcher` names. Its `next()` and `rewrite()` from `@vercel/functions` are headers on the Response (`x-middleware-next`, `x-middleware-rewrite`), read by the server. A rewrite to another origin is refused.
2. `/api/...` goes to its route file. A file with `runtime: 'edge'` gets a Web `Request`; any other gets Node's request and response, as on Vercel's Node runtime (the routes read the body themselves when `req.body` is unset). Each route is loaded on first use.
3. Everything else is a file of `dist/`, or `index.html` for the single-page app (the `vercel.json` rewrite). Vite's hashed `assets/` are cached for a year; `sw.js` is never cached; text files are sent compressed (`server/precompress.mjs` writes `.br` and `.gz` when the image is built).

`waitUntil()` from `@vercel/functions` works: the server provides the request context it reads and, on `SIGTERM`, waits up to 9 seconds for that work. **Cloud Run must keep the CPU between requests** (instance-based billing, "CPU always allocated"), or the work handed to `waitUntil()` after an answer is starved.

**The limit that differs from Vercel:** Vercel keeps a function alive until its `maxDuration` (120 s for the assistant try, 800 s for the writer tick). Cloud Run gives an instance only 10 seconds after `SIGTERM`, which it sends when a new revision rolls out or an idle instance is removed. Work still running then is cut off. So a company with these features on keeps at least one instance warm (`_MIN_INSTANCES=1`), and deploys at quiet times. Moving that work to the worker or Cloud Tasks would remove the limit; it is not done yet.

As on Vercel:
- **Request bodies above 4.5 MB are refused** with 413 before any route runs. A declared length over the limit is never handed to a route. A chunked body is counted as it arrives, and past the limit the route's read fails rather than seeing a cut-off body as whole.
- **`Strict-Transport-Security: max-age=63072000`** is on every answer that came over https through the load balancer.
- **The address never names its own host:** `//evil.example/x` is read as the path `/evil.example/x`.
- **When the client leaves,** a Web route's request is aborted, and its response stream is cancelled.

Callers cannot set platform headers. The server removes any `x-vercel-*`, `x-middleware-*` and `x-client-region` header a caller sends, then sets:
- `x-real-ip` and `x-forwarded-for` to the caller's address. Google's load balancer appends `<client>, <load balancer>` to `X-Forwarded-For`, so the client is the second entry from the end; anything before it came from the caller.
- `x-forwarded-host` to the `Host` the load balancer received.
- `x-vercel-ip-country` from a custom request header `X-Client-Region: {client_region}`, for the company website's visit counts, where the load balancer can add one. **The regional external load balancer that Version A uses can't**: Google refuses custom request headers on a regional `EXTERNAL_MANAGED` backend service (found on the sandbox). There, visits are counted with no country until the app gets another source, such as a lookup of the caller's address.

Build and run it locally against a built `dist/` (fake settings from `.env.example`):

```bash
npx vite build && node server/build.mjs
node server/dist/index.js --check-routes   # every route loads, or the build fails
PORT=5197 node server/dist/index.js
```

## Timers

Vercel runs one timer from `vercel.json`. On Google, Cloud Scheduler runs it: one job per company, in me-central2, written in `wassel-infra` (Terraform).

| Timer | Schedule | Call |
|---|---|---|
| `/api/cron/instagram` every 5 minutes | `*/5 * * * *` | `GET https://<company app address>/api/cron/instagram` with `Authorization: Bearer <CRON_SECRET>`, as Vercel sends it. The route refuses any other caller. |

`server/vercelParity.test.ts` fails when `vercel.json` gains a timer this table does not list, when runtime code reads a Vercel value with no neutral fallback, or when it uses a Vercel package the server does not provide. Nothing uses Vercel's storage (Blob, KV, Edge Config).

## The image (`Dockerfile`): one per company

The browser's settings are fixed when the app is built, so each company gets its own image, built with its own `VITE_` values passed as build arguments: `APP_PROJECT_REF`, `VITE_APP_PROJECT_REF`, `APP_ORIGIN`, `APP_DATA_ORIGIN`, `VITE_APP_DATA_ORIGIN`, `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public), and the optional public `VITE_` keys. The build runs `scripts/check-isolation.mjs` first, so an image for mismatched settings is never built. No server key enters the image: Cloud Run reads `SUPABASE_SERVICE_ROLE_KEY` and the provider keys from Secret Manager when the app starts.

The runtime image holds only `dist/` and the bundled server (`server/dist/`), and runs as the `node` user. The build reads the public key from Secret Manager itself (`_ANON_KEY_SECRET` in `cloudbuild/app.yaml`), so nobody types it. The optional public browser keys can come the same way (`_GOOGLE_MAPS_API_KEY_SECRET`, `_VAPID_PUBLIC_KEY_SECRET`, `_WA_CLOUD_APP_ID_SECRET`, `_WA_CLOUD_CONFIG_ID_SECRET`, each a Secret Manager version). A named secret that can't be read, or is empty, fails the build rather than leaving that key empty. The build's service account needs secretAccessor on each one named. It also carries the public key as `SUPABASE_ANON_KEY`, because the server's signed-in routes read it, as Vercel gives them its `VITE_` values. The image build's smoke check sends a made-up token to two signed-in routes and fails unless they refuse it with 401, never 500.

**Deploys keep the service's own settings.** `cloudbuild/app.yaml` merges its few fixed settings (`--update-env-vars`) and secrets (`--update-secrets`) into the service. A switch or address set on the service by hand (such as `WAHA_URL` or `MAQSAM_ENABLED`) survives every later deploy.

**How the services run** (`cloudbuild/app.yaml`, `cloudbuild/hq.yaml`):
- **CPU always on** (`--no-cpu-throttling`). Work after the answer (`waitUntil`) otherwise gets almost no CPU: about 0.5%, measured on the sandbox.
- **Only through the load balancer** (`--ingress=internal-and-cloud-load-balancing`). The Dammam folder's org policy allows no other ingress.
- **No invoker check** (`--no-invoker-iam-check`). The organisation forbids granting `allUsers`, so the public load balancer reaches the service this way.
- **A 900-second limit for the app**, above the 800 seconds its longest routes may take.

## Wassel HQ (`cloudbuild/hq.yaml`, `cloudbuild/hq.Dockerfile`)

HQ is a fixed set of built files, built for Control's Dammam stack only. The build reads `scripts/jobs/control-binding.json`, which must say `moved: true`. It takes the data address from it, and reads the public key from the Secret Manager secret it names (`anonKeySecret`). Inside the image, `scripts/jobs/build-hq.mjs` builds HQ: the same script as for Vercel, given the commit and the key (`HQ_BUILD_COMMIT`, `HQ_BUILD_ANON_KEY`, `HQ_BUILD_OUT`). It refuses a key whose `ref` isn't Control's or whose role isn't `anon`, and a bundle that lacks the data address or names the hosted one. `version.json` carries `commit`, `controlProjectRef` and `dataOrigin`. `server/hq.ts` serves the files with the same headers as on Vercel (`X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: strict-origin`, `noindex`; `strict-origin` because the map services check the Referer against their keys' allowed sites, and it sends only `https://hq.wassel.re`, never a page path), and `/health` answers the load balancer. The image's own check asks for the page, the headers and `version.json` before it is pushed.

It runs as the Cloud Run service `hq` in Control's project, under its own runtime account (`_HQ_SERVICE_ACCOUNT`, which needs no roles), behind Control's front door, which routes the host `hq.wassel.re` to it. The build's service account needs secretAccessor on the key's secret, and may act only as HQ's runtime account. Building HQ another way (with a typed address or key) is not possible on purpose.

## Automatic deploys (Cloud Build triggers)

Pushes deploy themselves, as Vercel's Git deploys did. Cloud Build triggers in `wassel-ksa-shared` (me-central2; `wassel-infra` `ksa-base/triggers.tf`) run as `deployer@` with the repository's own build file. The build checks its image (routes and smoke for the app; `/health`, the page and headers for the others), pushes it, and only then deploys a new Cloud Run revision. A failed check stops the build before the deploy step, so the running revision stays.
- **`test-app-main`:** every push to `main` → `cloudbuild/app.yaml` → `test-app` (test.app.wassel.re).
- **`connect-relay-main`:** every push to `main` → `cloudbuild/relay.yaml` → `connect-relay` (connect.wassel.re), keeping 1 warm instance (`_MIN_INSTANCES`).
- **`hq-main`:** a push to `main` that changes `control/app/**` or HQ's build files → `cloudbuild/hq.yaml` → `hq` (hq.wassel.re). HQ also bundles shared files from `src/`, `config/` and `api/_lib`. After a change only there, start the trigger by hand ("Run").
- **`website-live`:** the website repository's live branch → its `cloud-run/cloudbuild.yaml` → `website` (wassel.re). It waits for a person's approval before it builds.

Each image is tagged with the short commit, which `/api/version` and `/health` report. Settings and secrets set on a service stay (see "Deploys keep the service's own settings").

## What the company's stack needs

- **Gateway address.** GoTrue's `API_EXTERNAL_URL` and Storage's public URL are the stack's public address (`APP_DATA_ORIGIN`), so sign-in links and file links point there.
- **Edge Functions.** The functions container gets `SUPABASE_URL` set to the public address (a self-run stack gives it `http://kong:8000` by default) and the secret `APP_DATA_ORIGIN`. Each function compares the two (`supabase/functions/_shared/projectOrigin.ts`) and refuses to act otherwise. "Verify JWT" is one setting for every function on a self-run stack: it is off, and each function checks the token itself (`supabase/functions/_shared/selfRunStack.test.ts` keeps it so). A self-run stack runs its functions folder as it is, and our functions import files outside their own folder, so they are bundled first: `node scripts/fleet/stack-functions.mjs --out <new dir>` (`--control` for control's). That writes one `<name>/index.ts` each, with only `npm:` imports left for the runtime to fetch, plus `main/index.ts`, the stack's router. The router serves exactly those functions and answers 404 for any other name. The output folder must be new, so no older function can stay behind. The whole folder is swapped in for the stack's functions folder (the old one kept aside to undo), and the functions container restarts. The stack's own event worker (`main/events/`, `main/logging.ts`) stays: the start command runs it, and without it the container doesn't start. `--stack-main <the stack's current functions/main>` copies it into the new folder; otherwise it is copied by hand before the swap.
- **Keys.** Mint the stack's anon and service keys with a `ref` claim equal to the company's `APP_PROJECT_REF`, as hosted keys carry one. Every guard refuses a key whose `ref` is not the company's (the address rule above), and so does the AI worker.
- **Control's functions** load on Control's stack like a company's (`stack-functions.mjs --control`, then the stack's install step); while `scripts/jobs/control-binding.json` says moved, never the Supabase CLI's functions deploy to the hosted project, and `audit-isolation` fails any file in control/ or docs/ that still says to. The bundle keeps Control's functions inside `control/`. Control has its own copy of the address rule (`control/supabase/functions/_shared/projectOrigin.ts`); `audit-isolation` keeps it identical to the company functions' copy and fails any Control function that imports past `control/`.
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
