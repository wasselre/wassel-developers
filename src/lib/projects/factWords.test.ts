import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { optionValueWord, placeName, projectOptionLabel } from './factWords';

const CITY = '44254a38-ce40-938f-17b7-55814a44e45c', DISTRICT = '97931c92-9993-a625-b14d-05da3488efa0';
const models = [
  { id: 'mp', name: 'all_projects', schema: { sections: [{ id: 's', fields: [{ id: 'f', name: 'project_status', label_ar: 'الحالة', label_en: 'Status', type: 'select', required: false, order: 0, section_id: 's', width: 'full', show_in_table: true,
    options: [{ id: 'o', value: 'available', label_ar: 'متاح الآن', label_en: 'Available now' }] }] }] } },
  { id: 'mc', name: 'cities', schema: { sections: [] } },
  { id: 'md', name: 'districts', schema: { sections: [] } },
] as unknown as AppModel[];
const records = { mc: [{ id: CITY, data: { name_ar: 'الرياض', name_en: 'Riyadh' } }], md: [{ id: DISTRICT, data: { name_ar: 'النرجس' } }] } as unknown as Record<string, AppRecord[]>;

describe('one wording for a project\'s facts', () => {
  it('prefers the project field\'s own label, then the shared word', () => {
    expect(projectOptionLabel(models, 'project_status', 'available', false)).toBe('Available now');
    expect(optionValueWord('project_status', 'available', true, projectOptionLabel(models, 'project_status', 'available', true))).toBe('متاح الآن');
    expect(optionValueWord('project_status', 'upcoming', true)).toBe('يُطرح قريبًا');
    expect(optionValueWord('construction_status', 'foundations', true)).toBe('أعمال الأساسات');
  });
  it('reads singular and plural unit keys alike, in the plural', () => {
    expect(optionValueWord('unit_types', 'villa', true)).toBe('فلل');
    expect(optionValueWord('unit_types', 'Villas', false)).toBe('Villas');
    expect(optionValueWord('unit_types', 'floors', false)).toBe('Full floors');
  });
  it('never shows a key or an id', () => {
    expect(optionValueWord('project_status', 'roof_works', true)).toBe('قيمة غير مدرجة');
    expect(optionValueWord('unit_types', CITY, true)).toBeNull();
    expect(optionValueWord('unit_types', 'شاليه', true)).toBe('شاليه');
    expect(optionValueWord('unit_types', '  ', true)).toBeNull();
  });
  it('names a place, keeping the Arabic name when English is missing', () => {
    expect(placeName(models, records, 'cities', CITY, false)).toBe('Riyadh');
    expect(placeName(models, records, 'districts', DISTRICT, false)).toBe('النرجس');
    expect(placeName(models, records, 'districts', 'nope', true)).toBeNull();
    expect(placeName(models, records, 'cities', null, true)).toBeNull();
  });
});
