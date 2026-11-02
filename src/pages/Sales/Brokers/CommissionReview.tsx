/**
 * The two decisions a person makes on a commission (docs/sales/brokers-and-collections.md;
 * migration 20261103400200): reviewing its basis before it can be approved, and deciding on a
 * paid commission whose deal was cancelled. The database keeps what the reviewer saw and who
 * decided; these forms only show the evidence and ask.
 */
import { useContext, useEffect, useState } from 'react';
import { AlertTriangle, ClipboardCheck, Loader2 } from 'lucide-react';
import { RECOVERY_OUTCOME_LABEL, ReviewApiContext, type CommissionBasis, type RecoveryOutcome } from '@/lib/commerce/brokerPortal';
import { commerceError } from '@/lib/commerce/errors';
import { dayText, percent, sar } from '@/lib/commerce/format';

export function BasisReview({ commissionId, isAr, onDone, onClose }: { commissionId: string; isAr: boolean; onDone: () => void; onClose: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [basis, setBasis] = useState<CommissionBasis | null>(null);
  const [value, setValue] = useState('');
  const [pct, setPct] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.commissionBasis(commissionId)
      .then((b) => { if (!live) return; setBasis(b); setValue(String(Number(b.deal_value))); setPct(String(Number(b.percent))); })
      .catch((e: unknown) => { if (live) setError(commerceError(e, isAr)); });
    return () => { live = false; };
  }, [api, commissionId, isAr]);

  if (!basis) {
    return <div className="rounded-lg bg-cream/40 p-3 text-xs">{error ? <p role="alert" className="text-red-700">{error}</p>
      : <p className="flex items-center gap-2 text-charcoal/60"><Loader2 size={14} className="animate-spin" />{t('جارٍ تحميل الأدلة…', 'Loading the evidence…')}</p>}</div>;
  }
  const corrected = Number(value) !== Number(basis.deal_value) || Number(pct) !== Number(basis.percent);
  const flagged = basis.registered_after_reservation_request || basis.other_brokers_now.length > 0;
  const amount = Number.isFinite(Number(value) * Number(pct)) ? Math.round(Number(value) * Number(pct)) / 100 : null;
  const submit = async () => {
    setBusy(true); setError('');
    try {
      await api.commissionReview('basis_confirm', commissionId, corrected ? { deal_value: value, percent: pct, reason } : { reason });
      onDone();
    } catch (e) { setError(commerceError(e, isAr)); setBusy(false); }
  };
  return <form className="space-y-3 rounded-lg bg-cream/40 p-3 text-xs" aria-label={t('مراجعة أساس العمولة', 'Review the commission’s basis')}
    onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
      <Fact label={t('الوسيط', 'Broker')} value={[basis.broker.name, basis.broker.company].filter(Boolean).join(' · ')} />
      <Fact label={t('التسجيل', 'Registration')} value={`${dayText(basis.registration.registered_at, isAr)} → ${dayText(basis.registration.expires_at, isAr)}`} />
      <Fact label={t('مصدر التسجيل', 'Registration came from')} value={basis.registration.request_id ? t('طلب راجعه شخص', 'A request a person reviewed') : t('أدخله موظف', 'Entered by staff')} />
      <Fact label={t('الحجز', 'Reservation')} value={`${basis.reservation.number ?? '—'} · ${dayText(basis.reservation.created_at, isAr)}`} />
      <Fact label={t('توقيع العميل', 'Client signed')} value={basis.reservation.signed_at ? dayText(basis.reservation.signed_at, isAr) : t('غير مسجّل', 'Not recorded')} />
      <Fact label={t('السعر المتفق عليه', 'Agreed price')} value={basis.reservation.agreed_price === null ? '—' : sar(basis.reservation.agreed_price, isAr)} />
      <Fact label={t('النسبة ومصدرها', 'Percent and where it comes from')}
        value={`${percent(basis.percent, isAr)} · ${basis.percent_source === 'broker' ? t('نسبة الوسيط', 'the broker’s own') : t('الإعداد الافتراضي', 'the workspace default')}`} />
      <Fact label={t('العمولة الآن', 'Commission now')} value={sar(basis.amount, isAr)} />
    </dl>
    {basis.registered_after_reservation_request && <p role="status" className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-amber-800"><AlertTriangle size={14} className="mt-0.5 shrink-0" />
      {t('سُجّل العميل لهذا الوسيط بعد طلب الحجز.', 'The client was registered for this broker after the reservation was requested.')}</p>}
    {basis.other_brokers_now.length > 0 && <p role="status" className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-amber-800"><AlertTriangle size={14} className="mt-0.5 shrink-0" />
      {t(`للعميل تسجيلات سارية لدى ${basis.other_brokers_now.length} وسيط آخر.`, `The client has live registrations with ${basis.other_brokers_now.length} other broker(s).`)}</p>}
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="grid gap-1">{t('قيمة الصفقة (ريال)', 'Deal value (SAR)')}<input type="number" min={0} step={0.01} className="form-input text-xs" value={value} onChange={(e) => setValue(e.target.value)} required /></label>
      <label className="grid gap-1">{t('النسبة (٪)', 'Percent (%)')}<input type="number" min={0} max={100} step={0.001} className="form-input text-xs" value={pct} onChange={(e) => setPct(e.target.value)} required /></label>
      <p className="self-end pb-2 text-charcoal/70">{t('العمولة بعد المراجعة', 'Commission after review')}: <strong>{amount === null ? '—' : sar(amount, isAr)}</strong></p>
    </div>
    <label className="grid gap-1">{corrected || flagged ? t('السبب (مطلوب)', 'Reason (required)') : t('ملاحظة (اختيارية)', 'Note (optional)')}
      <input className="form-input w-full text-xs" value={reason} maxLength={500} required={corrected || flagged} onChange={(e) => setReason(e.target.value)} /></label>
    {corrected && <p className="text-charcoal/60">{t('تبقى القيمة والنسبة الأصليتان محفوظتين في السجل.', 'The original value and percent stay on record.')}</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" className="app-secondary" disabled={busy || ((corrected || flagged) && !reason.trim())}><ClipboardCheck size={13} />{corrected ? t('اعتماد الأساس المصحح', 'Confirm the corrected basis') : t('تأكيد الأساس', 'Confirm the basis')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button>
    </div>
  </form>;
}

export function RecoveryDecision({ commissionId, isAr, onDone, onClose }: { commissionId: string; isAr: boolean; onDone: () => void; onClose: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [outcome, setOutcome] = useState<RecoveryOutcome | ''>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="space-y-2 rounded-lg bg-cream/40 p-3 text-xs" aria-label={t('قرار العمولة المصروفة', 'Decision on the paid commission')} onSubmit={(e) => {
    e.preventDefault(); setBusy(true); setError('');
    api.commissionReview('recovery_decide', commissionId, { outcome, reason }).then(onDone).catch((err: unknown) => { setError(commerceError(err, isAr)); setBusy(false); });
  }}>
    <fieldset className="flex flex-wrap gap-3"><legend className="mb-1 font-semibold">{t('ماذا يحدث للمبلغ المصروف؟', 'What happens to the money paid?')}</legend>
      {(Object.keys(RECOVERY_OUTCOME_LABEL) as RecoveryOutcome[]).map((o) => <label key={o} className="flex items-center gap-1.5">
        <input type="radio" name={`recovery-${commissionId}`} value={o} checked={outcome === o} onChange={() => setOutcome(o)} />{RECOVERY_OUTCOME_LABEL[o][isAr ? 0 : 1]}</label>)}
    </fieldset>
    <label className="grid gap-1">{t('السبب', 'Reason')}<input className="form-input w-full text-xs" value={reason} maxLength={500} required onChange={(e) => setReason(e.target.value)} /></label>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" className="app-secondary" disabled={busy || !outcome || !reason.trim()}>{t('تسجيل القرار', 'Record the decision')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button>
    </div>
  </form>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return <div className="flex flex-wrap gap-x-1"><dt className="text-charcoal/55">{label}:</dt><dd className="font-semibold text-charcoal">{value}</dd></div>;
}
