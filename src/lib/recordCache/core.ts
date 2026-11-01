// ─────────────────────────────────────────────────────────────────
// Device record cache — pure rules (no IndexedDB, no network, no store).
//
// The browser keeps every boot-loaded record in IndexedDB so a reload paints
// from the device and asks the server only for what changed (ported from
// Wassel CRM's record cache, 2026-10-19). Everything that decides WHETHER a
// cached row may be shown lives here, so it can be unit tested in node:
//
//   * fingerprints — the copy is tied to everything the database's row
//     security reads about the signed-in person (their users row and the
//     workspace access `app_access_me` returns) and to each model's
//     definition; a change to either invalidates it;
//   * row merging — the server's `version` (moved by every UPDATE) decides
//     which copy of a row is newer, never the client clock;
//   * cursors — Postgres timestamps compared exactly (microseconds), with a
//     safety margin so rows committed late are fetched again, never skipped;
//   * digests — (row count, sum of versions) per model, compared against the
//     server's own count under the caller's row security to find deletes,
//     rows that left the person's scope, and anything a cursor missed.
// ─────────────────────────────────────────────────────────────────

import type { AppModel, AppRecord, Profile, User } from '@/types';
import { BOOT_SERVER_ONLY_KEYS } from '@/lib/bootRecords';

/** Bump to discard every device copy (row shape or cache logic changed).
 *  2 (2026-10-20): rows without the display-only keys (BOOT_SLIM_KEYS). */
export const CACHE_FORMAT = 2;

/** A copy not written for this long is thrown away instead of caught up. */
export const MAX_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * How far back each delta re-reads before its cursor. A row's `updated_at` is
 * its writer's transaction START (now()), so a transaction that commits after
 * a sync read past its timestamp would otherwise be skipped forever. PostgREST
 * transactions are capped by statement_timeout (8 s for signed-in users, 60 s
 * for the service role), so five minutes covers every API writer with room to
 * spare — and a read replica running seconds behind as well.
 */
export const CURSOR_MARGIN_MS = 5 * 60 * 1000;

/**
 * Keys inside record data that only the server writes and reads. The login
 * read leaves them out (records_boot, migration 20261018234500) and a save
 * that leaves them out keeps them (trigger a0_alk_keep_server_keys), so the
 * device copy never stores them either — a realtime payload carries them.
 */
export const SERVER_ONLY_KEYS: readonly string[] = BOOT_SERVER_ONLY_KEYS;

export interface CacheCursor {
  /** Postgres timestamptz text exactly as PostgREST returned it. */
  ts: string;
  id: string;
}

export const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

// ─── Hashing ─────────────────────────────────────────────────────

/** cyrb53 — fast 53-bit string hash. Not cryptographic; used only to notice
 *  that permissions or a model definition changed. */
export function hashString(input: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// ─── Fingerprints ────────────────────────────────────────────────

/**
 * Everything the database's row security reads about the caller. In
 * this product that is NOT the profile's model permissions (those policies are
 * the service role's): it is the users row (is_active — the account boundary)
 * and the workspace access app_access_me reports (system owner, workspace
 * membership, the scope of every permission such as clients.view or
 * followups.assign). If any of it changes, the rows this device holds may no
 * longer be the rows this person may see, so the whole copy is dropped.
 * Changes in other people's data that move rows in or out of scope (a client
 * handed to another rep, a teammate joining) are found by the digest instead.
 * The profile id and its admin flag are included as well: harmless, and the
 * app's own screens read them.
 */
export function userFingerprint(user: User, profile: Profile | undefined, access: unknown): string {
  return hashString(JSON.stringify([
    user.id,
    user.is_active !== false,
    user.profile_id ?? null,
    profile?.id ?? null,
    profile?.is_admin === true,
    access ?? null,
  ]));
}

/** A model's cached rows are valid only for the definition they were loaded
 *  under: `updated_at` moves on every schema / settings write, and freezing
 *  changes the row shape (its own table), so both are included. */
export function modelFingerprint(model: Pick<AppModel, 'id' | 'updated_at' | 'is_hardcoded' | 'table_name'>): string {
  return hashString(JSON.stringify([model.id, model.updated_at ?? '', model.is_hardcoded === true, model.table_name ?? null]));
}

// ─── Current user (same rule as initialize()) ────────────────────

/** Resolve the app user for an auth session exactly as initialize() does:
 *  by the immutable auth_uid first, by email only for unbound rows. */
export function resolveCacheUser(
  users: User[],
  authUid: string | null,
  authEmail: string | null,
): User | undefined {
  if (authUid) {
    const byUid = users.find((u) => u.auth_uid === authUid);
    if (byUid) return byUid;
  }
  if (!authEmail) return undefined;
  const needle = authEmail.toLowerCase();
  return users.find((u) => (u.email ?? '').toLowerCase() === needle);
}

// ─── Buckets ─────────────────────────────────────────────────────

/** Each model's rows are stored in up to 16 buckets keyed by the first hex
 *  digit of the record id (ids are random uuids, so buckets stay even), so a
 *  changed row rewrites ~1/16 of its model instead of all of it. */
export function bucketOf(id: string): string {
  // Char codes, not a regex: this runs for every row the copy holds.
  const code = id.charCodeAt(0);
  if ((code >= 48 && code <= 57) || (code >= 97 && code <= 102)) return id[0]!;
  if (code >= 65 && code <= 70) return String.fromCharCode(code + 32);
  return '_';
}

/** The row as the login read returns it: without the server-only keys, nor
 *  `alsoDrop` (its model's display-only keys, bootRecords.BOOT_SLIM_KEYS). The
 *  input itself when it carries none of them (the common case). */
export function withoutServerKeys(row: AppRecord, alsoDrop: readonly string[] = []): AppRecord {
  const data = row.data as Record<string, unknown> | null | undefined;
  if (!data || typeof data !== 'object') return row;
  let has = false;
  for (const k of SERVER_ONLY_KEYS) {
    if (k in data) { has = true; break; }
  }
  if (!has) for (const k of alsoDrop) {
    if (k in data) { has = true; break; }
  }
  if (!has) return row;
  const slim: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (!SERVER_ONLY_KEYS.includes(k) && !alsoDrop.includes(k)) slim[k] = v;
  return { ...row, data: slim };
}

// ─── Timestamps ──────────────────────────────────────────────────

/**
 * Parse a Postgres/PostgREST timestamp into [epoch ms, microsecond remainder].
 * PostgREST trims trailing zeros ("…:03.12+00:00") and realtime payloads can
 * differ in format, so neither string order nor Date.parse (milliseconds) is
 * exact. Returns null for unparseable input.
 */
export function parseTs(ts: string): [number, number] | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(ts.trim());
  if (!m) {
    const ms = Date.parse(ts);
    return Number.isNaN(ms) ? null : [ms, 0];
  }
  const [, date, time, frac = '', zone = 'Z'] = m;
  let offset = zone;
  if (offset !== 'Z' && /^[+-]\d{2}$/.test(offset)) offset = `${offset}:00`;
  if (offset !== 'Z' && /^[+-]\d{4}$/.test(offset)) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
  const base = Date.parse(`${date}T${time}${offset}`);
  if (Number.isNaN(base)) return null;
  const micros = Number((frac + '000000').slice(0, 6));
  return [base + Math.floor(micros / 1000), micros % 1000];
}

/** Exact comparison of two Postgres timestamps (negative: a earlier). */
export function compareTs(a: string, b: string): number {
  const pa = parseTs(a);
  const pb = parseTs(b);
  if (!pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
  return pa[0] !== pb[0] ? pa[0] - pb[0] : pa[1] - pb[1];
}

/** Compare (updated_at, id) keyset positions. */
export function compareCursor(a: CacheCursor, b: CacheCursor): number {
  const t = compareTs(a.ts, b.ts);
  if (t !== 0) return t;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function minCursor(a: CacheCursor | null, b: CacheCursor | null): CacheCursor | null {
  if (!a) return b;
  if (!b) return a;
  return compareCursor(a, b) <= 0 ? a : b;
}

/** The newest (updated_at, id) among rows, or `start` if none is newer. */
export function advanceCursor(start: CacheCursor | null, rows: Pick<AppRecord, 'id' | 'updated_at'>[]): CacheCursor | null {
  let best = start;
  for (const r of rows) {
    if (!r.updated_at) continue;
    const c = { ts: r.updated_at, id: r.id };
    if (!best || compareCursor(c, best) > 0) best = c;
  }
  return best;
}

/** Where the next delta starts reading: `margin` before the cursor. */
export function deltaStart(cursor: CacheCursor, marginMs = CURSOR_MARGIN_MS): CacheCursor {
  const p = parseTs(cursor.ts);
  if (!p) return { ts: cursor.ts, id: ZERO_UUID };
  return { ts: new Date(p[0] - marginMs).toISOString(), id: ZERO_UUID };
}

/**
 * Cursor for a snapshot produced by a full (multi-second) load: the newest
 * row seen, moved back by the load's own duration — a row updated during the
 * load may have been read before its update.
 */
export function cursorAfterFullLoad(rows: Pick<AppRecord, 'id' | 'updated_at'>[], loadMs: number): CacheCursor | null {
  const newest = advanceCursor(null, rows);
  if (!newest) return null;
  const p = parseTs(newest.ts);
  if (!p) return null;
  return { ts: new Date(p[0] - Math.max(0, loadMs)).toISOString(), id: ZERO_UUID };
}

// ─── Row merging ─────────────────────────────────────────────────

/**
 * Whether `incoming` (a server copy) should replace `local`. The server moves
 * `version` on every UPDATE, so a higher version is newer. A LOWER version
 * means the id was deleted and re-inserted (version restarts at 1) only if the
 * incoming row is also later in time; otherwise it is an older snapshot that
 * lost a race with a realtime event, and the local copy stays.
 */
export function shouldReplace(local: AppRecord | undefined, incoming: AppRecord): boolean {
  if (!local) return true;
  const lv = local.version ?? 0;
  const iv = incoming.version ?? 0;
  if (iv > lv) return true;
  if (iv < lv) return !!incoming.updated_at && !!local.updated_at && compareTs(incoming.updated_at, local.updated_at) > 0;
  return false;
}

// ─── Digests ─────────────────────────────────────────────────────

export interface ModelDigest {
  n: number;
  v: number;
}

export function digestOf(rows: Iterable<Pick<AppRecord, 'version'>>): ModelDigest {
  let n = 0;
  let v = 0;
  for (const r of rows) {
    n += 1;
    v += r.version ?? 0;
  }
  return { n, v };
}

/** Model ids whose local digest differs from the server's (absent = 0/0). */
export function mismatchedModels(
  local: Map<string, ModelDigest>,
  server: Map<string, ModelDigest>,
  modelIds: Iterable<string>,
): string[] {
  const out: string[] = [];
  for (const id of modelIds) {
    const l = local.get(id) ?? { n: 0, v: 0 };
    const s = server.get(id) ?? { n: 0, v: 0 };
    if (l.n !== s.n || l.v !== s.v) out.push(id);
  }
  return out;
}

/**
 * Compare the local rows of one model with the server's visible [id, version]
 * list: ids the server no longer shows are removed; ids missing locally or at
 * a different version are fetched again.
 */
export function diffAgainstServer(
  local: Iterable<Pick<AppRecord, 'id' | 'version'>>,
  server: Array<[string, number | null]>,
): { remove: string[]; fetch: string[] } {
  const serverVersions = new Map<string, number>();
  for (const [id, v] of server) serverVersions.set(id, v ?? 0);
  const localVersions = new Map<string, number>();
  for (const r of local) localVersions.set(r.id, r.version ?? 0);
  const remove: string[] = [];
  for (const id of localVersions.keys()) {
    if (!serverVersions.has(id)) remove.push(id);
  }
  const fetch: string[] = [];
  for (const [id, v] of serverVersions) {
    if (localVersions.get(id) !== v) fetch.push(id);
  }
  return { remove, fetch };
}
