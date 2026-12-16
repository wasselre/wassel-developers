/**
 * The project's reader settings, as pure rules (owner, 16 November: "these things should be
 * customizable"). Each default is what fitted most developers in the owner's test set:
 * - unit codes: each project needed its own way to match a printed code to its unit numbers;
 * - bathrooms: everything except the maid's bathroom matched the developer on 41 of 47 plans;
 * - prices: both before and including tax are kept; one printed is enough to work out the other.
 */

export type CodeMatch = 'exact' | 'ignore_letters_zeros' | 'last_number' | 'pattern';
export type NumberingReset = 'project' | 'building' | 'floor' | 'model';
export type BathroomKind = 'full' | 'guest' | 'maid';

export interface ReaderRules {
  codeMatch: CodeMatch;
  /** For 'pattern': a template such as `{building}-{number}`; `{number}` is the unit number. */
  codePattern: string | null;
  /** Fills units with no printed code, e.g. `{building}-{floor}{seq:02}`. */
  numberingTemplate: string;
  numberingReset: NumberingReset;
  numberingStart: number;
  bathroomKinds: BathroomKind[];
  /** Percent; 5 is the real estate transaction tax on almajdiah's list. */
  taxRate: number;
}

export const DEFAULT_RULES: ReaderRules = {
  codeMatch: 'exact',
  codePattern: null,
  numberingTemplate: '{building}-{floor}{seq:02}',
  numberingReset: 'building',
  numberingStart: 1,
  bathroomKinds: ['full', 'guest'],
  taxRate: 5,
};

export function latinDigits(text: string): string {
  // By code point (U+0660 Arabic-Indic, U+06F0 Persian), so no digit literal sits in the source.
  return text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, ',');
}

/** A printed code reduced by the project's rule, to compare with the unit numbers it holds. */
export function codeKey(printed: string, rule: CodeMatch, pattern: string | null = null): string | null {
  const code = latinDigits(printed).trim();
  if (!code) return null;
  switch (rule) {
    case 'exact':
      return code.toUpperCase();
    case 'ignore_letters_zeros': {
      // "R.0201" and "L0204" are units 201 and 204: the side letter and the padding are not the number.
      const rest = code.replace(/^[A-Za-z؀-ۿ]+[.\-\s]?/, '');
      return /^\d+$/.test(rest) ? String(Number(rest)) : rest.toUpperCase();
    }
    case 'last_number': {
      const numbers = code.match(/\d+/g);
      return numbers ? String(Number(numbers[numbers.length - 1])) : null;
    }
    case 'pattern': {
      if (!pattern || !pattern.includes('{number}')) return code.toUpperCase();
      const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\{number\\}', '(\\d+)').replace(/\\\{[a-z]+\\\}/g, '.*?');
      const match = new RegExp(`^${escaped}$`, 'i').exec(code);
      return match?.[1] ? String(Number(match[1])) : null;
    }
  }
}

export interface ExistingUnit { id: string; code: string | null; building: string | null }

/**
 * Finds the existing unit a printed code means. A building printed on both must agree. Two or
 * more candidates is no match: the row is flagged for a person rather than guessed.
 */
export function matchUnit(printed: string, building: string | null, units: readonly ExistingUnit[], rules: Pick<ReaderRules, 'codeMatch' | 'codePattern'>): { unit: ExistingUnit | null; ambiguous: boolean } {
  const key = codeKey(printed, rules.codeMatch, rules.codePattern);
  if (!key) return { unit: null, ambiguous: false };
  const sameKey = units.filter((u) => u.code !== null && codeKey(u.code, rules.codeMatch === 'pattern' ? 'exact' : rules.codeMatch, null) === key
    || (rules.codeMatch !== 'exact' && u.code !== null && /^\d+$/.test(latinDigits(u.code).trim()) && String(Number(latinDigits(u.code).trim())) === key));
  const b = building?.trim().toUpperCase() || null;
  const candidates = b ? sameKey.filter((u) => !u.building || u.building.trim().toUpperCase() === b) : sameKey;
  if (candidates.length === 1) return { unit: candidates[0]!, ambiguous: false };
  return { unit: null, ambiguous: candidates.length > 1 };
}

/** Floor names as a short token for codes: الأرضي → G, الأول → 1, "3" → 3. */
const FLOOR_TOKENS: Record<string, string> = {
  'الأرضي': 'G', 'الارضي': 'G', ground: 'G', 'الميزانين': 'M', 'ميزانين': 'M', 'الملحق': 'R', 'ملحق': 'R', roof: 'R', 'السطح': 'R', 'قبو': 'B', 'القبو': 'B', basement: 'B',
  'الأول': '1', 'الاول': '1', first: '1', 'الثاني': '2', second: '2', 'الثالث': '3', third: '3', 'الرابع': '4', fourth: '4', 'الخامس': '5', fifth: '5',
  'السادس': '6', sixth: '6', 'السابع': '7', seventh: '7', 'الثامن': '8', eighth: '8', 'التاسع': '9', ninth: '9', 'العاشر': '10', tenth: '10',
  // The bare words the reader core and the app itself use: «ارضي», «اول», «ثاني», «الروف» (release review RV-7).
  'ارضي': 'G', 'أرضي': 'G', 'اول': '1', 'أول': '1', 'ثاني': '2', 'ثالث': '3', 'رابع': '4', 'خامس': '5', 'سادس': '6', 'سابع': '7', 'ثامن': '8', 'تاسع': '9', 'عاشر': '10',
  'الروف': 'R', 'روف': 'R', 'سطح': 'R',
  // "The top floor": its number is the building's highest floor, worked out from the other units (CEO, 16 Dec; a long price list).
  'الأخير': 'T', 'الاخير': 'T', 'أخير': 'T', 'اخير': 'T', 'الأخيرة': 'T', 'الاخيرة': 'T', top: 'T', 'top floor': 'T', last: 'T', 'last floor': 'T',
};
// Floors 11 to 23 in words, with and without «ال» (release review RV-8): «الحادي عشر», «ثاني عشر», «العشرون», «الثالث والعشرون».
const ORDINAL_UNITS = ['حادي', 'ثاني', 'ثالث', 'رابع', 'خامس', 'سادس', 'سابع', 'ثامن', 'تاسع'];
ORDINAL_UNITS.forEach((u, i) => {
  for (const form of [`${u} عشر`, `ال${u} عشر`]) FLOOR_TOKENS[form] = String(11 + i);
  if (i < 3) for (const form of [`${u} وعشرون`, `ال${u} والعشرون`, `ال${u} والعشرين`]) FLOOR_TOKENS[form] = String(21 + i);
});
for (const form of ['عشرون', 'العشرون', 'العشرين']) FLOOR_TOKENS[form] = '20';
// English floor words (CEO, 16 Dec; a real plan set printed "Second Floor"): "G", "GF", "Ground", "Lower ground" is a basement,
// "Mezzanine", "Roof", and ordinals to the twentieth; "Level 3", "L3", "3rd floor" are read by their number below.
const EN_ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth',
  'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
EN_ORDINALS.forEach((w, i) => { FLOOR_TOKENS[w] = String(i + 1); });
Object.assign(FLOOR_TOKENS, { g: 'G', gf: 'G', 'g/f': 'G', 'upper ground': 'G', 'lower ground': 'B', lg: 'B', mezzanine: 'M', mezz: 'M', 'roof top': 'R', rooftop: 'R', penthouse: 'T' });   // a penthouse is on the top numbered floor, worked out and confirmed (review 2)
export function floorToken(floor: string | null): string {
  if (!floor) return '';
  const f = latinDigits(floor).trim();
  const spaced = f.replace(/\s+/g, ' ');
  // "Second Floor", "Floor 2", "the ground floor", "Level G": the English words around the floor name are dropped.
  const english = spaced.toLowerCase().replace(/^the\s+/, '').replace(/\s+(?:floor|level|storey|story|flr|fl)\.?$/, '').replace(/^(?:floor|level|storey|story|flr|fl)\.?\s+/, '');
  const known = FLOOR_TOKENS[spaced.toLowerCase()] ?? FLOOR_TOKENS[english] ?? FLOOR_TOKENS[spaced.replace(/^(?:ال)?(?:دور|طابق)\s+/, '')];
  if (known) return known;
  // A number is a floor only when nothing else is left: "3", "Level 3", "L3", "3rd", "G+3", «الدور 3». "B1", "P1", "M1",
  // "Podium 2", "Level -1" and "23+" stay as read and are flagged (business review of da2863634, 1).
  const bare = (s: string): string | null => { const m = /^(?:g\s*\+\s*|l)?(\d{1,3})(?:st|nd|rd|th)?\.?$/i.exec(s.trim()); return m ? String(Number(m[1])) : null; };
  // short forms that worked before (release verifier of 6c7e4582f): «دور3», «ط3», «ط 3», «الدور رقم 3», "3F", "3/F", "Floor-3"
  const short = /^(?:(?:ال)?(?:دور|طابق)|ط)\s*(?:رقم\s*)?(\d{1,3})$/.exec(spaced) ?? /^(\d{1,3})\s*\/?\s*f$/i.exec(spaced) ?? /^(?:floor|level)-(\d{1,3})$/i.exec(spaced);
  return bare(english) ?? bare(spaced.replace(/^(?:ال)?(?:دور|طابق)\s+/, '')) ?? (short ? String(Number(short[1])) : null) ?? f;
}

export interface NumberingInput { building: string | null; floor: string | null; model: string | null }

/**
 * Gives a code to each unit that has none, in order, by the project's template. Units are
 * counted per building, per floor or across the project, starting at numberingStart; codes
 * already taken (printed or existing) are skipped, so a template never repeats one.
 */
export function numberUnits(units: readonly NumberingInput[], rules: Pick<ReaderRules, 'numberingTemplate' | 'numberingReset' | 'numberingStart'>, taken: ReadonlySet<string> = new Set()): string[] {
  const counters = new Map<string, number>();
  const used = new Set([...taken].map((c) => c.toUpperCase()));
  return units.map((u) => {
    // 'model' counts each model on its own across the project (owner, 17 Nov: "the count should also allow per نموذج").
    const group = rules.numberingReset === 'project' ? '' : rules.numberingReset === 'building' ? (u.building ?? '')
      : rules.numberingReset === 'model' ? `model|${(u.model ?? '').trim().toUpperCase()}` : `${u.building ?? ''}|${u.floor ?? ''}`;
    let seq = counters.get(group) ?? rules.numberingStart;
    let code = '';
    for (let guard = 0; guard < 10_000; guard++) {
      code = rules.numberingTemplate
        .replace(/\{seq(?::(\d+))?\}/g, (_, pad: string | undefined) => String(seq).padStart(pad ? Number(pad) : 1, '0'))
        .replace(/\{building\}/g, u.building ?? '')
        .replace(/\{floor\}/g, floorToken(u.floor))
        .replace(/\{model\}/g, u.model ?? '')
        .replace(/--+/g, '-');
      // A separator is dropped at an end only when an empty piece left it there (UI review r1, UI-N5).
      const startsWithText = !rules.numberingTemplate.startsWith('{');
      const endsWithText = !rules.numberingTemplate.endsWith('}');
      if (!startsWithText) code = code.replace(/^-/, '');
      if (!endsWithText) code = code.replace(/-$/, '');
      seq++;
      if (!used.has(code.toUpperCase())) break;
    }
    counters.set(group, seq);
    used.add(code.toUpperCase());
    return code;
  });
}

export interface WashroomCounts { full: number; ensuite?: number; guest: number; maid: number }

/** The bathroom number the project counts, from the kinds counted on the plan. */
export function bathroomsFrom(counts: WashroomCounts, kinds: readonly BathroomKind[]): number {
  return (kinds.includes('full') ? counts.full : 0) + (kinds.includes('guest') ? counts.guest : 0) + (kinds.includes('maid') ? counts.maid : 0);
}

/** "4 bathrooms (3 full · 1 guest) + maid's bathroom", in the person's language. */
export function bathroomBreakdown(counts: WashroomCounts, kinds: readonly BathroomKind[], ar: boolean): string {
  const total = bathroomsFrom(counts, kinds);
  const parts: string[] = [];
  if (kinds.includes('full') && counts.full) parts.push(ar ? `${counts.full} كاملة` : `${counts.full} full`);
  if (kinds.includes('guest') && counts.guest) parts.push(ar ? `${counts.guest} ضيوف` : `${counts.guest} guest`);
  if (kinds.includes('maid') && counts.maid) parts.push(ar ? `${counts.maid} خادمة` : `${counts.maid} maid's`);
  let text = ar ? `${total} دورات مياه` : `${total} bathrooms`;
  if (parts.length > 1) text += ` (${parts.join(' · ')})`;
  if (!kinds.includes('maid') && counts.maid) text += ar ? ' + دورة مياه الخادمة' : " + maid's bathroom";
  return text;
}

export interface Prices { beforeTax: number | null; withTax: number | null; calculated: 'before' | 'with' | null }

/**
 * Both prices from what the file printed. One printed is enough: the other is worked out with
 * the project's tax rate and marked calculated, never shown as printed. Rounded to whole riyals.
 */
export function bothPrices(beforeTax: number | null, withTax: number | null, taxRate: number): Prices {
  const rate = 1 + taxRate / 100;
  if (beforeTax !== null && withTax !== null) return { beforeTax, withTax, calculated: null };
  if (beforeTax !== null) return { beforeTax, withTax: Math.round(beforeTax * rate), calculated: 'with' };
  if (withTax !== null) return { beforeTax: Math.round(withTax / rate), withTax, calculated: 'before' };
  return { beforeTax: null, withTax: null, calculated: null };
}
