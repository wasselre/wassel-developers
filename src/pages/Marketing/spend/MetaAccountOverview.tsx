// B23, Meta option (b): the client's own Meta ad account on the spend page. Meta bills the client's card
// directly; Wassel shows the account's money and payment state and opens Meta's own payment pop-up when no
// payment method is on the account. Read-only: nothing here changes anything at Meta or in the wallet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CreditCard } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { loadMetaBillingOverview, MetaBillingLoadError } from '@/lib/metaBilling/client';
import { openAdsPaymentDialog, paymentDialogSettings, type DialogSettings } from '@/lib/metaBilling/paymentDialog';
import type { MetaBillingOverview, PaymentNote, PaymentState } from '@/lib/metaBilling/overview';

type Ok = Extract<MetaBillingOverview, { state: 'ok' }>;
type Status =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string; attempt: number }
  | { kind: 'hidden' }
  | { kind: 'ready'; overview: MetaBillingOverview };

const STATUS_WORDS: Record<number, [string, string]> = {
  1: ['نشط', 'Active'], 2: ['معطّل', 'Disabled'], 3: ['عليه مبلغ غير مسدد', 'Unsettled'], 7: ['قيد مراجعة ميتا', 'Under Meta review'],
  8: ['قيد التسوية', 'Pending settlement'], 9: ['في فترة السماح', 'In grace period'], 100: ['قيد الإغلاق', 'Closing'], 101: ['مغلق', 'Closed'],
};

export function paymentWords(payment: PaymentState, note: PaymentNote | undefined, ar: boolean): { chip: string; tone: 'success' | 'danger' | 'quiet'; line: string } {
  const text = (arabic: string, english: string) => (ar ? arabic : english);
  if (payment === 'has_payment_method') {
    return { chip: text('توجد وسيلة دفع', 'Has a payment method'), tone: 'success',
      line: text('تحاسبك ميتا على هذه الوسيلة مباشرة عن إنفاق الإعلانات.', 'Meta charges this payment method directly for ad spend.') };
  }
  if (payment === 'none') {
    return { chip: text('لا توجد وسيلة دفع', 'No payment method'), tone: 'danger',
      line: text('لن تعرض ميتا إعلاناتك حتى تضيف وسيلة دفع.', 'Meta will not deliver your ads until you add a payment method.') };
  }
  const why = note === 'manage_task_missing'
    ? text('حسابك في ميتا لا يملك صلاحية «الإدارة» على حساب الإعلانات. اطلبها من مسؤول الحساب في ميتا ثم أعد القراءة.',
      'Your Meta login does not have the Manage task on this ad account. Ask the account admin in Meta, then check again.')
    : note === 'account_closed'
      ? text('ميتا لا تعرض وسيلة الدفع لحساب معطّل أو مغلق. راجع الحساب في مدير الإعلانات.',
        'Meta does not show the payment method of a disabled or closed account. Check the account in Ads Manager.')
      : text('لم نستطع قراءة وسيلة الدفع من ميتا. أعد القراءة بعد قليل.', 'We could not read the payment method from Meta. Check again shortly.');
  return { chip: text('حالة الدفع غير معروفة', 'Payment state unknown'), tone: 'quiet', line: why };
}

export function dialogReason(settings: DialogSettings, ar: boolean): string {
  if (settings.ready) return '';
  if (settings.reason === 'other_origin') {
    return ar ? `تفتح نافذة الدفع من ميتا من العنوان المسجّل لدى ميتا فقط: ${settings.origin ?? ''}` : `Meta's payment window opens only from the address registered with Meta: ${settings.origin ?? ''}`;
  }
  return ar ? 'نافذة الدفع من ميتا غير مفعّلة بعد في وصل. أضف وسيلة الدفع من مدير الإعلانات في ميتا.' : 'Meta\'s payment window is not switched on in Wassel yet. Add the payment method in Meta Ads Manager.';
}

function money(value: number | null, currency: string, ar: boolean) {
  if (value === null) return <span>{ar ? 'لم تُرسله ميتا' : 'Not sent by Meta'}</span>;
  const figure = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  const unit = currency === 'SAR' ? (ar ? 'ريال' : 'SAR') : currency;
  return <span><Num>{figure}</Num> {unit}</span>;
}

export interface MetaAccountOverviewProps {
  /** Tests replace the network and the pop-up. */
  load?: () => Promise<MetaBillingOverview>;
  openDialog?: (adAccountId: string) => Promise<void>;
  settings?: DialogSettings;
  allowed?: boolean;
}

export default function MetaAccountOverview({ load = loadMetaBillingOverview, openDialog = id => openAdsPaymentDialog(id), settings, allowed }: MetaAccountOverviewProps) {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => (ar ? arabic : english);
  const permitted = useHas('marketing', 'ads.meta_billing');
  const may = allowed ?? permitted;
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [notice, setNotice] = useState('');
  const [opening, setOpening] = useState(false);
  const failures = useRef(0);
  const ticket = useRef(0);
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
      failures.current += 1;
      setStatus({ kind: 'failed', attempt: failures.current, message: cause instanceof MetaBillingLoadError && cause.kind === 'signed_out'
        ? text('انتهت الجلسة. سجّل الدخول مجدداً ثم أعد المحاولة.', 'Your session ended. Sign in again, then try again.')
        : text('تعذر تحميل حساب إعلانات ميتا. لم يتغير شيء؛ أعد المحاولة.', 'The Meta ad account could not be loaded. Nothing changed; try again.') });
      throw cause;
    }
  }, [load, ar]);

  useEffect(() => {
    if (!may) return;
    void read().catch(() => undefined);
    return () => { ticket.current += 1; };
  }, [may]);

  if (!may || status.kind === 'hidden') return null;

  const frame = (children: React.ReactNode) => <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4 md:p-6" aria-labelledby="meta-account-title">
    <h2 id="meta-account-title" className="text-xl font-bold text-[#302820]">{text('حساب إعلانات ميتا', 'Meta ad account')}</h2>
    <p className="mt-2 text-base leading-7 text-[#6B4226]">{text('تحاسبك ميتا مباشرة على وسيلة الدفع في حسابك. وصل لا تدفع لميتا ولا تحجز من محفظتك لهذا الحساب.', 'Meta bills the payment method on your own account directly. Wassel does not pay Meta and holds nothing from your wallet for this account.')}</p>
    <div className="mt-4">{children}</div>
  </section>;

  if (status.kind === 'loading') return frame(<LoadingShapes variant="cards" rows={1} label={text('جارٍ تحميل حساب إعلانات ميتا', 'Loading the Meta ad account')} />);
  if (status.kind === 'failed') return frame(<FailedState message={status.message} attempt={status.attempt} onRetry={async () => { await read(); }} />);

  const overview = status.overview;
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
  if (overview.state !== 'ok') return null;
  const ok: Ok = overview;
  const words = paymentWords(ok.payment, ok.paymentNote, ar);
  const statusWords = ok.account.accountStatus !== null ? STATUS_WORDS[ok.account.accountStatus] : undefined;

  const addPayment = async () => {
    setOpening(true);
    setNotice('');
    try {
      await openDialog(ok.account.id);
      const after = await read().catch(() => null);
      if (after?.state === 'ok') {
        setNotice(after.payment === 'has_payment_method'
          ? text('قرأنا الحساب من ميتا: توجد وسيلة دفع الآن.', 'We read the account from Meta: it now has a payment method.')
          : text('قرأنا الحساب من ميتا: لم تُضف وسيلة دفع بعد.', 'We read the account from Meta: no payment method was added yet.'));
      }
    } catch {
      setNotice(text('لم تُفتح نافذة الدفع من ميتا. لم يتغير شيء؛ اسمح بالنوافذ المنبثقة ثم أعد المحاولة.', 'Meta\'s payment window did not open. Nothing changed; allow pop-ups, then try again.'));
    } finally {
      setOpening(false);
    }
  };

  return frame(<>
    <div className="flex flex-wrap items-center gap-3">
      <StatusChip tone={words.tone}>{words.chip}</StatusChip>
      {ok.paymentLabel && <span className="text-base text-[#6B4226]"><bdi>{ok.paymentLabel}</bdi></span>}
      {statusWords && <StatusChip tone={ok.account.accountStatus === 1 ? 'sand' : 'danger'}>{text(`الحساب: ${statusWords[0]}`, `Account: ${statusWords[1]}`)}</StatusChip>}
    </div>
    <p className="mt-3 text-base leading-7 text-[#302820]">{words.line}</p>
    {ok.payment !== 'has_payment_method' && <div className="mt-4">
      {dialog.ready || dialog.reason !== 'off'
        ? <Button icon={<CreditCard aria-hidden="true" />} busy={opening} disabled={!dialog.ready} disabledReason={dialogReason(dialog, ar) || undefined} onClick={() => void addPayment()}>
          {text('إضافة وسيلة دفع', 'Add payment method')}
        </Button>
        : <p className="text-base text-[#6B4226]">{dialogReason(dialog, ar)}</p>}
    </div>}
    {notice && <p className="mt-3 text-base text-[#302820]" role="status">{notice}</p>}
    <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div><dt className="text-base text-[#6B4226]">{text('عملة الحساب', 'Account currency')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]"><Num>{ok.account.currency}</Num></dd></div>
      <div><dt className="text-base text-[#6B4226]">{text('أنفقت منذ البداية', 'Amount spent')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{money(ok.account.amountSpent, ok.account.currency, ar)}</dd></div>
      <div><dt className="text-base text-[#6B4226]">{text('حد الإنفاق', 'Spending limit')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{ok.account.spendCap === null ? text('بلا حد', 'No limit') : money(ok.account.spendCap, ok.account.currency, ar)}</dd></div>
      <div><dt className="text-base text-[#6B4226]">{text('المستحق لميتا', 'Due to Meta')}</dt><dd className="mt-1 text-lg font-bold text-[#302820]">{money(ok.account.balance, ok.account.currency, ar)}</dd></div>
    </dl>
    <h3 className="mt-6 text-lg font-bold text-[#302820]">{text('الحملات النشطة', 'Active campaigns')}</h3>
    {ok.campaigns.length === 0
      ? <p className="mt-2 text-base text-[#6B4226]">{text('لا توجد حملات نشطة على هذا الحساب في آخر استيراد من ميتا.', 'No active campaigns on this account in the last import from Meta.')}</p>
      : <ul className="mt-2 divide-y divide-[rgba(107,66,38,0.10)]">{ok.campaigns.map(campaign => <li key={campaign.metaId} className="py-3">
        <p className="text-base font-bold text-[#302820]"><bdi>{campaign.name}</bdi></p>
        <p className="mt-1 text-base text-[#6B4226]">
          {campaign.lifetimeBudget !== null ? <>{text('الميزانية الكاملة: ', 'Lifetime budget: ')}{money(campaign.lifetimeBudget, ok.account.currency, ar)}</>
            : campaign.dailyBudget !== null ? <>{text('الميزانية اليومية: ', 'Daily budget: ')}{money(campaign.dailyBudget, ok.account.currency, ar)}</>
              : text('الميزانية على مستوى المجموعات الإعلانية', 'Budget set on the ad sets')}
          {' · '}
          {campaign.spend !== null ? <>{text('أُنفق: ', 'Spent: ')}{money(campaign.spend, ok.account.currency, ar)}</> : text('لم يُستورد الإنفاق بعد', 'Spend not imported yet')}
        </p>
      </li>)}</ul>}
    <div className="mt-4">
      <Button tone="quiet" busy={opening} onClick={() => { setNotice(''); void read().catch(() => undefined); }}>{text('قراءة الحالة من ميتا مجدداً', 'Check again with Meta')}</Button>
    </div>
  </>);
}
