import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { EjarBuildingRead, EjarPartyRead, EjarUnitRead } from '@/lib/propertyManagement/ejar';
import {
  addIban, buildingChanges, buildingProblems, buildingValues, ibanProblems, partyChanges, partyProblems, partyValues, saveEjarDetails,
  unitChanges, unitProblems, unitValues,
} from './EjarDetailsLogic';
import { DEED_TYPES, PROPERTY_TYPES, PROPERTY_USAGES, UNIT_TYPE_KEYS, UNIT_TYPE_WORDS, UNIT_USAGES } from './EjarDetailsWords';

const building = (o: Partial<EjarBuildingRead> = {}): EjarBuildingRead => ({
  id: 'b1', ejar_property_number: null, na_building_number: null, na_postal_code: null, na_additional_number: null, na_street: null,
  ejar_region_id: null, ejar_city_id: null, ejar_district_id: null, ejar_property_type: null, ejar_property_usage: null, ejar_facilities: {},
  deed_type: null, deed_number: null, deed_issue_date_hijri: null, deed_issue_place: null, on_ejar: false, version: 3, can: { manage: true }, ...o,
});
const unit = (o: Partial<EjarUnitRead> = {}): EjarUnitRead => ({ id: 'u1', ejar_unit_type: null, ejar_unit_usage: null, rooms: null, ejar_amenities: {}, on_ejar: false, version: 2, can: { manage: true }, ...o });
const party = (o: Partial<EjarPartyRead> = {}): EjarPartyRead => ({
  id: 'p1', birth_date: null, birth_date_type: null, has_birth_date: false, org_registration_date: null, verified_on_ejar: false, version: 5,
  ibans: [], can: { manage: true, identity: true }, ...o,
});
const TODAY = '2026-11-24';

describe('building checks (Ejar validators before saving)', () => {
  it('refuses a National Address sent in part, naming each missing part', () => {
    const p = buildingProblems({ ...buildingValues(building()), na_building_number: '7421' }, false);
    expect(Object.keys(p).sort()).toEqual(['na_additional_number', 'na_postal_code']);
    expect(p.na_postal_code).toBe('Postal code must be exactly 5 digits.');
  });

  it('accepts a whole National Address typed with Arabic digits, and checks the property number with it', () => {
    const v = { ...buildingValues(building()), na_building_number: '٧٤٢١', na_postal_code: '12345', na_additional_number: '6789' };
    expect(buildingProblems(v, true)).toEqual({});
    expect(buildingProblems({ ...v, ejar_property_number: '123' }, true).ejar_property_number).toBe('رقم العقار يجب أن يكون 4 أرقام.');
  });

  it('refuses Ejar ids that are not whole numbers above zero, and a Hijri date not written as on the deed', () => {
    const p = buildingProblems({ ...buildingValues(building()), ejar_region_id: '0', ejar_city_id: '12a', deed_issue_date_hijri: '2024-03-17' }, false);
    expect(Object.keys(p).sort()).toEqual(['deed_issue_date_hijri', 'ejar_city_id', 'ejar_region_id']);
    expect(buildingProblems({ ...buildingValues(building()), deed_issue_date_hijri: '1445-03-17', ejar_district_id: '9' }, false)).toEqual({});
    expect(buildingProblems({ ...buildingValues(building()), deed_issue_date_hijri: '1445-13-01' }, false).deed_issue_date_hijri).toBeTruthy();
  });

  it('sends only what changed: empty clears, ids are numbers, digits are Latin', () => {
    const read = building({ na_street: 'King Fahd Road', ejar_region_id: 1, deed_type: 'paper_title_deed' });
    const v = { ...buildingValues(read), na_street: '', ejar_region_id: '١٢', deed_type: 'paper_title_deed', ejar_property_type: 'tower' };
    expect(buildingChanges(read, v)).toEqual({ na_street: null, ejar_region_id: 12, ejar_property_type: 'tower' });
    expect(buildingChanges(read, buildingValues(read))).toEqual({});
  });
});

describe('unit checks', () => {
  it('refuses a type Ejar needs rooms for without rooms, and rooms out of range', () => {
    expect(unitProblems({ ejar_unit_type: 'studio', ejar_unit_usage: '', rooms: '' }, false)).toEqual({ rooms: 'Ejar needs the number of rooms for this unit type.' });
    expect(unitProblems({ ejar_unit_type: 'studio', ejar_unit_usage: '', rooms: '١' }, false)).toEqual({});
    expect(unitProblems({ ejar_unit_type: 'apartment', ejar_unit_usage: '', rooms: '' }, false)).toEqual({});
    expect(unitProblems({ ejar_unit_type: '', ejar_unit_usage: '', rooms: '101' }, false).rooms).toBeTruthy();
  });

  it('sends the rooms as a number and a cleared choice as null', () => {
    const read = unit({ ejar_unit_type: 'apartment', ejar_unit_usage: 'commercial', rooms: 2 });
    expect(unitChanges(read, { ...unitValues(read), ejar_unit_usage: '', rooms: '٣' })).toEqual({ ejar_unit_usage: null, rooms: 3 });
  });
});

describe('person checks', () => {
  it('checks the date of birth by its calendar, and the CR date is not in the future', () => {
    expect(partyProblems({ birth_date: '1410-05-12', birth_date_type: 'hijri', org_registration_date: '' }, TODAY, false)).toEqual({});
    expect(partyProblems({ birth_date: '1990-08-25', birth_date_type: 'hijri', org_registration_date: '' }, TODAY, false).birth_date).toBeTruthy();
    expect(partyProblems({ birth_date: '1990-02-30', birth_date_type: 'gregorian', org_registration_date: '' }, TODAY, false).birth_date).toBeTruthy();
    expect(partyProblems({ birth_date: '2027-01-01', birth_date_type: 'gregorian', org_registration_date: '' }, TODAY, false).birth_date).toBeTruthy();
    expect(partyProblems({ birth_date: '', birth_date_type: 'gregorian', org_registration_date: '2026-12-01' }, TODAY, false).org_registration_date).toBeTruthy();
  });

  it('never sends a date of birth without the identity key, nor for someone Ejar has verified', () => {
    const typed = { birth_date: '1410-05-12', birth_date_type: 'hijri' as const, org_registration_date: '' };
    expect(partyChanges(party({ can: { manage: true, identity: false } }), typed)).toEqual({});
    expect(partyChanges(party({ verified_on_ejar: true }), typed)).toEqual({});
    expect(partyChanges(party(), typed)).toEqual({ birth_date: '1410-05-12', birth_date_type: 'hijri' });
  });

  it('keeps the date and its calendar together: a cleared date clears its calendar, a new calendar resends the date', () => {
    const read = party({ birth_date: '1410-05-12', birth_date_type: 'hijri', has_birth_date: true });
    expect(partyChanges(read, { ...partyValues(read), birth_date: '' })).toEqual({ birth_date: null, birth_date_type: null });
    expect(partyChanges(read, { ...partyValues(read), birth_date: '1990-08-25', birth_date_type: 'gregorian' })).toEqual({ birth_date: '1990-08-25', birth_date_type: 'gregorian' });
  });
});

describe('saving', () => {
  it('a refused check sends nothing', async () => {
    const api = { saveDetails: vi.fn() };
    const out = await saveEjarDetails(api, { entity: 'unit', read: unit(), values: { ejar_unit_type: 'duplex', ejar_unit_usage: '', rooms: '' }, isAr: true });
    expect(out.kind).toBe('refused');
    expect(api.saveDetails).not.toHaveBeenCalled();
  });

  it('nothing changed sends nothing', async () => {
    const api = { saveDetails: vi.fn() };
    const read = building({ na_street: 'x' });
    expect((await saveEjarDetails(api, { entity: 'building', read, values: buildingValues(read), isAr: false })).kind).toBe('unchanged');
    expect(api.saveDetails).not.toHaveBeenCalled();
  });

  it('sends the changed fields with the version read, so someone else\'s change is refused, not overwritten', async () => {
    const api = { saveDetails: vi.fn().mockResolvedValue({ ok: true }) };
    const read = unit();
    const out = await saveEjarDetails(api, { entity: 'unit', read, values: { ejar_unit_type: 'studio', ejar_unit_usage: 'residential_singles', rooms: '1' }, isAr: false });
    expect(out.kind).toBe('saved');
    expect(api.saveDetails).toHaveBeenCalledWith('unit', 'u1', { ejar_unit_type: 'studio', ejar_unit_usage: 'residential_singles', rooms: 1, expected_version: 2 });
  });

  it('a date of birth problem does not stop a reader without the identity key from saving the CR date', async () => {
    const api = { saveDetails: vi.fn().mockResolvedValue({ ok: true }) };
    const read = party({ can: { manage: true, identity: false } });
    const out = await saveEjarDetails(api, { entity: 'party', read, values: { birth_date: 'x', birth_date_type: 'gregorian', org_registration_date: '2015-03-01' }, isAr: false, today: TODAY });
    expect(out.kind).toBe('saved');
    expect(api.saveDetails).toHaveBeenCalledWith('party', 'p1', { org_registration_date: '2015-03-01', expected_version: 5 });
  });
});

describe('IBANs', () => {
  it('refuses a short IBAN or one without the account holder (UAT-24), and sends nothing', async () => {
    expect(Object.keys(ibanProblems({ iban_number: 'SA12', alias_name: '', bank_name: '' }, false)).sort()).toEqual(['alias_name', 'iban_number']);
    const api = { addIban: vi.fn() };
    expect((await addIban(api, 'p1', { iban_number: 'SA12', alias_name: 'Owner', bank_name: '' }, false)).kind).toBe('refused');
    expect(api.addIban).not.toHaveBeenCalled();
  });

  it('sends the IBAN without spaces and in capitals, Arabic digits made Latin', async () => {
    const api = { addIban: vi.fn().mockResolvedValue({ ok: true, id: 'i1' }) };
    await addIban(api, 'p1', { iban_number: 'sa44 0000 0000 0000 0000 123٤', alias_name: ' Owner A ', bank_name: '' }, false);
    // Built at runtime, as src/lib/ejar/ejar.test.ts does: no account-like number in the repository.
    expect(api.addIban).toHaveBeenCalledWith('p1', { iban_number: 'SA44' + '0'.repeat(16) + '1234', alias_name: 'Owner A' });
  });
});

describe('words', () => {
  const migration = readFileSync(`supabase/migrations/${readdirSync('supabase/migrations').find((n) => n.endsWith('_pm_ejar_connector_fields.sql'))}`, 'utf8');
  const allowed = (column: string) => {
    const m = new RegExp(`${column} text CHECK \\(${column} IN \\(([^)]*)\\)`).exec(migration.replace(/\s+/g, ' '));
    return [...(m?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
  };

  it('has Arabic and English for every value the database accepts', () => {
    expect(Object.keys(PROPERTY_TYPES).sort()).toEqual(allowed('ejar_property_type'));
    expect(Object.keys(PROPERTY_USAGES).sort()).toEqual(allowed('ejar_property_usage'));
    expect(Object.keys(DEED_TYPES).sort()).toEqual(allowed('deed_type'));
    expect(Object.keys(UNIT_USAGES).sort()).toEqual(allowed('ejar_unit_usage'));
    expect(Object.keys(UNIT_TYPE_WORDS).sort()).toEqual(allowed('ejar_unit_type'));
    expect(Object.keys(UNIT_TYPE_WORDS).sort()).toEqual([...UNIT_TYPE_KEYS].sort());
    for (const words of [PROPERTY_TYPES, PROPERTY_USAGES, DEED_TYPES, UNIT_USAGES, UNIT_TYPE_WORDS]) {
      for (const [ar, en] of Object.values(words)) { expect(ar).toMatch(/[؀-ۿ]/); expect(en).toMatch(/^[A-Z]/); }
    }
  });
});
