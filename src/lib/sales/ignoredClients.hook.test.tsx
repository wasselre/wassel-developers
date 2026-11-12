import { act, create } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import { forgetIgnoredClients, useIgnoredClients } from './ignoredClients';

afterEach(() => { forgetIgnoredClients(); rpc.mockReset(); });

let current: ReturnType<typeof useIgnoredClients> | null = null;
function Probe() { current = useIgnoredClients(); return null; }
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

it('reads again on reload after a failed read (the report\'s retry)', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'down' } })
    .mockResolvedValueOnce({ data: { clients: ['c1'], phones: [] }, error: null });
  let renderer: ReturnType<typeof create> | null = null;
  await act(async () => { renderer = create(<Probe />); });
  await settle();
  expect(current?.failed).toBe(true);
  await act(async () => { current!.reload(); });
  await settle();
  expect(current?.failed).toBe(false);
  expect(current?.ignored?.clients.has('c1')).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(2);
  act(() => renderer!.unmount());
});
