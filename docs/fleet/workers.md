# One sleeping AI worker per company

Each company has at most one combined AI worker on Fly, named `wd-<slug>-ai`. File AI, transcription, designer, brochure and writer-backup work are lanes in that worker, not separate Fly apps. The worker itself, its template and its wake migration are the AI services work (`infra/ai-worker/README.md`). This page covers the fleet side: `scripts/fleet/ai-worker.mjs`, which is the only way a company's worker is created or removed.

## Sleeping

The worker keeps no machine running when it has no work:

- Its Fly template must set `min_machines_running = 0`, and set `auto_stop_machines` to one of:
  - `'stop'` or `'suspend'`: the proxy stops the machine;
  - `'off'`: the process exits by itself.
- `infra/ai-worker` uses `'off'`. The worker exits after `AI_WORKER_IDLE_MS` (5 minutes), so the proxy cannot stop it mid-drain.
- An `'off'` template is accepted only when it sets `AI_WORKER_IDLE_MS` in `[env]` and does not restart a clean exit. Fly's default restart policy, `on-failure`, does not restart one.
- `scripts/fleet/lib/workers.mjs` refuses an always-on template. Whether it sleeps is the worker's own `/health` and exit; the deploy checks the lanes, not a machine count.

## Deploy (`--deploy --company <slug>`)

1. **Plan and keys.** The command reads the company's plan through `public.ai_worker_features_in_plan`. The worker starts only lanes that are switched on in their own `config/*.json` and are in the plan.
   - When none is, the command stops and makes nothing. If a worker already exists, remove it with `--destroy`.
   - When a starting lane's provider key is missing from the operator's shell (`FAL_KEY` for file AI, an Anthropic key for the others), it stops before any change.
2. **App.** It creates `wd-<slug>-ai` if it does not exist. The template is rendered for the company in `bom`.
3. **Worker secret.** `AI_WORKER_SECRET` is one random secret per company, stored in the fleet secret store. It is never printed and never taken from the operator's environment, so no two companies share one.
   - A redeploy keeps the stored secret. `--rotate-secret` makes a new one.
   - The secret is staged on the app (`fly secrets import --stage`), then written to the company's vault as `ai_worker_secret`, with `ai_worker_url`.
   - If the vault write fails after a new or rotated secret, the app's staged secret, the vault pair and the store are put back as they were before. On a first deploy, the staged secret and the vault pair are removed; the new secret stays in the store, unused, and the next deploy uses it.
   - Once `fly deploy` has been tried, it may have made the new secret live. So if the deploy fails, the new secret stays in the store, on the app and in the vault, and running `--deploy` again reuses it.
   - During a rotation, the old machine answers 401 between the vault write and the end of the deploy. The database's 5-minute rewake recovers it.
4. **Other app secrets:**
   - the company's own `APP_PROJECT_REF`, `APP_ORIGIN` and `SUPABASE_URL`;
   - `SUPABASE_SERVICE_ROLE_KEY`, fetched from the Management API at deploy time and never stored;
   - the shared `APP_ANTHROPIC_API_KEY` / `ANTHROPIC_API_KEY` and `FAL_KEY` from the operator's environment.
5. **Deploy.** One machine, from the repository root:
   - `fly deploy --config <rendered> --dockerfile infra/ai-worker/Dockerfile --ha=false --strategy immediate --env RELEASE_SHA=<sha>`;
   - without `--image`, it refuses a checkout that has local changes or is not at the release sha, because `RELEASE_SHA` must name exactly what is built;
   - a source build sends the repository root to Fly's builder, so it also needs `infra/ai-worker/.dockerignore` as an allowlist starting with `**`. Without one, gitignored files such as `.env*` would go too. The rendered config names the Dockerfile and that ignore file by absolute path;
   - a release continued from a checkout that is not at the release sha stops at the worker step. Check out the release sha, or set `FLEET_WORKER_IMAGE`;
   - `--image <ref>` deploys a built image instead, without `RELEASE_SHA`: this command cannot vouch for the commit an image holds, so `/health`'s release is not compared.
6. **Checks.** These must pass, or the deploy fails with the reason and no secret:
   - an authenticated `POST /wake` must answer 202;
   - `GET /health` must list exactly the expected lanes;
   - `GET /health` must refuse only lanes outside the plan;
   - `GET /health` must report this `RELEASE_SHA` (when building).
7. **File tagging.** Only after the checks pass, `file_enrichment_settings.is_enabled` is switched on, and only when the file AI lane starts (plan offers `file_tagging` and `config/file-ai.json` is on). Nothing is ever switched off.

**Release waves:**
- A wave updates only a company whose `wd-<slug>-ai` already exists (`fly apps list -q`). It never creates a worker.
- It runs the same deploy with the release's sha. A company with no worker, or no lane in its plan, is recorded as skipped.

## Destroy (`--destroy --company <slug>`)

Destroying an app is an owner decision each time, so `--apply` also needs `--confirm wd-<slug>-ai`. The company's `AI_WORKER_SECRET` stays in the fleet secret store; a later deploy reuses it.

1. Delete the vault pair, so the company's database stops posting wakes. If that fails, the Fly app is not touched.
2. Destroy the Fly app. An app that is already gone counts as done.
3. Check that `public.ai_worker_wake_status()` reports `configured: false`.

## Running it

```sh
node scripts/fleet/ai-worker.mjs --company <slug> --deploy [--lanes fileAi,studioDesigner] [--rotate-secret]
node scripts/fleet/ai-worker.mjs --company <slug> --destroy
```

- **Dry run is the default.** It calls no provider and prints only the steps and secret names.
  - It does not read the plan: it assumes every switched-on lane is in it, unless `--lanes` names lane keys.
- **`--apply` executes the steps.** It refuses unless `FLEET_ALLOW_PROVIDER_WRITES=1` is set after a reviewed capability change.
  - An apply always reads the plan, and refuses `--lanes`.
- `--slug` is accepted as another name for `--company`.

**Nothing is created tonight.** No Fly app, image, provider secret or vault entry exists, and no lane is switched on. The always-on `app-file-ai` stays until the combined worker passes on the test company (see `infra/ai-worker/README.md`).
