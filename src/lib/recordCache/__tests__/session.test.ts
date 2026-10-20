import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AppModel, AppRecord, AppState, Profile, User } from '@/types';

// The session talks to IndexedDB through ./idb, to the server through
// supabase.rpc and to the flags through ./flags; all three are stubbed so the
// plan → confirm → catch-up → verify rules run in node.
const idbState = vi.hoisted(() => ({
  meta: undefined as unknown,
  buckets: new Map<string, unknown[]>(),
  clearedScopes: [] as string[],
  wiped: 0,
  writes: [] as Array<{ dropModels: string[]; meta: unknown }>,
}));
vi.mock('../idb', () => ({
  openCacheDb: vi.fn(async () => ({}) as IDBDatabase),
  readMeta: vi.fn(async () => idbState.meta),
  readModelBuckets: vi.fn((_db: unknown, _scope: string, ids: string[]) =>
    new Map(ids.map((id) => [id, Promise.resolve(idbState.buckets.get(id) ?? [])]))),
  writeCache: vi.fn(async (_db: unknown, w: { dropModels: string[]; puts: Array<() => unknown>; meta: (s: unknown) => unknown }) => {
    for (const put of w.puts) put();
    idbState.writes.push({ dropModels: w.dropModels, meta: w.meta(idbState.meta) });
    return 'written';
  }),
  clearScope: vi.fn(async (_db: unknown, scope: string) => { idbState.clearedScopes.push(scope); }),
  clearScopes: vi.fn(async (_db: unknown, keep: string | null) => { if (keep === null) idbState.wiped += 1; }),
}));
const flags = vi.hoisted(() => ({ value: {} as Record<string, boolean> }));
vi.mock('../flags', () => ({
  RECORD_CACHE_FLAG: 'record_cache',
  loadDeviceCacheFlags: vi.fn(async () => flags.value),
}));
vi.mock('../prefetch', () => ({ takeRecordPrefetch: () => null }));
// The database as the person may see it: rows per model, read by the RPCs.
const server = vi.hoisted(() => ({
  rows: new Map<string, AppRecord>(),
  delta: [] as AppRecord[],
  onIds: null as null | (() => void),
  calls: [] as string[],
  /** RPCs the database cancels at its statement timeout, as PostgREST reports it. */
  timeout: new Set<string>(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      server.calls.push(fn);
      if (server.timeout.has(fn)) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
      const all = [...server.rows.values()];
      if (fn === 'record_cache_clock') return { data: '2026-10-19T08:00:00+00:00', error: null };
      if (fn === 'record_cache_delta') return { data: server.delta, error: null };
      if (fn === 'record_cache_digest') {
        const out = new Map<string, { model_id: string; n: number; v: number }>();
        for (const r of all) {
          if (!(args.p_model_ids as string[]).includes(r.model_id)) continue;
          const d = out.get(r.model_id) ?? { model_id: r.model_id, n: 0, v: 0 };
          d.n += 1; d.v += r.version ?? 0;
          out.set(r.model_id, d);
        }
        return { data: [...out.values()], error: null };
      }
      if (fn === 'record_cache_ids') {
        const ids = all.filter((r) => r.model_id === args.p_model_id).map((r) => [r.id, r.version]);
        server.onIds?.();
        return { data: ids, error: null };
      }
      if (fn === 'record_cache_rows') {
        const want = new Set(args.p_ids as string[]);
        return { data: all.filter((r) => r.model_id === args.p_model_id && want.has(r.id)), error: null };
      }
      return { data: null, error: { message: `unexpected ${fn}` } };
    }),
  },
}));
vi.mock('@/lib/recordTranslation/store', () => ({ invalidateEntityTranslations: vi.fn() }));
vi.mock('@/lib/perfMarkers', () => ({ markEvent: vi.fn() }));

import { RecordCacheSession } from '../session';
import { CACHE_FORMAT, modelFingerprint, userFingerprint } from '../core';
import { noteVerifyResult, readVerifyMemo } from '../mode';

const SCOPE = 'auth-1';
const model = (id: string, name: string, updated_at = '2026-10-01T00:00:00+00:00'): AppModel =>
  ({ id, name, updated_at, is_hardcoded: false, table_name: null, schema: { sections: [] } }) as unknown as AppModel;
const user: User = { id: 'u1', auth_uid: SCOPE, email: 'rep@example.com', is_active: true, profile_id: 'p1', role_assignments: [] } as unknown as User;
const profile: Profile = { id: 'p1', is_admin: false, model_permissions: [] } as unknown as Profile;
const access = (scope: 'own' | 'all' = 'own') => ({ user_id: 'u1', is_owner: false, workspaces: [{ id: 'w', kind: 'sales', permissions: { 'clients.view': scope } }] });
const row = (id: string, model_id: string, version = 1, updated_at = '2026-10-18T00:00:00+00:00', data: Record<string, unknown> = {}): AppRecord =>
  ({ id, model_id, data, created_at: '2026-10-01T00:00:00+00:00', updated_at, version }) as AppRecord;

const models = [model('m1', 'clients'), model('m2', 'followups'), model('m3', 'units')];
const input = (m: AppModel[] = models, a: unknown = access()) => ({ models: m, users: [user], profiles: [profile], access: a, authUid: SCOPE, authEmail: user.email ?? null });

/** A stored device copy: one row per model (a, b, c). */
function seedCache(rowsByModel: Record<string, AppRecord[]> = { m1: [row('a', 'm1')], m2: [row('b', 'm2')], m3: [row('c', 'm3')] }): void {
  const uf = userFingerprint(user, profile, access());
  idbState.meta = {
    scope: SCOPE, f: CACHE_FORMAT, uf, userId: 'u1',
    cursor: { ts: '2026-10-19T07:00:00+00:00', id: '00000000-0000-0000-0000-000000000000' },
    writtenAt: Date.now(), verifiedAt: Date.now(),
    models: Object.fromEntries(models.map((m) => [m.id, { fp: modelFingerprint(m), w: m.name === 'units' ? 2 : 1, n: (rowsByModel[m.id] ?? []).length }])),
  };
  idbState.buckets.clear();
  for (const [id, rows] of Object.entries(rowsByModel)) {
    idbState.buckets.set(id, [{ scope: SCOPE, modelId: id, b: 'x', f: CACHE_FORMAT, fp: modelFingerprint(models.find((m) => m.id === id)!), uf, rows }]);
  }
}

/** The app store as the session sees it. */
function storeHarness(records: Record<string, AppRecord[]>, dirty = new Set<string>()) {
  let state = { models, records, recordsByModel: {}, users: [user], profiles: [profile], authUid: SCOPE, authEmail: user.email } as unknown as AppState;
  let currentAccess: unknown = access();
  const host = {
    setState: (p: unknown) => {
      const next = typeof p === 'function' ? (p as (s: AppState) => Partial<AppState>)(state) : p;
      if (next !== state) state = { ...state, ...(next as Partial<AppState>) };
    },
    getState: () => state,
    dirtyRecordIds: () => dirty,
    currentAccess: () => currentAccess,
    whenAccess: async () => currentAccess,
  };
  return { host, get: () => state, setAccess: (a: unknown) => { currentAccess = a; } };
}

const ids = (rows: AppRecord[] | undefined) => (rows ?? []).map((r) => `${r.id}@${r.version}`).sort();

beforeEach(() => {
  idbState.clearedScopes = [];
  idbState.wiped = 0;
  idbState.writes = [];
  flags.value = {};
  server.rows.clear();
  server.delta = [];
  server.onIds = null;
  server.calls = [];
  server.timeout = new Set();
  const local = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) },
    addEventListener: () => {}, removeEventListener: () => {},
  });
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' });
  seedCache();
  // This device has verified this person's copy before (see the verdict tests below).
  noteVerifyResult(SCOPE, 'ok');
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('record cache: provisional plan → confirm()', () => {
  it('a plan from the device config copy paints every unchanged model, and an identical server answer keeps it', async () => {
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input(), { provisional: true });
    expect([...plan.cached].sort()).toEqual(['m1', 'm2', 'm3']);
    expect([...(await s.confirm(input()))]).toEqual([]);
    expect([...plan.cached].sort()).toEqual(['m1', 'm2', 'm3']);
  });

  it('hands back only the models whose definition changed on the server, and stops serving their rows', async () => {
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input(), { provisional: true });
    const changed = [models[0]!, model('m2', 'followups', '2026-10-19T07:30:00+00:00'), models[2]!];
    expect([...(await s.confirm(input(changed)))]).toEqual(['m2']);
    expect(plan.cached.has('m2')).toBe(false);
    expect(Object.keys(await s.read(['m1', 'm2']))).toEqual(['m1']);
  });

  it('hands back every painted model and drops the stored copy when the workspace access changed', async () => {
    const s = new RecordCacheSession(SCOPE, 'forced');
    await s.plan(input(), { provisional: true });
    expect([...(await s.confirm(input(models, access('all'))))].sort()).toEqual(['m1', 'm2', 'm3']);
    expect(idbState.clearedScopes).toEqual([SCOPE]);
    expect(s.isStopped).toBe(false);
  });

  it('honours the flag at confirm time: switched off → everything reloads and every device copy is wiped', async () => {
    flags.value = { record_cache: false };
    const s = new RecordCacheSession(SCOPE, 'candidate');
    const plan = await s.plan(input(), { provisional: true });
    expect(plan.cached.size).toBe(3);
    expect([...(await s.confirm(input()))].sort()).toEqual(['m1', 'm2', 'm3']);
    expect(s.isStopped).toBe(true);
    expect(idbState.wiped).toBe(1);
  });

  it('a plan made from server data (not provisional) has nothing to confirm', async () => {
    flags.value = { record_cache: true };
    const s = new RecordCacheSession(SCOPE, 'candidate');
    const plan = await s.plan(input());
    expect(plan.cached.size).toBe(3);
    expect((await s.confirm(input())).size).toBe(0);
  });

  it('discards a copy written under other permissions before painting anything', async () => {
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input(models, access('all')));
    expect(plan.cached.size).toBe(0);
    expect(idbState.clearedScopes).toEqual([SCOPE]);
  });

  it('never ties a copy to workspace access read for another account', async () => {
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input(models, { ...access(), user_id: 'someone-else' }));
    expect(plan.cached.size).toBe(0);
    expect(s.isStopped).toBe(true);
  });

  it('without workspace access it does not paint (the boot loads from the network)', async () => {
    const s = new RecordCacheSession(SCOPE, 'forced');
    expect((await s.plan(input(models, null))).cached.size).toBe(0);
    expect(s.isStopped).toBe(true);
  });
});

describe('record cache: catch-up and verification after the paint', () => {
  async function bootFromCopy(serverRows: AppRecord[], opts: { dirty?: Set<string> } = {}) {
    for (const r of serverRows) server.rows.set(r.id, r);
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input());
    const painted = await s.read([...plan.cached]);
    const h = storeHarness(painted, opts.dirty);
    s.start(h.host);
    await s.sync('test', true);
    return { s, h };
  }

  it('an unchanged copy is verified without repairs', async () => {
    const { h } = await bootFromCopy([row('a', 'm1'), row('b', 'm2'), row('c', 'm3')]);
    expect(server.calls.filter((c) => c === 'record_cache_ids')).toEqual([]);
    expect(ids(h.get().records.m1)).toEqual(['a@1']);
  });

  it('a record deleted on the server leaves the device copy and the store', async () => {
    seedCache({ m1: [row('a', 'm1'), row('gone', 'm1')], m2: [row('b', 'm2')], m3: [row('c', 'm3')] });
    const { h } = await bootFromCopy([row('a', 'm1'), row('b', 'm2'), row('c', 'm3')]);
    expect(ids(h.get().records.m1)).toEqual(['a@1']);
  });

  it('a stale cached version is fetched again', async () => {
    const { h } = await bootFromCopy([row('a', 'm1', 3, '2026-10-19T06:00:00+00:00', { v: 'server' }), row('b', 'm2'), row('c', 'm3')]);
    expect(ids(h.get().records.m1)).toEqual(['a@3']);
    expect(h.get().records.m1![0]!.data.v).toBe('server');
  });

  it('rows changed since the cursor arrive through the delta, without a repair', async () => {
    const changed = row('b', 'm2', 2, '2026-10-19T07:59:00+00:00', { v: 'new' });
    server.delta = [changed];
    const { h } = await bootFromCopy([row('a', 'm1'), changed, row('c', 'm3')]);
    expect(ids(h.get().records.m2)).toEqual(['b@2']);
    expect(server.calls.filter((c) => c === 'record_cache_ids')).toEqual([]);
  });

  it('a realtime update that lands after the repair asked is never overwritten or removed by it', async () => {
    seedCache({ m1: [row('a', 'm1', 1)], m2: [row('b', 'm2')], m3: [row('c', 'm3')] });
    let s: RecordCacheSession | null = null;
    server.onIds = () => {
      // Between the server's answer and the rows read: a newer copy of `a`
      // and a brand-new `n` arrive through realtime.
      s!.noteRealtime('UPDATE', { new: row('a', 'm1', 3, '2026-10-19T08:00:01+00:00', { v: 'realtime' }) });
      s!.noteRealtime('INSERT', { new: row('n', 'm1', 1, '2026-10-19T08:00:01+00:00') });
    };
    for (const r of [row('a', 'm1', 2, '2026-10-19T07:59:00+00:00', { v: 'repair' }), row('b', 'm2'), row('c', 'm3')]) server.rows.set(r.id, r);
    s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input());
    const h = storeHarness(await s.read([...plan.cached]));
    s.start(h.host);
    // The realtime events reach the store through the orchestrator as well.
    server.onIds = (() => {
      const tap = server.onIds!;
      return () => {
        tap();
        h.host.setState((st: AppState) => ({ records: { ...st.records, m1: [row('a', 'm1', 3, '2026-10-19T08:00:01+00:00', { v: 'realtime' }), row('n', 'm1', 1, '2026-10-19T08:00:01+00:00')] } }));
      };
    })();
    await s.sync('test', true);
    const m1 = h.get().records.m1!;
    expect(ids(m1)).toEqual(['a@3', 'n@1']);
    expect(m1.find((r) => r.id === 'a')!.data.v).toBe('realtime');
  });

  it('rows with a local write in flight are left alone in the store', async () => {
    seedCache({ m1: [row('a', 'm1', 1, '2026-10-18T00:00:00+00:00', { v: 'typing' }), row('gone', 'm1')], m2: [row('b', 'm2')], m3: [row('c', 'm3')] });
    const { h } = await bootFromCopy([row('a', 'm1', 2), row('b', 'm2'), row('c', 'm3')], { dirty: new Set(['a', 'gone']) });
    const m1 = h.get().records.m1!;
    expect(m1.find((r) => r.id === 'a')!.data.v).toBe('typing');
    expect(m1.some((r) => r.id === 'gone')).toBe(true);
  });

  it('keeps rows exactly as the login read returns them: a client\'s notes are left out (read when the client opens)', async () => {
    // A catch-up row that still carries them (a server before 20261020170000).
    const changed = row('a', 'm1', 2, '2026-10-19T07:59:00+00:00', { client_name: 'A', notes: [{ id: 'n', text: 't' }], source_import: { f: 1 } });
    server.delta = [changed];
    const { h } = await bootFromCopy([changed, row('b', 'm2'), row('c', 'm3')]);
    const a = h.get().records.m1!.find((r) => r.id === 'a')!;
    expect(a.version).toBe(2);
    expect(a.data).toEqual({ client_name: 'A' });
  });

  it('writes the caught-up copy back with the new cursor', async () => {
    server.delta = [row('b', 'm2', 2, '2026-10-19T07:59:00+00:00')];
    const { s } = await bootFromCopy([row('a', 'm1'), row('b', 'm2', 2, '2026-10-19T07:59:00+00:00'), row('c', 'm3')]);
    await s.persist();
    const last = idbState.writes.at(-1)!.meta as { cursor: { ts: string } };
    expect(last.cursor.ts).toBe('2026-10-19T07:59:00+00:00');
  });

  it('a change of workspace access during the session drops the copy and stops writing', async () => {
    const { s, h } = await bootFromCopy([row('a', 'm1'), row('b', 'm2'), row('c', 'm3')]);
    h.setAccess(access('all'));
    await s.persist();
    expect(idbState.clearedScopes).toContain(SCOPE);
    expect(s.isStopped).toBe(true);
  });

  it('while workspace access is being read again, a write waits instead of dropping the copy', async () => {
    const { s, h } = await bootFromCopy([row('a', 'm1'), row('b', 'm2'), row('c', 'm3')]);
    h.setAccess(undefined);
    await s.persist();
    expect(idbState.clearedScopes).toEqual([]);
    expect(s.isStopped).toBe(false);
    s.stop('test over');
  });
});

describe('record cache: only a copy the server can verify in time is painted', () => {
  const allRows = () => [row('a', 'm1'), row('b', 'm2'), row('c', 'm3')];

  it('a device that never verified this person paints nothing and drops the copy; the network boot proves it shortly after', async () => {
    vi.stubGlobal('window', {
      localStorage: (() => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; })(),
      addEventListener: () => {}, removeEventListener: () => {},
    });
    for (const r of allRows()) server.rows.set(r.id, r);
    const s = new RecordCacheSession(SCOPE, 'forced');
    expect((await s.plan(input())).cached.size).toBe(0);
    expect(idbState.clearedScopes).toEqual([SCOPE]);
    // The boot loads everything from the network …
    const h = storeHarness({ m1: [row('a', 'm1')], m2: [row('b', 'm2')], m3: [row('c', 'm3')] });
    s.noteNetworkRows(['m1', 'm2', 'm3'], allRows(), 100);
    s.start(h.host);
    // … and the proof (run here directly instead of after PROOF_DELAY_MS) verifies it.
    await s.sync('proof', true);
    expect(server.calls).toContain('record_cache_digest');
    expect(readVerifyMemo(SCOPE).ok).toBeGreaterThan(0);
    seedCache();
    expect((await new RecordCacheSession(SCOPE, 'forced').plan(input())).cached.size).toBe(3);
    s.stop('test over');
  });

  it('a digest cancelled at the statement timeout drops the copy, stops, and keeps the next boots from painting it for a day', async () => {
    for (const r of allRows()) server.rows.set(r.id, r);
    server.timeout.add('record_cache_digest');
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input());
    expect(plan.cached.size).toBe(3);
    const h = storeHarness(await s.read([...plan.cached]));
    s.start(h.host);
    await s.sync('test', true);
    expect(s.isStopped).toBe(true);
    expect(idbState.clearedScopes).toContain(SCOPE);
    expect(readVerifyMemo(SCOPE).slow).toBeGreaterThan(0);
    // The next boot paints nothing and keeps no copy.
    seedCache();
    idbState.clearedScopes = [];
    const next = new RecordCacheSession(SCOPE, 'forced');
    expect((await next.plan(input())).cached.size).toBe(0);
    expect(idbState.clearedScopes).toEqual([SCOPE]);
  });

  it('a delta or repair cancelled at the statement timeout is treated the same way', async () => {
    for (const r of allRows()) server.rows.set(r.id, r);
    server.timeout.add('record_cache_delta');
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input());
    s.start(storeHarness(await s.read([...plan.cached])).host);
    await s.sync('test', true);
    expect(s.isStopped).toBe(true);
    expect(readVerifyMemo(SCOPE).slow).toBeGreaterThan(0);
  });

  it('other failures are counted: after three in a row the copy is no longer painted, and one success paints again', async () => {
    noteVerifyResult(SCOPE, 'failed');
    noteVerifyResult(SCOPE, 'failed');
    expect((await new RecordCacheSession(SCOPE, 'forced').plan(input())).cached.size).toBe(3);
    noteVerifyResult(SCOPE, 'failed');
    seedCache();
    expect((await new RecordCacheSession(SCOPE, 'forced').plan(input())).cached.size).toBe(0);
    noteVerifyResult(SCOPE, 'ok');
    seedCache();
    expect((await new RecordCacheSession(SCOPE, 'forced').plan(input())).cached.size).toBe(3);
  });

  it('a failed verification that is not a timeout keeps the session and the copy, and counts', async () => {
    for (const r of allRows()) server.rows.set(r.id, r);
    const s = new RecordCacheSession(SCOPE, 'forced');
    const plan = await s.plan(input());
    s.start(storeHarness(await s.read([...plan.cached])).host);
    const rpc = (await import('@/lib/supabase')).supabase!.rpc as unknown as { mockImplementationOnce: (f: unknown) => void };
    // The boot's own sync (start) may already have run: count from here.
    const before = readVerifyMemo(SCOPE).fails ?? 0;
    rpc.mockImplementationOnce(async () => ({ data: null, error: { code: 'PGRST000', message: 'network down' } }));
    await s.sync('test', true);
    expect(s.isStopped).toBe(false);
    expect(readVerifyMemo(SCOPE).fails).toBe(before + 1);
    expect(idbState.clearedScopes).toEqual([]);
    s.stop('test over');
  });
});
