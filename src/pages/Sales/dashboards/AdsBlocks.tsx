/**
 * Paid ads in the dashboards' Marketing tab (owner request, 20 October 2026):
 * Meta's numbers (imported every 15 minutes) next to the people each ad brought
 * into the app, and what each of them cost. The three blocks share one request
 * per period and campaign. See docs/sales/dashboard-builder.md.
 */
import { withRiyal } from '@/components/ui/standard/format';
import { useCallback, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { dashboardsApi, type AdRow, type DashboardsApi, type MarketingAds } from '@/lib/dashboards/client';
import { periodTimes, type TabPeriod } from '@/lib/dashboards/catalog';

import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { NoAccessState } from '@/components/ui/standard/States';
import { DataList } from '@/components/ui/standard/DataList';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { useDashboardSession } from './DashboardSession';
import { dashboardAuthoritySnapshot, dashboardReadDenied, useDashboardAuthority, useDashboardRead } from './dashboardPrivate';

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
// one request per period and api, shared by the blocks on screen, kept for two minutes
const caches = new WeakMap<DashboardsApi, Map<string, { at: number; p: Promise<MarketingAds> }>>();
function load(api: DashboardsApi, period: TabPeriod, campaign: string | null): Promise<MarketingAds> {
  let cache = caches.get(api); if (!cache) { cache = new Map(); caches.set(api, cache); }
  const key = `${dashboardAuthoritySnapshot()}|${period}|${campaign ?? ''}`; const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 120_000) return hit.p;
  const t = periodTimes(period);
  const p = api.ads(t.from, t.to, campaign);
  cache.set(key, { at: Date.now(), p });
  p.catch(() => cache.delete(key));
  return p;
}

/** Paid ads for the period, all campaigns or one (Meta campaign id). */
export function useAds(api: DashboardsApi, period: TabPeriod, campaign: string | null = null) {
  const session = useDashboardSession(); api = session?.api ?? api;
  const authority = useDashboardAuthority(), read = useCallback(() => load(api, period, campaign), [api, period, campaign, authority]);
  const state = useDashboardRead(`ads:${authority}:${period}:${campaign}`, authority, read);
  return { data: state.data, error: state.error ? err(state.error) : '', attempt: state.attempt, reload: () => state.reload().then(() => undefined) };
}

export function useFmt() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const loc = isAr ? 'ar-SA-u-nu-latn' : 'en-US';
  const num = (n: number | null | undefined, d = 0) => (n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(loc, { maximumFractionDigits: d }));
  const money = (n: number | null | undefined, currency: string | null) => {
    if (n == null || !Number.isFinite(n)) return '—';
    // B6.2's order and unit; the rounding stays this block's own.
    if ((currency || 'SAR') === 'SAR') return withRiyal(num(n, n < 100 ? 2 : 0), isAr ? 'ar' : 'en');
    try { return new Intl.NumberFormat(loc, { style: 'currency', currency: currency || 'SAR', maximumFractionDigits: n < 100 ? 2 : 0 }).format(n); } catch { return num(n, 2); }
  };
  const t = (en: string, ar: string) => (isAr ? ar : en);
  return { isAr, num, money, t };
}
const per = (spend: number, n: number) => (n ? spend / n : null);

function Shell({ data, error, reload, attempt, children }: { data: MarketingAds | null; error: string; reload: () => Promise<void>; attempt: number; children: (d: MarketingAds) => ReactNode }) {
  const { t } = useFmt();
  if (dashboardReadDenied(error)) return <NoAccessState />;
  if (error) return <FailureBanner message={t('Meta’s numbers could not be loaded.', 'تعذّر تحميل أرقام Meta.')} attempt={attempt} placement="in-place" onRetry={reload} />;
  if (!data) return <p className="text-[16px] text-[color:var(--standard-earth)] flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Loading Meta’s numbers…', 'جارٍ تحميل أرقام Meta…')}</p>;
  return <>{children(data)}</>;
}

/** The change against the period before, in percent; green when it is good news. */
function Delta({ now, before, lowerIsBetter = false, neutral = false }: { now: number | null; before: number | null; lowerIsBetter?: boolean; neutral?: boolean }) {
  if (now == null || before == null || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (!pct) return <span className="text-[13px] text-[color:var(--standard-earth)]">=</span>;
  const good = (pct > 0) !== lowerIsBetter;
  return <span dir="ltr" className={`inline-block text-[13px] ${neutral ? 'text-[color:var(--standard-earth)]' : good ? 'text-[color:var(--standard-success)]' : 'text-[color:var(--standard-danger)]'}`}>{pct > 0 ? '+' : '−'}{Math.abs(pct)}%</span>;
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return <div className="rounded-xl bg-white border border-sand/50 p-3 min-w-0"><div className="text-[13px] text-[color:var(--standard-earth)]">{label}</div>
    <div className="text-xl font-bold text-chocolate tabular-nums truncate">{value}</div><div className="flex flex-wrap gap-x-2 text-[13px] text-[color:var(--standard-earth)]">{sub}</div></div>;
}

const STATUS: Record<string, [string, string, string]> = {
  ACTIVE: ['Running', 'يعمل', 'bg-emerald-50 text-emerald-800'], PAUSED: ['Paused', 'متوقف', 'bg-sand/50 text-[color:var(--standard-earth)]'],
  CAMPAIGN_PAUSED: ['Campaign paused', 'الحملة متوقفة', 'bg-sand/50 text-[color:var(--standard-earth)]'], ADSET_PAUSED: ['Ad set paused', 'المجموعة متوقفة', 'bg-sand/50 text-[color:var(--standard-earth)]'],
  WITH_ISSUES: ['Has issues', 'به مشكلة', 'bg-red-50 text-red-800'], IN_PROCESS: ['Processing', 'قيد المعالجة', 'bg-amber-50 text-amber-800'],
  PENDING_REVIEW: ['In review', 'قيد المراجعة', 'bg-amber-50 text-amber-800'], DISAPPROVED: ['Rejected', 'مرفوض', 'bg-red-50 text-red-800'],
};
function Status({ s }: { s: string | null }) {
  const { isAr } = useFmt(); const x = STATUS[s ?? ''];
  return <span className={`rounded-full px-2 py-0.5 text-[13px] whitespace-nowrap ${x?.[2] ?? 'bg-sand/50 text-[color:var(--standard-earth)]'}`}>{x ? (isAr ? x[1] : x[0]) : (s ?? '—')}</span>;
}

/** The period at a glance, against the one before, and each campaign. */
export function AdsOverview({ period, api = dashboardsApi, campaign = null }: { period: TabPeriod; api?: DashboardsApi; campaign?: string | null }) {
  const { num, money, t } = useFmt();
  const { data, error, attempt, reload } = useAds(api, period, campaign);
  return <Shell data={data} error={error} attempt={attempt} reload={reload}>{(d) => {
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
      <div className="dashboard-metric-grid">{tiles.map(([l, v, s]) => <Tile key={l} label={l} value={v} sub={s} />)}</div>
      <DataList rows={d.campaigns.map((campaign) => ({ ...campaign, id: campaign.meta_id }))} columns={[
        { key: 'name', label: t('Campaign', 'الحملة'), kind: 'text', primary: true, phone: 'title', value: (row) => row.name ?? t('Unnamed campaign', 'حملة دون اسم'), render: (row) => <>{row.name ?? t('Unnamed campaign', 'حملة دون اسم')}<span className="block"><Status s={row.status} /></span></> },
        { key: 'spend', label: t('Spend', 'الصرف'), kind: 'text', phone: 'number', render: (row) => money(row.spend, cur) },
        { key: 'conversations', label: t('Conversations', 'محادثات'), kind: 'number', phone: 'fact' },
        { key: 'leads', label: t('Leads', 'عملاء'), kind: 'number', phone: 'fact' },
        { key: 'cost', label: t('Cost per lead / booked', 'تكلفة العميل / المواعيد'), kind: 'text', phone: 'fact', render: (row) => <>{money(per(row.spend, row.leads), cur)} · {num(row.booked)} {t('booked', 'مواعيد')}</> },
      ]} empty={{ text: t('No campaign spent in this period.', 'لا حملة صرفت في هذه الفترة.') }} />
      <p className="dashboard-note">{t(`Meta's numbers updated ${d.updated_at ? formatFull(new Date(d.updated_at), new Date(), 'en') : '—'}; days ${formatDate(d.from.slice(0, 10), new Date(), 'en')} to ${formatDate(d.to.slice(0, 10), new Date(), 'en')}, compared with ${formatDate(d.before_from.slice(0, 10), new Date(), 'en')} to ${formatDate(d.before_to.slice(0, 10), new Date(), 'en')}. Conversations are Meta's count; leads are the people the app recorded from the ad on WhatsApp.`,
        `آخر تحديث لأرقام Meta ${d.updated_at ? formatFull(new Date(d.updated_at), new Date(), 'ar') : '—'}؛ الأيام ${formatDate(d.from.slice(0, 10))} إلى ${formatDate(d.to.slice(0, 10))} مقارنة بـ ${formatDate(d.before_from.slice(0, 10))} إلى ${formatDate(d.before_to.slice(0, 10))}. المحادثات من عدّ Meta؛ والعملاء هم من سجلهم التطبيق من الإعلان على واتساب.`)}</p>
    </div>;
  }}</Shell>;
}

/** Every ad: spend, clicks, conversations, leads, bookings and what each cost. */
export function AdsPerAd({ period, api = dashboardsApi, campaign = null }: { period: TabPeriod; api?: DashboardsApi; campaign?: string | null }) {
  const { num, money, t } = useFmt();
  const { data, error, attempt, reload } = useAds(api, period, campaign);
  return <Shell data={data} error={error} attempt={attempt} reload={reload}>{(d) => {
    const cur = d.currency;
    const withLeads = d.ads.filter((a) => a.leads > 0);
    const best = withLeads.length > 1 ? withLeads.reduce((x, y) => ((per(y.spend, y.leads) ?? Infinity) < (per(x.spend, x.leads) ?? Infinity) ? y : x)) : null;
    const tone = (ad: AdRow) => best && ad.meta_id === best.meta_id ? t('Lowest cost per lead', 'أقل تكلفة لكل عميل') : ad.spend >= 20 && !ad.conversations && !ad.leads ? t('Spent 20 or more with no conversation or lead', 'صرف 20 أو أكثر بلا محادثة ولا عميل') : '';
    return <div className="dashboard-stack"><DataList rows={d.ads.map((ad) => ({ ...ad, id: ad.meta_id }))} columns={[
      { key: 'name', label: t('Ad', 'الإعلان'), kind: 'text', primary: true, phone: 'title', value: (ad) => ad.name ?? t('Unnamed ad', 'إعلان دون اسم'), render: (ad) => <>{ad.name ?? t('Unnamed ad', 'إعلان دون اسم')}<span className="block">{ad.adset ?? ''} · <Status s={ad.status} /></span>{tone(ad) && <span className="block">{tone(ad)}</span>}</> },
      { key: 'spend', label: t('Spend', 'الصرف'), kind: 'text', phone: 'number', render: (ad) => money(ad.spend, cur) },
      { key: 'reach', label: t('Impressions / CTR', 'الظهور / CTR'), kind: 'text', phone: 'fact', render: (ad) => <>{num(ad.impressions)} · <bdi>{num(ad.impressions ? (ad.link_clicks / ad.impressions) * 100 : null, 2)}%</bdi></> },
      { key: 'conversations', label: t('Conversations / cost each', 'المحادثات / تكلفة المحادثة'), kind: 'text', phone: 'fact', render: (ad) => <>{num(ad.conversations)} · {money(per(ad.spend, ad.conversations), cur)}</> },
      { key: 'leads', label: t('Leads / cost / booked', 'العملاء / التكلفة / المواعيد'), kind: 'text', phone: 'fact', render: (ad) => <>{num(ad.leads)}{ad.new_clients ? ` (${t('new', 'جدد')} ${num(ad.new_clients)})` : ''} · {money(per(ad.spend, ad.leads), cur)} · {num(ad.booked)} {t('booked', 'مواعيد')}</> },
    ]} empty={{ text: t('No ad spent in this period.', 'لا إعلان صرف في هذه الفترة.') }} />
      <p className="text-[13px] text-[color:var(--standard-earth)]">{t('Green: the lowest cost per lead. Amber: spent 20 or more with no conversation or lead.', 'الأخضر: أقل تكلفة لكل عميل. الأصفر: صرف 20 أو أكثر بلا محادثة ولا عميل.')}</p></div>;
  }}</Shell>;
}

/** Spend, conversations and leads each day. */
export function AdsDaily({ period, api = dashboardsApi, campaign = null }: { period: TabPeriod; api?: DashboardsApi; campaign?: string | null }) {
  const { num, money, t, isAr } = useFmt();
  const { data, error, attempt, reload } = useAds(api, period, campaign);
  return <Shell data={data} error={error} attempt={attempt} reload={reload}>{(d) => {
    const max = Math.max(1, ...d.daily.map((x) => x.spend));
    if (d.daily.length === 1) {
      const x = d.daily[0]!;
      return <p className="text-[16px]">{money(x.spend, d.currency)} · {num(x.conversations)} {t('conversations', 'محادثة')} · {num(x.leads)} {t('leads', 'عميل')}</p>;
    }
    return <div className="space-y-1.5">{d.daily.map((x) => <div key={x.day} className="dashboard-daily-row">
      <span className="text-[13px] text-[color:var(--standard-earth)]">{formatDate(x.day, new Date(), isAr ? 'ar' : 'en')}</span>
      <span className="h-2.5 rounded-full bg-sand/40 overflow-hidden"><span className="block h-full bg-copper" style={{ width: `${Math.round((x.spend / max) * 100)}%` }} /></span>
      <span className="text-[13px] tabular-nums whitespace-nowrap"><b>{money(x.spend, d.currency)}</b> · {num(x.conversations)} {t('conv.', 'محادثة')} · {num(x.leads)} {t('leads', 'عميل')}</span>
    </div>)}</div>;
  }}</Shell>;
}
