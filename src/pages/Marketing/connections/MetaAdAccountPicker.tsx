import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { chooseMetaAdAccount, listMetaAdAccounts, type MetaAdAccountList, type MetaAdAccountOption } from './client';

/**
 * B7: the client chooses the Meta ad account Wassel runs its campaigns on. The list was read from Meta at the
 * client's last Meta login; choosing registers that account as the company's own (client_owned). Shown only
 * while /api/connect/ad-accounts is served (switch `metaAdAccountPickerEnabled`). Built to Meta's published
 * spec, not observed live.
 */

const STATUS: Record<MetaAdAccountOption['status'], [string, string]> = {
  active: ['نشط', 'Active'],
  disabled: ['موقوف من Meta', 'Disabled by Meta'],
  unsettled: ['عليه مبلغ غير مسدد', 'Has an unpaid balance'],
  review: ['قيد مراجعة Meta', 'Under Meta review'],
  grace: ['في مهلة سداد', 'In a payment grace period'],
  closing: ['قيد الإغلاق', 'Closing'],
  closed: ['مغلق', 'Closed'],
  unknown: ['حالته غير معروفة', 'Status unknown'],
};

const CHOOSE_ERRORS: Record<string, [string, string]> = {
  account_not_active: ['لم يُختر الحساب: Meta لا تسمح بتشغيل إعلانات عليه الآن. اختر حساباً نشطاً.', 'The account was not chosen: Meta does not allow ads on it right now. Choose an active account.'],
  business_not_connected: ['لم يُختر الحساب: ربط Meta انتهى أو يحتاج إعادة ربط. أعد ربط Meta ثم اختر الحساب.', 'The account was not chosen: the Meta connection ended or needs reconnecting. Reconnect Meta, then choose the account.'],
  managed_account_present: ['لم يُختر الحساب: شركتك تستخدم حساب إعلانات تديره وصل. تواصل مع وصل لتغييره.', 'The account was not chosen: your company uses an ad account Wassel manages. Contact Wassel to change it.'],
  choice_not_found: ['لم يُختر الحساب: القائمة تغيّرت. حدّث القائمة واختر مرة أخرى.', 'The account was not chosen: the list changed. Refresh it and choose again.'],
};

const SEARCH_FROM = 8;

export default function MetaAdAccountPicker({ ar, canManage }: { ar: boolean; canManage: boolean }) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const [list, setList] = useState<MetaAdAccountList | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [chooseError, setChooseError] = useState<{ message: string; attempt: number } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList(await listMetaAdAccounts());
      setFailed(0);
    } catch (error) {
      setFailed(attempt => attempt + 1);
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const accounts = list?.accounts ?? [];
  const chosen = accounts.find(account => account.chosen) ?? null;
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return accounts;
    return accounts.filter(account => `${account.accountName} ${account.businessName} ${account.accountNumber}`.toLowerCase().includes(term));
  }, [accounts, query]);
  const sharedName = (account: MetaAdAccountOption) => accounts.filter(other => other.accountName === account.accountName).length > 1;

  async function choose(account: MetaAdAccountOption) {
    setBusy(account.id);
    setChooseError(null);
    setSaved(null);
    try {
      await chooseMetaAdAccount(account.id);
      setSaved(account.id);
      await load().catch(() => undefined);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      const [arabic, english] = CHOOSE_ERRORS[code] ?? ['لم يُختر الحساب: تعذر الوصول إلى الخادم. لم يتغير حساب حملاتك؛ أعد المحاولة.', 'The account was not chosen: the server could not be reached. Your campaign account did not change; try again.'];
      setChooseError(previous => ({ message: text(arabic, english), attempt: (previous?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(null);
    }
  }

  function reason(account: MetaAdAccountOption): string | undefined {
    if (!canManage) return text('اختيار الحساب لمن يملك صلاحية «إدارة الحسابات المتصلة».', 'Choosing an account needs the “manage connected accounts” permission.');
    if (list?.managedPresent) return text('شركتك تستخدم حساباً تديره وصل.', 'Your company uses an account Wassel manages.');
    if (account.status !== 'active') return text('Meta لا تسمح بتشغيل إعلانات على هذا الحساب الآن.', 'Meta does not allow ads on this account right now.');
    if (busy) return text('ننتظر اكتمال الاختيار السابق.', 'Waiting for the previous choice to finish.');
    return undefined;
  }

  return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" aria-labelledby="meta-ad-account-picker" dir={ar ? 'rtl' : 'ltr'}>
    <h2 id="meta-ad-account-picker" className="text-xl font-bold text-charcoal">{text('حساب الإعلانات في Meta', 'Meta ad account')}</h2>
    <p className="mt-1 text-base leading-7 text-chocolate">{text('اختر حساب الإعلانات الذي تشغّل وصل حملاتك عليه. الحساب يبقى ملك شركتك، ولا يبدأ الاختيار أي إنفاق.', 'Choose the ad account Wassel runs your campaigns on. The account stays your company’s, and choosing it starts no spending.')}</p>
    {chosen && <p className="mt-3 rounded-xl bg-[#E2ECDF] p-3 text-base text-[#2F5634]" role="status">
      {text('حملاتك تعمل على: ', 'Your campaigns run on: ')}<bdi className="font-bold">{chosen.accountName}</bdi>
      {chosen.chosenHealth && chosen.chosenHealth !== 'connected' && <> · {text('يحتاج إعادة ربط Meta', 'Needs Meta reconnected')}</>}
    </p>}
    {list?.managedPresent && <p className="mt-3 rounded-xl bg-cream p-3 text-base text-charcoal">{text('شركتك تستخدم حساب إعلانات تديره وصل، فالحملات تعمل عليه. لتغيير ذلك تواصل مع وصل.', 'Your company uses an ad account Wassel manages, so campaigns run there. Contact Wassel to change this.')}</p>}
    {chooseError && <div className="mt-3"><FailureBanner message={chooseError.message} attempt={chooseError.attempt} onClose={() => setChooseError(null)} /></div>}

    {loading && !list && <div className="mt-4"><LoadingShapes variant="list" rows={3} label={text('جارٍ تحميل حسابات الإعلانات', 'Loading ad accounts')} /></div>}
    {!loading && failed > 0 && !list && <div className="mt-4">
      <FailureBanner placement="in-place" attempt={failed} message={text('تعذر تحميل حسابات الإعلانات. لم يتغير شيء؛ أعد المحاولة.', 'The ad accounts could not be loaded. Nothing changed; try again.')} onRetry={load} />
    </div>}
    {list && accounts.length === 0 && <div className="mt-4">
      <EmptyState message={text('تظهر هنا حسابات الإعلانات في محافظ أعمالك بعد ربط Meta. إن ربطت Meta ولم يظهر شيء، فأعد الربط واختر محفظة الأعمال وحساب الإعلانات في نافذة Meta.', 'The ad accounts in your business portfolios appear here after you connect Meta. If you connected and nothing shows, reconnect and select your business portfolio and ad account in Meta’s window.')} />
    </div>}

    {accounts.length >= SEARCH_FROM && <label className="mt-4 flex min-h-11 items-center gap-2 rounded-xl border border-[rgba(107,66,38,0.30)] bg-white px-3">
      <Search size={20} aria-hidden="true" className="text-[#B8734F]" />
      <span className="sr-only">{text('ابحث في حسابات الإعلانات', 'Search ad accounts')}</span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} className="min-h-11 w-full bg-transparent text-base text-charcoal outline-none" placeholder={text('اسم الحساب أو محفظة الأعمال', 'Account or portfolio name')} />
    </label>}
    {accounts.length >= SEARCH_FROM && query && <p className="mt-2 text-sm text-chocolate" role="status"><bdi>{visible.length}</bdi> {text('من', 'of')} <bdi>{accounts.length}</bdi></p>}

    {visible.length > 0 && <ul className="mt-4 space-y-3" aria-label={text('حسابات الإعلانات المتاحة', 'Available ad accounts')}>
      {visible.map(account => {
        const disabledReason = account.chosen ? undefined : reason(account);
        return <li key={account.id} className={`rounded-xl border p-4 ${account.chosen ? 'border-[#B8734F] bg-cream' : 'border-[rgba(107,66,38,0.14)] bg-white'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-charcoal"><bdi>{account.accountName}</bdi></h3>
              <p className="mt-1 text-sm text-chocolate">
                <bdi>{account.businessName}</bdi> · {account.relation === 'owned' ? text('تملكه محفظة الأعمال', 'Owned by the portfolio') : text('مشارك مع محفظة الأعمال', 'Shared with the portfolio')}
                {account.currency && <> · <bdi>{account.currency}</bdi></>}
                {sharedName(account) && <> · {text('رقم الحساب', 'Account number')} <bdi>{account.accountNumber}</bdi></>}
              </p>
              <p className="mt-1 text-sm text-chocolate">{account.hasFundingSource
                ? text('طريقة الدفع مضافة في Meta', 'A payment method is added in Meta')
                : text('لا توجد طريقة دفع في Meta بعد: لن تُعرض الإعلانات حتى تُضاف', 'No payment method in Meta yet: ads will not show until one is added')}</p>
            </div>
            <span className={`inline-flex min-h-7 items-center rounded-full px-3 text-sm font-bold ${account.status === 'active' ? 'bg-[#E2ECDF] text-[#2F5634]' : 'bg-[#F6DED8] text-[#8E2F22]'}`}>{text(...STATUS[account.status])}</span>
          </div>
          {account.chosen
            ? <p className="mt-3 inline-flex items-center gap-2 text-base font-bold text-chocolate"><Check size={20} aria-hidden="true" className="text-[#B8734F]" />{text('الحساب المستخدم لحملاتك', 'The account your campaigns use')}</p>
            : <div className="mt-3">
              <Button tone="secondary" busy={busy === account.id} disabled={Boolean(disabledReason)} disabledReason={disabledReason}
                result={saved === account.id ? 'saved' : undefined} onClick={() => void choose(account)}>
                {chosen ? text('تشغيل الحملات على هذا الحساب بدلاً منه', 'Run campaigns on this account instead') : text('تشغيل الحملات على هذا الحساب', 'Run campaigns on this account')}
              </Button>
            </div>}
        </li>;
      })}
    </ul>}
    {accounts.length > 0 && <p className="mt-4 text-sm leading-6 text-chocolate">{text('تعمل الحملات على حساب واحد في كل مرة. عند اختيار حساب آخر يتوقف استخدام الحساب السابق، ويمكنك العودة إليه من هذه القائمة.', 'Campaigns run on one account at a time. Choosing another stops using the earlier one, and you can return to it from this list.')}</p>}
  </section>;
}
