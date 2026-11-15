import { useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { chooseGoogleAdsAccount, listGoogleAdsAccounts, PickerRequestError, type GoogleAdsAccountOption } from './client';

/**
 * B13: the client chooses the one Google Ads account Wassel runs campaigns on (B14/B18 read the choice). The list
 * was read from Google at the client's Google login; choosing records it and starts no spending. Manager
 * accounts are shown but cannot be chosen: campaigns run on a client account. Shown only while
 * /api/connect/google-ads-account is served (Connect and Google Ads on) and the plan has paid ads. Built to
 * Google's published spec, not observed live.
 */

type Pair = [string, string];

const FAILURES: Record<string, Pair> = {
  manager_account: ['لم يُختر الحساب: هذا حساب مدير، والحملات تعمل على حساب عميل. اختر حساباً آخر.', 'The account was not chosen: this is a manager account, and campaigns run on a client account. Choose another account.'],
  account_unreadable: ['لم يُختر الحساب: لم تشارك Google تفاصيل هذا الحساب. أعد الربط، أو تواصل مع وصل إذا تكرر ذلك.', 'The account was not chosen: Google did not share this account’s details. Reconnect, or contact Wassel if this continues.'],
  not_connected: ['لم يُختر الحساب: ربطه بـ Google يحتاج إعادة ربط. أعد ربط Google ثم اختر الحساب.', 'The account was not chosen: its Google connection needs reconnecting. Reconnect Google, then choose the account.'],
  choice_not_found: ['لم يُختر الحساب: القائمة تغيّرت منذ فتحها. حدّث القائمة واختر مرة أخرى.', 'The account was not chosen: the list changed since it opened. Refresh it and choose again.'],
  campaigns_active: ['لم يتغير الحساب: حملات Google ما زالت تعمل أو بقي من ميزانيتها. أوقفها أولاً ثم غيّر الحساب.', 'The account did not change: Google campaigns are still running or have budget left. Pause them first, then switch.'],
  MODULE_NOT_IN_PLAN: ['الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.'],
};
const GENERIC: Pair = ['لم يُحفظ الاختيار: تعذر الوصول إلى الخادم. لم يتغير شيء؛ أعد المحاولة.', 'The choice was not saved: the server could not be reached. Nothing changed; try again.'];
const FOLD_AFTER = 5;

export default function GoogleAdsAccountChoice({ ar, canManage, onReconnect, onChanged }: {
  ar: boolean;
  canManage: boolean;
  /** Starts the Google login again (startConnection('google_ads')). */
  onReconnect: () => void;
  onChanged?: () => void;
}) {
  const text = useCallback((arabic: string, english: string) => ar ? arabic : english, [ar]);
  const pair = (value: Pair) => text(value[0], value[1]);
  const [accounts, setAccounts] = useState<GoogleAdsAccountOption[] | null>(null);
  const [loadError, setLoadError] = useState<{ status: number; code: string; attempt: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ code: string; attempt: number } | null>(null);
  const [notice, setNotice] = useState('');
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setAccounts(await listGoogleAdsAccounts());
      setLoadError(null);
    } catch (error) {
      const refused = error instanceof PickerRequestError ? error : new PickerRequestError(0, 'network');
      setLoadError(previous => ({ status: refused.status, code: refused.code, attempt: (previous?.attempt ?? 0) + 1 }));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function choose(account: GoogleAdsAccountOption) {
    setBusy(account.id);
    setFailure(null);
    setNotice('');
    try {
      await chooseGoogleAdsAccount(account.id);
      await load();
      onChanged?.();
      setNotice(text(`حملات Google تعمل الآن على ${account.displayName}`, `Google campaigns now run on ${account.displayName}`));
    } catch (error) {
      const refused = error instanceof PickerRequestError ? error : new PickerRequestError(0, 'network');
      setFailure(previous => ({ code: refused.code, attempt: (previous?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(null);
    }
  }

  const chosen = accounts?.find(account => account.chosen) ?? null;
  const visible = accounts && (showAll || accounts.length <= FOLD_AFTER) ? accounts : accounts?.slice(0, FOLD_AFTER) ?? [];
  const reason = (account: GoogleAdsAccountOption): string | undefined => {
    if (!canManage || busy) return undefined;
    if (account.manager) return text('حساب مدير: لا تعمل عليه الحملات.', 'Manager account: campaigns do not run on it.');
    if (!account.readable) return text('لم تشارك Google تفاصيل هذا الحساب. أعد الربط، أو تواصل مع وصل إذا تكرر ذلك.', 'Google did not share this account’s details. Reconnect, or contact Wassel if this continues.');
    if (!account.connected) return text('يحتاج إعادة ربط Google.', 'Needs Google reconnected.');
    return undefined;
  };
  const loadMessage = loadError?.status === 403
    ? loadError.code === 'MODULE_NOT_IN_PLAN'
      ? text('الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.')
      : text('لا تملك صلاحية هنا. يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار.', 'You do not have access here. The workspace manager gives access in the roles settings.')
    : text('تعذر تحميل حسابات Google Ads. لم يتغير شيء؛ أعد المحاولة.', 'The Google Ads accounts could not be loaded. Nothing changed; try again.');

  return <section id="google-ads-account-choice" className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" aria-labelledby="google-ads-account-choice-title" dir={ar ? 'rtl' : 'ltr'}>
    <h2 id="google-ads-account-choice-title" className="text-xl font-bold text-charcoal">{text('حملاتك في Google', 'Your Google campaigns')}</h2>
    <p className="mt-1 text-base leading-7 text-chocolate">{text('اختر حساب Google Ads الذي تشغّل وصل حملاتك عليه. يبقى الحساب ملك شركتك، ولا يبدأ الاختيار أي إنفاق.', 'Choose the Google Ads account Wassel runs your campaigns on. It stays your company’s, and choosing it starts no spending.')}</p>
    {chosen && <p className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]">{text('حملات Google تعمل على: ', 'Google campaigns run on: ')}<bdi className="font-bold">{chosen.displayName}</bdi></p>}
    {!canManage && <p className="mt-3 text-base text-chocolate">{text('اختيار الحساب لمن يملك صلاحية «إدارة الحسابات المتصلة» في التسويق. اطلبها من مسؤول مساحة العمل.', 'Choosing the account needs the Marketing “manage connected accounts” permission. Ask your workspace administrator.')}</p>}
    {notice && <p className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]" role="status">{notice}</p>}
    {failure && <div className="mt-3"><FailureBanner message={pair(FAILURES[failure.code] ?? GENERIC)} attempt={failure.attempt} onClose={() => setFailure(null)}
      {...(failure.code === 'account_unreadable' || failure.code === 'not_connected'
        ? { retryLabel: text('إعادة ربط Google', 'Reconnect Google'), onRetry: onReconnect }
        : { retryLabel: text('تحديث القائمة', 'Refresh list'), onRetry: async () => { await load(); setFailure(null); } })} /></div>}

    {!accounts && !loadError && <div className="mt-4"><LoadingShapes variant="list" rows={2} label={text('جارٍ تحميل حسابات Google Ads', 'Loading Google Ads accounts')} /></div>}
    {!accounts && loadError && <div className="mt-4">
      {loadError.status === 403
        ? <p className="rounded-xl bg-cream p-4 text-base text-charcoal">{loadMessage}</p>
        : <FailureBanner placement="in-place" attempt={loadError.attempt} message={loadMessage} onRetry={load} />}
    </div>}
    {accounts && accounts.length === 0 && <div className="mt-4">
      <EmptyState message={text('لا توجد حسابات Google Ads من ربط Google. أعد ربط Google بتسجيل دخول يملك الوصول إلى حساب شركتك.', 'No Google Ads accounts came from the Google connection. Reconnect Google with a login that can open your company’s account.')} />
      {canManage && <Button tone="secondary" className="mt-2" onClick={onReconnect}>{text('إعادة ربط Google', 'Reconnect Google')}</Button>}
    </div>}
    {accounts && accounts.some(account => !account.connected) && <div className="mt-3 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">
      <p>{text('ربط Google يحتاج إعادة ربط قبل اختيار حساب أو تشغيل أي حملة.', 'The Google connection needs reconnecting before an account can be chosen or any campaign can run.')}</p>
      {canManage && <Button tone="secondary" className="mt-2" onClick={onReconnect}>{text('إعادة ربط Google', 'Reconnect Google')}</Button>}
    </div>}
    {accounts && accounts.length > 0 && <ul className="mt-4 space-y-3" aria-label={text('حسابات Google Ads المتاحة', 'Available Google Ads accounts')}>
      {visible.map(account => <li key={account.id} className={`rounded-2xl border p-4 ${account.chosen ? 'border-[#B8734F] bg-cream' : 'border-[rgba(107,66,38,0.14)] bg-white'}`}>
        <h3 className="text-base font-bold text-charcoal"><bdi>{account.displayName}</bdi></h3>
        <p className="mt-1 text-sm text-chocolate">
          {account.manager ? text('حساب مدير، لا تعمل عليه الحملات', 'Manager account, not usable for campaigns') : text('حساب إعلانات', 'Advertising account')}
          {account.currency && <> · {text('العملة', 'Currency')} <bdi>{account.currency}</bdi></>}
        </p>
        {account.chosen
          ? <p className="mt-3 inline-flex items-center gap-2 text-base font-bold text-chocolate"><Check size={20} aria-hidden="true" className="text-[#B8734F]" />{text('الحساب المستخدم لحملات Google', 'The account your Google campaigns use')}</p>
          : <div className="mt-3">
            <Button tone="secondary" busy={busy === account.id}
              disabled={!canManage || Boolean(busy) || account.manager || !account.readable || !account.connected}
              disabledReason={reason(account)} onClick={() => void choose(account)}>
              {text('استخدم هذا الحساب لحملاتك', 'Use this account for campaigns')}
            </Button>
          </div>}
      </li>)}
    </ul>}
    {accounts && accounts.length > FOLD_AFTER && !showAll && <Button tone="quiet" className="mt-3" onClick={() => setShowAll(true)}>
      {text('عرض كل الحسابات', 'Show all')} <bdi>{accounts.length}</bdi>
    </Button>}
  </section>;
}
