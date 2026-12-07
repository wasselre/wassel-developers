import type { SupabaseClient } from '@supabase/supabase-js';
import type { ProjectUpdateRun } from '../runProjectUpdateJob.js';
import { loadBinghattiSnapshot, type BinghattiSnapshot } from './binghatti.js';

/** Binghatti inventory is read from a capture the portal recipe used to save
 *  through Browserbase. That capture lane was removed on 2026-12-07, so a run
 *  only proceeds on a capture that is still fresh; otherwise it stops at once
 *  with a plain reason instead of queuing a capture job nothing will run. */
export async function ensureBinghattiCapture(
  supabase: SupabaseClient,
  _run: ProjectUpdateRun,
  portalId: string,
): Promise<BinghattiSnapshot | null> {
  const snapshot = await loadBinghattiSnapshot(supabase, portalId);
  if (snapshot?.fresh) return snapshot;
  throw new Error('Binghatti inventory capture was removed with Browserbase; no fresh inventory, so nothing was applied');
}
