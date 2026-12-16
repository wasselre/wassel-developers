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
