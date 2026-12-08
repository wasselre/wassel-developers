/**
 * Collections → «بانتظار مراجعة الاسترداد» / "Refund review" (UI-CD-1, BW-CD-1): paid dues of cancelled leases waiting
 * for the office's decision, each with its lease, unit, tenant, what was paid, what is left and when it was flagged.
 * The decision («تم الرد للمستأجر» or «يبقى للمالك», with a required note) is app_pm_due_refund_decide, offered only with
 * can.refund_decide (pm.finance.manage); without it the view says who decides. Recording the same decision again is
 * answered as already done by the database, so a retried save repeats nothing. The refund itself is paid outside this view;
 * «refunded» gives the owner back the management fee charged on that money (20261208910000), which the decision shows first.
 */
import { useContext, useState } from 'react';
import { PmApiContext } from '@/lib/propertyManagement/api';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { Num } from '@/components/ui/standard/Num';
import { money, number } from '@/components/ui/standard/format';
import { useAct, usePmLoad } from '../parts';
import { pmDay, usePmText } from '../standardPm';
import { PmLink } from './links';
import { REFUND_DECISIONS, REFUND_DECISION_WORDS, REFUND_WHO, refundDecisionWaits, refundRefusal, type RefundReview } from './refundReviews';

export function RefundReviews({ rows, canDecide, leaseHref, onDecided }: {
  rows: RefundReview[];
  canDecide: boolean;
  /** Where a lease number opens (the lease page), or null where it cannot. */
  leaseHref: (leaseId: string) => string | null;
  /** Read the rent list again after a decision. */
  onDecided: () => void;
}) {
  const { t, language } = usePmText(),
    phone = useNarrowScreen(),
    [open, setOpen] = useState<RefundReview | null>(null);
  const columns: DataColumn<RefundReview>[] = [
    { key: 'number', label: t('العقد', 'Lease'), kind: 'text', primary: true, phone: 'title', value: (r) => r.number,
      // A phone card opens as a whole, so its lease number stays text there (as Collections' unit names).
      render: (r) => { const to = phone ? null : leaseHref(r.lease_id); return to ? <PmLink to={to}>{r.number}</PmLink> : r.number; } },
    { key: 'unit', label: t('الوحدة', 'Unit'), kind: 'text', phone: 'fact', value: (r) => r.unit },
    { key: 'tenant', label: t('المستأجر', 'Tenant'), kind: 'text', phone: 'fact', value: (r) => r.tenant },
    { key: 'paid', label: t('المدفوع (ريال)', 'Paid (SAR)'), kind: 'money', phone: 'number', value: (r) => r.paid, render: (r) => <Num>{number(r.paid)}</Num> },
    { key: 'left', label: t('المتبقي (ريال)', 'Left (SAR)'), kind: 'money', phone: 'fact', value: (r) => r.left, render: (r) => <Num>{number(r.left)}</Num> },
    { key: 'flagged_at', label: t('منذ', 'Flagged on'), kind: 'date', phone: 'fact', value: (r) => r.flagged_at, render: (r) => (r.flagged_at ? pmDay(r.flagged_at, language) : '—') },
  ];
  return <>
    {/* What this list is and that nothing is refunded automatically stays visible (P13.S7.4); who decides, said once (W7). */}
    <p className="pm-standard__note">{t('مستحقات مدفوعة على عقود أُلغيت. لا يُرد شيء تلقائياً؛ يقرّر المكتب ردّها للمستأجر أو بقاءها للمالك.', 'Paid dues on cancelled leases. Nothing is refunded automatically; the office decides whether to refund the tenant or keep it for the owner.')}</p>
    {!canDecide && <p className="pm-standard__note">{t(...REFUND_WHO)}</p>}
    {/* A row opens its decision for someone who may decide; otherwise the rows are plain facts. */}
    <DataList<RefundReview> rows={rows} columns={columns} onOpen={canDecide ? setOpen : undefined} empty={{ text: t('لا مستحقات بانتظار مراجعة الاسترداد.', 'No dues are waiting for a refund review.') }} />
    {open && <RefundDecide row={open} money={(v) => money(v, language)} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onDecided(); }} />}
  </>;
}

function RefundDecide({ row, money: amount, onClose, onDone }: { row: RefundReview; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = usePmText(),
    api = useContext(PmApiContext),
    form = useStandardForm(),
    send = useAct(),
    [decision, setDecision] = useState(''),
    [note, setNote] = useState(''),
    [done, setDone] = useState(false);
  const waits = refundDecisionWaits(decision, note),
    title = t('قرار الاسترداد', 'Refund decision');
  const submit = async () => {
    if (waits || done || !form.check()) return;
    await send.act(async () => {
      if (!api.refundDecide) throw new UserFacingError(t('قرار الاسترداد غير متاح هنا بعد.', 'The refund decision is not available here yet.'));
      try {
        return await api.refundDecide({ id: row.id, decision, note: note.trim() });
      } catch (reason) {
        const words = refundRefusal(reason);
        if (words) throw new UserFacingError(t(...words));
        throw reason;
      }
    }, () => setDone(true));
  };
  return <Overlay open title={title} closeBlocked={send.busy} onClose={() => { if (!send.busy) { if (done) onDone(); else onClose(); } }}
    primary={{ label: title, busy: send.busy, result: done ? 'saved' : undefined, onResultEnd: onDone, disabledReason: done ? undefined : waits ? t(...waits) : undefined, onClick: submit }}>
    <StandardForm form={form} className="pm-standard__form" onSubmit={() => { void submit(); }}>
      {send.error && <RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={submit} />}
      <p><bdi>{row.number}</bdi> · <bdi>{row.unit}</bdi> · <bdi>{row.tenant}</bdi></p>
      <p className="pm-standard__note">{t('المدفوع: ', 'Paid: ')}<Num>{amount(row.paid)}</Num>{t('. يُسجَّل القرار فقط؛ يُدفع الرد بالطريقة المعتادة ويُسجَّل في مالية الأملاك.', '. Only the decision is recorded; a refund is paid the usual way and recorded in Property finance.')}</p>
      <FeeBack id={row.id} amount={amount} />
      <fieldset className="pm-standard__form" disabled={send.busy || done}>
        <ChoiceButtons label={t('القرار', 'Decision')} value={decision} onChange={setDecision}
          options={REFUND_DECISIONS.map((value) => ({ value, label: t(...REFUND_DECISION_WORDS[value]) }))} />
        <TextField label={t('ملاحظة القرار', 'Decision note')} value={note} onChange={setNote} required textarea maxLength={500} />
      </fieldset>
    </StandardForm>
  </Overlay>;
}

/** What «تم الرد للمستأجر» gives the owner back: the management fee the office charged on this money, with its VAT. A failed read
 * says so and offers a retry; the decision itself does not wait for it. */
function FeeBack({ id, amount }: { id: string; amount: (v: number) => string }) {
  const { t } = usePmText(),
    api = useContext(PmApiContext),
    read = usePmLoad(() => (api.refundFeeBack ? api.refundFeeBack(id) : Promise.resolve(null)), [id]),
    [tries, setTries] = useState(0),
    back = read.data;
  if (!api.refundFeeBack) return null;
  if (read.error) return <RevealedFailureBanner message={t('تعذّرت قراءة أتعاب الإدارة على هذا المبلغ.', 'The management fee on this money could not be read.')} placement="in-place" attempt={tries} onRetry={() => { setTries((n) => n + 1); void read.retry(); }} />;
  if (!back) return <p className="pm-standard__note" role="status">{t('تُقرأ أتعاب الإدارة على هذا المبلغ…', 'Reading the management fee on this money…')}</p>;
  const total = Number(back.total ?? 0), vat = Number(back.vat ?? 0), fee = Number(back.fee ?? 0);
  if (!(total > 0)) return <p className="pm-standard__note">{t('لم تُحتسب أتعاب إدارة على هذا المبلغ؛ لا يُعاد للمالك شيء من الأتعاب.', 'No management fee was charged on this money; no fee goes back to the owner.')}</p>;
  return <p className="pm-standard__note">{t('عند «تم الرد للمستأجر» تُعاد للمالك أتعاب الإدارة على هذا المبلغ: ', 'With “Refunded to the tenant”, the management fee on this money goes back to the owner: ')}<Num>{amount(fee)}</Num>{vat > 0 && <>{t(' وضريبتها ', ' and its VAT ')}<Num>{amount(vat)}</Num></>}{t('.', '.')}</p>;
}
