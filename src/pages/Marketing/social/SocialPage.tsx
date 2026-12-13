import { useCallback, useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { loadChannels, type ChannelsView, type SocialPlatform } from "@/lib/marketingOS/instagram";
import { useCanAccessPage } from "@/hooks/usePermission";
import { accountsIntro, routeBadge, routeReasonText, routeText, routesFor } from "@/lib/marketingOS/publishRoutes";
import { ErrorNotice, useStudio } from "../StudioWorkspace";
import { MarketingPageHead } from "../MarketingPageHead";
import { PlatformCard, PlatformCardGrid } from "../connections/PlatformCard";
import { useOptionalWorkspace } from "../workspace/context";
import { accountName } from "./accountName";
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

// Post results live in their own file; the names stay importable from here.
export { SocialResults, combinedRefreshNote, metaReadErrorText, resultPostCount } from "./SocialResults";
export type { ResultPost, SocialResultsApi } from "./SocialResults";
