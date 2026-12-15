/**
 * Carries out the campaign changes the agent or a rule was allowed to make (docs/marketing/campaigns.md).
 *
 * Runs after every Meta import. It reads approved rows from app_mkt_campaign_actions_due and, for each:
 *  - pause / stop_campaign on Meta: goes through applyChange, the same path a person's pause takes, so it needs
 *    APP_META_MANAGE_ENABLED; with it off the row waits ("platform_changes_off") and nothing is sent;
 *  - anything that spends (budget changes, launches): waits for a person or for spending to be switched on;
 *    nothing here ever turns spending on;
 *  - other platforms: wait ("not_supported_on_platform") until their own management is built.
 * Every outcome is written back with app_mkt_campaign_action_result. One failure never stops the others.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { managementOn } from '../../../src/lib/metaConnection/management.js';
import { applyChange, changeStore, type ChangeClient, type ChangeOutcome } from '../meta/management.js';

export interface DueAction {
  id: string;
  kind: 'pause' | 'resume' | 'shift_budget' | 'raise_budget' | 'stop_campaign' | 'launch' | 'note';
  platform: string | null;
  target: Record<string, unknown>;
  campaign_id: string | null;
  meta_campaign_ids: string[] | null;
}

type Waiting = 'platform_changes_off' | 'spending_off' | 'launch_by_person' | 'not_supported_on_platform' | 'budget_approval' | 'no_platform_object';
export type ActionResult =
  | { id: string; status: 'done' | 'failed'; result: Record<string, unknown> }
  | { id: string; status: 'waiting'; waiting_for: Waiting; result: Record<string, unknown> };

export interface ActionDeps {
  managementOn: () => boolean;
  pause: (metaId: string) => Promise<ChangeOutcome>;
}

/** Decides and carries out one approved change. Pure apart from deps.pause. */
export async function runAction(a: DueAction, deps: ActionDeps): Promise<ActionResult> {
  const wait = (waiting_for: Waiting): ActionResult => ({ id: a.id, status: 'waiting', waiting_for, result: { at: new Date().toISOString() } });
  if (a.kind === 'launch') return wait('launch_by_person');
  if (a.kind === 'raise_budget') return wait('budget_approval');
  if (a.kind === 'shift_budget' || a.kind === 'resume') return wait('spending_off');
  if (a.kind === 'note') return { id: a.id, status: 'done', result: {} };
  if (a.platform && a.platform !== 'meta') return wait('not_supported_on_platform');
  const ids = a.kind === 'pause'
    ? [typeof a.target.meta_id === 'string' ? a.target.meta_id : ''].filter(Boolean)
    : (a.meta_campaign_ids ?? []);
  if (!ids.length || ids.some((id) => !/^[0-9]{5,25}$/.test(id))) return wait('no_platform_object');
  if (!deps.managementOn()) return wait('platform_changes_off');
  const outcomes: Array<{ meta_id: string; status: string; reason?: string }> = [];
  for (const metaId of ids) {
    try {
      const o = await deps.pause(metaId);
      outcomes.push({ meta_id: metaId, status: o.status, reason: o.reason });
    } catch (e) {
      outcomes.push({ meta_id: metaId, status: 'rejected', reason: e instanceof Error ? e.message.slice(0, 200) : 'failed' });
    }
  }
  const ok = outcomes.every((o) => o.status === 'confirmed');
  return { id: a.id, status: ok ? 'done' : 'failed', result: { outcomes } };
}

/** Runs the queue once. Returns how many rows it handled. */
export async function runDueCampaignActions(svc: SupabaseClient, client: () => Promise<ChangeClient>, deps: Partial<ActionDeps> = {}): Promise<number> {
  const { data, error } = await svc.rpc('app_mkt_campaign_actions_due', { p_limit: 20 });
  if (error) throw new Error(`Database app_mkt_campaign_actions_due: ${String(error.message ?? '').slice(0, 200)}`);
  const due = (Array.isArray(data) ? data : []) as DueAction[];
  if (!due.length) return 0;
  const store = changeStore(svc);
  let meta: ChangeClient | null = null;
  const full: ActionDeps = {
    managementOn: deps.managementOn ?? (() => managementOn()),
    pause: deps.pause ?? (async (metaId) => {
      meta ??= await client();
      return applyChange(metaId, { action: 'pause' }, null, store, meta);
    }),
  };
  let n = 0;
  for (const a of due) {
    let r: ActionResult;
    try { r = await runAction(a, full); } catch (e) {
      r = { id: a.id, status: 'failed', result: { error: e instanceof Error ? e.message.slice(0, 200) : 'failed' } };
    }
    const { error: saveError } = await svc.rpc('app_mkt_campaign_action_result', { p: r });
    if (!saveError) n += 1;
  }
  return n;
}
