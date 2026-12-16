import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation, useParams, useSearchParams } from 'react-router-dom';
import MaqsamDock from '@/components/MaqsamDock';
import LabelPrompt from '@/components/LabelPrompt';
import { useEffect, lazy, Suspense, type ReactNode } from 'react';
import { useAppStore } from '@/stores/appStore';
import { isAuthAvailable } from '@/lib/auth';
import AppLayout from '@/components/layout/AppLayout';
import ToastContainer from '@/components/ui/Toast';
import UpdateBanner from '@/components/UpdateBanner';
const HomePage = lazy(() => import('@/pages/Home/HomePage'));
const SetupPage = lazy(() => import('@/pages/Setup/SetupPage'));
const ModelBuilderPage = lazy(() => import('@/pages/Builder/ModelBuilderPage'));
const BuilderAgentPage = lazy(() => import('@/pages/Builder/BuilderAgentPage'));
const RecordListPage = lazy(() => import('@/pages/Records/RecordListPage'));
const RecordFormPage = lazy(() => import('@/pages/Records/RecordFormPage'));
const WorkflowListPage = lazy(() => import('@/pages/Workflow/WorkflowListPage'));
const WorkflowEditorPage = lazy(() => import('@/pages/Workflow/WorkflowEditorPage'));
const WorkflowAgentPage = lazy(() => import('@/pages/Workflow/WorkflowAgentPage'));
const WorkflowLogsPage = lazy(() => import('@/pages/Workflow/WorkflowLogsPage'));
const WorkflowRunDetailPage = lazy(() => import('@/pages/Workflow/WorkflowRunDetailPage'));
const PublicDashboardRetired = lazy(() => import('@/pages/PublicDashboardRetired'));
const SettingsPage = lazy(() => import('@/pages/Settings/SettingsPage'));
const LogsPage = lazy(() => import('@/pages/Logs/LogsPage'));
const TranslationSettingsPage = lazy(() => import('@/pages/Settings/TranslationSettingsPage'));
const ProfilesPage = lazy(() => import('@/pages/Settings/ProfilesPage'));
const RolesPage = lazy(() => import('@/pages/Settings/RolesPage'));
const TeamAccessPage = lazy(() => import('@/pages/Settings/TeamAccessPage'));
const AuditLogPage = lazy(() => import('@/pages/Settings/AuditLogPage'));
const CompanyProfilePage = lazy(() => import('@/pages/Settings/CompanyProfilePage'));
const AiUsagePage = lazy(() => import('@/pages/Settings/AiUsagePage'));
const AiInvoicePage = lazy(() => import('@/pages/Settings/AiInvoicePage'));
const PlanUsagePage = lazy(() => import('@/pages/Settings/Plan/PlanUsagePage'));
const StatementPage = lazy(() => import('@/pages/Settings/Plan/StatementPage'));
const HealthPage = lazy(() => import('@/pages/Health/HealthPage'));
const GeoElementsPage = lazy(() => import('@/pages/Settings/GeoElementsPage'));
const GeoZonesPage = lazy(() => import('@/pages/Settings/GeoZonesPage'));
const GeoLabelingPage = lazy(() => import('@/pages/GeoLabeling/GeoLabelingPage'));
const GeoGradePage = lazy(() => import('@/pages/GeoGrade/GeoGradePage'));
const MarketingOpsPage = lazy(() => import('@/pages/Settings/MarketingOpsPage'));
const ContentIntelligencePage = lazy(() => import('@/pages/Settings/ContentIntelligencePage'));
const ProfilePage = lazy(() => import('@/pages/ProfilePage'));
const MenuArrangementPage = lazy(() => import('@/pages/Settings/MenuArrangementPage'));
const CallingRoute = lazy(() => import('@/pages/Settings/Calling/CallingRoute'));
const DocumentTemplatesPage = lazy(() => import('@/pages/DocumentTemplates/DocumentTemplatesPage'));
const WebsitePage = lazy(() => import('@/pages/Settings/WebsitePage'));
const ChatsSplitPage = lazy(() => import('@/pages/Chats/ChatsSplitPage'));
const ChatTemplateFormPage = lazy(() => import('@/pages/Chats/ChatTemplateFormPage'));
import RetiredAssistantNotice from '@/components/RetiredAssistantNotice';
import { isRetiredModel, MARKET_LISTINGS_ARCHIVED } from '@/lib/featureFlags';
import { useDeepLinkRecordPending } from '@/hooks/useDeepLinkRecord';
import { useTrackPageTrail } from '@/lib/navigation/returnOrigin';
import { Loader2 } from 'lucide-react';
const FollowUpWorkspacePage = lazy(() => import('@/pages/Followups/FollowUpWorkspacePage'));
const SuggestedProjectsPage = lazy(() => import('@/pages/Followups/SuggestedProjectsPage'));
const ClientProjectsPage = lazy(() => import('@/pages/Clients/ClientProjectsPage'));
const ProjectsListPage = lazy(() => import('@/pages/Projects/ProjectsListPage'));
const ProjectDetailPage = lazy(() => import('@/pages/Projects/ProjectDetailPage'));
const ClientsListPage = lazy(() => import('@/pages/Clients/ClientsListPage'));
const ClientDetailPage = lazy(() => import('@/pages/Clients/ClientDetailPage'));
const OurProjectsPortfolioPage = lazy(() => import('@/pages/Projects/OurProjectsPortfolioPage'));
const ProjectsInventoryWorkspace = lazy(() => import('@/pages/ProjectsInventory/ProjectsInventoryWorkspace'));
const SalesWorkspace = lazy(() => import('@/pages/Sales/SalesWorkspace'));
// The Brokers workspace (owner, 2026-11-17): broker management left Sales for its own workspace.
const BrokersWorkspace = lazy(() => import('@/pages/Brokers/BrokersWorkspace'));
const BrokersFromSales = lazy(() => import('@/pages/Brokers/FromSales'));
const PropertyWorkspace = lazy(() => import('@/pages/PropertyManagement/PropertyWorkspace'));
const PropertyPortalPage = lazy(() => import('@/pages/PropertyManagement/PortalPage'));
const MyClientsPage = lazy(() => import('@/pages/Sales/MyClientsPage'));
const MyTasksPage = lazy(() => import('@/pages/Sales/MyTasksPage'));
const SalesManagerPage = lazy(() => import('@/pages/Sales/SalesManagerPage'));
const MarketIntelligencePage = lazy(() => import('@/pages/MarketIntelligence/MarketIntelligencePage'));
const MarketAutomationPage = lazy(() => import('@/pages/MarketAutomation/MarketAutomationPage'));
const MarketingIntelligencePage = lazy(() => import('@/pages/MarketingIntelligence/MarketingIntelligencePage'));
const CompetitorWatchPage = lazy(() => import('@/pages/CompetitorWatch/CompetitorWatchPage'));
// ── The Marketing workspace ─────────────────────────────────────────────
// Three sections and a settings gear (src/pages/Marketing/sections.ts). Lazy like
// every other page: its code stays out of the bundle every Sales user downloads.
const RequireMarketingWorkspace = lazy(() => import('@/pages/Marketing/MarketingWorkspace').then((m) => ({ default: m.RequireMarketingWorkspace })));
// The workspace around the developer's journey (docs/marketing-workspace.md): its shell gives
// the pages below the same Studio context as before.
const MarketingShell = lazy(() => import('@/pages/Marketing/workspace/MarketingShell'));
const MarketingPlans = lazy(() => import('@/pages/Marketing/plans/PlansPage').then((m) => ({ default: m.PlansPage })));
const MarketingPlan = lazy(() => import('@/pages/Marketing/plans/PlanPage').then((m) => ({ default: m.PlanPage })));
const MarketingEngagement = lazy(() => import('@/pages/Marketing/engagement/InboxPage').then((m) => ({ default: m.InboxPage })));
const MarketingEngagementThread = lazy(() => import('@/pages/Marketing/engagement/ThreadPage').then((m) => ({ default: m.ThreadPage })));
const MarketingEngagementAnalysis = lazy(() => import('@/pages/Marketing/engagement/AnalysisPage').then((m) => ({ default: m.AnalysisPage })));
const MarketCompetitors = lazy(() => import('@/pages/Marketing/market/CompetitorsPage').then((m) => ({ default: m.CompetitorsPage })));
const MarketCompetitorFile = lazy(() => import('@/pages/Marketing/market/CompetitorFilePage').then((m) => ({ default: m.CompetitorFilePage })));
const MarketOpportunities = lazy(() => import('@/pages/Marketing/market/OpportunitiesPage').then((m) => ({ default: m.OpportunitiesPage })));
const MarketIndicators = lazy(() => import('@/pages/Marketing/market/IndicatorsPage').then((m) => ({ default: m.IndicatorsPage })));
const MarketSources = lazy(() => import('@/pages/Marketing/market/SourcesPage').then((m) => ({ default: m.SourcesPage })));
const MarketingHome = lazy(() => import('@/pages/Marketing/workspace/HomePage').then((m) => ({ default: m.HomePage })));
const MarketingProjects = lazy(() => import('@/pages/Marketing/workspace/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const MarketingProject = lazy(() => import('@/pages/Marketing/workspace/ProjectsPage').then((m) => ({ default: m.ProjectPage })));
const MarketingCalendar = lazy(() => import('@/pages/Marketing/workspace/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const MarketingResults = lazy(() => import('@/pages/Marketing/results/FunnelPage').then((m) => ({ default: m.FunnelPage })));
const MarketingSources = lazy(() => import('@/pages/Marketing/results/SourcesPage').then((m) => ({ default: m.SourcesPage })));
const MarketingJourneys = lazy(() => import('@/pages/Marketing/results/JourneysPage').then((m) => ({ default: m.JourneysPage })));
const MarketingClientJourney = lazy(() => import('@/pages/Marketing/results/JourneysPage').then((m) => ({ default: m.ClientJourneyPage })));
const MarketingReports = lazy(() => import('@/pages/Marketing/results/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const MarketingReport = lazy(() => import('@/pages/Marketing/results/ReportsPage').then((m) => ({ default: m.ReportPage })));
const MarketingReportIssue = lazy(() => import('@/pages/Marketing/results/IssuePage').then((m) => ({ default: m.IssuePage })));
const MarketingRules = lazy(() => import('@/pages/Marketing/workspace/RulesPage').then((m) => ({ default: m.RulesPage })));
const MarketingRule = lazy(() => import('@/pages/Marketing/workspace/RulesPage').then((m) => ({ default: m.RulePage })));
const MarketingClients = lazy(() => import('@/pages/Marketing/clients/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const MarketingClientFile = lazy(() => import('@/pages/Marketing/clients/ClientFilePage').then((m) => ({ default: m.ClientFilePage })));
const MarketingPackages = lazy(() => import('@/pages/Marketing/content/PackagesPage').then((m) => ({ default: m.PackagesPage })));
const MarketingOutdated = lazy(() => import('@/pages/Marketing/content/OutdatedPage').then((m) => ({ default: m.OutdatedPage })));
const MarketingStyles = lazy(() => import('@/pages/Marketing/content/StylesPage').then((m) => ({ default: m.StylesPage })));
const MarketingReadiness = lazy(() => import('@/pages/Marketing/workspace/ReadinessPage').then((m) => ({ default: m.ReadinessPage })));
const MarketingCampaigns = lazy(() => import('@/pages/Marketing/campaigns/CampaignsPage').then((m) => ({ default: m.CampaignsPage })));
const MarketingNewCampaign = lazy(() => import('@/pages/Marketing/campaigns/NewCampaignPage').then((m) => ({ default: m.NewCampaignPage })));
const MarketingCampaign = lazy(() => import('@/pages/Marketing/campaigns/CampaignPage').then((m) => ({ default: m.CampaignPage })));
const SocialAccounts = lazy(() => import('@/pages/Marketing/social/SocialPage').then((m) => ({ default: m.SocialAccounts })));
const SocialResults = lazy(() => import('@/pages/Marketing/social/SocialPage').then((m) => ({ default: m.SocialResults })));
const ContentTasks = lazy(() => import('@/pages/Marketing/studio/requests/ContentTasks').then((m) => ({ default: m.ContentTasks })));
const MarketingStudioSettings = lazy(() => import('@/pages/Marketing/StudioPages').then((m) => ({ default: m.MarketingStudioSettings })));
const ContentDetail = lazy(() => import('@/pages/Marketing/StudioContent').then((m) => ({ default: m.ContentDetail })));
const OrganicPublishing = lazy(() => import('@/pages/Marketing/StudioPublishing').then((m) => ({ default: m.OrganicPublishing })));
const MarketingSpendPage = lazy(() => import('@/pages/Marketing/spend/SpendPage'));
const MarketingConnectionsPage = lazy(() => import('@/pages/Marketing/connections/ConnectionsPage'));
const WriterHome = lazy(() => import('@/pages/Marketing/studio/WriterHome').then((m) => ({ default: m.WriterHome })));
const WritingCardPage = lazy(() => import('@/pages/Marketing/studio/CardPage').then((m) => ({ default: m.CardPage })));
const WritingProfilesPage = lazy(() => import('@/pages/Marketing/studio/ProfilesPage').then((m) => ({ default: m.ProfilesPage })));
const WritingProfilePage = lazy(() => import('@/pages/Marketing/studio/ProfilesPage').then((m) => ({ default: m.ProfilePage })));
const WriterLearnPage = lazy(() => import('@/pages/Marketing/studio/LearnPage').then((m) => ({ default: m.LearnPage })));
const StudioBrandPage = lazy(() => import('@/pages/Marketing/studio/BrandPage').then((m) => ({ default: m.BrandPage })));
const DesignerHome = lazy(() => import('@/pages/Marketing/studio/designer/DesignerHome').then((m) => ({ default: m.DesignerHome })));
const DesignPage = lazy(() => import('@/pages/Marketing/studio/designer/DesignPage').then((m) => ({ default: m.DesignPage })));
const DesignProfilesPage = lazy(() => import('@/pages/Marketing/studio/designer/DesignProfilesPage').then((m) => ({ default: m.DesignProfilesPage })));
const DesignProfilePage = lazy(() => import('@/pages/Marketing/studio/designer/DesignProfilesPage').then((m) => ({ default: m.DesignProfilePage })));
const BrochuresPage = lazy(() => import('@/pages/Marketing/studio/brochures/BrochuresPage').then((m) => ({ default: m.BrochuresPage })));
const DesignLearnPage = lazy(() => import('@/pages/Marketing/studio/designer/DesignLearnPage').then((m) => ({ default: m.DesignLearnPage })));
const ProjectFinderPage = lazy(() => import('@/pages/ProjectFinder/ProjectFinderPage'));
const GeoReviewPage = lazy(() => import('@/pages/GeoReview/GeoReviewPage'));
const FinancingPage = lazy(() => import('@/pages/Financing/FinancingPage'));
const FilesPage = lazy(() => import('@/pages/Files/FilesPage'));
const FilesRoot = lazy(() => import('@/pages/Files/FilesRoot'));
const FileAiSettingsPage = lazy(() => import('@/pages/Settings/FileAi/FileAiSettingsPage'));
const PaymentDocumentsPage = lazy(() => import('@/pages/Settings/PaymentDocuments/PaymentDocumentsPage'));
const PaymentDisputesPage = lazy(() => import('@/pages/Settings/PaymentDisputes/PaymentDisputesPage'));
const FilesLibraryPage = lazy(() => import('@/pages/Files/FilesLibraryPage'));
const CompanyFilesPage = lazy(() => import('@/pages/Settings/CompanyFilesPage'));
const DocumentEditorPage = lazy(() => import('@/pages/Documents/DocumentEditorPage'));
const PublicShareFilePage = lazy(() => import('@/pages/PublicShare/PublicShareFilePage'));
const RateVisitPage = lazy(() => import('@/pages/PublicRate/RateVisitPage'));
const BrokerPortalPage = lazy(() => import('@/pages/BrokerPortal/BrokerPortalPage'));
const TrackedLinkPage = lazy(() => import('@/pages/TrackedLink/TrackedLinkPage'));
// The customer's reservation page: secret link + one-time SMS code (docs/reservation-signing.md).
const ReservationLinkPage = lazy(() => import('@/pages/ReservationLink/ReservationLinkPage'));
const PrivacyPolicyPage = lazy(() => import('@/pages/Privacy/PrivacyPolicyPage'));
import RequireConfigAccess from '@/components/guards/RequireConfigAccess';
import RequirePageAccess from '@/components/guards/RequirePageAccess';
import { backupsAddonCapability } from '@/lib/isolation/backupsAddon';
const BackupsPage = lazy(() => import('@/pages/Settings/Backups/BackupsPage'));
import RequireService from '@/components/guards/RequireService';
import RequireWorkflowView from '@/components/guards/RequireWorkflowView';
import Login from '@/pages/Login';
import ResetPassword from '@/pages/auth/ResetPassword';
import MfaSetup from '@/pages/auth/MfaSetup';
// The new workspaces' routes: each workspace session edits only its own file (docs/shared-groundwork.md).
import { procurementRoutes } from '@/pages/Procurement/routes';
import { financeRoutes } from '@/pages/Finance/routes';
import { whatsappRoutes } from '@/pages/WhatsApp/routes';
import { legalRoutes } from '@/pages/Legal/routes';
import { hrRoutes } from '@/pages/HR/routes';

/**
 * Auth gate. Renders children only when:
 *   - the initial auth check has finished (`authReady`), AND
 *   - either auth is unavailable (local/dev mode) or a session exists.
 *
 * While the check is pending we render nothing — this is a one-time, <100ms
 * wait and avoids a flash of "logged out" before the cached Supabase session
 * is restored from appLocalStorage.
 */
/**
 * Remounts `RecordFormPage` whenever the `:recordId` URL param changes.
 * The form stores heavy local state (formData, mirrorEdits, activeResearchViewId,
 * isDirty) that must reset cleanly when prev/next navigation jumps to another
 * record — keying on recordId gives us that remount for free, without
 * scattering resets across useEffects.
 */
function RecordFormPageRoute() {
  const { recordId } = useParams();
  return <RecordFormPage key={recordId ?? 'new'} />;
}

/**
 * Dispatcher for `/model/:modelName/:recordId`. The `chats` system model
 * needs a custom detail UI (message thread + composer) instead of the
 * generic record form, so we swap the rendered page by modelName. Keying
 * on recordId remounts the page when the URL flips between chats for
 * clean local-state resets (same rationale as RecordFormPageRoute).
 */
/** Boot-time loading state for a deep-linked record detail page. */
function RecordBootLoading() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  return (
    <div className="flex h-[60vh] items-center justify-center gap-2 text-charcoal/50">
      <Loader2 size={18} className="animate-spin" />
      <span className="text-sm">{isAr ? 'جارٍ تحميل السجل…' : 'Loading record…'}</span>
    </div>
  );
}

/**
 * Phase 3 · B8 follow-up (2026-08-20) — the Marketing Library GRID is retired
 * in favour of the canonical Files Library.
 *
 * The marketing assets were already one shared `files` row each (B8), so this
 * changes only which UI you land in, not the data. The grid (LibraryPage.tsx)
 * is gone; `/m/library` now EMBEDS the unified Files Library — the same page
 * `/files` renders — but mounted INSIDE the Marketing shell so opening the
 * Asset library never ejects the user out of `/m` into another section. It is
 * passed `basePath="/m/library"` (so its URL state stays under /m) and
 * `defaultView="marketing"` (so it opens scoped to marketing intake). The
 * upload, "unused assets" and per-asset detail screens under /m/library/* are
 * KEPT and still match their own, more specific routes.
 */
/**
 * The old /marketing/* addresses of spend, ad reviews and connections now live in the Marketing
 * shell. The query is kept: the platform's connect callback still lands on /marketing/connections
 * with ?connected= or ?error=.
 */
function MovedToShell({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}

function MarketingAssetLibrary() {
  // The Marketing shelf (docs/library.md): every Marketing asset, under its own name.
  return <FilesLibraryPage basePath="/m/library" defaultView="marketing" shelf={{
    titleAr: 'مواد تسويقية', titleEn: 'Marketing material',
    hintAr: 'التصوير الخام والتصاميم والحقوق. التصميم المعتمد يصبح جاهزاً للعملاء.',
    hintEn: 'Raw footage, designs and rights. An approved design becomes client-ready.',
    material: true,
  }} />;
}

function RecordDetailDispatcher() {
  const { modelName, recordId } = useParams();
  const [searchParams] = useSearchParams();
  // Deep-link fast path: on a hard load the records tail lands seconds after
  // first paint, so a directly-opened record page would flash "not found".
  // The hook fires a targeted single-row fetch (lands in ~one round-trip) and
  // tells us to show a loading state until the record is in the store (or the
  // tail finishes, for ids that genuinely don't exist). Hook stays ABOVE the
  // conditional returns (React #310 — see reference_followup_deeplink_hooks_crash).
  const recordPending = useDeepLinkRecordPending(modelName, recordId);
  // Retired assistants + archived modules — unwired (data preserved in DB).
  if (isRetiredModel(modelName)) return <RetiredAssistantNotice />;
  if (recordPending) return <RecordBootLoading />;
  if (modelName === 'followups' && searchParams.get('generic') !== '1') {
    // Custom guided "Follow-up Workspace" replaces the generic form. The
    // generic form stays reachable for advanced editing via ?generic=1 (the
    // workspace's "Advanced Fields" / "Edit Full Preferences" escape hatch).
    return <FollowUpWorkspacePage key={recordId ?? 'new'} />;
  }
  if (modelName === 'clients' && recordId !== 'new') {
    // Custom Client 360 cockpit replaces the generic form. ClientDetailPage
    // handles the ?generic=1 escape hatch itself (generic form + a
    // back-to-workspace bar) — the header's "Advanced view" button sets it.
    // New-record create stays on the generic form (RecordNewDispatcher).
    return <ClientDetailPage key={recordId ?? 'new'} />;
  }
  if (modelName === 'chats') {
    // ChatsSplitPage reads :recordId itself from useParams — no need to
    // pass it. Not keyed on recordId: the split page stays mounted while
    // the user navigates between conversations so its global Realtime
    // subscription doesn't flap, and the right-pane swap is keyed
    // internally.
    return <ChatsSplitPage />;
  }
  if (modelName === 'chat_templates') {
    // Custom editor — generic record form doesn't handle the file upload
    // + preview flow well. Keyed on recordId so prev/next nav across
    // templates cleanly resets the form's local state.
    return <ChatTemplateFormPage key={recordId ?? 'new'} />;
  }
  if ((modelName === 'all_projects' || modelName === 'our_projects') && recordId !== 'new') {
    // Custom Project detail (hero + KPIs + 7 tabs). Drives from the all_projects
    // master directly, or — for our_projects — from the linked master plus the
    // portfolio sales layer. Falls back to the generic form when ?generic=1
    // (its "Edit" action). New-record create stays on the generic form.
    return <ProjectDetailPage key={`${modelName}:${recordId}`} />;
  }
  return <RecordFormPageRoute />;
}

/**
 * Dispatcher for `/model/:modelName/new`. Generic create uses RecordFormPage;
 * chat_templates swaps in the custom editor (same one used for edit).
 */
function RecordNewDispatcher() {
  const { modelName } = useParams();
  // Retired assistants + archived modules — no new records either.
  if (isRetiredModel(modelName)) return <RetiredAssistantNotice />;
  if (modelName === 'chat_templates') return <ChatTemplateFormPage key="new" />;
  return <RecordFormPage />;
}

/**
 * Dispatcher for `/model/:modelName`. The `chats` system model renders
 * as a purpose-built two-pane layout (list on the left, detail on the
 * right, updates live via a global Realtime subscription). Everything
 * else stays on the generic RecordListPage.
 */
function RecordListDispatcher() {
  const { modelName } = useParams();
  // Retired assistants + archived modules — unwired (data preserved in DB).
  if (isRetiredModel(modelName)) return <RetiredAssistantNotice />;
  if (modelName === 'chats') {
    return <ChatsSplitPage />;
  }
  if (modelName === 'clients') {
    // Custom Clients cockpit (KPIs + filters + sales-prioritized list). Falls
    // back to the generic table/export view when ?generic=1.
    return <ClientsListPage />;
  }
  if (modelName === 'all_projects') {
    // Custom Projects experience (KPIs + filters + cards/list/map). The page
    // itself falls back to the generic table/export view when ?generic=1.
    return <ProjectsListPage />;
  }
  if (modelName === 'our_projects') {
    // Curated sales portfolio dashboard over all_projects. Falls back to the
    // generic list when ?generic=1.
    return <OurProjectsPortfolioPage />;
  }
  // project_details list view is meaningless on its own — the records are
  // sidecars of all_projects, so picking by project is what makes sense.
  // Punt to the project picker (Settings card entry point).
  if (modelName === 'project_details') {
    return <Navigate to="/settings/website" replace />;
  }
  return <RecordListPage />;
}

// /settings/project-details/:projectId was its own page until 2026-09-30; the
// project's photos are now edited in a dialog on the Website page.
function ProjectPageRedirect() {
  const { projectId } = useParams();
  return <Navigate to={`/settings/website?project=${encodeURIComponent(projectId ?? '')}`} replace />;
}

/** Records this tab's page trail so Back buttons return to the page the user
 *  came from (see lib/navigation/returnOrigin). */
function PageTrailTracker() {
  useTrackPageTrail();
  return null;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const authReady = useAppStore((s) => s.authReady);
  const authEmail = useAppStore((s) => s.authEmail);

  // Show a spinner (not a blank screen) while the session restores — otherwise a
  // cold launch from a push notification renders NOTHING until auth is ready,
  // which reads as "the app opened to a blank page".
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cream-light">
        <Loader2 size={26} className="animate-spin text-copper" />
      </div>
    );
  }
  if (isAuthAvailable() && !authEmail) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

/** Public pages that need neither the CRM store nor the app's language. */
function isSelfContainedPublicPath(): boolean {
  const p = window.location.pathname;
  // /v/ = tracked project/unit links sent to customers (they own their own dir/lang).
  // /r/ = a customer's reservation link (no account; its own RTL page). /privacy = the public policy.
  return p.startsWith('/brokers/') || p.startsWith('/v/') || p.startsWith('/r/') || p === '/privacy';
}

export default function App() {
  const initialize = useAppStore((s) => s.initialize);
  const bindAuth = useAppStore((s) => s.bindAuth);
  const language = useAppStore((s) => s.language);

  useEffect(() => {
    // The public broker portal is fed entirely by its own anonymous endpoint.
    // Booting the CRM store there would run the full records load as an anon
    // visitor (RLS-filtered to nothing, and slow enough to time out into a red
    // "Server sync failed" toast in front of an outside broker).
    if (isSelfContainedPublicPath()) return;
    // bindAuth FIRST so initialize() sees the correct authEmail when resolving
    // the current user. Both are idempotent — safe on re-renders.
    void (async () => {
      await bindAuth();
      await initialize();
    })();
  }, [bindAuth, initialize]);

  useEffect(() => {
    // The broker portal owns <html dir/lang> (its language lives in the URL).
    if (isSelfContainedPublicPath()) return;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
  }, [language]);

  return (
    <BrowserRouter>
      <PageTrailTracker />
      {/* Outer boundary for the lazy PUBLIC routes (share / rate / public
          dashboard). Authenticated pages resolve at AppLayout's own inner
          Suspense (which keeps the shell), so this only shows for the handful
          of no-layout public pages. */}
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-cream-light">
            <Loader2 size={24} className="animate-spin text-copper" />
          </div>
        }
      >
      <Routes>
        {/* ── Public routes (no auth required, no layout) ─────────────── */}
        <Route path="/login" element={<Login />} />
        <Route path="/auth/reset-password" element={<ResetPassword />} />
        <Route path="/auth/mfa-setup" element={<MfaSetup />} />
        {/* Dashboards were deleted (D44) — old share links get a notice, not a blank page. */}
        <Route path="/public/dashboard/:token" element={<PublicDashboardRetired />} />
        <Route path="/share/:token" element={<PublicShareFilePage />} />
        <Route path="/rate/:token" element={<RateVisitPage />} />
        {/* Public broker portal: one developer's projects, units, plans and
            marketing library for outside brokers (token in broker_portals). */}
        <Route path="/brokers/:token" element={<RequireService path="/api/broker-portal"><BrokerPortalPage /></RequireService>} />
        {/* Tracked customer links: a project message's photos / videos / brochure
            / units / location, or one unit's page. What the customer does there
            is recorded (tracked_link_events) and scored in the CRM. */}
        <Route path="/r/:token" element={<ReservationLinkPage />} />
        <Route path="/privacy" element={<PrivacyPolicyPage />} />
        <Route path="/v/:token" element={<TrackedLinkPage />} />
        <Route path="/v/:token/:section" element={<TrackedLinkPage />} />

        {/* ── Protected app routes (auth required, inside layout) ────── */}
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<HomePage />} />
          <Route path="/setup" element={<RequirePageAccess pageId="setup"><SetupPage /></RequirePageAccess>} />
          {/* Phase 3 · B5. /files is the Business Files Library when the flag
              is on and the folder-first page when it is off — FilesRoot is the
              whole of that switch, and the batch's rollback boundary. */}
          <Route path="/files" element={<RequirePageAccess pageId="files_library"><FilesRoot /></RequirePageAccess>} />
          <Route path="/files/shared" element={<RequirePageAccess pageId="files_library"><FilesPage forceShared /></RequirePageAccess>} />
          {/* Document editor — full-page, lives at /files/doc/:fileId so the
              breadcrumb back-arrow stays inside the Files hierarchy. Must
              come BEFORE /files/:folderId so the literal "doc" segment
              doesn't get matched as a folder id. */}
          <Route path="/files/doc/:fileId" element={<DocumentEditorPage />} />
          {/* AI review queue — a literal segment, so it must precede
              /files/:folderId. Its own page, always available (the Library
              flag is on for everyone). */}
          {/* The AI review page is gone (S5): an old link opens File AI's settings or the library. */}
          <Route path="/files/ai-review" element={<Navigate to="/files" replace />} />
          {/* Legacy folders root. Also a literal segment, so it must precede
              /files/:folderId — otherwise "folders" is read as a folder id. */}
          <Route path="/files/folders" element={<RequirePageAccess pageId="files_library"><FilesPage /></RequirePageAccess>} />
          {/* Unchanged, so every existing /files/<uuid> deep link — bookmarks,
              links pasted in WhatsApp, the breadcrumb — keeps working. */}
          <Route path="/files/:folderId" element={<RequirePageAccess pageId="files_library"><FilesPage /></RequirePageAccess>} />
          {/* Sales Operations pages — per-profile access via profile.page_access
              (see src/lib/customPages.ts). Defaults preserve prior behavior:
              tasks = open to all, process + manager = admin-only by default,
              but each is now grantable/revocable per profile in Settings. */}
          {/* Sales Rep workspace — profile-assignable simplified surfaces
              (my_clients / my_tasks). Opt-in via Settings → Profiles. */}
          <Route path="/sales/my-clients" element={<RequirePageAccess pageId="my_clients"><MyClientsPage /></RequirePageAccess>} />
          <Route path="/sales/my-tasks" element={<RequirePageAccess pageId="my_tasks"><MyTasksPage /></RequirePageAccess>} />
          {/* Follow-up Queue (D15), Sales Tasks (D16), Sales Studio + Sales Process
              (D18) were deleted — their function moved into the Sales Workspace.
              Old bookmarks fall through to the catch-all. */}
          <Route path="/sales/manager" element={<RequirePageAccess pageId="sales_manager"><SalesManagerPage /></RequirePageAccess>} />
          {/* Market Intelligence + Market Automation ride the archived
              market-listings module (2026-09-14): a bookmark lands on the
              archived-module notice instead of a page over a dataset nobody
              maintains. Flip MARKET_LISTINGS_ARCHIVED to bring both back. */}
          <Route path="/market-intelligence" element={MARKET_LISTINGS_ARCHIVED ? <RetiredAssistantNotice /> : <RequirePageAccess pageId="market_intelligence"><MarketIntelligencePage /></RequirePageAccess>} />
          <Route path="/market-automation" element={MARKET_LISTINGS_ARCHIVED ? <RetiredAssistantNotice /> : <RequirePageAccess pageId="market_automation"><MarketAutomationPage /></RequirePageAccess>} />
          <Route path="/marketing-intelligence" element={<RequirePageAccess pageId="marketing_intelligence"><RequireService path="/api/marketing"><MarketingIntelligencePage /></RequireService></RequirePageAccess>} />
          {/* Competitor Watch moved into the Marketing workspace («المنافسون»). */}
          <Route path="/competitor-watch" element={<Navigate to="/m/competitors" replace />} />
          {/* Projects & Inventory workspace — one entry, section tabs gated by
              the pi_* access-only page ids (managed in Settings → Profiles). */}
          <Route path="/projects-inventory" element={<RequirePageAccess pageId="projects_inventory"><ProjectsInventoryWorkspace /></RequirePageAccess>} />
          <Route path="/projects-inventory/:section" element={<RequirePageAccess pageId="projects_inventory"><ProjectsInventoryWorkspace /></RequirePageAccess>} />
          {/* Sales Workspace — one entry, section tabs gated by the sw_* access-only
              page ids (managed in Settings → Profiles). The old /sales/* pages stay
              routable underneath (their sidebar rows are hidden). */}
          <Route path="/sales-workspace" element={<RequirePageAccess pageId="sales_workspace"><SalesWorkspace /></RequirePageAccess>} />
          <Route path="/sales-workspace/:section" element={<RequirePageAccess pageId="sales_workspace"><SalesWorkspace /></RequirePageAccess>} />
          <Route path="/sales-workspace/whatsapp/:recordId" element={<RequirePageAccess pageId="sales_workspace"><SalesWorkspace /></RequirePageAccess>} />
          {/* The Brokers workspace (docs/sales/brokers-and-collections.md); /brokers/:token stays the outside broker's
              portal. The old Sales broker and commission links open their Brokers sections. */}
          <Route path="/brokers-workspace" element={<RequirePageAccess pageId="brokers_workspace"><BrokersWorkspace /></RequirePageAccess>} />
          <Route path="/brokers-workspace/:section" element={<RequirePageAccess pageId="brokers_workspace"><BrokersWorkspace /></RequirePageAccess>} />
          <Route path="/sales-workspace/brokers" element={<RequirePageAccess pageId="brokers_workspace"><BrokersFromSales section="brokers" /></RequirePageAccess>} />
          <Route path="/sales-workspace/commissions" element={<RequirePageAccess pageId="brokers_workspace"><BrokersFromSales section="commissions" /></RequirePageAccess>} />
          {/* Procurement, Finance, Legal and HR: each workspace's routes live in its own file. */}
          {procurementRoutes}
          {financeRoutes}
          {whatsappRoutes}
          {legalRoutes}
          {hrRoutes}
          {/* Property management (docs/property-management.md): sections open by their own keys inside. */}
          <Route path="/property-management" element={<RequirePageAccess pageId="property_management"><PropertyWorkspace /></RequirePageAccess>} />
          <Route path="/property-management/:section" element={<RequirePageAccess pageId="property_management"><PropertyWorkspace /></RequirePageAccess>} />
          <Route path="/property-portal" element={<RequirePageAccess pageId="property_portal"><PropertyPortalPage /></RequirePageAccess>} />
          {/* The old in-Sales marketing page is gone. Anyone with a bookmark
              (or a profile whose sidebar still points here) lands in the new
              workspace instead of on a blank route. */}
          <Route path="/marketing-management" element={<Navigate to="/m" replace />} />
          <Route path="/marketing-management/*" element={<Navigate to="/m" replace />} />
          {/* The Posts / Content Writer page was deleted (cleanup D02/D03). Send
              its old deep link to the marketing workspace instead of a blank route. */}
          <Route path="/marketing/posts" element={<Navigate to="/m" replace />} />
          {/* Standalone Project Finder — structured-field discovery tool, no client required. */}
          <Route path="/project-finder" element={<RequirePageAccess pageId="project_finder"><RequireService path="/api/project-finder"><ProjectFinderPage /></RequireService></RequirePageAccess>} />
          {/* Geography Understanding — rep-facing review surface: confirm / edit /
              reject / must-confirm the location preferences the ability proposed
              for a client, before any of it is applied. */}
          <Route path="/geo-review" element={<RequireConfigAccess pageId="geo_review"><RequireService path="/api/geo-preference/proposals"><GeoReviewPage /></RequireService></RequireConfigAccess>} />
          {/* Geography Understanding — gold-set labeling instrument (blind label →
              adjudication → canonical answer key). Internal ability-building tool. */}
          <Route path="/geo-labeling" element={<RequireConfigAccess pageId="geo_labeling"><RequireService path="/api/geo-preference/labeling"><GeoLabelingPage /></RequireService></RequireConfigAccess>} />
          <Route path="/geo-grade" element={<RequireConfigAccess pageId="geo_grade"><RequireService path="/api/geo-preference/simple-grade"><GeoGradePage /></RequireService></RequireConfigAccess>} />
          {/* Financing calculator. Query params let a client / project / unit
              page deep-link straight into a pre-filled scenario. */}
          <Route path="/financing" element={<RequirePageAccess pageId="financing_calculator"><FinancingPage /></RequirePageAccess>} />
          {/* Marketing content writer — project-grounded social/brochure posts. */}
          <Route path="/model/:modelName" element={<RecordListDispatcher />} />
          <Route path="/model/:modelName/new" element={<RecordNewDispatcher />} />
          {/* Full-page Suggested Projects finder, scoped to a follow-up (same tab;
              "Done" returns to the follow-up record). Must precede the generic
              :recordId detail route. */}
          <Route path="/model/followups/:recordId/projects" element={<RequireService path="/api/project-finder"><SuggestedProjectsPage /></RequireService>} />
          {/* Same finder, scoped to a CLIENT directly (from the Client 360 header;
              "Done" returns to the client profile). Also precedes the generic route. */}
          <Route path="/model/clients/:recordId/projects" element={<RequireService path="/api/project-finder"><ClientProjectsPage /></RequireService>} />
          <Route path="/model/:modelName/:recordId" element={<RecordDetailDispatcher />} />
          <Route path="/builder" element={<RequireConfigAccess pageId="builder"><ModelBuilderPage /></RequireConfigAccess>} />
          <Route path="/builder/agent" element={<RequireConfigAccess pageId="builder"><RequireService path="/api/builder-agent"><BuilderAgentPage /></RequireService></RequireConfigAccess>} />
          <Route path="/builder/:modelId" element={<RequireConfigAccess pageId="builder"><ModelBuilderPage /></RequireConfigAccess>} />
          <Route path="/workflow" element={<RequireConfigAccess pageId="workflows"><WorkflowListPage /></RequireConfigAccess>} />
          <Route path="/workflow/agent" element={<RequireConfigAccess pageId="workflows"><RequireService path="/api/workflow-agent"><WorkflowAgentPage /></RequireService></RequireConfigAccess>} />
          {/* Run history is viewable by workflow-view profiles (read-only);
              the Builder/list/agent routes below stay admin-only. */}
          <Route path="/workflow/logs" element={<RequireWorkflowView><WorkflowLogsPage /></RequireWorkflowView>} />
          <Route path="/workflow/logs/:runId" element={<RequireWorkflowView><WorkflowRunDetailPage /></RequireWorkflowView>} />
          {/* Editor opens read-only for workflow-view profiles (admins edit).
              The page + canvas render disabled for non-admins; RLS also blocks
              any write. The list / agent routes above stay admin-only. */}
          <Route path="/workflow/:workflowId" element={<RequireWorkflowView><WorkflowEditorPage /></RequireWorkflowView>} />
          {/* Dashboards + Scheduled Reports were deleted (D44) — bookmarks go to Settings. */}
          <Route path="/dashboards" element={<Navigate to="/settings" replace />} />
          <Route path="/dashboards/:dashboardId" element={<Navigate to="/settings" replace />} />
          <Route path="/scheduled-reports" element={<Navigate to="/settings" replace />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/translations" element={<RequireConfigAccess pageId="settings_translations"><TranslationSettingsPage /></RequireConfigAccess>} />
          {/* Team & Access (D28/D29): people, access levels (+ WhatsApp chat
              visibility), Sales jobs and Marketing roles on ONE page. The old
              list URLs redirect to its tabs; single profile / role editors keep
              their own URLs and return to the right tab. */}
          <Route path="/settings/team" element={<RequireConfigAccess pageId="settings_team"><TeamAccessPage /></RequireConfigAccess>} />
          <Route path="/settings/company" element={<RequirePageAccess pageId="company_profile"><CompanyProfilePage /></RequirePageAccess>} />
          {/* Company papers: the library on its company shelf (docs/library.md). */}
          <Route path="/settings/company-files" element={<RequirePageAccess pageId="company_files"><CompanyFilesPage /></RequirePageAccess>} />
          <Route path="/settings/users" element={<Navigate to="/settings/team?tab=people" replace />} />
          <Route path="/settings/profiles" element={<Navigate to="/settings/team?tab=access" replace />} />
          <Route path="/settings/whatsapp-permissions" element={<Navigate to="/settings/team?tab=access" replace />} />
          <Route path="/settings/profiles/:profileId" element={<RequireConfigAccess pageId="settings_team"><ProfilesPage /></RequireConfigAccess>} />
          <Route path="/settings/roles" element={<Navigate to="/settings/team?tab=jobs" replace />} />
          <Route path="/settings/roles/:roleId" element={<RequireConfigAccess pageId="settings_team"><RolesPage /></RequireConfigAccess>} />
          <Route path="/settings/audit-log" element={<RequireConfigAccess pageId="settings_audit_log"><AuditLogPage /></RequireConfigAccess>} />
          <Route path="/settings/ai-usage" element={<RequireConfigAccess pageId="settings_ai_usage"><AiUsagePage /></RequireConfigAccess>} />
          <Route path="/settings/file-ai" element={<RequireConfigAccess pageId="settings_file_ai"><FileAiSettingsPage /></RequireConfigAccess>} />
          <Route path="/settings/online-payments/documents" element={<RequireConfigAccess pageId="settings_payment_documents"><RequireService path="/api/payments/documents"><PaymentDocumentsPage /></RequireService></RequireConfigAccess>} />
          <Route path="/settings/online-payments/payments" element={<RequireConfigAccess pageId="settings_payment_disputes"><RequireService path="/api/payments/disputes"><PaymentDisputesPage /></RequireService></RequireConfigAccess>} />
          <Route path="/settings/ai-usage/invoice/:id" element={<RequireConfigAccess pageId="settings_ai_invoice"><AiInvoicePage /></RequireConfigAccess>} />
          <Route path="/settings/plan" element={<RequireConfigAccess pageId="settings_plan"><PlanUsagePage /></RequireConfigAccess>} />
          <Route path="/settings/plan/statement/:month" element={<RequireConfigAccess pageId="settings_plan_statements"><StatementPage /></RequireConfigAccess>} />
          <Route path="/settings/health" element={<RequireConfigAccess pageId="settings_health"><HealthPage /></RequireConfigAccess>} />
          <Route path="/settings/backups" element={backupsAddonCapability.enabled ? <RequireConfigAccess pageId="settings_backups"><BackupsPage /></RequireConfigAccess> : <Navigate to="/settings" replace />} />
          <Route path="/settings/geo-elements" element={<RequireConfigAccess pageId="settings_geo_elements"><RequireService path="/api/geo-elements-admin"><GeoElementsPage /></RequireService></RequireConfigAccess>} />
          <Route path="/settings/geo-zones" element={<RequireConfigAccess pageId="settings_geo_zones"><GeoZonesPage /></RequireConfigAccess>} />
          <Route path="/settings/marketing-ops" element={<RequireConfigAccess pageId="settings_marketing_ops"><RequireService path="/api/marketing"><MarketingOpsPage /></RequireService></RequireConfigAccess>} />
          <Route path="/settings/content-intelligence" element={<RequireConfigAccess pageId="settings_content_intelligence"><ContentIntelligencePage /></RequireConfigAccess>} />
          {/* Marketing Advertisers page deleted (D07b) — bookmarks go to Settings. */}
          <Route path="/settings/marketing-advertisers" element={<Navigate to="/settings" replace />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings/menu" element={<RequireConfigAccess pageId="settings_menu"><MenuArrangementPage /></RequireConfigAccess>} />
          {/* Webhooks are a tab of Workflows (D31); WhatsApp is one page (D30). */}
          <Route path="/settings/webhooks" element={<Navigate to="/workflow?tab=webhooks" replace />} />
          <Route path="/settings/calling" element={<RequireConfigAccess pageId="settings_calling"><CallingRoute /></RequireConfigAccess>} />
          <Route path="/settings/whatsapp-numbers" element={<Navigate to="/whatsapp-workspace/lines?section=numbers" replace />} />
          <Route path="/settings/whatsapp-ai" element={<Navigate to="/whatsapp-workspace/automations?view=assistant" replace />} />
          <Route path="/settings/document-templates" element={<RequireConfigAccess pageId="settings_document_templates"><RequireService path="/api/generate-document"><DocumentTemplatesPage /></RequireService></RequireConfigAccess>} />
          <Route path="/settings/website" element={<RequireConfigAccess pageId="settings_website"><WebsitePage /></RequireConfigAccess>} />
          {/* Old two-page URLs — both now live on the one Website page. */}
          <Route path="/settings/project-details" element={<Navigate to="/settings/website" replace />} />
          <Route path="/settings/project-details/:projectId" element={<RequireConfigAccess pageId="settings_website"><ProjectPageRedirect /></RequireConfigAccess>} />
          <Route path="/logs" element={<RequireConfigAccess pageId="logs"><LogsPage /></RequireConfigAccess>} />
          {/* Moved into the Marketing shell (ads section); old bookmarks and the connect callback follow. */}
          {/* Wassel no longer reviews ads (owner, 13 November 2026); old review bookmarks land on the campaigns. */}
          <Route path="/marketing/ad-reviews" element={<Navigate to="/m/campaigns" replace />} />
          <Route path="/marketing/spend" element={<RequirePageAccess pageId="marketing_spend"><MovedToShell to="/m/spend" /></RequirePageAccess>} />
          <Route path="/marketing/connections" element={<RequirePageAccess pageId="marketing_connections"><MovedToShell to="/m/connections" /></RequirePageAccess>} />
          {/* ── The Marketing workspace ─────────────────────────────────────
              One bar of seven sections and the settings gear (owner, 15 December 2026;
              src/pages/Marketing/workspace/nav.ts, docs/marketing-sections.md): Home, Plans,
              Campaigns, Content, Engagement, Market and Results. Each section and each view
              asks for its own permission; a person's own content and tasks stay open to every
              marketing member, because an assignee works from them. The pages kept their
              addresses when they moved into a section. /m sends someone without the home to
              their first section; addresses of the older pages land on /m. */}
          <Route element={<RequireMarketingWorkspace><MarketingShell /></RequireMarketingWorkspace>}>
            <Route path="/m" element={<MarketingHome />} />
            <Route path="/m/readiness" element={<RequirePageAccess pageId="marketing_readiness"><MarketingReadiness /></RequirePageAccess>} />
            <Route path="/m/projects" element={<RequirePageAccess pageId="marketing_projects"><MarketingProjects /></RequirePageAccess>} />
            <Route path="/m/projects/:projectId" element={<RequirePageAccess pageId="marketing_projects"><MarketingProject /></RequirePageAccess>} />
            <Route path="/m/plans" element={<RequirePageAccess pageId="marketing_plans"><MarketingPlans /></RequirePageAccess>} />
            <Route path="/m/plans/:planId" element={<RequirePageAccess pageId="marketing_plans"><MarketingPlan /></RequirePageAccess>} />
            <Route path="/m/engagement" element={<RequirePageAccess pageId="marketing_engagement"><MarketingEngagement /></RequirePageAccess>} />
            <Route path="/m/engagement/analysis" element={<RequirePageAccess pageId="marketing_engagement_analysis"><MarketingEngagementAnalysis /></RequirePageAccess>} />
            <Route path="/m/engagement/:threadId" element={<RequirePageAccess pageId="marketing_engagement"><MarketingEngagementThread /></RequirePageAccess>} />
            <Route path="/m/market" element={<RequirePageAccess pageId="marketing_market_competitors"><MarketCompetitors /></RequirePageAccess>} />
            <Route path="/m/market/competitors/:competitorId" element={<RequirePageAccess pageId="marketing_market_competitors"><MarketCompetitorFile /></RequirePageAccess>} />
            <Route path="/m/market/opportunities" element={<RequirePageAccess pageId="marketing_market_opportunities"><MarketOpportunities /></RequirePageAccess>} />
            <Route path="/m/market/indicators" element={<RequirePageAccess pageId="marketing_market_indicators"><MarketIndicators /></RequirePageAccess>} />
            <Route path="/m/market/sources" element={<RequirePageAccess pageId="marketing_market_sources"><MarketSources /></RequirePageAccess>} />
            <Route path="/m/competitors" element={<RequirePageAccess pageId="competitor_watch"><RequireService path="/api/marketing"><CompetitorWatchPage /></RequireService></RequirePageAccess>} />
            {/* `currency-letters`: the five pages Meta reviews (Connections, Campaigns, a campaign, Publishing, Post results) keep SAR and ر.س as letters, as in the videos Meta is reviewing, until Meta answers
                (13 December 2026). Remove it with the campaign pages' own money change. */}
            <Route path="/m/results" element={<RequirePageAccess pageId="marketing_results"><MarketingResults /></RequirePageAccess>} />
            <Route path="/m/results/sources" element={<RequirePageAccess pageId="marketing_results_sources"><MarketingSources /></RequirePageAccess>} />
            <Route path="/m/results/journeys" element={<RequirePageAccess pageId="marketing_results_journeys"><MarketingJourneys /></RequirePageAccess>} />
            <Route path="/m/results/journeys/:clientId" element={<RequirePageAccess pageId="marketing_results_journeys"><MarketingClientJourney /></RequirePageAccess>} />
            <Route path="/m/results/reports" element={<RequirePageAccess pageId="marketing_results_reports"><MarketingReports /></RequirePageAccess>} />
            <Route path="/m/results/reports/issues/:issueId" element={<RequirePageAccess pageId="marketing_results_reports"><MarketingReportIssue /></RequirePageAccess>} />
            <Route path="/m/results/reports/:reportId" element={<RequirePageAccess pageId="marketing_results_reports"><MarketingReport /></RequirePageAccess>} />
            <Route path="/m/rules" element={<RequirePageAccess pageId="marketing_rules"><MarketingRules /></RequirePageAccess>} />
            <Route path="/m/rules/:ruleId" element={<RequirePageAccess pageId="marketing_rules"><MarketingRule /></RequirePageAccess>} />
            <Route path="/m/clients" element={<RequirePageAccess pageId="marketing_clients"><MarketingClients /></RequirePageAccess>} />
            <Route path="/m/clients/:clientId" element={<RequirePageAccess pageId="marketing_clients"><MarketingClientFile /></RequirePageAccess>} />
            <Route path="/m/campaigns" element={<RequirePageAccess pageId="marketing_ads"><div className="contents currency-letters"><MarketingCampaigns /></div></RequirePageAccess>} />
            <Route path="/m/campaigns/new" element={<RequirePageAccess pageId="marketing_ads"><div className="contents currency-letters"><MarketingNewCampaign /></div></RequirePageAccess>} />
            <Route path="/m/campaigns/:campaignId" element={<RequirePageAccess pageId="marketing_campaign"><div className="contents currency-letters"><MarketingCampaign /></div></RequirePageAccess>} />
            <Route path="/m/campaigns/:campaignId/*" element={<Navigate to="/m/campaigns" replace />} />
            <Route path="/m/spend" element={<RequirePageAccess pageId="marketing_spend"><MarketingSpendPage /></RequirePageAccess>} />
            <Route path="/m/ad-reviews" element={<Navigate to="/m/campaigns" replace />} />
            <Route path="/m/connections" element={<RequirePageAccess pageId="marketing_connections"><div className="contents currency-letters"><MarketingConnectionsPage /></div></RequirePageAccess>} />
            <Route path="/m/social" element={<RequirePageAccess pageId="marketing_accounts"><SocialAccounts /></RequirePageAccess>} />
            <Route path="/m/publishing" element={<RequirePageAccess pageId="marketing_publishing"><div className="contents currency-letters"><OrganicPublishing /></div></RequirePageAccess>} />
            <Route path="/m/calendar" element={<RequirePageAccess pageId="marketing_calendar"><MarketingCalendar /></RequirePageAccess>} />
            <Route path="/m/social/results" element={<RequirePageAccess pageId="marketing_post_results"><div className="contents currency-letters"><SocialResults /></div></RequirePageAccess>} />
            <Route path="/m/library" element={<RequirePageAccess pageId="marketing_library"><MarketingAssetLibrary /></RequirePageAccess>} />
            <Route path="/m/organic" element={<Navigate to="/m/publishing" replace />} />
            <Route path="/m/content" element={<ContentTasks />} />
            <Route path="/m/my-work" element={<ContentTasks />} />
            <Route path="/m/content/:contentId" element={<ContentDetail />} />
            <Route path="/m/packages" element={<RequirePageAccess pageId="marketing_packages"><MarketingPackages /></RequirePageAccess>} />
            <Route path="/m/outdated" element={<RequirePageAccess pageId="marketing_outdated"><MarketingOutdated /></RequirePageAccess>} />
            <Route path="/m/styles" element={<RequirePageAccess pageId="marketing_styles"><MarketingStyles /></RequirePageAccess>} />
            <Route element={<RequirePageAccess pageId="marketing_studio"><Outlet /></RequirePageAccess>}>
              <Route path="/m/studio" element={<WriterHome />} />
              <Route path="/m/studio/cards/:cardId" element={<WritingCardPage />} />
              <Route path="/m/studio/profiles" element={<WritingProfilesPage />} />
              <Route path="/m/studio/profiles/:profileId" element={<WritingProfilePage />} />
              <Route path="/m/studio/learn" element={<WriterLearnPage />} />
            </Route>
            <Route path="/m/studio/brand" element={<RequirePageAccess pageId="marketing_brand"><StudioBrandPage /></RequirePageAccess>} />
            <Route element={<RequirePageAccess pageId="marketing_brochures"><Outlet /></RequirePageAccess>}>
              <Route path="/m/studio/brochures" element={<BrochuresPage />} />
            </Route>
            <Route element={<RequirePageAccess pageId="marketing_designer"><Outlet /></RequirePageAccess>}>
              <Route path="/m/studio/designer" element={<DesignerHome />} />
              <Route path="/m/studio/designer/designs/:designId" element={<DesignPage />} />
              <Route path="/m/studio/designer/profiles" element={<DesignProfilesPage />} />
              <Route path="/m/studio/designer/profiles/:profileId" element={<DesignProfilePage />} />
              <Route path="/m/studio/designer/learn" element={<DesignLearnPage />} />
            </Route>
            {/* Each block inside the settings gear opens with its own permission. */}
            <Route path="/m/settings" element={<MarketingStudioSettings />} />
          </Route>
          <Route element={<RequireMarketingWorkspace><Outlet /></RequireMarketingWorkspace>}>
            <Route path="/m/library/*" element={<Navigate to="/m/library" replace />} />
            <Route path="/m/settings/*" element={<Navigate to="/m/settings" replace />} />
            <Route path="/m/*" element={<Navigate to="/m" replace />} />
          </Route>
        </Route>

      </Routes>
      </Suspense>
      <ToastContainer />
      <LabelPrompt />
      <MaqsamDock />
      <UpdateBanner />
    </BrowserRouter>
  );
}
