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

describe('sending a lease and the required notices', () => {
  it('shows the notices of articles 4.11 and 4.12 under the office link, in Arabic and English', async () => {
    const { EJAR_LEGAL_NOTICES } = await import('@/lib/propertyManagement/ejar');
    lang('ar');
    const ar = draw({ activation_status: 'approved', linked: true });
    expect(ar).toContain('يُبرم العقد في نظام وصل ويُوثَّق في شبكة إيجار عبر الربط التقني.');
    expect(ar).toContain('البيانات المرسلة إلى إيجار مملوكة لإيجار وفق أنظمتها.');
    lang('en');
    const en = draw({});
    for (const [, english] of EJAR_LEGAL_NOTICES) expect(en).toContain(english);
  });

  it('names the owner without a brokerage agreement, and only that item lets a lease still be sent', async () => {
    const { sendBlocked } = await import('./EjarConnector');
    const { readinessLine } = await import('@/lib/propertyManagement/ejar');
    lang('en');
    const item = { area: 'owner' as const, code: 'brokerage_agreement_missing', level: 'error' as const, entity: 'party' as const, entity_id: 'p1', name: 'Test Owner' };
    const html = renderToStaticMarkup(<ReadinessBody data={{ lease_id: 'l1', ready: false, errors: 1, warnings: 0, items: [item],
      derived: { contract_type: 'residential', billing_type: 'monthly', contract_start_date: null, contract_end_date: null, annual_rent: null }, checked_at: '' }} />);
    expect(html).toContain('brokerage agreement on Ejar');
    expect(html).toContain('Test Owner');
    expect(readinessLine(item, true)).toContain('المالك: Test Owner');
    expect(readinessLine({ ...item, name: null }, false)).not.toContain('Owner:');
    const r = (items: LeaseReadiness['items']) => ({ lease_id: 'l', ready: false, errors: items.length, warnings: 0, items,
      derived: { contract_type: null, billing_type: null, contract_start_date: null, contract_end_date: null, annual_rent: null }, checked_at: '' });
    expect(sendBlocked(r([item]))).toBe(false);
    expect(sendBlocked(r([item, { area: 'unit', code: 'unit_type_missing', level: 'error', entity: 'unit', entity_id: 'u' }]))).toBe(true);
  });

  it('keeps the send step to /api/ejar being served (rule 10) and puts the notices on its confirmation', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/pages/PropertyManagement/EjarConnector.tsx', 'utf8');
    expect(src).toContain('serviceOn(EJAR_SERVICE) && <EjarSendStep');
    const start = src.indexOf('<Overlay open={open}');
    const confirmation = src.slice(start, src.indexOf('</Overlay>', start));
    expect(confirmation).toContain('<EjarLegalNotices');
    expect(confirmation).toContain('Who pays Ejar');
    // Every send that may reach submit shows the notices: only a check on the parties or fetching the file goes direct.
    expect(src).toContain('const direct = waiting || pdfPending;');
    // Cancelling asks first, in a centred confirmation, with the consequence in plain words.
    const cancelStart = src.indexOf('<Overlay open={cancelOpen}');
    expect(src.slice(cancelStart, src.indexOf('</Overlay>', cancelStart))).toContain('archived for good');
    expect(src).toContain("onClick={() => setCancelOpen(true)}");
    // In manual mode the send button is greyed with its reason instead of refusing after the click.
    expect(src).toContain('Ejar is in manual mode: record the steps in the Ejar log.');
  });
});

describe('A9: the manual log\'s step picker', () => {
  it('keeps renew, amend and terminate in every mode, and drops registering by hand only for a linked office in connected mode', async () => {
    const { pmEjarAvailable, pmEjarOperations } = await import('./pmEjarDesign');
    const all = ['register_contract', 'renew', 'amend', 'terminate'];
    expect(pmEjarOperations({ mode: 'manual', office_linked: true }, all)).toEqual(all);
    expect(pmEjarOperations({ mode: 'connector', office_linked: false }, all)).toEqual(all);
    expect(pmEjarOperations({ mode: 'connector', office_linked: true }, all)).toEqual(['renew', 'amend', 'terminate']);
    expect(pmEjarAvailable('start', { mode: 'connector', can: { record: true } })).toBe(true);
    expect(pmEjarAvailable('start', { mode: 'manual', can: { record: false } })).toBe(false);
    const { pmEjarSendWaiting } = await import('./pmEjarDesign');
    expect(pmEjarSendWaiting({ sends_waiting: ['l1'] }, 'l1', 'register_contract')).toBe(true);
    expect(pmEjarSendWaiting({ sends_waiting: ['l1'] }, 'l1', 'renew')).toBe(false);
    expect(pmEjarSendWaiting({ sends_waiting: [] }, 'l1', 'register_contract')).toBe(false);
  });
});

describe('M2, M3 and the minors: what the send panel says after a reload', () => {
  it('keeps the last reason, its next step and Ejar\'s own words; a stale «running» and a stop by Wassel are said plainly', async () => {
    const { sendLines } = await import('./EjarConnector');
    const base = { can: { send: true } };
    const refused = sendLines({ ...base, status: 'refused', refusal: { code: 'ejar_brokerage_missing', step: 'brokerage', next: 'create_agreement', owners: ['Test Owner', null] } }, false);
    expect(refused.join(' ')).toContain('Owner: Test Owner.');
    expect(refused.join(' ')).toContain('Create the brokerage agreement on Ejar');
    const ejar = sendLines({ ...base, status: 'unknown', refusal: { code: 'ejar_refused', step: 'rent', next: 'send_again', owners: [], ejar: { ar: 'نص إيجار', en: 'Ejar text', code: null } } }, true);
    expect(ejar.join(' ')).toContain('نص إيجار');
    expect(sendLines({ ...base, status: 'running', sending: false }, false)[0]).toContain('stopped before it finished');
    const local = sendLines({ ...base, status: 'failed', refusal: { code: 'ejar_refused_locally', step: 'submit', next: 'check_on_ejar', owners: [] } }, false);
    expect(local[0]).toBe('Wassel stopped the send before it reached Ejar');
    expect(local.join(' ')).not.toContain('could not be reached');
    expect(sendLines({ ...base, status: 'registered', pdf_pending: true, refusal: { code: 'pdf_not_offered', step: 'document', next: 'fetch_pdf', owners: [] } }, false).join(' '))
      .toContain('Fetch the contract file');
  });

  it('shows the archive warning from day 5', async () => {
    const { sendLines } = await import('./EjarConnector');
    const now = new Date('2027-01-15T09:00:00Z');
    const lines = (archive_by: string) => sendLines({ can: { send: true }, status: 'running', sending: false, archive_by }, false, now).join(' ');
    expect(lines('2027-01-17T08:00:00Z')).toContain('archives the draft within 2 day(s)');
    expect(lines('2027-01-20T08:00:00Z')).not.toContain('archives the draft');
  });
});
