import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth';
import { Refused, STUDIO_ACTIONS } from './actions';
import { studioHttp, type StudioDeps } from './http';

const post = (body: unknown, url = 'https://app.test/api/marketing-studio') => new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer t' } });

function deps(patch: Partial<StudioDeps> = {}) {
  const authorize = vi.fn(async () => ({ user: {} as SupabaseClient, authUid: 'auth-1' }));
  const run = vi.fn(async () => ({ status: 202, body: { queued: true } }));
  return { run, authorize, deps: { authorize, service: () => ({}) as SupabaseClient, actorOf: async () => 'user-1', actions: { go: { need: ['marketing', 'studio.make'], run } }, ...patch } as Partial<StudioDeps> };
}

describe('the Studio endpoint', () => {
  it('checks the action\'s own permission before running it', async () => {
    const d = deps();
    const r = await studioHttp(post({ action: 'go', x: 1 }), d.deps);
    expect(r.status).toBe(202);
    expect(d.authorize).toHaveBeenCalledWith(expect.any(Request), ['marketing', 'studio.make']);
    expect(d.run).toHaveBeenCalledWith(expect.objectContaining({ actor: 'user-1', body: { action: 'go', x: 1 } }));
  });
  it('runs nothing for someone without it', async () => {
    const d = deps({ authorize: async () => { throw new AuthError(403, 'Workspace permission required.'); } });
    const r = await studioHttp(post({ action: 'go' }), d.deps);
    expect(r.status).toBe(403);
    expect(d.run).not.toHaveBeenCalled();
  });
  it('refuses anything but a known action', async () => {
    const d = deps();
    expect((await studioHttp(new Request('https://app.test/api/marketing-studio'), d.deps)).status).toBe(405);
    expect((await studioHttp(post({ action: 'nope' }), d.deps)).status).toBe(400);
    expect((await studioHttp(post({ action: 'constructor' }), d.deps)).status).toBe(400);
    expect((await studioHttp(post({ action: 'go' }, 'https://app.test/api/marketing-studio?x=1'), d.deps)).status).toBe(400);
    expect((await studioHttp(new Request('https://app.test/api/marketing-studio', { method: 'POST', body: 'not json' }), d.deps)).status).toBe(400);
    expect(d.run).not.toHaveBeenCalled();
  });
  it('tells the person why, in both languages, and hides anything unexpected', async () => {
    const refused = deps({ actions: { go: { need: ['marketing', 'studio.make'], run: async () => { throw new Refused(409, 'writer_off', 'غير مفعّل', 'Not on.'); } } } });
    const r = await studioHttp(post({ action: 'go' }), refused.deps);
    expect(r.status).toBe(409);
    await expect(r.json()).resolves.toEqual({ error: 'Not on.', error_ar: 'غير مفعّل', code: 'writer_off' });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = deps({ actions: { go: { need: ['marketing', 'studio.make'], run: async () => { throw new Error('secret detail'); } } } });
    const b = await studioHttp(post({ action: 'go' }), broken.deps);
    expect(b.status).toBe(500);
    expect(await b.text()).not.toContain('secret detail');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('what each action needs', () => {
  const need = (action: string) => STUDIO_ACTIONS[action]?.need.join('.');
  it('approving is its own permission', () => {
    for (const a of ['profile_approve', 'card_approve', 'card_reopen']) expect(need(a), a).toBe('marketing.studio.approve');
  });
  it('making covers the rest of the writing', () => {
    for (const a of ['posts_add', 'posts_import', 'post_delete', 'run_start', 'run_cancel', 'type_update', 'type_merge', 'profiles_build', 'profile_save', 'profile_samples', 'profile_lifecycle', 'card_create', 'card_brief', 'card_write', 'card_words', 'card_archive', 'card_send']) {
      expect(need(a), a).toBe('marketing.studio.make');
    }
  });
  it('the default profile is Brand\'s, and the switch is the AI manager\'s', () => {
    expect(need('default_profile')).toBe('marketing.studio.brand');
    expect(need('writer_switch')).toBe('technical.ai.manage');
  });
  it('no action is left without a permission', () => {
    for (const [name, a] of Object.entries(STUDIO_ACTIONS)) expect(a.need, name).toHaveLength(2);
  });
});

/** A company's database that holds only its writer switch; anything else it is asked for fails the test. */
const company = (is_enabled: boolean) => {
  const asked: string[] = [];
  const row = { select: () => row, eq: () => row, maybeSingle: async () => ({ data: { is_enabled, default_profile_id: null }, error: null }) };
  return { asked, svc: { from: (table: string) => { asked.push(table); if (table !== 'mos_writing_settings') throw new Error(`asked for ${table}`); return row; } } as unknown as SupabaseClient };
};

describe('with the company\'s own writer switch off', () => {
  const { svc, asked } = company(false);
  const ctx = { svc, user: {} as SupabaseClient, actor: 'user-1', body: { card_id: '00000000-0000-4000-8000-000000000001', run_id: '00000000-0000-4000-8000-000000000002', profile_id: '00000000-0000-4000-8000-000000000003', project_id: '00000000-0000-4000-8000-000000000004' } };
  it.each(['run_start', 'profiles_build', 'profile_samples', 'card_write'])('%s queues nothing', async (action) => {
    await expect(STUDIO_ACTIONS[action]!.run(ctx)).rejects.toMatchObject({ code: 'writer_off', status: 409 });
    expect(new Set(asked)).toEqual(new Set(['mos_writing_settings']));
  });
  it('and only with it on does the action go further', async () => {
    await expect(STUDIO_ACTIONS.card_write!.run({ ...ctx, svc: company(true).svc })).rejects.toThrow(/asked for/);
  });
});
