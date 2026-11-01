import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Megaphone,
  PenLine,
  CalendarDays,
  Settings2,
  FolderOpen,
  RefreshCw,
  ArrowUpRight,
  AlertCircle,
  Plus,
} from "lucide-react";
import { useAppStore } from "@/stores/appStore";
import { useCanAccessPage } from "@/hooks/usePermission";
import {
  loadMarketing,
  marketingAction,
  type WorkspaceData,
} from "@/lib/marketingOS/app";
import "./studio.css";
import { loadInstagram, type InstagramConnection } from '@/lib/marketingOS/instagram';

interface StudioContext {
  instagram: InstagramConnection;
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
const Studio = createContext<StudioContext | null>(null);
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
  return <span className={`app-status ${tone}`}>{children}</span>;
}
export function Money({ value }: { value: number | null | undefined }) {
  const { ar } = useStudio();
  return (
    <>
      {value == null
        ? "—"
        : new Intl.NumberFormat(ar ? "ar-SA" : "en-SA", {
            maximumFractionDigits: 0,
          }).format(value)}{" "}
      {value == null ? "" : ar ? "ر.س" : "SAR"}
    </>
  );
}
export function dateText(
  value: string | null | undefined,
  ar: boolean,
  time = false,
) {
  if (!value) return "—";
  return new Date(value).toLocaleString(
    ar ? "ar-SA-u-ca-gregory" : "en-GB",
    time
      ? { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }
      : { dateStyle: "medium", timeZone: "Asia/Riyadh" },
  );
}
export function ErrorNotice({ error }: { error: string | null }) {
  return error ? (
    <div className="app-notice danger" role="alert">
      <AlertCircle size={18} />
      <span>{error}</span>
    </div>
  ) : null;
}
export function PlusButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button className="app-btn primary" onClick={onClick}>
      <Plus size={17} />
      {children}
    </button>
  );
}

export default function StudioWorkspace() {
  const ar = useAppStore((s) => s.language) === "ar";
  const userId = useAppStore((s) => s.currentUserId);
  const location = useLocation();
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [instagram,setInstagram]=useState<InstagramConnection>({ready:false,connected:false,handle:''});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [project, setProject] = useState(
    () => new URLSearchParams(location.search).get("project") ?? "",
  );
  const text = (a: string, e: string) => (ar ? a : e);
  async function reload() {
    setInstagram(await loadInstagram());
    const next = await loadMarketing();
    setData(next);
    setError(null);
  }
  useEffect(() => {
    let active = true;
    loadInstagram().then(connection=>{if(active)setInstagram(connection);return loadMarketing();})
      .then((d) => {
        if (active) {
          setData(d);
          setError(null);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  async function act<T = { id?: string }>(
    action: string,
    payload: Record<string, unknown>,
  ) {
    setBusy(true);
    try {
      const result = await marketingAction<T>(action, payload);
      await reload();
      return result;
    } finally {
      setBusy(false);
    }
  }
  const href = (path: string) =>
    project
      ? `${path}${path.includes("?") ? "&" : "?"}project=${project}`
      : path;
  const canCampaigns = useCanAccessPage("marketing_campaigns");
  const canContent = useCanAccessPage("marketing_content");
  const canPublishing = useCanAccessPage("marketing_publishing");
  const open: Record<string, boolean> = { marketing_campaigns: canCampaigns, marketing_content: canContent, marketing_publishing: canPublishing };
  const tabs = [
    { to: "/m/campaigns", page: "marketing_campaigns", ar: "الحملات", en: "Campaigns", Icon: Megaphone },
    {
      to: "/m/content",
      page: "marketing_content",
      ar: "المحتوى والمهام",
      en: "Content & Tasks",
      Icon: PenLine,
    },
    {
      to: "/m/publishing",
      page: "marketing_publishing",
      ar: "النشر العضوي",
      en: "Organic Publishing",
      Icon: CalendarDays,
    },
  ];
  const onContent =
    location.pathname.startsWith("/m/my-work") ||
    location.pathname.startsWith("/m/content");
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
              "من فكرة المشروع إلى محتوى معتمد، ثم إلى الجمهور.",
              "From a project idea to approved creative, then to your audience.",
            )}
          </p>
        </div>
        <div className="app-header-actions">
          <Link className="app-btn" to="/files/library?view=marketing">
            <FolderOpen size={16} />
            {text("الملفات", "Files")}
          </Link>
          <Link
            className="app-btn icon"
            to={href("/m/settings")}
            aria-label={text("إعدادات التسويق", "Marketing settings")}
          >
            <Settings2 size={18} />
          </Link>
          <button
            className="app-btn icon"
            disabled={refreshing}
            aria-label={text("تحديث", "Refresh")}
            onClick={async () => {
              setRefreshing(true);
              try {
                await reload();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw size={17} className={refreshing ? "app-spin" : ""} />
          </button>
        </div>
      </header>
      <nav className="app-tabs" aria-label={text("التسويق", "Marketing")}>
        {tabs.map(({ to, page, ar: a, en, Icon }, i) => open[page] && (
          <NavLink
            key={to}
            to={href(to)}
            className={({ isActive }) =>
              `app-tab ${isActive || (i === 1 && onContent) ? "active" : ""}`
            }
          >
            <span className="app-tab-number">0{i + 1}</span>
            <Icon size={18} />
            {text(a, en)}
            <span className="app-tab-count">
              {data
                ? i === 0
                  ? data.campaigns.length
                  : i === 1
                    ? data.content.length
                    : data.publications.filter((p) => p.status !== "cancelled")
                        .length
                : "—"}
            </span>
          </NavLink>
        ))}
      </nav>
      <div className="app-project-filter">
        <label htmlFor="marketing-project">{text("المشروع", "Project")}</label>
        <select
          id="marketing-project"
          value={project}
          onChange={(e) => setProject(e.target.value)}
        >
          <option value="">{text("جميع المشاريع", "All projects")}</option>
          {data?.projects.map((p) => (
            <option value={p.id} key={p.id}>
              {p.project_name}
            </option>
          ))}
        </select>
        <span>
          {text(
            "خطّط حسب الحاجة. لا يتطلب إعداداً شهرياً.",
            "Plan as you go. No monthly setup required.",
          )}
        </span>
      </div>
      <ErrorNotice error={error} />
      {!data && !error ? (
        <div className="app-loading" role="status">
          {text(
            "جارٍ تحميل مساحة التسويق…",
            "Loading your marketing workspace…",
          )}
        </div>
      ) : !data ? (
        <button
          className="app-btn"
          onClick={() => void reload().catch((e) => setError(e.message))}
        >
          {text("إعادة المحاولة", "Try again")}
        </button>
      ) : (
        <Studio.Provider
          value={{
            instagram,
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
          <Outlet />
        </Studio.Provider>
      )}
    </div>
  );
}
