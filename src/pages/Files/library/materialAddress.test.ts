import { describe, expect, it } from 'vitest';
import { materialSearchFilters, readMaterialAddress, writeMaterialAddress } from './materialAddress';

const P1 = '00000000-0000-4000-8000-000000000001';
const read = (search: string) => readMaterialAddress(search, 'me');
const asked = (search: string, model: string | null = null) => materialSearchFilters(read(search), model);

describe('the address of Marketing material', () => {
  it('asks for marketing files whatever the address says', () => {
    for (const search of ['', '?', `?project=${P1}`, '?type=design', '?view=marketing&mkt=1', '?view=unlinked', '?page=3', '?mkt=0']) {
      expect(asked(search).marketing, search).toBe(true);
    }
  });

  it('narrows to the picked project, with the model once it is known', () => {
    expect(asked(`?project=${P1}`)).toEqual({ marketing: true, record_id: P1 });
    expect(asked(`?project=${P1}`, 'model-projects')).toEqual({ marketing: true, record_id: P1, model_id: 'model-projects' });
    expect(asked('', 'model-projects')).toEqual({ marketing: true });
  });

  it('keeps the project through a filter, a sort and a page, and never shows it as a filter of the page', () => {
    const state = read(`?project=${P1}&type=design&sort=title_asc&page=2`);
    expect(state.filters).toEqual({ document_type: ['design'] });
    const again = read(writeMaterialAddress(state));
    expect(again).toEqual(state);
    expect(new URLSearchParams(writeMaterialAddress({ ...state, filters: {}, page: 1 })).get('project')).toBe(P1);
  });

  it('gives way to another record picked in the filters, so the picker never names a project the list ignores', () => {
    const state = read(`?project=${P1}&model=units`);
    const search = writeMaterialAddress({ ...state, filters: { ...state.filters, model_id: 'model-units', record_id: 'unit-1' } });
    expect(new URLSearchParams(search).has('project')).toBe(false);
    expect(asked(search)).toEqual({ marketing: true, linked_model: 'units', model_id: 'model-units', record_id: 'unit-1' });
    // Picking a project afterwards takes the record's place again.
    expect(asked(`${search}&project=${P1}`)).toEqual({ marketing: true, linked_model: 'units', record_id: P1 });
  });

  it('opens grouped by document type, and keeps «No grouping» in the address', () => {
    for (const search of ['', '?view=marketing&mkt=1', `?project=${P1}`, '?group=primary_category']) expect(read(search).grouping, search).toBe('document_type');
    const ungrouped = writeMaterialAddress({ ...read(''), grouping: 'none' });
    expect(ungrouped).toBe('?group=none');
    expect(read(ungrouped).grouping).toBe('none');
    expect(read(writeMaterialAddress({ ...read(''), grouping: 'owner' })).grouping).toBe('owner');
  });

  it('leaves the bare address bare', () => {
    expect(writeMaterialAddress(read(''))).toBe('');
    expect(writeMaterialAddress(read('?view=marketing&mkt=1'))).toBe('');
  });
});
