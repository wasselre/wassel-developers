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

/**
 * Display-only keys records_boot also leaves out, per model name (2026-10-20,
 * migration 20261020170000): a third of the compressed login read — clients'
 * notes 1.1 of 1.9 MB, the two call transcripts 0.4 of 0.7 MB. Unlike the
 * server-only keys the app shows them, so they are read from `records` when
 * needed (lib/recordHydration.ts): one row when a client or a call opens, a
 * whole model before a search, sort or export that needs them. Until then a
 * row from the login read, the device copy or the catch-up simply lacks them
 * — never "no notes". A save that leaves one out keeps the stored value, and
 * clients' notes only ever gain entries (trigger a0_alk_keep_server_keys).
 * The device record cache does not store them either.
 */
export const BOOT_SLIM_KEYS: Readonly<Record<string, readonly string[]>> = {
  clients: ['notes'],
  phone_calls: ['maqsam_segments', 'transcription_text'],
};

const NO_KEYS: readonly string[] = [];

/** The display-only keys records_boot leaves out of this model's rows. */
export function bootSlimKeys(modelName: string | null | undefined): readonly string[] {
  return (modelName && Object.prototype.hasOwnProperty.call(BOOT_SLIM_KEYS, modelName) ? BOOT_SLIM_KEYS[modelName] : undefined) ?? NO_KEYS;
}

/**
 * A save of an existing record of a model with display-only keys: what goes
 * to the server (`sent`, the caller's data as it is) and what the store keeps
 * meanwhile (`local`), mirroring what the server will hold:
 *   • a key the save leaves out keeps its stored value on the server, so the
 *     local copy keeps the value this tab had (a slim row stays slim);
 *   • a key the save sends that this tab never read (a slim row) is merged or
 *     written by the server; the local copy drops it so readers read it again;
 *   • an append-only list (clients' notes) the save sends keeps every entry
 *     this tab knew, plus the sent ones (the server keeps the rest too).
 * `local === data` when nothing applies.
 */
export function displayKeysForSave(
  modelName: string | null | undefined,
  previous: { data: Record<string, unknown> } | null | undefined,
  data: Record<string, unknown>,
): { local: Record<string, unknown>; sent: Record<string, unknown> } {
  const keys = bootSlimKeys(modelName);
  if (!previous || keys.length === 0) return { local: data, sent: data };
  let local = data;
  const edit = (): Record<string, unknown> => (local === data ? (local = { ...data }) : local);
  for (const k of keys) {
    const had = k in previous.data;
    if (!(k in data)) {
      if (had) edit()[k] = previous.data[k];
    } else if (!had) {
      delete edit()[k];
    } else if (isAppendOnlyKey(modelName, k)) {
      const merged = notesUnion(previous.data[k], data[k]);
      if (merged !== data[k]) edit()[k] = merged;
    }
  }
  return { local, sent: data };
}

/** Keys whose list only ever gains entries on the server (per model name). */
export const APPEND_ONLY_KEYS: Readonly<Record<string, readonly string[]>> = { clients: ['notes'] };

export function isAppendOnlyKey(modelName: string | null | undefined, key: string): boolean {
  return !!modelName && (APPEND_ONLY_KEYS[modelName]?.includes(key) ?? false);
}

function entryId(e: unknown): string | null {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  const id = (e as { id?: unknown }).id;
  return typeof id === 'string' ? id : id == null ? null : String(id);
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * What the database keeps when `written` is saved over `stored` for an
 * append-only list (clients' notes; alkhoyool_private.notes_union, migration
 * 20261020170000): every stored entry in its order — the written copy of an
 * entry with the same id winning — then the written entries the stored list
 * does not have. A written value that is not a list leaves the stored list as
 * it is; a stored value that is not a list is replaced.
 */
export function notesUnion(stored: unknown, written: unknown): unknown {
  if (!Array.isArray(stored)) return written;
  if (!Array.isArray(written)) return stored;
  const writtenById = new Map<string, unknown>();
  for (const w of written) {
    const id = entryId(w);
    if (id !== null && !writtenById.has(id)) writtenById.set(id, w);
  }
  const storedIds = new Set<string>();
  const out: unknown[] = stored.map((s) => {
    const id = entryId(s);
    if (id === null) return s;
    storedIds.add(id);
    return writtenById.has(id) ? writtenById.get(id) : s;
  });
  for (const w of written) {
    const id = entryId(w);
    if (id !== null ? storedIds.has(id) : stored.some((s) => sameJson(s, w))) continue;
    out.push(w);
  }
  return out;
}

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
