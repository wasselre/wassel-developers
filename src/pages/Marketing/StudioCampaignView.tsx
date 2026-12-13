import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { Tabs } from '@/components/ui/standard/Tabs';
import { Overlay } from '@/components/ui/standard/Overlay';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { PostPreview, type PostPreviewProps, type PreviewFormat, type PreviewMedia } from '@/components/ui/standard/PostPreview';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import type { PageTag } from '@/components/ui/standard/PageTop';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { useSignedThumb } from '@/lib/files/signedViewUrlBatch';
import { MarketingFilterRow } from './MarketingFilterRow';
import { MarketingReadFeedback, useMarketingApi, useMarketingRead, useMarketingAction, marketingFailure } from './MarketingFeedback';
import { MarketingButton, MarketingFieldControl } from './StandardControls';
import { Fragment, createContext, useContext, useId, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type ReactNode } from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown, Filter, RefreshCw, X } from "lucide-react";
import { adAttributionApi, type AdAttributionApi, type AdLink, type AdLinkInput } from "@/lib/adAttribution/client";
import { dashboardsApi, type MarketingAds } from "@/lib/dashboards/client";
import {
  accountDay, addSums, costPer, deliveryLabel, deliveryTone, metaInsightsApi, placementLabel, rates, refreshLabel,
  type MetaCampaignNumbers, type MetaInsightsApi, type MetaObject,
} from "@/lib/metaInsights/client";
import {
  CAMPAIGN_PERIODS, TABLE_START, addDays, budgetOf, buildView, dayEnd, dayRows, dayStart, filterCount, firstDay, parseAmount, periodRange,
  rowStatus, runLabel, runState, tableRows,
  type AppNumbers, type CampaignPeriod, type ColumnKey, type NumberColumn, type RunState, type TableState, type ViewRow,
} from "@/lib/metaInsights/campaignView";
import type { MosAsset } from "@/lib/marketingOS/client";
import type { Content } from "@/lib/marketingOS/app";
import Thumb from "./components/Thumb";
import { useAssetUrls, useLatchedUrl } from "./lib/assetUrls";
import { AdLinkForm, RecentArrivals, ago, linkInput } from "./StudioAdLeads";
import { AdDetails, formats, type Formats } from "./StudioMetaNumbers";
import { dateText, Status } from "./StudioWorkspace";
import "./metaNumbers.css";
import "./campaignView.css";
import "./campaignPage.css";

/**
 * A paid campaign as it really is (docs/marketing-campaign-view.md): whether
 * it runs in Meta, then its results, ad sets and ads with every number. Meta
 * supplies delivery, spend and the rest; the app supplies the people — who
 * messaged from an ad, the leads and the new leads.
 */
export interface CampaignApis {
  meta: Pick<MetaInsightsApi, "campaign" | "refresh">;
  ads: (from: string, to: string, campaign: string | null) => Promise<MarketingAds>;
  attribution: Pick<AdAttributionApi, "links" | "recent" | "save">;
}
export const campaignApis: CampaignApis = { meta: metaInsightsApi, ads: dashboardsApi.ads, attribution: adAttributionApi };

/**
 * A table whose rows fold into cards where its own room is too small for its columns (campaignPage.css), so no column is out
 * of sight. `labels`: the column names after the first, shown over each value then; the first column is the card's title.
 */
export function FoldTable({ room, labels, long = false, children }: { room: "figures" | "wide"; labels: string[]; /** The last two columns hold sentences: they take twice the room. */ long?: boolean; children: ReactNode }) {
  const names = Object.fromEntries(labels.map((label, index) => [`--fold-${index + 2}`, JSON.stringify(label)]));
  return <div className={`campaign-fold campaign-fold--${room}${long ? " campaign-fold--long" : ""}`} style={names as CSSProperties}>{children}</div>;
}

/** A wide table's own box: it scrolls sideways, and the keyboard reaches it by name and scrolls it with the arrow keys. */
function ScrollTable({ name, children }: { name: string; children: ReactNode }) {
  // A browser leaves a button that is half out of the box where it is when Tab reaches it; a click moves nothing.
  const show = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget && event.target.matches(":focus-visible")) event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  return <div className="app-table-wrap app-meta-wrap campaign-scroll" role="region" aria-label={name} tabIndex={0} onFocus={show}>{children}</div>;
}

/** Below this width of its own, the page shows ad sets and ads as the cards a phone gets: their eleven columns need more. */
const CARDS_UNDER = 900;
function useTightRoom() {
  const ref = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const look = () => { if (node.clientWidth) setTight(node.clientWidth < CARDS_UNDER); };
    const watch = new ResizeObserver(look);
    watch.observe(node);
    look();
    return () => watch.disconnect();
  }, []);
  return [ref, tight] as const;
}

/** The tab re-reads the stored numbers this often while open (Meta's import runs every 15 minutes). */
const RELOAD_MS = 5 * 60_000;

interface Numbers {
  loading: boolean; feedback?: ReactNode; retry?: () => Promise<void>;
  meta: MetaCampaignNumbers | null; metaError: string;
  /** The app's people per ad (app_marketing_ads), one answer per Meta campaign. */
  apps: MarketingAds[] | null; appError: string;
  links: AdLink[] | null; canManage: boolean;
  /** The account days the numbers cover. */
  range: { from: string; to: string } | null;
  /** The period these numbers were read for: while a new period loads, the numbers on screen are still the last one's. */
  read: CampaignPeriod | null;
}
const EMPTY: Numbers = { loading: true, meta: null, metaError: "", apps: null, appError: "", links: null, canManage: false, range: null, read: null };

/** Meta first (it knows the account's today and when the campaign started), then the app's people for the same days. */
export function useCampaignNumbers(campaignId: string, period: CampaignPeriod, apis: CampaignApis, tick: number, people = true): Numbers {
  const ar = useStandardLanguage() === 'ar';
  const metaApi = useMarketingApi(apis.meta), attribution = useMarketingApi(apis.attribution);
  const adsApi = useMarketingApi(useMemo(() => ({ read: apis.ads }), [apis.ads]));
  const readTicket = useRef(0), partialFailure = useRef(false);
  const q = useMarketingRead(async () => {
      const request = ++readTicket.current;
      const guess = periodRange(period, accountDay(new Date().toISOString()));
      let meta: MetaCampaignNumbers | null = null;
      meta = await metaApi.campaign(campaignId, guess.from, guess.to);
      const today = meta?.today ?? guess.to;
      const r = periodRange(period, today);
      const start = r.from ?? firstDay(meta) ?? today;
      // The app's ad numbers cover at most 400 days.
      const from = start < addDays(r.to, -399) ? addDays(r.to, -399) : start;
      const ids = meta?.meta_campaign_ids ?? [];
      let apps: MarketingAds[] | null = null;
      let links: AdLink[] | null = null;
      let canManage = false;
      let appError = "";
      if (people && meta) {
        const adIds = new Set(meta.objects.filter((o) => o.level === "ad").map((o) => o.meta_id));
        const [a, l] = await Promise.allSettled([
          Promise.all(ids.map((id) => adsApi.read(dayStart(from), dayEnd(r.to), id))),
          attribution.links(dayStart(from), dayEnd(r.to)),
        ]);
        if (a.status === "fulfilled") apps = a.value; else appError = marketingFailure(ar);
        if (l.status === "fulfilled") {
          links = l.value.links.filter((x) => x.campaign_id === campaignId || adIds.has(x.meta_ad_id));
          canManage = l.value.can_manage;
        } else appError ||= marketingFailure(ar);
      }
      if (request === readTicket.current) partialFailure.current = Boolean(appError);
      return { loading: false, meta, metaError: '', apps, appError, links, canManage, range: { from, to: r.to }, read: period };
  }, [campaignId, period, tick, people]);
  const retry = async () => { if (!await q.reload() || partialFailure.current) throw new Error('campaign_read_refused'); };
  return { ...EMPTY, ...(q.data ?? {}), loading: q.loading, metaError: q.error ?? '', feedback: <><MarketingReadFeedback reads={[q]} />{q.data?.appError && <FailureBanner placement="in-place" message={q.data.appError} attempt={readTicket.current} onRetry={retry} />}</>, retry };

}

/** One of a creative's final files: `final` (feed) or `final_vertical` (stories and reels). `ratio`: its shape, when the app knows it. */
export interface CreativeImage { fileId: string | null; kind: string | null; role: string; thumbUrl?: string | null; ratio?: string | null }
/**
 * The design the app holds for a Meta ad (its final files, feed first), for the ads table and its popup. `approved`: the
 * words and files as they were approved, for the ad shown beside the results.
 */
export interface Creative { title: string; images: CreativeImage[]; approved?: { caption: string; images: CreativeImage[] } | null }

/** What a person approved for a content item: its caption and its files (mos_content.data.app_approval). */
export function approvalOf(content: Pick<Content, "data"> | undefined): { caption: string; fileIds: string[] } | null {
  const saved = content?.data.app_approval as { caption?: unknown; files?: unknown } | null | undefined;
  if (!saved || typeof saved !== "object") return null;
  const files = Array.isArray(saved.files) ? saved.files as { file_id?: unknown }[] : [];
  return { caption: typeof saved.caption === "string" ? saved.caption : "", fileIds: files.flatMap((x) => (typeof x?.file_id === "string" ? [x.file_id] : [])) };
}

const SHAPES: PreviewFormat[] = ["4:5", "9:16", "1:1", "16:9", "1.91:1", "16:19"];
const shapeValue = (shape: string) => { const [w, h] = shape.split(":").map(Number); return w! / h!; };
/** The preview shape closest to a file's own size; the preview never cuts or stretches the file. */
export const formatOf = (width: number, height: number): PreviewFormat | undefined => (width > 0 && height > 0
  ? SHAPES.reduce((best, shape) => (Math.abs(shapeValue(shape) - width / height) < Math.abs(shapeValue(best) - width / height) ? shape : best)) : undefined);
const formatOfImage = (image: CreativeImage): PreviewFormat => SHAPES.find((shape) => shape === image.ratio) ?? (image.role === "final_vertical" ? "9:16" : "4:5");

/**
 * The ad in the shared device, as Instagram shows a sponsored post. It says only what the app holds: the approved file,
 * the approved caption, the connected account and, once the ad runs, Meta's own counts for it. The app stores no ad
 * headline and no button label for this page, so neither is drawn.
 */
export function AdDevice({ ar, account, media, caption, format, emptyText, switchable = false, label, platform = "instagram", stats, publishedAt }: {
  ar: boolean; account?: string; media?: PreviewMedia | null; caption?: string; format?: PreviewFormat; emptyText?: string; switchable?: boolean; label?: string;
  platform?: "instagram" | "facebook"; stats?: PostPreviewProps["stats"]; publishedAt?: string;
}) {
  return <DevicePreview label={label ?? (ar ? "كيف سيظهر الإعلان" : "How the ad will look")} switchable={switchable}>
    <PostPreview kind="ad" platform={platform} sponsored stats={stats} publishedAt={publishedAt} format={format} account={{ name: account || (ar ? "الحساب المربوط" : "Connected account"), handle: platform === "instagram" ? account : undefined }} media={media ? [media] : []} caption={caption || undefined} emptyText={emptyText} />
  </DevicePreview>;
}

type Tab = "results" | "sets" | "ads" | "content" | "arrivals";

/**
 * The campaign page under its title: the Meta state, a period, and the tabs.
 * A campaign that is not in Meta shows `setup` (creating it in Meta) and its content.
 * A campaign linked in Meta shows `workflow` above the tabs: its paused ad steps, which draw themselves only
 * while a step is unfinished, so a rejected or unconfirmed step can still be retried or rechecked.
 */
export function CampaignLive({ campaignId, projectId, ar, apis = campaignApis, content, contentCount, setup, workflow, creativeOf, metaCreated = false, head, project, account }: {
  campaignId: string; projectId: string | null; ar: boolean; apis?: CampaignApis;
  content: ReactNode; contentCount: number; setup: ReactNode; workflow?: ReactNode | ((running: boolean) => ReactNode); creativeOf?: (metaAdId: string) => Creative | null;
  /** The campaign box in `setup` reports the paused campaign created in Meta, before the app links it. */
  metaCreated?: boolean;
  /** Draws the page's head. Before the campaign is linked its whole state is one word, so it sits beside the title. */
  head?: (status: PageTag | null) => ReactNode;
  /** The campaign's project. Before Meta the plan beside the steps names it, so it is drawn once the campaign is linked (P13.S2.1). */
  project?: ReactNode;
  /** The connected account's name, for the ad shown beside the results. */
  account?: string;
}) {
  const t = (a: string, e: string) => (ar ? a : e);
  const [period, setPeriod] = useState<CampaignPeriod>("all");
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>("results");
  const [setFilter, setSetFilter] = useState<string | null>(null);
  // Each table's sort and filters, kept while moving between tabs.
  const [setsTable, setSetsTable] = useState<TableState>(TABLE_START);
  const [adsTable, setAdsTable] = useState<TableState>(TABLE_START);
  const refreshAction = useMarketingAction(), metaApi = useMarketingApi(apis.meta);
  const refreshing = refreshAction.busy;
  const [note, setNote] = useState("");
  const d = useCampaignNumbers(campaignId, period, apis, tick);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((x) => x + 1), RELOAD_MS);
    return () => window.clearInterval(timer);
  }, []);

  const linked = !!d.meta?.meta_campaign_ids.length;
  // While a reload runs (a new period, the 5-minute reload, Refresh) the numbers are briefly absent: keep the last
  // known linked state for this campaign so the paused ad steps are not unmounted mid-run.
  const lastLinked = useRef<{ campaignId: string; linked: boolean; on: boolean } | null>(null);
  if (d.meta) lastLinked.current = { campaignId, linked, on: d.meta.objects.some((o) => o.level === "campaign" && o.effective_status === "ACTIVE") };
  const workflowShown = d.meta ? linked : lastLinked.current?.campaignId === campaignId && lastLinked.current.linked;
  // The campaign's first day with numbers, known from a «since start» read and kept while a shorter period shows.
  const started = useRef<{ campaignId: string; day: string | null } | null>(null);
  if (d.meta && d.read === "all") started.current = { campaignId, day: firstDay(d.meta) };
  const startedOn = started.current?.campaignId === campaignId ? started.current.day : null;
  const state = runState(d.meta, linked, metaCreated);
  const view = useMemo(() => buildView(d.meta, d.apps, d.links), [d.meta, d.apps, d.links]);
  const f = formats(ar, d.meta?.currency ?? null);
  const inMeta = linked || d.loading;
  // Meta unreadable (no access): neither its numbers nor the offer to create the campaign there.
  const unknown = !d.meta && !!d.metaError;

  const refresh = refreshAction.bind('refresh-meta-numbers', async () => { setNote(refreshLabel((await metaApi.refresh()).outcome, ar)); setTick((value) => value + 1); }, undefined, refreshing || Boolean(d.meta?.running));

  const tabs: [Tab, string][] = inMeta
    ? [["results", t("النتائج", "Results")], ["sets", `${t("المجموعات الإعلانية", "Ad sets")} (${f.n(view.sets.length)})`],
      ["ads", `${t("الإعلانات", "Ads")} (${f.n(view.ads.length)})`], ["content", `${t("المحتوى", "Content")} (${f.n(contentCount)})`],
      ["arrivals", t("آخر الواصلين", "Latest arrivals")]]
    : [["content", `${t("المحتوى", "Content")} (${f.n(contentCount)})`]];
  const shown: Tab = tabs.some(([k]) => k === tab) ? tab : tabs[0]![0];

  // Not linked yet: one word, beside the title. Linked: the state, its facts and the period share one card.
  const [room, tight] = useTightRoom();
  const beside = !!head && !!d.meta && !linked && !d.loading;

  return (
    <div className="app-camp campaign-page" ref={room}>
      {head?.(beside ? { key: "state", label: runLabel(state.key, ar), tone: CHIP[state.tone] } : null)}
      {d.feedback}{refreshAction.feedback}
      {!beside && <div className="campaign-status">
      <StatusPanel state={state} meta={d.meta} metaError={d.metaError} loading={d.loading} ar={ar} f={f}
        refreshing={refreshing} note={note} onRefresh={refresh} />
      {inMeta && (
        <div className="app-camp-bar">
          <ChoiceButtons label={t('الفترة', 'Period')} value={period} options={CAMPAIGN_PERIODS.map((value) => ({ value, label: periodLabel(value, ar) }))} onChange={(value) => setPeriod(value as CampaignPeriod)} />
          {d.range && <span className="app-meta-muted">{dateText(d.range.from, ar)} {ar ? "←" : "→"} {dateText(d.range.to, ar)}{d.loading && <> · {t("جارٍ التحميل…", "Loading…")}</>}</span>}
          {linked && project && <span className="campaign-status__project">{project}</span>}
        </div>
      )}
      {unknown && project}
      </div>}
      {workflowShown && (typeof workflow === "function" ? workflow(!!lastLinked.current?.on) : workflow)}
      {!inMeta && !unknown && setup}
      <Tabs label={t('أقسام الحملة', 'Campaign sections')} selectedKey={shown} onChange={(key) => setTab(key as Tab)} items={tabs.map(([key, label]) => ({ key, label, content: null }))} />
      {d.appError && inMeta && shown !== "content" && (
        <p className="app-notice">{t("أرقام التطبيق (من راسل والعملاء) غير متاحة لحسابك: ", "The app's numbers (who messaged, leads) are not available to your account: ")}{d.appError}</p>
      )}
      {shown === "results" && <Results d={d} view={view} period={period} ar={ar} f={f} creativeOf={creativeOf} account={account} startedOn={startedOn} />}
      {shown === "sets" && (
        <SetsTable rows={view.sets} ads={view.ads} table={setsTable} onTable={setSetsTable} cards={tight} ar={ar} f={f}
          onAds={(id) => { setSetFilter(id); setTab("ads"); }} />
      )}
      {shown === "ads" && (
        <AdsTab rows={view.ads} sets={view.sets} filter={setFilter} onFilter={setSetFilter} table={adsTable} onTable={setAdsTable} cards={tight} ar={ar} f={f}
          creativeOf={creativeOf} canManage={d.canManage} campaignId={campaignId} projectId={projectId} apis={apis} account={account} startedOn={startedOn} onSaved={() => setTick((x) => x + 1)} />
      )}
      {shown === "content" && content}
      {shown === "arrivals" && <Arrivals campaignId={campaignId} apis={apis} ar={ar} />}
    </div>
  );
}

const PERIOD: Record<CampaignPeriod, [string, string]> = {
  all: ["Since start", "منذ البداية"], today: ["Today", "اليوم"], yesterday: ["Yesterday", "أمس"], "7d": ["Last 7 days", "آخر 7 أيام"], "30d": ["Last 30 days", "آخر 30 يومًا"],
};
const periodLabel = (p: CampaignPeriod, ar: boolean) => PERIOD[p][ar ? 1 : 0];

/** The campaign's state as the page's chip (P11.1). The campaigns list keeps RunBadge. */
const CHIP: Record<RunState["tone"], StatusTone> = { success: "success", danger: "danger", attention: "sand", neutral: "sand" };
/** Running or not, as one coloured dot and a word. */
export function RunBadge({ state, ar }: { state: RunState; ar: boolean }) {
  return <span className={`app-run app-run-${state.tone}`}><i className={`app-dot ${state.tone}`} />{runLabel(state.key, ar)}</span>;
}

function StatusPanel({ state, meta, metaError, loading, ar, f, refreshing, note, onRefresh }: {
  state: RunState; meta: MetaCampaignNumbers | null; metaError: string; loading: boolean; ar: boolean; f: Formats;
  refreshing: boolean; note: string; onRefresh: () => void;
}) {
  const t = (a: string, e: string) => (ar ? a : e);
  if (!meta) {
    return (
      <div className="app-camp-status" role="status">
        {loading ? <span className="app-meta-muted">{t("جارٍ قراءة حالة الحملة في Meta…", "Reading the campaign's state in Meta…")}</span>
          : metaError ? <span className="app-meta-muted">{t("تعذّرت قراءة حالة الحملة في Meta.", "The state at Meta could not be read.")}</span>
          : <span className="app-meta-muted">{t("حالة Meta غير متاحة لحسابك.", "The Meta state is not available to your account.")}</span>}
      </div>
    );
  }
  const lastRun = meta.last_run;
  const failed = !!lastRun && ["error", "rate_limited", "expired"].includes(lastRun.status);
  const campaigns = meta.objects.filter((o) => o.level === "campaign");
  const budget = campaigns.map(budgetOf).find(Boolean) ?? null;
  return (
    <div className="app-camp-status" role="status">
      <div className="app-camp-status-main">
        <span className="app-run"><StatusChip tone={CHIP[state.tone]}>{runLabel(state.key, ar)}</StatusChip></span>
        {state.key !== "not_in_meta" && state.key !== "created_paused" && state.key !== "waiting" && (
          <span className="app-camp-facts">
            {t(`${f.n(state.activeSets)} من ${f.n(state.sets)} مجموعات تعمل`, `${state.activeSets} of ${state.sets} ad sets on`)}
            {" · "}{t(`${f.n(state.activeAds)} من ${f.n(state.ads)} إعلانات تعمل`, `${state.activeAds} of ${state.ads} ads on`)}
            {state.todaySpend != null && <> · {t("صرفت اليوم", "spent today")} <strong><bdi dir="ltr">{f.money(state.todaySpend)}</bdi></strong></>}
            {budget && <> · {budget.kind === "daily" ? t(`${f.money(budget.amount)} يومياً`, `${f.money(budget.amount)} a day`) : t(`ميزانية ${f.money(budget.amount)}`, `budget ${f.money(budget.amount)}`)}</>}
          </span>
        )}
      </div>
      {state.key !== "not_in_meta" && state.key !== "created_paused" && (
        <div className="app-camp-status-side">
          <span className="app-meta-muted">
            {!meta.enabled ? t("استيراد أرقام Meta غير مفعّل.", "Importing Meta numbers is off.")
              : meta.updated_at ? <>{t("من Meta", "From Meta")} {ago(meta.updated_at, ar)}</> : t("لم يُستورد شيء بعد.", "Nothing imported yet.")}
            {meta.running && <> · {t("يجري التحديث…", "Updating…")}</>}
            {note && <> · {note}</>}
          </span>
          {failed && <Status tone="attention">{t("تعثّر آخر تحديث", "The last update failed")}</Status>}
          {meta.enabled && (
            <MarketingButton className="app-btn" disabled={refreshing || meta.running} onClick={onRefresh}>
              <RefreshCw size={14} />{refreshing ? t("جارٍ التحديث…", "Updating…") : t("تحديث الآن", "Refresh now")}
            </MarketingButton>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ results
/**
 * The counts drawn under the ad. Meta gives one total over every platform the ad ran on, so it is one post's own count only
 * when the campaign ran on one platform. The placements cover the chosen period and the total covers the ad's life, so
 * only «since start» can show that. Otherwise the preview gets no counts; the totals stay in the figures beside it.
 */
export function adStats(placements: { platform: string }[], period: CampaignPeriod, obj: Pick<MetaObject, "total" | "period"> | null): PostPreviewProps["stats"] {
  const platforms = new Set(placements.map((x) => x.platform));
  if (period !== "all" || platforms.size !== 1 || !(platforms.has("instagram") || platforms.has("facebook")) || !obj) return undefined;
  const { total, period: sum } = obj;
  return { likes: total?.reactions ?? sum?.reactions, comments: total?.comments ?? sum?.comments, shares: total?.shares ?? sum?.shares };
}

/**
 * The day an ad that has been shown to people is dated from: its campaign's first day with numbers. The app's read holds no
 * start of the ad's own (Meta's total is dated from the start of the report, not of the ad). An ad nobody has seen yet has none.
 */
export function adOutSince(obj: Pick<MetaObject, "total" | "period"> | null, startedOn: string | null): string | undefined {
  return startedOn && ((obj?.total?.reach ?? 0) > 0 || (obj?.total?.impressions ?? 0) > 0 || (obj?.period?.impressions ?? 0) > 0) ? startedOn : undefined;
}

/** The ad that spent the most among those whose approved design the app holds, as people meet it. */
function ResultsAd({ name, approved, account, platform, stats, publishedAt, ar }: { name: string; approved: NonNullable<Creative["approved"]>; account?: string; platform?: "instagram" | "facebook"; stats?: PostPreviewProps["stats"]; publishedAt?: string; ar: boolean }) {
  const image = approved.images[0]!;
  const assets = useMemo(() => [{ file_id: image.fileId, url: null, thumb_url: image.thumbUrl ?? null, kind: (image.kind ?? "design") as MosAsset["kind"], mime_type: null }], [image.fileId, image.thumbUrl, image.kind]);
  const urls = useAssetUrls(assets);
  // Signed links are renewed while the page is open; the ad keeps its first one, so a playing video never restarts.
  const { url } = useLatchedUrl(urls.urlFor(assets[0]) ?? urls.thumbFor(assets[0]), image.fileId ?? image.thumbUrl ?? null);
  return <section className="campaign-card" aria-label={ar ? "الإعلان" : "The ad"}>
    <div className="campaign-card__head"><h4>{ar ? "الإعلان" : "The ad"}</h4></div>
    <p className="campaign-card__text">{name}</p>
    <AdDevice ar={ar} account={account} platform={platform} stats={stats} publishedAt={publishedAt} caption={approved.caption} format={formatOfImage(image)} switchable media={url ? { type: image.kind === "video" ? "video" : "image", url, alt: name } : null}
      emptyText={urls.error ? (ar ? "تعذّر عرض الملف." : "The file could not be shown.") : ar ? "جارٍ التحميل…" : "Loading…"} />
  </section>;
}

function Results({ d, view, period, ar, f, creativeOf, account, startedOn }: { d: Numbers; view: ReturnType<typeof buildView>; period: CampaignPeriod; ar: boolean; f: Formats; creativeOf?: (metaAdId: string) => Creative | null; account?: string; startedOn: string | null }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const campaigns = view.campaigns.map((r) => r.obj!);
  const p = addSums(campaigns.map((o) => o.period));
  const today = addSums(campaigns.map((o) => o.today));
  const rt = rates(p);
  const spend = p?.spend ?? (d.meta?.updated_at ? 0 : null);
  const reach = period === "all" ? campaigns.reduce<number | null>((a, o) => (o.total?.reach == null ? a : (a ?? 0) + o.total.reach), null) : null;
  const app = view.total;
  const figure = (value: string) => <bdi dir="ltr">{value}</bdi>;
  const metaFacts: Fact[] = [
    [t("الظهور", "Impressions"), f.n(p?.impressions), null],
    [t("الوصول", "Reach"), f.n(reach), period === "all" ? null : t("يُحسب منذ البداية فقط", "Only since the start")],
    [t("نقرات الرابط", "Link clicks"), f.n(p?.link_clicks), t(`${f.money(rt.cost_per_link_click)} للنقرة`, `${f.money(rt.cost_per_link_click)} each`)],
    [t("نسبة النقر CTR", "CTR (link)"), f.pct(rt.link_ctr), null],
    ["CPM", f.money(rt.cpm), t("لكل 1,000 ظهور", "per 1,000 impressions")],
  ];
  const appFacts: Fact[] = [
    [t("عملاء جدد", "New leads"), f.n(app?.newLeads), costLine(spend, app?.newLeads, ar, f)],
    [t("مواعيد", "Bookings"), f.n(app?.booked), costLine(spend, app?.booked, ar, f)],
    [t("زيارات", "Visits"), f.n(app?.visited), costLine(spend, app?.visited, ar, f)],
  ];
  const ad = view.ads.flatMap((row) => { const approved = creativeOf?.(row.key)?.approved; return approved?.images.length ? [{ row, approved }] : []; })[0] ?? null;
  const stats = adStats(d.meta?.placements ?? [], d.read ?? period, ad?.row.obj ?? null);
  // A campaign that ran on Facebook alone is not drawn as Instagram.
  const platforms = new Set((d.meta?.placements ?? []).map((x) => x.platform));
  const platform = platforms.size > 0 && !platforms.has("instagram") ? "facebook" as const : "instagram" as const;
  const days = dayRows(d.meta, d.apps);
  return (
    <section className="campaign-results" aria-label={t("النتائج", "Results")}>
      <KeyFigures label={t("النتائج", "Results")} className="campaign-figures" items={[
        { key: "spend", label: t("الصرف", "Spend"), value: figure(f.money(spend)), kind: "figure", hint: period === "all" || period === "7d" || period === "30d" ? t(`اليوم ${f.money(today?.spend ?? 0)}`, `today ${f.money(today?.spend ?? 0)}`) : undefined },
        { key: "leads", label: t("العملاء", "Leads"), value: figure(f.n(app?.leads)), kind: "figure" },
        { key: "cost", label: t("تكلفة العميل", "Cost per lead"), value: figure(f.money(costPer(spend, app?.leads))), kind: "figure" },
        { key: "messaged", label: t("راسلوا من الإعلانات", "Messaged from the ads"), value: figure(f.n(app?.messaged)), kind: "figure", hint: costLine(spend, app?.messaged, ar, f) ?? undefined },
      ]} />
      <div className={ad ? "campaign-columns" : "campaign-main"}>
      <div className="campaign-main">
      <div className="campaign-pair">
        <section className="campaign-card"><div className="campaign-card__head"><h4>{t("من Meta", "From Meta")}</h4></div><Facts rows={metaFacts} /></section>
        <section className="campaign-card"><div className="campaign-card__head"><h4>{t("من التطبيق", "From the app")}</h4>
          <HelpButton topic={t("أرقام التطبيق", "The app's numbers")}>
            {t("يُحسب من راسل والعملاء والجدد في التطبيق من رسائل واتساب التي تحمل رقم الإعلان، لا من «محادثات» Meta: تعدّ Meta أشخاصاً لم يصلوا إلى واتساب.",
              "Who messaged, leads and new leads come from the WhatsApp messages that carry the ad's ID, not Meta's «conversations»: Meta counts people who never reached WhatsApp.")}
          </HelpButton></div><p className="campaign-card__text">{t("من راسل فعلاً عبر واتساب", "People who actually messaged on WhatsApp")}</p><Facts rows={appFacts} /></section>
      </div>
      <h4>{t("يوماً بيوم", "Day by day")}</h4>
      {days.length ? (
        <FoldTable room="figures" labels={[t("الصرف", "Spend"), t("الظهور", "Impressions"), t("نقرات الرابط", "Link clicks"), "CTR", "CPM", t("العملاء", "Leads"), t("تكلفة العميل", "Cost per lead")]}>
        <div className="app-table-wrap">
          <table className="app-table app-meta-table">
            <thead>
              <tr className="app-meta-band"><th /><th colSpan={5}>{t("من Meta", "From Meta")}</th><th colSpan={2}>{t("من التطبيق", "From the app")}</th></tr>
              <tr>
                <th>{t("اليوم", "Day")}</th><th>{t("الصرف", "Spend")}</th><th>{t("الظهور", "Impressions")}</th><th>{t("نقرات الرابط", "Link clicks")}</th>
                <th>CTR</th><th>CPM</th><th>{t("العملاء", "Leads")}</th><th>{t("تكلفة العميل", "Cost per lead")}</th>
              </tr>
            </thead>
            <tbody>
              {days.map((x) => {
                const r = rates(x.meta);
                return (
                  <tr key={x.day}>
                    <td>{dateText(x.day, ar)}</td><td><bdi dir="ltr">{f.money(x.meta?.spend ?? 0)}</bdi></td><td><bdi dir="ltr">{f.n(x.meta?.impressions ?? 0)}</bdi></td>
                    <td><bdi dir="ltr">{f.n(x.meta?.link_clicks ?? 0)}</bdi></td><td><bdi dir="ltr">{f.pct(r.link_ctr)}</bdi></td><td><bdi dir="ltr">{f.money(r.cpm)}</bdi></td>
                    <td><bdi dir="ltr">{f.n(x.leads)}</bdi></td><td><bdi dir="ltr">{f.money(costPer(x.meta?.spend, x.leads))}</bdi></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </FoldTable>
      ) : <EmptyLine message={t("لا أيام بصرف في هذه الفترة.", "No days with delivery in this period.")} />}
      {(d.meta?.placements.length ?? 0) > 0 && (
        <>
          <h4>{t("أين ظهرت الإعلانات", "Where the ads showed")}</h4>
          <FoldTable room="figures" labels={[t("الصرف", "Spend"), t("النسبة", "Share"), t("الظهور", "Impressions"), t("نقرات الرابط", "Link clicks"), "CTR", "CPM"]}><Placements rows={d.meta!.placements} ar={ar} f={f} /></FoldTable>
        </>
      )}
      </div>
      {ad && <ResultsAd name={ad.row.name} approved={ad.approved} account={account} platform={platform} stats={stats} publishedAt={adOutSince(ad.row.obj, startedOn)} ar={ar} />}
      </div>
    </section>
  );
}

function costLine(spend: number | null, count: number | null | undefined, ar: boolean, f: Formats) {
  const v = costPer(spend, count);
  return v == null ? null : ar ? `${f.money(v)} للواحد` : `${f.money(v)} each`;
}

/** A figure's name, its value, and the small line under it. */
type Fact = [string, string, string | null];
function Facts({ rows }: { rows: Fact[] }) {
  return <dl className="campaign-facts">{rows.map(([label, value, sub]) => <div key={label}><dt>{label}</dt><dd><strong><bdi dir="ltr">{value}</bdi></strong>{sub && <small>{sub}</small>}</dd></div>)}</dl>;
}

function Placements({ rows, ar, f }: { rows: MetaCampaignNumbers["placements"]; ar: boolean; f: Formats }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const all = rows.reduce((a, r) => a + r.spend, 0);
  return (
    <div className="app-table-wrap">
      <table className="app-table app-meta-table">
        <thead><tr>
          <th>{t("الموضع", "Placement")}</th><th>{t("الصرف", "Spend")}</th><th>{t("النسبة", "Share")}</th><th>{t("الظهور", "Impressions")}</th>
          <th>{t("نقرات الرابط", "Link clicks")}</th><th>CTR</th><th>CPM</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => {
            const rt = rates(r);
            return (
              <tr key={r.platform + r.position}>
                <td>{placementLabel(r.platform, r.position, ar)}</td><td><bdi dir="ltr">{f.money(r.spend)}</bdi></td><td><bdi dir="ltr">{f.pct(all ? (r.spend / all) * 100 : null)}</bdi></td>
                <td><bdi dir="ltr">{f.n(r.impressions)}</bdi></td><td><bdi dir="ltr">{f.n(r.link_clicks)}</bdi></td><td><bdi dir="ltr">{f.pct(rt.link_ctr)}</bdi></td><td><bdi dir="ltr">{f.money(rt.cpm)}</bdi></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ ad sets and ads
/** Meta's state of one row: a dot and a word, plus "issue" when Meta flags one. */
function RowStatus({ o, ar }: { o: MetaObject | null; ar: boolean }) {
  if (!o) return <span className="app-dot-label"><i className="app-dot neutral" />{ar ? "لم تُبلغ عنه Meta" : "Not reported by Meta"}</span>;
  const tone = o.issues.length ? "danger" : deliveryTone(o.effective_status);
  return <span className="app-dot-label"><i className={`app-dot ${tone}`} />{deliveryLabel(o.effective_status, ar)}{o.issues.length > 0 && (ar ? " · تنبيه" : " · issue")}</span>;
}

/** The band over the numbers: which come from Meta, which from the app. */
function Band({ meta, app, ar }: { meta: number; app: number; ar: boolean }) {
  return (
    <tr className="app-meta-band">
      <th />
      <th colSpan={meta}>{ar ? "من Meta" : "From Meta"}</th>
      <th colSpan={app}>{ar ? "من التطبيق" : "From the app"}</th>
    </tr>
  );
}

function MetaCells({ o, f }: { o: MetaObject | null; f: Formats }) {
  const p = o?.period ?? null;
  const rt = rates(p);
  return (
    <>
      <td><bdi dir="ltr">{f.money(p?.spend ?? (o ? 0 : null))}</bdi></td><td><bdi dir="ltr">{f.n(p?.impressions ?? (o ? 0 : null))}</bdi></td><td><bdi dir="ltr">{f.n(p?.link_clicks ?? (o ? 0 : null))}</bdi></td>
      <td><bdi dir="ltr">{f.pct(rt.link_ctr)}</bdi></td><td><bdi dir="ltr">{f.money(rt.cpm)}</bdi></td>
    </>
  );
}
const META_HEAD = (ar: boolean): [NumberColumn, string][] => [["spend", ar ? "الصرف" : "Spend"], ["impressions", ar ? "الظهور" : "Impressions"],
  ["link_clicks", ar ? "نقرات الرابط" : "Link clicks"], ["ctr", "CTR"], ["cpm", "CPM"]];

function AppCells({ app, spend, f, booked }: { app: AppNumbers | null; spend: number | null; f: Formats; booked?: boolean }) {
  return (
    <>
      <td><bdi dir="ltr">{f.n(app?.messaged)}</bdi></td><td><bdi dir="ltr">{f.n(app?.leads)}</bdi></td><td><bdi dir="ltr">{f.n(app?.newLeads)}</bdi></td>
      <td><strong><bdi dir="ltr">{f.money(costPer(spend, app?.leads))}</bdi></strong></td>
      {booked && <td><bdi dir="ltr">{f.n(app?.booked)}</bdi></td>}
    </>
  );
}
const APP_HEAD = (ar: boolean, booked = false): [NumberColumn, string][] => [["messaged", ar ? "راسلوا" : "Messaged"], ["leads", ar ? "العملاء" : "Leads"],
  ["new_leads", ar ? "جدد" : "New"], ["cost_per_lead", ar ? "تكلفة العميل" : "Cost per lead"],
  ...(booked ? [["booked", ar ? "مواعيد" : "Bookings"] as [NumberColumn, string]] : [])];

/** What the app knows of a row, for the all-numbers panel. */
const appItems = (row: ViewRow, ar: boolean, f: Formats): [string, ReactNode][] => {
  const spend = row.obj?.period?.spend ?? null;
  const t = (a: string, e: string) => (ar ? a : e);
  if (!row.app) return [[t("الأشخاص", "People"), t("لم يصل عميل من هذا الإعلان بعد", "No customer has arrived from this ad yet")]];
  return [
    [t("راسلوا", "Messaged"), f.n(row.app.messaged)], [t("تكلفة من راسل", "Cost per person who messaged"), f.money(costPer(spend, row.app.messaged))],
    [t("العملاء", "Leads"), f.n(row.app.leads)], [t("تكلفة العميل", "Cost per lead"), f.money(costPer(spend, row.app.leads))],
    [t("عملاء جدد", "New leads"), f.n(row.app.newLeads)], [t("تكلفة العميل الجديد", "Cost per new lead"), f.money(costPer(spend, row.app.newLeads))],
    [t("مواعيد", "Bookings"), f.n(row.app.booked)], [t("زيارات", "Visits"), f.n(row.app.visited)],
  ];
};

/** The open/closed arrow at the start of a row. */
function Fold({ open, ar }: { open: boolean; ar: boolean }) {
  return <span className="app-camp-fold" aria-hidden="true">{open ? "▾" : ar ? "◂" : "▸"}</span>;
}

/** A row's all-numbers panel: its close button first, then the caller's actions. */
function DetailActions({ ar, onClose, children }: { ar: boolean; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="app-actions app-camp-detail-actions">
      <MarketingButton className="app-btn" onClick={onClose}><X size={14} />{ar ? "إغلاق" : "Close"}</MarketingButton>
      {children}
    </div>
  );
}

interface TableProps { table: TableState; onTable: (s: TableState) => void }

interface CampaignFilterControls { scope: string; active: ColumnKey | null; open: (col: ColumnKey, label: string) => void; close: () => void }
const CampaignFilterContext = createContext<CampaignFilterControls | null>(null);
/** The dialog belongs to the list, so changing between cards and a table never destroys it. */
function useCampaignFilterDialog({ table, onTable, ar, statuses }: TableProps & { ar: boolean; statuses: string[] }) {
  const scope = useId(), restore = useRef<ColumnKey | null>(null);
  const [active, setActive] = useState<{ col: ColumnKey; label: string } | null>(null);
  const close = () => { restore.current = active?.col ?? null; setActive(null); };
  useEffect(() => {
    if (active || !restore.current) return;
    const col = restore.current; restore.current = null;
    // The list survives responsive markup changes; select its current opener after modal cleanup.
    const timer = setTimeout(() => {
      const opener = document.querySelector<HTMLButtonElement>(`button[data-campaign-filter="${scope}:${col}"]`);
      if (!opener) return;
      const choices = opener.closest('details'); if (choices) choices.open = true;
      opener.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [active, scope]);
  return { value: { scope, active: active?.col ?? null, open: (col: ColumnKey, label: string) => setActive({ col, label }), close },
    dialog: active ? <ColumnFilter {...active} table={table} onTable={onTable} ar={ar} statuses={statuses} onClose={close} /> : null };
}

/** The statuses a table's name filter offers: those its rows have, running first. */
const statusesOf = (rows: ViewRow[]) =>
  [...new Set(rows.map(rowStatus))].sort((a, b) => Number(b === "ACTIVE") - Number(a === "ACTIVE") || a.localeCompare(b));

/** The head row: each column's name sorts by it (again to reverse); its funnel opens its filter. */
function HeadRow({ first, cols, statuses, ar, ...p }: TableProps & { first: string; cols: [NumberColumn, string][]; statuses: string[]; ar: boolean }) {
  return (
    <tr>
      <ColumnHead col="name" label={first} statuses={statuses} ar={ar} {...p} />
      {cols.map(([col, label]) => <ColumnHead key={col} col={col} label={label} statuses={statuses} ar={ar} {...p} />)}
    </tr>
  );
}

function ColumnHead(p: TableProps & { col: ColumnKey; label: string; statuses: string[]; ar: boolean }) {
  const sorted = p.table.sort.key === p.col;
  return <th aria-sort={sorted ? (p.table.sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}><ColumnControls {...p} /></th>;
}

function ColumnControls({ col, label, table, onTable, ar }: TableProps & { col: ColumnKey; label: string; statuses: string[]; ar: boolean }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const filters = useContext(CampaignFilterContext);
  if (!filters) throw new Error('Campaign filters require their list owner.');
  const active = filters.active === col;
  const { key, dir } = table.sort;
  const sorted = key === col;
  const filtered = col === "name"
    ? !!table.filters.text.trim() || table.filters.statuses.length > 0
    : (table.filters.ranges[col]?.min ?? table.filters.ranges[col]?.max) != null;
  // A number starts with the biggest, the name with A; a second click reverses.
  const sortBy = () => onTable({ ...table, sort: { key: col, dir: sorted ? (dir === "asc" ? "desc" : "asc") : col === "name" ? "asc" : "desc" } });
  return (
    <>
      <span className="app-camp-th">
        <MarketingButton type="button" className={`app-camp-sort${sorted ? " on" : ""}`} onClick={sortBy}
          title={t("رتّب بهذا العمود؛ اضغط مرة أخرى لعكس الترتيب", "Sort by this column; click again to reverse")}>
          {label}
          {sorted ? (dir === "asc" ? <ChevronUp size={13} /> : <ChevronDown size={13} />) : <ChevronsUpDown size={12} className="app-camp-sort-idle" />}
        </MarketingButton>
        <MarketingButton type="button" className={`app-camp-funnel${filtered ? " on" : ""}`} aria-haspopup="dialog" aria-expanded={active}
          aria-label={t(`فلتر ${label}`, `Filter ${label}`)} title={t("فلتر", "Filter")} data-campaign-filter={`${filters.scope}:${col}`} onClick={(e) => { e.currentTarget.focus({ preventScroll: true }); if (active) filters.close(); else filters.open(col, label); }}>
          <Filter size={12} />
        </MarketingButton>
      </span>
    </>
  );
}

/**
 * A column's filter in a box by its funnel: the start of a word in the name
 * and Meta's statuses, or a number's limits (both included). It sits outside
 * the table, which scrolls sideways, and closes on Done, Escape or a click elsewhere.
 */
function ColumnFilter({ col, label, table, onTable, statuses, ar, onClose }: TableProps & {
  col: ColumnKey; label: string; statuses: string[]; ar: boolean; onClose: () => void;
}) {
  const t = (a: string, e: string) => (ar ? a : e);
  const range = col === "name" ? undefined : table.filters.ranges[col];
  // The limits stay as typed ("1." while typing); the table gets the numbers.
  const [min, setMin] = useState(range?.min != null ? String(range.min) : "");
  const [max, setMax] = useState(range?.max != null ? String(range.max) : "");

  const setFilters = (filters: TableState["filters"]) => onTable({ ...table, filters });
  const setRange = (lo: string, hi: string) => {
    if (col === "name") return;
    const ranges = { ...table.filters.ranges };
    const r = { min: parseAmount(lo), max: parseAmount(hi) };
    if (r.min == null && r.max == null) delete ranges[col];
    else ranges[col] = r;
    setFilters({ ...table.filters, ranges });
  };
  const clear = () => {
    if (col === "name") setFilters({ ...table.filters, text: "", statuses: [] });
    else { setMin(""); setMax(""); setRange("", ""); }
  };
  const statusText = (s: string) => (s ? deliveryLabel(s, ar) : t("لم تُبلغ عنه Meta", "Not reported by Meta"));
  const chosen = table.filters.statuses;
  return <Overlay open title={t(`فلتر ${label}`, `Filter ${label}`)} onClose={onClose} secondary={{ label: t("تم", "Done"), onClick: onClose }}>
    <div className="app-marketing marketing-campaign-filter">
      <div className="app-camp-pop-head">
        <strong>{label}</strong>
        <MarketingButton type="button" className="app-camp-link" onClick={clear}>{t("مسح", "Clear")}</MarketingButton>
      </div>
      {col === "name" ? (
        <>
          <MarketingFieldControl label={t("ابحث في الاسم", "Search the name")} child={<input aria-label={t("ابحث في الاسم", "Search the name")} autoFocus value={table.filters.text} placeholder={t("مثال: G1 أو Ad3", "For example: G1 or Ad3")} onChange={(e) => setFilters({ ...table.filters, text: e.target.value })} />} />
          {(statuses.length > 1 || chosen.length > 0) && (
            <MultiSelectField label={t('الحالة في Meta', 'State in Meta')} value={chosen} options={statuses.map((value) => ({ value, label: statusText(value) }))} onChange={(statuses) => setFilters({ ...table.filters, statuses })} />
          )}
        </>
      ) : (
        <div className="app-camp-pop-range">
          <MarketingFieldControl label={t("من", "From")} error={!!min.trim() && parseAmount(min) == null ? t('اكتب رقماً.', 'Enter a number.') : undefined} child={<input aria-label={t("من", "From")} autoFocus inputMode="decimal" value={min} onChange={(e) => { setMin(e.target.value); setRange(e.target.value, max); }} />} />
          <MarketingFieldControl label={t("إلى", "To")} error={!!max.trim() && parseAmount(max) == null ? t('اكتب رقماً.', 'Enter a number.') : undefined} child={<input aria-label={t("إلى", "To")} inputMode="decimal" value={max} onChange={(e) => { setMax(e.target.value); setRange(min, e.target.value); }} />} />
        </div>
      )}
      {col === "ctr" && <p className="app-camp-pop-hint">{t("بالنسبة المئوية، مثل 0.8", "A percentage, e.g. 0.8")}</p>}
    </div></Overlay>;
}

/** Above a filtered table: how many rows show, and the way back to all of them. */
function FilterNote({ shown, total, table, onTable, ar, f }: TableProps & { shown: number; total: number; ar: boolean; f: Formats }) {
  const n = filterCount(table.filters);
  if (!n) return null;
  const count = ar ? (n === 1 ? "فلتر واحد" : n === 2 ? "فلتران" : n <= 10 ? `${f.n(n)} فلاتر` : `${f.n(n)} فلتراً`) : `${n} filter${n === 1 ? "" : "s"}`;
  return (
    <p className="app-camp-filter-note" role="status">
      {ar ? `يظهر ${f.n(shown)} من ${f.n(total)} · ${count}` : `Showing ${shown} of ${total} · ${count}`}
      <MarketingButton type="button" className="app-camp-link" onClick={() => onTable({ ...table, filters: TABLE_START.filters })}>{ar ? "مسح الفلاتر" : "Clear filters"}</MarketingButton>
    </p>
  );
}

/** In a table every row of which the filters hide. */
function NoneShown({ cols, table, onTable, ar }: TableProps & { cols: number; ar: boolean }) {
  return (
    <tr className="app-camp-none">
      <td colSpan={cols}>
        {ar ? "لا صفوف تطابق الفلاتر. " : "No rows match the filters. "}
        <MarketingButton type="button" className="app-camp-link" onClick={() => onTable({ ...table, filters: TABLE_START.filters })}>{ar ? "مسح الفلاتر" : "Clear filters"}</MarketingButton>
      </td>
    </tr>
  );
}

/** Phone lists retain the same column sorting/filter commands outside the desktop table. */
function PhoneTableControls({ name, booked = false, ...p }: TableProps & { name: string; booked?: boolean; statuses: string[]; ar: boolean }) {
  const columns: [ColumnKey, string][] = [['name', name], ...META_HEAD(p.ar), ...APP_HEAD(p.ar, booked)];
  return <details className="marketing-campaign-controls"><summary>{p.ar ? 'الترتيب والفلاتر' : 'Sort and filters'}<ChevronDown size={20} aria-hidden="true" /></summary>
    <div>{columns.map(([col, label]) => <div key={col}><ColumnControls {...p} col={col} label={label} /></div>)}</div>
  </details>;
}
function PhoneNumbers({ row, ar, f }: { row: ViewRow; ar: boolean; f: Formats }) {
  const spend = row.obj?.period?.spend ?? null;
  return <dl className="marketing-campaign-card__numbers">
    <div><dt>{ar ? 'الصرف' : 'Spend'}</dt><dd><bdi dir="ltr">{f.money(spend ?? (row.obj ? 0 : null))}</bdi></dd></div>
    <div><dt>{ar ? 'العملاء' : 'Leads'}</dt><dd><bdi dir="ltr">{f.n(row.app?.leads)}</bdi></dd></div>
    <div><dt>{ar ? 'تكلفة العميل' : 'Cost per lead'}</dt><dd><bdi dir="ltr">{f.money(costPer(spend, row.app?.leads))}</bdi></dd></div>
  </dl>;
}
function PhoneNone({ table, onTable, ar }: TableProps & { ar: boolean }) {
  return <p className="app-sidebar-note">{ar ? 'لا صفوف تطابق الفلاتر. ' : 'No rows match the filters. '}
    <MarketingButton onClick={() => onTable({ ...table, filters: TABLE_START.filters })}>{ar ? 'مسح الفلاتر' : 'Clear filters'}</MarketingButton></p>;
}

function SetsTable({ rows, ads, table, onTable, cards, ar, f, onAds }: TableProps & { cards: boolean;
  rows: ViewRow[]; ads: ViewRow[]; ar: boolean; f: Formats; onAds: (setId: string) => void;
}) {
  const phone = useNarrowScreen() || cards;
  const t = (a: string, e: string) => (ar ? a : e);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const filters = useCampaignFilterDialog({ table, onTable, ar, statuses: statusesOf(rows) });
  if (!rows.length) return <p className="app-sidebar-note">{t("لا مجموعات إعلانية في Meta لهذه الحملة بعد.", "Meta has no ad sets for this campaign yet.")}</p>;
  const cols = 1 + META_HEAD(ar).length + APP_HEAD(ar).length;
  const shown = tableRows(rows, table, ar ? "ar" : "en");
  return (
    <CampaignFilterContext.Provider value={filters.value}>
    <FilterNote shown={shown.length} total={rows.length} table={table} onTable={onTable} ar={ar} f={f} />
    {phone ? <>
      <PhoneTableControls name={t('المجموعة الإعلانية', 'Ad set')} statuses={statusesOf(rows)} table={table} onTable={onTable} ar={ar} />
      <div className="marketing-campaign-cards">
        {!shown.length && <PhoneNone table={table} onTable={onTable} ar={ar} />}
        {shown.map((r) => {
          const budget = budgetOf(r.obj), count = ads.filter((a) => a.setId === r.key).length, isOpen = !!open[r.key];
          return <article className="app-card marketing-campaign-card" key={r.key}>
            <MarketingButton className="app-meta-name" aria-expanded={isOpen} onClick={() => toggle(r.key)}><Fold open={isOpen} ar={ar} /><strong>{r.name}</strong></MarketingButton>
            <RowStatus o={r.obj} ar={ar} />
            {budget && <p>{budget.kind === 'daily' ? t(`${f.money(budget.amount)} يومياً`, `${f.money(budget.amount)} a day`) : t(`ميزانية ${f.money(budget.amount)}`, `budget ${f.money(budget.amount)}`)}</p>}
            <PhoneNumbers row={r} ar={ar} f={f} />
            <div className="campaign-card-actions">
              <MarketingButton onClick={() => onAds(r.key)}>{t(`إعلاناتها (${f.n(count)})`, `Its ads (${count})`)}</MarketingButton>
              <MarketingButton aria-expanded={isOpen} onClick={() => toggle(r.key)}>{isOpen ? t('أخفِ الأرقام', 'Hide all numbers') : t('كل الأرقام', 'All numbers')}</MarketingButton>
            </div>
            {isOpen && <><DetailActions ar={ar} onClose={() => toggle(r.key)} /><AdDetails row={{ obj: r.obj, customers: r.app?.leads ?? null, funnel: undefined }} ar={ar} f={f} appItems={appItems(r, ar, f)} /></>}
          </article>;
        })}
      </div>
    </> : <><ScrollTable name={t("جدول المجموعات الإعلانية", "Ad sets table")}>
      <table className="app-table app-simple-table app-camp-table">
        <thead>
          <Band meta={META_HEAD(ar).length} app={APP_HEAD(ar).length} ar={ar} />
          <HeadRow first={t("المجموعة الإعلانية", "Ad set")} cols={[...META_HEAD(ar), ...APP_HEAD(ar)]} statuses={statusesOf(rows)}
            table={table} onTable={onTable} ar={ar} />
        </thead>
        <tbody>
          {!shown.length && <NoneShown cols={cols} table={table} onTable={onTable} ar={ar} />}
          {shown.map((r) => {
            const budget = budgetOf(r.obj);
            const count = ads.filter((a) => a.setId === r.key).length;
            const isOpen = !!open[r.key];
            return (
              <Fragment key={r.key}>
                <tr className={`app-camp-row${isOpen ? " open" : ""}`} onClick={() => toggle(r.key)}>
                  <td>
                    <div className="app-camp-ad">
                      <Fold open={isOpen} ar={ar} />
                      <div>
                        <MarketingButton className="app-meta-name" aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); toggle(r.key); }}><strong>{r.name}</strong></MarketingButton>
                        <div className="app-simple-sub">
                          <RowStatus o={r.obj} ar={ar} />
                          {budget && <span>{budget.kind === "daily" ? t(`${f.money(budget.amount)} يومياً`, `${f.money(budget.amount)} a day`) : t(`ميزانية ${f.money(budget.amount)}`, `budget ${f.money(budget.amount)}`)}</span>}
                          <MarketingButton className="app-camp-link" onClick={(e) => { e.stopPropagation(); onAds(r.key); }}>{t(`إعلاناتها (${f.n(count)})`, `Its ads (${count})`)}</MarketingButton>
                        </div>
                      </div>
                    </div>
                  </td>
                  <MetaCells o={r.obj} f={f} />
                  <AppCells app={r.app} spend={r.obj?.period?.spend ?? null} f={f} />
                </tr>
                {isOpen && (
                  <tr className="app-meta-details-row">
                    <td colSpan={cols}>
                      <DetailActions ar={ar} onClose={() => toggle(r.key)} />
                      <AdDetails row={{ obj: r.obj, customers: r.app?.leads ?? null, funnel: undefined }} ar={ar} f={f} appItems={appItems(r, ar, f)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
    <p className="app-sidebar-note">{t("أرقام التطبيق للمجموعة هي مجموع إعلاناتها. اضغط المجموعة لكل أرقام Meta، واضغطها مرة أخرى للإغلاق.", "An ad set's app numbers add up its ads. Tap an ad set for all of Meta's numbers; tap it again to close.")}</p>
    </>}
    {filters.dialog}
    </CampaignFilterContext.Provider>
  );
}

/** An ad's small picture. A video shows its saved still; without one, its play icon. */
function AdThumb({ image, alt }: { image: CreativeImage | null; alt: string }) {
  const signed = useSignedThumb(image?.kind === "video" && !image.thumbUrl ? image.fileId : null);
  const still = signed && signed.thumb !== signed.full ? signed.thumb : null;
  return <Thumb fileId={image?.fileId ?? null} thumbUrl={image?.thumbUrl ?? still} kind={image?.kind ?? "image"} size="md" alt={alt} />;
}

function AdsTab({ rows, sets, filter, onFilter, table, onTable, cards, ar, f, creativeOf, canManage, campaignId, projectId, apis, account, startedOn, onSaved }: TableProps & { cards: boolean;
  rows: ViewRow[]; sets: ViewRow[]; filter: string | null; onFilter: (id: string | null) => void; ar: boolean; f: Formats;
  creativeOf?: (metaAdId: string) => Creative | null; canManage: boolean; campaignId: string; projectId: string | null; apis: CampaignApis; account?: string; startedOn: string | null; onSaved: () => void;
}) {
  const phone = useNarrowScreen() || cards;
  const t = (a: string, e: string) => (ar ? a : e);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<AdLinkInput | null>(null);
  const [shownImage, setShownImage] = useState<{ name: string; creative: Creative; publishedAt?: string } | null>(null);
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const inSet = filter ? rows.filter((r) => r.setId === filter) : rows;
  const shown = tableRows(inSet, table, ar ? "ar" : "en");

  const cols = 1 + META_HEAD(ar).length + APP_HEAD(ar, true).length;
  const filters = useCampaignFilterDialog({ table, onTable, ar, statuses: statusesOf(inSet) });
  return (
    <CampaignFilterContext.Provider value={filters.value}><section className="app-stack" aria-label={t("الإعلانات", "Ads")}>
      <div className="app-camp-bar">
        {sets.length > 1 && (
          <MarketingFilterRow label={t('الإعلانات', 'Ads')} onClear={() => onFilter(null)} resultCount={inSet.length} totalShownElsewhere filters={[{ key: 'set', label: t('المجموعة', 'Ad set'), value: filter ?? '', home: '',
            options: [{ value: '', label: t('كل المجموعات', 'All ad sets') }, ...sets.map((set) => ({ value: set.key, label: set.name }))], onChange: (value) => onFilter(value || null) }]} />
        )}
        {canManage && !form && (
          <MarketingButton className="app-btn" onClick={() => setForm({ meta_ad_id: "", label: "" })}>{t("تسمية إعلان", "Name an ad")}</MarketingButton>
        )}
      </div>
      {form && (
        <AdLinkForm key={form.id ?? "new"} initial={form} campaignId={campaignId} projectId={projectId} ar={ar} api={apis.attribution}
          onCancel={() => setForm(null)} onSaved={() => { setForm(null); onSaved(); }} />
      )}
      {inSet.length > 0 && <FilterNote shown={shown.length} total={inSet.length} table={table} onTable={onTable} ar={ar} f={f} />}
      {!inSet.length ? <p className="app-sidebar-note">{t("لا إعلانات لهذه الحملة بعد.", "This campaign has no ads yet.")}</p> : phone ? <>
        <PhoneTableControls name={t('الإعلان', 'Ad')} booked statuses={statusesOf(inSet)} table={table} onTable={onTable} ar={ar} />
        <div className="marketing-campaign-cards">
          {!shown.length && <PhoneNone table={table} onTable={onTable} ar={ar} />}
          {shown.map((r) => {
            const creative = creativeOf?.(r.key) ?? null, first = creative?.images[0] ?? null, set = sets.find((s) => s.key === r.setId), isOpen = !!open[r.key];
            const thumb = <AdThumb image={first} alt={creative?.title ?? r.name} />;
            return <article className="app-card marketing-campaign-card" key={r.key}>
              <div className="marketing-campaign-card__identity">
                {creative ? <MarketingButton className="app-camp-thumb" aria-label={t(`اعرض تصميم ${r.name}`, `Show the design of ${r.name}`)} onClick={() => setShownImage({ name: r.name, creative, publishedAt: adOutSince(r.obj, startedOn) })}>{thumb}</MarketingButton> : null}
                <div><MarketingButton className="app-meta-name" aria-expanded={isOpen} onClick={() => toggle(r.key)}><strong>{r.name}</strong></MarketingButton><RowStatus o={r.obj} ar={ar} />
                {!creative && <p className="app-sidebar-note">{t('لا تصميم في التطبيق', 'No design in the app')}</p>}
                {set && !filter && <p>{set.name}</p>}{r.link && !r.link.active && <p className="app-camp-warn">{t('الربط متوقف', 'Link off')}</p>}</div>
              </div>
              <PhoneNumbers row={r} ar={ar} f={f} />
              <MarketingButton aria-expanded={isOpen} onClick={() => toggle(r.key)}>{isOpen ? t('أخفِ الأرقام', 'Hide all numbers') : t('كل الأرقام', 'All numbers')}</MarketingButton>
              {isOpen && <><DetailActions ar={ar} onClose={() => toggle(r.key)}>
                {creative && <MarketingButton onClick={() => setShownImage({ name: r.name, creative, publishedAt: adOutSince(r.obj, startedOn) })}>{t('اعرض التصميم', 'Show the design')}</MarketingButton>}
                {canManage && (r.link ? <MarketingButton onClick={() => setForm(linkInput(r.link!))}>{t('تعديل ربط الإعلان', 'Edit the ad link')}</MarketingButton> : <MarketingButton onClick={() => setForm({ meta_ad_id: r.key, label: r.name })}>{t('تسمية الإعلان', 'Name the ad')}</MarketingButton>)}
              </DetailActions><AdDetails row={{ obj: r.obj, customers: r.app?.leads ?? null, funnel: undefined }} ar={ar} f={f} appItems={appItems(r, ar, f)} /></>}
            </article>;
          })}
        </div>
      </> : (
        <ScrollTable name={t("جدول الإعلانات", "Ads table")}>
          <table className="app-table app-simple-table app-camp-table">
            <thead>
              <Band meta={META_HEAD(ar).length} app={APP_HEAD(ar, true).length} ar={ar} />
              <HeadRow first={t("الإعلان", "Ad")} cols={[...META_HEAD(ar), ...APP_HEAD(ar, true)]} statuses={statusesOf(inSet)}
                table={table} onTable={onTable} ar={ar} />
            </thead>
            <tbody>
              {!shown.length && <NoneShown cols={cols} table={table} onTable={onTable} ar={ar} />}
              {shown.map((r) => {
                const creative = creativeOf?.(r.key) ?? null;
                const first = creative?.images[0] ?? null;
                const set = sets.find((s) => s.key === r.setId);
                const isOpen = !!open[r.key];
                const thumb = (
                  <AdThumb image={first} alt={creative?.title ?? r.name} />
                );
                return (
                  <Fragment key={r.key}>
                    <tr className={`app-camp-row${isOpen ? " open" : ""}`} onClick={() => toggle(r.key)}>
                      <td>
                        <div className="app-camp-ad">
                          <Fold open={isOpen} ar={ar} />
                          {creative ? (
                            <MarketingButton type="button" className="app-camp-thumb" title={t("اعرض التصميم", "Show the design")}
                              aria-label={t(`اعرض تصميم ${r.name}`, `Show the design of ${r.name}`)}
                              onClick={(e) => { e.stopPropagation(); setShownImage({ name: r.name, creative, publishedAt: adOutSince(r.obj, startedOn) }); }}>{thumb}</MarketingButton>
                          ) : thumb}
                          <div>
                            <MarketingButton className="app-meta-name" aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); toggle(r.key); }}><strong>{r.name}</strong></MarketingButton>
                            <div className="app-simple-sub">
                              <RowStatus o={r.obj} ar={ar} />
                              {set && !filter && <span>{set.name}</span>}
                              {!creative && <span>{t("لا تصميم في التطبيق", "No design in the app")}</span>}
                              {r.link && !r.link.active && <span className="app-camp-warn">{t("الربط متوقف", "Link off")}</span>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <MetaCells o={r.obj} f={f} />
                      <AppCells app={r.app} spend={r.obj?.period?.spend ?? null} f={f} booked />
                    </tr>
                    {isOpen && (
                      <tr className="app-meta-details-row">
                        <td colSpan={cols}>
                          <DetailActions ar={ar} onClose={() => toggle(r.key)}>
                            {creative && <MarketingButton className="app-btn" onClick={() => setShownImage({ name: r.name, creative, publishedAt: adOutSince(r.obj, startedOn) })}>{t("اعرض التصميم", "Show the design")}</MarketingButton>}
                            {canManage && (r.link
                              ? <MarketingButton className="app-btn" onClick={() => setForm(linkInput(r.link!))}>{t("تعديل ربط الإعلان", "Edit the ad link")}</MarketingButton>
                              : <MarketingButton className="app-btn" onClick={() => setForm({ meta_ad_id: r.key, label: r.name })}>{t("تسمية الإعلان", "Name the ad")}</MarketingButton>)}
                          </DetailActions>
                          <AdDetails row={{ obj: r.obj, customers: r.app?.leads ?? null, funnel: undefined }} ar={ar} f={f} appItems={appItems(r, ar, f)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </ScrollTable>
      )}
      <p className="app-sidebar-note">{t("اضغط الإعلان لكل أرقامه واضغطه مرة أخرى للإغلاق؛ اضغط صورته لتراها كاملة.", "Tap an ad for all its numbers and again to close; tap its picture to see it full size.")}</p>
      {shownImage && <AdImagePopup name={shownImage.name} creative={shownImage.creative} publishedAt={shownImage.publishedAt} account={account} ar={ar} onClose={() => setShownImage(null)} />}
      {filters.dialog}
    </section></CampaignFilterContext.Provider>
  );
}

const ROLE: Record<string, [string, string]> = {
  final: ["The final design", "التصميم النهائي"],
  final_vertical: ["The vertical version (stories and reels)", "النسخة العمودية (القصص والريلز)"],
};

/** An ad's design in the shared device, in the workspace's popup: the final image, then its vertical version. */
function AdImagePopup({ name, creative, publishedAt, account, ar, onClose }: { name: string; creative: Creative; publishedAt?: string; account?: string; ar: boolean; onClose: () => void }) {
  const assets = useMemo(() => creative.images.map((i) => ({
    file_id: i.fileId, url: null, thumb_url: i.thumbUrl ?? null, kind: (i.kind ?? "design") as MosAsset["kind"], mime_type: null,
  })), [creative]);
  const urls = useAssetUrls(assets);
  return (
    <Overlay open title={name} onClose={onClose} size="wide" phonePresentation="full-screen"><p>{ar ? `من المحتوى: ${creative.title}` : `From the content: ${creative.title}`}</p>
      <div className="app-camp-images campaign-designs">
        {creative.images.map((img, i) => {
          const src = urls.urlFor(assets[i]) ?? urls.thumbFor(assets[i]);
          const label = ROLE[img.role]?.[ar ? 1 : 0] ?? img.role;
          return (
            <figure key={`${img.role}-${i}`}>
              <AdDevice ar={ar} account={account} label={`${name} · ${label}`} format={formatOfImage(img)} publishedAt={publishedAt} caption={creative.approved?.caption}
                media={src ? { type: img.kind === "video" ? "video" : "image", url: src, alt: `${name} · ${label}` } : null}
                emptyText={urls.loading ? (ar ? "جارٍ التحميل…" : "Loading…") : (ar ? "تعذّر عرض الملف." : "The file could not be shown.")} />
              <figcaption>{label}</figcaption>
            </figure>
          );
        })}
      </div>
    </Overlay>
  );
}

function Arrivals({ campaignId, apis, ar }: { campaignId: string; apis: CampaignApis; ar: boolean }) {
  const api = useMarketingApi(apis.attribution);
  const q = useMarketingRead(() => api.recent({ campaignId, limit: 50 }), [campaignId]);
  return <><MarketingReadFeedback reads={[q]} />{q.data && <FoldTable room="wide" long labels={ar ? ["العميل", "الإعلان", "ما حدث", "مهمة الاتصال"] : ["Customer", "Ad", "What happened", "Call task"]}><RecentArrivals rows={q.data} ar={ar} /></FoldTable>}</>;

}

// ------------------------------------------------------------------ the campaigns list
/** A campaign card's real state in Meta and its numbers since it started. */
export function CampaignCardLive({ campaignId, ar, apis = campaignApis }: { campaignId: string; ar: boolean; apis?: CampaignApis }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const d = useCampaignNumbers(campaignId, "all", apis, 0);
  const f = formats(ar, d.meta?.currency ?? null);
  if (!d.meta) return <>{d.feedback}{!d.loading && !d.metaError && <p className="app-meta-muted">{t("حالة Meta غير متاحة لحسابك.", "The Meta state is not available to your account.")}</p>}</>;
  const linked = d.meta.meta_campaign_ids.length > 0;
  const state = runState(d.meta, linked);
  if (!linked) return <RunBadge state={state} ar={ar} />;
  const view = buildView(d.meta, d.apps, d.links);
  const p = addSums(view.campaigns.map((r) => r.obj!.period));
  const spend = p?.spend ?? 0;
  return (
    <div className="app-camp-card">{d.feedback}
      <RunBadge state={state} ar={ar} />
      <dl className="app-details">
        <div><dt>{t("الصرف منذ البداية", "Spent since start")}</dt><dd><bdi dir="ltr">{f.money(spend)}</bdi></dd></div>
        <div><dt>{t("صرف اليوم", "Spent today")}</dt><dd><bdi dir="ltr">{f.money(state.todaySpend)}</bdi></dd></div>
        <div><dt>{t("العملاء", "Leads")}</dt><dd><bdi dir="ltr">{f.n(view.total?.leads)}</bdi>{view.total ? t(` · ${f.n(view.total.newLeads)} جدد`, ` · ${view.total.newLeads} new`) : ""}</dd></div>
        <div><dt>{t("تكلفة العميل", "Cost per lead")}</dt><dd><bdi dir="ltr">{f.money(costPer(spend, view.total?.leads))}</bdi></dd></div>
      </dl>
      {d.range && <p className="app-meta-muted">{t("منذ", "Since")} {dateText(d.range.from, ar)}</p>}
    </div>
  );
}
