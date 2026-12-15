/**
 * /m/results/sources «المصادر»: where the period's new clients first came from and what last touched them, side by side,
 * with what each source led to through to today. A source is a recorded touch (an ad, a campaign) or, without one, what
 * the client said to «كيف عرفت عنا؟»; nothing is guessed.
 */
import { useState } from 'react';
import { BarList } from '@/components/ui/standard/Charts';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { countAr, useResultsApi, num, sourceWords, type ResultsLine } from '@/lib/marketingResults';
import { MarketingFilterRow } from '../MarketingFilterRow';
import { MarketingPageHead } from '../MarketingPageHead';
import { ResultsTable } from './ResultsTable';
import { controlFilters, CoverageNote, isNoAccess, refusal, Section, useLang, useLoad, useResultsControls, type Lang } from './shared';

export function SourcesPage() {
  const marketingResultsApi = useResultsApi();
  const { lang, t } = useLang();
  const c = useResultsControls();
  const [model, setModel] = useState<'first' | 'last'>('first');
  const key = [c.from, c.to, c.client, c.project].join('|');
  const load = useLoad(key, () => marketingResultsApi.sources({ from: c.from, to: c.to, client: c.client, project: c.project }));
  const head = (
    <MarketingPageHead title={t('المصادر', 'Sources')} refresh={{ onClick: load.reload, busy: load.state === 'loading' }}
      help={t(
        'لكل عميل جديد في الفترة مصدران: أول ما جاء منه، وآخر ما تواصل منه حتى اليوم. المصدر حملة أو إعلان مسجّل، وإن لم يُسجَّل شيء فما قاله العميل عن «كيف عرفت عنا؟». الأرقام تتبع هؤلاء العملاء حتى اليوم، فيُحسب البيع لمصدره ولو جاء بعد أشهر.',
        'Each new client in the period has two sources: what they first came from, and what last touched them to date. A source is a recorded campaign or ad, or, when nothing is recorded, what the client said to «How did you hear about us?». The numbers follow these clients to today, so a sale counts for its source even months later.')} />
  );
  const filters = <MarketingFilterRow label={t('تصفية المصادر', 'Filter sources')} filters={controlFilters(c, lang)} onClear={c.clear} />;
  if (load.state === 'failed') {
    return <div className="mw-page mr-page">{head}{filters}{isNoAccess(load.error)
      ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
      : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل المصادر.', 'The sources could not be loaded.'])} onRetry={load.reload} />}</div>;
  }
  if (load.state === 'loading') return <div className="mw-page mr-page">{head}{filters}<LoadingShapes variant="list" /></div>;
  const s = load.value;
  const bars = (rows: ResultsLine[], label: string) => <BarList label={label} format={(v) => num(v)} valueLabel={t('عملاء', 'Clients')}
    items={rows.filter((r) => r.interested > 0).map((r) => {
      const w = sourceWords(r.key, lang);
      return { key: r.key, label: w.label, value: r.interested, tone: r.key === 'not_recorded' ? 'quiet' as const : 'earth' as const,
        hint: r.sales ? t(`المبيعات: ${num(r.sales)}`, `Sales: ${num(r.sales)}`) : w.hint ?? undefined };
    })} />;
  const moved = s.pairs.filter((p) => p.first !== p.last).slice(0, 8);
  return (
    <div className="mw-page mr-page">
      {head}
      {filters}
      <CoverageNote coverage={s.coverage} lang={lang} />
      {s.totals.interested === 0 ? <p className="mr-quiet">{t('لم يصل عملاء جدد في هذه الفترة.', 'No new clients arrived in this period.')}</p> : <>
        {s.first.some((r) => r.key === 'not_recorded') && <NotRecorded rows={s.first} total={s.totals.interested} lang={lang} />}
        <div className="mr-columns">
          <Section title={t('أول مصدر', 'First source')}>{bars(s.first, t('من أين جاء العملاء أول مرة', 'Where clients first came from'))}</Section>
          <Section title={t('آخر مصدر', 'Last source')}>{bars(s.last, t('آخر ما تواصل منه العملاء', 'What last touched the clients'))}</Section>
        </div>
        {moved.length > 0 && (
          <Section title={t('من بدأ من مصدر وانتهى عند غيره', 'Clients who started from one source and ended at another')}>
            <ul className="mr-pairs">{moved.map((p) => (
              <li key={`${p.first}|${p.last}`}>
                <span>{t(`جاء من ${sourceWords(p.first, lang).label}، وآخر ما تواصل منه ${sourceWords(p.last, lang).label}`,
                  `Came from ${sourceWords(p.first, lang).label}, last touched by ${sourceWords(p.last, lang).label}`)}</span>
                <strong>{t(countAr(p.clients, 'عميل', 'عميلان', 'عملاء', 'عميلًا'), `${num(p.clients)} ${p.clients === 1 ? 'client' : 'clients'}`)}</strong>
              </li>
            ))}</ul>
          </Section>
        )}
        <Section title={t('ما أدّى إليه كل مصدر', 'What each source led to')} aside={
          <ChoiceButtons label={t('المصدر', 'Source')} value={model} onChange={(v) => setModel(v === 'last' ? 'last' : 'first')}
            options={[{ value: 'first', label: t('الأول', 'First') }, { value: 'last', label: t('الأخير', 'Last') }]} />
        }>
          <ResultsTable rows={model === 'first' ? s.first : s.last} group="source" currency={s.currency} lang={lang} keepPlace="marketing-sources" />
        </Section>
      </>}
    </div>
  );
}

function NotRecorded({ rows, total, lang }: { rows: ResultsLine[]; total: number; lang: Lang }) {
  const n = rows.find((r) => r.key === 'not_recorded')?.interested ?? 0;
  if (!n) return null;
  const share = Math.round((n / total) * 100);
  return <p className="mr-note" role="note">{lang === 'ar'
    ? `مصدر ${num(n)} من ${num(total)} (${num(share)}%) غير مسجّل: لا حملة ولا إجابة عن «كيف عرفت عنا؟». سؤال العميل عند إضافته في المبيعات يملأ هذا.`
    : `The source of ${num(n)} of ${num(total)} (${num(share)}%) is not recorded: no campaign and no answer to «How did you hear about us?». Asking the client when they are added in Sales fills this in.`}</p>;
}
