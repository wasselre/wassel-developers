import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { recordPageTitle } from './RecordFormPage';

const model = (name: string, ar: string, en: string) => ({ name, label_ar: ar, label_en: en, schema: { sections: [] } }) as unknown as AppModel;
const record = (data: Record<string, unknown>) => ({ id: '12345678-aaaa', data }) as unknown as AppRecord;

// The record page's one h1 (DB-UI-2, DB-BW-3); the page itself is checked in a browser by rendered/shell.mjs.
describe('recordPageTitle', () => {
  it('names a record by its own name, never «تعديل السجل — <model>»', () => {
    const units = model('units', 'الوحدات', 'Units');
    expect(recordPageTitle(units, record({ unit_number: 'A-101' }), true)).toBe('A-101');
    expect(recordPageTitle(units, record({ title: 'شقة تجريبية' }), false)).toBe('شقة تجريبية');
    expect(recordPageTitle(units, record({}), true)).toBe('الوحدات · 12345678');
  });

  it('names a new record by its job', () => {
    expect(recordPageTitle(model('visits', 'الزيارات', 'Visits'), null, true)).toBe('زيارة جديدة');
    expect(recordPageTitle(model('visits', 'الزيارات', 'Visits'), null, false)).toBe('New visit');
    expect(recordPageTitle(model('followups', 'المتابعات', 'Follow-ups'), null, true)).toBe('متابعة جديدة');
    expect(recordPageTitle(model('sample_listings', 'عقارات تجريبية', 'Sample properties'), null, true)).toBe('إضافة إلى عقارات تجريبية');
    expect(recordPageTitle(model('sample_listings', 'عقارات تجريبية', 'Sample properties'), null, false)).toBe('Add to Sample properties');
    for (const isAr of [true, false]) {
      expect(recordPageTitle(model('x', 'س', 'X'), null, isAr)).not.toMatch(/سجل جديد|New Record|تعديل|Edit/);
    }
  });
});
