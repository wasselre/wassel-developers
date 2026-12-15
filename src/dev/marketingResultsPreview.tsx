/** «النتائج» in the design previews: the real pages over made-up numbers (src/dev/marketingResultsFixture.ts). */
import type { ReactElement, ReactNode } from 'react';
import { MarketingResultsApiContext } from '@/lib/marketingResults';
import { FunnelPage } from '@/pages/Marketing/results/FunnelPage';
import { IssuePage } from '@/pages/Marketing/results/IssuePage';
import { ClientJourneyPage, JourneysPage } from '@/pages/Marketing/results/JourneysPage';
import { ReportPage, ReportsPage } from '@/pages/Marketing/results/ReportsPage';
import { SourcesPage } from '@/pages/Marketing/results/SourcesPage';
import { ProjectMarketingTab } from '@/pages/ProjectsInventory/marketing/ProjectMarketingTab';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { previewResultsApi } from './marketingResultsFixture';

export function WithPreviewResults({ children }: { children: ReactNode }) {
  return <MarketingResultsApiContext.Provider value={previewResultsApi}>{children}</MarketingResultsApiContext.Provider>;
}
/** The project page's «التسويق» tab on its own, under a title, as Projects & Inventory shows it. */
function ProjectTabFixture() {
  const language = useStandardLanguage();
  return <><h1>{language === 'ar' ? 'مشروع النخيل' : 'Al Nakheel project'}</h1><ProjectMarketingTab projectId="00000000-0000-4000-8000-000000000201" language={language} /></>;
}
const page = (el: ReactElement) => <WithPreviewResults>{el}</WithPreviewResults>;
/** The same addresses as App.tsx, with the page each one shows. */
export const RESULTS_PREVIEW_PAGES: Array<[string, string, ReactElement]> = [
  ['/m/results', 'marketing_results', page(<FunnelPage />)],
  ['/m/results/sources', 'marketing_results_sources', page(<SourcesPage />)],
  ['/m/results/journeys', 'marketing_results_journeys', page(<JourneysPage />)],
  ['/m/results/journeys/:clientId', 'marketing_results_journeys', page(<ClientJourneyPage />)],
  ['/m/results/reports', 'marketing_results_reports', page(<ReportsPage />)],
  ['/m/results/reports/issues/:issueId', 'marketing_results_reports', page(<IssuePage />)],
  ['/m/results/reports/:reportId', 'marketing_results_reports', page(<ReportPage />)],
  ['/m/fixture/project-tab', 'marketing_results', page(<ProjectTabFixture />)],
];
