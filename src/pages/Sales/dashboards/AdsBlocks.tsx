/**
 * Paid ads in the dashboards' Marketing tab (owner request, 20 October 2026):
 * Meta's numbers (imported every 15 minutes) next to the people each ad brought
 * into the app, and what each of them cost. The three blocks share one request
 * per period and campaign. See docs/sales/dashboard-builder.md.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { dashboardsApi, type AdRow, type DashboardsApi, type MarketingAds } from '@/lib/dashboards/client';
import { periodTimes, type TabPeriod } from '@/lib/dashboards/catalog';

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
// one request per period and api, shared by the blocks on screen, kept for two minutes
const cache = new Map<string, { at: number; p: Promise<MarketingAds> }>();
function load(api: DashboardsApi, period: TabPeriod, campaign: string | null): Promise<MarketingAds> {
  const key = `${period}|${campaign ?? ''}`; const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 120_000) return hit.p;
  const t = periodTimes(period);
  const p = api.ads(t.from, t.to, campaign);
  cache.set(key, { at: Date.now(), p });
  p.catch(() => cache.delete(key));
  return p;
}

/** Paid ads for the period, all campaigns or one (Meta campaign id). */
export function useAds(api: DashboardsApi, period: TabPeriod, campaign: string | null = null) {
  const [data, setData] = useState<MarketingAds | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; setData(null); setError(''); load(api, period, campaign).then((d) => { if (live) setData(d); }, (e) => { if (live) setError(err(e)); }); return () => { live = false; }; }, [api, period, campaign]);
  return { data, error };
}

export function useFmt() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const loc = isAr ? 'ar-SA' : 'en-US';
  const num = (n: number | null | undefined, d = 0) => (n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(loc, { maximumFractionDigits: d }));
  const money = (n: number | null | undefined, currency: string | null) => {
    if (n == null || !Number.isFinite(n)) return '—';
    try { return new Intl.NumberFormat(loc, { style: 'currency', currency: currency || 'SAR', maximumFractionDigits: n < 100 ? 2 : 0 }).format(n); } catch { return num(n, 2); }
  };
  const t = (en: string, ar: string) => (isAr ? ar : en);
  return { isAr, num, money, t };
}
const per = (spend: number, n: number) => (n ? spend / n : null);

function Shell({ data, error, children }: { data: MarketingAds | null; error: string; children: (d: MarketingAds) => ReactNode }) {
  const { t } = useFmt();
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Loading Meta’s numbers…', 'جارٍ تحميل أرقام Meta…')}</p>;
  return <>{children(data)}</>;
}

/** The change against the period before, in percent; green when it is good news. */
function Delta({ now, before, lowerIsBetter = false, neutral = false }: { now: number | null; before: number | null; lowerIsBetter?: boolean; neutral?: boolean }) {
  if (now == null || before == null || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (!pct) return <span className="text-xs text-charcoal/50">=</span>;
  const good = (pct > 0) !== lowerIsBetter;
  return <span dir="ltr" className={`inline-block text-xs ${neutral ? 'text-charcoal/60' : good ? 'text-emerald-700' : 'text-red-700'}`}>{pct > 0 ? '+' : '−'}{Math.abs(pct)}%</span>;
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return <div className="rounded-xl bg-white border border-sand/50 p-3 min-w-0"><div className="text-xs text-charcoal/60">{label}</div>
    <div className="text-xl font-bold text-chocolate tabular-nums truncate">{value}</div><div className="flex flex-wrap gap-x-2 text-[11px] text-charcoal/55">{sub}</div></div>;
}

const STATUS: Record<string, [string, string, string]> = {
  ACTIVE: ['Running', 'يعمل', 'bg-emerald-50 text-emerald-800'], PAUSED: ['Paused', 'متوقف', 'bg-sand/50 text-charcoal/70'],
  CAMPAIGN_PAUSED: ['Campaign paused', 'الحملة متوقفة', 'bg-sand/50 text-charcoal/70'], ADSET_PAUSED: ['Ad set paused', 'المجموعة متوقفة', 'bg-sand/50 text-charcoal/70'],
  WITH_ISSUES: ['Has issues', 'به مشكلة', 'bg-red-50 text-red-800'], IN_PROCESS: ['Processing', 'قيد المعالجة', 'bg-amber-50 text-amber-800'],
  PENDING_REVIEW: ['In review', 'قيد المراجعة', 'bg-amber-50 text-amber-800'], DISAPPROVED: ['Rejected', 'مرفوض', 'bg-red-50 text-red-800'],
};
function Status({ s }: { s: string | null }) {
  const { isAr } = useFmt(); const x = STATUS[s ?? ''];
  return <span className={`rounded-full px-2 py-0.5 text-[11px] whitespace-nowrap ${x?.[2] ?? 'bg-sand/50 text-charcoal/70'}`}>{x ? (isAr ? x[1] : x[0]) : (s ?? '—')}</span>;
}

/** The period at a glance, against the one before, and each campaign. */
export function AdsOverview({ period, api = dashboardsApi, campaign = null }: { period: TabPeriod; api?: DashboardsApi; campaign?: string | null }) {
  const { num, money, t } = useFmt();
  const { data, error } = useAds(api, period, campaign);
  return <Shell data={data} error={error}>{(d) => {
    const n = d.totals.now, b = d.totals.before, cur = d.currency;
    const vs = <span>{t('before', 'قبلها')}: </span>;
    const tiles: [string, string, ReactNode][] = [
      [t('Meta spend', 'صرف Meta'), money(n.spend, cur), <>{vs}{money(b.spend, cur)} <Delta now={n.spend} before={b.spend} neutral /></>],
      [t('Impressions', 'الظهور'), num(n.impressions), <>{t('link clicks', 'نقرات')} {num(n.link_clicks)} · CTR {num(n.impressions ? (n.link_clicks / n.impressions) * 100 : null, 2)}%</>],
      [t('WhatsApp conversations', 'محادثات واتساب'), num(n.conversations), <>{t('cost each', 'تكلفة المحادثة')} {money(per(n.spend, n.conversations), cur)} <Delta now={per(n.spend, n.conversations)} before={per(b.spend, b.conversations)} lowerIsBetter /></>],
      [t('Leads in the app', 'عملاء من الإعلانات'), num(n.leads), <>{t('new', 'جدد')} {num(n.new_clients)} · {t('cost each', 'تكلفة العميل')} {money(per(n.spend, n.leads), cur)}</>],
      [t('Booked', 'حجزوا موعداً'), num(n.booked), <>{t('cost each', 'تكلفة الموعد')} {money(per(n.spend, n.booked), cur)}</>],
      [t('Visited', 'زاروا'), num(n.visited), <>{t('reserved', 'حجزوا وحدة')} {num(n.reserved)}</>],
    ];
    return <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">{tiles.map(([l, v, s]) => <Tile key={l} label={l} value={v} sub={s} />)}</div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-xs text-charcoal/55">{[t('Campaign', 'الحملة'), t('Status', 'الحالة'), t('Spend', 'الصرف'), t('Conversations', 'محادثات'), t('Leads', 'عملاء'), t('Cost per lead', 'تكلفة العميل'), t('Booked', 'مواعيد')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
        <tbody>{d.campaigns.map((c) => <tr key={c.meta_id} className="border-t border-sand/40">
          <td className="py-1.5 px-1 font-semibold text-chocolate">{c.name ?? c.meta_id}</td><td className="px-1"><Status s={c.status} /></td>
          <td className="px-1 tabular-nums">{money(c.spend, cur)}</td><td className="px-1 tabular-nums">{num(c.conversations)}</td>
          <td className="px-1 tabular-nums">{num(c.leads)}</td><td className="px-1 tabular-nums">{money(per(c.spend, c.leads), cur)}</td><td className="px-1 tabular-nums">{num(c.booked)}</td>
        </tr>)}</tbody></table>
        {!d.campaigns.length && <p className="text-sm text-charcoal/55">{t('No campaign spent in this period.', 'لا حملة صرفت في هذه الفترة.')}</p>}</div>
      <p className="text-[11px] text-charcoal/50">{t(
        `Meta's numbers updated ${d.updated_at ? new Date(d.updated_at).toLocaleString('en-GB', { timeZone: 'Asia/Riyadh' }) : '—'}; days ${d.from} to ${d.to}, compared with ${d.before_from} to ${d.before_to}. Conversations are Meta's count; leads are the people the app recorded from an ad's ManyChat tag, so an ad whose tag is not linked shows no leads.`,
        `آخر تحديث لأرقام Meta ${d.updated_at ? new Date(d.updated_at).toLocaleString('ar-SA', { timeZone: 'Asia/Riyadh' }) : '—'}؛ الأيام ${d.from} إلى ${d.to} مقارنة بـ ${d.before_from} إلى ${d.before_to}. المحادثات من عدّ Meta؛ والعملاء هم من سجلهم التطبيق من وسم الإعلان في ManyChat، فالإعلان غير المربوط لا يظهر له عملاء.`)}</p>
    </div>;
  }}</Shell>;
}

/** Every ad: spend, clicks, conversations, leads, bookings and what each cost. */
export function AdsPerAd({ period, api = dashboardsApi, campaign = null }: { period: TabPeriod; api?: DashboardsApi; campaign?: string | null }) {
  const { num, money, t } = useFmt();
  const { data, error } = useAds(api, period, campaign);
  return <Shell data={data} error={error}>{(d) => {
    const cur = d.currency;
    const withLeads = d.ads.filter((a) => a.leads > 0);
    const best = withLeads.length > 1 ? withLeads.reduce((x, y) => ((per(y.spend, y.leads) ?? Infinity) < (per(x.spend, x.leads) ?? Infinity) ? y : x)) : null;
    const tone = (a: AdRow) => (best && a.meta_id === best.meta_id ? 'bg-emerald-50/70' : a.spend >= 20 && !a.conversations && !a.leads ? 'bg-amber-50/70' : '');
    return <div className="space-y-2"><div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-xs text-charcoal/55">{[t('Ad', 'الإعلان'), t('Status', 'الحالة'), t('Spend', 'الصرف'), t('Impressions', 'الظهور'), 'CTR', t('Conversations', 'محادثات'), t('Per conversation', 'تكلفة المحادثة'), t('Leads', 'عملاء'), t('Per lead', 'تكلفة العميل'), t('Booked', 'مواعيد')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1 whitespace-nowrap">{h}</th>)}</tr></thead>
      <tbody>{d.ads.map((a) => <tr key={a.meta_id} className={`border-t border-sand/40 ${tone(a)}`}>
        <td className="py-1.5 px-1 min-w-[11rem]"><span className="font-semibold text-chocolate" dir="ltr">{a.name ?? a.meta_id}</span><span className="block text-[11px] text-charcoal/50" dir="ltr">{a.adset ?? ''}</span></td>
        <td className="px-1"><Status s={a.status} /></td>
        <td className="px-1 tabular-nums">{money(a.spend, cur)}</td><td className="px-1 tabular-nums">{num(a.impressions)}</td>
        <td className="px-1 tabular-nums">{num(a.impressions ? (a.link_clicks / a.impressions) * 100 : null, 2)}%</td>
        <td className="px-1 tabular-nums">{num(a.conversations)}</td><td className="px-1 tabular-nums">{money(per(a.spend, a.conversations), cur)}</td>
        <td className="px-1 tabular-nums">{num(a.leads)}{a.new_clients ? <span className="text-[11px] text-charcoal/50"> ({t('new', 'جدد')} {num(a.new_clients)})</span> : null}</td>
        <td className="px-1 tabular-nums">{money(per(a.spend, a.leads), cur)}</td><td className="px-1 tabular-nums">{num(a.booked)}</td>
      </tr>)}</tbody></table></div>
      {!d.ads.length && <p className="text-sm text-charcoal/55">{t('No ad spent in this period.', 'لا إعلان صرف في هذه الفترة.')}</p>}
      <p className="text-[11px] text-charcoal/50">{t('Green: the lowest cost per lead. Amber: spent 20 or more with no conversation or lead.', 'الأخضر: أقل تكلفة لكل عميل. الأصفر: صرف ٢٠ أو أكثر بلا محادثة ولا عميل.')}</p></div>;
  }}</Shell>;
}

/** Spend, conversations and leads each day. */
export function AdsDaily({ period, api = dashboardsApi, campaign = null }: { period: TabPeriod; api?: DashboardsApi; campaign?: string | null }) {
  const { num, money, t, isAr } = useFmt();
  const { data, error } = useAds(api, period, campaign);
  return <Shell data={data} error={error}>{(d) => {
    const max = Math.max(1, ...d.daily.map((x) => x.spend));
    if (d.daily.length === 1) {
      const x = d.daily[0]!;
      return <p className="text-sm">{money(x.spend, d.currency)} · {num(x.conversations)} {t('conversations', 'محادثة')} · {num(x.leads)} {t('leads', 'عميل')}</p>;
    }
    return <div className="space-y-1.5">{d.daily.map((x) => <div key={x.day} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-2 text-sm">
      <span className="text-xs text-charcoal/60">{new Date(`${x.day}T12:00:00+03:00`).toLocaleDateString(isAr ? 'ar-SA' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
      <span className="h-2.5 rounded-full bg-sand/40 overflow-hidden"><span className="block h-full bg-copper" style={{ width: `${Math.round((x.spend / max) * 100)}%` }} /></span>
      <span className="text-xs tabular-nums whitespace-nowrap"><b>{money(x.spend, d.currency)}</b> · {num(x.conversations)} {t('conv.', 'محادثة')} · {num(x.leads)} {t('leads', 'عميل')}</span>
    </div>)}</div>;
  }}</Shell>;
}
