import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ExternalLink, MessageSquare, RefreshCw } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { metaResultsStatus, refreshMetaResults, refreshSocialResults, type MetaReadError, type MetaRefreshResult } from "@/lib/marketingOS/instagram";
import { supabase } from "@/lib/supabase";
import { useCanAccessPage } from "@/hooks/usePermission";
import { routesFor } from "@/lib/marketingOS/publishRoutes";
import { ErrorNotice, StudioEmpty, dateText, useStudio } from "../StudioWorkspace";
import { HelpButton } from "@/components/ui/standard/HelpButton";
import { LoadingShapes } from "@/components/ui/standard/States";
import { ViewSwitch, viewSwitchTabId } from "@/components/ui/standard/ViewSwitch";
import { LinkedInComments } from "./LinkedInComments";
import { PostResultCards, cardPosts, type ResultLabels } from "./PostResultCards";
import { CONNECTIONS_HOLDER, SocialNav, platformName } from "./SocialPage";
import "./publishRoutes.css";
import "./postResults.css";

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

const VIEWS = "post-results-views";
const PANEL = "post-results-panel";

/** Published posts with their newest numbers, as cards or as a list. A missing number stays a dash, never a zero. */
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
  // The view lives in the address, so coming back from another page opens the same one.
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "list" ? "list" : "cards";
  const setView = (next: string) => setParams((old) => {
    const now = new URLSearchParams(old);
    if (next === "list") now.set("view", "list"); else now.delete("view");
    return now;
  }, { replace: true });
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
  const hasFacebook = facebookResults && posts?.some(p => p.platform === "facebook") === true;
  const metaColumns = metaEnabled ? facebookResults ? 5 : 4 : 0;
  const labels: ResultLabels = {
    views: s.text("المشاهدات", "Views"), engagement: s.text("التفاعل", "Engagement"), likes: s.text("الإعجابات", "Likes"),
    comments: s.text("التعليقات", "Comments"), saves: s.text("الحفظ", "Saves"),
    reach: s.text("الوصول", "Reach"), shares: s.text("المشاركات", "Shares"), clicks: s.text("النقرات", "Clicks"),
    facebookLikes: s.text("الإعجابات والتفاعلات", "Likes / reactions"),
  };
  const facebookNote = s.text(
    "في منشورات صفحة فيسبوك، يبقى «التفاعل» «—» لأن ميتا لا توفر رقماً واحداً للتفاعل. تعرض خانة «الإعجابات والتفاعلات» التفاعلات المتاحة.",
    "For Facebook Page posts, Engagement is “—” because Meta provides no single engagement number. Likes / reactions shows the available reactions.",
  );
  const head = [s.text("المنشور", "Post"), s.text("المنصة", "Platform"), s.text("نُشر", "Published"), labels.views, labels.engagement, hasFacebook ? labels.facebookLikes : labels.likes];
  const metaReads = (p: ResultPost) => metaEnabled && (p.platform !== "facebook" || facebookResults);
  const showsComments = (p: ResultPost) => p.platform === "linkedin" && canOpenComments;
  const panelId = (p: ResultPost) => `linkedin-comments-${p.publication_id}`;
  const cards = useMemo(() => cardPosts(posts ?? [], p => p.read_state === "error" && metaEnabled && (p.platform !== "facebook" || facebookResults)), [posts, metaEnabled, facebookResults]);
  const showAll = () => { setView("list"); requestAnimationFrame(() => document.getElementById(viewSwitchTabId(VIEWS, "list"))?.focus()); };
  const commentsButton = (p: ResultPost) => showsComments(p) && (
    <button type="button" className="app-btn linkedin-comments-button" aria-expanded={commentsOpen === p.publication_id} aria-controls={panelId(p)} onClick={() => setCommentsOpen(open => open === p.publication_id ? null : p.publication_id)}>
      <MessageSquare size={16} aria-hidden="true" /> {s.text("عرض التعليقات", "Show comments")}
    </button>
  );
  const commentsPanel = (p: ResultPost) => showsComments(p) && commentsOpen === p.publication_id && <LinkedInComments publicationId={p.publication_id} panelId={panelId(p)} />;
  /** When a post's numbers were read, or why there are none: the same words in both views. */
  const notes = (p: ResultPost) => {
    const connectionNeeded = p.read_error?.kind === "expired" || p.read_error?.kind === "permission";
    return <>
      {metaEnabled && p.measured_at && <div className="app-muted">
        {s.text("الأرقام حتى", "Numbers as of")} <time dateTime={p.measured_at}>{dateText(p.measured_at, s.ar, true)}</time>
        {" · "}{p.source === "meta" ? s.text("ميتا", "Meta") : p.source === "api" ? s.text("النشر التلقائي", "Automatic publishing") : s.text("يدوي", "Manual")}
      </div>}
      {metaReads(p) && !p.measured_at && p.read_at && <div className="app-muted">
        {s.text("آخر قراءة من ميتا", "Last Meta read")} <time dateTime={p.read_at}>{dateText(p.read_at, s.ar, true)}</time>
      </div>}
      {metaReads(p) && p.read_state === "error" && <div
        className={p.read_error?.kind === "story_viewers" ? "app-muted" : "app-notice danger"}
        title={p.read_error?.code ? s.text(`رمز ميتا ${p.read_error.code}`, `Meta code ${p.read_error.code}`) : undefined}
      >
        {metaReadErrorText(p.read_error, s.ar)}{connectionNeeded && " "}
        {connectionNeeded && (canOpenConnections
          ? <Link to={s.href("/m/connections")}>{s.text("الحسابات المتصلة", "Connections")}</Link>
          : <span>{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</span>)}
      </div>}
      {metaReads(p) && p.read_state !== "error" && noMetaDataYet(p) && <div className="app-muted">{s.text("لا أرقام بعد؛ قد تتأخر ميتا حتى 48 ساعة", "No numbers yet; Meta can take up to 48 hours.")}</div>}
    </>;
  };
  return (
    <>
      <div className="app-section-head">
        <div className="post-results-title">
          <h2>{s.text("النتائج", "Results")}</h2>
          <HelpButton topic={s.text("النتائج", "Results")}><p>{s.text("المنشورات المنشورة في آخر 30 يوماً وأرقامها.", "Posts published in the last 30 days, with their numbers.")}</p></HelpButton>
        </div>
        <div className="app-actions">
          {posts && posts.length > 0 && <ViewSwitch id={VIEWS} panelId={PANEL} label={s.text("عرض النتائج", "Results view")} value={view} onChange={setView}
            items={[{ key: "cards", label: s.text("بطاقات", "Cards") }, { key: "list", label: s.text("قائمة", "List") }]} />}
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
      </div> : error && <div className="post-results-failure">
        <ErrorNotice error={error} />
        {retryAction && <button className="app-btn" disabled={busy} onClick={() => void (retryAction === "load" ? load() : refresh())}>
          {s.text("إعادة المحاولة", "Try again")}
        </button>}
      </div>}
      {note && <div className="app-notice" role="status"><span>{isolatedNumbers(note)}</span></div>}
      {posts?.length ? (
        <div id={PANEL} role="tabpanel" aria-labelledby={viewSwitchTabId(VIEWS, view)}>
          {view === "cards" ? (
            <PostResultCards posts={cards} total={posts.length} labels={labels} metaOn={metaEnabled} facebookOn={facebookResults} facebookNote={facebookNote}
              number={n} notes={notes} commentsButton={commentsButton} commentsPanel={commentsPanel} onShowAll={showAll} />
          ) : <>
            {hasFacebook && <p className="app-muted post-results__note">{facebookNote}</p>}
            <div className="app-table-wrap pa-table-wrap post-results__list">
              <table className="app-table pa-table social-results-table">
                <thead><tr>
                  {head.map(h => <th key={h}>{h}</th>)}
                  {metaEnabled && <><th>{labels.comments}</th><th>{labels.saves}</th><th>{labels.reach}</th><th>{labels.shares}</th>{facebookResults && <th>{labels.clicks}</th>}</>}
                </tr></thead>
                <tbody>
                  {posts.map((p) => {
                    const panel = commentsPanel(p);
                    return <Fragment key={p.publication_id}><tr>
                      <td className="app-title-cell" data-label={head[0]}>
                        {p.external_url
                          ? <a href={p.external_url} target="_blank" rel="noopener noreferrer"><bdi>{p.title}</bdi> <ExternalLink size={14} aria-hidden="true" /></a>
                          : <strong><bdi>{p.title}</bdi></strong>}
                        {commentsButton(p)}
                        {notes(p)}
                      </td>
                      <td data-label={head[1]}>{platformName(p.platform, s.ar)}</td>
                      <td data-label={head[2]}>{dateText(p.published_at, s.ar)}</td>
                      <td data-label={head[3]}>{n(p.views)}</td>
                      <td data-label={head[4]}>{n(p.engagement)}</td>
                      <td data-label={facebookResults && p.platform === "facebook" ? labels.facebookLikes : labels.likes}>{n(p.likes)}</td>
                      {metaEnabled && <><td data-label={labels.comments}>{n(p.comments)}</td><td data-label={labels.saves}>{n(p.saves)}</td><td data-label={labels.reach}>{n(p.reach)}</td><td data-label={labels.shares}>{n(p.shares)}</td>{facebookResults && <td data-label={labels.clicks}>{n(p.clicks)}</td>}</>}
                    </tr>
                    {panel && <tr className="linkedin-comments-row"><td className="linkedin-comments-cell" colSpan={head.length + metaColumns}>{panel}</td></tr>}
                    </Fragment>;
                  })}
                </tbody>
              </table>
            </div>
          </>}
        </div>
      ) : posts ? (
        <div className="post-results-empty"><StudioEmpty icon="calendar" title={s.text("لا منشورات منشورة في هذه الفترة", "No published posts in this period")} description={s.text("تظهر هنا نتائج كل منشور بعد نشره.", "Each post's results appear here after it is published.")} /></div>
      ) : !error ? <LoadingShapes variant="cards" label={s.text("جارٍ التحميل…", "Loading…")} /> : null}
    </>
  );
}
