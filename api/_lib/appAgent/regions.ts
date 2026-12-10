import type { ApprovedProject } from '../../../src/lib/whatsappAgent/types.js';

/**
 * City regions for the assistant's search: "north Riyadh" (شمال الرياض), south, east, west, centre.
 *
 * The replay of 100 real chats (9 Dec 2026, C085 #1) sent «شمال الرياض» as a district name, found nothing
 * and told the customer there were no projects there, while the company sells many in Al-Narjis, Al-Taawun
 * and Al-Nakheel. A region is a list of districts, never a district.
 *
 * Where the zone comes from, best first:
 *   1. the project's own `zones` (filled by the catalogue from the app's curated geo_zone_overrides when it
 *      has rows for the city; the booking screens use the same table, src/lib/matching/bookingGeography.ts);
 *   2. this built-in Riyadh list, for Riyadh districts only. It is written from the city's municipal sectors as
 *      customers and reps say them («شمال الرياض» = Al-Narjis, Al-Yasmin, Al-Malqa…). A district on a border is
 *      in both zones (Al-Qudus is north and east), so a customer is never told "none" for a district reps would offer.
 *      Unlisted districts and projects with no district are never guessed: they simply do not match a zone.
 * Keys are placeKey() forms (no «ال», folded Arabic). Change only with a person's review (it is on Saad's list).
 */
export const ZONES = ['north', 'south', 'east', 'west', 'center'] as const;
export type CityZone = (typeof ZONES)[number];

const N: CityZone[] = ['north'], S: CityZone[] = ['south'], E: CityZone[] = ['east'], W: CityZone[] = ['west'], C: CityZone[] = ['center'];
const NE: CityZone[] = ['north', 'east'], NW: CityZone[] = ['north', 'west'], SW: CityZone[] = ['south', 'west'], SE: CityZone[] = ['south', 'east'], NC: CityZone[] = ['north', 'center'];

export const RIYADH_DISTRICT_ZONES: Readonly<Record<string, CityZone[]>> = {
  // North (شمال الرياض)
  'نرجس': N, 'ياسمين': N, 'ملقا': N, 'صحافه': N, 'نفل': N, 'عقيق': N, 'ربيع': N, 'ندى': N, 'قيروان': N, 'عارض': N,
  'وادي': N, 'تعاون': N, 'مصيف': N, 'غدير': N, 'نزهه': N, 'فلاح': N, 'خير': N, 'بنبان': N, 'رمال الشماليه': N,
  'مرسلات': NC, 'ازدهار': NE, 'قدس': NE, 'جنادريه': NE, 'فرسان': NE, 'وجهه الفرسان': NE, 'نخيل': N, 'حطين': NW,
  'مونسيه': NE, 'اشبيليه': E, 'قرطبه': NE, 'يرموك': NE, 'غرناطه': NE, 'حمراء': NE,
  'رحمانيه': NC, 'مروج': NC, 'ملك فهد': NC, 'ورود': NC,
  // East (شرق الرياض)
  'رمال': E, 'فاروق': E, 'روضه': E, 'ريان': E, 'نسيم الشرقي': E, 'نسيم الغربي': E, 'نسيم': E, 'سلي': SE, 'خليج': E,
  'نهضه': E, 'شرق': E, 'رواد': E, 'نظيم': E, 'ملك فيصل': E, 'قادسيه': E, 'سعاده': E, 'معيزليه': E, 'صفا': E,
  'جزيره': E, 'روابي': E, 'ملك عبدالعزيز': E, 'ملك عبدالله': NC,
  // West (غرب الرياض)
  'ام الحمام الغربي': W, 'ام الحمام الشرقي': W, 'ام الحمام': W, 'ظهره لبن': W, 'لبن': W, 'عرقه': W, 'طويق': W,
  'سويدي': SW, 'سويدي الغربي': SW, 'عريجاء': SW, 'عريجاء الغربيه': SW, 'بديعه': W, 'خزامى': W, 'سفارات': W,
  'مهديه': W, 'رائد': W, 'نمار': SW, 'ظهره نمار': SW, 'شفا': S, 'حزم': SW,
  // South (جنوب الرياض)
  'عزيزيه': S, 'دار البيضاء': S, 'بدر': S, 'عكاظ': S, 'مروه': S, 'منصوريه': S, 'دريهميه': S, 'شميسي': C, 'منفوحه': S,
  'مصانع': S, 'نور': S, 'حائر': S, 'هيت': SE,
  // Centre (وسط الرياض)
  'ملز': C, 'عليا': C, 'سليمانيه': C, 'مربع': C, 'وزارات': C, 'معذر': C, 'ضباط': C, 'فوطه': C, 'ديره': C,
  'مرقب': C, 'صالحيه': C, 'عود': C, 'جراديه': C, 'فيصليه': C, 'ملك فيصل الغربي': C, 'مؤتمرات': C,
};

// The region words customers and the model use, Arabic or English; folded before matching.
const ZONE_WORD: Array<[RegExp, CityZone]> = [
  [/^(ال)?شمال(ي|يه)?$|^north(ern)?$|^n$/, 'north'], [/^(ال)?جنوب(ي|يه)?$|^south(ern)?$|^s$/, 'south'],
  [/^(ال)?شرق(ي|يه)?$|^east(ern)?$|^e$/, 'east'], [/^(ال)?غرب(ي|يه)?$|^west(ern)?$|^w$/, 'west'],
  [/^(ال)?وسط$|^(center|centre|central|downtown)$/, 'center'],
];
const fold = (v: string) => v.replace(/[ًٌٍَُِّْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').trim().toLowerCase();
const CITY_WORD = /^(ال)?رياض$|^riyadh$|^riyad$/;

/**
 * A whole value that is a region and nothing else: «شمال الرياض», «الشمال», «north Riyadh», "north", «شمال».
 * Returns the zone, or null for anything else (a district, a facing like «شمالي شرقي» with two directions).
 */
export function regionOf(value: string | null | undefined): CityZone | null {
  const words = fold(value ?? '').replace(/[-_,،/]+/g, ' ').split(/\s+/).filter(w => w && !/^(حي|منطقه|area|region|of|the|in|part|side|جهه|ناحيه|في|ب)$/.test(w));
  const rest = words.filter(w => !CITY_WORD.test(w));
  if (rest.length !== 1) return null;
  return ZONE_WORD.find(([re]) => re.test(rest[0]!))?.[1] ?? null;
}

/** A zone key from the model's `zone` field: a zone name or any region wording. */
export function zoneKey(value: string | null | undefined): CityZone | null {
  const v = fold(value ?? '');
  return (ZONES as readonly string[]).includes(v) ? (v as CityZone) : regionOf(v);
}

/**
 * The region a customer's text names, for the prepare step: «في شمال الرياض», «بالشمال», «جنوب الرياض», "north Riyadh".
 * A bare direction word without «الرياض» or an article is a facing («واجهة شمالية»), so it does not count.
 */
export function readRegion(text: string): CityZone | null {
  const t = fold(text);
  const ar = t.match(/(?:^|[^ء-ي])(?:في|ب|من)?\s*(?:ال)?(شمال|جنوب|شرق|غرب|وسط)\s*(?:ال)?رياض(?![ء-ي])/)
    ?? t.match(/(?:^|[^ء-ي])(?:في|ب|من|حي|احياء|منطقه)\s*ال(شمال|جنوب|شرق|غرب|وسط)(?![ء-ي])/)
    ?? t.match(/(?:^|[^ء-ي])(?:بال|فال)(شمال|جنوب|شرق|غرب|وسط)(?![ء-ي])/);
  if (ar) return regionOf(ar[1]!);
  const en = t.match(/\b(north|south|east|west|central|centre|center)(?:ern)?\s+(?:of\s+)?riyadh\b|\b(?:in|the)\s+(north|south|east|west)(?:ern)?\s+(?:part|side)\b/);
  return en ? regionOf(en[1] ?? en[2] ?? '') : null;
}

const placeKey = (v: string) => fold(v).replace(/^حي\s+/, '').replace(/^ال(?=.{2,})/, '').replace(/\s+/g, ' ').trim();
const isRiyadh = (city: string | null | undefined) => !city || CITY_WORD.test(fold(city).replace(/\s+/g, ''));

/** The zones a project is in: its own (curated) zones, else the built-in Riyadh list for a Riyadh district. */
export function projectZones(project: Pick<ApprovedProject, 'city' | 'district'> & { zones?: string[] | null }): CityZone[] {
  const own = (project.zones ?? []).map(z => zoneKey(z)).filter((z): z is CityZone => !!z);
  if (own.length) return own;
  if (!project.district || !isRiyadh(project.city)) return [];
  return RIYADH_DISTRICT_ZONES[placeKey(project.district)] ?? [];
}

/** The catalogue's districts that count for a zone, for the search note the model sees. */
export function zoneDistricts(projects: ReadonlyArray<Pick<ApprovedProject, 'city' | 'district'> & { zones?: string[] | null }>, zone: CityZone): string[] {
  return [...new Set(projects.filter(p => projectZones(p).includes(zone)).map(p => p.district).filter((d): d is string => !!d))];
}
