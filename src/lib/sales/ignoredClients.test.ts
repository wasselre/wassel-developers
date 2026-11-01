import { afterEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { forgetIgnoredClients, loadIgnoredClients } from './ignoredClients';

const client = (answers: Array<{ data?: unknown; error?: { message: string } | null }>) => {
  const rpc = vi.fn(async () => ({ data: null, error: null, ...answers.shift() }));
  return { value: { rpc } as unknown as SupabaseClient, rpc };
};
afterEach(() => forgetIgnoredClients());

it('reads the ignored clients and phones as sets', async () => {
  const mock = client([{ data: { clients: ['c1', 'c2'], phones: ['966500000001'] } }]);
  const ignored = await loadIgnoredClients(mock.value, 0);
  expect([...ignored.clients]).toEqual(['c1', 'c2']);
  expect(ignored.phones.has('966500000001')).toBe(true);
  expect(mock.rpc).toHaveBeenCalledWith('app_dashboard_ignored');
});
it('shares one answer for a few minutes, then asks again', async () => {
  const mock = client([{ data: { clients: ['c1'], phones: [] } }, { data: { clients: [], phones: [] } }]);
  await loadIgnoredClients(mock.value, 0);
  await loadIgnoredClients(mock.value, 60_000);
  expect(mock.rpc).toHaveBeenCalledTimes(1);
  expect((await loadIgnoredClients(mock.value, 6 * 60_000)).clients.size).toBe(0);
  expect(mock.rpc).toHaveBeenCalledTimes(2);
});
it('fails rather than counting everyone, and does not keep the failure', async () => {
  const mock = client([{ error: { message: 'Permission required: sales dashboards' } }, { data: { clients: [], phones: [] } }]);
  await expect(loadIgnoredClients(mock.value, 0)).rejects.toThrow('Permission required');
  await expect(loadIgnoredClients(mock.value, 1)).resolves.toBeTruthy();
  await expect(loadIgnoredClients(client([{ data: { clients: 'x' } }]).value, 10 * 60_000)).rejects.toThrow('could not be read');
});
