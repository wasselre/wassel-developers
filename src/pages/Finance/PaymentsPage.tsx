/**
 * Finance → «المدفوعات»: posted bills to request payment for, requests waiting for a second person's
 * approval, and approved payments waiting for the bank's or accounting system's evidence. Wassel never
 * moves money: the payment leaves the bank, and its evidence is recorded here (app_fin_payment_*).
 */
import { useState } from 'react';
import { Check, Send, X } from 'lucide-react';
import { finRequestKey, type PayableBill, type PaymentRequest } from '@/lib/finance/api';
import { PAYMENT_STATUS, word } from '@/lib/finance/labels';
import { money } from '@/lib/finance/money';
import { ALSO_ON_PARTIES_WORDS, ibanForDisplay } from '@/lib/parties/api';
import { ConfirmStep, Empty, Field, FilePick, Heading, Loading, Note, Pill, ReasonForm, Refusal, RepairCostNote, Section, day, nameOf, personName, repairCostLine, riyadhToday,
  useAct, useFinApi, useFinLoad, useIsAr, useT, type Tone } from './parts';

const TONE: Record<string, Tone> = { requested: 'warn', approved: 'info', rejected: 'bad', paid: 'good', cancelled: 'quiet' };

function RequestForm({ bill, onDone, onClose }: { bill: PayableBill; onDone: () => Promise<void>; onClose: () => void }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const [amount, setAmount] = useState(bill.askable);
  const [note, setNote] = useState('');
  const [key] = useState(() => finRequestKey('payment'));
  const { busy, error, act } = useAct();
  return <form className="space-y-2 rounded-lg bg-cream/30 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.requestPayment(bill.id, amount, note || null, key), onDone); }}>
    <div className="flex flex-wrap items-end gap-2">
      <Field label={t('المبلغ (ر.س)', 'Amount (SAR)')} hint={`${t('يمكن طلب', 'Can be asked for')}: ${money(bill.askable, isAr)}`
        + (repairCostLine(bill, isAr)?.below ? ` · ${t('تكلفة الصيانة المعتمدة', 'approved repair cost')}: ${money(bill.repair_cost_now, isAr)}` : '')}>
        <input className="form-input w-40 text-xs" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
      <Field label={t('ملاحظة', 'Note')}><input className="form-input w-56 max-w-full text-xs" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      <button type="submit" className="app-button" disabled={busy}><Send size={14} />{t('طلب السداد', 'Request payment')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>
    </div>
    <Refusal text={error} />
  </form>;
}

function RecordForm({ request, onDone, onClose }: { request: PaymentRequest; onDone: () => Promise<void>; onClose: () => void }) {
  const api = useFinApi(); const t = useT();
  const [paidOn, setPaidOn] = useState(riyadhToday());
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const { busy, error, act } = useAct();
  return <form className="space-y-2 rounded-lg bg-cream/30 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.recordPayment(request.id, paidOn, reference, file), onDone); }}>
    <div className="grid gap-2 sm:grid-cols-3 sm:items-end">
      <Field label={t('تاريخ السداد', 'Paid on')}><input type="date" className="form-input w-full text-xs" value={paidOn} max={riyadhToday()} onChange={(e) => setPaidOn(e.target.value)} required /></Field>
      <Field label={t('مرجع البنك أو النظام المحاسبي', 'Bank or accounting reference')}><input className="form-input w-full text-xs" value={reference} minLength={3} maxLength={80} onChange={(e) => setReference(e.target.value)} required /></Field>
      <FilePick label={t('إشعار البنك (اختياري)', 'Bank advice (optional)')} fileId={file} onChange={(id) => setFile(id)} />
    </div>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-button" disabled={busy}><Check size={14} />{t('تسجيل السداد', 'Record the payment')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function RequestCard({ r, me, can, onDone }: { r: PaymentRequest; me: string; can: { approve: boolean; record: boolean; request: boolean; on: boolean }; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const [mode, setMode] = useState<'none' | 'reject' | 'record' | 'cancel' | 'approve'>('none');
  const { busy, error, act } = useAct();
  const mine = r.requested_by?.id === me;
  const canCancel = can.request || can.approve;
  return <li className="space-y-2 rounded-lg border border-[#e3ccb866] p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{r.ref}</strong><span>{r.bill.ref} · {nameOf(r.bill.supplier, isAr)}</span>
      <Pill tone={TONE[r.status]} text={word(PAYMENT_STATUS, r.status, isAr)} />
      {r.legal_hold && <Pill tone="bad" text={t('إيقاف قانوني', 'Legal hold')} />}
      <strong className="ms-auto tabular-nums">{money(r.amount, isAr)}</strong>
    </div>
    {r.bank && <p>{r.bank.bank_name} · {r.bank.account_name} · {ibanForDisplay(r.bank.iban)}
      {!r.bank_still_verified && <> · <span className="text-red-700">{t('لم يعد متحققاً منه', 'no longer verified')}</span></>}</p>}
    <RepairCostNote bill={r.bill} />
    {(r.bank?.also_on_parties?.length ?? 0) > 0 && <p className="text-amber-800">{ALSO_ON_PARTIES_WORDS[isAr ? 0 : 1]} ({(r.bank?.also_on_parties ?? []).map((x) => nameOf(x, isAr)).join(isAr ? '، ' : ', ')})</p>}
    <p className="text-charcoal/70">{t('طلبه', 'Requested by')} {personName(r.requested_by, isAr)} · {day(r.requested_at, isAr)}
      {r.decided_by && ` · ${r.status === 'rejected' ? t('رفضه', 'rejected by') : t('اعتمده', 'approved by')} ${personName(r.decided_by, isAr)}`}</p>
    {r.decision_reason && <p className="text-charcoal/70">{r.decision_reason}</p>}
    {r.note && <p className="text-charcoal/70">{r.note}</p>}
    {r.payment && <p>{t('سُدّد', 'Paid')} {day(r.payment.paid_on, isAr)} · {r.payment.reference}
      {r.payment.evidence_file_id && <> · <button type="button" className="underline" onClick={() => void api.openFile(r.payment!.evidence_file_id!)}>{t('الإثبات', 'Evidence')}</button></>}</p>}
    {can.on && <div className="flex flex-wrap gap-2">
      {r.status === 'requested' && can.approve && (mine
        ? <span className="text-charcoal/60">{t('طلبتَ هذا السداد بنفسك، فيعتمده زميل.', 'You asked for this payment, so a colleague approves it.')}</span>
        : <>
          {mode !== 'approve' && <button type="button" className="app-button" disabled={busy || r.legal_hold || !r.bank_still_verified} onClick={() => setMode('approve')}>
            <Check size={14} />{t('اعتماد', 'Approve')}</button>}
          <button type="button" className="app-secondary" onClick={() => setMode('reject')}><X size={14} />{t('رفض', 'Reject')}</button>
        </>)}
      {r.status === 'approved' && can.record && <button type="button" className="app-button" disabled={r.legal_hold || !r.bank_still_verified}
        onClick={() => setMode('record')}>{t('تسجيل الإثبات', 'Record the evidence')}</button>}
      {r.status === 'approved' && can.record && r.legal_hold && <span className="w-full text-red-700">{canCancel
        ? t('انتظر حتى يرفع القسم القانوني الإيقاف، أو ألغِ هذا الطلب.', 'Wait until Legal lifts the hold, or cancel this request.')
        : t('انتظر حتى يرفع القسم القانوني الإيقاف، أو اطلب ممن طلب السداد أو اعتمده إلغاءه.', 'Wait until Legal lifts the hold, or ask the requester or approver to cancel this request.')}</span>}
      {r.status === 'approved' && can.record && !r.legal_hold && !r.bank_still_verified && <span className="w-full text-red-700">{canCancel
        ? t('ألغِ هذا الطلب، واطلب التحقق من الحساب، ثم اطلب السداد من جديد.', 'Cancel this request, have the account verified, then ask again.')
        : t('اطلب ممن طلب السداد أو اعتمده إلغاء هذا الطلب؛ ويُطلب السداد من جديد بعد التحقق من الحساب.', 'Ask the requester or approver to cancel this request; payment is asked for again once the account is verified.')}</span>}
      {(r.status === 'requested' || r.status === 'approved') && (can.request || can.approve) && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء الطلب', 'Cancel request')}</button>}
    </div>}
    {mode === 'approve' && <ConfirmStep busy={busy} action={t('نعم، اعتمد السداد', 'Yes, approve the payment')} onBack={() => setMode('none')}
      onConfirm={() => void act(() => api.decidePayment(r.id, 'approve', null, r.version), async () => { setMode('none'); await onDone(); })}
      text={<>{t('اعتماد سداد', 'Approve paying')} <strong>{money(r.amount, isAr)}</strong> {t('إلى', 'to')} {r.bank ? <>{r.bank.account_name} · {ibanForDisplay(r.bank.iban)}</> : '—'}{t('؟', '?')}</>} />}
    {mode === 'reject' && <ReasonForm label={t('سبب الرفض', 'Why it is rejected')} action={t('رفض', 'Reject')} onClose={() => setMode('none')}
      onSubmit={async (why) => { await api.decidePayment(r.id, 'reject', why, r.version); setMode('none'); await onDone(); }} />}
    {mode === 'cancel' && <ReasonForm label={t('سبب الإلغاء', 'Why it is cancelled')} action={t('إلغاء الطلب', 'Cancel request')} onClose={() => setMode('none')}
      onSubmit={async (why) => { await api.cancelPayment(r.id, why); setMode('none'); await onDone(); }} />}
    {mode === 'record' && <RecordForm request={r} onClose={() => setMode('none')} onDone={async () => { setMode('none'); await onDone(); }} />}
    <Refusal text={error} />
  </li>;
}

export default function PaymentsPage() {
  const t = useT(); const isAr = useIsAr();
  const { data, error, loading, reload } = useFinLoad((a) => a.payments({}), []);
  const [asking, setAsking] = useState<string | null>(null);
  const open = (data?.requests ?? []).filter((r) => r.status === 'requested' || r.status === 'approved');
  const closed = (data?.requests ?? []).filter((r) => r.status !== 'requested' && r.status !== 'approved');
  return <section className="space-y-4" aria-label={t('المدفوعات', 'Payments')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('المدفوعات', 'Payments')}
      text={t('لا يحوّل وصل أي أموال: يُطلب السداد، ويعتمده شخص آخر، ثم يُسجَّل إثباته من البنك أو النظام المحاسبي.', 'Wassel never moves money: a payment is requested, approved by someone else, then its evidence from the bank or the accounting system is recorded.')}
      onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && !data.can.on && <Note>{t('المالية متوقفة الآن.', 'Finance is switched off for now.')}</Note>}
    {data && <div className="grid gap-3 lg:grid-cols-2">
      {data.can.request && <Section title={t('فواتير مرحّلة للسداد', 'Posted bills to pay')}>
        {data.payable.length === 0 ? <Empty text={t('لا فواتير مرحّلة بمبالغ متبقية.', 'No posted bills with anything outstanding.')} /> :
          <ul className="space-y-2">{data.payable.map((b) => <li key={b.id} className="space-y-1 rounded-lg border border-[#e3ccb866] p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2"><strong>{b.ref}</strong><span>{nameOf(b.supplier, isAr)}</span>
              {b.due_date && <span>{t('يستحق', 'due')} {day(b.due_date, isAr)}</span>}
              <span className="ms-auto tabular-nums">{t('المتبقي', 'Outstanding')} <strong>{money(b.outstanding, isAr)}</strong></span></div>
            {!b.has_verified_bank && <p className="text-amber-800">{t('لا حساب بنكي متحقق منه للمورد؛ أضفه في قسم المستفيدين ويتحقق منه زميل.', 'The supplier has no verified bank account; add it under Payees and a colleague verifies it.')}</p>}
            {b.legal_hold && <p className="text-red-700">{t('على المورد إيقاف قانوني.', 'Legal holds this supplier.')}</p>}
            <RepairCostNote bill={b} />
            {asking === b.id ? <RequestForm bill={b} onClose={() => setAsking(null)} onDone={async () => { setAsking(null); await reload(); }} />
              : Number(b.askable) > 0 && b.has_verified_bank && !b.legal_hold && data.can.on && <button type="button" className="app-secondary" onClick={() => setAsking(b.id)}>{t('طلب السداد', 'Request payment')}</button>}
          </li>)}</ul>}
      </Section>}
      <Section title={t('طلبات قيد العمل', 'Requests in progress')}>
        {open.length === 0 ? <Empty text={t('لا طلبات مفتوحة.', 'No open requests.')} /> :
          <ul className="space-y-2">{open.map((r) => <RequestCard key={r.id} r={r} me={data.can.me} can={data.can} onDone={reload} />)}</ul>}
      </Section>
      {closed.length > 0 && <Section title={t('السجل', 'History')}>
        <ul className="space-y-2">{closed.slice(0, 30).map((r) => <RequestCard key={r.id} r={r} me={data.can.me} can={data.can} onDone={reload} />)}</ul>
      </Section>}
    </div>}
  </section>;
}
