import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { googleAdsApi, type GoogleAdsApi, type GoogleBillingView } from '@/lib/googleAds/client';
import { googleAdsErrorText } from '@/lib/googleAds/errors';

type Pair = [string, string];
const LINK_STATES: Record<string, Pair> = {
  none: ['غير مربوط', 'Not linked'], pending: ['قيد الانتظار', 'Pending'], active: ['نشط', 'Active'],
  refused: ['مرفوض', 'Refused'], inactive: ['غير نشط', 'Inactive'], failed: ['يحتاج مراجعة', 'Needs attention'],
};
const BILLING_STATES: Record<string, Pair> = {
  none: ['غير مُعدّ', 'Not set up'], pending: ['بانتظار الموافقة', 'Pending approval'],
  approved_held: ['موافقة معلّقة', 'Approval held'], approved: ['معتمد', 'Approved'],
  cancelled: ['ملغى', 'Cancelled'], failed: ['يحتاج مراجعة', 'Needs attention'],
};

export default function GoogleAdsBillingLink({ ar, api = googleAdsApi }: {
  ar: boolean;
  api?: Pick<GoogleAdsApi, 'billing' | 'billingLink' | 'billingSetup' | 'billingRecheck'>;
}) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const pair = (value: Pair | undefined) => value ? text(value[0], value[1]) : text('يحتاج مراجعة', 'Needs attention');
  const enabled = serviceOn('/api/google-ads');
  const canSetup = useHas('marketing', 'ads.wassel_billing_setup');
  const [view, setView] = useState<GoogleBillingView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await api.billing();
      setView(next);
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api]);

  useEffect(() => {
    if (!enabled || !canSetup) { setView(null); return; }
    void load();
  }, [enabled, canSetup, load]);

  async function run(action: 'billing_link' | 'billing_setup' | 'billing_recheck') {
    setBusy(action);
    setError(null);
    try {
      if (action === 'billing_link') await api.billingLink();
      else if (action === 'billing_setup') await api.billingSetup();
      else await api.billingRecheck();
      await load();
    } catch (cause) { setError(cause); }
    finally { setBusy(null); }
  }

  if (!enabled || !canSetup || view?.enabled === false) return null;
  if (!view && !error) return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" role="status">{text('جارٍ قراءة ربط الدفع…', 'Reading billing setup…')}</section>;
  if (!view) return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" role="alert">{googleAdsErrorText(error, ar)}</section>;

  const state = view.billing ?? null;
  const linkStatus = state?.link_status ?? 'none';
  const billingStatus = state?.billing_status ?? 'none';
  const customerReady = view.customer?.connected === true;
  return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" aria-labelledby="google-wassel-billing" dir={ar ? 'rtl' : 'ltr'}>
    <h2 id="google-wassel-billing" className="text-xl font-bold text-charcoal">{text('الدفع لـ Google من وصل', 'Wassel pays for Google ads')}</h2>
    <p className="mt-1 text-sm text-chocolate">{text('مدير وصل: ', 'Wassel manager: ')}<bdi>{view.manager_id_dashed ?? '—'}</bdi></p>
    <p className="mt-3 text-base text-charcoal">{text('الربط بمدير وصل: ', 'Linked to Wassel’s manager: ')}<strong>{pair(LINK_STATES[linkStatus])}</strong></p>
    <p className="mt-2 text-base text-charcoal">{text('تدفع وصل لـ Google: ', 'Wassel pays Google: ')}<strong>{pair(BILLING_STATES[billingStatus])}</strong></p>
    {!customerReady && <p className="mt-3 text-sm text-chocolate">{text('اختر حساب Google Ads متصلاً أعلاه قبل إعداد الدفع.', 'Choose a connected Google Ads account above before billing setup.')}</p>}
    {state?.detail && <p className="mt-3 text-sm text-chocolate">{text('تحتاج Google مراجعة لهذه الحالة قبل التشغيل.', 'Google needs this state reviewed before a campaign can turn on.')}</p>}
    {error ? <p className="mt-3 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">{googleAdsErrorText(error, ar)}</p> : null}
    <div className="mt-4 flex flex-wrap gap-2">
      {customerReady && linkStatus !== 'active' && <Button tone="secondary" busy={busy === 'billing_link'} disabled={Boolean(busy)} onClick={() => void run('billing_link')}>
        {text('الربط بوصل', 'Link to Wassel')}
      </Button>}
      {customerReady && linkStatus === 'active' && !state?.wassel_payer && <Button tone="secondary" busy={busy === 'billing_setup'} disabled={Boolean(busy)} onClick={() => void run('billing_setup')}>
        {text('اجعل وصل الجهة الدافعة', 'Make Wassel the payer')}
      </Button>}
      {customerReady && <Button tone="quiet" busy={busy === 'billing_recheck'} disabled={Boolean(busy)} onClick={() => void run('billing_recheck')}>
        <RefreshCw size={16} aria-hidden="true" />{text('تحقق مرة أخرى', 'Check again')}
      </Button>}
    </div>
  </section>;
}
