// AI-24: the brochure designer's endpoint actions. Access: nothing is made without studio.brochure_make and
// nothing is released (so nothing sent) without studio.brochure_release; while the capability is off nothing
// runs; outside the plan nothing is queued. Fake clients only.
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth';
import { Refused, type StudioCtx } from './actions';

const cap = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../../config/runtimeBindings.js', async (orig) => {
  const real = await orig<typeof import('../../../config/runtimeBindings.js')>();
  return { ...real, studioBrochures: { ...real.studioBrochures, activation: { ...real.studioBrochures.activation, get enabled() { return cap.enabled; } } } };
});

const { BROCHURE_ACTIONS, blockedOf } = await import('./brochureActions');
const { studioHttp } = await import('./http');
const { studioBrochures } = await import('../../../config/runtimeBindings.js');

type Fake = { plan?: boolean; switched?: boolean; release?: string; brochure?: Record<string, unknown> | null; profile?: Record<string, unknown> | null; billing?: Record<string, unknown> | null };
function svc(o: Fake = {}) {
  const writes: unknown[] = [];
  const rpc = vi.fn(async (name: string) => {
    if (name === 'ai_worker_features_in_plan') return { data: { brochure_design: o.plan ?? true }, error: null };
    if (name === 'mos_brochure_release') return { data: o.release ?? 'released', error: null };
    if (name === 'app_company_profile_public') return { data: o.profile === undefined ? { support_phone: '050 000 1234', support_email: '' } : o.profile, error: null };
    return { data: null, error: null };
  });
  const chain = (table: string): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    const self = () => c;
    for (const k of ['select', 'eq', 'in', 'neq', 'is', 'not', 'order', 'limit']) c[k] = self;
    c.maybeSingle = async () => ({ data: table === 'mos_brochure_settings' ? { is_enabled: o.switched ?? true } : table === 'mos_brochures' ? (o.brochure ?? null) : table === 'app_ai_billing_settings' ? (o.billing ?? null) : null, error: null });
    c.single = async () => ({ data: { id: '00000000-0000-4000-8000-000000000001' }, error: null });
    c.then = (res: (v: unknown) => unknown) => res({ data: [], error: null });
    return c;
  };
  const from = vi.fn((table: string) => ({
    ...chain(table),
    insert: (row: unknown) => { writes.push([table, row]); return { ...chain(table), then: (res: (v: unknown) => unknown) => res({ error: null }) }; },
    update: (row: unknown) => { writes.push([table, row]); return chain(table); },
  }));
  return { client: { rpc, from, storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } } as unknown as SupabaseClient, writes, rpc };
}
const ctx = (client: SupabaseClient, body: Record<string, unknown> = {}) => ({ svc: client, user: client, body, actor: '00000000-0000-4000-8000-0000000000aa' }) as unknown as StudioCtx;
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as Refused; } throw new Error('not refused'); };
const id = '00000000-0000-4000-8000-0000000000bb';

describe('who may do what', () => {
  it('making needs studio.brochure_make; releasing, approving and the review list need studio.brochure_release', () => {
    const needs = Object.fromEntries(Object.entries(BROCHURE_ACTIONS).map(([k, a]) => [k, a.need[1]]));
    const release = ['brochure_release', 'brochure_unrelease', 'brochure_waiting', 'brochure_review_get', 'brochure_profile_approve', 'brochure_status'];
    for (const k of release) expect(needs[k], k).toBe('studio.brochure_release');
    for (const [k, key] of Object.entries(needs)) if (!release.includes(k)) expect(key, k).toBe('studio.brochure_make');
    for (const a of Object.values(BROCHURE_ACTIONS)) expect(a.need[0]).toBe('marketing');
  });

  it('the endpoint runs no make without the key, and no release (so no send) without the release key', async () => {
    const held = new Set(['studio.brochure_make']);
    const authorize = vi.fn(async (_req: Request, need: readonly [string, string]) => {
      if (!held.has(need[1])) throw new AuthError(403, 'Workspace permission required.');
      return { user: {} as SupabaseClient, authUid: 'auth-1' };
    });
    const post = (body: unknown) => new Request('https://app.test/api/marketing-studio', { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer t' } });
    const s = svc();
    const deps = { authorize, service: () => s.client, actorOf: async () => 'user-1' };
    expect((await studioHttp(post({ action: 'brochure_release', brochure_id: id }), deps)).status).toBe(403);
    expect(s.rpc).not.toHaveBeenCalledWith('mos_brochure_release', expect.anything());
    held.clear();
    expect((await studioHttp(post({ action: 'brochure_make', project_id: id }), deps)).status).toBe(403);
    expect(s.writes).toEqual([]);
  });
});

describe('while the capability is off', () => {
  it('ships off', () => { expect(studioBrochures.activation.enabled).toBe(false); });
  it('the overview says so and every other action refuses before anything is written', async () => {
    cap.enabled = false;
    const s = svc();
    expect((await BROCHURE_ACTIONS.brochure_overview!.run(ctx(s.client))).body).toMatchObject({ enabled: false });
    expect((await BROCHURE_ACTIONS.brochure_status!.run(ctx(s.client))).body).toEqual({ enabled: false, in_plan: null, switched_on: false });
    for (const [name, a] of Object.entries(BROCHURE_ACTIONS)) {
      if (name === 'brochure_overview' || name === 'brochure_status') continue;
      const e = await refusal(a.run(ctx(s.client, { project_id: id, brochure_id: id, profile_id: id, run_id: id, writing_type_id: id, id, file_ids: [id], source_ids: [id, id], budget_sar: 20 })));
      expect(e, name).toBeInstanceOf(Refused);
      expect(e.code, name).toBe('brochures_off');
    }
    expect(s.writes).toEqual([]);
  });
});

describe('when it is on', () => {
  it('refuses to queue outside the plan, in both languages, before anything is written', async () => {
    cap.enabled = true;
    for (const action of ['brochure_make', 'brochure_library_add', 'brochure_run_start', 'brochure_profile_build']) {
      const s = svc({ plan: false });
      const e = await refusal(BROCHURE_ACTIONS[action]!.run(ctx(s.client, { project_id: id, file_ids: [id], source_ids: [id, crypto.randomUUID()], budget_sar: 20, run_id: id, writing_type_id: id })));
      expect(e.code, action).toBe('not_in_plan');
      expect(e.ar).toBeTruthy();
      expect(s.writes, action).toEqual([]);
    }
    cap.enabled = false;
  });

  it('refuses while the company\'s switch is off', async () => {
    cap.enabled = true;
    const s = svc({ switched: false });
    expect((await refusal(BROCHURE_ACTIONS.brochure_make!.run(ctx(s.client, { project_id: id })))).code).toBe('brochures_off');
    expect(s.writes).toEqual([]);
    cap.enabled = false;
  });

  it('a make queues the brochure and its job, with the person who asked', async () => {
    cap.enabled = true;
    const s = svc();
    const r = await BROCHURE_ACTIONS.brochure_make!.run(ctx(s.client, { project_id: id, language: 'ar_en' }));
    expect(r.status).toBe(202);
    expect(s.writes[0]).toEqual(['mos_brochures', expect.objectContaining({ project_id: id, language: 'ar_en', requested_by_user_id: '00000000-0000-4000-8000-0000000000aa' })]);
    expect(s.writes[1]).toEqual(['mos_brochure_jobs', expect.objectContaining({ kind: 'brochure_make' })]);
    cap.enabled = false;
  });

  it('the switch and the plan are told to release-only people too (UI-2)', async () => {
    cap.enabled = true;
    expect((await BROCHURE_ACTIONS.brochure_status!.run(ctx(svc({ plan: false, switched: false }).client))).body).toEqual({ enabled: true, in_plan: false, switched_on: false });
    cap.enabled = false;
  });

  it('refuses a brochure, or a profile with a sample, at request time when the company profile has no contact line (W2)', async () => {
    cap.enabled = true;
    for (const profile of [null, { support_phone: ' ', support_email: '', address_ar: null }]) {
      const s = svc({ profile });
      const e = await refusal(BROCHURE_ACTIONS.brochure_make!.run(ctx(s.client, { project_id: id })));
      expect(e.code).toBe('no_contact');
      expect(e.ar).toContain('ملف الشركة');
      expect(e.message).toContain('Company profile');
      expect(s.writes).toEqual([]);
      const p = svc({ profile });
      expect((await refusal(BROCHURE_ACTIONS.brochure_profile_build!.run(ctx(p.client, { run_id: id, writing_type_id: id, project_id: id })))).code).toBe('no_contact');
      expect(p.writes).toEqual([]);
    }
    const o = svc({ profile: null });
    expect((await BROCHURE_ACTIONS.brochure_overview!.run(ctx(o.client))).body).toMatchObject({ has_contact: false });
    cap.enabled = false;
  });

  it('takes the reading\'s budget in riyals and stores the provider dollars (UI-4)', async () => {
    cap.enabled = true;
    const { budgetUsdOf } = await import('./brochureActions');
    const s = svc({ billing: { usd_to_sar: 3.75, margin_pct: 30 } });
    expect(await budgetUsdOf(s.client, 48.75)).toEqual({ usd: 10, maxSar: 975 });
    cap.enabled = false;
  });

  it('only the database\'s release lets a brochure leave, and a blocked one never does', async () => {
    cap.enabled = true;
    const ready = { plan: { maker: 1 }, issues: [] };
    const okS = svc({ brochure: ready });
    expect((await BROCHURE_ACTIONS.brochure_release!.run(ctx(okS.client, { brochure_id: id }))).body).toEqual({ released: true });
    expect(okS.rpc).toHaveBeenCalledWith('mos_brochure_release', { p_id: id, p_actor: '00000000-0000-4000-8000-0000000000aa' });
    expect((await refusal(BROCHURE_ACTIONS.brochure_release!.run(ctx(svc({ brochure: ready, release: 'blocked' }).client, { brochure_id: id })))).code).toBe('no_contact');
    expect((await refusal(BROCHURE_ACTIONS.brochure_release!.run(ctx(svc({ brochure: ready, release: 'not_ready' }).client, { brochure_id: id })))).code).toBe('not_ready');
    const old = svc({ brochure: { plan: null, issues: [] } });
    expect((await refusal(BROCHURE_ACTIONS.brochure_release!.run(ctx(old.client, { brochure_id: id })))).code).toBe('old_maker');
    expect(old.rpc).not.toHaveBeenCalledWith('mos_brochure_release', expect.anything());
    cap.enabled = false;
  });

  it('names why a made brochure may not be sent', () => {
    expect(blockedOf({ plan: { maker: 1 }, issues: [] })).toBeNull();
    expect(blockedOf({ plan: { maker: 1 }, issues: [{ kind: 'no_contact' }] })).toBe('no_contact');
    expect(blockedOf({ plan: null, issues: [] })).toBe('old_maker');
  });
});
