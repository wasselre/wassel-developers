import { beforeEach, expect, it, vi } from 'vitest';
import type { User, Profile } from '@/types';
const fake = vi.hoisted(() => ({ deletion: vi.fn(), audit: vi.fn() }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  from: (table: string) => { let id = ''; const query = { delete: () => query, eq: (_key: string, value: string) => { id = value; return query; }, select: () => fake.deletion(table, id), insert: fake.audit }; return query; },
  rpc: async () => ({ data: null, error: null }), channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn(),
} }));
import { useAppStore } from './appStore';
const person = (id: string, profile = 'staff') => ({ id, name_en: `TEST ${id}`, name_ar: 'شخص تجريبي', email: `${id}@example.invalid`, profile_id: profile, is_active: true, role_assignments: [], created_at: '', updated_at: '' } as User);
beforeEach(() => {
  fake.deletion.mockReset(); fake.audit.mockReset(); fake.audit.mockResolvedValue({ data: null, error: null });
  fake.deletion.mockImplementation(async (_table: string, id: string) => ({ data: [{ id }], error: null }));
  useAppStore.setState({ currentUserId: 'owner', authUid: 'owner-auth', authEmail: 'owner@example.invalid', users: [person('owner', 'admin'), person('target')], profiles: [{ id: 'staff', is_admin: false }, { id: 'admin', is_admin: true }] as Profile[] });
});
it('keeps the person until the matching permanent-delete receipt and audits only the acknowledged result', async () => {
  let finish!: (value: unknown) => void;
  fake.deletion.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const result = useAppStore.getState().deleteUser('target');
  expect(result.ok).toBe(true); expect(result.persisted).toBeInstanceOf(Promise);
  expect(useAppStore.getState().users.some((row) => row.id === 'target')).toBe(true); expect(fake.audit).not.toHaveBeenCalled();
  finish({ data: [{ id: 'target' }], error: null });
  await expect(result.persisted).resolves.toBe(true);
  expect(useAppStore.getState().users.map((row) => row.id)).toEqual(['owner']);
  expect(fake.deletion).toHaveBeenCalledWith('users', 'target');
  expect(fake.audit).toHaveBeenCalledWith(expect.objectContaining({ entity_id: 'target', action: 'deleted', actor_auth_uid: 'owner-auth' }));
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
