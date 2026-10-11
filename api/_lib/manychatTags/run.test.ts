import { describe, expect, it } from 'vitest';
import { ManyChatTagError, manychatTagsClient, subscriberNumber, type ManyChatTagsClient } from './client';
import { ensureTag, runCreateContacts, runTagging, type Progress, type TagResult, type TagRunStore } from './run';

function memoryStore(contacts: string[]) {
  const state = new Map(contacts.map((c) => [c, { status: 'pending', attempts: 0 }]));
  const calls: { setTag: number[] } = { setTag: [] };
  const progress = (): Progress => {
    const v = [...state.values()];
    return { status: v.some((x) => x.status === 'pending' || x.status === 'tagging') ? 'tagging' : 'tagged', total: v.length,
      tagged: v.filter((x) => x.status === 'tagged').length, failed: v.filter((x) => x.status === 'failed').length,
      remaining: v.filter((x) => x.status === 'pending' || x.status === 'tagging').length };
  };
  const store: TagRunStore = {
    setTag: async (_id, tagId) => { calls.setTag.push(tagId); },
    claim: async (_id, limit) => {
      const next = [...state.entries()].filter(([, v]) => v.status === 'pending').slice(0, limit);
      next.forEach(([, v]) => { v.status = 'tagging'; v.attempts += 1; });
      return next.map(([c]) => c);
    },
    finish: async (_id, results: TagResult[]) => {
      for (const r of results) {
        const v = state.get(r.contact_id)!;
        v.status = r.ok ? 'tagged' : r.retry && v.attempts < 3 ? 'pending' : 'failed';
      }
      return progress();
    },
  };
  return { store, state, calls };
}

function fakeClient(opts: { tags?: { id: number; name: string }[]; fail?: Record<string, ManyChatTagError>; limitFirst?: number } = {}) {
  const added: string[] = [];
  let limits = opts.limitFirst ?? 0;
  const created: string[] = [];
  const client = {
    pageName: async () => 'الخيول العربية',
    tags: async () => opts.tags ?? [],
    createTag: async (name: string) => { created.push(name); return { id: 777, name }; },
    addTag: async (contact: string) => {
      if (limits > 0) { limits -= 1; throw new ManyChatTagError(429, 'rate_limited', 'ManyChat rate limit reached.', true); }
      const error = opts.fail?.[contact];
      if (error) throw error;
      added.push(contact);
    },
  } as unknown as ManyChatTagsClient;
  return { client, added, created };
}

const broadcast = { id: 'b1', tag_name: 'BC-2026-10-12-سما قدامى', manychat_tag_id: null };

describe('broadcast tagging run', () => {
  it('creates the tag once and tags everyone', async () => {
    const { store, calls } = memoryStore(['1', '2', '3']);
    const { client, added, created } = fakeClient();
    const p = await runTagging(client, store, broadcast, { perSecond: 100, budgetMs: 30_000 });
    expect(created).toEqual([broadcast.tag_name]);
    expect(calls.setTag).toEqual([777]);
    expect(added.sort()).toEqual(['1', '2', '3']);
    expect(p).toMatchObject({ status: 'tagged', tagged: 3, remaining: 0 });
  });

  it('reuses a tag that already exists with the exact name', async () => {
    const { store } = memoryStore([]);
    const { client, created } = fakeClient({ tags: [{ id: 5, name: broadcast.tag_name }, { id: 6, name: 'BC-other' }] });
    expect(await ensureTag(client, store, broadcast)).toBe(5);
    expect(created).toEqual([]);
    expect(await ensureTag(client, store, { ...broadcast, manychat_tag_id: 9 })).toBe(9);
  });

  it('marks an unknown subscriber failed and keeps going', async () => {
    const { store, state } = memoryStore(['1', '2']);
    const { client } = fakeClient({ fail: { '1': new ManyChatTagError(400, 'rejected', 'Subscriber does not exist', false) } });
    const p = await runTagging(client, store, broadcast, { perSecond: 100, budgetMs: 30_000 });
    expect(state.get('1')!.status).toBe('failed');
    expect(p).toMatchObject({ tagged: 1, failed: 1, remaining: 0 });
  });

  it('waits out a rate limit, slows down and still tags everyone', async () => {
    const { store, state } = memoryStore(['1', '2', '3', '4']);
    const { client, added } = fakeClient({ limitFirst: 3 });
    const p = await runTagging(client, store, broadcast, { perSecond: 100, budgetMs: 30_000, backoffMs: 20 });
    expect(added.sort()).toEqual(['1', '2', '3', '4']);
    expect(p).toMatchObject({ tagged: 4, failed: 0, remaining: 0 });
    expect([...state.values()].every((v) => v.attempts === 1)).toBe(true); // a rate limit does not use up attempts
  });

  it('stops on a rejected key and leaves the rest pending', async () => {
    const { store, state } = memoryStore(['1', '2', '3']);
    const unauthorized = new ManyChatTagError(401, 'unauthorized', 'ManyChat rejected the API key.', false);
    const { client } = fakeClient({ fail: { '1': unauthorized, '2': unauthorized, '3': unauthorized } });
    const p = await runTagging(client, store, broadcast, { perSecond: 100, budgetMs: 30_000 });
    expect(p.tagged).toBe(0);
    expect([...state.values()].filter((v) => v.status === 'pending').length).toBeGreaterThan(0);
  });

  it('refuses subscriber IDs that would lose precision', () => {
    expect(subscriberNumber('1838737989')).toBe(1838737989);
    expect(() => subscriberNumber('99999999999999999')).toThrow();
    expect(() => subscriberNumber('12a')).toThrow();
  });

  it('classifies ManyChat responses', async () => {
    const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    await expect(manychatTagsClient('1569714:abcdefghijk', respond(200, { status: 'success', data: [] }) as typeof fetch).tags()).resolves.toEqual([]);
    await expect(manychatTagsClient('1569714:abcdefghijk', respond(429, {}) as typeof fetch).addTag('1', 2)).rejects.toMatchObject({ code: 'rate_limited', retry: true });
    const limited = async () => new Response('{}', { status: 429, headers: { 'Retry-After': '3' } });
    await expect(manychatTagsClient('1569714:abcdefghijk', limited as typeof fetch).addTag('1', 2)).rejects.toMatchObject({ retryAfterMs: 3000 });
    await expect(manychatTagsClient('1569714:abcdefghijk', respond(400, { status: 'error', message: 'Subscriber does not exist' }) as typeof fetch).addTag('1', 2))
      .rejects.toMatchObject({ code: 'rejected', retry: false, message: 'Subscriber does not exist' });
    await expect(manychatTagsClient('1569714:abcdefghijk', respond(502, {}) as typeof fetch).addTag('1', 2)).rejects.toMatchObject({ retry: true });
  });
});

describe('creating ManyChat contacts for clients without one', () => {
  const store = (rows: { client_id: string; phone: string; name: string | null }[]) => {
    const finished: { client_id: string; ok: boolean; contact_id?: string; retry?: boolean }[] = [];
    let given = false;
    return { finished, store: { claim: async () => (given ? [] : ((given = true), rows.map((r) => ({ ...r })))), finish: async (_id: string, r: typeof finished) => { finished.push(...r); } } };
  };
  const rows = [{ client_id: 'a', phone: '966550000001', name: 'محمد العتيبي' }, { client_id: 'b', phone: '966550000002', name: null }];

  it('creates each contact with its WhatsApp number and name', async () => {
    const calls: [string, string][] = [];
    const client = { createSubscriber: async (phone: string, name: string) => { calls.push([phone, name]); return phone.endsWith('1') ? '101' : '102'; } } as unknown as ManyChatTagsClient;
    const s = store(rows);
    const r = await runCreateContacts(client, s.store, 'b1', { perSecond: 100, budgetMs: 30_000 });
    expect(calls).toEqual([['+966550000001', 'محمد العتيبي'], ['+966550000002', '']]);
    expect(s.finished).toEqual([{ client_id: 'a', ok: true, contact_id: '101' }, { client_id: 'b', ok: true, contact_id: '102' }]);
    expect(r).toMatchObject({ created: 2, failed: 0, stopped: null });
  });

  it('links an existing ManyChat contact found by phone', async () => {
    const client = {
      createSubscriber: async () => { throw new ManyChatTagError(400, 'rejected', 'Subscriber with this phone already exists', false); },
      findByPhone: async (phone: string) => (phone === '+966550000001' ? '555' : null),
    } as unknown as ManyChatTagsClient;
    const s = store(rows);
    await runCreateContacts(client, s.store, 'b1', { perSecond: 100, budgetMs: 30_000 });
    expect(s.finished[0]).toEqual({ client_id: 'a', ok: true, contact_id: '555' });
    expect(s.finished[1]).toMatchObject({ client_id: 'b', ok: false, retry: false });
  });

  it('waits out a rate limit and stops on a rejected key', async () => {
    let limited = 1;
    const ok = { createSubscriber: async () => { if (limited-- > 0) throw new ManyChatTagError(429, 'rate_limited', 'ManyChat rate limit reached.', true); return '9'; } } as unknown as ManyChatTagsClient;
    const s1 = store(rows.slice(0, 1));
    expect(await runCreateContacts(ok, s1.store, 'b1', { perSecond: 100, budgetMs: 30_000, backoffMs: 10 })).toMatchObject({ created: 1 });
    const bad = { createSubscriber: async () => { throw new ManyChatTagError(401, 'unauthorized', 'ManyChat rejected the API key.', false); } } as unknown as ManyChatTagsClient;
    const s2 = store(rows);
    const r = await runCreateContacts(bad, s2.store, 'b1', { perSecond: 100, budgetMs: 30_000 });
    expect(r.stopped).toMatch(/API key/);
    expect(s2.finished.find((x) => x.client_id === 'b')).toMatchObject({ ok: false, retry: true });
  });
});
