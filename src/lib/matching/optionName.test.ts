import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { optionName, optionSearchText } from './optionName';

const models = [{ id: 'mu', name: 'units' }, { id: 'mp', name: 'all_projects' }] as unknown as AppModel[];
const row = (id: string, data: Record<string, unknown>) => ({ id, data }) as unknown as AppRecord;
const unit = row('u1', { project_id: 'p1', unit_number: 105, building_number: 'A', developer_unit_code: 'JAW2-A05', unit_code: 'U-0200' });
const store = { models, records: { mu: [unit, row('u2', { project_id: 'p1', unit_number: 105, building_number: 'B' })], mp: [row('p1', { project_name: 'Jawhara' })] } };
const option = (data: Record<string, unknown>) => row('o', { source_type: 'unit', source_id: 'u1', source_name: 'Jawhara — U-0200', ...data });

describe('a client’s saved unit option', () => {
  it('shows today’s one name, in either language, and the record keeps what was saved', () => {
    const saved = option({});
    expect(optionName(store, saved, false)).toBe('Jawhara — Unit 105 · Building A');
    expect(optionName(store, saved, true)).toBe('Jawhara — وحدة 105 · مبنى A');
    expect(saved.data.source_name).toBe('Jawhara — U-0200');
  });
  it('keeps the saved name when the unit is gone, and for a project', () => {
    expect(optionName(store, option({ source_id: 'gone' }), false)).toBe('Jawhara — U-0200');
    expect(optionName(store, option({ source_type: 'project', source_id: 'p1', source_name: 'Jawhara' }), false)).toBe('Jawhara');
    expect(optionName(store, option({ source_id: 'gone', source_name: '' }), false)).toBeNull();
  });
  it('is found by the number, the developer’s code and the code on an old link', () => {
    for (const quoted of ['105', 'JAW2-A05', 'U-0200']) expect(optionSearchText(store, option({}), true)).toContain(quoted);
  });
});
