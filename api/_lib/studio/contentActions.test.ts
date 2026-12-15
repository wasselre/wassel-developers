// The Content section's endpoint actions (docs/marketing/content.md): packages, prepared updates, the client guard and
// the writer's client style. Fake clients only.
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Refused, STUDIO_ACTIONS, type StudioCtx } from './actions';
import { CONTENT_ACTIONS, changeNote, cleanParts } from './contentActions';
import { clientRefs, studioHttp } from './http';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROJECT = ID(1); const CLIENT = ID(2); const STYLE = ID(3);

/** A database that records writes and answers reads from `rows` by table. */
function fakeDb(rows: Record<string, Record<string, unknown> | null> = {}, rpc: Record<string, unknown> = {}) {
  const writes: [string, string, unknown][] = [];
  const chain = (table: string, result: () => unknown): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    for (const k of ['select', 'eq', 'in', 'neq', 'is', 'order', 'limit']) c[k] = () => c;
    c.maybeSingle = async () => ({ data: result(), error: null });
    c.single = async () => ({ data: result(), error: null });
    c.then = (res: (v: unknown) => unknown) => res({ data: [{ id: ID(99) }], error: null });
    return c;
  };
  const client = {
    rpc: vi.fn(async (name: string) => ({ data: rpc[name] ?? null, error: null })),
    from: vi.fn((table: string) => ({
      ...chain(table, () => rows[table] ?? null),
      insert: (row: Record<string, unknown>) => { writes.push(['insert', table, row]); return chain(table, () => ({ ...(rows[table] ?? {}), ...row, id: ID(50 + writes.length) })); },
      update: (row: unknown) => { writes.push(['update', table, row]); return chain(table, () => rows[table] ?? null); },
    })),
  } as unknown as SupabaseClient;
  return { client, writes };
}
const ctx = (svc: SupabaseClient, user: SupabaseClient, body: Record<string, unknown>) => ({ svc, user, actor: ID(9), body }) as StudioCtx;
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as Refused; } throw new Error('not refused'); };

describe('what a package asks for', () => {
  it('a design always comes with its words, in a fixed order', () => {
    expect(cleanParts(['brochure', 'design'])).toEqual(['text', 'design', 'brochure']);
    expect(cleanParts(['nonsense'])).toEqual([]);
  });

  it('spells out the change for the writer in Arabic, with the old and new price', () => {
    expect(changeNote({ reason: 'price_changed', unit_type: '', changes: [{ before: { total_price: 1500000 }, after: { total_price: 1450000 } }] }))
      .toBe('تغيّر سعر وحدة في المشروع من 1,500,000 إلى 1,450,000 ريال. حدّث المادة على أسعار المشروع الحالية، ولا تذكر السعر القديم.');
    expect(changeNote({ reason: 'type_sold_out', unit_type: 'فيلا', changes: [] })).toContain('نفدت وحدات «فيلا»');
  });
});

describe('the endpoint checks the caller\'s clients before it writes as the service role', () => {
  it('collects every record and project an action names', () => {
    const r = clientRefs('design_create', { card_id: ID(1), profile_id: ID(2), project_id: ID(3), brief: { writing_profile_id: ID(4) }, junk: ID(5) });
    expect(r.refs).toEqual({ mos_writing_cards: [ID(1)], mos_design_profiles: [ID(2)], mos_writing_profiles: [ID(4)] });
    expect(r.project).toBe(ID(3));
    expect(clientRefs('brochure_profile_get', { profile_id: ID(2) }).refs).toEqual({ mos_brochure_profiles: [ID(2)] });
  });

  it('refuses another client\'s record and runs nothing', async () => {
    const run = vi.fn();
    const user = fakeDb({}, { app_mkt_refs_visible: false }).client;
    const res = await studioHttp(new Request('https://app.test/api/marketing-studio', { method: 'POST', body: JSON.stringify({ action: 'go', card_id: ID(1) }) }), {
      authorize: async () => ({ user, authUid: 'a' }), service: () => fakeDb().client, actorOf: async () => ID(9),
      actions: { go: { need: ['marketing', 'studio.make'], run } },
    });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('mkt_client_denied');
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a project of a client the caller does not see', async () => {
    const user = { rpc: async () => ({ data: null, error: { message: 'mkt_client_denied: You are not assigned to this client' } }) } as unknown as SupabaseClient;
    const res = await studioHttp(new Request('https://app.test/api/marketing-studio', { method: 'POST', body: JSON.stringify({ action: 'go', project_id: PROJECT }) }), {
      authorize: async () => ({ user, authUid: 'a' }), service: () => fakeDb().client, actorOf: async () => ID(9),
      actions: { go: { need: ['marketing', 'studio.make'], run: vi.fn() } },
    });
    expect(res.status).toBe(403);
  });
});

describe('the writer writes in the project\'s client\'s own style', () => {
  it('a new card starts in the client\'s default style, not the company-wide one', async () => {
    const svc = fakeDb({ mos_writing_settings: { is_enabled: true, default_profile_id: ID(77) } });
    const user = fakeDb({}, { app_mkt_content_target: { client_id: CLIENT, writing: STYLE, design: null, brochure: null } }).client;
    await STUDIO_ACTIONS.card_create!.run(ctx(svc.client, user, { project_id: PROJECT }));
    const card = svc.writes.find(([op, t]) => op === 'insert' && t === 'mos_writing_cards')![2] as { brief: { writing_profile_id: string } };
    expect(card.brief.writing_profile_id).toBe(STYLE);
  });

  it('a client with no default leaves the style for the person to choose', async () => {
    const svc = fakeDb({ mos_writing_settings: { is_enabled: true, default_profile_id: ID(77) } });
    const user = fakeDb({}, { app_mkt_content_target: { client_id: CLIENT, writing: null, design: null, brochure: null } }).client;
    await STUDIO_ACTIONS.card_create!.run(ctx(svc.client, user, { project_id: PROJECT }));
    const card = svc.writes.find(([op, t]) => op === 'insert' && t === 'mos_writing_cards')![2] as { brief: { writing_profile_id: string | null } };
    expect(card.brief.writing_profile_id).toBeNull();
  });
});

describe('one request gives a package', () => {
  const target = { app_mkt_content_target: { client_id: CLIENT, project_name: 'P', writing: STYLE, design: null, brochure: null }, app_authorize: true };

  it('needs a title, a part and, for words, a goal', async () => {
    const user = fakeDb({}, target).client;
    expect((await refusal(CONTENT_ACTIONS.package_create!.run(ctx(fakeDb().client, user, { project_id: PROJECT, parts: ['text'] })))).code).toBe('no_title');
    expect((await refusal(CONTENT_ACTIONS.package_create!.run(ctx(fakeDb().client, user, { project_id: PROJECT, title: 'Launch', parts: [] })))).code).toBe('no_parts');
    expect((await refusal(CONTENT_ACTIONS.package_create!.run(ctx(fakeDb().client, user, { project_id: PROJECT, title: 'Launch', parts: ['text'] })))).code).toBe('no_goal');
  });

  it('starts the words in the client\'s style and says plainly what waits: the writer is off, the design comes after the words', async () => {
    const svc = fakeDb({ app_mkt_packages: { project_id: PROJECT, parts: ['text', 'design'], goals: ['price'], title: 'Launch', purpose: 'paid', writing_profile_id: STYLE },
      mos_writing_cards: { step: 'brief', brief: { goals: ['price'], writing_profile_id: STYLE } }, mos_writing_settings: { is_enabled: false, default_profile_id: null },
      mos_writing_profiles: { status: 'approved' } });
    const r = await CONTENT_ACTIONS.package_create!.run(ctx(svc.client, fakeDb({}, target).client, { project_id: PROJECT, title: 'Launch', parts: ['design'], goals: ['price', 'nonsense'] }));
    expect(r.status).toBe(201);
    const pkg = svc.writes.find(([op, t]) => op === 'insert' && t === 'app_mkt_packages')![2] as Record<string, unknown>;
    expect(pkg).toMatchObject({ parts: ['text', 'design'], goals: ['price'], writing_profile_id: STYLE, mkt_client_id: CLIENT });
    const attention = (r.body as { attention: { part: string; code: string; ar: string }[] }).attention;
    expect(attention.map((a) => `${a.part}:${a.code}`)).toEqual(['text:writer_off', 'design:words_first']);
    expect(attention[0]!.ar).toMatch(/الكاتب غير مفعّل/);
    expect(svc.writes.some(([op, t]) => op === 'insert' && t === 'mos_writing_jobs')).toBe(false);
  });
});

describe('a package never opens a part to someone without its own key', () => {
  it('the words wait for a writer when the caller holds only the package key, and nothing is written', async () => {
    const svc = fakeDb({ app_mkt_packages: { project_id: PROJECT, parts: ['text'], goals: ['price'], title: 'Launch', purpose: 'paid', writing_profile_id: STYLE },
      mos_writing_settings: { is_enabled: true, default_profile_id: null }, mos_writing_profiles: { status: 'approved' } });
    const user = fakeDb({}, { app_mkt_content_target: { client_id: CLIENT, project_name: 'P', writing: STYLE, design: null, brochure: null }, app_authorize: false }).client;
    const r = await CONTENT_ACTIONS.package_create!.run(ctx(svc.client, user, { project_id: PROJECT, title: 'Launch', parts: ['text'], goals: ['price'] }));
    const attention = (r.body as { attention: { part: string; code: string; ar: string }[] }).attention;
    expect(attention.map((a) => `${a.part}:${a.code}`)).toEqual(['text:needs_maker']);
    expect(attention[0]!.ar).toMatch(/كاتب/);
    expect(svc.writes.some(([op, t]) => op === 'insert' && (t === 'mos_writing_cards' || t === 'mos_writing_jobs'))).toBe(false);
  });
});

describe('choosing a style', () => {
  it('saves the style and starts no AI work: that waits for the person\'s own press, after the cost', async () => {
    const svc = fakeDb({ app_mkt_packages: { id: ID(7), project_id: PROJECT, parts: ['text', 'design'], goals: ['price'], title: 'Launch', purpose: 'paid', card_id: null, attention: null },
      mos_design_profiles: { status: 'approved' }, mos_writing_settings: { is_enabled: true, default_profile_id: null } });
    const user = fakeDb({}, { app_authorize: true }).client;
    const r = await CONTENT_ACTIONS.package_advance!.run(ctx(svc.client, user, { package_id: ID(7), design_profile_id: STYLE }));
    expect(r.status).toBe(200);
    expect(svc.writes).toContainEqual(['update', 'app_mkt_packages', expect.objectContaining({ design_profile_id: STYLE })]);
    expect(svc.writes.some(([op, t]) => op === 'insert')).toBe(false);
  });
});

describe('an outdated material', () => {
  it('"still holds" on a post goes through the post\'s own facts check', async () => {
    const svc = fakeDb({ app_mkt_material_flags: { id: ID(5), project_id: PROJECT, material_kind: 'post', material_id: ID(6), reason: 'price_changed', unit_type: '', state: 'open', changes: [] } });
    const user = fakeDb({}, { app_mkt_flag_post_confirm: 'still_true' });
    const r = await CONTENT_ACTIONS.flag_decide!.run(ctx(svc.client, user.client, { flag_id: ID(5), decision: 'still_true', note: 'السعر لا يظهر' }));
    expect(r.body).toEqual({ state: 'still_true' });
    expect(user.client.rpc).toHaveBeenCalledWith('app_mkt_flag_post_confirm', { p_flag: ID(5), p_note: 'السعر لا يظهر' });
    expect(svc.writes.some(([op, t]) => op === 'update' && t === 'app_mkt_material_flags')).toBe(false);
  });

  it('an update of a material with no saved goal asks for one', async () => {
    const svc = fakeDb({
      app_mkt_material_flags: { id: ID(5), project_id: PROJECT, material_kind: 'campaign', material_id: ID(6), reason: 'price_changed', unit_type: '', state: 'open', changes: [] },
      mos_campaigns: { name: 'Summer', project_id: PROJECT, purpose: 'paid' },
    });
    const user = fakeDb({}, { app_mkt_content_target: { client_id: CLIENT, writing: STYLE, design: null, brochure: null }, app_authorize: true }).client;
    expect((await refusal(CONTENT_ACTIONS.flag_prepare!.run(ctx(svc.client, user, { flag_id: ID(5) })))).code).toBe('no_goal');
  });

  it('a warning someone already answered is not prepared twice', async () => {
    const svc = fakeDb({ app_mkt_material_flags: { id: ID(5), project_id: PROJECT, material_kind: 'words', material_id: ID(6), reason: 'price_changed', unit_type: '', state: 'preparing', changes: [] } });
    expect((await refusal(CONTENT_ACTIONS.flag_prepare!.run(ctx(svc.client, fakeDb().client, { flag_id: ID(5) })))).code).toBe('flag_closed');
  });

  it('"still holds" needs the reason', async () => {
    const svc = fakeDb({ app_mkt_material_flags: { id: ID(5), project_id: PROJECT, material_kind: 'words', material_id: ID(6), reason: 'price_changed', unit_type: '', state: 'open', changes: [] } });
    expect((await refusal(CONTENT_ACTIONS.flag_decide!.run(ctx(svc.client, fakeDb().client, { flag_id: ID(5), decision: 'still_true' })))).code).toBe('note_required');
    const r = await CONTENT_ACTIONS.flag_decide!.run(ctx(svc.client, fakeDb().client, { flag_id: ID(5), decision: 'still_true', note: 'السعر لا يظهر في التصميم' }));
    expect(r.body).toEqual({ state: 'still_true' });
  });

  it('prepares the update as a package that remakes the words with the change spelled out', async () => {
    const svc = fakeDb({
      app_mkt_material_flags: { id: ID(5), project_id: PROJECT, material_kind: 'words', material_id: ID(6), reason: 'price_changed', unit_type: '', state: 'open',
        changes: [{ before: { total_price: 900000 }, after: { total_price: 850000 } }] },
      mos_writing_cards: { brief: { goals: ['price'], focus: 'Garden villas', writing_profile_id: STYLE }, purpose: 'organic', step: 'brief' },
      app_mkt_packages: { project_id: PROJECT, parts: ['text'], goals: ['price'], title: 'x', purpose: 'organic' },
      mos_writing_settings: { is_enabled: false, default_profile_id: null },
    });
    const r = await CONTENT_ACTIONS.flag_prepare!.run(ctx(svc.client, fakeDb({}, { app_mkt_content_target: { client_id: CLIENT, writing: null, design: null, brochure: null }, app_authorize: true }).client, { flag_id: ID(5) }));
    expect(r.status).toBe(201);
    const pkg = svc.writes.find(([op, t]) => op === 'insert' && t === 'app_mkt_packages')![2] as Record<string, unknown>;
    expect(pkg).toMatchObject({ parts: ['text'], purpose: 'organic', writing_profile_id: STYLE, title: 'تحديث: Garden villas' });
    expect((pkg.replaces as { note: string }).note).toContain('من 900,000 إلى 850,000');
    expect(svc.writes).toContainEqual(['update', 'app_mkt_material_flags', expect.objectContaining({ state: 'preparing' })]);
  });
});
