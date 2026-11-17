import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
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
  stop_requested: ['طُلب إيقاف الدفع', 'Stop requested'],
};

export default function GoogleAdsBillingLink({ ar, api = googleAdsApi }: {
  ar: boolean;
  api?: Pick<GoogleAdsApi, 'billing' | 'billingLink' | 'billingSetup' | 'billingStop' | 'billingRecheck'>;
}) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const pair = (value: Pair | undefined) => value ? text(value[0], value[1]) : text('يحتاج مراجعة', 'Needs attention');
  const enabled = serviceOn('/api/google-ads');
  const canSetup = useHas('marketing', 'ads.wassel_billing_setup');
  const [view, setView] = useState<GoogleBillingView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'setup' | 'stop' | null>(null);
  const [notice, setNotice] = useState('');
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);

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

  async function run(action: 'billing_link' | 'billing_setup' | 'billing_stop' | 'billing_recheck') {
    setBusy(action);
    setError(null);
    setNotice('');
    try {
      if (action === 'billing_link') await api.billingLink();
      else if (action === 'billing_setup') await api.billingSetup();
      else if (action === 'billing_stop') await api.billingStop();
      else await api.billingRecheck();
      await load();
      // The result of a confirmed action is read out where it appears.
      if (action === 'billing_setup') setNotice(text('أُرسل إعداد الدفع إلى Google. راجع الحالة أعلاه.', 'Billing setup was sent to Google. Review the state above.'));
      if (action === 'billing_stop') setNotice(text('سُجّل إيقاف دفع وصل. راجع الخطوة التالية أعلاه.', 'The payment stop is recorded. Review the next step above.'));
    } catch (cause) { setError(cause); }
    finally { setBusy(null); }
  }

  if (!enabled || !canSetup || view?.enabled === false) return null;
  if (!view && !error) return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" role="status">{text('جارٍ قراءة ربط الدفع…', 'Reading billing setup…')}</section>;
  if (!view) return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" role="alert">{googleAdsErrorText(error, ar)}<button className="google-billing-button app-btn" onClick={() => void load()}>{text('إعادة المحاولة', 'Retry')}</button></section>;

  const state = view.billing ?? null;
  const linkStatus = state?.link_status ?? 'none';
  const billingStatus = state?.billing_status ?? 'none';
  const customerReady = view.customer?.connected === true;
  const payerMismatch = state?.detail?.includes('another payments account') === true;
  const inactiveApproved = state?.detail?.includes('not currently effective') === true;
  return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" aria-labelledby="google-wassel-billing" dir={ar ? 'rtl' : 'ltr'}>
    <h2 id="google-wassel-billing" className="text-xl font-bold text-charcoal">{text('الدفع لـ Google من وصل', 'Wassel pays for Google ads')}</h2>
    <p className="mt-3 text-base text-charcoal">{text('الربط بمدير وصل: ', 'Linked to Wassel’s manager: ')}<strong>{pair(LINK_STATES[linkStatus])}</strong></p>
    <p className="mt-2 text-base text-charcoal">{text('تدفع وصل لـ Google: ', 'Wassel pays Google: ')}<strong>{pair(BILLING_STATES[billingStatus])}</strong></p>
    <details className="mt-3 text-sm text-chocolate"><summary>{text('تفاصيل المدير', 'Manager details')}</summary><p>{text('مدير وصل: ', 'Wassel manager: ')}<bdi>{view.manager_id_dashed ?? '—'}</bdi></p></details>
    <div className="mt-3 text-sm text-chocolate">
      {billingStatus === 'stop_requested'
        ? <p>{text('الخطوة التالية: أنهِ إعداد الدفع النشط من إعدادات الفوترة في Google Ads أو عبر دعم Google. لا تتيح وصل تشغيل أي حملة بعد طلب الإيقاف.', 'Next step: end the active billing setup in Google Ads billing settings or through Google support. Wassel blocks every turn-on after a stop request.')}</p>
        : state?.wassel_payer === true
          ? <p>{text('وصل هي الجهة الدافعة؛ يمكن تشغيل الحملات', 'Wassel is the payer; campaigns can be turned on')}</p>
          : <>
            <p>{linkStatus === 'none' ? text('الخطوة التالية: اربط الحساب بمدير وصل، ثم تحقق من الحالة.', 'Next step: link the account to Wassel’s manager, then check its state.')
              : linkStatus === 'pending' ? text('الخطوة التالية: اقبل دعوة المدير ثم اضغط «تحقق مرة أخرى». لا يصبح الربط نشطاً إلا بعد قراءة Google للحالة.', 'Next step: accept the manager invitation, then choose “Check again”. The link becomes active only after Google reads it back.')
                : linkStatus === 'refused' ? text('رفضت Google ربط المدير. راجع الدعوة والوصول في Google Ads؛ لا ترسل وصل دعوة أخرى تلقائياً.', 'Google refused the manager link. Review the invitation and access in Google Ads; Wassel does not automatically invite again.')
                  : linkStatus === 'inactive' ? text('ربط المدير غير نشط. راجع حالته في Google Ads أو تواصل مع الدعم.', 'The manager link is inactive. Review it in Google Ads or contact support.')
                    : linkStatus === 'failed' ? text('حالة الربط تحتاج مراجعة في Google Ads. اضغط «تحقق مرة أخرى» أو تواصل مع الدعم.', 'The link state needs review in Google Ads. Check again or contact support.')
                      : ['none', 'failed', 'cancelled'].includes(billingStatus) ? text('الخطوة التالية: أكمل إعداد الدفع ثم تحقق منه قبل تشغيل أي حملة.', 'Next step: complete billing setup and check it before turning on any campaign.')
                        : text('تحقق من حالة إعداد الدفع قبل تشغيل أي حملة.', 'Check the billing setup state before turning on any campaign.')}</p>
            {linkStatus === 'active' && billingStatus === 'pending' && <p>{text('إعداد الدفع بانتظار موافقة Google. اضغط «تحقق مرة أخرى» لاحقاً؛ لا يمكن تشغيل الحملات قبل الاعتماد.', 'The billing setup is waiting for Google approval. Check again later; campaigns cannot turn on before approval.')}</p>}
            {billingStatus === 'approved_held' && <p>{text('الموافقة معلّقة ولا تجعل وصل الجهة الدافعة بعد. راجع إعدادات الفوترة في Google Ads.', 'Approval is held and does not make Wassel the payer yet. Review Google Ads billing settings.')}</p>}
            {payerMismatch && <p>{text('حساب Google مسدد عبر حساب دفع آخر، وليس حساب وصل المختار. راجع إعدادات الفوترة في Google Ads قبل التشغيل.', 'This Google account is billed to another payments account, not Wassel’s selected account. Review Google Ads billing settings before turn-on.')}</p>}
            {inactiveApproved && <p>{text('إعداد وصل معتمد لكنه ليس ساري المفعول الآن. راجع تاريخ البداية أو الانتهاء في Google Ads.', 'Wassel’s setup is approved but not currently effective. Review its start or end date in Google Ads.')}</p>}
          </>}
    </div>
    {!customerReady && billingStatus !== 'stop_requested' && <p className="mt-3 text-sm text-chocolate">{text('اختر حساب Google Ads متصلاً أعلاه قبل إعداد الدفع.', 'Choose a connected Google Ads account above before billing setup.')}</p>}
    {state?.detail && !payerMismatch && !inactiveApproved && billingStatus !== 'stop_requested' && <p className="mt-3 text-sm text-chocolate">{text('تحتاج Google مراجعة لهذه الحالة قبل التشغيل.', 'Google needs this state reviewed before a campaign can turn on.')}</p>}
    {notice && <p ref={noticeRef} tabIndex={-1} role="status" className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]">{notice}</p>}
    {error ? <p className="mt-3 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">{googleAdsErrorText(error, ar)}</p> : null}
    <div className="google-billing-actions mt-4 flex flex-wrap gap-2">
      {customerReady && !['active', 'refused', 'inactive'].includes(linkStatus) && <Button className="google-billing-button" tone="secondary" busy={busy === 'billing_link'} disabled={Boolean(busy)} onClick={() => void run('billing_link')}>
        {text('الربط بوصل', 'Link to Wassel')}
      </Button>}
      {customerReady && linkStatus === 'active' && ['none', 'failed', 'cancelled'].includes(billingStatus) && <Button className="google-billing-button" tone="secondary" busy={busy === 'billing_setup'} disabled={Boolean(busy)} onClick={() => setConfirm('setup')}>
        {text('اجعل وصل الجهة الدافعة', 'Make Wassel the payer')}
      </Button>}
      {customerReady && <Button className="google-billing-button" tone="quiet" busy={busy === 'billing_recheck'} disabled={Boolean(busy)} onClick={() => void run('billing_recheck')}>
        <RefreshCw size={16} aria-hidden="true" />{text('تحقق مرة أخرى', 'Check again')}
      </Button>}
      {view.customer && !['none', 'cancelled', 'stop_requested'].includes(billingStatus) && <Button className="google-billing-button" tone="quiet" busy={busy === 'billing_stop'} disabled={Boolean(busy)} onClick={() => setConfirm('stop')}>
        {text('إيقاف دفع وصل', 'Stop Wassel paying')}
      </Button>}
    </div>
    <ConfirmAction open={confirm === 'setup'} title={text('تأكيد جعل وصل الجهة الدافعة', 'Confirm Wassel as payer')}
      consequence={text('ستدفع وصل لكل ما في حساب Google Ads هذا. لا تنشئ أو تشغّل حملات مباشرة في Google؛ الحملات خارج وصل غير مسموحة.', "Wassel will pay for everything in this Google Ads account. Don't create or run campaigns directly in Google; campaigns outside Wassel are not allowed.")}
      actionLabel={text('اجعل وصل الجهة الدافعة', 'Make Wassel the payer')}
      onClose={() => setConfirm(null)} onConfirm={() => run('billing_setup')} />
    <ConfirmAction open={confirm === 'stop'} title={text('تأكيد إيقاف دفع وصل', 'Confirm stopping Wassel payment')}
      consequence={text('توقف وصل حملاتها وأي حملات خارجها الآن. إذا كان الدفع نشطاً بالفعل، أنهِ إعداد الدفع من إعدادات الفوترة في Google Ads. يبقى الإنفاق الذي حدث بالفعل.', 'Wassel pauses its campaigns and any outside campaigns now. If billing is already active, end it in Google Ads billing settings. Spend that already happened stays.')}
      actionLabel={text('إيقاف دفع وصل', 'Stop Wassel paying')}
      onClose={() => setConfirm(null)} onConfirm={() => run('billing_stop')} />
  </section>;
}
