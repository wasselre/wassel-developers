# Fleet tools on Google Cloud (Dammam)

The fleet scripts in `scripts/fleet/` were written for Supabase's Management API, Vercel's API and Fly. A company on its own Supabase stack in Dammam (`docs/cloud-run.md`) has none of them. This lists what each script needs there: what Switch 1 (the test company and control) needs first, and what can follow. Counted from the code on 2 Dec 2026.

## Ready for Switch 1

| Scripts | How they reach a company on Google |
|---|---|
| `apply-chain.mjs` (one company's release) | `runSql` over that company's own direct connection through Google's IAP tunnel (`scripts/fleet/lib/directDb.mjs`). The target is in `FLEET_DB_TARGETS`, and the database must prove it is the company (`fleet.identity`) before anything runs. Proven on the sandbox copy of the test company, 2 Dec. |
| `rollout.mjs` and the releases' control records | **Ready only when `FLEET_DB_TARGETS` lists both moved databases: the test company and control.** Every company is checked first, and control holds the release records and the registry. Companies not listed stay on the Management API. |
| Every script that only runs SQL through `runSql`: `addons`, `ai-billing`, `ai-report`, `ai-statements`, `billing`, `billing-close`, `billing-report`, `check-roles`, `defaults-report`, `entitlements`, `geography`, `import-registry`, `whatsapp-ordering` | The same `runSql`, so the same settings and the same identity check on every direct connection. |
| Reads by Claude sessions (the Supabase connector cannot reach our servers) | `scripts/db.mjs` with `DB_TOOL_TARGET`: read-only by default, each statement sent alone. Writes need a release step, the company's ref (proven by the database) and the project typed again. Every run is logged. |
| Edge Function deploys (`lib/deploy.mjs` uses `supabase functions deploy`) | `scripts/fleet/stack-functions.mjs` bundles each function into one file for the stack's functions folder. Copying that folder to the server and restarting the functions container is a step of the stack's own setup (workstream W2), not yet a script. |
| The app's deploys (Vercel builds from Git) | `cloudbuild/app.yaml`, `cloudbuild/hq.yaml` and the website's `cloud-run/cloudbuild.yaml`, by hand now. A trigger on push follows once Google's build app can read the repositories (board row W1-6). |

### On the switch night

Switch 1 moves two databases: the test company's and control's (`FLEET_CONTROL_REF`). For **each of the two**:

1. Add its target to `FLEET_DB_TARGETS` and its ref to `FLEET_DB_MOVED`, wherever releases run. For example: `FLEET_DB_TARGETS='{"<test ref>": "<test target>", "<control ref>": "<control target>"}'` and `FLEET_DB_MOVED='<test ref>,<control ref>'`.
2. Mark its old hosted project retired: `CREATE TABLE fleet.moved_to (target text, moved_at timestamptz default now())`. After that, every release that reaches the old copy is refused, even from a shell that lacks the two settings: through the Management API, a direct connection or the Supabase connector (`apply-chain.mjs --emit-*`). The check stops, and every write and the first bind raise `fleet-retired` in the database itself, so a plan printed before the mark is refused too. Mark it only after the last copy of the database is taken: a copy that carries the mark refuses releases as well (drop the table on the new copy if that happens).

Until both are listed, `rollout.mjs` and the release records stop at the first one missing.

## Later (after the switches; releases are partly by hand until then)

The hosted wd-test, wd-control and wd-mena projects are retired (deleted, or left alone and never used). Until a tool below is rebuilt for Google, it refuses
those refs (`DELETED_HOSTED` in `lib/supabase.mjs`) instead of calling the Management API or a hosted address.

| Script | Today | On Google |
|---|---|---|
| `new-company.mjs`, `lib/onboardingSteps.mjs` | Creates a Supabase project, sets Auth (`/config/auth`), reads keys (`/api-keys`), sets function secrets (`/secrets`), deploys functions, creates a Vercel project | The `wassel-infra` stack module (Terraform) plus a new onboarding script: keys minted with the company's `ref`, kept in Secret Manager; Auth settings as the stack's GoTrue settings |
| `auth-settings.mjs`, `owner-link.mjs` | Management API `/config/auth` | The stack's GoTrue settings (its compose environment), then a restart |
| `setup-progress.mjs`, `lib/outsideBackup.mjs` | Management API `/api-keys` | Secret Manager |
| `provider-keys.mjs` | Vercel environment variables and Fly secrets | Secret Manager, read by Cloud Run at start |
| `lib/hosting.mjs`, `rollback.mjs`, `lib/deploy.mjs` (Vercel parts) | Vercel projects, domains, environment, rollback | Cloud Run services and revisions (a rollback is the previous revision), the load balancer and Certificate Manager |
| `ai-worker.mjs`, `lib/workers.mjs` | Fly machines | Cloud Run (plan §7.1 #7) |
| `backup-nightly.mjs`, `backup-restore.mjs`, `backups-restore.mjs` | Supabase backups and an outside copy | The stack's backups (workstream W4: change-log backup, nightly dumps, disk snapshots) |
| `costs.mjs`, `inventory.mjs`, `lib/billing.mjs` | Supabase add-ons and billing, Vercel and Fly usage | The BigQuery billing export (`billing` dataset) and Cloud Asset Inventory |
