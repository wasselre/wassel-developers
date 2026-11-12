/**
 * The writer's job loop. Claims are atomic in Postgres (FOR UPDATE SKIP LOCKED), a
 * job heartbeats through its stages, and it finishes only while it still owns its
 * row, so a cancel or the watchdog wins a race. What a job gives up on is written to
 * its run, profile or card by the database, in the same transaction as the failure.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiContext } from '../ai/index.js';
import { aiFeatureNotOfferedMessage, aiQueueRefusalAction, isAiBudgetRefusal } from '../lib/aiUsage.js';
import { JobCancelled, newSpend, spentUsd, type JobCtx, type JobRow } from './context.js';
import { runProfileBuild, runProfileRead, runProfileSamples } from './profiles.js';
import { runWrite } from './write.js';

export const KINDS = ['profile_read', 'profile_build', 'profile_samples', 'write'];

export interface WriterDeps {
  sb: SupabaseClient;
  workerId: string;
  /** Provider overrides. Production passes nothing. */
  ai?: AiContext;
  /**
   * Which queue lane this runner takes (AI-12, migration 20261112500005). The Vercel tick
   * (api/studio-writer-tick.ts) takes 'vercel'; the Fly worker, the default, takes 'worker',
   * where a job lands after two timeouts on Vercel.
   */
  lane?: 'vercel' | 'worker';
}

/** A provider or stage timeout: on the Vercel lane two of them move the job to the Fly worker. */
export const timedOut = (message: string): boolean => /timed out|timeout|ETIMEDOUT/i.test(message);

/** Errors worth another attempt: provider hiccups, timeouts, rate limits. Quota and refusals are not. */
export function retryable(message: string): boolean {
  if (/credit balance|insufficient_quota|exceeded your current quota|billing|daily quota|refusal|\b402\b|invalid.*api.?key|\b401\b/i.test(message)) return false;
  return /provider:|timed out|timeout|ECONNRESET|ETIMEDOUT|socket hang up|\b429\b|\b5\d\d\b|overloaded|fetch failed/i.test(message);
}

export async function dispatch(ctx: JobCtx): Promise<Record<string, unknown>> {
  switch (ctx.job.kind) {
    case 'profile_read': return runProfileRead(ctx);
    case 'profile_build': return runProfileBuild(ctx);
    case 'profile_samples': return runProfileSamples(ctx);
    case 'write': return runWrite(ctx);
    default: throw new Error(`unknown job kind ${String(ctx.job.kind)}`);
  }
}

/** Claims and runs one job. True when there was one. */
export async function runOne(deps: WriterDeps): Promise<boolean> {
  const { sb, workerId } = deps;
  const claim = await sb.rpc(deps.lane === 'vercel' ? 'mos_writing_job_claim_vercel' : 'mos_writing_job_claim', { p_worker_id: workerId, p_kinds: KINDS });
  if (claim.error) throw new Error(`claim failed: ${claim.error.message}`);
  const job = ((claim.data ?? []) as JobRow[])[0];
  if (!job) return false;
  const log = (message: string) => console.log(`[studio-writer ${job.kind} ${job.id.slice(0, 8)}] ${message}`);
  const ctx: JobCtx = {
    sb, job, ai: deps.ai ?? {}, spend: newSpend(), log,
    step: async (stage) => {
      const r = await sb.rpc('mos_writing_job_stage', { p_job_id: job.id, p_worker_id: workerId, p_stage: stage });
      if (r.error) {
        // A failed heartbeat write is not a cancel: the watchdog decides if it stays silent.
        console.error(`[studio-writer] stage write failed for ${job.id}: ${r.error.message}`);
        return;
      }
      if (r.data !== true) throw new JobCancelled();
    },
  };
  const started = Date.now();
  try {
    const result = await dispatch(ctx);
    const done = await sb.rpc('mos_writing_job_complete', {
      p_job_id: job.id, p_worker_id: workerId, p_result: { ...result, unknown_cost_calls: ctx.spend.unknown }, p_cost_usd: spentUsd(ctx.spend),
    });
    if (done.error) console.error(`[studio-writer] complete write failed for ${job.id}: ${done.error.message}`);
    log(`done in ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (err) {
    if (err instanceof JobCancelled) {
      log('stopped: the job was cancelled or swept');
      return true;
    }
    if (isAiBudgetRefusal(err)) {
      if (aiQueueRefusalAction(err.reason) === 'skip') {
        log(`skipped: feature_not_offered`);
        const message = aiFeatureNotOfferedMessage('studio_writer');
        const skipped = await sb.rpc('mos_writing_job_fail', { p_job_id: job.id, p_worker_id: workerId, p_error: message, p_error_kind: 'feature_not_offered', p_retry: false });
        if (skipped.error) console.error(`[studio-writer] not-in-plan failure write failed for ${job.id}: ${skipped.error.message}`);
        return true;
      }
      // The AI ceiling is reached or the writer is paused: the job waits with its attempt given
      // back, and the claim takes nothing until the budget allows (docs/ai-billing.md).
      log(`waits for AI budget: ${err.reason}`);
      const w = await sb.rpc('mos_writing_job_wait', { p_job_id: job.id, p_worker_id: workerId, p_reason: err.reason, p_until: err.retryAt });
      if (w.error) console.error(`[studio-writer] wait write failed for ${job.id}: ${w.error.message}`);
      return true;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[studio-writer] ${job.kind} ${job.id} failed: ${message}`);
    const retry = retryable(message);
    const kind = deps.lane === 'vercel' && timedOut(message) ? 'timeout' : retry ? 'transient' : 'error';
    const r = await sb.rpc('mos_writing_job_fail', { p_job_id: job.id, p_worker_id: workerId, p_error: message, p_error_kind: kind, p_retry: retry || kind === 'timeout' });
    if (r.error) console.error(`[studio-writer] fail write failed for ${job.id}: ${r.error.message}`);
  }
  return true;
}

/** Sends back or gives up on jobs whose worker went quiet. */
export async function sweep(sb: SupabaseClient): Promise<number> {
  const w = await sb.rpc('mos_writing_jobs_watchdog');
  if (w.error) throw new Error(`watchdog failed: ${w.error.message}`);
  return Number(w.data ?? 0);
}
