/**
 * Map-picker search matching (DistrictMapPicker).
 *
 * A place is found by ANY of the names we hold for it — the raw Arabic name,
 * the raw English name, the name currently displayed in the UI language and,
 * for districts, its imported active aliases — whatever language the UI is in.
 * The result text shown to the person stays the localized display name; this
 * module only decides WHETHER something matches.
 *
 * Matching is ALL-WORDS and forgiving: every query word has to appear somewhere
 * in ONE of the candidate names (any order), after normalization. No
 * transliteration is invented: an English query only finds a place through an
 * English name or alias it really has.
 */

export type MapSearchName = string | null | undefined;

/** Forgiving text normalizer for search: lowercase, strip Arabic diacritics +
 *  tatweel, unify alef/ya/ta-marbuta variants, drop the leading "ال". So typing
 *  "نرجس" matches "النرجس" and "الرياض" matches "الریاض". */
export const normalizeMapSearch = (s: string | null | undefined): string =>
  (s || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '') // tashkeel + tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ىي]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/^ال/, '')
    .trim();

/** Query words after normalization (empty for a blank query). */
export const mapSearchTokens = (query: string | null | undefined): string[] =>
  normalizeMapSearch(query).split(/\s+/).filter(Boolean);

/**
 * Build a matcher for one query. Returns null for a blank query (nothing
 * matches, no results list). The matcher is true when ANY supplied name
 * contains EVERY query word.
 */
export function makeMapSearchMatcher(
  query: string | null | undefined,
): ((names: ReadonlyArray<MapSearchName>) => boolean) | null {
  const tokens = mapSearchTokens(query);
  if (!tokens.length) return null;
  return (names) => {
    for (const name of names) {
      if (!name) continue;
      const n = normalizeMapSearch(name);
      if (n && tokens.every((t) => n.includes(t))) return true;
    }
    return false;
  };
}

/** Raw names a district shape row carries (as returned by the shapes RPC). */
export interface DistrictSearchSource {
  name?: string | null;
  name_en?: string | null;
}

/** One active alias row of `district_aliases`. */
export interface DistrictAliasNames {
  alias_ar?: string | null;
  alias_en?: string | null;
}

/** Every name a district may be searched by: raw Arabic, raw English, the
 *  displayed name, and its active aliases (Arabic and English). */
export function districtSearchNames(
  raw: DistrictSearchSource | null | undefined,
  displayName: string | null | undefined,
  aliases?: ReadonlyArray<DistrictAliasNames> | null,
): MapSearchName[] {
  const names: MapSearchName[] = [raw?.name, raw?.name_en, displayName];
  for (const a of aliases ?? []) names.push(a.alias_ar, a.alias_en);
  return names;
}

/** Names a geo element row (landmark / road) carries. */
export interface ElementSearchSource {
  display_name?: string | null;
  name_ar?: string | null;
  name_en?: string | null;
}

/** Every name a landmark or road may be searched by: its displayed name plus
 *  its Arabic, English and display_name fields. */
export function elementSearchNames(
  row: ElementSearchSource,
  displayName: string | null | undefined,
): MapSearchName[] {
  return [displayName, row.name_ar, row.name_en, row.display_name];
}
