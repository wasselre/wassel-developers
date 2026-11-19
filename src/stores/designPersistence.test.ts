import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActivityLogEntry, User } from '@/types';

const backend = vi.hoisted(() => ({ upsert: vi.fn(), deletion: vi.fn(), load: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: backend.from, rpc: async () => ({ data: null, error: null }),
  channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn() } }));
import { useAppStore } from './appStore';

const entry = (id: string) => ({ id, category: 'system', event_type: 'test', summary_ar: 'تجربة', summary_en: 'TEST entry', details: {}, created_at: '2026-11-19T10:00:00Z' } as ActivityLogEntry);
const user = { id: 'user-test', profile_id: 'profile-test', is_active: true, name_en: 'TEST user', name_ar: 'مستخدم تجريبي', email: 'user@example.invalid', role_assignments: [], updated_at: '' } as User;
beforeEach(() => {
  backend.upsert.mockReset(); backend.deletion.mockReset(); backend.load.mockReset(); backend.from.mockReset();
  backend.upsert.mockResolvedValue({ data: [{ id: user.id }], error: null });
  backend.load.mockResolvedValue({ data: [], error: null });
  backend.deletion.mockImplementation(async (_table: string, id: string) => ({ data: [{ id }], error: null }));
  backend.from.mockImplementation((table: string) => {
    let operation = 'read', id = '', row: unknown;
    const query = {
      upsert: (next: unknown) => { operation = 'upsert'; row = next; return query; },
      delete: () => { operation = 'delete'; return query; },
      select: () => operation === 'upsert' ? backend.upsert(table, row) : operation === 'delete' ? backend.deletion(table, id) : query,
      insert: async () => ({ data: null, error: null }), eq: (_key: string, value: string) => { id = value; return query; },
      order: () => query, limit: () => backend.load(table),
    };
    return query;
  });
  useAppStore.setState({ authUid: user.id, authEmail: user.email, currentUserId: user.id, users: [user], profiles: [{ id: user.profile_id, is_admin: false }] as never,
    activityLog: [entry('first'), entry('second')], language: 'en' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

it('does not acknowledge a profile save until the server has returned the written row', async () => {
  let finish!: (value: unknown) => void;
  backend.upsert.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const result = useAppStore.getState().saveUser({ ...user, name_en: 'TEST changed' });
  expect(result.ok).toBe(true);
  expect(result.persisted).toBeInstanceOf(Promise);
  let acknowledged = false;
  result.persisted!.then(() => { acknowledged = true; });
  await Promise.resolve(); expect(acknowledged).toBe(false);
  finish({ data: [{ id: user.id }], error: null });
  await expect(result.persisted).resolves.toBe(true);
});

it.each(['refused', 'zero rows'])('does not acknowledge a profile write with %s', async (kind) => {
  backend.upsert.mockResolvedValueOnce(kind === 'refused' ? { data: null, error: { code: '42501', message: 'refused' }, status: 403 } : { data: [], error: null });
  const result = useAppStore.getState().saveUser({ ...user, name_en: 'TEST draft retained' });
  await expect(result.persisted).resolves.toBe(false);
});

it('keeps existing activity on a failed load instead of reporting an empty successful list', async () => {
  backend.load.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'refused' } });
  await expect(useAppStore.getState().loadActivityLog()).resolves.toBe(false);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['first', 'second']);
});

it('keeps a log row until actual deletion acknowledgement, including a zero-row refusal', async () => {
  let finish!: (value: unknown) => void;
  backend.deletion.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const deletion = useAppStore.getState().deleteActivityLog('first');
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toContain('first');
  finish({ data: [], error: null });
  await expect(deletion).resolves.toBe(false);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toContain('first');
  await expect(useAppStore.getState().deleteActivityLog('first')).resolves.toBe(true);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['second']);
});

it('deletes only confirmed ids, retains failed rows and retries only the failures', async () => {
  backend.deletion.mockImplementationOnce(async () => ({ data: [{ id: 'first' }], error: null }))
    .mockImplementationOnce(async () => ({ data: null, error: { code: '42501' } }));
  useAppStore.setState((state) => ({ activityLog: [...state.activityLog, entry('newer-unconfirmed')] }));
  const first = await useAppStore.getState().clearActivityLog(['first', 'second']);
  expect(first).toEqual({ deleted: ['first'], failed: ['second'] });
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['second', 'newer-unconfirmed']);
  expect(await useAppStore.getState().clearActivityLog(first.failed)).toEqual({ deleted: ['second'], failed: [] });
  expect(backend.deletion.mock.calls.map((call) => call[1])).toEqual(['first', 'second', 'second']);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['newer-unconfirmed']);
});

it('does not issue a destructive request while signed out', async () => {
  useAppStore.setState({ authEmail: null });
  await expect(useAppStore.getState().deleteActivityLog('first')).resolves.toBe(false);
  expect(backend.deletion).not.toHaveBeenCalled();
  expect(useAppStore.getState().activityLog).toHaveLength(2);
});


it('does not restore an acknowledged deleted row from an older snapshot and keeps unrelated incoming rows (RV-AC-1)', async () => {
  let release!: (value: unknown) => void;
  backend.load.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const read = useAppStore.getState().loadActivityLog();
  await expect(useAppStore.getState().deleteActivityLog('first')).resolves.toBe(true);
  useAppStore.setState((state) => ({ activityLog: [entry('incoming-after-read'), ...state.activityLog] }));
  release({ data: [entry('first'), entry('second'), entry('server-third')], error: null });
  await expect(read).resolves.toBe(true);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['incoming-after-read', 'second', 'server-third']);
});

it('reconciles an older snapshot after a partial clear without dropping its failed or unconfirmed rows (RV-AC-1)', async () => {
  let release!: (value: unknown) => void;
  backend.load.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  backend.deletion.mockImplementationOnce(async () => ({ data: [{ id: 'first' }], error: null }))
    .mockImplementationOnce(async () => ({ data: null, error: { code: '42501' } }));
  const read = useAppStore.getState().loadActivityLog();
  expect(await useAppStore.getState().clearActivityLog(['first', 'second'])).toEqual({ deleted: ['first'], failed: ['second'] });
  useAppStore.setState((state) => ({ activityLog: [...state.activityLog, entry('new-unconfirmed')] }));
  release({ data: [entry('first'), entry('second'), entry('server-third')], error: null });
  await expect(read).resolves.toBe(true);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['new-unconfirmed', 'second', 'server-third']);
});

it('does not apply an old identity activity snapshot to the current person', async () => {
  let release!: (value: unknown) => void;
  backend.load.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const read = useAppStore.getState().loadActivityLog();
  useAppStore.setState({ authUid: 'another-person', activityLog: [entry('current-person-row')] });
  release({ data: [entry('old-person-row')], error: null });
  await expect(read).resolves.toBe(false);
  expect(useAppStore.getState().activityLog.map((row) => row.id)).toEqual(['current-person-row']);
});
