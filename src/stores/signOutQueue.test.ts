import { beforeEach, describe, expect, it, vi } from 'vitest';
// BW-S7-4: the header asks before signing out while this person's changes still wait on the device.
// ownQueuedWriteCount is what it asks about: only the signed-in person's own queued writes.
const store = vi.hoisted(() => new Map<string, string>());
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, length: 0, key: () => null,
} }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
import { ownQueuedWriteCount, useAppStore } from './appStore';

const me = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const write = (uid: string, id: string) => ({ v: 2, id, uid, op: 'upsert', table: 'records', row: { id }, enqueuedAt: '2026-11-16T10:00:00Z', attempts: 0 });

beforeEach(() => { store.clear(); useAppStore.setState({ authUid: me }); });

describe('changes waiting when signing out', () => {
  it('counts only the signed-in person\'s own queued changes', () => {
    expect(ownQueuedWriteCount()).toBe(0);
    store.set('wassell_pending_sync', JSON.stringify([write(me, 'a'), write(me, 'b'), write(other, 'c')]));
    expect(ownQueuedWriteCount()).toBe(2);
    useAppStore.setState({ authUid: null });
    expect(ownQueuedWriteCount()).toBe(0);
  });
});
