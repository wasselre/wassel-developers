import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AppRecord } from '@/types';

// A minimal app store: recordHydration reads `models` and `records` and merges
// into `records`; recordHasPendingWrite marks rows with a write in flight.
const pending = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock('@/stores/appStore', async () => {
  const { create } = await import('zustand');
  const useAppStore = create(() => ({ models: [] as { id: string; name: string }[], records: {} as Record<string, AppRecord[]> }));
  return { useAppStore, recordHasPendingWrite: (id: string) => pending.ids.has(id) };
});

// `records` as the server holds it, read through the PostgREST builder.
const server = vi.hoisted(() => ({
  rows: new Map<string, { id: string; model_id: string; version: number; updated_at: string; data: Record<string, unknown> }>(),
  requests: [] as Array<{ select: string; ids?: string[]; model?: string }>,
  fail: false,
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      const req: { select: string; ids?: string[]; model?: string; after?: string; through?: string; limit: number } = { select: '', limit: 1000 };
      const run = () => {
        server.requests.push({ select: req.select, ids: req.ids, model: req.model });
        if (server.fail) return { data: null, error: { message: 'network down' } };
        let rows = [...server.rows.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
        if (req.ids) rows = rows.filter((r) => req.ids!.includes(r.id));
        if (req.model) rows = rows.filter((r) => r.model_id === req.model);
        if (req.after) rows = rows.filter((r) => r.id > req.after!);
        if (req.through) rows = rows.filter((r) => r.id <= req.through!);
        rows = rows.slice(0, req.limit);
        if (req.select === 'id,version,updated_at,data') return { data: rows.map((r) => ({ id: r.id, version: r.version, updated_at: r.updated_at, data: r.data })), error: null };
        // A projection of keys: `key:data->key` → the value or null.
        const cols = req.select.split(',').slice(2).map((c) => c.split(':')[0]!);
        return { data: rows.map((r) => ({ id: r.id, version: r.version, ...Object.fromEntries(cols.map((k) => [k, k in r.data ? r.data[k] : null])) })), error: null };
      };
      const q = {
        select: (s: string) => { req.select = s; return q; },
        in: (_c: string, ids: string[]) => { req.ids = ids; return q; },
        eq: (_c: string, v: string) => { req.model = v; return q; },
        order: () => q,
        limit: (n: number) => { req.limit = n; return q; },
        gt: (_c: string, v: string) => { req.after = v; return q; },
        lte: (_c: string, v: string) => { req.through = v; return q; },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      };
      return q;
    },
  },
}));

import { useAppStore } from '@/stores/appStore';
import { displayKeysLoaded, requestDisplayKeys, resetDisplayKeyReads, whenModelDisplayKeysRead } from './recordHydration';

const CLIENTS = 'm-clients';
const n = (id: string) => ({ id, text: `note ${id}`, author_id: null, created_at: '2026-10-01T00:00:00.000Z' });
const rec = (id: string, version: number, data: Record<string, unknown>): AppRecord =>
  ({ id, model_id: CLIENTS, version, data, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' }) as AppRecord;
const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const stored = (id: string) => useAppStore.getState().records[CLIENTS]!.find((r) => r.id === id)!;
const flushBatch = async () => { await vi.advanceTimersByTimeAsync(30); await vi.runOnlyPendingTimersAsync(); };

beforeEach(() => {
  vi.useFakeTimers();
  resetDisplayKeyReads();
  pending.ids.clear();
  server.rows.clear();
  server.requests = [];
  server.fail = false;
  useAppStore.setState({ models: [{ id: CLIENTS, name: 'clients' }, { id: 'm-units', name: 'units' }], records: {} });
});
afterEach(() => { vi.useRealTimers(); });

describe('displayKeysLoaded', () => {
  it('a row that carries the key, or a model without such keys, is loaded', () => {
    expect(displayKeysLoaded(rec('a', 1, { notes: [] }), ['notes'])).toBe(true);
    expect(displayKeysLoaded(rec('a', 1, {}), [])).toBe(true);
  });
  it('a row without it (the login read) is not loaded — never "no notes"', () => {
    expect(displayKeysLoaded(rec('a', 1, { client_name: 'A' }), ['notes'])).toBe(false);
  });
});

describe('one record at a time', () => {
  it('reads every record asked for in the same moment in one request and merges the notes at the same version', async () => {
    server.rows.set('a', { id: 'a', model_id: CLIENTS, version: 2, updated_at: 't', data: { client_name: 'A', notes: [n('1')] } });
    server.rows.set('b', { id: 'b', model_id: CLIENTS, version: 5, updated_at: 't', data: { client_name: 'B' } });
    useAppStore.setState({ records: { [CLIENTS]: [rec('a', 2, { client_name: 'A' }), rec('b', 5, { client_name: 'B' })] } });
    requestDisplayKeys(CLIENTS, 'a');
    requestDisplayKeys(CLIENTS, 'b');
    requestDisplayKeys(CLIENTS, 'a');
    await flushBatch();
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]!.ids).toEqual(['a', 'b']);
    expect(stored('a').data).toEqual({ client_name: 'A', notes: [n('1')] });
    // `b` has no notes at version 5: known now, so it is loaded and not asked again.
    expect(displayKeysLoaded(stored('b'), ['notes'])).toBe(true);
    requestDisplayKeys(CLIENTS, 'b');
    await flushBatch();
    expect(server.requests).toHaveLength(1);
  });

  it('a newer server row replaces an older store row, unless the row has a write in flight', async () => {
    server.rows.set('a', { id: 'a', model_id: CLIENTS, version: 3, updated_at: 't3', data: { client_name: 'A2', notes: [n('1'), n('2')], source_import: { f: 1 } } });
    server.rows.set('b', { id: 'b', model_id: CLIENTS, version: 3, updated_at: 't3', data: { client_name: 'B2', notes: [n('9')] } });
    pending.ids.add('b');
    useAppStore.setState({ records: { [CLIENTS]: [rec('a', 2, { client_name: 'A' }), rec('b', 2, { client_name: 'B typing' })] } });
    requestDisplayKeys(CLIENTS, 'a');
    requestDisplayKeys(CLIENTS, 'b');
    await flushBatch();
    expect(stored('a').version).toBe(3);
    expect(stored('a').data).toEqual({ client_name: 'A2', notes: [n('1'), n('2')] });
    expect(stored('b').data).toEqual({ client_name: 'B typing' });
    expect(displayKeysLoaded(stored('b'), ['notes'])).toBe(false);
  });

  it('leaves a store row that is newer than the read (a replica a moment behind) and asks again later', async () => {
    server.rows.set('a', { id: 'a', model_id: CLIENTS, version: 1, updated_at: 't', data: { notes: [n('1')] } });
    useAppStore.setState({ records: { [CLIENTS]: [rec('a', 2, { client_name: 'A' })] } });
    requestDisplayKeys(CLIENTS, 'a');
    await flushBatch();
    expect(stored('a').data).toEqual({ client_name: 'A' });
    // Asked again at once: waits out the pause.
    requestDisplayKeys(CLIENTS, 'a');
    await flushBatch();
    expect(server.requests).toHaveLength(1);
    server.rows.set('a', { id: 'a', model_id: CLIENTS, version: 2, updated_at: 't', data: { client_name: 'A', notes: [n('1')] } });
    await vi.advanceTimersByTimeAsync(3_100);
    requestDisplayKeys(CLIENTS, 'a');
    await flushBatch();
    expect(stored('a').data.notes).toEqual([n('1')]);
  });

  it('asks for nothing for a model without such keys or a row that has them', async () => {
    useAppStore.setState({ records: { 'm-units': [{ ...rec('u', 1, {}), model_id: 'm-units' }], [CLIENTS]: [rec('a', 1, { notes: [] })] } });
    requestDisplayKeys('m-units', 'u');
    requestDisplayKeys(CLIENTS, 'a');
    requestDisplayKeys(CLIENTS, 'missing');
    await flushBatch();
    expect(server.requests).toEqual([]);
  });
});

describe('a whole model', () => {
  it('reads only the display-only keys of every row, and the rows that changed meanwhile one by one', async () => {
    const rows: AppRecord[] = [];
    for (let i = 0; i < 1600; i++) {
      const data: Record<string, unknown> = { client_name: `C${i}` };
      server.rows.set(uuid(i), { id: uuid(i), model_id: CLIENTS, version: 1, updated_at: 't', data: i % 2 ? { ...data, notes: [n(String(i))] } : data });
      rows.push(rec(uuid(i), 1, data));
    }
    // One row changed on the server after the store's copy.
    server.rows.set(uuid(7), { id: uuid(7), model_id: CLIENTS, version: 2, updated_at: 't2', data: { client_name: 'C7 renamed', notes: [n('7'), n('7b')] } });
    useAppStore.setState({ records: { [CLIENTS]: rows } });
    const done = whenModelDisplayKeysRead(CLIENTS);
    await vi.runAllTimersAsync();
    expect(await done).toBe(true);
    const projections = server.requests.filter((r) => r.model === CLIENTS);
    expect(projections.length).toBeGreaterThanOrEqual(2);
    expect(projections.every((r) => r.select === 'id,version,notes:data->notes')).toBe(true);
    expect(stored(uuid(1)).data.notes).toEqual([n('1')]);
    expect('notes' in stored(uuid(2)).data).toBe(false);
    expect(displayKeysLoaded(stored(uuid(2)), ['notes'])).toBe(true);
    // The changed row came in whole, at its new version.
    expect(stored(uuid(7)).version).toBe(2);
    expect(stored(uuid(7)).data).toEqual({ client_name: 'C7 renamed', notes: [n('7'), n('7b')] });
    expect(useAppStore.getState().records[CLIENTS]!.every((r) => displayKeysLoaded(r, ['notes']))).toBe(true);
    // Once read, asking again reads nothing more.
    server.requests = [];
    expect(await whenModelDisplayKeysRead(CLIENTS)).toBe(true);
    expect(server.requests).toEqual([]);
  });

  it('reports a failed read and tries again next time', async () => {
    useAppStore.setState({ records: { [CLIENTS]: [rec('a', 1, {})] } });
    server.fail = true;
    expect(await whenModelDisplayKeysRead(CLIENTS)).toBe(false);
    server.fail = false;
    server.rows.set('a', { id: 'a', model_id: CLIENTS, version: 1, updated_at: 't', data: { notes: [n('1')] } });
    expect(await whenModelDisplayKeysRead(CLIENTS)).toBe(true);
    expect(stored('a').data.notes).toEqual([n('1')]);
  });
});
