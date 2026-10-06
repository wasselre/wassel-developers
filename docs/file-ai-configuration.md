# Alkhoyool automatic file AI

This is the owner-authorized port of Wassel's file enrichment and automatic project linking. The dedicated runtime is `worker/src/fileAi.ts`; the application-wide worker and unrelated external integrations remain disabled. Deployment and live upload evidence are recorded on the shared session board. The older `config/file-ai-verification.json` is the timestamped provider-only check from before activation.

## Source implementation

Inspected Wassel Git objects at `165f74499656685df81ebf6118fbb958380ac860`. Its original analyzer blob was `ac33cde90fac39c823d3333fe8f7c16fdc5ed5fb`, identical to the audited Alkhoyool import. No Wassel database, uploaded files or business records were accessed. Current source-database model overrides were not inspected.

The flow is: private upload -> files insert trigger -> file_enrichment_jobs -> worker analysis -> file_enrichment_complete. The analyzer returns `link_suggestions` from the existing deterministic `file_link_suggest` RPC. Wassel's August 31 auto-link migration filters those suggestions to all_projects and automatically links exactly one distinct matching project. Multiple project candidates remain staged for review. Developer-only matches remain suggestions. Existing file links are preserved. Names must be visible in the uploaded content; the AI is instructed not to guess them.

Alkhoyool's imported completion function incorrectly expected `detected_names`, which the analyzer does not return, and treated the JSON matcher as a table. The forward migration restores the source `link_suggestions` contract. It uses array_agg to select the unique UUID instead of the source min(uuid), which is not a standard PostgreSQL aggregate. It preserves the inherited re-read semantics and protects both human-approved and human-modified descriptions and axes. Newly added subjects receive provenance. No existing files are automatically backfilled.

## Same providers and models

- Anthropic `claude-haiku-4-5-20251001`, max_tokens 800, forced `propose_metadata` tool, Arabic metadata, closed live allowlists.
- Images: ffmpeg normalization to bounded 1600px JPEG. PDFs: Anthropic document blocks, including scanned PDFs, up to 20 MiB.
- Audio/video: same ffmpeg and `fal-ai/wizper` helpers, explicit language null for auto-detection, segment timestamps. Video samples up to six frames; media cap is 400 MiB. Transcripts are retained without overwriting an existing transcript.
- DOCX/PPTX: source behavior is a kind-based classification fallback, without content reading. Oversized or unreadable files may receive fallback metadata; a meaningful visible project name is needed for automatic linking.
- Optional image-v2 routing remains off in this dedicated worker. The live Wassel role configuration was not accessed.

The owner explicitly authorized reuse of ANTHROPIC_API_KEY and FAL_KEY. Only these two provider credentials were reused. Database, Auth, storage and service-role credentials belong to independent Alkhoyool project `bcarvwvdwybriatohjoz`. Private values remain outside Git, browser builds and command arguments.

## Narrow runtime and storage adapters

`config/file-ai.json` enables only the file-enrichment capability. Startup validates the application, exact database origin, service-role JWT project claims, required provider keys and fal endpoint/model. Network requests permit only the independent project, Anthropic and fal queue, with redirects rejected. The runtime never imports the all-purpose index or starts other queues.

Alkhoyool's storage buckets remain private. Temporary extracted audio lives under `marketing-assets/file-ai/tmp`, uses a ten-minute signed URL and is removed after success or failure. A sweep recovers objects older than one hour in that namespace only. No public-bucket switch is needed.

The database enqueue and claim both honor is_enabled. The auto-link setting is separately controlled. Disabling analysis stops new enqueues and claims; a previously claimed job may finish. One worker drains the file queue every three seconds, with the inherited five-minute watchdog. There is no automatic backfill or job-retry campaign. The VM has 2 GiB to accommodate the inherited buffered media path.

The reviewed migration initially leaves settings disabled. Deploy the worker and verify its health before turning on is_enabled and auto_link_enabled. AI Review RPCs are restored for the approved Alkhoyool administrator; worker RPCs remain service-only. Classification rights remain suggestions requiring human review for publishing eligibility.

Supabase's advisor flags the five authenticated SECURITY DEFINER review RPCs. Their authenticated grants are intentional for the existing UI; each checks the approved administrator identity, and file-specific reads/writes also preserve the inherited access check. The live rollback test verifies an unapproved signed-in caller receives no review data and cannot approve or dismiss. Anonymous callers have no execute grant. Existing Sales RPC-only table notices are unchanged.

## Verification

```powershell
node scripts/check-file-ai-config.mjs
node scripts/file-ai/test-database.mjs
node --import ./worker/node_modules/tsx/dist/loader.mjs scripts/file-ai/test-runtime.mjs
powershell -NoProfile -File scripts/verify-session.ps1
```

Database tests use actual PostgreSQL in PGlite with a minimal inherited schema contract. They cover disabled uploads/claims, single-project linking, ambiguous staging, developer-only results, existing relationships, late completion, human edits and review permissions. Runtime tests cover resource binding, network restrictions and private-audio cleanup after success/failure. These are local tests, separate from production evidence.

The paid provider-access check uses synthetic menus and suppresses metering writes; it proves provider access, not end-to-end activation:

```powershell
node --env-file=.env.file-ai.local --import ./worker/node_modules/tsx/dist/loader.mjs scripts/file-ai/verify-provider-access.mjs
```

The release-only live check signs in with the independently provisioned administrator, uploads a synthetic image through the same storage/insert contract as the browser, verifies queue completion and its expected automatic project link, then verifies an ambiguous duplicate-name case. It does not manually enqueue or link the files. Disposable records and storage are removed and the verification session is signed out:

```powershell
node scripts/file-ai/verify-live-upload.mjs
```

## Deployment and rollback

Marketing released its broad files reservation and retained only its approved-media BEFORE UPDATE/DELETE guard. This session owns the inherited AFTER INSERT enrichment trigger and preserves social_intake exclusion. Coordinate all shared migrations/releases through `docs/session-process.md`; never edit another session's worktree or apply its pending migration.

The independent Fly app is `alkhoyool-file-ai`, using `infra/file-ai/fly.toml`. The Docker context is allowlisted and excludes all environment files. Its image contains source/configuration only; runtime keys are imported through stdin. Deploy commands require this branch's release lock, a clean reviewed commit and the bound independent project:

```powershell
node scripts/file-ai/deploy-worker.mjs --create
node scripts/file-ai/deploy-worker.mjs
```

Apply only the CLI-created forward migration after reconciling live history under the release lock. Verify the worker's /healthz SHA/project, activate settings, run the real upload test, push the reviewed Alkhoyool main revision, verify Vercel READY/production alias and /api/version, and verify CI before releasing the lock. Never report deployment based on key presence or a local build.

Rollback first disables is_enabled and auto_link_enabled in the independent settings row, then stops or replaces only this file worker. Keep the additive schema compatible with the app. Existing metadata and ordinary document links are retained for deliberate human correction.
