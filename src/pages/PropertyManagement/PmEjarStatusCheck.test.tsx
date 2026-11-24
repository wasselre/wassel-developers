import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import type { EjarOffice } from '@/lib/propertyManagement/ejar';
import { OfficeLink } from './EjarConnector';
import { PmEjarStatusCheck, checkableOnEjar, latestEjarReading } from './PmEjarStatusCheck';

// The Ejar service switched on, as in a company whose sandbox is open (rule 10 hides all of this otherwise).
const flags = vi.hoisted(() => ({ service: true, send: true }));
vi.mock('@/lib/services', () => ({ serviceOn: () => flags.service }));
vi.mock('@/lib/access/useAccess', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/access/useAccess')>()), useHas: () => flags.send }));
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});

const originalApp = useAppStore.getState();
beforeEach(() => { flags.service = true; flags.send = true; useAppStore.setState({ language: 'en' } as never); });
afterEach(() => useAppStore.setState(originalApp, true));

const office = (o: Partial<EjarOffice>): EjarOffice => ({
  cr_number: '1010101010', unified_number: null, fal_number: '1200000000', fal_expires_on: '2028-01-01', fal_expired: false, ejar_registered: true,
  manager_name: null, manager_phone: null, activation_status: 'not_requested', activation_request_number: null, linked: false, approval_due_by: null,
  requested_at: null, decided_at: null, refusal_code: null, refusal_detail: null, version: 1, can: { office: true, send: true }, ...o,
});
const drawOffice = (o: Partial<EjarOffice>) => renderToStaticMarkup(<OfficeLink office={office(o)} isAr={false} onSaved={() => undefined} />);

const registered = { id: 'op-1', operation: 'register_contract', state: 'confirmed', external_id: 'EJ-0001', events: [] as unknown[] };
const drawCheck = (row: Record<string, unknown>) => renderToStaticMarkup(<PmEjarStatusCheck row={row} onChecked={async () => undefined} />);

describe('the office link with the Ejar service on', () => {
  it('offers to send the request once the details are complete, as a secondary button beside the one main button', () => {
    const html = drawOffice({});
    expect(html).toContain('Send the link request to Ejar');
    expect(html.match(/standard-button--main/g)).toHaveLength(1);
    expect(html).not.toContain('not switched on in Wassel yet');
  });

  it('does not offer it while something is missing', () => {
    expect(drawOffice({ ejar_registered: false })).not.toContain('Send the link request to Ejar');
  });

  it('offers to check the manager\'s approval while the request waits, never a second request', () => {
    const html = drawOffice({ activation_status: 'pending', approval_due_by: '2026-11-29T10:00:00Z' });
    expect(html).toContain('Check the manager&#x27;s approval');
    expect(html).not.toContain('Send the link request to Ejar');
  });

  it('offers neither to someone without pm.ejar.office', () => {
    const html = drawOffice({ can: { office: false, send: true } });
    expect(html).not.toContain('Send the link request');
    expect(html).not.toContain('Check the manager');
  });
});

describe('checking a registered contract on Ejar', () => {
  it('shows the button on a registered contract with its number, for a holder of pm.ejar.send', () => {
    const html = drawCheck(registered);
    expect(html).toContain('Check on Ejar');
    expect(html).toContain('has not been read from Ejar yet');
  });

  it('shows Ejar\'s last answer in words', () => {
    const row = { ...registered, events: [{ at: '2026-11-24T08:00:00Z', details: { source: 'ejar', ejar_status: 'active' } }] };
    expect(latestEjarReading(row)).toEqual({ status: 'active', at: '2026-11-24T08:00:00Z' });
    expect(drawCheck(row)).toContain('<strong>Active</strong>');
  });

  it('is hidden for a step that is not a registered contract, without the key, or while the service is off', () => {
    expect(checkableOnEjar({ ...registered, operation: 'renew' })).toBe(false);
    expect(checkableOnEjar({ ...registered, state: 'awaiting_parties' })).toBe(false);
    expect(checkableOnEjar({ ...registered, external_id: null })).toBe(false);
    flags.send = false;
    expect(drawCheck(registered)).toBe('');
    flags.send = true;
    flags.service = false;
    expect(drawCheck(registered)).toBe('');
  });
});
