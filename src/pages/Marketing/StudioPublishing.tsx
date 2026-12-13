import { marketingSafeError } from './MarketingFeedback';
import { MarketingTick } from './StandardControls';
import { MarketingButton } from './StandardControls';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  PencilLine,
  Send,
} from "lucide-react";
import {
  approved,
  publicationState,
  type Publication,
} from "@/lib/marketingOS/app";
import { preflightPublishSet } from "@/lib/marketingOS/platformRules";
import {
  useStudio,
  StudioEmpty,
  Status,
  ProjectChip,
  ErrorNotice,
  dateText,
} from "./StudioWorkspace";
import { Field, Modal } from "./StudioForms";
import { MarketingFilterRow } from "./MarketingFilterRow";
import { MarketingPageHead } from "./MarketingPageHead";
import { useHas } from "@/lib/access/useAccess";
import { CONNECT_REASONS, CONNECTIONS_HOLDER, SocialNav, platformName } from "./social/SocialPage";
import { useCanAccessPage } from "@/hooks/usePermission";
import { loadPlacements, type Placement } from "@/lib/marketingOS/planning";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { useOptionalWorkspace } from "./workspace/context";
import { blocksRelease, FRESHNESS, monthWeeks } from "./workspace/facts";
import { PreflightPanel } from "./compliance/PreflightPanel";
import { usePreflight } from "./compliance/usePreflight";
import { Button, IconButton } from "@/components/ui/standard/Button";
import { ChoiceButtons } from "@/components/ui/standard/ChoiceButtons";
import { formatMonth, formatTime } from "@/components/ui/standard/dates";
import { EmptyLine } from "@/components/ui/standard/EmptyLine";
import { KeyFigures } from "@/components/ui/standard/KeyFigure";
import { isPlatformKey, PlatformMark } from "@/components/ui/standard/PlatformMark";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { ViewSwitch, viewSwitchTabId } from "@/components/ui/standard/ViewSwitch";
import Thumb, { ThumbSigner } from "./components/Thumb";
import { contentAsset, PostChip } from "./workspace/PostChip";
import { loadTikTokCreatorInfo } from "@/lib/marketingOS/instagram";
import { publishErrorText, routeReasonText, routesFor, tiktokChoicesText } from "@/lib/marketingOS/publishRoutes";
import type { SocialPlatform } from "@/lib/marketingOS/instagram";
import { accountName } from "./social/accountName";
import { PublishRoutes } from "./social/PublishRoutes";
import { TikTokPostingScreen, type TikTokPostSettings } from "./social/TikTokPostingScreen";
import { useAssetUrls, useLatchedUrl } from "./lib/assetUrls";
import { filesForPlacement, finalAssets, HandedOverPreview, previewFile, PublicationPreview, useFileShapes } from "./PublicationPreview";
import "./publishing.css";

/**
 * Why «جدولة النشر التلقائي» cannot be pressed yet, in the order a person fixes things, or null when
 * nothing is in the way. The server checks every condition again.
 */
export function scheduleBlockedReason(state: {
  ar: boolean;
  eligible: boolean;
  stale: boolean;
  activated: boolean;
  platformsOpen: boolean;
  connected: boolean;
  /** The chosen platform, its route, and why it has none (older servers send no routes). */
  platform: SocialPlatform;
  routeOpen: boolean;
  routeReason: string | null;
  routesKnown: boolean;
  placementMissing: boolean;
  rulesOk: boolean;
  preflightOk: boolean;
  preflightLoading: boolean;
  tiktokMissing: boolean;
}): string | null {
  const t = (ar: string, en: string) => (state.ar ? ar : en);
  if (!state.eligible) return t("لا يوجد محتوى معتمد نهائياً للنشر بعد.", "There is no creative with final approval to publish yet.");
  if (!state.activated) return t("النشر التلقائي غير مفعّل لهذه الشركة بعد.", "Automatic publishing is not switched on for this company yet.");
  if (!state.platformsOpen) return t("لا توجد منصة متاحة للنشر الآن، والأسباب تحت «القناة».", "No platform can be posted to now; the reasons are under Channel.");
  // The chosen platform has no route (a reschedule keeps its platform): say its own reason, not a guess.
  if (state.routesKnown && !state.routeOpen) return routeReasonText(state.platform, state.routeReason, state.ar);
  if (!state.connected) return t("حساب الوجهة غير مربوط. اربطه من صفحة الحسابات المتصلة.", "The destination account is not connected. Connect it in Connections.");
  if (state.stale) return t("تغيّرت حقائق المشروع بعد الاعتماد. أكّد في صفحة العمل أنه ما زال صحيحاً.", "The project's facts changed after approval. Confirm on the work's page that it still holds.");
  if (state.placementMissing) return t("اختر الموضع الذي يُنشر فيه.", "Choose which placement to publish to.");
  if (!state.rulesOk) return t("أصلح متطلبات الملفات والقناة المبيّنة أعلاه.", "Fix the creative and channel requirements shown above.");
  if (state.preflightLoading) return t("جارٍ فحص ما قبل النشر…", "The pre-publication check is running…");
  if (!state.preflightOk) return t("عالج أسباب المنع في فحص ما قبل النشر أعلاه.", "Resolve the blockers in the pre-publication check above.");
  if (state.tiktokMissing) return t("أكمل خيارات نشر تيك توك أولاً.", "Complete the TikTok posting choices first.");
  return null;
}

/** The TikTok panel's choices are complete enough to send (the server checks them again). */
export function tiktokSettingsReady(settings: TikTokPostSettings | null): boolean {
  if (!settings?.privacyLevel || !settings.musicConfirmed) return false;
  if (settings.commercialContent && !settings.brandOrganic && !settings.brandContent) return false;
  if (settings.brandContent && (!settings.brandedPolicyConfirmed || settings.privacyLevel === "SELF_ONLY")) return false;
  return true;
}

/** "Instagram story" for a publication's placement, or the platform alone for older ones. */
function placementLabel(p: Publication, catalog: Placement[], ar: boolean) {
  const place = catalog.find((x) => x.key === p.placement);
  return place ? (ar ? place.name_ar : place.name_en) : platformName(p.platform, ar);
}
function usePlacementCatalog() {
  const [catalog, setCatalog] = useState<Placement[]>([]);
  useEffect(() => { void loadPlacements().then(setCatalog).catch((e) => console.error("placements", e)); }, []);
  return catalog;
}

export function riyadhISO(value: string) {
  return value ? new Date(`${value}:00+03:00`).toISOString() : null;
}
export function riyadhDate(value: string) {
  return new Date(value).toLocaleDateString("en-CA", {
    timeZone: "Asia/Riyadh",
  });
}
function riyadhInput(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (key: string) => parts.find((x) => x.type === key)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}
/** The hour of a planned time in Riyadh, as dates are written (B6.3): "6:00 pm", never broken over two lines. */
function timeText(value: string | null, ar: boolean) {
  return value ? formatTime(riyadhInput(value).slice(11), ar ? "ar" : "en").replace(/ /g, "\u00a0") : "";
}
/** A day and its hour: a narrow column breaks between the two, never inside "6:00 pm" and never before the dot. */
const whenText = (value: string | null, ar: boolean) => dateText(value, ar, true).replace(/(\d{1,2}:\d{2}) /, "$1\u00a0").replace(" · ", "\u00a0· ");
/** An account's name as it is kept; one we only know by a number is called by its platform, never by that number. */
const shownAccount = (platform: string, raw: string | null | undefined, ar: boolean) => (raw ? (accountName(platform as SocialPlatform, raw) ? raw : platformName(platform, ar)) : null);
/** A way out that stays a link (its own address, a new tab) and looks exactly like the shared secondary Button. */
const LINK_BUTTON = "standard-button standard-button--secondary publish-link";
/** Each state's shape, so colour is never alone. */
const STATE_ICON: Record<string, typeof Clock3> = { scheduled: Clock3, publishing: Send, published: CheckCircle2, attention: AlertCircle, cancelled: Ban, draft: PencilLine };
export function SchedulePublication({
  contentId,
  publication,
  onClose,
}: {
  contentId?: string;
  publication?: Publication;
  onClose: () => void;
}) {
  const s = useStudio();
  const canOpenConnections = useCanAccessPage("marketing_connections");
  const eligible = s.data.content.filter(
    (c) => c.purpose !== "paid" && approved(c, s.data.tasks),
  );
  const [id, setId] = useState(
    contentId ?? publication?.content_id ?? eligible[0]?.id ?? "",
  );
  const content = eligible.find((c) => c.id === id);
  const catalog = usePlacementCatalog();
  // Every platform is listed with its route; only those with a route now can be chosen (B1).
  const routes = routesFor(s.instagram.routes, Boolean(s.instagram.error));
  const closed = routes.filter((r) => !r.route);
  const open = routes.filter((r) => r.route).map((r) => r.platform as string);
  const planned = open.filter((p) => catalog.some((x) => x.platform === p && (content?.placements ?? []).includes(x.key)));
  const [platformChoice, setPlatformChoice] = useState(publication?.platform ?? "");
  const platform = ((publication || open.includes(platformChoice)) && platformChoice ? platformChoice : planned[0] ?? open[0]) ?? "instagram";
  const route = routes.find((r) => r.platform === platform);
  const [tiktokConsent, setTikTokConsent] = useState<{ draft: string; settings: TikTokPostSettings } | null>(null);
  const tiktokPanel = platform === "tiktok" && route?.route === "in_house";
  // Each placement is its own publication with the files of its shape.
  const choices = catalog.filter((p) => p.platform === platform && (content?.placements ?? []).includes(p.key));
  const [placementKey, setPlacementKey] = useState(publication?.placement ?? "");
  const placement = choices.find((p) => p.key === placementKey) ?? (choices.length === 1 ? choices[0] : undefined);
  const placed = Boolean(content?.placements?.length);
  const showsCaption = placement ? placement.shows_caption !== false : true;
  const destination = s.data.accounts.find((a) => a.platform === platform && a.is_connected && a.can_publish);
  // The route's own account row; older servers without routes keep the account list.
  const account = route?.accountId ?? (publication?.platform === platform && publication.account_id ? publication.account_id : destination?.id ?? "");
  const handle = s.instagram.routes ? route?.handle : destination?.handle;
  const destinationName = shownAccount(platform, handle, s.ar) ?? s.text("لم يُربط بعد", "Not connected yet");
  const [date, setDate] = useState(
    riyadhInput(
      publication?.scheduled_at ?? content?.target_publish_at ?? null,
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const assets = finalAssets(s.data, id);
  const { shapes: dims, reading: readingFiles } = useFileShapes(assets, (readError) => setError(marketingSafeError(readError, s.ar)));
  // Only the files of the chosen placement's shape are sent.
  const sent = filesForPlacement(assets, dims, placement);
  const tiktokAsset = tiktokPanel && sent.length === 1 && sent[0]?.kind === "video" && sent[0].file_id
    ? { ...sent[0], kind: "video" as const, url: null, thumb_url: null } : null;
  const caption = showsCaption ? String(content?.data.caption ?? "") : "";
  const tiktokDraft = tiktokAsset && content && route?.connectionId
    ? JSON.stringify([route.connectionId, route.externalId, content.id, content.updated_at, placement?.key, tiktokAsset.id, tiktokAsset.file_id, caption])
    : "";
  // One signing batch for what the preview shows: the files that will be sent, in their order. Until a planned post has
  // its placement, nothing can be sent, so nothing is asked for (TikTok's own video keeps today's rule).
  const unplaced = placed && !placement && !tiktokPanel;
  const files = (unplaced ? [] : sent).flatMap((a) => (a?.file_id ? [previewFile(a)] : []));
  const signed = useAssetUrls(files);
  const { urlFor, retry: retryPreview } = signed;
  const { url: tiktokPreview, reset: resetPreview } = useLatchedUrl(urlFor(tiktokAsset), tiktokDraft || null);
  const [loadedTikTokDraft, setLoadedTikTokDraft] = useState<string | null>(null);
  const tiktok = tiktokDraft && loadedTikTokDraft === tiktokDraft && tiktokConsent?.draft === tiktokDraft
    ? tiktokConsent.settings : null;
  const onTiktok = useCallback((settings: TikTokPostSettings) => {
    setTikTokConsent({ draft: tiktokDraft, settings });
  }, [tiktokDraft]);
  // The one video of this pop-up. The same element goes on through every re-render, a typed time and the phone or laptop
  // switch, so its loading, and the consent that hangs on it, are never lost (one key: this exact draft).
  const videoRef = useRef<HTMLVideoElement>(null);
  const tiktokVideo = useMemo(() => tiktokPreview ? (
    <video
      key={tiktokDraft}
      ref={videoRef}
      src={tiktokPreview}
      controls
      playsInline
      preload="metadata"
      aria-label={s.ar ? "الفيديو المعتمد للنشر" : "Approved video to publish"}
      onLoadedMetadata={() => setLoadedTikTokDraft(tiktokDraft)}
      onError={() => {
        setLoadedTikTokDraft(null);
        setTikTokConsent(null);
        resetPreview();
      }}
    />
  ) : (
    <p key="waiting" className="publication-preview__waiting" role="status">{s.ar ? "اختر فيديو معتمد واعرضه قبل تأكيد النشر." : "Choose an approved video and preview it before confirming the post."}</p>
  ), [tiktokPreview, tiktokDraft, resetPreview, s.ar]);
  const rules = preflightPublishSet(
    platform,
    sent.filter((a) => a !== undefined).map(a=>({...a,rendered:Boolean(a.file_id && ['photo','design'].includes(a.kind) && /^image\/(jpeg|png|webp)$/.test(a.mime_type ?? ''))})),
    showsCaption ? String(content?.data.caption ?? "") : "",
    { captionRequired: showsCaption },
  );
  const connected = s.instagram.routes
    ? Boolean(route?.route && route.accountId)
    : s.data.accounts.find((a) => a.id === account)?.is_connected ?? false;
  const activated = s.instagram.activated ?? s.instagram.ready;
  // The database refuses approved work whose project facts changed (MARKETING:FACTS_CHANGED); the check says so first.
  const workspace = useOptionalWorkspace();
  const freshness = id ? workspace?.freshness[id] : undefined;
  const stale = blocksRelease(freshness);
  const preflight = usePreflight({
    kind: "post",
    ref: id || null,
    platform,
    enabled: Boolean(id && eligible.length),
    ar: s.ar,
  });
  // SPEC P1.5 / W7: the disabled button says why under it, the first thing still in the way.
  const blockedReason = scheduleBlockedReason({
    ar: s.ar,
    eligible: eligible.length > 0,
    stale,
    activated,
    platformsOpen: open.length > 0,
    connected,
    platform: platform as SocialPlatform,
    routeOpen: Boolean(route?.route),
    routeReason: route?.reason ?? null,
    routesKnown: Boolean(s.instagram.routes),
    placementMissing: placed && !placement,
    rulesOk: rules.ok,
    preflightOk: preflight.ok,
    preflightLoading: preflight.loading,
    tiktokMissing: tiktokPanel && !tiktokSettingsReady(tiktok),
  });
  async function schedule() {
    setError(null);
    try {
      if (!id || !date)
        throw new Error(
          s.text(
            "اختر المحتوى المعتمد ووقت النشر.",
            "Choose approved content and a publication time.",
          ),
        );
      if (placed && !placement)
        throw new Error(s.text("اختر الموضع الذي يُنشر فيه.", "Choose which placement to publish to."));
      if (!rules.ok)
        throw new Error(
          s.text(
            "أصلح متطلبات الملفات والقناة أولاً.",
            "Resolve the creative and channel requirements first.",
          ),
        );
      if (!preflight.ok)
        throw new Error(s.text("أكمل فحص ما قبل النشر وعالج أسباب المنع أولاً.", "Complete the pre-publication check and resolve its blockers first."));
      if (tiktokPanel && !tiktokSettingsReady(tiktok))
        throw new Error(s.text("أكمل خيارات نشر تيك توك أولاً.", "Complete the TikTok posting choices first."));
      await s.act("publication_schedule", {
        publication_id: publication?.id,
        content_id: id,
        platform,
        ...(placement ? { placement: placement.key } : {}),
        account_id: account,
        scheduled_at: riyadhISO(date),
        ...(tiktokPanel ? { tiktok } : {}),
      });
      onClose();
    } catch (e) {
      setError(publishErrorText(e, platform as SocialPlatform, s.ar) ?? marketingSafeError(e, s.ar));
    }
  }
  return (
    <Modal
      title={
        publication
          ? s.text("إعادة جدولة المنشور", "Reschedule publication")
          : s.text("جدولة نشر عضوي", "Schedule organic publication")
      }
      wide={eligible.length > 0}
      onClose={onClose}
      footer={
        <>
          <button className="app-btn" onClick={onClose}>
            {s.text("إلغاء", "Cancel")}
          </button>
          <div className="schedule-action">
            <button
              className="app-btn primary"
              disabled={s.busy || Boolean(blockedReason)}
              aria-describedby={blockedReason ? "schedule-blocked-reason" : undefined}
              onClick={() => void schedule()}
            >
              {s.text("جدولة النشر التلقائي", "Schedule automatic publishing")}
            </button>
            {blockedReason && <p id="schedule-blocked-reason" className="schedule-action__reason">{blockedReason}</p>}
          </div>
        </>
      }
    >
      <ErrorNotice error={error} />
      {eligible.length ? (
        <div className="publish-schedule">
          <div className="publish-schedule__form">
          <div className="app-fields">
            <Field full label={s.text("المحتوى المعتمد", "Approved creative")}>
              <select
                value={id}
                disabled={Boolean(contentId || publication)}
                onChange={(e) => setId(e.target.value)}
              >
                {eligible.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.ref} · {c.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field full label={s.text("القناة", "Channel")}>
              <ChoiceButtons
                label={s.text("القناة", "Channel")}
                value={platform}
                options={routes.map((r) => ({
                  value: r.platform,
                  label: platformName(r.platform, s.ar),
                  disabled: Boolean(publication) ? r.platform !== platform : !r.route,
                }))}
                onChange={(value) => { setPlatformChoice(value); setPlacementKey(""); setTikTokConsent(null); }}
              />
            </Field>
            {placed && (
              <Field label={s.text("الموضع", "Placement")} hint={choices.length ? undefined : s.text("هذا المحتوى غير مخطط لهذه المنصة.", "This content is not planned for this platform.")}>
                <select value={placement?.key ?? ""} disabled={Boolean(publication?.placement)} onChange={(e) => setPlacementKey(e.target.value)}>
                  {choices.length !== 1 && <option value="">{s.text("اختر الموضع", "Choose placement")}</option>}
                  {choices.map((p) => (
                    <option key={p.key} value={p.key}>{s.ar ? p.name_ar : p.name_en}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={s.text("حساب الوجهة", "Destination account")}>
              <input readOnly dir="ltr" value={(handle ? accountName(platform as SocialPlatform, handle) ?? platformName(platform, s.ar) : null) ?? s.text("لم يُربط بعد", "Not connected yet")} />
            </Field>
            <Field
              full={placed}
              label={s.text(
                "وقت النشر · الرياض (UTC+3)",
                "Publication time · Riyadh (UTC+3)",
              )}
            >
              <input
                type="datetime-local"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
          </div>
          <h3 className="app-panel-title">{s.text("النشر لكل منصة", "Publishing for each platform")}</h3>
          {/* SPEC W7: a platform that cannot be chosen says why, here and only here. */}
          <PublishRoutes routes={routes} chosen={platform} ar={s.ar}
            action={(r) => !r.route && CONNECT_REASONS.has(r.reason ?? "") && (canOpenConnections
              ? <Link className={LINK_BUTTON} to={s.href("/m/connections")} onClick={onClose}>{s.text("الحسابات المتصلة", "Connections")}</Link>
              : CONNECTIONS_HOLDER[s.ar ? 0 : 1])} />
          {closed.some((r) => r.reason === "unknown" || r.reason === "bridge_unreachable") && (
            <MarketingButton type="button" className="app-btn" disabled={s.busy} onClick={() => void s.reload()} busy={Boolean(s.busy)}>
              {s.text("إعادة المحاولة", "Try again")}
            </MarketingButton>
          )}
          {platform === "tiktok" && route?.route === "bundle" && (
            <p className="publish-routes__detail">{s.text("يحدد الشريك خيارات نشر تيك توك حتى توافق تيك توك على اتصال وصل المباشر.", "The partner service sets TikTok's posting choices until TikTok approves Wassel's own connection.")}</p>
          )}
          </div>
          {/* Beside the form on a computer, in view while it scrolls; in the form, just here, on a phone. One place in the
              page for both, so turning a tablet never rebuilds the video. */}
          <section className="publish-schedule__preview" aria-label={platform === "tiktok" ? s.text("معاينة منشور تيك توك", "TikTok post preview") : s.text("معاينة المنشور", "Post preview")}>
            <PublicationPreview platform={platform} placement={placement} account={destinationName} caption={caption}
              files={files} signed={signed} reading={readingFiles}
              none={!unplaced ? undefined : choices.length ? s.text("اختر الموضع الذي يُنشر فيه.", "Choose which placement to publish to.") : s.text("هذا المحتوى غير مخطط لهذه المنصة.", "This content is not planned for this platform.")} mediaSlot={tiktokPanel && route?.connectionId ? tiktokVideo : undefined} />
            {tiktokPanel && tiktokPreview && loadedTikTokDraft !== tiktokDraft && (
              <MarketingButton type="button" className="app-btn" onClick={() => { resetPreview(); retryPreview(); videoRef.current?.load(); }}>
                {s.text("إعادة تحميل المعاينة", "Reload preview")}
              </MarketingButton>
            )}
            {content && <Link className={LINK_BUTTON} to={s.href(`/m/content/${content.id}`)} onClick={onClose}>
              {s.text("افتح المحتوى لتعديل النص واعتماده", "Open the content to revise and approve its caption")}
            </Link>}
          </section>
          <div className="publish-schedule__form">
          {tiktokPanel && route?.connectionId && (
            <>
              {tiktokDraft && loadedTikTokDraft === tiktokDraft && (
                <TikTokPostingScreen
                  key={tiktokDraft}
                  profile={{ connectionId: route.connectionId, externalId: route.externalId ?? "", displayName: route.handle ?? "" }}
                  loadCreator={loadTikTokCreatorInfo}
                  onChange={onTiktok}
                />
              )}
            </>
          )}
          <PreflightPanel
            result={preflight.result}
            loading={preflight.loading}
            error={preflight.error}
            onRetry={() => void preflight.reload()}
            ar={s.ar}
          />
          {open.length === 0 && (
            <div className="app-notice" role="status">
              <AlertCircle size={17} />
              {s.text("لا توجد منصة متاحة للنشر الآن، والأسباب تحت «القناة».", "No platform can be posted to now; the reasons are under Channel.")}
            </div>
          )}
          <h3 className="app-panel-title">
            {s.text("فحص الجاهزية", "Readiness check")}
          </h3>
          {rules.issues.map((issue, i) => (
            <div
              className={`app-notice ${issue.level === "block" ? "danger" : ""}`}
              key={i}
            >
              {s.ar ? issue.ar : issue.en}
            </div>
          ))}
          <ul className="publish-checks">
          {[
            [
              true,
              s.text("المحتوى معتمد نهائياً", "Creative has final approval"),
            ],
            [
              !stale,
              stale
                ? s.text("تغيّرت حقائق المشروع بعد الاعتماد: أكّد في صفحة العمل أنه ما زال صحيحًا", "The project’s facts changed after approval: confirm on the work’s page that it still holds")
                : freshness ? s.text(FRESHNESS[freshness.state].ar, FRESHNESS[freshness.state].en) : s.text("حقائق المشروع لم تُقرأ؛ تُفحص مجدداً عند الجدولة", "Project facts not read; they are checked again when you schedule"),
              // Not read is not ready. Nothing is held back: the server compares the facts itself when a post is scheduled.
              !stale && !freshness,
            ],
            [
              !showsCaption || Boolean(
                content?.data.caption && content?.data.caption === content?.data.caption_confirmed_text,
              ),
              showsCaption
                ? s.text("التعليق يطابق النسخة المؤكدة", "Caption matches the confirmed version")
                : s.text("هذا الموضع لا يعرض تعليقاً", "This placement shows no caption"),
            ],
            [
              sent.length > 0,
              s.text(
                "الملفات النهائية متاحة",
                "Finished creative is available",
              ),
            ],
            [rules.ok, s.text("متطلبات القناة", "Channel requirements")],
            [
              connected,
              s.text("حساب الوجهة مربوط", "Destination account connected"),
            ],
            ...(tiktokPanel ? [[tiktokSettingsReady(tiktok), s.text("خيارات نشر تيك توك مكتملة", "TikTok posting choices complete")]] : []),
            [
              activated,
              s.text(
                "خدمة النشر التلقائي مهيأة",
                "Automatic publishing service configured",
              ),
            ],
          ].map(([ok, label, unread], i) => (
            <li className="publish-checks__row" key={i}>
              <span>{label}</span>
              <Status tone={ok && !unread ? "success" : "attention"}>
                {unread ? s.text("لم تُقرأ", "Not read") : ok
                  ? s.text("جاهز", "Ready")
                  : s.text("يحتاج إجراء", "Needs action")}
              </Status>
            </li>
          ))}
          </ul>
          <div className="app-notice">
            <AlertCircle size={17} />
            {s.text(
              "بعد الجدولة، تُرسل النسخة المعتمدة إلى المنصة للنشر التلقائي في الموعد المحدد بتوقيت الرياض، حتى لو أغلقت التطبيق. اختر موعداً بعد دقيقتين على الأقل.",
              "Scheduling sends the approved version for automatic publishing at the selected Riyadh time, even while the app is closed. Choose a time at least two minutes ahead.",
            )}
          </div>
          </div>
        </div>
      ) : (
        <StudioEmpty
          icon="calendar"
          title={s.text(
            "لا محتوى معتمداً للنشر",
            "No approved creative to publish",
          )}
          description={s.text(
            "أكمل الاعتماد النهائي لمحتوى عضوي أو مشترك أولاً.",
            "Complete final approval for organic or shared content first.",
          )}
          action={
            <Link
              className={LINK_BUTTON}
              to={s.href("/m/content")}
              onClick={onClose}
            >
              {s.text("افتح المحتوى", "Open content")}
            </Link>
          }
        />
      )}
    </Modal>
  );
}
const LIST_PAGE = 50;
const THUMB = { background: "var(--standard-cream)" };
const DAY_CHIPS = 2;
/** The least width for seven columns whose chips hold a whole status word (the Calendar's own limit). */
const MONTH_LEAST = 864;
/** The least width for the whole table; narrower, its rows are cards. */
const TABLE_LEAST = 1000;
export function OrganicPublishing() {
  const s = useStudio();
  const canPublish = useHas("marketing", "publishing.publish");
  const canSchedule = useHas("marketing", "publishing.schedule");
  const catalog = usePlacementCatalog();
  const [view, setView] = useState("calendar");
  const [filter, setFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Publication | null>(null);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [limit, setLimit] = useState(LIST_PAGE);
  const phone = useNarrowScreen();
  // The page area, not the window, decides: seven readable columns or a whole table, else the days and the posts are listed.
  const viewRef = useRef<HTMLElement>(null);
  const [area, setArea] = useState(0);
  useLayoutEffect(() => {
    const node = viewRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const measure = () => setArea(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const narrow = phone || (area > 0 && area < (view === "calendar" ? MONTH_LEAST : TABLE_LEAST));
  const viewId = useId();
  const [schedule, setSchedule] = useState<Publication | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(
    () => new Date(riyadhDate(new Date().toISOString()) + "T12:00:00"),
  );
  // A held TikTok post sent through the platform's own connection is released with its saved choices,
  // re-confirmed here; an unclear Snapchat or X post is settled by a person (B1 review F2, F4).
  const [choicesConfirmed, setChoicesConfirmed] = useState(false);
  const [liveLink, setLiveLink] = useState("");
  // A failed action is said in the pop-up it was pressed in; another publication starts without it.
  useEffect(() => { setChoicesConfirmed(false); setLiveLink(""); if (selected?.id) setError(null); }, [selected?.id]);
  const tiktokOwn = routesFor(s.instagram.routes).find((r) => r.platform === "tiktok")?.route === "in_house";
  const heldTiktok = (p: Publication) => p.hold_reason === "waiting_release" && p.platform === "tiktok" && tiktokOwn;
  const settleByHand = (p: Publication) => p.hold_reason === "uncertain" && (p.platform === "snapchat" || p.platform === "x");
  async function resolve(p: Publication, outcome: "published" | "not_published") {
    const ex = job(p);
    if (!ex) return;
    try {
      await s.act("publication_resolve", { id: ex.id, outcome, ...(outcome === "published" && liveLink.trim() ? { external_url: liveLink.trim() } : {}) });
      setSelected(null);
    } catch (e) {
      setError(publishErrorText(e, p.platform as SocialPlatform, s.ar) ?? (marketingSafeError(e, s.ar)));
    }
  }
  const job = (p: Publication) =>
    s.data.execution.find((e) => e.publication_id === p.id);
  const state = (p: Publication) => publicationState(p, job(p));
  const scoped = s.data.publications.filter(
    (p) =>
      !s.project ||
      s.data.content.find((c) => c.id === p.content_id)?.project_id ===
        s.project,
  );
  const publications = scoped
    .filter((p) =>
      filter === "all" ? p.status !== "cancelled" : state(p) === filter,
    )
    .sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""));
  const label = (key: string) =>
    ({
      published: s.text("منشور", "Published"),
      publishing: s.text("جارٍ النشر", "Publishing"),
      scheduled: s.text("مجدول", "Scheduled"),
      attention: s.text("يحتاج إجراء", "Needs attention"),
      draft: s.text("مسودة", "Draft"),
      cancelled: s.text("ملغى", "Cancelled"),
    })[key] ?? key;
  const reason = (p: Publication) => {
    const ex = job(p);
    // Refusals come as codes (facts changed, account changed): said in the reader's language.
    const said = (v: string | null | undefined) => (v ? marketingErrorText(v, s.ar) : v);
    return (
      said(p.bundle_error) ||
      (p.hold_reason === "waiting_release" ? "" : said(p.hold_detail)) ||
      (ex?.reason === "account_not_connected"
        ? s.text(
            "اربط حساب الوجهة وخدمة النشر الخاصة بالشركة.",
            "Connect the company destination account and publishing service.",
          )
        : ex?.reason === "waiting_release"
          ? s.text("ينتظر من يملك صلاحية النشر ليرسله.", "Waiting for someone who can publish to send it.")
          : ex?.reason) ||
      (p.scheduled_at &&
      Date.parse(p.scheduled_at) < Date.now() &&
      state(p) !== "published"
        ? s.text(
            "فات الموعد؛ لم تُؤكد نتيجة النشر.",
            "Scheduled time passed; no publication result is confirmed.",
          )
        : "")
    );
  };
  // The same weeks as the Calendar's month: Sunday to Saturday, with the days around it.
  const weeks = monthWeeks(month.getFullYear(), month.getMonth());
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
  const weekday = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString(
      s.ar ? "ar-SA-u-ca-gregory" : "en-GB",
      { weekday: "short" },
    );
  async function cancel(p: Publication) {
    const ex = job(p);
    if (!ex) return;
    try {
      await s.act("instagram_cancel", { id: ex.id });
      setSelected(null);
    } catch (e) {
      setError(marketingSafeError(e, s.ar));
    }
  }
  const contentOf = (p: Publication) => s.data.content.find((c) => c.id === p.content_id);
  const titleOf = (p: Publication) => contentOf(p)?.title ?? s.text("محتوى غير متاح", "Unavailable content");
  const handleOf = (p: Publication) => shownAccount(p.platform, s.data.accounts.find((a) => a.id === p.account_id)?.handle, s.ar) ?? s.text("الحساب غير مربوط", "Account not connected");
  const statusTone = (p: Publication) => state(p) === "attention" ? "danger" : state(p) === "published" ? "success" : "purple";
  const onDay = (day: string) => publications.filter((p) => p.scheduled_at && riyadhDate(p.scheduled_at) === day);
  const today = riyadhDate(new Date().toISOString());
  const monthDays = weeks.flat().filter((day) => day.startsWith(monthKey));
  const listed = publications.slice(0, limit);
  const chip = (p: Publication, size: "compact" | "card") => {
    const Shape = STATE_ICON[state(p)] ?? Clock3;
    return (
      <PostChip key={p.id} size={size} title={titleOf(p)} asset={contentAsset(s.data, p.content_id)}
        platform={isPlatformKey(p.platform) ? p.platform : undefined} icon={<Shape />}
        short={label(state(p))}
        state={[label(state(p)), placementLabel(p, catalog, s.ar), timeText(p.scheduled_at, s.ar)].filter(Boolean).join("\u00a0· ")}
        tone={state(p) === "published" || state(p) === "attention" ? state(p) as "published" | "attention" : ["scheduled", "publishing"].includes(state(p)) ? "scheduled" : "planned"}
        onClick={() => { setOpenDay(null); setSelected(p); }} />
    );
  };
  const livePost = (p: Publication) => p.external_url && (
    <a className={LINK_BUTTON} href={p.external_url} target="_blank" rel="noopener noreferrer">
      {s.text("المنشور المباشر", "Live post")}
      <ExternalLink size={16} aria-hidden="true" />
    </a>
  );
  const manage = (p: Publication) => (
    <MarketingButton className="app-btn" onClick={() => setSelected(p)}>{s.text("عرض وإدارة", "View & manage")}</MarketingButton>
  );
  const Back = s.ar ? ChevronRight : ChevronLeft;
  const Forward = s.ar ? ChevronLeft : ChevronRight;
  return (
    <div className="mw-page publish-page" data-tight={(area > 0 && area < 600) || undefined}>
      <MarketingPageHead title={s.text("النشر لدى المنصات", "Publishing to the platforms")}
        help={<p>
          {s.text(
            "ما سُلّم لكل منصة وما جرى له: المجدول والمنشور وما يحتاج إجراء. المواعيد المخططة في التقويم.",
            "What was handed to each platform and how it went: scheduled, posted and needing attention. Planned dates are on the Calendar.",
          )}
        </p>}
        views={<ViewSwitch id={viewId} panelId={`${viewId}-panel`} label={s.text("عرض النشر", "Publishing view")} value={view} onChange={setView}
          items={[{ key: "calendar", label: s.text("تقويم", "Calendar") }, { key: "list", label: s.text("قائمة", "List") }]} />}
        primary={canSchedule ? { label: s.text("جدولة منشور", "Schedule publication"), onClick: () => setCreating(true) } : undefined} />
      <SocialNav />
      {/* The four figures are the filter; pressing the chosen one again shows every status. */}
      <KeyFigures label={s.text("المنشورات حسب الحالة", "Publications by status")} selected={filter}
        onSelect={(key) => setFilter(filter === key ? "all" : key)}
        items={["scheduled", "publishing", "published", "attention"].map((key) => ({ key, label: label(key), value: scoped.filter((p) => state(p) === key).length }))} />
      {!selected && <ErrorNotice error={error} />}
      <section ref={viewRef} className="publish-view" id={`${viewId}-panel`} role="tabpanel" aria-labelledby={viewSwitchTabId(viewId, view)}>
        <div className="publish-bar">
          {view === "calendar" && (
            <div className="publish-bar__month">
              <div className="publish-step">
                <IconButton icon={<Back />} label={s.text("الشهر السابق", "Previous month")}
                  onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1, 12))} />
                <h2 aria-live="polite">{formatMonth(month.getFullYear(), month.getMonth(), s.ar ? "ar" : "en")}</h2>
                <IconButton icon={<Forward />} label={s.text("الشهر التالي", "Next month")}
                  onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1, 12))} />
              </div>
              <Button tone="secondary" onClick={() => setMonth(new Date())}>{s.text("اليوم", "Today")}</Button>
              <span className="app-muted">{s.text("توقيت الرياض", "Riyadh time")}</span>
            </div>
          )}
          {/* The same filter as the four figures: a pressed figure is named here too, and its count is said once, there. With
              nothing to show, the page's own empty message says it. */}
          <MarketingFilterRow label={s.text("تصفية المنشورات", "Filter the publications")} resultCount={publications.length || undefined} totalShownElsewhere onClear={() => setFilter("all")}
            filters={[{ key: "status", label: s.text("حالة المنشور", "Publication status"), value: filter, onChange: setFilter, home: filter === "cancelled" ? "all" : filter,
              options: [{ value: "all", label: s.text("جميع الحالات", "All statuses") }, ...["scheduled", "publishing", "published", "attention", "cancelled"].map((key) => ({ value: key, label: label(key) }))] }]} />
        </div>
        {view === "calendar" ? (narrow ? (
          monthDays.some((day) => onDay(day).length) ? (
            <ol className="publish-agenda">
              {monthDays.filter((day) => onDay(day).length).map((day) => (
                <li key={day} data-today={day === today || undefined}>
                  <h3 aria-label={[dateText(day, s.ar), day === today && s.text("اليوم", "Today")].filter(Boolean).join(" · ")}>
                    <span aria-hidden="true">{weekday(day)}</span><strong aria-hidden="true">{Number(day.slice(8))}</strong>
                  </h3>
                  <div>{onDay(day).map((p) => chip(p, "card"))}</div>
                </li>
              ))}
            </ol>
          ) : <EmptyLine message={s.text("لا منشورات بهذه الحالة", "No publications in this view")} />
        ) : (
          <div className="publish-month">
            <div className="publish-month__week publish-month__names">{weeks[0]!.map((day) => <div key={day}>{weekday(day)}</div>)}</div>
            {weeks.map((week) => (
              <div key={week[0]} className="publish-month__week">
                {week.map((day) => {
                  const all = onDay(day);
                  return (
                    <div key={day} className="publish-month__day" data-outside={!day.startsWith(monthKey) || undefined} data-past={day < today || undefined} data-today={day === today || undefined}>
                      <strong className="publish-month__number"><span>{Number(day.slice(8))}</span></strong>
                      {all.slice(0, DAY_CHIPS).map((p) => chip(p, "compact"))}
                      {all.length > DAY_CHIPS && (
                        <button type="button" className="publish-month__more" onClick={() => setOpenDay(day)}>
                          {s.text(`+${all.length - DAY_CHIPS} أخرى`, `+${all.length - DAY_CHIPS} more`)}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )) : publications.length ? (
          // The list's pictures in one request.
          <ThumbSigner rows={listed.map((p) => contentAsset(s.data, p.content_id))}>
          {narrow ? (
            <ul className="publish-cards">
              {listed.map((p) => (
                <li key={p.id} className="publish-cards__card">
                  <div className="publish-cards__top">
                    <Thumb asset={contentAsset(s.data, p.content_id)} alt="" size="md" style={THUMB} />
                    <Link to={s.href(`/m/content/${p.content_id}`)}>{titleOf(p)}</Link>
                    <Status tone={statusTone(p)}>{label(state(p))}</Status>
                  </div>
                  <p><ProjectChip id={contentOf(p)?.project_id ?? null} /> · {placementLabel(p, catalog, s.ar)} · <bdi>{handleOf(p)}</bdi></p>
                  <p>{whenText(p.scheduled_at, s.ar)}</p>
                  {reason(p) && <p>{reason(p)}</p>}
                  <div className="publish-cards__actions">{livePost(p)}{manage(p)}</div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="publish-list">
              <table>
                <thead>
                  <tr>
                    {[
                      s.text("المحتوى", "Creative"),
                      s.text("المشروع", "Project"),
                      s.text("الوجهة", "Destination"),
                      s.text("الموعد", "Scheduled"),
                      s.text("النتيجة", "Outcome"),
                      s.text("الإجراء", "Action"),
                    ].map((x) => (
                      <th key={x} scope="col">{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {listed.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div className="publish-list__creative">
                          <Thumb asset={contentAsset(s.data, p.content_id)} alt="" size="sm" style={THUMB} />
                          <span>
                            <Link to={s.href(`/m/content/${p.content_id}`)}>{titleOf(p)}</Link>
                            {reason(p) && <span className="app-muted">{reason(p)}</span>}
                          </span>
                        </div>
                      </td>
                      <td><ProjectChip id={contentOf(p)?.project_id ?? null} /></td>
                      <td>
                        {placementLabel(p, catalog, s.ar)}
                        <bdi className="app-muted">{handleOf(p)}</bdi>
                      </td>
                      <td>{whenText(p.scheduled_at, s.ar)}</td>
                      <td>
                        <div className="publish-list__outcome">
                          <Status tone={statusTone(p)}>{label(state(p))}</Status>
                          {livePost(p)}
                        </div>
                      </td>
                      <td>{manage(p)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {publications.length > listed.length && (
            <div className="publish-more">
              <span className="app-muted">{s.text(`يظهر ${listed.length} من ${publications.length}`, `Showing ${listed.length} of ${publications.length}`)}</span>
              <MarketingButton className="app-btn" onClick={() => setLimit(limit + LIST_PAGE)}>{s.text("عرض المزيد", "Show more")}</MarketingButton>
            </div>
          )}
          </ThumbSigner>) : (
          <StudioEmpty
            icon="calendar"
            title={s.text(
              "لا منشورات بهذه الحالة",
              "No publications in this view",
            )}
            description={s.text(
              "أكمل الاعتماد النهائي ثم اختر الوجهة ووقت النشر. تظهر كل وجهة بسجل نتيجة مستقل.",
              "Complete final approval, then choose a destination and publishing time. Each destination has its own outcome record.",
            )}
            action={
              <MarketingButton
                className="app-btn"
                onClick={() => setCreating(true)}
              >
                {s.text("جدولة منشور", "Schedule publication")}
              </MarketingButton>
            }
          />
        )}
      </section>
      {openDay && (
        <Modal title={dateText(openDay, s.ar)} onClose={() => setOpenDay(null)}>
          <div className="publish-days">{onDay(openDay).map((p) => chip(p, "card"))}</div>
        </Modal>
      )}
      {selected && (
        <Modal
          wide
          title={s.text("تفاصيل النشر", "Publication details")}
          onClose={() => setSelected(null)}
          footer={
            <>
              {!["published", "cancelled"].includes(
                state(selected),
              ) && (
                <>
                  {selected.hold_reason === "waiting_release" && canPublish && (
                    <button
                      className="app-btn primary"
                      disabled={s.busy || (heldTiktok(selected) && (!selected.post_settings || !choicesConfirmed))}
                      onClick={async () => {
                        try {
                          await s.act("publication_release", { publication_id: selected.id, ...(heldTiktok(selected) ? { confirm_settings: choicesConfirmed } : {}) });
                          setSelected(null);
                        } catch (e) {
                          setError(publishErrorText(e, selected.platform as SocialPlatform, s.ar) ?? (marketingSafeError(e, s.ar)));
                        }
                      }}
                    >
                      {s.text("إرسال للنشر", "Send to publishing")}
                    </button>
                  )}
                  <button
                    className="app-btn"
                    disabled={s.busy}
                    onClick={() => void cancel(selected)}
                  >
                    {s.text("إلغاء النشر", "Cancel publication")}
                  </button>
                  <button
                    className="app-btn"
                    onClick={() => {
                      setSchedule(selected);
                      setSelected(null);
                    }}
                  >
                    {s.text("إعادة الجدولة", "Reschedule")}
                  </button>
                  {/* One filled button (P1.2): sending a waiting post, else reading its result. */}
                  <button
                    className={selected.hold_reason === "waiting_release" && canPublish ? "app-btn" : "app-btn primary"}
                    disabled={s.busy}
                    onClick={async () => {
                      const ex = job(selected);
                      if (ex) {
                        try {
                          await s.act("instagram_recheck", { id: ex.id });
                          setSelected(null);
                        } catch (e) {
                          setError(marketingSafeError(e, s.ar));
                        }
                      }
                    }}
                  >
                    {s.text("تحديث نتيجة النشر", "Check publishing result")}
                  </button>
                </>
              )}
            </>
          }
        >
          <ErrorNotice error={error} />
          <div className="publish-details">
          <div className="publish-details__facts">
            <div className="publish-details__head">
              <h3>
                {s.data.content.find((c) => c.id === selected.content_id)?.title}
              </h3>
              <Status
                tone={statusTone(selected)}
              >
                {label(state(selected))}
              </Status>
            </div>
            <dl className="publish-facts">
              <div>
                <dt>{s.text("المنصة", "Platform")}</dt>
                <dd>{isPlatformKey(selected.platform) && <PlatformMark platform={selected.platform} size={24} />}{placementLabel(selected, catalog, s.ar)}</dd>
              </div>
              <div><dt>{s.text("الحساب", "Account")}</dt><dd><bdi>{handleOf(selected)}</bdi></dd></div>
              <div><dt>{s.text("المشروع", "Project")}</dt><dd><ProjectChip id={contentOf(selected)?.project_id ?? null} /></dd></div>
              <div><dt>{s.text("وقت النشر", "Publication time")}</dt><dd>{whenText(selected.scheduled_at, s.ar)}</dd></div>
            </dl>
            {reason(selected) && (
              <div className="app-notice">
                <AlertCircle size={16} />
                {reason(selected)}
              </div>
            )}
            {heldTiktok(selected) && canPublish && (
              selected.post_settings ? (
                <div className="app-stack">
                  <h4>{s.text("خيارات نشر تيك توك المحفوظة", "Saved TikTok posting choices")}</h4>
                  <ul className="publish-routes">
                    {tiktokChoicesText(selected.post_settings, s.ar).map((line) => <li key={line} className="publish-routes__detail">{line}</li>)}
                  </ul>
                  <div className="app-check">
                    <MarketingTick label={<>{s.text("راجعت هذه الخيارات وأؤكدها.", "I have checked these choices and confirm them.")}</>} checked={choicesConfirmed} onChange={(e) => setChoicesConfirmed(e.target.checked)} />

                  </div>
                  {!choicesConfirmed && <p className="publish-routes__detail">{s.text("أكّد الخيارات لتفعيل «إرسال للنشر».", "Confirm the choices to enable Send to publishing.")}</p>}
                </div>
              ) : (
                <div className="app-notice" role="status">{routeReasonText("tiktok", "tiktok_choices_missing", s.ar)}</div>
              )
            )}
            {settleByHand(selected) && canPublish && (
              <div className="app-stack">
                <h4>{s.text("هل نُشر؟", "Was it published?")}</h4>
                <p className="publish-routes__detail">{s.text("هذه المنصة لا تتيح لوصل التحقق من المنشور. افتح الحساب على المنصة ثم سجّل ما حدث.", "This platform does not let Wassel check the post. Open the account on the platform, then record what happened.")}</p>
                <Field full label={s.text("رابط المنشور (اختياري)", "Link to the post (optional)")}>
                  <input dir="ltr" type="url" value={liveLink} onChange={(e) => setLiveLink(e.target.value)} />
                </Field>
                <div className="app-toolbar">
                  <MarketingButton type="button" className="app-btn" disabled={s.busy} onClick={() => void resolve(selected, "published")} busy={Boolean(s.busy)}>{s.text("نُشر", "It was published")}</MarketingButton>
                  <MarketingButton type="button" className="app-btn" disabled={s.busy} onClick={() => void resolve(selected, "not_published")} busy={Boolean(s.busy)}>{s.text("لم يُنشر", "It was not published")}</MarketingButton>
                </div>
              </div>
            )}
            <div className="publish-details__links">
            {selected.external_url && (
              <a
                className={LINK_BUTTON}
                href={selected.external_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {s.text("فتح المنشور المباشر", "Open live post")}
              </a>
            )}
            <Link
              className={LINK_BUTTON}
              to={s.href(`/m/content/${selected.content_id}`)}
              onClick={() => setSelected(null)}
            >
              {s.text("فتح المحتوى المعتمد", "Open approved creative")}
            </Link>
            <Link
              className={LINK_BUTTON}
              to={s.href("/m/settings")}
              onClick={() => setSelected(null)}
            >
              {s.text("إعدادات الربط", "Connection settings")}
            </Link>
            </div>
          </div>
          <section className="publish-details__preview" aria-label={s.text("معاينة المنشور", "Post preview")}>
            <HandedOverPreview
              platform={selected.platform}
              placement={catalog.find((x) => x.key === selected.placement)}
              account={handleOf(selected)}
              caption={job(selected)?.snapshot?.caption ?? String(contentOf(selected)?.data.caption ?? "")}
              data={s.data}
              contentId={selected.content_id}
              publishedAt={state(selected) === "published" ? selected.published_at ?? job(selected)?.published_at ?? selected.scheduled_at ?? undefined : undefined}
              fileIds={job(selected)?.snapshot?.files?.map((file) => file.file_id)}
            />
          </section>
          </div>
        </Modal>
      )}
      {creating && <SchedulePublication onClose={() => setCreating(false)} />}{" "}
      {schedule && (
        <SchedulePublication
          publication={schedule}
          onClose={() => setSchedule(null)}
        />
      )}
    </div>
  );
}
