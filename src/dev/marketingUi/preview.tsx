/**
 * Every marketing page in the real app frame (top bar, side menu, MarketingShell), on sample data, for the 13 Dec 2026
 * redesign. DEV only: no request leaves the page, nothing is posted, sent, generated or spent.
 *
 *   /marketing-ui-preview.html?lang=en&menu=side#/m/calendar
 *     ?lang=ar|en     Arabic is the default
 *     ?menu=side      the workspace's sections listed in the side menu (the layout Saad uses); default: on the page
 *     ?frame=none     the page alone, without the top bar and the side menu
 *     ?role=owner|manager|writer|analyst
 *     ?empty=brochures  that page with nothing in it
 *     ?connections=1…20 the Connections page in one of the states listed in lanes/ads.ts
 *     ?tiktok=bundle    TikTok through the partner service; default: Wassel's own connection, with its posting options
 *   #/kit             the shared pieces on one page
 *   #/platforms       each platform's own app around a post; ?app=tiktok for one of them
 *
 * Start it with scripts/product/marketing-ui-preview.mjs (it gives the fake project the app needs to start). Each lane
 * keeps its sample data in its own file under lanes/.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { useSectionPlacement } from '@/components/layout/sectionPlacement';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import i18n from '@/lib/i18n';
import { setModuleSettled, setModuleState } from '@/lib/modules/state';
import { setPreviewService } from '@/lib/services';
import { DesignerApiProvider } from '@/lib/studioDesigner/client';
import { WriterApiProvider } from '@/lib/studioWriter/client';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { marketingStudioFixture } from '@/dev/marketingPreview';
import { marketingWorkspaceFixture } from '@/dev/marketingWorkspacePreview';
import FilesLibraryPage from '@/pages/Files/FilesLibraryPage';
import ConnectionsPage from '@/pages/Marketing/connections/ConnectionsPage';
import { PaidAdsPage } from '@/pages/Marketing/paidAds/PaidAdsPage';
import { SocialAccounts, SocialResults } from '@/pages/Marketing/social/SocialPage';
import SpendPage from '@/pages/Marketing/spend/SpendPage';
import { ContentDetail } from '@/pages/Marketing/StudioContent';
import { CampaignDetail } from '@/pages/Marketing/CampaignDetail';
import { MarketingStudioSettings } from '@/pages/Marketing/StudioPages';
import { ContentTasks } from '@/pages/Marketing/studio/requests/ContentTasks';
import { OrganicPublishing } from '@/pages/Marketing/StudioPublishing';
import { BrandPage } from '@/pages/Marketing/studio/BrandPage';
import { BrochuresPage } from '@/pages/Marketing/studio/brochures/BrochuresPage';
import { CardPage } from '@/pages/Marketing/studio/CardPage';
import { DesignerHome } from '@/pages/Marketing/studio/designer/DesignerHome';
import { DesignLearnPage } from '@/pages/Marketing/studio/designer/DesignLearnPage';
import { DesignPage } from '@/pages/Marketing/studio/designer/DesignPage';
import { DesignProfilePage, DesignProfilesPage } from '@/pages/Marketing/studio/designer/DesignProfilesPage';
import { LearnPage } from '@/pages/Marketing/studio/LearnPage';
import { ProfilePage, ProfilesPage } from '@/pages/Marketing/studio/ProfilesPage';
import { WriterHome } from '@/pages/Marketing/studio/WriterHome';
import { CalendarPage } from '@/pages/Marketing/workspace/CalendarPage';
import { HomePage } from '@/pages/Marketing/workspace/HomePage';
import MarketingShell from '@/pages/Marketing/workspace/MarketingShell';
import { ProjectPage, ProjectsPage } from '@/pages/Marketing/workspace/ProjectsPage';
import { ReadinessPage } from '@/pages/Marketing/workspace/ReadinessPage';
import { RESULTS_PREVIEW_PAGES } from '@/dev/marketingResultsPreview';
import { RulePage, RulesPage } from '@/pages/Marketing/workspace/RulesPage';
import { KitPage } from './kit';
import { PlatformsPage } from './platforms';
import { files, json, ME, stillPath, storagePath, type Request as SampleRequest } from './base';
import { accounts, channels, socialResults } from './lanes/accounts';
import { ads } from './lanes/ads';
import { home, homeLast } from './lanes/home';
import { library } from './lanes/library';
import { planning, publishing } from './lanes/planning';
import { withBrand } from './lanes/studio/brand';
import { brochuresLane } from './lanes/studio/brochures';
import { withPictures } from './lanes/studio/designer';
import { requestsLane } from './lanes/studio/requests';
import { withWriterRows } from './lanes/studio/writer';
import '@/index.css';
import '@/brand.css';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The marketing preview is development-only.');
if (!supabase) throw new Error('Start this preview with: node scripts/product/marketing-ui-preview.mjs');

const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const framed = params.get('frame') !== 'none';
const lanes = [home, brochuresLane, requestsLane, library, planning, accounts, ads, homeLast];

/* ── the app's own requests, answered here; anything else is refused ─────── */
const fileRow = (id: string) => {
  const f = files.get(id);
  return f && {
    id, original_name: f.name, kind: f.kind, mime_type: f.kind === 'video' ? 'video/mp4' : f.kind === 'pdf' ? 'application/pdf' : 'image/png', width_px: f.width, height_px: f.height,
    storage_bucket: 'files', storage_path: storagePath(id), thumb_path: stillPath(id), size_bytes: 1_200_000, uploaded_by_user_id: ME, folder_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  };
};
function shared({ path, method, body }: SampleRequest, url: URL, one: boolean): Response {
  if (path === '/rest/v1/files' && method === 'GET') {
    const asked = url.searchParams.get('id')?.replace(/^(eq|in)\./, '').replace(/[()"]/g, '').split(',');
    const rows = (asked ?? [...files.keys()]).flatMap((id) => fileRow(id) ?? []);
    return one ? (rows[0] ? json(200, rows[0]) : json(406, { code: 'PGRST116', message: 'sample file not found' })) : json(200, rows);
  }
  if (path.startsWith('/rest/v1/rpc/') || method === 'GET') return json(200, one ? null : []);
  console.warn('[marketing preview] refused', method, path, body.action ?? '');
  return json(403, { message: 'Preview only: nothing was saved.', code: '42501' });
}
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  const app = url.pathname.startsWith('/api/') || /^\/(rest|storage|auth)\/v1\//.test(url.pathname);
  if (!app) {
    if (url.origin !== window.location.origin && url.protocol !== 'data:') throw new Error('The marketing preview makes no network requests.');
    return originalFetch(input, init);
  }
  const text = typeof init?.body === 'string' ? init.body : '';
  const asked: SampleRequest = { path: url.pathname, method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), query: url.searchParams, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
  for (const lane of lanes) {
    const answer = lane.answer?.(asked);
    if (answer === 'never') return new Promise<Response>(() => undefined);
    if (answer) return answer;
  }
  return shared(asked, url, new Headers(init?.headers ?? request?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false);
};
window.WebSocket = class { constructor() { throw new Error('The marketing preview opens no sockets.'); } } as unknown as typeof WebSocket;
// A sample session, and private links that open the sample pictures.
const fileAt = (path: string) => {
  const [folder, id] = path.split('/'), file = files.get(id ?? '');
  return file && (folder === 'still' ? file.still : file.url);
};
const bucket = {
  createSignedUrl: async (path: string) => (fileAt(path) ? { data: { signedUrl: fileAt(path) }, error: null } : { data: null, error: new Error('sample file not found') }),
  createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: fileAt(path) ?? null, error: null })), error: null }),
  // An upload's bytes go nowhere; its row is the library lane's.
  upload: async () => ({ data: {}, error: null }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }),
};
Object.defineProperty(supabase, 'storage', { value: { from: () => bucket } });
supabase.auth.getSession = (async () => ({ data: { session: { access_token: 'sample', user: { id: ME } } }, error: null })) as unknown as typeof supabase.auth.getSession;
supabase.channel = (() => { const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' }; return channel; }) as unknown as typeof supabase.channel;
supabase.removeChannel = (async () => 'ok') as typeof supabase.removeChannel;

/* ── sample data: the two earlier previews' rows, plus each lane's ─────────── */
const saved = marketingWorkspaceFixture.snapshot();
for (const lane of lanes) lane.enrich?.(saved.data);
marketingWorkspaceFixture.restore(saved);
const shell = { ...marketingWorkspaceFixture.shell, instagram: async () => publishing };
const role = marketingWorkspaceFixture.roles[params.get('role') ?? 'owner'] ?? marketingWorkspaceFixture.roles.owner!;
// The library and the other workspaces' menus read the person's access, as in the app.
const me = { ...role, user_id: ME };
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return me;
  if (name === 'app_modules_me') return [];
  throw new Error(`The marketing preview has no ${name}.`);
});
useAccessStore.setState({ me, status: 'ready', error: '' } as never);
setModuleState([]); setModuleSettled(true);
for (const path of ['/api/connect/start', '/api/connect/disconnect', '/api/marketing-studio', '/api/instagram', '/api/google-ads', '/api/connect/google-ads-account', '/api/connect/ad-accounts', '/api/connect/erase']) setPreviewService(path, true);
void i18n.changeLanguage(language);
useAppStore.setState({
  initialized: true, language, authUid: ME, currentUserId: ME, authEmail: 'sample@example.test', models: [], records: {}, previewProfileId: null,
  users: [{ id: ME, auth_uid: ME, name_ar: 'مسؤولة التسويق', name_en: 'Marketing lead', profile_id: 'sample', is_active: true }],
  profiles: [{ id: 'sample', name: 'Sample', label_ar: 'تجريبي', label_en: 'Sample', is_admin: true, permissions: {}, page_access: {} }],
} as never);
useSectionPlacement.setState({ placement: params.get('menu') === 'side' ? 'sidebar' : 'page' });
document.documentElement.lang = language;
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';

const designer = withPictures(marketingStudioFixture.designer);
const writer = withBrand(withWriterRows(marketingStudioFixture.writer));
const library_ = <FilesLibraryPage basePath="/m/library" defaultView="marketing" shelf={{
  titleAr: 'مواد تسويقية', titleEn: 'Marketing material',
  hintAr: 'التصوير الخام والتصاميم والحقوق. التصميم المعتمد يصبح جاهزاً للعملاء.',
  hintEn: 'Raw footage, designs and rights. An approved design becomes client-ready.',
  material: true,
}} />;
// The same addresses as App.tsx, without its access wrappers (the role above decides what the menus show).
const PAGES: Array<[string, ReactElement]> = [
  ['/m', <HomePage />], ['/m/readiness', <ReadinessPage />], ['/m/projects', <ProjectsPage />], ['/m/projects/:projectId', <ProjectPage />],
  ...RESULTS_PREVIEW_PAGES.map(([path, , el]) => [path, el] as [string, ReactElement]), ['/m/rules', <RulesPage />], ['/m/rules/:ruleId', <RulePage />],
  ['/m/campaigns', <PaidAdsPage api={marketingStudioFixture.paidAds} />], ['/m/campaigns/:campaignId', <CampaignDetail />], ['/m/spend', <SpendPage />], ['/m/connections', <ConnectionsPage />],
  ['/m/social', <SocialAccounts load={channels} />], ['/m/publishing', <OrganicPublishing />], ['/m/calendar', <CalendarPage />], ['/m/social/results', <SocialResults api={socialResults} />],
  ['/m/library', library_], ['/m/content', <ContentTasks />], ['/m/my-work', <ContentTasks />], ['/m/content/:contentId', <ContentDetail />],
  ['/m/studio', <WriterHome />], ['/m/studio/cards/:cardId', <CardPage />], ['/m/studio/profiles', <ProfilesPage />], ['/m/studio/profiles/:profileId', <ProfilePage />], ['/m/studio/learn', <LearnPage />],
  ['/m/studio/brand', <BrandPage />], ['/m/studio/brochures', <BrochuresPage />], ['/m/studio/designer', <DesignerHome />], ['/m/studio/designer/designs/:designId', <DesignPage />],
  ['/m/studio/designer/profiles', <DesignProfilesPage />], ['/m/studio/designer/profiles/:profileId', <DesignProfilePage />], ['/m/studio/designer/learn', <DesignLearnPage />],
  ['/m/settings', <MarketingStudioSettings />],
];

function Frame({ children }: { children: ReactElement }) {
  const [menu, setMenu] = useState(false);
  if (!framed) return <main className={APP_MAIN_CLASS}>{children}</main>;
  return <div className={APP_FRAME_CLASS}>
    <Sidebar mobileOpen={menu} onMobileClose={() => setMenu(false)} />
    <div className="main-content"><Header onMenuClick={() => setMenu(true)} /><main className={APP_MAIN_CLASS}>{children}</main></div>
  </div>;
}
function Preview() {
  useEffect(() => { document.body.dataset.ready = 'true'; }, []);
  return <HashRouter><UndoProvider><WriterApiProvider value={writer}><DesignerApiProvider value={designer}>
    <Frame><Routes>
      <Route element={<MarketingShell shell={shell} api={marketingWorkspaceFixture.api} costReport={marketingWorkspaceFixture.costReport} metaConnection={marketingWorkspaceFixture.metaConnection} />}>
        {PAGES.map(([path, element]) => <Route key={path} path={path} element={element} />)}
      </Route>
      <Route path="/kit" element={<KitPage />} />
      <Route path="/platforms" element={<PlatformsPage />} />
      <Route path="*" element={<Navigate to="/m" replace />} />
    </Routes></Frame>
  </DesignerApiProvider></WriterApiProvider></UndoProvider></HashRouter>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
