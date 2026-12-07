/**
 * One managed unit as a record page (SPEC L2), opened from «الأملاك» in the same section (?unit=<id>): who and what it
 * is with its four states, the next step with its one main button, then its details, who is in charge, its states,
 * its owners and its change history. Every change is the same database call the old panel made (app_pm_unit,
 * app_pm_property); the database names what blocks a change, and its refusal is shown in the person's words.
 */
import { quickPerson } from '../PmNewPerson';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, CircleAlert, FileText, Flag, History, House, Paperclip, UserCheck, UserCog, Users } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { useCanAccessPage } from '@/hooks/usePermission';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { PmApiContext, requestKey, type Person, type PropertyMatch, type Row, type SoldBuyer, type UnitDetail, type UnitViewers } from '@/lib/propertyManagement/api';
import { ALERTS, BLOCKERS, KEYS, READINESS, pmError, storedText, word } from '@/lib/propertyManagement/labels';
import { riyadhToday, text, useIsAr, useT } from '../parts';
import { EJAR_DETAILS_INTRO, EjarDetailsTask } from '../EjarDetailsTask';
import { RecordPapers } from '../EjarDetailsPapers';
import { unitTypeWord } from './unitType';
import {
  BuyerFields, BuyerLine, Card, HistoryList, Initials, MatchList, NoManagerNotice, Pick, StateChip, StatePills, Warn, buildingName, buyerChoice, buyerMissing, buyerPayload,
  cleanShare, dayWords, isDuplicateRefusal, roundShare, shareIsValid, personName, salesStatus, useLatestLoad, type BuyerChoice, type PickOption,
} from './pieces';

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
  maintenance: { page: 'pm_maintenance', ar: 'الصيانة', en: 'Maintenance' },
  agreements: { page: 'pm_agreements', ar: 'اتفاقيات الإدارة', en: 'Agreements' },
};

export default function UnitRecord({ id, buildings, staff, fallbackHref, backLabel, onChanged, notice }: {
  id: string; buildings: Row[]; staff: Person[]; fallbackHref: string; backLabel: string; onChanged: () => void;
  /** A message left by the add form that opened this unit (a unit saved without its owner). */
  notice?: ReactNode;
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
  const Back = backIcon(standardDirection(language));
  const navigate = useNavigate();
  // F5: back returns to the list as it was left, its filters and scroll kept; a shared link goes to the list.
  const { back: onBack } = useBackWithState({ fallbackHref, navigate, ready: Boolean(unit.data) || Boolean(unit.error) });
  const canGo: Record<GoSection, boolean> = {
    leasing: useCanAccessPage('pm_leasing'), maintenance: useCanAccessPage('pm_maintenance'), agreements: useCanAccessPage('pm_agreements'),
  };
  const loaded = unit.data as UnitDetail | null;
  // The Sales buyer of a sold developer's unit, loaded once: the next step when they are not its owner yet.
  const sold = loaded?.inventory?.sales_status === 'sold' && Boolean(loaded.can.ownership);
  const buyer = useLatestLoad((a) => (sold && loaded?.inventory ? a.soldBuyer(loaded.inventory.id) : Promise.resolve(null)),
    `${loaded?.inventory?.id ?? ''}|${sold}|${loaded?.version ?? ''}|${(loaded?.ownership_history as Row[] | undefined)?.length ?? 0}`);
  const offer = buyer.data?.found && !buyer.data.owner ? buyer.data : null;
  // C2: the record's title takes focus when it opens, so a screen reader starts at what was opened.
  const heading = useRef<HTMLElement>(null);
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
  let identity = null;
  let stats = null;
  let mainOnPhone = null;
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
    // The next step is not repeated among the state buttons; recording the occupancy covers both of its buttons.
    // A step the database would refuse is not offered as a button; what stops it is said in words below (tested 7 Dec 2026).
    const blockedStep = (s: Step) => (s.key === 'readiness:ready' && d.blockers.ready.length > 0) || (s.key === 'marketing:approved' && d.blockers.approve.length > 0)
      || (s.key === 'marketing:published' && d.blockers.publish.length > 0);
    // What stops a step is said only while that step is still ahead (a published unit is not told what stops publishing).
    const stillOpen = { ready: d.readiness !== 'ready', approve: ['not_authorised', 'withdrawn'].includes(d.marketing), publish: d.marketing !== 'published' };
    const otherSteps = plan.steps.filter((s) => s.key !== next?.key && !(next?.kind === 'occupancy' && s.field === 'occupancy') && !blockedStep(s));
    const alerts = d.alerts.filter((a) => a !== 'no_manager');
    const mainButton = next?.run && <Button fullWidth={narrow} busy={busy === next.key} onClick={next.run} aria-haspopup={next.step && !next.step.reason ? undefined : 'dialog'}>{next.label}</Button>;
    mainOnPhone = narrow ? mainButton : null;
    // P5.3: an at-once step that failed says why beside where it was pressed, with «إعادة المحاولة».
    const failureBanner = failure && <FailureBanner message={failure.message} attempt={failure.attempt}
      onRetry={async () => { if (!await runAtOnce(failure.step)) throw new Error(failure.message); }} onClose={() => setFailure(null)} />;
    const facts: Array<[string, ReactNode]> = [
      [t('رقم الوحدة', 'Unit number'), <Num>{text(d.unit_number) || '—'}</Num>],
      [t('الدور', 'Floor'), <Num>{text(d.floor) || '—'}</Num>],
      [t('المساحة', 'Area'), <Num>{d.area ? `${d.area} ${t('م²', 'm²')}` : '—'}</Num>],
      [t('الغرف', 'Bedrooms'), <Num>{d.bedrooms ?? '—'}</Num>],
      [t('النوع', 'Type'), <bdi>{unitTypeWord(d.unit_type, isAr) || '—'}</bdi>],
      [t('المفاتيح', 'Keys'), word(KEYS, d.keys_with, isAr)],
      // A unit PM made in Projects & Inventory is no developer's: its status there is «Managed, not for sale».
      ...(d.inventory ? [[d.inventory.sales_status === 'managed' ? t('الحالة في المشاريع والمخزون', 'Status in Projects & Inventory') : t('حالة البيع لدى المطور', 'Developer\'s sales status'), <>{salesStatus(d.inventory.sales_status, isAr)} <span className="pm-props__quiet">{t('(للقراءة فقط)', '(read only)')}</span></>] as [string, ReactNode]] : []),
      [t('الاتفاقية', 'Agreement'), <Num>{d.agreement?.number ?? t('لا توجد', 'None')}</Num>],
    ];

    identity = <div className="pm-props__identity">
      <StatePills u={d} />
      {alerts.length > 0 && <p className="pm-props__alerts">{alerts.map((a) => word(ALERTS, a, isAr)).join(' · ')}</p>}
    </div>;
    // The unit at a glance (as the contract request's record head): where it is, who runs it, who owns it, its agreement.
    const held = d.owners.reduce((sum, o) => sum + Number(o.share || 0), 0);
    stats = <dl className="pm-props__head-stats">
      <div><dt>{t('المبنى', 'Building')}</dt><dd>{d.building ? <bdi>{buildingName(d.building as Row, isAr)}</bdi> : t('بلا مبنى', 'No building')}</dd></div>
      <div><dt>{t('المسؤول', 'Manager')}</dt><dd>{d.manager ? <bdi>{personName(d.manager, isAr)}</bdi> : t('لا أحد', 'Nobody')}</dd></div>
      <div><dt>{t('الملاك', 'Owners')}</dt><dd>{d.owners.length ? <Num>{`${t(d.owners.length === 1 ? 'مالك واحد' : d.owners.length === 2 ? 'مالكان' : `${d.owners.length} ملاك`, `${d.owners.length} ${d.owners.length === 1 ? 'owner' : 'owners'}`)} · ${roundShare(held)}%`}</Num> : t('غير مسجلين', 'Not recorded')}</dd></div>
      <div><dt>{t('الاتفاقية', 'Agreement')}</dt><dd>{d.agreement?.number ? <Num>{d.agreement.number}</Num> : t('لا توجد', 'None')}</dd></div>
    </dl>;
    const stateLabels: Array<['occupancy' | 'lease_state' | 'readiness' | 'marketing', string]> = [
      ['occupancy', t('الإشغال', 'Occupancy')], ['lease_state', t('العقد', 'Lease')], ['readiness', t('الجاهزية', 'Readiness')], ['marketing', t('التسويق', 'Marketing')],
    ];
    body = <div className="pm-props__columns"><div className="pm-props__main">
      <Card title={t('الخطوة التالية', 'Next step')} id="pm-unit-next" tone="next" icon={<Flag />}>
        {next ? <>
          <p className="pm-props__next-why">{next.why}</p>
          {!narrow && mainButton && <div>{mainButton}</div>}
          {go && <div><Button tone="secondary" onClick={() => navigate(`/property-management/${next.go}`)}>{t(`افتح «${go.ar}»`, `Open ${go.en}`)}</Button></div>}
        </> : <p>{t('لا ينقص هذه الوحدة شيء تستطيع فعله الآن.', 'Nothing this unit needs is yours to do now.')}</p>}
        {failure && failure.step.key === next?.key && failureBanner}
      </Card>

      <Card title={t('تفاصيل الوحدة', 'Unit details')} id="pm-unit-details" icon={<House />}>
        <dl className="pm-props__facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </Card>

      <Card title={t('المسؤول عن الوحدة', 'Who is in charge')} id="pm-unit-charge" icon={<UserCog />}
        actions={can.manage && next?.key !== 'assign' && <Button tone="secondary" icon={<Users aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setSheet({ kind: 'assign' })}>{d.building ? t('تغيير المسؤول', 'Change the manager') : t('اختيار المبنى والمسؤول', 'Choose the building and manager')}</Button>}>
        <div className="pm-props__owner">
          {d.manager ? <Initials name={personName(d.manager, isAr)} /> : null}
          <span className="pm-props__owner-words">
            {d.manager ? <strong><bdi>{personName(d.manager, isAr)}</bdi></strong> : <strong>{t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.')}</strong>}
            <span className="pm-props__owner-dates">{d.building ? `${t('المبنى', 'Building')}: ${buildingName(d.building as Row, isAr)}` : t('الوحدة ليست في مبنى.', 'The unit is in no building.')}</span>
          </span>
        </div>
      </Card>

      <Card title={t('الحالة', 'State')} id="pm-unit-state" icon={<Activity />}>
        <dl className="pm-props__states">{stateLabels.map(([dimension, label]) => <div key={dimension}><dt>{label}</dt><dd><StateChip dimension={dimension} code={d[dimension]} /></dd></div>)}</dl>
        {otherSteps.length > 0 && <div className="pm-props__stack">
          <span className="pm-props__pick-label">{t('تغيير الحالة', 'Change the state')}</span>
          <div className="pm-props__buttons">
            {otherSteps.map((s) => <Button key={s.key} tone="secondary" busy={busy === s.key} disabled={Boolean(busy)} aria-haspopup={s.reason ? 'dialog' : undefined} onClick={() => start(s)}>{s.label}</Button>)}
          </div>
        </div>}
        {failure && failure.step.key !== next?.key && failureBanner}
        {([['ready', t('ما يمنع الجاهزية', 'What stops "ready"')], ['approve', t('ما يمنع الاعتماد', 'What stops approval')], ['publish', t('ما يمنع النشر', 'What stops publishing')]] as const).map(([k, label]) =>
          d.blockers[k].length > 0 && stillOpen[k] && <p key={k} className="pm-props__blocker"><CircleAlert aria-hidden="true" /><span>{label}: {blockerWords(k)}</span></p>)}
      </Card>

      <OwnersCard unit={d} offer={next?.kind === 'buyer' ? null : offer} onOwner={() => setSheet({ kind: 'owner' })} onBuyer={() => setSheet({ kind: 'buyer' })} onEnd={(o) => setSheet({ kind: 'end', ownership: o })} hideAdd={next?.key === 'owner'} />
    </div>

    {/* From 1440 px a side column: Ejar, papers and the history (below that, after the owners). */}
    <aside className="pm-props__side">
      <Card title={t('بيانات إيجار', 'Ejar details')} id="pm-unit-ejar" icon={<FileText />}>
        <p>{t(...EJAR_DETAILS_INTRO.unit)}</p>
        <div className="pm-props__buttons">
          <Button tone="secondary" onClick={() => setEjar('unit')}>{t('بيانات إيجار للوحدة', 'The unit\'s Ejar details')}</Button>
          {d.building && <Button tone="secondary" onClick={() => setEjar('building')}>{t('بيانات إيجار للمبنى', 'The building\'s Ejar details')}</Button>}
        </div>
        {!d.building && <p className="pm-props__quiet">{t('الوحدة ليست في مبنى، وإيجار يحتاج عقاراً لكل وحدة: اختر مبناها من «اختيار المبنى والمسؤول».', 'The unit is in no building, and Ejar needs a property for every unit: choose its building from "Choose the building and manager".')}</p>}
      </Card>

      <Card title={t('الأوراق', 'Papers')} id="pm-unit-papers" icon={<Paperclip />}>
        <RecordPapers entity="unit" id={d.id} />
      </Card>

      {can.history && <Card title={t('سجل التغييرات', 'Change history')} id="pm-unit-history" icon={<History />}
        actions={<Button tone="quiet" icon={<History aria-hidden="true" />} aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>{showHistory ? t('إخفاء', 'Hide') : t('عرض', 'Show')}</Button>}>
        {showHistory && <HistoryList entity="unit" id={d.id} />}
      </Card>}
    </aside></div>;
  }
  // A building PM put in Projects & Inventory is a project of the same name, and a unit with no building is a project
  // named after the unit: say each name once.
  const subtitle = d ? [d.building ? buildingName(d.building as Row, isAr) : '',
    d.project?.name && d.project.name !== d.label && !(d.building && [d.building.name, d.building.name_en].includes(d.project.name)) ? d.project.name : '', d.owners.map((o) => o.name).join(isAr ? '، ' : ', ')].filter(Boolean).join(' · ') : '';

  return <div className="pm-props pm-props--record" dir={standardDirection(language)}>
    <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{backLabel}</Button></div>
    {notice}
    {/* The record's head (as the contract request's): the unit, where it is, its four states, then its figures. */}
    <header ref={heading} className="pm-props__head">
      <div className="pm-props__head-who">
        <h1>{d ? d.label : t('الوحدة', 'Unit')}</h1>
        {subtitle && <p className="pm-props__head-sub"><bdi>{subtitle}</bdi></p>}
        {identity}
      </div>
      {stats}
    </header>
    <ScreenState
      status={status}
      loading={{ variant: 'record-body', label: t('جارٍ التحميل…', 'Loading…') }}
      empty={{ message: unit.error || t('هذه الوحدة غير متاحة.', 'This unit is not available.'), action: { label: backLabel, icon: <Back />, onClick: onBack } }}
      failed={{ message: unit.error, onRetry: async () => { if (!await unit.reload()) throw new Error(unit.error); } }}
      noAccess={{ message: t('لا تملك صلاحية عرض هذه الوحدة.', 'You do not have access to this unit.') }}
    >
      {body}
    </ScreenState>
    {mainOnPhone && <>
      <div aria-hidden="true" className="pm-props__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{mainOnPhone}</div></div>
    </>}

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

function OwnersCard({ unit: d, offer, onOwner, onBuyer, onEnd, hideAdd }: {
  unit: UnitDetail; offer: SoldBuyer | null; onOwner: () => void; onBuyer: () => void; onEnd: (o: Row) => void; hideAdd: boolean;
}) {
  const isAr = useIsAr();
  const t = useT();
  return <Card title={t('الملاك', 'Owners')} id="pm-unit-owners" icon={<UserCheck />}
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
    {(d.ownership_history as Row[]).length > 0 && <ul className="pm-props__owners">{(d.ownership_history as Row[]).map((o) => <li key={String(o.id)} className={o.until ? 'pm-props__owner--ended' : undefined}>
      {/* Initials, the name, the share as a bar of 100%, and from when to when (after 21st.dev «Avatar Stack» and «Traffic Bars»). */}
      <span className="pm-props__owner pm-props__owner-line">
        <Initials name={text(o.name)} />
        <span className="pm-props__owner-words">
          <strong><bdi>{text(o.name)}</bdi></strong>
          <span className="pm-props__share">
            <span className="pm-props__share-bar" aria-hidden="true"><span style={{ inlineSize: `${Math.min(100, Math.max(0, Number(o.share) || 0))}%` }} /></span>
            <Num className="pm-props__share-value">{`${String(o.share)}%`}</Num>
          </span>
          <span className="pm-props__owner-dates"><Num>{dayWords(o.since, isAr)}</Num>{o.until ? <> → <Num>{dayWords(o.until, isAr)}</Num></> : ` → ${t('حتى الآن', 'now')}`}
            {o.end_reason ? <> ({storedText(text(o.end_reason), isAr)})</> : null}</span>
        </span>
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
    <StandardForm form={form} className="pm-props__stack pm-props__sheet" onSubmit={() => { void submit(); }}>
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
  // Owner decision 7 Dec 2026 (Saad): a unit's building is set once (from the contract request or when the unit is
  // added); moving it would break the management agreement, so only a unit with no building can be given one here.
  return <Overlay open onClose={onClose} title={startBuilding ? t('تغيير المسؤول', 'Change the manager') : t('اختيار المبنى والمسؤول', 'Choose the building and manager')}
    primary={{ label: t('حفظ المسؤول', 'Save who is in charge'), busy, disabledReason: waiting ? t('اختر مسؤولاً، أو ضع علامة على «أحفظها بلا مسؤول».', 'Choose a manager, or tick “Save it with nobody in charge”.') : undefined, onClick: () => { void save(); } }}
    secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack pm-props__sheet" onSubmit={() => { void save(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      {!startBuilding && <Pick label={t('المبنى', 'Building')} options={buildingOptions} value={building || NONE} onChange={pick(setBuilding)} recentKey="pm-unit-building" />}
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
    <StandardForm form={form} className="pm-props__stack pm-props__sheet" onSubmit={() => { void save(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      <div className="pm-props__stack">
        <SearchPicker label={t('المالك', 'Owner')} searchPlaceholder={t('ابحث عن الشخص', 'Find the person')} recentKey="pm-owner-party" value={party}
          options={people.map((p) => ({ value: String(p.id), label: text(p.name), description: p.phone ? formatPhone(latinDigits(text(p.phone))) : undefined }))}
          onChange={(v) => { setParty(v); setPartyError(''); }}
          onSearch={async (q) => { if (q.trim().length >= 2) setPeople((await api.parties({ q })).parties); }}
          // Someone not in People yet is added from inside this list by name (owner brief 6 Dec 2026): no jump to People, no second pop-up.
          onCreate={async (name) => { const made = await quickPerson(api, name); setPeople((old) => [...old, { id: made.value, name: made.label }]); return made; }} />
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
    <StandardForm form={form} className="pm-props__stack pm-props__sheet" onSubmit={() => { void save(); }}>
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
    <StandardForm form={form} className="pm-props__stack pm-props__sheet" onSubmit={() => { void submit(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await submit()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
      <p>{t(`تنتهي حصة ${text(ownership.name)} اليوم، وتبقى في سجل الملكية. لا يُلغى الإنهاء من هنا.`, `${text(ownership.name)}'s share ends today and stays in the ownership history. Ending cannot be taken back here.`)}</p>
      <TextField label={t('سبب إنهاء الملكية', 'Why does this ownership end?')} value={reason} maxLength={500} required onChange={setReason}
        validate={(v) => (v.trim() ? undefined : t('اكتب السبب.', 'Write the reason.'))} />
    </StandardForm>
  </Overlay>;
}
