import { marketingCampaignFixture as campaign } from '@/dev/campaignPreview';
import { CampaignLive } from '@/pages/Marketing/StudioCampaignView';
import { MetaWorkflowPanel, type WorkflowApi } from '@/pages/Marketing/StudioMetaWorkflow';
import { workflowSteps, type WorkflowPlan, type WorkflowView } from '@/lib/metaConnection/workflow';
import { MarketingPageTitle } from '@/pages/Marketing/StandardControls';
import { expandPlan, requiredSizes, type BatchSummary, type BatchPreview, type BatchPlan } from '@/lib/marketingOS/planning';
import { MarketingFormApiContext, PresetEditor, NewCampaign, type MarketingFormApi } from '@/pages/Marketing/StudioForms';
/** DEV-only actual Marketing components, typed local fixtures; no actual providers, roles or business writes. */
import { useEffect, useState } from 'react';
import { BatchPlanner } from '@/pages/Marketing/BatchPlanner';
import { BatchList } from '@/pages/Marketing/BatchList';
import { Button } from '@/components/ui/standard/Button';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { marketingStudioFixture as studio } from '@/dev/marketingPreview';
import { marketingWorkspaceFixture as workspace } from '@/dev/marketingWorkspacePreview';
import { WriterApiProvider } from '@/lib/studioWriter/client';
import { DesignerApiProvider } from '@/lib/studioDesigner/client';
import MarketingShell from '@/pages/Marketing/workspace/MarketingShell';
import { HomePage } from '@/pages/Marketing/workspace/HomePage';
import { ProjectsPage, ProjectPage } from '@/pages/Marketing/workspace/ProjectsPage';
import { CalendarPage } from '@/pages/Marketing/workspace/CalendarPage';
import { RESULTS_PREVIEW_PAGES } from '@/dev/marketingResultsPreview';
import { RulesPage, RulePage } from '@/pages/Marketing/workspace/RulesPage';
import { ReadinessPage } from '@/pages/Marketing/workspace/ReadinessPage';
import { WriterHome } from '@/pages/Marketing/studio/WriterHome';
import { CardPage } from '@/pages/Marketing/studio/CardPage';
import { ProfilesPage, ProfilePage } from '@/pages/Marketing/studio/ProfilesPage';
import { LearnPage } from '@/pages/Marketing/studio/LearnPage';
import { BrandPage } from '@/pages/Marketing/studio/BrandPage';
import { DesignerHome } from '@/pages/Marketing/studio/designer/DesignerHome';
import { DesignPage } from '@/pages/Marketing/studio/designer/DesignPage';
import { DesignProfilesPage, DesignProfilePage } from '@/pages/Marketing/studio/designer/DesignProfilesPage';
import { DesignLearnPage } from '@/pages/Marketing/studio/designer/DesignLearnPage';
import { MarketingStudioSettings } from '@/pages/Marketing/StudioPages';
import { CampaignDetail } from '@/pages/Marketing/CampaignDetail';
import { ContentTasks } from '@/pages/Marketing/studio/requests/ContentTasks';
import { ContentDetail } from '@/pages/Marketing/StudioContent';
import { OrganicPublishing } from '@/pages/Marketing/StudioPublishing';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { setModuleState, setModuleSettled } from '@/lib/modules/state';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import '@/index.css';
import '@/brand.css';
import '@/components/ui/standard/tokens.css';
import i18n from '@/lib/i18n';
if (!import.meta.env.DEV) throw new Error('Marketing acceptance fixtures are development-only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'ar' ? 'ar' : 'en';
const calls: Array<{ action: string; args: unknown[]; actor: string | null }> = [], failed = new Map<string, number>();
const savedStudio = localStorage.getItem('marketing-controls-studio'), savedWorkspace = localStorage.getItem('marketing-controls-workspace');
if (savedStudio) studio.restore(JSON.parse(savedStudio)); if (savedWorkspace) workspace.restore(JSON.parse(savedWorkspace));
if (params.get('campaign-fixture') === '1') { const saved = workspace.snapshot(); if (!saved.data.presets.length) { saved.data.presets.push({ id: '00000000-0000-4000-8000-000000006000', key: 'test-campaign', name_ar: 'قالب تجريبي', name_en: 'TEST preset', settings: { objective: 'leads', audience: '', daily_budget: 100, placements: ['instagram_feed', 'facebook_feed'], destination: 'instant_form' } }); workspace.restore(saved); } }
const persist = () => { localStorage.setItem('marketing-controls-studio', JSON.stringify(studio.snapshot())); localStorage.setItem('marketing-controls-workspace', JSON.stringify(workspace.snapshot())); };
const released = new Set<string>(), held = new Map<string, Array<() => void>>();
function wrapped<Api extends object>(name: string, api: Api): Api {
  return new Proxy(api, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    if (typeof value !== 'function' || key === 'subscribe') return value;
    return async (...args: unknown[]) => {
      const action = `${name}.${String(key)}${['act', 'view'].includes(String(key)) ? ':' + String(args[0]) : ''}`;
      calls.push({ action, args: structuredClone(args), actor: useAppStore.getState().authUid });
      await new Promise((resolve) => setTimeout(resolve, Number(params.get('delay') ?? 160)));
      if (params.get('hold')?.split(',').includes(action) && !released.has(action)) await new Promise<void>((resolve) => held.set(action, [...(held.get(action) ?? []), resolve]));
      if (params.get('role') === 'none') throw new Error('permission_required');
      if (params.get('fail')?.split(',').includes(action) && (!params.get('after') || calls.some((entry) => entry.action === params.get('after'))) && (failed.get(action) ?? 0) < Number(params.get('fail-count') ?? 1)) { failed.set(action, (failed.get(action) ?? 0) + 1); throw new Error('SIMULATED private network refusal'); }
      const result: unknown = await Reflect.apply(value, target, args);
      if (name === 'designer' && key === 'act' && args[0] === 'designer_plan') return { in_plan: params.get('plan') !== 'off' };
      if ((name === 'writer' || name === 'designer') && key === 'setup' && params.get('simulate-worker') !== '1') return { ...result as object, enabled: false };
      if (['act', 'action', 'saveBrand', 'create'].includes(String(key))) persist();
      return structuredClone(result);
    };
  } });
}
const writer = wrapped('writer', studio.writer), designer = wrapped('designer', studio.designer), shell = wrapped('shell', workspace.shell), api = wrapped('workspace', workspace.api), report = wrapped('report', workspace.costReport);
const fakeBatches: BatchSummary[] = JSON.parse(localStorage.getItem('marketing-controls-batches') ?? '[]');
const formCatalog = [
    { key: 'instagram_feed', platform: 'instagram', name_en: 'Instagram feed', name_ar: 'موجز إنستغرام', width: 1440, height: 1800, aspect: '4:5', media: ['image', 'video'], sort: 1, formats: ['image', 'carousel', 'video'], shows_caption: true, max_slides: 10 },
    { key: 'facebook_feed', platform: 'facebook', name_en: 'Facebook feed', name_ar: 'موجز فيسبوك', width: 1440, height: 1800, aspect: '4:5', media: ['image', 'video'], sort: 2, formats: ['image', 'carousel', 'video'], shows_caption: true, max_slides: 10 },
] satisfies Awaited<ReturnType<MarketingFormApi['placements']>>;
const batchPreview = (plan: BatchPlan): BatchPreview => { const items = expandPlan(plan).flatMap((day) => day.posts.map((post, index) => ({ day: day.day, n: index + 1, title: post.brief || plan.brief || plan.name, publish_at: `${day.day}T${post.time || plan.time}:00+03:00`, placements: post.placements, sizes: requiredSizes(post.placements, formCatalog), starts_at: null, late: false }))); return { total: items.length, items, demand: [] }; };
const forms = wrapped('form', {
  placements: async () => [
    { key: 'instagram_feed', platform: 'instagram', name_en: 'Instagram feed', name_ar: 'موجز إنستغرام', width: 1440, height: 1800, aspect: '4:5', media: ['image', 'video'], sort: 1, formats: ['image', 'carousel', 'video'], shows_caption: true, max_slides: 10 },
    { key: 'facebook_feed', platform: 'facebook', name_en: 'Facebook feed', name_ar: 'موجز فيسبوك', width: 1440, height: 1800, aspect: '4:5', media: ['image', 'video'], sort: 2, formats: ['image', 'carousel', 'video'], shows_caption: true, max_slides: 10 },
  ],
  steps: async () => [{ key: 'brief', name_en: 'Brief', name_ar: 'الموجز', kind: 'work', assignment: 'automatic', role_name_en: 'Marketing', role_name_ar: 'التسويق' }],
  previewBatch: async (plan) => batchPreview(plan),
  createBatch: async (plan) => { const id = plan.id!; const existing = fakeBatches.find((row) => row.id === id); if (!existing) { const preview = batchPreview(plan); fakeBatches.push({ id, name: plan.name, starts_on: plan.starts_on, ends_on: plan.ends_on, project_id: plan.project_id, campaign_id: plan.campaign_id, created_by_user_id: null, created_at: new Date().toISOString(), undone_at: null, items: preview.total, live: preview.total }); localStorage.setItem('marketing-controls-batches', JSON.stringify(fakeBatches)); } return { batch_id: id, content_ids: [] }; },
  batches: async () => fakeBatches,
  undoBatch: async (id) => { const row = fakeBatches.find((item) => item.id === id); if (!row) throw new Error('MARKETING:BATCH_NOT_FOUND'); const removed = row.live; row.live = 0; row.undone_at = new Date().toISOString(); localStorage.setItem('marketing-controls-batches', JSON.stringify(fakeBatches)); return { batch_id: id, removed, kept: [] }; },
  create: async (payload) => ({ ...await shell.action<{ id: string }>('content_create', payload), required_sizes: [] }),
} satisfies MarketingFormApi);
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => { const url = new URL(input instanceof Request ? input.url : String(input), location.origin); if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('Marketing fixtures block all API and external requests.'); return nativeFetch(input, init); };
const actor = '00000000-0000-4000-8000-000000000004';
useAppStore.setState({ initialized: true, language, authUid: actor, authEmail: 'actor@example.invalid', currentUserId: actor, users: [], profiles: [], roles: [], models: [], records: {} });
const role = workspace.roles[params.get('role') ?? 'owner'] ?? workspace.roles.owner!;
useAccessStore.setState({ me: { ...role, user_id: actor }, status: 'ready' });
setModuleState([]); setModuleSettled(true); void i18n.changeLanguage(language);
Object.assign(window, { marketingControlCalls: calls, marketingControlRelease: (action: string) => { released.add(action); for (const resolve of held.get(action) ?? []) resolve(); held.delete(action); }, marketingControlSwitchActor: () => useAppStore.setState({ authUid: 'synthetic-next', currentUserId: 'synthetic-next' }) });
// The linked campaign's paused ad steps: everything verified except the ad, which Meta rejected (code 100).
const linkedPlan: WorkflowPlan = { campaignId: campaign.LIVE, campaignName: 'TEST linked campaign', metaCampaignId: '120248871281800732', objective: 'traffic',
  settings: { lifetimeBudget: 300, endsAt: '2099-01-01T00:00:00.000Z', country: 'SA', destination: 'website', url: 'https://example.com/', policyReviewed: true, variants: ['feed'] },
  content: [{ id: 'linked-content', title: 'TEST approved design', revision: 1, caption: 'TEST approved caption', approval: {}, media: { feed: [], vertical: [] } }] };
const linkedSteps = workflowSteps(linkedPlan);
const linkedView = (): WorkflowView => ({ plan: linkedPlan, advertisingEnabled: false, steps: linkedSteps.map((step, index) => step.kind === 'ad'
  ? { ...step, state: 'rejected' as const, reason: 'meta_error_100_1359188', checkedAt: '2026-11-28T09:00:00.000Z' }
  : { ...step, state: 'created' as const, providerId: `12020000000000${index}` }) });
const linkedWorkflowApi: WorkflowApi = {
  load: async () => linkedView(), run: async () => linkedView(),
  prepare: async () => { throw new Error('TEST: the plan is read-only on a linked campaign.'); }, options: async () => ({ forms: [], cities: [] }),
};
function LiveCampaignFixture() { return <><MarketingPageTitle>TEST linked campaign</MarketingPageTitle><CampaignLive campaignId={campaign.LIVE} projectId="p" ar={language === 'ar'} apis={campaign.apis} creativeOf={campaign.creativeOf} contentCount={0} content={<p>TEST content</p>} setup={<p>TEST setup</p>}
  workflow={<MetaWorkflowPanel campaignId={campaign.LIVE} objective="traffic" lifetimeBudget={300} destination="website" url="https://example.com/" items={[{ id: 'linked-content', title: 'TEST approved design', approved: true }]} ar={language === 'ar'} api={linkedWorkflowApi} linked />} /></>; }
function CampaignFixture() { const nav = useNavigate(); return <><MarketingPageTitle>Campaign</MarketingPageTitle><NewCampaign onClose={() => nav('/m/content')} /></>; }
function PresetFixture() { const nav = useNavigate(); return <><MarketingPageTitle>Preset</MarketingPageTitle><PresetEditor onClose={() => nav('/m/content')} /></>; }
// The batch planner now opens from a monthly plan (/m/plans/:id); this fixture keeps its refusals and undo checked alone.
function BatchesFixture() { const [open, setOpen] = useState(false), [made, setMade] = useState(0); return <><MarketingPageTitle>{language === 'ar' ? 'الدفعات' : 'Batches'}</MarketingPageTitle><Button onClick={() => setOpen(true)}>{language === 'ar' ? 'تخطيط دفعة' : 'Plan a batch'}</Button><BatchList key={made} />{open && <BatchPlanner onClose={() => setOpen(false)} onCreated={async () => setMade((n) => n + 1)} />}</>; }
function Preview() {
  useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, []);
  return <BrowserRouter><UndoProvider><WriterApiProvider value={writer}><DesignerApiProvider value={designer}><MarketingFormApiContext.Provider value={forms}>
    <div className={APP_FRAME_CLASS}><div className="main-content"><main className={APP_MAIN_CLASS}><Routes>
      <Route element={<MarketingShell shell={shell} api={api} costReport={report} metaConnection={workspace.metaConnection} />}>
        <Route path="/m" element={<HomePage />} /><Route path="/m/projects" element={<ProjectsPage />} /><Route path="/m/projects/:projectId" element={<ProjectPage />} />
        <Route path="/m/calendar" element={<CalendarPage />} />{RESULTS_PREVIEW_PAGES.map(([path, , el]) => <Route key={path} path={path} element={el} />)}<Route path="/m/readiness" element={<ReadinessPage />} />
        <Route path="/m/rules" element={<RulesPage />} /><Route path="/m/rules/:ruleId" element={<RulePage />} />
        <Route path="/m/studio" element={<WriterHome />} /><Route path="/m/studio/cards/:cardId" element={<CardPage />} />
        <Route path="/m/studio/profiles" element={<ProfilesPage />} /><Route path="/m/studio/profiles/:profileId" element={<ProfilePage />} /><Route path="/m/studio/learn" element={<LearnPage />} /><Route path="/m/studio/brand" element={<BrandPage />} />
        <Route path="/m/studio/designer" element={<DesignerHome />} /><Route path="/m/studio/designer/designs/:designId" element={<DesignPage />} />
        <Route path="/m/studio/designer/profiles" element={<DesignProfilesPage />} /><Route path="/m/studio/designer/profiles/:profileId" element={<DesignProfilePage />} /><Route path="/m/studio/designer/learn" element={<DesignLearnPage />} />
        <Route path="/m/fixture/linked-campaign" element={<LiveCampaignFixture />} /><Route path="/m/fixture/campaign" element={<CampaignFixture />} /><Route path="/m/fixture/preset" element={<PresetFixture />} /><Route path="/m/fixture/batches" element={<BatchesFixture />} /><Route path="/m/settings" element={<MarketingStudioSettings />} /><Route path="/m/content" element={<ContentTasks />} /><Route path="/m/content/:contentId" element={<ContentDetail />} /><Route path="/m/campaigns/:campaignId" element={<CampaignDetail campaignApi={workspace.campaignApis} />} /><Route path="/m/publishing" element={<OrganicPublishing />} />
        <Route path="*" element={<WriterHome />} />
      </Route>
    </Routes></main></div></div>
  </MarketingFormApiContext.Provider></DesignerApiProvider></WriterApiProvider></UndoProvider></BrowserRouter>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
