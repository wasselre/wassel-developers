# One sleeping AI worker per company

Each company has at most one combined AI worker on Fly, named `wd-<slug>-ai`. File AI, transcription, designer and brochure work are lanes in that worker, not separate Fly apps. The worker is bound to its own company's `APP_PROJECT_REF` and `APP_ORIGIN`; it cannot use another company's project ref.

The worker keeps no machine running when it has no work. Its Fly template must set `min_machines_running = 0`, and `auto_stop_machines` to `'stop'` or `'suspend'` (the proxy stops it) or `'off'` (the process exits by itself). `infra/ai-worker` uses `'off'`: the worker exits after `AI_WORKER_IDLE_MS` (5 minutes), so the proxy cannot stop it mid-drain. An `'off'` template is accepted only when it sets `AI_WORKER_IDLE_MS` in `[env]` and does not restart a clean exit (Fly's default `on-failure` does not). Until `infra/ai-worker/` is on `main`, deploying a worker stops with a clear message. `scripts/fleet/lib/workers.mjs` refuses an always-on template. There is no `fly scale count 0` deployment step: sleep behavior comes from the template, while `fly scale show` is the post-deployment check.

## Waking for a job

A new job in the company's own database wakes `https://wd-<slug>-ai.fly.dev/wake` with that company's wake secret. The database migration and wake function belong to the AI services work, alongside the worker implementation in `worker/src/aiWorker.ts` and the template in `infra/ai-worker/`; they are not part of this fleet-side change.

A later sweep finds queued work whose wake was missed or whose worker went away before finishing and sends the wake again. The sweep is a safety net, not a second worker and not a continuously running fleet process. Its database schedule arrives with the reviewed wake migration.

## Deployment and releases

`scripts/fleet/ai-worker.mjs` plans one app creation, one secret import, one image deployment and one scale check for a company. An explicit lane list is temporary: `--lanes fileAi,transcription` names the enabled lanes, while no lanes produces `no lane switched on: no worker`. The edition and entitlement source will replace this operator-supplied list in a later change; the CLI does not infer entitlements itself yet.

The release integration will build one reviewed worker image and deploy that same image to each company as it reaches its release wave. It renders the sleeping template for the company, imports the secrets through standard input, deploys with `--strategy immediate`, and checks the app's scale and `/version` response. A later wave receives no image before the earlier wave's checks pass. This integration is not wired into `rollout.mjs` yet.

Secrets are never command-line arguments or log output. The worker receives only:

- its own company's `APP_PROJECT_REF`, `APP_ORIGIN` and `SUPABASE_URL`;
- `SUPABASE_SERVICE_ROLE_KEY`, fetched from the Management API at deploy time and never stored;
- `AI_WORKER_SECRET`;
- the explicitly shared `APP_ANTHROPIC_API_KEY` / `ANTHROPIC_API_KEY` and `FAL_KEY` values from the operator's environment.

`AI_WORKER_SECRET` is one random secret per company. It is made once and stored in the fleet secret store. Every deploy also writes it to that company's vault as `ai_worker_secret`, together with `ai_worker_url`. It never comes from the operator's environment, so no two companies share one. The dry run logs only the number of secrets.

Preview a deployment or later offboarding removal:

```sh
node scripts/fleet/ai-worker.mjs --slug <slug> --deploy --lanes fileAi,transcription
node scripts/fleet/ai-worker.mjs --slug <slug> --destroy
```

Both commands are dry-run by default. `--apply` is required to execute the plan, and even then the command refuses unless `FLEET_ALLOW_PROVIDER_WRITES=1` is set after a reviewed capability change. Provider execution and version reads use injected functions in the library and fakes in tests.

**Nothing is created tonight:** this change creates no Fly app, pushes no image, sets no provider secret, installs no wake migration or sweep, and enables no lane. The current always-on workers and all existing capability switches stay unchanged.

Secrets are set with `fly secrets import --stage`, so a redeploy starts only the new image.
