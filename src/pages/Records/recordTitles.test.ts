import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { recordModalTitle, recordPageTitle } from './recordTitles';
import { guardedLinkTarget } from './unsavedLinkGuard';

const clients = { id: 'm-clients', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', schema: { sections: [{ fields: [{ id: 'f-name', name: 'client_name', type: 'text' }] }] } } as unknown as AppModel;
const sara = { id: 'c-1', data: { client_name: 'سارة' } } as unknown as AppRecord;
const context = { models: [clients], records: { 'm-clients': [sara] } };
const record = (data: Record<string, unknown>) => ({ id: '12345678-aaaa', data }) as unknown as AppRecord;
const withTitle = (name: string, type: string) => ({
  name, label_ar: 'المواعيد', label_en: 'Appointments', card_config: { title_field_id: 'f-title', shown_field_ids: [] },
  schema: { sections: [{ fields: [
    { id: 'f-title', name: 'title_value', type },
    { id: 'f-client', name: 'client', type: 'lookup', lookup_model_id: 'm-clients', lookup_display_field: 'client_name' },
  ] }] },
}) as unknown as AppModel;

describe('record titles', () => {
  it('never names a record by a raw date or time; the job and the person instead (DF-RV-2)', () => {
    for (const type of ['datetime', 'date', 'time']) {
      expect(recordPageTitle(withTitle('appointments', type), record({ title_value: '2026-11-08T18:00:00+03:00', client: 'c-1' }), true, context)).toBe('موعد · سارة');
    }
    expect(recordPageTitle(withTitle('appointments', 'datetime'), record({ title_value: '2026-11-08T18:00:00+03:00' }), false, context)).toBe('Appointment');
  });

  it('shows a phone title field as the list does', () => {
    expect(recordPageTitle(withTitle('appointments', 'phone'), record({ title_value: '+966500000201' }), true, context)).toBe('050 000 0201');
  });

  it('names the record pop-up by the job: «مشروع جديد», «تعديل · <name>» (DF-BW-2)', () => {
    const projects = { name: 'all_projects', label_ar: 'جميع المشاريع', label_en: 'All Projects', schema: { sections: [] } } as unknown as AppModel;
    expect(recordModalTitle(projects, null, true)).toBe('مشروع جديد');
    expect(recordModalTitle(projects, null, false)).toBe('New project');
    expect(recordModalTitle(projects, record({ project_name: 'برج تجريبي' }), true)).toBe('تعديل · برج تجريبي');
    expect(recordModalTitle(projects, record({ project_name: 'Tower' }), false)).toBe('Edit · Tower');
    for (const isAr of [true, false]) {
      expect(recordModalTitle(projects, null, isAr)).not.toMatch(/سجل جديد|New Record|تعديل السجل|Edit Record/);
    }
  });
});

describe('guardedLinkTarget (DF-BW-3)', () => {
  const here = { origin: 'https://app.test', href: 'https://app.test/model/units/9' };
  const link = (href: string, attributes: Record<string, string> = {}, inside = '') => {
    const element = {
      getAttribute: (name: string) => (name === 'href' ? href : attributes[name] ?? null),
      hasAttribute: (name: string) => name in attributes,
      closest: (selector: string) => (selector === 'a[href]' ? element : inside && selector.includes(inside) ? element : null),
    };
    return { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target: element as unknown as EventTarget };
  };
  it('stops an in-app link (the side menu), with its query', () => {
    expect(guardedLinkTarget(link('/sales-workspace/work-queue?work-view=all'), here)).toBe('/sales-workspace/work-queue?work-view=all');
  });
  it('lets through other tabs, downloads, other sites, the same page, modified clicks and the bar', () => {
    expect(guardedLinkTarget(link('/x', { target: '_blank' }), here)).toBeNull();
    expect(guardedLinkTarget(link('/x', { download: '' }), here)).toBeNull();
    expect(guardedLinkTarget(link('https://other.test/x'), here)).toBeNull();
    expect(guardedLinkTarget(link('tel:+966500000000'), here)).toBeNull();
    expect(guardedLinkTarget(link('/model/units/9'), here)).toBeNull();
    expect(guardedLinkTarget({ ...link('/x'), metaKey: true }, here)).toBeNull();
    expect(guardedLinkTarget(link('/x', {}, '.shell-bar'), here)).toBeNull();
  });
  it('returns the router address without a basename', () => {
    const preview = { origin: 'https://app.test', href: 'https://app.test/p.html/model/units/9', basename: '/p.html' };
    expect(guardedLinkTarget(link('/p.html/model/units'), preview)).toBe('/model/units');
  });
});
