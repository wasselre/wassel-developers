// B23, Meta option (b): the client's own Meta ad account on the spend page. Meta bills the client's card
// directly; Wassel shows the account's money and payment state and opens Meta's own payment pop-up when the
// client must act. Read-only: nothing here changes anything at Meta or in the wallet.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { CreditCard, ExternalLink } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { formatFull } from '@/components/ui/standard/dates';
import { loadMetaBillingOverview, MetaBillingLoadError } from '@/lib/metaBilling/client';
import { loadMetaSdk, openAdsPaymentDialog, paymentDialogSettings, type DialogSettings } from '@/lib/metaBilling/paymentDialog';
import {
  CLOSED_STATUSES, metaBillingPageUrl, UNPAID_STATUSES, type MetaBillingOverview, type PaymentNote, type PaymentState,
} from '@/lib/metaBilling/overview';

type Ok = Extract<MetaBillingOverview, { state: 'ok' }>;
type Status =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string; attempt: number }
  | { kind: 'signed_out' }
  | { kind: 'hidden' }
  | { kind: 'ready'; overview: MetaBillingOverview };

const STATUS_WORDS: Record<number, [string, string]> = {
  1: ['نشط', 'Active'], 2: ['معطّل', 'Disabled'], 3: ['عليه مبلغ غير مسدد', 'Unsettled'], 7: ['قيد مراجعة ميتا', 'Under Meta review'],
  8: ['قيد التسوية', 'Pending settlement'], 9: ['في فترة السماح', 'In grace period'], 100: ['قيد الإغلاق', 'Closing'], 101: ['مغلق', 'Closed'],
};
/** disable_reason values read from the Ad Account reference (2026-11-15); any other value gets the general line. */
const DISABLE_WORDS: Record<number, [string, string]> = {
  1: ['بسبب مخالفة لسياسات الإعلانات', 'for an advertising policy issue'],
  3: ['بسبب مخاطر في الدفع', 'because of a payment risk'],
  7: ['وأغلقته نهائياً', 'and closed it permanently'],
  9: ['لعدم استخدامه', 'because it was not used'],
  15: ['لاحتمال اختراقه', 'because it may be compromised'],
};
const CLOSED_HINT_MS = 5000;

export function paymentWords(payment: PaymentState, note: PaymentNote | undefined, ar: boolean, connection?: Ok['connection']): { chip: string; tone: 'success' | 'danger' | 'quiet'; line: string } {
  const text = (arabic: string, english: string) => (ar ? arabic : english);
  if (payment === 'has_payment_method') {
    return { chip: text('توجد وسيلة دفع', 'Has a payment method'), tone: 'success',
      line: text('تحاسبك ميتا على هذه الوسيلة مباشرة عن إنفاق الإعلانات.', 'Meta charges this payment method directly for ad spend.') };
  }
  if (payment === 'none') {
    return { chip: text('لا توجد وسيلة دفع', 'No payment method'), tone: 'danger',
      line: text('لن تعرض ميتا إعلاناتك حتى تضيف وسيلة دفع.', 'Meta will not deliver your ads until you add a payment method.') };
  }
  let why: string;
  if (note === 'manage_task_missing') {
    const who = connection?.connectedBy ? (ar ? connection.connectedBy.ar : connection.connectedBy.en) : '';
    const login = connection?.name ?? '';
    why = who && login
      ? text(`ربط ${who} الحساب عبر «${login}»، وهذا الدخول لا يملك صلاحية «الإدارة» على حساب الإعلانات في ميتا. اطلبها من مسؤول الحساب في ميتا ثم أعد القراءة.`,
        `${who} connected the account through “${login}”, and that login does not have the Manage task on this ad account in Meta. Ask the account admin in Meta, then check again.`)
      : text('دخول ميتا الذي رُبط به الحساب لا يملك صلاحية «الإدارة» على حساب الإعلانات. اطلبها من مسؤول الحساب في ميتا ثم أعد القراءة.',
        'The Meta login the account was connected with does not have the Manage task on this ad account. Ask the account admin in Meta, then check again.');
  } else if (note === 'account_closed') {
    why = text('ميتا لا تعرض وسيلة الدفع لحساب معطّل أو مغلق. راجع الحساب في صفحة الفوترة لدى ميتا.',
      'Meta does not show the payment method of a disabled or closed account. Check the account on Meta\'s billing page.');
  } else {
    why = text('لم نستطع قراءة وسيلة الدفع من ميتا. أعد القراءة بعد قليل.', 'We could not read the payment method from Meta. Check again shortly.');
  }
  return { chip: text('حالة الدفع غير معروفة', 'Payment state unknown'), tone: 'quiet', line: why };
}

/** Why Meta's pop-up cannot open here, in plain words (no addresses on screen). */
export function dialogReason(settings: DialogSettings, ar: boolean): string {
  if (settings.ready) return '';
  if (settings.reason === 'other_origin') {
    return ar ? 'تفتح نافذة الدفع من ميتا من عنوان وصل المسجّل لدى ميتا فقط. افتح الفوترة في ميتا بدلاً من ذلك.'
      : 'Meta\'s payment window opens only from the Wassel address registered with Meta. Open billing in Meta instead.';
  }
  return ar ? 'نافذة الدفع من ميتا غير مفعّلة بعد في وصل. افتح الفوترة في ميتا لإضافة وسيلة الدفع.'
    : 'Meta\'s payment window is not switched on in Wassel yet. Open billing in Meta to add the payment method.';
}

export function currencyWords(code: string, ar: boolean): string {
  if (code === 'SAR') return ar ? 'ريال سعودي' : 'Saudi riyal';
  try {
    return new Intl.DisplayNames([ar ? 'ar' : 'en'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function money(value: number | null, currency: string, ar: boolean): ReactNode {
  if (value === null) return <span>{ar ? 'لم تُرسله ميتا' : 'Not sent by Meta'}</span>;
  const figure = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  const unit = currency === 'SAR' ? (ar ? 'ريال' : 'SAR') : currency;
  return <span className="whitespace-nowrap"><Num>{figure}</Num> {unit}</span>;
}

function when(value: string | null, ar: boolean): string {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return formatFull(new Date(value), new Date(), ar ? 'ar' : 'en');
}

function BillingLink({ adAccountId, ar, linkRef }: { adAccountId: string; ar: boolean; linkRef?: React.Ref<HTMLAnchorElement> }) {
  const href = metaBillingPageUrl(adAccountId);
  if (!href) return null;
  return <a ref={linkRef} href={href} target="_blank" rel="noopener noreferrer"
    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[rgba(107,66,38,0.30)] bg-white px-4 text-base font-bold text-[#6B4226] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#B8734F]">
    <ExternalLink size={20} aria-hidden="true" />
    {ar ? 'فتح الفوترة في مدير إعلانات ميتا' : 'Open billing in Meta Ads Manager'}
  </a>;
}

export interface MetaAccountOverviewProps {
  /** Tests replace the network, the SDK and the pop-up. */
  load?: () => Promise<MetaBillingOverview>;
  openDialog?: (adAccountId: string) => Promise<void>;
  preload?: () => Promise<unknown>;
  settings?: DialogSettings;
  allowed?: boolean;
}

export default function MetaAccountOverview({
  load = loadMetaBillingOverview, openDialog = id => openAdsPaymentDialog(id), preload = loadMetaSdk, settings, allowed,
}: MetaAccountOverviewProps) {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => (ar ? arabic : english);
  // The same permission as the spend statement on this page (BW-8).
  const permitted = useHas('marketing', 'ads.spend_view');
  const may = allowed ?? permitted;
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [notice, setNotice] = useState('');
  const [popupFailure, setPopupFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [opening, setOpening] = useState(false);
  const [closedHint, setClosedHint] = useState(false);
  const [rereading, setRereading] = useState(false);
  const [sdkFailed, setSdkFailed] = useState(false);
  const failures = useRef(0);
  const ticket = useRef(0);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const billingLinkRef = useRef<HTMLAnchorElement>(null);
  const dialog = settings ?? paymentDialogSettings();

  const read = useCallback(async (): Promise<MetaBillingOverview | null> => {
    const mine = ++ticket.current;
    try {
      const overview = await load();
      if (ticket.current !== mine) return null;
      setStatus(overview.state === 'off' || overview.state === 'not_client_owned' ? { kind: 'hidden' } : { kind: 'ready', overview });
      return overview;
    } catch (cause) {
      if (ticket.current !== mine) return null;
      if (cause instanceof MetaBillingLoadError && cause.kind === 'no_access') { setStatus({ kind: 'hidden' }); return null; }
      if (cause instanceof MetaBillingLoadError && cause.kind === 'signed_out') { setStatus({ kind: 'signed_out' }); return null; }
      failures.current += 1;
      setStatus({ kind: 'failed', attempt: failures.current,
        message: text('تعذر تحميل حساب إعلانات ميتا. لم يتغير شيء؛ أعد المحاولة.', 'The Meta ad account could not be loaded. Nothing changed; try again.') });
      throw cause;
    }
  }, [load, ar]);

  useEffect(() => {
    if (!may) return;
    void read().catch(() => undefined);
    return () => { ticket.current += 1; };
  }, [may]);

  const overview = status.kind === 'ready' ? status.overview : null;
  const ok = overview?.state === 'ok' ? overview : null;
  const unpaid = ok?.account.accountStatus != null && UNPAID_STATUSES.has(ok.account.accountStatus);
  const wantsPopup = !!ok && (ok.payment === 'none' || unpaid);

  // Load Meta's SDK as soon as the button is shown (switch on), so the click opens the pop-up straight away.
  useEffect(() => {
    if (!wantsPopup || !dialog.ready) return;
    let live = true;
    preload().catch(() => { if (live) setSdkFailed(true); });
    return () => { live = false; };
  }, [wantsPopup, dialog.ready]);

  // While Meta's window is open, offer to check by hand after a few seconds.
  useEffect(() => {
    if (!opening) { setClosedHint(false); return; }
    const timer = window.setTimeout(() => setClosedHint(true), CLOSED_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [opening]);

  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);
  // The add button goes away when Meta's SDK cannot load: focus moves to the billing link that replaces it (UI-12).
  useEffect(() => { if (sdkFailed && popupFailure) billingLinkRef.current?.focus(); }, [sdkFailed, popupFailure?.attempt]);

  if (!may || status.kind === 'hidden') return null;

  const frame = (children: ReactNode, sentence = true) => <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4 md:p-6" aria-labelledby="meta-account-title">
    <h2 id="meta-account-title" className="text-xl font-bold text-[#302820]">{text('حساب إعلانات ميتا', 'Meta ad account')}</h2>
    {sentence && <p className="mt-2 text-base leading-7 text-[#6B4226]">{ok?.feeOnSpend
      ? text('تحاسبك ميتا مباشرة على وسيلة الدفع في حسابك. وصل لا تدفع لميتا، وتخصم من محفظتك رسوم خدمتها فقط على الإنفاق الفعلي.', 'Meta bills the payment method on your own account directly. Wassel does not pay Meta and charges your wallet only its service fee on real spend.')
      : text('تحاسبك ميتا مباشرة على وسيلة الدفع في حسابك. وصل لا تدفع لميتا ولا تخصم من محفظتك شيئاً لهذا الحساب.', 'Meta bills the payment method on your own account directly. Wassel does not pay Meta and charges nothing from your wallet for this account.')}</p>}
    <div className="mt-4">{children}</div>
  </section>;

  if (status.kind === 'loading') return frame(<LoadingShapes variant="cards" rows={1} label={text('جارٍ تحميل حساب إعلانات ميتا', 'Loading the Meta ad account')} />);
  if (status.kind === 'failed') return frame(<FailedState message={status.message} attempt={status.attempt} onRetry={async () => { await read(); }} />);
  if (status.kind === 'signed_out') {
    return frame(<EmptyState message={text('انتهت جلستك، لذلك لا نستطيع قراءة حساب ميتا الآن. سجّل الدخول مجدداً.', 'Your session ended, so the Meta account cannot be read now. Sign in again.')}
      action={{ label: text('تسجيل الدخول', 'Sign in'), onClick: () => navigate('/login') }} />, false);
  }
  if (!overview) return null;
  if (overview.state === 'choice_required') {
    return frame(<EmptyState message={overview.need === 'ad_account'
      ? text('يظهر هنا حساب إعلانات ميتا وحالة الدفع بعد اختيار الحساب في صفحة الربط.', 'Your Meta ad account and its payment state appear here once you choose the account on the connections page.')
      : text('يظهر هنا حساب إعلانات ميتا بعد اختيار الصفحة وحساب إنستغرام للحملات في صفحة الربط.', 'Your Meta ad account appears here once you choose the Page and Instagram account for campaigns on the connections page.')}
      action={{ label: text('فتح صفحة الربط', 'Open connections'), onClick: () => navigate('/m/connections') }} />);
  }
  if (overview.state === 'unavailable') {
    if (overview.reason === 'reconnect') {
      return frame(<EmptyState message={text('يحتاج ربط ميتا إلى إعادة الربط قبل قراءة الحساب.', 'The Meta connection needs reconnecting before the account can be read.')}
        action={{ label: text('إعادة الربط', 'Reconnect'), onClick: () => navigate('/m/connections') }} />);
    }
    return frame(<FailedState message={text('لم تُجب ميتا عن الحساب الآن. لم يتغير شيء؛ أعد المحاولة.', 'Meta did not answer about the account just now. Nothing changed; try again.')}
      attempt={failures.current + 1} onRetry={async () => { await read(); }} />);
  }
  if (!ok) return null;

  const words = paymentWords(ok.payment, ok.paymentNote, ar, ok.connection);
  const accountStatus = ok.account.accountStatus;
  const statusWords = accountStatus !== null ? STATUS_WORDS[accountStatus] : undefined;
  const closed = accountStatus !== null && CLOSED_STATUSES.has(accountStatus);
  const popupReady = dialog.ready && !sdkFailed;
  const manageMissing = ok.payment === 'unknown' && ok.paymentNote === 'manage_task_missing';

  const checkAgain = async () => {
    setRereading(true);
    setNotice('');
    try { await read(); } catch { /* the failed state says so */ } finally { setRereading(false); }
  };

  const afterPopup = async () => {
    setRereading(true);
    try {
      const after = await read().catch(() => null);
      if (after?.state === 'ok') {
        const stillUnpaid = after.account.accountStatus !== null && UNPAID_STATUSES.has(after.account.accountStatus);
        setNotice(after.payment === 'has_payment_method' && !stillUnpaid
          ? text('قرأنا الحساب من ميتا: توجد وسيلة دفع الآن.', 'We read the account from Meta: it now has a payment method.')
          : after.payment === 'has_payment_method'
            ? text('قرأنا الحساب من ميتا: توجد وسيلة دفع، والمبلغ المستحق لم يُسدَّد بعد.', 'We read the account from Meta: it has a payment method, and the amount due is not paid yet.')
            : text('قرأنا الحساب من ميتا: لم تُضف وسيلة دفع بعد.', 'We read the account from Meta: no payment method was added yet.'));
      }
    } finally {
      setRereading(false);
    }
  };

  const addPayment = async (fromBanner = false) => {
    setOpening(true);
    setNotice('');
    // A retry from the banner keeps the banner (and its attempt count) until the pop-up has opened.
    if (!fromBanner) setPopupFailure(null);
    try {
      await openDialog(ok.account.id);
      setPopupFailure(null);
    } catch (cause) {
      setOpening(false);
      const setup = cause instanceof Error && cause.message === 'meta_sdk_unavailable';
      if (setup) setSdkFailed(true);
      setPopupFailure(previous => ({ attempt: (previous?.attempt ?? 0) + 1, message: setup
        ? text('نافذة الدفع من ميتا غير مهيأة لهذا العنوان. تواصل مع وصل، ويمكنك فتح الفوترة في ميتا الآن.', 'Meta\'s payment window is not set up for this address. Contact Wassel; you can open billing in Meta meanwhile.')
        : text('لم تُفتح نافذة الدفع من ميتا. لم يتغير شيء؛ اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.', 'Meta\'s payment window did not open. Nothing changed; allow pop-ups for this site, then try again.') }));
      throw cause;
    }
    setOpening(false);
    await afterPopup();
  };

  const popupButton = (label: string) => <div className="mt-4 space-y-3">
    {popupReady && <p className="text-base text-[#6B4226]">{text('سجّل الدخول إلى فيسبوك بحساب شخص يدير المدفوعات لهذا الحساب الإعلاني.', 'Sign in to Facebook as someone who manages payments for this ad account.')}</p>}
    <div className="flex flex-wrap items-start gap-3">
      {popupReady && <Button icon={<CreditCard aria-hidden="true" />} busy={opening} onClick={() => void addPayment().catch(() => undefined)}>{label}</Button>}
      {(!popupReady || unpaid) && <BillingLink adAccountId={ok.account.id} ar={ar} linkRef={billingLinkRef} />}
    </div>
    {!popupReady && !sdkFailed && <p className="text-base text-[#6B4226]">{dialogReason(dialog, ar)}</p>}
    {opening && closedHint && <Button tone="secondary" busy={rereading} onClick={() => { setOpening(false); void afterPopup(); }}>
      {text('أغلقتُ نافذة ميتا — تحقق الآن', 'I closed Meta\'s window — check now')}
    </Button>}
  </div>;

  let disableLine = '';
  if (accountStatus === 2) {
    const reason = ok.account.disableReason !== null ? DISABLE_WORDS[ok.account.disableReason] : undefined;
    disableLine = reason
      ? text(`عطّلت ميتا هذا الحساب ${reason[0]}. راجع التفاصيل في صفحة الفوترة لدى ميتا.`, `Meta disabled this account ${reason[1]}. See the details on Meta's billing page.`)
      : text('عطّلت ميتا هذا الحساب. راجع السبب في صفحة الفوترة لدى ميتا.', 'Meta disabled this account. See the reason on Meta\'s billing page.');
  }

  return frame(<>
    <div className="flex flex-wrap items-center gap-3">
      <StatusChip tone={words.tone}>{words.chip}</StatusChip>
      {ok.paymentLabel && <span className="text-base text-[#6B4226]"><bdi>{ok.paymentLabel}</bdi></span>}
      {statusWords && <StatusChip tone={accountStatus === 1 ? 'sand' : 'danger'}>{text(`الحساب: ${statusWords[0]}`, `Account: ${statusWords[1]}`)}</StatusChip>}
    </div>
    <p className="mt-3 text-base leading-7 text-[#302820]">{words.line}</p>
    {unpaid && <p className="mt-2 text-base leading-7 text-[#8E2F22]">{text('لم تستطع ميتا تحصيل المبلغ من بطاقتك. سدّد المبلغ المستحق أو غيّر البطاقة في صفحة «الفوترة والمدفوعات» لدى ميتا.', 'Meta could not charge your card. Pay the amount due or change the card in Meta\'s Billing & payments.')}</p>}
    {disableLine && <p className="mt-2 text-base leading-7 text-[#8E2F22]">{disableLine}</p>}
    {manageMissing && <div className="mt-3">
      <Button tone="secondary" busy={rereading} onClick={() => void checkAgain()}>{text('قراءة الحالة من ميتا مجدداً', 'Check again with Meta')}</Button>
    </div>}
    {closed && <div className="mt-4"><BillingLink adAccountId={ok.account.id} ar={ar} /></div>}
    {!closed && ok.payment === 'none' && popupButton(text('إضافة وسيلة دفع في ميتا', 'Add a payment method in Meta'))}
    {!closed && ok.payment !== 'none' && unpaid && popupButton(text('تغيير وسيلة الدفع في ميتا', 'Change payment method in Meta'))}
    {popupFailure && <div className="mt-3">
      <FailureBanner message={popupFailure.message} attempt={popupFailure.attempt} onRetry={popupReady ? () => addPayment(true) : undefined} onClose={() => setPopupFailure(null)} />
    </div>}
    {notice && <p ref={noticeRef} tabIndex={-1} className="mt-3 text-base font-bold text-[#2F5634] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#B8734F]" role="status">{notice}</p>}
    <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div><dt className="text-base text-[#6B4226]">{text('عملة الحساب', 'Account currency')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{currencyWords(ok.account.currency, ar)} <span className="text-base font-medium text-[#6B4226]"><Num>{ok.account.currency}</Num></span></dd></div>
      <div><dt className="text-base text-[#6B4226]">{text('أنفقت منذ البداية', 'Amount spent')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{money(ok.account.amountSpent, ok.account.currency, ar)}</dd></div>
      <div><dt className="text-base text-[#6B4226]">{text('حد الإنفاق', 'Spending limit')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{ok.account.spendCap === null ? text('بلا حد', 'No limit') : money(ok.account.spendCap, ok.account.currency, ar)}</dd></div>
      <div><dt className="text-base text-[#6B4226]">{text('المستحق لميتا', 'Due to Meta')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{money(ok.account.balance, ok.account.currency, ar)}</dd></div>
    </dl>
    <p className="mt-2 text-base text-[#6B4226]">{text('قُرئ من ميتا: ', 'Read from Meta: ')}<Num>{when(ok.readAt, ar)}</Num></p>
    <h3 className="mt-6 text-lg font-bold text-[#302820]">{text('الحملات النشطة', 'Active campaigns')}</h3>
    <p className="mt-1 text-base text-[#6B4226]">{ok.spendReadAt
      ? <>{text('إنفاق الحملات حتى آخر استيراد: ', 'Campaign spend as of the last import: ')}<Num>{when(ok.spendReadAt, ar)}</Num></>
      : text('لم يُستورد إنفاق الحملات من ميتا بعد.', 'Campaign spend has not been imported from Meta yet.')}</p>
    {ok.campaigns.length === 0
      ? <p className="mt-2 text-base text-[#6B4226]">{text('لا توجد حملات نشطة على هذا الحساب في آخر استيراد من ميتا.', 'No active campaigns on this account in the last import from Meta.')}</p>
      : <ul className="mt-2 divide-y divide-[rgba(107,66,38,0.10)]">{ok.campaigns.map(campaign => <li key={campaign.metaId} className="py-3">
        <p className="text-base font-bold text-[#302820]"><bdi>{campaign.name}</bdi></p>
        <p className="mt-1 text-base text-[#6B4226]">
          {campaign.lifetimeBudget !== null ? <>{text('الميزانية الكاملة: ', 'Lifetime budget: ')}{money(campaign.lifetimeBudget, ok.account.currency, ar)}</>
            : campaign.dailyBudget !== null ? <>{text('الميزانية اليومية: ', 'Daily budget: ')}{money(campaign.dailyBudget, ok.account.currency, ar)}</>
              : text('الميزانية على مستوى المجموعات الإعلانية', 'Budget set on the ad sets')}
          {' · '}
          {campaign.spend !== null ? <>{text('أُنفق منذ بدء الحملة: ', 'Spent since the campaign started: ')}{money(campaign.spend, ok.account.currency, ar)}</> : text('لم يُستورد الإنفاق بعد', 'Spend not imported yet')}
        </p>
      </li>)}</ul>}
    {!manageMissing && <div className="mt-4">
      <Button tone="quiet" busy={rereading} onClick={() => void checkAgain()}>{text('قراءة الحالة من ميتا مجدداً', 'Check again with Meta')}</Button>
    </div>}
  </>);
}
