/**
 * One managed unit as a record page (SPEC L2), opened from «الأملاك» in the same section (?unit=<id>): who and what it
 * is with its four states, the next step with its one main button, then its details, who is in charge, its states,
 * its owners and its change history. Every change is the same database call the old panel made (app_pm_unit,
 * app_pm_property); the database names what blocks a change, and its refusal is shown in the person's words.
 *
 * Buildings first (prototype 2, changes 2 and 4): a breadcrumb (الأملاك › the building › the unit), «تعديل الوحدة» (the
 * same form as a new unit, filled in), the current lease with its tenant and payments, open maintenance, and every name
 * a link to its page for whoever may open it (app_pm_unit_page). A vacant unit with no lease offers «إنشاء عقد لهذه
 * الوحدة», Leasing's own request form behind its own permission.
 */
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { History, UserCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { useCanAccessPage } from '@/hooks/usePermission';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { amountOnly, latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { StatusChip } from '@/components/ui/standard/Chips';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures, withOpen, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { openKeepingPlace, useBackWithState } from '@/components/ui/standard/useBackWithState';
import { money, number } from '@/components/ui/standard/format';
import { PmMoneyField } from '../PmMoneyField';
import { leaseMoneyValid } from '../leaseDesign';
import { PmApiContext, requestKey, type Person, type PropertyMatch, type Row, type SoldBuyer, type UnitDetail, type UnitViewers } from '@/lib/propertyManagement/api';
import { ALERTS, BLOCKERS, KEYS, READINESS, pmError, storedText, word } from '@/lib/propertyManagement/labels';
import { riyadhToday, text, useIsAr, useT } from '../parts';
import { EJAR_DETAILS_INTRO, EjarDetailsTask } from '../EjarDetailsTask';
import { UnitPartsStrip } from '@/components/units/UnitPartsStrip';
import { RecordPapers } from '../EjarDetailsPapers';
import { usePlaceOpen } from '../placeLinks';
import { useHas } from '@/lib/access/useAccess';
import {
  BuyerFields, BuyerLine, Card, DIMENSIONS, HistoryList, MatchList, NoManagerNotice, Pick, StateChip, Warn, buildingName, buyerChoice, buyerMissing, buyerPayload,
  RecordLink, cleanShare, dayWords, isDuplicateRefusal, roundShare, shareIsValid, personName, salesStatus, stateTone, useBackWords, useCameFrom, useReturnCrumb, useLatestLoad, useLoadWith, useOpenRecord, useRecordAccess, useRecordBack,
  type BuyerChoice, type PickOption,
} from './pieces';
import { BuildingsApiContext, pmLinks, type UnitPage } from './buildingsApi';
import { useSavedFlag } from './BuildingRecord';
import { PropsHeader, type HeadAction } from './PropsHeader';
import type { PageTag } from '@/components/ui/standard/PageTop';
import { moneyHiddenText } from './BuildingsList';

const NONE = '-';

export interface Step { key: string; field: 'occupancy' | 'keys_with' | 'readiness' | 'marketing'; value: string; label: string; reason: boolean }
type Sheet =
  | { kind: 'reason'; step: Step }
  | { kind: 'occupancy'; choices: Step[] }
  | { kind: 'assign' }
  | { kind: 'owner' }
  | { kind: 'buyer' }
  | { kind: 'end'; ownership: Row };
interface Failure { message: string; attempt: number }
interface StepFailure extends Failure { step: Step }

export type GoSection = 'leasing' | 'maintenance' | 'agreements';
export interface UnitNext {
  key: string;
  kind: 'assign' | 'buyer' | 'owner' | 'occupancy' | 'step' | 'blocked';
  step?: Step;
  label: string;
  why: string;
  /** A blocked step: the section whose work unblocks it (no main button then). */
  go?: GoSection;
}

/** Where the work that clears a blocker is done (pm_state_blockers' codes). */
const GO_FOR: Record<string, GoSection> = {
  move_out_open: 'leasing', move_out_inspection_missing: 'leasing', lease_running: 'leasing', lease_active: 'leasing',
  repair_open: 'maintenance', no_agreement: 'agreements', no_marketing_authority: 'agreements',
};

/**
 * The steps this person may take on a unit, each hidden when the unit is already there (as the old panel), and the one
 * next step (L2.2). A step is offered as next only when the database names nothing that blocks it, in the order a
 * unit needs it: someone in charge, the Sales buyer as owner, an owner, its occupancy, ready (or the keys when they are
 * all that stops ready), approve, publish. An occupied unit is not asked to be ready or published. When only blocked
 * steps remain, the first one says what blocks it and where that is done, with no main button.
 */
export function unitPlan(d: UnitDetail, isAr: boolean, buyerOffer = false): { steps: Step[]; next: UnitNext | null } {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const can = d.can;
  const all: Array<Step & { show: boolean }> = [
    { key: 'occupancy:vacant', field: 'occupancy', value: 'vacant', label: t('شاغرة', 'Vacant'), reason: true, show: Boolean(can.states) && d.occupancy !== 'vacant' },
    { key: 'occupancy:occupied', field: 'occupancy', value: 'occupied', label: t('مشغولة', 'Occupied'), reason: true, show: Boolean(can.states) && d.occupancy !== 'occupied' },
    { key: 'keys_with:office', field: 'keys_with', value: 'office', label: t('المفاتيح لدى المكتب', 'Keys with the office'), reason: true, show: Boolean(can.states) && d.keys_with !== 'office' },
    { key: 'readiness:ready', field: 'readiness', value: 'ready', label: t('جاهزة', 'Ready'), reason: true, show: Boolean(can.states) && d.readiness !== 'ready' },
    { key: 'readiness:repair', field: 'readiness', value: 'repair', label: t('تحتاج صيانة', 'Needs repair'), reason: true, show: Boolean(can.states) && d.readiness !== 'repair' },
    { key: 'readiness:blocked', field: 'readiness', value: 'blocked', label: t('موقوفة', 'Blocked'), reason: true, show: Boolean(can.states) && d.readiness !== 'blocked' },
    { key: 'marketing:approved', field: 'marketing', value: 'approved', label: t('اعتماد للتسويق', 'Approve for marketing'), reason: false, show: Boolean(can.marketing) && ['not_authorised', 'withdrawn'].includes(d.marketing) },
    { key: 'marketing:published', field: 'marketing', value: 'published', label: t('نشر', 'Publish'), reason: false, show: Boolean(can.marketing) && ['approved', 'paused'].includes(d.marketing) },
    { key: 'marketing:paused', field: 'marketing', value: 'paused', label: t('إيقاف مؤقت', 'Pause'), reason: true, show: Boolean(can.marketing) && d.marketing === 'published' },
    { key: 'marketing:withdrawn', field: 'marketing', value: 'withdrawn', label: t('سحب', 'Withdraw'), reason: true, show: Boolean(can.marketing) && !['not_authorised', 'withdrawn'].includes(d.marketing) },
  ];
  const steps: Step[] = all.filter((s) => s.show).map(({ show: _show, ...s }) => s);
  const find = (key: string) => steps.find((s) => s.key === key);
  const blockerWords = (k: 'ready' | 'approve' | 'publish') => d.blockers[k].map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ');
  const blockedBy = (k: 'ready' | 'approve' | 'publish', title: string): UnitNext => ({
    key: `blocked:${k}`, kind: 'blocked', label: '', why: `${title}: ${blockerWords(k)}`, go: d.blockers[k].map((b) => GO_FOR[b]).find(Boolean),
  });
  const occupied = d.occupancy === 'occupied';
  const ready = find('readiness:ready');
  const keys = find('keys_with:office');
  const approve = find('marketing:approved');
  const publish = find('marketing:published');
  const blocked: UnitNext[] = [];
  const pick = (): UnitNext | null => {
    if (can.manage && d.alerts.includes('no_manager')) return { key: 'assign', kind: 'assign', label: t('تعيين المسؤول', 'Set who is in charge'), why: t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.') };
    if (can.ownership && buyerOffer) return { key: 'buyer', kind: 'buyer', label: t('إضافة المشتري مالكاً', 'Add the buyer as owner'), why: t('بيعت الوحدة، ومشتريها في المبيعات لم يُسجّل مالكاً بعد.', 'The unit is sold, and its buyer in Sales is not recorded as its owner yet.') };
    if (can.ownership && d.owners.length === 0) return { key: 'owner', kind: 'owner', label: t('إضافة حصة ملكية', 'Add an ownership share'), why: t('لم يُسجّل مالك لهذه الوحدة.', 'No owner is recorded for this unit.') };
    if (can.states && d.occupancy === 'unknown') return { key: 'occupancy', kind: 'occupancy', label: t('تسجيل الإشغال', 'Record the occupancy'), why: t('الإشغال غير معروف: سجّل هل الوحدة شاغرة أم مشغولة.', 'The occupancy is unknown: record whether the unit is vacant or occupied.') };
    if (ready) {
      const moveOut = d.blockers.ready.some((b) => b === 'move_out_open' || b === 'move_out_inspection_missing');
      if (!occupied && d.blockers.ready.length === 0) return { key: ready.key, kind: 'step', step: ready, label: t('تسجيلها جاهزة', 'Mark it ready'), why: `${t('الجاهزية الآن', 'Readiness now')}: ${word(READINESS, d.readiness, isAr)}` };
      // A vacant unit whose keys are not back: recording them is a step the database takes; anything else that stops
      // ready is linked to where it is done.
      if (!occupied && keys && d.blockers.ready.includes('keys_not_returned')) {
        return { key: keys.key, kind: 'step', step: keys, label: t('تسجيل المفاتيح لدى المكتب', 'Record the keys with the office'),
          why: `${t('ما يمنع الجاهزية', 'What stops "ready"')}: ${blockerWords('ready')}`, go: d.blockers.ready.map((b) => GO_FOR[b]).find(Boolean) };
      }
      // An occupied unit is let as usual and needs nothing, unless its tenant's move-out is still open.
      if (d.blockers.ready.length > 0 && (!occupied || moveOut)) blocked.push(blockedBy('ready', t('ما يمنع الجاهزية', 'What stops "ready"')));
    }
    // A let unit is not put forward for marketing as its next step (the state buttons still offer it).
    if (approve && !occupied) {
      if (d.blockers.approve.length === 0) return { key: approve.key, kind: 'step', step: approve, label: approve.label, why: t('الوحدة غير معتمدة للتسويق.', 'The unit is not approved for marketing.') };
      blocked.push(blockedBy('approve', t('ما يمنع الاعتماد', 'What stops approval')));
    }
    if (publish && !occupied) {
      if (d.blockers.publish.length === 0) return { key: publish.key, kind: 'step', step: publish, label: publish.label, why: t('الوحدة معتمدة للتسويق ولم تُنشر بعد.', 'The unit is approved for marketing and not published yet.') };
      blocked.push(blockedBy('publish', t('ما يمنع النشر', 'What stops publishing')));
    }
    return blocked[0] ?? null;
  };
  return { steps, next: pick() };
}

const GO_PAGES: Record<GoSection, { page: string; ar: string; en: string }> = {
  leasing: { page: 'pm_leasing', ar: 'التأجير والعقود', en: 'Leasing' },
  maintenance: { page: 'pm_maintenance', ar: 'الصيانة', en: 'Repairs' },
  // Agreements left the section bar (places, 2026-12-06): a unit with no agreement opens «اتفاقية جديدة» over this page.
  agreements: { page: 'pm_agreements', ar: 'اتفاقية جديدة', en: 'New agreement' },
};

/** «اتفاقية جديدة» from a unit starts with this unit, and with its owner when it has exactly one. */
function agreementStart(d: UnitDetail): { owner?: string; ownerLabel?: string; units: { id: string; label: string }[] } {
  const only = d.owners.length === 1 ? d.owners[0] : null, units = [{ id: d.id, label: d.label }];
  return only ? { owner: only.party_id, ownerLabel: only.name ?? '', units } : { units };
}

export default function UnitRecord({ id, buildings, staff, fallbackHref, backLabel, onChanged, notice, saved = false, onEdit }: {
  id: string; buildings: Row[]; staff: Person[]; fallbackHref: string; backLabel: string; onChanged: () => void;
  /** A message left by the add form that opened this unit (a unit saved without its owner). */
  notice?: ReactNode;
  /** The edit form has just saved this unit: «تعديل الوحدة» says «حُفظ» for a moment (P5.1). */
  saved?: boolean;
  /** Opens «تعديل الوحدة». */
  onEdit?: () => void;
}) {
  const isAr = useIsAr();
  const t = useT();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const unit = useLatestLoad((a) => a.unit(id), id);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  // The Ejar details page of this unit or of its building (EjarDetailsTask), over this record.
  const [ejar, setEjar] = useState<'unit' | 'building' | null>(null);
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState<StepFailure | null>(null);
  // While the shared strip shows the unit's parts, the page leaves out what it would repeat (P13.S2.2).
  // The strip heads every unit record, so its facts are left out from the first paint (UI review P4, O-1).
  const [stripShown, setStripShown] = useState(true);
  const Back = backIcon(standardDirection(language));
  const navigate = useNavigate();
  // F5: back returns to the list as it was left, its filters and scroll kept; a shared link goes to the list.
  const { back: listBack } = useBackWithState({ fallbackHref, navigate, ready: Boolean(unit.data) || Boolean(unit.error) });
  // Opened from another record (a tenant, an owner, a lease…): Back returns there, by the shared return contract.
  const cameFrom = useCameFrom();
  const onBack = useRecordBack(listBack);
  const openRecord = useOpenRecord();
  const backText = useBackWords(backLabel);
  const returnCrumb = useReturnCrumb(onBack);
  // Only someone who may create one is sent to make the agreement (pm.agreements.manage; the database decides the save).
  const agreementsPage = useCanAccessPage('pm_agreements'), agreementsManage = useHas('property', 'pm.agreements.manage');
  const canGo: Record<GoSection, boolean> = {
    leasing: useCanAccessPage('pm_leasing'), maintenance: useCanAccessPage('pm_maintenance'), agreements: agreementsPage && agreementsManage,
  };
  const placeOpen = usePlaceOpen();
  const loaded = unit.data as UnitDetail | null;
  // What the buildings-first page adds (lease, payments, repairs, edit), read again whenever the unit changes.
  const pageApi = useContext(BuildingsApiContext);
  const page = useLoadWith(pageApi, (a) => a.unitPage(id), `${id}|${loaded?.version ?? ''}`, Boolean(loaded));
  const extra: UnitPage | null = page.data;
  const access = useRecordAccess();
  const savedShown = useSavedFlag(saved);
  // The Sales buyer of a sold developer's unit, loaded once: the next step when they are not its owner yet.
  const sold = loaded?.inventory?.sales_status === 'sold' && Boolean(loaded.can.ownership);
  const buyer = useLatestLoad((a) => (sold && loaded?.inventory ? a.soldBuyer(loaded.inventory.id) : Promise.resolve(null)),
    `${loaded?.inventory?.id ?? ''}|${sold}|${loaded?.version ?? ''}|${(loaded?.ownership_history as Row[] | undefined)?.length ?? 0}`);
  const offer = buyer.data?.found && !buyer.data.owner ? buyer.data : null;
  // C2: the record's title takes focus when it opens, so a screen reader starts at what was opened.
  const heading = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!loaded || focused.current) return;
    focused.current = true;
    const h1 = heading.current?.querySelector('h1');
    if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
  }, [loaded]);
  const done = async () => { await unit.reload(); onChanged(); };
  const close = () => setSheet(null);

  const d = unit.data as UnitDetail | null;
  const status: ScreenStatus = d ? 'ready'
    : unit.code === 'permission_required' ? 'no-access'
      : unit.code === 'unit_not_found' ? 'empty'
        : unit.error ? 'failed' : 'loading';

  /** Approve and publish happen at once, as before; the chips show the change (P5.5). */
  const runAtOnce = async (step: Step): Promise<boolean> => {
    if (!d) return false;
    setBusy(step.key);
    try {
      await api.property('marketing_set', { pm_unit_id: d.id, value: step.value });
      setFailure(null);
      await done();
      return true;
    } catch (e) {
      setFailure((f) => ({ step, message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy('');
    }
  };
  const start = (step: Step) => (step.reason ? setSheet({ kind: 'reason', step }) : void runAtOnce(step));

  let body = null;
  let tags: PageTag[] = [];
  let mainOnPhone: HeadAction | null = null;
  const currentLease = extra?.lease && access.lease ? extra.lease : null;
  if (d) {
    const can = d.can;
    const plan = unitPlan(d, isAr, Boolean(offer?.visible && offer.can?.add));
    const occupancyChoices = plan.steps.filter((s) => s.field === 'occupancy');
    const run = (n: UnitNext): (() => void) | null => (n.kind === 'assign' ? () => setSheet({ kind: 'assign' })
      : n.kind === 'owner' ? () => setSheet({ kind: 'owner' })
        : n.kind === 'buyer' ? () => setSheet({ kind: 'buyer' })
          : n.kind === 'occupancy' ? () => setSheet({ kind: 'occupancy', choices: occupancyChoices })
            : n.kind === 'step' && n.step ? () => start(n.step!) : null);
    const next = plan.next ? { ...plan.next, run: run(plan.next) } : null;
    const go = next?.go && canGo[next.go] ? GO_PAGES[next.go] : null;
    const blockerWords = (k: 'ready' | 'approve' | 'publish') => d.blockers[k].map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ');
    // The next step is not repeated among the state changes; recording the occupancy covers both of its choices.
    const otherSteps = plan.steps.filter((s) => s.key !== next?.key && !(next?.kind === 'occupancy' && s.field === 'occupancy'));
    const alerts = d.alerts.filter((a) => a !== 'no_manager');
    const opensDialog = Boolean(next && !(next.step && !next.step.reason));
    const mainButton = next?.run && <Button busy={busy === next.key} onClick={next.run} aria-haspopup={opensDialog ? 'dialog' : undefined}>{next.label}</Button>;
    mainOnPhone = narrow && next?.run ? { key: next.key, label: next.label, busy: busy === next.key, onClick: next.run } : null;
    // P5.3: an at-once step that failed says why beside where it was pressed, with «إعادة المحاولة».
    const failureBanner = failure && <FailureBanner message={failure.message} attempt={failure.attempt}
      onRetry={async () => { if (!await runAtOnce(failure.step)) throw new Error(failure.message); }} onClose={() => setFailure(null)} />;
    // P13.S1.1: at most three tags beside the name (occupancy, lease, then an alert); the rest sit in the state card. A
    // phone header keeps one (P13.S9.2), so the state card shows every other state there.
    // With the strip naming the owner from Sales, «no owner» is PM's own fact and says so, never a second answer.
    const alertWord = (a: string) => (stripShown && a === 'no_owner' ? t('لا مالك مسجّل في إدارة الأملاك', 'No owner recorded in Property Management') : word(ALERTS, a, isAr));
    const alertTags = alerts.map((a) => <StatusChip key={a} tone="danger">{alertWord(a)}</StatusChip>);
    const stateTag = (dimension: 'occupancy' | 'lease_state', code: string): PageTag => ({ key: dimension, label: word(DIMENSIONS[dimension], code, isAr), tone: stateTone(code) });
    // The strip's rent part already says leased or not, so the lease tag leaves the header while it shows.
    tags = [stateTag('occupancy', d.occupancy), ...(stripShown ? [] : [stateTag('lease_state', d.lease_state)]),
      ...alerts.slice(0, 1).map((a): PageTag => ({ key: `alert:${a}`, label: alertWord(a), tone: 'danger' }))];
    // The phone header keeps one tag, the first danger one, else the first (PageTop, P13.S9.2); the state card shows
    // every other state there.
    const phoneKept = (tags.find((x) => x.tone === 'danger') ?? tags[0])?.key;
    const stateChips = narrow
      ? <span className="pm-props__chips">
        {phoneKept !== 'occupancy' && <StateChip dimension="occupancy" code={d.occupancy} />}
        {phoneKept !== 'lease_state' && !stripShown && <StateChip dimension="lease_state" code={d.lease_state} />}
        <StateChip dimension="readiness" code={d.readiness} /><StateChip dimension="marketing" code={d.marketing} />
        {alerts.map((x, i) => (phoneKept === `alert:${x}` && i === 0 ? null : alertTags[i]))}</span>
      : <span className="pm-props__chips"><StateChip dimension="readiness" code={d.readiness} /><StateChip dimension="marketing" code={d.marketing} />{alertTags.slice(1)}</span>;
    const facts: Array<[string, ReactNode]> = [
      [t('رقم الوحدة', 'Unit number'), <Num>{text(d.unit_number) || '—'}</Num>],
      [t('الدور', 'Floor'), <Num>{text(d.floor) || '—'}</Num>],
      [t('المساحة', 'Area'), <Num>{d.area ? `${d.area} ${t('م²', 'm²')}` : '—'}</Num>],
      [t('الغرف', 'Bedrooms'), <Num>{d.bedrooms ?? '—'}</Num>],
      [t('المفاتيح', 'Keys'), word(KEYS, d.keys_with, isAr)],
      ...(d.inventory && !stripShown ? [[t('حالة البيع لدى المطور', 'Developer\'s sales status'), <>{salesStatus(d.inventory.sales_status, isAr)} <span className="pm-props__quiet">{t('(للقراءة فقط)', '(read only)')}</span></>] as [string, ReactNode]] : []),
      [t('الاتفاقية', 'Agreement'), <Num>{d.agreement?.number ?? t('لا توجد', 'None')}</Num>],
      // Who is in charge, the building and the project join the details (the old line under the name). The building
      // stays here on a computer too: a unit opened from another page has a path without it (P13.S8.1).
      [t('المسؤول', 'In charge'), d.manager ? personName(d.manager, isAr) : <strong>{t('لا أحد مسؤول', 'Nobody in charge')}</strong>],
      ...(d.building ? [[t('المبنى', 'Building'), <RecordLink href={pmLinks.building(d.building.id)} allowed={access.building}>{buildingName(d.building as Row, isAr)}</RecordLink>] as [string, ReactNode]] : []),
      ...(d.project?.name ? [[t('المشروع', 'Project'), d.project.name] as [string, ReactNode]] : []),
    ];
    // P13.S4.4: the state changes are one «تغيير الحالة» menu in the state card's head, each item what it was. A step
    // the save would refuse says why on the item itself (the same pm_state_blockers the save checks), so the reason
    // stays in sight while the menu covers the card (P13.S7).
    const stepBlockers = (s: Step) => (s.key === 'readiness:ready' && d.blockers.ready.length ? `${t('ما يمنع الجاهزية', 'What stops "ready"')}: ${blockerWords('ready')}`
      : s.key === 'marketing:approved' && d.blockers.approve.length ? `${t('ما يمنع الاعتماد', 'What stops approval')}: ${blockerWords('approve')}`
        : s.key === 'marketing:published' && d.blockers.publish.length ? `${t('ما يمنع النشر', 'What stops publishing')}: ${blockerWords('publish')}` : undefined);
    const stateMenu: ActionsMenuItem[] = otherSteps.map((s) => ({ key: s.key, label: s.label, onClick: () => start(s),
      disabledReason: busy ? t('جارٍ الحفظ…', 'Saving…') : stepBlockers(s) }));
    const savingStep = otherSteps.find((s) => s.key === busy);
    const ejarItems: ActionsMenuItem[] = [
      { key: 'ejar-unit', label: t('بيانات إيجار للوحدة', 'The unit\'s Ejar details'), onClick: () => setEjar('unit') },
      ...(d.building ? [{ key: 'ejar-building', label: t('بيانات إيجار للمبنى', 'The building\'s Ejar details'), onClick: () => setEjar('building') }] : []),
    ];

    body = <div className="pm-props__record-body">
      {/* The one-line strip every unit page shares (for sale, for rent, owner, condition), then this workspace's detail. */}
      <UnitPartsStrip unitId={d.inventory?.id ?? null} pmUnitId={d.id} view="property" refreshKey={d.version} onChanged={done} onShown={setStripShown} />
      <UnitFigures page={extra} repairs={extra?.can.repairs && extra.repairs ? extra.repairs.open.length : null} access={access} />
      <div className="pm-props__columns">
        <div className="pm-props__main">
          {/* P13.S4.5: nothing to do is one quiet line; a step keeps its why, its main button and where it is done. */}
          {next ? <Card title={t('الخطوة التالية', 'Next step')} id="pm-unit-next" tone="next">
            <p className="pm-props__next-why">{next.why}</p>
            {(!narrow && mainButton) || go ? <div className="pm-props__buttons">
              {!narrow && mainButton}
              {go && <Button tone="secondary" onClick={() => (next.go === 'agreements' ? placeOpen('pm-agreements-x-adding', 'new', { agreementStart: agreementStart(d) }) : navigate(`/property-management/${next.go}`))}>
                {next.go === 'agreements' ? t(go.ar, go.en) : t(`افتح «${go.ar}»`, `Open ${go.en}`)}</Button>}
            </div> : null}
            {failure && failure.step.key === next.key && failureBanner}
          </Card>
            : <section className="pm-props__next-line" aria-labelledby="pm-unit-next"><strong id="pm-unit-next">{t('الخطوة التالية', 'Next step')}</strong>
              <span>{t('لا ينقص هذه الوحدة شيء تستطيع فعله الآن.', 'Nothing this unit needs is yours to do now.')}</span></section>}

          {/* P13.S4.2: two short cards share a row. */}
          <div className="pm-props__pair">
          {extra?.can.tenancy && <LeaseCard page={extra} access={access} />}

          {extra?.can.repairs && extra.repairs && <Card title={t('الصيانة', 'Repairs')} id="pm-unit-repairs">
            {extra.repairs.open.length === 0 ? <p className="pm-props__quiet">{t('لا طلبات صيانة مفتوحة.', 'No open maintenance requests.')}{extra.repairs.last
              ? <> {t('آخر طلب:', 'Last request:')} <RecordLink href={pmLinks.repair(extra.repairs.last.id)} allowed={access.repair}>{extra.repairs.last.title}</RecordLink> · <Num>{dayWords(extra.repairs.last.at, isAr)}</Num></> : null}</p>
              : <ul className="pm-props__lines">{extra.repairs.open.map((r) => <li key={r.id}>
                <RecordLink href={pmLinks.repair(r.id)} allowed={access.repair}>{r.title}</RecordLink> <StatusChip tone={r.urgency === 'emergency' || r.urgency === 'high' ? 'danger' : 'quiet'}>{word(URGENCY_WORDS, r.urgency, isAr)}</StatusChip>
              </li>)}</ul>}
          </Card>}
          </div>

          <Card title={t('الحالة', 'State')} id="pm-unit-state" actions={stateMenu.length > 0 && <ActionsMenu label={t('تغيير الحالة', 'Change the state')} items={stateMenu} />}>
            {stateChips}
            {savingStep && <p className="pm-props__quiet" role="status">{t(`جارٍ الحفظ: ${savingStep.label}…`, `Saving: ${savingStep.label}…`)}</p>}
            {failure && failure.step.key !== next?.key && failureBanner}
            {/* Said once (P13.S2.2): a blocker the next-step card already names is not repeated here. */}
            {([['ready', t('ما يمنع الجاهزية', 'What stops "ready"')], ['publish', t('ما يمنع النشر', 'What stops publishing')]] as const).map(([k, label]) =>
              d.blockers[k].length > 0 && next?.key !== `blocked:${k}` && <p key={k} className="pm-props__blocker">{label}: {blockerWords(k)}</p>)}
          </Card>

          {/* Papers are a table that needs the width (P13.S4.1); the Ejar details and «إرفاق ورقة» sit in the same card's
              head, and no papers is one quiet line ending in «إرفاق ورقة» (UI-SP-06, P13.S4.4/S4.5). */}
          <RecordPapers entity="unit" id={d.id} frame={({ attach, body, hint }) => <Card title={t('الأوراق وبيانات إيجار', 'Papers and Ejar details')} id="pm-unit-papers"
            actions={<>
              <HelpButton topic={t('بيانات إيجار', 'Ejar details')}><p>{t(...EJAR_DETAILS_INTRO.unit)}</p>{hint && <p>{hint}</p>}</HelpButton>
              {ejarItems.length > 1 ? <ActionsMenu label={t('بيانات إيجار', 'Ejar details')} items={ejarItems} />
                : <Button tone="secondary" onClick={() => setEjar('unit')}>{t('بيانات إيجار للوحدة', 'The unit\'s Ejar details')}</Button>}
              {attach}
            </>}>
            {!d.building && <p className="pm-props__quiet">{t('الوحدة ليست في مبنى، وإيجار يحتاج عقاراً لكل وحدة: اختر مبناها من «تغيير المسؤول أو المبنى».', 'The unit is in no building, and Ejar needs a property for every unit: choose its building from "Change the manager or building".')}</p>}
            {body}
          </Card>} />
        </div>

        <div className="pm-props__side">
          <Card title={t('تفاصيل الوحدة', 'Unit details')} id="pm-unit-details"
            actions={can.manage && next?.key !== 'assign' && <Button tone="secondary" icon={<Users aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setSheet({ kind: 'assign' })}>{t('تغيير المسؤول أو المبنى', 'Change the manager or building')}</Button>}>
            <dl className="pm-props__facts pm-props__facts--two">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            {/* Shown once the page's read carries it (20261208630000); before that migration, nothing rather than «لم يُحدَّد» (R-ASK-03). */}
            {extra && 'asking_rent' in extra && <AskingRent page={extra} onChanged={done} reloadPage={page.reload} />}
          </Card>

          <OwnersCard unit={d} offer={next?.kind === 'buyer' ? null : offer} onOwner={() => setSheet({ kind: 'owner' })} onBuyer={() => setSheet({ kind: 'buyer' })} onEnd={(o) => setSheet({ kind: 'end', ownership: o })} hideAdd={next?.key === 'owner'} />

          {can.history && <Card title={t('سجل التغييرات', 'Change history')} id="pm-unit-history"
            actions={<Button tone="quiet" icon={<History aria-hidden="true" />} aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>{showHistory ? t('إخفاء', 'Hide') : t('عرض', 'Show')}</Button>}>
            {showHistory && <HistoryList entity="unit" id={d.id} version={d.version} />}
          </Card>}
        </div>
      </div>
    </div>;
  }

  const title = d ? d.label : t('الوحدة', 'Unit');
  return <div className="pm-props pm-props--record" dir={standardDirection(language)}>
    <PropsHeader title={title} kind={t('وحدة', 'Unit')} back={{ label: backText, onClick: onBack }} headingRef={heading}
      breadcrumb={[returnCrumb ?? { label: t('الأملاك', 'Properties'), href: fallbackHref, onClick: cameFrom ? () => openKeepingPlace(fallbackHref, navigate) : listBack },
        // Opened from another page, the trail is «that page › unit»: the building does not sit under it (UI-R recheck note).
        ...(d?.building && !returnCrumb ? [access.building ? { label: buildingName(d.building as Row, isAr), href: pmLinks.building(d.building.id), onClick: () => openKeepingPlace(pmLinks.building(d.building!.id), navigate) } : { label: buildingName(d.building as Row, isAr) }] : []),
        { label: title }]}
      tags={tags}
      main={mainOnPhone}
      secondary={d && extra?.can.edit && onEdit ? { key: 'edit', label: t('تعديل الوحدة', 'Edit unit'), saved: savedShown, onClick: onEdit } : null}
      more={currentLease ? [{ key: 'lease', label: t('فتح العقد الحالي', 'Open current lease'), onClick: () => openRecord(pmLinks.lease(currentLease.id)) }] : []} />
    {notice}
    <ScreenState
      status={status}
      loading={{ variant: 'record-body', label: t('جارٍ التحميل…', 'Loading…') }}
      empty={{ message: unit.error || t('هذه الوحدة غير متاحة.', 'This unit is not available.'), action: { label: backText, icon: <Back />, onClick: onBack } }}
      failed={{ message: unit.error, onRetry: async () => { if (!await unit.reload()) throw new Error(unit.error); } }}
      noAccess={{ message: t('لا تملك صلاحية عرض هذه الوحدة.', 'You do not have access to this unit.') }}
    >
      {body}
    </ScreenState>

    {d && sheet?.kind === 'reason' && <ReasonSheet unit={d} choices={[sheet.step]} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'occupancy' && <ReasonSheet unit={d} choices={sheet.choices} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'assign' && <AssignSheet unit={d} staff={staff} buildings={buildings} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'owner' && <OwnershipSheet unit={d.id} free={Math.max(0, 100 - d.owners.reduce((sum, o) => sum + Number(o.share || 0), 0))} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'buyer' && d.inventory && <BuyerSheet unit={d.id} inventory={d.inventory.id} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'end' && <EndOwnershipSheet unit={d.id} ownership={sheet.ownership} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && ejar === 'unit' && <EjarDetailsTask entity="unit" id={d.id} name={d.label} onClose={() => setEjar(null)} />}
    {d && ejar === 'building' && d.building && <EjarDetailsTask entity="building" id={d.building.id} name={buildingName(d.building as Row, isAr)} onClose={() => setEjar(null)} />}
  </div>;
}

/** A box's date: «31 ديسمبر» (the year when it is not this one), without the weekday, so it fits a phone box. */
function shortDay(value: string, isAr: boolean): string {
  const words = dayWords(value, isAr);
  return words === '—' ? words : words.replace(/^\S+\s+/, '');
}

/**
 * The unit's key figures (P13.S3), only from what the page already reads (P13.S3.5): the annual rent with its cycle, what
 * is late (opening collection, as the payments line did), the open repairs and when the lease ends. Without a lease or
 * without the right to see rent, the boxes say so instead of a false zero.
 */
function UnitFigures({ page, repairs, access }: { page: UnitPage | null; repairs: number | null; access: ReturnType<typeof useRecordAccess> }) {
  const t = useT();
  const isAr = useIsAr();
  const navigate = useNavigate();
  if (!page) return null;
  const l = page.can.tenancy ? page.lease : null;
  const p = page.payments;
  const items: KeyFigureItem[] = [];
  if (page.can.tenancy) {
    if (page.can.money && l) {
      items.push({ key: 'rent', label: t('الإيجار السنوي (ر.س)', 'Annual rent (SAR)'), value: l.annual_rent != null ? amountOnly(Number(l.annual_rent)) : undefined,
        hint: l.payment_cycle ? word(CYCLE_WORDS, l.payment_cycle, isAr) : undefined });
      const rentHref = p && access.rent ? pmLinks.rent(p.lease_id) : undefined;
      const lateBox = { key: 'late', label: t('المتأخر (ر.س)', 'Late (SAR)'), value: p ? amountOnly(Number(p.amount)) : undefined, tone: p && Number(p.amount) > 0 ? 'danger' as const : 'default' as const,
        // Zero says nothing is late; the hint names the next payment (the old payments line's words, shorter for a box).
        hint: !p ? undefined : Number(p.amount) > 0 ? t(`متأخرة ${number(p.days)} يوماً`, `${number(p.days)} days late`)
          : p.next_due ? t(`القادمة ${shortDay(p.next_due.due_on, true)}`, `Next due ${shortDay(p.next_due.due_on, false)}`) : t('لا متأخرات', 'Nothing late'),
      };
      items.push(withOpen(lateBox, rentHref ? { href: rentHref, onOpen: () => openKeepingPlace(rentHref, navigate), openLabel: t('فتح التحصيل', 'Open collection') } : null));
    } else if (l) {
      items.push({ key: 'rent', label: t('الإيجار', 'Rent'), value: '—', hint: moneyHiddenText(page.can.money_hidden_reason, isAr) });
    }
    if (l) items.push({ key: 'ends', label: t('ينتهي العقد', 'Lease ends'), value: l.ends_on ? shortDay(l.ends_on, isAr) : undefined, kind: 'text',
      hint: l.starts_on ? t(`بدأ ${shortDay(l.starts_on, true)}`, `Started ${shortDay(l.starts_on, false)}`) : undefined });
  }
  if (repairs !== null) items.push({ key: 'repairs', label: t('صيانة مفتوحة', 'Open repairs'), value: number(repairs), tone: repairs > 0 ? 'danger' : 'default' });
  if (items.length === 0) return null;
  return <KeyFigures label={t('أرقام الوحدة', 'The unit\'s numbers')} items={items} />;
}

function OwnersCard({ unit: d, offer, onOwner, onBuyer, onEnd, hideAdd }: {
  unit: UnitDetail; offer: SoldBuyer | null; onOwner: () => void; onBuyer: () => void; onEnd: (o: Row) => void; hideAdd: boolean;
}) {
  const isAr = useIsAr();
  const t = useT();
  const personAccess = useRecordAccess().person;
  return <Card title={t('الملاك', 'Owners')} id="pm-unit-owners"
    actions={d.can.ownership && !hideAdd && <Button tone="secondary" icon={<icons.plus />} aria-haspopup="dialog" onClick={onOwner}>{t('حصة ملكية', 'Ownership share')}</Button>}>
    {d.owners.length === 0 && <p className="pm-props__strong">{t('لم يُسجّل مالك لهذه الوحدة.', 'No owner is recorded for this unit.')}</p>}
    {offer && (!offer.visible
      ? <p>{t('المشتري مسجّل في المبيعات وليس من عملائك؛ اطلب إضافته مالكاً ممن يرى هذا العميل في المبيعات ويسجّل الملكية.', 'The buyer is recorded in Sales but is not one of your clients; ask someone who sees this client in Sales and records owners to add them.')}</p>
      : <Warn>
        <BuyerLine buyer={offer} />
        {offer.can?.add
          ? <div><Button tone="secondary" icon={<UserCheck aria-hidden="true" />} aria-haspopup="dialog" onClick={onBuyer}>{t('إضافة المشتري مالكاً', 'Add the buyer as owner')}</Button></div>
          : <p>{t('إضافة شخص جديد تحتاج صلاحية إضافة الأشخاص.', 'Adding a new person needs the permission to add people.')}</p>}
      </Warn>)}
    {(d.ownership_history as Row[]).length > 0 && <ul className="pm-props__owners">{(d.ownership_history as Row[]).map((o) => <li key={String(o.id)}>
      <span className="pm-props__owner-line">
        <strong><RecordLink href={o.party_id ? pmLinks.person(String(o.party_id), 'owner') : null} allowed={personAccess}>{text(o.name)}</RecordLink></strong> <Num>{`${String(o.share)}%`}</Num> · <Num>{dayWords(o.since, isAr)}</Num>{o.until ? <> → <Num>{dayWords(o.until, isAr)}</Num></> : null}
        {o.end_reason ? <span className="pm-props__quiet"> ({storedText(text(o.end_reason), isAr)})</span> : null}
      </span>
      {d.can.ownership && !o.until && <Button tone="quiet" aria-haspopup="dialog" onClick={() => onEnd(o)}>{t('إنهاء', 'End')}</Button>}
    </li>)}</ul>}
  </Card>;
}

/** A state step that asks a reason first (kept in the history), as before. */
function ReasonSheet({ unit, choices, onClose, onDone }: { unit: UnitDetail; choices: Step[]; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState(choices.length === 1 ? choices[0]!.key : '');
  const [pickError, setPickError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const step = choices.find((c) => c.key === picked) ?? choices[0]!;
  const many = choices.length > 1;
  const marketing = step.field === 'marketing';
  const action = marketing
    ? (step.value === 'paused' ? t('إيقاف التسويق مؤقتاً', 'Pause marketing') : t('سحب من التسويق', 'Withdraw from marketing'))
    : `${t('تسجيل', 'Record')} «${step.label}»`;
  const submit = async (): Promise<boolean> => {
    const valid = form.check();
    setPickError(picked ? '' : t('اختر هل الوحدة شاغرة أم مشغولة.', 'Choose whether the unit is vacant or occupied.'));
    if (busy || !valid || !picked) return false;
    setBusy(true);
    try {
      if (marketing) await api.property('marketing_set', { pm_unit_id: unit.id, value: step.value, reason });
      else await api.property('state_set', { pm_unit_id: unit.id, field: step.field, value: step.value, reason });
      await onDone();
      return true;
    } catch (e) {
      setFailure((f) => ({ message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return <Overlay open onClose={onClose} title={many ? t('تسجيل الإشغال', 'Record the occupancy') : marketing ? action : `${t('تغيير الحالة', 'Change the state')}: ${step.label}`}
    primary={{ label: many && !picked ? t('تسجيل الإشغال', 'Record the occupancy') : action, busy, onClick: () => { void submit(); } }} secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack" onSubmit={() => { void submit(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await submit()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      {many && <div className="pm-props__pick">
        <span className="pm-props__pick-label">{t('الإشغال', 'Occupancy')}</span>
        <ChoiceButtons label={t('الإشغال', 'Occupancy')} options={choices.map((c) => ({ value: c.key, label: c.label }))} value={picked} onChange={(v) => { setPicked(v); setPickError(''); }} />
        {pickError && <p className="standard-field__error" role="alert">{pickError}</p>}
      </div>}
      <TextField label={t('السبب (يُحفظ في السجل)', 'Reason (kept in the history)')} value={reason} maxLength={500} required onChange={setReason}
        validate={(v) => (v.trim() ? undefined : t('اكتب السبب.', 'Write the reason.'))} />
    </StandardForm>
  </Overlay>;
}

/** Who is in charge of a unit and its building, set after it was added (unit_assign). */
function AssignSheet({ unit, staff, buildings, onClose, onDone }: { unit: UnitDetail; staff: Person[]; buildings: Row[]; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const startBuilding = String((unit as Row).building_id ?? unit.building?.id ?? '');
  const [building, setBuilding] = useState(startBuilding);
  const own = String((unit as Row).own_manager_id ?? '');
  // A manager who no longer works in property management is not offered again: choose someone else.
  // Decided only from a staff list that has loaded, so a list that failed never empties the manager.
  const gone = Boolean(own) && staff.length > 0 && !staff.some((s) => s.id === own);
  const [picked, setPicked] = useState<string | null>(null);
  const manager = picked ?? (gone ? '' : own);
  const [viewers, setViewers] = useState<UnitViewers | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const b = buildings.find((x) => String(x.id) === building);
  const buildingManager = (b?.manager as Person | null | undefined) ?? null;
  const inCharge = Boolean(manager || buildingManager);
  const pick = (setter: (v: string) => void) => (v: string) => { setter(v === NONE ? '' : v); setViewers(null); setConfirmed(false); setMatches(null); };
  const moving = Boolean(building) && building !== startBuilding;
  const search = () => api.propertyMatches('unit', { id: unit.id, building_id: building, label: unit.label, unit_number: unit.unit_number });
  const save = async (): Promise<boolean> => {
    if (busy || !form.check()) return false;
    setBusy(true);
    try {
      let seen = matches;
      if (moving && seen === null) { seen = await search(); setMatches(seen); if (seen.length > 0) return false; }
      if (!inCharge && !confirmed) { setViewers(await api.unitViewers(building || null, null)); return false; }
      try {
        await api.property('unit_assign', { pm_unit_id: unit.id, building_id: building || null, manager_user_id: manager || null,
          ...(inCharge ? {} : { confirm_no_manager: true }), ...(seen && seen.length > 0 ? { duplicate_reason: reason } : {}) });
      } catch (e) {
        // Someone added a likely duplicate meanwhile: show it and ask for the reason.
        if (isDuplicateRefusal(e)) { setMatches(await search()); return false; }
        throw e;
      }
      setFailure(null);
      await onDone();
      return true;
    } catch (e) {
      setFailure((f) => ({ message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const buildingOptions: PickOption[] = [{ value: NONE, label: t('بلا مبنى', 'No building') },
    ...buildings.map((x) => ({ value: String(x.id), label: buildingName(x, isAr) }))];
  const managerOptions: PickOption[] = [
    { value: NONE, label: buildingManager ? t(`مسؤول المبنى: ${personName(buildingManager, true)}`, `The building's manager: ${personName(buildingManager, false)}`) : t('لا أحد', 'Nobody') },
    ...(own && !staff.some((s) => s.id === own) ? [{ value: own, label: `${personName(unit.manager, isAr)}${gone ? ` ${t('(لم يعد ضمن موظفي الأملاك)', '(no longer property staff)')}` : ''}`, disabled: true }] : []),
    ...staff.map((s) => ({ value: s.id, label: personName(s, isAr) })),
  ];
  const waiting = Boolean(viewers) && !inCharge && !confirmed;
  return <Overlay open onClose={onClose} title={t('تغيير المسؤول أو المبنى', 'Change the manager or building')}
    primary={{ label: t('حفظ المسؤول', 'Save who is in charge'), busy, disabledReason: waiting ? t('اختر مسؤولاً، أو ضع علامة على «أحفظها بلا مسؤول».', 'Choose a manager, or tick “Save it with nobody in charge”.') : undefined, onClick: () => { void save(); } }}
    secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack" onSubmit={() => { void save(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      <Pick label={t('المبنى', 'Building')} options={buildingOptions} value={building || NONE} onChange={pick(setBuilding)} recentKey="pm-unit-building" />
      <Pick label={t('المسؤول', 'Manager')} options={managerOptions} value={manager || NONE} onChange={pick((v) => setPicked(v))} recentKey="pm-unit-manager" />
      {gone && <Warn>{t(`${personName(unit.manager, true)} لم يعد يعمل في إدارة الأملاك؛ اختر مسؤولاً جديداً.`, `${personName(unit.manager, false)} no longer works in property management; choose a new manager.`)}</Warn>}
      {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
      {viewers && !inCharge && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
    </StandardForm>
  </Overlay>;
}

function OwnershipSheet({ unit, free, onClose, onDone }: { unit: string; free: number; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const [people, setPeople] = useState<Row[]>([]);
  const [party, setParty] = useState('');
  const [partyError, setPartyError] = useState('');
  // What is still free (100 less the current owners' shares, to 4 decimals), so a second owner does not start over 100.
  // With nothing free the box starts empty and says so.
  const [share, setShare] = useState(free > 0 ? String(roundShare(free)) : '');
  const [since, setSince] = useState(riyadhToday());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const save = async (): Promise<boolean> => {
    const valid = form.check();
    setPartyError(party ? '' : t('اختر المالك.', 'Choose the owner.'));
    if (busy || !valid || !party) return false;
    setBusy(true);
    try {
      await api.property('ownership_add', { pm_unit_id: unit, party_id: party, share: cleanShare(share), effective_from: since });
      await onDone();
      return true;
    } catch (e) {
      setFailure((f) => ({ message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return <Overlay open onClose={onClose} title={t('حصة ملكية', 'Ownership share')}
    primary={{ label: t('حفظ', 'Save'), busy, onClick: () => { void save(); } }} secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack" onSubmit={() => { void save(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      <div className="pm-props__stack">
        <SearchPicker label={t('المالك', 'Owner')} searchPlaceholder={t('ابحث عن الشخص', 'Find the person')} recentKey="pm-owner-party" value={party}
          options={people.map((p) => ({ value: String(p.id), label: text(p.name), description: p.phone ? formatPhone(latinDigits(text(p.phone))) : undefined }))}
          onChange={(v) => { setParty(v); setPartyError(''); }}
          onSearch={async (q) => { if (q.trim().length >= 2) setPeople((await api.parties({ q })).parties); }} />
        {partyError && <p className="standard-field__error" role="alert">{partyError}</p>}
      </div>
      <TextField label={t('الحصة %', 'Share %')} value={share} inputMode="decimal" dir="ltr" required onChange={setShare}
        hint={free <= 0 ? t('لا توجد حصة متاحة: حصص الملاك الحاليين 100%. أنهِ حصة قبل إضافة مالك جديد، أو اكتب الحصة إن كانت تبدأ بعد انتهاء غيرها.', 'Nothing is free: the current owners hold 100%. End a share before adding an owner, or write the share if it starts after another ends.') : undefined}
        validate={(v) => (shareIsValid(v) ? undefined : t('اكتب حصة أكبر من صفر وحتى 100، بأربع خانات عشرية على الأكثر.', 'Write a share above 0 and up to 100, with at most 4 decimals.'))} />
      <DatePicker label={t('منذ', 'Since')} value={since} allowPast onChange={setSince} />
    </StandardForm>
  </Overlay>;
}

/** The buyer on a sold developer's unit, offered as its owner with the share to confirm. */
function BuyerSheet({ unit, inventory, onClose, onDone }: { unit: string; inventory: string; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const buyer = useLatestLoad((a) => a.soldBuyer(inventory), inventory);
  const [choice, setChoice] = useState<BuyerChoice | null>(null);
  const [key] = useState(requestKey);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const data = buyer.data;
  const value = choice ?? buyerChoice(data);
  const save = async (): Promise<boolean> => {
    if (!data) return false;
    setTried(true);
    if (busy || !form.check() || buyerMissing(data, value)) return false;
    setBusy(true);
    try {
      await api.property('buyer_owner_add', { pm_unit_id: unit, request_key: key, ...buyerPayload(value) });
      await onDone();
      return true;
    } catch (e) {
      setFailure((f) => ({ message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return <Overlay open onClose={onClose} title={t('إضافة المشتري مالكاً', 'Add the buyer as owner')}
    primary={data?.can?.add ? { label: t('إضافة المشتري مالكاً', 'Add the buyer as owner'), busy, onClick: () => { void save(); } } : undefined}
    secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack" onSubmit={() => { void save(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      {buyer.error && <p className="pm-props__error" role="alert">{buyer.error}</p>}
      {!data && !buyer.error && <p className="pm-props__quiet" aria-busy="true">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {data?.found && <BuyerLine buyer={data} />}
      {data?.found && (data.can?.add
        ? <BuyerFields buyer={data} value={value} onChange={setChoice} showMissing={tried} />
        : <p>{t('إضافة شخص جديد تحتاج صلاحية إضافة الأشخاص.', 'Adding a new person needs the permission to add people.')}</p>)}
    </StandardForm>
  </Overlay>;
}

/** Ending an ownership today asks the reason and says what changes; it is kept in the ownership history. */
function EndOwnershipSheet({ unit, ownership, onClose, onDone }: { unit: string; ownership: Row; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async (): Promise<boolean> => {
    if (busy || !form.check()) return false;
    setBusy(true);
    try {
      await api.property('ownership_end', { pm_unit_id: unit, ownership_id: String(ownership.id), reason });
      await onDone();
      return true;
    } catch (e) {
      setFailure((f) => ({ message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return <Overlay open onClose={onClose} title={t('إنهاء الملكية', 'End the ownership')}
    primary={{ label: t('إنهاء اليوم', 'End today'), busy, onClick: () => { void submit(); } }} secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack" onSubmit={() => { void submit(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await submit()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      <p>{t(`تنتهي حصة ${text(ownership.name)} اليوم، وتبقى في سجل الملكية. لا يُلغى الإنهاء من هنا.`, `${text(ownership.name)}'s share ends today and stays in the ownership history. Ending cannot be taken back here.`)}</p>
      <TextField label={t('سبب إنهاء الملكية', 'Why does this ownership end?')} value={reason} maxLength={500} required onChange={setReason}
        validate={(v) => (v.trim() ? undefined : t('اكتب السبب.', 'Write the reason.'))} />
    </StandardForm>
  </Overlay>;
}

const URGENCY_WORDS: Record<string, [string, string]> = { emergency: ['طارئ', 'Emergency'], high: ['عاجل', 'Urgent'], normal: ['عادي', 'Normal'], low: ['منخفض', 'Low'] };
const CYCLE_WORDS: Record<string, [string, string]> = { monthly: ['تُدفع شهرياً', 'paid monthly'], quarterly: ['تُدفع كل ثلاثة أشهر', 'paid quarterly'], semiannual: ['تُدفع كل ستة أشهر', 'paid every six months'], annual: ['تُدفع سنوياً', 'paid yearly'] };

/** The unit's current lease: its number, tenant and Ejar number; its term, rent and what is late are the boxes (S1: «لا عقد» when none). */
/**
 * The unit's asking rent (owner decision #3, 8 Dec 2026): the yearly rent the office asks while the unit is vacant, the
 * starting rent of its next lease. It sits in «تفاصيل الوحدة», so its own key decides who edits it, not the lease keys
 * (BW-1): whoever sees the unit reads it; whoever holds pm.properties.asking_rent_manage (can.asking_rent) edits it in
 * place (owner rule 10, P3.7) through app_pm_unit_asking_rent_set at the version read. An empty field clears it; an amount
 * that is not above 0 is said once beside the field and not sent (BW-3). A refusal keeps what was typed; when someone else
 * changed the unit first, the page is read again before the message names what is saved now (R-ASK-02). An asking rent
 * set before the latest lease started is not where the next lease starts (startingRent.ts), and the line says so (BW-2).
 */
function AskingRent({ page, onChanged, reloadPage }: { page: UnitPage; onChanged: () => Promise<void>; reloadPage: () => Promise<unknown> }) {
  const t = useT();
  const isAr = useIsAr();
  const pageApi = useContext(BuildingsApiContext);
  const form = useStandardForm();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  // A refusal of the amount or a stale save is said beside the field ('stale' is worded from the unit as read again, so
  // it names what is saved now); any other failure is the shared banner with «إعادة المحاولة» (P5.3, UI-AR-3).
  const [error, setError] = useState<string>('');
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [saved, setSaved] = useState(false);
  const key = useRef('');
  const editButton = useRef<HTMLButtonElement>(null);
  // Closing the field (saved or not) puts the focus back on «تعديل», once it is drawn again.
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    editButton.current?.focus();
  }, [editing]);
  // Beside a running lease, it is the next lease's (UI-AR-4).
  const label = page.lease ? t('الإيجار المطلوب للعقد القادم (سنوياً)', 'Asking rent for the next lease (yearly)') : t('الإيجار المطلوب (سنوياً)', 'Asking rent (yearly)');
  const errorId = useId();
  const current = page.asking_rent != null && page.asking_rent !== '' && Number.isFinite(Number(page.asking_rent)) ? Number(page.asking_rent) : null;
  // The lease forms start from the latest lease's rent when that lease was approved after the asking rent was set,
  // compared as whole moments (RV-ASK-1, pm-lease's startingRent.ts and 20261208640000): a lease not approved yet, or one
  // approved earlier that starts later, leaves the asking rent current. An older server without last_approved_at keeps
  // the earlier rule (set before the latest lease's start day).
  const setAt = page.asking_rent_set_at ? String(page.asking_rent_set_at) : '';
  const approvedAt = page.last_approved_at ? String(page.last_approved_at) : '';
  const lastStart = page.last_starts_on ? String(page.last_starts_on).slice(0, 10) : '';
  const byApproval = 'last_approved_at' in page;
  const behind = current !== null && Boolean(setAt) && (byApproval
    ? Boolean(approvedAt) && new Date(setAt).getTime() < new Date(approvedAt).getTime()
    : Boolean(lastStart) && setAt.slice(0, 10) < lastStart);
  const canEdit = page.can.asking_rent === true;
  const open = () => { setValue(current === null ? '' : String(current)); setError(''); setFailure(null); setSaved(false); key.current = requestKey(); setEditing(true); };
  const close = () => { refocus.current = true; setEditing(false); setError(''); setFailure(null); };
  // A message about what was typed goes as soon as it is changed (UI-AR-2).
  const change = (next: string) => { setValue(next); setError(''); };
  const positive = (raw: string) => (raw.trim() !== '' && !leaseMoneyValid(raw, true)
    ? t('اكتب إيجاراً سنوياً أكبر من صفر، بمنزلتين عشريتين كحد أقصى، أو اتركه فارغاً لإزالته.', 'Write a yearly rent above 0, with at most two decimal places, or leave it empty to remove it.') : undefined);
  const save = async (): Promise<boolean> => {
    if (busy) return false;
    setBusy(true); setError('');
    try {
      await pageApi.askingRentSet({ id: page.id, expected_version: page.version, asking_rent: value.trim(), request_key: key.current });
      setFailure(null); refocus.current = true; setEditing(false); setSaved(true);
      await onChanged();
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.startsWith('stale')) {
        setFailure(null);
        key.current = requestKey();
        await onChanged();
        await reloadPage();
        setError('stale');
      } else if (message.startsWith('asking_rent_invalid')) {
        setFailure(null); setError(pmError(e, isAr));
      } else setFailure((f) => ({ message: pmError(e, isAr), attempt: (f?.attempt ?? 0) + 1 }));
      return false;
    } finally { setBusy(false); }
  };
  if (editing) {
    return <div className="pm-props__asking pm-props__asking--editing" onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(); } }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt}
        onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      <StandardForm form={form} className="pm-props__asking-form" onSubmit={() => { void save(); }}>
        <PmMoneyField label={label} value={value} onChange={change} autoFocus disabled={busy} validate={positive}
          hint={t('اتركه فارغاً لإزالته. يبدأ منه إيجار العقد القادم لهذه الوحدة.', 'Leave it empty to remove it. The next lease of this unit starts from it.')}
          aria-describedby={error ? errorId : undefined} />
        {error && <p id={errorId} className="pm-props__error" role="alert">{error !== 'stale' ? error : current === null
          ? t('غيّر شخص آخر هذه الوحدة قبلك، فقرأناها من جديد، والإيجار المطلوب الآن غير محدد: راجع ما كتبته واضغط «حفظ» مرة أخرى.', 'Someone else changed this unit first, so it was read again; its asking rent is now not set. Check what you typed and press Save again.')
          : t(`غيّر شخص آخر هذه الوحدة قبلك، فقرأناها من جديد، والإيجار المطلوب الآن ${money(current, 'ar')}: راجع ما كتبته واضغط «حفظ» مرة أخرى.`, `Someone else changed this unit first, so it was read again; its asking rent is now ${money(current, 'en')}. Check what you typed and press Save again.`)}</p>}
        <div className="pm-props__buttons">
          <Button type="submit" busy={busy}>{t('حفظ', 'Save')}</Button>
          <Button type="button" tone="secondary" disabled={busy} onClick={close}>{t('إلغاء', 'Cancel')}</Button>
        </div>
      </StandardForm>
    </div>;
  }
  return <div className="pm-props__asking">
    <dl className="pm-props__facts"><div><dt>{label}</dt><dd>
      {current === null ? <span className="pm-props__quiet">{t('لم يُحدَّد', 'Not set')}</span> : <Num>{money(current, isAr ? 'ar' : 'en')}</Num>}
      {current !== null && page.asking_rent_set_at && <span className="pm-props__quiet"> · {t('حُدّد', 'set')} <Num>{shortDay(page.asking_rent_set_at, isAr)}</Num></span>}
    </dd></div></dl>
    {canEdit && <Button ref={editButton} tone="secondary" result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}
      aria-label={current === null ? t('تحديد الإيجار المطلوب', 'Set the asking rent') : t('تعديل الإيجار المطلوب', 'Edit the asking rent')} onClick={open}>{current === null ? t('تحديد', 'Set') : t('تعديل', 'Edit')}</Button>}
    {behind && <p className="pm-props__quiet pm-props__asking-behind">{byApproval ? t(
      `حُدّد قبل اعتماد آخر عقد (${shortDay(approvedAt, true)})، فالعقد القادم يبدأ من إيجار ذلك العقد ما لم تحدّده من جديد.`,
      `Set before the latest lease was approved (${shortDay(approvedAt, false)}), so the next lease starts from that lease's rent unless you set it again.`) : t(
      `حُدّد قبل بدء آخر عقد (${shortDay(lastStart, true)})، فالعقد القادم يبدأ من إيجار ذلك العقد ما لم تحدّده من جديد.`,
      `Set before the latest lease started (${shortDay(lastStart, false)}), so the next lease starts from that lease's rent unless you set it again.`)}</p>}
  </div>;
}

function LeaseCard({ page, access }: { page: UnitPage; access: ReturnType<typeof useRecordAccess> }) {
  const t = useT();
  const openRecord = useOpenRecord();
  // «إنشاء عقد لهذه الوحدة» (owner, 6 Dec): the one-step lease creation for whoever holds pm.leasing.create_lease, else
  // the leasing request from a vacant unit (its own key and leasing management), as the leasing page decides
  // (PropertyWorkspace). Shown only on a vacant unit free for a new lease (can.lease_free) with no lease being drafted.
  const createLease = useHas('property', 'pm.leasing.create_lease');
  const fromUnitPage = useCanAccessPage('pm_lease_from_unit');
  const manageLeasing = useHas('property', 'pm.leasing.manage');
  const l = page.lease;
  if (!l) {
    const canStart = page.can.lease_free && !page.pending_lease && (createLease || (fromUnitPage && manageLeasing));
    return <Card title={t('العقد الحالي', 'Current lease')} id="pm-unit-lease"
      actions={canStart && <Button tone="secondary" onClick={() => openRecord(pmLinks.leaseFromUnit(page.id))}>{t('إنشاء عقد لهذه الوحدة', 'Create a lease for this unit')}</Button>}>
      <p className="pm-props__quiet">{t('لا عقد على هذه الوحدة.', 'No lease on this unit.')}</p>
      {page.pending_lease && <p>{t('عقد قيد الإعداد: ', 'A lease is being prepared: ')}
        <RecordLink href={pmLinks.lease(page.pending_lease.id)} allowed={access.lease}><Num>{page.pending_lease.number ?? t('مسودة', 'draft')}</Num></RecordLink></p>}
    </Card>;
  }
  const facts: Array<[string, ReactNode]> = [
    [t('العقد', 'Lease'), <RecordLink href={pmLinks.lease(l.id)} allowed={access.lease}>{l.number ?? '—'}</RecordLink>],
    [t('المستأجر', 'Tenant'), l.tenant ? <RecordLink href={pmLinks.person(l.tenant.id, 'tenant')} allowed={access.person}>{l.tenant.name ?? '—'}</RecordLink> : '—'],
    // The term, the rent and its cycle, and the payments are the boxes above (P13.S3, said once: P13.S2.2).
    [t('رقم إيجار', 'Ejar number'), <Num>{l.ejar_number ?? t('لم يُسجّل', 'Not recorded')}</Num>],
  ];
  return <Card title={t('العقد الحالي', 'Current lease')} id="pm-unit-lease">
    <dl className="pm-props__facts pm-props__facts--two">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </Card>;
}
