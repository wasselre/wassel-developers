import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ReceiptText } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import DateTimePicker from '@/pages/Records/components/DateTimePicker';
import GoogleTransparency from './GoogleTransparency';
import MetaAccountOverview from './MetaAccountOverview';
import ClientOwnedSpend from './ClientOwnedSpend';
import { platformLabel } from '../connections/model';
import { adFeeBase, feePctText, readCurrentAdsFeePct, spendFeeDisplay } from './fee';

export interface SpendStatementRow {
  campaign_ref: string;
  platform: string;
  external_campaign_id: string | null;
  platform_spend: number | string;
  fee: number | string;
  total: number | string;
  impressions: number | string;
  clicks: number | string;
}

const DAY = 86_400_000;
const accountDay = (time = Date.now()) => new Date(time + 3 * 3_600_000).toISOString().slice(0, 10);
export const QUICK_DAYS = [7, 30, 90] as const;
export const daysRange = (days: number, now = Date.now()) => ({ from: accountDay(now - (days - 1) * DAY), to: accountDay(now) });
const initialRange = () => daysRange(30);
export const validRange = (range: { from: string; to: string }) => Boolean(range.from && range.to && range.from <= range.to);

export function spendMoney(value: number | string, ar: boolean): string {
  const amount = Number(value);
  const formatted = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0);
  return `${formatted} ${ar ? 'ريال' : 'SAR'}`;
}

/** Money in a sentence: only the figure is isolated, so the unit follows the reading direction. */
export function Money({ value, ar }: { value: number | string; ar: boolean }) {
  const amount = Number(value);
  const figure = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0);
  return <span><bdi>{figure}</bdi> {ar ? 'ريال' : 'SAR'}</span>;
}

function spendNumber(value: number | string, ar: boolean): string {
  return new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { maximumFractionDigits: 0 }).format(Number(value));
}

function rangeText(from: string, to: string, ar: boolean): string {
  const format = (day: string) => new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) === accountDay().slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  return `${format(from)} – ${format(to)}`;
}

export async function readSpendStatement(from: string, to: string): Promise<SpendStatementRow[]> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data, error } = await supabase.rpc('app_ad_spend_statement', { p_from: from, p_to: to });
  if (error) throw error;
  return (data ?? []) as SpendStatementRow[];
}

function LoadingRows({ label }: { label: string }) {
  return <div className="space-y-3" role="status" aria-label={label}>
    {[0, 1, 2].map(row => <div key={row} className="h-20 animate-pulse rounded-2xl bg-sand" />)}
  </div>;
}

export default function SpendPage({ readFee = readCurrentAdsFeePct }: { readFee?: () => Promise<number | null> } = {}) {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const [range, setRange] = useState(initialRange);
  // The range whose numbers are on screen; the label never describes a range that was not loaded.
  const [loaded, setLoaded] = useState<{ from: string; to: string } | null>(null);
  const [rows, setRows] = useState<SpendStatementRow[] | null>(null);
  const [error, setError] = useState('');
  const [showLoading, setShowLoading] = useState(false);
  // The fee setting now (0 while the fee switch is off). Read beside the statement, never blocking it; an
  // unread fee (null: refused, failed or timed out) is read again with the next load or "Try again".
  const [currentFee, setCurrentFee] = useState<number | null | undefined>(undefined);
  const feeValue = useRef<number | null | undefined>(undefined);
  const feeReading = useRef(false);
  const generation = useRef(0);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (from: string, to: string) => {
    const ticket = ++generation.current;
    setError('');
    setShowLoading(false);
    if (loadingTimer.current) clearTimeout(loadingTimer.current);
    loadingTimer.current = setTimeout(() => setShowLoading(true), 300);
    if (!feeReading.current && (feeValue.current === undefined || feeValue.current === null)) {
      feeReading.current = true;
      void readFee().catch(() => null).then(value => { feeValue.current = value; setCurrentFee(value); })
        .finally(() => { feeReading.current = false; });
    }
    try {
      const result = await readSpendStatement(from, to);
      if (generation.current === ticket) {
        setRows(result);
        setLoaded({ from, to });
      }
    } catch (cause) {
      if (generation.current === ticket) {
        const permission = typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === '42501';
        setError(permission
          ? text('لا تملك صلاحية عرض الإنفاق. اطلبها من مسؤول مساحة التسويق.', 'You cannot view ad spend. Ask a Marketing workspace administrator for access.')
          : text('تعذر تحميل كشف الإنفاق. لم تتغير بياناتك؛ أعد المحاولة.', 'The spend statement could not be loaded. Your data is unchanged; try again.'));
      }
    } finally {
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
      if (generation.current === ticket) setShowLoading(false);
    }
  }, [ar, readFee]);

  useEffect(() => {
    void load(range.from, range.to);
    return () => {
      generation.current += 1;
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
    };
  }, []);

  // A chip or a date pick loads at once; an impossible range waits with its message.
  const choose = (next: { from: string; to: string }) => {
    setRange(next);
    if (validRange(next)) void load(next.from, next.to);
  };
  const total = (key: 'platform_spend' | 'fee' | 'total' | 'impressions' | 'clicks') => (rows ?? []).reduce((sum, row) => sum + Number(row[key]), 0);
  const invalidRange = !validRange(range);
  // No fee for now (owner, 16 Nov): the fee appears only while one is on, or where a row was charged one.
  const fee = spendFeeDisplay(currentFee, rows ?? []);
  // The percentage is isolated so it reads «30%» inside the Arabic label.
  const feeLabel: ReactNode = fee.pct === null ? adFeeBase(ar) : <>{adFeeBase(ar)} (<bdi>{feePctText(fee.pct)}%</bdi>)</>;
  // With no fee, platform spend is the total: one money figure, never the same amount twice.
  const spendLabel = fee.show ? text('إنفاق المنصة', 'Platform spend') : text('إجمالي الإنفاق', 'Total spend');
  const columns: Array<[string, ReactNode]> = [
    ['campaign', text('الحملة', 'Campaign')], ['platform_spend', spendLabel],
    ...(fee.show ? [['fee', feeLabel], ['total', text('الإجمالي', 'Total')]] as Array<[string, ReactNode]> : []),
    ['clicks', text('النقرات', 'Clicks')], ['impressions', text('مرات الظهور', 'Impressions')],
  ];
  const tiles: Array<['platform_spend' | 'fee' | 'total', ReactNode]> = fee.show
    ? [['platform_spend', spendLabel], ['fee', feeLabel], ['total', text('الإجمالي', 'Total')]]
    : [['platform_spend', spendLabel]];

  return <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6" dir={ar ? 'rtl' : 'ltr'}>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <nav aria-label={text('مسار الصفحة', 'Breadcrumb')} className="text-sm text-[#6B4226]"><Link to="/m/campaigns" className="standard-link">{text('الإعلانات', 'Ads')}</Link> / <span aria-current="page">{text('كشف الإنفاق', 'Spend statement')}</span></nav>
        <h1 className="mt-2 text-2xl md:text-3xl font-extrabold text-[#302820]">{fee.show ? text('إنفاق الإعلانات ورسوم وصل', 'Ad spend and Wassel fees') : text('إنفاق الإعلانات', 'Ad spend')}</h1>
        <p className="mt-2 text-base leading-7 text-[#6B4226]">{fee.show
          ? text('إنفاق المنصة منفصل دائماً عن رسوم الخدمة. لا تُضاف ضريبة هنا؛ تُحصّل عند شحن المحفظة.', 'Platform spend is always separate from the service fee. No tax is added here; it is collected when the wallet is topped up.')
          : text('ما صرفته المنصات على حملاتك. لا تُضاف ضريبة هنا؛ تُحصّل عند شحن المحفظة.', 'What the platforms spent on your campaigns. No tax is added here; it is collected when the wallet is topped up.')}</p>
      </div>
      <Link className="app-btn" to="/m/campaigns">{text('العودة إلى الحملات', 'Back to campaigns')}</Link>
    </div>

    <MetaAccountOverview />

    <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4 md:p-6" aria-labelledby="spend-range-title">
      <h2 id="spend-range-title" className="text-xl font-bold text-[#302820]">{text('الفترة', 'Date range')}</h2>
      <div className="mt-4 flex flex-wrap gap-2" aria-label={text('فترات سريعة', 'Quick date ranges')}>
        {QUICK_DAYS.map(days => {
          const quick = daysRange(days);
          const on = range.from === quick.from && range.to === quick.to;
          return <button key={days} type="button" aria-pressed={on} disabled={showLoading && on} className={`min-h-11 rounded-full px-4 py-2 text-base font-bold ${on ? 'bg-[#302820] text-[#F8F5E9]' : 'bg-[#E8D9C0] text-[#302820]'}`} onClick={() => choose(quick)}>
            {text(`آخر ${days} يوماً`, `Last ${days} days`)}
          </button>;
        })}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-base font-bold text-[#302820]"><span className="mb-2 block">{text('من', 'From')}</span><DateTimePicker mode="date" value={range.from} onChange={from => choose({ ...range, from })} /></label>
        <label className="block text-base font-bold text-[#302820]"><span className="mb-2 block">{text('إلى', 'To')}</span><DateTimePicker mode="date" value={range.to} onChange={to => choose({ ...range, to })} /></label>
      </div>
      {loaded && <p className="mt-3 text-base text-[#6B4226]" aria-live="polite">{text('الأرقام المعروضة:', 'Showing:')} <bdi>{rangeText(loaded.from, loaded.to, ar)}</bdi></p>}
      {invalidRange && <p className="mt-2 text-base text-[#8E2F22]" role="alert">{text('اختر تاريخ بداية لا يتجاوز تاريخ النهاية.', 'Choose a start date that does not follow the end date.')}</p>}
    </section>

    {error && <section className="rounded-2xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">
      <p>{error}</p><button type="button" className="app-btn mt-3" disabled={invalidRange} onClick={() => void load(range.from, range.to)}>{text('إعادة المحاولة', 'Try again')}</button>
    </section>}
    {showLoading && <LoadingRows label={text('جارٍ تحميل الإنفاق', 'Loading ad spend')} />}
    {rows && !showLoading && !error && <>
      <dl className={`grid gap-4 ${fee.show ? 'sm:grid-cols-3' : 'grid-cols-1'}`}>
        {tiles.map(([key, label]) => <div key={key} className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4">
          <dt className="text-base text-[#6B4226]">{label}</dt><dd className="mt-2 text-xl font-extrabold text-[#302820]"><Money value={total(key)} ar={ar} /></dd>
        </div>)}
      </dl>
      {!rows.length ? <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-8 text-center">
        <ReceiptText className="mx-auto text-[#B8734F]" size={32} aria-hidden="true" />
        <h2 className="mt-4 text-xl font-bold text-[#302820]">{text('لا يوجد إنفاق مسجل في هذه الفترة', 'No recorded spend in this period')}</h2>
        <p className="mt-2 text-base text-[#6B4226]">{fee.show
          ? text('تظهر هنا أرقام المنصة ورسوم وصل بعد استيراد الإنفاق وتسويته.', 'Platform numbers and Wassel fees appear here after spend is imported and settled.')
          : text('تظهر هنا أرقام المنصة بعد استيراد الإنفاق وتسويته.', 'Platform numbers appear here after spend is imported and settled.')}</p>
        <Link className="app-btn mt-4 inline-flex" to="/m/campaigns">{text('فتح الحملات', 'Open campaigns')}</Link>
      </section> : <section aria-label={text('الإنفاق حسب الحملة', 'Spend by campaign')}>
        <div className="hidden overflow-x-auto rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white md:block">
          <table className={`w-full ${fee.show ? 'min-w-[960px]' : 'min-w-[720px]'} border-collapse text-start`}>
            <thead><tr className="bg-[#E8D9C0]">{columns.map(([key, label], index) => <th key={key} className={`p-4 text-start text-base text-[#302820] ${index === 0 ? 'sticky start-0 bg-[#E8D9C0]' : ''}`} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={`${row.platform}:${row.campaign_ref}`} className="border-t border-[rgba(107,66,38,0.10)]">
              <th className="sticky start-0 bg-white p-4 text-start text-base text-[#302820]" scope="row"><bdi>{row.campaign_ref}</bdi><span className="mt-1 block text-sm font-normal text-[#6B4226]">{platformLabel(row.platform, ar)}</span></th>
              <td className="p-4 text-base text-[#302820]"><Money value={row.platform_spend} ar={ar} /></td>
              {fee.show && <td className="p-4 text-base text-[#302820]"><Money value={row.fee} ar={ar} /></td>}
              {fee.show && <td className="p-4 text-base font-bold text-[#302820]"><Money value={row.total} ar={ar} /></td>}
              <td className="p-4 text-base text-[#302820]"><bdi>{spendNumber(row.clicks, ar)}</bdi></td>
              <td className="p-4 text-base text-[#302820]"><bdi>{spendNumber(row.impressions, ar)}</bdi></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="space-y-4 md:hidden">{rows.map(row => <article key={`${row.platform}:${row.campaign_ref}`} className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4">
          <h2 className="text-xl font-bold text-[#302820]"><bdi>{row.campaign_ref}</bdi></h2>
          <p className="mt-1 text-base text-[#6B4226]">{platformLabel(row.platform, ar)}</p>
          <dl className="mt-4 space-y-3 text-base">
            <div><dt className="text-[#6B4226]">{spendLabel}</dt><dd className={fee.show ? 'font-bold text-[#302820]' : 'text-xl font-extrabold text-[#302820]'}><Money value={row.platform_spend} ar={ar} /></dd></div>
            {fee.show && <div><dt className="text-[#6B4226]">{feeLabel}</dt><dd className="font-bold text-[#302820]"><Money value={row.fee} ar={ar} /></dd></div>}
            {fee.show && <div className="border-t border-[rgba(107,66,38,0.10)] pt-3"><dt className="text-[#6B4226]">{text('الإجمالي', 'Total')}</dt><dd className="text-xl font-extrabold text-[#302820]"><Money value={row.total} ar={ar} /></dd></div>}
            <div className="flex gap-8"><div><dt className="text-[#6B4226]">{text('النقرات', 'Clicks')}</dt><dd><bdi>{spendNumber(row.clicks, ar)}</bdi></dd></div><div><dt className="text-[#6B4226]">{text('مرات الظهور', 'Impressions')}</dt><dd><bdi>{spendNumber(row.impressions, ar)}</bdi></dd></div></div>
          </dl>
        </article>)}</div>
      </section>}
    </>}
    <ClientOwnedSpend range={loaded} ar={ar} />
    <GoogleTransparency />
  </div>;
}
