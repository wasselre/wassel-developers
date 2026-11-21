import { Button } from '@/components/ui/standard/Button';
/**
 * Small report blocks for the dashboard tabs (docs/sales/dashboard-builder.md):
 * paid ads and the social accounts' pulse (summaries of the
 * marketing workspace's pages, with a link to the full page), and who is
 * waiting for us. Each loads its own data and links to where the work is done.
 */
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { type HomeNow } from '@/lib/home/client';
import { change } from '@/lib/home/client';
import { periodDays, type TabPeriod } from '@/lib/dashboards/catalog';

import { DataList } from '@/components/ui/standard/DataList';
import { NoAccessState } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { formatFull } from '@/components/ui/standard/dates';
import { useDashboardAuthority, useDashboardRead } from './dashboardPrivate';
import { useDashboardReaders } from './dashboardReaders';

const useAr = () => useAppStore((s) => s.language) === 'ar';
const num = (n: number | null | undefined, isAr: boolean, digits = 0) => (n === null || n === undefined || !Number.isFinite(n) ? '—'
  : n.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { maximumFractionDigits: digits }));
const when = (iso: string | null | undefined, isAr: boolean) => iso ? formatFull(new Date(iso), new Date(), isAr ? 'ar' : 'en') : '—';
const Loading = () => { const ar = useAr(); return <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>; };
function Fail({ attempt, retry }: { attempt: number; retry: () => Promise<void> }) { const ar = useAr(); return <FailureBanner message={ar ? 'تعذّر تحميل التقرير.' : 'The report could not be loaded.'} attempt={attempt} placement="in-place" onRetry={retry} />; }

function Tile({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return <div className="rounded-xl bg-white border border-sand/50 p-3"><div className="text-[13px] text-[color:var(--standard-earth)]">{label}</div><div className="text-2xl font-bold text-chocolate tabular-nums">{value}</div>{sub}</div>;
}

/** Paid ads in the period, against the period before (marketing workspace's analytics). */
export function PaidAdsSummary({ period }: { period: TabPeriod }) {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const authority = useDashboardAuthority(), readers = useDashboardReaders();
  const read = useCallback(() => readers.paid({ period: 'custom', ...periodDays(period) }), [readers, period]);
  const state = useDashboardRead(`paid:${authority}:${period}`, authority, read), data = state.data;
  if (state.blocked) return <NoAccessState />;
  if (state.error) return <Fail attempt={state.attempt} retry={() => state.reload().then(() => undefined)} />;
  if (!data) return <Loading />;
  const c = data.current.totals, b = data.previous.totals;
  const cpl = c.leads ? c.spend / c.leads : null, cplBefore = b.leads ? b.spend / b.leads : null;
  const delta = (n: number, before: number) => { const x = change(Math.round(n), Math.round(before)); return <div className={`text-[13px] ${x.tone === 'up' ? 'text-[color:var(--standard-success)]' : x.tone === 'down' ? 'text-[color:var(--standard-danger)]' : 'text-[color:var(--standard-earth)]'}`}><span dir="ltr" className="inline-block">{x.text}</span></div>; };
  return <div className="space-y-2">
    <div className="dashboard-metric-grid">
      <Tile label={t('Spend (SAR)', 'الإنفاق (ريال)')} value={num(c.spend, isAr)} sub={delta(c.spend, b.spend)} />
      <Tile label={t('Leads', 'العملاء المحتملون')} value={num(c.leads, isAr)} sub={delta(c.leads, b.leads)} />
      <Tile label={t('Qualified', 'المؤهلون')} value={num(c.qualified, isAr)} sub={delta(c.qualified, b.qualified)} />
      <Tile label={t('Cost per lead', 'تكلفة العميل')} value={num(cpl, isAr, 1)} sub={cpl !== null && cplBefore !== null ? delta(cpl, cplBefore) : undefined} />
      <Tile label={t('Impressions', 'الظهور')} value={num(c.impressions, isAr)} sub={delta(c.impressions, b.impressions)} />
    </div>
    {!c.spend && !c.leads && <p className="text-[13px] text-[color:var(--standard-earth)]">{t('No paid-ads numbers recorded for this period.', 'لا أرقام إعلانات مسجلة لهذه الفترة.')}</p>}
    <Button tone="quiet" type="button" className="text-[13px] text-[color:var(--standard-earth)] inline-flex items-center gap-1 hover:underline" onClick={() => navigate('/m/analytics')}><ExternalLink size={12} />{t('Full paid-ads analytics', 'تحليلات الإعلانات كاملة')}</Button>
  </div>;
}

/** Each social account's followers, change this week and reach over 30 days. */
export function OrganicSummary() {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const authority = useDashboardAuthority(), readers = useDashboardReaders();
  const read = useCallback(() => readers.organic(), [readers]);
  const state = useDashboardRead(`organic:${authority}`, authority, read), rows = state.data?.pulse;
  if (state.blocked) return <NoAccessState />;
  if (state.error) return <Fail attempt={state.attempt} retry={() => state.reload().then(() => undefined)} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <p className="text-[16px] text-[color:var(--standard-earth)]">{t('No social accounts connected.', 'لا حسابات متصلة.')}</p>;
  return <div className="dashboard-stack"><DataList rows={rows.map((account) => ({ ...account, id: account.account_id }))} columns={[
    { key: 'name', label: t('Account', 'الحساب'), kind: 'text', primary: true, phone: 'title', value: (account) => isAr ? account.label_ar : account.label_en, render: (account) => <>{isAr ? account.label_ar : account.label_en}<bdi className="block">{account.platform}{account.handle ? ` · @${account.handle}` : ''}</bdi></> },
    { key: 'followers', label: t('Followers', 'المتابعون'), kind: 'number', phone: 'number' },
    { key: 'week', label: t('This week', 'هذا الأسبوع'), kind: 'text', phone: 'fact', render: (account) => <bdi>{account.followers_delta_7d === null ? '—' : `${account.followers_delta_7d > 0 ? '+' : ''}${account.followers_delta_7d}`}</bdi> },
    { key: 'reach_30d', label: t('Reach, 30 days', 'الوصول 30 يوماً'), kind: 'number', phone: 'fact' },
    { key: 'views_30d', label: t('Views, 30 days', 'المشاهدات 30 يوماً'), kind: 'number', phone: 'fact' },
  ]} empty={{ text: t('No social accounts connected.', 'لا حسابات متصلة.') }} />
    <Button tone="quiet" type="button" className="text-[13px] text-[color:var(--standard-earth)] inline-flex items-center gap-1 hover:underline" onClick={() => navigate('/m/organic')}><ExternalLink size={12} />{t('Full social accounts pulse', 'نبض المنصات كاملاً')}</Button></div>;
}

/** Who is waiting for us now: WhatsApp messages unanswered over an hour, missed calls not returned. */
export function WaitingSummary() {
  const isAr = useAr(); const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const authority = useDashboardAuthority(), readers = useDashboardReaders();
  const read = useCallback(() => readers.now(), [readers]);
  const state = useDashboardRead(`waiting:${authority}`, authority, read), data = state.data;
  if (state.blocked) return <NoAccessState />;
  if (state.error) return <Fail attempt={state.attempt} retry={() => state.reload().then(() => undefined)} />;
  if (!data) return <Loading />;
  const col = (title: string, list: HomeNow['waiting'], describe: (r: HomeNow['waiting']['rows'][number]) => string) => <div className="rounded-xl bg-white border border-sand/50 p-3">
    <div className="flex items-baseline justify-between"><b className="text-[16px] text-chocolate">{title}</b><span className={`text-2xl font-bold tabular-nums ${list.count ? 'text-[color:var(--standard-earth)]' : 'text-[color:var(--standard-earth)]'}`}>{num(list.count, isAr)}</span></div>
    <DataList rows={list.rows.map((row, index) => ({ ...row, id: `${row.client_id}-${index}` }))} onOpen={(row) => { if (row.task_id) navigate(`/model/followups/${row.task_id}`); else if (row.client_id) navigate(`/model/clients/${row.client_id}`); }} columns={[
      { key: 'name', label: t('Client', 'العميل'), kind: 'text', primary: true, phone: 'title', value: (row) => row.name || t('No name', 'بدون اسم') },
      { key: 'details', label: t('Details', 'التفاصيل'), kind: 'text', phone: 'fact', value: (row) => describe(row) },
    ]} empty={{ text: t('Nobody waiting.', 'لا أحد ينتظر.') }} />
    {!list.count && <p className="text-[13px] text-[color:var(--standard-earth)]">{t('Nobody waiting.', 'لا أحد ينتظر.')}</p>}
  </div>;
  return <div className="dashboard-service-samples">
    {col(t('Waiting for a WhatsApp reply over an hour', 'ينتظر رداً على واتساب أكثر من ساعة'), data.waiting, (r) => `${r.text ? `«${r.text}» · ` : ''}${when(r.at, isAr)}`)}
    {col(t('Missed calls not returned', 'مكالمات فائتة بلا رد'), data.missed_calls, (r) => `${when(r.at, isAr)} · ${r.rep ?? t('Unassigned', 'غير مسندة')}`)}
  </div>;
}
