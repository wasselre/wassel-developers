# The combined AI worker (`wd-<slug>-ai`)

One Fly app per company, only for a company with an AI lane switched on (plan `ai-services` C1, C5, C6;
task AI-20). It replaces `infra/file-ai`, `infra/studio-writer` and `infra/studio-designer`, which are
retired. Tonight no Fly app exists and nothing is deployed.

- **Entry:** `worker/src/aiWorker.ts`. Locally `npm run start:ai --prefix worker`, which first passes
  `scripts/check-isolation.mjs --worker --entry=ai-worker` (the only worker entry that check accepts).
- **Lanes** (`worker/src/aiWorker/lanes.ts`): `fileAi`, `studioDesigner`, `writerBackup` (writer jobs in
  lane `worker` only), and the stubs `transcription` (AI-22) and `brochures` (AI-24). A lane starts only
  when its own config file says `activation.enabled: true` (`config/file-ai.json`,
  `config/studio-designer.json`, `config/studio-writer.json`) and runs only while its AI feature is in the
  company's plan (`public.ai_worker_features_in_plan`, asked at every drain). A lane that is on but cannot
  run here (wrong project, missing key) stops the worker: it fails closed.
- **Network:** the union of the started lanes' own allowlists, nothing more.
- **Wake:** the database posts `POST /wake` with `Authorization: Bearer <AI_WORKER_SECRET>` when a lane's
  job is queued (`app_private.ai_worker_wake()`, migration `20261112500006_ai_worker_wake.sql`), and the
  timer `app-ai-worker-rewake` repeats it every 5 minutes while work waits. It posts only when the
  company's vault holds `ai_worker_url` (this app's `https://` address) and `ai_worker_secret` (the same
  value as the app's `AI_WORKER_SECRET`). `/wake` answers 202 at once, then drains every lane in turn.
- **Sleep:** after `AI_WORKER_IDLE_MS` (default 300000) with no wake and no job, the process exits 0 and
  the machine stops. `GET /health` answers while it runs.
- **Secrets on the app:** `APP_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
  `APP_ANTHROPIC_API_KEY`, `FAL_KEY` (file AI, picture edits), `AI_WORKER_SECRET`.
- **Deploy and destroy:** `scripts/fleet/ai-worker.mjs` (owned by the fleet-ops work), which substitutes
  `SLUG` in `app = "wd-SLUG-ai"`. Build from the repository root:
  `fly deploy --config infra/ai-worker/fly.toml --dockerfile infra/ai-worker/Dockerfile`.

Cold start time after a wake is not measured yet (plan C5 says 5–20 s, `NOT VERIFIED`).
