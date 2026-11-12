/**
 * One file-AI job, and the file lane's sweep. Shared by the file lane's own entry
 * (worker/src/fileAi.ts) and the combined AI worker (worker/src/aiWorker.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { runEnrichmentJob, type EnrichmentJob } from '../runEnrichmentJob.js';
import { sweepPrivateAudio } from './privateAudio.js';
import { aiQueueRefusalAction, isAiBudgetRefusal } from '../lib/aiUsage.js';
import { fileAiNotInPlan } from './refusal.js';

/** Claims and runs one file job. True when there was one. Throws only when the claim fails. */
export async function runFileAiOne(sb: SupabaseClient, workerId: string): Promise<boolean> {
  const { data, error } = await sb.rpc('file_enrichment_claim_next', { p_worker_id: workerId });
  if (error) throw new Error(`Claim failed: ${error.message}`);
  const row = data?.[0];
  if (!row) return false;
  const job: EnrichmentJob = { id: row.job_id, fileId: row.file_id, attempts: row.attempts,
    storageBucket: row.storage_bucket, storagePath: row.storage_path, mimeType: row.mime_type,
    kind: row.kind, sizeBytes: Number(row.size_bytes), originalName: row.original_name, documentType: row.document_type };
  try {
    const result = await runEnrichmentJob({ supabase: sb, job, allowImageV2: false });
    const done = await sb.rpc('file_enrichment_complete', { p_job_id: job.id, p_result: result });
    if (done.error || done.data !== true) throw new Error(`Completion failed: ${done.error?.message ?? 'lease ended'}`);
    console.log(`[file-ai] completed job=${job.id}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (isAiBudgetRefusal(e)) {
      if (aiQueueRefusalAction(e.reason) === 'skip') {
        console.warn(`[file-ai] job=${job.id} skipped: feature_not_offered`);
        const skipped = await sb.rpc('file_enrichment_fail', { p_job_id: job.id, ...fileAiNotInPlan() });
        if (skipped.error) console.error(`[file-ai] not-in-plan failure recording: ${skipped.error.message}`);
        return true;
      }
      // The AI ceiling is reached or file reading is paused: the job waits in the queue with its
      // attempt given back; the claim takes nothing until the budget allows (docs/ai-billing.md).
      console.warn(`[file-ai] job=${job.id} waits for AI budget: ${e.reason}`);
      const waited = await sb.rpc('file_enrichment_wait', { p_job_id: job.id, p_reason: e.reason, p_until: e.retryAt });
      if (waited.error) console.error(`[file-ai] wait recording: ${waited.error.message}`);
      return true;
    }
    console.error(`[file-ai] job=${job.id} failed: ${message}`);
    const failed = await sb.rpc('file_enrichment_fail', { p_job_id: job.id, p_error: message });
    if (failed.error) console.error(`[file-ai] failure recording: ${failed.error.message}`);
  }
  return true;
}

/** Jobs that never finished, and private audio left behind. */
export async function sweepFileAi(sb: SupabaseClient): Promise<void> {
  const swept = await sb.rpc('file_enrichment_watchdog');
  if (swept.error) throw new Error(`Watchdog: ${swept.error.message}`);
  await sweepPrivateAudio(sb);
}
