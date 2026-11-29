import { Tabs } from '@/components/ui/standard/Tabs';
import { marketingSafeError } from './MarketingFeedback';
import { MarketingSelect, MarketingTick } from './StandardControls';
import { MarketingButton } from './StandardControls';
import { MarketingPageTitle } from './StandardControls';
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Plus,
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
import { supabase } from "@/lib/supabase";
import { useHas } from "@/lib/access/useAccess";
import { CONNECT_REASONS, CONNECTIONS_HOLDER, SocialNav, platformName } from "./social/SocialPage";
import { useCanAccessPage } from "@/hooks/usePermission";
import { loadPlacements, type Placement } from "@/lib/marketingOS/planning";
import { fitsPlacement } from "@/lib/marketingOS/formats";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { useOptionalWorkspace } from "./workspace/context";
import { blocksRelease, FRESHNESS } from "./workspace/facts";
import { PreflightPanel } from "./compliance/PreflightPanel";
import { usePreflight } from "./compliance/usePreflight";
import { ChoiceButtons } from "@/components/ui/standard/ChoiceButtons";
import { formatMonth } from "@/components/ui/standard/dates";
import { loadTikTokCreatorInfo } from "@/lib/marketingOS/instagram";
import { publishErrorText, routeReasonText, routesFor, tiktokChoicesText } from "@/lib/marketingOS/publishRoutes";
import type { SocialPlatform } from "@/lib/marketingOS/instagram";
import { PublishRoutes } from "./social/PublishRoutes";
import { TikTokPostingScreen, type TikTokPostSettings } from "./social/TikTokPostingScreen";
import { useAssetUrls, useLatchedUrl } from "./lib/assetUrls";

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
  const [dims, setDims] = useState<Record<string, { width: number; height: number; kind: string | null }>>({});
  const destination = s.data.accounts.find((a) => a.platform === platform && a.is_connected && a.can_publish);
  // The route's own account row; older servers without routes keep the account list.
  const account = route?.accountId ?? (publication?.platform === platform && publication.account_id ? publication.account_id : destination?.id ?? "");
  const [date, setDate] = useState(
    riyadhInput(
      publication?.scheduled_at ?? content?.target_publish_at ?? null,
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const assets = s.data.links
    .filter(
      (l) =>
        l.content_id === id && !l.superseded_at && l.role.startsWith("final"),
    )
    .map((l) => s.data.assets.find((a) => a.id === l.asset_id))
    .filter((a) => Boolean(a));
  const fileKey = assets.map((a) => a?.file_id ?? "").join(",");
  useEffect(() => {
    let active = true;
    const ids = assets.flatMap((a) => (a?.file_id ? [a.file_id] : []));
    if (!supabase || !ids.length) { setDims({}); return; }
    void supabase.from("files").select("id,width_px,height_px,kind").in("id", ids).then(({ data, error: readError }) => {
      if (!active) return;
      if (readError) { setError(marketingSafeError(readError, s.ar)); return; }
      setDims(Object.fromEntries((data ?? []).map((f) => [f.id as string, { width: Number(f.width_px), height: Number(f.height_px), kind: f.kind as string | null }])));
    });
    return () => { active = false; };
  }, [fileKey]);
  // Only the files of the chosen placement's shape are sent.
  const sent = placement
    ? assets.filter((a) => {
        const d = a?.file_id ? dims[a.file_id] : undefined;
        return Boolean(d && (!d.kind || placement.media.includes(d.kind)) && fitsPlacement(d.width, d.height, placement));
      })
    : assets;
  const tiktokAsset = tiktokPanel && sent.length === 1 && sent[0]?.kind === "video" && sent[0].file_id
    ? { ...sent[0], kind: "video" as const, url: null, thumb_url: null } : null;
  const tiktokCaption = showsCaption ? String(content?.data.caption ?? "") : "";
  const tiktokDraft = tiktokAsset && content && route?.connectionId
    ? JSON.stringify([route.connectionId, route.externalId, content.id, content.updated_at, placement?.key, tiktokAsset.id, tiktokAsset.file_id, tiktokCaption])
    : "";
  const { urlFor, retry: retryPreview } = useAssetUrls([tiktokAsset]);
  const { url: tiktokPreview, reset: resetPreview } = useLatchedUrl(urlFor(tiktokAsset), tiktokDraft || null);
  const [loadedTikTokDraft, setLoadedTikTokDraft] = useState<string | null>(null);
  const tiktok = tiktokDraft && loadedTikTokDraft === tiktokDraft && tiktokConsent?.draft === tiktokDraft
    ? tiktokConsent.settings : null;
  const onTiktok = useCallback((settings: TikTokPostSettings) => {
    setTikTokConsent({ draft: tiktokDraft, settings });
  }, [tiktokDraft]);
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
        <>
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
              {/* SPEC W7: a platform that cannot be chosen says why, right under the choices. */}
              {closed.length > 0 && (
                <ul className="publish-routes" aria-label={s.text("منصات غير متاحة الآن", "Platforms not available now")}>
                  {closed.map((r) => (
                    <li key={r.platform} className="publish-routes__detail">
                      <strong>{platformName(r.platform, s.ar)}</strong>: {routeReasonText(r.platform, r.reason, s.ar)}
                      {CONNECT_REASONS.has(r.reason ?? "") && (canOpenConnections
                        ? <> <Link to={s.href("/m/connections")} onClick={onClose}>{s.text("الحسابات المتصلة", "Connections")}</Link></>
                        : <> {CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</>)}
                    </li>
                  ))}
                </ul>
              )}
              {closed.some((r) => r.reason === "unknown" || r.reason === "bridge_unreachable") && (
                <MarketingButton type="button" className="app-btn" disabled={s.busy} onClick={() => void s.reload()} busy={Boolean(s.busy)}>
                  {s.text("إعادة المحاولة", "Try again")}
                </MarketingButton>
              )}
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
              <input readOnly dir="ltr" value={(s.instagram.routes ? (route?.handle ? `@${route.handle}` : null) : destination?.handle) ?? s.text("لم يُربط بعد", "Not connected yet")} />
            </Field>
            <Field
              full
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
          <PublishRoutes routes={routes} chosen={platform} ar={s.ar} />
          {platform === "tiktok" && route?.route === "bundle" && (
            <p className="publish-routes__detail">{s.text("يحدد الشريك خيارات نشر تيك توك حتى توافق تيك توك على اتصال وصل المباشر.", "The partner service sets TikTok's posting choices until TikTok approves Wassel's own connection.")}</p>
          )}
          {tiktokPanel && route?.connectionId && (
            <>
              <section className="app-card" aria-label={s.text("معاينة منشور تيك توك", "TikTok post preview")}>
                {tiktokPreview ? (
                  <video
                    key={tiktokDraft}
                    src={tiktokPreview}
                    controls
                    preload="metadata"
                    className="max-h-72 max-w-full"
                    aria-label={s.text("الفيديو المعتمد للنشر", "Approved video to publish")}
                    onLoadedMetadata={() => setLoadedTikTokDraft(tiktokDraft)}
                    onError={() => {
                      setLoadedTikTokDraft(null);
                      setTikTokConsent(null);
                      resetPreview();
                    }}
                  />
                ) : (
                  <p role="status">{s.text("اختر فيديو معتمد واعرضه قبل تأكيد النشر.", "Choose an approved video and preview it before confirming the post.")}</p>
                )}
                {tiktokPreview && loadedTikTokDraft !== tiktokDraft && (
                  <MarketingButton type="button" className="app-btn" onClick={() => { resetPreview(); retryPreview(); }}>
                    {s.text("إعادة تحميل المعاينة", "Reload preview")}
                  </MarketingButton>
                )}
                <p className="whitespace-pre-wrap">{tiktokCaption}</p>
                {content && <Link className="app-btn" to={s.href(`/m/content/${content.id}`)}>
                  {s.text("افتح المحتوى لتعديل النص واعتماده", "Open the content to revise and approve its caption")}
                </Link>}
              </section>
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
          <div className="app-divider" />
          {open.length === 0 && (
            <div className="app-notice" role="status">
              <AlertCircle size={17} />
              {s.text("لا توجد منصة متاحة للنشر الآن، والأسباب تحت «القناة».", "No platform can be posted to now; the reasons are under Channel.")}
            </div>
          )}
          <h3 className="app-panel-title">
            {s.text("فحص الجاهزية", "Readiness check")}
          </h3>
          {[
            [
              true,
              s.text("المحتوى معتمد نهائياً", "Creative has final approval"),
            ],
            [
              !stale,
              stale
                ? s.text("تغيّرت حقائق المشروع بعد الاعتماد: أكّد في صفحة العمل أنه ما زال صحيحًا", "The project’s facts changed after approval: confirm on the work’s page that it still holds")
                : freshness ? s.text(FRESHNESS[freshness.state].ar, FRESHNESS[freshness.state].en) : s.text("حقائق المشروع لم تُقرأ", "Project facts not read"),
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
          ].map(([ok, label], i) => (
            <div className="app-card-footer" key={i}>
              <span>{label}</span>
              <Status tone={ok ? "success" : "attention"}>
                {ok
                  ? s.text("جاهز", "Ready")
                  : s.text("يحتاج إجراء", "Needs action")}
              </Status>
            </div>
          ))}
          {rules.issues.map((issue, i) => (
            <div
              className={`app-notice ${issue.level === "block" ? "danger" : ""}`}
              key={i}
            >
              {s.ar ? issue.ar : issue.en}
            </div>
          ))}
          <div className="app-notice">
            <AlertCircle size={17} />
            {s.text(
              "بعد الجدولة، تُرسل النسخة المعتمدة إلى المنصة للنشر التلقائي في الموعد المحدد بتوقيت الرياض، حتى لو أغلقت التطبيق. اختر موعداً بعد دقيقتين على الأقل.",
              "Scheduling sends the approved version for automatic publishing at the selected Riyadh time, even while the app is closed. Choose a time at least two minutes ahead.",
            )}
          </div>
        </>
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
              className="app-btn"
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
export function OrganicPublishing() {
  const s = useStudio();
  const canPublish = useHas("marketing", "publishing.publish");
  const canSchedule = useHas("marketing", "publishing.schedule");
  const catalog = usePlacementCatalog();
  const [view, setView] = useState("calendar");
  const [filter, setFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Publication | null>(null);
  const [schedule, setSchedule] = useState<Publication | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(
    () => new Date(riyadhDate(new Date().toISOString()) + "T12:00:00"),
  );
  // A held TikTok post sent through the platform's own connection is released with its saved choices,
  // re-confirmed here; an unclear Snapchat or X post is settled by a person (B1 review F2, F4).
  const [choicesConfirmed, setChoicesConfirmed] = useState(false);
  const [liveLink, setLiveLink] = useState("");
  useEffect(() => { setChoicesConfirmed(false); setLiveLink(""); }, [selected?.id]);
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
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const keyDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2026, 9, 4 + i).toLocaleDateString(
      s.ar ? "ar-SA-u-ca-gregory" : "en-GB",
      { weekday: "short" },
    ),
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
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("النشر لدى المنصات", "Publishing to the platforms")}</MarketingPageTitle>
          <p>
            {s.text(
              "ما سُلّم لكل منصة وما جرى له: المجدول والمنشور وما يحتاج إجراء. المواعيد المخططة في التقويم.",
              "What was handed to each platform and how it went: scheduled, posted and needing attention. Planned dates are on the Calendar.",
            )}
          </p>
        </div>
        {canSchedule && <MarketingButton className="app-btn primary" onClick={() => setCreating(true)}>
          <Plus size={17} />
          {s.text("جدولة منشور", "Schedule publication")}
        </MarketingButton>}
      </div>
      <SocialNav />
      <div className="app-kpis">
        {["scheduled", "publishing", "published", "attention"].map((key) => (
          <button
            className="app-kpi"
            style={{ textAlign: "start" }}
            onClick={() => setFilter(filter === key ? "all" : key)}
            key={key}
          >
            <label>{label(key)}</label>
            <strong>{scoped.filter((p) => state(p) === key).length}</strong>
          </button>
        ))}
      </div>
      <div className="app-section-head">
        <Tabs label={s.text('عرض النشر', 'Publishing view')} selectedKey={view} onChange={(key) => setView(key as 'calendar' | 'list')} items={[{ key: 'calendar', label: s.text('تقويم', 'Calendar'), content: null }, { key: 'list', label: s.text('قائمة', 'List'), content: null }]} />
        <MarketingSelect label={s.text("حالة المنشور", "Publication status")} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">{s.text("جميع الحالات", "All statuses")}</option>{[
            "scheduled",
            "publishing",
            "published",
            "attention",
            "cancelled",
          ].map((key) => (
            <option key={key} value={key}>
              {label(key)}
            </option>
          ))}</MarketingSelect>
      </div>
      <ErrorNotice error={error} />
      {view === "calendar" ? (
        <div className="app-calendar">
          <div className="app-calendar-head">
            <strong>
              {formatMonth(month.getFullYear(), month.getMonth(), s.ar ? "ar" : "en")}
            </strong>
            <span className="app-muted">
              {s.text("توقيت الرياض", "Riyadh time")}
            </span>
            <div className="app-meta-row">
              <MarketingButton
                className="app-btn icon"
                aria-label={s.text("الشهر السابق", "Previous month")}
                onClick={() =>
                  setMonth(
                    new Date(month.getFullYear(), month.getMonth() - 1, 1, 12),
                  )
                }
              >
                <ChevronLeft size={16} />
              </MarketingButton>
              <MarketingButton className="app-btn" onClick={() => setMonth(new Date())}>
                {s.text("اليوم", "Today")}
              </MarketingButton>
              <MarketingButton
                className="app-btn icon"
                aria-label={s.text("الشهر التالي", "Next month")}
                onClick={() =>
                  setMonth(
                    new Date(month.getFullYear(), month.getMonth() + 1, 1, 12),
                  )
                }
              >
                <ChevronRight size={16} />
              </MarketingButton>
            </div>
          </div>
          <div className="app-calendar-days weekdays">
            {weekdays.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
          <div className="app-calendar-days">
            {days.map((d) => (
              <div
                key={keyDate(d)}
                className={`${d.getMonth() !== month.getMonth() ? "outside" : ""} ${keyDate(d) === riyadhDate(new Date().toISOString()) ? "today" : ""}`}
              >
                <strong>{d.getDate()}</strong>
                {publications
                  .filter(
                    (p) =>
                      p.scheduled_at &&
                      riyadhDate(p.scheduled_at) === keyDate(d),
                  )
                  .map((p) => (
                    <button
                      className={`app-cal-event ${state(p) === "attention" ? "attention" : state(p) === "published" ? "success" : ""}`}
                      key={p.id}
                      onClick={() => setSelected(p)}
                    >
                      <b>{placementLabel(p, catalog, s.ar)}</b>
                      <br />
                      {s.data.content.find((c) => c.id === p.content_id)?.title}
                      <br />
                      {label(state(p))}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </div>
      ) : publications.length ? (
        <div className="app-table-wrap">
          <table className="app-table">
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
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {publications.map((p) => {
                const c = s.data.content.find((x) => x.id === p.content_id);
                return (
                  <tr key={p.id}>
                    <td className="app-title-cell">
                      <Link to={s.href(`/m/content/${p.content_id}`)}>
                        {c?.title ??
                          s.text("محتوى غير متاح", "Unavailable content")}
                      </Link>
                      {reason(p) && (
                        <span className="app-muted">{reason(p)}</span>
                      )}
                    </td>
                    <td>
                      <ProjectChip id={c?.project_id ?? null} />
                    </td>
                    <td>
                      {placementLabel(p, catalog, s.ar)}
                      <br />
                      <span className="app-muted">
                        {s.data.accounts.find((a) => a.id === p.account_id)
                          ?.handle ??
                          s.text("الحساب غير مربوط", "Account not connected")}
                      </span>
                    </td>
                    <td>{dateText(p.scheduled_at, s.ar, true)}</td>
                    <td>
                      <Status
                        tone={
                          state(p) === "attention"
                            ? "attention"
                            : state(p) === "published"
                              ? "success"
                              : "purple"
                        }
                      >
                        {label(state(p))}
                      </Status>
                      {p.external_url && (
                        <a
                          className="app-project"
                          href={p.external_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {s.text("المنشور المباشر", "Live post")}
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </td>
                    <td>
                      <MarketingButton
                        className="app-btn"
                        onClick={() => setSelected(p)}
                      >
                        {s.text("عرض وإدارة", "View & manage")}
                      </MarketingButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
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
              className="app-btn primary"
              onClick={() => setCreating(true)}
            >
              {s.text("جدولة منشور", "Schedule publication")}
            </MarketingButton>
          }
        />
      )}
      {selected && (
        <Modal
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
                    className="app-btn danger"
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
                  <button
                    className="app-btn primary"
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
          <div className="app-stack">
            <h3>
              {s.data.content.find((c) => c.id === selected.content_id)?.title}
            </h3>
            <Status
              tone={state(selected) === "attention" ? "attention" : "purple"}
            >
              {label(state(selected))}
            </Status>
            <p>
              {placementLabel(selected, catalog, s.ar)} ·{" "}
              {dateText(selected.scheduled_at, s.ar, true)}
            </p>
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
                  <MarketingButton type="button" className="app-btn primary" disabled={s.busy} onClick={() => void resolve(selected, "published")} busy={Boolean(s.busy)}>{s.text("نُشر", "It was published")}</MarketingButton>
                  <MarketingButton type="button" className="app-btn" disabled={s.busy} onClick={() => void resolve(selected, "not_published")} busy={Boolean(s.busy)}>{s.text("لم يُنشر", "It was not published")}</MarketingButton>
                </div>
              </div>
            )}
            {selected.external_url && (
              <a
                className="app-project"
                href={selected.external_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {s.text("فتح المنشور المباشر", "Open live post")}
              </a>
            )}
            <Link
              className="app-project"
              to={s.href(`/m/content/${selected.content_id}`)}
              onClick={() => setSelected(null)}
            >
              {s.text("فتح المحتوى المعتمد", "Open approved creative")}
            </Link>
            <Link
              className="app-project"
              to={s.href("/m/settings")}
              onClick={() => setSelected(null)}
            >
              {s.text("إعدادات الربط", "Connection settings")}
            </Link>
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
    </>
  );
}
