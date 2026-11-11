import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/client-summary-worker — writes the saved client summaries
 * (owner, 2026-10-18; supabase/migrations/20261018230000_client_summaries.sql).
 *
 * Called every minute by pg_cron (job app-client-summary-worker, only while the
 * queue has due work) with Authorization: Bearer CLIENT_SUMMARY_WORKER_SECRET.
 * For each claimed client:
 *  - full   (no summary yet, «تحديث», or 10 updates since the last full one):
 *            the whole history → Kimi K3 (thinking off since the short format, 2026-10-18);
 *  - update (activity after the watermark): the saved summary plus only the new
 *            items → Kimi K3 without thinking;
 *  - none   (nothing new): the request is dropped.
 * The summary is saved with the watermark the claim computed (covered_until).
 */
import type { IncomingMessage, ServerResponse } from 'http';
import { getServiceSupabase } from './_lib/supabaseServer.js';
import { SYSTEM_PROMPT, UPDATE_PROMPT, kimiSummary, summaryUserContent } from './_lib/clientSummaryAi.js';
import { aiQueueRefusalAction, isAiBudgetRefusal } from './_lib/aiUsage.js';
import { fitFacts } from '../src/lib/clientSummary/timelineFacts.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

interface Job { client_id: string; claimed_at: string; mode: 'full' | 'update' | 'none'; latest: string | null; summary: string | null; covered_until: string | null }
type Facts = Record<string, unknown> & { calls: { transcript: string }[]; whatsapp: unknown[]; followups: unknown[] };

const BATCH = 6;
const BUDGET_MS = 240_000;

const LISTS = ['followups', 'appointments', 'visits', 'calls', 'whatsapp', 'changes', 'reservations'] as const;
const counts = (f: Facts) => Object.fromEntries(LISTS.map((k) => [k, Array.isArray(f[k]) ? (f[k] as unknown[]).length : 0]));
const hasHistory = (f: Facts) => LISTS.some((k) => Array.isArray(f[k]) && (f[k] as unknown[]).length > 0);

async function work(authorization: string | undefined): Promise<Response> {
  const secret = process.env.CLIENT_SUMMARY_WORKER_SECRET;
  if (!secret) return Response.json({ error: 'Client summary worker is not configured' }, { status: 503 });
  if (authorization !== `Bearer ${secret}`) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const db = getServiceSupabase();
  const started = Date.now();
  const done = { full: 0, update: 0, none: 0, failed: 0, waiting: 0, skipped: 0 };
  let aiClosed = false;

  const run = async (job: Job) => {
    try {
      if (job.mode === 'none') {
        await db.rpc('app_client_summary_skip', { p_client: job.client_id, p_claimed_at: job.claimed_at });
        done.none += 1;
        return;
      }
      const since = job.mode === 'update' ? job.covered_until : null;
      const { data, error } = await db.rpc('app_client_summary_facts', { p_client: job.client_id, p_since: since });
      if (error) throw new Error(error.message);
      const facts = fitFacts(data as Facts);
      if (!hasHistory(facts)) {
        await db.rpc('app_client_summary_skip', { p_client: job.client_id, p_claimed_at: job.claimed_at });
        done.none += 1;
        return;
      }
      const summary = job.mode === 'full'
        ? await kimiSummary({ system: SYSTEM_PROMPT, user: summaryUserContent('ar', facts), thinking: false, callSite: 'api/client-summary-worker', operation: 'full' })
        : await kimiSummary({ system: UPDATE_PROMPT, user: summaryUserContent('ar', { covered_until: job.covered_until, current_summary: job.summary, new_facts: facts }, 'update'),
            thinking: false, callSite: 'api/client-summary-worker', operation: 'update' });
      const saved = await db.rpc('app_client_summary_save', { p_client: job.client_id, p_claimed_at: job.claimed_at, p_summary: summary,
        p_covered_until: job.latest, p_mode: job.mode, p_model: 'kimi-k3', p_counts: counts(facts) });
      if (saved.error) throw new Error(saved.error.message);
      done[job.mode] += 1;
    } catch (err) {
      if (isAiBudgetRefusal(err)) {
        if (aiQueueRefusalAction(err.reason) === 'skip') {
          done.skipped += 1;
          aiClosed = true;
          console.warn(`[client-summary-worker] skip ${job.client_id}: feature_not_offered`);
          const skipped = await db.rpc('app_client_summary_skip', { p_client: job.client_id, p_claimed_at: job.claimed_at });
          if (skipped.error) console.error(`[client-summary-worker] skip for ${job.client_id}: ${skipped.error.message}`);
          return;
        }
        // The AI ceiling is reached or summaries are paused: the request waits in the queue with its
        // attempt given back, and resumes when the budget allows (docs/ai-billing.md).
        done.waiting += 1;
        aiClosed = true;
        const waited = await db.rpc('app_client_summary_wait', { p_client: job.client_id, p_reason: err.reason, p_until: err.retryAt });
        if (waited.error) console.error(`[client-summary-worker] wait for ${job.client_id}: ${waited.error.message}`);
        return;
      }
      done.failed += 1;
      await db.rpc('app_client_summary_fail', { p_client: job.client_id, p_error: err instanceof Error ? err.message : String(err) });
    }
  };

  // Batches while there is time for another (a summary takes about 5–10 s without thinking).
  while (Date.now() - started < BUDGET_MS - 90_000) {
    const { data, error } = await db.rpc('app_client_summary_claim', { p_limit: BATCH });
    if (error) return Response.json({ error: error.message, done }, { status: 500 });
    const jobs = (data ?? []) as Job[];
    if (!jobs.length) break;
    await Promise.all(jobs.map(run));
    if (aiClosed) break;
  }
  return Response.json({ done, ms: Date.now() - started });
}

// The Node runtime hands over Node's request and response objects.
async function handler(nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> {
  const auth = nodeReq.headers.authorization;
  const resp = await work(typeof auth === 'string' ? auth : undefined);
  nodeRes.statusCode = resp.status;
  nodeRes.setHeader('Content-Type', 'application/json');
  nodeRes.setHeader('Cache-Control', 'no-store');
  nodeRes.end(Buffer.from(await resp.arrayBuffer()));
}

export default isolatedHandler(handler);
