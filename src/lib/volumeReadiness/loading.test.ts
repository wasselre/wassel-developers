import { describe, expect, it, vi } from 'vitest';
import { BULK_READ_CONCURRENCY, createReadBudget, createSingleFlight, readKeysetRows } from './loading';

const ids = (count: number) => Array.from({ length: count }, (_, i) => ({ id: (BigInt(i) * ((1n << 128n) / BigInt(count))).toString(16).padStart(32, '0').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') }));
describe('bulk reads under import load', () => {
  it('loads all 24692 UUID rows exactly once, including zero and range boundaries', async () => {
    const rows = ids(24692);
    const budget = createReadBudget(BULK_READ_CONCURRENCY);
    let active = 0; let peak = 0;
    const result = await readKeysetRows(async q => budget(async () => {
      active++; peak = Math.max(peak, active);
      await Promise.resolve();
      const page = rows.filter(r => (!q.after || r.id > q.after) && (!q.through || r.id <= q.through)).slice(0, q.limit);
      active--;
      return page;
    }), r => r.id);
    expect(result.map(r => r.id)).toEqual(rows.map(r => r.id));
    expect(new Set(result.map(r => r.id)).size).toBe(rows.length);
    expect(peak).toBeLessThanOrEqual(BULK_READ_CONCURRENCY);
  });
  it('walks 2501 session-name keys without UUID bounds', async () => {
    const rows = Array.from({ length: 2501 }, (_, i) => ({ device_id: `session-${String(i).padStart(5, '0')}` }));
    const result = await readKeysetRows(async q => {
      expect(q.through).toBeUndefined();
      return rows.filter(r => !q.after || r.device_id > q.after).slice(0, q.limit);
    }, r => r.device_id, false);
    expect(result).toEqual(rows);
  });
  it('does not publish a partial snapshot on failure, and releases its read slot', async () => {
    const rows = ids(2000); const budget = createReadBudget(1);
    await expect(readKeysetRows(q => budget(async () => {
      if (q.after) throw new Error('offline');
      return rows.slice(0, 1000);
    }), r => r.id)).rejects.toThrow('offline');
    expect(await budget(async () => 'recovered')).toBe('recovered');
  });
  it('coalesces duplicate refreshes but retries after failure or completion', async () => {
    const single = createSingleFlight<string>();
    const read = vi.fn(async () => 'complete');
    expect(await Promise.all([single('chats', read), single('chats', read)])).toEqual(['complete', 'complete']);
    expect(read).toHaveBeenCalledTimes(1);
    await single('chats', read); expect(read).toHaveBeenCalledTimes(2);
    await expect(single('chats', async () => { throw new Error('failed'); })).rejects.toThrow();
    expect(await single('chats', read)).toBe('complete');
  });
});
