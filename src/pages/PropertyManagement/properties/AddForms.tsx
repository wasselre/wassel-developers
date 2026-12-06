/**
 * Adding a building or a unit (SPEC L4), opened from «الأملاك» in the same section (?add=building|unit). Before a
 * new building or a unit in no inventory is saved, the form shows what it may repeat (app_pm_property_matches);
 * adding it anyway needs a reason. A unit nobody would be in charge of is saved only once the person has seen who
 * will see it (app_pm_unit_viewers). A sold developer's unit offers its buyer in Sales as the owner. Every save
 * carries a request key, so a repeat after a dropped connection saves nothing twice. Typing is kept as a draft (L4.4).
 */
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, FormRow, StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { PageTop, type Crumb } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useDraft } from '@/components/ui/standard/useDraft';
import { PmApiContext, requestKey, type Person, type PropertyMatch, type Row, type UnitViewers } from '@/lib/propertyManagement/api';
import { pmError } from '@/lib/propertyManagement/labels';
import { text, useIsAr, useT } from '../parts';
import {
  BuyerFields, BuyerLine, MatchList, NoManagerNotice, Pick, Warn, buildingName, buyerChoice, buyerMissing, buyerPayload, isDuplicateRefusal,
  personName, refusalCode, salesStatus, useLatestLoad, useLoadWith, type BuyerChoice, type PickOption,
} from './pieces';
import { BuildingsApiContext, pmLinks, type BuildingPage, type CommonArea, type UnitPage } from './buildingsApi';

const NONE = '-';
interface Failure { message: string; attempt: number }

export interface FormFrameProps {
  status: ScreenStatus;
  /** The failed state's line and retry (the list's own load). */
  failed: { message: string; onRetry: () => Promise<void> };
  buildings: Row[];
  staff: Person[];
  /** Where back goes when the form was opened from a shared link. */
  fallbackHref: string;
  backLabel: string;
  /** After a save: the list's message (a warning when part of it did not happen). The form then goes back. */
  onSaved: (message: string, warn?: boolean) => void;
  /** Opens a newly saved unit as its record, in place of the form. */
  onOpenUnit: (id: string) => void;
}

/** The form page around both forms: back, title, the five states, the save at the end or fixed at the bottom (L4.3). */
function FormPage({ title, frame, onBack, save, children, breadcrumb, noAccessText }: {
  title: string; frame: Pick<FormFrameProps, 'status' | 'failed' | 'backLabel'>; onBack: () => void; save: ReactNode; children: ReactNode;
  /** Change 4: where the form sits (Properties › building › Edit building); computers only (F2). */
  breadcrumb?: Crumb[];
  noAccessText?: string;
}) {
  const t = useT();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const Back = backIcon(standardDirection(language));
  return <div className="pm-props pm-props--form" dir={standardDirection(language)}>
    <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{frame.backLabel}</Button></div>
    <PageTop title={title} phone={narrow} breadcrumb={breadcrumb} />
    <ScreenState status={frame.status} loading={{ variant: 'form', label: t('جارٍ التحميل…', 'Loading…') }}
      failed={{ message: frame.failed.message, onRetry: frame.failed.onRetry }}
      noAccess={{ message: noAccessText ?? t('إضافة المباني والوحدات تحتاج صلاحية إدارة الأملاك.', 'Adding buildings and units needs the permission to manage properties.') }}>
      {children}
      {!narrow && <div className="pm-props__form-end">{save}</div>}
    </ScreenState>
    {narrow && frame.status === 'ready' && <>
      <div aria-hidden="true" className="pm-props__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{save}</div></div>
    </>}
  </div>;
}

/**
 * C3: a failed save on a long form is brought into view and focused, so a person who pressed the fixed save at the
 * bottom of a phone sees why at once.
 */
function FailureInView({ attempt, children }: { attempt: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center' });
    box.current?.focus({ preventScroll: true });
  }, [attempt]);
  return <div ref={box} tabIndex={-1} className="pm-props__failure">{children}</div>;
}

interface BuildingDraft { name_ar: string; name_en: string; building_number: string; city: string; district: string; address: string; manager_user_id: string; areas: string }
const EMPTY_BUILDING: BuildingDraft = { name_ar: '', name_en: '', building_number: '', city: '', district: '', address: '', manager_user_id: '', areas: '' };

/** The building's fields, the same for «مبنى جديد» and «تعديل المبنى» (prototype 2, change 2: one form). */
function BuildingFields({ f, set, staff }: { f: BuildingDraft; set: (k: keyof BuildingDraft, v: string) => void; staff: Person[] }) {
  const t = useT();
  const isAr = useIsAr();
  const staffOptions: PickOption[] = [{ value: NONE, label: t('بلا مسؤول', 'No manager') }, ...staff.map((s) => ({ value: s.id, label: personName(s, isAr) }))];
  // A manager who left stays the current choice, shown and not choosable (P4.5).
  if (f.manager_user_id && !staff.some((s) => s.id === f.manager_user_id)) staffOptions.push({ value: f.manager_user_id, label: t('مسؤول لم يعد في الفريق', 'A manager no longer in the team'), disabled: true });
  const box = (k: keyof BuildingDraft, label: string) => <TextField label={label} value={f[k]} onChange={(v) => set(k, v)} />;
  return <>
    <FormRow>{box('name_ar', t('الاسم بالعربية', 'Name in Arabic'))}{box('name_en', t('الاسم بالإنجليزية', 'Name in English'))}</FormRow>
    <FormRow>{box('building_number', t('رقم المبنى', 'Building number'))}{box('city', t('المدينة', 'City'))}</FormRow>
    <FormRow>{box('district', t('الحي', 'District'))}{box('address', t('العنوان', 'Address'))}</FormRow>
    <Pick label={t('المسؤول', 'Manager')} options={staffOptions} value={f.manager_user_id || NONE} onChange={(v) => set('manager_user_id', v === NONE ? '' : v)} recentKey="pm-building-manager" />
    <TextField textarea rows={3} label={t('المناطق المشتركة (سطر لكل منطقة)', 'Shared areas (one per line)')} value={f.areas} onChange={(v) => set('areas', v)} />
  </>;
}

interface OwnUnitDraft { label: string; unit_number: string; floor: string; area: string; bedrooms: string; unit_type: string }

/** A unit's own facts, the same for «وحدة جديدة» (a unit in no inventory) and «تعديل الوحدة». */
function OwnUnitFields({ f, set, labelRequired = true }: { f: OwnUnitDraft; set: (k: keyof OwnUnitDraft, v: string) => void; labelRequired?: boolean }) {
  const t = useT();
  const box = (k: keyof OwnUnitDraft, label: string, required = false) => <TextField label={label} value={String(f[k] ?? '')} onChange={(v) => set(k, v)} required={required}
    validate={required ? (v) => (v.trim() ? undefined : t('اكتب اسم الوحدة.', 'Write the unit\'s name.')) : undefined} />;
  return <>
    <FormRow>{box('label', t('اسم الوحدة', 'Unit name'), labelRequired)}{box('unit_number', t('رقم الوحدة', 'Unit number'))}</FormRow>
    <FormRow>{box('floor', t('الدور', 'Floor'))}{box('area', t('المساحة م²', 'Area m²'))}</FormRow>
    <FormRow>{box('bedrooms', t('الغرف', 'Bedrooms'))}{box('unit_type', t('النوع', 'Type'))}</FormRow>
  </>;
}

export function BuildingForm(frame: FormFrameProps) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const { back } = useBackWithState({ fallbackHref: frame.fallbackHref, navigate: useNavigate(), ready: frame.status !== 'loading' });
  const [f, setF, clearDraft] = useDraft<BuildingDraft>('pm-building-new', EMPTY_BUILDING);
  // One key for what this form adds: a repeat after a dropped connection returns the first save.
  const [key] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // A change to what is being added is searched again.
  const set = (k: keyof BuildingDraft, v: string) => { setF((x) => ({ ...x, [k]: v })); if (k !== 'areas' && k !== 'address') setMatches(null); };
  // Shared areas: one per line, its name; the key is made from the line's position.
  const areas = () => (f.areas ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((name, i) => ({ key: `area_${i + 1}`, label_ar: name, label_en: name }));
  const save = async (): Promise<boolean> => {
    if (busy || !form.check()) return false;
    setBusy(true);
    try {
      const payload: Row = { ...f, manager_user_id: f.manager_user_id || null, common_areas: areas(), request_key: key };
      let seen = matches;
      if (seen === null) {
        seen = await api.propertyMatches('building', payload);
        setMatches(seen);
        if (seen.length > 0) return false;
      }
      try {
        await api.property('building_save', seen.length > 0 ? { ...payload, duplicate_reason: reason } : payload);
      } catch (e) {
        // Someone added a likely duplicate meanwhile: show it and ask for the reason.
        if (isDuplicateRefusal(e)) { setMatches(await api.propertyMatches('building', payload)); return false; }
        throw e;
      }
      clearDraft();
      frame.onSaved(t('حُفظ المبنى.', 'The building is saved.'));
      back();
      return true;
    } catch (e) {
      setFailure((x) => ({ message: pmError(e, isAr), attempt: (x?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveButton = <Button fullWidth={narrow} busy={busy} onClick={() => { void save(); }}>{matches?.length ? t('حفظه مبنىً جديداً', 'Save it as a new building') : t('حفظ المبنى', 'Save the building')}</Button>;
  return <FormPage title={t('مبنى جديد', 'New building')} frame={frame} onBack={back} save={saveButton}>
    <StandardForm form={form} className="pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      <BuildingFields f={f} set={set} staff={frame.staff} />
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    </StandardForm>
  </FormPage>;
}

interface UnitDraft { mode: 'inventory' | 'own'; inventory_unit_id: string; inventory_label: string; label: string; unit_number: string; building_id: string; floor: string; area: string; bedrooms: string; unit_type: string; manager_user_id: string }
const EMPTY_UNIT: UnitDraft = { mode: 'inventory', inventory_unit_id: '', inventory_label: '', label: '', unit_number: '', building_id: '', floor: '', area: '', bedrooms: '', unit_type: '', manager_user_id: '' };

export function UnitForm({ canOwnership, initialBuilding, ...frame }: FormFrameProps & { canOwnership: boolean; initialBuilding?: string }) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const { back } = useBackWithState({ fallbackHref: frame.fallbackHref, navigate: useNavigate(), ready: frame.status !== 'loading' });
  const [f, setF, clearDraft] = useDraft<UnitDraft>('pm-unit-new', EMPTY_UNIT);
  useEffect(() => {
    // Opened from a building's page: that building, even over a kept draft's choice.
    if (initialBuilding && f.building_id !== initialBuilding) setF((x) => ({ ...x, building_id: initialBuilding }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBuilding]);
  const mode = f.mode;
  const [found, setFound] = useState<Row[]>([]);
  const [unitError, setUnitError] = useState('');
  // One key for the unit and one for its buyer: a repeat after a dropped connection saves nothing twice.
  const [key] = useState(requestKey);
  const [buyerKey] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [viewers, setViewers] = useState<UnitViewers | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [addBuyer, setAddBuyer] = useState(true);
  const [choice, setChoice] = useState<BuyerChoice | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const buyer = useLatestLoad((a) => (mode === 'inventory' && f.inventory_unit_id ? a.soldBuyer(f.inventory_unit_id) : Promise.resolve(null)), `${mode}|${f.inventory_unit_id}`);
  const set = (k: keyof UnitDraft, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    if (['label', 'unit_number', 'building_id'].includes(k)) setMatches(null);
    if (['building_id', 'manager_user_id'].includes(k)) { setViewers(null); setConfirmed(false); }
    if (k === 'inventory_unit_id') setChoice(null);
  };
  const setMode = (m: 'inventory' | 'own') => { setF((x) => ({ ...x, mode: m })); setMatches(null); setUnitError(''); };
  const building = frame.buildings.find((b) => String(b.id) === f.building_id);
  const buildingManager = (building?.manager as Person | null | undefined) ?? null;
  // Who will be in charge: the person chosen here, else the building's manager.
  const inCharge = Boolean(f.manager_user_id || buildingManager);
  const offer = buyer.data?.found && buyer.data.visible && !buyer.data.owner && buyer.data.can?.add && canOwnership ? buyer.data : null;
  const buyerValue = choice ?? buyerChoice(offer);
  const save = async (): Promise<boolean> => {
    setTried(true);
    const valid = form.check();
    const noUnit = mode === 'inventory' && !f.inventory_unit_id;
    setUnitError(noUnit ? t('اختر الوحدة من مخزون المطور.', 'Choose the developer\'s unit.') : '');
    if (busy || !valid || noUnit || (offer && addBuyer && buyerMissing(offer, buyerValue))) return false;
    setBusy(true);
    try {
      const payload: Row = { building_id: f.building_id || null, manager_user_id: f.manager_user_id || null, request_key: key };
      if (mode === 'inventory') payload.inventory_unit_id = f.inventory_unit_id;
      else Object.assign(payload, { label: f.label, unit_number: f.unit_number, floor: f.floor, area: f.area, bedrooms: f.bedrooms, unit_type: f.unit_type });
      // The first press shows both what it may repeat and who will see it, so nothing is asked twice.
      const firstSearch = mode === 'own' && matches === null;
      const [seen, who] = await Promise.all([
        firstSearch ? api.propertyMatches('unit', payload) : Promise.resolve(matches ?? []),
        !inCharge && !viewers ? api.unitViewers(f.building_id || null, null) : Promise.resolve(viewers),
      ]);
      setMatches(seen); setViewers(who);
      if ((firstSearch && seen.length > 0) || (!inCharge && !confirmed)) return false;
      if (seen.length > 0) payload.duplicate_reason = reason;
      if (!inCharge) payload.confirm_no_manager = true;
      let saved: Row;
      try {
        saved = await api.property('unit_save', payload);
      } catch (e) {
        // Someone added a likely duplicate meanwhile: show it and ask for the reason.
        if (isDuplicateRefusal(e)) { setMatches(await api.propertyMatches('unit', payload)); return false; }
        throw e;
      }
      let message = saved.repeated ? t('هذه الوحدة محفوظة من قبل.', 'This unit was already saved.') : t('حُفظت الوحدة.', 'The unit is saved.');
      let warn = false;
      if (offer && addBuyer) {
        try {
          await api.property('buyer_owner_add', { pm_unit_id: saved.id, request_key: buyerKey, ...buyerPayload(buyerValue) });
          message = t('حُفظت الوحدة وأُضيف المشتري مالكاً.', 'The unit is saved and the buyer added as its owner.');
        } catch (e) {
          // The unit is kept: say so, and where to add the owner.
          message = t(`حُفظت الوحدة، ولم يُضف المالك: ${pmError(e, true)} أضفه من قسم الملاك في الوحدة.`,
            `The unit is saved, but the owner was not added: ${pmError(e, false)} Add them from the unit's Owners section.`);
          warn = true;
        }
      }
      clearDraft();
      frame.onSaved(message, warn);
      if (saved.id) frame.onOpenUnit(String(saved.id));
      else back();
      return true;
    } catch (e) {
      setFailure((x) => ({ message: pmError(e, isAr), attempt: (x?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const waiting = Boolean(viewers) && !inCharge && !confirmed;
  const saveButton = <Button fullWidth={narrow} busy={busy} onClick={() => { void save(); }}
    disabledReason={waiting ? t('اختر مسؤولاً أو مبنى له مسؤول، أو ضع علامة على «أحفظها بلا مسؤول».', 'Choose a manager or a building with one, or tick “Save it with nobody in charge”.') : undefined}>
    {matches?.length ? t('حفظها وحدةً جديدة', 'Save it as a new unit') : t('حفظ الوحدة', 'Save the unit')}</Button>;
  const buildingOptions: PickOption[] = [{ value: NONE, label: t('بلا مبنى', 'No building') }, ...frame.buildings.map((b) => ({ value: String(b.id), label: buildingName(b, isAr) }))];
  const managerOptions: PickOption[] = [
    { value: NONE, label: buildingManager ? t(`مسؤول المبنى: ${personName(buildingManager, true)}`, `The building's manager: ${personName(buildingManager, false)}`)
      : building ? t('لا أحد (المبنى بلا مسؤول)', 'Nobody (the building has none)') : t('لا أحد بعد', 'Nobody yet') },
    ...frame.staff.map((s) => ({ value: s.id, label: personName(s, isAr) })),
  ];
  const inventoryLabel = (r: Row) => `${text(r.code ?? r.number)} · ${text(r.project)} · ${salesStatus(r.sales_status, isAr)}`;
  return <FormPage title={t('وحدة جديدة', 'New unit')} frame={frame} onBack={back} save={saveButton}>
    <StandardForm form={form} className="pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      <ChoiceCards label={t('نوع الوحدة', 'Kind of unit')} value={mode} onChange={(v) => setMode(v === 'own' ? 'own' : 'inventory')}
        options={[{ value: 'inventory', label: t('وحدة من مخزون المطور', 'A developer\'s unit') }, { value: 'own', label: t('وحدة خارج المخزون', 'A unit in no inventory') }]} />
      {mode === 'inventory' ? <>
        <div className="pm-props__stack">
          <SearchPicker label={t('الوحدة', 'Unit')} searchPlaceholder={t('ابحث برمز الوحدة أو المشروع', 'Search by unit code or project')} recentKey="pm-inventory-unit"
            value={f.inventory_unit_id} valueLabel={f.inventory_label || undefined}
            options={found.map((r) => ({ value: String(r.id), label: inventoryLabel(r), description: r.managed ? t('مُدارة: لا تُضاف مرة أخرى', 'Managed: not added again') : undefined }))}
            onSearch={async (q) => { if (q.trim().length >= 1) setFound(await api.inventorySearch(q)); }}
            onChange={(v, option) => {
              if (found.find((r) => String(r.id) === v)?.managed) { setUnitError(t('هذه الوحدة مُدارة من قبل؛ اختر غيرها.', 'This unit is managed already; choose another.')); return; }
              setUnitError(''); setF((x) => ({ ...x, inventory_label: option.label })); set('inventory_unit_id', v);
            }} />
          {unitError && <p className="standard-field__error" role="alert">{unitError}</p>}
        </div>
        {buyer.data?.found && <Warn>
          {!buyer.data.visible ? <p>{t('المشتري مسجّل في المبيعات وليس من عملائك؛ بعد الحفظ اطلب إضافته مالكاً ممن يرى هذا العميل في المبيعات ويسجّل الملكية.', 'The buyer is recorded in Sales but is not one of your clients; after saving, ask someone who sees this client in Sales and records owners to add them.')}</p>
            : <><BuyerLine buyer={buyer.data} />
              {offer ? <>
                <Tick label={t('إضافة المشتري مالكاً عند الحفظ', 'Add the buyer as owner when saving')} checked={addBuyer} onChange={setAddBuyer} />
                {addBuyer && <BuyerFields buyer={offer} value={buyerValue} onChange={setChoice} showMissing={tried} />}
              </> : buyer.data.owner ? <p>{t('مسجّل مالكاً لهذه الوحدة.', 'Already recorded as this unit\'s owner.')}</p>
                : <p>{t('إضافة شخص جديد تحتاج صلاحية إضافة الأشخاص وتسجيل الملكية.', 'Adding a new person needs the permissions to add people and record ownership.')}</p>}</>}
        </Warn>}
      </> : <>
        <OwnUnitFields f={f} set={set} />
      </>}
      <Pick label={t('المبنى', 'Building')} options={buildingOptions} value={f.building_id || NONE} onChange={(v) => set('building_id', v === NONE ? '' : v)} recentKey="pm-unit-building" />
      <Pick label={t('المسؤول', 'Manager')} options={managerOptions} value={f.manager_user_id || NONE} onChange={(v) => set('manager_user_id', v === NONE ? '' : v)} recentKey="pm-unit-manager" />
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
      {viewers && !inCharge && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
    </StandardForm>
  </FormPage>;
}

// ---------------------------------------------------------------- editing (prototype 2, change 2)

/** The edit forms' frame: where they came from and what happens after a save. */
export interface EditFrameProps {
  id: string;
  staff: Person[];
  fallbackHref: string;
  backLabel: string;
  /** The building or unit page the form returns to: the breadcrumb's middle part. */
  crumbs: Crumb[];
  /** After a save the form goes back to the page, whose edit button then says «حُفظ». */
  onSaved: () => void;
}

/** The shared areas as typed, one per line, keeping each existing area's key (repairs point to it); a new line gets a new key. */
/**
 * The shared areas typed one per line, keeping each area's key so repairs filed against it keep their place (RV-R1-05):
 * a line matching a name keeps that area; with the same number of lines a renamed line keeps the key at its position
 * and changes only the name in the language shown; a new line gets a new key with its name in that language.
 */
export function areasFromLines(lines: string, existing: CommonArea[] | null | undefined, isAr = true): CommonArea[] {
  const known = existing ?? [];
  const names = lines.split('\n').map((s) => s.trim()).filter(Boolean);
  let next = known.reduce((max, a) => Math.max(max, Number(/^area_(\d+)$/.exec(a.key)?.[1] ?? 0)), 0);
  const used = new Set<string>();
  const matched = names.map((name) => {
    const same = known.find((a) => !used.has(a.key) && (a.label_ar === name || a.label_en === name));
    if (same) used.add(same.key);
    return same ?? null;
  });
  const samePositions = names.length === known.length;
  return names.map((name, i) => {
    if (matched[i]) return matched[i]!;
    const place = known[i];
    const atPlace = samePositions && place && !used.has(place.key) ? place : null;
    if (atPlace) { used.add(atPlace.key); return isAr ? { ...atPlace, label_ar: name } : { ...atPlace, label_en: name }; }
    next += 1;
    return isAr ? { key: `area_${next}`, label_ar: name } : { key: `area_${next}`, label_ar: name, label_en: name };
  });
}
const areaLines = (areas: CommonArea[] | null | undefined, isAr: boolean) => (areas ?? []).map((a) => (isAr ? a.label_ar || a.label_en : a.label_en || a.label_ar) ?? '').join('\n');

function buildingDraft(b: BuildingPage, isAr: boolean): BuildingDraft {
  return { name_ar: b.name_ar ?? '', name_en: b.name_en ?? '', building_number: b.number ?? '', city: b.city ?? '', district: b.district ?? '',
    address: b.address ?? '', manager_user_id: b.manager_id ?? '', areas: areaLines(b.common_areas, isAr) };
}

const BUILDING_FIELD_WORDS: Record<keyof BuildingDraft, [string, string]> = {
  name_ar: ['الاسم بالعربية', 'Name in Arabic'], name_en: ['الاسم بالإنجليزية', 'Name in English'], building_number: ['رقم المبنى', 'Building number'],
  city: ['المدينة', 'City'], district: ['الحي', 'District'], address: ['العنوان', 'Address'], manager_user_id: ['المسؤول', 'Manager'], areas: ['المناطق المشتركة', 'Shared areas'],
};
const UNIT_FIELD_WORDS: Record<keyof OwnUnitDraft, [string, string]> = {
  label: ['اسم الوحدة', 'Unit name'], unit_number: ['رقم الوحدة', 'Unit number'], floor: ['الدور', 'Floor'], area: ['المساحة', 'Area'], bedrooms: ['الغرف', 'Bedrooms'], unit_type: ['النوع', 'Type'],
};

/**
 * Someone else saved while this form was open: the fields they changed take their new values (the person checks them),
 * the person's own other changes are kept, and the form now carries the new version. Nothing is written over unseen.
 */
/** Their changes win field by field; a text field both people changed keeps what the person wrote to restore it. */
function mergeStale<D extends object>(base: D, mine: D, theirs: D): { merged: D; changed: Array<keyof D>; lost: Lost[] } {
  const changed = (Object.keys(theirs) as Array<keyof D>).filter((k) => theirs[k] !== base[k]);
  const merged = { ...mine };
  for (const k of changed) merged[k] = theirs[k];
  const lost = changed.filter((k) => typeof mine[k] === 'string' && mine[k] !== base[k] && mine[k] !== theirs[k])
    .map((k) => ({ key: String(k), value: mine[k] as unknown as string }));
  return { merged, changed, lost };
}

interface Lost { key: string; value: string }
interface Stale { fields: string[]; lost: Lost[] }

function StaleNotice({ stale: { fields, lost }, words, onRestore }: { stale: Stale; words: Record<string, [string, string]>; onRestore: (l: Lost) => void }) {
  const t = useT();
  const isAr = useIsAr();
  return <Warn role="alert">
    <strong className="pm-props__warn-title">{t('عدّل شخص آخر هذه البيانات قبل قليل.', 'Someone else edited this a moment ago.')}</strong>
    <p>{fields.length
      ? t(`أخذت هذه الحقول قيمها الجديدة: ${fields.map((f) => words[f]?.[0] ?? f).join('، ')}. راجعها، ثم احفظ مرة أخرى.`,
        `These fields now show the new values: ${fields.map((f) => words[f]?.[1] ?? f).join(', ')}. Check them, then save again.`)
      : t('راجع القيم الجديدة، ثم احفظ مرة أخرى.', 'Check the new values, then save again.')}</p>
    {lost.length > 0 && <ul className="pm-props__lines">{lost.map((l) => <li key={l.key}>
      <span>{t(`ما كتبته في «${words[l.key]?.[0] ?? l.key}»: `, `You wrote in "${words[l.key]?.[1] ?? l.key}": `)}<bdi>{l.value || '—'}</bdi></span>{' '}
      <Button tone="quiet" onClick={() => onRestore(l)}>{isAr ? 'استعادة ما كتبته' : 'Use what I wrote'}</Button>
    </li>)}</ul>}
  </Warn>;
}

export function BuildingEditForm({ id, staff, fallbackHref, backLabel, crumbs, onSaved }: EditFrameProps) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(BuildingsApiContext);
  const pm = useContext(PmApiContext);
  const form = useStandardForm();
  const load = useLoadWith(api, (a) => a.building(id), `building-edit|${id}`);
  const { back } = useBackWithState({ fallbackHref, navigate: useNavigate(), ready: Boolean(load.data) || Boolean(load.error) });
  const [base, setBase] = useState<{ draft: BuildingDraft; building: BuildingPage } | null>(null);
  const [f, setF] = useState<BuildingDraft>(EMPTY_BUILDING);
  const [key, setKey] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [stale, setStale] = useState<Stale | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The form is filled once, with the values the page showed; a later reload never wipes what the person typed.
  useEffect(() => {
    if (load.data && !base) { const d = buildingDraft(load.data, isAr); setBase({ draft: d, building: load.data }); setF(d); }
  }, [load.data, base, isAr]);
  const set = (k: keyof BuildingDraft, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    if (k !== 'areas' && k !== 'address') setMatches(null);
    if (k === 'manager_user_id') { setNeedsConfirm(false); setConfirmed(false); }
  };
  const status: ScreenStatus = base ? (load.data?.can.edit === false ? 'no-access' : 'ready')
    : load.code === 'permission_required' || load.code === 'building_not_found' ? 'no-access' : load.error ? 'failed' : 'loading';
  const save = async (): Promise<boolean> => {
    if (busy || !base || !form.check()) return false;
    if (!f.name_ar.trim() && !f.name_en.trim()) { setFailure((x) => ({ message: t('اكتب اسم المبنى.', 'Write the building\'s name.'), attempt: (x?.attempt ?? 0) + 1 })); return false; }
    if (needsConfirm && !confirmed) return false;
    setBusy(true);
    const payload: Row = {
      id, expected_version: base.building.version, request_key: key, name_ar: f.name_ar, name_en: f.name_en, building_number: f.building_number,
      city: f.city, district: f.district, address: f.address, manager_user_id: f.manager_user_id || null,
      common_areas: areasFromLines(f.areas, base.building.common_areas, isAr),
      ...(matches ? { duplicate_reason: reason } : {}), ...(confirmed ? { confirm_no_manager: true } : {}),
    };
    try {
      await api.buildingEdit(payload);
      onSaved();
      back();
      return true;
    } catch (e) {
      const code = refusalCode(e);
      // A refused save may be sent again with a new key once the person has seen why.
      // A refusal from the database gets a new key; a lost connection keeps it, so a retry is recognised (RV-R1-04).
      if (/^[a-z_]+$/.test(code)) setKey(requestKey());
      if (code === 'stale') {
        const fresh = await api.building(id).catch(() => null);
        if (fresh) {
          const theirs = buildingDraft(fresh, isAr);
          const { merged, changed, lost } = mergeStale(base.draft, f, theirs);
          setBase({ draft: theirs, building: fresh });
          setF(merged);
          setStale({ fields: changed.map(String), lost });
          return false;
        }
      }
      if (code === 'possible_duplicate') {
        // The same search as «مبنى جديد»; one the person may not run still asks for the reason.
        setMatches(await pm.propertyMatches('building', payload).catch(() => []));
        return false;
      }
      if (code === 'unit_no_manager') { setNeedsConfirm(true); return false; }
      setFailure((x) => ({ message: pmError(e, isAr), attempt: (x?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const title = base ? t(`تعديل المبنى: ${buildingName(base.building as unknown as Row, true)}`, `Edit building: ${buildingName(base.building as unknown as Row, false)}`) : t('تعديل المبنى', 'Edit building');
  const saveButton = <Button fullWidth={narrow} busy={busy} onClick={() => { void save(); }}
    disabledReason={needsConfirm && !confirmed ? t('اختر مسؤولاً، أو ضع علامة على أن وحداته بلا مسؤول.', 'Choose a manager, or tick that its units have nobody in charge.') : undefined}>
    {t('حفظ التغييرات', 'Save changes')}</Button>;
  return <FormPage title={title} frame={{ status, backLabel, failed: { message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } } }}
    onBack={back} save={saveButton}
    breadcrumb={[...crumbs, ...(base ? [{ label: buildingName(base.building as unknown as Row, isAr), href: fallbackHref, onClick: back }] : []), { label: t('تعديل المبنى', 'Edit building') }]}
    noAccessText={t('تعديل المبنى يحتاج صلاحية تعديل بيانات المبنى.', 'Editing a building needs the permission to edit building details.')}>
    <StandardForm form={form} className="pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      {stale && <FailureInView attempt={stale.fields.length + 1}><StaleNotice stale={stale} words={BUILDING_FIELD_WORDS}
        onRestore={(l) => { setF((x) => ({ ...x, [l.key]: l.value })); setStale((x) => (x ? { ...x, lost: x.lost.filter((y) => y.key !== l.key) } : x)); }} /></FailureInView>}
      <BuildingFields f={f} set={set} staff={staff} />
      {matches && <MatchList matches={matches} reason={reason} setReason={setReason} />}
      {needsConfirm && <Warn role="status">
        <strong className="pm-props__warn-title">{t('بعض وحدات المبنى ليس لها مسؤول خاص.', 'Some of its units have no manager of their own.')}</strong>
        <p>{t('بلا مسؤول للمبنى لن يكون أحد مسؤولاً عنها.', 'With no manager for the building, nobody will be in charge of them.')}</p>
        <Tick label={t('أحفظه، وتبقى وحداته بلا مسؤول', 'Save it; its units stay with nobody in charge')} checked={confirmed} onChange={setConfirmed} />
      </Warn>}
    </StandardForm>
  </FormPage>;
}

function unitDraft(u: UnitPage): OwnUnitDraft {
  const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  return { label: s(u.own.label), unit_number: s(u.own.unit_number), floor: s(u.own.floor), area: s(u.own.area), bedrooms: s(u.own.bedrooms), unit_type: s(u.own.unit_type) };
}

export function UnitEditForm({ id, fallbackHref, backLabel, crumbs, onSaved }: Omit<EditFrameProps, 'staff'>) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(BuildingsApiContext);
  const pm = useContext(PmApiContext);
  const form = useStandardForm();
  const load = useLoadWith(api, (a) => a.unitPage(id), `unit-edit|${id}`);
  const { back } = useBackWithState({ fallbackHref, navigate: useNavigate(), ready: Boolean(load.data) || Boolean(load.error) });
  const [base, setBase] = useState<{ draft: OwnUnitDraft; unit: UnitPage } | null>(null);
  const [f, setF] = useState<OwnUnitDraft>({ label: '', unit_number: '', floor: '', area: '', bedrooms: '', unit_type: '' });
  const [key, setKey] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [stale, setStale] = useState<Stale | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    if (load.data && !base) { const d = unitDraft(load.data); setBase({ draft: d, unit: load.data }); setF(d); }
  }, [load.data, base]);
  const set = (k: keyof OwnUnitDraft, v: string) => { setF((x) => ({ ...x, [k]: v })); if (k === 'label' || k === 'unit_number') setMatches(null); };
  const linked = Boolean(base?.unit.own.inventory);
  const status: ScreenStatus = base ? (load.data?.can.edit === false ? 'no-access' : 'ready')
    : load.code === 'permission_required' || load.code === 'unit_not_found' ? 'no-access' : load.error ? 'failed' : 'loading';
  const save = async (): Promise<boolean> => {
    if (busy || !base || !form.check()) return false;
    setBusy(true);
    const payload: Row = { id, expected_version: base.unit.version, request_key: key, ...f, ...(matches ? { duplicate_reason: reason } : {}) };
    try {
      await api.unitEdit(payload);
      onSaved();
      back();
      return true;
    } catch (e) {
      const code = refusalCode(e);
      // A refusal from the database gets a new key; a lost connection keeps it, so a retry is recognised (RV-R1-04).
      if (/^[a-z_]+$/.test(code)) setKey(requestKey());
      if (code === 'stale') {
        const fresh = await api.unitPage(id).catch(() => null);
        if (fresh) {
          const theirs = unitDraft(fresh);
          const { merged, changed, lost } = mergeStale(base.draft, f, theirs);
          setBase({ draft: theirs, unit: fresh });
          setF(merged);
          setStale({ fields: changed.map(String), lost });
          return false;
        }
      }
      if (code === 'possible_duplicate') { setMatches(await pm.propertyMatches('unit', { ...payload, building_id: base.unit.own.building_id }).catch(() => [])); return false; }
      setFailure((x) => ({ message: pmError(e, isAr), attempt: (x?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const name = base?.unit.label || base?.draft.label || base?.unit.own.unit_number || '';
  const building = base?.unit.building;
  const saveButton = <Button fullWidth={narrow} busy={busy} onClick={() => { void save(); }}>{t('حفظ التغييرات', 'Save changes')}</Button>;
  return <FormPage title={name ? t(`تعديل الوحدة: ${name}`, `Edit unit: ${name}`) : t('تعديل الوحدة', 'Edit unit')}
    frame={{ status, backLabel, failed: { message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } } }}
    onBack={back} save={saveButton}
    breadcrumb={[...crumbs, ...(building ? [{ label: (isAr ? building.name : building.name_en || building.name) ?? '—', href: pmLinks.building(building.id) }] : []), { label: name || t('الوحدة', 'The unit'), href: fallbackHref, onClick: back }, { label: t('تعديل الوحدة', 'Edit unit') }]}
    noAccessText={t('تعديل الوحدة يحتاج صلاحية تعديل بيانات الوحدة.', 'Editing a unit needs the permission to edit unit details.')}>
    <StandardForm form={form} className="pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      {stale && <FailureInView attempt={stale.fields.length + 1}><StaleNotice stale={stale} words={UNIT_FIELD_WORDS}
        onRestore={(l) => { setF((x) => ({ ...x, [l.key]: l.value })); setStale((x) => (x ? { ...x, lost: x.lost.filter((y) => y.key !== l.key) } : x)); }} /></FailureInView>}
      {linked && <p className="pm-props__quiet">{t('هذه الوحدة من مخزون المطور: الحقل الفارغ يعرض قيمة المطور.', 'This unit comes from the developer\'s inventory: an empty field shows the developer\'s value.')}</p>}
      <OwnUnitFields f={f} set={set} labelRequired={!linked} />
      {matches && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    </StandardForm>
  </FormPage>;
}
