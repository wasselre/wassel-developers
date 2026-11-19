import { useCallback, useEffect, useRef, useState } from 'react';
import { PlanDialog as Modal } from './planShared';
import { serviceOn } from '@/lib/services';
import { useHas } from '@/lib/access/useAccess';
import { actionError, centsMoney, money, topupCents, topupQuote } from './planFormat';
import { planApi, type PlanApi, type WalletPayment } from './planApi';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { MoneyField, Notice, PlanButton, usePlanLanguage } from './planShared';

const PRESETS = [500, 1000, 5000];

export default function TopUpDialog({ api = planApi, open, onClose, redirect, minSar = 50, maxSar = 20_000 }: {
  api?: PlanApi;
  open: boolean;
  onClose: () => void;
  redirect?: (url: string) => void;
  minSar?: number;
  maxSar?: number;
}) {
  const { isAr, t } = usePlanLanguage();
  const minimum = Number.isFinite(minSar) && minSar >= 0 ? minSar : 50;
  const maximum = Number.isFinite(maxSar) && maxSar >= minimum ? maxSar : Math.max(minimum, 20_000);
  const presets = PRESETS.filter((preset) => preset >= minimum && preset <= maximum);
  const [amount, setAmount] = useState(() => String(presets[0] ?? minimum));
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState('');
  const cents = topupCents(amount, minimum, maximum);
  const quote = cents === null ? null : topupQuote(cents);
  const limits = t(`Enter ${money(minimum, false)} to ${money(maximum, false)} with no more than two decimals.`, `أدخل من ${money(minimum, true)} إلى ${money(maximum, true)} بمنزلتين عشريتين كحد أقصى.`);
  const amountError = touched && cents === null ? limits : undefined;

  const pay = async () => {
    if (busy) return false;
    if (cents === null) { setTouched(true); return false; }
    setBusy(true);
    try {
      const payment = await api.startTopup(cents / 100);
      (redirect ?? ((url: string) => window.location.assign(url)))(payment.url);
      setError(''); return true;
    } catch (reason) {
      setError(actionError(reason, isAr));
      setBusy(false); return false;
    }
  };

  return <Modal open={open} closeBlocked={busy} onClose={() => { if (!busy) onClose(); }} title={t('Top up your wallet', 'شحن المحفظة')}
    primary={{ label: busy ? t('Opening payment…', 'جارٍ فتح الدفع…') : t('Continue to payment', 'المتابعة إلى الدفع'), onClick: async () => { await pay(); }, busy }}>
    {error && <FailureBanner message={error} attempt={1} onClose={() => setError('')} onRetry={async () => { if (!await pay()) throw new UserFacingError(error); }} />}
    <fieldset className="mb-4">
      <legend className="mb-2 text-base font-bold text-brand-earth">{t('Choose an amount', 'اختر المبلغ')}</legend>
      <div className="grid grid-cols-3 gap-2">{presets.map((preset) => <button key={preset} type="button" aria-pressed={amount === String(preset)} disabled={busy}
        onClick={() => { setAmount(String(preset)); setError(''); setTouched(false); }}
        className={`min-h-14 rounded-xl border px-2 py-2 text-base font-bold ${amount === String(preset) ? 'border-brand-copper bg-brand-sand text-brand-shade' : 'border-brand-earth/20 bg-white text-brand-earth'}`}>
        <bdi>{centsMoney(preset * 100, isAr)}</bdi>
      </button>)}</div>
    </fieldset>
    <MoneyField label={t('Amount before VAT (SAR)', 'المبلغ قبل الضريبة (ريال)')} ariaLabel={t('Amount before VAT (SAR)', 'المبلغ قبل الضريبة (ر.س)')} value={amount} isAr={isAr} disabled={busy} error={amountError} onBlur={() => setTouched(true)}
      hint={`${limits} ${t('Amounts are to the halala.', 'حتى الهللة.')}`}
      onChange={(value) => { setAmount(value); }} />
    {quote && <dl className="my-4 space-y-2 rounded-xl bg-brand-sand/40 p-4 text-base">
      <div className="flex justify-between gap-3"><dt>{t('Amount', 'المبلغ')}</dt><dd><bdi>{centsMoney(quote.netCents, isAr)}</bdi></dd></div>
      <div className="flex justify-between gap-3"><dt>{t('VAT (15%)', 'ضريبة القيمة المضافة (15%)')}</dt><dd><bdi>{centsMoney(quote.vatCents, isAr)}</bdi></dd></div>
      <div className="flex justify-between gap-3 border-t border-brand-earth/10 pt-2 font-bold text-brand-earth"><dt>{t('Total to pay', 'الإجمالي للدفع')}</dt><dd><bdi>{centsMoney(quote.totalCents, isAr)}</bdi></dd></div>
    </dl>}
    <p className="mb-4 text-sm leading-6 text-brand-earth">{t('The tax invoice will be issued and shown under Statements.', 'ستصدر الفاتورة الضريبية وتظهر في كشوف الحساب.')}</p>
  </Modal>;
}

export function PaymentReturn({ api = planApi, paymentId, onClear, onPaid }: {
  api?: PlanApi;
  paymentId: string;
  onClear: () => void;
  onPaid: () => void;
}) {
  const { isAr, t } = usePlanLanguage();
  const canPay = useHas('technical', 'billing.pay');
  const [payment, setPayment] = useState<WalletPayment | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const run = useRef(0);
  const paidNotice = useRef(false);

  const check = useCallback(async () => {
    const own = ++run.current;
    setChecking(true);
    setError('');
    setPayment(null);
    paidNotice.current = false;
    const started = Date.now();
    try {
      while (Date.now() - started <= 60_000) {
        const result = await api.confirmTopup(paymentId);
        if (run.current !== own) return;
        setPayment(result);
        if (result.status !== 'started') {
          if (result.status === 'paid' && !paidNotice.current) {
            paidNotice.current = true;
            onPaid();
          }
          onClear();
          return;
        }
        if (Date.now() - started > 58_000) break;
        await new Promise((resolve) => { setTimeout(resolve, 2000); });
      }
    } catch (reason) {
      if (run.current === own) setError(actionError(reason, isAr));
    } finally {
      if (run.current === own) setChecking(false);
    }
  }, [api, isAr, onClear, onPaid, paymentId]);

  useEffect(() => {
    if (!canPay || !serviceOn('/api/billing/confirm')) return;
    void check();
    return () => { run.current += 1; };
  }, [canPay, check]);
  useEffect(() => () => { run.current += 1; }, []);

  if (!canPay || !serviceOn('/api/billing/confirm')) return null;
  const tone = payment?.status === 'paid' ? 'success' : payment?.status === 'failed' || error ? 'danger' : 'info';
  return <Notice tone={tone} action={!checking && (error || payment?.status === 'started') ? <PlanButton tone="secondary" onClick={() => void check()}>{t('Check payment again', 'إعادة التحقق من الدفع')}</PlanButton> : undefined}>
    {error || (payment?.status === 'paid' ? <>{t('Payment received. Your wallet has been topped up.', 'تم الدفع وشحن المحفظة.')} <bdi>{centsMoney(Math.round(Number(payment.net_sar) * 100), isAr)}</bdi> {t('before VAT. The tax invoice will be issued and shown under Statements.', 'قبل الضريبة. ستصدر الفاتورة الضريبية وتظهر في كشوف الحساب.')}</>
      : payment?.status === 'failed' ? t('The payment did not go through. Nothing was charged.', 'لم تتم عملية الدفع، ولم يُخصم شيء.')
        : checking ? t('Checking your payment. This can take up to a minute…', 'جارٍ التحقق من الدفع. قد يستغرق ذلك دقيقة…') : t('The payment is not confirmed yet. Check again shortly; nothing more has been charged.', 'لم يتأكد الدفع بعد. أعد التحقق بعد قليل؛ لم يُخصم شيء إضافي.'))}
  </Notice>;
}
