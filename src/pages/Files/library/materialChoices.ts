/**
 * What each filter of Marketing material can offer, and how many files stand behind it.
 *
 * The search counts what it FOUND, so once "Design" is on, its answer knows no other type. To let a person add a second
 * one, the counts read while that filter was off are kept, and used as long as everything else asked stays the same.
 * When it does not, the names stay and the numbers that are no longer known are left out, never guessed.
 */
import type { BusinessFileFacets, LibraryFilters } from '@/types';

/** The filters where several values mean "any of them". (Several tags mean "all of them", so their counts stay right.) */
export const ANY_OF = {
  document_type: 'document_type', reach: 'reach', kind: 'kind', owner_user_id: 'owner_user_id', status: 'status', origin: 'origin', role: 'role', linked_model: 'linked_model',
} as const satisfies Partial<Record<keyof LibraryFilters, keyof BusinessFileFacets>>;
export type AnyOfKey = keyof typeof ANY_OF;

/** The question an answer's counts belong to. */
export interface Asked { q: string; filters: LibraryFilters }
export type RememberedCounts = Partial<Record<AnyOfKey, { rest: string; counts: Record<string, number> }>>;

/** Everything asked except one filter, as one comparable text. */
function rest({ q, filters }: Asked, key: AnyOfKey): string {
  const others = Object.entries(filters).filter(([name]) => name !== key).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([q.trim(), others]);
}

export function rememberCounts(before: RememberedCounts, asked: Asked, facets: BusinessFileFacets): RememberedCounts {
  const next = { ...before };
  for (const key of Object.keys(ANY_OF) as AnyOfKey[]) {
    if (asked.filters[key] === undefined) next[key] = { rest: rest(asked, key), counts: facets[ANY_OF[key]] ?? {} };
  }
  return next;
}

export interface Choice { value: string; count?: number }

/** One filter's choices, most files first. `known` adds values the counts cannot name, such as the company's types. */
export function choicesOf(
  key: AnyOfKey, now: Asked, facets: BusinessFileFacets | null, remembered: RememberedCounts, known: readonly string[] = [],
): Choice[] {
  const chosen = now.filters[key];
  const on: string[] = chosen === undefined ? [] : Array.isArray(chosen) ? chosen : [chosen];
  const current = facets?.[ANY_OF[key]] ?? {};
  const kept = remembered[key];
  const counts = on.length > 0 && kept?.rest === rest(now, key) ? kept.counts : current;
  const names = new Set([...Object.keys(counts), ...on, ...(on.length > 0 ? [...Object.keys(kept?.counts ?? {}), ...known] : [])]);
  return [...names].map((value) => ({ value, count: counts[value] }))
    .sort((a, b) => (b.count ?? -1) - (a.count ?? -1));
}
