/** Shared budget for bulk page reads, across tables and concurrent refreshes.
 * Small configuration reads remain one request; large walks cannot each open
 * sixteen independent lanes and swamp an interactive thread's connection. */
export function createReadBudget(concurrency: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(read: () => Promise<T>): Promise<T> => {
    if (active >= concurrency) await new Promise<void>(resolve => waiting.push(resolve));
    else active += 1;
    try { return await read(); }
    finally {
      const next = waiting.shift();
      if (next) next(); // transfer this occupied slot directly to the waiter
      else active -= 1;
    }
  };
}

export function createSingleFlight<T>() {
  const pending = new Map<string, Promise<T>>();
  return (key: string, read: () => Promise<T>): Promise<T> => {
    const existing = pending.get(key);
    if (existing) return existing;
    const request = Promise.resolve().then(read).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}

/** 12 page reads in flight, up from 6. From Saudi Arabia every read of the
 * Sydney database is a ~525 ms round trip, and login walks many 1,000-row
 * keyset pages, so with 6 lanes the pages stacked up in waves. Browsers reach
 * supabase.co over HTTP/2, one multiplexed connection, so the HTTP/1.1 limit
 * of six connections per host that 6 mirrored does not apply. 12 halves the
 * waves and still caps a sharded walk (up to 15 ranges) below full fan-out. */
export const BULK_READ_CONCURRENCY = 12;
export const bulkReadBudget = createReadBudget(BULK_READ_CONCURRENCY);
/** PostgREST caps a response at 1,000 rows; keep pages at that size. */
export const BULK_PAGE_SIZE = 1000;
export interface KeysetPage { after?: string; through?: string; limit: number }

/** Every row with after < key <= through (no bound when undefined), in key
 * order, one full page at a time. */
async function walkRange<T>(
  page: (request: KeysetPage) => Promise<T[]>,
  key: (row: T) => string,
  after: string | undefined,
  through: string | undefined,
): Promise<T[]> {
  const out: T[] = [];
  let cursor = after;
  for (;;) {
    const rows = await page({ after: cursor, through, limit: BULK_PAGE_SIZE });
    out.push(...rows);
    if (rows.length < BULK_PAGE_SIZE) return out;
    const next = key(rows[rows.length - 1]!);
    if (!next || (cursor !== undefined && next <= cursor)) throw new Error('Bulk read cursor did not advance.');
    cursor = next;
  }
}

/** Complete reads with no OFFSET and no silent 1000-row truncation. The
 * transport must sort by the same unique key used for after/through. UUID
 * tables use disjoint ranges; string keys walk sequentially, without UUID
 * bounds (WhatsApp session names are not UUIDs). A failed page rejects the
 * whole snapshot; callers must retain their previous complete state. */
export async function readKeysetRows<T>(
  page: (request: KeysetPage) => Promise<T[]>,
  key: (row: T) => string,
  shardUuid = true,
): Promise<T[]> {
  const head = await page({ limit: BULK_PAGE_SIZE });
  if (head.length < BULK_PAGE_SIZE) return head;
  const last = key(head[head.length - 1]!);
  const walk = (after: string, through?: string) => walkRange(page, key, after, through);
  if (!shardUuid || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(last)) {
    return head.concat(await walk(last));
  }
  const bounds = '123456789abcdef'.split('').map(n => `${n}0000000-0000-0000-0000-000000000000`);
  bounds.push('ffffffff-ffff-ffff-ffff-ffffffffffff');
  const ranges: Array<{ after: string; through: string }> = [];
  let after = last;
  for (const through of bounds) if (through > after) {
    ranges.push({ after, through });
    after = through;
  }
  const rest = await Promise.all(ranges.map(r => walk(r.after, r.through)));
  return head.concat(...rest);
}

const MAX_UUID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

/** `count` (a power of two, 2 to 256) equal UUID ranges covering every UUID:
 * (none, b1], (b1, b2], …, (bN-1, ffffffff-…]. */
export function uuidShards(count: number): Array<{ after?: string; through: string }> {
  if (!Number.isInteger(count) || count < 2 || count > 256 || (count & (count - 1)) !== 0) {
    throw new Error(`uuidShards: ${count} is not a power of two between 2 and 256`);
  }
  const step = 256 / count;
  const bound = (i: number) => `${(i * step).toString(16).padStart(2, '0')}000000-0000-0000-0000-000000000000`;
  return Array.from({ length: count }, (_, i) => ({
    after: i === 0 ? undefined : bound(i),
    through: i === count - 1 ? MAX_UUID : bound(i + 1),
  }));
}

/** readKeysetRows for a UUID table known to be large (2026-10-18): every range
 * is requested at once instead of after a first page, so the walk saves a
 * round trip and, with ranges of about one page, no range waits on its own
 * earlier pages. The page function should apply the shared read budget. Same
 * guarantees: complete, in key order, and a failed page rejects the whole read. */
export async function readShardedKeysetRows<T>(
  page: (request: KeysetPage) => Promise<T[]>,
  key: (row: T) => string,
  shards: number,
): Promise<T[]> {
  const parts = await Promise.all(uuidShards(shards).map(r => walkRange(page, key, r.after, r.through)));
  return ([] as T[]).concat(...parts);
}
