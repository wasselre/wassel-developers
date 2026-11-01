# Development environments

A company's real project is prohibited in local development and Vercel preview
builds: only a clearly fake ref passes there (`.env.example`). Vercel's environment
scope takes precedence over `APP_ENVIRONMENT`; a preview cannot opt into production
through that setting.

On October 14, 2026, inherited production bindings and provider credentials were
removed from preview/development. Production encrypted values were compared
before/after and remained identical. Previously built previews are immutable:
their old bundles are historical artifacts, not approved development targets.
Use a new deployment after these controls land.

## Free default

Run `npm ci`, copy `.env.example` to `.env.local`, then run
`node scripts/engineering-preflight.mjs` and `npm run dev`. No company's file is needed. Existing synthetic UI previews and Vitest mocks
are the default. Postgres authorization fixtures use PGlite and synthetic rows;
they never copy customer records or contact external providers.

For full-stack development install Docker Desktop, then use Supabase CLI locally
only after the reviewed baseline/replay manifest passes. Historical migrations
and production-derived configuration are not safe seeds by assumption. Keep
all outbound workers, cron and providers disabled and use synthetic identities.
Until that baseline is proven, existing contract fixtures support development;
this does not certify full fresh-database parity.

Never run `vercel env pull --environment=production` as onboarding. Obtain only
app-scoped development credentials. `APP_ENVIRONMENT=production` is an explicit
production build setting for authorized release tooling, not a development fix.
