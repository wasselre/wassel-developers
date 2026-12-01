# File AI

File AI reads what a company uploads (pictures, PDFs, Word and PowerPoint files, audio and video), fills the
file's description, title, classifications and tags, and links the file to the records named in it. Results are
applied directly and marked as the AI's; there is no AI review step (Sales V1 S5, owner decision: "results are
trusted and applied"), and people edit any field afterwards. It is one of the product's AI features
(`file_tagging` in `app_ai_features`), metered and capped like the others (`docs/ai-billing.md`).

## Settings → File AI

`/settings/file-ai` (`src/pages/Settings/FileAi/FileAiSettingsPage.tsx`, page `settings_file_ai`, grants in
`src/lib/fileAi/pageGrants.ts`) opens with the Technical permission `files.ai_settings_view`
(«عرض إعدادات قراءة الملفات بالذكاء الاصطناعي وطابورها واستهلاكها») and changes need `files.ai_settings_manage`
(«تعديل إعدادات قراءة الملفات بالذكاء الاصطناعي وقوائمها»). Migration `20261116500000_file_ai_productised.sql` added
both and seeded them to every role that held `files.ai_review` (itself seeded from `files.manage`), so no one's
access changed. The database checks the same keys: `file_ai_settings_read`, `file_ai_settings_save` (version-checked),
`file_ai_list_save`, `file_ai_retry_failed`. Every change saves on its own (design standard L7.3).

| Group | Setting | Stored in |
| --- | --- | --- |
| On and off | reading on or off; which file types are read | `file_enrichment_settings.is_enabled`, `read_kinds` |
| What it fills | which fields; the language of descriptions, titles and tags | `fill_fields`, `output_language` |
| Links to records | link automatically; which record types, each with how sure a match must be (same name 1.0, very close 0.9, close 0.75) | `auto_link_enabled`, `link_targets` |
| Categories and tags | main categories and sub-categories on or off, new ones; the tags list and "from the list only" | `file_vocabularies` (`primary_category`), `file_document_types`, `tag_list`, `tags_from_list_only` |
| Queue and use | this month's use in riyals and calls, files read and stuck, the queue, earlier months; read stuck files again | `ai_usage` (feature `file_tagging`), `file_enrichment_jobs` |

## How a file is read

Upload → the `files` insert trigger queues one job in `file_enrichment_jobs` (while `is_enabled` is on, the type is in
`read_kinds` and the plan offers file AI; never for social intake, never for a property management paper) → the AI
worker claims it → reads it → `file_enrichment_complete` applies the result. Every allowed upload is queued: before S5
a file past `max_queue_depth` was skipped silently and never read; now the settings page and the upload dialog show
the queue.

### Property management papers are never read

File AI sends the whole file to Anthropic, outside the Kingdom, and Ejar-related papers must stay and be processed
in the Kingdom (Dammam move plan, finding #8). Since migration `20261201100000_file_ai_skips_pm_papers.sql` a
property management paper never reaches File AI, whatever the File AI settings say.

A file is a property management paper (`app_private.file_ai_pm_paper`) when:
- it was uploaded from a Property management screen: `files.origin = 'property_management'`, set by the screens' one
  upload path (`supabasePmApi.upload` in `src/lib/propertyManagement/api.ts`), so it is never queued at all; or
- it is or was attached in property management: any `app_pm_files` row, removed ones included (papers on a person,
  building, unit, agreement, lease, application, inspection, repair, quote, receipt, bill, statement, settlement or
  deposit, with the title deed and the proxy document), an agreement's signed copy
  (`app_pm_agreements.signed_file_id`), ownership evidence (`app_pm_ownership.evidence_file_id`), or the evidence of
  a deposit deduction (`app_pm_deposit_settlements.deductions[].evidence`).

Property handoffs to Legal, Procurement and Finance carry only files attached in property management, so the rule
covers them. Kept out at four points: `file_enrichment_enqueue` refuses one for any reason (upload, retry, re-read);
attaching a file in any of the places above drops its queued job (triggers `*_no_file_ai`);
`file_enrichment_claim_next` drops a queued job for one instead of handing it to the worker; and the migration
dropped the papers already waiting. A job already running when its file is attached is not called back; that needs
a file uploaded elsewhere and attached within seconds. A paper File AI read before this rule keeps what it wrote on
it. Checks: `scripts/test-file-ai-pm-papers-database.mjs` (run by `npm test`) and
`src/lib/propertyManagement/uploadOrigin.test.ts`.

`config/file-ai.json` `analysis` is read at run time (`worker/src/fileAi/profile.ts`, checked when the lane starts):
models, output limits, size limits and the pipeline. Before S5 these values were copied into code.

- **Classic pipeline** (`analysis.pipeline: "classic"`, the default until the comparison below): a picture, normalised
  to a JPEG, or a PDF up to `limits.pdfBytes`, goes whole to `analysis.model` (Claude Haiku 4.5).
- **Pages pipeline** (`"pages"`, `worker/src/fileAi/reader/`): the PDF's own text (poppler), OCR on pages without
  one (tesseract, Arabic and English), each page rendered to a small image, and only the pages the text did not
  cover (no or little text, drawings, broken tables, pictures) to the image model (`pages.vision.model`, Claude
  Haiku 5.5, a few pages per call); everything is combined into one structured call to `pages.fillModel`. Pages are
  read in batches with no size limit; a digest too long for one call is condensed batch by batch first.
- **Word and PowerPoint** always take the pages pipeline (text, slides and the pictures in them); a PDF over the
  classic size limit does too. Before S5 they were marked «brochure» without being read.
- **Audio and video**: speech through fal's `fal-ai/wizper`, segment timestamps, kept on the file; up to
  `limits.videoFrames` frames.
- **A cut-off answer is never done**: a reply stopped at `max_tokens`, without the tool or missing a required field is
  retried once with `retryOutputTokens`, then the job fails with a plain message (`worker/src/fileAi/modelCall.ts`).
  A file with nothing readable fails the same way. Failures show on the settings page and can be read again.
- **Guesses are marked**: when the AI gives no main category from the list, code chooses the closest and
  `file_metadata_provenance.guessed` says so; the upload dialog and the file's panel say «تخمين».
- **No "new subjects"** are asked for any more (the answer was thrown away).
- **Links**: the AI lists the names it reads of the record types in `link_targets`; `file_ai_link_candidates`
  (service role) matches them to records by each type's card title field. A record type links when exactly one of its
  records passes its threshold and the file has no link of that type yet. All candidates stay in
  `files.ai_suggestions.links`.
- **Human decisions win**: a field a person changed is never overwritten (`file_metadata_provenance`).
- **Every call is metered first** (`trackedAnthropic`, feature `file_tagging`): a closed budget makes the job wait
  with its attempt given back. Not in the plan: nothing is queued, and a job queued before is closed.
- No existing files are read in bulk.

## Choosing the pipeline: the proof harness

`node scripts/file-ai/compare-pipelines.mjs` runs the classic and the pages pipeline on the same sample files and
reports cost, time and accuracy per file and in total; the OCR tool (`--ocr tesseract|none`), the image model
(`--vision-model`), the fill model (`--fill-model`), the old model (`--old-model`) and the PDF tool (`--pdf poppler`)
are choices. `--make-samples` writes synthetic files; `--estimate` prices a run without calling anything; `--live
--yes-spend` calls the models (owner's approval, company-approved samples with `expected.json`, poppler and tesseract
installed). The harness itself is tested with fakes (`scripts/file-ai/harness/compare.test.ts`).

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
- **Network:** this company's project, `api.anthropic.com` and `queue.fal.run`, redirects refused. The pages
  pipeline adds no host: its image model is on `api.anthropic.com`, and poppler and tesseract run on the machine
  (installed by `infra/ai-worker/Dockerfile`). Another image model on another host needs its own allowlist entry here.
- **Storage:** buckets stay private. Extracted audio goes to `marketing-assets/file-ai/tmp` with a
  ten-minute signed URL and is removed after success or failure; a sweep removes anything older than an hour
  in that folder only.
- **Queue:** one job at a time; the enqueue honours `is_enabled` and `read_kinds`, the claim `is_enabled`; a job running for 30
  minutes is failed by the watchdog. Media are buffered in memory, so the machine has 2 GB.

## Who sees the upload dialog's progress

The progress, queue place and pre-fill shown after an upload (`file_enrichment_peek`) follow decision D-r6-1: a person
sees them for a file they may view and either uploaded themselves or hold `files.ai_review`, `files.ai_settings_view`
or `files.ai_settings_manage` for. The Files «مراجعة الذكاء الاصطناعي» tab and its Accept/Dismiss are gone (S5); the
old review functions stay in the database for an app still deployed and are not used. `/files/ai-review` opens the
library.

## Switching it on for a company

1. The company's plan offers file AI (`ai_file`, feature `file_tagging`) and its AI budget is set
   (`docs/ai-billing.md`). Without it nothing is queued, whatever the switch below says.
2. The company's AI worker exists (`scripts/fleet/ai-worker.mjs`) and its vault holds `ai_worker_url` and
   `ai_worker_secret` (`infra/ai-worker/README.md`).
3. In Settings → File AI turn reading on, and links if files should be linked to records automatically.

To stop it, turn `is_enabled` off: nothing new is queued or claimed, and a job already running may finish.
Metadata already written and links already made stay for a person to correct.

## Checks

```sh
node scripts/file-ai/test-database.mjs
node scripts/file-ai/test-productised-database.mjs
npx vitest run worker/src/fileAi scripts/file-ai/harness
node scripts/product/rendered/file-ai-settings.mjs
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
