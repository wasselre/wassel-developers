import { describe, expect, it } from 'vitest';
import { blockingFlags } from './apply';
import type { ReaderRow } from './rows';

const base = (over: Partial<ReaderRow> = {}): ReaderRow => ({
  key: 'u10',
  values: { code: '10', building: null, floor: 'ثاني', model: null, kind: 'شقة', bedrooms: 2, bathrooms: 3, area: 107, priceBeforeTax: 1349000, priceWithTax: null, status: null },
  calculated: [], sources: {}, notes: [], flags: ['listed_on_two_floors'], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {},
  alternatives: { floor: [{ value: 'ثاني' }, { value: 'اول' }] },
  ...over,
});

describe('a unit two files disagree on (business review B1)', () => {
  it('is held until the person picks a value', () => {
    expect(blockingFlags(base())).toContain('listed_on_two_floors');
  });
  it('can be saved once the person picked the kept value', () => {
    expect(blockingFlags(base({ decided: ['floor'] }))).not.toContain('listed_on_two_floors');
  });
  it('can be saved once the person typed another value', () => {
    expect(blockingFlags(base({ edits: { floor: 'اول' } }))).not.toContain('listed_on_two_floors');
  });
  it('stays held when the person decided another field only', () => {
    expect(blockingFlags(base({ decided: ['area'] }))).toContain('listed_on_two_floors');
  });
});

import { applyRules } from './apply';
import { combineReading } from './resume';
import { DEFAULT_RULES } from './rules';

const src = (fileName: string, page = 1) => ({ fileName, page, box: null, approximate: false, printed: '', route: 'text' as const });

describe('business re-review fixes', () => {
  it('a later file that gives another floor raises the flag with both values (re-review 3)', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, floor: '2' }, sources: { floor: src('price.pdf'), row: src('price.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, floor: '1' }, sources: { floor: src('plans.pdf', 3), row: src('plans.pdf', 3) } });
    const [row] = combineReading([held], [fresh], new Set(['plans.pdf']), false);
    expect(row!.flags).toContain('listed_on_two_floors');
    expect(row!.alternatives?.floor?.map((a) => a.value)).toEqual(['2', '1']);
  });
  it('a pick is dropped when the values it chose between change (re-review 6)', () => {
    const held = base({ decided: ['floor'], sources: { floor: src('a.pdf'), row: src('a.pdf') } });
    const fresh = base({ alternatives: { floor: [{ value: 'ثاني' }, { value: 'ثالث' }] }, sources: { floor: src('a.pdf'), row: src('a.pdf') } });
    const [row] = combineReading([held], [fresh], new Set(['a.pdf']), false);
    expect(row!.decided).toEqual([]);
  });
  it('a picked price moves the price worked out from it (re-review 4)', () => {
    const row = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 1000000, priceWithTax: null }, edits: { priceBeforeTax: 2000000 } });
    const [out] = applyRules([row], { ...DEFAULT_RULES, taxRate: 5 }, []);
    expect(out!.values.priceWithTax).toBe(2100000);
    expect(out!.values.priceBeforeTax).toBe(1000000);
  });
});

import { keepDecisions } from './resume';

describe('business review round 3', () => {
  it('a pick made before a later file added a value does not come back through keepDecisions (B1)', () => {
    const held = base({ decided: ['floor'], alternatives: { floor: [{ value: '2' }, { value: '3' }] }, values: { ...base().values, floor: '2' }, sources: { floor: src('a.pdf'), row: src('a.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, floor: '5' }, sources: { floor: src('c.pdf', 2), row: src('c.pdf', 2) } });
    const merged = keepDecisions(combineReading([held], [fresh], new Set(['c.pdf']), false), [held]);
    expect(merged[0]!.decided ?? []).not.toContain('floor');
    expect(blockingFlags(merged[0]!)).toContain('listed_on_two_floors');
  });
  it('floor options from a later file are in the app form, each value once (B2, S1)', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, floor: 'الثاني' }, sources: { floor: src('a.pdf'), row: src('a.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, floor: 'الثالث' }, sources: { floor: src('b.pdf'), row: src('b.pdf') } });
    const [row] = combineReading([held], [fresh], new Set(['b.pdf']), false);
    const vals = row!.alternatives!.floor!.map((a) => a.value);
    expect(new Set(vals).size).toBe(vals.length);
    expect(vals).not.toContain('الثاني');
  });
  it('a later value that differs from what the person typed asks again (S2)', () => {
    const held = base({ flags: ['listed_on_two_floors'], alternatives: undefined, values: { ...base().values, floor: '2' }, edits: { floor: '3' }, sources: { floor: src('a.pdf'), row: src('a.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, floor: '4' }, sources: { floor: src('b.pdf'), row: src('b.pdf') } });
    const [row] = combineReading([held], [fresh], new Set(['b.pdf']), false);
    expect(blockingFlags(row!)).toContain('listed_on_two_floors');
  });
  it('without a list, every field of the flag that holds a value must be confirmed (S4)', () => {
    const row = base({ flags: ['two_room_counts'], alternatives: undefined, decided: ['bedrooms'] });
    expect(blockingFlags(row)).toContain('two_room_counts');
    expect(blockingFlags({ ...row, decided: ['bedrooms', 'bathrooms'] })).not.toContain('two_room_counts');
  });
});

describe('business review round 4', () => {
  it('a pick made while a reading runs is asked again when that reading adds a value (1)', () => {
    const now = base({ decided: ['floor'], edits: { floor: 'اول' }, alternatives: { floor: [{ value: '2' }, { value: '1' }] } });
    const merged = base({ alternatives: { floor: [{ value: '2' }, { value: '1' }, { value: '3' }] } });
    const [row] = keepDecisions([merged], [now]);
    expect(blockingFlags(row!)).toContain('listed_on_two_floors');
  });
  it('a newer price list with another price raises two_prices with both prices (2)', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 1000000 }, sources: { priceBeforeTax: src('old.pdf'), row: src('old.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 1200000 }, sources: { priceBeforeTax: src('new.pdf'), row: src('new.pdf') } });
    const [row] = combineReading([held], [fresh], new Set(['new.pdf']), false);
    expect(row!.flags).toContain('two_prices');
    expect(row!.alternatives?.priceBeforeTax?.map((a) => a.value)).toEqual([1000000, 1200000]);
  });
});

describe('business review round 5', () => {
  it('a later price in the other tax form that differs raises two_prices and is not copied in (B1)', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 1000000, priceWithTax: null }, sources: { priceBeforeTax: src('old.pdf'), row: src('old.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: null, priceWithTax: 1380000 }, sources: { priceWithTax: src('new.pdf'), row: src('new.pdf') } });
    const [row] = combineReading([held], [fresh], new Set(['new.pdf']), false, 15);
    expect(row!.flags).toContain('two_prices');
    expect(row!.values.priceWithTax).toBeNull();
    expect(row!.alternatives?.priceBeforeTax?.map((a) => a.value)).toEqual([1000000, 1200000]);
  });
  it('the same price in the other tax form raises nothing', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 1000000, priceWithTax: null }, sources: { priceBeforeTax: src('old.pdf'), row: src('old.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: null, priceWithTax: 1150000 }, sources: { priceWithTax: src('new.pdf'), row: src('new.pdf') } });
    const [row] = combineReading([held], [fresh], new Set(['new.pdf']), false, 15);
    expect(row!.flags).not.toContain('two_prices');
  });
});

describe('business review round 6', () => {
  it('a price with halalas in the other tax form is the same price, not a disagreement', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 869565.22, priceWithTax: null }, sources: { priceBeforeTax: src('old.pdf'), row: src('old.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: null, priceWithTax: 1000000 }, sources: { priceWithTax: src('new.pdf'), row: src('new.pdf') } });
    expect(combineReading([held], [fresh], new Set(['new.pdf']), false, 15)[0]!.flags).not.toContain('two_prices');
    const held2 = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: null, priceWithTax: 1419752.05 }, sources: { priceWithTax: src('old.pdf'), row: src('old.pdf') } });
    const fresh2 = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 1234567, priceWithTax: null }, sources: { priceBeforeTax: src('new.pdf'), row: src('new.pdf') } });
    expect(combineReading([held2], [fresh2], new Set(['new.pdf']), false, 15)[0]!.flags).not.toContain('two_prices');
  });
  it('a real one-riyal gap still raises it', () => {
    const held = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: 999999, priceWithTax: null }, sources: { priceBeforeTax: src('old.pdf'), row: src('old.pdf') } });
    const fresh = base({ flags: [], alternatives: undefined, values: { ...base().values, priceBeforeTax: null, priceWithTax: 1150000 }, sources: { priceWithTax: src('new.pdf'), row: src('new.pdf') } });
    expect(combineReading([held], [fresh], new Set(['new.pdf']), false, 15)[0]!.flags).toContain('two_prices');
  });
});

import { withoutFile } from './resume';

describe('known gaps (CEO, 16 Dec)', () => {
  const one = (values: Partial<ReaderRow['values']>, file: string) => base({ flags: [], alternatives: undefined, values: { ...base().values, ...values }, sources: { code: src(file), model: src(file), kind: src(file), status: src(file), building: src(file), row: src(file) } });
  it('a later file that gives another model, kind, status, code or building is flagged (gap 1)', () => {
    const [row] = combineReading([one({ model: 'A', kind: 'شقة', status: 'available', building: 'B1' }, 'a.pdf')], [one({ model: 'B', kind: 'فيلا', status: 'sold', building: 'B2' }, 'b.pdf')], new Set(['b.pdf']), false);
    expect(row!.flags).toEqual(expect.arrayContaining(['two_models', 'two_kinds', 'two_statuses', 'two_buildings']));
  });
  it('the same code written two ways is not a disagreement', () => {
    const [row] = combineReading([one({ code: '01' }, 'a.pdf')], [one({ code: '1' }, 'b.pdf')], new Set(['b.pdf']), false);
    expect(row!.flags).not.toContain('two_codes');
  });
  it('removing a file takes its values out of the options and drops a flag left with one value (gap 2)', () => {
    const row = base({ flags: ['listed_on_two_floors'], alternatives: { floor: [{ value: '2', source: src('a.pdf') }, { value: '1', source: src('b.pdf') }] }, decided: ['floor'], sources: { row: src('a.pdf') } });
    const [left] = withoutFile([row], 'b.pdf');
    expect(left!.flags).not.toContain('listed_on_two_floors');
    expect(left!.alternatives).toBeUndefined();
    expect(left!.decided).toBeUndefined();
  });
  it('a flag from an older reading without options is kept when a file is removed', () => {
    const row = base({ flags: ['two_prices'], alternatives: { floor: [{ value: '2', source: src('a.pdf') }, { value: '1', source: src('b.pdf') }] }, sources: { row: src('a.pdf') } });
    expect(withoutFile([row], 'b.pdf')[0]!.flags).toContain('two_prices');
  });
});

import { unitDataOf } from './apply';
import { textKey } from './core/shared/disagree';

describe('business review of the gaps', () => {
  it('a value the removed file gave leaves with it; the other file\'s value takes its place (B1)', () => {
    const row = base({ flags: ['listed_on_two_floors'], values: { ...base().values, floor: '2' }, alternatives: { floor: [{ value: '2', source: src('c.pdf') }, { value: '3', source: src('b.pdf') }] }, sources: { floor: src('c.pdf'), row: src('a.pdf') } });
    const [left] = withoutFile([row], 'c.pdf');
    expect(left!.values.floor).toBe('3');
    expect(left!.sources.floor?.fileName).toBe('b.pdf');
  });
  it('a value only the removed file gave is emptied', () => {
    const row = base({ flags: [], alternatives: undefined, values: { ...base().values, area: 107 }, sources: { area: src('plans.pdf'), row: src('price.pdf') } });
    expect(withoutFile([row], 'plans.pdf')[0]!.values.area).toBeNull();
  });
  it('a picked status word is what is saved as the developer status (S2)', () => {
    const row = base({ flags: [], values: { ...base().values, status: 'available' }, edits: { status: 'sold' }, alternatives: { status: [{ value: 'available', source: src('old.pdf') }, { value: 'sold', source: src('new.pdf') }] } });
    expect(unitDataOf(row, 'p').developer_status).toBe('sold');
  });
  it('a leading word does not make two names differ (M1)', () => {
    expect(textKey('Type A')).toBe(textKey('A'));
    expect(textKey('مبنى A')).toBe(textKey('A'));
  });
});

describe('gap review round 2', () => {
  it('a pick of the removed file\'s value goes with it', () => {
    const row = base({ flags: ['listed_on_two_floors'], decided: ['floor'], edits: { floor: '3' }, values: { ...base().values, floor: '1' }, alternatives: { floor: [{ value: '1', source: src('a.pdf') }, { value: '3', source: src('b.pdf') }] }, sources: { floor: src('a.pdf'), row: src('a.pdf') } });
    expect(withoutFile([row], 'b.pdf')[0]!.edits.floor).toBeUndefined();
  });
  it('a status the person set (not a file word) is not saved as the developer status', () => {
    const row = base({ flags: [], alternatives: undefined, values: { ...base().values, status: 'available' }, edits: { status: 'sold' } });
    expect(unitDataOf(row, 'p').developer_status).toBe('available');
  });
});
