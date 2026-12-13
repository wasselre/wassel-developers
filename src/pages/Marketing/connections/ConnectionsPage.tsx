import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Link2, RefreshCw } from 'lucide-react';
import Button from '@/components/ui/Button';
import { Button as StandardButton } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { useHas } from '@/lib/access/useAccess';
import { socialConnectPlatformEnabled } from '@/lib/isolation/socialConnect';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { serviceOn } from '@/lib/services';
import { connectionStatus, type Connection } from '@/lib/socialConnections';
import { useAppStore } from '@/stores/appStore';
import { disconnectConnection, listConnections, listMetaAdAccounts, PickerRequestError, readdGoogleAdsAccount, startConnection, unmarkGoogleAdsAccount, type MetaSwitchBlocker } from './client';
import MetaAdAccountPicker, { type PickerSummary } from './MetaAdAccountPicker';
import { useModules } from '@/lib/modules/useModules';
import { HEALTH_DETAIL_GOOGLE_READD, HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED, healthDetailText } from '@/lib/socialConnections/healthDetails';
import GoogleAdsAccountChoice from './GoogleAdsAccountChoice';
import GoogleAdsBillingLink from './GoogleAdsBillingLink';
import LinkedInAdsBillingAdmin from './LinkedInAdsBillingAdmin';
import EraseConnectionData, { EraseConnectionNotice, eraseGoneText } from '@/components/platformData/EraseConnectionData';
import { accountDisplayName, accountKindLabel, CONNECTION_CARDS, accountCount, cardAccounts, cardStatus, orderedConnectionCards, platformLabel, splitRevoked, type ConnectionCardDefinition } from './model';

const REDIRECT_MESSAGES: Record<string, [string, string]> = {
  access_denied: ['لم يكتمل الربط لأن الوصول رُفض. يمكنك المحاولة مرة أخرى.', 'The connection was not completed because access was declined. You can try again.'],
  invalid_state: ['انتهت صلاحية طلب الربط. ابدأ طلباً جديداً.', 'The connection request expired. Start a new request.'],
  replayed_nonce: ['طلب الربط استُخدم من قبل. ابدأ طلباً جديداً.', 'The connection request was already used. Start a new request.'],
  token_exchange_failed: ['تعذر تأكيد الربط مع المنصة. أعد المحاولة.', 'The platform could not confirm the connection. Try again.'],
  not_configured: ['إعدادات ربط الحسابات غير مكتملة. تواصل مع وصل؛ لم يتغير أي حساب.', 'The connection settings are incomplete. Contact Wassel; no account changed.'],
  connect_disabled: ['ربط الحسابات غير متاح الآن. تواصل مع وصل؛ لم يتغير أي حساب.', 'Account Connect is not available now. Contact Wassel; no account changed.'],
  platform_disabled: ['ربط هذه المنصة غير متاح بعد. لم يتغير أي حساب.', 'Connecting this platform is not available yet. No account changed.'],
  invalid_platform: ['نوع الحساب غير مدعوم. حدّث الصفحة قبل إعادة المحاولة.', 'This account type is not supported. Refresh the page before trying again.'],
  spec_gap: ['ربط هذه المنصة غير متاح بعد. سنفعّله عندما يكتمل.', 'Connecting this platform is not available yet. It will be switched on once it is ready.'],
  module_not_in_plan: ['هذا النوع من الحسابات ليس ضمن باقة شركتك. تواصل مع وصل لإضافته.', 'This account type is not part of your company’s plan. Contact Wassel to add it.'],
  module_state_unavailable: ['تعذر التحقق من باقة شركتك الآن. أعد المحاولة بعد قليل.', 'We could not check your company’s plan right now. Try again shortly.'],
  backend_unavailable: ['تعذر الوصول إلى مساحة العمل. أعد المحاولة بعد قليل؛ لم يتغير أي حساب.', 'The workspace could not be reached. Try again shortly; no account changed.'],
  sign_in_required: ['سجّل الدخول مرة أخرى قبل ربط الحساب.', 'Sign in again before connecting the account.'],
  connection_request_failed: ['تعذر بدء الربط. لم يتغير أي حساب؛ أعد المحاولة.', 'The connection could not start. No account changed; try again.'],
  connection_store_failed: ['تعذر حفظ الحسابات المكتشفة. أعد الربط وتحقق من الصلاحيات.', 'The discovered accounts could not be saved. Reconnect and review permissions.'],
  no_accessible_customers: ['لا يفتح تسجيل الدخول هذا في Google أي حساب Google Ads، فلم يُحفظ شيء. سجّل الدخول بحساب Google يملك الوصول إلى حساب شركتك، أو اطلب من مسؤوله إضافتك.', 'This Google login has no Google Ads account it can open. Nothing was saved. Sign in with a Google login that has access to your company’s account, or ask its administrator to add you.'],
  account_discovery_failed: ['تعذر قراءة الحسابات من المنصة، فلم يُحفظ شيء. أعد الربط بعد قليل.', 'The accounts could not be read from the platform. Nothing was saved; connect again shortly.'],
  x_profile_failed: ['تعذر قراءة ملفك في X، فلم يُحفظ شيء. أعد الربط.', 'We could not read your X profile. Nothing was saved; connect again.'],
  tiktok_profile_failed: ['تعذر قراءة ملفك في TikTok، فلم يُحفظ شيء. أعد الربط.', 'We could not read your TikTok profile. Nothing was saved; connect again.'],
  managed_business: ['لم يُحفظ الربط: محفظة الأعمال هذه تديرها وصل لشركتك. تواصل مع وصل.', 'The connection was not saved: Wassel manages this business portfolio for your company. Contact Wassel.'],
};

const START_ERROR_FALLBACK: [string, string] = ['تعذر بدء الربط. لم يتغير أي حساب؛ أعد المحاولة.', 'The connection could not start. No account changed; try again.'];
export const GOOGLE_READD_SESSION_KEY = 'wassel.google_ads.readd';
interface GoogleReaddMark { id: string; displayName: string }

function readGoogleReaddMark(): GoogleReaddMark | null {
  try {
    const stored = window.sessionStorage.getItem(GOOGLE_READD_SESSION_KEY);
    if (!stored) return null;
    const mark = JSON.parse(stored) as Partial<GoogleReaddMark> | null;
    return typeof mark?.id === 'string' && typeof mark.displayName === 'string'
      ? { id: mark.id, displayName: mark.displayName } : null;
  } catch {
    return null;
  }
}

function storeGoogleReaddMark(mark: GoogleReaddMark): void {
  try {
    window.sessionStorage.setItem(GOOGLE_READD_SESSION_KEY, JSON.stringify(mark));
  } catch {
    return;
  }
}

function clearGoogleReaddMark(): void {
  try {
    window.sessionStorage.removeItem(GOOGLE_READD_SESSION_KEY);
  } catch {
    return;
  }
}

export function GoogleAdsCustomerName({ name }: { name: string }) {
  const match = /^(.*?)(\d{3}-\d{3}-\d{4}|\d+)(\)?)$/.exec(name);
  if (!match) return <bdi>{name}</bdi>;
  return <bdi>{match[1]}<bdi dir="ltr">{match[2]}</bdi>{match[3]}</bdi>;
}

function ConnectionName({ account, ar }: { account: Connection; ar: boolean }) {
  return account.platform === 'google_ads' && account.account_kind === 'customer'
    ? <GoogleAdsCustomerName name={accountDisplayName(account, ar)} />
    : <bdi>{accountDisplayName(account, ar)}</bdi>;
}

function readdFailureText(ar: boolean, status: number, code: string): string {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  if (code === 'MODULE_NOT_IN_PLAN') return text('الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.');
  if (status === 403) return text('لا تملك صلاحية هنا. يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار.', 'You do not have access here. The workspace manager gives access in the roles settings.');
  if (status === 404 || status === 409) return text('لم يعد ممكناً إعادة هذا الحساب. حدّث الصفحة.', 'This account can no longer be added back. Refresh the page.');
  if (status === 503) return text('الخدمة غير متاحة الآن. لم يتغير شيء؛ أعد المحاولة بعد قليل.', 'The service is unavailable right now. Nothing changed; try again shortly.');
  return text('لم يُضف الحساب: تعذر الوصول إلى الخادم. لم يتغير شيء؛ أعد المحاولة.', 'The account was not added back: the server could not be reached. Nothing changed; try again.');
}

const ACCOUNTS_SHOWN = 5;

function statusLabel(status: ReturnType<typeof connectionStatus>, ar: boolean): string {
  if (status === 'connected') return ar ? 'متصل' : 'Connected';
  if (status === 'needs_reconnect') return ar ? 'يحتاج إعادة ربط' : 'Needs reconnect';
  return ar ? 'غير متصل' : 'Not connected';
}

function ConnectionCard({
  card,
  rows,
  ar,
  canManage,
  primary,
  busy,
  paidAdsOn,
  onConnect,
  onDisconnect,
  onRefreshRows,
  onReaddStart,
  reconnectAnyway = false,
  connectAgain = false,
  connectedBy,
  onErased,
  onGone,
}: {
  card: ConnectionCardDefinition;
  rows: Connection[];
  ar: boolean;
  canManage: boolean;
  /** Only one Connect button on the page is the main one. */
  primary: boolean;
  busy: string | null;
  paidAdsOn: boolean;
  onConnect: (card: ConnectionCardDefinition) => void;
  onDisconnect: (connection: Connection) => void;
  onRefreshRows: () => Promise<void>;
  onReaddStart: () => void;
  /** B7: the Meta login is stored but its ad accounts are missing or need reconnecting, so offer Reconnect anyway. */
  reconnectAnyway?: boolean;
  /** Meta is connected through the company's own login: offer Connect as well, to sign in again or with another account. */
  connectAgain?: boolean;
  /** The team member who connected a row, from the team list already loaded (N1); null when unknown. */
  connectedBy?: (connection: Connection) => string | null;
  /** B12: every stored row for an account is gone; show the confirmation code and reload. */
  onErased: (code: string, name: string) => void;
  /** B12: the account was already gone; say so and reload. */
  onGone: () => void;
}) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const { live: accounts, revoked } = splitRevoked(cardAccounts(card, rows));
  const enabled = socialConnectPlatformEnabled(card.key);
  const status = cardStatus(card, rows);
  const controls = canManage && serviceOn('/api/connect/start') && enabled;
  // A Google login can open many customers: the first five show, the rest one tap away (UI optional).
  const [showAll, setShowAll] = useState(false);
  const shown = showAll || accounts.length <= ACCOUNTS_SHOWN ? accounts : accounts.slice(0, ACCOUNTS_SHOWN);
  const [readding, setReadding] = useState<string | null>(null);
  const [readdFailure, setReaddFailure] = useState<{ id: string; message: string; attempt: number } | null>(null);
  const readdButtonRef = useRef<HTMLButtonElement>(null);
  // A connect, re-add or disconnect in progress on this card or this row holds that row's buttons (UI-4).
  const rowBusy = (account: Connection) => busy === `connect:${card.key}` || busy === `disconnect:${account.id}` || readding === account.id;
  async function readd(account: Connection) {
    setReadding(account.id);
    setReaddFailure(null);
    onReaddStart();
    let marked = false;
    try {
      await readdGoogleAdsAccount(account.id);
      marked = true;
      const url = await startConnection('google_ads');
      storeGoogleReaddMark({ id: account.id, displayName: account.display_name });
      window.location.assign(url);
    } catch (error) {
      const refused = error instanceof PickerRequestError ? error : new PickerRequestError(0, 'network');
      const message = marked
        ? text('لم نتمكن من فتح Google. الحساب جاهز للعودة عند تسجيل الدخول التالي؛ أعد المحاولة.', "We couldn't open Google. The account is ready to come back at your next sign-in; try again.")
        : readdFailureText(ar, refused.status, refused.code);
      setReaddFailure(previous => ({
        id: account.id, message, attempt: (previous?.id === account.id ? previous.attempt : 0) + 1,
      }));
      setReadding(null);
      if (marked) await onRefreshRows().catch(() => undefined);
    }
  }
  // Erase deletes the account and every row whose parent is it, on any platform (app_private.social_connections_with_children).
  // Offered with the manage permission alone, so data of a platform that was switched off can still be deleted (BW-1);
  // never on a set that includes a Wassel-managed account, which the server always refuses (UI-3, BW-3).
  // The same checks the control makes, so its row is not laid out when it would render nothing.
  const eraseOn = useHas('marketing', 'marketing.connections_erase') && serviceOn('/api/connect/erase');
  const erase = (account: Connection) => {
    if (!eraseOn) return null;
    const under = rows.filter(other => other.id !== account.id && other.parent_external_id === account.external_id);
    if (!canManage || account.mode !== 'client_owned' || under.some(other => other.mode !== 'client_owned')) return null;
    return <EraseConnectionData connection={account} accountsUnder={under} ar={ar} disabled={rowBusy(account)}
      onErased={code => onErased(code, accountDisplayName(account, ar))} onGone={onGone} />;
  };
  const label = enabled ? statusLabel(status, ar) : text('غير متاح بعد', 'Not available yet');
  const googleDataUseId = enabled && card.key === 'google_ads' ? 'google-ads-data-use' : undefined;
  return <article className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-5" aria-labelledby={`connection-${card.key}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id={`connection-${card.key}`} className="text-xl font-bold text-chocolate">{text(card.labelAr, card.labelEn)}</h2>
        {accounts.length > 0 && <p className="mt-1 text-sm text-charcoal"><bdi>{accountCount(accounts.length, ar)}</bdi></p>}
      </div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${enabled && status === 'connected' ? 'bg-[#E2ECDF] text-[#2F5634]' : enabled && status === 'needs_reconnect' ? 'bg-[#F6DED8] text-[#8E2F22]' : 'bg-sand text-charcoal'}`}>{label}</span>
    </div>
    {/* Above the accounts, so it is seen without scrolling past them; the page asks before it opens Meta. */}
    {controls && connectAgain && status === 'connected' && !reconnectAnyway && <Button type="button" variant="secondary" className="mt-4 min-h-11" disabled={Boolean(busy || readding)} onClick={() => onConnect(card)}
      aria-label={busy === `connect:${card.key}` ? undefined : text(`ربط الحساب في ${card.labelAr}`, `Connect ${card.labelEn} account`)}>
      <Link2 size={18} aria-hidden="true" />
      {busy === `connect:${card.key}` ? text('جارٍ تجهيز الربط…', 'Preparing connection…') : text('ربط الحساب', 'Connect')}
    </Button>}
    {googleDataUseId && <div className="mt-4 text-base leading-6 text-charcoal">
      <p id={googleDataUseId} className="text-lg leading-normal rtl:leading-[1.75]">{text(
        'تستخدم وصل تسجيل الدخول بحساب Google للعثور على حسابات Google Ads التي يمكنك الوصول إليها. تحفظ وصل تفاصيل الحساب ورموز الوصول المشفّرة في مساحة شركتك. عند تفعيل أدوات الحملات، ترسل وصل تعديلات حملاتك إلى Google وتعرض بيانات الأداء في تقارير مساحة شركتك.',
        'Wassel uses Google sign-in to find the Google Ads accounts you can access. Wassel stores account details and encrypted access credentials in your company workspace. With campaign tools enabled, Wassel sends your campaign changes to Google and displays performance data in your workspace reports.',
      )}</p>
      <a href="https://wassel.re/privacy" target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center font-semibold text-chocolate standard-link">
        {text('سياسة الخصوصية لبيانات Google Ads', 'Privacy policy for Google Ads data')}
      </a>
    </div>}
    {accounts.length ? <ul className="mt-5 space-y-3" aria-label={text('الحسابات المرتبطة', 'Connected accounts')}>
      {shown.map(account => <li key={account.id} className="rounded-xl bg-cream p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold text-charcoal"><ConnectionName account={account} ar={ar} /></p>
            <p className="mt-1 text-sm text-charcoal">{accountKindLabel(account, ar)}</p>
          </div>
          <span className="text-sm font-bold text-charcoal">{statusLabel(connectionStatus([account]), ar)}</span>
        </div>
        {account.mode === 'client_owned' && <p className="mt-2 text-sm font-bold text-chocolate">{text('حساب الشركة الخاص', 'Company-owned account')}</p>}
        {connectedBy?.(account) && <p className="mt-1 text-sm text-chocolate">{text('ربطه: ', 'Connected by ')}<bdi>{connectedBy(account)}</bdi></p>}
        {account.health_detail && <p className="mt-2 text-sm leading-6 text-charcoal"><bdi>{healthDetailText(account.health_detail, ar)}</bdi></p>}
        {(controls || erase(account)) && <div className="mt-2 flex flex-wrap items-start gap-2">
          {controls && <StandardButton type="button" tone="quiet" disabledReason={rowBusy(account) ? text('انتظر حتى ينتهي الإجراء الجاري.', 'Wait for the current action to finish.') : undefined} onClick={() => onDisconnect(account)}>
            {text('فصل الحساب', 'Disconnect')}
          </StandardButton>}
          {erase(account)}
        </div>}
      </li>)}
    </ul> : null}
    {accounts.length > ACCOUNTS_SHOWN && !showAll && <Button type="button" variant="ghost" className="mt-2 min-h-11 px-3" onClick={() => setShowAll(true)}>
      {text('عرض كل الحسابات', 'Show all')} <bdi>{accounts.length}</bdi>
    </Button>}
    {accounts.length ? null : <p className="mt-5 rounded-xl bg-cream p-4 text-base text-charcoal">{enabled
      ? text('لا توجد حسابات مرتبطة بعد.', 'No accounts connected yet.')
      : text('ستفعّله وصل عندما يصبح جاهزاً.', 'Wassel will switch this on when it is ready.')}</p>}
    {revoked.length > 0 && <details className="mt-4 text-sm text-charcoal" open={revoked.some(account => account.health_detail === HEALTH_DETAIL_GOOGLE_READD || account.health_detail === HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED)}>
      <summary className="min-h-11 cursor-pointer py-2 font-bold text-chocolate">{text('فُصلت سابقاً', 'Disconnected earlier')} <bdi>({revoked.length})</bdi></summary>
      {revoked.some(account => account.mode === 'client_owned') && <p className="py-1 leading-6">{text('يُحذف سجل الحساب المفصول من هنا خلال ', "A disconnected account's record is removed from here within ")}<bdi>30</bdi>{text(' يوماً.', ' days.')}</p>}
      {controls && paidAdsOn && serviceOn('/api/connect/google-ads-account') && revoked.some(account => account.platform === 'google_ads' && account.account_kind === 'customer' && account.mode === 'client_owned' && account.health_detail !== HEALTH_DETAIL_GOOGLE_READD) && <p className="mt-2 text-sm leading-6 text-chocolate">
        {text('سننقلك إلى Google لتسجيل الدخول، ويعود الحساب إذا كان تسجيل الدخول يفتحه.', 'You will sign in with Google; the account comes back if that login can open it.')}
      </p>}
      {controls && paidAdsOn && Boolean(busy || readding) && revoked.some(account => account.platform === 'google_ads' && account.account_kind === 'customer' && account.mode === 'client_owned') && <p id={`readd-wait-${card.key}`} className="mt-2 text-sm leading-6 text-chocolate">
        {text('انتظر حتى ينتهي الإجراء الجاري.', 'Wait for the current action to finish.')}
      </p>}
      <ul className="mt-2 space-y-2" aria-label={text('حسابات فُصلت سابقاً', 'Accounts disconnected earlier')}>
        {revoked.map(account => <li key={account.id} className="rounded-xl border border-[rgba(107,66,38,0.14)] p-3">
          <p><ConnectionName account={account} ar={ar} /></p>
          <p className="mt-1">{accountKindLabel(account, ar)}</p>
          {account.health_detail && <p className="mt-2 leading-6"><bdi>{healthDetailText(account.health_detail, ar)}</bdi></p>}
          {controls && paidAdsOn && serviceOn('/api/connect/google-ads-account') && account.platform === 'google_ads' && account.account_kind === 'customer' && account.mode === 'client_owned' && <div className="mt-3">
            <StandardButton ref={readding === account.id || readdFailure?.id === account.id ? readdButtonRef : undefined} type="button" tone="quiet" busy={readding === account.id}
              disabled={readding !== account.id && Boolean(busy || readding)} aria-describedby={readding !== account.id && Boolean(busy || readding) ? `readd-wait-${card.key}` : undefined} onClick={() => void readd(account)}>
              {account.health_detail === HEALTH_DETAIL_GOOGLE_READD ? text('تسجيل الدخول إلى Google', 'Sign in with Google') : text('إعادة إضافة الحساب', 'Add this account back')}
            </StandardButton>
            {readdFailure?.id === account.id && <div className="mt-2"><FailureBanner message={readdFailure.message} attempt={readdFailure.attempt} returnFocusRef={readdButtonRef} onClose={() => setReaddFailure(null)} /></div>}
          </div>}
          {erase(account) && <div className="mt-2">{erase(account)}</div>}
        </li>)}
      </ul>
    </details>}
    {controls && (status !== 'connected' || reconnectAnyway) && <Button type="button" variant={primary ? 'primary' : 'secondary'} className="mt-5 min-h-11" disabled={Boolean(busy || readding)} onClick={() => onConnect(card)}
      aria-describedby={googleDataUseId}
      aria-label={busy === `connect:${card.key}` ? undefined : status === 'needs_reconnect' || reconnectAnyway ? text(`إعادة الربط في ${card.labelAr}`, `Reconnect ${card.labelEn} account`) : text(`ربط الحساب في ${card.labelAr}`, `Connect ${card.labelEn} account`)}>
      <Link2 size={18} aria-hidden="true" />
      {busy === `connect:${card.key}` ? text('جارٍ تجهيز الربط…', 'Preparing connection…') : status === 'needs_reconnect' || reconnectAnyway ? text('إعادة الربط', 'Reconnect') : text('ربط الحساب', 'Connect')}
    </Button>}
  </article>;
}

export default function ConnectionsPage() {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const canManage = useHas('marketing', 'marketing.connections_manage');
  const team = useAppStore(state => state.users);
  // connected_by is the signed-in person's auth id (api/connect/callback.ts); names come from the loaded team list.
  const connectedBy = useCallback((connection: Connection): string | null => {
    if (!connection.connected_by) return null;
    const member = (team ?? []).find(user => user.auth_uid === connection.connected_by || user.id === connection.connected_by);
    return member ? (ar ? member.name_ar : member.name_en) || null : null;
  }, [team, ar]);
  const canCheckLegacy = useHas('marketing', 'campaigns.view');
  const [rows, setRows] = useState<Connection[] | null>(null);
  const [legacy, setLegacy] = useState<MetaConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [legacyError, setLegacyError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [disconnecting, setDisconnecting] = useState<Connection | null>(null);
  // Connect pressed while Meta is connected: what a new sign-in can replace is said first.
  const [connectingAgain, setConnectingAgain] = useState(false);
  const [erased, setErased] = useState<{ code: string; name: string } | null>(null);
  const [pickerSummary, setPickerSummary] = useState<PickerSummary | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [disconnectBlockers, setDisconnectBlockers] = useState<MetaSwitchBlocker[]>([]);
  const { on: moduleOn } = useModules();
  const [searchParams, setSearchParams] = useSearchParams();
  // The platform's answer is read once, then taken off the address so a reload does not repeat it.
  const [redirect] = useState(() => ({ connected: searchParams.get('connected'), error: searchParams.get('error') }));
  const [readdMark] = useState<GoogleReaddMark | null>(() => readGoogleReaddMark());
  useEffect(() => {
    if (!searchParams.has('connected') && !searchParams.has('error')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('connected');
    next.delete('error');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    setLegacyError(false);
    try {
      const [connections, fallback] = await Promise.all([
        listConnections(),
        canCheckLegacy && serviceOn('/api/meta') ? loadMetaConnection().catch(() => { setLegacyError(true); return null; }) : Promise.resolve(null),
      ]);
      setRows(connections);
      setLegacy(fallback);
    } catch {
      setRows(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [canCheckLegacy]);
  const refreshRows = useCallback(async () => {
    setRows(await listConnections());
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!readdMark || redirect.error || redirect.connected !== 'google_ads' || !rows) return;
    clearGoogleReaddMark();
  }, [readdMark, redirect.connected, redirect.error, rows]);
  useEffect(() => {
    if (!readdMark || !redirect.error) return;
    void unmarkGoogleAdsAccount(readdMark.id).catch(() => undefined).finally(clearGoogleReaddMark);
  }, [readdMark, redirect.error]);

  // BW-11: disconnecting a Meta login or ad account leaves its campaigns running in Meta; name them first.
  const disconnectingMeta = Boolean(disconnecting && disconnecting.platform === 'meta'
    && (disconnecting.account_kind === 'business' || disconnecting.account_kind === 'ad_account'));
  const namesBlockers = disconnectingMeta || connectingAgain;
  useEffect(() => {
    setDisconnectBlockers([]);
    if (!namesBlockers || !serviceOn('/api/connect/ad-accounts')) return;
    let live = true;
    listMetaAdAccounts().then(list => { if (live) setDisconnectBlockers(list.blockers); }).catch(() => undefined);
    return () => { live = false; };
  }, [namesBlockers, disconnecting?.id]);

  async function connect(card: ConnectionCardDefinition) {
    setBusy(`connect:${card.key}`);
    setActionError('');
    setNotice('');
    try {
      window.location.assign(await startConnection(card.key));
    } catch (error) {
      const code = error instanceof Error ? error.message.toLowerCase() : '';
      setActionError(text(...(REDIRECT_MESSAGES[code] ?? START_ERROR_FALLBACK)));
      setBusy(null);
    }
  }

  async function confirmDisconnect() {
    if (!disconnecting) return;
    setBusy(`disconnect:${disconnecting.id}`);
    setActionError('');
    setNotice('');
    try {
      await disconnectConnection(disconnecting.id);
      setDisconnecting(null);
      setErased(null);
      setPickerKey(key => key + 1);
      setNotice(text('فُصل الحساب وحُذف رمز الوصول من مساحة الشركة.', 'The account was disconnected and its access token deleted from the company workspace.'));
      await load();
    } catch {
      setActionError(text('تعذر تأكيد فصل الحساب. أعد المحاولة قبل افتراض أنه فُصل.', 'Disconnect could not be confirmed. Try again before assuming the account was disconnected.'));
    } finally {
      setBusy(null);
    }
  }

  const connected = redirect.connected;
  const redirectError = redirect.error;
  const metaAccounts = rows ? splitRevoked(cardAccounts(CONNECTION_CARDS[0]!, rows)).live : [];
  const connectable = canManage && serviceOn('/api/connect/start');
  const primaryKey = useMemo(() => rows && connectable
    ? CONNECTION_CARDS.find(card => socialConnectPlatformEnabled(card.key) && cardStatus(card, rows) !== 'connected')?.key ?? null
    : null, [rows, connectable]);
  const legacyUsed = Boolean(legacy?.connected && !metaAccounts.some(account => account.account_kind === 'ad_account'));
  // B7: once the client's Meta login is stored, it chooses the ad account Wassel runs campaigns on.
  const metaLoginStored = Boolean(rows?.some(row => row.platform === 'meta' && row.account_kind === 'business' && row.mode === 'client_owned' && row.health !== 'revoked'));
  // The picker is paid-ads work: hidden when the plan has no paid ads (BW-7); the server refuses as well.
  const showAdAccountPicker = metaLoginStored && serviceOn('/api/connect/ad-accounts') && moduleOn('paid_ads');
  const metaCard = CONNECTION_CARDS.find(card => card.key === 'meta');
  // B13: once a client's Google login is stored, it chooses the Google Ads account campaigns use.
  const googleLoginStored = Boolean(rows?.some(row => row.platform === 'google_ads' && row.account_kind === 'login' && row.mode === 'client_owned' && row.health !== 'revoked'));
  const showGoogleAccountChoice = googleLoginStored && serviceOn('/api/connect/google-ads-account') && moduleOn('paid_ads');
  const googleCard = CONNECTION_CARDS.find(card => card.key === 'google_ads');
  // B24: the client chooses the LinkedIn ad account and makes Wassel its billing admin; the card hides itself when
  // there is neither a sign-in nor a billing-admin record.
  // Shown even without a stored sign-in: "Stop Wassel paying" must stay reachable after a disconnect (W-M2).
  const showLinkedinAds = serviceOn('/api/linkedin-ads') && moduleOn('paid_ads');
  const linkedinCard = CONNECTION_CARDS.find(card => card.key === 'linkedin');
  const onPickerSummary = useCallback((summary: PickerSummary) => setPickerSummary(summary), []);
  // The post-connect line is decided once, so a screen reader announces it once (UI optional).
  const [metaBanner, setMetaBanner] = useState<'choose' | 'done' | null>(null);
  useEffect(() => {
    if (metaBanner || redirect.connected !== 'meta' || !pickerSummary) return;
    setMetaBanner(pickerSummary.needsChoice ? 'choose' : 'done');
  }, [metaBanner, redirect.connected, pickerSummary]);
  const waitingForMetaBanner = redirect.connected === 'meta' && showAdAccountPicker && !metaBanner;
  const readdResult = readdMark && connected === 'google_ads' && !redirectError ? rows?.find(account => account.id === readdMark.id) : undefined;
  const readdResultKind = readdResult?.health === 'connected' ? 'connected'
    : readdResult?.health === 'revoked' && readdResult.health_detail === HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED ? 'not_listed' : null;

  return <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6" dir={ar ? 'rtl' : 'ltr'}>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <nav aria-label={text('مسار الصفحة', 'Breadcrumb')} className="text-sm text-chocolate"><Link to="/m/campaigns" className="standard-link">{text('الإعلانات', 'Ads')}</Link> / <span aria-current="page">{text('الحسابات المتصلة', 'Connections')}</span></nav>
        <h1 className="mt-2 text-2xl md:text-3xl font-extrabold text-charcoal">{text('حسابات التواصل والإعلانات', 'Social and advertising accounts')}</h1>
        <p className="mt-2 max-w-3xl text-base leading-7 text-chocolate">{text('اربط حسابات شركتك وتحقق من حالتها. لا يظهر رمز الوصول هنا، ولا يبدأ الربط نشراً أو إنفاقاً.', 'Connect your company accounts and review their status. Access tokens never appear here, and connecting does not publish or spend.')}</p>
      </div>
      <Button type="button" variant="secondary" className="min-h-11" disabled={loading || Boolean(busy)} onClick={() => void load()}>
        <RefreshCw size={18} aria-hidden="true" />{text('تحديث الحالة', 'Refresh status')}
      </Button>
    </div>
    {readdMark && readdResultKind === 'connected' && <p className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">
      {text('عاد الحساب ', '')}<GoogleAdsCustomerName name={readdMark.displayName} />{text('.', ' is back.')}
    </p>}
    {readdMark && readdResultKind === 'not_listed' && <p className="rounded-xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">
      {text('لم يعد الحساب ', '')}<GoogleAdsCustomerName name={readdMark.displayName} />{text(': تسجيل الدخول هذا في Google لا يفتحه. سجّل الدخول بحساب يملك الوصول.', ' did not come back: this Google login cannot open it. Sign in with a login that can.')}
    </p>}
    {connected && !readdResultKind && !waitingForMetaBanner && (connected === 'meta' && showAdAccountPicker && metaBanner === 'choose'
      ? <p className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">{text('اكتمل ربط Meta. اختر الآن حساب الإعلانات وصفحة فيسبوك وحساب إنستغرام لحملاتك. ', 'Meta is connected. Now choose the ad account, Facebook Page and Instagram account for your campaigns. ')}<a href="#meta-ad-account-picker" className="font-bold standard-link">{text('اذهب إلى الاختيار', 'Go to the choice')}</a></p>
      : <p className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">{text(`اكتمل ربط ${platformLabel(connected, true)} ورُصدت الحسابات المتاحة. راجع حالة كل حساب أدناه.`, `${platformLabel(connected, false)} is connected and its available accounts were discovered. Review each account below.`)}</p>)}
    {!canManage && <p className="rounded-xl border border-[rgba(107,66,38,0.14)] bg-white p-4 text-base text-charcoal">{text('ربط الحسابات وفصلها متاح لمن يملك صلاحية «إدارة الحسابات المتصلة» في التسويق. اطلبها من مسؤول مساحة العمل.', 'Connecting and disconnecting accounts is open to people with the Marketing “manage connected accounts” permission. Ask your workspace administrator.')}</p>}
    {redirectError && <p className="rounded-xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">{text(...(REDIRECT_MESSAGES[redirectError] ?? ['لم يكتمل الربط. ابدأ طلباً جديداً وراجع صلاحيات المنصة.', 'The connection was not completed. Start a new request and review platform permissions.']))}</p>}
    {notice && <p className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">{notice}</p>}
    {erased && <EraseConnectionNotice code={erased.code} name={erased.name} ar={ar} onClose={() => setErased(null)} />}
    {actionError && <p className="rounded-xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">{actionError}</p>}
    {legacyUsed && <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4" aria-label={text('حساب الشركة الخاص', 'Company-owned account')}>
      <h2 className="font-bold text-chocolate">{text('حساب الشركة الخاص', 'Company-owned account')}</h2>
      <p className="mt-2 text-base text-charcoal">{text('يستخدم هذا الإصدار حساب Meta المرتبط بإعدادات الشركة للإعلانات. يبقى هذا الوضع مدعوماً إلى جانب الحسابات المسجلة.', 'This deployment uses the company-configured Meta account for advertising. This fallback remains supported alongside registered accounts.')}</p>
    </section>}
    {legacyError && <p className="text-sm text-chocolate" role="status">{text('تعذر فحص وضع حساب الشركة الخاص؛ حالة الحسابات المسجلة ظاهرة أدناه.', 'The company-owned account fallback could not be checked; registered account status is shown below.')}</p>}
    {loading && <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3" role="status" aria-label={text('جارٍ تحميل الحسابات المتصلة', 'Loading connected accounts')}>
      {orderedConnectionCards(socialConnectPlatformEnabled).map(card => <div key={card.key} className="h-48 animate-pulse rounded-2xl bg-[#E8D9C0]" aria-hidden="true" />)}
    </div>}
    {error && !loading && <section className="rounded-2xl bg-[#F6DED8] p-5 text-[#8E2F22]" role="alert">
      <p>{text('تعذر تحميل الحسابات. لم تتغير بياناتك؛ أعد المحاولة.', 'Accounts could not be loaded. Your data is unchanged; try again.')}</p>
      <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={() => void load()}>{text('إعادة المحاولة', 'Try again')}</Button>
    </section>}
    {rows && !loading && <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
      {orderedConnectionCards(socialConnectPlatformEnabled).map(card => <ConnectionCard key={card.key} card={card} rows={rows} ar={ar} canManage={canManage} primary={card.key === primaryKey} busy={busy} paidAdsOn={moduleOn('paid_ads')}
        onConnect={card => { if (card.key === 'meta' && metaLoginStored && cardStatus(card, rows) === 'connected' && !pickerSummary?.needsReconnect) setConnectingAgain(true); else void connect(card); }} onDisconnect={setDisconnecting} onRefreshRows={refreshRows} onReaddStart={() => { setActionError(''); setNotice(''); }}
        reconnectAnyway={card.key === 'meta' && showAdAccountPicker && Boolean(pickerSummary?.needsReconnect)} connectAgain={card.key === 'meta' && metaLoginStored} connectedBy={connectedBy}
        onErased={(code, name) => { setNotice(''); setActionError(''); setErased({ code, name }); setPickerKey(key => key + 1); void load(); }}
        onGone={() => { setErased(null); setActionError(''); setNotice(eraseGoneText(ar)); setPickerKey(key => key + 1); void load(); }} />)}
    </div>}
    {rows && showAdAccountPicker && metaCard && <MetaAdAccountPicker key={`meta-${pickerKey}`} ar={ar} canManage={canManage}
      onReconnect={() => void connect(metaCard)} reconnecting={busy === 'connect:meta'}
      onChanged={() => void load()} onSummary={onPickerSummary} />}
    {rows && showGoogleAccountChoice && googleCard && <>
      <GoogleAdsAccountChoice key={`google-${pickerKey}`} ar={ar} canManage={canManage}
        onReconnect={() => void connect(googleCard)} onChanged={() => void load()} />
      {serviceOn('/api/google-ads') && <GoogleAdsBillingLink ar={ar} />}
    </>}
    {rows && showLinkedinAds && linkedinCard && <LinkedInAdsBillingAdmin key={`linkedin-${pickerKey}`} ar={ar} canManage={canManage}
      onReconnect={() => void connect(linkedinCard)} reconnecting={busy === 'connect:linkedin'} />}
    <ConfirmModal
      open={connectingAgain}
      danger={false}
      title={text('ربط Meta مرة أخرى؟', 'Connect Meta again?')}
      message={<>
        <span>{text('حساباتك في Meta متصلة الآن. إن ألغيت لدى Meta فلن يتغير شيء.', 'Your Meta accounts are connected now. If you cancel at Meta, nothing changes.')}</span>
        <span className="mt-3 block">{text('إن سجّلت الدخول بحساب آخر أو اخترت حسابات أقل، فقد يتوقف وصل عن استخدام الحسابات الحالية: ', 'If you sign in with another account or choose fewer accounts, Wassel may stop using the current ones: ')}<bdi className="font-bold">{metaAccounts.filter(account => account.account_kind !== 'business').map(account => accountDisplayName(account, ar)).join(ar ? '، ' : ', ')}</bdi>{text('. للاحتفاظ بها اخترها كلها من جديد.', '. To keep them, choose all of them again.')}</span>
        {connectingAgain && disconnectBlockers.length > 0 && <span className="mt-3 block rounded-xl bg-[#F6DED8] p-3 text-[#8E2F22]" role="alert">
          {text('هذه الحملات تعمل على الحساب الحالي أو بقي من ميزانيتها، وستبقى في Meta دون أن يديرها وصل إن استُبدل الحساب:', 'These campaigns run on the current account or have budget left. If the account is replaced, they stay in Meta with nothing in Wassel managing them:')}
          <span className="mt-1 block">{disconnectBlockers.map(campaign => campaign.name).join(ar ? '، ' : ', ')}</span>
        </span>}
      </>}
      confirmLabel={text('المتابعة إلى Meta', 'Continue to Meta')}
      cancelLabel={text('إبقاء الربط الحالي', 'Keep the current connection')}
      busy={Boolean(busy)}
      onClose={() => setConnectingAgain(false)}
      onConfirm={() => { setConnectingAgain(false); if (metaCard) void connect(metaCard); }}
    />
    <ConfirmModal
      open={Boolean(disconnecting)}
      title={text('فصل هذا الحساب؟', 'Disconnect this account?')}
      message={<>
        <span>{text('سيُحذف رمز الوصول من مساحة الشركة ويتوقف استخدام الحساب في النشر والإعلانات. لن يُحذف الحساب لدى المنصة.', 'The access token will be deleted from the company workspace and this account will stop being used for publishing and ads. The platform account itself will not be deleted.')}</span>
        {disconnecting?.platform === 'google_ads' && disconnecting.account_kind === 'login' && disconnecting.mode === 'client_owned' && <span className="mt-3 block">
          {text('يبقى وصل ظاهراً في حسابك على Google حتى تزيله من هناك.', 'Wassel stays listed in your Google Account until you remove it there.')}
        </span>}
        {disconnecting?.mode === 'client_owned' && <span className="mt-3 block">{text('يُحذف سجل الحساب من وصل نهائياً خلال ', 'Its record is permanently removed from Wassel within ')}<bdi>30</bdi>{text(' يوماً من الفصل.', ' days of disconnecting.')}</span>}
        {disconnectBlockers.length > 0 && <span className="mt-3 block rounded-xl bg-[#F6DED8] p-3 text-[#8E2F22]" role="alert">
          {text('هذه الحملات ستبقى تعمل وتصرف في Meta، ولن يديرها شيء في وصل بعد الفصل. أوقفها أولاً:', 'These campaigns will keep running and spending in Meta, with nothing in Wassel managing them after you disconnect. Pause them first:')}
          <span className="mt-1 block">{disconnectBlockers.map(campaign => campaign.name).join('، ')}</span>
        </span>}
      </>}
      confirmLabel={text('فصل الحساب', 'Disconnect account')}
      cancelLabel={text('إبقاء الحساب', 'Keep account')}
      busy={Boolean(busy)}
      onClose={() => setDisconnecting(null)}
      onConfirm={() => void confirmDisconnect()}
    />
  </div>;
}
