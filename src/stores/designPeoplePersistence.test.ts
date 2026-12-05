import { beforeEach, expect, it, vi } from 'vitest';
import type { User, Profile } from '@/types';
const fake = vi.hoisted(() => ({ deletion: vi.fn(), audit: vi.fn(), upsert: vi.fn(), storage: new Map<string, string>() }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: (key: string) => fake.storage.get(key) ?? null, setItem: (key: string, value: string) => { fake.storage.set(key, value); }, removeItem: (key: string) => { fake.storage.delete(key); }, length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  from: (table: string) => { let id = '', operation = 'delete', row: unknown; const query = { upsert: (value: unknown) => { operation = 'upsert'; row = value; return query; }, delete: () => { operation = 'delete'; return query; }, eq: (_key: string, value: string) => { id = value; return query; }, select: () => operation === 'upsert' ? fake.upsert(table, row) : fake.deletion(table, id), insert: fake.audit }; return query; },
  rpc: async () => ({ data: null, error: null }), channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn(),
} }));
import { useAppStore } from './appStore';
const person = (id: string, profile = 'staff') => ({ id, name_en: `TEST ${id}`, name_ar: 'شخص تجريبي', email: `${id}@example.invalid`, profile_id: profile, is_active: true, role_assignments: [], created_at: '', updated_at: '' } as User);
beforeEach(() => {
  fake.storage.clear(); fake.upsert.mockReset(); fake.upsert.mockImplementation(async (_table: string, row: unknown) => ({ data: [row], error: null }));
  fake.deletion.mockReset(); fake.audit.mockReset(); fake.audit.mockResolvedValue({ data: null, error: null });
  fake.deletion.mockImplementation(async (_table: string, id: string) => ({ data: [{ id }], error: null }));
  useAppStore.setState({ currentUserId: 'owner', authUid: 'owner-auth', authEmail: 'owner@example.invalid', users: [person('owner', 'admin'), person('target')], profiles: [{ id: 'staff', is_admin: false }, { id: 'admin', is_admin: true }] as Profile[] });
});
// The audit row for a deletion is written by the database (migration 20261205100000), never by the browser.
it('keeps the person until the matching permanent-delete receipt, and writes no audit row itself', async () => {
  let finish!: (value: unknown) => void;
  fake.deletion.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const result = useAppStore.getState().deleteUser('target');
  expect(result.ok).toBe(true); expect(result.persisted).toBeInstanceOf(Promise);
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(true); expect(fake.audit).not.toHaveBeenCalled();
  finish({ data: [{ id: 'target' }], error: null });
  await expect(result.persisted).resolves.toBe(true);
  expect(useAppStore.getState().users.map((row) => row.id)).toEqual(['owner']);
  expect(fake.deletion).toHaveBeenCalledWith('users', 'target');
  expect(fake.audit).not.toHaveBeenCalled();
});
it.each(['refused', 'zero rows', 'wrong row', 'exception'])('keeps the person and refuses a %s receipt', async (kind) => {
  if (kind === 'exception') fake.deletion.mockRejectedValueOnce(new Error('offline'));
  else fake.deletion.mockResolvedValueOnce(kind === 'refused' ? { data: null, error: { code: '42501' } } : { data: kind === 'zero rows' ? [] : [{ id: 'different' }], error: null });
  await expect(useAppStore.getState().deleteUser('target').persisted).resolves.toBe(false);
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(true); expect(fake.audit).not.toHaveBeenCalled();
});
it('preserves self and last-active-administrator guards before any request', () => {
  expect(useAppStore.getState().deleteUser('owner')).toEqual({ ok: false, reason: 'self_delete' });
  useAppStore.setState({ users: [person('owner'), person('target', 'admin')] });
  expect(useAppStore.getState().deleteUser('target')).toEqual({ ok: false, reason: 'last_admin' }); expect(fake.deletion).not.toHaveBeenCalled();
});
it('does not request a destructive write while signed out', async () => {
  useAppStore.setState({ authEmail: null });
  await expect(useAppStore.getState().deleteUser('target').persisted).resolves.toBe(false); expect(fake.deletion).not.toHaveBeenCalled();
});
it('does not apply an old identity delete acknowledgement to the next person', async () => {
  let finish!: (value: unknown) => void; fake.deletion.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const result = useAppStore.getState().deleteUser('target');
  useAppStore.setState({ authUid: 'next-auth', users: [person('next'), person('target')] });
  finish({ data: [{ id: 'target' }], error: null });
  await expect(result.persisted).resolves.toBe(false); expect(useAppStore.getState().users.map((row) => row.id)).toEqual(['next', 'target']);
});

const queued = (id: string, uid = 'owner-auth') => ({ id: `queue-${uid}-${id}`, v: 2, uid, op: 'upsert', table: 'users', row: person(id), enqueuedAt: '2026-11-19T10:00:00Z', attempts: 0 });

it('orders permanent deletion after an earlier save so its eventual acknowledgement cannot recreate the row', async () => {
  let finish!: () => void; let remotePresent = true;
  const order: string[] = [];
  fake.upsert.mockImplementationOnce((_table: string, row: unknown) => new Promise((resolve) => {
    order.push('save started'); finish = () => { remotePresent = true; order.push('save landed'); resolve({ data: [row], error: null }); };
  }));
  fake.deletion.mockImplementationOnce(async () => { remotePresent = false; order.push('delete landed'); return { data: [{ id: 'target' }], error: null }; });
  const save = useAppStore.getState().saveUser({ ...person('target'), name_en: 'TEST last edit' });
  const deletion = useAppStore.getState().deleteUser('target');
  await Promise.resolve(); await Promise.resolve(); expect(fake.deletion).not.toHaveBeenCalled();
  finish(); await expect(save.persisted).resolves.toBe(true); await expect(deletion.persisted).resolves.toBe(true);
  expect(order).toEqual(['save started', 'save landed', 'delete landed']); expect(remotePresent).toBe(false);
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(false);
});

it('waits for every earlier overlapping save, even when the latest one finishes first', async () => {
  const finishes: Array<() => void> = [];
  fake.upsert.mockImplementation((_table: string, row: unknown) => new Promise((resolve) => { finishes.push(() => resolve({ data: [row], error: null })); }));
  const first = useAppStore.getState().saveUser(person('target'));
  const latest = useAppStore.getState().saveUser({ ...person('target'), name_en: 'TEST later edit' });
  const removal = useAppStore.getState().deleteUser('target');
  finishes[1]!(); await latest.persisted; await Promise.resolve(); expect(fake.deletion).not.toHaveBeenCalled();
  finishes[0]!(); await first.persisted; await expect(removal.persisted).resolves.toBe(true); expect(fake.deletion).toHaveBeenCalledTimes(1);
});

it('also waits for a user save still waiting on its profile foreign-key write', async () => {
  const profile = { id: 'staff', is_admin: false, is_system: false, model_permissions: [], label_ar: 'موظف', label_en: 'Staff' } as Profile;
  let finish!: () => void;
  fake.upsert.mockImplementation((table: string, row: unknown) => table === 'profiles' ? new Promise((resolve) => { finish = () => resolve({ data: [row], error: null }); }) : Promise.resolve({ data: [row], error: null }));
  useAppStore.getState().saveProfile(profile);
  const save = useAppStore.getState().saveUser(person('target'));
  const deletion = useAppStore.getState().deleteUser('target');
  await Promise.resolve(); expect(fake.upsert.mock.calls.filter(([table]) => table === 'users')).toHaveLength(0); expect(fake.deletion).not.toHaveBeenCalled();
  finish(); await save.persisted; await expect(deletion.persisted).resolves.toBe(true);
  expect(fake.upsert.mock.calls.map(([table]) => table)).toEqual(['profiles', 'users']); expect(fake.deletion).toHaveBeenCalledTimes(1);
});

it('keeps the person and an unresolved same-person queued save without requesting or queuing deletion', async () => {
  const queue = [queued('target'), queued('another'), queued('target', 'other-auth')];
  fake.storage.set('wassell_pending_sync', JSON.stringify(queue));
  await expect(useAppStore.getState().deleteUser('target').persisted).resolves.toBe(false);
  expect(fake.deletion).not.toHaveBeenCalled(); expect(fake.upsert).not.toHaveBeenCalled();
  expect(JSON.parse(fake.storage.get('wassell_pending_sync')!)).toEqual(queue);
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(true);
  expect(fake.audit).not.toHaveBeenCalled();
});

it('does not discard or block on unrelated people’s queued work', async () => {
  const queue = [queued('another'), queued('unrelated', 'other-auth')];
  fake.storage.set('wassell_pending_sync', JSON.stringify(queue));
  await expect(useAppStore.getState().deleteUser('target').persisted).resolves.toBe(true);
  expect(JSON.parse(fake.storage.get('wassell_pending_sync')!)).toEqual(queue); expect(fake.deletion).toHaveBeenCalledTimes(1);
});

it('refuses deletion if the awaited earlier save adds work to its queue', async () => {
  let finish!: () => void;
  fake.upsert.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ data: null, error: { message: 'SIMULATED connection unavailable', status: 503 }, status: 503 }); }));
  const save = useAppStore.getState().saveUser(person('target'));
  const deletion = useAppStore.getState().deleteUser('target');
  finish(); await expect(save.persisted).resolves.toBe(false); await expect(deletion.persisted).resolves.toBe(false);
  expect(fake.deletion).not.toHaveBeenCalled();
  const queue = JSON.parse(fake.storage.get('wassell_pending_sync')!);
  expect(queue).toHaveLength(1); expect(queue[0]).toMatchObject({ op: 'upsert', table: 'users', uid: 'owner-auth', row: { id: 'target' } });
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(true);
});

it('does not issue deletion under another identity after waiting for an earlier save', async () => {
  let finish!: () => void;
  fake.upsert.mockImplementationOnce((_table: string, row: unknown) => new Promise((resolve) => { finish = () => resolve({ data: [row], error: null }); }));
  const save = useAppStore.getState().saveUser(person('target'));
  const deletion = useAppStore.getState().deleteUser('target');
  useAppStore.setState({ authUid: 'next-auth', currentUserId: 'next', users: [person('next'), person('target')] });
  finish(); await save.persisted; await expect(deletion.persisted).resolves.toBe(false); expect(fake.deletion).not.toHaveBeenCalled();
  expect(useAppStore.getState().users.map((row) => row.id)).toEqual(['next', 'target']);
});

it('does not authorize permanent removal while another author still has this person queued', async () => {
  const queue = [queued('target', 'other-auth')]; fake.storage.set('wassell_pending_sync', JSON.stringify(queue));
  await expect(useAppStore.getState().deleteUser('target').persisted).resolves.toBe(false);
  expect(fake.deletion).not.toHaveBeenCalled(); expect(fake.upsert).not.toHaveBeenCalled();
  expect(JSON.parse(fake.storage.get('wassell_pending_sync')!)).toEqual(queue);
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(true);
});
