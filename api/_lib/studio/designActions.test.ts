// AI-23 r1 (BW-1, BW-6): outside the plan the designer queues nothing and cannot be switched on;
// the gear reads the plan through designer_plan. Fake clients only.
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Refused, type StudioCtx } from './actions';
import { DESIGN_ACTIONS, designerInPlan } from './designActions';

function svc(plan: { data?: unknown; error?: { code: string; message: string } }) {
  const rpc = vi.fn(async () => ({ data: plan.data ?? null, error: plan.error ?? null }));
  const writes: unknown[] = [];
  const from = vi.fn((table: string) => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'mos_design_settings' ? { is_enabled: true } : null, error: null }) }) }),
    insert: async (row: unknown) => { writes.push([table, row]); return { error: null }; },
    update: (row: unknown) => ({ eq: async () => { writes.push([table, row]); return { error: null }; } }),
  }));
  return { client: { rpc, from } as unknown as SupabaseClient, rpc, writes };
}
const ctx = (client: SupabaseClient, body: Record<string, unknown> = {}) => ({ svc: client, user: client, body, actor: 'user-1' }) as unknown as StudioCtx;
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as Refused; } throw new Error('not refused'); };

describe('the designer and the plan', () => {
  it('asks the plan for image_design; a missing function counts as offered, other errors are errors', async () => {
    const offered = svc({ data: { image_design: true } });
    expect(await designerInPlan(offered.client)).toBe(true);
    expect(offered.rpc).toHaveBeenCalledWith('ai_worker_features_in_plan', { p_features: ['image_design'] });
    expect(await designerInPlan(svc({ data: { image_design: false } }).client)).toBe(false);
    expect(await designerInPlan(svc({ error: { code: 'PGRST202', message: 'not found' } }).client)).toBe(true);
    await expect(designerInPlan(svc({ error: { code: '57014', message: 'timeout' } }).client)).rejects.toThrow(/plan read/);
  });

  it('refuses every queueing action outside the plan, in both languages, before anything is written', async () => {
    for (const action of ['design_run_start', 'design_profiles_build', 'design_profile_samples', 'design_draw']) {
      const s = svc({ data: { image_design: false } });
      const e = await refusal(DESIGN_ACTIONS[action]!.run(ctx(s.client, { profile_id: crypto.randomUUID(), design_id: crypto.randomUUID(), version: 1, project_id: crypto.randomUUID() })));
      expect(e, action).toBeInstanceOf(Refused);
      expect(e.status).toBe(409);
      expect(e.code).toBe('not_in_plan');
      expect(e.message).toBe('Not in your plan. Ask Wassel.');
      expect(e.ar).toBe('ليست ضمن باقتك. تواصل مع وصل.');
      expect(s.writes, action).toEqual([]);
    }
  });

  it('in the plan, the old switch checks still apply (the shipped capability is off)', async () => {
    const e = await refusal(DESIGN_ACTIONS.design_run_start!.run(ctx(svc({ data: { image_design: true } }).client)));
    expect(e.code).toBe('designer_off');
  });

  it('the gear: designer_plan reads the plan for designer.view; switching on needs the plan, switching off never does', async () => {
    expect(DESIGN_ACTIONS.designer_plan!.need).toEqual(['marketing', 'designer.view']);
    expect((await DESIGN_ACTIONS.designer_plan!.run(ctx(svc({ data: { image_design: false } }).client))).body).toEqual({ in_plan: false });
    const outside = svc({ data: { image_design: false } });
    expect((await refusal(DESIGN_ACTIONS.designer_switch!.run(ctx(outside.client, { is_enabled: true })))).code).toBe('not_in_plan');
    expect((await refusal(DESIGN_ACTIONS.designer_switch!.run(ctx(outside.client, { picture_edits_enabled: true })))).code).toBe('not_in_plan');
    expect(outside.writes).toEqual([]);
    expect((await DESIGN_ACTIONS.designer_switch!.run(ctx(outside.client, { is_enabled: false }))).body).toEqual({ saved: true });
    const inside = svc({ data: { image_design: true } });
    expect((await DESIGN_ACTIONS.designer_switch!.run(ctx(inside.client, { is_enabled: true }))).body).toEqual({ saved: true });
  });
});
