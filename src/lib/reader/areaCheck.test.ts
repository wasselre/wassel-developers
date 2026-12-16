import { describe, expect, it } from 'vitest';
import { printedArea, withAreaCheck } from './core/areaCheck';
import { fuse, type SourcePage } from './core/fuse';
import { applyRules, blockingFlags, proposalsToRows } from './apply';
import { DEFAULT_RULES } from './rules';
import type { PageResult, TextMark, VisionUnit } from './core/pipeline';

// A plan page like the CEO's case (16 Dec): each unit prints code, type and area as separate labels.
const marks: TextMark[] = [
  { text: '3.2.1', x: 100, y: 100 }, { text: '1B2P', x: 100, y: 112 }, { text: '52 sqm', x: 100, y: 124 },
  { text: '3.2.7', x: 400, y: 100 }, { text: '2B3P', x: 400, y: 112 }, { text: '80 sqm', x: 400, y: 124 },
  { text: '3.2.6', x: 560, y: 100 }, { text: '82 sqm', x: 560, y: 124 },
  { text: '4.12.2', x: 700, y: 300 }, { text: '84 sqm', x: 700, y: 324 },
];
const unit = (code: string, area: number | null): VisionUnit => ({
  building: '', unit: code, unit_model: '2B3P', floor: 'Second Floor', unit_kind: 'apartment', bedrooms: 2, bathrooms: 1, area_m2: area, price_sar: null,
  status: 'unknown', printed_row: `${code} 2B3P ${area} sqm`,
});
const page = (units: VisionUnit[], textMarks: TextMark[] | undefined = marks): SourcePage =>
  ({ fileId: 'f1', fileName: 'plans.pdf', pageCount: 1, page: { pageNumber: 35, kind: 'floor_plan', visionUnits: units, textMarks, inventory: { pageNumber: 35, widthMm: 841, heightMm: 594, routes: ['text', 'vision'] } } as unknown as PageResult });
const all = (units: VisionUnit[], m: TextMark[] = marks) => withAreaCheck([page([...units, unit('3.2.6', 82)], m)])[0]!.page.visionUnits!;

describe('the AI areas checked against the page text (CEO, 16 Dec)', () => {
  it('reads printed areas', () => {
    expect(printedArea('52 sqm')).toBe(52);
    expect(printedArea('78.5 m²')).toBe(78.5);
    expect(printedArea('٥٢ م²')).toBe(52);
    expect(printedArea('3.2.1')).toBeNull();
    expect(printedArea('850 sq ft')).toBeNull();
  });
  it('keeps an area the page prints for the unit', () => {
    expect(all([unit('3.2.7', 80)])[0]!.area_check).toBeUndefined();
  });
  it('proposes the printed area for a misread one (57 for 52) and a neighbour\'s (82 for 80); flags one far off (64 for 84)', () => {
    const [a, b, c] = all([unit('3.2.1', 57), unit('4.12.2', 64), unit('3.2.7', 82)]);
    expect(a).toMatchObject({ area_m2: 52, area_check: 'from_text', area_read_by_ai: 57, area_printed: '52 sqm' });
    // 64 for 84 is more than 30% off: flagged for a person, not proposed (business recheck 1)
    expect(b).toMatchObject({ area_m2: 64, area_check: 'not_in_text' });
    expect(c).toMatchObject({ area_m2: 80, area_check: 'from_text', area_read_by_ai: 82 });
  });
  it('keeps the AI area when a balcony label sits closer (business recheck 1)', () => {
    const m = [...marks, { text: '6 sqm', x: 100, y: 108 }];
    expect(all([unit('3.2.1', 52)], m)[0]!.area_check).toBeUndefined();
  });
  it('flags, never replaces, when the unit has two printed areas (net and gross)', () => {
    const m = [...marks, { text: '58 sqm', x: 100, y: 136 }];
    expect(all([unit('3.2.1', 55)], m)[0]).toMatchObject({ area_m2: 55, area_check: 'not_in_text' });
  });
  it('flags when the printed area is far from the AI area (more than 30%)', () => {
    expect(all([unit('3.2.1', 90)])[0]).toMatchObject({ area_m2: 90, area_check: 'not_in_text' });
  });
  it('never takes a label that sits nearer another unit\'s code (business recheck 2)', () => {
    // 3.2.6's label is nearest 3.2.6; for 3.2.7 only its own 80 counts
    const [c] = all([unit('3.2.7', 75)]);
    expect(c).toMatchObject({ area_m2: 80, area_check: 'from_text' });
  });
  it('never replaces for a short code a dimension could match (business recheck 3)', () => {
    const m: TextMark[] = [{ text: '12', x: 50, y: 50 }, { text: '45 sqm', x: 50, y: 62 }];
    const [u] = withAreaCheck([page([unit('12', 40)], m)])[0]!.page.visionUnits!;
    expect(u).toMatchObject({ area_m2: 40, area_check: 'not_in_text' });
  });
  it('leaves pages without printed areas alone, and never changes the pages it was given', () => {
    const src = page([unit('3.2.1', 57)], [{ text: '3.2.1', x: 1, y: 1 }]);
    expect(withAreaCheck([src])[0]).toBe(src);
    const original = page([unit('3.2.1', 57)]);
    withAreaCheck([original]);
    expect(original.page.visionUnits![0]!.area_m2).toBe(57);
  });
  it('shows both areas for a person to pick, the printed one first, and blocks until then', () => {
    const proposals = fuse(withAreaCheck([page([unit('3.2.1', 57), unit('9.9.9', 61), unit('3.2.6', 82)])]));
    const rows = proposalsToRows(proposals, { files: [{ fileId: 'f1', fileName: 'plans.pdf' }], washrooms: new Map(), taxIncluded: new Set() });
    const byCode = new Map(applyRules(rows, DEFAULT_RULES, []).map((r) => [r.values.code, r]));
    const a = byCode.get('3.2.1')!;
    expect(a.values.area).toBe(52);
    expect(a.alternatives?.area?.map((x) => x.value)).toEqual([52, 57]);
    expect(blockingFlags(a)).toContain('area_page_vs_ai');
    expect(blockingFlags({ ...a, decided: ['area'] })).not.toContain('area_page_vs_ai');
    expect(blockingFlags(byCode.get('9.9.9')!)).toContain('area_not_in_page_text');
    expect(blockingFlags(byCode.get('3.2.6')!)).not.toContain('area_page_vs_ai');
  });
});
