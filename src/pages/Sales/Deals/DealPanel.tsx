/**
 * One deal from the request to the keys (docs/sales/deals.md): the reservation's
 * progress card, then payment method and bank financing, the title transfer
 * (الإفراغ, which records the sale) and the handover, with the hold, notes and
 * the full timeline. Every rule is enforced in the database (app_deal_action);
 * this panel only offers the next steps. Each step carries its own evidence: the
 * bank's reference for financing, the deed or sale-contract number (or the
 * document) for the transfer, who received the keys (docs/sales/lead-to-keys.md).
 */
import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Banknote, CalendarClock, Globe2, History, XCircle, CheckCircle2, CircleDashed, FileText, KeyRound, Landmark, Loader2, NotebookPen, Upload, X } from 'lucide-react';
import type { AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { modelByName } from '@/lib/projects/projectView';
import { useHas } from '@/lib/access/useAccess';
import { inventoryAction } from '@/lib/inventory/client';
import ReservationGates, { ReservationGateActionsContext } from '@/pages/ProjectsInventory/ReservationGates';
import {
  CLIENT_EVENTS, DealsApiContext, dealFlags, dealStage, eventLabel, FINANCING_LABEL, FINANCING_STEPS, FLAG_LABEL, money, riyadhDay, STAGE_LABEL, TRANSFER_LABEL, TRANSFER_STEPS,
  type DealAction, type DealRow, type DealStage, type DealState, type FinancingStatus,
} from '@/lib/deals/deals';
import { dealError } from '@/lib/deals/errors';
import DealSchedule from '@/pages/Sales/Collections/DealSchedule';

/** Uploading and opening files; local QA injects stand-ins. */
export interface DealFiles { upload: (file: File, reservation: AppRecord) => Promise<string>; open: (fileId: string) => Promise<void> }
const field = 'form-input w-full text-xs';
const small = 'inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40';
const primary = 'inline-flex items-center gap-1 rounded-lg bg-[#6b4226] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40';

export default function DealPanel({ row, isAr, files, onClose, onChanged }: {
  row: DealRow; isAr: boolean; files: DealFiles; onClose: () => void; onChanged: () => void;
}) {
  const api = useContext(DealsApiContext);
  const injected = useContext(ReservationGateActionsContext);
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const rmId = useAppStore((s) => modelByName(s.models, 'reservations')?.id ?? 'reservations');
  const stored = useAppStore((s) => (s.records[rmId] ?? []).find((r) => r.id === row.id));
  const holdsConfirm = useHas('sales', 'reservations.confirm');
  // Cancelling is the database's inventory_action rule: reservations.manage or inventory editing.
  const holdsManage = useHas('sales', 'reservations.manage');
  const editsInventory = useHas('inventory', 'projects.edit');
  const seesSchedule = useHas('sales', 'collections.view');
  const [state, setState] = useState<DealState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try { setState(await api.state(row.id)); } catch (e) { setError(dealError(e, isAr)); }
  }, [api, row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setState(null); setError(null); setDone(null); void reload(); }, [reload]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const run = async (action: DealAction, payload: Record<string, unknown>, ok: string) => {
    setBusy(true); setError(null); setDone(null);
    try { await api.action(action, row.id, payload); setDone(ok); await reload(); onChanged(); return true; }
    catch (e) { setError(dealError(e, isAr)); return false; }
    finally { setBusy(false); }
  };

  const r = (state?.reservation ?? {}) as Record<string, unknown>;
  // The panel's own view of the deal, from the fresh state when it has loaded.
  const live: DealRow = useMemo(() => (state ? {
    ...row,
    status: String(r.reservation_status ?? row.status) as DealRow['status'],
    expires_at: (r.expires_at as string) ?? row.expires_at,
    payment_method: (r.payment_method as DealRow['payment_method']) ?? null,
    handover: { planned_date: r.handover_planned_date as string | undefined, completed_at: r.handover_completed_at as string | undefined, report_file_id: r.handover_report_file_id as string | undefined },
    financing: state.financing ? { id: state.financing.id, status: state.financing.financing_status as FinancingStatus, bank_name: (state.financing.bank_name as string) ?? null, last_step_at: (state.financing.last_step_at as string) ?? null } : null,
    transfer: state.transfer ? { id: state.transfer.id, status: state.transfer.transfer_status as never, transfer_date: (state.transfer.transfer_date as string) ?? null, last_step_at: (state.transfer.last_step_at as string) ?? null } : null,
  } : row), [state, row]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // A request whose unit another reservation won (Nuzul audit I02).
  const unitTaken = live.status === 'draft' && (state?.unit_status === 'reserved' || state?.unit_status === 'sold');
  const reservation: AppRecord = stored ?? ({ id: row.id, model_id: rmId, data: r, created_at: row.created_at, updated_at: row.updated_at, version: 1 } as unknown as AppRecord);
  const upload = async (file: File) => files.upload(file, reservation);
  const when = (v: unknown, time = true) => (v ? new Date(String(v)).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }) : '');
  const day = (v: unknown) => (v ? when(`${String(v).slice(0, 10)}T12:00:00+03:00`, false) : '');
  // The progress card's actions refresh this deal too (local QA injects its own).
  const runInventory = async (action: string, id: string, payload: Record<string, unknown> = {}) => {
    if (injected) await injected.run(action, id, payload); else await inventoryAction(action, row.unit.id ?? undefined, id, payload);
    await reload(); onChanged();
  };
  const gateActions = useMemo(() => (injected ? { ...injected, run: runInventory } : null), [injected, row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The journey shown at the top: financing appears only for a financed deal.
  const journey: DealStage[] = ['requested', 'confirmed', ...(live.payment_method === 'financing' || live.financing ? ['financing' as const] : []), 'transfer', 'handover', 'completed'];
  const reached = journey.indexOf(stage);

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label={t('الصفقة', 'Deal')}>
      <div className="flex-1 bg-charcoal/40" onClick={onClose} />
      <div className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-[#f8f5e9] shadow-2xl" dir={isAr ? 'rtl' : 'ltr'}>
        <header className="sticky top-0 z-10 space-y-2 border-b border-sand/50 bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-lg font-bold text-[#6b4226]">{row.client.name ?? t('عميل', 'Client')}</p>
              <p className="text-sm text-charcoal/60">{[row.project.name, row.unit.number && t(`وحدة ${row.unit.number}`, `Unit ${row.unit.number}`)].filter(Boolean).join(' · ')}</p>
              <p className="text-xs text-charcoal/50">{[isAr ? row.sales_rep.name_ar : row.sales_rep.name_en ?? row.sales_rep.name_ar, row.number].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" onClick={onClose} className="p-1 text-charcoal/40 hover:text-charcoal" aria-label={t('إغلاق', 'Close')}><X size={20} /></button>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-[#f0e7d7] px-2 py-0.5 font-semibold text-[#6b4226]">{STAGE_LABEL[stage][isAr ? 0 : 1]}</span>
            <span>{t('السعر', 'Price')}: <b>{money(row.agreed_price, isAr)}</b></span>
            <span>{t('العربون', 'Deposit')}: <b>{money(row.reservation_amount, isAr)}</b></span>
            {r.source_request_id ? <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-sky-800"><Globe2 size={11} />{t('طُلب من الموقع', 'Requested on the website')}</span> : null}
          </div>
          {flags.length > 0 && <div className="flex flex-wrap gap-1">{flags.map((f) => <span key={f} className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800">{FLAG_LABEL[f][isAr ? 0 : 1]}</span>)}</div>}
          {stage !== 'refund' && stage !== 'closed' && <ol className="flex flex-wrap items-center gap-1 text-[11px]" aria-label={t('مراحل الصفقة', 'Deal journey')}>
            {journey.map((s, i) => <li key={s} className={`flex items-center gap-1 ${i <= reached ? 'text-[#6b4226] font-semibold' : 'text-charcoal/40'}`}>
              {i < reached || s === 'completed' && reached === i ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />}{STAGE_LABEL[s][isAr ? 0 : 1]}{i < journey.length - 1 && <span className="text-charcoal/30">‹</span>}
            </li>)}
          </ol>}
        </header>

        <div className="flex-1 space-y-4 p-4 text-xs">
          {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-red-700">{error}</p>}
          {done && <p role="status" className="rounded-lg bg-[#f0e7d7] p-2 text-[#6b4226]">{done}</p>}
          {!state && !error && <p className="flex items-center gap-2 text-charcoal/60"><Loader2 size={14} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}

          {state && <Section icon={<FileText size={15} />} title={t('الحجز', 'Reservation')}>
            {unitTaken && <p role="alert" className="flex items-start gap-2 rounded-lg bg-red-50 p-2 text-red-800"><AlertTriangle size={14} className="mt-0.5 shrink-0" />
              {t('حُجزت هذه الوحدة لعميل آخر، فلا يمكن تأكيد هذا الطلب. ألغه مع ذكر السبب، واطلب الاسترداد إن كان العميل قد دفع، أو احجز له وحدة أخرى.',
                'This unit was reserved for another client, so this request cannot be confirmed. Cancel it with a reason, request the refund if the client paid, or reserve another unit for them.')}</p>}
            <ReservationGateActionsContext.Provider value={gateActions}>
              <ReservationGates reservation={reservation} isAr={isAr} canAct={canWrite} canConfirm={holdsConfirm} busy={busy} run={runInventory} />
            </ReservationGateActionsContext.Provider>
            {live.status === 'confirmed' && <Hold isAr={isAr} t={t} until={live.expires_at} ended={holdEnded} canExtend={state.can_extend} busy={busy}
              extended={r.hold_extension_reason as string | undefined}
              onExtend={(date, note) => run('extend_hold', { date, note }, t('تم تمديد الحجز.', 'The hold was extended.'))} />}
            {(live.status === 'draft' || live.status === 'confirmed') && (holdsManage || editsInventory) &&
              <CancelDeal t={t} busy={busy} onCancel={async (reason) => {
                setBusy(true); setError(null); setDone(null);
                try { await runInventory('cancel_reservation', row.id, { reason, notes: reason }); setDone(t('أُلغي الحجز وعادت الوحدة متاحة للبيع.', 'The reservation was cancelled and the unit is back on sale.')); return true; }
                catch (e) { setError(dealError(e, isAr)); return false; }
                finally { setBusy(false); }
              }} />}
          </Section>}

          {state && active && <Section icon={<Banknote size={15} />} title={t('طريقة الدفع', 'Payment method')}>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('طريقة الدفع', 'Payment method')}>
              {(['cash', 'financing'] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={live.payment_method === m}
                disabled={stepsDisabled || live.transfer?.status === 'completed' || live.payment_method === m}
                onClick={() => void run('set_method', { payment_method: m }, m === 'cash' ? t('الدفع نقداً.', 'Paying cash.') : t('الدفع بتمويل بنكي.', 'Paying with bank financing.'))}
                className={`rounded-lg border px-3 py-1.5 text-xs ${live.payment_method === m ? 'border-[#6b4226] bg-[#6b4226] text-white' : 'border-sand text-copper'} disabled:cursor-default`}>
                {m === 'cash' ? t('نقداً', 'Cash') : t('تمويل بنكي', 'Bank financing')}</button>)}
            </div>
            {!live.payment_method && <p className="text-charcoal/60">{t('اختر كيف سيدفع العميل لتظهر الخطوة التالية.', 'Choose how the client pays to see the next step.')}</p>}
          </Section>}

          {state && seesSchedule && live.status !== 'draft' && <DealSchedule reservationId={row.id} isAr={isAr} onChanged={() => void reload()} />}

          {state && active && (live.payment_method === 'financing' || state.financing) && <Section icon={<Landmark size={15} />} title={t('التمويل البنكي', 'Bank financing')}>
            <Steps isAr={isAr} steps={state.financing?.steps} label={(s) => FINANCING_LABEL[s as FinancingStatus]?.[isAr ? 0 : 1] ?? s} day={day} />
            {state.financing?.bank_name ? <p>{t('البنك', 'Bank')}: <b>{String(state.financing.bank_name)}</b>{state.financing.requested_amount ? <> · {t('مبلغ التمويل', 'Amount')}: <b>{money(state.financing.requested_amount, isAr)}</b></> : null}</p> : null}
            {state.financing?.completion_reference ? <p>{t('مرجع موافقة البنك', 'Bank approval reference')}: <b dir="ltr">{String(state.financing.completion_reference)}</b></p> : null}
            {state.financing?.completion_file_id ? <button type="button" className={small} onClick={() => void files.open(String(state.financing?.completion_file_id)).catch((e) => setError(dealError(e, isAr)))}><FileText size={12} />{t('خطاب البنك', 'The bank letter')}</button> : null}
            {live.payment_method === 'financing' && live.financing?.status !== 'completed' && <FinancingForm isAr={isAr} t={t} disabled={stepsDisabled} current={live.financing?.status}
              bank={String(state.financing?.bank_name ?? '')} upload={upload}
              onSave={(p) => run('financing_step', p, t('سُجّلت خطوة التمويل.', 'Financing step recorded.'))} />}
          </Section>}

          {state && active && (live.payment_method === 'cash' || live.financing?.status === 'completed' || state.transfer) && <Section icon={<FileText size={15} />} title={t('الإفراغ', 'Title transfer (الإفراغ)')}>
            <Steps isAr={isAr} steps={state.transfer?.steps} label={(s) => TRANSFER_LABEL[s as keyof typeof TRANSFER_LABEL]?.[isAr ? 0 : 1] ?? s} day={day} />
            {state.transfer?.deed_number ? <p>{t('رقم الصك أو عقد البيع', 'Deed or sale contract number')}: <b dir="ltr">{String(state.transfer.deed_number)}</b></p> : null}
            {state.transfer?.transfer_file_id ? <button type="button" className={small} onClick={() => void files.open(String(state.transfer?.transfer_file_id)).catch((e) => setError(dealError(e, isAr)))}><FileText size={12} />{t('مستند الإفراغ', 'Transfer document')}</button> : null}
            {live.transfer?.status !== 'completed' && <TransferForm isAr={isAr} t={t} disabled={stepsDisabled} current={live.transfer?.status} upload={upload}
              onSave={(p) => run('transfer_step', p, p.status === 'completed' ? t('تم الإفراغ وسُجّل البيع.', 'Title transferred and the sale recorded.') : t('سُجّلت خطوة الإفراغ.', 'Transfer step recorded.'))} />}
          </Section>}

          {state && live.transfer?.status === 'completed' && <Section icon={<KeyRound size={15} />} title={t('التسليم', 'Handover')}>
            <Handover isAr={isAr} t={t} r={r} disabled={busy || !canWrite} day={day} when={when}
              onSave={(p, ok) => run('handover', p, ok)}
              upload={upload} open={(id) => void files.open(id).catch((e) => setError(dealError(e, isAr)))} />
          </Section>}

          {state && <Section icon={<NotebookPen size={15} />} title={t('ملاحظات فريق المبيعات', 'Sales team notes')}>
            <NoteBox t={t} disabled={busy || !canWrite} onAdd={(note) => run('note', { note }, t('أُضيفت الملاحظة.', 'Note added.'))} />
            <ul className="space-y-2">
              {notes.map((e, i) => <li key={i} className="rounded-lg bg-[#f0e7d7] p-2">
                <p className="whitespace-pre-wrap text-[13px] text-charcoal">{String(e.details?.note ?? '')}</p>
                <p className="mt-1 text-[11px] text-charcoal/55">{(isAr ? e.by_ar : e.by_en ?? e.by_ar) ?? t('موظف', 'Staff')} · {when(e.at)}</p>
              </li>)}
              {notes.length === 0 && <li className="text-charcoal/50">{t('لا ملاحظات بعد.', 'No notes yet.')}</li>}
            </ul>
          </Section>}

          {state && <Section icon={<History size={15} />} title={t('سجل الصفقة', 'Deal history')}>
            <ol className="space-y-1.5 border-s-2 border-sand/60 ps-3">
              {history.map((e, i) => <li key={i}>
                <span className="font-semibold">{eventLabel(e.action, isAr)}</span>
                {eventDetail(e.details, isAr) && <span className="text-charcoal/70"> — {eventDetail(e.details, isAr)}</span>}
                <span className="block text-[11px] text-charcoal/50">{when(e.at)} · {(isAr ? e.by_ar : e.by_en ?? e.by_ar) ?? (CLIENT_EVENTS.has(e.action) ? t('العميل', 'Client') : t('النظام', 'System'))}</span>
              </li>)}
              {history.length === 0 && <li className="text-charcoal/50">{t('لا أحداث بعد.', 'Nothing recorded yet.')}</li>}
            </ol>
          </Section>}
        </div>
      </div>
    </div>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <section className="space-y-2 rounded-xl border border-sand/60 bg-white p-3"><h3 className="flex items-center gap-2 text-sm font-bold text-[#6b4226]">{icon}{title}</h3>{children}</section>;
}

function Steps({ steps, label, day, isAr }: { steps?: Array<{ status: string; date: string; note?: string; reference?: string; deed_number?: string; file_id?: string }>; label: (s: string) => string; day: (v: unknown) => string; isAr: boolean }) {
  if (!steps?.length) return <p className="text-charcoal/50">{isAr ? 'لم تُسجّل خطوات بعد.' : 'No steps recorded yet.'}</p>;
  // Each step's own evidence (Nuzul audit D03).
  const evidence = (s: { reference?: string; deed_number?: string; file_id?: string }) => [
    s.reference && `${isAr ? 'مرجع' : 'reference'} ${s.reference}`, s.deed_number && `${isAr ? 'صك أو عقد' : 'deed or contract'} ${s.deed_number}`,
    s.file_id && (isAr ? 'مستند مرفق' : 'document attached')].filter(Boolean).join(' · ');
  return <ol className="space-y-1">{steps.map((s, i) => <li key={i} className="flex flex-wrap gap-x-2"><CheckCircle2 size={13} className="mt-0.5 text-[#10B981]" /><b>{label(s.status)}</b><span className="text-charcoal/50">{day(s.date)}</span>
    {evidence(s) && <span className="text-charcoal/60" dir="auto">{evidence(s)}</span>}{s.note && <span className="w-full ps-5 text-charcoal/70">{s.note}</span>}</li>)}</ol>;
}

const today = () => riyadhDay(new Date());

function FinancingForm({ isAr, t, disabled, current, bank, upload, onSave }: {
  isAr: boolean; t: (a: string, e: string) => string; disabled: boolean; current?: FinancingStatus; bank: string;
  upload: (file: File) => Promise<string>; onSave: (p: Record<string, unknown>) => Promise<boolean>;
}) {
  // The step after the current one (a refused or low valuation restarts at the bank).
  const at = current ? FINANCING_STEPS.indexOf(current) : -1;
  const next: FinancingStatus = at < 0 ? (current ? 'bank_submitted' : 'documents_required') : FINANCING_STEPS[Math.min(at + 1, FINANCING_STEPS.length - 1)]!;
  const [status, setStatus] = useState<FinancingStatus>(next);
  const [bankName, setBankName] = useState(bank);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [letter, setLetter] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState('');
  useEffect(() => { setStatus(next); }, [next]);
  const submit = async () => {
    setSending(true); setFailed('');
    try {
      let file_id: string | undefined;
      try { file_id = letter ? await upload(letter) : undefined; }
      catch (e) { console.error('The bank letter did not upload', e); setFailed(dealError(e, isAr)); return; }
      if (await onSave({ status, bank_name: bankName, requested_amount: amount || undefined, date, note, reference: reference || undefined, file_id })) { setNote(''); setAmount(''); setReference(''); setLetter(null); }
    } finally { setSending(false); }
  };
  return <form className="grid grid-cols-2 gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    <label className="col-span-2 grid gap-1">{t('الخطوة', 'Step')}
      <select className={field} value={status} onChange={(e) => setStatus(e.target.value as FinancingStatus)}>
        {[...FINANCING_STEPS, 'rejected', 'valuation_below_price'].map((s) => <option key={s} value={s}>{FINANCING_LABEL[s as FinancingStatus][isAr ? 0 : 1]}</option>)}
      </select></label>
    <label className="grid gap-1">{t('البنك', 'Bank')}<input className={field} value={bankName} onChange={(e) => setBankName(e.target.value)} maxLength={120} /></label>
    <label className="grid gap-1">{t('مبلغ التمويل (اختياري)', 'Amount (optional)')}<input className={field} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></label>
    <label className="grid gap-1">{t('التاريخ', 'Date')}<input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></label>
    <label className="grid gap-1">{t('ملاحظة', 'Note')}<input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
    {status === 'completed' && <>
      <label className="grid gap-1">{t('مرجع موافقة البنك أو العقد', "The bank's approval or contract reference")}
        <input className={field} dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} required={!letter} /></label>
      <label className={`${small} cursor-pointer self-end`}><Upload size={12} />{letter ? letter.name : t('أو أرفق خطاب البنك', "Or attach the bank's letter")}
        <input type="file" className="hidden" accept="application/pdf,image/*" onChange={(e) => setLetter(e.target.files?.[0] ?? null)} /></label>
      <p className="col-span-2 text-[#6b4226]">{t('اكتمال التمويل يحتاج اسم البنك ومرجع موافقته أو خطابه.', "Financing is completed with the bank's name and its approval reference or letter.")}</p>
    </>}
    {failed && <p role="alert" className="col-span-2 text-red-700">{failed}</p>}
    {(status === 'rejected' || status === 'valuation_below_price') && <p className="col-span-2 text-amber-800">{t('بعدها: بنك آخر، أو التحويل للدفع نقداً، أو إلغاء الحجز.', 'Next: another bank, switch to cash, or cancel the reservation.')}</p>}
    <div className="col-span-2"><button type="submit" disabled={disabled || sending} className={primary}>{t('تسجيل الخطوة', 'Record step')}</button></div>
  </form>;
}

function TransferForm({ isAr, t, disabled, current, upload, onSave }: {
  isAr: boolean; t: (a: string, e: string) => string; disabled: boolean; current?: string; upload: (file: File) => Promise<string>; onSave: (p: Record<string, unknown>) => Promise<boolean>;
}) {
  const idx = current ? TRANSFER_STEPS.indexOf(current as never) : -1;
  const [status, setStatus] = useState<string>(TRANSFER_STEPS[Math.min(idx + 1, 2)]!);
  const [date, setDate] = useState(today());
  const [deed, setDeed] = useState('');
  const [note, setNote] = useState('');
  const [doc, setDoc] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState('');
  useEffect(() => { setStatus(TRANSFER_STEPS[Math.min(idx + 1, 2)]!); }, [idx]);
  const submit = async () => {
    setSending(true); setFailed('');
    try {
      let file_id: string | undefined;
      try { file_id = status === 'completed' && doc ? await upload(doc) : undefined; }
      catch (e) { console.error('The transfer document did not upload', e); setFailed(dealError(e, isAr)); return; }
      if (await onSave({ status, date, deed_number: deed, note, file_id })) { setNote(''); setDoc(null); }
    } finally { setSending(false); }
  };
  return <form className="grid grid-cols-2 gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    <label className="col-span-2 grid gap-1">{t('الخطوة', 'Step')}
      <select className={field} value={status} onChange={(e) => setStatus(e.target.value)}>
        {TRANSFER_STEPS.map((s) => <option key={s} value={s}>{TRANSFER_LABEL[s][isAr ? 0 : 1]}</option>)}
      </select></label>
    <label className="grid gap-1">{status === 'scheduled' ? t('موعد الإفراغ', 'Transfer date') : t('التاريخ', 'Date')}<input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></label>
    <label className="grid gap-1">{status === 'completed' ? t('رقم الصك أو عقد البيع', 'Deed or sale contract number') : t('رقم الصك (اختياري)', 'Deed number (optional)')}
      <input className={field} dir="ltr" value={deed} onChange={(e) => setDeed(e.target.value)} maxLength={60} required={status === 'completed' && !doc} /></label>
    {status === 'completed' && <label className={`${small} col-span-2 cursor-pointer justify-self-start`}><Upload size={12} />{doc ? doc.name : t('أو أرفق مستند الإفراغ', 'Or attach the transfer document')}
      <input type="file" className="hidden" accept="application/pdf,image/*" onChange={(e) => setDoc(e.target.files?.[0] ?? null)} /></label>}
    <label className="col-span-2 grid gap-1">{t('ملاحظة', 'Note')}<input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
    {failed && <p role="alert" className="col-span-2 text-red-700">{failed}</p>}
    {status === 'completed' && <p className="col-span-2 text-[#6b4226]">{t('تسجيل الإفراغ يسجّل البيع: يصبح الحجز «مباع» والوحدة «مباعة». يحتاج رقم الصك أو عقد البيع، أو المستند.', 'Recording the transfer records the sale: the reservation and the unit become sold. It needs the deed or sale contract number, or the document.')}</p>}
    <div className="col-span-2"><button type="submit" disabled={disabled || sending} className={primary}>{t('تسجيل الخطوة', 'Record step')}</button></div>
  </form>;
}

function Handover({ isAr, t, r, disabled, day, when, onSave, upload, open }: {
  isAr: boolean; t: (a: string, e: string) => string; r: Record<string, unknown>; disabled: boolean;
  day: (v: unknown) => string; when: (v: unknown) => string;
  onSave: (p: Record<string, unknown>, ok: string) => Promise<boolean>; upload: (file: File) => Promise<string>; open: (id: string) => void;
}) {
  const [planned, setPlanned] = useState(String(r.handover_planned_date ?? ''));
  const [inspection, setInspection] = useState(String(r.handover_inspection_notes ?? ''));
  const [receiver, setReceiver] = useState('');
  const [date, setDate] = useState(today());
  const [uploading, setUploading] = useState(false);
  if (r.handover_completed_at) return <div className="space-y-1">
    <p className="flex items-center gap-1 font-semibold text-[#10B981]"><CheckCircle2 size={14} />{t('سُلّمت المفاتيح', 'Keys handed over')} · {day(r.handover_date)}</p>
    <p>{t('استلمها', 'Received by')}: <b>{String(r.handover_received_by ?? '')}</b> · {when(r.handover_completed_at)}</p>
    {r.handover_inspection_notes ? <p className="whitespace-pre-wrap text-charcoal/70">{String(r.handover_inspection_notes)}</p> : null}
    {r.handover_report_file_id ? <button type="button" className={small} onClick={() => open(String(r.handover_report_file_id))}><FileText size={12} />{t('محضر التسليم', 'Handover report')}</button> : null}
  </div>;
  return <div className="space-y-3">
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void onSave({ planned_date: planned }, t('حُفظ موعد التسليم.', 'Handover date saved.')); }}>
      <label className="grid gap-1">{t('موعد التسليم', 'Handover date')}<input type="date" className={field} value={planned} onChange={(e) => setPlanned(e.target.value)} required /></label>
      <button type="submit" disabled={disabled} className={small}><CalendarClock size={12} />{t('حفظ الموعد', 'Save date')}</button>
    </form>
    <form className="grid gap-1" onSubmit={(e) => { e.preventDefault(); void onSave({ inspection_notes: inspection }, t('حُفظت ملاحظات الفحص.', 'Inspection notes saved.')); }}>
      <label className="grid gap-1">{t('الفحص والملاحظات قبل التسليم', 'Inspection and snag notes')}
        <textarea className={`${field} min-h-16`} value={inspection} onChange={(e) => setInspection(e.target.value)} maxLength={2000} /></label>
      <div><button type="submit" disabled={disabled} className={small}>{t('حفظ الملاحظات', 'Save notes')}</button></div>
    </form>
    <div className="flex flex-wrap items-center gap-2">
      {r.handover_report_file_id ? <button type="button" className={small} onClick={() => open(String(r.handover_report_file_id))}><FileText size={12} />{t('محضر التسليم المرفوع', 'Uploaded handover report')}</button> : null}
      <label className={`${small} cursor-pointer`}><Upload size={12} />{uploading ? t('جارٍ الرفع…', 'Uploading…') : r.handover_report_file_id ? t('استبدال المحضر', 'Replace the report') : t('رفع محضر التسليم الموقع (اختياري)', 'Upload the signed handover report (optional)')}
        <input type="file" className="hidden" accept="application/pdf,image/*" disabled={disabled || uploading} onChange={(e) => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          setUploading(true);
          void upload(file).then((id) => onSave({ report_file_id: id }, t('أُرفق محضر التسليم.', 'Handover report attached.'))).finally(() => setUploading(false));
        }} /></label>
    </div>
    <form className="grid grid-cols-2 gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void onSave({ keys_handed: true, received_by: receiver, date }, t('تم تسليم المفاتيح واكتملت الصفقة.', 'Keys handed over; the deal is complete.')); }}>
      <label className="grid gap-1">{t('استلم المفاتيح', 'Received by')}<input className={field} value={receiver} onChange={(e) => setReceiver(e.target.value)} maxLength={120} required placeholder={isAr ? 'اسم المستلم' : 'Name'} /></label>
      <label className="grid gap-1">{t('تاريخ التسليم', 'Handover date')}<input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <div className="col-span-2"><button type="submit" disabled={disabled} className={primary}><KeyRound size={12} />{t('تم تسليم المفاتيح', 'Keys handed over')}</button></div>
    </form>
  </div>;
}

function Hold({ isAr, t, until, ended, canExtend, busy, extended, onExtend }: {
  isAr: boolean; t: (a: string, e: string) => string; until: string | null; ended: boolean; canExtend: boolean; busy: boolean; extended?: string;
  onExtend: (date: string, note: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const end = until ? new Date(until).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return <div className={`mt-2 rounded-lg p-2 ${ended ? 'bg-red-50 text-red-800' : 'bg-cream/50'}`}>
    <p>{ended ? t(`انتهت مدة الحجز في ${end}. لا تُسجّل خطوات حتى يمدّده مدير المبيعات.`, `The hold ended on ${end}. Steps wait until a sales manager extends it.`)
      : t(`الوحدة محجوزة حتى ${end}. سجّل الإفراغ قبلها، أو اطلب التمديد من مدير المبيعات.`, `The unit is held until ${end}. Record the transfer before then, or ask a sales manager to extend it.`)}</p>
    {extended && <p className="text-charcoal/60">{t('آخر تمديد', 'Last extension')}: {extended}</p>}
    {canExtend && !open && <button type="button" className={`${small} mt-1`} onClick={() => setOpen(true)}><CalendarClock size={12} />{t('تمديد الحجز', 'Extend the hold')}</button>}
    {canExtend && open && <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); void onExtend(date, note).then((ok) => { if (ok) { setOpen(false); setNote(''); } }); }}>
      <label className="grid gap-1">{t('حتى نهاية يوم', 'Until the end of')}<input type="date" className={field} value={date} min={riyadhDay(new Date(Date.now() + 86_400_000))} onChange={(e) => setDate(e.target.value)} required /></label>
      <label className="grid gap-1">{t('السبب', 'Reason')}<input className={field} value={note} onChange={(e) => setNote(e.target.value)} required maxLength={500} /></label>
      <div className="col-span-2 flex gap-2"><button type="submit" disabled={busy} className={primary}>{t('تمديد', 'Extend')}</button><button type="button" className={small} onClick={() => setOpen(false)}>{t('إلغاء', 'Cancel')}</button></div>
    </form>}
  </div>;
}

function CancelDeal({ t, busy, onCancel }: { t: (a: string, e: string) => string; busy: boolean; onCancel: (reason: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return <div className="mt-2 border-t border-sand/50 pt-2">
    <button type="button" disabled={busy} onClick={() => setOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-40"><XCircle size={13} />{t('إلغاء الحجز', 'Cancel the reservation')}</button>
  </div>;
  return <form className="mt-2 space-y-2 rounded-lg border border-red-200 bg-red-50 p-2" onSubmit={(e) => { e.preventDefault(); void onCancel(reason.trim()).then((ok) => { if (ok) setOpen(false); }); }}>
    <p className="font-semibold text-red-800">{t('إلغاء هذا الحجز؟ تعود الوحدة متاحة للبيع، ويبقى طريق استرداد المبلغ إن كان هناك إيصال.', 'Cancel this reservation? The unit goes back on sale; a refund stays available if there is a receipt.')}</p>
    <label className="grid gap-1">{t('سبب الإلغاء', 'Reason')}
      <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} autoFocus /></label>
    <div className="flex gap-2">
      <button type="submit" disabled={busy || !reason.trim()} className="inline-flex items-center gap-1 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">{t('تأكيد الإلغاء', 'Confirm cancellation')}</button>
      <button type="button" className={small} onClick={() => setOpen(false)}>{t('تراجع', 'Keep it')}</button>
    </div>
  </form>;
}

function NoteBox({ t, disabled, onAdd }: { t: (a: string, e: string) => string; disabled: boolean; onAdd: (note: string) => Promise<boolean> }) {
  const [note, setNote] = useState('');
  return <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void onAdd(note).then((ok) => { if (ok) setNote(''); }); }}>
    <input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={t('أضف ملاحظة على الصفقة…', 'Add a note to the deal…')} aria-label={t('ملاحظة', 'Note')} />
    <button type="submit" disabled={disabled || !note.trim()} className={small}>{t('إضافة', 'Add')}</button>
  </form>;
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
