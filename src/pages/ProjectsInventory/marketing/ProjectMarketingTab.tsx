/**
 * A project's «التسويق» tab in Projects & Inventory (docs/marketing/results.md): who markets it, the demand it draws
 * each month and where it comes from, its campaigns, and what they led to. The page stays in Projects & Inventory;
 * each part opens the Marketing workspace only for someone whose role opens that part, and the database answers only
 * with the parts the person may see (projects.marketing_view, then each Marketing key).
 */
import { Link } from 'react-router-dom';
import { BarList, ColumnChart } from '@/components/ui/standard/Charts';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { clientName } from '@/lib/marketingClients';
import { dayWords, monthWords, num, roasWords, sourceLabel, spendWords, useResultsApi, valueWords } from '@/lib/marketingResults';
import { ResultsTable } from '@/pages/Marketing/results/ResultsTable';
import { isNoAccess, refusal, Section, useLoad } from '@/pages/Marketing/results/shared';

export function ProjectMarketingTab({ projectId, language }: { projectId: string; language: StandardLanguage }) {
  const api = useResultsApi();
  const lang = language === 'ar' ? 'ar' : 'en';
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const load = useLoad(`project-marketing|${projectId}`, () => api.projectMarketing(projectId));
  if (load.state === 'loading') return <LoadingShapes variant="cards" />;
  if (load.state === 'failed') return isNoAccess(load.error) ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
    : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل تسويق المشروع.', 'The project’s marketing could not be loaded.'])} onRetry={load.reload} />;
  const m = load.value;
  if (!m.visible) return <EmptyState message={t('هذا المشروع لعميل تسويق لست مسندًا إليه.', 'This project belongs to a marketing client you are not assigned to.')} />;
  const can = m.can ?? { results: false, facts: false, plans: false, market: false, campaigns: false };
  const q = `?project=${projectId}`;
  const links = [
    can.facts && { to: `/m/projects/${projectId}`, label: t('معلومات المشروع التسويقية', 'Marketing facts') },
    can.plans && { to: `/m/plans${q}`, label: t('الخطة التسويقية', 'Marketing plan') },
    can.market && { to: `/m/market${q}`, label: t('السوق والمنافسون', 'Market and competitors') },
    can.campaigns && { to: `/m/campaigns${q}`, label: t('الحملات', 'Campaigns') },
    can.results && { to: `/m/results${q}`, label: t('النتائج والعائد', 'Results and return') },
  ].filter(Boolean) as { to: string; label: string }[];
  const r = m.results?.last_90_days;
  const demandMonths = m.demand?.months ?? [];
  return (
    <div className="pm-marketing">
      <p className="mr-quiet">{t(`يسوّقه: ${clientName(m.client ?? undefined, ar)}`, `Marketed for: ${clientName(m.client ?? undefined, ar)}`)}</p>
      {links.length > 0 && <nav className="pm-marketing__links" aria-label={t('في مساحة التسويق', 'In the Marketing workspace')}>
        {links.map((l) => <Link key={l.to} className="standard-button standard-button--secondary" to={l.to}>{l.label}</Link>)}
      </nav>}
      {r && <Section title={t('آخر 90 يومًا', 'The last 90 days')}>
        <KeyFigures label={t('نتائج آخر 90 يومًا', 'Results of the last 90 days')} items={[
          { key: 'interested', label: t('مهتمون جدد', 'New interested'), value: num(r.totals.interested) },
          { key: 'bookings', label: t('حجوزات موقّعة', 'Signed reservations'), value: num(r.totals.bookings) },
          { key: 'sales', label: t('مبيعات', 'Sales'), value: num(r.totals.sales), hint: r.totals.sales ? valueWords(r.totals, r.currency, lang) : undefined },
          { key: 'spend', label: t('الإنفاق', 'Spend'), value: spendWords(r.totals, r.currency, lang), kind: 'text', hint: `${t('العائد', 'Return')}: ${roasWords(r.totals, lang)}` },
        ]} />
      </Section>}
      {m.demand && <div className="mr-columns">
        {demandMonths.length > 0 && <Section title={t('الطلب كل شهر', 'Demand each month')}>
          <ColumnChart label={t('المهتمون الجدد بالمشروع كل شهر', 'New clients interested in the project each month')} format={(v) => num(v)}
            categories={demandMonths.map((d) => ({ key: d.month, label: monthWords(d.month, lang).split(' ')[0] ?? d.month, fullLabel: monthWords(d.month, lang) }))}
            series={[{ key: 'interested', label: t('مهتمون جدد', 'New interested'), tone: 'shade' }]}
            values={Object.fromEntries(demandMonths.map((d) => [d.month, { interested: d.interested }]))} />
        </Section>}
        {m.demand.sources_90_days.length > 0 && <Section title={t('من أين جاء المهتمون (90 يومًا)', 'Where the interested came from (90 days)')}>
          <BarList label={t('مصادر المهتمين بالمشروع', 'Sources of the project’s interested clients')} format={(v) => num(v)}
            items={m.demand.sources_90_days.map((s) => ({ key: s.key, label: sourceLabel(s.key, lang), value: s.clients, tone: s.key === 'not_recorded' ? 'quiet' as const : 'shade' as const }))} />
        </Section>}
      </div>}
      {m.campaigns && <Section title={t('الحملات', 'Campaigns')}>
        {m.campaigns.length === 0 ? <p className="mr-quiet">{t('لا حملات لهذا المشروع بعد.', 'No campaigns for this project yet.')}</p>
          : <ul className="mr-list">{m.campaigns.map((c) => (
            <li key={c.id}>{can.campaigns ? <Link className="mr-row" to={`/m/campaigns/${c.id}`}><span className="mr-row__main"><span className="mr-row__title">{c.name}</span>
              <span className="mr-row__sub">{[c.starts_on, c.ends_on].filter(Boolean).map((d) => dayWords(d, lang)).join(' – ') || t('بلا تاريخ', 'No dates')}{c.archived ? t(' · مؤرشفة', ' · archived') : ''}</span></span></Link>
              : <span className="mr-row"><span className="mr-row__main"><span className="mr-row__title">{c.name}</span></span></span>}</li>
          ))}</ul>}
      </Section>}
      {r && r.rows.length > 0 && <Section title={t('ما أدّت إليه كل حملة (90 يومًا)', 'What each campaign led to (90 days)')}>
        <ResultsTable rows={r.rows} group="campaign" currency={r.currency} lang={lang} />
      </Section>}
      {!r && !m.demand && !m.campaigns && <EmptyState message={t('دورك لا يفتح أرقام التسويق لهذا المشروع.', 'Your role does not open this project’s marketing numbers.')} />}
    </div>
  );
}
