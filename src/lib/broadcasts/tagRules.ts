/**
 * Broadcast tag rules over the clients' own tags (owner, 2026-10-12):
 * must have all of `has`, none of `not`, and with `only`, no tag outside `has`
 * ("بنك الأرقام only"; "بنك الأرقام but not متابعة المبيعات").
 */
import type { AppRecord } from '@/types';

export interface TagRules { has: string[]; not: string[]; only: boolean }
export const EMPTY_TAG_RULES: TagRules = { has: [], not: [], only: false };

export const tagRulesActive = (r: TagRules | null | undefined): r is TagRules => !!r && (r.has.length > 0 || r.not.length > 0);

/** A client's tags as stored on the record (array of strings). */
export function clientTags(record: Pick<AppRecord, 'data'>): string[] {
  const v = (record.data as Record<string, unknown>).tags;
  return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim()) : [];
}

export function matchesTagRules(tags: readonly string[], r: TagRules): boolean {
  const own = new Set(tags);
  if (!r.has.every((t) => own.has(t))) return false;
  if (r.not.some((t) => own.has(t))) return false;
  if (r.only && [...own].some((t) => !r.has.includes(t))) return false;
  return true;
}

export function applyTagRules(ids: readonly string[], tagsById: ReadonlyMap<string, readonly string[]>, r: TagRules | null | undefined): string[] {
  if (!tagRulesActive(r)) return [...ids];
  return ids.filter((id) => matchesTagRules(tagsById.get(id) ?? [], r));
}
