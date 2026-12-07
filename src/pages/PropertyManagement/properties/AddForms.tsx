/**
 * Adding a building or a unit (SPEC L4), opened from «الأملاك» in the same section (?add=building|unit). Before a
 * new building or a unit in no inventory is saved, the form shows what it may repeat (app_pm_property_matches);
 * adding it anyway needs a reason. A unit nobody would be in charge of is saved only once the person has seen who
 * will see it (app_pm_unit_viewers). A sold developer's unit offers its buyer in Sales as the owner. Every save
 * carries a request key, so a repeat after a dropped connection saves nothing twice. Typing is kept as a draft (L4.4).
 *
 * The look is the contract request form's (PR #51, owner brief 6 Dec 2026): titled sections with an icon, short boxes a
 * few to a row on a 12-column grid, a building's place picked from the company's geography or on the map, no
 * asterisks: a save that still needs something lists it in one pop-up (MissingFields) that jumps to each box.
 */
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, House, Info, Layers, MapPin, UserCog } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { latinDigits } from '@/components/ui/standard/format';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { MissingFields, type MissingField } from '@/components/ui/standard/MissingFields';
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
import { text, useIsAr, useT } from '../parts';
import { PmPlaceField, blankPlace, placeBody, type PlaceDraft } from '../PmPlaceField';
import '../ContractRequestEditor.css';
import {
  BuyerFields, BuyerLine, MatchList, NoManagerNotice, Pick, Warn, buildingName, buyerChoice, buyerMissing, buyerPayload, isDuplicateRefusal,
  personName, salesStatus, useLatestLoad, type BuyerChoice, type PickOption,
} from './pieces';
import { pmTypeValue } from './unitType';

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

/** A box's place on the 12-column grid; its id is where «what is missing» jumps to. */
function Cell({ span = 4, id, required = false, children }: { span?: 4 | 6 | 12; id?: string; /** A box the save needs: tinted (as #51). */ required?: boolean; children: ReactNode }) {
  return <div className="cr-cell" data-span={span} data-required={required || undefined} data-field-holder id={id}>{children}</div>;
}

/** A titled part of the form with its icon and one line saying what goes in it (as the contract request form). */
function Section({ id, icon, title, hint, children }: { id: string; icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return <section className="cr-section" aria-labelledby={`${id}-title`} id={id}>
    <header className="cr-section__head">
      <span className="cr-section__icon" aria-hidden="true">{icon}</span>
      <div className="cr-section__words"><h2 id={`${id}-title`}>{title}</h2>{hint && <p>{hint}</p>}</div>
    </header>
    {children}
  </section>;
}

/** The form page around both forms: back, title, the five states, the save at the end or fixed at the bottom (L4.3). */
function FormPage({ title, lead, frame, onBack, save, children }: { title: string; lead: string; frame: FormFrameProps; onBack: () => void; save: ReactNode; children: ReactNode }) {
  const t = useT();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const Back = backIcon(standardDirection(language));
  return <div className="pm-props pm-props--form" dir={standardDirection(language)}>
    <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{frame.backLabel}</Button></div>
    <PageTop title={title} phone={narrow} />
    <p className="pm-props__lead"><Info aria-hidden="true" /><span>{lead}</span></p>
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

interface BuildingDraft { name_ar: string; name_en: string; building_number: string; place: PlaceDraft; address: string; manager_user_id: string; areas: string }
const EMPTY_BUILDING: BuildingDraft = { name_ar: '', name_en: '', building_number: '', place: blankPlace(), address: '', manager_user_id: '', areas: '' };

export function BuildingForm(frame: FormFrameProps) {
  const t = useT();
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const { back } = useBackWithState({ fallbackHref: frame.fallbackHref, navigate: useNavigate(), ready: frame.status !== 'loading' });
  // The place is picked now (country → district and a pin), so the draft is kept under a new name.
  const [f, setF, clearDraft] = useDraft<BuildingDraft>('pm-building-new-v3', EMPTY_BUILDING);
  // One key for what this form adds: a repeat after a dropped connection returns the first save.
  const [key] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [missing, setMissing] = useState<MissingField[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const place = f.place ?? blankPlace();
  // A change to what is being added is searched again.
  const set = <K extends keyof BuildingDraft>(k: K, v: BuildingDraft[K]) => { setF((x) => ({ ...x, [k]: v })); if (k !== 'areas' && k !== 'address') setMatches(null); };
  // Shared areas: one per line, its name; the key is made from the line's position.
  const areas = () => (f.areas ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((name, i) => ({ key: `area_${i + 1}`, label_ar: name, label_en: name }));
  const noName = !f.name_ar.trim() && !f.name_en.trim();
  // «Go to the first one» flags the Arabic cell until it is typed in; an English name answers it too, so it clears then.
  useEffect(() => { if (!noName) document.getElementById('pm-building-name-cell')?.removeAttribute('data-flagged'); }, [noName]);
  const save = async (): Promise<boolean> => {
    setTried(true);
    const valid = form.check();
    // No asterisks: what is still needed is listed in one pop-up that jumps to its box (as the contract request form).
    if (noName) { setMissing([{ id: 'pm-building-name-cell', label: t('اسم المبنى بالعربية أو بالإنجليزية', 'The building\'s name, in Arabic or English') }]); return false; }
    if (busy || !valid) return false;
    setBusy(true);
    try {
      const payload: Row = {
        name_ar: f.name_ar.trim(), name_en: f.name_en.trim(), building_number: f.building_number.trim(), ...placeBody(place), address: f.address.trim(),
        manager_user_id: f.manager_user_id || null, common_areas: areas(), request_key: key,
      };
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
  const box = (k: 'name_ar' | 'name_en' | 'building_number', label: string, error?: string, hint?: string) => <TextField id={`pm-building-${k}`} label={label} value={f[k]} onChange={(v) => set(k, v)} error={error} hint={hint}
    dir={k === 'building_number' ? 'ltr' : 'auto'} maxLength={k === 'building_number' ? 40 : 160} />;
  return <FormPage title={t('مبنى جديد', 'New building')} frame={frame} onBack={back} save={saveButton}
    lead={t('يُحفظ المبنى أيضاً في المشاريع والمخزون مشروعاً خاصاً به، ووحداته «مُدارة، ليست للبيع».', 'The building is also saved in Projects & Inventory as its own project, and its units as “Managed, not for sale”.')}>
    <StandardForm form={form} className="cr-form pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      <Section id="pm-building-who" icon={<Building2 />} title={t('المبنى', 'The building')} hint={t('اسمه بلغة واحدة على الأقل، ورقمه إن وُجد.', 'Its name in at least one language, and its number if it has one.')}>
        <div className="cr-grid">
          {/* One name is enough, in either language: the Arabic box is tinted and says so; its error goes once either is typed. */}
          <Cell span={4} id="pm-building-name-cell" required={noName}>{box('name_ar', t('الاسم بالعربية', 'Name in Arabic'), tried && noName ? t('اكتب اسم المبنى.', 'Write the building\'s name.') : undefined,
            t('أو بالإنجليزية؛ يكفي أحدهما', 'Or in English; one is enough'))}</Cell>
          <Cell span={4}>{box('name_en', t('الاسم بالإنجليزية', 'Name in English'))}</Cell>
          <Cell span={4}>{box('building_number', t('رقم المبنى', 'Building number'))}</Cell>
        </div>
      </Section>
      <Section id="pm-building-place" icon={<MapPin />} title={t('الموقع', 'Where it is')} hint={t('اختر المدينة والحي من القائمة أو ضع الدبوس على الخريطة.', 'Pick the city and district from the list, or drop the pin on the map.')}>
        <PmPlaceField idPrefix="pm-building" value={place} address={f.address}
          onChange={(next, address) => { setF((x) => ({ ...x, place: next, ...(address !== undefined ? { address } : {}) })); setMatches(null); }}
          onAddress={(address) => set('address', address)} />
      </Section>
      <Section id="pm-building-run" icon={<UserCog />} title={t('الإدارة', 'Who runs it')} hint={t('مسؤول المبنى يُعرض لكل وحدة فيه لا مسؤول لها.', 'The building\'s manager stands for every unit in it that has none.')}>
        <Pick label={t('المسؤول', 'Manager')} options={staffOptions} value={f.manager_user_id || NONE} onChange={(v) => set('manager_user_id', v === NONE ? '' : v)} recentKey="pm-building-manager" />
        <TextField textarea rows={3} label={t('المناطق المشتركة (سطر لكل منطقة)', 'Shared areas (one per line)')} value={f.areas} onChange={(v) => set('areas', v)} />
      </Section>
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    </StandardForm>
    <MissingFields items={missing} onClose={() => setMissing([])} />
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
  const [missing, setMissing] = useState<MissingField[]>([]);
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
    // No asterisks: what is still needed is listed in one pop-up that jumps to its box (as the contract request form).
    const gaps: MissingField[] = [
      ...(noUnit ? [{ id: 'pm-unit-pick-cell', label: t('وحدة المطور', 'The developer\'s unit') }] : []),
      ...(mode === 'own' && !f.label.trim() ? [{ id: 'pm-unit-label-cell', label: t('اسم الوحدة', 'Unit name') }] : []),
    ];
    if (gaps.length) { setMissing(gaps); return false; }
    if (busy || !valid || noUnit || (offer && addBuyer && buyerMissing(offer, buyerValue))) return false;
    setBusy(true);
    try {
      const payload: Row = { building_id: f.building_id || null, manager_user_id: f.manager_user_id || null, request_key: key };
      if (mode === 'inventory') payload.inventory_unit_id = f.inventory_unit_id;
      else Object.assign(payload, { label: f.label.trim(), unit_number: f.unit_number.trim(), floor: latinDigits(f.floor.trim()), area: pmNumberText(f.area), bedrooms: pmNumberText(f.bedrooms), unit_type: f.unit_type.trim() });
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
  const box = (k: keyof UnitDraft, label: string, extra: { required?: boolean } = {}) => <TextField id={`pm-unit-${k}`} label={label} value={String(f[k])} onChange={(v) => set(k, v)}
    validate={extra.required ? (v) => (v.trim() ? undefined : t('اكتب اسم الوحدة.', 'Write the unit\'s name.')) : undefined} />;
  // Area and bedrooms are numbers (Arabic digits too, saved as Latin): the database refuses anything else (unit_facts).
  const areaWrong = (v: string) => { const n = pmNumberText(v); return Boolean(n) && !(Number(n) > 0 && Number(n) <= 99999999); };
  const bedroomsWrong = (v: string) => { const n = pmNumberText(v); return Boolean(n) && !(/^\d+$/.test(n) && Number(n) <= 50); };
  const numberBox = (k: 'area' | 'bedrooms', label: string) => <TextField id={`pm-unit-${k}`} label={label} value={f[k]} onChange={(v) => set(k, v)}
    inputMode={k === 'area' ? 'decimal' : 'numeric'} dir="ltr"
    validate={(v) => (k === 'area' ? (areaWrong(v) ? t('اكتب المساحة رقماً أكبر من صفر.', 'Write the area as a number above 0.') : undefined)
      : bedroomsWrong(v) ? t('اكتب عدد الغرف رقماً صحيحاً من 0 إلى 50.', 'Write the bedrooms as a whole number from 0 to 50.') : undefined)} />;
  // The same unit types as a contract request, shown in the screen's language; another type can be written. The saved
  // value is the Arabic word in either language, the value Projects & Inventory's Unit Type list stores (pmTypeValue).
  const typeOptions = [...UNIT_TYPES.map(([ar, en]) => ({ value: pmTypeValue(ar), label: isAr ? ar : en })),
    ...(f.unit_type.trim() && !UNIT_TYPES.some(([ar]) => pmTypeValue(ar) === f.unit_type.trim()) ? [{ value: f.unit_type.trim(), label: f.unit_type.trim() }] : [])];
  return <FormPage title={t('وحدة جديدة', 'New unit')} frame={frame} onBack={back} save={saveButton}
    lead={/* Buildings added before #56 have no P&I project (no backfill), so their new units stay in PM only. */
      t('تُحفظ الوحدة أيضاً في المشاريع والمخزون بحالة «مُدارة، ليست للبيع»، فلا تعرضها المبيعات، إن لم يكن لها مبنى أو كان مبناها هناك.',
        'The unit is also saved in Projects & Inventory as “Managed, not for sale”, so Sales never offers it, when it has no building or its building is there.')}>
    <StandardForm form={form} className="cr-form pm-props__form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView attempt={failure.attempt}><FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} /></FailureInView>}
      <Section id="pm-unit-kind" icon={<Layers />} title={t('نوع الوحدة', 'Kind of unit')} hint={t('وحدة من مخزون مطوّر تُختار منه، أو وحدة خارجه تُكتب تفاصيلها.', 'A developer\'s unit is picked from their inventory; a unit in no inventory is typed in.')}>
        <ChoiceCards label={t('نوع الوحدة', 'Kind of unit')} value={mode} onChange={(v) => setMode(v === 'own' ? 'own' : 'inventory')}
          options={[{ value: 'inventory', label: t('وحدة من مخزون المطور', 'A developer\'s unit') }, { value: 'own', label: t('وحدة خارج المخزون', 'A unit in no inventory') }]} />
      </Section>
      <Section id="pm-unit-what" icon={<House />} title={mode === 'inventory' ? t('وحدة المطور', 'The developer\'s unit') : t('الوحدة', 'The unit')}
        hint={mode === 'inventory' ? t('ابحث برمز الوحدة أو اسم المشروع.', 'Search by the unit\'s code or the project\'s name.') : t('الاسم وحده يكفي للحفظ؛ الباقي يُكمل لاحقاً.', 'The name alone is enough to save; the rest can follow.')}>
        {mode === 'inventory' ? <>
          <div className="cr-grid"><Cell span={12} id="pm-unit-pick-cell" required>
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
          </Cell></div>
          {buyer.data?.found && <Warn>
            {!buyer.data.visible ? <p>{t('المشتري مسجّل في المبيعات وليس من عملائك؛ بعد الحفظ اطلب إضافته مالكاً ممن يرى هذا العميل في المبيعات ويسجّل الملكية.', 'The buyer is recorded in Sales but is not one of your clients; after saving, ask someone who sees this client in Sales and records owners to add them.')}</p>
              : <><BuyerLine buyer={buyer.data} />
                {offer ? <>
                  <Tick label={t('إضافة المشتري مالكاً عند الحفظ', 'Add the buyer as owner when saving')} checked={addBuyer} onChange={setAddBuyer} />
                  {addBuyer && <BuyerFields buyer={offer} value={buyerValue} onChange={setChoice} showMissing={tried} />}
                </> : buyer.data.owner ? <p>{t('مسجّل مالكاً لهذه الوحدة.', 'Already recorded as this unit\'s owner.')}</p>
                  : <p>{t('إضافة شخص جديد تحتاج صلاحية إضافة الأشخاص وتسجيل الملكية.', 'Adding a new person needs the permissions to add people and record ownership.')}</p>}</>}
          </Warn>}
        </> : <div className="cr-grid">
          <Cell span={4} id="pm-unit-label-cell" required>{box('label', t('اسم الوحدة', 'Unit name'), { required: true })}</Cell>
          <Cell span={4}>{box('unit_number', t('رقم الوحدة', 'Unit number'))}</Cell>
          <Cell span={4}><SearchPicker noRecent label={t('النوع', 'Type')} value={f.unit_type} options={typeOptions} onChange={(v) => set('unit_type', v)}
            onCreate={(label) => { set('unit_type', label.trim()); return { value: label.trim(), label: label.trim() }; }} /></Cell>
          <Cell span={4}>{box('floor', t('الدور', 'Floor'))}</Cell>
          <Cell span={4}>{numberBox('area', t('المساحة م²', 'Area m²'))}</Cell>
          <Cell span={4}>{numberBox('bedrooms', t('الغرف', 'Bedrooms'))}</Cell>
        </div>}
      </Section>
      <Section id="pm-unit-where" icon={<UserCog />} title={t('المبنى والمسؤول', 'Building and who is in charge')} hint={t('بلا مسؤول هنا يكون مسؤول المبنى هو المسؤول.', 'With no manager here, the building\'s manager is in charge.')}>
        <Pick label={t('المبنى', 'Building')} options={buildingOptions} value={f.building_id || NONE} onChange={(v) => set('building_id', v === NONE ? '' : v)} recentKey="pm-unit-building" />
        <Pick label={t('المسؤول', 'Manager')} options={managerOptions} value={f.manager_user_id || NONE} onChange={(v) => set('manager_user_id', v === NONE ? '' : v)} recentKey="pm-unit-manager" />
      </Section>
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
      {viewers && !inCharge && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
    </StandardForm>
    <MissingFields items={missing} onClose={() => setMissing([])} />
  </FormPage>;
}
