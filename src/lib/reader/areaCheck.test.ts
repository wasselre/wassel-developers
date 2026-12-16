import { describe, expect, it } from 'vitest';
import { printedArea, withAreaCheck } from './core/areaCheck';
import { fuse, type SourcePage } from './core/fuse';
import { applyRules, blockingFlags } from './apply';
import { DEFAULT_RULES } from './rules';
import type { PageResult, TextMark, VisionUnit } from './core/pipeline';

// A plan page like the CEO's case (16 Dec): each unit prints code, type and area as separate labels.
const marks: TextMark[] = [
  { text: '3.2.1', x: 100, y: 100 }, { text: '1B2P', x: 100, y: 112 }, { text: '52 sqm', x: 100, y: 124 },
  { text: '3.2.7', x: 400, y: 100 }, { text: '2B3P', x: 400, y: 112 }, { text: '80 sqm', x: 400, y: 124 },
  { text: '82 sqm', x: 520, y: 124 }, { text: '4.12.2', x: 700, y: 300 }, { text: '84 sqm', x: 700, y: 324 },
];
const unit = (code: string, area: number | null): VisionUnit => ({
  building: '', unit: code, unit_model: '2B3P', floor: 'Second Floor', unit_kind: 'apartment', bedrooms: 2, bathrooms: 1, area_m2: area, price_sar: null,
  status: 'unknown', printed_row: `${code} 2B3P ${area} sqm`,
});
const page = (units: VisionUnit[], textMarks: TextMark[] | undefined = marks): SourcePage =>
  ({ fileId: 'f1', fileName: 'plans.pdf', pageCount: 1, page: { pageNumber: 35, kind: 'floor_plan', visionUnits: units, textMarks, inventory: { pageNumber: 35, widthMm: 841, heightMm: 594, routes: ['text', 'vision'] } } as unknown as PageResult });

describe('the AI areas checked against the page text (CEO, 16 Dec)', () => {
  it('reads printed areas', () => {
    expect(printedArea('52 sqm')).toBe(52);
    expect(printedArea('78.5 m²')).toBe(78.5);
    expect(printedArea('٥٢ م²')).toBe(52);
    expect(printedArea('3.2.1')).toBeNull();
    expect(printedArea('2B3P')).toBeNull();
  });
  it('keeps an area the page prints', () => {
    const [p] = withAreaCheck([page([unit('3.2.7', 80)])]);
    expect(p!.page.visionUnits![0]).toMatchObject({ area_m2: 80 });
    expect(p!.page.visionUnits![0]!.area_check).toBeUndefined();
  });
  it('replaces a misread area with the one printed next to the code (57 for 52, 64 for 84)', () => {
    const [p] = withAreaCheck([page([unit('3.2.1', 57), unit('4.12.2', 64)])]);
    const [a, b] = p!.page.visionUnits!;
    expect(a).toMatchObject({ area_m2: 52, area_check: 'from_text', area_read_by_ai: 57 });
    expect(b).toMatchObject({ area_m2: 84, area_check: 'from_text', area_read_by_ai: 64 });
  });
  it('replaces a neighbour\'s area that the page does print (82 for 80)', () => {
    const [p] = withAreaCheck([page([unit('3.2.7', 82)])]);
    expect(p!.page.visionUnits![0]).toMatchObject({ area_m2: 80, area_check: 'from_text', area_read_by_ai: 82 });
  });
  it('flags an area the page does not print when no printed area sits by the code', () => {
    const [p] = withAreaCheck([page([unit('9.9.9', 61)])]);
    expect(p!.page.visionUnits![0]).toMatchObject({ area_m2: 61, area_check: 'not_in_text' });
  });
  it('leaves pages without printed areas alone, and never changes the pages it was given', () => {
    const src = page([unit('3.2.1', 57)], [{ text: '3.2.1', x: 1, y: 1 }]);
    expect(withAreaCheck([src])[0]).toBe(src);
    const original = page([unit('3.2.1', 57)]);
    withAreaCheck([original]);
    expect(original.page.visionUnits![0]!.area_m2).toBe(57);
  });
  it('notes a replaced area and blocks an unchecked one until a person confirms it', () => {
    const proposals = fuse(withAreaCheck([page([unit('3.2.1', 57), unit('9.9.9', 61)])]));
    const byCode = new Map(proposals.map((p) => [String(p.data.developer_unit_code ?? p.data.unit_number), p]));
    expect(byCode.get('3.2.1')!.conflicts).toContain('area_from_page_text');
    expect(byCode.get('9.9.9')!.conflicts).toContain('area_not_in_page_text');
    const row = {
      key: 'k', values: { code: '9.9.9', building: null, floor: '2', model: '2B3P', kind: 'شقة', bedrooms: 2, bathrooms: 1, area: 61, priceBeforeTax: 900000, priceWithTax: null, status: null },
      calculated: [], sources: {}, notes: [], flags: ['area_not_in_page_text'], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {},
    } as Parameters<typeof blockingFlags>[0];
    const [r] = applyRules([row], DEFAULT_RULES, []);
    expect(blockingFlags(r!)).toContain('area_not_in_page_text');
    expect(blockingFlags({ ...r!, decided: ['area'] })).not.toContain('area_not_in_page_text');
  });
});
