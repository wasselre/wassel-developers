/**
 * Small report blocks for the dashboard tabs (docs/sales/dashboard-builder.md):
 * recent broadcasts, paid ads and the social accounts' pulse (summaries of the
 * marketing workspace's pages, with a link to the full page), and who is
 * waiting for us. Each loads its own data and links to where the work is done.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Loader2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { broadcastsApi, type Broadcast } from '@/lib/broadcasts/client';
import { fetchOrganicPulse, fetchPaidAnalytics, type MosAccountPulse, type PaidAnalytics } from '@/lib/marketingOS/client';
import { homeApi, type HomeNow } from '@/lib/home/client';
import { change } from '@/lib/home/client';
import type { TabPeriod } from '@/lib/dashboards/catalog';

const useAr = () => useAppStore((s) => s.language) === 'ar';
const num = (n: number | null | undefined, isAr: boolean, digits = 0) => (n === null || n === undefined || !Number.isFinite(n) ? '—'
  : n.toLocaleString(isAr ? 'ar-SA' : 'en-US', { maximumFractionDigits: digits }));
const when = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const Loading = () => <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /></p>;
const Fail = ({ e }: { e: string }) => <p role="alert" className="text-sm text-red-700">{e}</p>;

function Tile({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return <div className="rounded-xl bg-white border border-sand/50 p-3"><div className="text-xs text-charcoal/60">{label}</div><div className="text-2xl font-bold text-chocolate tabular-nums">{value}</div>{sub}</div>;
}

/** The last broadcasts with ManyChat's delivery numbers and the responses. */
export function RecentBroadcasts() {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [rows, setRows] = useState<Broadcast[] | null>(null);
  const [e, setE] = useState('');
  useEffect(() => { broadcastsApi.list().then((l) => setRows(l.filter((b) => b.status === 'tagged').slice(0, 12)), (x) => setE(err(x))); }, []);
  if (e) return <Fail e={e} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <p className="text-sm text-charcoal/55">{t('No broadcasts sent yet.', 'لا بث مرسل بعد.')}</p>;
  const mc = (b: Broadcast) => b.totals?.manychat_totals ?? null;
  return <div className="overflow-x-auto"><table className="w-full text-sm">
    <thead><tr className="text-xs text-charcoal/55">{[t('Broadcast', 'البث'), t('Sent', 'أُرسل في'), t('Recipients', 'المستلمون'), t('Delivered', 'سُلّم'), t('Read', 'قُرئ'), t('Responded', 'تفاعل')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
    <tbody>{rows.map((b) => <tr key={b.id} className="border-t border-sand/40 hover:bg-cream cursor-pointer" onClick={() => navigate('/sales-workspace/broadcasts')}>
      <td className="py-1.5 px-1"><span className="font-semibold text-chocolate">{b.label}</span>{b.project_name ? <span className="block text-[11px] text-charcoal/50">{b.project_name}</span> : null}</td>
      <td className="px-1 text-xs">{when(b.tagged_at ?? b.created_at, isAr)}</td>
      <td className="px-1 tabular-nums">{num(b.recipient_count, isAr)}</td>
      <td className="px-1 tabular-nums">{num(mc(b)?.delivered ?? b.totals?.delivered, isAr)}</td>
      <td className="px-1 tabular-nums">{num(mc(b)?.read ?? b.totals?.read, isAr)}</td>
      <td className="px-1 tabular-nums">{num(b.totals?.responded, isAr)}</td>
    </tr>)}</tbody></table>
    <p className="text-[11px] text-charcoal/50 pt-2">{t('Open «Broadcasts» for each broadcast’s full report.', 'افتح «البث» لتقرير كل بث كاملاً.')}</p></div>;
}

const isoDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
function dayRange(p: TabPeriod): { from: string; to: string } {
  const to = new Date();
  const days = p === 'today' ? 0 : p === '7d' ? 6 : p === '30d' ? 29 : 89;
  return { from: isoDay(new Date(to.getTime() - days * 86_400_000)), to: isoDay(to) };
}

/** Paid ads in the period, against the period before (marketing workspace's analytics). */
export function PaidAdsSummary({ period }: { period: TabPeriod }) {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [data, setData] = useState<PaidAnalytics | null>(null);
  const [e, setE] = useState('');
  useEffect(() => { setData(null); setE(''); fetchPaidAnalytics({ period: 'custom', ...dayRange(period) }).then(setData, (x) => setE(err(x))); }, [period]);
  if (e) return <Fail e={e} />;
  if (!data) return <Loading />;
  const c = data.current.totals, b = data.previous.totals;
  const cpl = c.leads ? c.spend / c.leads : null, cplBefore = b.leads ? b.spend / b.leads : null;
  const delta = (n: number, before: number) => { const x = change(Math.round(n), Math.round(before)); return <div className={`text-xs ${x.tone === 'up' ? 'text-emerald-700' : x.tone === 'down' ? 'text-red-700' : 'text-charcoal/50'}`}><span dir="ltr" className="inline-block">{x.text}</span></div>; };
  return <div className="space-y-2">
    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
      <Tile label={t('Spend (SAR)', 'الإنفاق (ريال)')} value={num(c.spend, isAr)} sub={delta(c.spend, b.spend)} />
      <Tile label={t('Leads', 'العملاء المحتملون')} value={num(c.leads, isAr)} sub={delta(c.leads, b.leads)} />
      <Tile label={t('Qualified', 'المؤهلون')} value={num(c.qualified, isAr)} sub={delta(c.qualified, b.qualified)} />
      <Tile label={t('Cost per lead', 'تكلفة العميل')} value={num(cpl, isAr, 1)} sub={cpl !== null && cplBefore !== null ? delta(cpl, cplBefore) : undefined} />
      <Tile label={t('Impressions', 'الظهور')} value={num(c.impressions, isAr)} sub={delta(c.impressions, b.impressions)} />
    </div>
    {!c.spend && !c.leads && <p className="text-xs text-charcoal/55">{t('No paid-ads numbers recorded for this period.', 'لا أرقام إعلانات مسجلة لهذه الفترة.')}</p>}
    <button type="button" className="text-xs text-copper inline-flex items-center gap-1 hover:underline" onClick={() => navigate('/m/analytics')}><ExternalLink size={12} />{t('Full paid-ads analytics', 'تحليلات الإعلانات كاملة')}</button>
  </div>;
}

/** Each social account's followers, change this week and reach over 30 days. */
export function OrganicSummary() {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [rows, setRows] = useState<MosAccountPulse[] | null>(null);
  const [e, setE] = useState('');
  useEffect(() => { fetchOrganicPulse().then((r) => setRows(r.pulse), (x) => setE(err(x))); }, []);
  if (e) return <Fail e={e} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <p className="text-sm text-charcoal/55">{t('No social accounts connected.', 'لا حسابات متصلة.')}</p>;
  return <div className="space-y-2"><div className="overflow-x-auto"><table className="w-full text-sm">
    <thead><tr className="text-xs text-charcoal/55">{[t('Account', 'الحساب'), t('Followers', 'المتابعون'), t('This week', 'هذا الأسبوع'), t('Reach, 30 days', 'الوصول ٣٠ يوماً'), t('Views, 30 days', 'المشاهدات ٣٠ يوماً')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
    <tbody>{rows.map((a) => <tr key={a.account_id} className="border-t border-sand/40">
      <td className="py-1.5 px-1"><span className="font-semibold text-chocolate">{isAr ? a.label_ar : a.label_en}</span><span className="block text-[11px] text-charcoal/50" dir="ltr">{a.platform}{a.handle ? ` · @${a.handle}` : ''}</span></td>
      <td className="px-1 tabular-nums">{num(a.followers, isAr)}</td>
      <td className={`px-1 tabular-nums ${(a.followers_delta_7d ?? 0) > 0 ? 'text-emerald-700' : (a.followers_delta_7d ?? 0) < 0 ? 'text-red-700' : ''}`}><span dir="ltr" className="inline-block">{a.followers_delta_7d === null ? '—' : `${a.followers_delta_7d > 0 ? '+' : ''}${a.followers_delta_7d}`}</span></td>
      <td className="px-1 tabular-nums">{num(a.reach_30d, isAr)}</td>
      <td className="px-1 tabular-nums">{num(a.views_30d, isAr)}</td>
    </tr>)}</tbody></table></div>
    <button type="button" className="text-xs text-copper inline-flex items-center gap-1 hover:underline" onClick={() => navigate('/m/organic')}><ExternalLink size={12} />{t('Full social accounts pulse', 'نبض المنصات كاملاً')}</button></div>;
}

/** Who is waiting for us now: WhatsApp messages unanswered over an hour, missed calls not returned. */
export function WaitingSummary() {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [data, setData] = useState<HomeNow | null>(null);
  const [e, setE] = useState('');
  useEffect(() => { homeApi.now().then(setData, (x) => setE(err(x))); }, []);
  if (e) return <Fail e={e} />;
  if (!data) return <Loading />;
  const col = (title: string, list: HomeNow['waiting'], describe: (r: HomeNow['waiting']['rows'][number]) => string) => <div className="rounded-xl bg-white border border-sand/50 p-3">
    <div className="flex items-baseline justify-between"><b className="text-sm text-chocolate">{title}</b><span className={`text-2xl font-bold tabular-nums ${list.count ? 'text-amber-700' : 'text-charcoal/50'}`}>{num(list.count, isAr)}</span></div>
    <ul className="divide-y divide-sand/40 max-h-72 overflow-y-auto">{list.rows.map((r, i) => <li key={`${r.client_id}-${i}`}>
      <button type="button" className="w-full text-start py-1.5 hover:bg-cream/60 rounded px-1" onClick={() => (r.task_id ? navigate(`/model/followups/${r.task_id}`) : r.client_id && navigate(`/model/clients/${r.client_id}`))}>
        <span className="text-sm font-semibold text-chocolate">{r.name || t('No name', 'بدون اسم')}</span><span className="block text-xs text-charcoal/60">{describe(r)}</span>
      </button></li>)}</ul>
    {!list.count && <p className="text-xs text-charcoal/50">{t('Nobody waiting.', 'لا أحد ينتظر.')}</p>}
  </div>;
  return <div className="grid gap-3 lg:grid-cols-2">
    {col(t('Waiting for a WhatsApp reply over an hour', 'ينتظر رداً على واتساب أكثر من ساعة'), data.waiting, (r) => `${r.text ? `«${r.text}» · ` : ''}${when(r.at, isAr)}`)}
    {col(t('Missed calls not returned', 'مكالمات فائتة بلا رد'), data.missed_calls, (r) => `${when(r.at, isAr)} · ${r.rep ?? t('Unassigned', 'غير مسندة')}`)}
  </div>;
}
