/**
 * The short pop-ups of the «مبلغ العميل» card (docs/sales/deal-money.md): agreeing to something after seeing it,
 * recording a payout, choosing the deal a move goes to, and correcting a typed deposit.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { icons } from '@/components/ui/standard/icons';
import { Overlay } from '@/components/ui/standard/Overlay';
import { dealMoneyError } from '@/lib/deals/errors';
import type { DealMoneyFull, DepositCheck, MoneyStep } from '@/lib/deals/money';
import { Choice, ChosenFile, dayLabel, Facts, FailureInView, moneyText, nextFailure, Note, Num, refusalText, riyadhToday, useWords, type Failure } from '@/pages/Sales/Brokers/brokersStandard';
import { TargetFields } from './MoneyDecision';

type Submit = (payload: Record<string, unknown>) => Promise<void>;
export interface PaymentMethod { value: string; label_ar: string; label_en: string }

/** Shows what is being agreed to, with yes on its main button and no beside it. */
export function ReviewSheet({ title, action, refuse, children, onSubmit, onRefuse, onClose }: {
  title: string; action: string; refuse?: string; children: ReactNode; onSubmit: () => Promise<void>; onRefuse: () => void; onClose: () => void;
}) {
  const { isAr } = useWords();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try { await onSubmit(); } catch (e) { setFailure((f) => nextFailure(f, refusalText(e, isAr, 'save', dealMoneyError))); setBusy(false); }
  };
  return (
    <Overlay open title={title} closeBlocked={busy} onClose={() => { if (!busy) onClose(); }} primary={{ label: action, busy, onClick: submit }}
      secondary={refuse ? { label: refuse, onClick: () => { if (!busy) onRefuse(); } } : undefined}>
      <div className="brokers-sheet">{failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}{children}</div>
    </Overlay>
  );
}

/** Where a move lands on the other deal, before anybody approves it. */
export function Landing({ p }: { p: NonNullable<MoneyStep['preview']> }) {
  const { lang, isAr, t } = useWords();
  return (
    <div className="deal-money-paid">
      <h3 className="deal-money-paid__title">{t('أين يذهب المبلغ هناك', 'Where the money goes there')}</h3>
      <dl className="deal-money-lines">
        {Number(p.to_deposit) > 0 && <div><dt>{t('العربون', 'Deposit')}</dt><dd><Num>{moneyText(p.to_deposit, lang)}</Num></dd></div>}
        {p.lines.map((l, i) => <div key={i}><dt>{isAr ? l.label_ar : l.label_en} · <Num>{dayLabel(l.due_date, lang)}</Num></dt><dd><Num>{moneyText(l.amount, lang)}</Num></dd></div>)}
        {Number(p.unplaced) > 0 && <div><dt>{t('ينتظر جدول الدفعات', 'Waits for the instalment schedule')}</dt><dd><Num>{moneyText(p.unplaced, lang)}</Num></dd></div>}
      </dl>
    </div>
  );
}

function useSubmit(onSubmit: Submit) {
  const { isAr, t } = useWords();
  const form = useStandardForm();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const send = async (payload: () => Promise<Record<string, unknown>> | Record<string, unknown>) => {
    if (busy || !form.check()) return;
    setBusy(true);
    try { await onSubmit(await payload()); }
    catch (e) { setFailure((f) => nextFailure(f, `${refusalText(e, isAr, 'save', dealMoneyError)} ${t('ما كتبته ما زال هنا.', 'What you wrote is still here.')}`)); setBusy(false); }
  };
  return { form, busy, send, banner: failure && <FailureInView failure={failure} onClose={() => setFailure(null)} /> };
}

export function CorrectSheet({ m, waiting, onOpenReceipt, onSubmit, onClose }: {
  m: DealMoneyFull; waiting?: DepositCheck; onOpenReceipt: (id: string) => void; onSubmit: Submit; onClose: () => void;
}) {
  const { lang, t } = useWords();
  const { form, busy, send, banner } = useSubmit(onSubmit);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const submit = () => send(() => ({ received_amount: amount, reason: reason.trim() }));
  return (
    <Overlay open title={t('تصحيح المبلغ الذي وصل', 'Correct the amount that arrived')} closeBlocked={busy} onClose={() => { if (!busy) onClose(); }}
      primary={{ label: t('حفظ المبلغ', 'Save the amount'), busy, onClick: submit }} secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {banner}
        <Facts items={[
          { label: t('المحسوب الآن', 'Counted now'), value: <Num>{moneyText(m.totals.deposit, lang)}</Num> },
          { label: t('مبلغ الحجز', 'Reservation amount'), value: <Num>{moneyText(m.totals.reservation_amount, lang)}</Num> },
          waiting ? { label: t('بانتظار الموافقة', 'Waiting'), value: <Num>{moneyText(waiting.amount, lang)}</Num> } : null,
        ]} />
        {m.evidence_file_id && <div><Button tone="secondary" icon={<icons.fileText />} onClick={() => onOpenReceipt(m.evidence_file_id!)}>{t('عرض الإيصال', 'View the receipt')}</Button></div>}
        <DecimalMoneyField label={t('المبلغ الذي وصل', 'Amount that arrived')} value={amount} onChange={setAmount} required disabled={busy}
          validate={(v) => (v === '' ? t('اكتب المبلغ.', 'Write the amount.') : undefined)} />
        <TextField label={t('السبب', 'Reason')} value={reason} onChange={setReason} maxLength={500} required dir="auto" disabled={busy}
          validate={(v) => (v.trim() ? undefined : t('اكتب السبب.', 'Write the reason.'))} />
        <Note>{t('لم يؤكد أحد هذه الدفعة، فيوافق زميل آخر على المبلغ الجديد أولاً، ولا يُعتمد شيء ولا يُصرف قبل ذلك.', 'Nobody confirmed this payment, so a colleague agrees to the new amount first. Nothing is approved or paid out before that.')}</Note>
      </StandardForm>
    </Overlay>
  );
}

export function TargetSheet({ m, step, onSubmit, onClose }: { m: DealMoneyFull; step: MoneyStep; onSubmit: Submit; onClose: () => void }) {
  const { t } = useWords();
  const { form, busy, send, banner } = useSubmit(onSubmit);
  const [target, setTarget] = useState(step.target?.id ?? (m.targets.length === 1 ? m.targets[0]!.id : ''));
  const [transfer, setTransfer] = useState(step.transfer_reference ?? '');
  const submit = () => send(() => ({ target_reservation_id: target, transfer_reference: transfer.trim() }));
  return (
    <Overlay open title={t('اختيار الصفقة', 'Choose the deal')} closeBlocked={busy} onClose={() => { if (!busy) onClose(); }}
      primary={{ label: t('حفظ الاختيار', 'Save the choice'), busy, onClick: submit, disabledReason: target ? undefined : t('اختر حجزاً.', 'Choose a reservation.') }}
      secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {banner}
        <TargetFields targets={m.targets} target={target} onTarget={setTarget} transfer={transfer} onTransfer={setTransfer} later={false} busy={busy} />
      </StandardForm>
    </Overlay>
  );
}

export function PayoutSheet({ step, methods, upload, onSubmit, onClose }: {
  step: MoneyStep; methods: PaymentMethod[]; upload: (file: File) => Promise<string>; onSubmit: Submit; onClose: () => void;
}) {
  const { lang, isAr, t } = useWords();
  const { form, busy, send, banner } = useSubmit(onSubmit);
  const [paidOn, setPaidOn] = useState(riyadhToday());
  const [method, setMethod] = useState(methods.find((x) => x.value === 'bank_transfer')?.value ?? methods[0]?.value ?? '');
  const [reference, setReference] = useState('');
  const [from, setFrom] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  // A refused payout keeps the file that already went up, so trying again does not send it twice.
  const sent = useRef<{ file: File; id: string } | null>(null);
  const submit = () => send(async () => {
    if (receipt && sent.current?.file !== receipt) sent.current = { file: receipt, id: await upload(receipt) };
    return { paid_on: paidOn, method, reference: reference.trim(), paid_from: from.trim(), ...(receipt && sent.current ? { receipt_file_id: sent.current.id } : {}) };
  });
  return (
    <Overlay open title={`${t('تسجيل الصرف', 'Record the payout')} · ${moneyText(step.amount, lang)}`} closeBlocked={busy} onClose={() => { if (!busy) onClose(); }}
      primary={{ label: t('تأكيد الصرف', 'Confirm the payout'), busy, onClick: submit }} secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {banner}
        <Note tone={step.payee ? 'warn' : undefined}>{t('يستلمه', 'Goes to')}: {step.payee ? <><bdi><strong>{step.payee}</strong></bdi> · <bdi>{step.payee_reason}</bdi></> : t('العميل', 'the client')}</Note>
        <DatePicker label={t('تاريخ الصرف', 'Paid on')} value={paidOn} allowPast max={riyadhToday()} onChange={setPaidOn} />
        <Choice label={t('طريقة الصرف', 'How it was paid')} value={method} onChange={setMethod} disabled={busy} options={methods.map((x) => ({ value: x.value, label: isAr ? x.label_ar : x.label_en }))} />
        <TextField label={t('رقم الحوالة أو المرجع', 'Transfer number or reference')} value={reference} maxLength={120} onChange={setReference} dir="auto" disabled={busy}
          validate={(v) => (!receipt && !v.trim() ? t('اكتب المرجع أو أرفق الإيصال.', 'Write the reference or attach the receipt.') : undefined)} />
        <TextField label={t('حُوّل من حساب', 'Paid from account')} value={from} maxLength={120} onChange={setFrom} dir="auto" disabled={busy} />
        {receipt ? <ChosenFile file={receipt} onRemove={() => { if (!busy) setReceipt(null); }} />
          : <FileAdder label={t('أو أرفق إيصال الصرف', 'Or attach the payout receipt')} multiple={false} accept="application/pdf,image/*" hint={t('أو أرفق إيصال الصرف', 'Or attach the payout receipt')}
            disabledReason={busy ? t('جارٍ التسجيل…', 'Recording…') : undefined} onAdd={(f) => setReceipt(f[0] ?? null)} />}
      </StandardForm>
    </Overlay>
  );
}
