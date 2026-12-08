/**
 * «مبنى جديد» as one task screen (fragmented-operations study, PM job 2; owner rule 13: sections on one screen, not one
 * question per step). The owner (on file, or new with an ID and an IBAN), the building, a grid of its units with the
 * owner's share (100% unless changed) and an optional yearly asking rent (owner decision #3), and the management
 * agreement's terms are saved together by app_pm_building_setup. An approver may approve and activate the agreement in
 * the same save. Every part keeps the permission it has on its own; a part whose key the person lacks is not offered,
 * and the database refuses it anyway. A likely duplicate building asks for the reason, units with nobody in charge
 * are saved once the person has seen who will see them, and the whole save answers once per request key, so a repeat
 * after a dropped connection adds nothing twice. Typing is kept as a draft (L4.4).
 */
import { useContext, useId, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useDraft } from '@/components/ui/standard/useDraft';
import { PmApiContext, requestKey, type PropertyMatch, type Row, type UnitViewers } from '@/lib/propertyManagement/api';
import { pmError } from '@/lib/propertyManagement/labels';
import { AgreementTermsFields } from '../AgreementTermsFields';
import { blankAgreementTerms, pmNumberText, pmValidNumber, type AgreementTerms } from '../agreementDesign';
import { leaseMoneyValid } from '../leaseDesign';
import { riyadhToday, text, useIsAr, usePmLoad, useT } from '../parts';
import { usePmRequestOwnerQuickAdd } from '../pmQuickAdd';
import { BuildingsApiContext, pmLinks } from './buildingsApi';
import { MatchList, NoManagerNotice, Pick, isDuplicateRefusal, personName, refusalCode, type PickOption } from './pieces';
import type { FormFrameProps } from './AddForms';

const NONE = '-';
type OwnerMode = 'none' | 'file' | 'new';
interface OwnerDraft { kind: string; name_ar: string; name_en: string; phone: string; id_type: string; id_number: string }
interface IbanDraft { iban_number: string; alias_name: string; bank_name: string }
interface BuildingDraft { name_ar: string; name_en: string; building_number: string; city: string; district: string; address: string; manager_user_id: string; areas: string }
export interface SetupUnit { key: string; label: string; unit_number: string; floor: string; unit_type: string; area: string; share: string; asking_rent: string }
interface SetupDraft {
  requestKey: string;
  ownerMode: OwnerMode; ownerParty: string; ownerLabel: string; owner: OwnerDraft; iban: IbanDraft;
  building: BuildingDraft; units: SetupUnit[];
  withAgreement: boolean; number: string; starts_on: string; ends_on: string; terms: AgreementTerms; approve: boolean;
}

const ID_TYPES: Array<[string, string, string]> = [['national_id', 'هوية وطنية', 'National ID'], ['iqama', 'إقامة', 'Iqama'],
  ['commercial_registration', 'سجل تجاري', 'Commercial registration'], ['passport', 'جواز سفر', 'Passport'], ['other', 'أخرى', 'Other']];
export const MAX_SETUP_UNITS = 200;

const blankUnit = (key: string): SetupUnit => ({ key, label: '', unit_number: '', floor: '', unit_type: '', area: '', share: '', asking_rent: '' });
const initial = (): SetupDraft => ({
  requestKey: requestKey(), ownerMode: 'file', ownerParty: '', ownerLabel: '',
  owner: { kind: 'person', name_ar: '', name_en: '', phone: '', id_type: '', id_number: '' }, iban: { iban_number: '', alias_name: '', bank_name: '' },
  building: { name_ar: '', name_en: '', building_number: '', city: '', district: '', address: '', manager_user_id: '', areas: '' },
  units: [blankUnit('u1')], withAgreement: true, number: '', starts_on: riyadhToday(), ends_on: '', terms: blankAgreementTerms(), approve: true,
});

/** The next row copies the floor and type above it and counts its number on, so twenty flats are quick to type. */
export function nextUnit(units: SetupUnit[]): SetupUnit {
  const used = new Set(units.map((u) => u.key));
  let n = units.length + 1;
  while (used.has('u' + n)) n += 1;
  const last = units[units.length - 1];
  const row = blankUnit('u' + n);
  if (!last) return row;
  const num = /^(.*?)(\d+)$/.exec(last.unit_number.trim());
  const next = num && num[2] !== undefined ? (num[1] ?? '') + String(Number(num[2]) + 1).padStart(num[2].length, '0') : '';
  return { ...row, floor: last.floor, unit_type: last.unit_type, unit_number: next, label: next && last.label.trim().endsWith(last.unit_number.trim()) ? last.label.trim().slice(0, -last.unit_number.trim().length) + next : '' };
}

const clean = (v: string) => v.trim() || undefined;
const areasOf = (lines: string) => lines.split(/\n|،|,/).map((s) => s.trim()).filter(Boolean).map((name, i) => ({ key: `area_${i + 1}`, label_ar: name, label_en: name }));

/** What app_pm_building_setup receives: only the parts the person may save and chose to fill. */
export function setupPayload(f: SetupDraft, may: { owner: boolean; newOwner: boolean; iban: boolean; asking: boolean; agreement: boolean; approve: boolean },
  extra: { duplicate_reason?: string; confirm_no_manager?: boolean }): Row {
  const b = f.building;
  const withOwner = may.owner && (f.ownerMode === 'file' ? !!f.ownerParty : f.ownerMode === 'new' && may.newOwner);
  const o = f.owner;
  const iban = withOwner && f.ownerMode === 'new' && may.iban && f.iban.iban_number.trim()
    ? { iban_number: f.iban.iban_number.replace(/\s/g, '').toUpperCase(), alias_name: f.iban.alias_name.trim(), ...(f.iban.bank_name.trim() ? { bank_name: f.iban.bank_name.trim() } : {}) } : undefined;
  return {
    request_key: f.requestKey,
    ...(withOwner ? { owner: f.ownerMode === 'file' ? { party_id: f.ownerParty } : {
      kind: o.kind, name_ar: clean(o.name_ar), name_en: clean(o.name_en), phone: clean(o.phone), id_type: o.id_type || undefined, id_number: clean(o.id_number), ...(iban ? { iban } : {}) } } : {}),
    building: { name_ar: clean(b.name_ar), name_en: clean(b.name_en), building_number: clean(b.building_number), city: clean(b.city), district: clean(b.district),
      address: clean(b.address), manager_user_id: b.manager_user_id || null, common_areas: areasOf(b.areas), ...(extra.duplicate_reason ? { duplicate_reason: extra.duplicate_reason } : {}) },
    units: f.units.map((u) => ({ label: u.label.trim(), unit_number: clean(u.unit_number), floor: clean(u.floor), unit_type: clean(u.unit_type), area: clean(pmNumberText(u.area)),
      ...(withOwner && u.share.trim() ? { share: pmNumberText(u.share) } : {}), ...(may.asking && u.asking_rent.trim() ? { asking_rent: pmNumberText(u.asking_rent) } : {}) })),
    ...(extra.confirm_no_manager ? { confirm_no_manager: 'true' } : {}),
    ...(withOwner && may.agreement && f.withAgreement && f.units.length > 0 ? { agreement: { number: f.number.trim(), starts_on: f.starts_on, ends_on: f.ends_on || null,
      terms: structuredClone(f.terms), approve: may.approve && f.approve } } : {}),
  };
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const id = useId();
  return <section className="pm-props__setup-part" aria-labelledby={id}>
    <h2 id={id} className="pm-props__setup-title">{title}</h2>
    {note && <p className="pm-props__setup-note">{note}</p>}
    {children}
  </section>;
}

export function BuildingSetup(frame: FormFrameProps) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const buildingsApi = useContext(BuildingsApiContext);
  const navigate = useNavigate();
  const form = useStandardForm();
  const { back } = useBackWithState({ fallbackHref: frame.fallbackHref, navigate, ready: frame.status !== 'loading' });
  const [f, setF, clearDraft] = useDraft<SetupDraft>('pm-building-setup', initial());
  const parties = useHas('property', 'pm.parties.manage');
  const identity = useHas('property', 'pm.parties.identity');
  const may = {
    owner: useHas('property', 'pm.ownership.manage'),
    newOwner: parties,
    iban: identity && parties,
    asking: useHas('property', 'pm.properties.asking_rent_manage'),
    agreement: useHas('property', 'pm.agreements.manage'),
    approve: useHas('property', 'pm.agreements.approve'),
    find: useHas('property', 'pm.parties.view'),
  };
  const [query, setQuery] = useState('');
  const owners = usePmLoad((client) => (may.owner && f.ownerMode === 'file' && query.length >= 2 ? client.parties({ q: query }) : Promise.resolve({ total: 0, parties: [] as Row[], can: {} })), [query, f.ownerMode, may.owner]);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [viewers, setViewers] = useState<UnitViewers | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Row | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [tried, setTried] = useState(false);
  const frozen = busy || !!saved;
  const change = (patch: Partial<SetupDraft>) => { if (!frozen) setF((x) => ({ ...x, ...patch })); };
  const building = (k: keyof BuildingDraft, v: string) => {
    if (frozen) return;
    setF((x) => ({ ...x, building: { ...x.building, [k]: v } }));
    if (k !== 'areas' && k !== 'address') setMatches(null);
    if (k === 'manager_user_id') { setViewers(null); setConfirmed(false); }
  };
  const owner = (patch: Partial<OwnerDraft>) => { if (!frozen) setF((x) => ({ ...x, owner: { ...x.owner, ...patch } })); };
  const iban = (patch: Partial<IbanDraft>) => { if (!frozen) setF((x) => ({ ...x, iban: { ...x.iban, ...patch } })); };
  const unit = (i: number, patch: Partial<SetupUnit>) => { if (!frozen) setF((x) => ({ ...x, units: x.units.map((u, n) => (n === i ? { ...u, ...patch } : u)) })); };
  const ownerNameId = useId();
  const ownerQuickAdd = usePmRequestOwnerQuickAdd((typed) => {
    if (frozen || !may.newOwner) return;
    setF((x) => ({ ...x, ownerMode: 'new', owner: { ...x.owner, ...Object.fromEntries(Object.entries(typed).filter(([, v]) => v)) } }));
    requestAnimationFrame(() => document.getElementById(ownerNameId)?.focus());
  });

  const hasOwner = may.owner && (f.ownerMode === 'file' ? !!f.ownerParty : f.ownerMode === 'new');
  const showShares = may.owner && f.ownerMode !== 'none';
  const showAgreement = may.owner && may.agreement && f.ownerMode !== 'none';
  const agreementOn = showAgreement && f.withAgreement && f.units.length > 0;
  const staffOptions: PickOption[] = [{ value: NONE, label: t('بلا مسؤول', 'No manager') }, ...frame.staff.map((s) => ({ value: s.id, label: personName(s, isAr) }))];
  const ownerModes = [{ value: 'file', label: t('مالك مسجّل', 'Owner on file') }, ...(may.newOwner ? [{ value: 'new', label: t('مالك جديد', 'New owner') }] : []),
    { value: 'none', label: t('لاحقاً', 'Later') }];

  // The progress row: each part filled, in order (owner, building, units, agreement).
  const steps = [t('المالك', 'Owner'), t('المبنى', 'Building'), t('الوحدات', 'Units'), ...(showAgreement ? [t('الاتفاقية', 'Agreement')] : [])];
  const done = [f.ownerMode === 'none' || hasOwner, !!(f.building.name_ar.trim() || f.building.name_en.trim()), f.units.length > 0 && f.units.every((u) => u.label.trim()),
    !agreementOn || !!(f.number.trim() && f.starts_on)];
  const current = Math.min(done.findIndex((d) => !d) === -1 ? steps.length - 1 : done.findIndex((d) => !d), steps.length - 1);

  const save = async (): Promise<boolean> => {
    if (frozen) return false;
    setTried(true);
    const choicesMissing = (f.ownerMode === 'file' && may.owner && !f.ownerParty) || (f.ownerMode === 'new' && !f.owner.id_type);
    if (!form.check() || choicesMissing) return false;
    setBusy(true);
    try {
      let seen = matches;
      const payload = () => setupPayload(f, may, { ...(seen && seen.length ? { duplicate_reason: reason } : {}), confirm_no_manager: confirmed });
      if (seen === null) {
        const b = payload().building as Row;
        seen = await api.propertyMatches('building', b);
        setMatches(seen);
        if (seen.length > 0) return false;
      }
      // Units with nobody in charge: shown who will see them, then confirmed (as «وحدة جديدة»).
      if (!f.building.manager_user_id && f.units.length > 0 && !confirmed) {
        setViewers(viewers ?? await api.unitViewers(null, null));
        return false;
      }
      let res: Row;
      try {
        res = await buildingsApi.buildingSetup(payload());
      } catch (e) {
        if (isDuplicateRefusal(e)) { setMatches(await api.propertyMatches('building', payload().building as Row)); return false; }
        if (refusalCode(e) === 'unit_no_manager') { setViewers(await api.unitViewers(null, null)); setConfirmed(false); return false; }
        throw e;
      }
      setSaved(res);
      return true;
    } catch (e) {
      setFailure((x) => ({ message: pmError(e, isAr), attempt: (x?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const finish = () => {
    if (!saved) return;
    const units = Array.isArray(saved.units) ? saved.units.length : 0;
    const active = saved.agreement_status === 'active', draft = saved.agreement_status === 'draft';
    clearDraft();
    frame.onSaved(t(`حُفظ المبنى و${units} وحدة${active ? '، وفُعّلت اتفاقية الإدارة' : draft ? '، وحُفظت اتفاقية الإدارة مسودة للاعتماد' : ''}.`,
      `The building and ${units} unit(s) are saved${active ? ', and the management agreement is active' : draft ? ', and the management agreement is saved as a draft to approve' : ''}.`));
    navigate(pmLinks.building(String(saved.building_id)));
  };
  const primaryLabel = matches?.length ? t('حفظه مبنىً جديداً', 'Save it as a new building')
    : agreementOn && may.approve && f.approve ? t('حفظ وتفعيل الاتفاقية', 'Save and activate the agreement') : t('حفظ المبنى', 'Save the building');

  const unitName = (i: number) => t('الوحدة', 'Unit') + ' ' + (i + 1);
  const money = (raw: string) => (raw.trim() && !leaseMoneyValid(raw, true) ? t('اكتب مبلغاً أكبر من صفر بمنزلتين على الأكثر.', 'Write an amount above zero with at most two decimals.') : undefined);
  const shareOk = (raw: string) => (!raw.trim() || (pmValidNumber(raw, 3, 100000n) && Number(pmNumberText(raw)) > 0) ? undefined : t('النصيب أكبر من صفر وحتى 100٪.', 'The share is above 0 and up to 100%.'));
  const cell = (u: SetupUnit, i: number, k: keyof SetupUnit, label: string, extra: Partial<React.ComponentProps<typeof TextField>> = {}) =>
    <TextField key={k} label={narrow ? label : `${label} · ${unitName(i)}`} hideLabel={!narrow} value={u[k]} onChange={(v) => unit(i, { [k]: v } as Partial<SetupUnit>)} {...extra} />;
  const cells = (u: SetupUnit, i: number) => [
    cell(u, i, 'label', t('اسم الوحدة', 'Unit name'), { required: true, maxLength: 80, validate: (v) => (v.trim() ? undefined : t('اكتب اسم الوحدة.', 'Write the unit\'s name.')) }),
    cell(u, i, 'unit_number', t('الرقم', 'Number'), { dir: 'ltr', maxLength: 40 }),
    cell(u, i, 'floor', t('الدور', 'Floor'), { maxLength: 20 }),
    cell(u, i, 'unit_type', t('النوع', 'Type'), { maxLength: 60 }),
    cell(u, i, 'area', t('المساحة م²', 'Area m²'), { inputMode: 'decimal', dir: 'ltr', validate: (v) => (!pmNumberText(v) || pmValidNumber(v, 2, 9999999900n) ? undefined : t('اكتب مساحة صحيحة.', 'Write a valid area.')) }),
    ...(showShares ? [cell(u, i, 'share', t('نصيب المالك ٪', 'Owner\'s share %'), { inputMode: 'decimal', dir: 'ltr', placeholder: '100', validate: shareOk })] : []),
    ...(may.asking ? [cell(u, i, 'asking_rent', t('الإيجار المطلوب (سنوياً)', 'Asking rent (yearly)'), { inputMode: 'decimal', dir: 'ltr', validate: money })] : []),
  ];
  const remove = (i: number) => (narrow
    ? <Button tone="quiet" icon={<icons.close />} onClick={() => drop(i)}>{t('إزالة', 'Remove')}</Button>
    : <IconButton icon={<icons.close />} label={t('إزالة', 'Remove') + ' ' + unitName(i)} onClick={() => drop(i)} />);
  const drop = (i: number) => { if (!frozen) setF((x) => ({ ...x, units: x.units.filter((_, n) => n !== i) })); };
  const heads = [t('اسم الوحدة', 'Unit name'), t('الرقم', 'Number'), t('الدور', 'Floor'), t('النوع', 'Type'), t('المساحة م²', 'Area m²'),
    ...(showShares ? [t('نصيب المالك ٪', 'Owner\'s share %')] : []), ...(may.asking ? [t('الإيجار المطلوب (سنوياً)', 'Asking rent (yearly)')] : [])];

  return <TaskPage title={t('مبنى جديد', 'New building')} onClose={() => { if (!busy) { if (saved) finish(); else back(); } }} closeBlocked={busy}
    steps={{ label: t('أجزاء المبنى الجديد', 'Parts of the new building'), names: steps, current }}
    primary={{ label: primaryLabel, busy, result: saved ? 'saved' : undefined, onResultEnd: finish, onClick: async () => { await save(); } }}>
    <StandardForm form={form} className="pm-props__form pm-props__setup" onSubmit={() => { void save(); }}>
      {failure && <RevealedFailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} />}
      <fieldset disabled={frozen} className="pm-props__setup-parts">
        {may.owner && <Section title={t('المالك', 'Owner')} note={t('يُسجَّل المالك ونصيبه في كل وحدة مع الحفظ.', 'The owner and their share of each unit are recorded with the save.')}>
          <div className="standard-select-field" data-select-kind="choices">
            <span className="standard-select-field__label" aria-hidden="true">{t('من المالك؟', 'Who is the owner?')}</span>
            <ChoiceButtons label={t('من المالك؟', 'Who is the owner?')} value={f.ownerMode} options={ownerModes} onChange={(v) => change({ ownerMode: v as OwnerMode })} />
          </div>
          {f.ownerMode === 'file' && may.find && <SearchPicker noRecent label={t('المالك في الأشخاص', 'The owner in People')} value={f.ownerParty} valueLabel={f.ownerLabel}
            onSearch={setQuery} onChange={(ownerParty, option) => change({ ownerParty, ownerLabel: option.label })} quickAdd={may.newOwner ? ownerQuickAdd : undefined}
            options={(owners.data?.parties ?? []).map((row) => ({ value: String(row.id), label: text(row.name) || '—' }))} placeholder={t('ابحث بحرفين على الأقل', 'Search with at least two characters')} />}
          {f.ownerMode === 'file' && tried && !f.ownerParty && <p className="standard-field__error" role="alert">{t('اختر المالك، أو «مالك جديد»، أو «لاحقاً».', 'Choose the owner, “New owner” or “Later”.')}</p>}
          {f.ownerMode === 'new' && <>
            <FormRow><TextField id={ownerNameId} label={t('الاسم بالعربية', 'Name in Arabic')} value={f.owner.name_ar} onChange={(name_ar) => owner({ name_ar })} dir="rtl" maxLength={160}
              validate={(v) => (v.trim() || f.owner.name_en.trim() ? undefined : t('اكتب اسم المالك بالعربية أو الإنجليزية.', 'Write the owner\'s name in Arabic or English.'))} />
            <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={f.owner.name_en} onChange={(name_en) => owner({ name_en })} dir="ltr" maxLength={160} /></FormRow>
            <FormRow><TextField label={t('الجوال', 'Mobile')} value={f.owner.phone} onChange={(phone) => owner({ phone })} type="tel" inputMode="tel" dir="ltr" maxLength={30} />
            <TextField label={t('رقم الهوية', 'Identity number')} value={f.owner.id_number} onChange={(id_number) => owner({ id_number })} dir="ltr" maxLength={40} required
              validate={(v) => (v.trim().length >= 4 ? undefined : t('اكتب رقم الهوية، أربعة أحرف على الأقل.', 'Write the identity number, at least four characters.'))} /></FormRow>
            <div className="standard-select-field" data-select-kind="choices">
              <span className="standard-select-field__label" aria-hidden="true">{t('نوع الهوية', 'Identity type')} *</span>
              <ChoiceButtons label={t('نوع الهوية', 'Identity type')} value={f.owner.id_type} options={ID_TYPES.map(([value, ar, en]) => ({ value, label: t(ar, en) }))} onChange={(id_type) => owner({ id_type })} />
              {tried && !f.owner.id_type && <p className="standard-field__error" role="alert">{t('اختر نوع هوية المالك.', 'Choose the owner\'s identity type.')}</p>}
            </div>
            {may.iban && <FormRow>
              <TextField label={t('الآيبان (اختياري)', 'IBAN (optional)')} value={f.iban.iban_number} onChange={(iban_number) => iban({ iban_number })} dir="ltr" maxLength={34} placeholder="SA…"
                validate={(v) => (!v.trim() || /^SA\d{22}$/.test(pmNumberText(v).replace(/\s/g, '').toUpperCase()) ? undefined : t('الآيبان SA ثم 22 رقماً.', 'The IBAN is SA followed by 22 digits.'))} />
              <TextField label={t('اسم صاحب الحساب', 'Account holder')} value={f.iban.alias_name} onChange={(alias_name) => iban({ alias_name })} maxLength={160}
                validate={(v) => (!f.iban.iban_number.trim() || v.trim() ? undefined : t('اكتب اسم صاحب الحساب.', 'Write the account holder\'s name.'))} />
            </FormRow>}
          </>}
        </Section>}

        <Section title={t('المبنى', 'Building')}>
          <FormRow><TextField label={t('الاسم بالعربية', 'Name in Arabic')} value={f.building.name_ar} onChange={(v) => building('name_ar', v)} dir="rtl" maxLength={160}
            validate={(v) => (v.trim() || f.building.name_en.trim() ? undefined : t('اكتب اسم المبنى بالعربية أو الإنجليزية.', 'Write the building\'s name in Arabic or English.'))} />
          <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={f.building.name_en} onChange={(v) => building('name_en', v)} dir="ltr" maxLength={160} /></FormRow>
          <FormRow><TextField label={t('رقم المبنى', 'Building number')} value={f.building.building_number} onChange={(v) => building('building_number', v)} dir="ltr" maxLength={40} />
          <TextField label={t('المدينة', 'City')} value={f.building.city} onChange={(v) => building('city', v)} maxLength={80} /></FormRow>
          <FormRow><TextField label={t('الحي', 'District')} value={f.building.district} onChange={(v) => building('district', v)} maxLength={80} />
          <TextField label={t('العنوان', 'Address')} value={f.building.address} onChange={(v) => building('address', v)} maxLength={300} /></FormRow>
          <Pick label={t('المسؤول', 'Manager')} options={staffOptions} value={f.building.manager_user_id || NONE} onChange={(v) => building('manager_user_id', v === NONE ? '' : v)} recentKey="pm-building-manager" />
          <TextField textarea rows={2} label={t('المناطق المشتركة (سطر لكل منطقة)', 'Shared areas (one per line)')} value={f.building.areas} onChange={(v) => building('areas', v)} maxLength={2000} />
          {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
        </Section>

        <Section title={t('الوحدات', 'Units')} note={showShares ? t('نصيب المالك 100٪ ما لم تكتب غيره.', 'The owner\'s share is 100% unless you write another.') : undefined}>
          {f.units.length === 0 && <p className="pm-props__setup-note">{t('لا وحدات بعد؛ يُحفظ المبنى وحده، أو أضف وحداته.', 'No units yet: the building is saved alone, or add its units.')}</p>}
          {f.units.length > 0 && (narrow
            ? f.units.map((u, i) => <div key={u.key} className="pm-props__setup-card" role="group" aria-label={unitName(i)}>
              <div className="pm-props__setup-card-head"><strong>{unitName(i)}{u.label.trim() ? ' · ' + u.label.trim() : ''}</strong>{remove(i)}</div>
              <div className="pm-props__setup-card-cells">{cells(u, i)}</div>
            </div>)
            : <div className="pm-props__setup-grid" role="table" aria-label={t('وحدات المبنى', 'The building\'s units')} style={{ gridTemplateColumns: `repeat(${heads.length}, minmax(0, 1fr)) auto` }}>
              <div role="row" className="pm-props__setup-row pm-props__setup-row--head">{heads.map((h) => <span key={h} role="columnheader">{h}</span>)}<span role="columnheader"><span className="standard-visually-hidden">{t('إزالة', 'Remove')}</span></span></div>
              {f.units.map((u, i) => <div key={u.key} role="row" className="pm-props__setup-row">{cells(u, i).map((c, n) => <div key={n} role="cell">{c}</div>)}<div role="cell">{remove(i)}</div></div>)}
            </div>)}
          <div className="pm-props__setup-add">
            <Button tone="secondary" icon={<icons.plus />} disabledReason={f.units.length >= MAX_SETUP_UNITS ? t('يتسع الحفظ لمئتي وحدة على الأكثر.', 'One save holds up to 200 units.') : undefined}
              onClick={() => { if (!frozen) setF((x) => ({ ...x, units: [...x.units, nextUnit(x.units)] })); }}>{t('إضافة وحدة', 'Add a unit')}</Button>
            <span className="pm-props__setup-count" role="status">{t(`${f.units.length} وحدة`, `${f.units.length} unit(s)`)}</span>
          </div>
          {viewers && !f.building.manager_user_id && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
        </Section>

        {showAgreement && <Section title={t('اتفاقية الإدارة', 'Management agreement')}>
          <Tick label={t('إضافة اتفاقية الإدارة لهذه الوحدات الآن', 'Add the management agreement for these units now')} checked={f.withAgreement} onChange={(withAgreement) => change({ withAgreement })} />
          {f.withAgreement && <>
            <FormRow><TextField label={t('رقم الاتفاقية', 'Agreement number')} value={f.number} onChange={(number) => change({ number })} dir="ltr" maxLength={40} required
              validate={(v) => (v.trim() ? undefined : t('اكتب رقم الاتفاقية.', 'Write the agreement\'s number.'))} />
            <DatePicker label={t('تبدأ', 'Starts')} value={f.starts_on} onChange={(starts_on) => change({ starts_on })} allowPast /></FormRow>
            <DatePicker label={t('تنتهي (اختياري)', 'Ends (optional)')} value={f.ends_on} onChange={(ends_on) => change({ ends_on })} min={f.starts_on || undefined} allowPast optional clearable />
            <AgreementTermsFields value={f.terms} onChange={(patch) => change({ terms: { ...f.terms, ...patch } })} />
            {may.approve
              ? <Tick label={t('اعتماد الشروط وتفعيل الاتفاقية مع الحفظ', 'Approve the terms and activate the agreement with the save')} checked={f.approve} onChange={(approve) => change({ approve })} />
              : <p className="pm-props__setup-note">{t('تُحفظ الاتفاقية مسودة، ويعتمدها من يملك صلاحية الاعتماد.', 'The agreement is saved as a draft for someone who may approve it.')}</p>}
          </>}
        </Section>}
      </fieldset>
    </StandardForm>
  </TaskPage>;
}
