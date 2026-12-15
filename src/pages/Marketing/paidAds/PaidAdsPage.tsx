import type { TikTokAdsApi, SnapchatAdsApi, XAdsApi } from "@/lib/adRoutes/client";
import { SpendingProtection } from "./SpendingProtection";
import XCampaigns from "./XCampaigns";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useAppStore } from "@/stores/appStore";
import { useCanAccessPage } from "@/hooks/usePermission";
import { socialConnectPlatformEnabled } from "@/lib/isolation/socialConnect";
import { serviceOn } from "@/lib/services";
import { accountDay, deliveryLabel, deliveryTone, metaInsightsApi, refreshLabel } from "@/lib/metaInsights/client";
import { costPerLead, belongsTo, isRunning, paidAdsApi, type ChangeOutcome, type PaidAds, type PaidAdsApi, type PaidObject } from "@/lib/paidAds/client";
import { coverageNotice, metaNumbers, metaTotalText } from "@/lib/paidAds/coverage";
import type { MetaConnectionStatus } from "@/lib/metaConnection/types";
import type { ManagedAction } from "@/lib/metaConnection/management";
import { ErrorNotice, Status, useStudio } from "../StudioWorkspace";
import { Field, Modal, NewCampaign } from "../StudioForms";
import { formats } from "../StudioMetaNumbers";
import { CostPerReservation } from "./CostPerReservation";
import GoogleCampaigns from "./GoogleCampaigns";
import TikTokCampaigns from "./TikTokCampaigns";
import SnapchatCampaigns from "./SnapchatCampaigns";
import LinkedInCampaigns from "./LinkedInCampaigns";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { useCampaignSpendCheck } from "../compliance/CampaignSpendCheck";
import { CONNECTIONS_HOLDER } from "../social/SocialPage";
import { MarketingFilterRow, type MarketingFilter } from "../MarketingFilterRow";
import { MarketingPageHead } from "../MarketingPageHead";
import { Tabs } from "@/components/ui/standard/Tabs";
import { ActionsMenu, type ActionsMenuItem } from "@/components/ui/standard/ActionsMenu";
import { EmptyLine } from "@/components/ui/standard/EmptyLine";
import { HelpButton } from "@/components/ui/standard/HelpButton";
import { KeyFigures } from "@/components/ui/standard/KeyFigure";
import { ListNotice, chipTone, rowMenuName } from "./CampaignListParts";

type Tab = "campaigns" | "adsets" | "ads" | "leads" | "results";
const PERIODS = [7, 30, 90], USUAL_PERIOD = 30;

interface Pending { object: PaidObject; action: ManagedAction }

const REASONS: Record<string, [string, string]> = {
  not_configured: ["تجهّز وصل ربط ميتا لشركتك؛ لا شيء مطلوب منك الآن.", "Wassel sets up Meta for your company; nothing to do yet."],
  binding_mismatch: ["بيانات ميتا لا تطابق حسابات هذه الشركة.", "The Meta details do not match this company's accounts."],
  verification_failed: ["تعذر التحقق من الصلاحيات لدى ميتا. راجع الربط من الإعدادات.", "Meta access could not be verified. Check the connection in Settings."],
  instagram_missing: ["حساب إنستغرام يحتاج ربطاً بحساب الإعلانات.", "The Instagram account needs connecting to the ad account."],
  account_unavailable: ["حساب الإعلانات غير متاح للتشغيل لدى ميتا.", "The ad account is not available at Meta."],
};

/**
 * Why Meta cannot run here, and where to fix it. Before the company's Meta details exist the fix is on
 * the Connected accounts page; with Connect on, the person connects Meta there and chooses the ad account.
 */
export function paidAdsReason(reason: string | null | undefined, connectOn: boolean): { text: [string, string]; href: string | null } | null {
  const text = reason ? REASONS[reason] : undefined;
  if (!text) return null;
  if (reason !== "not_configured") return { text, href: "/m/settings?tab=connections" };
  return connectOn ? { text: ["اربط حساب ميتا واختر حساب الإعلانات.", "Connect your Meta account and choose an ad account."], href: "/m/connections" } : { text, href: null };
}


/**
 * Paid ads: what runs at Meta, with its budget and results, and the people each ad
 * brought. New campaigns and ads are created paused from the campaign's page. Going
 * live and changing a budget spend money, so each has its own permission as well as
 * its own switch. The server refuses what the buttons hide.
 */
export function PaidAdsPage({ api = paidAdsApi, routeApis = {}, title, views }: { api?: PaidAdsApi; routeApis?: { tiktok?: TikTokAdsApi; snapchat?: SnapchatAdsApi; x?: XAdsApi };
  /** Shown as the «المنصات» view of /m/campaigns: that page's title and its view switch sit in this page's one head. */
  title?: string; views?: ReactNode }) {
  const s = useStudio();
  const navigate = useNavigate();
  const addToast = useAppStore((x) => x.addToast);
  const canManage = useHas("marketing", "campaigns.manage");
  const canPush = useHas("marketing", "campaigns.push");
  const canActivate = useHas("marketing", "campaigns.activate");
  const canBudget = useHas("marketing", "campaigns.budget");
  const canCost = useHas("marketing", "campaigns.cost_report");
  const canSpend = useHas("marketing", "ads.spend_view");
  const canXView = useHas("marketing","campaigns.view") && serviceOn('/api/x-ads');
  const canGoogleView = useHas("marketing", "campaigns.view") && serviceOn('/api/google-ads');
  const canTikTokView = useHas("marketing", "campaigns.view") && serviceOn('/api/tiktok-ads');
  const canSnapchatView = useHas("marketing", "campaigns.view") && serviceOn('/api/snapchat-ads');
  const canLinkedinView = useHas("marketing", "campaigns.view") && serviceOn('/api/linkedin-ads');
  const [tab, setTab] = useState<Tab>("campaigns");
  const [days, setDays] = useState(USUAL_PERIOD);
  const [ads, setAds] = useState<PaidAds | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<MetaConnectionStatus | null>(null);
  const [campaign, setCampaign] = useState("");
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const to = accountDay(new Date().toISOString());
      const from = new Date(Date.parse(`${to}T12:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
      setAds(await api.load(from, to));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [api, days]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let live = true;
    void api.connection().then((c) => { if (live) setConnection(c); }).catch((e) => console.error("[paid-ads] connection", e));
    return () => { live = false; };
  }, [api]);

  const projectCampaigns = useMemo(() => new Set(s.data.campaigns.filter((c) => !s.project || c.project_id === s.project).map((c) => c.id)), [s.data.campaigns, s.project]);
  const inProject = useCallback((o: PaidObject) => !s.project || (o.app_campaign_id ? projectCampaigns.has(o.app_campaign_id) : false), [s.project, projectCampaigns]);
  const inScope = useCallback((o: PaidObject) => belongsTo(o, campaign) && inProject(o), [campaign, inProject]);
  const on = useMemo(() => ({
    campaigns: (ads?.campaigns ?? []).filter(inScope), adsets: (ads?.adsets ?? []).filter(inScope), ads: (ads?.ads ?? []).filter(inScope),
  }), [ads, inScope]);
  // Lines the Campaign filter could bring back. Without any, the page's own line says why the list is empty; with some,
  // the filter row says that nothing matches. Never both.
  const listed = !ads || tab === "results" || (tab === "leads" && !ads.results) ? 0 : tab === "leads" ? broughtLeads(ads.ads.filter(inProject)).length : ads[tab].filter(inProject).length;
  const notOnMeta = s.data.campaigns.filter((c) => (!s.project || c.project_id === s.project) && !(ads?.campaigns ?? []).some((x) => x.app_campaign_id === c.id));
  const f = formats(s.ar, ads?.currency ?? null);
  const sum = (key: "spend" | "conversations" | "leads") => on.campaigns.reduce((t, c) => t + (c[key] ?? 0), 0);
  const spend = sum("spend"), leads = sum("leads");
  // Spend and conversations are Meta's numbers: unknown until imported, partial beyond the import.
  const numbers = ads ? metaNumbers(ads) : "unknown";
  const coverageNote = ads?.results ? coverageNotice(ads, s.ar) : null;

  async function refreshNumbers() {
    setRefreshing(true);
    try {
      const r = await metaInsightsApi.refresh();
      setNote(refreshLabel(r.outcome, s.ar));
      await load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally { setRefreshing(false); }
  }
  async function settled(out: ChangeOutcome) {
    const text = out.status === "confirmed" ? s.text("أكدت ميتا التغيير.", "Meta confirmed the change.")
      : out.status === "rejected" ? s.text("رفضت ميتا التغيير. راجع الإعدادات ثم أعد المحاولة.", "Meta refused the change. Check the settings and try again.")
        : s.text("لم تتأكد النتيجة. قد يكون التغيير وصل إلى ميتا؛ اضغط «تحقق» بدل إرساله مرة أخرى.", "The outcome is not confirmed. Meta may have received it: press Check instead of sending it again.");
    addToast(text, out.status === "confirmed" ? "success" : "error");
    await load();
  }
  const recheck = (id: string) => void api.recheck(id).then(settled).catch((e) => setError(e instanceof Error ? e.message : String(e)));

  const tabs: [Tab, string, number | null][] = [
    ["campaigns", s.text("الحملات", "Campaigns"), on.campaigns.length],
    ["adsets", s.text("المجموعات", "Ad sets"), on.adsets.length],
    ["ads", s.text("الإعلانات", "Ads"), on.ads.length],
    ["leads", s.text("العملاء حسب الإعلان", "Leads by ad"), on.ads.filter((a) => (a.leads ?? 0) > 0).length],
    ...(canCost ? [["results", s.text("تكلفة الحجز", "Cost per reservation"), null] as [Tab, string, number | null]] : []),
  ];
  const filters: MarketingFilter[] = [
    { key: "period", label: s.text("الفترة", "Period"), value: String(days), home: String(USUAL_PERIOD), onChange: (next) => setDays(Number(next)),
      options: PERIODS.map((d) => ({ value: String(d), label: s.text(`آخر ${d} يوماً`, `Last ${d} days`) })) },
    ...(tab === "results" ? [] : [{ key: "campaign", label: s.text("الحملة", "Campaign"), value: campaign, onChange: setCampaign,
      options: [{ value: "", label: s.text("كل الحملات", "All campaigns") }, ...(ads?.campaigns ?? []).map((c) => ({ value: c.meta_id, label: c.name ?? c.meta_id }))] }]),
  ];
  const management = connection?.management ?? false, spending = connection?.spending ?? false;
  const canOpenConnections = useCanAccessPage("marketing_connections");
  const reason = paidAdsReason(connection?.reason, serviceOn("/api/connect/start") && socialConnectPlatformEnabled("meta"));

  return (
    <div className="mw-page cl">
      <MarketingPageHead title={title ?? s.text("الإعلانات المدفوعة", "Paid ads")} views={views}
        help={s.text("ما يعمل في ميتا: ميزانيته ونتائجه ومن جاء منه.", "What runs at Meta: its budget, its results and who it brought.")}
        primary={canManage ? { label: title ? s.text("حملة ميتا جديدة", "New Meta campaign") : s.text("حملة جديدة", "New campaign"), onClick: () => setCreating(true) } : undefined}
        secondary={{ label: s.text("تحديث الأرقام", "Update numbers"), busy: refreshing, onClick: refreshNumbers }}
        menu={canSpend ? [{ key: "spend", label: s.text("الإنفاق ورسوم وصل", "Spend and Wassel fees"), onClick: () => navigate("/m/spend") }] : []} />
      <ErrorNotice error={error} />
      <div className="cl-notices">
      {note && <ListNotice plain role="status">{note}</ListNotice>}
      {reason && (
        <ListNotice>{s.text(...reason.text)} {reason.href === null ? null : reason.href === "/m/connections" && !canOpenConnections
            ? <span>{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</span>
            : <Link to={s.href(reason.href)}>{reason.href === "/m/connections" ? s.text("الحسابات المتصلة", "Connected accounts") : s.text("إعدادات الربط", "Connection settings")}</Link>}
        </ListNotice>
      )}
      {connection && !spending && (canActivate || canBudget) && (
        <ListNotice>{management
            ? s.text("تشغيل الإعلانات وتغيير الميزانيات غير مفعّلين لهذه الشركة. الإيقاف وتغيير الاسم يعملان.", "Turning ads on and changing budgets are not switched on for this company. Pausing and renaming work.")
            : s.text("تغيير الإعلانات في ميتا غير مفعّل لهذه الشركة بعد. يبقى العرض متاحاً، وتُنشأ الحملات متوقفة.", "Changing ads at Meta is not switched on for this company yet. You can still see everything, and campaigns are created paused.")}</ListNotice>
      )}
      {coverageNote && tab !== "results" && (
        <ListNotice role="status">{coverageNote}</ListNotice>
      )}
      </div>
      {ads?.results && (
        <KeyFigures className="app-kpis cl-figures" label={s.text("أرقام الإعلانات المدفوعة", "Paid ads figures")} items={[
          { key: "spend", label: s.text("الإنفاق", "Spend"), value: metaTotalText(f.money(spend), numbers, s.ar), kind: "text" },
          { key: "conversations", label: s.text("المحادثات", "Conversations"), value: metaTotalText(f.n(sum("conversations")), numbers, s.ar), kind: "text" },
          { key: "leads", label: s.text("العملاء", "Leads"), value: f.n(leads), kind: "text" },
          { key: "cost", label: s.text("تكلفة العميل", "Cost per lead"), value: numbers === "known" && leads ? f.money(spend / leads) : undefined, kind: "text" },
        ]} />
      )}
      <div className="pa-bar">
        <Tabs label={s.text("أقسام الإعلانات المدفوعة", "Paid ads sections")} selectedKey={tab} onChange={(key) => setTab(key as Tab)}
          items={tabs.map(([key, label, count]) => ({ key, label, ...(count === null ? {} : { count }), content: null }))} />
        {/* No count on Cost per reservation, which counts its own lines, nor where there is nothing to filter. */}
        <div className="cl-filters">
          <MarketingFilterRow label={s.text("تصفية الإعلانات المدفوعة", "Filter the paid ads")} filters={filters} totalShownElsewhere
            onClear={() => { setDays(USUAL_PERIOD); setCampaign(""); }}
            resultCount={!listed || tab === "results" ? undefined : tab === "leads" ? broughtLeads(on.ads).length : on[tab].length} />
        </div>
      </div>
      {!ads && !error && <div className="app-loading" role="status">{s.text("جارٍ تحميل الإعلانات…", "Loading ads…")}</div>}
      {tab === "results" && canCost && <div className="cl-fit"><CostPerReservation days={days} /></div>}
      {ads && tab !== "leads" && tab !== "results" && (
        on[tab].length ? (
          <ObjectTable rows={on[tab]} level={tab} ads={ads} f={f} canPush={canPush && management} canActivate={canActivate && spending} canBudget={canBudget && spending}
            onAct={(object, action) => setPending({ object, action })} onRecheck={recheck} />
        ) : !listed && (!notOnMeta.length || tab !== "campaigns") ? (
          <EmptyLine message={`${s.text("لا شيء هنا بعد", "Nothing here yet")}. ${ads.enabled
              ? s.text("تظهر هنا الحملات والإعلانات بعد أول استيراد من ميتا.", "Campaigns and ads appear here after the first import from Meta.")
              : s.text("استيراد أرقام ميتا غير مفعّل لهذه الشركة بعد.", "Importing from Meta is not switched on for this company yet.")}`} />
        ) : null
      )}
      {ads && tab === "leads" && (!listed || broughtLeads(on.ads).length > 0) && <LeadsByAd ads={ads} rows={on.ads} f={f} />}
      {tab === "campaigns" && notOnMeta.length > 0 && (
        <section className="pa-local cl-local">
          <div className="cl-title"><h2>{s.text("لم تُنشأ في ميتا بعد", "Not at Meta yet")}</h2>
            <HelpButton topic={s.text("لم تُنشأ في ميتا بعد", "Not at Meta yet")}>{s.text("افتح الحملة لإنشائها متوقفة، ثم جهّز مجموعاتها وإعلاناتها. لا يبدأ أي إنفاق.", "Open a campaign to create it paused, then prepare its ad sets and ads. No spending starts.")}</HelpButton></div>
          <div className="cl-cards">
            {notOnMeta.map((c) => (
              <Link key={c.id} className="cl-card" to={s.href(`/m/campaigns/${c.id}`)}>
                <span className="cl-card__top"><bdi>{c.ref}</bdi><Status tone="neutral">{s.text("في التطبيق فقط", "In the app only")}</Status></span>
                <strong>{c.name}</strong>
                <span className="app-muted">{c.project_id ? s.projectName(c.project_id) : s.text("بلا مشروع", "No project")}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {canXView && <XCampaigns api={routeApis.x} />}
      {canGoogleView && <><GoogleCampaigns /><SpendingProtection platform="google_ads" /></>}
      {canTikTokView && <TikTokCampaigns api={routeApis.tiktok} />}
      {canSnapchatView && <SnapchatCampaigns api={routeApis.snapchat} />}
      {canLinkedinView && <><LinkedInCampaigns onNewLocalCampaign={canManage ? () => setCreating(true) : undefined} /><SpendingProtection platform="linkedin" /></>}
      {creating && <NewCampaign onClose={() => setCreating(false)} />}
      {pending && <ChangeDialog pending={pending} ads={ads} api={api} f={f} onClose={() => setPending(null)} onDone={async (out) => { setPending(null); await settled(out); }} />}
    </div>
  );
}

type Fmt = ReturnType<typeof formats>;

function ObjectTable({ rows, level, ads, f, canPush, canActivate, canBudget, onAct, onRecheck }: {
  rows: PaidObject[]; level: Exclude<Tab, "leads" | "results">; ads: PaidAds; f: Fmt; canPush: boolean; canActivate: boolean; canBudget: boolean;
  onAct: (o: PaidObject, action: ManagedAction) => void; onRecheck: (changeId: string) => void;
}) {
  const s = useStudio();
  const unknown = metaNumbers(ads) === "unknown";
  const parent = (o: PaidObject) => (level === "ads"
    ? ads.adsets.find((x) => x.meta_id === o.adset_meta_id)?.name
    : level === "adsets" ? ads.campaigns.find((x) => x.meta_id === o.campaign_meta_id)?.name : null);
  const budget = (o: PaidObject) => (o.daily_budget != null ? `${f.money(o.daily_budget)} ${s.text("/ يوم", "/ day")}`
    : o.lifetime_budget != null ? `${f.money(o.lifetime_budget)} ${s.text("إجمالي", "total")}` : "—");
  // The less used actions, in one menu per row; a missing permission leaves one out, as before.
  const moreActions = (o: PaidObject): ActionsMenuItem[] => [
    ...(canPush ? [{ key: "rename", label: s.text("تعديل الاسم", "Rename"), onClick: () => onAct(o, "rename") }] : []),
    ...(o.lifetime_budget != null && canBudget ? [{ key: "budget", label: s.text("الميزانية الكاملة", "Lifetime budget"), onClick: () => onAct(o, "budget") }] : []),
  ];
  const head = [s.text("الاسم", "Name"), s.text("الحالة", "Status"), s.text("الميزانية", "Budget"),
    ...(ads.results ? [s.text("الإنفاق", "Spend"), s.text("المحادثات", "Conversations"), s.text("العملاء", "Leads")] : []), s.text("الإجراء", "Action")];
  return (
    <div className="cl-fit"><div className="app-table-wrap pa-table-wrap cl-table-wrap">
      <table className="app-table pa-table cl-table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.meta_id}>
              <td className="app-title-cell" data-label={head[0]}>
                {o.app_campaign_id ? <Link to={s.href(`/m/campaigns/${o.app_campaign_id}`)}>{o.name ?? o.meta_id}</Link> : <strong>{o.name ?? o.meta_id}</strong>}
                {parent(o) && <span className="app-muted">{parent(o)}</span>}
              </td>
              <td className="cl-status" data-label={head[1]}><Status tone={chipTone(deliveryTone(o.effective_status))}>{deliveryLabel(o.effective_status, s.ar)}</Status>
                {(o.issues ?? []).slice(0, 1).map((i, k) => <span key={k} className="cl-note cl-note--danger">{i.summary ?? i.message}</span>)}</td>
              <td data-label={head[2]}>{budget(o)}</td>
              {ads.results && <td data-label={head[3]}>{f.money(unknown ? null : o.spend)}</td>}
              {ads.results && <td data-label={head[4]}>{f.n(unknown ? null : o.conversations)}</td>}
              {ads.results && <td data-label={head[5]}>{f.n(o.leads)}</td>}
              <td className="cl-actions" data-label={head[head.length - 1]}>
                {o.open_change ? (
                  <div className="pa-actions">
                    <Status tone="attention">{s.text("بانتظار التأكيد", "Waiting for confirmation")}</Status>
                    <button className="app-btn" onClick={() => onRecheck(o.open_change!.id)}>{s.text("تحقق", "Check")}</button>
                  </div>
                ) : (
                  <div className="pa-actions">
                    {isRunning(o) && canPush && <button className="app-btn" onClick={() => onAct(o, "pause")}>{s.text("إيقاف", "Pause")}</button>}
                    {!isRunning(o) && canActivate && <button className="app-btn" onClick={() => onAct(o, "resume")}>{s.text("تشغيل", "Turn on")}</button>}
                    <ActionsMenu compact ariaLabel={rowMenuName(o.name ?? o.meta_id, s.ar)} items={moreActions(o)} />
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div></div>
  );
}

/** The ads listed under «Leads by ad»: those that brought someone or spent. */
const broughtLeads = (rows: PaidObject[]) => rows.filter((a) => (a.leads ?? 0) > 0 || (a.spend ?? 0) > 0);

function LeadsByAd({ ads, rows, f }: { ads: PaidAds; rows: PaidObject[]; f: Fmt }) {
  const s = useStudio();
  if (!ads.results) return <ListNotice>{s.text("عرض النتائج يتطلب صلاحية النتائج في دورك.", "Seeing results needs the results permission in your role.")}</ListNotice>;
  const numbers = metaNumbers(ads);
  const sorted = broughtLeads(rows).sort((a, b) => (b.leads ?? 0) - (a.leads ?? 0));
  if (!sorted.length) return <EmptyLine message={`${s.text("لا عملاء من الإعلانات في هذه الفترة", "No leads from ads in this period")}. ${s.text("يظهر هنا كل إعلان والعملاء الذين جاؤوا منه.", "Each ad appears here with the people who came from it.")}`} />;
  const head = [s.text("الإعلان", "Ad"), s.text("العملاء", "Leads"), s.text("جدد", "New"), s.text("المحادثات", "Conversations"), s.text("الإنفاق", "Spend"), s.text("تكلفة العميل", "Cost per lead")];
  return (
    <div className="cl-fit"><div className="app-table-wrap pa-table-wrap cl-table-wrap">
      <table className="app-table pa-table cl-table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {sorted.map((a) => (
            <tr key={a.meta_id}>
              <td className="app-title-cell" data-label={head[0]}><strong>{a.name ?? a.meta_id}</strong><span className="app-muted">{ads.campaigns.find((c) => c.meta_id === a.campaign_meta_id)?.name}</span></td>
              <td data-label={head[1]}>{f.n(a.leads)}</td>
              <td data-label={head[2]}>{f.n(a.new_clients)}</td>
              <td data-label={head[3]}>{f.n(numbers === "unknown" ? null : a.conversations)}</td>
              <td data-label={head[4]}>{f.money(numbers === "unknown" ? null : a.spend)}</td>
              <td data-label={head[5]}>{f.money(numbers === "known" ? costPerLead(a) : null)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div></div>
  );
}

/**
 * The campaign's lifetime budget as the server judges it (readCampaignFacts): the campaign's own budget, or
 * the sum of its ad sets' budgets; for a raise, that total with the clicked object's budget replaced by the
 * new one. Null when no lifetime budget is known.
 */
export function campaignSpendAmount(ads: PaidAds | null, o: PaidObject, raisedTo: number | null): number | null {
  const campaignId = o.level === "campaign" ? o.meta_id : o.campaign_meta_id;
  const campaign = ads?.campaigns.find((c) => c.meta_id === campaignId);
  const children = (ads?.adsets ?? []).filter((a) => a.campaign_meta_id === campaignId);
  const campaignBudget = Number(campaign?.lifetime_budget ?? 0);
  const childBudget = children.reduce((total, a) => total + Number(a.lifetime_budget ?? 0), 0);
  const total = campaignBudget || childBudget || Number(o.lifetime_budget ?? 0);
  if (raisedTo !== null) return total - Number(o.lifetime_budget ?? 0) + raisedTo;
  return total > 0 ? total : null;
}

function ChangeDialog({ pending, ads, api, f, onClose, onDone }: { pending: Pending; ads: PaidAds | null; api: PaidAdsApi; f: Fmt; onClose: () => void; onDone: (out: ChangeOutcome) => Promise<void> }) {
  const s = useStudio();
  const { object: o, action } = pending;
  const [name, setName] = useState(o.name ?? "");
  const [budget, setBudget] = useState(String(o.lifetime_budget ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titles: Record<ManagedAction, [string, string]> = {
    pause: ["إيقاف", "Pause"], resume: ["تشغيل في ميتا", "Turn on at Meta"], rename: ["تعديل الاسم", "Rename"], budget: ["تغيير الميزانية الكاملة", "Change the lifetime budget"],
  };
  const parents = [ads?.campaigns.find((c) => c.meta_id === o.campaign_meta_id), ads?.adsets.find((c) => c.meta_id === o.adset_meta_id)].filter((p) => p && !isRunning(p));
  const next = Number(budget);
  const raising = action === "budget" && o.lifetime_budget != null && next > o.lifetime_budget;
  // Turning on and raising a budget pass the same pre-flight as the server, on the amount being asked for.
  const spendCheck = useCampaignSpendCheck({ campaignId: o.app_campaign_id, spends: action === "resume" || raising, amountSar: campaignSpendAmount(ads, o, raising ? next : null), dailyBudget: o.daily_budget != null, turningOn: action === "resume" });
  const blocked = spendCheck.blocked;
  async function submit() {
    setBusy(true); setError(null);
    try {
      await onDone(await api.change(o.meta_id, { action, ...(action === "rename" ? { name } : {}), ...(action === "budget" ? { lifetimeBudget: next } : {}) }));
    } catch (e) {
      // Refusals come as MARKETING: codes (facts changed, a change still unconfirmed): said in the reader's language.
      setError(marketingErrorText(e, s.ar));
      setBusy(false);
    }
  }
  return (
    <Modal title={s.text(...titles[action])} onClose={onClose}
      footer={<>
        <button className="app-btn" onClick={onClose}>{s.text("إلغاء", "Cancel")}</button>
        <button className={`app-btn ${action === "resume" || raising ? "danger" : "primary"}`} disabled={busy || blocked || (action === "rename" && !name.trim()) || (action === "budget" && !(next > 0))} onClick={() => void submit()}>
          {action === "resume" ? s.text("تشغيل وبدء الإنفاق", "Turn on and start spending") : action === "budget" ? s.text("تغيير الميزانية", "Change the budget") : s.text("تأكيد", "Confirm")}
        </button>
      </>}>
      <ErrorNotice error={error} />
      <p><strong>{o.name ?? o.meta_id}</strong></p>
      {action === "resume" && (
        <div className="app-notice danger">
          <AlertCircle size={17} />
          <span>{s.text("سيعمل هذا في ميتا وقد يبدأ الإنفاق فوراً.", "This goes live at Meta and spending can start at once.")}
            {o.lifetime_budget != null ? ` ${s.text("الميزانية الكاملة", "Lifetime budget")}: ${f.money(o.lifetime_budget)}.` : ` ${s.text("الميزانيات اليومية غير مدعومة؛ يلزم تحديد ميزانية كاملة وتاريخ انتهاء.", "Daily budgets are not supported; set a lifetime budget and an end date.")}`}</span>
        </div>
      )}
      {spendCheck.view}
      {action === "resume" && parents.length > 0 && (
        <p className="app-muted">{s.text(`ما زال ما فوقه متوقفاً (${parents.map((p) => p!.name).join("، ")})، فلن يبدأ الإنفاق حتى يعمل هو أيضاً.`, `What sits above it is still paused (${parents.map((p) => p!.name).join(", ")}), so nothing spends until that runs too.`)}</p>
      )}
      {action === "pause" && <p className="app-muted">{s.text("يتوقف الإنفاق على هذا العنصر. يمكن تشغيله لاحقاً.", "Spending on this stops. It can be turned on again later.")}</p>}
      {action === "rename" && <div className="app-fields"><Field full label={s.text("الاسم", "Name")}><input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></Field></div>}
      {action === "budget" && (
        <div className="app-fields">
          <Field full label={s.text(`الميزانية الكاملة (${ads?.currency ?? ""})`, `Lifetime budget (${ads?.currency ?? ""})`)} hint={`${s.text("الحالية", "Now")}: ${f.money(o.lifetime_budget)}`}>
            <input type="number" min={1} step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </Field>
          {raising && <div className="app-notice danger"><AlertCircle size={17} /><span>{s.text("ستزيد الميزانية الكاملة، ويُحجز فرق الميزانية مع رسوم الخدمة من المحفظة قبل إرسال التغيير.", "The lifetime budget goes up. The budget difference plus the service fee is held from the wallet before the change is sent.")}</span></div>}
        </div>
      )}
    </Modal>
  );
}
