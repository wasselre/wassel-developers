import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { formatDate } from '@/components/ui/standard/dates';
import {
  linkedinAdsApi, type LinkedinAccountsView, type LinkedinAdsApi, type LinkedinBillingAdminView,
} from '@/lib/linkedinAds/client';
import { linkedinAdsErrorText } from '@/lib/linkedinAds/errors';

/**
 * B24: the client chooses the LinkedIn ad account Wassel runs campaigns on (with campaigns on), then makes Wassel's
 * member its billing admin in LinkedIn's own Campaign Manager (LinkedIn documents no API for that step; guide
 * switch). "Check again" reads the account's users back from LinkedIn, also after a stop, to confirm the removal.
 * Built to LinkedIn's published spec, not observed live.
 */
type Pair = [string, string];

export const SECTION_ID = 'linkedin-ads-billing-admin';

/** The Riyadh calendar day (YYYY-MM-DD) of a timestamp, as formatDate expects. */
function riyadhDay(timestamp: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp));
}

const STATES: Record<string, Pair> = {
  unknown: ['لم يُتحقق بعد', 'Not checked yet'],
  not_wassel: ['وصل ليست مسؤولة الفوترة بعد', "Wassel isn't billing admin yet"],
  wassel: ['وصل هي مسؤولة الفوترة', 'Wassel is billing admin'],
  unreadable: ['تعذرت القراءة', 'Could not be read'],
  stop_requested: ['طُلب إيقاف دفع وصل', 'Stop requested'],
};

export default function LinkedInAdsBillingAdmin({ ar, canManage, onReconnect, reconnecting = false, api = linkedinAdsApi }: {
  ar: boolean;
  canManage: boolean;
  /** Starts the LinkedIn sign-in again, which now also asks for the advertising permissions. */
  onReconnect: () => void;
  reconnecting?: boolean;
  api?: Pick<LinkedinAdsApi, 'accounts' | 'billingAdmin' | 'chooseAccount' | 'checkBillingAdmin' | 'stopBilling'>;
}) {
  const text = useCallback((arabic: string, english: string) => ar ? arabic : english, [ar]);
  const enabled = serviceOn('/api/linkedin-ads');
  const canBilling = useHas('marketing', 'ads.linkedin_billing_admin');
  const [view, setView] = useState<LinkedinBillingAdminView | null>(null);
  const [accounts, setAccounts] = useState<LinkedinAccountsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [confirmStop, setConfirmStop] = useState(false);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const scrolled = useRef(false);

  const load = useCallback(async () => {
    try {
      const [nextView, nextAccounts] = await Promise.all([
        canBilling ? api.billingAdmin() : Promise.resolve(null),
        canManage ? api.accounts() : Promise.resolve(null),
      ]);
      setView(nextView);
      setAccounts(nextAccounts);
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api, canBilling, canManage]);

  useEffect(() => {
    if (!enabled || (!canBilling && !canManage)) return;
    void load();
  }, [enabled, canBilling, canManage, load]);
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);
  // Links from the campaigns screen land here (/m/connections#linkedin-ads-billing-admin).
  useEffect(() => {
    if (scrolled.current || (!view && !accounts) || typeof window === 'undefined' || window.location.hash !== `#${SECTION_ID}`) return;
    scrolled.current = true;
    sectionRef.current?.scrollIntoView?.({ block: 'start' });
  }, [view, accounts]);

  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key);
    setError(null);
    setNotice('');
    try {
      await action();
      await load();
      setNotice(done);
    } catch (cause) { setError(cause); }
    finally { setBusy(null); }
  }

  if (!enabled || (!canBilling && !canManage)) return null;
  const guideOn = view?.enabled === true || accounts?.guide === true;
  const state = view?.billing_admin ?? null;
  const chosen = view?.account ?? null;
  const loading = !error && ((canBilling && !view) || (canManage && !accounts));
  const hasAccountStep = Boolean(canManage && accounts?.login);
  const hasBillingStep = Boolean(canBilling && view?.enabled && (chosen || state));
  // Nothing to show: no sign-in to choose with and no billing-admin record to check or stop.
  if (!loading && !error && !hasAccountStep && !hasBillingStep) return null;
  const status = state?.status ?? 'unknown';
  const stopped = status === 'stop_requested';
  const memberName = view?.wassel_member_name ?? text('عضو وصل', 'Wassel’s member');
  const billingHold = state?.serving_statuses.includes('BILLING_HOLD') === true;
  const steps = <ol className="mt-3 list-decimal space-y-2 ps-6 text-base leading-7 text-charcoal">
    <li>{text('افتح حسابك في Campaign Manager على لينكدإن، ثم «إعدادات الحساب» ثم «إدارة الوصول».', 'Open your account in LinkedIn Campaign Manager, then Account settings, then Manage access.')}</li>
    <li>{text(`أضف ${memberName} بدور «مدير الحساب». لا يمكن جعل أحد مسؤول الفوترة قبل أن يكون مدير حساب.`, `Add ${memberName} as Account manager. Someone must be an account manager before they can become billing admin.`)}</li>
    <li>{text(`غيّر دور ${memberName} إلى «مسؤول الفوترة». يحفظ لينكدإن التغيير تلقائياً، ويبقى لكل حساب مسؤول فوترة واحد فقط.`, `Change ${memberName}’s role to Billing admin. LinkedIn saves it automatically, and an account has only one billing admin.`)}</li>
    <li>{text('ارجع هنا واضغط «تحقق مرة أخرى». يوقف لينكدإن الحساب للفوترة حتى تُدخل وصل بيانات الدفع، ولا يعمل أي إعلان قبل ذلك.', 'Come back here and choose “Check again”. LinkedIn holds the account for billing until Wassel enters its payment details, so no ad runs before then.')}</li>
  </ol>;

  return <section ref={sectionRef} id={SECTION_ID} className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" aria-labelledby="linkedin-ads-billing-admin-title" dir={ar ? 'rtl' : 'ltr'}>
    <h2 id="linkedin-ads-billing-admin-title" className="text-xl font-bold text-charcoal">{text('وصل تدفع لإعلانات لينكدإن', 'Wassel pays for LinkedIn ads')}</h2>
    <p className="mt-1 text-base leading-7 text-chocolate">{text('اختر حساب إعلانات لينكدإن، ثم اجعل وصل مسؤولة الفوترة فيه من أدوات لينكدإن. يبقى الحساب ملك شركتك، ولا يبدأ أي إنفاق.', 'Choose the LinkedIn ad account, then make Wassel its billing admin in LinkedIn’s own tools. The account stays your company’s, and nothing starts spending.')}</p>
    {notice && <p ref={noticeRef} tabIndex={-1} className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]" role="status">{notice}</p>}
    {error ? <div className="mt-3 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">
      <p>{linkedinAdsErrorText(error, ar)}</p>
      <Button tone="secondary" className="mt-2" onClick={() => void load()}>{text('إعادة المحاولة', 'Try again')}</Button>
    </div> : null}
    {loading && <div className="mt-4"><LoadingShapes variant="list" rows={2} label={text('جارٍ قراءة حساب لينكدإن', 'Reading the LinkedIn account')} /></div>}

    {hasAccountStep && accounts && <div className="mt-4">
      <h3 className="text-base font-bold text-charcoal">{text('1. حساب الإعلانات', '1. The ad account')}</h3>
      {!accounts.ads_scopes
        ? <div className="mt-2 rounded-xl bg-cream p-3 text-base text-charcoal">
          <p>{text('ربط لينكدإن الحالي يخص الصفحة فقط. أعد ربط لينكدإن ووافق على صلاحيات الإعلانات لتظهر حساباتك.', 'The current LinkedIn connection covers the Page only. Reconnect LinkedIn and allow the advertising permissions to list your ad accounts.')}</p>
          <Button tone="secondary" className="mt-2" busy={reconnecting} onClick={onReconnect}>{text('إعادة ربط لينكدإن', 'Reconnect LinkedIn')}</Button>
        </div>
        : accounts.accounts.length === 0
          ? <div className="mt-2">
            <EmptyState message={text('حسابك على لينكدإن ليس له دور في أي حساب إعلانات. أنشئ حساباً في Campaign Manager أو اطلب من مسؤوله إضافتك، ثم اضغط «تحقق مرة أخرى».', 'Your LinkedIn member has no role on any ad account. Create one in Campaign Manager, or ask its administrator to add you, then choose “Check again”.')} />
            <Button tone="secondary" className="mt-2" icon={<RefreshCw size={16} aria-hidden="true" />} busy={busy === 'reload'} disabled={Boolean(busy)}
              onClick={() => void run('reload', async () => undefined, text('تم التحقق من لينكدإن.', 'LinkedIn was checked.'))}>{text('تحقق مرة أخرى', 'Check again')}</Button>
          </div>
          : <ul className="mt-2 space-y-3" aria-label={text('حسابات إعلانات لينكدإن', 'LinkedIn ad accounts')}>
            {accounts.accounts.map(account => {
              const isChosen = chosen?.ad_account_id === account.ad_account_id;
              const why = account.test ? text('حساب اختبار: لا يعرض إعلانات.', 'Test account: it never shows ads.')
                : account.currency !== 'SAR' ? text('العملة ليست الريال السعودي.', 'The currency is not Saudi riyals.')
                  : account.status !== 'ACTIVE' ? text('الحساب غير نشط.', 'The account is not active.')
                    : !account.usable ? text('دورك في هذا الحساب لا يسمح بإنشاء الحملات.', 'Your role on this account cannot create campaigns.') : undefined;
              return <li key={account.ad_account_id} className={`rounded-2xl border p-4 ${isChosen ? 'border-[#B8734F] bg-cream' : 'border-[rgba(107,66,38,0.14)] bg-white'}`}>
                <p className="text-base font-bold text-charcoal"><bdi>{account.name}</bdi></p>
                {account.currency && <p className="mt-1 text-sm text-chocolate">{text('العملة', 'Currency')} <bdi>{account.currency}</bdi></p>}
                {isChosen
                  ? <p className="mt-2 inline-flex items-center gap-2 text-base font-bold text-chocolate"><Check size={20} aria-hidden="true" className="text-[#B8734F]" />{text('الحساب المستخدم لحملات لينكدإن', 'The account your LinkedIn campaigns use')}</p>
                  : <div className="mt-2"><Button tone="secondary" busy={busy === `choose:${account.ad_account_id}`} disabled={Boolean(busy) || !account.usable}
                    disabledReason={why} onClick={() => void run(`choose:${account.ad_account_id}`, () => api.chooseAccount(account.ad_account_id),
                      text(`حملات لينكدإن تعمل الآن على ${account.name}`, `LinkedIn campaigns now run on ${account.name}`))}>
                    {text('استخدم هذا الحساب لحملاتك', 'Use this account for campaigns')}
                  </Button></div>}
              </li>;
            })}
          </ul>}
    </div>}

    {guideOn && !canBilling && hasAccountStep && <div className="mt-5">
      <h3 className="text-base font-bold text-charcoal">{text('2. اجعل وصل مسؤولة الفوترة', '2. Make Wassel billing admin')}</h3>
      {steps}
      <p className="mt-3 rounded-xl bg-cream p-3 text-base text-charcoal">{text('اطلب ممن يدير الفوترة في مساحة العمل إكمال هذه الخطوة والتحقق منها.', 'Ask someone who manages billing in your workspace to finish this and check it.')}</p>
    </div>}

    {canBilling && view?.enabled && <div className="mt-5">
      <h3 className="text-base font-bold text-charcoal">{hasAccountStep ? text('2. اجعل وصل مسؤولة الفوترة', '2. Make Wassel billing admin') : text('اجعل وصل مسؤولة الفوترة', 'Make Wassel billing admin')}</h3>
      {!chosen && !state
        ? <p className="mt-2 text-base text-chocolate">{text('اختر حساب الإعلانات أولاً.', 'Choose the ad account first.')}</p>
        : <>
          {chosen && <p className="mt-2 text-base text-charcoal">{text('حساب الإعلانات: ', 'Ad account: ')}<bdi className="font-bold">{chosen.name}</bdi></p>}
          <p className="mt-1 text-base text-charcoal">{text('الحالة: ', 'Status: ')}<strong>{text(...(STATES[status] ?? STATES.unknown!))}</strong>
            {state?.checked_at && <span className="text-sm text-chocolate"> · {text('آخر تحقق ', 'Last checked ')}<bdi>{formatDate(riyadhDay(state.checked_at), new Date(), ar ? 'ar' : 'en')}</bdi></span>}</p>
          {!stopped && status !== 'wassel' && steps}
          {status === 'wassel' && !billingHold && <p className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]">{text('وصل مسؤولة الفوترة في هذا الحساب؛ يمكن تشغيل الحملات بعد الموافقة على الرسوم.', 'Wassel is billing admin on this account; campaigns can turn on once the fee is accepted.')}</p>}
          {status === 'wassel' && billingHold && <p className="mt-3 rounded-xl bg-cream p-3 text-base text-charcoal">{text('وصل مسؤولة الفوترة، ويوقف لينكدإن الحساب حتى تُدخل وصل بيانات الدفع. هذه خطوة وصل لا خطوتك؛ إذا بقي ذلك أكثر من يوم عمل فتواصل مع وصل، ثم اضغط «تحقق مرة أخرى».', 'Wassel is billing admin, and LinkedIn holds the account until Wassel enters its payment details. That is Wassel’s step, not yours; if it stays for more than a working day, contact Wassel, then choose “Check again”.')}</p>}
          {status === 'not_wassel' && state?.checked_at && <p className="mt-3 text-base text-chocolate">{text('لم يجد لينكدإن عضو وصل مسؤولاً للفوترة بعد. أكمل الخطوات ثم تحقق مرة أخرى.', 'LinkedIn does not list Wassel’s member as billing admin yet. Finish the steps, then check again.')}</p>}
          {status === 'unreadable' && <p className="mt-3 text-base text-chocolate">{text('تعذر قراءة أدوار الحساب من لينكدإن. أعد المحاولة؛ وإذا تكرر ذلك فأعد ربط لينكدإن.', 'The account’s roles could not be read from LinkedIn. Try again; if this continues, reconnect LinkedIn.')}</p>}
          {stopped && (state?.removed_confirmed_at
            ? <p className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]">{text('تم: لم تعد وصل مسؤولة الفوترة في هذا الحساب. أدخل وسيلة دفعك في Campaign Manager لتشغيل إعلاناتك بنفسك.', 'Done: Wassel is no longer billing admin on this account. Enter your own payment method in Campaign Manager to run ads yourself.')}</p>
            : <p className="mt-3 rounded-xl bg-cream p-3 text-base text-charcoal">{state?.last_read === 'wassel'
              ? text('ما زالت وصل مسؤولة الفوترة: أزلها من «إدارة الوصول» في Campaign Manager، ثم اضغط «تحقق مرة أخرى».', 'Wassel is still billing admin: remove Wassel in Manage access in Campaign Manager, then choose “Check again”.')
              : text('أوقفت وصل الدفع. أزل وصل من مسؤولية الفوترة في Campaign Manager، ثم اضغط «تحقق مرة أخرى» للتأكد. لا يمكن تشغيل حملة جديدة عبر وصل بعد الإيقاف.', 'Wassel has stopped paying. Remove Wassel as billing admin in Campaign Manager, then choose “Check again” to confirm. No new campaign can turn on through Wassel after a stop.')}</p>)}
          <div className="mt-4 flex flex-wrap gap-2">
            {chosen && <Button tone="secondary" icon={<RefreshCw size={16} aria-hidden="true" />} busy={busy === 'check'} disabled={Boolean(busy)}
              onClick={() => void run('check', () => api.checkBillingAdmin(), text('تم التحقق من لينكدإن.', 'LinkedIn was checked.'))}>
              {text('تحقق مرة أخرى', 'Check again')}
            </Button>}
            {view.can_stop && <Button tone="quiet" busy={busy === 'stop'} disabled={Boolean(busy)} onClick={() => setConfirmStop(true)}>
              {text('إيقاف دفع وصل', 'Stop Wassel paying')}
            </Button>}
          </div>
        </>}
    </div>}
    <ConfirmAction open={confirmStop} title={text('تأكيد إيقاف دفع وصل', 'Confirm stopping Wassel payment')}
      consequence={text('ستوقف وصل الآن حملاتها وأي حملة أخرى أنفقت في هذا الحساب، وتبدأ إنهاء حملاتها فيعود غير المستخدم إلى المحفظة بعد 24 ساعة. بعدها أزل وصل من مسؤولية الفوترة في Campaign Manager. لا يمكن تشغيل حملة جديدة عبر وصل بعد الإيقاف. يبقى ما أُنفق محسوباً.', 'Wassel now pauses its campaigns and any other campaign that spent in this account, and starts ending its campaigns, so unused wallet money returns after 24 hours. Then remove Wassel as billing admin in Campaign Manager. No new campaign can turn on through Wassel after a stop. Spend that already happened is still charged.')}
      actionLabel={text('إيقاف دفع وصل', 'Stop Wassel paying')}
      onClose={() => setConfirmStop(false)}
      onConfirm={() => run('stop', () => api.stopBilling(), text('سُجّل إيقاف دفع وصل. أزل وصل من مسؤولية الفوترة في Campaign Manager، ثم اضغط «تحقق مرة أخرى».', 'The payment stop is recorded. Remove Wassel as billing admin in Campaign Manager, then choose “Check again”.'))} />
  </section>;
}
