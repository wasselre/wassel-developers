import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useCan } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { buildGoogleTransparency, type GoogleTransparencyRow, type GoogleTransparencySourceRow } from '../../../../api/_lib/ads/googleTransparency';

function monthBounds(month: string): { from: string; to: string } {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  return { from: `${month}-01`, to: new Date(Date.UTC(year, index + 1, 0)).toISOString().slice(0, 10) };
}

export async function readGoogleTransparency(month: string): Promise<GoogleTransparencyRow[]> {
  if (!supabase) throw new Error('backend_unavailable');
  const { from, to } = monthBounds(month);
  const { data, error } = await supabase.rpc('app_google_ads_insights', { p_from: from, p_to: to });
  if (error) throw error;
  return buildGoogleTransparency((data ?? []) as GoogleTransparencySourceRow[]);
}

export default function GoogleTransparency() {
  const ar = useAppStore(state => state.language === 'ar');
  const access = useCan('marketing', 'ads.spend_view');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - index, 1)).toISOString().slice(0, 7);
  });
  const [month, setMonth] = useState(months[0]!);
  const [rows, setRows] = useState<GoogleTransparencyRow[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    setError(false);
    try { setRows(await readGoogleTransparency(month)); }
    catch { setRows(null); setError(true); }
  }, [month]);
  useEffect(() => { if (access !== 'none') void load(); }, [access, load]);
  if (access === 'none') return null;
  const number = (value: number) => new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { maximumFractionDigits: 0 }).format(value);
  const money = (value: number, currency: string) => `${new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} ${currency === 'SAR' && ar ? 'ريال' : currency}`;
  return <section className="rounded-2xl border border-[rgba(107,66,38,0.14)] bg-white p-4 md:p-6" aria-labelledby="google-transparency-title">
    <h2 id="google-transparency-title" className="text-xl font-bold text-[#302820]">{text('كشف Google Ads الشهري', 'Monthly Google Ads statement')}</h2>
    <p className="mt-2 text-base leading-7 text-[#6B4226]">{text('تكلفة Google الفعلية لكل حساب، منفصلة عن رسوم خدمة وصل. لا تشمل هذه الأرقام ضريبة إضافية.', 'Actual Google cost for each account, separate from Wassel’s service fee. These figures include no additional tax.')}</p>
    <div className="mt-4 flex flex-wrap gap-2" aria-label={text('شهر الكشف', 'Statement month')}>
      {months.map(value => <button key={value} type="button" aria-pressed={month === value} className={`min-h-11 rounded-full px-4 py-2 text-base font-bold ${month === value ? 'bg-[#6B4226] text-[#F8F5E9]' : 'bg-[#E8D9C0] text-[#302820]'}`} onClick={() => { setMonth(value); setRows(null); }}>
        <bdi>{new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}-01T00:00:00Z`))}</bdi>
      </button>)}
    </div>
    {error && <div className="mt-4 rounded-2xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">
      <p>{text('تعذر تحميل كشف Google. تحقق من صلاحية عرض الإنفاق ثم أعد المحاولة.', 'The Google statement could not be loaded. Check your spend-view permission and try again.')}</p>
      <button type="button" className="app-btn mt-3" onClick={() => void load()}>{text('إعادة المحاولة', 'Try again')}</button>
    </div>}
    {!rows && !error && <p className="mt-4 text-base text-[#6B4226]" role="status">{text('جارٍ تحميل كشف Google…', 'Loading the Google statement…')}</p>}
    {rows && !rows.length && <p className="mt-4 rounded-2xl bg-[#F8F5E9] p-4 text-base text-[#6B4226]">{text('لا توجد تكلفة مسجلة من Google في هذا الشهر.', 'No Google cost is recorded for this month.')}</p>}
    {rows?.map(row => <article key={`${row.customerId}:${row.month}:${row.currency}`} className="mt-4 rounded-2xl border border-[rgba(107,66,38,0.14)] p-4">
      <h3 className="text-lg font-bold text-[#302820]">{text('حساب Google Ads', 'Google Ads account')} <bdi dir="ltr">{row.customerId}</bdi></h3>
      <p className="mt-1 text-base text-[#6B4226]"><bdi dir="ltr">{row.month}</bdi></p>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div><dt className="text-base text-[#6B4226]">{text('التكلفة الفعلية من Google', 'Actual Google cost')}</dt><dd className="mt-1 text-xl font-extrabold text-[#302820]"><bdi dir="ltr">{money(row.googleSpend, row.currency)}</bdi></dd></div>
        <div><dt className="text-base text-[#6B4226]">{text('رسوم خدمة وصل (30%)', 'Wassel service fee (30%)')}</dt><dd className="mt-1 text-xl font-extrabold text-[#302820]"><bdi dir="ltr">{money(row.wasselFee, row.currency)}</bdi></dd></div>
        <div><dt className="text-base text-[#6B4226]">{text('النقرات', 'Clicks')}</dt><dd className="mt-1 text-xl font-bold text-[#302820]"><bdi dir="ltr">{number(row.clicks)}</bdi></dd></div>
        <div><dt className="text-base text-[#6B4226]">{text('مرات الظهور', 'Impressions')}</dt><dd className="mt-1 text-xl font-bold text-[#302820]"><bdi dir="ltr">{number(row.impressions)}</bdi></dd></div>
        <div><dt className="text-base text-[#6B4226]">{text('العملة', 'Currency')}</dt><dd className="mt-1 text-xl font-bold text-[#302820]"><bdi dir="ltr">{row.currency}</bdi></dd></div>
      </dl>
    </article>)}
  </section>;
}
