import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import type { EjarOffice, LeaseReadiness } from '@/lib/propertyManagement/ejar';
import { OfficeLink, ReadinessBody, formEntity } from './EjarConnector';

// Zustand's server snapshot is the initial store: read the current state instead (as property.test.tsx does).
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});

const originalApp = useAppStore.getState();
afterEach(() => useAppStore.setState(originalApp, true));
const lang = (language: 'ar' | 'en') => useAppStore.setState({ language } as never);

const office = (o: Partial<EjarOffice>): EjarOffice => ({
  cr_number: '1010101010', unified_number: null, fal_number: '1200000000', fal_expires_on: '2028-01-01', fal_expired: false, ejar_registered: true,
  manager_name: null, manager_phone: null, activation_status: 'not_requested', activation_request_number: null, linked: false, approval_due_by: null,
  requested_at: null, decided_at: null, refusal_code: null, refusal_detail: null, version: 1, can: { office: true, send: true }, ...o,
});
const draw = (o: Partial<EjarOffice>) => renderToStaticMarkup(<OfficeLink office={office(o)} isAr={useAppStore.getState().language === 'ar'} onSaved={() => undefined} />);

describe('the office Ejar link', () => {
  it('says Ejar\'s refusal in plain words, never its code (W5)', () => {
    lang('en');
    const html = draw({ activation_status: 'refused', refusal_code: 'E1.4' });
    expect(html).toContain('The office FAL licence is missing, invalid or expired.');
    expect(html).not.toContain('E1.4');
  });

  it('prefers Ejar\'s own text when it sent one', () => {
    lang('ar');
    const html = draw({ activation_status: 'refused', refusal_code: 'E1.2', refusal_detail: { ar: 'نص إيجار', en: 'Ejar text' } });
    expect(html).toContain('نص إيجار');
  });

  it('locks the CR and licence while a request is pending', () => {
    lang('en');
    const html = draw({ activation_status: 'pending', approval_due_by: '2026-11-29T10:00:00Z' });
    expect(html).toContain('cannot change while the request is open');
    expect(html.match(/disabled=""/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it('has one main button, and no send button while the Ejar service is not served (rule 10, P1.2)', () => {
    lang('en');
    const html = draw({});
    expect(html.match(/standard-button--main/g)).toHaveLength(1);
    expect(html).toContain('The direct Ejar connection is not switched on in Wassel yet');
    expect(html).not.toMatch(/Send (the )?(activation|link) request</);
  });

  it('shows no form button to someone without pm.ejar.office', () => {
    lang('en');
    expect(draw({ can: { office: false, send: true } })).not.toContain('Save office details');
  });
});

describe('a lease\'s readiness', () => {
  const data = (items: LeaseReadiness['items']): LeaseReadiness => ({ lease_id: 'l1', ready: false, errors: 1, warnings: 1, items,
    derived: { contract_type: 'commercial', billing_type: 'monthly', contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', annual_rent: 1 }, checked_at: '' });

  it('groups by area in Ejar\'s order with blocking items first, in words', () => {
    lang('en');
    const html = renderToStaticMarkup(<ReadinessBody data={data([
      { area: 'owner', code: 'birth_date_missing', level: 'warning', entity: 'party', entity_id: 'p' },
      { area: 'owner', code: 'iban_missing', level: 'error', entity: 'unit', entity_id: 'u' },
      { area: 'office', code: 'office_not_linked', level: 'error', entity: 'office', entity_id: null },
    ])} />);
    expect(html.indexOf('Office')).toBeLessThan(html.indexOf('Owner (lessor)'));
    expect(html.indexOf('Add the owner')).toBeLessThan(html.indexOf('Enter the date of birth'));
    expect(html).toContain('commercial contract');
    expect(html).not.toMatch(/iban_missing|birth_date_missing/);
  });

  it('offers to fill in the details only for an item naming a building, a unit or a person', () => {
    lang('en');
    const items: LeaseReadiness['items'] = [
      { area: 'unit', code: 'unit_type_missing', level: 'error', entity: 'unit', entity_id: 'u1' },
      { area: 'office', code: 'office_not_linked', level: 'error', entity: 'office', entity_id: null },
      { area: 'lease', code: 'lease_dates', level: 'error', entity: 'lease', entity_id: 'l1' },
    ];
    expect(items.map(formEntity)).toEqual(['unit', null, null]);
    expect(formEntity({ ...items[0]!, entity_id: null })).toBeNull();
    const html = renderToStaticMarkup(<ReadinessBody data={data(items)} onOpen={() => undefined} />);
    expect(html.match(/Fill in the details/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<ReadinessBody data={data(items)} />)).not.toContain('Fill in the details');
  });

  it('says when nothing is missing', () => {
    lang('ar');
    expect(renderToStaticMarkup(<ReadinessBody data={data([])} />)).toContain('العقد جاهز للإرسال');
  });
});

describe('review fixes on the screens', () => {
  it('round-trips the stored manager phone through the phone box without doubling +966', async () => {
    const { phoneForField, phoneForDatabase } = await import('./EjarConnector');
    expect(phoneForField('966500001234')).toBe('+966500001234');
    expect(phoneForDatabase(phoneForField('966500001234'))).toBe('966500001234');
    expect(phoneForField(null)).toBe('');
    expect(phoneForDatabase('')).toBeNull();
    lang('en');
    expect(draw({ manager_phone: '966500001234' })).not.toMatch(/966[\s ]*966/);
  });

  it('reloads a lease\'s readiness when the lease changes, and remounts per lease', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/pages/PropertyManagement/EjarConnector.tsx', 'utf8');
    expect(src).toContain('useEjarLoad(() => api.readiness(leaseId), [leaseId])');
    expect(src).toContain('<LeaseReadinessPanel key={open}');
  });

  it('keeps sub-titles below the section title (B2.4)', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/pages/PropertyManagement/EjarConnector.tsx', 'utf8')).not.toMatch(/<h[123][ >]/);
  });
});
