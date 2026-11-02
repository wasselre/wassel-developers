import { describe, expect, it } from 'vitest';
import { linkRead, mintLink, openLinkFile, type LinkDb } from './page';

const T = 'RepTok000001';
const F1 = '22222222-2222-4222-8222-222222222222';
const U1 = '44444444-4444-4444-8444-444444444444';
const P = '11111111-1111-4111-8111-111111111111';

type Answer = (action: string, p: Record<string, unknown>) => unknown;
function fakeDb(answer: Answer) {
  const calls: Array<{ action: string; p: Record<string, unknown> }> = [];
  const signed: Array<{ path: string; ttl: number; options: unknown }> = [];
  const db = {
    rpc: async (_name: string, args: { p_action: string; p: Record<string, unknown> }) => {
      calls.push({ action: args.p_action, p: args.p });
      return { data: answer(args.p_action, args.p), error: null };
    },
    storage: { from: () => ({ createSignedUrl: async (path: string, ttl: number, options?: unknown) => { signed.push({ path, ttl, options }); return { data: { signedUrl: `https://s.test/${path}` }, error: null }; } }) },
  } as unknown as LinkDb;
  return { db, calls, signed };
}
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const head = { name: 'Project', district: 'District', city: 'City', readiness: 'off_plan', handover_date: null, price_from: 1, price_to: 2, cover: { id: F1, bucket: 'b', path: 'p/f1' } };

describe('tracked link pages', () => {
  it('refuses a malformed token before asking the database', async () => {
    const { db, calls } = fakeDb(() => ({}));
    expect((await linkRead(db, { token: 'no!', action: 'page' })).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('turns the photos, videos, brochure and cover into addresses on our route', async () => {
    const { db, calls } = fakeDb(() => ({ kind: 'project', project: head, sections: ['photos', 'videos', 'brochure'], section: 'photos',
      photos: [{ id: F1, bucket: 'b', path: 'p/f1' }], videos: [{ id: F1, bucket: 'b', path: 'v', duration: 60, title: 'Walk' }], brochure: { id: F1, bucket: 'b', path: 'x', name: 'Brochure' } }));
    const body = await json(await linkRead(db, { token: T, action: 'page', section: 'photos', lang: 'en' }));
    expect(calls[0]).toEqual({ action: 'page', p: { token: T, section: 'photos', lang: 'en' } });
    expect(body.project.cover_url).toBe(`/api/tracked-link?t=${T}&f=${F1}&v=cover`);
    expect(body.project).not.toHaveProperty('cover');
    expect(body.photos).toEqual([{ id: F1, thumb: `/api/tracked-link?t=${T}&f=${F1}&v=thumb`, url: `/api/tracked-link?t=${T}&f=${F1}&v=full` }]);
    expect(body.videos[0]).toEqual({ id: F1, url: `/api/tracked-link?t=${T}&f=${F1}&v=full`, duration: 60, title: 'Walk' });
    expect(body.brochure).toEqual({ id: F1, url: `/api/tracked-link?t=${T}&f=${F1}&v=full`, name: 'Brochure' });
    expect(JSON.stringify(body)).not.toMatch(/"(bucket|path)"/);
  });

  it('shows a unit\'s page with its plan address, and answers 404 when the link is gone', async () => {
    const unit = { id: U1, code: 'A1', plan: { id: F1, bucket: 'b', path: 'plan' } };
    const { db } = fakeDb(() => ({ kind: 'unit', project: head, unit }));
    const body = await json(await linkRead(db, { token: T, action: 'page' }));
    expect(body.unit).toEqual({ id: U1, code: 'A1', plan_url: `/api/tracked-link?t=${T}&f=${F1}&v=full` });
    const gone = fakeDb(() => ({ state: 'gone' }));
    expect((await linkRead(gone.db, { token: T, action: 'page' })).status).toBe(404);
    expect((await linkRead(gone.db, { token: T, action: 'unit', unitId: U1 })).status).toBe(404);
    expect((await linkRead(gone.db, { token: T, action: 'unit', unitId: 'x' })).status).toBe(400);
  });

  it('passes at most 40 events a call to the database, which validates them', async () => {
    const { db, calls } = fakeDb(() => ({ recorded: 40 }));
    const events = Array.from({ length: 55 }, () => ({ kind: 'view', section: 'photos' }));
    expect(await json(await linkRead(db, { token: T, action: 'track', session: 'visit-123456', events }))).toEqual({ recorded: 40 });
    expect((calls[0]!.p.events as unknown[]).length).toBe(40);
  });

  it('opens a file only when the database allows it now', async () => {
    const { db, signed } = fakeDb((a, p) => (p.file_id === F1 ? { bucket: 'b', path: 'p/f1' } : { state: 'gone' }));
    const res = await openLinkFile(db, new URL(`https://x.test/api/tracked-link?t=${T}&f=${F1}&v=thumb`));
    expect(res.status).toBe(302);
    expect(signed[0]).toMatchObject({ path: 'p/f1', ttl: 60, options: { transform: { width: 640, height: 640, resize: 'contain', quality: 70 } } });
    expect((await openLinkFile(db, new URL(`https://x.test/api/tracked-link?t=${T}&f=33333333-3333-4333-8333-333333333333`))).status).toBe(404);
    expect((await openLinkFile(db, new URL('https://x.test/api/tracked-link?t=bad!&f=x'))).status).toBe(404);
  });
});

describe('making a link for a conversation', () => {
  const input = { token: 'NewTok123456', projectId: P, unitId: null, unitIds: [], focus: 'project' as const, chatWid: '966500000001@c.us',
    conversationRecordId: U1, sentVia: 'rep' as const, userId: 'me', lang: 'ar' as const };

  it('builds the links and the block a project message carries', async () => {
    const { db, calls } = fakeDb(() => ({ token: 'NewTok123456', sections: ['photos', 'units'], cover_file_id: F1 }));
    const body = await json(await mintLink(db, input, 'https://co.app.test'));
    expect(calls[0]!.p).toMatchObject({ token: 'NewTok123456', project_id: P, sent_via: 'rep', user_id: 'me', conversation_record_id: U1 });
    expect(body.urls).toEqual({ photos: 'https://co.app.test/v/NewTok123456/photos', units: 'https://co.app.test/v/NewTok123456/units' });
    expect(body.block).toBe('📸 الصور: https://co.app.test/v/NewTok123456/photos\n🏠 الوحدات المتاحة: https://co.app.test/v/NewTok123456/units');
    expect(body.unitUrl).toBeNull();
    expect(body.coverFileId).toBe(F1);
  });

  it('gives a unit link one address and no block, and passes on the database\'s refusal', async () => {
    const { db } = fakeDb(() => ({ token: 'NewTok123456', sections: [], cover_file_id: null }));
    const body = await json(await mintLink(db, { ...input, unitId: U1 }, 'https://co.app.test'));
    expect(body).toMatchObject({ unitUrl: 'https://co.app.test/v/NewTok123456', block: null });
    const bad = fakeDb(() => ({ error: 'unit_not_in_project' }));
    const res = await mintLink(bad.db, { ...input, unitId: U1 }, 'https://co.app.test');
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: 'unit_not_in_project' });
  });
});
