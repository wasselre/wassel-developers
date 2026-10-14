import { describe, it, expect, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: fixture.rpc } }));
import { loadSalesPolicy } from './client';
describe('sales policy concurrent reads', () => {
  it('shares concurrent reads only within the same identity and retries failures', async () => {
    let finish: (result: unknown) => void = () => {};
    fixture.rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = loadSalesPolicy('one');
    expect(loadSalesPolicy('one')).toBe(first);
    fixture.rpc.mockResolvedValueOnce({ data: { hot_lead_minutes: 9 }, error: null });
    expect(await loadSalesPolicy('two')).toEqual({ hot_lead_minutes: 9 });
    finish({ data: { hot_lead_minutes: 7 }, error: null });
    expect(await first).toEqual({ hot_lead_minutes: 7 });
    expect(fixture.rpc).toHaveBeenCalledTimes(2);
    fixture.rpc.mockResolvedValueOnce({ data: null, error: { message: 'synthetic failure' } });
    await expect(loadSalesPolicy('one')).rejects.toThrow('synthetic failure');
    fixture.rpc.mockResolvedValueOnce({ data: { hot_lead_minutes: 6 }, error: null });
    expect(await loadSalesPolicy('one')).toEqual({ hot_lead_minutes: 6 });
  });
});
