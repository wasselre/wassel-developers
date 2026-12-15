/**
 * «الأداء» and «الإعلانات» of one campaign. Spend comes from the platforms (partial or unknown said so, never zero);
 * interested people, visits, bookings and sales come from Wassel, credited to the campaign whenever they close.
 */
import { Bot } from 'lucide-react';
import { ColumnChart } from '@/components/ui/standard/Charts';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import type { AdRow } from '@/lib/marketingCampaigns/api';
import { dateText, useStudio } from '../StudioWorkspace';
import type { TabProps } from './CampaignPage';
import { SpendText, pct, spendWords } from './parts';
import { arabicCount, platformWord } from './words';

export function PerformanceTab({ data, f }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const fn = c.funnel;
  const spend = spendWords(c.spend, f, ar);
  const toDate = c.spent_to_date;
  const spentKnown = toDate.status === 'known' && toDate.total != null;
  const remaining = c.budget_approved != null && spentKnown ? c.budget_approved - (toDate.total ?? 0) : null;
  const budgetHint = c.budget_approved == null ? t('لم تُعتمد ميزانية بعد', 'No budget approved yet')
    : spentKnown ? t(`صُرف ${f.money(toDate.total)} · بقي ${f.money(remaining)}`, `${f.money(toDate.total)} spent · ${f.money(remaining)} left`)
      : t('المصروف حتى الآن غير معروف كاملاً', 'Spend to date is not fully known');
  const value = fn.value ?? fn.value_known_part ?? null;
  const steps = [
    { key: 'interested', label: t('مهتم', 'Interested'), n: fn.interested ?? null, rate: null as number | null, of: t('بداية الرحلة', 'Start of the journey') },
    { key: 'visits', label: t('زيارة', 'Visit'), n: fn.visits ?? null, rate: pct(fn.visits, fn.interested), of: t('من المهتمين', 'of interested') },
    { key: 'bookings', label: t('حجز', 'Booking'), n: fn.bookings ?? null, rate: pct(fn.bookings, fn.visits), of: t('من الزيارات', 'of visits') },
    { key: 'sales', label: t('بيع', 'Sale'), n: fn.sales ?? null, rate: pct(fn.sales, fn.bookings), of: t('من الحجوزات', 'of bookings') },
  ];
  const platforms = Object.entries(data.platforms);
  const metaOutside = c.platforms.includes('meta') && data.coverage.state !== 'covered';
  return (
    <div className="cmp-stack">
      <KeyFigures className="app-kpis cmp-figures" label={t('أرقام الحملة', 'Campaign figures')} items={[
        { key: 'spend', label: t('الإنفاق في الفترة', 'Spend in the period'), value: spend.text, kind: 'text', hint: spend.partial ? t('جزء معروف فقط', 'Known part only') : spend.unknown ? t('لم تصل أرقام المنصة بعد', 'Platform numbers not in yet') : undefined },
        { key: 'budget', label: t('الميزانية المعتمدة', 'Approved budget'), value: c.budget_approved == null ? t('لم تُعتمد', 'Not approved') : f.money(c.budget_approved), kind: 'text', hint: budgetHint },
        { key: 'value', label: t('قيمة المبيعات', 'Sales value'), value: f.money(value), kind: 'text',
          hint: c.measures.roas == null ? t('العائد غير معروف بعد', 'Return not known yet') : t(`العائد: ${f.d(c.measures.roas, 1)} لكل ريال`, `Return: ${f.d(c.measures.roas, 1)} per riyal spent`) },
        { key: 'cpv', label: t('تكلفة الزيارة', 'Cost per visit'), value: f.money(c.measures.cost_per_visit), kind: 'text',
          hint: `${t('تكلفة البيع', 'Cost per sale')} ${f.money(c.measures.cost_per_sale)}` },
      ]} />
      {metaOutside && <p className="cmp-line" role="note">{data.coverage.state === 'never_imported'
        ? t('لم تُستورد أرقام ميتا بعد، فإنفاق ميتا غير معروف.', 'Meta’s numbers have not been imported yet, so Meta spend is not known.')
        : t('أرقام ميتا المستوردة لا تغطي الفترة كلها، فإنفاقها جزئي.', 'The imported Meta numbers do not cover the whole period, so its spend is partial.')}</p>}
      {(fn.value_missing ?? 0) > 0 && <p className="cmp-line" role="note">{t(`${f.n(fn.value_missing)} من المبيعات بلا سعر مسجّل، فالقيمة جزء معروف منها.`, `${f.n(fn.value_missing)} sales have no price recorded, so the value is the known part.`)}</p>}
      <div className="cmp-columns">
        <section className="cmp-box" aria-labelledby="cmp-funnel">
          <h2 id="cmp-funnel">{t('من المهتم إلى البيع', 'From interest to sale')}</h2>
          <ol className="cmp-funnel">
            {steps.map((x) => (
              <li key={x.key}><span className="cmp-funnel__n"><bdi>{f.n(x.n)}</bdi></span><span className="cmp-funnel__label">{x.label}</span>
                <span className="cmp-quiet">{x.rate == null ? x.of : t(`${x.rate}% ${x.of}`, `${x.rate}% ${x.of}`)}</span></li>
            ))}
          </ol>
          {(fn.open_bookings ?? 0) > 0 && <p className="cmp-quiet">{t(`لم يُحسم بعد ${arabicCount(fn.open_bookings ?? 0, { one: 'حجز واحد', two: 'حجزان', few: 'حجوزات', many: 'حجزاً', bare: 'حجز' }, f.n)}، فقد ترتفع المبيعات بعد نهاية الحملة.`, `${f.n(fn.open_bookings)} ${fn.open_bookings === 1 ? 'booking is' : 'bookings are'} still open, so sales may rise after the campaign ends.`)}</p>}
        </section>
        <section className="cmp-box" aria-labelledby="cmp-platform-spend">
          <h2 id="cmp-platform-spend">{t('الإنفاق حسب المنصة', 'Spend by platform')}</h2>
          {platforms.length === 0 ? <p className="cmp-quiet">{t('لا إنفاق مسجّل لهذه الحملة بعد.', 'No spend is recorded for this campaign yet.')}</p> : (
            <ul className="cmp-rows">
              {platforms.map(([key, p]) => (
                <li key={key}><span>{platformWord(ar, key)}</span>
                  <SpendText spend={{ platforms: {}, total: p.spend, known_part: p.spend, status: p.status }} f={f} ar={ar} /></li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {data.weeks.length > 0 ? (
        <section className="cmp-box" aria-labelledby="cmp-weeks"><h2 id="cmp-weeks" className="standard-visually-hidden">{t('الزيارات أسبوعياً', 'Visits per week')}</h2>
          <ColumnChart label={t('الزيارات أسبوعياً', 'Visits per week')} format={(v) => f.n(v)} series={[{ key: 'visits', label: t('الزيارات', 'Visits'), tone: 'earth' }]}
            categories={data.weeks.map((w) => ({ key: w.week, label: dateText(w.week, ar), fullLabel: t(`أسبوع ${dateText(w.week, ar)}`, `Week of ${dateText(w.week, ar)}`) }))}
            values={Object.fromEntries(data.weeks.map((w) => [w.week, { visits: w.visits }]))} />
        </section>
      ) : <EmptyLine message={t('لا زيارات في هذه الفترة بعد. تظهر هنا الزيارات أسبوعاً بأسبوع.', 'No visits in this period yet. Visits appear here week by week.')} />}
    </div>
  );
}

type Ad = AdRow & DataRow & { id: string };
export function AdsTab({ data, f }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const rows: Ad[] = data.ads.map((a) => ({ ...a, id: a.meta_id }));
  if (!rows.length) return <EmptyLine message={t('لا إعلانات لهذه الحملة في المنصات بعد. تظهر هنا مع ما جلبه كل إعلان من زيارات وحجوزات.', 'No ads for this campaign at the platforms yet. Each ad appears here with the visits and bookings it brought.')} />;
  const columns: DataColumn<Ad>[] = [
    { key: 'name', label: t('الإعلان', 'Ad'), kind: 'text', primary: true, phone: 'title', value: (a) => a.name, render: (a) => (
      <span className="cmp-name"><strong><bdi>{a.name}</bdi></strong><span className="cmp-name__line">{platformWord(ar, a.platform)}</span></span>) },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (a) => a.status ?? '—', render: (a) => (
      <span className="cmp-tags">{a.status && <StatusChip tone={a.status === 'ACTIVE' ? 'success' : 'quiet'}>{a.status === 'ACTIVE' ? t('يعمل', 'Running') : a.status === 'PAUSED' ? t('متوقف', 'Paused') : a.status}</StatusChip>}
        {a.paused_by_agent && <StatusChip tone="sand"><Bot size={16} aria-hidden="true" /> {t('أوقفه الوكيل', 'Paused by the agent')}</StatusChip>}</span>) },
    { key: 'spend', label: t('الإنفاق', 'Spend'), kind: 'money', phone: 'number', value: (a) => a.spend, render: (a) => (a.spend == null ? <span>{t('غير معروف', 'Not known')}</span> : <bdi>{f.money(a.spend)}</bdi>) },
    { key: 'interested', label: t('مهتمون', 'Interested'), kind: 'number', phone: false, value: (a) => a.interested },
    { key: 'visits', label: t('زيارات', 'Visits'), kind: 'number', phone: 'fact', value: (a) => a.visits },
    { key: 'cpv', label: t('تكلفة الزيارة', 'Cost per visit'), kind: 'money', phone: false, value: (a) => a.cost_per_visit },
    { key: 'bookings', label: t('حجوزات', 'Bookings'), kind: 'number', phone: false, value: (a) => a.bookings },
    { key: 'sales', label: t('مبيعات', 'Sales'), kind: 'number', phone: 'fact', value: (a) => a.sales },
  ];
  return <DataList rows={rows} columns={columns} autoMore={false} totalShownElsewhere />;
}
