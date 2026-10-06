# Alkhoyool file AI: source trace and configuration

Prepared 2026-10-06. This is a reviewed reference profile and implementation recipe, not an activated integration. The application/worker runtime does not yet consume this profile. After the initial read-only trace, the owner explicitly authorized reuse of the same provider secrets and APIs. The production Anthropic and fal keys were configured locally and verified with synthetic requests; database/storage credentials remain independent. No live migrations, remote environment changes, production deployment or worker activation occurred.

## Evidence boundary

Inspected Wassel Git source at `165f74499656685df81ebf6118fbb958380ac860`, using local Git objects rather than its older working checkout. The file-enrichment blob is `ac33cde90fac39c823d3333fe8f7c16fdc5ed5fb`: identical in that source revision, Alkhoyool's audited import `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`, and the Alkhoyool worktree based on main `c243a457a7169cf6fd5d2b3ea34d0d6d93d67360`.

This establishes source parity for the analyzer. It does not establish Wassel's current database-based production model overrides or analysis results; those were not accessed. Only the two authorized provider keys were retrieved from the source Vercel project. No source database/storage credentials, business records or uploaded objects were accessed. Alkhoyool's own configuration and function definitions were inspected read-only on project `bcarvwvdwybriatohjoz` at approximately 09:20 Riyadh on 2026-10-06.

## Authorized shared-provider setup and verification

The owner's instruction, “Use the same secrets and codes, and use the same APIs exactly the same,” authorizes sharing `ANTHROPIC_API_KEY` and `FAL_KEY`. It overrides the repository's independent-provider-key requirement for these two keys only. Source database/storage credentials and business data remain outside the scope.

`scripts/file-ai/provision-local.mjs` selects only the default production values for those two provider names from Vercel. It obtains data-resource keys from the bound Alkhoyool project through the authenticated Supabase CLI, validates the project/role claims, and writes `.env.file-ai.local` after verifying that Git ignores it. It also prepares public-only Alkhoyool browser settings in `.env.local` when that file does not exist. No full source environment file is pulled or copied, and no secret values are printed or committed.

`scripts/file-ai/verify-provider-access.mjs` runs the actual inherited analyzer and transcription helper. Verification on 2026-10-06 at approximately 09:32 Riyadh confirmed:

- Analyzer blob still matches the inspected Wassel source exactly.
- A synthetic image produced real Haiku metadata: Arabic description, title, primary category, subject and all four classification axes.
- The original `fal-ai/wizper` helper completed a request with explicit `language: null` using a short synthetic silent WAV. This verifies API authentication, submission/polling and private-file transport, not Saudi speech accuracy.
- The temporary object was private, accessible through a signed URL, then deleted with absence verified.
- Configuration/record reads used synthetic stubs; AI-usage writes were suppressed. No application or metering rows were written.

Non-secret evidence is recorded in `config/file-ai-verification.json`. These checks establish that the reused keys and inherited processing APIs work; they do not activate automatic upload review.

Full repository verification also passed: production build, 34 application tests, eight session checks, worker typecheck, isolation/service-client audits and both dependency audits with zero findings. Private credential values were absent from staged files and the browser build. Secret files remain Git-ignored in this local worktree.

Repeat verification from this worktree, after provisioning:

```powershell
node --env-file=.env.file-ai.local --import ./worker/node_modules/tsx/dist/loader.mjs scripts/file-ai/verify-provider-access.mjs
```

This repeats a paid provider check and creates/removes one private synthetic audio object. It does not start a worker or modify application configuration in the database.

## How Wassel's source implements it

1. The browser uploads privately and inserts a `files` row. An insert trigger calls `file_enrichment_enqueue`.
2. The queue stores one active job per file. A dedicated loop in the larger worker claims jobs with `FOR UPDATE SKIP LOCKED`, analyzes outside the database transaction, then calls `file_enrichment_complete` or `file_enrichment_fail`.
3. `worker/src/runEnrichmentJob.ts` uses Anthropic `claude-haiku-4-5-20251001`, `max_tokens: 800`, and a forced `propose_metadata` tool. Menus are loaded from active document types and vocabularies. Output is checked against those menus again before persistence.
4. The completion RPC applies metadata with provenance. The AI Review page reads pending suggestions and provides approve/dismiss actions. A failed job is marked failed; the watchdog marks jobs stale after 30 minutes. There is no automatic job retry loop in this lane. Provider-level retries are separate.

| File | Actual analysis in the source |
| --- | --- |
| Image | ffmpeg normalizes to JPEG within 1600 x 1600, then vision reads it |
| PDF | Entire PDF, including scanned pages, sent as a document block; 20 MiB maximum |
| Video | Up to six sampled frames plus speech transcript; 400 MiB input limit |
| Audio | Speech transcript; same 400 MiB input limit |
| DOCX/PPTX and other `document` kinds | Kind-based fallback only; content is not read |

Transcription uses `fal-ai/wizper` (Whisper large-v3), segment timestamps, and an explicit `language: null` for auto-detection. Omitting the language field is deliberately avoided. Transcripts are retained in `file_transcripts`; `ignoreDuplicates` preserves an existing transcript. Only the first 6000 transcript characters enter the metadata prompt.

Fields include Arabic title/description/tags, one primary category, secondary subjects, asset nature, acquisition source, usage-rights suggestion, production state, and exact names visible in the file. Clean 3D renders are reusable `raw_photo` assets with `cgi_render` nature; composed advertisements with text/logos are `design`; measured floor plans are `unit_plan` and `graphic_design`.

An optional image-only v2 branch reads `mos_settings.creative_writer.asset_enrich_v2` and `mos_settings.ai_roles.asset_enrich_v2`. It adds OCR, text presence, headline space and scene subjects. Its live Wassel model setting is unknown. The Haiku role in this reference profile is a new Alkhoyool proposal, with v2 off initially; it is not a recovered production setting.

## Verified Alkhoyool gaps

| Check | Read-only observation |
| --- | --- |
| Worker capability | `workersEnabled: false`; worker entrypoint imports an unconditional throw |
| Settings | `file_enrichment_settings` has no row |
| Upload trigger | `files_enqueue_enrichment` is disabled |
| Subjects | Only fresh `other`, `gallery_image` and `video` values exist |
| Structured vocabularies | Only `primary_category = general_file`; other dimensions have no entries |
| Storage | `wassel-files` and `marketing-assets` are both private |
| Browser AI permissions | Review queue/count, approve/dismiss and enrichment peek are not executable by `authenticated` |
| Worker functions | Enrichment claim/complete/v2 and name matcher are executable by `service_role` |
| Queue kill switch | Enqueue checks `is_enabled`; claim does not check it |
| Link suggestions | Worker returns `link_suggestions`, but inherited completion does not persist them in `ai_suggestions` |
| New subjects | Worker may propose `new_subjects`, but inherited completion does not process them |

These are configuration/schema observations, not a production end-to-end analysis test. The current worker defaults alone will not produce a working AI flow.

## Prepared Alkhoyool configuration

`config/file-ai.json` records the source model, limits, polling settings, transcript behavior and proposed vocabularies. The proposed vocabularies are newly defined menus derived from code, not copies of Wassel database rows. Existing generic values must be retained. Add Arabic/English labels and kind restrictions during the reviewed seed migration.

The reference keeps auto-linking, automatic backfill and image-v2 activation off. Newly proposed secondary subjects are also off until their persistence/review path is implemented. Usage rights remain a human-reviewed suggestion: visual appearance alone must not grant publishing eligibility.

`config/file-ai.env.example` lists Alkhoyool server settings with the explicitly authorized shared Anthropic/fal keys. Images/PDFs need Anthropic; speech analysis also needs fal. The source all-purpose worker requires an unrelated Wassel presentation skill ID and launches other queues. File analysis does not use that skill. Build a dedicated file-only entrypoint with its own environment validation; do not remove the inherited safety throw to launch every queue.

## Corrections required before activation

1. Wire this profile into a file-only worker and validate the project binding before creating privileged clients. Permit only the selected AI providers and Alkhoyool storage. Use independent worker hosting and Alkhoyool database credentials with the owner-authorized shared provider keys; keep other queues and capabilities disabled.
2. Replace both Wassel-branded prompts and the tool description with Alkhoyool's name. Wire the baseline model and limits to this profile. Reconcile exact byte limits with worker memory: the inherited 400 MiB check does not guarantee a small container can process that file.
3. Reconcile live migration history under the Alkhoyool release lock. Seed the settings row disabled, fresh vocabularies and subjects; do not reapply foundation or other sessions' migrations. Resolve shared `database/public/files` and storage claims with the marketing session before any database edits.
4. Add a claim-time enable check. Turning enqueue off currently leaves queued jobs drainable. Define whether in-flight results can complete after disabling; verify that behavior explicitly.
5. Replace the transcription helper's public audio URL with a provider-fetchable signed URL for private temporary audio. Set its lifetime/cache behavior for provider fetches, then delete the temporary object after completion/failure with recovery cleanup. Do not make the whole bucket public. Official reference: [Supabase signed URL and CDN behavior](https://supabase.com/docs/guides/storage/cdn/smart-cdn#signed-urls-and-cdn-caching).
6. Restore deliberate administrator-authorized review access for `file_ai_review_queue`, `file_ai_review_count`, `file_suggestions_approve`, `file_suggestions_dismiss` and `file_enrichment_peek`. Review callers, table grants, RLS and security-definer helpers together; a blanket EXECUTE grant is insufficient.
7. Correct provenance semantics before promising undo. Structured axes respect both human-approved and human-modified states; description currently protects only human-modified values. Title is fill-only. Tags and subjects are additive, and dismiss does not precisely roll back every AI change. Verify approval preservation and define dismiss behavior for each field.
8. Persist link suggestions without auto-linking. The baseline comments describe staging, but the captured completion function does not implement it. Keep matching confined to Alkhoyool records; never guess names absent from the source file.
9. Choose and validate optional v2 separately after baseline analysis works. Its additional apply RPC runs before the job-completion RPC; verify retries cannot overwrite human-reviewed visual metadata.

## Verification and release recipe

Offline reference check:

```powershell
node scripts/check-file-ai-config.mjs
```

Before a future release, use synthetic files to verify image, scanned PDF, Arabic audio, silent video, mixed-language video, oversized input and unsupported-office fallback. Assert actual metadata, retained transcript, provenance and AI Review behavior. Also test double claims, disabled queue behavior, late completion, stale jobs, provider failures, approve/dismiss, unchanged human edits, and rejection of unapproved users. Remove synthetic records and temporary storage objects.

Read-only configuration refresh, against Alkhoyool only:

```sql
SELECT id, is_enabled, max_queue_depth, auto_link_enabled
FROM public.file_enrichment_settings;
SELECT dimension, value, applies_to_kinds, active
FROM public.file_vocabularies ORDER BY dimension, value;
SELECT value, applies_to_kinds, active
FROM public.file_document_types ORDER BY value;
SELECT tgname, tgenabled FROM pg_trigger
WHERE tgrelid = 'public.files'::regclass AND tgname = 'files_enqueue_enrichment';
SELECT id, public FROM storage.buckets
WHERE id IN ('wassel-files', 'marketing-assets');
```

For activation: acquire the release lock, reconcile migrations, apply only the reviewed forward migration, run the repository's full verification, and deploy only on an explicit production release request. Verify independent provider access and one real synthetic upload-to-review flow in the intended deployment. Record evidence on the session board before releasing the lock. No key presence or static profile check constitutes activation proof.
