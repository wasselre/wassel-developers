/**
 * The Ejar details forms' checks and saves, apart from the screen so they can be tested on their own
 * (docs/ejar-details-forms.md). Formats are checked with the connector's own validators
 * (src/lib/ejar/validators.ts) before anything is sent; the database checks them again and decides who may save.
 * A save sends only the fields that changed (app_pm_ejar_details_save changes only the fields sent; null clears).
 */
import { checkIban, checkNationalAddress, checkUnit, isDigits } from '@/lib/ejar/validators';
import type {
  EjarApi, EjarBuildingDetails, EjarBuildingRead, EjarPartyDetails, EjarPartyRead, EjarUnitDetails, EjarUnitRead,
} from '@/lib/propertyManagement/ejar';

/** Field name → the problem in the person's language. Empty when the form can be saved. */
export type Problems = Record<string, string>;
const say = (isAr: boolean, ar: string, en: string) => (isAr ? ar : en);

/** Arabic-Indic and Persian digits typed on a phone keyboard become Latin digits (B6.1); spaces go. */
export function latinDigitsOnly(value: string): string {
  return value.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/\s+/g, '');
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const wholeOk = (v: string, min: number, max: number) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max;
/** A Hijri date as written on a deed or an ID: 13xx or 14xx, month 01–12, day 01–30. */
export const HIJRI_DATE = /^1[34]\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|30)$/;
export function isRealGregorian(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// ---------------------------------------------------------------- buildings

export const BUILDING_FIELDS = ['ejar_property_number', 'na_building_number', 'na_postal_code', 'na_additional_number', 'na_street',
  'ejar_region_id', 'ejar_city_id', 'ejar_district_id', 'ejar_property_type', 'ejar_property_usage',
  'deed_type', 'deed_number', 'deed_issue_date_hijri', 'deed_issue_place'] as const;
export type BuildingField = (typeof BUILDING_FIELDS)[number];
export type BuildingValues = Record<BuildingField, string>;
const DIGIT_FIELDS: BuildingField[] = ['ejar_property_number', 'na_building_number', 'na_postal_code', 'na_additional_number', 'ejar_region_id', 'ejar_city_id', 'ejar_district_id'];
const ID_FIELDS: BuildingField[] = ['ejar_region_id', 'ejar_city_id', 'ejar_district_id'];

export function buildingValues(read: EjarBuildingRead): BuildingValues {
  return Object.fromEntries(BUILDING_FIELDS.map((k) => [k, text(read[k])])) as BuildingValues;
}

export function buildingProblems(typed: BuildingValues, isAr: boolean): Problems {
  const v = { ...typed, ...Object.fromEntries(DIGIT_FIELDS.map((k) => [k, latinDigitsOnly(typed[k])])) } as BuildingValues;
  const out: Problems = {};
  const anyAddress = !!(v.na_building_number || v.na_postal_code || v.na_additional_number);
  if (anyAddress) {
    // UAT-27: the National Address goes to Ejar whole, so a part on its own is not enough.
    const field: Record<string, BuildingField> = { building_number: 'na_building_number', postal_code: 'na_postal_code', additional_number: 'na_additional_number', property_number: 'ejar_property_number' };
    for (const p of checkNationalAddress({ building_number: v.na_building_number, postal_code: v.na_postal_code, additional_number: v.na_additional_number,
      property_number: v.ejar_property_number || undefined })) out[field[p.field]!] = isAr ? p.ar : p.en;
  } else if (v.ejar_property_number && !isDigits(v.ejar_property_number, 4)) {
    out.ejar_property_number = say(isAr, 'رقم العقار يجب أن يكون 4 أرقام.', 'Property number must be exactly 4 digits.');
  }
  for (const k of ID_FIELDS) if (v[k] && !wholeOk(v[k], 1, 2147483647)) out[k] = say(isAr, 'اكتب رقم إيجار كما هو: أرقام فقط وأكبر من صفر.', 'Write Ejar\'s number as it is: digits only, above zero.');
  if (v.na_street.length > 160) out.na_street = say(isAr, 'اسم الشارع أطول من 160 حرفاً.', 'The street name is longer than 160 characters.');
  if (v.deed_number.length > 40) out.deed_number = say(isAr, 'رقم الصك أطول من 40 خانة.', 'The deed number is longer than 40 characters.');
  if (v.deed_issue_date_hijri && !HIJRI_DATE.test(v.deed_issue_date_hijri)) {
    out.deed_issue_date_hijri = say(isAr, 'اكتب التاريخ الهجري كما في الصك: السنة-الشهر-اليوم، مثل 1445-03-17.', 'Write the Hijri date as on the deed: year-month-day, like 1445-03-17.');
  }
  if (v.deed_issue_place.length > 120) out.deed_issue_place = say(isAr, 'جهة الإصدار أطول من 120 حرفاً.', 'The place of issue is longer than 120 characters.');
  return out;
}

export function buildingChanges(read: EjarBuildingRead, v: BuildingValues): EjarBuildingDetails {
  const out: Record<string, unknown> = {};
  for (const k of BUILDING_FIELDS) {
    const next = DIGIT_FIELDS.includes(k) ? latinDigitsOnly(v[k]) : v[k].trim();
    if (next === text(read[k]).trim()) continue;
    out[k] = next === '' ? null : ID_FIELDS.includes(k) ? Number(next) : next;
  }
  return out as EjarBuildingDetails;
}

// ---------------------------------------------------------------- units

export interface UnitValues { ejar_unit_type: string; ejar_unit_usage: string; rooms: string }

export function unitValues(read: EjarUnitRead): UnitValues {
  return { ejar_unit_type: text(read.ejar_unit_type), ejar_unit_usage: text(read.ejar_unit_usage), rooms: text(read.rooms) };
}

export function unitProblems(typed: UnitValues, isAr: boolean): Problems {
  const v = { ...typed, rooms: latinDigitsOnly(typed.rooms) };
  const out: Problems = {};
  if (v.rooms && !wholeOk(v.rooms, 0, 100)) out.rooms = say(isAr, 'عدد الغرف رقم صحيح من 0 إلى 100.', 'Rooms is a whole number from 0 to 100.');
  if (v.ejar_unit_type && !out.rooms) {
    // UAT-31: some unit types need their rooms counted.
    for (const p of checkUnit({ unit_type: v.ejar_unit_type, rooms: v.rooms ? Number(v.rooms) : null })) {
      out[p.field === 'unit_type' ? 'ejar_unit_type' : 'rooms'] = isAr ? p.ar : p.en;
    }
  }
  return out;
}

export function unitChanges(read: EjarUnitRead, v: UnitValues): EjarUnitDetails {
  const out: EjarUnitDetails = {};
  if (v.ejar_unit_type !== text(read.ejar_unit_type)) out.ejar_unit_type = v.ejar_unit_type || null;
  if (v.ejar_unit_usage !== text(read.ejar_unit_usage)) out.ejar_unit_usage = v.ejar_unit_usage || null;
  const rooms = latinDigitsOnly(v.rooms);
  if (rooms !== text(read.rooms)) out.rooms = rooms === '' ? null : Number(rooms);
  return out;
}

// ---------------------------------------------------------------- people

export interface PartyValues { birth_date: string; birth_date_type: 'hijri' | 'gregorian'; org_registration_date: string }

export function partyValues(read: EjarPartyRead): PartyValues {
  return { birth_date: text(read.birth_date), birth_date_type: read.birth_date_type ?? 'gregorian', org_registration_date: text(read.org_registration_date) };
}

export function partyProblems(typed: PartyValues, today: string, isAr: boolean): Problems {
  const v = { ...typed, birth_date: latinDigitsOnly(typed.birth_date), org_registration_date: latinDigitsOnly(typed.org_registration_date) };
  const out: Problems = {};
  if (v.birth_date) {
    if (v.birth_date_type === 'hijri' && !HIJRI_DATE.test(v.birth_date)) {
      out.birth_date = say(isAr, 'اكتب تاريخ الميلاد الهجري كما في الهوية: السنة-الشهر-اليوم، مثل 1410-05-12.', 'Write the Hijri date of birth as on the ID: year-month-day, like 1410-05-12.');
    } else if (v.birth_date_type === 'gregorian' && (!isRealGregorian(v.birth_date) || v.birth_date > today || v.birth_date < '1900-01-01')) {
      out.birth_date = say(isAr, 'اكتب تاريخ ميلاد صحيحاً بالميلادي: السنة-الشهر-اليوم، مثل 1990-08-25.', 'Write a real Gregorian date of birth: year-month-day, like 1990-08-25.');
    }
  }
  if (v.org_registration_date && (!isRealGregorian(v.org_registration_date) || v.org_registration_date > today)) {
    out.org_registration_date = say(isAr, 'اكتب تاريخ القيد كما في السجل التجاري: السنة-الشهر-اليوم، ولا يكون بعد اليوم.', 'Write the registration date as on the CR: year-month-day, not after today.');
  }
  return out;
}

/** Without the identity key, the date of birth is neither shown nor sent. */
export function partyChanges(read: EjarPartyRead, v: PartyValues): EjarPartyDetails {
  const out: EjarPartyDetails = {};
  if (read.can.identity && !read.verified_on_ejar) {
    const date = latinDigitsOnly(v.birth_date);
    const before = text(read.birth_date);
    if (date !== before || (date && v.birth_date_type !== (read.birth_date_type ?? 'gregorian'))) {
      // The database keeps the date and its calendar together: both or neither.
      out.birth_date = date || null;
      out.birth_date_type = date ? v.birth_date_type : null;
    }
  }
  const reg = latinDigitsOnly(v.org_registration_date);
  if (reg !== text(read.org_registration_date)) out.org_registration_date = reg || null;
  return out;
}

// ---------------------------------------------------------------- IBANs

export interface IbanValues { iban_number: string; alias_name: string; bank_name: string }

export function ibanNumber(value: string): string {
  return latinDigitsOnly(value).toUpperCase();
}

export function ibanProblems(v: IbanValues, isAr: boolean): Problems {
  const out: Problems = {};
  for (const p of checkIban({ iban_number: ibanNumber(v.iban_number), alias_name: v.alias_name })) out[p.field] = isAr ? p.ar : p.en;
  if (v.alias_name.trim().length > 160) out.alias_name = say(isAr, 'الاسم أطول من 160 حرفاً.', 'The name is longer than 160 characters.');
  if (v.bank_name.trim().length > 120) out.bank_name = say(isAr, 'اسم البنك أطول من 120 حرفاً.', 'The bank name is longer than 120 characters.');
  return out;
}

// ---------------------------------------------------------------- saving

export type SaveOutcome = { kind: 'refused'; problems: Problems } | { kind: 'unchanged' } | { kind: 'saved'; sent: Record<string, unknown> };

/**
 * Checks, then sends only what changed with the version read, so a change made by someone else in the meantime is
 * refused (stale_version) instead of overwritten. A refused check sends nothing.
 */
export async function saveEjarDetails(api: Pick<EjarApi, 'saveDetails'>, args:
  | { entity: 'building'; read: EjarBuildingRead; values: BuildingValues; isAr: boolean }
  | { entity: 'unit'; read: EjarUnitRead; values: UnitValues; isAr: boolean }
  | { entity: 'party'; read: EjarPartyRead; values: PartyValues; isAr: boolean; today: string }): Promise<SaveOutcome> {
  let problems: Problems;
  let changes: Record<string, unknown>;
  if (args.entity === 'building') {
    problems = buildingProblems(args.values, args.isAr);
    changes = buildingChanges(args.read, args.values) as Record<string, unknown>;
  } else if (args.entity === 'unit') {
    problems = unitProblems(args.values, args.isAr);
    changes = unitChanges(args.read, args.values) as Record<string, unknown>;
  } else {
    problems = partyProblems(args.values, args.today, args.isAr);
    if (!args.read.can.identity) delete problems.birth_date;
    changes = partyChanges(args.read, args.values) as Record<string, unknown>;
  }
  if (Object.keys(problems).length) return { kind: 'refused', problems };
  if (!Object.keys(changes).length) return { kind: 'unchanged' };
  await api.saveDetails(args.entity, args.read.id, { ...changes, expected_version: args.read.version });
  return { kind: 'saved', sent: changes };
}

/** Adds an IBAN after the same checks Ejar applies (UAT-24); a refused check sends nothing. */
export async function addIban(api: Pick<EjarApi, 'addIban'>, partyId: string, v: IbanValues, isAr: boolean): Promise<SaveOutcome> {
  const problems = ibanProblems(v, isAr);
  if (Object.keys(problems).length) return { kind: 'refused', problems };
  const sent = { iban_number: ibanNumber(v.iban_number), alias_name: v.alias_name.trim(), ...(v.bank_name.trim() ? { bank_name: v.bank_name.trim() } : {}) };
  await api.addIban(partyId, sent);
  return { kind: 'saved', sent };
}
