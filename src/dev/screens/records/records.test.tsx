import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import DynamicField, { parseTypedNumber } from '@/pages/Records/components/DynamicField';
import { formatNumberWithCommas, formatRangeValue, parseFormattedNumber } from '@/pages/Records/components/RangeField';
import { recordRowName } from '@/pages/Records/components/TableView';
import type { AppModel, AppRecord, FieldType, ModelField } from '@/types';
import { buildRecordsFixture, type RecordsFixtureStatus } from './fixture';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/access/useAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/access/useAccess')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAccessStore.getState>) => unknown) => {
    const state = actual.useAccessStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAccessStore);
  return { ...actual, useAccessStore: hook };
});

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();

function setup({ status = 'ready', access = 'edit', language = 'ar' }: { status?: RecordsFixtureStatus; access?: 'edit' | 'view'; language?: 'ar' | 'en' } = {}) {
  const fixture = buildRecordsFixture({ status, access });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles, views: fixture.views,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, bootPendingModelIds: [], language,
  });
  return fixture;
}

afterEach(() => {
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

const NO_BROWSER_BOXES = /<select|\stype="datetime-local"|\stype="date"|\stype="time"/;

// The whole list and form pages read the records store through useSyncExternalStore, which a server render cannot
// snapshot; they are checked in a real browser by scripts/product/rendered/records.mjs.

/** Every field type a model can have renders through DynamicField without a browser box (FieldType in types). */
const ALL_TYPES: FieldType[] = ['text', 'textarea', 'number', 'email', 'phone', 'date', 'datetime', 'currency', 'url', 'multi_link',
  'checkbox', 'dropdown', 'multiselect', 'lookup', 'location', 'unit_picker', 'mirror', 'section_mirror', 'section_selector',
  'assignee', 'notes', 'range', 'auto_id', 'formula', 'table', 'image', 'multi_image', 'video', 'multi_video', 'file',
  'multi_file', 'attachment', 'template_variables', 'templates_picker', 'generations_gallery', 'whatsapp_history', 'call_history'];

describe('DynamicField maps every field type to the standard pieces', () => {
  it.each(ALL_TYPES)('%s renders and draws no browser dropdown or date box', (type) => {
    const fixture = setup();
    const field = {
      id: `field-${type}`, name: `f_${type}`, type, label_ar: `حقل ${type}`, label_en: `Field ${type}`, required: false, order: 1,
      section_id: 's', width: 'half', show_in_table: false,
      options: [{ id: 'o1', value: 'a', label_ar: 'أ', label_en: 'A', color: '#6B4226' }, { id: 'o2', value: 'b', label_ar: 'ب', label_en: 'B', color: '#6B4226' }],
      table_columns: [{ id: 'c1', name: 'c', label_ar: 'عمود', label_en: 'Column', type: 'date' }],
    } as unknown as ModelField;
    const html = renderToStaticMarkup(
      <MemoryRouter><DynamicField field={field} value={undefined} onChange={() => undefined} modelId={fixture.model.id} /></MemoryRouter>,
    );
    expect(html).toContain(`data-field-type="${type}"`);
    expect(html).not.toMatch(NO_BROWSER_BOXES);
  });

  it('uses the standard boxes: text box, phone box with country, date picker, switch and search picker', () => {
    setup();
    const field = (type: FieldType) => ({ id: type, name: type, type, label_ar: type, label_en: type, required: false, order: 1, section_id: 's', width: 'half', show_in_table: false, options: [{ id: 'o', value: 'a', label_ar: 'أ', label_en: 'A' }] }) as unknown as ModelField;
    const html = (type: FieldType) => renderToStaticMarkup(<DynamicField field={field(type)} value={undefined} onChange={() => undefined} />);
    expect(html('text')).toContain('standard-field');
    expect(html('phone')).toContain('standard-phone-field');
    expect(html('date')).toContain('standard-date-picker');
    expect(html('checkbox')).toContain('role="switch"');
    // UI-REC-4: up to seven choices are buttons with «إضافة خيار».
    expect(html('dropdown')).toContain('role="radiogroup"');
    expect(html('dropdown')).toContain('إضافة خيار');
    expect(html('multiselect')).toContain('aria-pressed');
    expect(html('assignee')).toContain('data-picker-trigger');
    // BW-3: money reads typed Arabic-Indic digits through the number box, with «ريال».
    expect(html('currency')).toContain('inputMode="decimal"');
    expect(html('currency')).toContain('ريال');
  });
});

describe('who may add a choice (RV-5, RV-6)', () => {
  it('compact boxes on other screens keep «إضافة خيار» (RV-6); only allowCreateOption={false} hides it', () => {
    setup();
    const field = { id: 's', name: 's', type: 'dropdown', label_ar: 'الحالة', label_en: 'Status', required: false, order: 1, section_id: 's', width: 'half', show_in_table: false, options: [{ id: 'o', value: 'a', label_ar: 'أ', label_en: 'A' }] } as unknown as ModelField;
    expect(renderToStaticMarkup(<DynamicField field={field} value="a" onChange={() => undefined} />)).toContain('إضافة خيار');
    expect(renderToStaticMarkup(<DynamicField field={field} value="a" onChange={() => undefined} compact />)).toContain('إضافة خيار');
    expect(renderToStaticMarkup(<DynamicField field={field} value="a" onChange={() => undefined} compact allowCreateOption={false} />)).not.toContain('إضافة خيار');
  });
});

describe('long or grouped choices', () => {
  it('more than seven options stay a search picker', () => {
    setup();
    const options = Array.from({ length: 9 }, (_, i) => ({ id: `o${i}`, value: `v${i}`, label_ar: `خيار ${i}`, label_en: `Choice ${i}` }));
    const field = { id: 'd', name: 'd', type: 'dropdown', label_ar: 'مدينة', label_en: 'City', required: false, order: 1, section_id: 's', width: 'half', show_in_table: false, options } as unknown as ModelField;
    expect(renderToStaticMarkup(<DynamicField field={field} value="v1" onChange={() => undefined} />)).toContain('data-picker-trigger');
  });
});

describe('numbers people type and numbers shown', () => {
  it('accepts Arabic-Indic digits and «٫», and refuses what is not a number', () => {
    expect(parseTypedNumber('١٢٫٥')).toBe(12.5);
    expect(parseTypedNumber('1,250')).toBe(1250);
    expect(parseTypedNumber('abc')).toBeUndefined();
    expect(parseTypedNumber('')).toBeUndefined();
    expect(parseFormattedNumber('١٠٠')).toBe(100);
  });

  it('shows Latin digits in both languages', () => {
    expect(formatNumberWithCommas(1250000, true)).not.toMatch(/[٠-٩]/);
    expect(formatNumberWithCommas(1250000, false)).toBe('1,250,000');
    const range = { id: 'r', name: 'r', type: 'range', label_ar: 'م', label_en: 'm', range_unit_ar: 'م²' } as unknown as ModelField;
    expect(formatRangeValue(range, { min: 100, max: 200 }, true)).not.toMatch(/[٠-٩]/);
  });
});

describe('row names on the row buttons (DB-BW-4)', () => {
  const CLIENT_ID = 'aaacf212-0000-4000-8000-000000000001';
  const clients = {
    id: 'm-clients', name: 'clients',
    schema: { sections: [{ id: 's', fields: [{ id: 'f-name', name: 'full_name', type: 'text', label_ar: 'الاسم', label_en: 'Name' }] }] },
  } as unknown as AppModel;
  const lookup = {
    id: 'f-client', name: 'client', type: 'lookup', label_ar: 'العميل', label_en: 'Client', lookup_model_id: clients.id, lookup_display_field: 'full_name',
  } as unknown as ModelField;
  const allRecords = { [clients.id]: [{ id: CLIENT_ID, model_id: clients.id, data: { full_name: 'نورة التجريبية' } }] } as unknown as Record<string, AppRecord[]>;
  const row = (data: Record<string, unknown>) => ({ id: 'r1', model_id: 'm-followups', data }) as unknown as AppRecord;

  it('a linked title reads as the linked record\'s name, never its id', () => {
    expect(recordRowName(row({ client: CLIENT_ID }), lookup, { models: [clients], allRecords }, true)).toBe('نورة التجريبية');
    expect(recordRowName(row({ client: [CLIENT_ID] }), lookup, { models: [clients], allRecords }, false)).toBe('نورة التجريبية');
  });

  it('a link that cannot be read, or a bare id, says «السجل» instead of the id', () => {
    expect(recordRowName(row({ client: 'bbbbbbbb-0000-4000-8000-000000000002' }), lookup, { models: [clients], allRecords }, true)).toBe('السجل');
    const text = { id: 'f-t', name: 'title', type: 'text' } as unknown as ModelField;
    expect(recordRowName(row({ title: CLIENT_ID }), text, { models: [], allRecords: {} }, false)).toBe('record');
    expect(recordRowName(row({ title: 'شقة 12' }), text, { models: [], allRecords: {} }, true)).toBe('شقة 12');
  });
});
