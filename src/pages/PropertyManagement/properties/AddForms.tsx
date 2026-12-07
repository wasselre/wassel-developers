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
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useDraft } from '@/components/ui/standard/useDraft';
import { PmApiContext, requestKey, type Person, type PropertyMatch, type Row, type UnitViewers } from '@/lib/propertyManagement/api';
import { pmError } from '@/lib/propertyManagement/labels';
import { pmNumberText } from '../agreementDesign';
import { UNIT_TYPES } from '../contractRequestWords';
import { pmTypeValue } from './unitType';
import { text, useIsAr, useT } from '../parts';
import { PmPlaceField, blankPlace, placeBody, type PlaceDraft } from '../PmPlaceField';
import '../ContractRequestEditor.css';
import {
  BuyerFields, BuyerLine, MatchList, NoManagerNotice, Pick, Warn, buildingName, buyerChoice, buyerMissing, buyerPayload, isDuplicateRefusal,
  personName, salesStatus, useLatestLoad, type BuyerChoice, type PickOption,
} from './pieces';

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
function FormPage({ title, frame, onBack, save, children }: { title: string; frame: FormFrameProps; onBack: () => void; save: ReactNode; children: ReactNode }) {
  const t = useT();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const Back = backIcon(standardDirection(language));
  return <div className="pm-props pm-props--form" dir={standardDirection(language)}>
    <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{frame.backLabel}</Button></div>
    <PageTop title={title} phone={narrow} />
    <ScreenState status={frame.status} loading={{ variant: 'form', label: t('جارٍ التحميل…', 'Loading…') }}
      failed={{ message: frame.failed.message, onRetry: frame.failed.onRetry }}
      noAccess={{ message: t('إضافة المباني والوحدات تحتاج صلاحية إدارة الأملاك.', 'Adding buildings and units needs the permission to manage properties.') }}>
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

// The place is the same box and map as a contract request's building (PmPlaceField): country → region → city →
// district from the company's reference geography, the street address, and a pin that pm_building_save keeps.
interface BuildingDraft { name_ar: string; name_en: string; building_number: string; place: PlaceDraft; address: string; manager_user_id: string; areas: string }
const EMPTY_BUILDING: BuildingDraft = { name_ar: '', name_en: '', building_number: '', place: blankPlace(), address: '', manager_user_id: '', areas: '' };

export function BuildingForm(frame: FormFrameProps) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const { back } = useBackWithState({ fallbackHref: frame.fallbackHref, navigate: useNavigate(), ready: frame.status !== 'loading' });
  // A new key: a draft kept under the old one has typed City and District boxes instead of a place.
  const [f, setF, clearDraft] = useDraft<BuildingDraft>('pm-building-new-2', EMPTY_BUILDING);
  // One key for what this form adds: a repeat after a dropped connection returns the first save.
  const [key] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // A change to what is being added is searched again.
  const set = (k: Exclude<keyof BuildingDraft, 'place'>, v: string) => { setF((x) => ({ ...x, [k]: v })); if (k !== 'areas' && k !== 'address') setMatches(null); };
  const setPlace = (place: PlaceDraft, address?: string) => { setF((x) => ({ ...x, place, ...(address !== undefined ? { address } : {}) })); setMatches(null); };
  // Shared areas: one per line, its name; the key is made from the line's position.
  const areas = () => (f.areas ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((name, i) => ({ key: `area_${i + 1}`, label_ar: name, label_en: name }));
  const save = async (): Promise<boolean> => {
    if (busy || !form.check()) return false;
    setBusy(true);
    try {
      const payload: Row = { name_ar: f.name_ar.trim(), name_en: f.name_en.trim(), building_number: f.building_number.trim(), address: f.address.trim(),
        ...placeBody(f.place), manager_user_id: f.manager_user_id || null, common_areas: areas(), request_key: key };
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
  const staffOptions: PickOption[] = [{ value: NONE, label: t('بلا مسؤول', 'No manager') }, ...frame.staff.map((s) => ({ value: s.id, label: personName(s, isAr) }))];
  const saveButton = <Button fullWidth={narrow} busy={busy} onClick={() => { void save(); }}>{matches?.length ? t('حفظه مبنىً جديداً', 'Save it as a new building') : t('حفظ المبنى', 'Save the building')}</Button>;
  // One name is enough, in either language; with neither, the Arabic box says so (the database refuses building_name).
  const named = Boolean(f.name_ar.trim() || f.name_en.trim());
  // The Arabic box keeps its last error until it is left; a new English name starts it afresh (keyed), so the error goes.
  const box = (k: 'name_ar' | 'name_en' | 'building_number', label: string, nameBox = false) => <TextField key={nameBox ? `name_ar_${Boolean(f.name_en.trim())}` : k} label={label} value={f[k]} onChange={(v) => set(k, v)}
    dir={k === 'building_number' ? 'ltr' : 'auto'} maxLength={k === 'building_number' ? 40 : 160}
    hint={k === 'name_ar' ? t('بالعربية أو الإنجليزية، يكفي أحدهما', 'In Arabic or English; one is enough') : undefined}
    validate={nameBox ? (v) => (v.trim() || named ? undefined : t('اكتب اسم المبنى.', 'Write the building\'s name.')) : undefined} />;
  return <FormPage title={t('مبنى جديد', 'New building')} frame={frame} onBack={back} save={saveButton}>
    <StandardForm form={form} className="pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      <FormRow>{box('name_ar', t('الاسم بالعربية', 'Name in Arabic'), true)}{box('name_en', t('الاسم بالإنجليزية', 'Name in English'))}</FormRow>
      <FormRow>{box('building_number', t('رقم المبنى', 'Building number'))}</FormRow>
      <div className="cr-grid pm-props__place"><PmPlaceField idPrefix="pm-building-new" value={f.place} address={f.address} onChange={setPlace} onAddress={(v) => set('address', v)} /></div>
      <Pick label={t('المسؤول', 'Manager')} options={staffOptions} value={f.manager_user_id || NONE} onChange={(v) => set('manager_user_id', v === NONE ? '' : v)} recentKey="pm-building-manager" />
      <TextField textarea rows={3} label={t('المناطق المشتركة (سطر لكل منطقة)', 'Shared areas (one per line)')} value={f.areas} onChange={(v) => set('areas', v)} />
      {/* Owner rule, 6 Dec 2026: buildings and units live in Projects & Inventory; this one becomes its own project there. */}
      <p className="standard-field__hint">{t('يُحفظ المبنى أيضاً في المشاريع والمخزون مشروعاً خاصاً به، ووحداته «مُدارة، ليست للبيع».',
        'The building is also saved in Projects & Inventory as its own project, and its units as “Managed, not for sale”.')}</p>
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    </StandardForm>
  </FormPage>;
}

interface UnitDraft { mode: 'inventory' | 'own'; inventory_unit_id: string; inventory_label: string; label: string; unit_number: string; building_id: string; floor: string; area: string; bedrooms: string; unit_type: string; manager_user_id: string }
const EMPTY_UNIT: UnitDraft = { mode: 'inventory', inventory_unit_id: '', inventory_label: '', label: '', unit_number: '', building_id: '', floor: '', area: '', bedrooms: '', unit_type: '', manager_user_id: '' };

export function UnitForm({ canOwnership, ...frame }: FormFrameProps & { canOwnership: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const { back } = useBackWithState({ fallbackHref: frame.fallbackHref, navigate: useNavigate(), ready: frame.status !== 'loading' });
  const [f, setF, clearDraft] = useDraft<UnitDraft>('pm-unit-new', EMPTY_UNIT);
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
      // Arabic digits and separators become the plain number the database reads (pm_num).
      else Object.assign(payload, { label: f.label.trim(), unit_number: f.unit_number.trim(), floor: f.floor.trim(), area: pmNumberText(f.area), bedrooms: pmNumberText(f.bedrooms), unit_type: f.unit_type.trim() });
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
  // The checks pm_unit_save makes (unit_facts), told before saving: an area above 0, whole bedrooms from 0 to 50.
  const areaWrong = (v: string) => { const n = Number(pmNumberText(v)); return v.trim() !== '' && (!Number.isFinite(n) || n <= 0 || n > 99999999); };
  const bedroomsWrong = (v: string) => { const n = Number(pmNumberText(v)); return v.trim() !== '' && (!Number.isInteger(n) || n < 0 || n > 50); };
  const numberBox = (k: 'area' | 'bedrooms', label: string) => <TextField label={label} value={f[k]} onChange={(v) => set(k, v)} inputMode={k === 'area' ? 'decimal' : 'numeric'} dir="ltr"
    validate={(v) => (k === 'area' ? (areaWrong(v) ? t('اكتب المساحة رقماً أكبر من صفر.', 'Write the area as a number above 0.') : undefined)
      : bedroomsWrong(v) ? t('اكتب عدد الغرف رقماً صحيحاً من 0 إلى 50.', 'Write the bedrooms as a whole number from 0 to 50.') : undefined)} />;
  // The same unit types as a contract request, shown in the screen's language; another type can be written. The saved
  // value is the Arabic word in either language, the value Projects & Inventory's Unit Type list stores (pmTypeValue).
  const typeOptions = [...UNIT_TYPES.map(([ar, en]) => ({ value: pmTypeValue(ar), label: isAr ? ar : en })),
    ...(f.unit_type.trim() && !UNIT_TYPES.some(([ar]) => pmTypeValue(ar) === f.unit_type.trim()) ? [{ value: f.unit_type.trim(), label: f.unit_type.trim() }] : [])];
  const box = (k: keyof UnitDraft, label: string, required = false) => <TextField label={label} value={String(f[k])} onChange={(v) => set(k, v)} required={required}
    validate={required ? (v) => (v.trim() ? undefined : t('اكتب اسم الوحدة.', 'Write the unit\'s name.')) : undefined} />;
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
        <FormRow>{box('label', t('اسم الوحدة', 'Unit name'), true)}{box('unit_number', t('رقم الوحدة', 'Unit number'))}</FormRow>
        <FormRow>{box('floor', t('الدور', 'Floor'))}{numberBox('area', t('المساحة م²', 'Area m²'))}</FormRow>
        <FormRow>{numberBox('bedrooms', t('الغرف', 'Bedrooms'))}
          <SearchPicker noRecent label={t('النوع', 'Type')} value={f.unit_type} options={typeOptions} onChange={(v) => set('unit_type', v)}
            onCreate={(label) => { set('unit_type', label.trim()); return { value: label.trim(), label: label.trim() }; }} /></FormRow>
        {/* Buildings added before this change have no P&I project (no backfill), so their new units stay in PM only. */}
        <p className="standard-field__hint">{t('تُحفظ الوحدة أيضاً في المشاريع والمخزون بحالة «مُدارة، ليست للبيع»، فلا تعرضها المبيعات، إن لم يكن لها مبنى أو كان مبناها هناك.',
          'The unit is also saved in Projects & Inventory as “Managed, not for sale”, so Sales never offers it, when it has no building or its building is there.')}</p>
      </>}
      <Pick label={t('المبنى', 'Building')} options={buildingOptions} value={f.building_id || NONE} onChange={(v) => set('building_id', v === NONE ? '' : v)} recentKey="pm-unit-building" />
      <Pick label={t('المسؤول', 'Manager')} options={managerOptions} value={f.manager_user_id || NONE} onChange={(v) => set('manager_user_id', v === NONE ? '' : v)} recentKey="pm-unit-manager" />
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
      {viewers && !inCharge && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
    </StandardForm>
  </FormPage>;
}
