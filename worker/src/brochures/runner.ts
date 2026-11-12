/**
 * The brochure designer's job loop (plan AI-24), the designer's own pattern: claims are atomic in Postgres
 * (FOR UPDATE SKIP LOCKED), a job heartbeats through its stages, and it finishes only while it still owns its
 * row, so a cancel or the watchdog wins a race. What a job gives up on is written to its library brochure,
 * reading, profile or brochure by the database (app_private.brochure_job_gave_up), in the same transaction.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiContext } from '../ai/index.js';
import { aiQueueRefusalAction, isAiBudgetRefusal } from '../lib/aiUsage.js';
import { retryable } from '../studioDesigner/runner.js';
import { BROCHURE_KINDS, JobCancelled, newSpend, spentUsd, type BrochureJobRow, type JobCtx } from './context.js';
import { runBrochureRead } from './learn.js';
import { runBrochureIngest } from './library.js';
import { runBrochureMake } from './make.js';
import { runBrochureProfile } from './profile.js';

export interface BrochureDeps { sb: SupabaseClient; workerId: string; ai?: AiContext }

/** The person-facing words when the plan no longer offers brochure design. */
export const BROCHURES_NOT_IN_PLAN = 'Brochure design is not in your plan. / تصميم البروشورات ليس ضمن باقتك.';

export async function dispatch(ctx: JobCtx): Promise<Record<string, unknown>> {
  switch (ctx.job.kind) {
    case 'brochure_ingest': return runBrochureIngest(ctx);
    case 'brochure_read': return runBrochureRead(ctx);
    case 'brochure_profile': return runBrochureProfile(ctx);
    case 'brochure_make': return runBrochureMake(ctx);
    default: throw new Error(`not a brochure job: ${String(ctx.job.kind)}`);
  }
}

/** Claims and runs one job. True when there was one. */
export async function runOne(deps: BrochureDeps): Promise<boolean> {
  const { sb, workerId } = deps;
  const claim = await sb.rpc('mos_brochure_job_claim', { p_worker_id: workerId, p_kinds: BROCHURE_KINDS });
  if (claim.error) throw new Error(`claim failed: ${claim.error.message}`);
  const job = ((claim.data ?? []) as BrochureJobRow[])[0];
  if (!job) return false;
  const log = (message: string) => console.log(`[brochures ${job.kind} ${job.id.slice(0, 8)}] ${message}`);
  const ctx: JobCtx = {
    sb, job, ai: deps.ai ?? {}, spend: newSpend(), log,
    step: async (stage) => {
      const r = await sb.rpc('mos_brochure_job_stage', { p_job_id: job.id, p_worker_id: workerId, p_stage: stage });
      if (r.error) {
        // A failed heartbeat write is not a cancel: the watchdog decides if it stays silent.
        console.error(`[brochures] stage write failed for ${job.id}: ${r.error.message}`);
        return;
      }
      if (r.data !== true) throw new JobCancelled();
    },
  };
  try {
    const result = await dispatch(ctx);
    const done = await sb.rpc('mos_brochure_job_complete', { p_job_id: job.id, p_worker_id: workerId, p_result: { ...result, unknown_cost_calls: ctx.spend.unknown }, p_cost_usd: spentUsd(ctx.spend) });
    if (done.error) console.error(`[brochures] complete write failed for ${job.id}: ${done.error.message}`);
    log('done');
  } catch (err) {
    if (err instanceof JobCancelled) { log('stopped: the job was cancelled or swept'); return true; }
    if (isAiBudgetRefusal(err)) {
      if (aiQueueRefusalAction(err.reason) === 'skip') {
        const skipped = await sb.rpc('mos_brochure_job_fail', { p_job_id: job.id, p_worker_id: workerId, p_error: BROCHURES_NOT_IN_PLAN, p_error_kind: 'feature_not_offered', p_retry: false });
        if (skipped.error) console.error(`[brochures] not-in-plan failure write failed for ${job.id}: ${skipped.error.message}`);
        return true;
      }
      // The AI budget says no: the job waits with its attempt given back (docs/ai-billing.md).
      const w = await sb.rpc('mos_brochure_job_wait', { p_job_id: job.id, p_worker_id: workerId, p_reason: err.reason, p_until: err.retryAt });
      if (w.error) console.error(`[brochures] wait write failed for ${job.id}: ${w.error.message}`);
      return true;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[brochures] ${job.kind} ${job.id} failed: ${message}`);
    const retry = retryable(message);
    const r = await sb.rpc('mos_brochure_job_fail', { p_job_id: job.id, p_worker_id: workerId, p_error: message, p_error_kind: retry ? 'transient' : 'error', p_retry: retry });
    if (r.error) console.error(`[brochures] fail write failed for ${job.id}: ${r.error.message}`);
  }
  return true;
}

/** Sends back or gives up on jobs whose worker went quiet. */
export async function sweep(sb: SupabaseClient): Promise<number> {
  const w = await sb.rpc('mos_brochure_jobs_watchdog');
  if (w.error) throw new Error(`watchdog failed: ${w.error.message}`);
  return Number(w.data ?? 0);
}
