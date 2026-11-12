import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ReceiptText } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import DateTimePicker from '@/pages/Records/components/DateTimePicker';
import GoogleTransparency from './GoogleTransparency';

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

export const WASSEL_AD_FEE_LABEL = 'رسوم خدمة الإعلانات من وصل (30%)';
const DAY = 86_400_000;
const accountDay = (time = Date.now()) => new Date(time + 3 * 3_600_000).toISOString().slice(0, 10);
const initialRange = () => ({ from: accountDay(Date.now() - 29 * DAY), to: accountDay() });

export function spendMoney(value: number | string, ar: boolean): string {
  const amount = Number(value);
  const formatted = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0);
  return `${formatted} ${ar ? 'ريال' : 'SAR'}`;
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

function LoadingRows() {
  return <div className="space-y-3" role="status" aria-label="جارٍ تحميل الإنفاق">
    {[0, 1, 2].map(row => <div key={row} className="h-20 animate-pulse rounded-2xl bg-sand" />)}
  </div>;
}

export default function SpendPage() {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const [range, setRange] = useState(initialRange);
  const [rows, setRows] = useState<SpendStatementRow[] | null>(null);
  const [error, setError] = useState('');
  const [showLoading, setShowLoading] = useState(false);
  const generation = useRef(0);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (from: string, to: string) => {
    const ticket = ++generation.current;
    setError('');
    setShowLoading(false);
    if (loadingTimer.current) clearTimeout(loadingTimer.current);
    loadingTimer.current = setTimeout(() => setShowLoading(true), 300);
    try {
      const result = await readSpendStatement(from, to);
      if (generation.current === ticket) setRows(result);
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
  }, [ar]);

  useEffect(() => {
    void load(range.from, range.to);
    return () => {
      generation.current += 1;
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
    };
  }, []);

  const chooseDays = (days: number) => setRange({ from: accountDay(Date.now() - (days - 1) * DAY), to: accountDay() });
  const total = (key: 'platform_spend' | 'fee' | 'total' | 'impressions' | 'clicks') => (rows ?? []).reduce((sum, row) => sum + Number(row[key]), 0);
  const invalidRange = !range.from || !range.to || range.from > range.to;
  const columns = [
    text('الحملة', 'Campaign'), text('إنفاق المنصة', 'Platform spend'), WASSEL_AD_FEE_LABEL,
    text('الإجمالي', 'Total'), text('النقرات', 'Clicks'), text('مرات الظهور', 'Impressions'),
  ];

  return <main className="mx-auto max-w-7xl space-y-6 bg-[#F8F5E9] p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-sm text-[#6B4226]"><Link to="/m/campaigns">{text('الإعلانات المدفوعة', 'Paid ads')}</Link> / {text('كشف الإنفاق', 'Spend statement')}</p>
        <h1 className="mt-2 text-2xl md:text-3xl font-extrabold text-[#302820]">{text('إنفاق الإعلانات ورسوم وصل', 'Ad spend and Wassel fees')}</h1>
        <p className="mt-2 text-base leading-7 text-[#6B4226]">{text('إنفاق المنصة منفصل دائماً عن رسوم الخدمة. لا تُضاف ضريبة هنا؛ تُحصّل عند شحن المحفظة.', 'Platform spend is always separate from the service fee. No tax is added here; it is collected when the wallet is topped up.')}</p>
      </div>
      <Link className="app-btn" to="/m/campaigns">{text('العودة إلى الحملات', 'Back to campaigns')}</Link>
    </div>

    <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4 md:p-6" aria-labelledby="spend-range-title">
      <h2 id="spend-range-title" className="text-xl font-bold text-[#302820]">{text('الفترة', 'Date range')}</h2>
      <div className="mt-4 flex flex-wrap gap-2" aria-label={text('فترات سريعة', 'Quick date ranges')}>
        {[7, 30, 90].map(days => <button key={days} type="button" className={`min-h-11 rounded-full px-4 py-2 text-base font-bold ${range.to === accountDay() && range.from === accountDay(Date.now() - (days - 1) * DAY) ? 'bg-[#6B4226] text-[#F8F5E9]' : 'bg-[#E8D9C0] text-[#302820]'}`} onClick={() => chooseDays(days)}>
          {text(`آخر ${days} يوماً`, `Last ${days} days`)}
        </button>)}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-base font-bold text-[#302820]"><span className="mb-2 block">{text('من', 'From')}</span><DateTimePicker mode="date" value={range.from} onChange={from => setRange(current => ({ ...current, from }))} /></label>
        <label className="block text-base font-bold text-[#302820]"><span className="mb-2 block">{text('إلى', 'To')}</span><DateTimePicker mode="date" value={range.to} onChange={to => setRange(current => ({ ...current, to }))} /></label>
      </div>
      <p className="mt-3 text-base text-[#6B4226]"><bdi>{rangeText(range.from, range.to, ar)}</bdi></p>
      {invalidRange && <p className="mt-2 text-base text-[#8E2F22]" role="alert">{text('اختر تاريخ بداية لا يتجاوز تاريخ النهاية.', 'Choose a start date that does not follow the end date.')}</p>}
      <button type="button" className="app-btn primary mt-4 min-h-11" disabled={invalidRange || showLoading} onClick={() => void load(range.from, range.to)}>{text('عرض الإنفاق', 'Show spend')}</button>
    </section>

    {error && <section className="rounded-2xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">
      <p>{error}</p><button type="button" className="app-btn mt-3" onClick={() => void load(range.from, range.to)}>{text('إعادة المحاولة', 'Try again')}</button>
    </section>}
    {showLoading && <LoadingRows />}
    {rows && !showLoading && !error && <>
      <dl className="grid gap-4 sm:grid-cols-3">
        {([['platform_spend', text('إنفاق المنصة', 'Platform spend')], ['fee', WASSEL_AD_FEE_LABEL], ['total', text('الإجمالي', 'Total')]] as const).map(([key, label]) => <div key={key} className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4">
          <dt className="text-base text-[#6B4226]">{label}</dt><dd className="mt-2 text-xl font-extrabold text-[#302820]"><bdi dir="ltr">{spendMoney(total(key), ar)}</bdi></dd>
        </div>)}
      </dl>
      {!rows.length ? <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-8 text-center">
        <ReceiptText className="mx-auto text-[#B8734F]" size={32} aria-hidden="true" />
        <h2 className="mt-4 text-xl font-bold text-[#302820]">{text('لا يوجد إنفاق مسجل في هذه الفترة', 'No recorded spend in this period')}</h2>
        <p className="mt-2 text-base text-[#6B4226]">{text('تظهر هنا أرقام المنصة ورسوم وصل بعد استيراد الإنفاق وتسويته.', 'Platform numbers and Wassel fees appear here after spend is imported and settled.')}</p>
        <Link className="app-btn primary mt-4 inline-flex" to="/m/campaigns">{text('فتح الحملات', 'Open campaigns')}</Link>
      </section> : <section aria-label={text('الإنفاق حسب الحملة', 'Spend by campaign')}>
        <div className="hidden overflow-x-auto rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white md:block">
          <table className="w-full min-w-[960px] border-collapse text-start">
            <thead><tr className="bg-[#E8D9C0]">{columns.map((label, index) => <th key={label} className={`p-4 text-start text-base text-[#302820] ${index === 0 ? 'sticky right-0 bg-[#E8D9C0]' : ''}`} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={`${row.platform}:${row.campaign_ref}`} className="border-t border-[rgba(107,66,38,0.10)]">
              <th className="sticky right-0 bg-white p-4 text-start text-base text-[#302820]" scope="row"><bdi>{row.campaign_ref}</bdi><span className="mt-1 block text-sm font-normal text-[#6B4226]">{row.platform === 'meta' ? text('ميتا', 'Meta') : row.platform}</span></th>
              <td className="p-4 text-base text-[#302820]"><bdi dir="ltr">{spendMoney(row.platform_spend, ar)}</bdi></td>
              <td className="p-4 text-base text-[#302820]"><bdi dir="ltr">{spendMoney(row.fee, ar)}</bdi></td>
              <td className="p-4 text-base font-bold text-[#302820]"><bdi dir="ltr">{spendMoney(row.total, ar)}</bdi></td>
              <td className="p-4 text-base text-[#302820]"><bdi dir="ltr">{spendNumber(row.clicks, ar)}</bdi></td>
              <td className="p-4 text-base text-[#302820]"><bdi dir="ltr">{spendNumber(row.impressions, ar)}</bdi></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="space-y-4 md:hidden">{rows.map(row => <article key={`${row.platform}:${row.campaign_ref}`} className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4">
          <h2 className="text-xl font-bold text-[#302820]"><bdi>{row.campaign_ref}</bdi></h2>
          <p className="mt-1 text-base text-[#6B4226]">{row.platform === 'meta' ? text('ميتا', 'Meta') : row.platform}</p>
          <dl className="mt-4 space-y-3 text-base">
            <div><dt className="text-[#6B4226]">{text('إنفاق المنصة', 'Platform spend')}</dt><dd className="font-bold text-[#302820]"><bdi dir="ltr">{spendMoney(row.platform_spend, ar)}</bdi></dd></div>
            <div><dt className="text-[#6B4226]">{WASSEL_AD_FEE_LABEL}</dt><dd className="font-bold text-[#302820]"><bdi dir="ltr">{spendMoney(row.fee, ar)}</bdi></dd></div>
            <div className="border-t border-[rgba(107,66,38,0.10)] pt-3"><dt className="text-[#6B4226]">{text('الإجمالي', 'Total')}</dt><dd className="text-xl font-extrabold text-[#302820]"><bdi dir="ltr">{spendMoney(row.total, ar)}</bdi></dd></div>
            <div className="flex gap-8"><div><dt className="text-[#6B4226]">{text('النقرات', 'Clicks')}</dt><dd><bdi dir="ltr">{spendNumber(row.clicks, ar)}</bdi></dd></div><div><dt className="text-[#6B4226]">{text('مرات الظهور', 'Impressions')}</dt><dd><bdi dir="ltr">{spendNumber(row.impressions, ar)}</bdi></dd></div></div>
          </dl>
        </article>)}</div>
      </section>}
    </>}
    <GoogleTransparency />
  </main>;
}
