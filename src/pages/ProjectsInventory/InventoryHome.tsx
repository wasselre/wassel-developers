import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/standard/Button";
import { FailureBanner } from "@/components/ui/standard/FailureBanner";
import { icons } from "@/components/ui/standard/icons";
import { standardDirection, useStandardLanguage } from "@/components/ui/standard/language";
import { PageTop } from "@/components/ui/standard/PageTop";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { ScreenState, type ScreenStatus } from "@/components/ui/standard/States";
import { useSectionsInSidebar } from "@/components/layout/WorkspaceFrame";
import { Tabs } from "@/components/ui/standard/Tabs";
import { useAppStore } from "@/stores/appStore";
import { useCanAccessPage, useApplyViewScope, usePermission } from "@/hooks/usePermission";
import { useAccessStore, useHas } from "@/lib/access/useAccess";
import { modelByName, resolveProjectView } from "@/lib/projects/projectView";
import { linkedId } from "@/lib/inventory/commercial";
import { refreshInventory, useInventoryState } from "@/lib/inventory/client";
import { getEntityFieldText } from "@/lib/recordTranslation/store";
import UnitsInventory from "@/pages/Projects/components/UnitsInventory";
import RecordFormModal from "@/pages/Records/components/RecordFormModal";
import { AddProjectFlow, type UnitsHow } from "./home/AddProjectFlow";
import { handFiles } from "@/lib/reader/handoff";
import ProjectMaterial from "./ProjectMaterial";
import PartnerInventory from "./PartnerInventory";
import { InventoryOverview } from "./home/InventoryOverview";
import { ProjectFilter } from "./home/ProjectFilter";
import { ProjectPage, type ProjectTab } from "./home/ProjectPage";
import { ProjectsList } from "./home/ProjectsList";
import { inventoryText } from "./home/inventoryText";
import type { InventoryNav } from "./home/types";
import "@/components/ui/standard/tokens.css";
import "./home/inventoryHome.css";

type SectionKey = "overview" | "projects" | "units" | "partners" | "material";

/** The address as it is now: the list filters are written straight to the address (useListState), not via the router. */
const currentParams = () => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);

/**
 * Projects & Inventory («المشاريع والمخزون»), the inventory workspace's page. From the top: the title, the section tabs
 * (P6), then the chosen section: the home «نظرة عامة» (L6: what needs follow-up first, then the four unit counters that
 * open their filtered list, then the project comparison), the projects list (L1), a project's page, the units list
 * (the shared UnitsInventory), partner inventory and project material. Data, scopes and permissions are the old page's;
 * PARITY.md (review job ds-p2-wave2/inventory) lists what is kept and what the standard changed.
 */
export default function InventoryHome() {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const initialized = useAppStore((s) => s.initialized);
  const language = useStandardLanguage();
  const isAr = language === "ar";
  const t = inventoryText(language);
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const location = useLocation();
  const { section } = useParams();
  const [params, setParams] = useSearchParams();
  const backend = useInventoryState();
  const accessStatus = useAccessStore((s) => s.status);
  const canSetDiscount = useHas("inventory", "prices.edit");
  const canViewPartners = useHas("inventory", "partner_inventory.view");
  const canManagePartners = useHas("inventory", "partner_inventory.manage");
  const canOverview = useCanAccessPage("pi_command_center");
  const canProjects = useCanAccessPage("pi_portfolio");
  const canMaterial = useCanAccessPage("project_material");
  const pm = modelByName(models, "all_projects");
  const um = modelByName(models, "units");
  const om = modelByName(models, "offer_prices");
  const rm = modelByName(models, "reservations");
  const projects = useApplyViewScope(pm, pm ? (records[pm.id] ?? []) : []);
  const units = useApplyViewScope(um, um ? (records[um.id] ?? []) : []);
  const scopedOffers = useApplyViewScope(om, om ? (records[om.id] ?? []) : []);
  const scopedReservations = useApplyViewScope(rm, rm ? (records[rm.id] ?? []) : []);
  const canCreate = usePermission(pm?.id ?? "", "create");
  const canEdit = usePermission(pm?.id ?? "", "edit");
  const canCreateUnits = usePermission(um?.id ?? "", "create");
  const [editRecord, setEditRecord] = useState<string | null | undefined>();
  // The project a new unit is prefilled with ("" for none), or false while the form is closed.
  const [newUnit, setNewUnit] = useState<string | false>(false);
  // C2: the project whose open button gets focus back when its page closes.
  const [returnFocus, setReturnFocus] = useState<string | null>(null);
  const [refreshFailures, setRefreshFailures] = useState(0);
  const [bannerClosed, setBannerClosed] = useState<string | null>(null);
  // Every hook runs before the early redirect below (hook order; Sales V1 report, 17 Nov).
  const [adding, setAdding] = useState(false);
  const isPartnerSection = section === "partners";

  useEffect(() => {
    if (isPartnerSection) return;
    void refreshInventory();
    // Record changes already arrive through realtime; this poll only catches
    // hold expiries and other users' inventory events/documents.
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshInventory();
    }, 5 * 60000);
    return () => window.clearInterval(interval);
  }, [isPartnerSection]);
  // G3: the raw backend error is not shown on screen (W5); it stays in the console for whoever looks into it.
  // A refusal (RV-SI-2) is not an error: it is stored as `refused` and never logged.
  useEffect(() => {
    if (backend.error) console.error("[inventory] the commercial inventory backend is unavailable", backend.error);
  }, [backend.error]);

  const views = useMemo(
    () => projects.map((r) => resolveProjectView({ models, records }, r, { isAr, translate: getEntityFieldText })),
    [projects, models, records, isAr],
  );
  const projectId = params.get("project") ?? "";
  const detailId = params.get("detail");
  const detail = views.find((v) => v.id === detailId);
  const requestedTab = params.get("tab");
  const projectTab: ProjectTab = requestedTab === "files" || requestedTab === "units" || requestedTab === "reader" || requestedTab === "marketing" ? requestedTab : "overview";
  const projectUnits = (id: string) => units.filter((u) => linkedId(u.data.project_id) === id);

  // Each section names the PAGE_GRANTS page that opens it (scripts/product/check-access.mjs reads this list).
  const tabs: Array<{ key: SectionKey; page: string; allowed: boolean }> = [
    { key: "overview", page: "pi_command_center", allowed: canOverview },
    { key: "projects", page: "pi_portfolio", allowed: canProjects },
    { key: "units", page: "pi_portfolio", allowed: canProjects },
    { key: "partners", page: "pi_portfolio", allowed: canProjects && canViewPartners },
    // What each project can send clients and what it is missing (docs/library.md).
    { key: "material", page: "project_material", allowed: canMaterial },
  ];
  const allowed = tabs.filter((s) => s.allowed);
  const active = allowed.some((s) => s.key === section) ? (section as SectionKey) : allowed[0]?.key;

  // Sections listed in the side menu (sectionPlacement.ts): they go under «المشاريع والمخزون» there and the open section
  // fills the page with no tab row.
  const sectionsInMenu = useSectionsInSidebar({
    label: t.sections,
    tabs: allowed.map((s) => ({ key: s.key, label: t.tabs[s.key], href: `/projects-inventory/${s.key}${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}` })),
    active,
    allowed: true,
  });

  const nav: InventoryNav = {
    jump: (tab, status, project) => {
      const next = new URLSearchParams();
      if (project ?? projectId) next.set("project", project ?? projectId);
      if (status) next.set("status", status);
      navigate(`/projects-inventory/${tab}?${next}`);
    },
    // C1: opening a project page pushes a history entry marked as ours, so the system back and «العودة للمشاريع»
    // both return to where the person was, with its filters.
    openProject: (id, fromList) => {
      setReturnFocus(views.find((v) => v.id === id)?.name ?? null);
      if (!fromList) {
        navigate(`/projects-inventory/projects?detail=${id}`, { state: { inventoryOpened: true, openedFrom: "overview" } });
        return;
      }
      const next = currentParams();
      next.set("detail", id);
      next.delete("tab");
      setParams(next, { state: { inventoryOpened: true, openedFrom: "projects" } });
    },
    openUnit: (id) => navigate(`/projects-inventory/units?unit=${id}`),
    setProject: (id) => {
      const next = currentParams();
      next.delete("detail");
      if (id) next.set("project", id);
      else next.delete("project");
      setParams(next);
    },
  };

  const refresh = async () => {
    await refreshInventory();
    const failed = useInventoryState.getState().error;
    if (failed) {
      setRefreshFailures((n) => n + 1);
      throw new Error(failed);
    }
  };

  if (active && section !== active) return <Navigate to={`/projects-inventory/${active}`} replace />;

  const accessSettled = accessStatus === "ready" || accessStatus === "error";
  const pageStatus: ScreenStatus = !initialized || (!active && !accessSettled) ? "loading" : !active ? "no-access" : "ready";
  const nothing = projects.length === 0 && units.length === 0;
  // RV-SI-2: a refusal is view-only access, worded as such with no retry; only a real failure is "cannot be reached".
  const dataStatus: ScreenStatus = !initialized ? "loading"
    : !nothing ? "ready"
      : backend.refused ? "no-access"
        : backend.error ? "failed"
          : !backend.ready ? "loading"
            : "empty";

  // "Add project" asks first how the project and its units are filled (owner, 17 Nov).
  const openNewProject = () => setAdding(true);
  const afterNewProject = (id: string, how: UnitsHow, files: File[]) => {
    setAdding(false);
    void refreshInventory();
    if (how !== "manual" && files.length) handFiles(id, files, how === "import" ? "import" : "ai");
    navigate(`/projects-inventory/projects?detail=${id}&tab=${how === "manual" ? "units" : "reader"}`, { state: { inventoryOpened: true, openedFrom: "projects" } });
    if (how === "manual") setNewUnit(id);
  };
  // L1.2: the list's one main button sits in the title row on a computer and at the bottom on a phone.
  // BW-INV-1: a project's units tab adds a unit to that project.
  const projectAddsUnit = active === "projects" && Boolean(detail) && projectTab === "units" && canCreateUnits;
  const mainAction: ReactNode = dataStatus !== "ready" ? null
    : projectAddsUnit && detail
      ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={() => setNewUnit(detail.id)}>{t.addUnit}</Button>
    : active === "projects" && !detail && canCreate
      ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={openNewProject}>{t.addProject}</Button>
      : active === "units" && canCreateUnits
        ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={() => setNewUnit(projectId)}>{t.addUnit}</Button>
        : null;

  const refreshButton = (
    <Button tone="quiet" icon={<icons.retry />} busy={backend.loading} onClick={() => { void refresh().catch(() => undefined); }}>
      {t.refresh}
    </Button>
  );
  const toolbar = (withProject: boolean) => (
    <div className="inventory-toolbar">
      {withProject && (
        <div className="inventory-toolbar__project">
          <ProjectFilter views={views} value={projectId} onChange={nav.setProject} language={language} />
        </div>
      )}
      {backend.refused ? refusedNote : refreshButton}
    </div>
  );
  const backendBanner = backend.error && (dataStatus === "ready" || active === "material") && bannerClosed !== backend.error ? (
    <FailureBanner
      message={t.backendDown}
      attempt={refreshFailures + 1}
      onRetry={refresh}
      onClose={() => setBannerClosed(backend.error)}
    />
  ) : null;
  // BW-FA-2: a refusal is a short view-only note where Refresh would be, beside the actions it holds back — not a
  // page-wide banner.
  const refusedNote = <p className="inventory-refused">{t.refusedNote}</p>;
  const dataState = (content: ReactNode) => (
    <ScreenState
      status={dataStatus}
      loading={{ variant: active === "overview" ? "cards" : "list", label: t.loading }}
      empty={{
        message: [t.empty, canCreate ? t.emptyAdd : ""].filter(Boolean).join(" "),
        action: canCreate ? { label: t.addProject, icon: <icons.plus />, onClick: openNewProject } : undefined,
      }}
      failed={{ message: t.failed, onRetry: refresh, attempt: refreshFailures + 1 }}
      noAccess={{ message: t.refused }}
    >
      {content}
    </ScreenState>
  );

  const body = (key: SectionKey): ReactNode => {
    if (key !== active) return null;
    if (key === "partners") return <div className="inventory-legacy"><PartnerInventory isAr={isAr} canManage={canManagePartners} /></div>;
    if (key === "material") {
      return (
        <div className="inventory-section">
          {toolbar(false)}
          {backendBanner}
          <div className="inventory-legacy"><ProjectMaterial isAr={isAr} /></div>
        </div>
      );
    }
    if (key === "projects" && detail) {
      return (
        <div className="inventory-section">
          {backendBanner}
          <ProjectPage
            project={detail}
            model={pm}
            units={projectUnits(detail.id)}
            tab={projectTab}
            onTab={(tab) => {
              const next = currentParams();
              if (tab === "overview") next.delete("tab");
              else next.set("tab", tab);
              // The opened mark stays, so back still returns to where the project was opened from (C1).
              setParams(next, { replace: true, state: location.state });
            }}
            onBack={() => {
              if ((location.state as { inventoryOpened?: boolean } | null)?.inventoryOpened) {
                navigate(-1);
                return;
              }
              const next = currentParams();
              next.delete("detail");
              next.delete("tab");
              setParams(next);
            }}
            // UI-INV-04: back names the place it returns to.
            backTo={(location.state as { openedFrom?: string } | null)?.openedFrom === "overview" ? "overview" : "projects"}
            onEdit={canEdit ? () => setEditRecord(detail.id) : undefined}
            editIsMain={!projectAddsUnit}
            tools={backend.refused ? refusedNote : refreshButton}
            nav={nav}
            language={language}
          />
        </div>
      );
    }
    if (key === "projects") {
      return (
        <div className="inventory-section">
          {toolbar(false)}
          {backendBanner}
          {dataState(
            <ProjectsList
              views={views}
              units={units}
              projectId={projectId}
              onProjectChange={nav.setProject}
              onOpen={(id) => nav.openProject(id, true)}
              focusName={returnFocus}
              onFocused={() => setReturnFocus(null)}
              language={language}
            />,
          )}
        </div>
      );
    }
    if (key === "units") {
      return (
        <div className="inventory-section">
          {toolbar(true)}
          {backendBanner}
          {dataState(
            <div className="inventory-legacy">
            <UnitsInventory
              key={`${projectId}:${params.get("status") ?? ""}:${params.get("unit") ?? ""}`}
              projectId={projectId || undefined}
              projectName={views.find((v) => v.id === projectId)?.name}
              isAr={isAr}
              initialStatus={params.get("status") ?? ""}
              initialUnitId={params.get("unit") ?? undefined}
            />
            </div>,
          )}
        </div>
      );
    }
    return (
      <div className="inventory-section">
        {toolbar(true)}
        {backendBanner}
        {dataState(
          <InventoryOverview
            views={views}
            units={units}
            offers={scopedOffers}
            reservations={scopedReservations}
            projectId={projectId}
            canSetDiscount={canSetDiscount}
            focusName={returnFocus}
            onFocused={() => setReturnFocus(null)}
            nav={nav}
            language={language}
          />,
        )}
      </div>
    );
  };

  return (
    <TaskPageBoundary>
    <div className="inventory-home" dir={standardDirection(language)}>
      {/* Sections in the side menu: the open section names the page, as on the workspace frame (F2). */}
      <PageTop title={sectionsInMenu && active ? t.tabs[active] : t.title} subtitle={sectionsInMenu ? undefined : t.subtitle} action={mainAction} phone={narrow} />
      <ScreenState
        status={pageStatus}
        loading={{ variant: "list", label: t.loading }}
        failed={{ message: t.failed, onRetry: refresh }}
        noAccess={{ message: t.noAccess }}
      >
        {active && sectionsInMenu && body(active)}
        {active && !sectionsInMenu && (
          <Tabs
            label={t.sections}
            selectedKey={active}
            onChange={(key) => nav.jump(key)}
            // P6.2: the lists' tabs carry their counts on a computer.
            items={allowed.map((s) => ({
              key: s.key,
              label: t.tabs[s.key],
              count: s.key === "projects" ? views.length : s.key === "units" ? units.length : undefined,
              content: body(s.key),
            }))}
          />
        )}
      </ScreenState>
      {narrow && mainAction && (
        <>
          {/* Keeps the end of the list clear of the bottom main button (L1.2, P1.7). */}
          <div aria-hidden="true" className="inventory-home__bottom-space" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{mainAction}</div>
          </div>
        </>
      )}
      {adding && pm && (
        <AddProjectFlow projectModel={pm} canCreateUnits={canCreateUnits} language={isAr ? "ar" : "en"}
          onClose={() => setAdding(false)} onSaved={afterNewProject} />
      )}
      {editRecord !== undefined && pm && (
        <RecordFormModal
          modelId={pm.id}
          recordId={editRecord}
          onClose={() => {
            setEditRecord(undefined);
            void refreshInventory();
          }}
        />
      )}
      {newUnit !== false && um && (
        <RecordFormModal
          modelId={um.id}
          recordId={null}
          prefill={newUnit ? { project_id: newUnit, unit_status: "available" } : { unit_status: "available" }}
          onClose={() => {
            setNewUnit(false);
            void refreshInventory();
          }}
        />
      )}
    </div></TaskPageBoundary>
  );
}
