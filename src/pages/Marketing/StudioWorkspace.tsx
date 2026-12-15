import { riyalUnit, withRiyal } from '@/components/ui/standard/format';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useMarketingApi, useMarketingRead, MarketingReadFeedback } from './MarketingFeedback';
import { LoadingShapes } from '@/components/ui/standard/States';
import { MarketingSelect } from './StandardControls';
import { MarketingButton } from './StandardControls';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Megaphone,
  PenLine,
  CalendarDays,
  Settings2,
  FolderOpen,
  RefreshCw,
  ArrowUpRight,
  Plus,
} from "lucide-react";
import { useAppStore } from "@/stores/appStore";
import { useAccessStore, useHas } from "@/lib/access/useAccess";
import { settingsVisible } from "./sections";
import { landingTab, tabDestination, tabOfPath, visibleTabs, WORKSPACE_TABS } from "./workspace/nav";
import { DEFAULT_AD_SETTINGS } from "@/lib/metaConnection/adSettings";
import { paidAdsApi } from "@/lib/paidAds/client";
import {
  loadMarketing,
  marketingAction,
  type WorkspaceData,
} from "@/lib/marketingOS/app";
import { formatDate, formatFull, toDateValue } from "@/components/ui/standard/dates";
import { displayNumber } from "./lib/displayNumber";
import "./studio.css";
import "./sectionPages.css";
import { loadInstagram, type InstagramConnection } from '@/lib/marketingOS/instagram';

interface StudioContext {
  instagram: InstagramConnection;
  /** The company's advertising currency, from the paid ad settings. */
  currency: string;
  data: WorkspaceData;
  ar: boolean;
  userId: string | null;
  project: string;
  setProject: (id: string) => void;
  reload: () => Promise<void>;
  act: <T = { id?: string }>(
    action: string,
    payload: Record<string, unknown>,
  ) => Promise<T>;
  busy: boolean;
  text: (ar: string, en: string) => string;
  projectName: (id: string | null) => string;
  personName: (id: string | null) => string;
  href: (path: string) => string;
}
export const Studio = createContext<StudioContext | null>(null);
export function useStudio() {
  const ctx = useContext(Studio);
  if (!ctx) throw new Error("Marketing studio context required");
  return ctx;
}
export function StudioEmpty({
  icon = "content",
  title,
  description,
  action,
}: {
  icon?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const Icon =
    icon === "campaign"
      ? Megaphone
      : icon === "calendar"
        ? CalendarDays
        : PenLine;
  return (
    <div className="app-empty">
      <div className="app-empty-icon">
        <Icon size={32} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function ProjectChip({ id }: { id: string | null }) {
  const s = useStudio();
  if (!id)
    return (
      <span className="app-muted">{s.text("بلا مشروع", "No project")}</span>
    );
  return (
    <Link
      className="app-project"
      to={`/model/all_projects/${id}`}
      onClick={(e) => e.stopPropagation()}
    >
      {s.projectName(id)}
      <ArrowUpRight size={12} />
    </Link>
  );
}
export function Status({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <StatusChip tone={tone === 'danger' ? 'danger' : tone === 'success' || tone === 'good' ? 'success' : ['attention', 'warning', 'purple', 'harvest', 'info'].includes(tone) ? 'sand' : 'quiet'}>{children}</StatusChip>;
}
/** A currency as it reads beside a number. */
export const currencyLabel = (currency: string, ar: boolean) => (currency === "SAR" ? riyalUnit(ar ? "ar" : "en") : currency);
export function Money({ value }: { value: number | null | undefined }) {
  const { ar, currency } = useStudio();
  if (value != null && currency === "SAR") return <bdi>{withRiyal(displayNumber(value, 0), ar ? "ar" : "en")}</bdi>;
  return (
    <>
      <bdi dir="ltr">{value == null
        ? "—"
        : displayNumber(value, 0)}</bdi>{" "}
      {value == null ? "" : currencyLabel(currency, ar)}
    </>
  );
}
/**
 * A date as the standard writes it (B6.1, B6.3, B6.4): the Riyadh calendar day in Latin digits,
 * "الأحد 8 نوفمبر", with " · 4:30 م" when `time` is asked for. Today and yesterday use «اليوم» and
 * «أمس» with that time. A plain day (YYYY-MM-DD) stays that day.
 */
export function dateText(
  value: string | null | undefined,
  ar: boolean,
  time = false,
  now: Date = new Date(),
) {
  if (!value) return "—";
  const language = ar ? "ar" : "en";
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value, now, language);
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) return "—";
    if (!time) return formatDate(toDateValue(at), now, language);
    const full = formatFull(at, now, language);
    const day = toDateValue(at);
    const today = toDateValue(now);
    const yesterday = toDateValue(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    if (day !== today && day !== yesterday) return full;
    const label = day === today ? ar ? "اليوم" : "Today" : ar ? "أمس" : "Yesterday";
    return `${label} ${full.split(" · ").slice(1).join(" · ")}`;
  } catch {
    return "—";
  }
}
export function ErrorNotice({ error, onRetry, onClose, attempt = 1 }: { error: string | null; onRetry?: () => void | Promise<void>; onClose?: () => void; attempt?: number }) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { setDismissed(false); }, [error, attempt]);
  return error && !dismissed ? <FailureBanner message={error} attempt={attempt} onRetry={onRetry} onClose={() => { setDismissed(true); onClose?.(); }} /> : null;
}

export function PlusButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <MarketingButton className="app-btn primary" onClick={onClick}>
      <Plus size={17} />
      {children}
    </MarketingButton>
  );
}

/** /m opens the first section this person holds; everyone in marketing has their own tasks. */
export function MarketingLanding() {
  const ar = useAppStore((s) => s.language) === "ar";
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  useHas("marketing", "studio.view"); // starts the access load
  if (status === "idle" || status === "loading") {
    return <LoadingShapes variant="cards" label={ar ? "جارٍ التحميل…" : "Loading…"} />;
  }
  const first = visibleTabs(me).find((t) => t.key === 'home') ?? landingTab(me);
  return <Navigate to={first ? tabDestination(first, me) : "/m/my-work"} replace />;
}

/** What the shell reads and writes. The dev preview passes a stand-in. */
export interface StudioShellApi {
  instagram: typeof loadInstagram;
  marketing: typeof loadMarketing;
  action: typeof marketingAction;
  currency: () => Promise<string>;
}
const liveShell: StudioShellApi = { instagram: loadInstagram, marketing: loadMarketing, action: marketingAction, currency: async () => (await paidAdsApi.settings()).currency };

function StudioWorkspaceForActor({ api = liveShell }: { api?: StudioShellApi }) {
  api = useMarketingApi(api);
  const ar = useAppStore((s) => s.language) === "ar";
  const userId = useAppStore((s) => s.currentUserId);
  const location = useLocation();
  const loaded = useMarketingRead(async () => ({ instagram: await api.instagram(), data: await api.marketing() }));
  const data = loaded.data?.data ?? null;
  const instagram = loaded.data?.instagram ?? { ready: false, connected: false, handle: '' };
  const operation = useRef(false);
  const [currency, setCurrency] = useState(DEFAULT_AD_SETTINGS.currency);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [project, setProject] = useState(
    () => new URLSearchParams(location.search).get("project") ?? "",
  );
  const text = (a: string, e: string) => (ar ? a : e);
  async function reload() {
    const ok = await loaded.reload();
    if (!ok) throw new Error('marketing_read_refused');
  }
  useEffect(() => {
    let active = true;
    // A number still reads without this; it keeps the product's default currency.
    api.currency().then((c) => { if (active) setCurrency(c); }).catch((e) => console.error("[marketing] paid ad settings", e));
    return () => {
      active = false;
    };
  }, [api]);
  async function act<T = { id?: string }>(
    action: string,
    payload: Record<string, unknown>,
  ) {
    if (operation.current) throw new Error('marketing_action_pending');
    operation.current = true;
    setBusy(true);
    try {
      const result = await api.action<T>(action, payload);
      await reload().catch(() => {});
      return result;
    } finally {
      operation.current = false; setBusy(false);
    }
  }
  const href = (path: string) =>
    project
      ? `${path}${path.includes("?") ? "&" : "?"}project=${project}`
      : path;
  // Until access has loaded every section shows, so nothing flashes away.
  const me = useAccessStore((s) => s.me);
  const accessReady = useAccessStore((s) => s.status) === "ready";
  useHas("marketing", "studio.view"); // starts the access load
  const canLibrary = useHas("marketing", "assets.library");
  // The dev previews' frame shows the same seven sections as the real one (./workspace/MarketingShell).
  const sections = accessReady ? visibleTabs(me) : WORKSPACE_TABS;
  const section = tabOfPath(location.pathname);
  const count = (key: string) => {
    if (!data) return "—";
    if (key === "campaigns") return data.campaigns.length;
    return null;
  };
  return (
    <div className="app-marketing" dir={ar ? "rtl" : "ltr"}>
      <header className="app-header">
        <div>
          <span className="app-eyebrow">
            {text("وصل · مساحة العمل", "APP · WORKSPACE")}
          </span>
          <h1>{text("التسويق", "Marketing")}</h1>
          <p>
            {text(
              "الخطط والحملات والمحتوى والتفاعل والسوق والنتائج.",
              "Plans, campaigns, content, engagement, market and results.",
            )}
          </p>
        </div>
        <div className="app-header-actions">
          {canLibrary && <Link className="app-btn" to="/m/library">
            <FolderOpen size={16} />
            {text("مواد تسويقية", "Marketing material")}
          </Link>}
          {(!accessReady || settingsVisible(me)) && <Link
            className="app-btn icon"
            to={href("/m/settings")}
            aria-label={text("إعدادات التسويق", "Marketing settings")}
          >
            <Settings2 size={18} />
          </Link>}
          <MarketingButton
            className="app-btn icon"
            disabled={refreshing}
            aria-label={text("تحديث", "Refresh")}
            onClick={async () => {
              setRefreshing(true);
              try {
                await reload();
              } catch (e) {
                /* loaded keeps a truthful read failure with its awaited retry. */
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw size={17} className={refreshing ? "app-spin" : ""} />
          </MarketingButton>
        </div>
      </header>
      <nav className="app-tabs" aria-label={text("التسويق", "Marketing")}>
        {sections.map(({ key, to, ar: a, en, Icon }, i) => (
          <NavLink
            key={to}
            to={href(accessReady ? tabDestination(WORKSPACE_TABS.find((t) => t.to === to)!, me) : to)}
            className={() => `app-tab ${section?.key === key ? "active" : ""}`}
          >
            <span className="app-tab-number">0{i + 1}</span>
            <Icon size={18} />
            {text(a, en)}
            {count(key) !== null && <span className="app-tab-count">{count(key)}</span>}
          </NavLink>
        ))}
      </nav>
      {section && !location.pathname.startsWith("/m/studio") && <div className="app-project-filter">

        <MarketingSelect label={<>{text("المشروع", "Project")}</>} id="marketing-project" value={project} onChange={(e) => setProject(e.target.value)}><option value="">{text("جميع المشاريع", "All projects")}</option>{data?.projects.map((p) => (
            <option value={p.id} key={p.id}>
              {p.project_name}
            </option>
          ))}</MarketingSelect>
        <span>
          {text(
            "خطّط حسب الحاجة. لا يتطلب إعداداً شهرياً.",
            "Plan as you go. No monthly setup required.",
          )}
        </span>
      </div>}
      <MarketingReadFeedback reads={[loaded]} />
      {!data ? null : (
        <Studio.Provider
          value={{
            instagram,
            currency,
            data,
            ar,
            userId,
            project,
            setProject,
            reload,
            act,
            busy,
            text,
            href,
            projectName: (id) =>
              data.projects.find((p) => p.id === id)?.project_name ??
              text("مشروع غير متاح", "Project unavailable"),
            personName: (id) =>
              id
                ? data.people.find((p) => p.id === id)?.[
                    ar ? "name_ar" : "name_en"
                  ] ||
                  data.people.find((p) => p.id === id)?.email ||
                  text("مستخدم غير متاح", "User unavailable")
                : text("غير مسند", "Unassigned"),
          }}
        >
          <fieldset className="marketing-form-fields" disabled={busy}><Outlet /></fieldset>
        </Studio.Provider>
      )}
    </div>
  );
}

export default function StudioWorkspace(props: Parameters<typeof StudioWorkspaceForActor>[0]) {
  const actor = useAppStore((state) => state.authUid);
  return <StudioWorkspaceForActor key={actor ?? 'signed-out'} {...props} />;
}
