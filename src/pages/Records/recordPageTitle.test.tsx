import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { recordPageTitle } from './RecordFormPage';

const model = (name: string, ar: string, en: string) => ({ name, label_ar: ar, label_en: en, schema: { sections: [] } }) as unknown as AppModel;
const record = (data: Record<string, unknown>) => ({ id: '12345678-aaaa', data }) as unknown as AppRecord;

// The record page's one h1 (DB-UI-2, DB-BW-3); the page itself is checked in a browser by rendered/shell.mjs.
describe('recordPageTitle', () => {
  it('names a record by its own name, never «تعديل السجل — <model>»', () => {
    const units = model('units', 'الوحدات', 'Units');
    expect(recordPageTitle(units, record({ unit_number: 'A-101' }), true)).toBe('وحدة A-101');
    expect(recordPageTitle(units, record({ title: 'شقة تجريبية' }), false)).toBe('شقة تجريبية');
    expect(recordPageTitle(units, record({}), true)).toBe('وحدة');
  });

  it('never shows the id; names a record by the model title field, then the job and the person (D1-BW-2)', () => {
    const clients = { id: 'm-clients', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', schema: { sections: [{ fields: [{ id: 'f-name', name: 'client_name', type: 'text' }] }] } } as unknown as AppModel;
    const sara = { id: 'c-1', data: { client_name: 'سارة' } } as unknown as AppRecord;
    const visits = {
      name: 'visits', label_ar: 'الزيارات', label_en: 'Visits', card_config: { title_field_id: 'f-note', shown_field_ids: [] },
      schema: { sections: [{ fields: [
        { id: 'f-note', name: 'visit_title', type: 'text' },
        { id: 'f-client', name: 'client', type: 'lookup', lookup_model_id: 'm-clients', lookup_display_field: 'client_name' },
        { id: 'f-internal', name: 'internal_ref', type: 'text' },
      ] }] },
    } as unknown as AppModel;
    const context = { models: [clients], records: { 'm-clients': [sara] } };
    expect(recordPageTitle(visits, record({ visit_title: 'زيارة الموقع', client: 'c-1' }), true, context)).toBe('زيارة الموقع');
    expect(recordPageTitle(visits, record({ client: 'c-1', internal_ref: 'X-9' }), true, context)).toBe('زيارة · سارة');
    expect(recordPageTitle(visits, record({ client: 'c-1' }), false, context)).toBe('Visit · سارة');
    // The linked client not loaded: a text field, else the job alone, never the id.
    expect(recordPageTitle(visits, record({ client: 'c-2', internal_ref: 'X-9' }), true, context)).toBe('X-9');
    expect(recordPageTitle(visits, record({ client: 'c-2' }), true, context)).toBe('زيارة');
    for (const isAr of [true, false]) expect(recordPageTitle(visits, record({}), isAr, context)).not.toContain('12345678');
    // A choice as the title field is named by its option's label.
    const withChoice = { ...visits, card_config: { title_field_id: 'f-kind', shown_field_ids: [] }, schema: { sections: [{ fields: [
      { id: 'f-kind', name: 'kind', type: 'dropdown', options: [{ id: 'o1', value: 'site', label_ar: 'زيارة موقع', label_en: 'Site visit' }] },
    ] }] } } as unknown as AppModel;
    expect(recordPageTitle(withChoice, record({ kind: 'site' }), true, context)).toBe('زيارة موقع');
    expect(recordPageTitle(withChoice, record({ kind: 'site' }), false, context)).toBe('Site visit');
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
