# File AI

File AI reads what a company uploads (photos, PDFs, audio and video), writes Arabic tags, a description and
the library's classifications as suggestions, and links a file to its project when exactly one project's
name is visible in it. People review the suggestions in Files → «مراجعة الذكاء الاصطناعي». It is one of the
product's AI features (`file_tagging` in `app_ai_features`), metered and capped like the others
(`docs/ai-billing.md`).

## How a file is read

Upload → the `files` insert trigger queues one job in `file_enrichment_jobs` (only while the company's
`file_enrichment_settings.is_enabled` is on and its plan offers file AI, and never for social intake) → the
worker claims it → reads it → `file_enrichment_complete` saves the result.

- **Model:** Anthropic `claude-haiku-4-5-20251001`, at most 800 output tokens, the forced `propose_metadata`
  tool, Arabic output (`config/file-ai.json` `analysis`). The candidate replacement is Haiku 5.5 with effort
  `low`, so its thinking does not use up the 800-token answer; it is not switched until the comparison of
  AI-06 reports (owner decision, 2026-11-12).
- **Images:** normalized with ffmpeg to a JPEG of at most 1600 px. **PDFs:** sent as document blocks,
  scanned PDFs included, up to 20 MiB. **Audio and video:** speech through fal's `fal-ai/wizper` with the
  language detected, segment timestamps; up to six video frames; media up to 400 MiB. An existing
  transcript is never overwritten. **Word and PowerPoint:** classified by kind only, their content is not read.
- **Links:** the analyzer returns `link_suggestions` from `file_link_suggest`. Exactly one matching project
  is linked automatically (`auto_link_enabled`); several candidates, or a developer match, stay as
  suggestions. An existing link always wins. The model is told never to guess a name that is not visible.
- **Human decisions win:** a field a person approved or changed is never overwritten, on a first read or a
  re-read (`file_metadata_provenance`).
- **Not in the plan, nothing waits:** while the company's plan does not offer file AI (`file_tagging`,
  `app_private.ai_feature_in_plan`), `file_enrichment_enqueue` queues nothing and the upload goes on without
  it; the post-upload dialog says «ليست ضمن باقتك. تواصل مع وصل.» / "Not in your plan. Ask Wassel."
  (`file_enrichment_peek` answers `not_in_plan`). A job queued before the plan changed is closed as
  `feature_not_offered` by the AI worker's 5-minute timer (`app_private.ai_worker_close_not_offered`,
  migration `20261112500006_ai_worker_wake.sql`), and the worker's own refusal does the same for a job it
  claims (`worker/src/fileAi/refusal.ts`).
- **Every call is metered first:** each provider call takes a hold on the company's AI budget for
  `file_tagging`. A closed budget makes the job wait with its attempt given back.
- No existing files are read in bulk: there is no automatic backfill.

## Where it runs

File AI is one lane of the company's combined AI worker (`infra/ai-worker`, `worker/src/aiWorker.ts`, task
AI-20). The database wakes the worker when a job is queued, and the worker stops itself after five idle
minutes. The lane's own entry (`worker/src/fileAi.ts`) and its retired always-on app (`infra/file-ai`)
remain for reference until the combined worker is live.

- **Capability:** `config/file-ai.json` `activation.enabled` with scope `file-enrichment-only`. The worker
  checks the application, that `SUPABASE_URL` is exactly this company's project, that the service-role
  credential belongs to that project, and that `APP_ANTHROPIC_API_KEY` (or the legacy `ANTHROPIC_API_KEY`) and
  `FAL_KEY` are set (`worker/src/fileAi/capability.ts`). `FAL_KEY` is one secret on the company's AI worker,
  shared by its lanes: file AI needs it for audio and video, the designer uses it only for picture edits
  (`docs/marketing-sections.md`). In the combined worker a missing provider key skips the file AI lane with
  a loud log and `/health` lists it as refused; the other lanes still start. A wrong project or service
  credential stops the whole worker.
- **Network:** this company's project, `api.anthropic.com` and `queue.fal.run`, redirects refused.
- **Storage:** buckets stay private. Extracted audio goes to `marketing-assets/file-ai/tmp` with a
  ten-minute signed URL and is removed after success or failure; a sweep removes anything older than an hour
  in that folder only.
- **Queue:** one job at a time; the enqueue and the claim both honour `is_enabled`; a job running for 30
  minutes is failed by the watchdog. Media are buffered in memory, so the machine has 2 GB.

## Who may review

The review list, its count, «قبول» and «تجاهل» check the Technical permission `files.ai_review`
(«مراجعة اقتراحات الذكاء الاصطناعي للملفات», "Review file AI suggestions"), in the database
(`file_ai_review_queue`, `file_ai_review_count`, `file_suggestions_approve`, `file_suggestions_dismiss`;
migration `20261112500007_files_ai_review_permission.sql`), in the Files tab (`PAGE_GRANTS`
`files_ai_review`; `files.ai_review` also opens the library the tab sits in, `files_library`) and on the
buttons. It was seeded to every role that held `files.manage`, so nobody's access changed; the company
switches it per role in Technical → Roles. System owners pass. `files.manage` now reads «العناية بالملفات:
المكررات والتغييرات المجمعة» / "Look after files: duplicates and bulk changes", what it still controls.

The progress and pre-fill shown after an upload (`file_enrichment_peek`) follow decision D-r6-1: a person
sees them for a file they may view (`wassell_can_access_file(…, 'view')`) and either uploaded themselves
(`files.uploaded_by_user_id`) or review (`files.ai_review`). When the peek returns nothing for a file after a
few polls, the dialog stops waiting and says «سيقترح الذكاء الاصطناعي الحقول، ويراجعها المسؤول» / "AI will
suggest the fields; a reviewer approves them"; the "review tab" wording shows only to people who can open
that tab. The worker's functions are for the service
role only, and file-specific reads and writes still pass `wassell_can_access_file`. Usage rights stay
suggestions that a person must review before a file is published.

## Switching it on for a company

1. The company's plan offers file AI (`ai_file`, feature `file_tagging`) and its AI budget is set
   (`docs/ai-billing.md`). Without it nothing is queued, whatever the switch below says.
2. The company's AI worker exists (`scripts/fleet/ai-worker.mjs`) and its vault holds `ai_worker_url` and
   `ai_worker_secret` (`infra/ai-worker/README.md`).
3. Turn on `file_enrichment_settings.is_enabled`, and `auto_link_enabled` if single-project links should be
   made automatically.

To stop it, turn `is_enabled` off: nothing new is queued or claimed, and a job already running may finish.
Metadata already written and links already made stay for a person to correct.

## Checks

```sh
node scripts/file-ai/test-database.mjs
node --experimental-strip-types scripts/file-ai/test-runtime.mjs
npx vitest run worker/src/aiWorker
node scripts/ai-worker/test-database.mjs
```

The database test runs real PostgreSQL (PGlite) with the inherited functions: switched-off uploads and
claims, single-project links, ambiguous and developer-only suggestions, existing links, late completion,
human edits, `files.ai_review` on the review functions, the uploader's own peek, and no job queued outside
the plan. The runtime test covers the project binding,
the network allowlist and the private-audio cleanup. `scripts/file-ai/verify-provider-access.mjs` (a paid
provider check with synthetic input) and `scripts/file-ai/verify-live-upload.mjs` (a synthetic upload on a
company's own project) are release checks, run only on an explicit release.
