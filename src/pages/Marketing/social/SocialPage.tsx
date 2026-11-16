import { useCallback, useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { CheckCircle2, ExternalLink, RefreshCw } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { loadChannels, metaResultsStatus, refreshMetaResults, refreshSocialResults, type ChannelsView, type MetaReadError, type MetaRefreshResult, type SocialPlatform } from "@/lib/marketingOS/instagram";
import { supabase } from "@/lib/supabase";
import { useCanAccessPage } from "@/hooks/usePermission";
import { accountsIntro, routeBadge, routeReasonText, routeText, routesFor } from "@/lib/marketingOS/publishRoutes";
import { ErrorNotice, Status, StudioEmpty, dateText, useStudio } from "../StudioWorkspace";
import { useOptionalWorkspace } from "../workspace/context";
import "./publishRoutes.css";

const PLATFORM: Record<SocialPlatform, { name: [string, string]; supports: [string, string] }> = {
  instagram: { name: ["إنستغرام", "Instagram"], supports: ["الفيد، الكاروسيل، الريلز والستوري", "Feed, carousel, Reels and Stories"] },
  tiktok: { name: ["تيك توك", "TikTok"], supports: ["الفيديو والصور", "Video and images"] },
  snapchat: { name: ["سناب شات", "Snapchat"], supports: ["ستوري بملف واحد", "A single-file Story"] },
  facebook: { name: ["فيسبوك", "Facebook"], supports: ["منشورات الصفحة والريلز والستوري", "Page posts, Reels and Stories"] },
  linkedin: { name: ["لينكدإن", "LinkedIn"], supports: ["منشورات صفحة الشركة", "Company Page posts"] },
  x: { name: ["إكس", "X"], supports: ["منشور بنص وصور أو فيديو", "A post with text and images or a video"] },
};

export const platformName = (p: string, ar: boolean) => {
  const known = PLATFORM[p as SocialPlatform];
  return known ? known.name[ar ? 0 : 1] : p;
};

/** The four views of the Social section. Posts and the calendar are the production screens. */
export function SocialNav() {
  const s = useStudio();
  const canResults = useHas("marketing", "performance.view");
  // The marketing workspace draws the section's links itself.
  const inWorkspace = useOptionalWorkspace();
  if (inWorkspace) return null;
  const items: [string, string][] = [
    ["/m/social", s.text("الحسابات", "Accounts")],
    ["/m/publishing", s.text("التقويم", "Calendar")],
    ["/m/content", s.text("المنشورات", "Posts")],
    ...(canResults ? [["/m/social/results", s.text("النتائج", "Results")] as [string, string]] : []),
  ];
  return (
    <nav className="sec-nav" aria-label={s.text("أقسام السوشال", "Social sections")}>
      {items.map(([to, label]) => <NavLink key={to} end to={s.href(to)} className={({ isActive }) => (isActive ? "on" : "")}>{label}</NavLink>)}
    </nav>
  );
}

/** What a person does when the company's social link is not usable. */
function nextStep(view: ChannelsView, s: ReturnType<typeof useStudio>): string {
  // Customers read this: what to do, in their words. The support team sets up and links the accounts.
  if (view.team === "not_configured") return s.text("الربط بحسابات التواصل لم يُجهَّز لشركتك بعد. يجهّزه فريق الدعم لك. التخطيط والمراجعة يعملان من الآن.", "Posting to social accounts is not set up for your company yet. The support team sets it up for you. Planning and review work already.");
  if (view.team === "mismatch") return s.text("إعداد الربط لا يطابق شركتك، فلن يُنشر شيء. تواصل مع فريق الدعم.", "The social setup does not match your company, so nothing is posted. Contact the support team.");
  if (view.team === "unreachable") return s.text("خدمة الربط لا تستجيب الآن. أعد المحاولة بعد قليل.", "The social link service is not responding. Try again shortly.");
  return s.text("حسابك على هذه المنصة غير مربوط بعد. يربطه فريق الدعم مع شركتك، ثم اضغط «تحديث الحالة».", "Your account on this platform is not linked yet. The support team links it with your company; then press Refresh status.");
}

/** Reasons a person fixes on the Connected accounts page (/m/connections). */
export const CONNECT_REASONS = new Set(["connect_account", "several_accounts", "reconnect_tiktok", "reconnect_meta"]);
/** Said instead of the Connections link to someone whose role does not open that page (WF-3). */
export const CONNECTIONS_HOLDER: [string, string] = ["يربطها من يملك صلاحية إدارة الحسابات المتصلة.", "Someone with permission to manage Connections links it."];

/**
 * Connected accounts: all six platforms the app posts to, each with the route its posts take or why
 * it cannot post yet (B1, the same routes the schedule pop-up offers), and what to do next.
 */
export function SocialAccounts({ load = loadChannels }: { load?: () => Promise<ChannelsView> }) {
  const s = useStudio();
  const [view, setView] = useState<ChannelsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reloadStudio = s.reload;
  const refresh = useCallback(async (routesToo = false) => {
    setBusy(true);
    try {
      const [next] = await Promise.all([load(), routesToo ? reloadStudio() : Promise.resolve()]);
      setView(next); setError(null);
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, [load, reloadStudio]);
  useEffect(() => { void refresh(); }, [refresh]);
  const routes = routesFor(s.instagram.routes, Boolean(s.instagram.error));
  const canOpenConnections = useCanAccessPage("marketing_connections");
  // The company's link to the partner service is not usable, or publishing is off: said once (WF-4).
  // While the status is still loading the cards hold back the publishing-off line too, so nothing flashes (UI-D1).
  const pageNotice = !view ? null
    : view.team !== "ok" ? nextStep(view, s)
      : !view.activated ? s.text("النشر التلقائي غير مفعّل لهذه الشركة بعد. يفعّله فريق الدعم؛ يمكنك تخطيط المنشورات في التقويم، ولن يُرسل شيء.", "Automatic publishing is not switched on for this company yet. The support team switches it on; you can plan posts on the calendar, and nothing is sent.")
        : null;
  return (
    <>
      <div className="app-section-head">
        <div>
          <h2>{s.text("الحسابات المرتبطة", "Connected accounts")}</h2>
          <p>{accountsIntro(s.ar)}</p>
        </div>
        <button className="app-btn" disabled={busy} onClick={() => void refresh(true)}>
          <RefreshCw size={15} className={busy ? "app-spin" : ""} />
          {s.text("تحديث الحالة", "Refresh status")}
        </button>
      </div>
      <SocialNav />
      <ErrorNotice error={error} />
      {/* One notice for the whole page when nothing can be posted yet; the cards then keep their badge only. */}
      {pageNotice && <div className="app-notice" role="status">{pageNotice}</div>}
      {!view && !error && <div className="app-loading" role="status">{s.text("جارٍ فحص الحسابات…", "Checking the accounts…")}</div>}
      <div className="app-grid cards" role="list" aria-label={s.text("المنصات", "Platforms")}>
        {routes.map((r) => {
          const channel = view?.channels.find((c) => c.platform === r.platform);
          const handle = r.handle ?? channel?.handle ?? null;
          return (
            <article className="app-card" key={r.platform} role="listitem" data-platform={r.platform}>
              <div className="app-card-top">
                <strong>{PLATFORM[r.platform].name[s.ar ? 0 : 1]}</strong>
                <Status tone={r.route ? "success" : "attention"}>{routeBadge(r.route, s.ar)}</Status>
              </div>
              <p className="app-muted">{PLATFORM[r.platform].supports[s.ar ? 0 : 1]}</p>
              {handle && <p dir="ltr" className="sec-handle">@{handle}</p>}
              {r.route
                ? <p className="social-account__line"><CheckCircle2 size={16} aria-hidden="true" /><span>{routeText(r.platform, r.route, s.ar)}</span></p>
                : !((pageNotice || !view) && r.reason === "publishing_off") && <p className="social-account__line"><span>{routeReasonText(r.platform, r.reason, s.ar)}</span></p>}
              {!r.route && CONNECT_REASONS.has(r.reason ?? "") && (canOpenConnections
                ? <Link className="app-btn" to={s.href("/m/connections")}>{s.text("فتح الحسابات المتصلة", "Open Connections")}</Link>
                : <p className="social-account__line"><span>{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</span></p>)}
            </article>
          );
        })}
      </div>
      {/* TikTokPostingScreen mounts in the schedule flow (StudioPublishing), where its choices travel with the post. */}
    </>
  );
}

export interface ResultPost {
  publication_id: string; content_id: string; title: string; platform: string; placement: string | null; published_at: string; external_url: string | null;
  views: number | null; engagement: number | null; likes: number | null; comments: number | null; saves: number | null; measured_at: string | null;
  reach: number | null; shares: number | null; clicks: number | null; source: string | null;
  read_state: "ok" | "no_data" | "error" | null; read_error: MetaReadError | null; read_at: string | null; meta_in_house: boolean;
}
export interface SocialResultsApi {
  load(): Promise<{ posts: ResultPost[] }>;
  refresh(): Promise<{ checked: number; updated: number }>;
  capability(): Promise<{ enabled: boolean }>;
  refreshMeta(): Promise<MetaRefreshResult>;
}
const liveResults: SocialResultsApi = {
  load: async () => {
    if (!supabase) throw new Error("Backend is not configured.");
    const { data, error } = await supabase.rpc("app_social_results", { p_from: null, p_to: null });
    if (error) throw new Error(error.message);
    return data as { posts: ResultPost[] };
  },
  refresh: refreshSocialResults,
  capability: metaResultsStatus,
  refreshMeta: refreshMetaResults,
};

export function metaReadErrorText(error: MetaReadError | null, ar: boolean): string {
  const text = (a: string, e: string) => ar ? a : e;
  const code = error?.code ? text(` (رمز ميتا ${error.code})`, ` (Meta code ${error.code})`) : "";
  if (error?.kind === "expired") return text("انتهى ربط حساب ميتا، أعد الربط من الحسابات المتصلة", "The Meta account connection has expired. Reconnect it in Connected accounts.");
  if (error?.kind === "permission") return text("ميتا لا تسمح بقراءة نتائج هذا المنشور: صلاحية الإحصاءات غير ممنوحة", "Meta does not allow this post's results to be read: the insights permission has not been granted.") + code;
  if (error?.kind === "rate_limit") return text("ميتا طلبت التمهّل، أعد المحاولة بعد قليل", "Meta asked us to slow down. Try again shortly.") + code;
  if (error?.kind === "story_viewers") return text("عدد المشاهدين أقل من أن تعرض ميتا أرقامه", "There are too few viewers for Meta to show this Story's numbers.") + code;
  return text("تعذّرت قراءة الأرقام من ميتا", "The numbers could not be read from Meta.") + code;
}

function noMetaDataYet(post: ResultPost): boolean {
  if (!post.meta_in_house) return false;
  if (post.read_state === "no_data") return true;
  return !post.measured_at && !post.read_state && Date.now() - Date.parse(post.published_at) <= 48 * 60 * 60 * 1000;
}

function resultTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

/** Published posts with their newest numbers. A missing number stays a dash, never a zero. */
export function SocialResults({ api = liveResults }: { api?: SocialResultsApi }) {
  const s = useStudio();
  const canRefreshMeta = useHas("marketing", "performance.refresh_platform");
  const [posts, setPosts] = useState<ResultPost[] | null>(null);
  const [metaEnabled, setMetaEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [bundleBusy, setBundleBusy] = useState(false);
  const [metaBusy, setMetaBusy] = useState(false);
  const busy = bundleBusy || metaBusy;
  const load = useCallback(async (keepError = false) => {
    try {
      const [result, capability] = await Promise.all([api.load(), api.capability().catch(() => ({ enabled: false }))]);
      setPosts(result.posts); setMetaEnabled(capability.enabled);
      if (!keepError) setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  async function refresh() {
    setBundleBusy(true); setNote(""); setError(null);
    try {
      const r = await api.refresh();
      setNote(s.text(`فُحص ${r.checked} وحُدّث ${r.updated}.`, `Checked ${r.checked}, updated ${r.updated}.`));
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBundleBusy(false); }
  }
  async function refreshMeta() {
    setMetaBusy(true); setNote(""); setError(null);
    try {
      const r = await api.refreshMeta();
      if (r.outcome === "disabled") { setMetaEnabled(false); return; }
      setNote(s.text(
        `فُحص ${r.checked} منشوراً في ميتا: حُدّث ${r.updated}، بلا أرقام ${r.noData}، وتعذّر ${r.errors}.`,
        `Checked ${r.checked} Meta posts: ${r.updated} updated, ${r.noData} with no data, ${r.errors} failed.`,
      ));
      if (r.stopped) setError(metaReadErrorText(r.error ?? { kind: "rate_limit", code: null, message: "" }, s.ar));
      else if (r.errors) setError(s.text("تعذّرت قراءة بعض النتائج من ميتا؛ السبب موضح بجانب كل منشور.", "Some Meta results could not be read. The reason is shown beside each post."));
      await load(true);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setMetaBusy(false); }
  }
  const n = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("en-US").format(v));
  const hasReach = posts?.some(p => p.reach !== null) ?? false;
  const hasShares = posts?.some(p => p.shares !== null) ?? false;
  const hasClicks = posts?.some(p => p.clicks !== null) ?? false;
  const head = [s.text("المنشور", "Post"), s.text("المنصة", "Platform"), s.text("نُشر", "Published"), s.text("المشاهدات", "Views"), s.text("التفاعل", "Engagement"), s.text("الإعجابات", "Likes")];
  const labels = {
    comments: s.text("التعليقات", "Comments"), saves: s.text("الحفظ", "Saves"),
    reach: s.text("الوصول", "Reach"), shares: s.text("المشاركات", "Shares"), clicks: s.text("النقرات", "Clicks"),
  };
  return (
    <>
      <div className="app-section-head">
        <div>
          <h2>{s.text("النتائج", "Results")}</h2>
          <p>{s.text("المنشورات المنشورة في آخر 30 يوماً وأرقامها.", "Posts published in the last 30 days, with their numbers.")}</p>
        </div>
        <div className="app-actions">
          <button className="app-btn" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={15} className={bundleBusy ? "app-spin" : ""} />
            {s.text("تحديث الأرقام", "Update numbers")}
          </button>
          {metaEnabled && canRefreshMeta && <button className="app-btn" disabled={busy} onClick={() => void refreshMeta()}>
            <RefreshCw size={15} className={metaBusy ? "app-spin" : ""} />
            {s.text("تحديث من ميتا", "Update from Meta")}
          </button>}
        </div>
      </div>
      <SocialNav />
      <ErrorNotice error={error} />
      {metaBusy && <div className="app-notice" role="status">{s.text("جارٍ قراءة الأرقام من ميتا…", "Reading numbers from Meta…")}</div>}
      {note && <div className="app-notice" role="status">{note}</div>}
      {posts?.length ? (
        <div className="app-table-wrap pa-table-wrap">
          <table className="app-table pa-table">
            <thead><tr>
              {head.map(h => <th key={h}>{h}</th>)}
              <th>{labels.comments}</th><th>{labels.saves}</th>
              {hasReach && <th>{labels.reach}</th>}{hasShares && <th>{labels.shares}</th>}{hasClicks && <th>{labels.clicks}</th>}
            </tr></thead>
            <tbody>
              {posts.map((p) => (
                <tr key={p.publication_id}>
                  <td className="app-title-cell" data-label={head[0]}>
                    {p.external_url
                      ? <a href={p.external_url} target="_blank" rel="noopener noreferrer">{p.title} <ExternalLink size={12} /></a>
                      : <strong>{p.title}</strong>}
                    {p.measured_at && <div className="app-muted">
                      {s.text("الأرقام حتى", "Numbers as of")} <time dateTime={p.measured_at} dir="ltr">{resultTime(p.measured_at)}</time>
                      {" · "}{p.source === "meta" ? s.text("ميتا", "Meta") : p.source === "api" ? "bundle" : s.text("يدوي", "Manual")}
                    </div>}
                    {!p.measured_at && p.read_at && <div className="app-muted">
                      {s.text("آخر قراءة من ميتا", "Last Meta read")} <time dateTime={p.read_at} dir="ltr">{resultTime(p.read_at)}</time>
                    </div>}
                    {p.read_state === "error" && <div className="app-notice danger" role="alert">{metaReadErrorText(p.read_error, s.ar)}</div>}
                    {p.read_state !== "error" && noMetaDataYet(p) && <div className="app-muted" role="status">{s.text("لا أرقام بعد؛ قد تتأخر ميتا حتى 48 ساعة", "No numbers yet; Meta can take up to 48 hours.")}</div>}
                  </td>
                  <td data-label={head[1]}>{platformName(p.platform, s.ar)}</td>
                  <td data-label={head[2]}>{dateText(p.published_at, s.ar)}</td>
                  <td data-label={head[3]}>{n(p.views)}</td>
                  <td data-label={head[4]}>{n(p.engagement)}</td>
                  <td data-label={head[5]}>{n(p.likes)}</td>
                  <td data-label={labels.comments}>{n(p.comments)}</td>
                  <td data-label={labels.saves}>{n(p.saves)}</td>
                  {hasReach && <td data-label={labels.reach}>{n(p.reach)}</td>}
                  {hasShares && <td data-label={labels.shares}>{n(p.shares)}</td>}
                  {hasClicks && <td data-label={labels.clicks}>{n(p.clicks)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : posts ? (
        <StudioEmpty icon="calendar" title={s.text("لا منشورات منشورة في هذه الفترة", "No published posts in this period")} description={s.text("تظهر هنا نتائج كل منشور بعد نشره.", "Each post's results appear here after it is published.")} />
      ) : !error ? <div className="app-loading" role="status">{s.text("جارٍ التحميل…", "Loading…")}</div> : null}
    </>
  );
}
