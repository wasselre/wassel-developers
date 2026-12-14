/**
 * Collections → «بانتظار مراجعة الاسترداد» / "Refund review" (UI-CD-1, BW-CD-1): paid dues of cancelled leases waiting
 * for the office's decision, each with its lease, unit, tenant, what was paid, what is left and when it was flagged.
 * The decision («تم الرد للمستأجر» or «يبقى للمالك», with a required note) is app_pm_due_refund_decide, offered only with
 * can.refund_decide (pm.finance.manage); without it the view says who decides. Recording the same decision again is
 * answered as already done by the database, so a retried save repeats nothing. The refund is paid the usual way first and
 * recorded here (20261208910000): «refunded» takes the amount (all that was paid or part of it; the rest stays with the
 * owner), the day the tenant was paid, the transfer reference and, when VAT goes back, the credit note. Recording it takes the
 * money back from the owners and returns the management fee on it, which the decision shows before it is saved and after.
 */
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { PmApiContext } from '@/lib/propertyManagement/api';
import { Overlay } from '@/components/ui/standard/Overlay';
import { usePmCards } from '../pmRoom';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { ShortList } from '@/components/ui/standard/ShortList';
import { DataList, type DataColumn } from '../PmDataList';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { Num } from '@/components/ui/standard/Num';
import { amountOnly, money } from '@/components/ui/standard/format';
import { riyadhToday, useAct, usePmLoad } from '../parts';
import { pmDay, usePmText } from '../standardPm';
import { PmLink } from './links';
import {
  REFUND_DECISIONS, REFUND_DECISION_WORDS, REFUND_WHO, refundAmount, refundCode, refundDecisionWaits, refundedWaits, refundFeeBack, refundMin,
  refundPreview, refundRecorded, refundRefusal, type RefundDecision, type RefundFeeBack, type RefundReview,
} from './refundReviews';

type RefundField = 'amount' | 'paid_on' | 'reference' | 'credit_note';
/** The database's refusals that a field change answers (20261208910000); they are shown on the form, never retried as is. */
const REFUND_FIELD_CODES: Record<string, RefundField | undefined> = {
  refund_amount: 'amount', refund_paid_on: 'paid_on', refund_reference: 'reference', credit_note_required: 'credit_note',
};

export function RefundReviews({ rows, canDecide, leaseHref, onDecided }: {
  rows: RefundReview[];
  canDecide: boolean;
  /** Where a lease number opens (the lease page), or null where it cannot. */
  leaseHref: (leaseId: string) => string | null;
  /** Read the rent list again after a decision. */
  onDecided: () => void;
}) {
  const { t, language } = usePmText(),
    phone = usePmCards(),
    [open, setOpen] = useState<RefundReview | null>(null),
    list = useRef<HTMLDivElement>(null),
    // UI-FR-1: the decided row leaves the list, so focus goes to the row now in its place (or the one before), else the list.
    // RV-T20-2: it lands only once the refreshed read has taken the decided row out; landing earlier focused that row, which
    // the refresh then removed, leaving focus on the page.
    landing = useRef<{ at: number; id: string } | null>(null);
  useEffect(() => {
    if (landing.current === null || rows.some((r) => r.id === landing.current?.id)) return;
    const { at } = landing.current;
    landing.current = null;
    const buttons = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-row-key]') ?? []);
    (buttons[Math.min(at, buttons.length - 1)] ?? list.current)?.focus({ preventScroll: false });
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const decided = () => {
    if (open) landing.current = { at: Math.max(0, rows.findIndex((r) => r.id === open.id)), id: open.id };
    setOpen(null);
    onDecided();
  };
  const columns: DataColumn<RefundReview>[] = [
    { key: 'number', label: t('العقد', 'Lease'), kind: 'text', primary: true, phone: 'title', value: (r) => r.number,
      // A row that opens its decision keeps the lease number as text (RV-T17-1: a link there covered the row's open button);
      // the decision has «فتح العقد». A phone card opens as a whole, so its number stays text there too.
      render: (r) => { const to = phone || canDecide ? null : leaseHref(r.lease_id); return to ? <PmLink to={to}>{r.number}</PmLink> : r.number; } },
    { key: 'unit', label: t('الوحدة', 'Unit'), kind: 'text', phone: 'fact', value: (r) => r.unit },
    { key: 'tenant', label: t('المستأجر', 'Tenant'), kind: 'text', phone: 'fact', value: (r) => r.tenant },
    { key: 'paid', label: t('المدفوع (ر.س)', 'Paid (SAR)'), kind: 'money', phone: 'number', value: (r) => r.paid, render: (r) => <Num>{amountOnly(r.paid)}</Num> },
    { key: 'left', label: t('المتبقي (ر.س)', 'Left (SAR)'), kind: 'money', phone: 'fact', value: (r) => r.left, render: (r) => <Num>{amountOnly(r.left)}</Num> },
    { key: 'flagged_at', label: t('منذ', 'Flagged on'), kind: 'date', phone: 'fact', value: (r) => r.flagged_at, render: (r) => (r.flagged_at ? pmDay(r.flagged_at, language) : '—') },
  ];
  return <>
    {/* What this list is and that nothing is refunded automatically stays visible (P13.S7.4); who decides, said once (W7). */}
    <p className="pm-standard__note">{t('مستحقات مدفوعة على عقود أُلغيت، أو عن فترة بعد إنهاء عقد مبكراً. لا يُرد شيء تلقائياً؛ يقرّر المكتب ردّها للمستأجر أو بقاءها للمالك.', 'Paid dues on cancelled leases, or paid for after a lease ended early. Nothing is refunded automatically; the office decides whether to refund the tenant or keep it for the owner.')}</p>
    {!canDecide && <p className="pm-standard__note">{t(...REFUND_WHO)}</p>}
    {/* A row opens its decision for someone who may decide; otherwise the rows are plain facts. */}
    <div ref={list} tabIndex={-1} className="pm-standard__form" aria-label={t('بانتظار مراجعة الاسترداد', 'Waiting for refund review')} role="group">
    <DataList<RefundReview> rows={rows} columns={columns} onOpen={canDecide ? setOpen : undefined} empty={{ text: t('لا مستحقات بانتظار مراجعة الاسترداد.', 'No dues are waiting for a refund review.') }} />
    </div>
    {open && <RefundDecide row={open} leaseTo={leaseHref(open.lease_id)} money={(v) => money(v, language)} onClose={() => setOpen(null)} onDone={decided} />}
  </>;
}

function RefundDecide({ row, leaseTo, money: amount, onClose, onDone }: { row: RefundReview; leaseTo: string | null; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = usePmText(),
    api = useContext(PmApiContext),
    form = useStandardForm(),
    send = useAct(),
    today = riyadhToday(),
    // What «refunded» does with this money; read once, for the whole paid amount (a part refund takes its share).
    read = usePmLoad(() => (api.refundFeeBack ? api.refundFeeBack(row.id) : Promise.resolve(null)), [row.id]),
    [decision, setDecision] = useState(''),
    [note, setNote] = useState(''),
    [refund, setRefund] = useState(String(row.paid)),
    [paidOn, setPaidOn] = useState(today),
    [reference, setReference] = useState(''),
    [creditNote, setCreditNote] = useState(''),
    // The database asked for a credit note the read did not show (the read failed, or the money changed since).
    [creditAsked, setCreditAsked] = useState(false),
    [done, setDone] = useState<unknown>(null),
    // UI-FR-1: a refusal that needs a field changed is shown on that field and focuses it; it offers no «Try again».
    [fieldRefusal, setFieldRefusal] = useState<{ field: RefundField; code: string } | null>(null),
    ids = { amount: useId(), paid_on: useId(), reference: useId(), credit_note: useId() },
    body = useRef<HTMLDivElement>(null);
  const change = <T,>(field: RefundField, set: (v: T) => void) => (v: T) => { set(v); if (fieldRefusal?.field === field) { setFieldRefusal(null); send.clear(); } };
  useEffect(() => {
    if (!fieldRefusal) return;
    const frame = requestAnimationFrame(() => { const at = document.getElementById(ids[fieldRefusal.field]); (at?.matches('input, textarea, button') ? at : at?.querySelector<HTMLElement>('input, button'))?.focus(); });
    return () => cancelAnimationFrame(frame);
  }, [fieldRefusal]); // eslint-disable-line react-hooks/exhaustive-deps
  // BW-EE-3: a due flagged by an early end starts from what was paid for after the end (the rest was earned), until edited.
  const afterEnd = refundFeeBack(read.data)?.after_end ?? null,
    [refundTouched, setRefundTouched] = useState(false);
  useEffect(() => {
    if (afterEnd != null && afterEnd > 0 && afterEnd < row.paid && !refundTouched) setRefund(String(afterEnd));
  }, [afterEnd]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = refundFeeBack(read.data),
    from = refundMin(back, row.flagged_at),
    typed = refundAmount(refund),
    shown = typed !== null && typed > 0 && typed <= row.paid ? typed : row.paid,
    preview = back ? refundPreview(back, shown, row.paid) : null,
    unknown = !back && (!!read.error || !api.refundFeeBack),
    creditNeeded = !!preview?.creditNote || creditAsked,
    showCredit = creditNeeded || unknown,
    refunded = decision === 'refunded';
  const waits = !REFUND_DECISIONS.includes(decision as RefundDecision) ? refundDecisionWaits(decision, note)
      : (refunded && refundedWaits({ amount: refund, paid: row.paid, paidOn, today, from, reference, creditNeeded, creditNote })) || refundDecisionWaits(decision, note),
    title = t('قرار الاسترداد', 'Refund decision');
  const submit = async () => {
    if (waits || done || !form.check()) return;
    await send.act(async () => {
      if (!api.refundDecide) throw new UserFacingError(t('قرار الاسترداد غير متاح هنا بعد.', 'The refund decision is not available here yet.'));
      try {
        return await api.refundDecide(refunded
          ? { id: row.id, decision, note: note.trim(), amount: String(typed ?? row.paid), paid_on: paidOn, reference: reference.trim(), ...(showCredit && creditNote.trim() ? { credit_note: creditNote.trim() } : {}) }
          : { id: row.id, decision, note: note.trim() });
      } catch (reason) {
        const code = refundCode(reason), field = REFUND_FIELD_CODES[code];
        if (code === 'credit_note_required') setCreditAsked(true);
        setFieldRefusal(field ? { field, code } : null);
        const words = refundRefusal(reason);
        if (words) throw new UserFacingError(t(...words));
        throw reason;
      }
    }, (result) => {
      setFieldRefusal(null);
      setDone(result ?? { decision });
      // UI-FR-1: a retry from the banner unmounts it with its focused button; focus goes to the main button, now «Saved».
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return;
        body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>('.standard-overlay__actions:not([hidden]) button')?.focus();
      });
    });
  };
  return <Overlay open title={title} closeBlocked={send.busy} onClose={() => { if (!send.busy) { if (done) onDone(); else onClose(); } }}
    primary={{ label: title, busy: send.busy, result: done ? 'saved' : undefined, onResultEnd: onDone, disabledReason: done ? undefined : waits ? t(...waits) : undefined, onClick: submit }}>
    <StandardForm form={form} className="pm-standard__form" onSubmit={() => { void submit(); }}>
      <div ref={body} hidden />
      {send.error && !fieldRefusal && <RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={submit} />}
      <p>{leaseTo ? <PmLink to={leaseTo} aria-label={t('فتح العقد', 'Open the lease') + ' ' + row.number}><bdi>{row.number}</bdi></PmLink> : <bdi>{row.number}</bdi>} · <bdi>{row.unit}</bdi> · <bdi>{row.tenant}</bdi></p>
      {/* BW-FR-6: the refund is paid first, then recorded here; recording it moves the money back in the books. */}
      <p className="pm-standard__note">{t('المدفوع: ', 'Paid: ')}<Num>{amount(row.paid)}</Num>{t('. يُدفع الرد للمستأجر بالطريقة المعتادة أولاً، ثم يُسجَّل هنا بيومه ومرجعه؛ تسجيله يسترد المبلغ من الملاك ويعيد إليهم أتعاب الإدارة عليه.', '. Pay the refund to the tenant the usual way first, then record it here with its day and reference; recording it takes the money back from the owners and returns the management fee on it to them.')}</p>
      {afterEnd != null && afterEnd > 0 && <p className="pm-standard__note">{t('المدفوع عن فترة بعد إنهاء العقد مبكراً: ', 'Paid for after the lease ended early: ')}<Num>{amount(afterEnd)}</Num>{t('. الباقي مستحق عن الأيام التي سكنها المستأجر.', '. The rest is owed for the days the tenant stayed.')}</p>}
      <fieldset className="pm-standard__form" disabled={send.busy || !!done}>
        <ChoiceButtons label={t('القرار', 'Decision')} value={decision} onChange={setDecision}
          options={REFUND_DECISIONS.map((value) => ({ value, label: t(...REFUND_DECISION_WORDS[value]) }))} />
        {refunded && <>
          <FormRow>
            <DecimalMoneyField id={ids.amount} label={t('مبلغ الرد', 'Refund amount')} value={refund} onChange={change('amount', (v: string) => { setRefundTouched(true); setRefund(v); })} required
              validate={(raw) => { const v = refundAmount(raw); return v === null || v <= 0 || v > row.paid ? t('اكتب مبلغاً أكبر من صفر ولا يزيد على المدفوع، بمنزلتين عشريتين كحد أقصى.', 'Write an amount over 0 and no more than what was paid, with at most two decimals.') : undefined; }} />
            <div id={ids.paid_on} style={{ display: 'contents' }}><DatePicker label={t('يوم الرد للمستأجر', 'Day the tenant was paid back')} value={paidOn} onChange={change('paid_on', setPaidOn)} allowPast min={from || undefined} max={today} /></div>
          </FormRow>
          {/* RV-T20-4: a refusal is shown under the row of the field it is about. */}
          {fieldRefusal && send.error && (fieldRefusal.field === 'amount' || fieldRefusal.field === 'paid_on') && <p className="standard-field__error" role="alert">{send.error}</p>}
          <FormRow>
            <TextField id={ids.reference} label={t('مرجع تحويل الرد', 'Refund transfer reference')} value={reference} onChange={change('reference', setReference)} required maxLength={80} />
            {showCredit && <TextField id={ids.credit_note} label={t('رقم الإشعار الدائن', 'Credit note number')} value={creditNote} onChange={change('credit_note', setCreditNote)} required={creditNeeded} optional={!creditNeeded} maxLength={80}
              hint={creditNeeded ? t('تُعاد ضريبة مع هذا الرد، فيلزم إشعار دائن.', 'VAT goes back with this refund, so a credit note is needed.') : t('اكتبه إن أُعيدت ضريبة مع هذا الرد.', 'Write it if VAT goes back with this refund.')} />}
          </FormRow>
          {fieldRefusal && send.error && (fieldRefusal.field === 'reference' || fieldRefusal.field === 'credit_note') && <p className="standard-field__error" role="alert">{send.error}</p>}
        </>}
        <TextField label={t('ملاحظة القرار', 'Decision note')} value={note} onChange={setNote} required textarea maxLength={500} />
      </fieldset>
      {(!!api.refundFeeBack || !!done) && decision !== 'kept' && <RefundEffect reading={!!api.refundFeeBack} read={read} back={back} amount={shown} paid={row.paid} money={amount} recorded={refundRecorded(done)} />}
    </StandardForm>
  </Overlay>;
}

/** What «تم الرد للمستأجر» does for the chosen amount, before it is saved (per owner: rent taken back and fee returned; the
 * VAT that goes back; what stays with the owner), and what was recorded after. One status region holds the loading line, the
 * result and the no-fee line (UI-FR-5). A failed read says so without taking focus from what is being typed (UI-FR-1); the
 * decision does not wait for it (UI-FR-4), and its retry keeps focus in the dialog (UI-FR-2, UI-FR-3). */
function RefundEffect({ reading, read, back, amount: chosen, paid, money: amount, recorded }: {
  /** The read exists here (a preview without it shows only what was recorded). */
  reading: boolean;
  read: { data: unknown; error: string; retry: () => Promise<void> };
  back: RefundFeeBack | null;
  amount: number;
  paid: number;
  money: (v: number) => string;
  recorded: ReturnType<typeof refundRecorded>;
}) {
  const { t } = usePmText(),
    box = useRef<HTMLDivElement>(null),
    [refocus, setRefocus] = useState(false);
  useEffect(() => {
    // The retry button goes with the banner; focus moves to what the read now shows, inside the dialog.
    if (!refocus || read.error) return;
    setRefocus(false);
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) box.current?.focus({ preventScroll: true });
  }, [refocus, read.error]);
  const p = back ? refundPreview(back, chosen, paid) : null;
  let content = null;
  if (recorded) content = <>
    <p className="pm-standard__note">{t('سُجّل: رُدّ للمستأجر ', 'Recorded: ')}<Num>{amount(recorded.refunded)}</Num>{t('.', ' refunded to the tenant.')}</p>
    {recorded.owners.length > 0
      ? <ShortList label={t('الأتعاب المعادة للملاك', 'Fee returned to the owners')} items={recorded.owners} itemKey={(o) => o.name}
          renderItem={(o) => <span className="pm-standard__note"><bdi>{o.name}</bdi>{t(': أُعيدت له أتعاب ', ': fee returned ')}<Num>{amount(o.amount)}</Num></span>} />
      : <p className="pm-standard__note">{t('لم تُعد أتعاب إدارة؛ لم تُحتسب على هذا المبلغ.', 'No management fee was returned; none was charged on this money.')}</p>}
    {recorded.vat > 0 && <p className="pm-standard__note">{t('منها ضريبة ', 'Including VAT ')}<Num>{amount(recorded.vat)}</Num>{t('.', '.')}</p>}
  </>;
  else if (p) content = <>
    <p className="pm-standard__note">{t('عند «تم الرد للمستأجر» بمبلغ ', 'With “Refunded to the tenant” for ')}<Num>{amount(chosen)}</Num>{t(':', ':')}</p>
    {p.owners.length > 0 && <ShortList label={t('ما يُسترد من كل مالك وما يُعاد له', 'What each owner gives back and gets back')} items={p.owners} itemKey={(o) => o.party_id || o.name}
      renderItem={(o) => <span className="pm-standard__note"><bdi>{o.name}</bdi>{t(': يُسترد من الإيجار ', ': rent taken back ')}<Num>{amount(o.rent)}</Num>{o.fee > 0 && <>{t(' · تُعاد له أتعاب ', ' · fee returned ')}<Num>{amount(o.fee)}</Num></>}</span>} />}
    {p.fee > 0
      ? p.vat > 0 && <p className="pm-standard__note">{t('تعود ضريبة ', 'VAT going back: ')}<Num>{amount(p.vat)}</Num>{t('.', '.')}</p>
      : <>
        {p.vat > 0 && <p className="pm-standard__note">{t('تعود ضريبة ', 'VAT going back: ')}<Num>{amount(p.vat)}</Num>{t('.', '.')}</p>}
        <p className="pm-standard__note">{t('لم تُحتسب أتعاب إدارة على هذا المبلغ؛ لا يُعاد للمالك شيء من الأتعاب.', 'No management fee was charged on this money; no fee goes back to the owner.')}</p>
      </>}
    {p.kept > 0 && <p className="pm-standard__note">{t('يبقى للمالك ', 'Stays with the owner: ')}<Num>{amount(p.kept)}</Num>{t('.', '.')}</p>}
  </>;
  else if (reading && !read.error) content = <p className="pm-standard__note">{t('يُقرأ ما يفعله الرد بهذا المبلغ…', 'Reading what the refund does with this money…')}</p>;
  return <>
    {/* UI-FR-1: only the loading line is announced; the preview changes with every keystroke and the saved result is
        announced once by the main button's «Saved», so neither is a live region. */}
    <div ref={box} tabIndex={-1} className="pm-standard__form" data-refund-effect="">{content}</div>
    <p role="status" className="standard-visually-hidden">{reading && !read.data && !read.error && !recorded ? t('يُقرأ ما يفعله الرد بهذا المبلغ…', 'Reading what the refund does with this money…') : ''}</p>
    {reading && read.error && !recorded && <FailureBanner placement="in-place" attempt={0}
      message={t('تعذّرت قراءة ما يفعله الرد بهذا المبلغ. ما زال بالإمكان تسجيل القرار.', 'What the refund does with this money could not be read. You can still record the decision.')}
      onRetry={() => { setRefocus(true); return read.retry(); }} />}
  </>;
}
