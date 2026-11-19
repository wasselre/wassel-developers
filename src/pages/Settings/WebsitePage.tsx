/**
 * Settings → Website: the Website workspace (owner, 2026-11-02; docs/website.md).
 *
 * The company runs its own public site from here: pages built from sections in a live
 * builder, project pages from live inventory, news, landing pages, short links and QR
 * codes, the design and menus, requests and owners' requests, visitors and results, and
 * the domain, tags, visit hours and owners' area. Drafts reach the site when published.
 *
 * Every tab and action has its own permission in the Website workspace's roles
 * (website.view, .content.edit, .design.edit, .news.edit, .campaigns.manage, .publish,
 * .settings.manage, .booking.manage, .leads.view, .leads.manage, .analytics.view,
 * .owners.manage, .owners.requests); app_site_admin enforces each one.
 *
 * Deep link: /settings/website?project=<all_projects id> opens that project's page in the builder.
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart3, Building2, FileText, Globe, Inbox, LayoutDashboard, Megaphone, Newspaper, Palette, Settings2 } from 'lucide-react';
import SettingsTabsShell from './components/SettingsTabsShell';
import { useHas } from '@/lib/access/useAccess';
import { websiteApi, type WebsiteApi } from '@/lib/website/client';
import { Panel, useIsAr } from '@/pages/Settings/Workspaces/ui';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import OverviewTab from '@/pages/Website/OverviewTab';
import ProjectsTab from '@/pages/Website/ProjectsTab';
import PagesTab, { PageList } from '@/pages/Website/PagesTab';
import RequestsTab from '@/pages/Website/RequestsTab';
import SettingsTab from '@/pages/Website/SettingsTab';
import { useWebsite } from '@/pages/Website/useWebsite';
import { errorText, tFor } from '@/pages/Website/parts';
import type { BuilderTarget } from '@/pages/Website/builder/Builder';

// The builder, the design tab and the analytics carry the site's renderer and charts: loaded when opened.
const Builder = lazy(() => import('@/pages/Website/builder/Builder'));
const DesignTab = lazy(() => import('@/pages/Website/DesignTab'));
const CampaignsTab = lazy(() => import('@/pages/Website/CampaignsTab'));
const AnalyticsTab = lazy(() => import('@/pages/Website/AnalyticsTab'));

export default function WebsitePage({ api = websiteApi }: { api?: WebsiteApi }) {
  const isAr = useIsAr();
  const t = tFor(isAr);
  const canView = useHas('website', 'website.view');
  const canLeads = useHas('website', 'website.leads.view');
  const canOwnerRequests = useHas('website', 'website.owners.requests');
  const canAnalytics = useHas('website', 'website.analytics.view');
  const site = useWebsite(api);
  const [params, setParams] = useSearchParams();
  const [builder, setBuilder] = useState<BuilderTarget | null>(null);
  // Counts failed loads, so the same failure message is announced again after a retry (S3).
  const [failedLoads, setFailedLoads] = useState(1);

  // The project tab's link opens that project's page in the builder.
  useEffect(() => {
    const project = params.get('project');
    if (project && site.state) {
      setBuilder({ kind: 'project', projectId: project });
      const next = new URLSearchParams(params);
      next.delete('project');
      if (!next.get('tab')) next.set('tab', 'projects');
      setParams(next, { replace: true });
    }
  }, [params, setParams, site.state]);

  const openTab = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    setParams(next, { replace: true });
  };
  // S2–S4: the standard loading shapes, failure banner with retry, and no-access state; never a raw error code (W4).
  const loading = <LoadingShapes variant="cards" label={t('جارٍ تحميل الموقع', 'Loading the website')} />;
  const loadFailure = (error: string) => {
    const known = errorText(isAr, error);
    return known === error
      ? t('تعذّر تحميل إعدادات الموقع. لم يتغيّر شيء في موقعكم. أعد المحاولة.', 'The website settings could not load. Nothing on your site changed. Try again.')
      : known;
  };
  const retryLoad = async () => {
    try { await site.retry(); }
    catch (e) { setFailedLoads((n) => n + 1); throw e; }
  };
  const body = (render: () => ReactNode) => () => {
    if (site.error) {
      if (site.error.includes('permission_required')) return <NoAccessState />;
      return <FailedState message={loadFailure(site.error)} attempt={failedLoads} onRetry={retryLoad} />;
    }
    if (!site.state) return loading;
    return <Suspense fallback={loading}>{render()}</Suspense>;
  };
  const open = (target: BuilderTarget) => setBuilder(target);

  return (
    <>
      <SettingsTabsShell
        titleAr="الموقع الإلكتروني"
        titleEn="Website"
        descAr="موقع شركتكم كاملًا من هنا: صفحات تبنونها بأنفسكم، ومشاريع من المخزون الحي، وكل طلب يصل إلى المبيعات."
        descEn="Your whole company site from here: pages you build yourselves, projects from live inventory, and every request reaching Sales."
        icon={Globe}
        color="#B8734F"
        tabs={[
          { id: 'overview', page: 'settings_website', allowed: canView, ar: 'نظرة عامة', en: 'Overview', icon: LayoutDashboard,
            render: body(() => <OverviewTab api={api} site={site} isAr={isAr} openTab={openTab} />) },
          { id: 'pages', page: 'settings_website', allowed: canView, ar: 'الصفحات', en: 'Pages', icon: FileText,
            render: body(() => <PagesTab api={api} site={site} isAr={isAr} openBuilder={open} />) },
          { id: 'projects', page: 'settings_website', allowed: canView, ar: 'صفحات المشاريع', en: 'Project pages', icon: Building2,
            render: body(() => <ProjectsTab api={api} site={site} isAr={isAr} openBuilder={open} />) },
          { id: 'news', page: 'settings_website', allowed: canView, ar: 'الأخبار', en: 'News', icon: Newspaper,
            render: body(() => <Panel title={t('الأخبار', 'News')} hint={t('أخبار ومقالات تظهر في صفحة الأخبار وفي أقسام «آخر الأخبار»، وتساعد ظهوركم في البحث.', 'News and articles for the news page and "latest news" sections; they help you show up in search.')}>
              <PageList api={api} site={site} isAr={isAr} kinds={['post']} canEdit={site.state!.can.news} openBuilder={open} newLabel={t('خبر جديد', 'New article')} empty={t('لا أخبار بعد.', 'No news yet.')} /></Panel>) },
          { id: 'design', page: 'settings_website', allowed: canView, ar: 'التصميم', en: 'Design', icon: Palette,
            render: body(() => <DesignTab api={api} site={site} isAr={isAr} />) },
          { id: 'campaigns', page: 'settings_website', allowed: canView, ar: 'الحملات', en: 'Campaigns', icon: Megaphone,
            render: body(() => <CampaignsTab api={api} site={site} isAr={isAr} openBuilder={open} />) },
          { id: 'requests', page: 'settings_website', allowed: canLeads || canOwnerRequests, ar: 'الطلبات', en: 'Requests', icon: Inbox,
            render: body(() => <RequestsTab api={api} site={site} isAr={isAr} />) },
          { id: 'analytics', page: 'settings_website', allowed: canAnalytics, ar: 'الزوار والنتائج', en: 'Visitors and results', icon: BarChart3,
            render: body(() => <AnalyticsTab api={api} isAr={isAr} />) },
          { id: 'settings', page: 'settings_website', allowed: canView, ar: 'الإعدادات', en: 'Settings', icon: Settings2,
            render: body(() => <SettingsTab api={api} site={site} isAr={isAr} />) },
        ]}
      />
      {builder && site.state && <Suspense fallback={null}><Builder api={api} site={site} target={builder} isAr={isAr} onClose={() => { setBuilder(null); void site.reload(); }} /></Suspense>}
    </>
  );
}
