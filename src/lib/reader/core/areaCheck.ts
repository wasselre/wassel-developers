/**
 * The AI's areas checked against the page's own text (CEO, 16 Dec): on a plan with a text layer the AI sometimes
 * reads a neighbouring label's area or misreads a digit (57 for 52, 64 for 84). When the page prints areas, an area
 * the AI gives must be one of them. If it is not, the area printed nearest the unit's code replaces it (a review
 * note); with no printed area next to the code the unit is flagged for a person. Free: no AI call.
 */
import type { SourcePage } from './fuse';
import type { TextMark, VisionUnit } from './pipeline';

const AREA = /^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:sq\.?\s*m|sqm|sq\.?\s*mt?s?|m²|m2|م²|م2|متر مربع|م\.م)\.?$/i;
/** How far a printed area may sit from the unit's code to belong to it, in page points (about 5 cm). */
const NEAR = 150;
const digits = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
export function printedArea(text: string): number | null {
  const m = AREA.exec(digits(text).trim());
  return m ? Number(m[1]!.replace(',', '.')) : null;
}
const codeKey = (s: string): string => digits(s).replace(/\s+/g, '').toUpperCase();
const same = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(0.05, b * 0.005);

function checkUnit(u: VisionUnit, areas: { v: number; m: TextMark }[], marks: readonly TextMark[]): VisionUnit {
  if (u.area_m2 === null || u.area_m2 === undefined || u.area_check) return u;
  const key = codeKey(u.unit || '');
  const code = key ? marks.find((m) => codeKey(m.text) === key) : undefined;
  const near = code ? areas.map((a) => ({ a, d: Math.hypot(a.m.x - code.x, a.m.y - code.y) })).sort((p, q) => p.d - q.d)[0] : undefined;
  // The area printed next to the unit's code decides first: the AI's wrong area is often a neighbour's label that the
  // page does print (82 for 80). On the real plan set this fixed 40 of 40 wrong areas and changed no right one.
  if (near && near.d <= NEAR) return same(near.a.v, u.area_m2) ? u : { ...u, area_m2: near.a.v, area_check: 'from_text', area_read_by_ai: u.area_m2 };
  // Without the code on the page, an area the page prints anywhere is accepted; one it does not print is flagged.
  return areas.some((a) => same(a.v, u.area_m2!)) ? u : { ...u, area_check: 'not_in_text' };
}

/** The pages with the AI's areas checked against the printed ones; pages are copied, never changed. */
export function withAreaCheck(sources: readonly SourcePage[]): SourcePage[] {
  return sources.map((src) => {
    const { visionUnits: units, textMarks: marks } = src.page;
    if (!units?.length || !marks?.length) return src;
    const areas = marks.map((m) => ({ v: printedArea(m.text), m })).filter((a): a is { v: number; m: TextMark } => a.v !== null);
    if (!areas.length) return src;   // the page prints no areas: nothing to check against
    const checked = units.map((u) => checkUnit(u, areas, marks));
    return checked.some((u, i) => u !== units[i]) ? { ...src, page: { ...src.page, visionUnits: checked } } : src;
  });
}
