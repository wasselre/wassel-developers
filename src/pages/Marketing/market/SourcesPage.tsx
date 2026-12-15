/**
 * /m/market/sources: «المصادر المعتمدة». Where the team may look and how, and the sources Wassel decided not to use
 * with the reason (research/marketing-product/market-data-sources-2026-12-15.md). Product reference, the same for
 * every company.
 */
import { ExternalLink } from 'lucide-react';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import type { MarketSource } from '@/lib/marketWatch';
import { MarketingPageHead } from '../MarketingPageHead';
import { BackLink, useSources, useText } from './shared';
import './market.css';

const ACCESS: Record<MarketSource['access'], [string, string]> = {
  manual: ['يسجّله أحد الفريق بنفسه', 'Recorded by someone on the team'],
  open_data: ['بيانات حكومية مفتوحة', 'Government open data'],
  official_api: ['واجهة رسمية', 'Official interface'],
};

export function SourcesPage() {
  const { ar, t } = useText();
  const { sources, failed, retry } = useSources();
  const head = (
    <MarketingPageHead title={t('المصادر المعتمدة', 'Approved sources')} back={<BackLink to="/m/market" label={t('المنافسون', 'Competitors')} />}
      help={t('كل رصد في ملف المنافس يذكر واحدًا من هذه المصادر ورابطه. لا يُجمع شيء آليًا، ولا تُحفظ بيانات أشخاص.',
        'Every record in a competitor’s file names one of these sources and its link. Nothing is collected automatically and no one’s personal details are kept.')} />
  );
  if (failed) return <div className="mw-page mk-page">{head}<FailedState message={t('تعذّر تحميل المصادر.', 'The sources could not be loaded.')} onRetry={retry} /></div>;
  if (!sources) return <div className="mw-page mk-page">{head}<LoadingShapes variant="cards" /></div>;

  const group = (inUse: boolean) => sources.filter((s) => s.in_use === inUse);
  const card = (s: MarketSource) => (
    <li key={s.key} className={`mk-card${s.in_use ? '' : ' mk-card--quiet'}`}>
      <div className="mk-card__top">
        <h3 className="mk-card__title">{ar ? s.name_ar : s.name_en}</h3>
        <StatusChip tone={s.in_use ? 'success' : 'quiet'}>{s.in_use ? t('مستعمل', 'In use') : t('لا يُستعمل', 'Not used')}</StatusChip>
      </div>
      <span className="mk-sub">{ar ? ACCESS[s.access][0] : ACCESS[s.access][1]}</span>
      <p className="mk-card__body">{ar ? s.how_ar : s.how_en}</p>
      {s.url && <a className="standard-link mk-out" href={s.url} target="_blank" rel="noreferrer noopener">{t('افتح المصدر', 'Open the source')} <ExternalLink size={14} aria-hidden /></a>}
    </li>
  );
  return (
    <div className="mw-page mk-page">
      {head}
      <section className="mk-section" aria-labelledby="mk-in-use">
        <div className="mk-section__head"><h2 id="mk-in-use">{t('نسجّل منها', 'We record from')}</h2></div>
        <ul className="mk-cards mk-cards--grid">{group(true).map(card)}</ul>
      </section>
      <section className="mk-section" aria-labelledby="mk-not-used">
        <div className="mk-section__head"><h2 id="mk-not-used">{t('لا نستعملها، ولماذا', 'Not used, and why')}</h2></div>
        <ul className="mk-cards mk-cards--grid">{group(false).map(card)}</ul>
      </section>
    </div>
  );
}
