# The combined AI worker (`wd-<slug>-ai`)

One Fly app per company, only for a company with an AI lane switched on (plan `ai-services` C1, C5, C6;
task AI-20). It replaces `infra/file-ai`, `infra/studio-writer` and `infra/studio-designer`, which are
retired. Tonight no Fly app exists and nothing is deployed.

- **Entry:** `worker/src/aiWorker.ts`. Locally `npm run start:ai --prefix worker`, which first passes
  `scripts/check-isolation.mjs --worker --entry=ai-worker` (the only worker entry that check accepts).
- **Lanes** (`worker/src/aiWorker/lanes.ts`): `fileAi`, `studioDesigner`, `writerBackup` (writer jobs in
  lane `worker` only), and the stubs `transcription` (AI-22) and `brochures` (AI-24). A lane starts only
  when its own config file says `activation.enabled: true` (`config/file-ai.json`,
  `config/studio-designer.json`, `config/studio-writer.json`, `config/transcription.json`,
  `config/studio-brochures.json`) and runs only while its AI feature is in the
  company's plan (`public.ai_worker_features_in_plan`). At start the worker checks its database binding
  first (`APP_PROJECT_REF`, `SUPABASE_URL` exactly that project, a service credential of that project): a
  wrong project or credential stops the whole worker, it fails closed. Then it asks the plan, and only lanes
  in the plan are validated and started. A lane missing a provider key (`APP_ANTHROPIC_API_KEY`, `FAL_KEY`
  for file AI) is skipped with a loud `LANE NOT STARTED` log and the other lanes go on. The plan is asked
  again at every drain; a plan read that fails is logged and each job's own budget hold decides
  (`feature_not_offered` closes the job), so work never waits on a broken read.
- **Network:** the union of the started lanes' own allowlists, nothing more.
- **Wake:** the database posts `POST /wake` with `Authorization: Bearer <AI_WORKER_SECRET>` when a lane's
  job is queued (`app_private.ai_worker_wake()`, migration `20261112500006_ai_worker_wake.sql`), and the
  timer `app-ai-worker-rewake` repeats it every 5 minutes while work waits. It posts only when the
  company's vault holds `ai_worker_url` (this app's `https://` address) and `ai_worker_secret` (the same
  value as the app's `AI_WORKER_SECRET`). `/wake` answers 202 at once, then drains every lane in turn. The
  database posts at most once per transaction and not for an insert that added no job. The same timer
  first closes queued work whose feature the plan no longer offers
  (`app_private.ai_worker_close_not_offered`).
- **Sleep:** after `AI_WORKER_IDLE_MS` (default 300000) with no wake and no job, the process exits 0 and
  the machine stops; a wake in those last seconds answers 503 and the timer's next wake starts a fresh
  machine. A machine that finishes no job for `AI_WORKER_MAX_AWAKE_MS` (default 7200000, two hours) exits
  as well, whatever keeps it busy; the lanes' watchdogs take back a job it left running. After `close()` a
  hard exit follows within 15 s.
- **Health:** `GET /health` answers while it runs: `lanes` (started), `refused` (`[{ lane, reason }]`, for
  example `not in the plan (image_design)` or `missing provider key: FAL_KEY`; names only, never values),
  `busy`, `exiting`, `sha`.
- **Secrets on the app:** `APP_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
  `APP_ANTHROPIC_API_KEY`, `FAL_KEY` (one secret for the lanes: file AI needs it, the designer uses it for
  picture edits only), `AI_WORKER_SECRET`.
- **Wake failures, for the fleet report:** `public.ai_worker_wake_status()` (service role only) answers
  `{ configured, due, due_since, due_seconds, last_posted_at, last_request_id, last_response }`, where
  `last_response` is pg_net's answer to the last wake (`status_code`, `timed_out`, `error`, `answered_at`,
  from `net._http_response`, kept by pg_net for a few hours). The fleet report should flag a company whose
  `due_seconds` passes 900 or whose `last_response` is not 202. It returns no secret and no address.

## On Cloud Run (the move to Google, B9)

In Dammam the worker is a Cloud Run service per company (first: `test-ai` in `wassel-wd-test`, 10 Dec 2026), built by
Cloud Build into `me-central2-docker.pkg.dev/wassel-ksa-shared/apps/ai-worker:<commit>`. The Fly template above stays
until `scripts/fleet/ai-worker.mjs` moves to Cloud Run.

- **No idle exit there.** Cloud Run treats an exit as a crash and starts a new copy at once: on wd-test the worker exited
  after 2 idle minutes and a new copy started 3 s later, every time, so it never slept. Where Cloud Run sets `K_SERVICE`
  the worker does not exit when idle; Cloud Run stops the copy. `AI_WORKER_MAX_AWAKE_MS` then counts only during a drain
  (a drain that never ends still exits).
- **A request held while it works.** Cloud Run gives a copy CPU, and keeps the copy, only while a request is open, and
  the database's wake gives up after 10 s (`timeout_milliseconds` 10000). So while a drain runs, the worker holds one
  `POST /hold` to its own address (`AI_WORKER_SELF_URL`, the service's plain `https://…run.app` address, same Bearer
  secret). `/hold` answers when the drain ends, or after 840 s (below Cloud Run's 900 s request timeout), and is sent
  again while the drain goes on. `/wake` answers 202 once that hold has arrived, or after 3 s; the database still sees 202.
- **Service settings:** `--min-instances=0 --max-instances=1` (the hold reaches this copy only while there is one),
  `--cpu=2 --memory=2Gi --execution-environment=gen2 --cpu-boost --timeout=900`, request-based billing (CPU throttled
  outside requests; with the hold every job runs inside one, and an idle copy costs nothing),
  `--ingress=internal-and-cloud-load-balancing` with no load balancer and `--no-invoker-iam-check` (the organisation
  forbids allUsers; the Bearer secret is the check), Direct VPC egress through the company network with
  `--vpc-egress=all-traffic` (the hold and the database calls leave through it). Its own service account reads only
  `SUPABASE_SERVICE_ROLE_KEY`, `APP_ANTHROPIC_API_KEY`, `AI_WORKER_SECRET` (and `FAL_KEY` when used). Env:
  `APP_PROJECT_REF`, `APP_DATA_ORIGIN`, `SUPABASE_URL` (the stack's address), `AI_WORKER_SELF_URL`.
- **Worker id:** every Cloud Run copy is process 1, so the id is `<K_REVISION>-<8 random characters>`.

## The contract `scripts/fleet/ai-worker.mjs` must fulfil

The script is owned by the fleet-ops work (build-fleet-ops) and lives at `scripts/fleet/ai-worker.mjs`. It is
the only way a company's AI worker is created or removed.

`--deploy --company <slug>`:

1. Read the company's plan. Unless at least one lane's feature is in it (`file_tagging`, `image_design`,
   `studio_writer`), stop: no app is made for a company with nothing to run.
2. Create the app from `infra/ai-worker/fly.toml` with `SLUG` replaced, in `bom`, if it does not exist.
3. Generate `AI_WORKER_SECRET` once (32 random bytes, base64url), never printed or logged. Write the Fly
   secret and the company vault's pair together: `ai_worker_url` (`https://wd-<slug>-ai.fly.dev`) and
   `ai_worker_secret` (the same value). If either write fails, undo the other, so a vault never holds a
   secret the app does not accept. A redeploy keeps the existing secret unless `--rotate-secret` is given,
   which rewrites both together.
4. Set the other app secrets from the fleet's own stores: `APP_PROJECT_REF`, `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY` (that company's), `APP_ANTHROPIC_API_KEY`, `FAL_KEY` (shared, D14).
5. Deploy from the repository root with one machine only:
   `fly deploy --config <generated fly.toml> --dockerfile infra/ai-worker/Dockerfile --ha=false`.
6. Turn on `file_enrichment_settings.is_enabled` only when the plan offers `file_tagging`; never switch
   on a lane the plan does not offer.
7. Finish with an authenticated `POST /wake` that must answer 202, then `GET /health` that must list the
   lanes expected for the plan and configs under `lanes` and nothing unexpected under `refused`. Either
   failing fails the deploy, loudly, with the reason (no secret in the output).

`--destroy --company <slug>`: delete the vault pair (`ai_worker_url`, `ai_worker_secret`) first, so the
database stops posting, then destroy the Fly app. Confirm `public.ai_worker_wake_status()` reports
`configured: false`.

The upload is an allowlist: `infra/ai-worker/.dockerignore` starts with `**` and re-includes only the worker's
files and the config files the image copies, then shuts out `.env*`, `.fleet*`, `secrets` and `.kimi*` again.
A file the image needs must be added to both the Dockerfile and `.dockerignore`
(`scripts/ai-worker-dockerignore.test.mjs` checks they agree).

Build locally from the repository root:
`fly deploy --config infra/ai-worker/fly.toml --dockerfile infra/ai-worker/Dockerfile` (substitute `SLUG`
first; never against a real company outside the script).

## Retiring `app-file-ai`

The always-on Fly app `app-file-ai` (`infra/file-ai`, one machine running all day) is retired only after
the combined worker passes on the test company: a synthetic upload is read through a database wake, the
machine stops by itself after its idle time, and `/health` and `ai_worker_wake_status()` are clean. Then
the owner of the fleet-ops work (build-fleet-ops), with the owner's approval for the Fly change, stops and
destroys `app-file-ai`, records it in the fleet's release notes, and removes `infra/file-ai`,
`worker/src/fileAi.ts` and the AGENTS.md row's mention of it in the same change. Until then both may
claim file jobs; the claim takes each job once.

Cold start on Cloud Run (wd-test, 10 Dec 2026): about 2.5 s from the copy starting to the lanes log. Fly is not measured.
