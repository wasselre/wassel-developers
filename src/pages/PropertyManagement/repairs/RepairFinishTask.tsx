/**
 * «إنهاء وفوترة»: after photo, completion note, close, the supplier's bill (posted and paid when the person may),
 * and the tenant charge, in one save (owner standard 6 Dec 2026). The server runs each step under its own key in one
 * transaction (app_pm_repair_finish); its request key makes a retry repeat nothing, so recovery simply asks again.
 * Each part is shown only to someone who may do it; without finance permission the repair closes and its bill is
 * left to Property finance.
 */
import { useContext, useRef, useState } from 'react';
import { PmApiContext, requestKey, type RepairRouting, type Row } from '@/lib/propertyManagement/api';
import { sar } from '@/lib/commerce/format';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { FormRow, StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { riyadhToday } from '../parts';
import { pmRecordReadLost, usePmMemoryDraft } from '../designScope';
import { PmCard, usePmText } from '../standardPm';
import { PmFileBox, type PmUpload } from '../PmFileBox';
import { PmMoneyField } from '../PmMoneyField';
import { PmRepairFacts } from '../PmRepairFacts';
import { pmRepairFinishSteps } from '../pmRepairDesign';
import { pmValidNumber } from '../agreementDesign';
import { PmReceiptFailure, pmRetry, usePmReceipt } from '../receiptDesign';
import { repairsApi } from './repairsApi';

interface Draft {
  key: string; photo: PmUpload | null; note: string; close: boolean;
  bill: boolean; post: boolean; pay: boolean; payAmount: string; paidOn: string; reference: string; charge: boolean; chargeAmount: string; receipt: Row | null;
}

export function RepairFinishTask({ draftId, row, routing, onClose, onSaved, retire }: {
  draftId: string; row: Row; routing: RepairRouting; onClose: () => void; onSaved: (receipt?: Row) => void; retire: () => void;
}) {
  const { t, isAr } = usePmText(), api = useContext(PmApiContext), form = useStandardForm(), id = String(row.id);
  const steps = pmRepairFinishSteps(row, routing), hasAfter = ((row.photos ?? []) as Row[]).some((p) => p.item_key === 'after');
  const draftKey = 'pm-repair-finish:' + id + ':' + draftId;
  const [f, set, clear] = usePmMemoryDraft<Draft>(draftKey, () => ({
    key: requestKey(), photo: null, note: '', close: steps.close, bill: steps.bill, post: steps.bill, pay: false,
    payAmount: steps.left > 0 ? String(steps.left) : '', paidOn: riyadhToday(), reference: '', charge: steps.charge,
    // As the tenant-charge task: the whole billed amount to start with, and less when the office charges only part.
    chargeAmount: steps.billed + (steps.bill ? steps.left : 0) > 0 ? String(steps.billed + (steps.bill ? steps.left : 0)) : '', receipt: null,
  }));
  const [uploading, setUploading] = useState(false), [message, setMessage] = useState(''), once = useRef(false), finished = useRef(false);
  const lost = (reason: unknown) => { if (pmRecordReadLost(reason)) retire(); };
  const command = usePmReceipt<Row>(draftKey, () => true, (receipt) => set((old) => ({ ...old, receipt })), lost);
  // The tenant is charged the billed amount, so a charge needs a bill: one made in this save or one already made.
  const chargeReady = steps.charge && (f.bill && steps.bill || steps.billed > 0);
  const chargeMax = steps.billed + (f.bill && steps.bill ? steps.left : 0);
  const busy = command.busy, frozen = busy || command.uncertain || !!f.receipt;
  const change = (patch: Partial<Draft>) => { if (!frozen) { set((old) => ({ ...old, ...patch })); setMessage(''); } };
  const payload = (): Row => ({
    id, request_key: f.key,
    ...(f.photo ? { photos: [f.photo.id] } : {}),
    ...(steps.complete ? { note: f.note.trim() } : {}),
    ...(steps.close && f.close ? { close: true } : {}),
    ...(steps.bill && f.bill ? { bill: { post: f.post, ...(f.post && f.pay ? { pay: { amount: f.payAmount, paid_on: f.paidOn, reference: f.reference.trim() || undefined } } : {}) } } : {}),
    ...(chargeReady && f.charge ? { charge_tenant: { amount: f.chargeAmount.trim() } } : {}),
  });
  const submit = async () => {
    if (once.current || f.receipt || !command.isCurrent()) return false;
    if (!command.uncertain) {
      if (!form.check()) return false;
      if (steps.complete && !hasAfter && !f.photo) { setMessage(t('أضف صورة بعد العمل.', 'Add an after photo.')); return false; }
      if (uploading) return false;
    }
    once.current = true; setMessage('');
    // The same request key: asking again returns the first result and repeats nothing.
    const body = payload(), ask = () => repairsApi(api).finish(body);
    try { return await command.run(ask, async () => ask()); } finally { once.current = false; }
  };
  const finish = () => { if (!f.receipt || finished.current || !command.isCurrent()) return; finished.current = true; const receipt = f.receipt; clear(); onSaved(receipt); };
  // A bill someone else made meanwhile was used instead of a second one, and left unposted and unpaid: say so and let the person close.
  const reused = !!f.receipt?.bill_repeated;
  const label = reused ? t('تم', 'Done') : command.uncertain ? t('التحقق من الحفظ السابق', 'Check the earlier save')
    : steps.bill && f.bill && f.post && f.pay ? t('إنهاء ودفع الفاتورة', 'Finish and pay the bill')
    : steps.bill && f.bill ? t('إنهاء وإصدار الفاتورة', 'Finish and make the bill')
    : steps.complete ? t('تسجيل الإنجاز', 'Record completion') : t('حفظ', 'Save');
  const approvedAmount = steps.approved ? sar(steps.approved.amount, isAr) : '—';
  return <TaskPage title={t('إنهاء وفوترة', 'Finish and bill')} closeBlocked={busy}
    onClose={() => { if (!busy) { if (f.receipt) finish(); else onClose(); } }}
    primary={{ label, busy, result: f.receipt && !reused ? 'saved' : undefined, onResultEnd: finish, disabledReason: !command.uncertain && !f.receipt && uploading ? t('انتظر رفع الصورة.', 'Wait for the photo upload.') : undefined, onClick: async () => { if (reused) finish(); else await submit(); } }}>
    <StandardForm form={form} className="pm-standard__form" onSubmit={() => { void submit(); }}>
      <PmReceiptFailure command={command} retry={() => pmRetry(submit)} />
      {reused && <p role="status">{t('أنشأ زميل فاتورة المورد أثناء ذلك، فاستُخدمت ولم تُنشأ فاتورة أخرى. لم تُرحَّل ولم تُدفع بهذا الحفظ؛ راجعها في مالية الأملاك.', 'A colleague made the supplier bill meanwhile, so it was used and no second bill was made. This save did not post or pay it; review it in Property finance.')} {t('مبلغها', 'Its amount')}: <bdi>{sar(Number(f.receipt?.bill_amount ?? 0), isAr)}</bdi></p>}
      {message && <RevealedFailureBanner placement="in-place" message={message} attempt={1} />}
      <PmRepairFacts row={row} />
      <fieldset className="pm-standard__form" disabled={frozen}>
        {steps.complete && <PmCard title={t('الإنجاز', 'Completion')}>
          <PmFileBox draftKey={draftKey} label={hasAfter ? t('صورة أخرى بعد العمل (اختياري)', 'Another after photo (optional)') : t('صورة بعد العمل', 'After photo')} accept="image/*" value={f.photo}
            hint={hasAfter ? t('صورة واحدة اختيارية؛ في الطلب صورة بعد العمل.', 'One optional photo; the repair already has an after photo.') : t('صورة واحدة مطلوبة لتسجيل الإنجاز.', 'One photo, required to record completion.')}
            onChange={(photo) => change({ photo })} onPending={setUploading} disabledReason={frozen ? t('انتظر انتهاء الإجراء الحالي.', 'Wait for the current action to finish.') : undefined} />
          <TextField label={t('ما الذي أُنجز', 'What was done')} value={f.note} onChange={(note) => change({ note })} required maxLength={2000}
            validate={(value) => value.trim() ? undefined : t('اكتب ما الذي أُنجز.', 'Write what was done.')} />
        </PmCard>}
        {steps.close && <Tick label={t('إغلاق الطلب بعد الإنجاز', 'Close the repair once done')} checked={f.close} onChange={(close) => change({ close })} />}
        {steps.bill && <PmCard title={t('فاتورة المورد', 'Supplier bill')}>
          <p className="pm-standard__note">{t('المتبقي للفوترة من العرض المعتمد', 'Left to bill from the approved quote')}: <bdi>{sar(steps.left, isAr)}</bdi> · {t('العرض المعتمد', 'Approved quote')}: <bdi>{approvedAmount}</bdi></p>
          <Tick label={t('إصدار فاتورة المورد الآن', 'Make the supplier bill now')} checked={f.bill} onChange={(bill) => change({ bill, ...(bill ? {} : { post: false, pay: false, ...(Number(f.chargeAmount.replace(/,/g, '')) > steps.billed ? { chargeAmount: steps.billed > 0 ? String(steps.billed) : '' } : {}) }) })} />
          {f.bill && <Tick label={t('ترحيل الفاتورة', 'Post the bill')} description={t('تُسجَّل على حساب الملاك. بدونه تبقى مسودة في مالية الأملاك.', 'It is recorded against the owners’ account. Without it, it stays a draft in Property finance.')} checked={f.post} onChange={(post) => change({ post, ...(post ? {} : { pay: false }) })} />}
          {f.bill && f.post && <Tick label={t('تسجيل سداد المورد', 'Record paying the supplier')} checked={f.pay} onChange={(pay) => change({ pay })} />}
          {f.bill && f.post && f.pay && <>
            <p className="pm-standard__note">{t('مبلغ الفاتورة', 'The bill’s amount')}: <bdi>{sar(steps.left, isAr)}</bdi></p>
            <FormRow>
              <PmMoneyField label={t('المبلغ المدفوع', 'Amount paid')} value={f.payAmount} onChange={(payAmount: string) => change({ payAmount })} required />
              <DatePicker label={t('تاريخ الدفع', 'Payment date')} value={f.paidOn} onChange={(paidOn) => change({ paidOn })} allowPast />
            </FormRow>
            <TextField label={t('طريقة الدفع ومرجعه (اختياري)', 'Payment method and reference (optional)')} hint={t('مثل: تحويل بنكي TRX-1042', 'For example: bank transfer TRX-1042')} value={f.reference} onChange={(reference) => change({ reference })} maxLength={120} />
          </>}
        </PmCard>}
        {!steps.bill && !!steps.approved && ['owner', 'tenant'].includes(String(row.cost_bearer)) && !((row.can ?? {}) as Row).bill &&
          <p className="pm-standard__note">{String(row.cost_bearer) === 'tenant' ? t('تُصدر مالية الأملاك فاتورة المورد وتُحمّل المستأجر بعد الإنجاز.', 'Property finance makes the supplier bill and charges the tenant after completion.') : t('تُصدر مالية الأملاك فاتورة المورد بعد الإنجاز.', 'Property finance makes the supplier bill after completion.')}</p>}
        {steps.charge && <Tick label={t('تحميل المستأجر التكلفة', 'Charge the tenant')}
          description={chargeReady ? t('يُضاف المبلغ المفوتر على عقد المستأجر.', 'The billed amount is added to the tenant’s lease.') : t('أصدر فاتورة المورد أولًا؛ يُحمَّل المستأجر المبلغ المفوتر.', 'Make the supplier bill first; the tenant is charged the billed amount.')}
          checked={chargeReady && f.charge} disabled={!chargeReady} onChange={(charge) => change({ charge })} />}
        {chargeReady && f.charge && <>
          <p className="pm-standard__note">{t('حتى ما فُوتر على الطلب', 'Up to what was billed on this repair')}: <bdi>{sar(chargeMax, isAr)}</bdi>. {t('يصبح مستحقاً على العقد ويعود إلى حساب الملاك.', 'Becomes a due on the lease and pays back the owners’ account.')}</p>
          <PmMoneyField label={t('المبلغ على المستأجر', 'Amount charged to the tenant')} value={f.chargeAmount} onChange={(chargeAmount: string) => change({ chargeAmount })} required
            validate={(value: string) => !pmValidNumber(value, 2, 99999999999999n) ? t('اكتب المبلغ بالريال بدقة هللة.', 'Write the SAR amount with halala precision.') : Number(value.replace(/,/g, '')) > chargeMax ? t('لا يزيد على ما فُوتر على الطلب.', 'No more than what was billed on this repair.') : undefined} />
        </>}
      </fieldset>
    </StandardForm>
  </TaskPage>;
}
