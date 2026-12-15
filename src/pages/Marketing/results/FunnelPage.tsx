/**
 * /m/results «النتائج والعائد»: from spend to sales value and return on ad spend, for the chosen marketing client and
 * project, by campaign, source, project or month. Every number comes from Sales records and the spend that is known;
 * what is not known stays unknown. «ما الذي تغيّر» compares with the same length just before.
 */
import { useMemo } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { BarList, ColumnChart } from '@/components/ui/standard/Charts';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useHas } from '@/lib/access/useAccess';
import {
  useResultsApi, monthWords, num, rate, rateWords, roasWords, spendWords, valueWords, whatChanged,
  type ResultsGroup, type ResultsReport,
} from '@/lib/marketingResults';
import { useLocation, useNavigate } from 'react-router-dom';
import { MarketingFilterRow } from '../MarketingFilterRow';
import { MarketingPageHead } from '../MarketingPageHead';
import { CostPerReservation } from '../paidAds/CostPerReservation';
import { lineLabel } from './labels';
import { ResultsTable } from './ResultsTable';
import { controlFilters, CoverageNote, PeriodChoice, isNoAccess, refusal, Section, useLang, useLoad, useResultsControls, type Lang } from './shared';

const GROUPS: ResultsGroup[] = ['campaign', 'source', 'project', 'month'];

export function FunnelPage() {
  const marketingResultsApi = useResultsApi();
  const { lang, t } = useLang();
  const c = useResultsControls();
  const location = useLocation();
  const navigate = useNavigate();
  const asked = new URLSearchParams(location.search).get('group') as ResultsGroup | null;
  const group: ResultsGroup = asked && GROUPS.includes(asked) ? asked : 'campaign';
  const setGroup = (g: string) => {
    const params = new URLSearchParams(location.search);
    if (g === 'campaign') params.delete('group'); else params.set('group', g);
    const q = params.toString();
    navigate({ pathname: location.pathname, search: q ? `?${q}` : '' }, { replace: true });
  };
  const canCorrect = useHas('marketing', 'campaigns.cost_report');
  const key = [c.from, c.to, c.basis, c.model, group, c.client, c.project].join('|');
  const load = useLoad(key, () => marketingResultsApi.results({ from: c.from, to: c.to, basis: c.basis, model: c.model, group, client: c.client, project: c.project }));
  const months = useLoad(`m|${key}`, () => marketingResultsApi.results({ from: c.from, to: c.to, basis: c.basis, model: c.model, group: 'month', client: c.client, project: c.project, compare: false }), group !== 'month');

  const head = (
    <MarketingPageHead title={t('النتائج والعائد', 'Results and return')}
      refresh={{ onClick: () => { load.reload(); months.reload(); }, busy: load.state === 'loading' }}
      help={t(
        'من المهتمين الجدد إلى الزيارات والحجوزات الموقّعة والمبيعات وقيمتها، ثم الإنفاق والعائد عليه. كل رقم من سجلات المبيعات، والإنفاق من أرقام ميتا المستوردة ومن مصروفات الحملات المسجّلة. ما لا يُعرف يبقى غير معروف ولا يصير صفرًا. «ما حدث في الفترة» يعدّ كل خطوة في يومها، و«عملاء الفترة حتى اليوم» يتبع من وصل في الفترة حتى اليوم، فيُحسب البيع لحملته ولو جاء بعد أشهر.',
        'From new interested clients to visits, signed reservations, sales and their value, then spend and the return on it. Every number comes from Sales records; spend comes from Meta’s imported numbers and the spend recorded on campaigns. What is not known stays unknown and never becomes zero. «What happened in the period» counts each step on its day; «The period’s clients to date» follows the clients who arrived in the period to today, so a sale counts for its campaign even months later.')} />
  );
  const filters = (
    <div className="mr-controls">
      <PeriodChoice c={c} lang={lang} />
      <MarketingFilterRow label={t('تصفية النتائج', 'Filter results')} filters={controlFilters(c, lang, { basis: true, model: true })}
      onClear={c.clear} />
    </div>
  );

  if (load.state === 'failed') {
    return <div className="mw-page mr-page">{head}{filters}{isNoAccess(load.error)
      ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
      : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل النتائج.', 'The results could not be loaded.'])} onRetry={load.reload} />}</div>;
  }
  if (load.state === 'loading') return <div className="mw-page mr-page">{head}{filters}<LoadingShapes variant="cards" /><LoadingShapes variant="list" /></div>;
  const r = load.value;
  return (
    <div className="mw-page mr-page">
      {head}
      {filters}
      <Figures report={r} lang={lang} />
      <CoverageNote coverage={r.coverage} lang={lang} />
      <Changed report={r} lang={lang} />
      <div className="mr-columns">
        <Section title={t('من الاهتمام إلى البيع', 'From interest to sale')}><Funnel report={r} lang={lang} /></Section>
        {group !== 'month' && months.state === 'ready' && months.value.rows.length > 1 && (
          <Section title={t('كل شهر', 'Each month')}><Months report={months.value} lang={lang} /></Section>
        )}
      </div>
      <Section title={t('التفاصيل', 'Details')} aside={
        <ChoiceButtons label={t('حسب', 'By')} value={group} onChange={setGroup}
          options={GROUPS.map((g) => ({ value: g, label: { campaign: t('الحملة', 'Campaign'), source: t('المصدر', 'Source'), project: t('المشروع', 'Project'), month: t('الشهر', 'Month') }[g] }))} />
      }>
        <ResultsTable rows={r.rows} group={group} currency={r.currency} lang={lang} keepPlace="marketing-results" />
        {group === 'source' && <p className="mr-quiet">{t('الإنفاق كله يُحسب على الإعلانات المدفوعة؛ المصادر الأخرى لا إنفاق مسجّل لها.', 'All spend counts against paid ads; other sources have no recorded spend.')}</p>}
      </Section>
      {canCorrect && (
        <details className="mw-history">
          <summary>{t('كل حجز موقّع ونسبته، وتصحيح ما نُسب خطأً', 'Each signed reservation, what it is credited to, and correcting it')}</summary>
          <CostPerReservation days={c.days} client={c.client} />
        </details>
      )}
    </div>
  );
}

function Figures({ report: r, lang }: { report: ResultsReport; lang: Lang }) {
  const ar = lang === 'ar';
  const tt = r.totals;
  const prev = r.previous?.totals;
  const vs = (p: number | undefined) => (p === undefined ? undefined : ar ? `${num(p)} في الفترة السابقة` : `${num(p)} the period before`);
  return <KeyFigures label={ar ? 'أرقام الفترة' : 'The period’s figures'} items={[
    { key: 'interested', label: ar ? 'مهتمون جدد' : 'New interested', value: num(tt.interested), hint: vs(prev?.interested) },
    { key: 'bookings', label: ar ? 'حجوزات موقّعة' : 'Signed reservations', value: num(tt.bookings), hint: vs(prev?.bookings) },
    { key: 'sales', label: ar ? 'مبيعات' : 'Sales', value: num(tt.sales), hint: tt.sales ? valueWords(tt, r.currency, lang) : vs(prev?.sales) },
    { key: 'spend', label: ar ? 'الإنفاق' : 'Spend', value: spendWords(tt, r.currency, lang), kind: 'text',
      hint: roasWords(tt, lang) === '—' ? undefined : `${ar ? 'العائد' : 'Return'}: ${roasWords(tt, lang)}` },
  ]} />;
}

function Changed({ report, lang }: { report: ResultsReport; lang: Lang }) {
  const lines = useMemo(() => whatChanged(report, lang, { label: (l) => lineLabel(l, report.group, lang) }), [report, lang]);
  if (!lines.length) return null;
  return <div className="mr-changed" role="note" aria-label={lang === 'ar' ? 'ما الذي تغيّر' : 'What changed'}>
    <h2>{lang === 'ar' ? 'ما الذي تغيّر' : 'What changed'}</h2>
    <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>
  </div>;
}

export function Funnel({ report, lang }: { report: ResultsReport; lang: Lang }) {
  const ar = lang === 'ar';
  const tt = report.totals;
  const steps = [
    { key: 'interested', label: ar ? 'مهتمون جدد' : 'New interested', value: tt.interested, from: null as number | null },
    { key: 'visits', label: ar ? 'زيارات' : 'Visits', value: tt.visits, from: tt.interested },
    { key: 'bookings', label: ar ? 'حجوزات موقّعة' : 'Signed reservations', value: tt.bookings, from: tt.visits || tt.interested },
    { key: 'sales', label: ar ? 'مبيعات' : 'Sales', value: tt.sales, from: tt.bookings },
  ];
  return <>
    <BarList label={ar ? 'من الاهتمام إلى البيع' : 'From interest to sale'} format={(v) => num(v)}
      items={steps.map((s) => ({ key: s.key, label: s.label, value: s.value, tone: s.key === 'sales' ? 'success' : 'shade',
        hint: s.from === null ? undefined : rateWords(rate(s.from, s.value)) }))} />
    {report.basis === 'period' && <p className="mr-quiet">{ar
      ? 'في «ما حدث في الفترة» تُعدّ كل خطوة في يومها، فقد يزيد البيع على حجوزات الفترة. لمسار العملاء أنفسهم اختر «عملاء الفترة حتى اليوم».'
      : 'With «What happened in the period» each step counts on its day, so sales may exceed the period’s reservations. For the same clients’ path, choose «The period’s clients to date».'}</p>}
  </>;
}

export function Months({ report, lang }: { report: ResultsReport; lang: Lang }) {
  const ar = lang === 'ar';
  const rows = [...report.rows].filter((r) => /^\d{4}-\d{2}$/.test(r.key)).sort((a, b) => a.key.localeCompare(b.key));
  return <ColumnChart label={ar ? 'المهتمون الجدد كل شهر' : 'New interested clients each month'} format={(v) => num(v)}
    categories={rows.map((r) => ({ key: r.key, label: monthWords(r.key, lang).split(' ')[0] ?? r.key, fullLabel: monthWords(r.key, lang) }))}
    series={[{ key: 'interested', label: ar ? 'مهتمون جدد' : 'New interested', tone: 'shade' }]}
    values={Object.fromEntries(rows.map((r) => [r.key, { interested: r.interested }]))} />;
}
