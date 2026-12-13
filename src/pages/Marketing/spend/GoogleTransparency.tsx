import { withRiyal } from '@/components/ui/standard/format';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { supabase } from '@/lib/supabase';
import { useCan } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import type { Connection } from '@/lib/socialConnections';
import { CompactFilter } from '../MarketingFilterRow';
import { listConnections } from '../connections/client';
import { splitRevoked } from '../connections/model';
import { buildGoogleTransparency, type GoogleTransparencyRow, type GoogleTransparencySourceRow } from '../../../../api/_lib/ads/googleTransparency';
import './spend.css';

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

/** Whether the company has a live Google Ads connection; null when the list cannot be read. */
export async function hasGoogleAdsConnection(load: () => Promise<Connection[]> = listConnections): Promise<boolean | null> {
  try {
    return splitRevoked(await load()).live.some(row => row.platform === 'google_ads');
  } catch {
    return null;
  }
}

export function monthLabel(month: string, ar: boolean): string {
  return new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}

/** Actual Google cost only: a fee Wassel charged appears in the spend statement above, never estimated here. */
export default function GoogleTransparency({ loadConnections = listConnections }: { loadConnections?: () => Promise<Connection[]> }) {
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
  // Unknown (null) still shows the statement: only a readable list without Google hides it.
  const [hasGoogle, setHasGoogle] = useState<boolean | null | undefined>(undefined);
  const load = useCallback(async () => {
    setError(false);
    setRows(null);
    try { setRows(await readGoogleTransparency(month)); }
    catch { setRows(null); setError(true); }
  }, [month]);
  useEffect(() => {
    if (access === 'none') return;
    let live = true;
    void hasGoogleAdsConnection(loadConnections).then(value => { if (live) setHasGoogle(value); });
    return () => { live = false; };
  }, [access, loadConnections]);
  useEffect(() => { if (access !== 'none' && hasGoogle !== false && hasGoogle !== undefined) void load(); }, [access, hasGoogle, load]);
  if (access === 'none' || hasGoogle === false) return null;
  const number = (value: number) => new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { maximumFractionDigits: 0 }).format(value);
  const money = (value: number, currency: string) => { const figure = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value); return currency === 'SAR' ? <bdi>{withRiyal(figure, ar ? 'ar' : 'en')}</bdi> : <span><bdi>{figure}</bdi> <bdi>{currency}</bdi></span>; };
  return <section className="spend-card" aria-labelledby="google-transparency-title">
    <div className="spend-head">
      <div className="spend-title">
        <h2 id="google-transparency-title">{text('كشف Google Ads الشهري', 'Monthly Google Ads statement')}</h2>
        <HelpButton topic={text('كشف Google Ads الشهري', 'Monthly Google Ads statement')}>
          <p>{text('تكلفة Google الفعلية لكل حساب. لا تشمل هذه الأرقام ضريبة إضافية.', 'Actual Google cost for each account. These figures include no additional tax.')}</p>
        </HelpButton>
      </div>
      <CompactFilter filter={{ key: 'month', label: text('شهر الكشف', 'Statement month'), value: month, onChange: setMonth, options: months.map(value => ({ value, label: monthLabel(value, ar) })) }} />
    </div>
    {error && <div className="spend-failed" role="alert">
      <p>{text('تعذر تحميل كشف Google. تحقق من صلاحية عرض الإنفاق ثم أعد المحاولة.', 'The Google statement could not be loaded. Check your spend-view permission and try again.')}</p>
      <Button tone="secondary" onClick={() => void load()}>{text('إعادة المحاولة', 'Try again')}</Button>
    </div>}
    {!rows && !error && <div className="spend-loading" role="status" aria-label={text('جارٍ تحميل كشف Google', 'Loading the Google statement')}>
      <div aria-hidden="true" />
    </div>}
    {rows && !rows.length && <p className="spend-quiet">{text('لا توجد تكلفة مسجلة من Google في هذا الشهر.', 'No Google cost is recorded for this month.')}</p>}
    {rows?.map(row => <article key={`${row.customerId}:${row.month}:${row.currency}`} className="spend-row">
      <h3>{text('حساب Google Ads', 'Google Ads account')} <bdi>{row.customerId}</bdi> · <bdi>{monthLabel(row.month, ar)}</bdi></h3>
      <dl className="spend-facts spend-facts--four">
        <div><dt>{text('التكلفة الفعلية من Google', 'Actual Google cost')}</dt><dd className="spend-big">{money(row.googleSpend, row.currency)}</dd></div>
        <div><dt>{text('النقرات', 'Clicks')}</dt><dd><bdi>{number(row.clicks)}</bdi></dd></div>
        <div><dt>{text('مرات الظهور', 'Impressions')}</dt><dd><bdi>{number(row.impressions)}</bdi></dd></div>
        <div><dt>{text('العملة', 'Currency')}</dt><dd>{row.currency === 'SAR' ? text('ريال سعودي', 'Saudi riyal') : <bdi>{row.currency}</bdi>}</dd></div>
      </dl>
    </article>)}
  </section>;
}
