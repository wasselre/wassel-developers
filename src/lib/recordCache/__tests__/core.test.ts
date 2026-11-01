import { describe, it, expect } from 'vitest';
import {
  advanceCursor,
  bucketOf,
  compareCursor,
  compareTs,
  cursorAfterFullLoad,
  deltaStart,
  diffAgainstServer,
  digestOf,
  mismatchedModels,
  minCursor,
  modelFingerprint,
  parseTs,
  resolveCacheUser,
  shouldReplace,
  userFingerprint,
  withoutServerKeys,
  CURSOR_MARGIN_MS,
  SERVER_ONLY_KEYS,
  ZERO_UUID,
} from '../core';
import type { AppRecord, Profile, User } from '@/types';

const rec = (id: string, version: number, updated_at = '2026-10-16T01:00:00+00:00', model_id = 'm1'): AppRecord => ({
  id,
  model_id,
  data: {},
  created_at: '2026-01-01T00:00:00+00:00',
  updated_at,
  version,
});

const user = (over: Partial<User> = {}): User => ({
  id: 'u1',
  name_ar: 'أ',
  name_en: 'A',
  email: 'rep@example.com',
  auth_uid: 'auth-1',
  profile_id: 'p1',
  role_assignments: [],
  is_active: true,
  ...over,
} as User);

const profile = (over: Partial<Profile> = {}): Profile => ({
  id: 'p1',
  label_ar: 'مبيعات',
  label_en: 'Sales',
  model_permissions: [{ model_id: 'm1', permissions: ['view'] }],
  is_system: false,
  is_admin: false,
  ...over,
} as Profile);

const access = (over: Record<string, unknown> = {}) => ({
  user_id: 'u1',
  is_owner: false,
  workspaces: [{ id: 'w1', kind: 'sales', member: true, can_configure: false, permissions: { 'clients.view': 'own' } }],
  ...over,
});

describe('timestamps', () => {
  it('compares Postgres timestamps to the microsecond, whatever the trimming', () => {
    expect(compareTs('2026-10-16T01:02:03.12+00:00', '2026-10-16T01:02:03.120000+00:00')).toBe(0);
    expect(compareTs('2026-10-16T01:02:03.1+00:00', '2026-10-16T01:02:03.100001+00:00')).toBeLessThan(0);
    expect(compareTs('2026-10-16T01:02:03+00:00', '2026-10-16T01:02:03.000001+00:00')).toBeLessThan(0);
    expect(compareTs('2026-10-16T04:02:03.5+03:00', '2026-10-16T01:02:03.5Z')).toBe(0);
    expect(compareTs('2026-10-16 01:02:03.25+00', '2026-10-16T01:02:03.25+00:00')).toBe(0);
  });

  it('parses the PostgREST shape', () => {
    const p = parseTs('2026-10-16T01:01:03.034724+00:00');
    expect(p).toEqual([Date.parse('2026-10-16T01:01:03.034Z'), 724]);
  });

  it('orders cursors by time, then id', () => {
    const a = { ts: '2026-10-16T01:00:00.5+00:00', id: 'b' };
    const b = { ts: '2026-10-16T01:00:00.50+00:00', id: 'c' };
    expect(compareCursor(a, b)).toBeLessThan(0);
    expect(minCursor(a, b)).toBe(a);
    expect(minCursor(null, b)).toBe(b);
  });

  it('advances to the newest row and never backwards', () => {
    const start = { ts: '2026-10-16T01:00:00+00:00', id: ZERO_UUID };
    const rows = [rec('a', 1, '2026-10-16T00:59:00+00:00'), rec('b', 1, '2026-10-16T01:05:00.000001+00:00')];
    expect(advanceCursor(start, rows)).toEqual({ ts: '2026-10-16T01:05:00.000001+00:00', id: 'b' });
    expect(advanceCursor(start, [])).toBe(start);
  });

  it('re-reads a margin before the cursor (covers late commits and a replica seconds behind)', () => {
    const c = { ts: '2026-10-16T01:10:00+00:00', id: 'x' };
    const s = deltaStart(c);
    expect(Date.parse(s.ts)).toBe(Date.parse('2026-10-16T01:10:00Z') - CURSOR_MARGIN_MS);
    expect(s.id).toBe(ZERO_UUID);
    expect(CURSOR_MARGIN_MS).toBeGreaterThanOrEqual(60_000);
  });

  it('places a full load cursor before the load started', () => {
    const rows = [rec('a', 1, '2026-10-16T01:00:10+00:00')];
    const c = cursorAfterFullLoad(rows, 6_000)!;
    expect(Date.parse(c.ts)).toBe(Date.parse('2026-10-16T01:00:04Z'));
    expect(cursorAfterFullLoad([], 1000)).toBeNull();
  });
});

describe('row merging', () => {
  it('takes a higher version and keeps an equal one', () => {
    expect(shouldReplace(undefined, rec('a', 1))).toBe(true);
    expect(shouldReplace(rec('a', 3), rec('a', 4))).toBe(true);
    expect(shouldReplace(rec('a', 4), rec('a', 4))).toBe(false);
  });

  it('keeps a newer realtime copy over an older delta snapshot', () => {
    const local = rec('a', 6, '2026-10-16T01:00:05+00:00');
    const olderSnapshot = rec('a', 5, '2026-10-16T01:00:01+00:00');
    expect(shouldReplace(local, olderSnapshot)).toBe(false);
  });

  it('accepts a re-inserted id whose version restarted', () => {
    const local = rec('a', 6, '2026-10-16T01:00:05+00:00');
    const reinserted = rec('a', 1, '2026-10-16T02:00:00+00:00');
    expect(shouldReplace(local, reinserted)).toBe(true);
  });
});

describe('server-only keys', () => {
  it('leaves out exactly the keys the login read leaves out, and nothing else', () => {
    expect(SERVER_ONLY_KEYS).toEqual(['source_import', 'source_import_hash', 'maqsam_payload']);
    const full = { ...rec('a', 2), data: { client_name: 'A', source_import: { file: 'x' }, maqsam_payload: { y: 1 }, notes: [1] } };
    const slim = withoutServerKeys(full);
    expect(slim.data).toEqual({ client_name: 'A', notes: [1] });
    expect(slim.version).toBe(2);
    expect(full.data).toHaveProperty('source_import');
  });

  it('returns a row without them unchanged (no copy)', () => {
    const r = { ...rec('a', 1), data: { client_name: 'A' } };
    expect(withoutServerKeys(r)).toBe(r);
    expect(withoutServerKeys(r, ['notes'])).toBe(r);
  });

  it('also leaves out the model\'s display-only keys when given (the login read leaves them out too)', () => {
    const full = { ...rec('a', 3), data: { client_name: 'A', notes: [{ id: 'n', text: 't' }], tags: ['x'] } };
    expect(withoutServerKeys(full, ['notes']).data).toEqual({ client_name: 'A', tags: ['x'] });
    const call = { ...rec('c', 1), data: { call_id: '1', maqsam_payload: {}, maqsam_segments: '[]', transcription_text: 'hi', ai_summary: 's' } };
    expect(withoutServerKeys(call, ['maqsam_segments', 'transcription_text']).data).toEqual({ call_id: '1', ai_summary: 's' });
  });
});

describe('digests', () => {
  it('counts rows and sums versions', () => {
    expect(digestOf([rec('a', 2), rec('b', 5)])).toEqual({ n: 2, v: 7 });
    expect(digestOf([])).toEqual({ n: 0, v: 0 });
  });

  it('flags models that differ, treating a missing server row as empty', () => {
    const local = new Map([['m1', { n: 2, v: 7 }], ['m2', { n: 0, v: 0 }], ['m3', { n: 1, v: 1 }]]);
    const server = new Map([['m1', { n: 2, v: 8 }]]);
    expect(mismatchedModels(local, server, ['m1', 'm2', 'm3'])).toEqual(['m1', 'm3']);
  });

  it('finds rows to drop and rows to refetch', () => {
    const local = new Map([
      ['keep', rec('keep', 2)],
      ['stale', rec('stale', 1)],
      ['gone', rec('gone', 3)],
    ]).values();
    const server: Array<[string, number | null]> = [['keep', 2], ['stale', 2], ['new', 1]];
    const d = diffAgainstServer(local, server);
    expect(d.remove).toEqual(['gone']);
    expect(d.fetch.sort()).toEqual(['new', 'stale']);
  });
});

describe('fingerprints', () => {
  it('changes when what row security reads about the person changes', () => {
    const base = userFingerprint(user(), profile(), access());
    expect(userFingerprint(user(), profile(), access())).toBe(base);
    expect(userFingerprint(user({ is_active: false }), profile(), access())).not.toBe(base);
    expect(userFingerprint(user({ profile_id: 'p2' }), profile(), access())).not.toBe(base);
    // Workspace access (app_access_me): owner, membership, a permission's scope.
    expect(userFingerprint(user(), profile(), access({ is_owner: true }))).not.toBe(base);
    expect(userFingerprint(user(), profile(), access({ workspaces: [] }))).not.toBe(base);
    expect(userFingerprint(user(), profile(), access({
      workspaces: [{ id: 'w1', kind: 'sales', member: true, can_configure: false, permissions: { 'clients.view': 'all' } }],
    }))).not.toBe(base);
  });

  it('ignores the profile model permissions (the records policies for signed-in users do not read them)', () => {
    const a = userFingerprint(user(), profile(), access());
    const b = userFingerprint(user(), profile({ model_permissions: [] }), access());
    expect(a).toBe(b);
    expect(userFingerprint(user(), profile({ is_admin: true }), access())).not.toBe(a);
  });

  it('changes when a model is edited or frozen', () => {
    const m = { id: 'm1', updated_at: '2026-10-15T14:54:21.770347+00:00', is_hardcoded: false, table_name: null };
    const base = modelFingerprint(m);
    expect(modelFingerprint({ ...m })).toBe(base);
    expect(modelFingerprint({ ...m, updated_at: '2026-10-16T00:00:00+00:00' })).not.toBe(base);
    expect(modelFingerprint({ ...m, is_hardcoded: true, table_name: 'clients' })).not.toBe(base);
  });
});

describe('identity and buckets', () => {
  it('resolves the user by auth uid first, email only as fallback', () => {
    const bound = user({ id: 'bound', auth_uid: 'auth-1', email: 'old@example.com' });
    const byEmail = user({ id: 'byEmail', auth_uid: null, email: 'Rep@Example.com' });
    expect(resolveCacheUser([byEmail, bound], 'auth-1', 'rep@example.com')?.id).toBe('bound');
    expect(resolveCacheUser([byEmail], 'auth-9', 'rep@example.com')?.id).toBe('byEmail');
    expect(resolveCacheUser([byEmail], null, null)).toBeUndefined();
  });

  it('buckets by the first hex digit of the id', () => {
    expect(bucketOf('7ca3014d-f658-418e-9c53-2d279c97f009')).toBe('7');
    expect(bucketOf('F08c674a-0808-4c5e-8421-101d76b30187')).toBe('f');
    expect(bucketOf('xyz')).toBe('_');
  });
});
