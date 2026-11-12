import { CACHE_NAMESPACE } from '@/lib/isolation/policy';

/** Drafts older than this are dropped when read (G1). */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const MARKER = ':standard-draft:';
/** Drafts written before keys were scoped (batch 3, round 0). */
const LEGACY_PREFIX = 'standard-draft:';
const RECENT_MARKER = ':standard-recent:';
/** SearchPicker recent choices written before they were scoped to the person (shared fixes, 2026-11-12). */
const LEGACY_RECENT_PREFIX = 'standard-search:';
const RECENT_LIMIT = 5;

export interface StoredDraft<T> {
  savedAt: number;
  /** The record's updated_at when the draft was written; null for a new record. */
  baseVersion: string | null;
  value: T;
}

/**
 * `wassel-developers:<company project ref>:<userId>:standard-draft:<key>`. CACHE_NAMESPACE is the app namespace and
 * already ends with the company's project ref (one company, one project), so a draft never crosses companies or people.
 */
export function draftStorageKey(userId: string | null | undefined, key: string) {
  return `${CACHE_NAMESPACE}${userId || 'signed-out'}${MARKER}${key}`;
}

function storage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function newer(recordVersion: string, draftVersion: string | null) {
  if (!draftVersion) return true;
  const record = Date.parse(recordVersion);
  const draft = Date.parse(draftVersion);
  if (Number.isNaN(record) || Number.isNaN(draft)) return recordVersion !== draftVersion;
  return record > draft;
}

export function removeDraft(storageKey: string) {
  try {
    storage()?.removeItem(storageKey);
  } catch {
    return;
  }
}

/**
 * The stored draft, or null when there is none, it is malformed, older than seven days, or the record changed on
 * the server after the draft was written (its updated_at is newer than the draft's base version).
 */
export function readDraft<T>(storageKey: string, baseVersion: string | null | undefined, now = Date.now()): StoredDraft<T> | null {
  let stored: unknown;
  try {
    const text = storage()?.getItem(storageKey);
    if (text === null || text === undefined) return null;
    stored = JSON.parse(text);
  } catch {
    removeDraft(storageKey);
    return null;
  }
  const draft = stored as Partial<StoredDraft<T>> | null;
  const valid = draft && typeof draft === 'object' && typeof draft.savedAt === 'number' && 'value' in draft;
  const expired = valid && now - draft.savedAt! > DRAFT_MAX_AGE_MS;
  const stale = valid && baseVersion ? newer(baseVersion, draft.baseVersion ?? null) : false;
  if (!valid || expired || stale) {
    removeDraft(storageKey);
    return null;
  }
  return { savedAt: draft.savedAt!, baseVersion: draft.baseVersion ?? null, value: draft.value as T };
}

export function writeDraft<T>(storageKey: string, value: T, baseVersion: string | null | undefined, now = Date.now()) {
  try {
    const draft: StoredDraft<T> = { savedAt: now, baseVersion: baseVersion ?? null, value };
    storage()?.setItem(storageKey, JSON.stringify(draft));
  } catch {
    return;
  }
}

function removeKeys(matches: (key: string) => boolean) {
  const store = storage();
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && matches(key)) keys.push(key);
    }
    keys.forEach((key) => store.removeItem(key));
  } catch {
    return;
  }
}

/**
 * `wassel-developers:<company project ref>:<userId>:standard-recent:<key>`, the same per-company, per-person namespace
 * as drafts. Null while nobody is signed in: recent choices are never kept for a signed-out device.
 */
export function recentStorageKey(userId: string | null | undefined, key: string) {
  return userId ? `${CACHE_NAMESPACE}${userId}${RECENT_MARKER}${key}` : null;
}

export function readRecentChoices(storageKey: string | null): string[] {
  if (!storageKey) return [];
  try {
    const stored = storage()?.getItem(storageKey);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((value): value is string => typeof value === 'string'))].slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

/** Puts value first in the person's recent choices and returns the new list; writes nothing without a key. */
export function rememberRecentChoice(storageKey: string | null, current: string[], value: string) {
  const next = [value, ...current.filter((item) => item !== value)].slice(0, RECENT_LIMIT);
  if (!storageKey) return next;
  try {
    storage()?.setItem(storageKey, JSON.stringify(next));
  } catch {
    return next;
  }
  return next;
}

let legacyRecentsPurged = false;

/** Once per page load: drops the unscoped `standard-search:*` recent choices older builds left on the device. */
export function purgeLegacyRecentChoices() {
  if (legacyRecentsPurged) return;
  legacyRecentsPurged = true;
  removeKeys((key) => key.startsWith(LEGACY_RECENT_PREFIX));
}

/** Test hook: lets the once-per-load purge run again. */
export function resetLegacyRecentPurgeForTests() {
  legacyRecentsPurged = false;
}

/**
 * Removes every standard draft and recent choice on this device; called at sign-out and when the session ends, so a
 * shared device keeps no client data or choices.
 */
export function clearAllStandardDrafts() {
  removeKeys((key) => key.includes(MARKER) || key.startsWith(LEGACY_PREFIX)
    || key.includes(RECENT_MARKER) || key.startsWith(LEGACY_RECENT_PREFIX));
}
