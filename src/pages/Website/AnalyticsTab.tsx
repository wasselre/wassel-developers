/**
 * Website → Visitors and results: the site's own counts (no cookies, no device
 * addresses kept) next to what happened in Sales to the people who wrote: visits,
 * requests, appointments and reservations, by day, source, campaign, page and project.
 * Needs website.analytics.view (app_site_admin 'analytics').
 */
import { useEffect, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Panel } from '@/pages/Settings/Workspaces/ui';
import type { Analytics, WebsiteApi } from '@/lib/website/client';
import { errorText, tFor } from './parts';
import { LoadingShapes, FailedState } from '@/components/ui/standard/States';

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : '—');

export default function AnalyticsTab({ api, isAr }: { api: WebsiteApi; isAr: boolean }) {
  const t = tFor(isAr);
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null); setError('');
    api.analytics(days).then(setData).catch((e) => { console.error('[website] analytics', e); setError(errorText(isAr, e)); });
  }, [api, days, isAr]);
  // Country codes as names in the reader's language (SA → السعودية); an unknown code stays as it is.
  const region = (code: string) => { try { return new Intl.DisplayNames([isAr ? 'ar' : 'en'], { type: 'region' }).of(code) ?? code; } catch (e) { console.error('[website] country name', code, e); return code; } };
  const fmtDay = (d: string) => new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(`${d}T12:00:00Z`));
  const table = (rows: Array<Array<string | number>>, head: string[]) => (
    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-sm text-(--standard-earth)">{head.map((h) => <th key={h} className="text-start py-1 pe-3 font-bold">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-sand/60">{r.map((c, j) => <td key={j} className="py-1.5 pe-3">{j === 0 && typeof c === 'string' && c.startsWith('/') ? <bdi dir="ltr">{c}</bdi> : c}</td>)}</tr>)}</tbody></table>
      {!rows.length && <p className="text-sm text-(--standard-earth) py-2">{t('لا بيانات بعد.', 'No data yet.')}</p>}</div>
  );
  return (
    <div>
      {error && <FailedState message={error} onRetry={() => api.analytics(days).then((d) => { setData(d); setError(''); }, (e: unknown) => { setError(errorText(isAr, e)); throw e; })} />}
      <div className="flex gap-1.5 mb-4">{[7, 30, 90, 365].map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)} className={`min-h-10 px-3 py-1.5 rounded-lg text-sm font-bold border ${days === n ? 'bg-copper text-white border-copper' : 'bg-white border-sand'}`}>
        {n === 365 ? t('سنة', 'A year') : t(`${n} يومًا`, `${n} days`)}</button>)}</div>
      {!data ? !error && <LoadingShapes variant="cards" label={t('جارٍ حساب الزوار', 'Counting visitors')} /> : <>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 mb-5">{[
          [t('زيارات', 'Visits'), data.totals.visits], [t('مشاهدات صفحات', 'Page views'), data.totals.views], [t('طلبات', 'Requests'), data.requests.total],
          [t('تحويل', 'Conversion'), pct(data.requests.total, data.totals.visits)], [t('طلبات زيارة', 'Visit requests'), data.requests.visit],
          [t('طلبات حجز', 'Reservation requests'), data.requests.reservation], [t('نقرات واتساب', 'WhatsApp taps'), data.totals.whatsapp], [t('اتصالات', 'Calls'), data.totals.calls],
        ].map(([label, n]) => <div key={String(label)} className="bg-white border border-sand/60 rounded-2xl p-3"><p className="text-2xl font-bold text-chocolate">{n}</p><p className="text-sm text-(--standard-earth)">{label}</p></div>)}</div>
        <Panel title={t('كل يوم', 'Day by day')}>
          <div className="h-64" dir="ltr"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.daily} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--standard-border-14)" />
            <XAxis dataKey="date" tickFormatter={fmtDay} tick={{ fontSize: 14, fontWeight: 500, fill: 'var(--standard-earth)' }} stroke="var(--standard-earth)" minTickGap={28} height={40} />
            <YAxis tick={{ fontSize: 14, fontWeight: 500, fill: 'var(--standard-earth)' }} stroke="var(--standard-earth)" width={52} allowDecimals={false} />
            <Tooltip labelFormatter={(d) => fmtDay(String(d))} cursor={{ stroke: 'var(--standard-earth)' }}
              contentStyle={{ background: 'var(--standard-white)', border: '1px solid var(--standard-border-14)', borderRadius: 12, fontSize: 14, color: 'var(--standard-shade)' }}
              labelStyle={{ fontSize: 16, color: 'var(--standard-earth)', fontWeight: 700 }} itemStyle={{ color: 'var(--standard-earth)', fontSize: 14 }} />
            <Area type="monotone" dataKey="visits" name={t('زيارات', 'Visits')} stroke="var(--standard-earth)" fill="var(--standard-sand)" fillOpacity={1} />
            <Area type="monotone" dataKey="requests" name={t('طلبات', 'Requests')} stroke="var(--standard-shade)" strokeDasharray="4 4" fill="var(--standard-white)" fillOpacity={0.6} />
          </AreaChart></ResponsiveContainer></div>
        </Panel>
        <Panel title={t('من الزيارة إلى الحجز', 'From visit to reservation')} hint={t('ما حدث في المبيعات لمن كتب من الموقع خلال الفترة.', 'What happened in Sales to the people who wrote from the site in this period.')}>
          <div className="grid gap-2">{[
            [t('زيارات', 'Visits'), data.totals.visits], [t('طلبات', 'Requests'), data.requests.total], [t('عملاء', 'Clients'), data.requests.clients],
            [t('مواعيد في المبيعات', 'Appointments in Sales'), data.funnel.appointments], [t('حجوزات بدأت', 'Reservations started'), data.funnel.reservations],
          ].map(([label, n], i, all) => {
            const top = Math.max(1, Number(all[0]![1]));
            return <div key={String(label)} className="grid grid-cols-[160px_1fr_64px] items-center gap-3 text-sm"><span className="font-bold">{label}</span>
              <div className="h-7 bg-sand/20 rounded-lg overflow-hidden"><div className="h-full rounded-lg" style={{ width: `${Math.max(2, (Number(n) / top) * 100)}%`, background: i < 2 ? '#B8734F' : '#6b4226', opacity: 1 - i * 0.12 }} /></div>
              <span className="text-end font-bold">{n}</span></div>;
          })}</div>
        </Panel>
        <div className="grid lg:grid-cols-2 gap-5">
          <Panel title={t('المصادر', 'Sources')}>{table(data.sources.map((s) => [s.source, s.visits, s.requests, pct(s.requests, s.visits)]), [t('المصدر', 'Source'), t('زيارات', 'Visits'), t('طلبات', 'Requests'), t('تحويل', 'Conversion')])}</Panel>
          <Panel title={t('الحملات', 'Campaigns')}>{table(data.campaigns.map((c) => [c.campaign, c.visits, c.requests, pct(c.requests, c.visits)]), [t('الحملة', 'Campaign'), t('زيارات', 'Visits'), t('طلبات', 'Requests'), t('تحويل', 'Conversion')])}</Panel>
          <Panel title={t('المشاريع', 'Projects')}>{table(data.projects.map((p) => [p.name, p.views, p.requests]), [t('المشروع', 'Project'), t('مشاهدات', 'Views'), t('طلبات', 'Requests')])}</Panel>
          <Panel title={t('الصفحات', 'Pages')}>{table(data.pages.map((p) => [p.path, p.views]), [t('الصفحة', 'Page'), t('مشاهدات', 'Views')])}</Panel>
          <Panel title={t('الوحدات الأكثر مشاهدة', 'Most viewed units')}>{table(data.units.map((u) => [u.code || '—', u.views]), [t('الوحدة', 'Unit'), t('مشاهدات', 'Views')])}</Panel>
          <Panel title={t('الأجهزة والدول واللغة', 'Devices, countries and language')}>
            {table([
              ...Object.entries(data.devices).map(([k, v]) => [({ phone: t('جوال', 'Phone'), tablet: t('جهاز لوحي', 'Tablet'), desktop: t('شاشة كبيرة', 'Desktop') } as Record<string, string>)[k] ?? k, v]),
              ...data.countries.map((c) => [region(c.country), c.visits]),
              ...Object.entries(data.languages).map(([k, v]) => [k === 'en' ? 'English' : 'العربية', v]),
            ], ['', t('زيارات', 'Visits')])}
          </Panel>
        </div>
      </>}
    </div>
  );
}
