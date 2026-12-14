/**
 * One deal from the request to the keys (docs/sales/deals.md): the reservation's
 * progress card, then payment method and bank financing, the title transfer
 * (الإفراغ, which records the sale) and the handover, with the hold, notes and
 * the full timeline. Every rule is enforced in the database (app_deal_action);
 * this panel only offers the next steps. Each step carries its own evidence: the
 * bank's reference for financing, the deed or sale-contract number (or the
 * document) for the transfer, who received the keys (docs/sales/lead-to-keys.md).
 *
 * On the design standard (SPEC L2): a record in the page with back to the deals (C1, C2), the journey, then one
 * section per step. The current step's button is the screen's one main button. The reservation's progress card
 * (ProjectsInventory/ReservationGates) and the instalment schedule (Collections/DealSchedule) belong to other screens
 * and are shown as they are.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CircleDashed, Globe2 } from 'lucide-react';
import type { AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { modelByName } from '@/lib/projects/projectView';
import { useHas } from '@/lib/access/useAccess';
import { inventoryAction } from '@/lib/inventory/client';
import ReservationGates, { ReservationGateActionsContext } from '@/pages/ProjectsInventory/ReservationGates';
import {
  CLIENT_EVENTS, DealsApiContext, dealFlags, dealStage, eventLabel, FINANCING_LABEL, FINANCING_STEPS, FLAG_LABEL, STAGE_LABEL, TRANSFER_LABEL, TRANSFER_STEPS,
  riyadhDay, UNIT_OFF_SALE, type DealAction, type DealFlag, type DealRow, type DealStage, type FinancingStatus,
} from '@/lib/deals/deals';
import { dealError, dealMoneyError } from '@/lib/deals/errors';
import DealSchedule from '@/pages/Sales/Collections/DealSchedule';
import BuyerNationalAddress from './BuyerNationalAddress';
import { UnitPartsStrip } from '@/components/units/UnitPartsStrip';
import ClientMoney from './ClientMoney';
import { MoneyDecision } from './MoneyDecision';
import { DealMoneyApiContext, MONEY_STATE, undecidedLine, type DealMoney } from '@/lib/deals/money';
import { useUnitRefTitle } from '@/lib/projects/useUnitTitle';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { ScreenState } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useDraft } from '@/components/ui/standard/useDraft';
import {
  Choice, ChosenFile, Code, Facts, FailureInView, Note, Num, Section, dayLabel, latin, momentLabel, moneyText, nextFailure, readDecimal, refusalText,
  riyadhDayFrom, riyadhToday, useFocusTitle, useWords, type Failure,
} from '@/pages/Sales/Brokers/brokersStandard';
import '@/pages/Sales/Brokers/brokersStandard.css';

/** Uploading and opening files; local QA injects stand-ins. */
export interface DealFiles { upload: (file: File, reservation: AppRecord) => Promise<string>; open: (fileId: string) => Promise<void> }

const words = (e: unknown, isAr: boolean) => dealError(e, isAr);
/** Why the unit is off sale, from its sale status (unit_paused). */
const OFF_SALE_WHY: Record<string, [string, string]> = {
  leased: ['الوحدة مؤجرة الآن', 'The unit is leased now'],
  under_repair: ['الوحدة تحت الصيانة الآن', 'The unit is under repair now'],
  not_usable: ['الوحدة غير صالحة للاستخدام الآن', 'The unit is not fit for use now'],
  blocked: ['الوحدة موقوفة الآن', 'The unit is blocked now'],
};
const DANGER_FLAGS = new Set<DealFlag>(['unit_taken', 'unit_paused', 'hold_ended']);
/** Where each thing a deal waits for is done on the record (U1): a flag chip takes the person there. */
const FLAG_SECTION: Record<DealFlag, string> = {
  unit_taken: 'deal-reservation', unit_paused: 'deal-reservation', expiring: 'deal-reservation', hold_ended: 'deal-reservation', not_sent: 'deal-reservation', awaiting_confirmation: 'deal-reservation',
  refund_pending: 'deal-money', choose_method: 'deal-method', financing_stale: 'deal-financing', financing_decision: 'deal-financing',
  transfer_overdue: 'deal-transfer', handover_unplanned: 'deal-handover', handover_overdue: 'deal-handover',
};

/** Scrolls to a step's section and puts focus on its title, so the person lands on the step (U1). */
export function goToSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  section.scrollIntoView({ block: 'start' });
  const title = document.getElementById(`${id}-title`);
  if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}

/** A success line where the person acted, brought into view when it appears (U1). */
function DoneLine({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [text]);
  return <p ref={ref} role="status" className="brokers-note brokers-note--success">{text}</p>;
}

export default function DealPanel({ row, files, onClose, onChanged }: {
  row: DealRow; isAr: boolean; files: DealFiles; onClose: () => void; onChanged: () => void;
}) {
  const api = useContext(DealsApiContext);
  const moneyApi = useContext(DealMoneyApiContext);
  const [money, setMoney] = useState<DealMoney | null>(null);
  const injected = useContext(ReservationGateActionsContext);
  const { lang, isAr, t } = useWords();
  const { title: unitName } = useUnitRefTitle(isAr);
  const narrow = useNarrowScreen();
  const rmId = useAppStore((s) => modelByName(s.models, 'reservations')?.id ?? 'reservations');
  const stored = useAppStore((s) => (s.records[rmId] ?? []).find((r) => r.id === row.id));
  const holdsConfirm = useHas('sales', 'reservations.confirm');
  // Cancelling is the database's inventory_action rule: reservations.manage or inventory editing.
  const holdsManage = useHas('sales', 'reservations.manage');
  const editsInventory = useHas('inventory', 'projects.edit');
  const seesSchedule = useHas('sales', 'collections.view');
  const [state, setState] = useState<Awaited<ReturnType<typeof api.state>> | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<{ text: string; at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const reload = async () => {
    try { const [next, funds] = await Promise.all([api.state(row.id), moneyApi.load(row.id)]); setState(next); setMoney(funds); setLoadFailure(null); }
    catch (e) { const message = refusalText(e, isAr, 'load', words); setLoadFailure((c) => nextFailure(c, message)); throw new Error(message); }
  };
  useEffect(() => { setState(null); setMoney(null); setLoadFailure(null); setFailure(null); setDone(null); void reload().catch(() => undefined); }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusTitle(Boolean(state), '[data-deal-title]');
  // K1: Escape still goes back to the deals, unless a sheet or a picker is open or the person is typing.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;
      const active = document.activeElement;
      if (active && ['INPUT', 'TEXTAREA'].includes(active.tagName)) return;
      onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const run = async (action: DealAction, payload: Record<string, unknown>, ok: string, at: string) => {
    setBusy(true); setDone(null);
    try { await api.action(action, row.id, payload); setFailure(null); setDone({ text: ok, at }); await reload().catch(() => undefined); onChanged(); return true; }
    catch (e) { setFailure((c) => nextFailure(c, refusalText(e, isAr, 'save', words))); return false; }
    finally { setBusy(false); }
  };

  const r = (state?.reservation ?? {}) as Record<string, unknown>;
  // The panel's own view of the deal, from the fresh state when it has loaded.
  const live: DealRow = useMemo(() => (state ? {
    ...row,
    status: String(r.reservation_status ?? row.status) as DealRow['status'],
    expires_at: (r.expires_at as string) ?? row.expires_at,
    payment_method: (r.payment_method as DealRow['payment_method']) ?? null,
    money_state: money?.state ?? null,
    unconfirmed: money?.visible ? money.unconfirmed : row.unconfirmed,
    handover: { planned_date: r.handover_planned_date as string | undefined, completed_at: r.handover_completed_at as string | undefined, report_file_id: r.handover_report_file_id as string | undefined },
    financing: state.financing ? { id: state.financing.id, status: state.financing.financing_status as FinancingStatus, bank_name: (state.financing.bank_name as string) ?? null, last_step_at: (state.financing.last_step_at as string) ?? null } : null,
    transfer: state.transfer ? { id: state.transfer.id, status: state.transfer.transfer_status as never, transfer_date: (state.transfer.transfer_date as string) ?? null, last_step_at: (state.transfer.last_step_at as string) ?? null } : null,
  } : row), [state, money, row]); // eslint-disable-line react-hooks/exhaustive-deps
  const stage = dealStage(live);
  // Staff notes apart from what the system and the client recorded, newest first.
  const notes = useMemo(() => [...(state?.events ?? [])].filter((e) => e.action === 'deal_note').reverse(), [state]);
  const history = useMemo(() => [...(state?.events ?? [])].filter((e) => e.action !== 'deal_note').reverse(), [state]);
  const flags = dealFlags(live);
  const canWrite = !!state?.can_write;
  const sold = live.status === 'sold';
  const active = live.status === 'confirmed' || sold;
  const holdEnded = live.status === 'confirmed' && !!live.expires_at && new Date(live.expires_at).getTime() <= Date.now();
  const stepsDisabled = busy || !canWrite || holdEnded;
  const doneHere = (id: string) => (done && !failure && done.at === id ? <DoneLine text={done.text} /> : null);
  const stepsReason = !canWrite ? t('لا تملك تعديل هذه الصفقة.', 'You cannot change this deal.') : holdEnded ? t('انتهت مدة الحجز؛ يمدّدها مدير المبيعات أولاً.', 'The hold has ended; a sales manager extends it first.') : undefined;
  // A request whose unit another reservation won (Nuzul audit I02).
  const unitTaken = live.status === 'draft' && (state?.unit_status === 'reserved' || state?.unit_status === 'sold');
  // Leased, under repair, unfit or held since the request (the state carries the unit's sale status).
  const unitOffSale = live.status === 'draft' && !unitTaken && UNIT_OFF_SALE.has(state?.unit_status ?? ''); // unit-status-ok: app_deal_action's sale status
  const offSaleWhy = OFF_SALE_WHY[state?.unit_status ?? '']; // unit-status-ok: app_deal_action's sale status
  const reservation: AppRecord = stored ?? ({ id: row.id, model_id: rmId, data: r, created_at: row.created_at, updated_at: row.updated_at, version: 1 } as unknown as AppRecord);
  const upload = async (file: File) => files.upload(file, reservation);
  const openFile = (id: string) => { void files.open(id).catch((e) => setFailure((c) => nextFailure(c, refusalText(e, isAr, 'load', words)))); };
  // The progress card's actions refresh this deal too (local QA injects its own).
  const runInventory = async (action: string, id: string, payload: Record<string, unknown> = {}) => {
    if (injected) await injected.run(action, id, payload); else await inventoryAction(action, row.unit.id ?? undefined, id, payload);
    await reload().catch(() => undefined); onChanged();
  };
  const gateActions = useMemo(() => (injected ? { ...injected, run: runInventory } : null), [injected, row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The journey shown at the top: financing appears only for a financed deal.
  const journey: DealStage[] = ['requested', 'confirmed', ...(live.payment_method === 'financing' || live.financing ? ['financing' as const] : []), 'transfer', 'handover', 'completed'];
  const reached = journey.indexOf(stage);
  const Back = backIcon(standardDirection(lang));
  const plannedHandover = Boolean(r.handover_planned_date);
  // U1 / BW-1: the next step right after the header: what to do, why, and a way to it.
  const next: { title: string; section: string } | null = !state || stage === 'completed' || stage === 'closed' ? null
    : unitTaken ? { title: t('ألغِ هذا الطلب أو احجز للعميل وحدة أخرى', 'Cancel this request or reserve another unit for the client'), section: 'deal-reservation' }
    : unitOffSale ? { title: t('انتظر عودة الوحدة للبيع أو احجز للعميل وحدة أخرى', 'Wait for the unit to be back on sale, or reserve another unit for the client'), section: 'deal-reservation' }
      : stage === 'refund' ? { title: money?.state ? MONEY_STATE[money.state].waiting?.[isAr ? 0 : 1] ?? '' : '', section: 'deal-money' }
        : holdEnded ? { title: state.can_extend ? t('مدّد الحجز', 'Extend the hold') : t('اطلب تمديد الحجز من مدير المبيعات', 'Ask a sales manager to extend the hold'), section: 'deal-reservation' }
          : stage === 'requested' ? { title: t('أكمل خطوات الحجز وأكّده', 'Finish the reservation steps and confirm it'), section: 'deal-reservation' }
            : stage === 'confirmed' ? { title: t('اختر طريقة الدفع', 'Choose the payment method'), section: 'deal-method' }
              : stage === 'financing' ? { title: t('سجّل خطوة التمويل التالية', 'Record the next financing step'), section: 'deal-financing' }
                : stage === 'transfer' ? { title: t('سجّل خطوة الإفراغ التالية', 'Record the next transfer step'), section: 'deal-transfer' }
                  : { title: plannedHandover ? t('سلّم المفاتيح وسجّل من استلمها', 'Hand over the keys and record who received them') : t('حدد الموعد، ثم سلّم المفاتيح', 'Set the date, then hand over the keys'), section: 'deal-handover' };
  const why = stage === 'refund' && money?.state ? (money.state === 'decision' ? undecidedLine(live.status, live.unconfirmed) : MONEY_STATE[money.state].now)[isAr ? 0 : 1] : flags.length ? flags.map((f) => latin(FLAG_LABEL[f][isAr ? 0 : 1])).join(' · ') : `${t('المرحلة', 'Stage')}: ${STAGE_LABEL[stage][isAr ? 0 : 1]}`;
  const rep = isAr ? row.sales_rep.name_ar : row.sales_rep.name_en ?? row.sales_rep.name_ar;

  return (
    <div className={`brokers-screen${narrow ? ' brokers-screen--phone' : ''}`} dir={standardDirection(lang)} role="region" aria-label={t('الصفقة', 'Deal')}>
      <div className="brokers-sheet">
        <div><Button tone="quiet" icon={<Back />} onClick={onClose}>{t('الصفقات', 'Deals')}</Button></div>
        <h2 className="brokers-record-title" data-deal-title>{row.client.name ?? t('عميل', 'Client')}</h2>
        <p className="brokers-card__meta">{[row.project.name, unitName(row.unit)].filter(Boolean).join(' · ')}</p>
        <p className="brokers-card__meta">{[rep, row.number && <Code key="n">{row.number}</Code>].filter(Boolean).map((p, i) => <span key={i}>{i > 0 && ' · '}{p}</span>)}</p>
        <div className="brokers-chips">
          <StatusChip tone={stage === 'completed' ? 'success' : stage === 'closed' ? 'quiet' : 'sand'}>{STAGE_LABEL[stage][isAr ? 0 : 1]}</StatusChip>
          {r.source_request_id ? <StatusChip tone="quiet"><Globe2 aria-hidden="true" size={14} /> {t('طُلب من الموقع', 'Requested on the website')}</StatusChip> : null}
          {flags.map((f) => <button key={f} type="button" className="brokers-chip-link" onClick={() => goToSection(FLAG_SECTION[f])}>
            <StatusChip tone={DANGER_FLAGS.has(f) ? 'danger' : 'sand'}>{latin(FLAG_LABEL[f][isAr ? 0 : 1])}</StatusChip></button>)}
        </div>
        <Facts items={[
          { label: t('السعر', 'Price'), value: <Num>{moneyText(row.agreed_price, lang)}</Num> },
          { label: t('العربون', 'Deposit'), value: <Num>{moneyText(row.reservation_amount, lang)}</Num> },
        ]} />
        {stage !== 'refund' && stage !== 'closed' && <ol className="brokers-journey" aria-label={t('مراحل الصفقة', 'Deal journey')}>
          {journey.map((s, i) => <li key={s} className="brokers-journey__step" data-reached={i <= reached} aria-current={i === reached ? 'step' : undefined}>
            {i < reached || (s === 'completed' && reached === i) ? <CheckCircle2 aria-hidden="true" size={16} /> : <CircleDashed aria-hidden="true" size={16} />}
            {STAGE_LABEL[s][isAr ? 0 : 1]}
          </li>)}
        </ol>}
      </div>

      {next && <section className="brokers-next" aria-labelledby="deal-next-title">
        <div className="brokers-card__text">
          <h3 id="deal-next-title" className="brokers-next__eyebrow">{t('الخطوة التالية', 'Next step')}</h3>
          <p className="brokers-card__title">{next.title}</p>
          <p className="brokers-card__meta"><Num>{why}</Num></p>
        </div>
        <Button tone="secondary" fullWidth={narrow} onClick={() => goToSection(next.section)}>{t('انتقل إلى الخطوة', 'Go to the step')}</Button>
      </section>}
      {/* The one-line strip every unit page shares (docs/shared-unit.md): the deal's unit as Inventory and Property
          Management see it, after the next step (L2.2). This deal's own sale and, once transferred, its buyer as the
          owner are already the record's stage and title, so the strip leaves them out (P13.S2.2). It reads again when
          the deal moves the unit. */}
      <UnitPartsStrip key={row.unit.id ?? 'none'} unitId={row.unit.id} view="sales" refreshKey={`${live.status}:${live.transfer?.status ?? ''}:${live.handover.completed_at ?? ''}`}
        omit={active ? ['sale', ...(live.transfer?.status === 'completed' ? ['owner' as const] : [])] : undefined}
        onChanged={() => { void reload().catch(() => undefined); onChanged(); }} />
      {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}

      <ScreenState
        status={!state ? (loadFailure ? 'failed' : 'loading') : 'ready'}
        loading={{ variant: 'record-body', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: loadFailure?.message ?? '', attempt: loadFailure?.attempt ?? 1, onRetry: () => reload() }}
      >
        {state && <>
          {money && (money.state || (money.visible && (money.settlement || money.moved_in.length > 0))) && <ClientMoney tx={row.id} status={live.status} unconfirmed={live.unconfirmed} money={money} methods={money.visible ? money.payment_methods : []}
            onChanged={async () => { await reload().catch(() => undefined); onChanged(); }} />}
          <Section id="deal-reservation" title={t('الحجز', 'Reservation')}>
            {unitTaken && <p role="alert" className="brokers-note brokers-note--danger">
              {t('حُجزت هذه الوحدة لعميل آخر، فلا يمكن تأكيد هذا الطلب. ألغه مع ذكر السبب وقرار المبلغ إن كان العميل قد دفع، أو احجز له وحدة أخرى.',
                'This unit was reserved for another client, so this request cannot be confirmed. Cancel it with a reason and the decision on what the client paid, or reserve another unit for them.')}</p>}
            {unitOffSale && <p role="alert" className="brokers-note brokers-note--danger">
              {t(`${offSaleWhy?.[0] ?? 'الوحدة متوقفة عن البيع الآن'}، فلا يمكن تأكيد هذا الطلب حتى تعود للبيع. `, `${offSaleWhy?.[1] ?? 'The unit is off sale for now'}, so this request cannot be confirmed until it is back on sale. `)}
              {row.receipt_at
                ? t('وصل إيصال دفع العميل: ألغِ الطلب مع ذكر السبب وقرار المبلغ، أو احجز له وحدة أخرى.', 'The client\'s payment receipt is in: cancel the request with a reason and the decision on what the client paid, or reserve another unit for them.')
                : t('لا تطلب من العميل أي دفعة الآن، ويمكنك أن تحجز له وحدة أخرى.', 'Do not ask the client for any payment now; you can reserve another unit for them instead.')}</p>}
            <div className="brokers-legacy" data-legacy="reservation-gates">
              {(live.status === 'cancelled' || live.status === 'expired') && <Facts items={[
                { label: t('الحالة', 'Status'), value: live.status === 'cancelled' ? t('أُلغي الحجز', 'Cancelled') : t('انتهت مدته', 'Expired') },
                r.cancelled_at || r.expired_at ? { label: t('التاريخ', 'Date'), value: <Num>{momentLabel(r.cancelled_at ?? r.expired_at, lang)}</Num> } : null,
                r.cancel_reason ? { label: t('السبب', 'Reason'), value: String(r.cancel_reason), wide: true } : null,
              ]} />}
              <ReservationGateActionsContext.Provider value={gateActions}>
                <ReservationGates reservation={reservation} isAr={isAr} canAct={canWrite} canConfirm={holdsConfirm} busy={busy} run={runInventory} inDeal />
              </ReservationGateActionsContext.Provider>
            </div>
            {live.status === 'confirmed' && <Hold until={live.expires_at} ended={holdEnded} canExtend={state.can_extend} busy={busy}
              extended={r.hold_extension_reason as string | undefined}
              onExtend={(date, note) => run('extend_hold', { date, note }, t('تم تمديد الحجز.', 'The hold was extended.'), 'deal-reservation')} />}
            {doneHere('deal-reservation')}
            {(live.status === 'draft' || live.status === 'confirmed') && (holdsManage || editsInventory) && <div className="brokers-toolbar">
              <Button tone="secondary" icon={<icons.close />} disabled={busy} aria-haspopup="dialog" onClick={() => setCancelling(true)}>{t('إلغاء الحجز', 'Cancel the reservation')}</Button>
            </div>}
          </Section>

          {active && <Section id="deal-method" title={t('طريقة الدفع', 'Payment method')}>
            <Choice label={t('طريقة الدفع', 'Payment method')} value={live.payment_method ?? ''}
              disabled={stepsDisabled || live.transfer?.status === 'completed'}
              onChange={(m) => { if (m !== live.payment_method) void run('set_method', { payment_method: m }, m === 'cash' ? t('الدفع نقداً.', 'Paying cash.') : t('الدفع بتمويل بنكي.', 'Paying with bank financing.'), 'deal-method'); }}
              options={[{ value: 'cash', label: t('نقداً', 'Cash') }, { value: 'financing', label: t('تمويل بنكي', 'Bank financing') }]} />
            {!live.payment_method && <Note>{t('اختر كيف سيدفع العميل لتظهر الخطوة التالية.', 'Choose how the client pays to see the next step.')}</Note>}
            {stepsReason ? <Note>{stepsReason}</Note>
              : live.transfer?.status === 'completed' ? <Note>{t('لا تتغير طريقة الدفع بعد الإفراغ.', 'The payment method does not change after the title transfer.')}</Note> : null}
            {doneHere('deal-method')}
          </Section>}

          {seesSchedule && live.status !== 'draft' && <div className="brokers-legacy" data-legacy="deal-schedule">
            <DealSchedule reservationId={row.id} isAr={isAr} onChanged={() => { void reload().catch(() => undefined); }} />
          </div>}

          {active && (live.payment_method === 'financing' || state.financing) && <Section id="deal-financing" title={t('التمويل البنكي', 'Bank financing')}>
            <Steps steps={state.financing?.steps} label={(s) => FINANCING_LABEL[s as FinancingStatus]?.[isAr ? 0 : 1] ?? s} />
            <Facts items={[
              state.financing?.bank_name ? { label: t('البنك', 'Bank'), value: String(state.financing.bank_name) } : null,
              state.financing?.requested_amount ? { label: t('مبلغ التمويل', 'Amount'), value: <Num>{moneyText(state.financing.requested_amount, lang)}</Num> } : null,
              state.financing?.completion_reference ? { label: t('مرجع موافقة البنك', 'Bank approval reference'), value: <Code>{String(state.financing.completion_reference)}</Code> } : null,
            ]} />
            {state.financing?.completion_file_id ? <div className="brokers-toolbar"><Button tone="secondary" icon={<icons.fileText />} onClick={() => openFile(String(state.financing?.completion_file_id))}>{t('خطاب البنك', 'The bank letter')}</Button></div> : null}
            {live.payment_method === 'financing' && live.financing?.status !== 'completed' && <FinancingForm dealId={row.id} version={row.updated_at} disabled={stepsDisabled} disabledReason={stepsReason} main={stage === 'financing'} current={live.financing?.status}
              bank={String(state.financing?.bank_name ?? '')} upload={upload}
              onSave={(p) => run('financing_step', p, t('سُجّلت خطوة التمويل.', 'Financing step recorded.'), 'deal-financing')} />}
            {doneHere('deal-financing')}
          </Section>}

          {active && (live.payment_method === 'cash' || live.financing?.status === 'completed' || state.transfer) && <Section id="deal-transfer" title={t('الإفراغ', 'Title transfer (الإفراغ)')}>
            <Steps steps={state.transfer?.steps} label={(s) => TRANSFER_LABEL[s as keyof typeof TRANSFER_LABEL]?.[isAr ? 0 : 1] ?? s} />
            <Facts items={[state.transfer?.deed_number ? { label: t('رقم الصك أو عقد البيع', 'Deed or sale contract number'), value: <Code>{String(state.transfer.deed_number)}</Code> } : null]} />
            {state.transfer?.transfer_file_id ? <div className="brokers-toolbar"><Button tone="secondary" icon={<icons.fileText />} onClick={() => openFile(String(state.transfer?.transfer_file_id))}>{t('مستند الإفراغ', 'Transfer document')}</Button></div> : null}
            {live.transfer?.status !== 'completed' && <TransferForm dealId={row.id} version={row.updated_at} disabled={stepsDisabled} disabledReason={stepsReason} main={stage === 'transfer'} current={live.transfer?.status} upload={upload}
              onSave={(p) => run('transfer_step', p, p.status === 'completed' ? t('تم الإفراغ وسُجّل البيع.', 'Title transferred and the sale recorded.') : t('سُجّلت خطوة الإفراغ.', 'Transfer step recorded.'), 'deal-transfer')} />}
            {doneHere('deal-transfer')}
          </Section>}

          {live.transfer?.status === 'completed' && <Section id="deal-handover" title={t('التسليم', 'Handover')}>
            <Handover dealId={row.id} version={row.updated_at} r={r} disabled={busy || !canWrite} main={stage === 'handover'} onSave={(p, ok) => run('handover', p, ok, 'deal-handover')} upload={upload} open={openFile} />
            {doneHere('deal-handover')}
          </Section>}

          <BuyerNationalAddress clientId={row.client.id} />

          <Section id="deal-notes" title={t('ملاحظات فريق المبيعات', 'Sales team notes')} count={notes.length}>
            <NoteBox dealId={row.id} version={row.updated_at} disabled={busy || !canWrite} onAdd={(note) => run('note', { note }, t('أُضيفت الملاحظة.', 'Note added.'), 'deal-notes')} />
            {doneHere('deal-notes')}
            <ul className="brokers-timeline">
              {notes.map((e, i) => <li key={i} className="brokers-timeline__item">
                <span className="brokers-timeline__what brokers-pre">{String(e.details?.note ?? '')}</span>
                <span className="brokers-timeline__when"><Num>{`${(isAr ? e.by_ar : e.by_en ?? e.by_ar) ?? t('موظف', 'Staff')} · ${momentLabel(e.at, lang)}`}</Num></span>
              </li>)}
              {notes.length === 0 && <li><Note>{t('لا ملاحظات بعد.', 'No notes yet.')}</Note></li>}
            </ul>
          </Section>

          <Section id="deal-history" title={t('سجل الصفقة', 'Deal history')}>
            <ol className="brokers-timeline">
              {history.map((e, i) => <li key={i} className="brokers-timeline__item">
                <span className="brokers-timeline__what">{eventLabel(e.action, isAr)}{eventDetail(e.details, isAr) ? ` — ${latin(eventDetail(e.details, isAr))}` : ''}</span>
                <span className="brokers-timeline__when"><Num>{`${momentLabel(e.at, lang)} · ${(isAr ? e.by_ar : e.by_en ?? e.by_ar) ?? (CLIENT_EVENTS.has(e.action) ? t('العميل', 'Client') : t('النظام', 'System'))}`}</Num></span>
              </li>)}
              {history.length === 0 && <li><Note>{t('لا أحداث بعد.', 'Nothing recorded yet.')}</Note></li>}
            </ol>
          </Section>
        </>}
      </ScreenState>

      {cancelling && <MoneyDecision mode="cancel" money={money?.visible ? money : null} title={t('إلغاء الحجز', 'Cancel the reservation')}
        context={[row.client.name, unitName(row.unit)].filter(Boolean).join(' · ')}
        onOpenReceipt={(id) => { void moneyApi.openFile(id).catch((e) => setFailure((c) => nextFailure(c, refusalText(e, isAr, 'load', dealMoneyError)))); }}
        onSubmit={async (payload, after) => {
          setBusy(true); setDone(null);
          try {
            await runInventory('cancel_reservation', row.id, payload); setFailure(null); setCancelling(false);
            setDone({ text: [t('أُلغي الحجز وعادت الوحدة متاحة للبيع.', 'The reservation was cancelled and the unit is back on sale.'), after].filter(Boolean).join(' '), at: 'deal-reservation' });
          } finally { setBusy(false); }
        }}
        onClose={() => setCancelling(false)} />}
    </div>
  );
}

function Steps({ steps, label }: { steps?: Array<{ status: string; date: string; note?: string; reference?: string; deed_number?: string; file_id?: string }>; label: (s: string) => string }) {
  const { lang, t } = useWords();
  if (!steps?.length) return <Note>{t('لم تُسجّل خطوات بعد.', 'No steps recorded yet.')}</Note>;
  // Each step's own evidence (Nuzul audit D03).
  const evidence = (s: { reference?: string; deed_number?: string; file_id?: string }) => [
    s.reference && `${t('مرجع', 'reference')} ${s.reference}`, s.deed_number && `${t('صك أو عقد', 'deed or contract')} ${s.deed_number}`,
    s.file_id && t('مستند مرفق', 'document attached')].filter(Boolean).join(' · ');
  return <ol className="brokers-timeline">{steps.map((s, i) => <li key={i} className="brokers-timeline__item">
    <span className="brokers-timeline__what">{label(s.status)}</span>
    <span className="brokers-timeline__when"><Num>{[dayLabel(s.date, lang), evidence(s)].filter(Boolean).join(' · ')}</Num></span>
    {s.note && <span className="brokers-timeline__when">{s.note}</span>}
  </li>)}</ol>;
}

function FinancingForm({ dealId, version, disabled, disabledReason, main, current, bank, upload, onSave }: {
  dealId: string; version: string; disabled: boolean; disabledReason?: string; main: boolean; current?: FinancingStatus; bank: string;
  upload: (file: File) => Promise<string>; onSave: (p: Record<string, unknown>) => Promise<boolean>;
}) {
  const { isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const form = useStandardForm();
  // The step after the current one (a refused or low valuation restarts at the bank).
  const at = current ? FINANCING_STEPS.indexOf(current) : -1;
  const next: FinancingStatus = at < 0 ? (current ? 'bank_submitted' : 'documents_required') : FINANCING_STEPS[Math.min(at + 1, FINANCING_STEPS.length - 1)]!;
  const [status, setStatus] = useState<FinancingStatus>(next);
  // U3: what was typed is kept per deal and version, so leaving and coming back does not lose it.
  const [draft, setDraft, clearDraft] = useDraft(`sales-deal-${dealId}-financing`, { bankName: bank, amount: '', note: '', reference: '' }, { baseVersion: version });
  const { bankName, amount, note, reference } = draft;
  const setBankName = (v: string) => setDraft((d) => ({ ...d, bankName: v }));
  const setAmount = (v: string) => setDraft((d) => ({ ...d, amount: v }));
  const setNote = (v: string) => setDraft((d) => ({ ...d, note: v }));
  const setReference = (v: string) => setDraft((d) => ({ ...d, reference: v }));
  const [date, setDate] = useState(riyadhToday());
  const [letter, setLetter] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  useEffect(() => { setStatus(next); }, [next]);
  const amountRead = readDecimal(amount, { min: 0, decimals: 2, isAr });
  const submit = async () => {
    if (disabled || sending || !form.check()) return;
    setSending(true); setFailed(null);
    try {
      let file_id: string | undefined;
      try { file_id = letter ? await upload(letter) : undefined; }
      catch (e) { console.error('The bank letter did not upload', e); setFailed((c) => nextFailure(c, refusalText(e, isAr, 'save', words))); return; }
      if (await onSave({ status, bank_name: bankName, requested_amount: amountRead.value || undefined, date, note, reference: reference || undefined, file_id })) { clearDraft(); setLetter(null); }
    } finally { setSending(false); }
  };
  return <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
    <Choice label={t('الخطوة', 'Step')} value={status} onChange={(v) => setStatus(v as FinancingStatus)} disabled={disabled}
      options={[...FINANCING_STEPS, 'rejected' as const, 'valuation_below_price' as const].map((s) => ({ value: s, label: FINANCING_LABEL[s][isAr ? 0 : 1] }))} />
    <TextField label={t('البنك', 'Bank')} value={bankName} onChange={setBankName} maxLength={120} dir="auto" disabled={disabled} />
    <TextField label={t('مبلغ التمويل (اختياري)', 'Amount (optional)')} inputMode="decimal" dir="ltr" value={amount} disabled={disabled}
      onChange={(v) => setAmount(latin(v).replace(/٫/g, '.').replace(/[^\d.]/g, ''))} validate={() => amountRead.error} />
    <DatePicker label={t('التاريخ', 'Date')} value={date} allowPast onChange={setDate} disabled={disabled} />
    <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} maxLength={500} dir="auto" disabled={disabled} />
    {status === 'completed' && <>
      <TextField label={t('مرجع موافقة البنك أو العقد', "The bank's approval or contract reference")} dir="ltr" value={reference} onChange={setReference} maxLength={120}
        required={!letter} disabled={disabled}
        validate={(v) => (!letter && !v.trim() ? t('اكتب مرجع موافقة البنك أو أرفق خطابه.', "Write the bank's approval reference or attach its letter.") : undefined)} />
      {letter ? <ChosenFile file={letter} onRemove={() => setLetter(null)} />
        : <FileAdder label={t('أو أرفق خطاب البنك', "Or attach the bank's letter")} multiple={false} accept="application/pdf,image/*"
          hint={t('أو أرفق خطاب البنك', "Or attach the bank's letter")} disabledReason={disabled ? disabledReason : undefined} onAdd={(f) => setLetter(f[0] ?? null)} />}
      <Note>{t('اكتمال التمويل يحتاج اسم البنك ومرجع موافقته أو خطابه.', "Financing is completed with the bank's name and its approval reference or letter.")}</Note>
    </>}
    {failed && <FailureInView failure={failed} onClose={() => setFailed(null)} />}
    {(status === 'rejected' || status === 'valuation_below_price') && <Note tone="warn">{t('بعدها: بنك آخر، أو التحويل للدفع نقداً، أو إلغاء الحجز.', 'Next: another bank, switch to cash, or cancel the reservation.')}</Note>}
    <div className="brokers-toolbar"><Button tone={main ? 'main' : 'secondary'} fullWidth={narrow} busy={sending} disabledReason={disabled ? disabledReason : undefined} onClick={() => { void submit(); }}>{`${t('تسجيل', 'Record')}: ${FINANCING_LABEL[status][isAr ? 0 : 1]}`}</Button></div>
  </StandardForm>;
}

function TransferForm({ dealId, version, disabled, disabledReason, main, current, upload, onSave }: {
  dealId: string; version: string; disabled: boolean; disabledReason?: string; main: boolean; current?: string; upload: (file: File) => Promise<string>; onSave: (p: Record<string, unknown>) => Promise<boolean>;
}) {
  const { isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const form = useStandardForm();
  const idx = current ? TRANSFER_STEPS.indexOf(current as never) : -1;
  const [status, setStatus] = useState<string>(TRANSFER_STEPS[Math.min(idx + 1, 2)]!);
  const [date, setDate] = useState(riyadhToday());
  const [draft, setDraft, clearDraft] = useDraft(`sales-deal-${dealId}-transfer`, { deed: '', note: '' }, { baseVersion: version });
  const { deed, note } = draft;
  const setDeed = (v: string) => setDraft((d) => ({ ...d, deed: v }));
  const setNote = (v: string) => setDraft((d) => ({ ...d, note: v }));
  const [doc, setDoc] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  useEffect(() => { setStatus(TRANSFER_STEPS[Math.min(idx + 1, 2)]!); }, [idx]);
  const submit = async () => {
    if (disabled || sending || !form.check()) return;
    setSending(true); setFailed(null);
    try {
      let file_id: string | undefined;
      try { file_id = status === 'completed' && doc ? await upload(doc) : undefined; }
      catch (e) { console.error('The transfer document did not upload', e); setFailed((c) => nextFailure(c, refusalText(e, isAr, 'save', words))); return; }
      if (await onSave({ status, date, deed_number: deed, note, file_id })) { clearDraft(); setDoc(null); }
    } finally { setSending(false); }
  };
  return <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
    <Choice label={t('الخطوة', 'Step')} value={status} onChange={setStatus} disabled={disabled}
      options={TRANSFER_STEPS.map((s) => ({ value: s, label: TRANSFER_LABEL[s][isAr ? 0 : 1] }))} />
    <DatePicker label={status === 'scheduled' ? t('موعد الإفراغ', 'Transfer date') : t('التاريخ', 'Date')} value={date} allowPast onChange={setDate} disabled={disabled} />
    <TextField label={status === 'completed' ? t('رقم الصك أو عقد البيع', 'Deed or sale contract number') : t('رقم الصك (اختياري)', 'Deed number (optional)')}
      dir="ltr" value={deed} onChange={setDeed} maxLength={60} required={status === 'completed' && !doc} disabled={disabled}
      validate={(v) => (status === 'completed' && !doc && !v.trim() ? t('اكتب رقم الصك أو عقد البيع، أو أرفق مستند الإفراغ.', 'Write the deed or sale contract number, or attach the transfer document.') : undefined)} />
    {status === 'completed' && (doc ? <ChosenFile file={doc} onRemove={() => setDoc(null)} />
      : <FileAdder label={t('أو أرفق مستند الإفراغ', 'Or attach the transfer document')} multiple={false} accept="application/pdf,image/*"
        hint={t('أو أرفق مستند الإفراغ', 'Or attach the transfer document')} disabledReason={disabled ? disabledReason : undefined} onAdd={(f) => setDoc(f[0] ?? null)} />)}
    <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} maxLength={500} dir="auto" disabled={disabled} />
    {failed && <FailureInView failure={failed} onClose={() => setFailed(null)} />}
    {status === 'completed' && <Note>{t('تسجيل الإفراغ يسجّل البيع: يصبح الحجز «مباع» والوحدة «مباعة». يحتاج رقم الصك أو عقد البيع، أو المستند.', 'Recording the transfer records the sale: the reservation and the unit become sold. It needs the deed or sale contract number, or the document.')}</Note>}
    <div className="brokers-toolbar"><Button tone={main ? 'main' : 'secondary'} fullWidth={narrow} busy={sending} disabledReason={disabled ? disabledReason : undefined} onClick={() => { void submit(); }}>{status === 'completed' ? t('تسجيل الإفراغ والبيع', 'Record the transfer and the sale') : `${t('تسجيل', 'Record')}: ${TRANSFER_LABEL[status as keyof typeof TRANSFER_LABEL][isAr ? 0 : 1]}`}</Button></div>
  </StandardForm>;
}

function Handover({ dealId, version, r, disabled, main, onSave, upload, open }: {
  dealId: string; version: string; r: Record<string, unknown>; disabled: boolean; main: boolean;
  onSave: (p: Record<string, unknown>, ok: string) => Promise<boolean>; upload: (file: File) => Promise<string>; open: (id: string) => void;
}) {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const keysForm = useStandardForm();
  const [planned, setPlanned] = useState(String(r.handover_planned_date ?? '').slice(0, 10));
  const [inspection, setInspection, clearInspection] = useDraft(`sales-deal-${dealId}-inspection`, String(r.handover_inspection_notes ?? ''), { baseVersion: version });
  const [receiver, setReceiver, clearReceiver] = useDraft(`sales-deal-${dealId}-keys`, '', { baseVersion: version });
  const [date, setDate] = useState(riyadhToday());
  const [uploading, setUploading] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<Failure | null>(null);
  if (r.handover_completed_at) return <div className="brokers-sheet">
    <Note tone="success"><Num>{`${t('سُلّمت المفاتيح', 'Keys handed over')} · ${dayLabel(r.handover_date, lang)}`}</Num></Note>
    <Facts items={[
      { label: t('استلمها', 'Received by'), value: String(r.handover_received_by ?? '') },
      { label: t('وقت التسليم', 'Handed over at'), value: <Num>{momentLabel(r.handover_completed_at, lang)}</Num> },
      r.handover_inspection_notes ? { label: t('الفحص والملاحظات قبل التسليم', 'Inspection and snag notes'), value: <span>{String(r.handover_inspection_notes)}</span>, wide: true } : null,
    ]} />
    {r.handover_report_file_id ? <div className="brokers-toolbar"><Button tone="secondary" icon={<icons.fileText />} onClick={() => open(String(r.handover_report_file_id))}>{t('محضر التسليم', 'Handover report')}</Button></div> : null}
  </div>;
  const attach = (file: File) => {
    setUploading(true);
    void upload(file)
      .then((id) => onSave({ report_file_id: id }, t('أُرفق محضر التسليم.', 'Handover report attached.')))
      .then(() => setUploadFailure(null))
      .catch((e) => setUploadFailure((c) => nextFailure(c, refusalText(e, isAr, 'save', words))))
      .finally(() => setUploading(false));
  };
  return <div className="brokers-sheet">
    <div className="brokers-sheet">
      <DatePicker label={t('موعد التسليم', 'Handover date')} value={planned} allowPast onChange={setPlanned} disabled={disabled} />
      <div className="brokers-toolbar"><Button tone="secondary" disabledReason={!planned ? t('اختر موعد التسليم.', 'Choose the handover date.') : undefined} disabled={disabled}
        onClick={() => { void onSave({ planned_date: planned }, t('حُفظ موعد التسليم.', 'Handover date saved.')); }}>{t('حفظ الموعد', 'Save date')}</Button></div>
    </div>
    <div className="brokers-sheet">
      <TextField label={t('الفحص والملاحظات قبل التسليم', 'Inspection and snag notes')} textarea rows={3} value={inspection} onChange={setInspection} maxLength={2000} dir="auto" disabled={disabled} />
      <div className="brokers-toolbar"><Button tone="secondary" disabled={disabled}
        onClick={() => { void onSave({ inspection_notes: inspection }, t('حُفظت ملاحظات الفحص.', 'Inspection notes saved.')).then((ok) => { if (ok) clearInspection(); }); }}>{t('حفظ الملاحظات', 'Save notes')}</Button></div>
    </div>
    <div className="brokers-sheet">
      {r.handover_report_file_id ? <div className="brokers-toolbar"><Button tone="secondary" icon={<icons.fileText />} onClick={() => open(String(r.handover_report_file_id))}>{t('محضر التسليم المرفوع', 'Uploaded handover report')}</Button></div> : null}
      <FileAdder multiple={false} accept="application/pdf,image/*"
        label={r.handover_report_file_id ? t('استبدال المحضر', 'Replace the report') : t('رفع محضر التسليم الموقع (اختياري)', 'Upload the signed handover report (optional)')}
        hint={r.handover_report_file_id ? t('استبدال المحضر', 'Replace the report') : t('رفع محضر التسليم الموقع (اختياري)', 'Upload the signed handover report (optional)')}
        disabledReason={uploading ? t('جارٍ الرفع…', 'Uploading…') : disabled ? t('لا يمكن الرفع الآن.', 'Uploading is not possible now.') : undefined}
        onAdd={(f) => { if (f[0]) attach(f[0]); }} />
      {uploadFailure && <FailureInView failure={uploadFailure} onClose={() => setUploadFailure(null)} />}
    </div>
    <StandardForm form={keysForm} className="brokers-sheet" onSubmit={() => { void onSave({ keys_handed: true, received_by: receiver, date }, t('تم تسليم المفاتيح واكتملت الصفقة.', 'Keys handed over; the deal is complete.')).then((ok) => { if (ok) clearReceiver(); }); }}>
      <TextField label={t('استلم المفاتيح', 'Received by')} value={receiver} onChange={setReceiver} maxLength={120} required placeholder={isAr ? 'اسم المستلم' : 'Name'} dir="auto" disabled={disabled}
        validate={(v) => (v.trim() ? undefined : t('اكتب اسم من استلم المفاتيح.', 'Write who received the keys.'))} />
      <DatePicker label={t('تاريخ التسليم', 'Handover date')} value={date} allowPast onChange={setDate} disabled={disabled} />
      <div className="brokers-toolbar"><Button tone={main ? 'main' : 'secondary'} fullWidth={narrow} icon={<icons.check />} disabled={disabled}
        onClick={() => { if (keysForm.check()) void onSave({ keys_handed: true, received_by: receiver, date }, t('تم تسليم المفاتيح واكتملت الصفقة.', 'Keys handed over; the deal is complete.')).then((ok) => { if (ok) clearReceiver(); }); }}>{t('تم تسليم المفاتيح', 'Keys handed over')}</Button></div>
    </StandardForm>
  </div>;
}

function Hold({ until, ended, canExtend, busy, extended, onExtend }: {
  until: string | null; ended: boolean; canExtend: boolean; busy: boolean; extended?: string;
  onExtend: (date: string, note: string) => Promise<boolean>;
}) {
  const { lang, t } = useWords();
  const form = useStandardForm();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const end = momentLabel(until, lang);
  return <div className="brokers-sheet">
    <p className={`brokers-note ${ended ? 'brokers-note--danger' : 'brokers-note--warn'}`}><Num>{ended ? t(`انتهت مدة الحجز في ${end}. لا تُسجّل خطوات حتى يمدّده مدير المبيعات.`, `The hold ended on ${end}. Steps wait until a sales manager extends it.`)
      : t(`الوحدة محجوزة حتى ${end}. سجّل الإفراغ قبلها، أو اطلب التمديد من مدير المبيعات.`, `The unit is held until ${end}. Record the transfer before then, or ask a sales manager to extend it.`)}</Num></p>
    {extended && <Note>{t('آخر تمديد', 'Last extension')}: {extended}</Note>}
    {canExtend && !open && <div className="brokers-toolbar"><Button tone="secondary" icon={<icons.appointment />} onClick={() => setOpen(true)}>{t('تمديد الحجز', 'Extend the hold')}</Button></div>}
    {canExtend && open && <StandardForm form={form} className="brokers-sheet" onSubmit={() => { if (date) void onExtend(date, note).then((ok) => { if (ok) { setOpen(false); setNote(''); } }); }}>
      <DatePicker label={t('حتى نهاية يوم', 'Until the end of')} value={date} min={riyadhDayFrom(1)} onChange={setDate} />
      <TextField label={t('السبب', 'Reason')} value={note} onChange={setNote} required maxLength={500} dir="auto"
        validate={(v) => (v.trim() ? undefined : t('اكتب سبب التمديد.', 'Write why the hold is extended.'))} />
      <div className="brokers-toolbar">
        <Button tone="secondary" busy={busy} disabledReason={!date ? t('اختر اليوم.', 'Choose the day.') : undefined}
          onClick={() => { if (form.check()) void onExtend(date, note).then((ok) => { if (ok) { setOpen(false); setNote(''); } }); }}>{t('تمديد', 'Extend')}</Button>
        <Button tone="quiet" onClick={() => setOpen(false)}>{t('إلغاء', 'Cancel')}</Button>
      </div>
    </StandardForm>}
  </div>;
}

function NoteBox({ dealId, version, disabled, onAdd }: { dealId: string; version: string; disabled: boolean; onAdd: (note: string) => Promise<boolean> }) {
  const { t } = useWords();
  const [note, setNote, clearNote] = useDraft(`sales-deal-${dealId}-note`, '');
  void version; // A note is new text, never an edit of the deal: its draft is kept per deal, whatever changed since.
  return <div className="brokers-sheet">
    <TextField label={t('ملاحظة', 'Note')} textarea rows={2} value={note} onChange={setNote} maxLength={1000} placeholder={t('أضف ملاحظة على الصفقة…', 'Add a note to the deal…')} dir="auto" disabled={disabled} />
    <div className="brokers-toolbar"><Button tone="secondary" disabledReason={!note.trim() ? t('اكتب الملاحظة أولاً.', 'Write the note first.') : undefined} disabled={disabled}
      onClick={() => { void onAdd(note).then((ok) => { if (ok) clearNote(); }); }}>{t('إضافة', 'Add')}</Button></div>
  </div>;
}

/** A short line for a timeline entry's recorded details. */
function eventDetail(d: Record<string, unknown> | null, isAr: boolean): string {
  if (!d) return '';
  const parts: string[] = [];
  if (typeof d.status === 'string') parts.push((FINANCING_LABEL as Record<string, [string, string]>)[d.status]?.[isAr ? 0 : 1] ?? (TRANSFER_LABEL as Record<string, [string, string]>)[d.status]?.[isAr ? 0 : 1] ?? d.status);
  if (d.payment_method === 'cash') parts.push(isAr ? 'نقداً' : 'cash');
  if (d.payment_method === 'financing') parts.push(isAr ? 'تمويل بنكي' : 'bank financing');
  if (typeof d.channel === 'string') parts.push(({ link: ['رابط', 'link'], sms: ['رسالة نصية', 'SMS'], whatsapp: ['واتساب الموظف', 'the agent’s WhatsApp'], whatsapp_api: ['واتساب الرسمي', 'official WhatsApp'], email: ['بريد', 'email'], in_person: ['حضورياً', 'in person'], other: ['يدوياً', 'manually'] } as Record<string, [string, string]>)[d.channel]?.[isAr ? 0 : 1] ?? '');
  if (typeof d.bank_name === 'string') parts.push(d.bank_name);
  if (typeof d.deed_number === 'string') parts.push(`${isAr ? 'صك' : 'deed'} ${d.deed_number}`);
  if (typeof d.planned_date === 'string') parts.push(`${isAr ? 'موعد التسليم' : 'handover on'} ${d.planned_date}`);
  if (d.keys_handed) parts.push(`${isAr ? 'سُلّمت المفاتيح إلى' : 'keys to'} ${String(d.received_by ?? '')}`);
  if (typeof d.until === 'string') parts.push(`${isAr ? 'حتى' : 'until'} ${riyadhDay(d.until as string)}`);
  if (typeof d.reference === 'string') parts.push(`${isAr ? 'مرجع' : 'reference'} ${d.reference}`);
  if (typeof d.file_id === 'string') parts.push(isAr ? 'مستند مرفق' : 'document attached');
  if (d.reason === 'request_expired') parts.push(isAr ? 'انتهت مدة الطلب دون إيصال' : 'the request ran out with no receipt');
  else if (d.reason === 'another_reservation_confirmed') parts.push(isAr ? 'أُكّد حجز آخر للوحدة' : 'another reservation of the unit was confirmed');
  else if (typeof d.reason === 'string' && d.reason !== d.notes) parts.push(d.reason);
  if (typeof d.note === 'string') parts.push(d.note);
  if (typeof d.notes === 'string' && d.notes) parts.push(d.notes);
  return parts.filter(Boolean).join(' · ');
}
