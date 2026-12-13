/**
 * Recording a payment on one instalment, from the Collections list or the deal panel.
 * The database settles the instalment and refuses more than what is left; the same
 * press twice records one payment (request_id).
 */
import { useContext, useMemo, useState } from 'react';
import { Banknote, Upload } from 'lucide-react';
import { CollectionsApiContext, type CollectionRules } from '@/lib/commerce/collections';
import { commerceError } from '@/lib/commerce/errors';
import { sar } from '@/lib/commerce/format';
import { riyadhDay } from '@/lib/deals/deals';

export default function PaymentForm({ isAr, reservation, instalment, outstanding, rules, onDone, onClose }: {
  isAr: boolean; reservation: string; instalment: string; outstanding: number | string; rules: CollectionRules; onDone: () => void; onClose: () => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const [amount, setAmount] = useState(String(Number(outstanding)));
  const [paidOn, setPaidOn] = useState(riyadhDay(new Date()));
  const [method, setMethod] = useState(rules.payment_methods[0]?.value ?? '');
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsReference = rules.payment_methods.find((m) => m.value === method)?.needs_reference ?? false;
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const receipt = file ? await api.uploadReceipt(file, reservation) : null;
      await api.action('payment_record', reservation, { instalment_id: instalment, amount, paid_on: paidOn, method, reference, receipt_file_id: receipt, request_id: requestId });
      onDone();
    } catch (e) { setError(commerceError(e, isAr)); setBusy(false); }
  };
  return <form className="grid grid-cols-2 gap-2 rounded-lg bg-cream/40 p-2 text-xs" aria-label={t('تسجيل دفعة', 'Record a payment')} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    {error && <p role="alert" className="col-span-2 text-red-700">{error}</p>}
    <label className="riyal-label grid gap-1">{t('المبلغ (ر.س)', 'Amount (SAR)')}<input className="form-input w-full text-xs" inputMode="decimal" dir="ltr" value={amount} required onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></label>
    <label className="grid gap-1">{t('تاريخ الدفع', 'Payment date')}<input type="date" className="form-input w-full text-xs" value={paidOn} required onChange={(e) => setPaidOn(e.target.value)} /></label>
    <label className="grid gap-1">{t('طريقة الدفع', 'Method')}
      <select className="form-input w-full text-xs" value={method} onChange={(e) => setMethod(e.target.value)}>
        {rules.payment_methods.map((m) => <option key={m.value} value={m.value}>{isAr ? m.label_ar : m.label_en}</option>)}
      </select></label>
    <label className="grid gap-1">{needsReference ? t('الرقم المرجعي', 'Reference') : t('الرقم المرجعي (اختياري)', 'Reference (optional)')}
      <input className="form-input w-full text-xs" dir="ltr" value={reference} maxLength={120} required={needsReference} onChange={(e) => setReference(e.target.value)} /></label>
    <label className="col-span-2 inline-flex cursor-pointer items-center gap-1 text-copper"><Upload size={12} />{file ? file.name : t('إرفاق الإيصال (اختياري)', 'Attach the receipt (optional)')}
      <input type="file" className="hidden" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <p className="col-span-2 text-charcoal/60">{t('المتبقي على هذه الدفعة', 'Left on this instalment')}: <b>{sar(outstanding, isAr)}</b></p>
    <div className="col-span-2 flex gap-2">
      <button type="submit" className="app-secondary" disabled={busy}><Banknote size={13} />{busy ? t('جارٍ التسجيل…', 'Recording…') : t('تسجيل الدفعة', 'Record the payment')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button>
    </div>
  </form>;
}
