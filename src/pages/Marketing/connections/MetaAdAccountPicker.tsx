import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, RefreshCw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { LoadingShapes } from '@/components/ui/standard/States';
import type { StatusTone } from '@/components/ui/standard/Chips';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import {
  chooseMetaAdAccount, chooseMetaIdentity, listMetaAdAccounts, PickerRequestError,
  type MetaAdAccountList, type MetaAdAccountOption, type MetaIdentityOption, type MetaSwitchBlocker,
} from './client';
import { AccountList, AccountRow, DetailsToggle } from './AccountRows';

/**
 * B7: the client chooses the Meta ad account, Facebook Page and Instagram account Wassel runs its campaigns with.
 * The lists were read from Meta at the client's last Meta login; choosing registers that account as the
 * company's own (client_owned). Shown only while /api/connect/ad-accounts is served (switch
 * `metaAdAccountPickerEnabled`) and the plan has paid ads. Built to Meta's published spec, not observed live.
 */

type Pair = [string, string];

/** UI 8: each status with its chip tone and what to do next. */
const STATUS: Record<MetaAdAccountOption['status'], { label: Pair; tone: StatusTone; next?: Pair }> = {
  active: { label: ['نشط', 'Active'], tone: 'success' },
  review: { label: ['قيد مراجعة Meta', 'Under Meta review'], tone: 'sand', next: ['انتظر حتى تنهي Meta المراجعة، ثم أعد ربط Meta لتحديث القائمة.', 'Wait for Meta to finish its review, then reconnect Meta to refresh the list.'] },
  grace: { label: ['في مهلة سداد', 'In a payment grace period'], tone: 'sand', next: ['سدّد المبلغ المستحق في مدير الإعلانات لدى Meta، ثم أعد ربط Meta.', 'Pay the amount due in Meta Ads Manager, then reconnect Meta.'] },
  unknown: { label: ['حالته غير معروفة', 'Status unknown'], tone: 'sand', next: ['أعد ربط Meta لقراءة حالة الحساب من جديد.', 'Reconnect Meta to read the account status again.'] },
  disabled: { label: ['موقوف من Meta', 'Disabled by Meta'], tone: 'danger', next: ['راجع سبب الإيقاف في مركز الحساب لدى Meta، أو اختر حساباً آخر.', 'Check why in Meta’s Account Quality, or choose another account.'] },
  unsettled: { label: ['عليه مبلغ غير مسدد', 'Has an unpaid balance'], tone: 'danger', next: ['سدّد المبلغ في مدير الإعلانات لدى Meta، ثم أعد ربط Meta.', 'Pay the balance in Meta Ads Manager, then reconnect Meta.'] },
  closing: { label: ['قيد الإغلاق', 'Closing'], tone: 'danger', next: ['اختر حساباً آخر.', 'Choose another account.'] },
  closed: { label: ['مغلق', 'Closed'], tone: 'danger', next: ['اختر حساباً آخر.', 'Choose another account.'] },
};

const CURRENCY: Record<string, Pair> = {
  SAR: ['ريال سعودي', 'Saudi riyal'], USD: ['دولار أمريكي', 'US dollar'], AED: ['درهم إماراتي', 'UAE dirham'],
  EUR: ['يورو', 'Euro'], GBP: ['جنيه إسترليني', 'Pound sterling'], KWD: ['دينار كويتي', 'Kuwaiti dinar'],
  QAR: ['ريال قطري', 'Qatari riyal'], BHD: ['دينار بحريني', 'Bahraini dinar'], OMR: ['ريال عماني', 'Omani rial'], EGP: ['جنيه مصري', 'Egyptian pound'],
};

const BLOCKER_STATE: Record<MetaSwitchBlocker['state'], Pair> = {
  active: ['تعمل الآن', 'running'],
  paused_with_budget: ['موقوفة مؤقتاً وبقي من ميزانيتها', 'paused with budget left'],
  creating: ['قيد الإنشاء', 'being created'],
};

const SEARCH_FROM = 8;
const healthy = (value: string | null | undefined) => value === null || value === undefined || value === 'connected';

export interface PickerSummary {
  /** Something is still to be chosen (ad account, or Page and Instagram account). */
  needsChoice: boolean;
  /** The list is empty, failed to load, or the chosen account's login needs reconnecting. */
  needsReconnect: boolean;
}

export default function MetaAdAccountPicker({
  ar, canManage, onReconnect, reconnecting = false, onChanged, onSummary, keepListsOpen = true,
}: {
  ar: boolean;
  canManage: boolean;
  /** Starts the Meta login again (startConnection('meta')). */
  onReconnect: () => void;
  reconnecting?: boolean;
  /** The connections list above changed (BW-9). */
  onChanged?: () => void;
  onSummary?: (summary: PickerSummary) => void;
  /**
   * Meta's reviewer must see both choice lists without opening anything (META-REVIEW-KEEP, 13 Dec 2026). After Meta
   * approves, make the default false: the lists then fold once both choices are made and fine, as Saad asked.
   */
  keepListsOpen?: boolean;
}) {
  const text = useCallback((arabic: string, english: string) => ar ? arabic : english, [ar]);
  const pair = (value: Pair) => text(value[0], value[1]);
  const undo = useOptionalUndo();
  const [list, setList] = useState<MetaAdAccountList | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ status: number; code: string; attempt: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ code: string; attempt: number; campaigns: MetaSwitchBlocker[] } | null>(null);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await listMetaAdAccounts();
      setList(next);
      setLoadError(null);
      return next;
    } catch (error) {
      const refused = error instanceof PickerRequestError ? error : new PickerRequestError(0, 'network');
      setLoadError(previous => ({ status: refused.status, code: refused.code, attempt: (previous?.attempt ?? 0) + 1 }));
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const accounts = useMemo(() => list?.accounts ?? [], [list]);
  const identities = list?.identities ?? [];
  const chosen = accounts.find(account => account.chosen) ?? null;
  const chosenNeedsReconnect = Boolean(chosen && (!healthy(chosen.chosenHealth) || !healthy(chosen.loginHealth)));
  const pages = identities.filter(identity => identity.kind === 'page');
  const instagramFor = (page: MetaIdentityOption) => identities.filter(identity => identity.kind === 'ig_account' && identity.pageKey === page.pageKey);
  const chosenPage = pages.find(page => page.chosen) ?? null;
  const chosenInstagram = identities.find(identity => identity.kind === 'ig_account' && identity.chosen) ?? null;
  const identityChosen = Boolean(chosenPage && chosenInstagram);
  // Folded at first once both choices are made and fine; open while something is to choose or to mend, so nobody misses it
  // (Saad, 13 Dec 2026). A choice keeps the lists open: what was pressed never folds away under the person's hands.
  const needsLook = Boolean(list && !list.managedPresent && (!chosen || !identityChosen || chosenNeedsReconnect || chosen.status !== 'active' || !chosen.hasFundingSource
    || !healthy(chosenPage!.health) || !healthy(chosenInstagram!.health)));
  const [unfolded, setUnfolded] = useState<boolean | null>(null);
  const open = keepListsOpen || (unfolded ?? needsLook);

  useEffect(() => {
    if (!onSummary) return;
    if (loadError && !list) { onSummary({ needsChoice: false, needsReconnect: true }); return; }
    if (!list) return;
    onSummary({
      needsChoice: !list.managedPresent && (!chosen || !identityChosen),
      needsReconnect: accounts.length === 0 || chosenNeedsReconnect,
    });
  }, [onSummary, list, loadError, chosen, identityChosen, accounts.length, chosenNeedsReconnect]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return accounts;
    return accounts.filter(account => `${account.accountName} ${account.businessName} ${account.accountNumber}`.toLowerCase().includes(term));
  }, [accounts, query]);
  const sharedName = (account: MetaAdAccountOption) => accounts.filter(other => other.accountName === account.accountName).length > 1;
  const currency = (code: string | null) => code ? (CURRENCY[code] ? pair(CURRENCY[code]!) : code) : null;

  async function after() {
    await load().catch(() => undefined);
    onChanged?.();
  }

  function fail(error: unknown) {
    const refused = error instanceof PickerRequestError ? error : new PickerRequestError(0, 'network');
    setFailure(previous => ({ code: refused.status === 403 && refused.code === 'request_failed' ? 'no_access' : refused.code, attempt: (previous?.attempt ?? 0) + 1, campaigns: refused.campaigns }));
  }

  async function choose(account: MetaAdAccountOption) {
    setUnfolded(true);
    const previous = chosen;
    setBusy(account.id);
    setFailure(null);
    setNotice('');
    try {
      await chooseMetaAdAccount(account.id);
      await after();
      const message = text(`حملاتك تعمل الآن على ${account.accountName}`, `Campaigns now run on ${account.accountName}`);
      if (previous && undo) {
        // W3 and P5.2: the switch happened; undo chooses the earlier account again.
        undo.show({ message, undo: async () => { await chooseMetaAdAccount(previous.id); await after(); } });
      } else {
        setNotice(message);
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  }

  async function chooseIdentity(page: MetaIdentityOption, instagram: MetaIdentityOption) {
    setUnfolded(true);
    const before = chosenPage && chosenInstagram ? [chosenPage, chosenInstagram] as const : null;
    setBusy(`${page.id}:${instagram.id}`);
    setFailure(null);
    setNotice('');
    try {
      await chooseMetaIdentity(page.id, instagram.id);
      await after();
      const message = text(`حملاتك تستخدم الآن صفحة ${page.name} وحساب ${instagram.name}`, `Campaigns now use the ${page.name} Page and ${instagram.name}`);
      if (before && undo) undo.show({ message, undo: async () => { await chooseMetaIdentity(before[0].id, before[1].id); await after(); } });
      else setNotice(message);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  }

  const failureView = (() => {
    if (!failure) return null;
    const reconnect = { retryLabel: text('إعادة ربط Meta', 'Reconnect Meta'), onRetry: onReconnect };
    const refresh = { retryLabel: text('تحديث القائمة', 'Refresh list'), onRetry: async () => { await load(); setFailure(null); } };
    const views: Record<string, { message: Pair; action?: typeof reconnect }> = {
      account_not_active: { message: ['لم يُختر الحساب: Meta لا تسمح بتشغيل إعلانات عليه الآن. اختر حساباً نشطاً.', 'The account was not chosen: Meta does not allow ads on it right now. Choose an active account.'], action: refresh },
      business_not_connected: { message: ['لم يُختر الحساب: ربط Meta انتهى أو يحتاج إعادة ربط. أعد ربط Meta ثم اختر الحساب.', 'The account was not chosen: the Meta connection ended or needs reconnecting. Reconnect Meta, then choose the account.'], action: reconnect },
      managed_row_protected: { message: ['لم يُختر الحساب: هذا الحساب تديره وصل لشركتك ولا يمكن ربطه كحساب خاص بالشركة. تواصل مع وصل.', 'The account was not chosen: Wassel manages this account for your company, so it cannot be added as your own. Contact Wassel.'] },
      managed_account_present: { message: ['لم يُختر الحساب: شركتك تستخدم حساب إعلانات تديره وصل. تواصل مع وصل لتغييره.', 'The account was not chosen: your company uses an ad account Wassel manages. Contact Wassel to change it.'] },
      choice_not_found: { message: ['لم يُختر الحساب: القائمة تغيّرت منذ فتحها. حدّث القائمة واختر مرة أخرى.', 'The account was not chosen: the list changed since it opened. Refresh it and choose again.'], action: refresh },
      campaigns_active: { message: ['لم يتغير الحساب: حملات على الحساب الحالي ما زالت تعمل أو بقي من ميزانيتها. أوقفها أولاً ثم غيّر الحساب.', 'The account did not change: campaigns on the current account are running or have budget left. Pause them first, then switch.'], action: refresh },
      page_not_found: { message: ['لم تُختر الصفحة: القائمة تغيّرت. حدّث القائمة واختر مرة أخرى.', 'The Page was not chosen: the list changed. Refresh it and choose again.'], action: refresh },
      instagram_not_linked: { message: ['لم يُختر الحساب: حساب إنستغرام هذا لم يعد مرتبطاً بالصفحة. أعد ربط Meta.', 'Not chosen: this Instagram account is no longer linked to the Page. Reconnect Meta.'], action: reconnect },
      no_access: { message: ['لا تملك صلاحية هنا. يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار.', 'You do not have access here. The workspace manager gives access in the roles settings.'] },
      MODULE_NOT_IN_PLAN: { message: ['الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.'] },
    };
    const view = views[failure.code] ?? { message: ['لم يُحفظ الاختيار: تعذر الوصول إلى الخادم. لم يتغير شيء؛ أعد المحاولة.', 'The choice was not saved: the server could not be reached. Nothing changed; try again.'] as Pair, action: refresh };
    return <div>
      <FailureBanner message={pair(view.message)} attempt={failure.attempt} onClose={() => setFailure(null)} {...(view.action ?? {})} />
      {failure.code === 'campaigns_active' && failure.campaigns.length > 0 && !(list?.blockers.length) && <BlockerList campaigns={failure.campaigns} text={text} />}
    </div>;
  })();

  const loadFailureMessage = loadError?.status === 403
    ? loadError.code === 'MODULE_NOT_IN_PLAN'
      ? text('الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.')
      : text('لا تملك صلاحية هنا. يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار.', 'You do not have access here. The workspace manager gives access in the roles settings.')
    : text('تعذر تحميل حسابات الإعلانات. لم يتغير شيء؛ أعد المحاولة.', 'The ad accounts could not be loaded. Nothing changed; try again.');

  // UI 9: reasons that apply to every card are said once, above the list.
  const listReason = !canManage
    ? text('اختيار الحسابات لمن يملك صلاحية «إدارة الحسابات المتصلة» في التسويق. اطلبها من مسؤول مساحة العمل.', 'Choosing accounts needs the Marketing “manage connected accounts” permission. Ask your workspace administrator.')
    : null;
  const locked = !canManage || Boolean(list?.managedPresent) || Boolean(busy);
  const blockers = list?.blockers ?? [];
  // UI minor 1 (W7): while campaigns would be stranded, switching is closed and the reason sits under each button.
  const switchBlocked = blockers.length > 0;
  const switchReason = text('أوقف الحملات المذكورة أعلاه أولاً ثم غيّر الحساب.', 'Pause the campaigns listed above first, then switch.');

  const reconnectButton = canManage && <Button tone="secondary" busy={reconnecting} onClick={onReconnect}>{text('إعادة ربط Meta', 'Reconnect Meta')}</Button>;

  return <section id="meta-ad-account-picker" className="connections-block" aria-labelledby="meta-ad-account-picker-title" dir={ar ? 'rtl' : 'ltr'}>
    <div className="connections-block__head">
      <h2 id="meta-ad-account-picker-title">{text('حملاتك في Meta', 'Your Meta campaigns')}</h2>
      <HelpButton topic={text('حملاتك في Meta', 'Your Meta campaigns')}>
        <p>{text('اختر حساب الإعلانات وصفحة فيسبوك وحساب إنستغرام الذي تشغّل وصل حملاتك عليه. تبقى كلها ملك شركتك، ولا يبدأ الاختيار أي إنفاق.', 'Choose the ad account, Facebook Page and Instagram account Wassel runs your campaigns with. They stay your company’s, and choosing them starts no spending.')}</p>
        {accounts.length > 0 && <p>{text('تعمل الحملات على حساب واحد في كل مرة. عند اختيار حساب آخر يتوقف استخدام الحساب السابق، ويمكنك العودة إليه من هذه القائمة.', 'Campaigns run on one account at a time. Choosing another stops using the earlier one, and you can return to it from this list.')}</p>}
      </HelpButton>
      <p>{text('لا يبدأ الاختيار أي إنفاق.', 'Choosing starts no spending.')}</p>
    </div>

    {list?.managedPresent && <p className="connections-line connections-line--text">{text('شركتك تستخدم حساب إعلانات تديره وصل، فالحملات تعمل عليه لا على هذه القائمة. لتغيير ذلك تواصل مع وصل.', 'Your company uses an ad account Wassel manages, so campaigns run there, not on this list. Contact Wassel to change this.')}</p>}
    {!list?.managedPresent && chosen && !chosenNeedsReconnect && <p className={`connections-line connections-line--text${chosen.status === 'active' ? ' connections-line--success' : ''}`} role="status">
      {text('حملاتك تعمل على: ', 'Your campaigns run on: ')}<bdi className="font-bold">{chosen.accountName}</bdi>
      {chosen.status !== 'active' && <span className="connections-danger block font-bold">{pair(STATUS[chosen.status].label)}</span>}
      {!chosen.hasFundingSource && <span className="connections-danger block font-bold">{text('لن تعمل الإعلانات حتى تُضاف طريقة دفع لدى Meta.', 'Ads will not run until a payment method is added in Meta.')}</span>}
    </p>}
    {!list?.managedPresent && chosenNeedsReconnect && chosen && <div className="connections-line connections-line--danger" role="alert">
      <p>{text('حساب حملاتك ', 'Your campaign account ')}<bdi className="font-bold">{chosen.accountName}</bdi>{text(' يحتاج إعادة ربط Meta قبل تشغيل أي حملة.', ' needs Meta reconnected before any campaign can run.')}</p>
      {reconnectButton}
    </div>}
    {listReason && <p className="text-chocolate">{listReason}</p>}
    {notice && <p className="connections-line connections-line--text connections-line--success" role="status">{notice}</p>}
    {failureView}

    {loading && !list && <LoadingShapes variant="list" rows={3} label={text('جارٍ تحميل حسابات الإعلانات', 'Loading ad accounts')} />}
    {!loading && loadError && !list && (loadError.status === 403
      ? <p className="connections-line connections-line--text">{loadFailureMessage}</p>
      : <FailureBanner placement="in-place" attempt={loadError.attempt} message={loadFailureMessage} onRetry={async () => { await load(); }} />)}

    {list && accounts.length === 0 && <div className="connections-column">
      <EmptyLine message={text('لم نجد حسابات إعلانات في محافظ الأعمال التي سمحت بها. أعد ربط Meta واختر محفظة أعمالك وحساب الإعلانات.', 'No ad accounts were found in the portfolios you allowed. Reconnect Meta and select your portfolio and ad account.')} />
      {/* The page's one main button is the Meta card's; this Reconnect is secondary (P1.2). */}
      {canManage && <div className="connections-actions"><Button tone="secondary" busy={reconnecting} icon={<RefreshCw aria-hidden="true" />} onClick={onReconnect}>{text('إعادة ربط Meta', 'Reconnect Meta')}</Button></div>}
    </div>}

    {!keepListsOpen && list && (accounts.length > 0 || pages.length > 0) && <DetailsToggle name={text('حملاتك في Meta', 'Your Meta campaigns')} open={open} controls="meta-ad-account-lists" onToggle={() => setUnfolded(!open)} />}
    {list && open && <div className="connections-columns" id="meta-ad-account-lists">
      {accounts.length > 0 && <div className="connections-column">
        <h3>{text('حساب الإعلانات', 'Ad account')}</h3>
        {blockers.length > 0 && !list.managedPresent && <div className="connections-line connections-line--text">
          <p>{text('لتغيير الحساب أوقف هذه الحملات على الحساب الحالي أولاً:', 'To switch accounts, pause these campaigns on the current account first:')}</p>
          <BlockerList campaigns={blockers} text={text} />
        </div>}
        {accounts.length >= SEARCH_FROM && <div className="connections-search">
          <label className="flex min-h-11 flex-1 items-center gap-2 rounded-xl border border-[rgba(107,66,38,0.30)] bg-white px-3 focus-within:ring-2 focus-within:ring-[#B8734F]">
            <Search size={20} aria-hidden="true" className="text-[#B8734F]" />
            <span className="sr-only">{text('ابحث في حسابات الإعلانات', 'Search ad accounts')}</span>
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} className="min-h-11 w-full bg-transparent text-base text-charcoal outline-none [&::-webkit-search-cancel-button]:appearance-none" placeholder={text('اسم الحساب أو رقمه أو محفظة الأعمال', 'Account name or number, or portfolio')} />
          </label>
          {query && <Button tone="quiet" icon={<X size={20} aria-hidden="true" />} onClick={() => setQuery('')}>{text('مسح البحث', 'Clear search')}</Button>}
        </div>}
        {accounts.length >= SEARCH_FROM && query && <p className="connections-quiet" role="status"><bdi>{visible.length}</bdi> {text('من', 'of')} <bdi>{accounts.length}</bdi></p>}
        {query && visible.length === 0 && <p className="connections-line connections-line--text">{text('لا يوجد حساب بهذا الاسم أو الرقم. امسح البحث لعرض كل الحسابات.', 'No account matches this name or number. Clear the search to see every account.')}</p>}

        {visible.length > 0 && <AccountList label={text('حسابات الإعلانات المتاحة', 'Available ad accounts')}>
          {visible.map(account => {
            const status = STATUS[account.status];
            const accountNeedsReconnect = account.chosen && (!healthy(account.chosenHealth) || !healthy(account.loginHealth));
            return <AccountRow key={account.id} heading="h4" name={<bdi>{account.accountName}</bdi>} chosen={account.chosen}
              status={accountNeedsReconnect ? { label: text('يحتاج إعادة ربط', 'Needs reconnecting'), tone: 'danger' } : { label: pair(status.label), tone: status.tone }}
              action={account.chosen
                ? accountNeedsReconnect ? reconnectButton
                  : <p className="connections-used"><Check size={20} aria-hidden="true" />{text('الحساب المستخدم لحملاتك', 'The account your campaigns use')}</p>
                : <Button tone="secondary" busy={busy === account.id} disabled={locked || account.status !== 'active' || switchBlocked}
                  disabledReason={locked ? undefined : account.status !== 'active'
                    ? text('Meta لا تسمح بتشغيل إعلانات على هذا الحساب الآن.', 'Meta does not allow ads on this account right now.')
                    : switchBlocked ? switchReason : undefined}
                  onClick={() => void choose(account)}>
                  {text('استخدم هذا الحساب لحملاتك', 'Use this account for campaigns')}
                </Button>}>
              <p>
                <bdi>{account.businessName}</bdi> · {account.relation === 'owned' ? text('تملكه محفظة الأعمال', 'Owned by the portfolio') : text('مشارك مع محفظة الأعمال', 'Shared with the portfolio')}
                {account.currency && <> · {currency(account.currency)}</>}
                {sharedName(account) && <> · {text('رقم الحساب', 'Account number')} <bdi>{account.accountNumber}</bdi></>}
              </p>
              <p>{account.hasFundingSource
                ? text('طريقة الدفع مضافة في Meta', 'A payment method is added in Meta')
                : text('لا توجد طريقة دفع في Meta بعد: لن تعمل الإعلانات حتى تُضاف', 'No payment method in Meta yet: ads will not run until one is added')}</p>
              {status.next && !account.chosen && <p>{pair(status.next)}</p>}
              {accountNeedsReconnect && <p className="connections-danger font-bold">{text('لا تعمل الحملات على هذا الحساب حتى تعيد ربط Meta.', 'Campaigns cannot run on this account until you reconnect Meta.')}</p>}
            </AccountRow>;
          })}
        </AccountList>}
      </div>}

      {!list.managedPresent && (accounts.length > 0 || pages.length > 0) && <div className="connections-column">
        <h3>{text('صفحة فيسبوك وحساب إنستغرام', 'Facebook Page and Instagram account')}</h3>
        <p className="connections-quiet">{text('تظهر إعلاناتك باسم هذه الصفحة وهذا الحساب.', 'Your ads appear under this Page and account.')}</p>
        {!identityChosen && pages.length > 0 && <p className="connections-line connections-line--text">{text('اختر الصفحة وحساب إنستغرام قبل تشغيل أي حملة.', 'Choose the Page and Instagram account before running any campaign.')}</p>}
        {pages.length === 0
          ? <>
            <EmptyLine message={text('لم نجد صفحات فيسبوك في هذا الربط. أعد ربط Meta واختر صفحتك وحساب إنستغرام المرتبط بها.', 'No Facebook Pages were found in this connection. Reconnect Meta and select your Page and its Instagram account.')} />
            {canManage && <div className="connections-actions"><Button tone="secondary" busy={reconnecting} icon={<RefreshCw aria-hidden="true" />} onClick={onReconnect}>{text('إعادة ربط Meta', 'Reconnect Meta')}</Button></div>}
          </>
          : <AccountList label={text('الصفحات وحسابات إنستغرام', 'Pages and Instagram accounts')}>
            {pages.map(page => {
              const linked = instagramFor(page);
              const instagramName = (instagram: MetaIdentityOption) => <p>{text('إنستغرام: ', 'Instagram: ')}<bdi>{instagram.name}</bdi></p>;
              const choice = (instagram: MetaIdentityOption) => {
                const usable = healthy(page.health) && healthy(instagram.health);
                return page.chosen && instagram.chosen
                  ? <p className="connections-used"><Check size={20} aria-hidden="true" />{text('المستخدمان لحملاتك', 'Used for your campaigns')}</p>
                  : <Button tone="secondary" busy={busy === `${page.id}:${instagram.id}`} disabled={locked || !usable}
                    disabledReason={!locked && !usable ? text('أعد ربط Meta لاستخدام هذه الصفحة.', 'Reconnect Meta to use this Page.') : undefined}
                    onClick={() => void chooseIdentity(page, instagram)}>
                    {text('استخدم هذه الصفحة وهذا الحساب', 'Use this Page and account')}
                  </Button>;
              };
              const only = linked.length === 1 ? linked[0]! : null;
              return <AccountRow key={page.id} heading="h4" name={<bdi>{page.name}</bdi>} chosen={page.chosen} action={only && choice(only)}
                below={linked.length > 1 && <div className="connections-column">{linked.map(instagram => <div key={instagram.id} className="connections-actions items-center justify-between">
                  {instagramName(instagram)}{choice(instagram)}
                </div>)}</div>}>
                {!healthy(page.health) && <p className="connections-danger">{text('هذه الصفحة تحتاج إعادة ربط Meta.', 'This Page needs Meta reconnected.')}</p>}
                {linked.length === 0 && <p>{text('لا يوجد حساب إنستغرام مرتبط بهذه الصفحة. اربطه في إعدادات الصفحة لدى Meta ثم أعد ربط Meta.', 'No Instagram account is linked to this Page. Link one in the Page settings at Meta, then reconnect Meta.')}</p>}
                {only && instagramName(only)}
              </AccountRow>;
            })}
          </AccountList>}
      </div>}
    </div>}
  </section>;
}

function BlockerList({ campaigns, text }: { campaigns: MetaSwitchBlocker[]; text: (arabic: string, english: string) => string }) {
  return <ul className="mt-1 list-inside list-disc" aria-label={text('حملات يجب إيقافها أولاً', 'Campaigns to pause first')}>
    {campaigns.map((campaign, index) => <li key={`${campaign.name}-${index}`}>
      <bdi>{campaign.name}</bdi> · {text(BLOCKER_STATE[campaign.state][0], BLOCKER_STATE[campaign.state][1])}
    </li>)}
  </ul>;
}
