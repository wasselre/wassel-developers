/**
 * The Ejar details of a building, a unit or a person, as one task page (P3.7: more than six boxes), opened from the
 * building line in Properties, the unit record and the person record (docs/ejar-details-forms.md). It reads and saves
 * through app_pm_ejar_details / app_pm_ejar_details_save / app_pm_ejar_iban_action (src/lib/propertyManagement/ejar.ts),
 * which decide who may see and change each detail:
 *
 * - buildings and units: pm.properties.manage edits; anyone who sees the row reads;
 * - people: pm.parties.manage edits; the date of birth and full IBANs only with pm.parties.identity (hidden and
 *   masked otherwise, and never sent from here without it).
 *
 * Formats are checked before saving with the connector's validators; a save sends only what changed, with the
 * version read, so someone else's change is never overwritten. `EjarDetailsTask` takes only the record kind and id,
 * so Ejar's readiness list can open it for the item it names.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { formatDate, hijriLine } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import {
  EjarApiContext, type EjarBuildingRead, type EjarDetailsRead, type EjarEntity, type EjarIban, type EjarPartyRead, type EjarUnitRead,
} from '@/lib/propertyManagement/ejar';
import { riyadhToday, useIsAr, useT } from './parts';
import { PmCard, usePmText } from './standardPm';
import { EjarNationalAddressCheck } from './EjarNationalAddressCheck';
import {
  addIban, buildingProblems, buildingValues, isRealGregorian, latinDigitsOnly, partyProblems, partyValues, saveEjarDetails, unitProblems, unitValues,
  ibanProblems, type BuildingField, type BuildingValues, type IbanValues, type PartyValues, type Problems, type UnitValues,
} from './EjarDetailsLogic';
import { DEED_TYPES, PROPERTY_TYPES, PROPERTY_USAGES, UNIT_TYPE_WORDS, UNIT_USAGES, formsError, options } from './EjarDetailsWords';

export interface EjarDetailsTaskProps {
  entity: EjarEntity;
  id: string;
  onClose: () => void;
  /** Called after a save or an IBAN change was acknowledged, so the opener can read its record again. */
  onSaved?: () => void;
  /** A person: true shows only the CR registration date, false only the date of birth; unset shows both. */
  organisation?: boolean;
  /** The record's name, shown under the title. */
  name?: string;
}

const TITLES: Record<EjarEntity, [string, string]> = {
  building: ['بيانات إيجار للمبنى', 'Ejar details: building'],
  unit: ['بيانات إيجار للوحدة', 'Ejar details: unit'],
  party: ['بيانات إيجار للشخص', 'Ejar details: person'],
};

/** What Ejar needs about each kind of record, in one line for the cards that open this page. */
export const EJAR_DETAILS_INTRO: Record<EjarEntity, [string, string]> = {
  building: ['العنوان الوطني ورقم العقار، ومنطقة إيجار ومدينته وحيّه، ونوع العقار واستخدامه، والصك.', 'The National Address and property number, Ejar\'s region, city and district, the property type and use, and the title deed.'],
  unit: ['نوع الوحدة في إيجار واستخدامها وعدد غرفها.', 'The unit\'s Ejar type, its use and its number of rooms.'],
  party: ['تاريخ الميلاد أو تاريخ قيد السجل التجاري، والآيبان مع اسم صاحب الحساب.', 'The date of birth or the CR registration date, and the IBAN with the account holder\'s name.'],
};

export function EjarDetailsTask({ entity, id, onClose, onSaved, organisation, name }: EjarDetailsTaskProps) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(EjarApiContext);
  const [read, setRead] = useState<EjarDetailsRead | null>(null);
  // The refusal is kept as it came and put in words at each render, so a language switch keeps what was typed.
  const [error, setError] = useState<{ reason: unknown; attempt: number } | null>(null);
  const load = useCallback(async () => {
    try {
      const value = await api.details(entity, id);
      setRead(value);
      setError(null);
      return value;
    } catch (e) {
      setError((old) => ({ reason: e, attempt: (old?.attempt ?? 0) + 1 }));
      throw e;
    }
  }, [api, entity, id]);
  useEffect(() => { setRead(null); void load().catch(() => undefined); }, [load]);
  const title = t(...TITLES[entity]) + (name ? ` · ${name}` : '');
  if (!read) {
    const code = error ? String(error.reason instanceof Error ? error.reason.message : error.reason).split(':')[0]?.trim() : '';
    const status: ScreenStatus = !error ? 'loading' : code === 'permission_required' ? 'no-access' : 'failed';
    return <TaskPage title={title} onClose={onClose}>
      <ScreenState status={status} loading={{ variant: 'form', label: t('جارٍ تحميل بيانات إيجار', 'Loading the Ejar details') }}
        failed={{ message: error ? formsError(error.reason, isAr) : '', attempt: error?.attempt, onRetry: async () => { await load(); } }}
        noAccess={{ message: t('لا تملك صلاحية عرض هذا السجل.', 'You do not have access to this record.') }}>{null}</ScreenState>
    </TaskPage>;
  }
  return <EjarDetailsForm entity={entity} read={read} title={title} onClose={onClose} reread={load}
    onSaved={() => onSaved?.()} organisation={organisation} />;
}

/** The form for a record already read. Exported for render tests. */
export function EjarDetailsForm({ entity, read, title, onClose, reread, onSaved, organisation, today = riyadhToday() }: {
  entity: EjarEntity; read: EjarDetailsRead; title: string; onClose: () => void; reread: () => Promise<EjarDetailsRead>; onSaved: () => void;
  organisation?: boolean; today?: string;
}) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(EjarApiContext);
  const form = useStandardForm();
  const [building, setBuilding] = useState<BuildingValues | null>(() => (entity === 'building' ? buildingValues(read as EjarBuildingRead) : null));
  const [unit, setUnit] = useState<UnitValues | null>(() => (entity === 'unit' ? unitValues(read as EjarUnitRead) : null));
  const [party, setParty] = useState<PartyValues | null>(() => (entity === 'party' ? partyValues(read as EjarPartyRead) : null));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [unchanged, setUnchanged] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const canManage = read.can.manage;

  const save = async () => {
    if (busy || !form.check()) return;
    setBusy(true); setUnchanged(false);
    try {
      const outcome = entity === 'building' ? await saveEjarDetails(api, { entity, read: read as EjarBuildingRead, values: building!, isAr })
        : entity === 'unit' ? await saveEjarDetails(api, { entity, read: read as EjarUnitRead, values: unit!, isAr })
          : await saveEjarDetails(api, { entity, read: read as EjarPartyRead, values: party!, isAr, today });
      if (outcome.kind === 'unchanged') { setUnchanged(true); return; }
      if (outcome.kind === 'refused') return;
      setFailure(null);
      setSaved(true);
      onSaved();
      // The new version comes from the database; a failed read says so and keeps the saved values on screen.
      try { await reread(); } catch (e) { setFailure({ message: `${t('حُفظت البيانات، لكن تعذّرت قراءتها من جديد.', 'The details were saved, but could not be read again.')} ${formsError(e, isAr)}`, attempt: 1 }); }
    } catch (e) {
      setFailure((old) => ({ message: formsError(e, isAr), attempt: (old?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(false);
    }
  };

  // A person's page may hold nothing this reader can change (no identity key and no CR date shown): no save then.
  const person = entity === 'party' ? read as EjarPartyRead : null;
  const editable = canManage && (!person || organisation !== false || (person.can.identity && !person.verified_on_ejar));
  const primary = editable ? {
    label: t('حفظ بيانات إيجار', 'Save the Ejar details'), onClick: save, busy, result: saved ? 'saved' as const : undefined, onResultEnd: () => setSaved(false),
  } : undefined;

  return <TaskPage title={title} onClose={onClose} primary={primary} closeBlocked={busy}>
    <div className="pm-standard">
      <p className="pm-standard__note">{t(...EJAR_DETAILS_INTRO[entity])} {t('تُحفظ هنا ولا تُرسل إلى إيجار بعد.', 'They are kept here and not sent to Ejar yet.')}</p>
      {!canManage && <p className="pm-standard__note">{entity === 'party'
        ? t('هذه البيانات للقراءة فقط؛ يعدّلها من يملك صلاحية تعديل الأشخاص.', 'These details are read only; someone who can edit people changes them.')
        : t('هذه البيانات للقراءة فقط؛ يعدّلها من يملك صلاحية تعديل الأملاك.', 'These details are read only; someone who can edit properties changes them.')}</p>}
      {'on_ejar' in read && read.on_ejar && <p className="pm-standard__note">{t('هذا السجل مسجّل في إيجار؛ تغييره هنا لا يغيّره في إيجار.', 'This record is on Ejar; changing it here does not change it on Ejar.')}</p>}
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)}
        onRetry={async () => { if (saved) { await reread(); setFailure(null); } else { await save(); } }} />}
      {unchanged && <p className="pm-standard__note" role="status">{t('لم يتغير شيء لحفظه.', 'Nothing changed to save.')}</p>}
      <StandardForm form={form} onSubmit={() => void save()}>
        <div className="pm-standard">
          {building && <BuildingFields values={building} onChange={(v) => { setBuilding(v); setUnchanged(false); }} disabled={!canManage} read={read as EjarBuildingRead} />}
          {unit && <UnitFields values={unit} onChange={(v) => { setUnit(v); setUnchanged(false); }} disabled={!canManage} read={read as EjarUnitRead} />}
          {party && <PartyFields values={party} onChange={(v) => { setParty(v); setUnchanged(false); }} read={read as EjarPartyRead} organisation={organisation} today={today} />}
        </div>
      </StandardForm>
      {entity === 'party' && <IbanSection read={read as EjarPartyRead} reread={reread} onChanged={onSaved} />}
    </div>
  </TaskPage>;
}

/** A box whose blur check is the form's own rule for that field (P7.4). */
function Box({ field, label, values, problems, onChange, disabled, hint, digits, maxLength, required, inputRef }: {
  field: string; label: string; values: Record<string, string>; problems: (v: Record<string, string>) => Problems;
  onChange: (value: string) => void; disabled: boolean; hint?: ReactNode; digits?: boolean; maxLength?: number; required?: boolean;
  inputRef?: Ref<HTMLInputElement | HTMLTextAreaElement>;
}) {
  // Number boxes take Arabic-Indic digits as typed and show them as Latin digits at once (B6.1), as the deal's do.
  const change = digits ? (v: string) => onChange(v.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))) : onChange;
  return <TextField label={label} value={values[field] ?? ''} onChange={change} disabled={disabled} hint={hint} maxLength={maxLength} required={required}
    dir={digits ? 'ltr' : undefined} inputMode={digits ? 'numeric' : undefined} validate={(v) => problems({ ...values, [field]: v })[field]} inputRef={inputRef} />;
}

export function BuildingFields({ values, onChange, disabled, read }: { values: BuildingValues; onChange: (v: BuildingValues) => void; disabled: boolean; read: EjarBuildingRead }) {
  const t = useT();
  const isAr = useIsAr();
  const set = (k: BuildingField) => (v: string) => onChange({ ...values, [k]: v });
  const problems = (v: Record<string, string>) => buildingProblems(v as BuildingValues, isAr);
  const box = (k: BuildingField, label: string, extra: Partial<Parameters<typeof Box>[0]> = {}) =>
    <Box field={k} label={label} values={values} problems={problems} onChange={set(k)} disabled={disabled} {...extra} />;
  const facilities = Object.keys(read.ejar_facilities ?? {}).length;
  const streetBox = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const naUnsaved = (['na_building_number', 'na_postal_code', 'na_additional_number', 'na_street'] as const)
    .some((k) => (values[k] ?? '').trim() !== (read[k] ?? '').trim());
  return <>
    <PmCard title={t('العنوان الوطني', 'National Address')}>
      <p className="pm-standard__note">{t('كما في شهادة العنوان الوطني من سبل. يُرسل كاملاً أو لا يُرسل.', 'As on the National Address certificate from Saudi Post (SPL). It is sent whole or not at all.')}</p>
      <FormRow>
        {box('na_building_number', t('رقم المبنى (4 أرقام)', 'Building number (4 digits)'), { digits: true, maxLength: 4 })}
        {box('na_postal_code', t('الرمز البريدي (5 أرقام)', 'Postal code (5 digits)'), { digits: true, maxLength: 5 })}
      </FormRow>
      <FormRow>
        {box('na_additional_number', t('الرقم الإضافي (4 أرقام)', 'Additional number (4 digits)'), { digits: true, maxLength: 4 })}
        {box('ejar_property_number', t('رقم العقار (4 أرقام)', 'Property number (4 digits)'), { digits: true, maxLength: 4 })}
      </FormRow>
      {box('na_street', t('الشارع', 'Street'), { maxLength: 160, inputRef: streetBox })}
      <EjarNationalAddressCheck buildingId={read.id} street={values.na_street ?? ''} canFill={!disabled} unsaved={naUnsaved}
        numbers={{ building_number: values.na_building_number ?? '', postal_code: values.na_postal_code ?? '', additional_number: values.na_additional_number ?? '' }}
        onUseStreet={(street) => { onChange({ ...values, na_street: street }); streetBox.current?.focus(); }} />
    </PmCard>
    <PmCard title={t('الموقع في إيجار', 'Location on Ejar')}>
      <p className="pm-standard__note">{t('أرقام المنطقة والمدينة والحي كما يعرضها إيجار. لم ينشر إيجار قائمتها بعد، فتُكتب يدوياً.', 'Ejar\'s numbers for the region, city and district. Ejar has not published their list yet, so they are typed.')}</p>
      <FormRow>
        {box('ejar_region_id', t('رقم المنطقة في إيجار', 'Ejar region number'), { digits: true, maxLength: 10 })}
        {box('ejar_city_id', t('رقم المدينة في إيجار', 'Ejar city number'), { digits: true, maxLength: 10 })}
      </FormRow>
      {box('ejar_district_id', t('رقم الحي في إيجار', 'Ejar district number'), { digits: true, maxLength: 10 })}
    </PmCard>
    <PmCard title={t('نوع العقار واستخدامه', 'Property type and use')}>
      <SelectField label={t('نوع العقار', 'Property type')} value={values.ejar_property_type} options={options(PROPERTY_TYPES, isAr)} onChange={set('ejar_property_type')} disabled={disabled} />
      <SelectField label={t('استخدام العقار', 'Property use')} value={values.ejar_property_usage} options={options(PROPERTY_USAGES, isAr)} onChange={set('ejar_property_usage')} disabled={disabled} />
      <p className="pm-standard__note">{facilities
        ? t(`مرافق العقار المسجلة: ${facilities}. تُعدّل حين ينشر إيجار قائمة المرافق.`, `Facilities on record: ${facilities}. They can be changed once Ejar publishes its list of facilities.`)
        : t('المرافق تُضاف حين ينشر إيجار قائمتها.', 'Facilities will be added once Ejar publishes its list.')}</p>
    </PmCard>
    <PmCard title={t('صك الملكية', 'Title deed')}>
      <SelectField label={t('نوع الصك', 'Deed type')} value={values.deed_type} options={options(DEED_TYPES, isAr)} onChange={set('deed_type')} disabled={disabled} />
      {values.deed_type === 'paper_title_deed' && <p className="pm-standard__note">{t('الصكوك الورقية لا يتحقق منها إيجار آلياً؛ أرفق صورة الصك في الوحدة.', 'Ejar does not check paper deeds automatically; attach the deed scan to the unit.')}</p>}
      <FormRow>
        {box('deed_number', t('رقم الصك', 'Deed number'), { digits: true, maxLength: 40 })}
        {box('deed_issue_date_hijri', t('تاريخ إصدار الصك (هجري)', 'Deed issue date (Hijri)'), { digits: true, maxLength: 10,
          hint: t('كما في الصك: السنة-الشهر-اليوم، مثل 1445-03-17.', 'As on the deed: year-month-day, like 1445-03-17.') })}
      </FormRow>
      {box('deed_issue_place', t('جهة إصدار الصك', 'Where the deed was issued'), { maxLength: 120 })}
    </PmCard>
  </>;
}

export function UnitFields({ values, onChange, disabled, read }: { values: UnitValues; onChange: (v: UnitValues) => void; disabled: boolean; read: EjarUnitRead }) {
  const t = useT();
  const isAr = useIsAr();
  const problems = (v: Record<string, string>) => unitProblems(v as unknown as UnitValues, isAr);
  const amenities = Object.keys(read.ejar_amenities ?? {}).length;
  return <PmCard title={t('الوحدة في إيجار', 'The unit on Ejar')}>
    <SelectField label={t('نوع الوحدة في إيجار', 'Ejar unit type')} value={values.ejar_unit_type} options={options(UNIT_TYPE_WORDS, isAr)}
      onChange={(v) => onChange({ ...values, ejar_unit_type: v })} disabled={disabled} />
    <SelectField label={t('استخدام الوحدة', 'Unit use')} value={values.ejar_unit_usage} options={options(UNIT_USAGES, isAr)}
      onChange={(v) => onChange({ ...values, ejar_unit_usage: v })} disabled={disabled} />
    <Box field="rooms" label={t('عدد الغرف', 'Rooms')} values={values as unknown as Record<string, string>} problems={problems}
      onChange={(v) => onChange({ ...values, rooms: v })} disabled={disabled} digits maxLength={3}
      hint={t('يطلبه إيجار لبعض الأنواع، مثل الاستوديو والدوبلكس.', 'Ejar needs it for some types, such as studios and duplexes.')} />
    <p className="pm-standard__note">{amenities
      ? t(`مزايا الوحدة المسجلة: ${amenities}. تُعدّل حين ينشر إيجار قائمة المزايا.`, `Amenities on record: ${amenities}. They can be changed once Ejar publishes its list of amenities.`)
      : t('مزايا الوحدة تُضاف حين ينشر إيجار قائمتها.', 'Amenities will be added once Ejar publishes its list.')}</p>
  </PmCard>;
}

/** A Gregorian date written in full under its box, with the Hijri date under it (P2.4). */
function fullDate(value: string, language: 'ar' | 'en'): string | undefined {
  const v = latinDigitsOnly(value);
  if (!isRealGregorian(v)) return undefined;
  try { return `${formatDate(v, new Date(), language)} · ${hijriLine(v, language)}`; } catch { return undefined; }
}

/** whoCan: the Ejar-ready task's words naming who can add a missing date of birth (BW-1 (B)), in place of the general line. */
export function PartyFields({ values, onChange, read, organisation, today, whoCan }: { values: PartyValues; onChange: (v: PartyValues) => void; read: EjarPartyRead; organisation?: boolean; today: string; whoCan?: string }) {
  const { t, isAr, language } = usePmText();
  const problems = (v: Record<string, string>) => partyProblems(v as unknown as PartyValues, today, isAr);
  const asRecord = values as unknown as Record<string, string>;
  const canDates = read.can.manage;
  const showBirth = organisation !== true;
  const showReg = organisation !== false;
  return <>
    {showBirth && <PmCard title={t('تاريخ الميلاد', 'Date of birth')}>
      {!read.can.identity
        ? <p>{read.has_birth_date
          ? t('تاريخ الميلاد مسجّل. لا يظهر إلا لمن يملك صلاحية بيانات الهوية.', 'A date of birth is recorded. Only people with the identity permission see it.')
          : whoCan ?? t('لا يوجد تاريخ ميلاد مسجّل. يضيفه من يملك صلاحية بيانات الهوية.', 'No date of birth is recorded. Someone with the identity permission adds it.')}</p>
        : <>
          {read.verified_on_ejar && <p className="pm-standard__note">{t('تحقق إيجار من هوية هذا الشخص، فلا يتغير تاريخ ميلاده هنا.', 'Ejar has verified this person, so their date of birth cannot change here.')}</p>}
          <div className="pm-standard__form">
            <span className="pm-standard__note">{t('التقويم', 'Calendar')}</span>
            <ChoiceButtons label={t('تقويم تاريخ الميلاد', 'Calendar of the date of birth')} value={values.birth_date_type}
              options={[{ value: 'hijri', label: t('هجري', 'Hijri'), disabled: !canDates || read.verified_on_ejar }, { value: 'gregorian', label: t('ميلادي', 'Gregorian'), disabled: !canDates || read.verified_on_ejar }]}
              onChange={(v) => onChange({ ...values, birth_date_type: v as PartyValues['birth_date_type'] })} />
          </div>
          <Box field="birth_date" label={values.birth_date_type === 'hijri' ? t('تاريخ الميلاد (هجري)', 'Date of birth (Hijri)') : t('تاريخ الميلاد (ميلادي)', 'Date of birth (Gregorian)')}
            values={asRecord} problems={problems} onChange={(v) => onChange({ ...values, birth_date: v })} disabled={!canDates || read.verified_on_ejar} digits maxLength={10}
            hint={(values.birth_date_type === 'gregorian' && fullDate(values.birth_date, language))
              || t('كما في الهوية: السنة-الشهر-اليوم.', 'As on the ID: year-month-day.')} />
        </>}
    </PmCard>}
    {showReg && <PmCard title={t('تاريخ قيد السجل التجاري', 'CR registration date')}>
      <p className="pm-standard__note">{t('للمنشآت فقط: يبحث إيجار عن المنشأة برقم سجلها وتاريخ قيده.', 'For organisations only: Ejar finds an organisation by its CR number and registration date.')}</p>
      <Box field="org_registration_date" label={t('تاريخ القيد (ميلادي)', 'Registration date (Gregorian)')} values={asRecord} problems={problems}
        onChange={(v) => onChange({ ...values, org_registration_date: v })} disabled={!canDates} digits maxLength={10}
        hint={fullDate(values.org_registration_date, language) || t('كما في السجل التجاري: السنة-الشهر-اليوم.', 'As on the CR: year-month-day.')} />
    </PmCard>}
  </>;
}

const EMPTY_IBAN: IbanValues = { iban_number: '', alias_name: '', bank_name: '' };

/** The person's IBANs: masked without the identity key; adding one needs it, as the database does. */
export function IbanSection({ read, reread, onChanged }: { read: EjarPartyRead; reread: () => Promise<unknown>; onChanged: () => void }) {
  const { t, isAr } = usePmText();
  const api = useContext(EjarApiContext);
  const form = useStandardForm();
  const [values, setValues] = useState<IbanValues>(EMPTY_IBAN);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [archiving, setArchiving] = useState<EjarIban | null>(null);
  const canAdd = read.can.manage && read.can.identity;
  const problems = (v: Record<string, string>) => ibanProblems(v as unknown as IbanValues, isAr);
  const add = async () => {
    if (busy || !form.check()) return;
    setBusy(true);
    try {
      const outcome = await addIban(api, read.id, values, isAr);
      if (outcome.kind !== 'saved') return;
      setValues(EMPTY_IBAN); setSaved(true); setFailure(null); onChanged();
      await reread().catch(() => undefined);
    } catch (e) {
      setFailure((old) => ({ message: formsError(e, isAr), attempt: (old?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  };
  const reason = !read.can.manage ? t('يضيفه من يملك صلاحية تعديل الأشخاص.', 'Someone who can edit people adds it.')
    : t('إضافة آيبان تحتاج صلاحية بيانات الهوية، لأنه يظهر كاملاً لمن يضيفه.', 'Adding an IBAN needs the identity permission, because whoever adds it sees it in full.');
  return <PmCard title={t('الآيبان', 'IBAN')}>
    <p className="pm-standard__note">{t('حساب المالك الذي يستلم الإيجار في إيجار، مع اسم صاحب الحساب كما في البنك.', 'The owner\'s account that receives the rent on Ejar, with the account holder\'s name as the bank has it.')}</p>
    {read.ibans.length === 0
      ? <p>{t('لا يوجد آيبان مسجّل.', 'No IBAN is recorded.')}</p>
      : <ul className="pm-standard__form">{read.ibans.map((i) => <li key={i.id} className="pm-standard__actions">
        <span><bdi dir="ltr">{i.iban_number}</bdi> · {i.alias_name}{i.bank_name ? ` · ${i.bank_name}` : ''}</span>
        {i.on_ejar && <StatusChip tone="success">{t('في إيجار', 'On Ejar')}</StatusChip>}
        {read.can.manage && <Button tone="quiet" onClick={() => setArchiving(i)}>{t('إيقاف الآيبان', 'Stop using this IBAN')}</Button>}
      </li>)}</ul>}
    {!read.can.identity && read.ibans.length > 0 && <p className="pm-standard__note">{t('تظهر آخر 4 أرقام فقط؛ يراه كاملاً من يملك صلاحية بيانات الهوية.', 'Only the last 4 digits show; people with the identity permission see it in full.')}</p>}
    {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={add} />}
    {canAdd ? <StandardForm form={form} onSubmit={() => void add()}>
      <div className="pm-standard__form">
        <FormRow>
          <Box field="iban_number" label={t('رقم الآيبان', 'IBAN')} values={values as unknown as Record<string, string>} problems={problems} digits maxLength={34}
            onChange={(v) => setValues({ ...values, iban_number: v })} disabled={busy} required hint={t('يبدأ بـ SA ويتبعه 22 رقماً.', 'SA followed by 22 digits.')} />
          <Box field="alias_name" label={t('اسم صاحب الحساب', 'Account holder\'s name')} values={values as unknown as Record<string, string>} problems={problems} maxLength={160}
            onChange={(v) => setValues({ ...values, alias_name: v })} disabled={busy} required />
        </FormRow>
        <Box field="bank_name" label={t('البنك (اختياري)', 'Bank (optional)')} values={values as unknown as Record<string, string>} problems={problems} maxLength={120}
          onChange={(v) => setValues({ ...values, bank_name: v })} disabled={busy} />
        <div><Button tone="secondary" type="submit" busy={busy} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}>{t('إضافة الآيبان', 'Add the IBAN')}</Button></div>
      </div>
    </StandardForm> : <div><Button tone="secondary" disabledReason={reason}>{t('إضافة الآيبان', 'Add the IBAN')}</Button></div>}
    {archiving && <ConfirmAction open onClose={() => setArchiving(null)} title={t('إيقاف هذا الآيبان', 'Stop using this IBAN')}
      consequence={t(`لن يُعرض الآيبان المنتهي بـ ${archiving.iban_number.slice(-4)} لاستلام الإيجار. لإعادته يجب إدخاله من جديد.`, `The IBAN ending ${archiving.iban_number.slice(-4)} will no longer be offered to receive rent. To use it again it must be entered again.`)}
      actionLabel={t('إيقاف الآيبان', 'Stop using the IBAN')}
      onConfirm={async () => {
        try { await api.archiveIban(archiving.id); } catch (e) { throw new UserFacingError(formsError(e, isAr)); }
        setArchiving(null); onChanged(); await reread().catch(() => undefined);
      }} />}
  </PmCard>;
}
