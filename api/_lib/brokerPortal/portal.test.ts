import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { brokerMessage, openFile, portalFailure, portalRead, portalSend, type PortalDb } from './portal';

const TOKEN = 'a'.repeat(44) + '1b2c';
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const P = '11111111-1111-4111-8111-111111111111';
const F1 = '22222222-2222-4222-8222-222222222222';
const F2 = '33333333-3333-4333-8333-333333333333';
const U1 = '44444444-4444-4444-8444-444444444444';

type Call = { name: string; args: { p_action?: string; p?: Record<string, unknown> } };
type Answer = (action: string, p: Record<string, unknown>) => { data?: unknown; error?: { message: string; code?: string } | null };

function fakeDb(answer: Answer, profile: unknown = { display_name_ar: 'شركة التجربة', display_name_en: 'Test Co', support_phone: '920000000', website: 'https://example.test' }) {
  const calls: Call[] = [];
  const signed: Array<{ bucket: string; path: string; ttl: number; options: unknown }> = [];
  const db = {
    rpc: async (name: string, args: Call['args'] = {}) => {
      calls.push({ name, args });
      if (name === 'app_company_profile_public') return profile instanceof Error ? { data: null, error: { message: profile.message } } : { data: profile, error: null };
      const out = answer(String(args.p_action), args.p ?? {});
      return { data: out.data ?? null, error: out.error ?? null };
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number, options?: unknown) => {
          signed.push({ bucket, path, ttl, options });
          return { data: { signedUrl: `https://storage.test/${path}` }, error: null };
        },
      }),
    },
  } as unknown as PortalDb;
  return { db, calls, signed };
}

const card = { id: P, name: 'Project', available_units: 2, unit_count: 2, cover: { id: F1, bucket: 'b', path: 'p/f1' }, location: { district: { ar: 'حي', en: 'District' } },
  unit_types: [{ ar: 'فيلا', en: 'Villa' }], available_price_range: { min: 1500000, max: 2000000 }, handover_date: '2027-06-30' };
const json = async (res: Response) => (await res.json()) as Record<string, any>;

describe('broker portal reads', () => {
  it('refuses a malformed token before asking the database, and sends only its hash', async () => {
    const { db, calls } = fakeDb(() => ({ data: { state: 'gone' } }));
    expect((await portalRead(db, { token: 'short', action: 'overview' })).status).toBe(404);
    expect(calls).toHaveLength(0);
    await portalRead(db, { token: TOKEN, action: 'overview' });
    expect(calls[0]!.args.p).toEqual({ token_hash: HASH });
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
  });

  it('answers the same 404 for anything that does not open', async () => {
    const { db } = fakeDb(() => ({ data: { state: 'gone' } }));
    for (const body of [{ action: 'overview' }, { action: 'project', projectId: P }, { action: 'library' }, { action: 'sign', fileIds: [F1] }]) {
      const res = await portalRead(db, { token: TOKEN, ...body });
      expect(res.status).toBe(404);
      expect(await json(res)).toEqual({ error: 'link not available' });
    }
  });

  it('shapes the overview for the page, with the company\'s name and no storage address', async () => {
    const { db } = fakeDb(() => ({ data: { broker: { name: 'B' }, link: { label: null }, projects: [card] } }));
    const body = await json(await portalRead(db, { token: TOKEN, action: 'overview' }));
    expect(body.portal).toEqual({ title_ar: 'شركة التجربة', title_en: 'Test Co' });
    expect(body.developer).toEqual({ name: 'شركة التجربة', phone: '920000000', website: 'https://example.test' });
    expect(body.can_send).toBe(false);
    expect(body.projects[0].cover).toBe(`/api/broker-portal?t=${TOKEN}&f=${F1}&v=cover`);
    expect(JSON.stringify(body)).not.toContain('p/f1');
  });

  it('still opens when the company profile cannot be read, with no name rather than a guessed one', async () => {
    const { db } = fakeDb(() => ({ data: { broker: { name: 'B' }, link: {}, projects: [] } }), new Error('down'));
    const body = await json(await portalRead(db, { token: TOKEN, action: 'overview' }));
    expect(body.portal).toEqual({ title_ar: null, title_en: null });
  });

  it('gives each file of a project three addresses on our route', async () => {
    const files = [{ id: F1, kind: 'image', bucket: 'b', path: 'p/f1' }, { id: F2, kind: 'pdf', bucket: 'b', path: 'p/f2' }];
    const { db, calls } = fakeDb(() => ({ data: { project: card, units: [{ id: U1 }], files } }));
    expect((await portalRead(db, { token: TOKEN, action: 'project', projectId: 'nope' })).status).toBe(400);
    const body = await json(await portalRead(db, { token: TOKEN, action: 'project', projectId: P }));
    expect(calls.at(-1)!.args.p).toEqual({ token_hash: HASH, project_id: P });
    expect(body.files[0]).toMatchObject({ url: `/api/broker-portal?t=${TOKEN}&f=${F1}&v=full`, thumb: `/api/broker-portal?t=${TOKEN}&f=${F1}&v=thumb`, download: `/api/broker-portal?t=${TOKEN}&f=${F1}&v=download` });
    expect(body.files[1].thumb).toBeNull();
    expect(body.hosted_videos).toEqual([]);
  });

  it('signs only what the database allows, at most 60, valid ids only', async () => {
    const ids = [F1, F2, 'junk', ...Array.from({ length: 70 }, (_, i) => `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`)];
    const { db, calls } = fakeDb(() => ({ data: { file_ids: [F1] } }));
    const body = await json(await portalRead(db, { token: TOKEN, action: 'sign', fileIds: ids }));
    const asked = calls[0]!.args.p!.file_ids as string[];
    expect(asked).toHaveLength(60);
    expect(asked).not.toContain('junk');
    expect(Object.keys(body.urls)).toEqual([F1]);
    expect((await portalRead(db, { token: TOKEN, action: 'sign', fileIds: 'x' })).status).toBe(400);
  });

  it('opens one file at a time, asking the database each time', async () => {
    const { db, calls, signed } = fakeDb((action, p) => (p.file_id === F1 ? { data: { bucket: 'b', path: 'p/f1.jpg', name: 'Photo', kind: 'image' } } : { data: { state: 'gone' } }));
    const ok = await openFile(db, new URL(`https://app.test/api/broker-portal?t=${TOKEN}&f=${F1}&v=thumb`));
    expect(ok.status).toBe(302);
    expect(signed[0]).toMatchObject({ path: 'p/f1.jpg', ttl: 60 });
    expect(calls[0]!.args.p).toEqual({ token_hash: HASH, file_id: F1, variant: 'thumb' });
    expect((await openFile(db, new URL(`https://app.test/api/broker-portal?t=${TOKEN}&f=${F2}`))).status).toBe(404);
    const before = calls.length;
    expect((await openFile(db, new URL('https://app.test/api/broker-portal?t=bad&f=x'))).status).toBe(404);
    expect(calls.length).toBe(before);
  });
});

describe('what a broker does', () => {
  it('builds the broker\'s own message with tracked links on this company\'s address', async () => {
    let made = '';
    const { db } = fakeDb((action, p) => {
      made = String(p.token);
      return { data: { ok: true, token: p.token, sections: ['photos', 'units'], project: card } };
    });
    const body = await json(await portalSend(db, { token: TOKEN, action: 'message', projectId: P }, 'https://co.app.test'));
    expect(made).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(body.tracked).toBe(true);
    expect(body.message.en).toContain(`https://co.app.test/v/${made}/photos`);
    expect(body.message.en).toContain('Prices from');
    expect(body.message.ar).toContain('الوحدات المتاحة');
  });

  it('gives the message without links when the hour\'s links are used up', async () => {
    const { db } = fakeDb(() => ({ data: { ok: false, reason: 'rate' } }));
    const body = await json(await portalSend(db, { token: TOKEN, action: 'message', projectId: P }, 'https://co.app.test'));
    expect(body).toMatchObject({ message: null, tracked: false, reason: 'rate' });
  });

  it('makes a unit page and refuses one outside the mandate', async () => {
    const ok = fakeDb((a, p) => ({ data: { ok: true, token: p.token } }));
    const body = await json(await portalSend(ok.db, { token: TOKEN, action: 'unit-link', projectId: P, unitId: U1 }, 'https://co.app.test'));
    expect(body.url).toMatch(/^https:\/\/co\.app\.test\/v\/[A-Za-z0-9]{12}$/);
    const no = fakeDb(() => ({ data: { state: 'gone' } }));
    expect((await portalSend(no.db, { token: TOKEN, action: 'unit-link', projectId: P, unitId: U1 }, 'https://co.app.test')).status).toBe(404);
    expect((await portalSend(ok.db, { token: TOKEN, action: 'unit-link', projectId: P }, 'https://co.app.test')).status).toBe(400);
  });

  it('never sends from the company\'s line, and records that the broker tried', async () => {
    const { db, calls } = fakeDb(() => ({ data: { recorded: true } }));
    const body = await json(await portalSend(db, { token: TOKEN, action: 'send', projectId: P, clientPhone: '0500000000' }, 'https://co.app.test'));
    expect(body).toEqual({ ok: false, reason: 'sending_off' });
    expect(calls[0]!.args).toMatchObject({ p_action: 'event', p: { event: 'send_refused', project_id: P } });
  });

  it('files a registration request and passes on the database\'s refusals in plain words', async () => {
    const ok = fakeDb(() => ({ data: { ok: true, status: 'pending' } }));
    expect(await json(await portalSend(ok.db, { token: TOKEN, action: 'register', projectId: P, clientName: 'C', clientPhone: '05' }, 'x'))).toEqual({ ok: true, status: 'pending' });
    const bad = fakeDb(() => ({ error: { message: "client_phone: Write a valid phone number", code: 'WS422' } }));
    try {
      await portalSend(bad.db, { token: TOKEN, action: 'register', projectId: P }, 'x');
      throw new Error('should refuse');
    } catch (e) {
      const res = portalFailure(e, 'test');
      expect(res.status).toBe(422);
      expect(await json(res)).toEqual({ error: 'Write a valid phone number', code: 'client_phone' });
    }
    const busy = fakeDb(() => ({ error: { message: 'rate: Too many requests today; try again tomorrow', code: 'WS429' } }));
    await expect(portalSend(busy.db, { token: TOKEN, action: 'register', projectId: P }, 'x')).rejects.toMatchObject({ status: 429 });
    const broken = fakeDb(() => ({ error: { message: 'relation does not exist', code: '42P01' } }));
    try { await portalSend(broken.db, { token: TOKEN, action: 'register', projectId: P }, 'x'); } catch (e) {
      const res = portalFailure(e, 'test');
      expect(res.status).toBe(500);
      expect(await json(res)).toEqual({ error: 'temporarily unavailable' });
    }
  });

  it('writes no price when the mandate does not share prices', () => {
    const text = brokerMessage({ ...card, available_price_range: null }, {}, 'en');
    expect(text).not.toContain('Prices');
    expect(text).toContain('Project');
    expect(text).toContain('Villa');
  });
});
