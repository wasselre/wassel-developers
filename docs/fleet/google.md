# Fleet tools on Google Cloud (Dammam)

The fleet scripts in `scripts/fleet/` were written for Supabase's Management API, Vercel's API and Fly. A company on its own Supabase stack in Dammam (`docs/cloud-run.md`) has none of them. This lists what each script needs there: what Switch 1 (the test company and control) needs first, and what can follow. Counted from the code on 2 Dec 2026.

## Ready for Switch 1

| Scripts | How they reach a company on Google |
|---|---|
| `apply-chain.mjs`, `rollout.mjs` (releases) | `runSql` over a direct connection through Google's IAP tunnel, with `FLEET_DB_TARGET` and `FLEET_DB_REF` set (`scripts/fleet/lib/directDb.mjs`). The ledger's identity guard still refuses another company's database. |
| Every script that only runs SQL through `runSql`: `addons`, `ai-billing`, `ai-report`, `ai-statements`, `billing`, `billing-close`, `billing-report`, `check-roles`, `defaults-report`, `entitlements`, `geography`, `import-registry`, `whatsapp-ordering` | The same `runSql`, so the same two settings. |
| Reads by Claude sessions (the Supabase connector cannot reach our servers) | `scripts/db.mjs`: read-only by default, writes only inside a named release step, every statement logged. |
| Edge Function deploys (`lib/deploy.mjs` uses `supabase functions deploy`) | `scripts/fleet/stack-functions.mjs` bundles each function into one file for the stack's functions folder. Copying that folder to the server and restarting the functions container is a step of the stack's own setup (workstream W2), not yet a script. |
| The app's deploys (Vercel builds from Git) | `cloudbuild/app.yaml`, `cloudbuild/hq-relay.yaml` and the website's `cloud-run/cloudbuild.yaml`, by hand now. A trigger on push follows once Google's build app can read the repositories (board row W1-6). |

## Later (after the switches; releases are partly by hand until then)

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
