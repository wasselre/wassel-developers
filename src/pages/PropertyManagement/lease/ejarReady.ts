/**
 * «تجهيز العقد لإيجار» (Ejar-ready in one task, migration 20261216200000): which readiness items the task fills in, and
 * the one save's payload. Each part is checked here with the details forms' own rules before anything is sent; the
 * database checks again, takes each part through its own action and key, and keeps all or nothing.
 */
import type { EjarBuildingRead, EjarPartyRead, EjarReadyHolder, EjarReadyPayload, EjarReadyPerson, EjarReadyRead, EjarUnitRead, ReadinessItem } from '@/lib/propertyManagement/ejar';
import {
  buildingChanges, buildingProblems, ibanNumber, ibanProblems, latinDigitsOnly, partyChanges, partyProblems, unitChanges, unitProblems,
  type BuildingValues, type IbanValues, type PartyValues, type Problems, type UnitValues,
} from '../EjarDetailsLogic';

export const UNIT_CODES = ['unit_type_missing', 'rooms_missing', 'unit_usage_missing'];
export const ID_CODES = ['party_id_missing', 'party_id_type_unsupported'];
export const DATE_CODES = ['birth_date_missing', 'org_registration_date_missing'];

/** Identity types Ejar takes (pm_ejar_id_type); «other» is refused by Ejar. */
export const EJAR_ID_TYPES = ['national_id', 'iqama', 'passport', 'commercial_registration'] as const;
export const ID_TYPE_WORDS: Record<(typeof EJAR_ID_TYPES)[number], [string, string]> = {
  national_id: ['هوية وطنية', 'National ID'],
  iqama: ['إقامة', 'Iqama'],
  passport: ['جواز سفر', 'Passport'],
  commercial_registration: ['سجل تجاري', 'Commercial registration'],
};

export interface ReadyPersonGroup { person: EjarReadyPerson; id: boolean; dates: boolean; codes: string[] }

export interface ReadyGroups {
  /** The building to fill in, when any item names it. */
  building: string | null;
  /** The unit to fill in, when its type, use or rooms are missing. */
  unit: string | null;
  /** The owners one of whom needs an IBAN (empty when none is missing). */
  ibanOwners: EjarReadyPerson[];
  /** People missing their identity, date of birth or CR date. */
  people: ReadyPersonGroup[];
  /** What this task does not fill in, with where it is fixed. */
  elsewhere: ReadinessItem[];
}

export function readyGroups(read: EjarReadyRead): ReadyGroups {
  const items = read.readiness.items;
  const everyone = [...read.owners, ...read.tenants];
  const known = (id: string | null) => everyone.find((p) => p.id === id);
  const building = items.find((i) => i.entity === 'building' && i.entity_id)?.entity_id ?? null;
  const unit = items.some((i) => i.entity === 'unit' && UNIT_CODES.includes(i.code)) ? read.unit.id : null;
  const ibanOwners = items.some((i) => i.code === 'iban_missing') ? read.owners : [];
  const people: ReadyPersonGroup[] = [];
  const elsewhere: ReadinessItem[] = [];
  for (const i of items) {
    if (i.entity === 'building' && i.entity_id) continue;
    if (i.entity === 'unit' && UNIT_CODES.includes(i.code)) continue;
    if (i.code === 'iban_missing' && ibanOwners.length) continue;
    const person = i.entity === 'party' ? known(i.entity_id) : undefined;
    if (person && (ID_CODES.includes(i.code) || DATE_CODES.includes(i.code))) {
      let group = people.find((g) => g.person.id === person.id);
      if (!group) { group = { person, id: false, dates: false, codes: [] }; people.push(group); }
      group.codes.push(i.code);
      if (ID_CODES.includes(i.code)) group.id = true; else group.dates = true;
      continue;
    }
    elsewhere.push(i);
  }
  return { building, unit, ibanOwners, people, elsewhere };
}

/** Where an item this task does not fill in is fixed. */
export function elsewhereWords(item: ReadinessItem): [string, string] {
  if (item.area === 'office') return ['يُستكمل من إعدادات إيجار في الإعدادات.', 'Completed from Ejar settings in Settings.'];
  if (item.code === 'brokerage_agreement_missing') return ['تُنشأ في موقع إيجار، ثم يُرسل العقد مرة أخرى.', 'Made on Ejar\'s website; then send the lease again.'];
  switch (item.code) {
    case 'version_missing': case 'version_not_approved': case 'start_not_future': case 'lease_closed':
      return ['يُستكمل من مراحل العقد في صفحة العقد.', 'Completed from the lease\'s stages on the lease page.'];
    case 'owner_missing': case 'unit_without_building':
      return ['يُستكمل من صفحة الوحدة.', 'Completed from the unit\'s page.'];
    case 'tenant_missing':
      return ['أضف المستأجر في نسخة العقد.', 'Add the tenant in the lease version.'];
    case 'party_archived':
      return ['أعده من صفحة الشخص في الأشخاص.', 'Restore them from their page in People.'];
    case 'iban_missing':
      return ['سجّل مالك الوحدة أولاً من صفحة الوحدة.', 'Record the unit\'s owner first, from the unit\'s page.'];
    default:
      return ['للعلم فقط؛ لا يمنع الإرسال.', 'For information only; it does not stop sending.'];
  }
}

export interface IdValues { id_type: string; id_number: string }

export function idProblems(v: IdValues, isAr: boolean): Problems {
  const out: Problems = {};
  const n = latinDigitsOnly(v.id_number);
  if (!EJAR_ID_TYPES.includes(v.id_type as (typeof EJAR_ID_TYPES)[number])) {
    out.id_type = isAr ? 'اختر نوع هوية يقبله إيجار.' : 'Choose an identity type Ejar accepts.';
  }
  if (n.length < 4 || n.length > 40) out.id_number = isAr ? 'اكتب رقم الهوية كما هو.' : 'Write the identity number as it is.';
  else if ((v.id_type === 'national_id' && !/^1\d{9}$/.test(n)) || (v.id_type === 'iqama' && !/^2\d{9}$/.test(n))
    || (v.id_type === 'commercial_registration' && !/^\d{10}$/.test(n))) {
    out.id_number = isAr ? 'الهوية الوطنية تبدأ بـ1 والإقامة بـ2، والسجل التجاري 10 أرقام.' : 'A national ID starts with 1 and an iqama with 2; a CR is 10 digits.';
  }
  return out;
}

export interface ReadyDraft {
  building?: { read: EjarBuildingRead; values: BuildingValues };
  unit?: { read: EjarUnitRead; values: UnitValues };
  people: Array<{ read: EjarPartyRead; values: PartyValues; id?: IdValues }>;
  iban?: { partyId: string; values: IbanValues };
}

export type ReadyOutcome = { kind: 'refused'; problems: Problems } | { kind: 'unchanged' } | { kind: 'ready'; payload: EjarReadyPayload };

/** Checks every part with its form's rules and builds the one save; only what changed is sent, with each record's version. */
export function readyPayload(leaseId: string, requestKey: string, d: ReadyDraft, isAr: boolean, today: string): ReadyOutcome {
  const problems: Problems = {};
  const add = (prefix: string, p: Problems) => { for (const [k, v] of Object.entries(p)) problems[`${prefix}.${k}`] = v; };
  const payload: EjarReadyPayload = { lease_id: leaseId, request_key: requestKey };
  if (d.building) {
    add('building', buildingProblems(d.building.values, isAr));
    const changes = buildingChanges(d.building.read, d.building.values);
    if (Object.keys(changes).length) payload.building = { id: d.building.read.id, expected_version: d.building.read.version, ...changes };
  }
  if (d.unit) {
    add('unit', unitProblems(d.unit.values, isAr));
    const changes = unitChanges(d.unit.read, d.unit.values);
    if (Object.keys(changes).length) payload.unit = { id: d.unit.read.id, expected_version: d.unit.read.version, ...changes };
  }
  const parties: NonNullable<EjarReadyPayload['parties']> = [];
  for (const p of d.people) {
    const dates = partyProblems(p.values, today, isAr);
    if (!p.read.can.identity) delete dates.birth_date;
    add(`party.${p.read.id}`, dates);
    const changes: Record<string, unknown> = { ...partyChanges(p.read, p.values) };
    // A date of birth is identity: never sent without the identity key (the database refuses it too).
    if (!p.read.can.identity) { delete changes.birth_date; delete changes.birth_date_type; }
    if (p.id && (p.id.id_type || p.id.id_number.trim())) {
      add(`party.${p.read.id}`, idProblems(p.id, isAr));
      changes.id_type = p.id.id_type;
      changes.id_number = latinDigitsOnly(p.id.id_number);
    }
    if (Object.keys(changes).length) parties.push({ id: p.read.id, expected_version: p.read.version, ...changes });
  }
  if (parties.length) payload.parties = parties;
  if (d.iban && (d.iban.values.iban_number.trim() || d.iban.values.alias_name.trim())) {
    add('iban', ibanProblems(d.iban.values, isAr));
    payload.ibans = [{ party_id: d.iban.partyId, iban_number: ibanNumber(d.iban.values.iban_number), alias_name: d.iban.values.alias_name.trim(),
      ...(d.iban.values.bank_name.trim() ? { bank_name: d.iban.values.bank_name.trim() } : {}) }];
  }
  if (Object.keys(problems).length) return { kind: 'refused', problems };
  if (!payload.building && !payload.unit && !payload.parties && !payload.ibans) return { kind: 'unchanged' };
  return { kind: 'ready', payload };
}

/** A person's name, or their role when the caller may not see them. */
export function personName(p: EjarReadyPerson, isAr: boolean): string {
  if (p.name) return p.name;
  if (p.role === 'tenant') return isAr ? 'المستأجر' : 'The tenant';
  if (p.role) return isAr ? 'طرف في العقد' : 'A party to the lease';
  return isAr ? 'المالك' : 'The owner';
}

/** Who can complete a part this person cannot: the staff holding its key, by name (BW-1 (B)). */
/** Whether the task can fill in anything for this person: the save is hidden when nothing on the page is editable. A date of
 * birth needs the identity key; a missing identity or a CR date needs only pm.parties.manage; an identity Ejar refuses
 * changes only with the identity key (as on the page). */
export function personEditable(g: ReadyPersonGroup, may: { parties: boolean; identity: boolean; readable: boolean }): boolean {
  if (!may.parties || !may.readable) return false;
  return g.codes.some((c) => c === 'org_registration_date_missing' || c === 'party_id_missing'
    || ((c === 'birth_date_missing' || c === 'party_id_type_unsupported') && may.identity));
}

/** The task's title with the lease number isolated (U+2068…U+2069, a string's <bdi>), so RTL never splits or reorders it. */
export function readyTitle(base: string, number: string | undefined): string {
  return number ? `${base} · \u2068${number}\u2069` : base;
}

/** RV-1: who to name on a person's card the viewer cannot fill in. A date of birth, or an identity Ejar refuses, needs the
 * identity key as well (holders.identity); a missing identity or a CR date needs only pm.parties.manage (holders.parties). */
export function personHolders(g: ReadyPersonGroup, holders: EjarReadyRead['holders'] | undefined): EjarReadyHolder[] | undefined {
  const identity = g.codes.includes('birth_date_missing') || g.codes.includes('party_id_type_unsupported');
  return identity ? holders?.identity : holders?.parties;
}

export function whoCanWords(holders: EjarReadyHolder[] | undefined, isAr: boolean): string {
  const names = (holders ?? []).map((h) => (isAr ? h.name : h.name_en || h.name));
  if (!names.length) return isAr ? 'لا أحد في مساحة العمل يستطيع إكماله بعد؛ يمنح مدير المساحة صلاحيته من الأدوار.'
    : 'No one in the workspace can complete it yet; the workspace manager grants it in Roles.';
  return isAr ? `يكمله: ${names.join('، ')}.` : `Who can complete it: ${names.join(', ')}.`;
}

/** Each refusal with the person it is about, so two people's «identity number» read apart. */
export function problemLines(problems: Problems, people: EjarReadyPerson[], isAr: boolean): string[] {
  return Object.entries(problems).map(([k, v]) => {
    const m = /^party\.([^.]+)\./.exec(k);
    const person = m ? people.find((p) => p.id === m[1]) : undefined;
    return person ? `${personName(person, isAr)}: ${v}` : v;
  });
}
