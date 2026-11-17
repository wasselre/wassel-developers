import { describe, expect, it } from 'vitest';
import { appFloor, applyRules, blockingFlags, unitDataOf, type ExistingUnitFull } from './apply';
import { DEFAULT_RULES } from './rules';
import type { ReaderRow } from './rows';

const row = (over: Partial<ReaderRow['values']> = {}, extra: Partial<ReaderRow> = {}): ReaderRow => ({
  key: 'k',
  values: { code: null, building: null, floor: null, model: null, kind: 'شقة', bedrooms: 3, bathrooms: null, area: 120, priceBeforeTax: 1000000, priceWithTax: null, status: null, ...over },
  calculated: [], sources: {}, washrooms: null, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...extra,
});

describe('floors in the app spellings', () => {
  it('maps ground, roof and numbers, and flags the rest', () => {
    expect(appFloor('الأرضي')).toEqual({ value: 'ارضي', known: true });
    expect(appFloor('الملحق')).toEqual({ value: 'الروف', known: true });
    expect(appFloor('الأول')).toEqual({ value: '1', known: true });
    expect(appFloor('L28')).toEqual({ value: '28', known: false });
    expect(appFloor('ميزانين')).toEqual({ value: 'ميزانين', known: false });
  });
});

describe('applying the project rules', () => {
  const existing: ExistingUnitFull[] = [{ id: 'u201', code: '201', building: null, data: { unit_number: 201, unit_area: 98, total_price: 900000, bedrooms: 2 } }];

  it('matches a printed code to an existing unit and lists what would change', () => {
    const [r] = applyRules([row({ code: 'R.0201', area: 98, priceBeforeTax: 950000, bedrooms: 2 })], { ...DEFAULT_RULES, codeMatch: 'ignore_letters_zeros' }, existing);
    expect(r!.unitId).toBe('u201');
    expect(r!.changes.priceBeforeTax).toEqual({ from: 900000, to: 950000 });
    expect(r!.changes.area).toBeUndefined();
    expect(r!.values.priceWithTax).toBe(997500);
    expect(r!.calculated).toContain('priceWithTax');
  });

  it('numbers units with no code and never matches a numbered code', () => {
    const [r] = applyRules([row({ building: 'B1', floor: 'الأرضي' })], DEFAULT_RULES, existing);
    expect(r!.values.code).toBe('B1-G01');
    expect(r!.calculated).toContain('code');
    expect(r!.unitId).toBeNull();
  });

  it('counts bathrooms by the project kinds unless a list printed them', () => {
    const counted = row({}, { washrooms: { full: 2, guest: 1, maid: 1 } });
    expect(applyRules([counted], DEFAULT_RULES, [])[0]!.values.bathrooms).toBe(3);
    expect(applyRules([counted], { ...DEFAULT_RULES, bathroomKinds: ['full', 'guest', 'maid'] }, [])[0]!.values.bathrooms).toBe(4);
    const listed = row({ bathrooms: 5 }, { washrooms: { full: 2, guest: 1, maid: 1 }, sources: { bathrooms: { fileName: 'l.xlsx', page: 3, box: null, approximate: false, printed: '', route: 'sheet' } } });
    expect(applyRules([listed], DEFAULT_RULES, [])[0]!.values.bathrooms).toBe(5);
  });

  it('keeps what the person typed when the rules are applied again', () => {
    const typed = row({ code: null }, { edits: { code: 'A-7', priceBeforeTax: 1200000 } });
    const [r] = applyRules([typed], DEFAULT_RULES, []);
    expect(unitDataOf(r!, 'p1')).toMatchObject({ developer_unit_code: 'A-7', total_price: 1200000, project_id: 'p1' });
  });

  it('blocks a new unit without the four essentials and a kind the app does not list', () => {
    expect(blockingFlags(row({ area: null, priceBeforeTax: null, kind: 'محل' }))).toEqual(['missing_area', 'missing_price', 'kind_not_in_list']);
    expect(blockingFlags(row())).toEqual([]);
  });

  it('saves a plain number as the unit number and keeps the washroom kinds', () => {
    const data = unitDataOf(row({ code: '12', floor: '1', status: 'sold' }, { washrooms: { full: 2, guest: 1, maid: 0 } }), 'p1');
    expect(data.unit_status).toBeUndefined();
    expect(data).toMatchObject({ unit_number: 12, floor: '1', developer_status: 'sold', full_bathrooms: 2, guest_toilets: 1, maid_bathrooms: 0, total_price: 1000000 });
  });

  it('never writes a status, and holds a new row the file calls sold or reserved (business review J2-1)', () => {
    const held: ExistingUnitFull[] = [{ id: 'u5', code: '5', building: null, data: { unit_number: 5, unit_area: 120, total_price: 1000000, bedrooms: 3, unit_status: 'under_offer' } }];
    const [r] = applyRules([row({ code: '5', status: 'available' })], DEFAULT_RULES, held);
    expect(r!.changes.status).toEqual({ from: 'under_offer', to: 'available' });
    expect(blockingFlags(r!)).toEqual([]);
    expect(unitDataOf(r!, 'p1', held[0]!.data).unit_status).toBe('under_offer');
    const [sold] = applyRules([row({ code: '9', status: 'sold' })], DEFAULT_RULES, []);
    expect(blockingFlags(sold!)).toContain('sold_or_reserved_in_file');
    const [chosen] = applyRules([row({ code: '9', status: 'sold' }, { edits: { status: 'available' } })], DEFAULT_RULES, []);
    expect(blockingFlags(chosen!)).not.toContain('sold_or_reserved_in_file');
    // Someone who may import inventory adds it with its status (owner, 17 Nov).
    const [allowed] = applyRules([row({ code: '9', status: 'sold' })], DEFAULT_RULES, [], { importStatus: true });
    expect(blockingFlags(allowed!)).toEqual([]);
    expect(unitDataOf(allowed!, 'p1').unit_status).toBeUndefined();
  });

  it('matches a codeless row to the one unit with the same building, floor and model (BW-5)', () => {
    const units: ExistingUnitFull[] = [{ id: 'u9', code: 'B1-G01', building: 'B1', data: { developer_unit_code: 'B1-G01', building_number: 'B1', floor: 'ارضي', unit_model: 'A', unit_area: 120, total_price: 1000000, bedrooms: 3 } }];
    const [r] = applyRules([row({ building: 'B1', floor: 'الأرضي', model: 'A' })], DEFAULT_RULES, units);
    expect(r!.unitId).toBe('u9');
    expect(r!.calculated).not.toContain('code');
  });

  it('marks numbered codes and calculated prices on the saved unit (BW-5, BW-6)', () => {
    const [r] = applyRules([row({ building: 'B2', floor: '1' })], DEFAULT_RULES, []);
    expect(unitDataOf(r!, 'p1')).toMatchObject({ code_generated: true, price_with_tax_calculated: true });
  });

  it('reads a codeless price list again as updates, and flags rows beyond the existing units (BW-5 recheck)', () => {
    const first = applyRules([row({ building: 'A', floor: '1' }, { key: 'a' }), row({ building: 'A', floor: '1' }, { key: 'b' })], DEFAULT_RULES, []);
    const saved: ExistingUnitFull[] = first.map((r, i) => ({ id: `u${i}`, code: r.values.code, building: 'A', data: { ...unitDataOf(r, 'p1'), developer_unit_code: r.values.code } }));
    const again = applyRules([row({ building: 'A', floor: '1' }, { key: 'a' }), row({ building: 'A', floor: '1' }, { key: 'b' }), row({ building: 'A', floor: '1' }, { key: 'c' })], DEFAULT_RULES, saved);
    expect(again.slice(0, 2).map((r) => r.unitId).sort()).toEqual(['u0', 'u1']);
    expect(again[2]!.unitId).toBeNull();
    expect(blockingFlags(again[2]!)).toContain('possible_duplicate');
  });
});

describe('floor words as the reader and the app spell them (RV-7)', () => {
  it('knows every floor the stone-malqa list gives', () => {
    expect(appFloor('ارضي')).toEqual({ value: 'ارضي', known: true });
    expect(appFloor('اول')).toEqual({ value: '1', known: true });
    expect(appFloor('ثاني')).toEqual({ value: '2', known: true });
    expect(appFloor('الروف')).toEqual({ value: 'الروف', known: true });
    expect(appFloor('أرضي')).toEqual({ value: 'ارضي', known: true });
  });
});

describe('floors 11 to 23 in words (RV-8)', () => {
  it('reads them as numbers', () => {
    expect(appFloor('الحادي عشر')).toEqual({ value: '11', known: true });
    expect(appFloor('الدور الثامن عشر')).toEqual({ value: '18', known: true });
    expect(appFloor('العشرون')).toEqual({ value: '20', known: true });
    expect(appFloor('الثالث والعشرون')).toEqual({ value: '23', known: true });
  });
});
