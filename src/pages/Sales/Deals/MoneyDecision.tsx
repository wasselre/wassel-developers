/**
 * The window that decides on a deal's money (docs/sales/deal-money.md): while cancelling a reservation, for a deal
 * that was cancelled without a decision, and for what is left later. The database adds up the money and refuses what
 * does not fit; this window shows what was paid, asks what happens to it, and says who acts next.
 */
import { useMemo, useRef, useState } from 'react';
import { ChoiceCards, StandardForm, Switch, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { icons } from '@/components/ui/standard/icons';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { DEDUCTION_LABEL, openReversals, typedNeedsColleague, unitLabel, type DealMoneyFull, type DeductionType, type MoneyTarget, type PersonNames } from '@/lib/deals/money';
import { dealMoneyError } from '@/lib/deals/errors';
import { useUnitRefTitle } from '@/lib/projects/useUnitTitle';
import { Choice, dayLabel, FailureInView, moneyText, nextFailure, Note, Num, refusalText, useWords, type Failure } from '@/pages/Sales/Brokers/brokersStandard';
import './DealMoney.css';

export type DecisionMode = 'cancel' | 'decide' | 'request';
type Kind = 'refund' | 'move' | 'keep' | 'deduction';
const LATER = 'later';

export const personName = (p: PersonNames | null | undefined, isAr: boolean): string => (isAr ? p?.name_ar : p?.name_en ?? p?.name_ar) ?? p?.name_en ?? (isAr ? 'موظف سابق' : 'A former employee');

/** The deals this money can go to: their unit, what they still need, and whether a bank transfer's reference is needed. */
export function TargetFields({ targets, target, onTarget, transfer, onTransfer, later, busy }: {
  targets: MoneyTarget[]; target: string; onTarget: (id: string) => void; transfer: string; onTransfer: (v: string) => void; later: boolean; busy: boolean;
}) {
  const { lang, isAr, t } = useWords();
  const { title: unitName } = useUnitRefTitle(isAr);
  const chosen = targets.find((x) => x.id === target);
  return <>
    {targets.length === 0 ? <Note tone="warn">{later ? t('لا حجز آخر مفتوح لهذا العميل الآن؛ يُختار لاحقاً من بطاقة المبلغ.', 'This client has no other open reservation now; choose it later on the money card.')
      : t('لا حجز آخر مفتوح لهذا العميل. أنشئ له حجزاً أولاً.', 'This client has no other open reservation. Create one first.')}</Note>
      : <Choice label={t('إلى أي حجز؟', 'To which reservation?')} value={target} onChange={onTarget} disabled={busy}
        options={[...targets.map((x) => ({ value: x.id, label: unitLabel(x, isAr, unitName) })), ...(later ? [{ value: LATER, label: t('يُختار لاحقاً', 'Choose later') }] : [])]} />}
    {chosen && <Note>{t('يحتاج هذا الحجز حتى الآن', 'This reservation still needs')} <Num>{moneyText(chosen.need, lang)}</Num></Note>}
    {chosen && !chosen.same_project && <TextField label={t('مرجع التحويل بين حسابي المشروعين', 'Reference of the transfer between the two projects’ accounts')} value={transfer} maxLength={120} onChange={onTransfer} dir="auto" required disabled={busy}
      validate={(v) => (v.trim() ? undefined : t('الوحدتان في مشروعين مختلفين؛ اكتب مرجع التحويل.', 'The two units are in different projects; write the transfer’s reference.'))} />}
  </>;
}

export function MoneyDecision({ mode, money, title, context, onSubmit, onOpenReceipt, onClose }: {
  mode: DecisionMode;
  /** Null: this person does not see the deal's amounts. Cancelling then asks only for its reason, and the database refuses if there is money. */
  money: DealMoneyFull | null;
  title: string; context?: string;
  /** `after`: what waits now, for the message once it is saved. Empty when there was no money to decide on. */
  onSubmit: (payload: Record<string, unknown>, after: string) => Promise<void>;
  onOpenReceipt?: (id: string) => void;
  onClose: () => void;
}) {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const form = useStandardForm();
  // One id for this window, so a second press records nothing twice.
  const request = useRef(crypto.randomUUID());
  const totals = money?.totals;
  const reversed = money?.reversed_payments.filter((p) => p.status !== 'replaced' && p.status !== 'agreed') ?? [];
  const typedDeposit = mode !== 'request' && !!totals && !totals.deposit_known;
  const hasMoney = !!money && (mode === 'request' || typedDeposit || (totals?.paid ?? 0) > 0);
  const asks = hasMoney || (!!money && openReversals(money).length > 0);
  const mayDecide = !money || money.can.request;
  const [why, setWhy] = useState('');
  const [received, setReceived] = useState('');
  const [receivedNote, setReceivedNote] = useState('');
  const [kind, setKind] = useState<Kind | ''>('');
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [other, setOther] = useState(false);
  const [payee, setPayee] = useState('');
  const [payeeReason, setPayeeReason] = useState('');
  const [deduction, setDeduction] = useState<DeductionType | ''>('');
  const [evidence, setEvidence] = useState('');
  const [target, setTarget] = useState(money?.targets.length === 1 ? money.targets[0]!.id : '');
  const [transfer, setTransfer] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tried, setTried] = useState(false);

  const all = mode === 'request' ? Number(totals?.available ?? 0) : typedDeposit ? Number(received || 0) + Number(totals?.payments ?? 0) + Number(totals?.moved_in ?? 0) : Number(totals?.paid ?? 0);
  const nothingArrived = mode !== 'request' && all === 0;
  const amount = typedAmount ?? (kind === 'deduction' ? '' : all ? String(all) : '');
  const recorded = Number(totals?.own_deposit ?? 0);
  const colleague = typedDeposit && received !== '' && typedNeedsColleague(Number(received), recorded, money?.unconfirmed);
  const decides = hasMoney && !nothingArrived;
  const needsOwnReason = decides && (mode !== 'cancel' || kind === 'keep');
  const kindMissing = decides && !kind;

  // The window starts on its reason box, as every window that cannot be undone. Not on a phone: its keyboard would
  // cover what the client paid and the choices.
  const startHere = (node: HTMLInputElement | HTMLTextAreaElement | null) => { if (!narrow) node?.setAttribute('data-overlay-initial-focus', ''); };
  // An empty box is a mistake only once the main button was pressed, or after something was written and emptied again.
  const pressed = useRef(false), written = useRef(new Set<string>());
  const needs = (box: string, message: string) => (v: string) => (!v.trim() && (pressed.current || written.current.has(box)) ? message : undefined);
  const payload = () => {
    const body: Record<string, unknown> = {};
    if (typedDeposit) Object.assign(body, { received_amount: received, received_note: receivedNote.trim() });
    if (decides) {
      Object.assign(body, { kind, request_id: request.current, reason: needsOwnReason ? reason.trim() : undefined });
      if (kind !== 'keep') body.amount = amount;
      if (kind === 'refund' && other) Object.assign(body, { payee: payee.trim(), payee_reason: payeeReason.trim() });
      if (kind === 'deduction') Object.assign(body, { deduction_type: deduction, evidence: evidence.trim() });
      if (kind === 'move' && target && target !== LATER) Object.assign(body, { target_reservation_id: target, transfer_reference: transfer.trim() });
    }
    return mode === 'cancel' ? { reason: why.trim(), notes: why.trim(), ...(asks ? { money: body } : {}) } : body;
  };
  const after = () => {
    if (!decides || !kind) return '';
    const sum = moneyText(kind === 'keep' ? all : amount, lang), first = colleague ? t('يوافق زميل أولاً على المبلغ الذي وصل.', 'A colleague first agrees to the amount that arrived.') + ' ' : '';
    const approver = money?.two_people ? t('زميل آخر', 'a colleague') : t('من يعتمد قرارات المبالغ', 'somebody who approves money decisions');
    return first + (kind === 'refund' ? t(`لم يُصرف استرداد ${sum} بعد: يعتمده من يملك صلاحية الاعتماد، ثم يُسجَّل الصرف.`, `The refund of ${sum} is not paid yet: somebody who approves refunds approves it, then the payout is recorded.`)
      : kind === 'move' ? t(`لم يُنقل مبلغ ${sum} بعد: يعتمده ${approver} أولاً.`, `${sum} has not moved yet: ${approver} approves it first.`)
        : t(`الاحتفاظ بمبلغ ${sum} ينتظر: يعتمده ${approver} أولاً.`, `Keeping ${sum} waits: ${approver} approves it first.`));
  };
  const submit = async () => {
    pressed.current = true;
    setTried(true);
    if (busy || !form.check() || kindMissing || (kind === 'deduction' && !deduction)) return;
    setBusy(true);
    try { await onSubmit(payload(), after()); setFailure(null); }
    catch (e) { setFailure((f) => nextFailure(f, `${refusalText(e, isAr, 'save', dealMoneyError)} ${t('ما كتبته ما زال هنا.', 'What you wrote is still here.')}`)); }
    finally { setBusy(false); }
  };

  const cards = useMemo(() => [
    { value: 'refund', label: t('استرداد للعميل', 'Refund the client'), description: t('يعود المبلغ أو جزء منه للعميل.', 'All or part goes back to the client.') },
    { value: 'move', label: t('نقل إلى وحدة أخرى', 'Move to another unit'), description: t('يُحسب للعميل في حجز آخر له.', 'It counts in another reservation of theirs.') },
    { value: 'keep', label: t('عدم الاسترداد', 'No refund'), description: t('تحتفظ الشركة به، مع السبب.', 'The company keeps it, with the reason.') },
  ], [isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = kind === 'refund' ? (money?.two_people ? t('بعد الاعتماد، يسجّل الصرف شخص غير الذي اعتمده.', 'After the approval, somebody other than the approver records the payout.') : '')
    : kind && money?.two_people ? t('يعتمد هذا زميل آخر قبل أن يُحسب.', 'A colleague approves this before it counts.') : '';

  const paid = !money || !totals ? null : <div className="deal-money-paid">
    <h3 className="deal-money-paid__title">{mode === 'request' ? t('المتاح الآن', 'Available now') : t('ما دفعه العميل', 'What the client paid')}</h3>
    {mode === 'request' ? <p className="deal-money-paid__total"><Num>{moneyText(totals.available, lang)}</Num></p> : <>
      <dl className="deal-money-lines">
        <div><dt>{t('العربون', 'Deposit')}</dt><dd>{typedDeposit ? money.unconfirmed === 'cheque' ? t('شيك غير مؤكد', 'Cheque, not confirmed') : t('لم يتأكد', 'Not confirmed') : <Num>{moneyText(totals.deposit, lang)}</Num>}</dd></div>
        {Number(totals.payments) > 0 && <div><dt>{t('الدفعات', 'Instalments')}</dt><dd><Num>{moneyText(totals.payments, lang)}</Num></dd></div>}
        {Number(totals.moved_in) > 0 && <div><dt>{t('منقول من صفقة أخرى', 'Moved from another deal')}</dt><dd><Num>{moneyText(totals.moved_in, lang)}</Num></dd></div>}
        {!typedDeposit && <div className="deal-money-lines__total"><dt>{t('المجموع', 'Total')}</dt><dd><Num>{moneyText(totals.paid, lang)}</Num></dd></div>}
      </dl>
      {typedDeposit && <Note tone="warn">{money.unconfirmed === 'cheque'
        ? t('هل صُرف الشيك ودخل حساب الشركة؟ اكتب المبلغ الذي دخل، أو 0 إن لم يُصرف بعد.', 'Has the cheque been cleared at the bank? Write the amount that reached the company’s account, or 0 if it hasn’t been.')
        : t('لم يؤكد أحد وصول العربون. اكتب المبلغ الذي وصل فعلاً إلى الحساب.', 'Nobody confirmed that the deposit arrived. Write how much really reached the account.')}</Note>}
      {money.evidence_file_id && onOpenReceipt && <div><Button tone="secondary" icon={<icons.fileText />} onClick={() => onOpenReceipt(money.evidence_file_id!)}>{t('عرض الإيصال', 'View the receipt')}</Button></div>}
    </>}
    {mode !== 'request' && reversed.length > 0 && <div className="deal-money-reversed" role="note">
      <strong>{t('دفعات عُكست على هذه الصفقة', 'Payments reversed on this deal')}</strong>
      {reversed.map((p) => <p key={p.id}><Num>{moneyText(p.amount, lang)}</Num> · {dayLabel(p.paid_on, lang)} · {personName(p.reversed_by, isAr)}{p.reason ? `: ${p.reason}` : ''}</p>)}
      <p>{t('يوافق زميل آخر على عكسها قبل تسوية الصفقة.', 'A colleague agrees to this before the deal is settled.')}</p>
    </div>}
  </div>;

  const fields = <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
    {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
    {!mayDecide && asks && <Note tone="danger">{t('في هذه الصفقة مبلغ مدفوع، وقراره يحتاج صلاحية «قرار مبلغ الصفقة الملغاة». اطلب من مدير المبيعات إلغاءها.', 'This deal has money paid, and deciding on it needs its own permission. Ask a Sales manager to cancel it.')}</Note>}
    {mode === 'cancel' && <TextField label={t('سبب الإلغاء', 'Why it is cancelled')} value={why} onChange={(v) => { if (v.trim()) written.current.add('Why'); setWhy(v); }} maxLength={500} required dir="auto" disabled={busy} inputRef={startHere}
      validate={needs('Why', t('اكتب السبب ليُحفظ مع الإلغاء.', 'Write the reason; it is kept with the cancellation.'))} />}
    {mayDecide && typedDeposit && <div className="deal-money-pair">
      <DecimalMoneyField label={t('المبلغ الذي وصل', 'Amount that arrived')} value={received} onChange={setReceived} required disabled={busy}
        validate={(v) => (v === '' ? t('اكتب المبلغ، أو 0 إن لم يصل شيء.', 'Write the amount, or 0 if nothing arrived.') : undefined)} />
      <TextField label={t('كيف عرفت؟', 'How do you know?')} value={receivedNote} onChange={(v) => { if (v.trim()) written.current.add('ReceivedNote'); setReceivedNote(v); }} maxLength={500} dir="auto" disabled={busy} required={colleague}
        validate={colleague ? needs('ReceivedNote', t('اكتب كيف عرفت المبلغ، مثل كشف الحساب.', 'Write how you know it, such as the bank statement.')) : undefined} />
    </div>}
    {colleague && <Note tone="warn">{money?.unconfirmed === 'cheque' ? t('لم يؤكد أحد هذا الشيك، فيوافق زميل آخر على المبلغ أولاً.', 'Nobody confirmed this cheque, so a colleague agrees to the amount first.')
      : recorded > 0 && Number(received) >= recorded ? t('لم يؤكد أحد هذه الدفعة، فيوافق زميل آخر على المبلغ أولاً.', 'Nobody confirmed this payment, so a colleague agrees to the amount first.')
      : recorded > 0 ? t(`هذا أقل من مبلغ الحجز ${moneyText(recorded, lang)}، فيوافق عليه زميل آخر أولاً.`, `This is less than the reservation amount of ${moneyText(recorded, lang)}, so a colleague agrees to it first.`)
      : t('لا مبلغ حجز مسجّل على هذه الصفقة، فيوافق زميل آخر على هذا المبلغ أولاً.', 'No reservation amount is recorded on this deal, so a colleague agrees to this amount first.')}</Note>}
    {mayDecide && decides && <>
      {mode === 'request'
        ? <Choice label={t('ماذا يحدث للمبلغ؟', 'What happens to it?')} value={kind} disabled={busy} onChange={(v) => { setKind(v as Kind); setTypedAmount(null); }}
          options={[...cards.map((c) => ({ value: c.value, label: c.label })), { value: 'deduction', label: t('خصم جزء منه', 'Deduct a part') }]} />
        : <ChoiceCards label={t('ماذا يحدث للمبلغ؟', 'What happens to the money?')} value={kind} onChange={(v) => { if (!busy) { setKind(v as Kind); setTypedAmount(null); } }} options={cards} />}
      {tried && kindMissing && <Note tone="danger">{t('اختر ما يحدث للمبلغ.', 'Choose what happens to the money.')}</Note>}
      {(kind === 'refund' || kind === 'move' || kind === 'deduction') && <DecimalMoneyField label={kind === 'refund' ? t('مبلغ الاسترداد', 'Refund amount') : kind === 'move' ? t('المبلغ المنقول', 'Amount to move') : t('مبلغ الخصم', 'Amount to deduct')}
        value={amount} onChange={setTypedAmount} required disabled={busy}
        validate={(v) => (!(Number(v) > 0) ? t('اكتب مبلغاً أكبر من 0.', 'Write an amount greater than 0.') : Number(v) > all ? `${t('المتاح', 'Available')}: ${moneyText(all, lang)}` : undefined)} />}
      {kind === 'deduction' && <>
        <Choice label={t('سبب الخصم', 'What it is for')} value={deduction} onChange={(v) => setDeduction(v as DeductionType)} disabled={busy}
          options={(['penalty', 'admin_fee', 'actual_cost', 'other'] as const).map((k) => ({ value: k, label: DEDUCTION_LABEL[k][isAr ? 0 : 1] }))} />
        {tried && !deduction && <Note tone="danger">{t('اختر سبب الخصم.', 'Choose what the deduction is for.')}</Note>}
        <TextField label={t('البند أو الإثبات', 'Clause or evidence')} value={evidence} onChange={setEvidence} maxLength={500} dir="auto" disabled={busy} />
      </>}
      {kind === 'move' && <TargetFields targets={money!.targets} target={target} onTarget={setTarget} transfer={transfer} onTransfer={setTransfer} later busy={busy} />}
      {kind === 'refund' && <Switch label={t('يستلم المبلغ شخص غير العميل', 'Somebody other than the client receives it')} description={t('يظهر اسمه وسببه لمن يعتمد الطلب.', 'The approver sees the name and the reason.')} checked={other} onChange={setOther} disabled={busy} />}
      {kind === 'refund' && other && <div className="deal-money-pair">
        <TextField label={t('اسم المستلم', 'Who receives it')} value={payee} onChange={(v) => { if (v.trim()) written.current.add('Payee'); setPayee(v); }} maxLength={160} required dir="auto" disabled={busy} validate={needs('Payee', t('اكتب اسمه.', 'Write their name.'))} />
        <TextField label={t('لماذا ليس العميل؟', 'Why not the client?')} value={payeeReason} onChange={(v) => { if (v.trim()) written.current.add('PayeeReason'); setPayeeReason(v); }} maxLength={500} required dir="auto" disabled={busy} validate={needs('PayeeReason', t('اكتب السبب.', 'Write the reason.'))} />
      </div>}
      {kind && needsOwnReason && <TextField label={kind === 'keep' ? t('سبب عدم الاسترداد', 'Why it is not refunded') : t('السبب', 'Reason')} value={reason} onChange={(v) => { if (v.trim()) written.current.add('Reason'); setReason(v); }} maxLength={500} required dir="auto" disabled={busy}
        validate={needs('Reason', t('اكتب السبب.', 'Write the reason.'))} />}
      {kind === 'keep' && <p className="brokers-sheet__consequence">{t(`تحتفظ الشركة بمبلغ ${moneyText(all, lang)}.`, `The company keeps ${moneyText(all, lang)}.`)}</p>}
      {next && <Note>{next}</Note>}
    </>}
    {mode === 'cancel' && <p className="brokers-sheet__consequence">{t('تعود الوحدة متاحة للبيع، ولا يعود هذا الحجز.', 'The unit goes back on sale, and this reservation does not come back.')}</p>}
  </StandardForm>;

  const label = mode === 'cancel' ? t('إلغاء الحجز', 'Cancel the reservation') : mode === 'decide' ? t('حفظ القرار', 'Save the decision') : t('إرسال الطلب', 'Send the request');
  const blocked = !mayDecide && asks ? t('يحتاج صلاحية قرار المبلغ.', 'Needs the permission to decide on the money.') : undefined;
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={title} size={asks ? 'wide' : 'default'} closeBlocked={busy}
      primary={{ label, busy, tone: mode === 'cancel' ? 'danger' : 'main', onClick: () => submit(), disabledReason: blocked }}
      secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      <div className="deal-money-window">
        {context && <p className="brokers-card__meta">{context}</p>}
        {asks && !narrow ? <div className="deal-money-columns">{paid}{fields}</div> : <>{asks && paid}{fields}</>}
      </div>
    </Overlay>
  );
}
