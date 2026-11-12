/**
 * Recording a payment on one instalment from the Collections list, on the design standard (SPEC L5, P3, P7). The
 * same call and payload as PaymentForm: the database settles the instalment and refuses more than what is left;
 * the same press twice records one payment (request_id, one per opening). PaymentForm stays for the deal panel's
 * schedule (DealSchedule), which is not on the standard yet.
 */
import { useContext, useState } from 'react';
import { Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { toDateValue } from '@/components/ui/standard/dates';
import { latinDigits } from '@/components/ui/standard/format';
import { CollectionsApiContext, type CollectionRow, type CollectionRules } from '@/lib/commerce/collections';
import { collectionError, Pick, Refused, riyal, useLang } from './collectionsStandard';

/** What a person typed as an amount, in Latin digits with «.» (Arabic-Indic digits and «٫» accepted, wave 2 lesson 5). */
export function amountInput(raw: string): string {
  return latinDigits(raw).replace(/[٫,]/g, (c) => (c === '٫' ? '.' : '')).replace(/[^\d.]/g, '');
}

/** The outstanding as the box's first value, rounded to halalas so it never reads 29.849999. */
export function startAmount(outstanding: number | string): string {
  const n = Number(outstanding);
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(Math.round(n * 100) / 100);
}

/** Why the amount cannot be sent, or undefined: more than zero, at most two decimals (the column's precision). */
export function amountProblem(value: string, outstanding: number | string, isAr: boolean): string | undefined {
  const text = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return isAr ? 'اكتب المبلغ بالريال، بخانتين عشريتين كحد أقصى.' : 'Write the amount in SAR, with at most two decimals.';
  const n = Number(text);
  if (!(n > 0)) return isAr ? 'اكتب مبلغاً أكبر من صفر.' : 'Write an amount above zero.';
  const left = Number(outstanding);
  if (Number.isFinite(left) && Math.round(n * 100) > Math.round(left * 100)) {
    return isAr ? `المبلغ أكبر من المتبقي على هذه الدفعة (${riyal(left, 'ar')}).` : `The amount is more than what is left on this instalment (${riyal(left, 'en')}).`;
  }
  return undefined;
}

export interface RecordedPayment { amount: string; row: CollectionRow }

export default function PaymentDialog({ row, rules, open, onClose, onDone }: {
  row: CollectionRow | null; rules: CollectionRules | null; open: boolean; onClose: () => void; onDone: (payment: RecordedPayment) => void;
}) {
  const { lang, isAr, t } = useLang();
  const api = useContext(CollectionsApiContext);
  const form = useStandardForm();
  const methods = rules?.payment_methods ?? [];
  const [requestId, setRequestId] = useState('');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(() => toDateValue(new Date()));
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  // The receipt's id once uploaded, so a retry after a refusal does not upload the same file again.
  const [uploaded, setUploaded] = useState<{ file: File; id: string } | null>(null);
  const [dateMissing, setDateMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState({ text: '', attempt: 0 });

  // Each opening is one payment: a fresh request_id and the instalment's outstanding as the first amount. Seeded while
  // rendering (not in an effect), so the pop-up never shows the previous opening's values for a frame.
  const seedKey = open && row ? row.id : null;
  const [seeded, setSeeded] = useState<string | null>(null);
  if (seedKey !== seeded) {
    setSeeded(seedKey);
    if (seedKey && row) {
      setRequestId(crypto.randomUUID());
      setAmount(startAmount(row.outstanding));
      setPaidOn(toDateValue(new Date()));
      setMethod(methods[0]?.value ?? '');
      setReference('');
      setFile(null);
      setUploaded(null);
      setDateMissing(false);
      setFailure((f) => ({ text: '', attempt: f.attempt }));
    }
  }

  if (!row) return null;
  const needsReference = methods.find((m) => m.value === method)?.needs_reference ?? false;
  const today = toDateValue(new Date());

  const submit = async () => {
    const boxesOk = form.check();
    setDateMissing(!paidOn);
    if (busy || !boxesOk || !paidOn || !method) return;
    setBusy(true);
    try {
      let receipt: string | null = null;
      if (file) {
        receipt = uploaded?.file === file ? uploaded.id : await api.uploadReceipt(file, row.reservation_id);
        setUploaded({ file, id: receipt });
      }
      await api.action('payment_record', row.reservation_id, {
        instalment_id: row.id, amount: amount.trim(), paid_on: paidOn, method, reference: reference.trim(), receipt_file_id: receipt, request_id: requestId,
      });
      setBusy(false);
      onDone({ amount: amount.trim(), row });
    } catch (e) {
      setFailure((f) => ({ text: collectionError(e, isAr), attempt: f.attempt + 1 }));
      setBusy(false);
    }
  };

  const client = row.client.name ?? t('عميل', 'Client');
  const label = isAr ? row.label_ar : row.label_en;
  return <Overlay open={open} onClose={onClose} title={`${t('تسجيل دفعة', 'Record a payment')} · ${client}`} closeBlocked={busy}
    primary={{ label: t('تسجيل الدفعة', 'Record the payment'), busy, onClick: submit,
      // SR-UI-3 / W7: with no payment method there is nothing to record; the button says why under it.
      disabledReason: methods.length === 0 ? t('لا توجد طرق دفع في قواعد التحصيل؛ يضيفها من يملك صلاحية القواعد.', 'The collection rules have no payment methods; someone with the rules permission adds them.') : undefined }} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="coll-std__dialog" onSubmit={() => { void submit(); }}>
      <p className="coll-std__body">{label} · {t('المتبقي على هذه الدفعة', 'Left on this instalment')}: <strong><Num>{riyal(row.outstanding, lang)}</Num></strong></p>
      <Refused text={failure.text} attempt={failure.attempt} onClose={() => setFailure((f) => ({ ...f, text: '' }))} />
      <TextField label={t('المبلغ (ريال)', 'Amount (SAR)')} value={amount} onChange={(v) => setAmount(amountInput(v))} dir="ltr" inputMode="decimal" required
        validate={(v) => amountProblem(v, row.outstanding, isAr)} />
      <div className="coll-std__pick">
        <DatePicker label={t('تاريخ الدفع', 'Payment date')} value={paidOn} onChange={(v) => { setPaidOn(v); setDateMissing(!v); }} allowPast max={today} />
        {dateMissing && <p className="standard-field__error" role="alert">{t('اختر تاريخ الدفع.', 'Choose the payment date.')}</p>}
      </div>
      {methods.length > 0
        ? <Pick label={t('طريقة الدفع', 'Method')} options={methods.map((m) => ({ value: m.value, label: isAr ? m.label_ar : m.label_en }))} value={method} onChange={setMethod}
            recentKey="collections-payment-method" />
        : <p className="coll-std__meta">{t('لا توجد طرق دفع في قواعد التحصيل؛ يضيفها من يملك صلاحية القواعد.', 'The collection rules have no payment methods; someone with the rules permission adds them.')}</p>}
      <TextField label={needsReference ? t('الرقم المرجعي', 'Reference') : t('الرقم المرجعي (اختياري)', 'Reference (optional)')} value={reference} onChange={setReference}
        dir="ltr" maxLength={120} required={needsReference}
        validate={(v) => (needsReference && !v.trim() ? t('طريقة الدفع هذه تحتاج رقماً مرجعياً.', 'This payment method needs a reference.') : undefined)} />
      <div className="coll-std__pick">
        <span className="coll-std__pick-label">{t('الإيصال (اختياري)', 'Receipt (optional)')}</span>
        {file
          ? <div className="coll-std__file-row">
              <span className="coll-std__file-name"><Paperclip aria-hidden="true" /><bdi>{file.name}</bdi></span>
              <Button tone="quiet" onClick={() => setFile(null)}>{t('إزالة الإيصال', 'Remove the receipt')}</Button>
            </div>
          : <FileAdder multiple={false} accept="application/pdf,image/*" label={t('إرفاق الإيصال', 'Attach the receipt')}
              hint={t('ملف واحد: صورة أو PDF. يُرفع عند التسجيل.', 'One file: a photo or a PDF. It is uploaded when you record.')} onAdd={(files) => setFile(files[0] ?? null)} />}
      </div>
    </StandardForm>
  </Overlay>;
}
