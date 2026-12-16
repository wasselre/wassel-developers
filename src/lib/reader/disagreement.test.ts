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
