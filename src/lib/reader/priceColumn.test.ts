import { describe, expect, it } from 'vitest';
import { withPriceColumn, cellNumber } from './core/priceColumn';
import { fuse, type SourcePage } from './core/fuse';
import { applyRules, blockingFlags } from './apply';
import { DEFAULT_RULES } from './rules';
import type { VisionUnit, PageResult } from './core/pipeline';
import type { ReaderRow } from './rows';

// A long price list like the CEO's Obour case (16 Dec): no., building, unit, floor, area, price per m², total, two more money columns.
const printed = (n: number, building: string, unit: string, floor: string, area: number, perM2: number, total: number) =>
  `${n} | ${building} | ${unit} | ${floor} | ${area.toFixed(2)} | ${perM2.toLocaleString('en')} | ${total.toLocaleString('en')} | ${Math.round(total * 0.1).toLocaleString('en')} | ${Math.round(total * 0.7).toLocaleString('en')}`;
const unit = (over: Partial<VisionUnit>): VisionUnit => ({
  building: '70', unit: '1', unit_model: '', floor: 'ارضي', unit_kind: '', bedrooms: null, bathrooms: null, area_m2: 89, price_sar: null,
  status: 'unknown', printed_row: '', ...over,
});
const page = (pageNumber: number, units: VisionUnit[]): SourcePage =>
  ({ fileId: 'f1', fileName: 'list.pdf', pageCount: 3, page: { pageNumber, kind: 'price_list', visionUnits: units, inventory: { pageNumber, widthMm: 297, heightMm: 210, routes: ['vision'] } } as unknown as PageResult });

describe('one price column per table (CEO, 16 Dec)', () => {
  const given = page(1, [
    unit({ unit: '1', price_sar: 756500, printed_row: printed(1, '70', '1', 'الأرضي', 89, 8500, 756500) }),
    unit({ unit: '2', price_sar: 756500, printed_row: printed(2, '70', '2', 'الأرضي', 89, 8500, 756500) }),
  ]);
  const missing = page(2, [
    unit({ unit: '3', building: '73', area_m2: 90, printed_row: printed(3, '73', '3', 'الاخير', 90, 8500, 765000) }),
    // the total does not equal area × price per m²: taken, but a person confirms it
    unit({ unit: '4', building: '73', area_m2: 90, printed_row: printed(4, '73', '4', 'الاخير', 90, 8500, 999000) }),
  ]);

  it('reads printed numbers with commas and Arabic-Indic digits', () => {
    expect(cellNumber('765,000')).toBe(765000);
    expect(cellNumber('٧٦٥٬٠٠٠')).toBe(765000);
    expect(cellNumber('الأرضي')).toBeNull();
  });

  it('takes the price from the column the other pages used, checked by area × price per m²', () => {
    const [, p2] = withPriceColumn([given, missing]);
    const [a, b] = p2!.page.visionUnits!;
    expect(a!.price_sar).toBe(765000);
    expect(a!.price_from_column).toBe('checked');
    expect(b!.price_sar).toBe(999000);
    expect(b!.price_from_column).toBe('unchecked');
  });

  it('never changes the pages it was given', () => {
    withPriceColumn([given, missing]);
    expect(missing.page.visionUnits![0]!.price_sar).toBeNull();
  });

  it('takes no column from a single row, and none from another file', () => {
    const one = page(1, [given.page.visionUnits![0]!]);
    expect(withPriceColumn([one, missing])[1]!.page.visionUnits![0]!.price_sar).toBeNull();
    const other = { ...missing, fileId: 'f2' };
    expect(withPriceColumn([given, other])[1]!.page.visionUnits![0]!.price_sar).toBeNull();
  });

  it('flags only the unchecked price', () => {
    const proposals = fuse(withPriceColumn([given, missing]));
    const byCode = new Map(proposals.map((p) => [String(p.data.unit_number ?? p.data.developer_unit_code), p]));
    expect(byCode.get('3')!.conflicts).toContain('price_from_column');
    expect(byCode.get('3')!.conflicts).not.toContain('price_column_unchecked');
    expect(byCode.get('4')!.conflicts).toContain('price_column_unchecked');
  });
});

const row = (key: string, building: string, floor: string, over: Partial<ReaderRow> = {}): ReaderRow => ({
  key, values: { code: key, building, floor, model: null, kind: 'شقة', bedrooms: 2, bathrooms: 2, area: 90, priceBeforeTax: 765000, priceWithTax: null, status: null },
  calculated: [], sources: {}, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...over,
});

describe('«الأخير» / "top floor" (CEO, 16 Dec)', () => {
  it('becomes the highest floor of the same building, worked out', () => {
    const rows = applyRules([row('1', '73', 'ارضي'), row('2', '73', 'الرابع'), row('3', '73', '5'), row('4', '73', 'الاخير'), row('5', '74', '2')], DEFAULT_RULES, []);
    const top = rows.find((r) => r.key === '4')!;
    expect(top.values.floor).toBe('5');
    expect(top.calculated).toContain('floor');
    expect(top.flags).not.toContain('floor_not_in_list');
  });
  it('reads «الأخير», «الدور الأخير» and "Top floor" alike', () => {
    for (const word of ['الأخير', 'الدور الأخير', 'Top floor']) {
      const rows = applyRules([row('1', 'A', '3'), row('2', 'A', word)], DEFAULT_RULES, []);
      expect(rows[1]!.values.floor).toBe('3');
    }
  });
  it('uses the saved units of the building too', () => {
    const existing = [{ id: 'u9', code: '9', data: { building_number: 'A', floor: '7' } }] as unknown as Parameters<typeof applyRules>[2];
    expect(applyRules([row('2', 'A', 'الاخير')], DEFAULT_RULES, existing)[0]!.values.floor).toBe('7');
  });
  it('stays as read and is flagged when no floor number of that building is known', () => {
    const [r] = applyRules([row('1', 'B', 'الاخير'), row('2', 'C', '4')], DEFAULT_RULES, []);
    expect(r!.values.floor).toBe('الاخير');
    expect(r!.flags).toContain('floor_not_in_list');
    expect(blockingFlags(r!)).toContain('floor_not_in_list');
  });
});
