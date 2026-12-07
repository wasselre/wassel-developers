import { appLocalStorage } from '../../lib/isolation/storage';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Home,
  Zap,
  Plus,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Users,
  Contact,
  PhoneCall,
  Building2,
  Target,
  Star,
  FileSearch,
  FileText,
  Database,
  Globe,
  Folder,
  FolderOpen,
  Briefcase,
  Calendar,
  Mail,
  Truck,
  MapPin,
  Clipboard,
  Tag,
  Layers,
  Grid3X3,
  Box,
  Package,
  Activity,
  Bell,
  Flag,
  Heart,
  Award,
  Shield,
  Presentation,
  Import,
  Settings,
  MessageCircle,
  MessageSquare,
  Sparkles,
  ScrollText,
  ListTree,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { hasPermission, canAccessPage, isModelSidebarHidden } from '@/lib/permissions';
import { CUSTOM_PAGES } from '@/lib/customPages';
import { isRetiredModel, isWorkspaceHiddenModel } from '@/lib/featureFlags';
import type { ComponentType } from 'react';
import type { LucideProps } from 'lucide-react';
import { useAccessStore } from '@/lib/access/useAccess';
import { useSettingsGroups } from '@/pages/Settings/useSettingsGroups';
import { isPortalAccount } from '@/lib/propertyManagement/portalAccount';
import { sectionsUnder, useSectionPlacement, useSidebarMenus, type MenuFold } from './sectionPlacement';

const ICON_MAP: Record<string, ComponentType<LucideProps>> = {
  users: Users,
  contact: Contact,
  'phone-call': PhoneCall,
  'building-2': Building2,
  target: Target,
  star: Star,
  'file-search': FileSearch,
  'file-text': FileText,
  presentation: Presentation,
  import: Import,
  database: Database,
  globe: Globe,
  folder: Folder,
  briefcase: Briefcase,
  calendar: Calendar,
  mail: Mail,
  truck: Truck,
  home: Home,
  'map-pin': MapPin,
  clipboard: Clipboard,
  tag: Tag,
  layers: Layers,
  grid: Grid3X3,
  box: Box,
  package: Package,
  activity: Activity,
  zap: Zap,
  bell: Bell,
  flag: Flag,
  heart: Heart,
  award: Award,
  shield: Shield,
  'message-circle': MessageCircle,
  'message-square': MessageSquare,
  sparkles: Sparkles,
};

export function getIconComponent(name: string): ComponentType<LucideProps> {
  return ICON_MAP[name] ?? Database;
}

interface SidebarProps {
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

export default function Sidebar({ mobileOpen = false, onMobileClose }: SidebarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  // «الإعدادات» is offered only when at least one settings page is open to this person (UI-08).
  const { groups: settingsGroups } = useSettingsGroups();
  // Narrow selectors: the Sidebar is ALWAYS mounted, so a whole-store
  // `useAppStore()` made it re-filter + re-sort the model tree on every store
  // write app-wide (a WhatsApp message, a record edit). Now it re-renders only
  // when a slice it reads changes. (2026-08 perf audit, Symptom B1.)
  const models = useAppStore((s) => s.models);
  const groups = useAppStore((s) => s.groups);
  const language = useAppStore((s) => s.language);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const users = useAppStore((s) => s.users);
  const profiles = useAppStore((s) => s.profiles);
  const previewProfileId = useAppStore((s) => s.previewProfileId);
  // Workspace roles also open pages; re-render once they load.
  const accessMe = useAccessStore((s) => s.me);
  const loadAccess = useAccessStore((s) => s.load);
  useEffect(() => { if (currentUserId) void loadAccess(); }, [currentUserId, loadAccess]);
  const currentUser = users.find((u) => u.id === currentUserId);
  // Preview-aware: when "view app as" is active the sidebar reflects the
  // previewed profile (incl. its admin flag), not the user's own.
  const hiddenModels = useAccessStore((s) => s.me?.model_grants);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return appLocalStorage.getItem('sidebar_collapsed') === 'true';
  });
  const isAr = language === 'ar';
  // «الأقسام في القائمة»: the open workspace's sections are listed under its row instead of a bar on the page.
  const placement = useSectionPlacement((s) => s.placement);
  const setPlacement = useSectionPlacement((s) => s.setPlacement);
  const openSections = useSectionPlacement((s) => s.sections);
  const sectionsInMenu = placement === 'sidebar';
  const placementLabel = isAr ? 'عرض أقسام مساحة العمل في القائمة' : 'Show workspace sections in the menu';
  // A long list never hides a section (P6.3): when a workspace's sections appear, its row is scrolled to the top of the
  // menu so the whole list shows beneath it; when only the open section changes, that section is kept in view.
  const navRef = useRef<HTMLElement>(null);
  const openLabel = openSections?.label ?? '';
  const openActive = openSections?.active ?? '';
  useEffect(() => {
    if (!openLabel) return;
    navRef.current?.querySelector<HTMLElement>('[data-sidebar-host]')?.scrollIntoView?.({ block: 'start' });
  }, [openLabel]);
  useEffect(() => {
    if (!openLabel) return;
    navRef.current?.querySelector<HTMLElement>('[data-sidebar-section][aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openActive]);

  // The workspace section bars read the rail state too: a folded rail keeps sections on the page (sectionPlacement.ts).
  const shareRail = useSectionPlacement((s) => s.setRailCollapsed);
  useLayoutEffect(() => { shareRail(railCollapsed); }, [railCollapsed, shareRail]);

  // Sync the rail-collapsed state to <html> so CSS can resize the sidebar
  // and main-content margin together, and persist across reloads.
  useEffect(() => {
    document.documentElement.classList.toggle('sidebar-collapsed', railCollapsed);
    appLocalStorage.setItem('sidebar_collapsed', String(railCollapsed));
  }, [railCollapsed]);

  const toggleRail = () => setRailCollapsed((v) => !v);
  // When expanded, the arrow points toward the edge the sidebar is attached to
  // (collapse direction). When collapsed, it points outward (expand direction).
  const RailArrow = (() => {
    const towardEdge = isAr ? ChevronRight : ChevronLeft;
    const awayFromEdge = isAr ? ChevronLeft : ChevronRight;
    return railCollapsed ? awayFromEdge : towardEdge;
  })();

  // Filter nav by `view` permission. hasPermission returns true when
  // currentUserId is null (pre-init fallback) so nothing flickers.
  const canView = (modelId: string) => hasPermission(currentUserId, users, profiles, modelId, 'view', previewProfileId);
  // Reference (data-only) access: a model the profile can view but has flagged
  // `hidden_from_sidebar` (e.g. auto-granted so another module's mirrored data
  // resolves) gets no nav link. Data still loads — this only drops the button.
  const sidebarHidden = (modelId: string) => isModelSidebarHidden(currentUserId, users, profiles, modelId, previewProfileId);
  // Per-profile gate for the custom Sales Operations pages (not models).
  const canPage = (pageId: string) => canAccessPage(currentUserId, users, profiles, pageId, previewProfileId);

  // Helpers to sort by the optional `order` field, with a stable fallback
  // to the array position for records that haven't been assigned an order yet.
  const byModelOrder = (a: typeof models[number], b: typeof models[number]) => {
    const ao = typeof a.order === 'number' ? a.order : models.indexOf(a);
    const bo = typeof b.order === 'number' ? b.order : models.indexOf(b);
    return ao - bo;
  };
  const byGroupOrder = (a: typeof groups[number], b: typeof groups[number]) => {
    const ao = typeof a.order === 'number' ? a.order : groups.indexOf(a);
    const bo = typeof b.order === 'number' ? b.order : groups.indexOf(b);
    return ao - bo;
  };

  // Models that aren't surfaced in the regular sidebar — they're reached
  // through the Settings page instead (see src/pages/Settings/SettingsPage.tsx).
  // `site_settings` is the public website's singleton config record; the
  // user edits it via /settings/website rather than navigating to a model.
  const SETTINGS_ONLY_MODEL_NAMES = new Set(['site_settings', 'project_details']);

  // Hide retired assistants (Project-Finder-only direction), archived modules
  // (decks, image studio, data migration wizard, Designs suite — see
  // ARCHIVED_MODULE_MODELS in featureFlags.ts), AND workspace-hidden models
  // (architecture cleanup Phase 1 — raw lookup/lifecycle/geography rows now
  // surfaced through workspaces + Client 360; see WORKSPACE_HIDDEN_MODEL_NAMES).
  // All non-destructive — the models, their data, routes, and triggers stay;
  // only the sidebar button is dropped.
  const navHidden = (m: typeof models[number]) =>
    SETTINGS_ONLY_MODEL_NAMES.has(m.name) || isRetiredModel(m.name) || isWorkspaceHiddenModel(m.name)
    // app_model_grants: a record type with no use for a developer.
    || !!hiddenModels?.some((g) => g.hidden && g.model === m.name);

  const ungroupedModels = models
    .filter((m) => !m.group_id && canView(m.id) && !navHidden(m) && !sidebarHidden(m.id))
    .slice()
    .sort(byModelOrder);
  const groupedModels = groups
    .slice()
    .sort(byGroupOrder)
    .map((g) => ({
      group: g,
      models: models
        .filter((m) => m.group_id === g.id && canView(m.id) && !navHidden(m) && !sidebarHidden(m.id))
        .slice()
        .sort(byModelOrder),
    }))
    .filter((g) => g.models.length > 0);

  const visiblePages = CUSTOM_PAGES.filter((pg) => !pg.hidden_from_sidebar && !pg.archived && canPage(pg.id)
    // "My portal" is for the outside people a portal was opened to, not for staff or owners.
    && (pg.id !== 'property_portal' || isPortalAccount(accessMe)));
  // The row the open workspace's sections are listed under: the most specific visible row they all live under. When
  // no visible row holds them, they are listed on their own after Home, so a section is never out of reach.
  const sectionHost = openSections
    ? visiblePages.slice().sort((a, b) => b.route.length - a.route.length).find((pg) => sectionsUnder(openSections, pg.route))?.id
    : undefined;

  // Workspace folds (sectionPlacement.ts): each workspace row opens and closes its own list, several can be open, and
  // one closes only when its row is clicked again. Entering a workspace opens its fold; its list is remembered so the
  // fold still shows it while the person works elsewhere.
  const loadMenus = useSidebarMenus((s) => s.loadFor);
  const openFolds = useSidebarMenus((s) => s.open);
  const rememberedFolds = useSidebarMenus((s) => s.remembered);
  const toggleFold = useSidebarMenus((s) => s.toggle);
  const rememberFold = useSidebarMenus((s) => s.remember);
  const enteredHost = useRef<string | undefined>(undefined);
  // A different person on this browser starts from their own folds: the current workspace's fold opens again for them,
  // and the list on screen (still the previous person's) is not saved under their name.
  const foldsPerson = useRef<string | null | undefined>(undefined);
  const skipRemember = useRef(false);
  useLayoutEffect(() => {
    const person = currentUserId ?? null;
    if (foldsPerson.current !== undefined && foldsPerson.current !== person) {
      enteredHost.current = undefined;
      skipRemember.current = true;
    }
    foldsPerson.current = person;
    loadMenus(person);
  }, [currentUserId, loadMenus]);
  useEffect(() => {
    if (skipRemember.current) {
      skipRemember.current = false;
      return;
    }
    if (openSections && sectionHost) rememberFold(sectionHost, { label: openSections.label, tabs: openSections.tabs });
  }, [openSections, sectionHost, rememberFold]);
  useLayoutEffect(() => {
    if (sectionHost && sectionHost !== enteredHost.current) toggleFold(sectionHost, true);
    enteredHost.current = sectionHost;
  }, [sectionHost, toggleFold]);
  const foldsShown = sectionsInMenu && !railCollapsed;
  const foldOf = (rowId: string): (MenuFold & { active?: string }) | undefined => {
    if (!foldsShown) return undefined;
    if (openSections && sectionHost === rowId) return openSections;
    return rememberedFolds[rowId];
  };

  const renderSections = (sections: MenuFold & { active?: string }, nested = true) => (
    <ul
      className={`space-y-0.5 mt-0.5 ${nested ? 'ms-5 ps-3 border-s border-sand/20' : ''}`}
      aria-label={sections.label}
    >
      {sections.tabs.map((tab) => {
        const current = tab.key === sections.active;
        const Icon = tab.icon;
        return (
          <li key={tab.key}>
            <Link
              to={tab.href}
              data-sidebar-section=""
              className={`nav-item nav-item--section text-sm ${current ? 'active' : ''}`}
              aria-current={current ? 'page' : undefined}
            >
              {Icon ? <Icon size={16} aria-hidden="true" /> : <span className="w-4 shrink-0" aria-hidden="true" />}
              <span>{tab.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  const toggleGroup = (groupId: string) => {
    setExpanded((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  return (
    <aside className={`sidebar ${mobileOpen ? 'is-open' : ''}`}>
      <div className="flex flex-col h-full">
        {/* Logo + rail toggle */}
        <div
          className={`pt-6 pb-4 flex items-center gap-3 ${
            railCollapsed ? 'px-3 flex-col' : 'px-6 justify-between'
          }`}
        >
          <div className={`flex items-center gap-3 ${railCollapsed ? 'justify-center' : ''}`}>
            <img
              src={railCollapsed ? '/brand/wassel-symbol-earth.svg' : '/brand/wassel-logo-earth.svg'}
              alt={isAr ? 'وصل' : 'Wassel'}
              className={railCollapsed ? 'w-10 h-10 object-contain' : 'brand-logo'}
            />
          </div>
          <div className="flex items-center gap-1">
            {onMobileClose && !railCollapsed && (
              <button
                onClick={onMobileClose}
                className="md:hidden p-2 rounded-lg hover:bg-cream text-charcoal/40 hover:text-charcoal transition-colors"
                aria-label={isAr ? 'إغلاق القائمة' : 'Close menu'}
              >
                <X size={18} />
              </button>
            )}
            {/* Hidden on the folded rail, where sections stay on the page anyway (sectionPlacement.ts). */}
            {!railCollapsed && (
            <button
              type="button"
              onClick={() => setPlacement(sectionsInMenu ? 'page' : 'sidebar')}
              className={`hidden md:flex w-10 h-10 items-center justify-center rounded-xl border transition-colors ${
                sectionsInMenu
                  ? 'bg-[var(--standard-sand,#E8D9C0)] border-copper text-copper'
                  : 'border-transparent text-charcoal/60 hover:bg-cream hover:text-charcoal'
              }`}
              aria-pressed={sectionsInMenu}
              aria-label={placementLabel}
              title={placementLabel}
            >
              <ListTree size={18} aria-hidden="true" />
            </button>
            )}
            <button
              onClick={toggleRail}
              className="hidden md:flex p-1.5 rounded-lg hover:bg-cream text-charcoal/40 hover:text-charcoal transition-colors"
              aria-label={
                isAr
                  ? railCollapsed
                    ? 'توسيع القائمة'
                    : 'طي القائمة'
                  : railCollapsed
                  ? 'Expand menu'
                  : 'Collapse menu'
              }
              title={
                isAr
                  ? railCollapsed
                    ? 'توسيع القائمة'
                    : 'طي القائمة'
                  : railCollapsed
                  ? 'Expand menu'
                  : 'Collapse menu'
              }
            >
              <RailArrow size={18} />
            </button>
          </div>
        </div>

        {/* Marketing is a sidebar row («التسويق», from CUSTOM_PAGES) since 2026-10-04;
            the Sales ⇄ Marketing switcher that sat here is gone. */}

        {/* Navigation */}
        <nav ref={navRef} className="flex-1 px-3 space-y-0.5 overflow-y-auto">
          {/* Home */}
          <NavLink
            to="/"
            end
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            title={railCollapsed ? t('nav.home') : undefined}
          >
            <Home size={20} />
            {!railCollapsed && <span>{t('nav.home')}</span>}
          </NavLink>

          {canPage('setup') && (
            <NavLink
              to="/setup"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              title={railCollapsed ? (isAr ? 'دليل البدء' : 'Get started') : undefined}
            >
              <Clipboard size={20} className="text-[#B8734F]" />
              {!railCollapsed && <span>{isAr ? 'دليل البدء' : 'Get started'}</span>}
            </NavLink>
          )}

          {/* All files: a search across every file the person can see, for those who look after
              material (files_library). Everyone else meets files inside their workspace's shelf. */}
          {canPage('files_library') && (
            <NavLink
              to="/files"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              title={railCollapsed ? t('nav.files') : undefined}
            >
              <FolderOpen size={20} />
              {!railCollapsed && <span>{t('nav.files')}</span>}
            </NavLink>
          )}

          {/* Sales Operations pages (Sales OS) — visibility is per-profile via
              profile.page_access (see src/lib/customPages.ts). Defaults match
              prior behavior: Sales Tasks open to all, Sales Process + Sales
              Manager admin-only — but each is now grantable/revocable per
              profile in Settings → Profiles. Entries flagged
              `hidden_from_sidebar` keep their route + access rules but get no
              nav link. */}
          {openSections && !sectionHost && (
            <div data-sidebar-host="">
              <div className="pt-3 pb-1 px-3 text-sm font-bold text-copper" aria-hidden="true">{openSections.label}</div>
              {renderSections(openSections, false)}
            </div>
          )}

          {visiblePages.map((pg) => {
            const Icon = pg.icon;
            const label = isAr ? pg.label_ar : pg.label_en;
            const fold = foldOf(pg.id);
            const foldOpen = Boolean(fold) && openFolds.includes(pg.id);
            return (
              <div key={pg.id} data-sidebar-host={openSections && sectionHost === pg.id ? '' : undefined}>
                <NavLink
                  to={pg.route}
                  // While its sections are listed under it, the open section carries the fill and the workspace row
                  // is only bold, so parent and child read apart.
                  className={({ isActive }) => `nav-item ${isActive ? (foldOpen && sectionHost === pg.id ? 'nav-item--parent' : 'active') : ''}`}
                  title={railCollapsed ? label : undefined}
                  aria-expanded={fold ? foldOpen : undefined}
                  onClick={fold ? (event) => {
                    // Cmd/Ctrl/Shift-click opens the workspace in a new tab or window, as any link does.
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                    // An open fold closes and stays where the person is. A closed one opens; it also goes to the
                    // workspace only when the person is elsewhere, so reopening their own workspace keeps their page.
                    if (foldOpen || sectionHost === pg.id) event.preventDefault();
                    toggleFold(pg.id, !foldOpen);
                  } : undefined}
                  onKeyDown={fold ? (event) => {
                    // Space opens and closes the fold, as Enter does (A2).
                    if (event.key !== ' ') return;
                    event.preventDefault();
                    event.currentTarget.click();
                  } : undefined}
                >
                  <Icon size={20} />
                  {!railCollapsed && <span className="flex-1">{label}</span>}
                  {fold && (
                    <ChevronDown
                      size={16}
                      aria-hidden="true"
                      className={`shrink-0 transition-transform ${foldOpen ? '' : '-rotate-90 rtl:rotate-90'}`}
                    />
                  )}
                </NavLink>
                {fold && foldOpen && renderSections(fold)}
              </div>
            );
          })}

          {/* Divider label — only when there is something under it. */}
          {!railCollapsed && (ungroupedModels.length > 0 || groupedModels.length > 0) && (
            <div className="pt-5 pb-2 px-3">
              <span className="text-[0.6875rem] font-bold text-charcoal/30 uppercase tracking-widest">
                {isAr ? 'لوحة المعلومات' : 'Dashboard'}
              </span>
            </div>
          )}

          {/* Ungrouped models */}
          {ungroupedModels.map((model) => {
            const Icon = getIconComponent(model.icon);
            const label = isAr ? model.label_ar : model.label_en;
            return (
              <NavLink
                key={model.id}
                to={`/model/${model.name}`}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                title={railCollapsed ? label : undefined}
              >
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: `${model.color}12` }}
                >
                  <Icon size={16} style={{ color: model.color }} />
                </div>
                {!railCollapsed && <span>{label}</span>}
              </NavLink>
            );
          })}

          {/* Grouped models — flat list of icons when rail is collapsed */}
          {railCollapsed
            ? groupedModels.flatMap(({ models: gModels }) =>
                gModels.map((model) => {
                  const Icon = getIconComponent(model.icon);
                  const label = isAr ? model.label_ar : model.label_en;
                  return (
                    <NavLink
                      key={model.id}
                      to={`/model/${model.name}`}
                      className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                      title={label}
                    >
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${model.color}12` }}
                      >
                        <Icon size={16} style={{ color: model.color }} />
                      </div>
                    </NavLink>
                  );
                })
              )
            : groupedModels.map(({ group, models: gModels }) => (
                <div key={group.id}>
                  <button
                    onClick={() => toggleGroup(group.id)}
                    className="nav-item w-full justify-between mt-1"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-sand/20">
                        <Folder size={16} className="text-charcoal/40" />
                      </div>
                      <span>{isAr ? group.label_ar : group.label_en}</span>
                    </div>
                    <ChevronDown
                      size={14}
                      className={`transition-transform text-charcoal/30 ${!expanded[group.id] ? '-rotate-90 rtl:rotate-90' : ''}`}
                    />
                  </button>
                  {expanded[group.id] && (
                    <div className="ms-5 ps-3 border-s border-sand/20 space-y-0.5 mt-0.5">
                      {gModels.map((model) => {
                        const Icon = getIconComponent(model.icon);
                        return (
                          <NavLink
                            key={model.id}
                            to={`/model/${model.name}`}
                            className={({ isActive }) => `nav-item text-sm ${isActive ? 'active' : ''}`}
                          >
                            <div
                              className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                              style={{ backgroundColor: `${model.color}12` }}
                            >
                              <Icon size={14} style={{ color: model.color }} />
                            </div>
                            <span>{isAr ? model.label_ar : model.label_en}</span>
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}

          {/* Settings */}
          {!railCollapsed && settingsGroups.length > 0 && (
            <div className="pt-5 pb-2 px-3">
              <span className="text-[0.6875rem] font-bold text-charcoal/30 uppercase tracking-widest">
                {isAr ? 'النظام' : 'System'}
              </span>
            </div>
          )}

          {settingsGroups.length > 0 && (() => {
            const p = location.pathname;
            const isSettingsActive = p.startsWith('/settings') || p.startsWith('/builder') || p.startsWith('/workflow');
            const settingsLabel = isAr ? 'الإعدادات' : 'Settings';
            return (
              <NavLink
                to="/settings"
                className={`nav-item ${isSettingsActive ? 'active' : ''}`}
                title={railCollapsed ? settingsLabel : undefined}
              >
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-charcoal/5">
                  <Settings size={16} className="text-charcoal/60" />
                </div>
                {!railCollapsed && <span>{settingsLabel}</span>}
              </NavLink>
            );
          })()}

          {/* Activity log. The /logs route checks the same page. */}
          {canPage('logs') && (() => {
            const logsLabel = isAr ? 'سجل النشاط' : 'Activity Log';
            return (
              <NavLink
                to="/logs"
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                title={railCollapsed ? logsLabel : undefined}
              >
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-charcoal/5">
                  <ScrollText size={16} className="text-charcoal/60" />
                </div>
                {!railCollapsed && <span>{logsLabel}</span>}
              </NavLink>
            );
          })()}
        </nav>

        {/* Bottom user area */}
        <div className={`shrink-0 border-t border-sand/20 ${railCollapsed ? 'p-2' : 'p-4'}`}>
          {/* Builder shortcut: shown only to those who may open /builder. */}
          {canPage('builder') && (
            <button
              onClick={() => navigate('/builder')}
              className={`w-full flex items-center justify-center gap-2 rounded-xl bg-copper text-white hover:bg-terracotta transition-colors text-sm font-bold ${
                railCollapsed ? 'px-2 py-2' : 'px-4 py-2.5'
              }`}
              title={railCollapsed ? t('nav.new_model') : undefined}
              aria-label={railCollapsed ? t('nav.new_model') : undefined}
            >
              <Plus size={16} />
              {!railCollapsed && t('nav.new_model')}
            </button>
          )}
          <div className={`flex items-center gap-3 mt-3 ${railCollapsed ? 'justify-center' : 'px-2'}`}>
            <div
              className="w-8 h-8 rounded-full bg-copper/10 flex items-center justify-center text-xs font-bold text-copper shrink-0"
              title={railCollapsed ? currentUser?.email ?? '' : undefined}
            >
              {currentUser ? (isAr ? currentUser.name_ar : currentUser.name_en).charAt(0) : 'A'}
            </div>
            {!railCollapsed && (
              <div className="text-xs text-charcoal/40 truncate">{currentUser?.email ?? ''}</div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
