import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import type { EjarBuildingRead, EjarDetailsRead, EjarEntity, EjarPartyRead, EjarUnitRead } from '@/lib/propertyManagement/ejar';
import { EjarDetailsForm } from './EjarDetailsTask';

// Zustand's server snapshot is the initial store: read the current state instead (as EjarConnector.test.tsx does).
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

// Built at runtime, as src/lib/ejar/ejar.test.ts does: no account-like number in the repository.
const FULL_IBAN = 'SA' + '0'.repeat(18) + '7519';
const party = (o: Partial<EjarPartyRead> = {}): EjarPartyRead => ({
  id: 'p1', birth_date: '1405-02-11', birth_date_type: 'hijri', has_birth_date: true, org_registration_date: null, verified_on_ejar: false, version: 1,
  ibans: [{ id: 'i1', iban_number: FULL_IBAN, alias_name: 'Owner A', bank_name: null, on_ejar: false }], can: { manage: true, identity: true }, ...o,
});
// Without pm.parties.identity the database returns no date and a masked IBAN (app_pm_ejar_details).
const masked = (o: Partial<EjarPartyRead> = {}) => party({ birth_date: null, birth_date_type: null, can: { manage: true, identity: false },
  ibans: [{ id: 'i1', iban_number: 'SA••••7519', alias_name: 'Owner A', bank_name: null, on_ejar: false }], ...o });
const building = (o: Partial<EjarBuildingRead> = {}): EjarBuildingRead => ({
  id: 'b1', ejar_property_number: null, na_building_number: '7421', na_postal_code: null, na_additional_number: null, na_street: null,
  ejar_region_id: null, ejar_city_id: null, ejar_district_id: null, ejar_property_type: 'tower', ejar_property_usage: null, ejar_facilities: {},
  deed_type: null, deed_number: null, deed_issue_date_hijri: null, deed_issue_place: null, on_ejar: false, version: 1, can: { manage: true }, ...o,
});
const unit = (o: Partial<EjarUnitRead> = {}): EjarUnitRead => ({ id: 'u1', ejar_unit_type: 'studio', ejar_unit_usage: null, rooms: 1, ejar_amenities: {}, on_ejar: false, version: 1, can: { manage: true }, ...o });

const draw = (entity: EjarEntity, read: EjarDetailsRead, organisation?: boolean) => renderToStaticMarkup(
  <EjarDetailsForm entity={entity} read={read} title="Ejar details" onClose={() => undefined} reread={async () => read} onSaved={() => undefined}
    organisation={organisation} today="2026-11-24" />);
const mainButtons = (html: string) => html.match(/standard-button--main/g)?.length ?? 0;

describe('a person\'s Ejar details', () => {
  it('shows the date of birth and the full IBAN to a holder of pm.parties.identity, with the add form', () => {
    lang('en');
    const html = draw('party', party(), false);
    expect(html).toContain('value="1405-02-11"');
    expect(html).toContain(FULL_IBAN);
    expect(html).toContain('Account holder');
    expect(mainButtons(html)).toBe(1);
  });

  it('hides the date of birth and masks the IBAN without pm.parties.identity (the date is never in the page)', () => {
    lang('en');
    const html = draw('party', masked(), false);
    expect(html).not.toContain('1405-02-11');
    expect(html).not.toContain(FULL_IBAN);
    expect(html).toContain('SA••••7519');
    expect(html).toContain('A date of birth is recorded. Only people with the identity permission see it.');
    expect(html).toContain('Only the last 4 digits show');
    expect(html).not.toMatch(/<input[^>]*Date of birth/);
  });

  it('keeps «Add the IBAN» visible without the identity key, disabled with its reason (W7)', () => {
    lang('ar');
    const html = draw('party', masked(), false);
    expect(html).toContain('إضافة الآيبان');
    expect(html).toContain('إضافة آيبان تحتاج صلاحية بيانات الهوية، لأنه يظهر كاملاً لمن يضيفه.');
    expect(html).not.toContain('رقم الآيبان');
  });

  it('shows no save when nothing on the page is the reader\'s to change', () => {
    lang('en');
    expect(mainButtons(draw('party', masked(), false))).toBe(0);
    expect(mainButtons(draw('party', masked(), true))).toBe(1);
    expect(mainButtons(draw('party', party({ can: { manage: false, identity: true } })))).toBe(0);
  });

  it('locks the date of birth of someone Ejar has verified', () => {
    lang('en');
    const html = draw('party', party({ verified_on_ejar: true }), false);
    expect(html).toContain('Ejar has verified this person');
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="1405-02-11"|<input[^>]*value="1405-02-11"[^>]*disabled=""/);
  });

  it('shows only the CR date for an organisation and only the date of birth for a person', () => {
    lang('en');
    expect(draw('party', party(), true)).toMatch(/>CR registration date<\/h2>/);
    expect(draw('party', party(), true)).not.toContain('Calendar of the date of birth');
    expect(draw('party', party(), false)).not.toMatch(/>CR registration date<\/h2>/);
    expect(draw('party', party())).toMatch(/>CR registration date<\/h2>[\s\S]*|>Date of birth<\/h2>/);
  });
});

describe('a building\'s and a unit\'s Ejar details', () => {
  it('are read only without the key that edits properties: every box disabled and no save', () => {
    lang('en');
    const html = draw('building', building({ can: { manage: false } }));
    expect(html).toContain('These details are read only');
    expect(mainButtons(html)).toBe(0);
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs.length).toBeGreaterThan(5);
    expect(inputs.every((i) => i.includes('disabled'))).toBe(true);
  });

  it('show Ejar\'s choices in words, never their keys, and say facilities wait for Ejar\'s list', () => {
    lang('ar');
    const html = draw('building', building());
    expect(html).toContain('برج');
    expect(html).not.toMatch(/>tower</);
    expect(html).toContain('المرافق تُضاف حين ينشر إيجار قائمتها.');
    expect(mainButtons(html)).toBe(1);
  });

  it('the unit page names its type in words and keeps the rooms box', () => {
    lang('en');
    const html = draw('unit', unit());
    expect(html).toContain('Studio');
    expect(html).toContain('Rooms');
    expect(html).toContain('Amenities will be added once Ejar publishes its list.');
  });
});
