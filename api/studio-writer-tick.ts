import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/studio-writer-tick   (Authorization: Bearer APP_STUDIO_WRITER_TICK_SECRET)
 *
 * The Studio writer on Vercel (AI-12). The database timer app-studio-writer-tick (migration
 * 20261112500005) posts here every 15 seconds while mos_writing_vercel_due() says a job in lane
 * 'vercel' is due and none is running, and the vault holds studio_writer_tick_secret. The route
 * answers at once and runs, after the answer, the watchdog and then one job with the writer's own
 * runOne (worker/src/studioWriter/runner.ts, imported directly), claiming only lane 'vercel'.
 * A job whose stage times out twice here moves to lane 'worker', which only the Fly worker claims.
 *
 * It is served only while config/studio-writer.json activation.enabled is true (studioWriterPathEnabled),
 * and the company's own switch (mos_writing_settings.is_enabled) still decides at claim.
 * maxDuration 800 is set for this file in vercel.json.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceSupabase } from './_lib/supabaseServer.js';
import { studioWriter } from '../config/runtimeBindings.js';
import { runOne, sweep } from '../worker/src/studioWriter/runner.js';
import { setStudioModelSwitches } from '../worker/src/ai/studioModels.js';

// The bundle carries no config files: the writer's model switches come from the generated bindings,
// so this lane and the AI worker's backup lane follow the same config/studio-writer.json (all off).
setStudioModelSwitches('writer', studioWriter.modelSwitches);

export const config = { runtime: 'nodejs', regions: ['bom1'] };

export function writerTickAuthorized(value: string | undefined, secret = process.env.APP_STUDIO_WRITER_TICK_SECRET): boolean {
  if (!secret || Buffer.byteLength(secret) < 32 || typeof value !== 'string') return false;
  const actual = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** One tick: send back jobs whose run went quiet, then run at most one job of lane 'vercel'. */
export async function runWriterTick(sb: SupabaseClient, deps: { runOne: typeof runOne; sweep: typeof sweep } = { runOne, sweep }, workerId = `vercel-${randomUUID()}`): Promise<{ swept: number; ran: boolean }> {
  let swept = 0;
  try {
    swept = await deps.sweep(sb);
  } catch (err) {
    console.error('[studio-writer-tick] watchdog failed:', err instanceof Error ? err.message : String(err));
  }
  const ran = await deps.runOne({ sb, workerId, lane: 'vercel' });
  return { swept, ran };
}

function respond(res: ServerResponse, status: number, value: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(value));
}

async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') return respond(res, 405, { error: 'Method not allowed' });
  if (!writerTickAuthorized(req.headers.authorization)) return respond(res, 401, { error: 'Unauthorized' });
  if (studioWriter.activation.enabled !== true || studioWriter.activation.scope !== 'writer-only') return respond(res, 503, { error: 'The writer is prepared but inactive' });
  if (!(process.env.APP_ANTHROPIC_API_KEY?.trim() || process.env.ANTHROPIC_API_KEY?.trim())) return respond(res, 503, { error: 'The writer has no provider key' });
  const sb = getServiceSupabase();
  // The answer goes back at once; the job runs after it, up to this function's maxDuration.
  waitUntil(runWriterTick(sb).catch((err: unknown) => {
    console.error('[studio-writer-tick] tick failed:', err instanceof Error ? err.message : String(err));
  }));
  return respond(res, 202, { accepted: true });
}

export default isolatedHandler(handler);
