/**
 * «مبلغ العميل» on a deal: four figures, then one row per thing that waits or happened, each with its next action
 * (docs/sales/deal-money.md). An action this person cannot take yet stays, greyed, with its reason; only a missing
 * permission hides it. Every figure and every refusal is the database's.
 */
import { Fragment, useContext, useState, type ReactNode } from 'react';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { amountOnly } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useHas } from '@/lib/access/useAccess';
import { CollectionsApiContext } from '@/lib/commerce/collections';
import { dealMoneyError } from '@/lib/deals/errors';
import {
  BLOCKED_REASON, DealMoneyApiContext, MONEY_STATE, stepStatus, stepTitle, undecidedLine, UNCONFIRMED, unitLabel, type DealMoney, type DealMoneyFull, type DepositCheck, type MoneyAction, type MoneyStep,
  type PersonNames, type ReversedPayment, type Unconfirmed,
} from '@/lib/deals/money';
import { useUnitRefTitle } from '@/lib/projects/useUnitTitle';
import { Code, dayLabel, Facts, FailureInView, moneyText, nextFailure, Note, Num, ReasonSheet, refusalText, Section, useWords, type Failure } from '@/pages/Sales/Brokers/brokersStandard';
import { MoneyDecision, personName } from './MoneyDecision';
import { CorrectSheet, Landing, PayoutSheet, ReviewSheet, TargetSheet, type PaymentMethod } from './MoneySheets';
import './DealMoney.css';

type Sheet =
  | { kind: 'decide' | 'request' | 'correct' }
  | { kind: 'approve' | 'pay' | 'target' | 'reject' | 'withdraw' | 'reverse'; step: MoneyStep }
  | { kind: 'approve_deposit' | 'reject_deposit'; check: DepositCheck }
  | { kind: 'agree_reversal' | 'refuse_reversal'; payment: ReversedPayment }
  // One id for the sheet, so a second press records nothing twice.
  | { kind: 'record_again'; payment: ReversedPayment; request: string };

const TONE: Record<MoneyStep['status'], 'sand' | 'success' | 'quiet'> = { requested: 'sand', approved: 'success', paid: 'success', rejected: 'quiet', reversed: 'quiet' };
const isOpen = (s: MoneyStep) => s.status === 'requested' || (s.kind === 'refund' && s.status === 'approved');

/** An amount under a label that names its unit (B6.2). */
const bare = (v: unknown) => amountOnly(Number(v ?? 0));

interface Props { tx: string; status?: string; unconfirmed?: Unconfirmed | null; methods: PaymentMethod[]; onChanged: () => Promise<void> | void }

export default function ClientMoney({ money, ...props }: Props & { money: DealMoney }) {
  const { isAr, t } = useWords();
  if (money.visible) return <Full m={money} {...props} />;
  if (!money.state) return null;
  return (
    <Section id="deal-money" title={t('مبلغ العميل', 'Client’s money')} actions={<StatusChip tone={money.state === 'settled' ? 'success' : 'sand'}>{(money.state === 'decision' ? undecidedLine(props.status, props.unconfirmed) : MONEY_STATE[money.state].now)[isAr ? 0 : 1]}</StatusChip>}>
      <Note>{t('المبالغ لمن يرى دفعات هذا العميل أو يعمل على استردادها.', 'The amounts are for people who see this client’s instalments or work on refunds.')}</Note>
    </Section>
  );
}

function Full({ tx, m, methods, onChanged }: Props & { m: DealMoneyFull }) {
  const { lang, isAr, t } = useWords();
  const { title: unitName } = useUnitRefTitle(isAr);
  const api = useContext(DealMoneyApiContext);
  const collections = useContext(CollectionsApiContext);
  const records = useHas('sales', 'collections.record');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const w = (pair: [string, string]) => pair[isAr ? 0 : 1];
  // Every amount goes through the shared format (owner, 13 Dec 2026), its unit included.
  const text = (v: unknown) => moneyText(v, lang);
  const amount = (v: unknown) => <Num>{text(v)}</Num>;
  const who = (label: [string, string], p: PersonNames | undefined, at: string | undefined) => (at ? `${w(label)} ${personName(p, isAr)} · ${dayLabel(at, lang)}` : '');
  // Each part keeps its own direction: an Arabic name or reason in an English line stays in its place.
  const apart = (...parts: Array<string | undefined | false>) => parts.filter(Boolean).map((part, i) => <Fragment key={i}>{i > 0 && ' · '}<bdi>{part}</bdi></Fragment>);
  const line = (...parts: Array<string | undefined | false>) => parts.some(Boolean) && <span className="deal-money-step__meta">{apart(...parts)}</span>;
  const close = () => setSheet(null);
  const open = (id: string) => {
    void api.openFile(id).then(() => setFailure(null)).catch((e) => setFailure((f) => nextFailure(f, refusalText(e, isAr, 'load', dealMoneyError))));
  };
  const act = async (action: MoneyAction, payload: Record<string, unknown>) => {
    try { await api.action(action, tx, payload); } catch (e) { throw new UserFacingError(refusalText(e, isAr, 'save', dealMoneyError)); }
    close(); await onChanged();
  };

  const closed = m.state !== null || m.settlement !== null;
  const checks = m.deposit_checks.filter((c) => c.status !== 'replaced');
  const reversed = closed ? m.reversed_payments.filter((p) => p.status !== 'replaced') : [];
  const menu: ActionsMenuItem[] = m.settlement && m.can.request ? [
    { key: 'request', label: t('قرار المبلغ المتبقي', 'Decide on what is left'), disabledReason: m.totals.available > 0 ? undefined : t('لا مبلغ متبقٍ.', 'No money is left.'), onClick: () => setSheet({ kind: 'request' }) },
    ...(m.settlement.deposit_source === 'confirmed' ? [] : [{ key: 'correct', label: t('تصحيح المبلغ الذي وصل', 'Correct the amount that arrived'), onClick: () => setSheet({ kind: 'correct' }) }]),
  ] : [];
  // One main button on the card (P1.2): the first thing this person can do now.
  let used = false;
  const go = (label: string, next: Sheet, reason?: string): ReactNode => {
    const main = !reason && !used;
    if (main) used = true;
    return <Button tone={main ? 'main' : 'secondary'} disabled={!!reason} disabledReason={reason} onClick={() => setSheet(next)}>{label}</Button>;
  };
  const row = (key: string, head: ReactNode, body: ReactNode, actions?: ReactNode) => <li key={key} className="deal-money-step">
    <div className="deal-money-step__text"><span className="deal-money-step__head">{head}</span>{body}</div>
    {actions && <div className="deal-money-step__actions">{actions}</div>}
  </li>;

  const checkRow = (c: DepositCheck) => {
    const waits = c.status === 'requested';
    return row(c.id, <>{t('المبلغ الذي وصل', 'Amount that arrived')} {amount(c.amount)}
      <StatusChip tone={waits ? 'sand' : c.status === 'approved' ? 'success' : 'quiet'}>{waits ? t('بانتظار موافقة زميل', 'Waiting for a colleague') : c.status === 'approved' ? t('تمت الموافقة', 'Agreed') : t('لم يُوافق عليه', 'Not agreed to')}</StatusChip></>,
    <>
      <span className="deal-money-step__meta">{t('مبلغ الحجز', 'Reservation amount')}: {c.reservation_amount ? amount(c.reservation_amount) : t('غير مسجّل', 'not recorded')}
        {c.before !== undefined && <> · {t('المحسوب الآن', 'Counted now')}: {amount(c.before)}</>}{c.note && <> · <bdi>{c.note}</bdi></>}</span>
      {line(who(['كتبه', 'Typed by'], c.requested_by, c.requested_at), who(c.status === 'approved' ? ['وافق', 'Agreed by'] : ['رفضه', 'Refused by'], c.closed_by, c.closed_at), c.close_reason)}
    </>,
    waits && m.can.approve ? go(t('مراجعة المبلغ', 'Review the amount'), { kind: 'approve_deposit', check: c }, c.blocked && w(BLOCKED_REASON[c.blocked]))
      : m.state === 'deposit_retype' && c === checks[0] && m.can.request ? go(t('كتابة المبلغ من جديد', 'Type the amount again'), { kind: 'correct' }) : null);
  };

  const reversedRow = (p: ReversedPayment) => {
    const waits = p.status === 'waiting';
    const reason = p.blocked ? w(BLOCKED_REASON[p.blocked]) : m.settlement ? undefined : t('يُقرَّر مبلغ الصفقة أولاً.', 'Decide on the deal’s money first.');
    return row(p.id, <>{t('دفعة معكوسة', 'Reversed payment')} {amount(p.amount)}
      <StatusChip tone={waits ? 'sand' : p.status === 'agreed' ? 'success' : 'danger'}>{waits ? t('بانتظار موافقة زميل', 'Waiting for a colleague') : p.status === 'agreed' ? t('تمت الموافقة', 'Agreed') : t('تُسجَّل من جديد', 'To be recorded again')}</StatusChip></>,
    <>
      {line(`${t('تاريخ الدفعة', 'Paid on')} ${dayLabel(p.paid_on, lang)}`, p.reason)}
      {line(who(['عكسها', 'Reversed by'], p.reversed_by, p.reversed_at), p.answer && who(p.answer.agreed ? ['وافق', 'Agreed by'] : ['رفض العكس', 'Refused by'], p.answer.by, p.answer.at), p.answer?.reason)}
      {p.status === 'refused' && <span className="deal-money-step__meta"><strong>{records ? t('سجّلها من جديد كما كانت، ثم قرّر المبلغ.', 'Record it again as it was, then decide on the money.') : t('يسجّلها من جديد من يسجّل الدفعات، ثم يُقرَّر المبلغ.', 'Somebody who records payments records it again, then the money is decided on.')}</strong></span>}
    </>,
    p.status === 'refused' && records ? <Button tone={m.state === 'reversal_record' ? 'main' : 'secondary'} onClick={() => setSheet({ kind: 'record_again', payment: p, request: crypto.randomUUID() })}>{t('تسجيل الدفعة من جديد', 'Record the payment again')}</Button>
      : !m.can.approve || p.status === 'agreed' ? null : waits ? go(t('مراجعة العكس', 'Review the reversal'), { kind: 'agree_reversal', payment: p }, reason)
      : <Button tone="secondary" disabled={!!reason} disabledReason={reason} onClick={() => setSheet({ kind: 'agree_reversal', payment: p })}>{t('الموافقة على العكس', 'Agree to the reversal')}</Button>);
  };

  const depositOpen = m.state === 'deposit_check' || m.state === 'deposit_retype' ? t('يُتفق أولاً على المبلغ الذي وصل.', 'The amount that arrived is agreed first.') : undefined;
  // Nobody confirmed the payment, and no colleague has agreed to what arrived.
  const doubt = m.unconfirmed && !m.deposit_checks.some((c) => c.status === 'approved') ? m.unconfirmed : null;
  const amountOpen = depositOpen ? depositOpen
    : m.state === 'reversal_check' || m.state === 'reversal_record' ? t('تُحسم أولاً الدفعة المعكوسة.', 'The reversed payment is settled first.') : undefined;
  const stepRow = (s: MoneyStep) => {
    const blocked = s.blocked && w(BLOCKED_REASON[s.blocked]);
    const noTarget = s.kind === 'move' && s.status === 'requested' && !s.target;
    const action = noTarget && m.can.request ? go(t('اختيار الصفقة', 'Choose the deal'), { kind: 'target', step: s })
      : s.status === 'requested' && m.can.approve ? go(t('مراجعة الطلب', 'Review the request'), { kind: 'approve', step: s }, blocked || depositOpen || (noTarget ? t('تُختار الصفقة أولاً.', 'The deal is chosen first.') : undefined))
        : s.kind === 'refund' && s.status === 'approved' && m.can.pay ? go(t('تسجيل الصرف', 'Record the payout'), { kind: 'pay', step: s }, blocked || amountOpen) : null;
    const items: ActionsMenuItem[] = [
      ...(s.target && s.status === 'requested' && m.can.request ? [{ key: 'target', label: t('تغيير الصفقة', 'Change the deal'), onClick: () => setSheet({ kind: 'target', step: s }) }] : []),
      ...(isOpen(s) && m.can.approve ? [{ key: 'reject', label: t('رفض الطلب', 'Reject the request'), onClick: () => setSheet({ kind: 'reject', step: s }) }] : []),
      ...(s.status === 'requested' && s.mine && m.can.request ? [{ key: 'withdraw', label: t('سحب طلبي', 'Withdraw my request'), onClick: () => setSheet({ kind: 'withdraw', step: s }) }] : []),
      ...((s.status === 'paid' || (s.status === 'approved' && s.kind !== 'refund')) && m.can.approve ? [{ key: 'reverse', label: t('عكس هذه الخطوة', 'Reverse this step'), onClick: () => setSheet({ kind: 'reverse', step: s }) }] : []),
      ...(s.receipt_file_id ? [{ key: 'receipt', label: t('عرض إيصال الصرف', 'View the payout receipt'), onClick: () => open(s.receipt_file_id!) }] : []),
    ];
    return row(s.id, <>{w(stepTitle(s))} {amount(s.amount)} <StatusChip tone={TONE[s.status]}>{noTarget ? t('تُختار الصفقة', 'Choose the deal') : w(stepStatus(s))}</StatusChip></>,
      <>
        {s.target && <span className="deal-money-step__meta">{t('إلى', 'To')} <bdi>{unitLabel(s.target, isAr, unitName)}</bdi>{s.transfer_reference && <> · {t('مرجع التحويل', 'transfer')} <Code>{s.transfer_reference}</Code></>}</span>}
        {s.payee && <span className="deal-money-step__meta">{t('يستلمه', 'Goes to')} <bdi><strong>{s.payee}</strong></bdi></span>}
        {s.payee_reason && <span className="deal-money-step__meta"><bdi>{s.payee_reason}</bdi></span>}
        {(s.reason || s.evidence) && <span className="deal-money-step__meta">{apart(s.reason, s.evidence)}</span>}
        {line(who(['طلبه', 'Asked by'], s.requested_by, s.requested_at), who(['اعتمده', 'Approved by'], s.approved_by, s.approved_at), who(['صرفه', 'Paid by'], s.paid_by, s.paid_on ?? s.paid_at),
          who(s.status === 'reversed' ? ['عكسه', 'Reversed by'] : ['رفضه', 'Rejected by'], s.closed_by, s.closed_at), s.close_reason)}
        {s.reference && <span className="deal-money-step__meta">{t('مرجع الصرف', 'Payout reference')} <Code>{s.reference}</Code></span>}
      </>,
      action || items.length ? <>{action && <div className="deal-money-step__action">{action}</div>}{items.length > 0 && <ActionsMenu compact items={items} ariaLabel={`${t('إجراءات أخرى', 'More actions')} · ${w(stepTitle(s))} ${moneyText(s.amount, lang)}`} />}</> : null);
  };

  // What waits comes first, then what happened, newest first.
  const steps = [...m.steps].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.requested_at.localeCompare(a.requested_at));
  const rows = [
    m.state === 'decision' && row('decide', t('لم يُقرَّر مصير المبلغ بعد', 'Nobody has decided on the money yet'),
      <span className="deal-money-step__meta">{t('استرداد للعميل، أو نقل إلى وحدة أخرى، أو عدم استرداد مع السبب.', 'Refund the client, move it to another unit, or keep it with the reason.')}</span>,
      m.can.request ? go(t('اتخاذ القرار', 'Decide'), { kind: 'decide' }) : null),
    ...checks.filter((c) => c.status === 'requested' || (m.state === 'deposit_retype' && c === checks[0])).map(checkRow),
    ...reversed.filter((p) => p.status !== 'agreed').map(reversedRow),
    ...steps.map(stepRow),
    ...checks.filter((c) => !(c.status === 'requested' || (m.state === 'deposit_retype' && c === checks[0]))).map(checkRow),
    ...reversed.filter((p) => p.status === 'agreed').map(reversedRow),
  ].filter(Boolean);
  const refunded = Number(m.totals.refunded), moved = Number(m.totals.moved), movedIn = Number(m.totals.moved_in), waiting = Number(m.totals.waiting);

  // What came from this client's other deals, and where it went here.
  const movedInto = m.moved_in.map((k) => <Note key={k.id}>{amount(k.amount)} {t('من', 'from')} <bdi>{unitLabel(k.from, isAr, unitName)}</bdi>{k.to_deposit > 0 && <> · {amount(k.to_deposit)} {t('للعربون', 'for the deposit')}</>}
    {k.unplaced > 0 && <> · {amount(k.unplaced)} {t('ينتظر جدول الدفعات', 'waits for the instalment schedule')}</>}</Note>);
  // An open deal has nothing to settle: only what was moved into it.
  if (!closed) return <Section id="deal-money" title={t('مبلغ منقول إلى هذه الصفقة', 'Money moved into this deal')}>{movedInto}</Section>;

  return (
    <Section id="deal-money" title={t('مبلغ العميل', 'Client’s money')}
      actions={<>{m.state && <StatusChip tone={m.state === 'settled' ? 'success' : 'sand'}>{w(MONEY_STATE[m.state].waiting ?? MONEY_STATE[m.state].now)}</StatusChip>}{menu.length > 0 && <ActionsMenu items={menu} />}</>}>
      <div className={refunded > 0 && moved > 0 ? 'deal-money-card deal-money-card--five' : 'deal-money-card'}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <KeyFigures label={t('أرقام مبلغ العميل', 'The client’s money in figures')} items={[
          { key: 'paid', label: t('المدفوع (ر.س)', 'Paid (SAR)'), value: bare(m.totals.paid), hint: movedIn > 0 ? t(`منقول ${bare(movedIn)}`, `${bare(movedIn)} moved in`) : undefined },
          { key: 'kept', label: t('المحتجز (ر.س)', 'Kept (SAR)'), value: bare(m.totals.kept) },
          // Each by its own name, so nothing that moved reads as paid out; the second box only when both happened.
          ...(refunded > 0 || moved === 0 ? [{ key: 'refunded', label: t('المُسترد (ر.س)', 'Refunded (SAR)'), value: bare(refunded) }] : []),
          ...(moved > 0 ? [{ key: 'moved', label: t('المنقول (ر.س)', 'Moved (SAR)'), value: bare(moved) }] : []),
          { key: 'left', label: t('المتاح (ر.س)', 'Available (SAR)'), value: bare(m.totals.available), hint: waiting > 0 ? t(`بانتظار ${bare(waiting)}`, `${bare(waiting)} waiting`) : undefined },
        ]} />
        {doubt && m.state !== null && m.state !== 'settled' && <Note tone="warn">{w(UNCONFIRMED[doubt])}</Note>}
        {movedInto}
        {rows.length > 0 && <ul className="deal-money-steps">{rows}</ul>}
      </div>

      {(sheet?.kind === 'decide' || sheet?.kind === 'request') && <MoneyDecision mode={sheet.kind} money={m} onOpenReceipt={open} onClose={close}
        title={sheet.kind === 'decide' ? t('قرار مبلغ العميل', 'Decide on the client’s money') : t('قرار المبلغ المتبقي', 'Decide on what is left')}
        onSubmit={(p) => act(sheet.kind === 'decide' ? 'decide' : 'request', p)} />}
      {sheet?.kind === 'correct' && <CorrectSheet m={m} waiting={checks.find((c) => c.status === 'requested')} onOpenReceipt={open} onSubmit={(p) => act('correct_deposit', p)} onClose={close} />}
      {sheet?.kind === 'target' && <TargetSheet m={m} step={sheet.step} onSubmit={(p) => act('choose_target', { step_id: sheet.step.id, ...p })} onClose={close} />}
      {sheet?.kind === 'pay' && <PayoutSheet step={sheet.step} methods={methods} upload={api.uploadReceipt} onSubmit={(p) => act('pay', { step_id: sheet.step.id, ...p })} onClose={close} />}
      {sheet?.kind === 'approve' && <ApproveStep step={sheet.step} doubt={doubt} twoPeople={m.two_people} onClose={close} onRefuse={() => setSheet({ kind: 'reject', step: sheet.step })}
        onSubmit={() => act('approve', { step_id: sheet.step.id, ...(sheet.step.kind === 'move' ? { target_reservation_id: sheet.step.target?.id, transfer_reference: sheet.step.transfer_reference ?? '' } : {}) })} />}
      {sheet?.kind === 'approve_deposit' && <ReviewSheet title={t('المبلغ الذي وصل', 'The amount that arrived')} action={t('أوافق على المبلغ', 'Agree to the amount')} refuse={t('لا أوافق', 'Don’t agree')}
        onSubmit={() => act('approve_deposit', { check_id: sheet.check.id })} onRefuse={() => setSheet({ kind: 'reject_deposit', check: sheet.check })} onClose={close}>
        <Facts items={[
          { label: t('المكتوب', 'Typed'), value: amount(sheet.check.amount) },
          { label: t('مبلغ الحجز', 'Reservation amount'), value: sheet.check.reservation_amount ? amount(sheet.check.reservation_amount) : t('غير مسجّل', 'Not recorded') },
          sheet.check.before === undefined ? { label: t('كتبه', 'Typed by'), value: personName(sheet.check.requested_by, isAr) } : { label: t('المحسوب الآن', 'Counted now'), value: amount(sheet.check.before) },
          { label: t('كيف عرفه', 'How they know'), value: sheet.check.note, wide: true },
        ]} />
        {m.unconfirmed && sheet.check.amount > 0 && <Note tone="warn">{m.unconfirmed === 'cheque'
          ? t('لم يؤكد أحد هذا الشيك. وافق فقط إذا رأيت المبلغ في حساب الشركة؛ صورة الشيك لا تكفي.', 'Nobody confirmed this cheque. Agree only if you saw the money in the company’s bank account; a picture of the cheque is not enough.')
          : t('لم يؤكد أحد هذه الدفعة. وافق فقط إذا رأيت المبلغ في حساب الشركة.', 'Nobody confirmed this payment. Agree only if you saw the money in the company’s bank account.')}</Note>}
        {m.evidence_file_id ? <div><Button tone="secondary" icon={<icons.fileText />} onClick={() => open(m.evidence_file_id!)}>{t('عرض الإيصال', 'View the receipt')}</Button></div>
          : <Note tone="warn">{t('لا إيصال على هذا الحجز.', 'This reservation has no receipt.')}</Note>}
      </ReviewSheet>}
      {sheet?.kind === 'agree_reversal' && <ReviewSheet title={t('دفعة معكوسة', 'A reversed payment')} action={t('أوافق على العكس', 'Agree to the reversal')} refuse={sheet.payment.status === 'waiting' ? t('لا أوافق', 'Don’t agree') : undefined}
        onSubmit={() => act('agree_reversal', { payment_id: sheet.payment.id })} onRefuse={() => setSheet({ kind: 'refuse_reversal', payment: sheet.payment })} onClose={close}>
        <Facts items={[
          { label: t('المبلغ', 'Amount'), value: amount(sheet.payment.amount) },
          { label: t('تاريخ الدفعة', 'Paid on'), value: <Num>{dayLabel(sheet.payment.paid_on, lang)}</Num> },
          { label: t('عكسها', 'Reversed by'), value: personName(sheet.payment.reversed_by, isAr) },
          { label: t('السبب', 'Reason'), value: sheet.payment.reason ?? '—', wide: true },
        ]} />
        <Note tone="warn">{t('إذا وافقت فلن يُحسب هذا المبلغ مدفوعاً من العميل.', 'If you agree, this amount does not count as paid by the client.')}</Note>
      </ReviewSheet>}
      {sheet?.kind === 'record_again' && <ReviewSheet title={t('تسجيل الدفعة من جديد', 'Record the payment again')} action={t('تسجيل الدفعة', 'Record the payment')} refuse={t('تراجع', 'Back')} onRefuse={close} onClose={close}
        onSubmit={async () => {
          const p = sheet.payment;
          await collections.action('payment_record', tx, { instalment_id: p.instalment_id, amount: p.amount, paid_on: p.paid_on, method: p.method, reference: p.reference, receipt_file_id: p.receipt_file_id, request_id: sheet.request });
          close(); onChanged();
        }}>
        <Facts items={[
          { label: t('المبلغ', 'Amount'), value: amount(sheet.payment.amount) },
          { label: t('تاريخ الدفعة', 'Paid on'), value: <Num>{dayLabel(sheet.payment.paid_on, lang)}</Num> },
          sheet.payment.reference ? { label: t('المرجع', 'Reference'), value: <Num>{sheet.payment.reference}</Num> } : null,
        ]} />
        <Note>{t('تعود الدفعة كما كانت، ويُحسب مبلغها مدفوعاً من العميل.', 'The payment comes back as it was, and counts as paid by the client.')}</Note>
      </ReviewSheet>}
      {(sheet?.kind === 'reject' || sheet?.kind === 'withdraw' || sheet?.kind === 'reverse') && (() => {
        const { kind, step } = sheet;
        const label = kind === 'reject' ? t('رفض الطلب', 'Reject the request') : kind === 'withdraw' ? t('سحب الطلب', 'Withdraw the request') : t('عكس الخطوة', 'Reverse the step');
        return <ReasonSheet open title={label} action={label} danger={kind !== 'withdraw'} label={t('السبب', 'Reason')}
          consequence={kind === 'reverse' ? t('يعود المبلغ متاحاً، وتبقى الخطوة في السجل مع السبب.', 'The amount is available again; the step stays in the history with the reason.') : t('يعود المبلغ متاحاً لقرار آخر.', 'The amount is available for another decision.')}
          onSubmit={(reason) => act(kind, { step_id: step.id, reason })} onClose={close} />;
      })()}
      {sheet?.kind === 'reject_deposit' && <ReasonSheet open danger={false} title={t('عدم الموافقة على المبلغ', 'Don’t agree to the amount')} action={t('لا أوافق', 'Don’t agree')} label={t('السبب', 'Reason')}
        consequence={sheet.check.before === undefined ? t('يُكتب المبلغ من جديد، ولا يُصرف شيء قبل ذلك.', 'The amount is typed again, and nothing is paid out before that.') : t('يبقى المبلغ المحسوب الآن كما هو.', 'The amount that counts now stays as it is.')}
        onSubmit={(reason) => act('reject_deposit', { check_id: sheet.check.id, reason })} onClose={close} />}
      {sheet?.kind === 'refuse_reversal' && <ReasonSheet open danger={false} title={t('عدم الموافقة على العكس', 'Don’t agree to the reversal')} action={t('لا أوافق', 'Don’t agree')} label={t('السبب', 'Reason')}
        consequence={t('تُسجَّل الدفعة من جديد في التحصيل بمبلغها نفسه، ثم يُقرَّر المبلغ.', 'The payment is recorded again in Collections at its own amount, then the money is decided on.')}
        onSubmit={(reason) => act('refuse_reversal', { payment_id: sheet.payment.id, reason })} onClose={close} />}
    </Section>
  );
}

/** What an approver sees before saying yes: the amount, who asked and why, who receives it, or where a move lands. */
function ApproveStep({ step, doubt, twoPeople, onSubmit, onRefuse, onClose }: { step: MoneyStep; doubt: Unconfirmed | null; twoPeople: boolean; onSubmit: () => Promise<void>; onRefuse: () => void; onClose: () => void }) {
  const { lang, isAr, t } = useWords();
  const { title: unitName } = useUnitRefTitle(isAr);
  return (
    <ReviewSheet title={stepTitle(step)[isAr ? 0 : 1]} action={t('اعتماد', 'Approve')} refuse={t('رفض', 'Reject')} onSubmit={onSubmit} onRefuse={onRefuse} onClose={onClose}>
      <Facts items={[
        { label: t('المبلغ', 'Amount'), value: <Num>{moneyText(step.amount, lang)}</Num> },
        { label: t('طلبه', 'Asked by'), value: personName(step.requested_by, isAr) },
        { label: t('التاريخ', 'Date'), value: <Num>{dayLabel(step.requested_at, lang)}</Num> },
        step.target ? { label: t('ينتقل إلى', 'Moves to'), value: unitLabel(step.target, isAr, unitName), wide: true } : null,
        step.transfer_reference ? { label: t('مرجع التحويل بين المشروعين', 'Transfer between the projects'), value: <Code>{step.transfer_reference}</Code>, wide: true } : null,
        step.kind === 'refund' ? { label: t('يستلمه', 'Goes to'), value: step.payee ? <><bdi>{step.payee}</bdi><br /><bdi>{step.payee_reason}</bdi></> : t('العميل', 'The client'), wide: true } : null,
        step.reason ? { label: t('السبب', 'Reason'), value: step.reason, wide: true } : null,
        step.evidence ? { label: t('البند أو الإثبات', 'Clause or evidence'), value: step.evidence, wide: true } : null,
      ]} />
      {doubt && <Note tone="warn">{doubt === 'receipt' ? t('لم يؤكد أحد هذه الدفعة؛ راجع الإيصال أولاً.', 'Nobody confirmed this payment; check the receipt first.')
        : t('لم يؤكد أحد هذه الدفعة؛ تأكد من وصولها أولاً.', 'Nobody confirmed this payment; make sure it arrived first.')}</Note>}
      {step.payee && <Note tone="warn">{t('المستلم ليس العميل. لا يتغير بعد الاعتماد.', 'The receiver is not the client. It cannot change after the approval.')}</Note>}
      {step.preview && <Landing p={step.preview} />}
      <Note>{step.kind === 'refund' ? (twoPeople ? t('بعد اعتمادك يسجّل الصرف زميل آخر.', 'After you approve, a colleague records the payout.') : t('بعد الاعتماد يُسجَّل الصرف مع إثباته.', 'After the approval, the payout is recorded with its proof.'))
        : step.kind === 'move' ? t('يُحسب المبلغ في الصفقة الأخرى فور الاعتماد.', 'The money counts in the other deal as soon as you approve.') : t('تحتفظ الشركة بالمبلغ فور الاعتماد.', 'The company keeps the money as soon as you approve.')}</Note>
    </ReviewSheet>
  );
}
