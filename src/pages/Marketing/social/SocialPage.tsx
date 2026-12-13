import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { CheckCircle2, ExternalLink, MessageSquare, RefreshCw } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { loadChannels, metaResultsStatus, refreshMetaResults, refreshSocialResults, type ChannelsView, type MetaReadError, type MetaRefreshResult, type SocialPlatform } from "@/lib/marketingOS/instagram";
import { supabase } from "@/lib/supabase";
import { useCanAccessPage } from "@/hooks/usePermission";
import { accountsIntro, routeBadge, routeReasonText, routeText, routesFor } from "@/lib/marketingOS/publishRoutes";
import { ErrorNotice, StudioEmpty, dateText, useStudio } from "../StudioWorkspace";
import { MarketingPageHead } from "../MarketingPageHead";
import { PlatformCard, PlatformCardGrid } from "../connections/PlatformCard";
import { useOptionalWorkspace } from "../workspace/context";
import { accountName } from "./accountName";
import { LinkedInComments } from "./LinkedInComments";
import "./publishRoutes.css";
import "./socialAccounts.css";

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
  if (view.team === "not_configured") return s.text("النشر على حسابات التواصل لم يُجهَّز لشركتك بعد. يجهّزه فريق الدعم لك. التخطيط والمراجعة يعملان من الآن.", "Posting to social accounts is not set up for your company yet. The support team sets it up for you. Planning and review work already.");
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
  // Nothing can be posted at all: the company's link to the partner service is not usable, or publishing is off. Said once
  // (WF-4). When one platform posts, by any route, the page says nothing of the kind: each card tells its own state.
  // While the status is still loading the cards hold back the publishing-off line too, so nothing flashes (UI-D1).
  const pageNotice = !view || routes.some((r) => r.route) ? null
    : view.team !== "ok" ? nextStep(view, s)
      : !view.activated ? s.text("النشر التلقائي غير مفعّل لهذه الشركة بعد. يفعّله فريق الدعم؛ يمكنك تخطيط المنشورات في التقويم، ولن يُرسل شيء.", "Automatic publishing is not switched on for this company yet. The support team switches it on; you can plan posts on the calendar, and nothing is sent.")
        : null;
  return (
    <>
      <div className="social-accounts__head">
        <MarketingPageHead
          title={s.text("الحسابات المرتبطة", "Connected accounts")}
          help={<p>{accountsIntro(s.ar)}</p>}
          secondary={{ label: s.text("تحديث الحالة", "Refresh status"), busy, onClick: () => { void refresh(true); } }}
        />
      </div>
      <SocialNav />
      <div className="social-accounts__error"><ErrorNotice error={error} /></div>
      {/* One notice for the whole page when nothing can be posted yet; the cards then keep their badge only. */}
      {pageNotice && <div className="app-notice social-accounts__notice" role="status">{pageNotice}</div>}
      {!view && !error && <div className="social-accounts__loading" role="status">{s.text("جارٍ فحص الحسابات…", "Checking the accounts…")}</div>}
      <PlatformCardGrid label={s.text("المنصات", "Platforms")}>
        {routes.map((r) => {
          const channel = view?.channels.find((c) => c.platform === r.platform);
          const known = r.handle ?? channel?.handle ?? null;
          const name = accountName(r.platform, known);
          const held = (pageNotice || !view) && r.reason === "publishing_off";
          return (
            <PlatformCard
              key={r.platform}
              platform={r.platform}
              headingLevel={3}
              name={PLATFORM[r.platform].name[s.ar ? 0 : 1]}
              subtitle={PLATFORM[r.platform].supports[s.ar ? 0 : 1]}
              status={{ label: routeBadge(r.route, s.ar), tone: r.route ? "success" : "sand" }}
              account={r.route && name ? name : undefined}
              line={known && (name ? !r.route && <bdi dir="auto">{name}</bdi> : s.text("لم يُقرأ اسم الحساب بعد", "Name not read yet"))}
              note={r.route
                ? <p className="social-account__line"><CheckCircle2 size={16} aria-hidden="true" /><span>{routeText(r.platform, r.route, s.ar)}</span></p>
                : !held && <p className="social-account__line"><span>{routeReasonText(r.platform, r.reason, s.ar)}</span></p>}
              action={!r.route && CONNECT_REASONS.has(r.reason ?? "") && (canOpenConnections
                ? <Link className="standard-button standard-button--secondary" to={s.href("/m/connections")}>{s.text("فتح الحسابات المتصلة", "Open Connections")}</Link>
                : <p className="social-account__line"><span>{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</span></p>)}
            />
          );
        })}
      </PlatformCardGrid>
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
  capability(): Promise<{ enabled: boolean; facebook?: boolean }>;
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
  if (error?.kind === "expired") return text("انتهى ربط حساب ميتا. أعد ربطه.", "The Meta account connection has expired. Reconnect it.");
  if (error?.kind === "permission") return text("ميتا لا تسمح بقراءة نتائج هذا المنشور: صلاحية الإحصاءات غير ممنوحة", "Meta does not allow this post's results to be read: the insights permission has not been granted.");
  if (error?.kind === "rate_limit") return text("ميتا طلبت التمهّل، أعد المحاولة بعد قليل", "Meta asked us to slow down. Try again shortly.");
  if (error?.kind === "story_viewers") return text("عدد المشاهدين أقل من أن تعرض ميتا أرقامه", "There are too few viewers for Meta to show this Story's numbers.");
  return text("تعذّرت قراءة الأرقام من ميتا", "The numbers could not be read from Meta.");
}

export function resultPostCount(count: number, ar: boolean): string {
  if (!ar) return `${count} ${count === 1 ? "post" : "posts"}`;
  if (count === 1) return "منشور واحد";
  if (count === 2) return "منشورين";
  if (count >= 3 && count <= 10) return `${count} منشورات`;
  return `${count} منشوراً`;
}

export function combinedRefreshNote(automatic: { checked: number; updated: number } | null, meta: MetaRefreshResult | null, ar: boolean): string {
  const metaUpdated = meta?.outcome === "ok" ? meta.updated : null;
  if (!automatic && metaUpdated === null) return "";
  const updated = (automatic?.updated ?? 0) + (metaUpdated ?? 0);
  const sources = automatic && metaUpdated !== null
    ? ar ? ` (ميتا ${metaUpdated}، النشر التلقائي ${automatic.updated})` : ` (Meta ${metaUpdated}, automatic publishing ${automatic.updated})`
    : "";
  return ar
    ? `حُدّثت أرقام ${resultPostCount(updated, true)}${sources}.`
    : `Updated ${resultPostCount(updated, false)}${sources}.`;
}

function isolatedNumbers(value: string) {
  return value.split(/(\d+)/).map((part, index) => /^\d+$/.test(part) ? <bdi key={index}>{part}</bdi> : part);
}

function noMetaDataYet(post: ResultPost): boolean {
  if (!post.meta_in_house) return false;
  if (post.read_state === "no_data") return true;
  return !post.measured_at && !post.read_state && Date.now() - Date.parse(post.published_at) <= 48 * 60 * 60 * 1000;
}

function errorStatus(error: unknown): number | null {
  return error !== null && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : null;
}

/** Published posts with their newest numbers. A missing number stays a dash, never a zero. */
export function SocialResults({ api = liveResults }: { api?: SocialResultsApi }) {
  const s = useStudio();
  const canOpenConnections = useCanAccessPage("marketing_connections");
  const [posts, setPosts] = useState<ResultPost[] | null>(null);
  const [metaEnabled, setMetaEnabled] = useState(false);
  // Facebook Page post numbers have their own switch (they need read_insights); while it is off none are promised.
  const [facebookResults, setFacebookResults] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAction, setRetryAction] = useState<"load" | "refresh" | null>(null);
  const [publishingAccountsNeeded, setPublishingAccountsNeeded] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState<string | null>(null);
  const canReadComments = useHas("marketing", "performance.comments");
  const canOpenComments = canReadComments && routesFor(s.instagram.routes, Boolean(s.instagram.error)).some(route => route.platform === "linkedin" && route.inHouseOn);
  const load = useCallback(async (keepError = false) => {
    try {
      const [result, capability] = await Promise.all([api.load(), api.capability().catch(() => ({ enabled: false, facebook: false }))]);
      setPosts(result.posts); setMetaEnabled(capability.enabled); setFacebookResults(capability.enabled && capability.facebook === true);
      if (!keepError) { setError(null); setRetryAction(null); setPublishingAccountsNeeded(false); }
    } catch {
      setError(s.text("تعذّر تحميل النتائج. أعد المحاولة.", "The results could not be loaded. Try again."));
      setRetryAction("load");
    }
  }, [api, s.ar]);
  useEffect(() => { void load(); }, [load]);
  async function refresh() {
    setBusy(true); setNote(""); setError(null); setRetryAction(null); setPublishingAccountsNeeded(false);
    const metaRequested = metaEnabled;
    try {
      const [automaticOutcome, metaOutcome] = await Promise.allSettled([
        Promise.resolve().then(() => api.refresh()),
        Promise.resolve().then(() => metaRequested ? api.refreshMeta() : null),
      ] as const);
      const automatic = automaticOutcome.status === "fulfilled" ? automaticOutcome.value : null;
      const meta = metaOutcome.status === "fulfilled" ? metaOutcome.value : null;
      const metaRan = meta?.outcome === "ok";
      const automatic409 = automaticOutcome.status === "rejected" && errorStatus(automaticOutcome.reason) === 409;
      const needsPublishingAccounts = automatic409 && (!metaRequested || meta?.outcome === "disabled");
      const skipAutomatic = metaRan && automatic409;
      const failed = (automaticOutcome.status === "rejected" && !skipAutomatic && !needsPublishingAccounts) || (metaRequested && metaOutcome.status === "rejected");
      if (meta?.outcome === "disabled") { setMetaEnabled(false); setFacebookResults(false); }
      if (automatic || metaRan) setNote(combinedRefreshNote(automatic, meta, s.ar));
      if (needsPublishingAccounts) {
        setPublishingAccountsNeeded(true);
      } else if (failed) {
        setError(s.text("تعذّر تحديث الأرقام. أعد المحاولة.", "The numbers could not be updated. Try again."));
        setRetryAction("refresh");
      } else if (metaRan && meta.stopped) {
        setError(metaReadErrorText(meta.error ?? { kind: "rate_limit", code: null, message: "" }, s.ar));
        setRetryAction("refresh");
      } else if (metaRan && meta.errors) {
        setError(s.text("تعذّرت قراءة بعض النتائج من ميتا؛ السبب موضح بجانب كل منشور.", "Some Meta results could not be read. The reason is shown beside each post."));
        setRetryAction("refresh");
      }
      await load(true);
    } catch {
      setPublishingAccountsNeeded(false);
      setError(s.text("تعذّر تحديث الأرقام. أعد المحاولة.", "The numbers could not be updated. Try again."));
      setRetryAction("refresh");
    } finally { setBusy(false); }
  }
  const n = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("en-US").format(v));
  const likes = s.text("الإعجابات", "Likes");
  const hasFacebook = facebookResults && posts?.some(p => p.platform === "facebook") === true;
  const metaColumns = metaEnabled ? facebookResults ? 5 : 4 : 0;
  const labels = {
    comments: s.text("التعليقات", "Comments"), saves: s.text("الحفظ", "Saves"),
    reach: s.text("الوصول", "Reach"), shares: s.text("المشاركات", "Shares"), clicks: s.text("النقرات", "Clicks"),
    facebookLikes: s.text("الإعجابات والتفاعلات", "Likes / reactions"),
  };
  const head = [s.text("المنشور", "Post"), s.text("المنصة", "Platform"), s.text("نُشر", "Published"), s.text("المشاهدات", "Views"), s.text("التفاعل", "Engagement"), hasFacebook ? labels.facebookLikes : likes];
  return (
    <>
      <div className="app-section-head">
        <div>
          <h2>{s.text("النتائج", "Results")}</h2>
          <p>{s.text("المنشورات المنشورة في آخر 30 يوماً وأرقامها.", "Posts published in the last 30 days, with their numbers.")}</p>
        </div>
        <div className="app-actions">
          <button className="app-btn" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={15} className={busy ? "app-spin" : ""} />
            {s.text("تحديث الأرقام", "Update numbers")}
          </button>
        </div>
      </div>
      <SocialNav />
      {publishingAccountsNeeded ? <div className="app-notice danger" role="alert">
        {canOpenConnections
          ? <span>{s.text("اربط حسابات النشر أولاً من ", "Connect your publishing accounts first in ")}<Link to={s.href("/m/connections")}>{s.text("الحسابات المتصلة", "Connected accounts")}</Link>.</span>
          : <><span>{s.text("اربط حسابات النشر أولاً من الحسابات المتصلة.", "Connect your publishing accounts first in Connected accounts.")} </span><span>{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</span></>}
      </div> : <ErrorNotice error={error} />}
      {error && retryAction && <button className="app-btn" disabled={busy} onClick={() => void (retryAction === "load" ? load() : refresh())}>
        {s.text("إعادة المحاولة", "Try again")}
      </button>}
      {note && <div className="app-notice" role="status">{isolatedNumbers(note)}</div>}
      {posts?.length ? (
        <div>
          {hasFacebook && <p className="app-muted">{s.text(
            "في منشورات صفحة فيسبوك، يبقى «التفاعل» «—» لأن ميتا لا توفر رقماً واحداً للتفاعل. تعرض خانة «الإعجابات والتفاعلات» التفاعلات المتاحة.",
            "For Facebook Page posts, Engagement is “—” because Meta provides no single engagement number. Likes / reactions shows the available reactions.",
          )}</p>}
          <div className="app-table-wrap pa-table-wrap">
            <table className="app-table pa-table social-results-table">
              <thead><tr>
                {head.map(h => <th key={h}>{h}</th>)}
                {metaEnabled && <><th>{labels.comments}</th><th>{labels.saves}</th><th>{labels.reach}</th><th>{labels.shares}</th>{facebookResults && <th>{labels.clicks}</th>}</>}
              </tr></thead>
              <tbody>
                {posts.map((p) => {
                  const storyViewers = p.read_error?.kind === "story_viewers";
                  const connectionNeeded = p.read_error?.kind === "expired" || p.read_error?.kind === "permission";
                  const panelId = `linkedin-comments-${p.publication_id}`;
                  const showComments = p.platform === "linkedin" && canOpenComments;
                  const metaReads = metaEnabled && (p.platform !== "facebook" || facebookResults);
                  return <Fragment key={p.publication_id}><tr>
                    <td className="app-title-cell" data-label={head[0]}>
                      {p.external_url
                        ? <a href={p.external_url} target="_blank" rel="noopener noreferrer">{p.title} <ExternalLink size={12} /></a>
                        : <strong>{p.title}</strong>}
                      {showComments && (
                        <button type="button" className="app-btn linkedin-comments-button" aria-expanded={commentsOpen === p.publication_id} aria-controls={panelId} onClick={() => setCommentsOpen(open => open === p.publication_id ? null : p.publication_id)}>
                          <MessageSquare size={16} aria-hidden="true" /> {s.text("عرض التعليقات", "Show comments")}
                        </button>
                      )}
                      {metaEnabled && p.measured_at && <div className="app-muted">
                        {s.text("الأرقام حتى", "Numbers as of")} <time dateTime={p.measured_at}>{dateText(p.measured_at, s.ar, true)}</time>
                        {" · "}{p.source === "meta" ? s.text("ميتا", "Meta") : p.source === "api" ? s.text("النشر التلقائي", "Automatic publishing") : s.text("يدوي", "Manual")}
                      </div>}
                      {metaReads && !p.measured_at && p.read_at && <div className="app-muted">
                        {s.text("آخر قراءة من ميتا", "Last Meta read")} <time dateTime={p.read_at}>{dateText(p.read_at, s.ar, true)}</time>
                      </div>}
                      {metaReads && p.read_state === "error" && <div
                        className={storyViewers ? "app-muted" : "app-notice danger"}
                        title={p.read_error?.code ? s.text(`رمز ميتا ${p.read_error.code}`, `Meta code ${p.read_error.code}`) : undefined}
                      >
                        {metaReadErrorText(p.read_error, s.ar)}{connectionNeeded && " "}
                        {connectionNeeded && (canOpenConnections
                          ? <Link to={s.href("/m/connections")}>{s.text("الحسابات المتصلة", "Connections")}</Link>
                          : <span>{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</span>)}
                      </div>}
                      {metaReads && p.read_state !== "error" && noMetaDataYet(p) && <div className="app-muted">{s.text("لا أرقام بعد؛ قد تتأخر ميتا حتى 48 ساعة", "No numbers yet; Meta can take up to 48 hours.")}</div>}
                    </td>
                    <td data-label={head[1]}>{platformName(p.platform, s.ar)}</td>
                    <td data-label={head[2]}>{dateText(p.published_at, s.ar)}</td>
                    <td data-label={head[3]}>{n(p.views)}</td>
                    <td data-label={head[4]}>{n(p.engagement)}</td>
                    <td data-label={facebookResults && p.platform === "facebook" ? labels.facebookLikes : likes}>{n(p.likes)}</td>
                    {metaEnabled && <><td data-label={labels.comments}>{n(p.comments)}</td><td data-label={labels.saves}>{n(p.saves)}</td><td data-label={labels.reach}>{n(p.reach)}</td><td data-label={labels.shares}>{n(p.shares)}</td>{facebookResults && <td data-label={labels.clicks}>{n(p.clicks)}</td>}</>}
                  </tr>
                  {showComments && commentsOpen === p.publication_id && (
                    <tr className="linkedin-comments-row"><td className="linkedin-comments-cell" colSpan={head.length + metaColumns}><LinkedInComments publicationId={p.publication_id} panelId={panelId} /></td></tr>
                  )}
                  </Fragment>;
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : posts ? (
        <StudioEmpty icon="calendar" title={s.text("لا منشورات منشورة في هذه الفترة", "No published posts in this period")} description={s.text("تظهر هنا نتائج كل منشور بعد نشره.", "Each post's results appear here after it is published.")} />
      ) : !error ? <div className="app-loading" role="status">{s.text("جارٍ التحميل…", "Loading…")}</div> : null}
    </>
  );
}
