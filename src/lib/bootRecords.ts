// ─────────────────────────────────────────────────────────────────
// Login records load (2026-10-18, owner: "super slow on phone").
//
// Wave 1 read every visible record from unified_records: about 42 MB of JSON
// for the owner, as one first page and then 15 ranges walked two or three
// pages deep, and only after the models table had arrived. Now:
//
//   • Rows of ordinary models come from records_boot: records without the
//     server-only keys source_import, source_import_hash and maqsam_payload,
//     a quarter of the bytes (supabase/migrations/20261018234500_*). A save
//     that leaves those keys out keeps them on the server. Frozen models live
//     in their own tables and still come from unified_records. Opening one
//     record, realtime and the catch-up sweep still bring full rows.
//   • The read starts from the model list this browser saved last time; the
//     fresh list is compared when it lands and the read is repeated in the
//     rare case the plan changed.
//   • A large read requests all its id ranges at once, about one page each,
//     sized from the row count of the previous login.
// ─────────────────────────────────────────────────────────────────
import type { AppModel } from '@/types';
import { bootExcludedModelIds } from './lazyModels';

/** The slimmed view of `records` that wave 1 and the second wave read. */
export const BOOT_RECORDS_VIEW = 'records_boot';

/** The keys records_boot leaves out (and a save that leaves them out keeps on
 *  the server). The device record cache never stores them either. */
export const BOOT_SERVER_ONLY_KEYS: readonly string[] = ['source_import', 'source_import_hash', 'maqsam_payload'];

export interface BootRecordsPlan {
  /** Models the login read leaves out (summary, lazy and second-wave models). */
  excluded: string[];
  /** Frozen models (own tables) the login read takes from unified_records. */
  frozen: string[];
}

type PlanModel = Pick<AppModel, 'id' | 'name' | 'is_hardcoded'>;

/** `alsoExclude`: models this boot loads on another path (with the device
 *  record cache on, client options load after the first paint). */
export function bootRecordsPlan(models: PlanModel[], alsoExclude: readonly string[] = []): BootRecordsPlan {
  const excluded = [...new Set([...bootExcludedModelIds(models), ...alsoExclude])].sort();
  const skip = new Set(excluded);
  const frozen = models.filter((m) => m.is_hardcoded && !skip.has(m.id)).map((m) => m.id).sort();
  return { excluded, frozen };
}

export function samePlan(a: BootRecordsPlan, b: BootRecordsPlan): boolean {
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  return same(a.excluded, b.excluded) && same(a.frozen, b.frozen);
}

/** Frozen models among `modelIds`, for the second wave's own read. */
export function frozenAmong(models: PlanModel[], modelIds: string[]): string[] {
  const frozen = new Set(models.filter((m) => m.is_hardcoded).map((m) => m.id));
  return modelIds.filter((id) => frozen.has(id));
}

/** How many id ranges the login read requests at once, from the previous
 * login's row count: 0 (one first page, then ranges, as before) for a small
 * set, otherwise the fewest of 8, 16, 32 or 64 that keep a range to about
 * one 1,000-row page. Fewer, fuller requests won on 2026-10-18 for the
 * owner's 29,276 rows: 32 ranges 5.5 s, 16 ranges (two pages each) 5.9 s,
 * 64 ranges 6.1 s. 32 when the count is unknown (a first login). */
export function bootShardCount(lastRowCount: number | null | undefined): number {
  if (lastRowCount == null || !Number.isFinite(lastRowCount)) return 32;
  if (lastRowCount < 1500) return 0;
  let shards = 8;
  while (shards < 64 && lastRowCount / shards > 1000) shards *= 2;
  return shards;
}
