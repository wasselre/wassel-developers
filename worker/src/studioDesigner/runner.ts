/**
 * The designer's job loop. Claims are atomic in Postgres (FOR UPDATE SKIP LOCKED), a
 * job heartbeats through its stages, and it finishes only while it still owns its
 * row, so a cancel or the watchdog wins a race. What a job gives up on is written to
 * its run, profile, version or design by the database, in the same transaction.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiContext } from '../ai/index.js';
import { aiFeatureNotOfferedMessage, aiQueueRefusalAction, isAiBudgetRefusal } from '../lib/aiUsage.js';
import { JobCancelled, newSpend, spentUsd, type JobCtx, type JobRow } from './context.js';
import { runDesignMake, runDesignSamples } from './drawJobs.js';
import { runDesignBuild, runDesignRead } from './learn.js';

export const KINDS = ['design_read', 'design_build', 'design_samples', 'design_make'];

export interface DesignerDeps {
  sb: SupabaseClient;
  workerId: string;
  /** Provider overrides. Production passes nothing. */
  ai?: AiContext;
}

/** Errors worth another attempt: provider hiccups, timeouts, rate limits. Quota and refusals are not. */
export function retryable(message: string): boolean {
  if (/credit balance|insufficient_quota|exceeded your current quota|billing|daily quota|refusal|\b402\b|invalid.*api.?key|\b401\b/i.test(message)) return false;
  return /provider:|timed out|timeout|ECONNRESET|ETIMEDOUT|socket hang up|\b429\b|\b5\d\d\b|overloaded|fetch failed|Target closed|browser has been closed/i.test(message);
}

export async function dispatch(ctx: JobCtx): Promise<Record<string, unknown>> {
  switch (ctx.job.kind) {
    case 'design_read': return runDesignRead(ctx);
    case 'design_build': return runDesignBuild(ctx);
    case 'design_samples': return runDesignSamples(ctx);
    case 'design_make': return runDesignMake(ctx);
    default: throw new Error(`unknown job kind ${String(ctx.job.kind)}`);
  }
}

/** Claims and runs one job. True when there was one. */
export async function runOne(deps: DesignerDeps): Promise<boolean> {
  const { sb, workerId } = deps;
  const claim = await sb.rpc('mos_design_job_claim', { p_worker_id: workerId, p_kinds: KINDS });
  if (claim.error) throw new Error(`claim failed: ${claim.error.message}`);
  const job = ((claim.data ?? []) as JobRow[])[0];
  if (!job) return false;
  const log = (message: string) => console.log(`[studio-designer ${job.kind} ${job.id.slice(0, 8)}] ${message}`);
  const ctx: JobCtx = {
    sb, job, ai: deps.ai ?? {}, spend: newSpend(), log,
    step: async (stage) => {
      const r = await sb.rpc('mos_design_job_stage', { p_job_id: job.id, p_worker_id: workerId, p_stage: stage });
      if (r.error) {
        // A failed heartbeat write is not a cancel: the watchdog decides if it stays silent.
        console.error(`[studio-designer] stage write failed for ${job.id}: ${r.error.message}`);
        return;
      }
      if (r.data !== true) throw new JobCancelled();
    },
  };
  const started = Date.now();
  try {
    const result = await dispatch(ctx);
    const done = await sb.rpc('mos_design_job_complete', {
      p_job_id: job.id, p_worker_id: workerId, p_result: { ...result, unknown_cost_calls: ctx.spend.unknown }, p_cost_usd: spentUsd(ctx.spend),
    });
    if (done.error) console.error(`[studio-designer] complete write failed for ${job.id}: ${done.error.message}`);
    log(`done in ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (err) {
    if (err instanceof JobCancelled) {
      log('stopped: the job was cancelled or swept');
      return true;
    }
    if (isAiBudgetRefusal(err)) {
      if (aiQueueRefusalAction(err.reason) === 'skip') {
        log(`skipped: feature_not_offered`);
        const message = aiFeatureNotOfferedMessage('image_design');
        const skipped = await sb.rpc('mos_design_job_fail', { p_job_id: job.id, p_worker_id: workerId, p_error: message, p_error_kind: 'feature_not_offered', p_retry: false });
        if (skipped.error) console.error(`[studio-designer] not-in-plan failure write failed for ${job.id}: ${skipped.error.message}`);
        return true;
      }
      // The company's AI budget or the image design feature says no: the job waits with its attempt given back, and
      // the claim takes nothing until the budget allows (docs/ai-billing.md). It is never failed for that.
      log(`waits for AI budget: ${err.reason}`);
      const w = await sb.rpc('mos_design_job_wait', { p_job_id: job.id, p_worker_id: workerId, p_reason: err.reason, p_until: err.retryAt });
      if (w.error) console.error(`[studio-designer] wait write failed for ${job.id}: ${w.error.message}`);
      return true;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[studio-designer] ${job.kind} ${job.id} failed: ${message}`);
    const retry = retryable(message);
    const r = await sb.rpc('mos_design_job_fail', { p_job_id: job.id, p_worker_id: workerId, p_error: message, p_error_kind: retry ? 'transient' : 'error', p_retry: retry });
    if (r.error) console.error(`[studio-designer] fail write failed for ${job.id}: ${r.error.message}`);
  }
  return true;
}

/** Sends back or gives up on jobs whose worker went quiet. */
export async function sweep(sb: SupabaseClient): Promise<number> {
  const w = await sb.rpc('mos_design_jobs_watchdog');
  if (w.error) throw new Error(`watchdog failed: ${w.error.message}`);
  return Number(w.data ?? 0);
}
