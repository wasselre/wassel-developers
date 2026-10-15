import { useRef } from 'react';
import type { AppRecord } from '@/types';

export type RecordsMap = Record<string, AppRecord[]>;

/** The `records[modelId]` buckets one computation read. */
export interface RecordsReads {
  /** The bucket seen for each model id read (undefined when the model had none). */
  readonly buckets: Map<string, AppRecord[] | undefined>;
  /** Set when the computation enumerated the map; any replacement then counts. */
  whole: boolean;
}

/** A read-only view of `records` that notes every bucket read through it. */
export function trackRecordsReads(records: RecordsMap): { view: RecordsMap; reads: RecordsReads } {
  const reads: RecordsReads = { buckets: new Map(), whole: false };
  const view = new Proxy(records, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof key === 'string' && !reads.buckets.has(key)) reads.buckets.set(key, value as AppRecord[] | undefined);
      return value;
    },
    has(target, key) { reads.whole = true; return Reflect.has(target, key); },
    ownKeys(target) { reads.whole = true; return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, key) { reads.whole = true; return Reflect.getOwnPropertyDescriptor(target, key); },
  });
  return { view, reads };
}

/** True while every bucket the computation read is still the same array. */
export function recordsReadsCurrent(reads: RecordsReads, readFrom: RecordsMap, records: RecordsMap): boolean {
  if (reads.whole) return readFrom === records;
  for (const [key, seen] of reads.buckets) if (records[key] !== seen) return false;
  return true;
}

export type RecordsMemo<T> = (build: (records: RecordsMap) => T, records: RecordsMap, deps: readonly unknown[]) => T;

/** One memo slot; see {@link useRecordsMemo}. */
export function createRecordsMemo<T>(): RecordsMemo<T> {
  let cache: { value: T; deps: readonly unknown[]; readFrom: RecordsMap; reads: RecordsReads } | null = null;
  return (build, records, deps) => {
    if (cache && cache.deps.length === deps.length && cache.deps.every((dep, i) => Object.is(dep, deps[i]))
        && recordsReadsCurrent(cache.reads, cache.readFrom, records)) return cache.value;
    const { view, reads } = trackRecordsReads(records);
    const value = build(view);
    cache = { value, deps, readFrom: records, reads };
    return value;
  };
}

/**
 * `useMemo` for a computation over the store's `records` map. `build` gets a
 * tracking view of `records` and must read records only through it; the result
 * is reused until a dependency changes or a bucket it read is replaced. The
 * store swaps only the written model's bucket, so a change in a model the
 * computation never read no longer reruns it, and the result is the same as a
 * fresh run because every input it read is unchanged.
 */
export function useRecordsMemo<T>(build: (records: RecordsMap) => T, records: RecordsMap, deps: readonly unknown[]): T {
  const memo = useRef<RecordsMemo<T> | null>(null);
  memo.current ??= createRecordsMemo<T>();
  return memo.current(build, records, deps);
}
