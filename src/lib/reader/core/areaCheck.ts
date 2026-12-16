/**
 * The AI's areas checked against the page's own text (CEO, 16 Dec): on a plan with a text layer the AI sometimes
 * reads a neighbouring label's area or misreads a digit (57 for 52, 64 for 84). Free: no AI call.
 *
 * An area label belongs to the unit whose code is printed nearest to it (within NEAR). For each AI row:
 *  - an area the page prints for that unit is kept;
 *  - exactly one other area printed for that unit, within 30% of the AI's, is proposed in its place, and the person
 *    picks between the two ("the page prints 52, the AI read 57"): nothing is replaced silently;
 *  - several areas for the unit (net, gross, balcony), one far from the AI's, a short code (3 characters or fewer,
 *    which a dimension could match) or no printed area for it: the AI's area is flagged for a person to check.
 * Pages that print no areas, or whose text does not show the unit's code, keep the AI's area unless the page prints
 * areas and none of them is the AI's (then it is flagged).
 */
import type { SourcePage } from './fuse';
import type { TextMark, VisionUnit } from './pipeline';

const AREA = /^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:sq\.?\s*m|sqm|sq\.?\s*mt?s?|m²|m2|م²|م2|متر مربع|م\.م)\.?$/i;
/** How far a printed area may sit from its unit's code, in page points (about 5 cm). */
const NEAR = 150;
const digits = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
export function printedArea(text: string): number | null {
  const m = AREA.exec(digits(text).trim());
  return m ? Number(m[1]!.replace(',', '.')) : null;
}
export const codeKey = (s: string): string => digits(s).replace(/\s+/g, '').toUpperCase();
const same = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(0.05, b * 0.005);
const dist = (a: TextMark, b: TextMark): number => Math.hypot(a.x - b.x, a.y - b.y);

interface Area { v: number; m: TextMark; owner: string | null }

function checkUnit(u: VisionUnit, areas: Area[], codeMarks: { key: string; m: TextMark }[]): VisionUnit {
  const ai = u.area_m2;
  if (ai === null || ai === undefined || u.area_check) return u;
  const key = codeKey(u.unit || '');
  const copies = codeMarks.filter((c) => c.key === key);
  const flag: VisionUnit = { ...u, area_check: 'not_in_text' };
  if (!copies.length) return areas.some((a) => same(a.v, ai)) ? u : flag;
  const own = areas.filter((a) => a.owner === key && copies.some((c) => dist(a.m, c.m) <= NEAR));
  if (own.some((a) => same(a.v, ai))) return u;
  const values = [...new Set(own.map((a) => a.v))];
  if (key.length <= 3 || values.length !== 1 || Math.abs(values[0]! - ai) > 0.3 * ai) return flag;
  const label = own.find((a) => a.v === values[0])!;
  return { ...u, area_m2: values[0]!, area_check: 'from_text', area_read_by_ai: ai, area_printed: label.m.text };
}

/** The pages with the AI's areas checked against the printed ones; pages are copied, never changed. */
export function withAreaCheck(sources: readonly SourcePage[]): SourcePage[] {
  return sources.map((src) => {
    const { visionUnits: units, textMarks: marks } = src.page;
    if (!units?.length || !marks?.length) return src;
    const pageCodes = new Set(units.map((u) => codeKey(u.unit || '')).filter(Boolean));
    const codeMarks = marks.filter((m) => pageCodes.has(codeKey(m.text))).map((m) => ({ key: codeKey(m.text), m }));
    const areas: Area[] = [];
    for (const m of marks) {
      const v = printedArea(m.text);
      if (v === null) continue;
      // the label belongs to the unit whose code is printed nearest to it
      const nearest = codeMarks.map((c) => ({ c, d: dist(c.m, m) })).sort((p, q) => p.d - q.d)[0];
      areas.push({ v, m, owner: nearest ? nearest.c.key : null });
    }
    if (!areas.length) return src;   // the page prints no areas: nothing to check against
    const checked = units.map((u) => checkUnit(u, areas, codeMarks));
    return checked.some((u, i) => u !== units[i]) ? { ...src, page: { ...src.page, visionUnits: checked } } : src;
  });
}
