import { describe, expect, it, vi } from 'vitest';
import { BULK_READ_CONCURRENCY, createReadBudget, createSingleFlight, readKeysetRows, readShardedKeysetRows, uuidShards } from './loading';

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

describe('sharded reads for the login records load', () => {
  const pageOf = <R extends { id: string }>(rows: R[]) => (q: { after?: string; through?: string; limit: number }) =>
    rows.filter(r => (!q.after || r.id > q.after) && (!q.through || r.id <= q.through)).slice(0, q.limit);

  it('splits every UUID into equal ranges with no gap or overlap', () => {
    const shards = uuidShards(32);
    expect(shards).toHaveLength(32);
    expect(shards[0]).toEqual({ after: undefined, through: '08000000-0000-0000-0000-000000000000' });
    expect(shards[1]).toEqual({ after: '08000000-0000-0000-0000-000000000000', through: '10000000-0000-0000-0000-000000000000' });
    expect(shards[31]).toEqual({ after: 'f8000000-0000-0000-0000-000000000000', through: 'ffffffff-ffff-ffff-ffff-ffffffffffff' });
    for (let i = 1; i < shards.length; i++) expect(shards[i]!.after).toBe(shards[i - 1]!.through);
    expect(() => uuidShards(24)).toThrow();
    expect(() => uuidShards(512)).toThrow();
  });

  it('loads every row exactly once and in order, including the boundaries and the extremes', async () => {
    const edges = ['00000000-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000000',
      '08000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff'];
    const rows = [...ids(29560), ...edges.map(id => ({ id }))].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const budget = createReadBudget(BULK_READ_CONCURRENCY);
    const requests: Array<{ after?: string; through?: string }> = [];
    let active = 0; let peak = 0;
    const result = await readShardedKeysetRows(q => budget(async () => {
      requests.push({ after: q.after, through: q.through });
      active++; peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
      return pageOf(rows)(q);
    }), r => r.id, 32);
    expect(result.map(r => r.id)).toEqual(rows.map(r => r.id));
    expect(peak).toBeLessThanOrEqual(BULK_READ_CONCURRENCY);
    // About 925 rows a range: one request each, no first page to wait for.
    expect(requests).toHaveLength(32);
    expect(requests.every(r => r.through)).toBe(true);
  });

  it('keeps walking a range that holds more than one page', async () => {
    const dense = Array.from({ length: 2500 }, (_, i) => ({ id: `0${i.toString(16).padStart(7, '0')}-0000-4000-8000-000000000000` }));
    const rows = [...dense, ...ids(100).filter(r => r.id > '10000000')];
    const result = await readShardedKeysetRows(async q => pageOf(rows)(q), r => r.id, 16);
    expect(result.map(r => r.id)).toEqual(rows.map(r => r.id).sort());
  });

  it('rejects the whole read when any page fails', async () => {
    const rows = ids(5000);
    await expect(readShardedKeysetRows(async q => {
      if (q.after === '80000000-0000-0000-0000-000000000000') throw new Error('offline');
      return pageOf(rows)(q);
    }, r => r.id, 16)).rejects.toThrow('offline');
  });
});
