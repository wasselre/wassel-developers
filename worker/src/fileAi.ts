// Dedicated file lane: never imports index.ts or starts another company's jobs.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeServiceClient } from './lib/serviceClient.js';
import { loadFileAiEnvironment, fileAiFetch } from './fileAi/capability.js';
import { runEnrichmentJob, type EnrichmentJob } from './runEnrichmentJob.js';
import { sweepPrivateAudio } from './fileAi/privateAudio.js';
import { aiQueueRefusalAction, isAiBudgetRefusal } from './lib/aiUsage.js';
import { fileAiNotInPlan } from './fileAi/refusal.js';

const env = loadFileAiEnvironment();
globalThis.fetch = fileAiFetch(globalThis.fetch);
const sb = makeServiceClient(env, 'app-file-ai', { requestTimeoutMs: 120_000 });
let stopping = false;
let busy = false;
let lastClaimOk = Date.now();
const server = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/healthz') { res.writeHead(404).end(); return; }
  res.writeHead(busy || Date.now() - lastClaimOk < 180_000 ? 200 : 503, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ application: 'wassel-developers', capability: 'file-enrichment-only',
    project: process.env.APP_PROJECT_REF, sha: process.env.RELEASE_SHA ?? 'local', busy }));
});
server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });

let lastSweep = 0;
while (!stopping) {
  let claimed = false;
  try {
    const { data, error } = await sb.rpc('file_enrichment_claim_next', { p_worker_id: env.WORKER_ID });
    if (error) throw new Error(`Claim failed: ${error.message}`);
    lastClaimOk = Date.now();
    const row = data?.[0];
    if (row) {
      claimed = true;
      busy = true;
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
            continue;
          }
          // The AI ceiling is reached or file reading is paused: the job waits in the queue with its
          // attempt given back; the claim takes nothing until the budget allows (docs/ai-billing.md).
          console.warn(`[file-ai] job=${job.id} waits for AI budget: ${e.reason}`);
          const waited = await sb.rpc('file_enrichment_wait', { p_job_id: job.id, p_reason: e.reason, p_until: e.retryAt });
          if (waited.error) console.error(`[file-ai] wait recording: ${waited.error.message}`);
          continue;
        }
        console.error(`[file-ai] job=${job.id} failed: ${message}`);
        const failed = await sb.rpc('file_enrichment_fail', { p_job_id: job.id, p_error: message });
        if (failed.error) console.error(`[file-ai] failure recording: ${failed.error.message}`);
      } finally { busy = false; }
    }
    if (Date.now() - lastSweep > 300_000) {
      lastSweep = Date.now();
      const swept = await sb.rpc('file_enrichment_watchdog');
      if (swept.error) throw new Error(`Watchdog: ${swept.error.message}`);
      await sweepPrivateAudio(sb);
    }
  } catch (e) { console.error(`[file-ai] ${e instanceof Error ? e.message : String(e)}`); }
  if (!claimed && !stopping) await sleep(3000);
}
await new Promise<void>(resolve => server.close(() => resolve()));
