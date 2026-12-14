import { describe, expect, it } from 'vitest';
import type { EjarBuildingRead, EjarPartyRead, EjarReadyRead, EjarUnitRead, LeaseReadiness, ReadinessItem } from '@/lib/propertyManagement/ejar';
import { buildingValues, partyValues, unitValues } from '../EjarDetailsLogic';
import { elsewhereWords, idProblems, personEditable, personHolders, personName, readyTitle, problemLines, readyGroups, readyPayload, whoCanWords } from './ejarReady';
import { missingByArea } from './LeaseEjarReadiness';
/** A sample IBAN built from parts, so the source holds no account number (check-neutral). */
const SAMPLE_IBAN = ['SA03', '8000', '0000', '6080', '1016', '7519'].join('');


const item = (area: ReadinessItem['area'], code: string, entity: ReadinessItem['entity'], entity_id: string | null, level: 'error' | 'warning' = 'error'): ReadinessItem =>
  ({ area, code, level, entity, entity_id });
const readiness = (items: ReadinessItem[]): LeaseReadiness => ({
  lease_id: 'L', ready: !items.some((i) => i.level === 'error'), errors: items.filter((i) => i.level === 'error').length,
  warnings: items.filter((i) => i.level === 'warning').length, items, checked_at: 'now',
  derived: { contract_type: 'residential', billing_type: 'quarterly', contract_start_date: null, contract_end_date: null, annual_rent: null },
});
const ready = (items: ReadinessItem[]): EjarReadyRead => ({
  readiness: readiness(items), lease: { id: 'L', number: 'L-1', status: 'approved', ejar_number: null },
  unit: { id: 'U', label: 'U1', building_id: 'B' },
  owners: [{ id: 'O', name: 'Owner', kind: 'person' }], tenants: [{ id: 'T', name: 'Tenant', kind: 'person', role: 'tenant' }],
  can: { properties: true, parties: true, identity: true, ownership: true, office: false, record: true },
});

const ALL = [
  item('office', 'office_not_linked', 'office', null),
  item('property', 'property_number_missing', 'building', 'B'),
  item('property', 'location_ids_missing', 'building', 'B', 'warning'),
  item('unit', 'unit_type_missing', 'unit', 'U'),
  item('owner', 'iban_missing', 'unit', 'U'),
  item('tenant', 'party_id_missing', 'party', 'T'),
  item('tenant', 'birth_date_missing', 'party', 'T', 'warning'),
  item('lease', 'start_not_future', 'lease', 'L'),
  item('owner', 'owner_missing', 'unit', 'U'),
];

describe('Ejar-ready: what the task fills in', () => {
  it('groups the building, unit, owner IBAN and each person; the rest is completed elsewhere', () => {
    const g = readyGroups(ready(ALL));
    expect(g.building).toBe('B');
    expect(g.unit).toBe('U');
    expect(g.ibanOwners.map((o) => o.id)).toEqual(['O']);
    expect(g.people).toEqual([{ person: { id: 'T', name: 'Tenant', kind: 'person', role: 'tenant' }, id: true, dates: true, codes: ['party_id_missing', 'birth_date_missing'] }]);
    expect(g.elsewhere.map((i) => i.code)).toEqual(['office_not_linked', 'start_not_future', 'owner_missing']);
  });

  it('an IBAN with no owner on record is completed on the unit page', () => {
    const r = ready([item('owner', 'iban_missing', 'unit', 'U')]);
    r.owners = [];
    const g = readyGroups(r);
    expect(g.ibanOwners).toEqual([]);
    expect(g.elsewhere.map((i) => i.code)).toEqual(['iban_missing']);
    expect(elsewhereWords(g.elsewhere[0]!)[1]).toMatch(/unit's page/);
  });

  it('a person the lease does not name is not filled in here', () => {
    const g = readyGroups(ready([item('tenant', 'birth_date_missing', 'party', 'X', 'warning')]));
    expect(g.people).toEqual([]);
    expect(g.elsewhere).toHaveLength(1);
  });

  it('says where each other item is done', () => {
    expect(elsewhereWords(item('office', 'fal_expired', 'office', null))[1]).toMatch(/Settings/);
    expect(elsewhereWords(item('lease', 'version_not_approved', 'lease', 'L', 'warning'))[1]).toMatch(/lease's stages/);
    expect(elsewhereWords(item('tenant', 'guarantor_not_in_ejar', 'lease', 'L', 'warning'))[1]).toMatch(/information only/);
  });

  it('counts what is missing by area, blocking items only', () => {
    expect(missingByArea(readiness(ALL), false)).toBe('Property and deed (1), Unit (1), Owner (lessor) (2), Tenant (1), Lease (1), Office (1)');
    expect(missingByArea(readiness(ALL), true)).toContain('، ');
  });
});

describe('Ejar-ready: the one save', () => {
  const building = { id: 'B', version: 3, ejar_facilities: {}, on_ejar: false, can: { manage: true } } as unknown as EjarBuildingRead;
  const unit = { id: 'U', version: 5, ejar_amenities: {}, on_ejar: false, can: { manage: true } } as unknown as EjarUnitRead;
  const party = { id: 'T', version: 7, has_birth_date: false, verified_on_ejar: false, ibans: [], can: { manage: true, identity: true } } as unknown as EjarPartyRead;

  it('sends only what changed, each with its record version, and the IBAN in Latin digits', () => {
    const out = readyPayload('L', 'key-12345678', {
      building: { read: building, values: { ...buildingValues(building), ejar_property_number: '١٢٣٤' } },
      unit: { read: unit, values: { ...unitValues(unit), ejar_unit_type: 'apartment' } },
      people: [{ read: party, values: { ...partyValues(party), birth_date: '1990-01-01' }, id: { id_type: 'national_id', id_number: '1098765432' } }],
      iban: { partyId: 'O', values: { iban_number: SAMPLE_IBAN.toLowerCase(), alias_name: ' Owner ', bank_name: '' } },
    }, false, '2026-12-14');
    expect(out).toEqual({ kind: 'ready', payload: {
      lease_id: 'L', request_key: 'key-12345678',
      building: { id: 'B', expected_version: 3, ejar_property_number: '1234' },
      unit: { id: 'U', expected_version: 5, ejar_unit_type: 'apartment' },
      parties: [{ id: 'T', expected_version: 7, birth_date: '1990-01-01', birth_date_type: 'gregorian', id_type: 'national_id', id_number: '1098765432' }],
      ibans: [{ party_id: 'O', iban_number: SAMPLE_IBAN, alias_name: 'Owner' }],
    } });
  });

  it('refuses with every part\'s problems and sends nothing', () => {
    const out = readyPayload('L', 'k', {
      building: { read: building, values: { ...buildingValues(building), na_building_number: '12' } },
      people: [{ read: party, values: partyValues(party), id: { id_type: 'national_id', id_number: '2098765432' } }],
      iban: { partyId: 'O', values: { iban_number: 'SA12', alias_name: '', bank_name: '' } },
    }, false, '2026-12-14');
    expect(out.kind).toBe('refused');
    const keys = Object.keys((out as { problems: Record<string, string> }).problems);
    expect(keys).toEqual(expect.arrayContaining(['building.na_building_number', 'party.T.id_number', 'iban.iban_number']));
  });

  it('nothing typed is nothing to save', () => {
    expect(readyPayload('L', 'k', { unit: { read: unit, values: unitValues(unit) }, people: [] }, false, '2026-12-14')).toEqual({ kind: 'unchanged' });
  });

  it('identity: a type Ejar takes and a number in its shape', () => {
    expect(idProblems({ id_type: 'national_id', id_number: '1098765432' }, false)).toEqual({});
    expect(idProblems({ id_type: 'iqama', id_number: '٢٠٩٨٧٦٥٤٣٢' }, false)).toEqual({});
    expect(Object.keys(idProblems({ id_type: 'other', id_number: '12345' }, false))).toEqual(['id_type']);
    expect(Object.keys(idProblems({ id_type: 'commercial_registration', id_number: '12345' }, false))).toEqual(['id_number']);
  });
});

describe('Ejar-ready: who completes what the person cannot (BW-1 (B))', () => {
  it('names the staff holding the key, or says no one holds it yet', () => {
    expect(whoCanWords([{ id: '1', name: 'سارة', name_en: 'Sara' }, { id: '2', name: 'خالد', name_en: '' }], false)).toBe('Who can complete it: Sara, خالد.');
    expect(whoCanWords([{ id: '1', name: 'سارة', name_en: 'Sara' }], true)).toBe('يكمله: سارة.');
    expect(whoCanWords([], false)).toMatch(/No one in the workspace/);
  });

  it('a person the caller may not see is named by their role, and refusals say whose they are', () => {
    expect(personName({ id: 'T', name: null, kind: 'person', role: 'tenant', visible: false }, true)).toBe('المستأجر');
    expect(personName({ id: 'O', name: null, kind: 'person', visible: false }, false)).toBe('The owner');
    expect(problemLines({ 'party.T.id_number': 'Bad', 'iban.iban_number': 'Wrong' }, [{ id: 'T', name: 'Tenant', kind: 'person' }], false))
      .toEqual(['Tenant: Bad', 'Wrong']);
  });

  it('a date of birth is never sent without the identity key', () => {
    const party = { id: 'T', version: 7, has_birth_date: false, verified_on_ejar: false, ibans: [], can: { manage: true, identity: false } } as unknown as EjarPartyRead;
    const out = readyPayload('L', 'key-12345678', { people: [{ read: party, values: { ...partyValues(party), birth_date: '1990-01-01' } }] }, false, '2026-12-14');
    expect(out).toEqual({ kind: 'unchanged' });
  });
});

describe('Ejar-ready: a person card the viewer cannot read names who can complete it (RV-1)', () => {
  const holders = { properties: [], parties: [{ id: 'p', name: 'Parties holder', name_en: 'Parties holder' }], identity: [{ id: 'i', name: 'Identity holder', name_en: 'Identity holder' }] };
  const group = (codes: string[]) => ({ person: { id: 'x', name: 'X', kind: 'tenant' }, id: false, dates: false, codes }) as never;
  it('names the identity holders for a date of birth or an identity Ejar refuses', () => {
    expect(personHolders(group(['birth_date_missing']), holders)).toBe(holders.identity);
    expect(personHolders(group(['party_id_type_unsupported']), holders)).toBe(holders.identity);
    expect(personHolders(group(['party_id_missing', 'birth_date_missing']), holders)).toBe(holders.identity);
  });
  it('names the parties holders for what the parties key alone completes', () => {
    expect(personHolders(group(['party_id_missing']), holders)).toBe(holders.parties);
    expect(personHolders(group(['org_registration_date_missing']), holders)).toBe(holders.parties);
    expect(personHolders(group(['birth_date_missing']), undefined)).toBeUndefined();
  });
});

describe('Ejar-ready: the save shows only when something can be filled in; the title keeps the number whole', () => {
  const group = (codes: string[], id = false) => ({ person: { id: 'x', name: 'X', kind: 'tenant' }, id, dates: !id, codes }) as never;
  it('a person is editable only with what their missing items need', () => {
    expect(personEditable(group(['birth_date_missing']), { parties: true, identity: false, readable: true })).toBe(false);
    expect(personEditable(group(['birth_date_missing']), { parties: true, identity: true, readable: true })).toBe(true);
    expect(personEditable(group(['org_registration_date_missing']), { parties: true, identity: false, readable: true })).toBe(true);
    expect(personEditable(group(['party_id_missing'], true), { parties: true, identity: false, readable: true })).toBe(true);
    expect(personEditable(group(['party_id_type_unsupported'], true), { parties: true, identity: false, readable: true })).toBe(false);
    expect(personEditable(group(['birth_date_missing']), { parties: true, identity: true, readable: false })).toBe(false);
    expect(personEditable(group(['org_registration_date_missing']), { parties: false, identity: true, readable: true })).toBe(false);
  });
  it('isolates the lease number in the title so a phone keeps it in one piece', () => {
    expect(readyTitle('تجهيز العقد لإيجار', 'L-T1126-0028')).toBe('تجهيز العقد لإيجار · \u2068L-T1126-0028\u2069');
    expect(readyTitle('Make the lease Ejar-ready', undefined)).toBe('Make the lease Ejar-ready');
  });
});
