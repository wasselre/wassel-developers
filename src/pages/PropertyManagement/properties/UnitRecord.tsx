/**
 * One managed unit as a record page (SPEC L2), opened from «الأملاك» in the same section (?unit=<id>): who and what it
 * is with its four states, the next step with its one main button, then its details, who is in charge, its states,
 * its owners and its change history. Every change is the same database call the old panel made (app_pm_unit,
 * app_pm_property); the database names what blocks a change, and its refusal is shown in the person's words.
 */
import { useContext, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { History, UserCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { PmApiContext, requestKey, type Person, type PropertyMatch, type Row, type UnitDetail, type UnitViewers } from '@/lib/propertyManagement/api';
import { ALERTS, BLOCKERS, KEYS, READINESS, pmError, storedText, word } from '@/lib/propertyManagement/labels';
import { riyadhToday, text, useIsAr, useT } from '../parts';
import {
  BuyerFields, BuyerLine, Card, HistoryList, MatchList, NoManagerNotice, Pick, StatePills, Warn, buildingName, buyerChoice, buyerMissing, buyerPayload,
  dayWords, isDuplicateRefusal, personName, salesStatus, useLatestLoad, type BuyerChoice, type PickOption,
} from './pieces';

const NONE = '-';

export interface Step { key: string; field: 'occupancy' | 'keys_with' | 'readiness' | 'marketing'; value: string; label: string; reason: boolean }
type Sheet =
  | { kind: 'reason'; step: Step }
  | { kind: 'assign' }
  | { kind: 'owner' }
  | { kind: 'buyer' }
  | { kind: 'end'; ownership: Row };
interface Failure { message: string; attempt: number }
interface StepFailure extends Failure { step: Step }

export interface UnitNext { key: string; kind: 'assign' | 'owner' | 'step'; step?: Step; label: string; why: string }

/**
 * The steps this person may take on a unit, each hidden when the unit is already there (as the old panel), and the one
 * next step (L2.2) in the order a unit needs it: someone in charge, an owner, ready, then marketing forward.
 */
export function unitPlan(d: UnitDetail, isAr: boolean): { steps: Step[]; next: UnitNext | null; ready?: Step; forward?: Step } {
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
  const blockerWords = (k: 'ready' | 'approve' | 'publish') => d.blockers[k].map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ');
  const ready = steps.find((s) => s.key === 'readiness:ready');
  const forward = steps.find((s) => s.field === 'marketing' && !s.reason);
  const next: UnitNext | null =
    can.manage && d.alerts.includes('no_manager') ? { key: 'assign', kind: 'assign', label: t('تعيين المسؤول', 'Set who is in charge'), why: t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.') }
      : can.ownership && d.owners.length === 0 ? { key: 'owner', kind: 'owner', label: t('إضافة حصة ملكية', 'Add an ownership share'), why: t('لم يُسجّل مالك لهذه الوحدة.', 'No owner is recorded for this unit.') }
        : ready ? { key: ready.key, kind: 'step', step: ready, label: t('تسجيلها جاهزة', 'Mark it ready'),
          why: d.blockers.ready.length ? `${t('ما يمنع الجاهزية', 'What stops "ready"')}: ${blockerWords('ready')}` : `${t('الجاهزية الآن', 'Readiness now')}: ${word(READINESS, d.readiness, isAr)}` }
          : forward ? { key: forward.key, kind: 'step', step: forward, label: forward.label,
            why: forward.value === 'published'
              ? (d.blockers.publish.length ? `${t('ما يمنع النشر', 'What stops publishing')}: ${blockerWords('publish')}` : t('الوحدة معتمدة للتسويق ولم تُنشر بعد.', 'The unit is approved for marketing and not published yet.'))
              : (d.blockers.approve.length ? `${t('ما يمنع الاعتماد', 'What stops approval')}: ${blockerWords('approve')}` : t('الوحدة غير معتمدة للتسويق.', 'The unit is not approved for marketing.')) }
            : null;
  return { steps, next, ready, forward };
}

export default function UnitRecord({ id, buildings, staff, fallbackHref, backLabel, onChanged }: {
  id: string; buildings: Row[]; staff: Person[]; fallbackHref: string; backLabel: string; onChanged: () => void;
}) {
  const isAr = useIsAr();
  const t = useT();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const api = useContext(PmApiContext);
  const unit = useLatestLoad((a) => a.unit(id), id);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState<StepFailure | null>(null);
  const Back = backIcon(standardDirection(language));
  const navigate = useNavigate();
  // F5: back returns to the list as it was left, its filters and scroll kept; a shared link goes to the list.
  const { back: onBack } = useBackWithState({ fallbackHref, navigate, ready: Boolean(unit.data) || Boolean(unit.error) });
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
  let mainOnPhone = null;
  if (d) {
    const can = d.can;
    const plan = unitPlan(d, isAr);
    const run = (kind: UnitNext['kind']) => (kind === 'assign' ? () => setSheet({ kind: 'assign' }) : kind === 'owner' ? () => setSheet({ kind: 'owner' }) : undefined);
    const next = plan.next ? { ...plan.next, run: run(plan.next.kind) ?? (() => start(plan.next!.step!)) } : null;
    const blockerWords = (k: 'ready' | 'approve' | 'publish') => d.blockers[k].map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ');
    const otherSteps = plan.steps.filter((s) => s.key !== next?.key);
    const alerts = d.alerts.filter((a) => a !== 'no_manager');
    const mainButton = next && <Button fullWidth={narrow} busy={busy === next.key} onClick={next.run} aria-haspopup={next.key === 'marketing:approved' || next.key === 'marketing:published' ? undefined : 'dialog'}>{next.label}</Button>;
    mainOnPhone = narrow ? mainButton : null;
    // P5.3: an at-once step that failed says why beside where it was pressed, with «إعادة المحاولة».
    const failureBanner = failure && <FailureBanner message={failure.message} attempt={failure.attempt}
      onRetry={async () => { if (!await runAtOnce(failure.step)) throw new Error(failure.message); }} onClose={() => setFailure(null)} />;
    const facts: Array<[string, ReactNode]> = [
      [t('رقم الوحدة', 'Unit number'), <Num>{text(d.unit_number) || '—'}</Num>],
      [t('الدور', 'Floor'), <Num>{text(d.floor) || '—'}</Num>],
      [t('المساحة', 'Area'), <Num>{d.area ? `${d.area} ${t('م²', 'm²')}` : '—'}</Num>],
      [t('الغرف', 'Bedrooms'), <Num>{d.bedrooms ?? '—'}</Num>],
      [t('المفاتيح', 'Keys'), word(KEYS, d.keys_with, isAr)],
      ...(d.inventory ? [[t('حالة البيع لدى المطور', 'Developer\'s sales status'), <>{salesStatus(d.inventory.sales_status, isAr)} <span className="pm-props__quiet">{t('(للقراءة فقط)', '(read only)')}</span></>] as [string, ReactNode]] : []),
      [t('الاتفاقية', 'Agreement'), <Num>{d.agreement?.number ?? t('لا توجد', 'None')}</Num>],
    ];

    identity = <div className="pm-props__identity">
      <StatePills u={d} />
      {alerts.length > 0 && <p className="pm-props__alerts">{alerts.map((a) => word(ALERTS, a, isAr)).join(' · ')}</p>}
    </div>;
    body = <div className="pm-props__record-body">
      <Card title={t('الخطوة التالية', 'Next step')} id="pm-unit-next" tone="next">
        {next ? <>
          <p className="pm-props__next-why">{next.why}</p>
          {!narrow && <div>{mainButton}</div>}
        </> : <p>{t('لا ينقص هذه الوحدة شيء تستطيع فعله الآن.', 'Nothing this unit needs is yours to do now.')}</p>}
        {failure && failure.step.key === next?.key && failureBanner}
      </Card>

      <Card title={t('تفاصيل الوحدة', 'Unit details')} id="pm-unit-details">
        <dl className="pm-props__facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </Card>

      <Card title={t('المسؤول عن الوحدة', 'Who is in charge')} id="pm-unit-charge"
        actions={can.manage && next?.key !== 'assign' && <Button tone="secondary" icon={<Users aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setSheet({ kind: 'assign' })}>{t('تغيير المسؤول أو المبنى', 'Change the manager or building')}</Button>}>
        <p>{d.manager ? personName(d.manager, isAr) : <strong>{t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.')}</strong>}
          {d.building ? ` · ${t('المبنى', 'Building')}: ${buildingName(d.building as Row, isAr)}` : ''}</p>
      </Card>

      <Card title={t('الحالة', 'State')} id="pm-unit-state">
        <StatePills u={d} />
        {otherSteps.length > 0 && <div className="pm-props__stack">
          <span className="pm-props__pick-label">{t('تغيير الحالة', 'Change the state')}</span>
          <div className="pm-props__buttons">
            {otherSteps.map((s) => <Button key={s.key} tone="secondary" busy={busy === s.key} disabled={Boolean(busy)} aria-haspopup={s.reason ? 'dialog' : undefined} onClick={() => start(s)}>{s.label}</Button>)}
          </div>
        </div>}
        {failure && failure.step.key !== next?.key && failureBanner}
        {([['ready', t('ما يمنع الجاهزية', 'What stops "ready"')], ['publish', t('ما يمنع النشر', 'What stops publishing')]] as const).map(([k, label]) =>
          d.blockers[k].length > 0 && <p key={k} className="pm-props__blocker">{label}: {blockerWords(k)}</p>)}
      </Card>

      <OwnersCard unit={d} onOwner={() => setSheet({ kind: 'owner' })} onBuyer={() => setSheet({ kind: 'buyer' })} onEnd={(o) => setSheet({ kind: 'end', ownership: o })} hideAdd={next?.key === 'owner'} />

      {can.history && <Card title={t('سجل التغييرات', 'Change history')} id="pm-unit-history"
        actions={<Button tone="quiet" icon={<History aria-hidden="true" />} aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>{showHistory ? t('إخفاء', 'Hide') : t('عرض', 'Show')}</Button>}>
        {showHistory && <HistoryList entity="unit" id={d.id} />}
      </Card>}
    </div>;
  }

  return <div className="pm-props pm-props--record" dir={standardDirection(language)}>
    <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{backLabel}</Button></div>
    <PageTop title={d ? d.label : t('الوحدة', 'Unit')} phone={narrow}
      subtitle={d ? [d.building ? buildingName(d.building as Row, isAr) : '', d.project?.name, d.owners.map((o) => o.name).join(isAr ? '، ' : ', ')].filter(Boolean).join(' · ') || undefined : undefined} />
    {identity}
    <ScreenState
      status={status}
      loading={{ variant: 'record-body', label: t('جارٍ التحميل…', 'Loading…') }}
      empty={{ message: unit.error || t('هذه الوحدة غير متاحة.', 'This unit is not available.'), action: { label: backLabel, icon: <Back />, onClick: onBack } }}
      failed={{ message: unit.error, onRetry: async () => { if (!await unit.reload()) throw new Error(unit.error); } }}
      noAccess={{ message: unit.error }}
    >
      {body}
    </ScreenState>
    {mainOnPhone && <>
      <div aria-hidden="true" className="pm-props__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{mainOnPhone}</div></div>
    </>}

    {d && sheet?.kind === 'reason' && <ReasonSheet unit={d} step={sheet.step} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'assign' && <AssignSheet unit={d} staff={staff} buildings={buildings} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'owner' && <OwnershipSheet unit={d.id} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'buyer' && d.inventory && <BuyerSheet unit={d.id} inventory={d.inventory.id} onClose={close} onDone={async () => { close(); await done(); }} />}
    {d && sheet?.kind === 'end' && <EndOwnershipSheet unit={d.id} ownership={sheet.ownership} onClose={close} onDone={async () => { close(); await done(); }} />}
  </div>;
}

function OwnersCard({ unit: d, onOwner, onBuyer, onEnd, hideAdd }: { unit: UnitDetail; onOwner: () => void; onBuyer: () => void; onEnd: (o: Row) => void; hideAdd: boolean }) {
  const isAr = useIsAr();
  const t = useT();
  const sold = d.inventory?.sales_status === 'sold' && Boolean(d.can.ownership);
  const buyer = useLatestLoad((a) => (sold && d.inventory ? a.soldBuyer(d.inventory.id) : Promise.resolve(null)), `${d.inventory?.id ?? ''}|${sold}|${d.version}|${(d.ownership_history as Row[]).length}`);
  const offer = buyer.data?.found && !buyer.data.owner ? buyer.data : null;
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
        <strong><bdi>{text(o.name)}</bdi></strong> <Num>{`${String(o.share)}%`}</Num> · <Num>{dayWords(o.since, isAr)}</Num>{o.until ? <> → <Num>{dayWords(o.until, isAr)}</Num></> : null}
        {o.end_reason ? <span className="pm-props__quiet"> ({storedText(text(o.end_reason), isAr)})</span> : null}
      </span>
      {d.can.ownership && !o.until && <Button tone="quiet" aria-haspopup="dialog" onClick={() => onEnd(o)}>{t('إنهاء', 'End')}</Button>}
    </li>)}</ul>}
  </Card>;
}

/** A state step that asks a reason first (kept in the history), as before. */
function ReasonSheet({ unit, step, onClose, onDone }: { unit: UnitDetail; step: Step; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const marketing = step.field === 'marketing';
  const action = marketing
    ? (step.value === 'paused' ? t('إيقاف التسويق مؤقتاً', 'Pause marketing') : t('سحب من التسويق', 'Withdraw from marketing'))
    : `${t('تسجيل', 'Record')} «${step.label}»`;
  const submit = async (): Promise<boolean> => {
    if (busy || !form.check()) return false;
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
  return <Overlay open onClose={onClose} title={marketing ? action : `${t('تغيير الحالة', 'Change the state')}: ${step.label}`}
    primary={{ label: action, busy, onClick: () => { void submit(); } }} secondary={{ label: t('إلغاء', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="pm-props__stack" onSubmit={() => { void submit(); }}>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!await submit()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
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
    primary={{ label: t('حفظ', 'Save'), busy, disabledReason: waiting ? t('اختر مسؤولاً، أو ضع علامة على «أحفظها بلا مسؤول».', 'Choose a manager, or tick “Save it with nobody in charge”.') : undefined, onClick: () => { void save(); } }}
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

function OwnershipSheet({ unit, onClose, onDone }: { unit: string; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const form = useStandardForm();
  const [people, setPeople] = useState<Row[]>([]);
  const [party, setParty] = useState('');
  const [partyError, setPartyError] = useState('');
  const [share, setShare] = useState('100');
  const [since, setSince] = useState(riyadhToday());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const save = async (): Promise<boolean> => {
    const valid = form.check();
    setPartyError(party ? '' : t('اختر المالك.', 'Choose the owner.'));
    if (busy || !valid || !party) return false;
    setBusy(true);
    try {
      await api.property('ownership_add', { pm_unit_id: unit, party_id: party, share, effective_from: since });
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
        validate={(v) => { const n = Number(latinDigits(v)); return n > 0 && n <= 100 ? undefined : t('اكتب حصة أكبر من صفر وحتى 100.', 'Write a share above 0 and up to 100.'); }} />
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
