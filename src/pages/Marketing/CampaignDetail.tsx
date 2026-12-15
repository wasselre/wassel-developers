import { MarketingPageHead } from './MarketingPageHead';
import { MarketingButton } from './StandardControls';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { MarketingPageTitle } from './StandardControls';
import { useContext, useRef, useState } from "react";
import { StudioMetaCampaign } from './StudioMetaCampaign';
import { StudioMetaWorkflow, type ShownAd } from './StudioMetaWorkflow';
import { AdDevice, approvalOf, CampaignLive, FoldTable, type CampaignApis, type Creative } from './StudioCampaignView';
import { approved } from '@/lib/marketingOS/app';
import { placementName } from '@/lib/marketingOS/campaignPlacements';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { useMarketingApi, useMarketingRead } from './MarketingFeedback';
import { MarketingFormApiContext } from './StudioForms';
import { useHas } from "@/lib/access/useAccess";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useStudio, StudioEmpty, ProjectChip, dateText } from "./StudioWorkspace";
import { formats } from "./StudioMetaNumbers";
import "./campaignPage.css";

import { ExecutionCard } from './StudioPages';
import { ContentTable } from './studio/requests/ContentTable';
import { NewContent } from './studio/requests/NewContent';

/** The New campaign form's own words for what it stored (StudioForms.tsx). A value it does not offer shows as stored. */
const OBJECTIVES: Record<string, [string, string]> = { leads: ["عملاء محتملون", "Leads"], awareness: ["وعي", "Awareness"], traffic: ["زيارات", "Traffic"], sales: ["مبيعات", "Sales"] };
const DESTINATIONS: Record<string, [string, string]> = { instant_form: ["نموذج فوري", "Instant form"], website: ["الموقع", "Website"], profile: ["الحساب", "Profile"], whatsapp: ["WhatsApp", "WhatsApp"] };
const named = (words: Record<string, [string, string]>, value: string | undefined, ar: boolean) => (value ? words[value]?.[ar ? 0 : 1] ?? value : "—");
/** The plan's placements by the catalogue's names; a key the catalogue does not hold, or cannot be read for, shows as stored. */
function PlacementNames({ keys, ar }: { keys: string[]; ar: boolean }) {
  const api = useMarketingApi(useContext(MarketingFormApiContext));
  const catalog = useMarketingRead(() => api.placements());
  if (catalog.loading && !catalog.data) return <>…</>;
  return <>{keys.map((key) => { const place = catalog.data?.find((x) => x.key === key); return place ? placementName(place, ar) : key; }).join(" · ")}</>;
}

/** embedded: shown as the «المحتوى» tab of the campaign page (campaigns/CampaignPage.tsx), which has the page head. */
export function CampaignDetail({ campaignApi, embedded = false }: { campaignApi?: CampaignApis; embedded?: boolean } = {}) {
  const s = useStudio();
  const canList = useHas("marketing", "campaigns.view");
  const { campaignId } = useParams();
  const c = s.data.campaigns.find((x) => x.id === campaignId);
  const [creating, setCreating] = useState(false);
  // The ad beside the steps: the first approved one, until the person ticks or opens another.
  const [shownAd, setShownAd] = useState<{ campaignId: string; ad: ShownAd } | null>(null);
  const device = useRef<HTMLElement>(null), narrow = useNarrowScreen();
  const [metaCreated, setMetaCreated] = useState<{ campaignId: string; created: boolean } | null>(null);
  if (!c)
    return (
      <><MarketingPageTitle>{s.text("الحملة", "Campaign")}</MarketingPageTitle><StudioEmpty
        icon="campaign"
        title={s.text("الحملة غير متاحة", "Campaign unavailable")}
        description={s.text(
          "قد تكون مؤرشفة أو غير متاحة لهذا الحساب.",
          "It may be archived or unavailable to this account.",
        )}
      /></>
    );
  const content = s.data.content.filter((x) => x.campaign_id === c.id);
  const jobs = s.data.execution.filter((x) => x.campaign_id === c.id);
  const settings = c.requirements.execution_settings;
  // A Meta ad's design: the content the app's row for that ad was made from (one content can serve several ads,
  // e.g. the same design in two ad sets), else the content whose ad creation request Meta answered with that ad;
  // its final files, feed first.
  const creativeOf = (metaAdId: string): Creative | null => {
    const contentId =
      s.data.paidAds.find((a) => a.platform_ad_id === metaAdId)?.content_id ??
      jobs.find((x) => x.kind === "meta_ad" && x.external_id === metaAdId)?.content_id;
    if (!contentId) return null;
    const images = ["final", "final_vertical"].flatMap((role) =>
      s.data.links.filter((l) => l.content_id === contentId && l.role === role && !l.superseded_at).flatMap((l) => {
        const asset = s.data.assets.find((x) => x.id === l.asset_id);
        return asset ? [{ fileId: asset.file_id, kind: asset.kind, role, ratio: asset.aspect_ratio }] : [];
      }));
    if (!images.length) return null;
    const source = s.data.content.find((x) => x.id === contentId), approval = approvalOf(source);
    return {
      title: source?.title ?? "", images,
      approved: approval && { caption: approval.caption, images: images.filter((image) => !!image.fileId && approval.fileIds.includes(image.fileId)) },
    };
  };
  const account = s.data.accounts.find((x) => x.platform === "instagram" && x.is_connected)?.handle || s.instagram.handle || undefined;
  const firstApproved = content.find((x) => ["paid", "both"].includes(x.purpose) && approved(x, s.data.tasks));
  const ad: ShownAd | null = (shownAd?.campaignId === c.id ? shownAd.ad : null)
    ?? (firstApproved ? { contentId: firstApproved.id, caption: approvalOf(firstApproved)?.caption ?? "" } : null);
  const show = (next: ShownAd) => {
    setShownAd({ campaignId: c.id, ad: next });
    // A file the person opened comes into view beside the steps; nothing moves when it is already there.
    // On a phone it opens under its button, so the page stays where the person is.
    if (next.media && !narrow) device.current?.scrollIntoView?.({ block: "nearest" });
  };
  const created = metaCreated?.campaignId === c.id && metaCreated.created;
  return (
    <>
      <CampaignLive apis={campaignApi}
        head={(status) => embedded ? (
          <div className="campaign-embedded-actions"><MarketingButton className="app-btn" onClick={() => setCreating(true)}>{s.text("إضافة محتوى", "Add content")}</MarketingButton></div>
        ) : (
          <MarketingPageHead title={c.name} kind={c.ref} tags={status ? [status] : undefined}
            back={<Link className="app-back" to={s.href(canList ? "/m/campaigns" : "/m/content")}>
              {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}{" "}
              {canList ? s.text("جميع الحملات", "All campaigns") : s.text("المنشورات", "Posts")}
            </Link>}
            secondary={{ label: s.text("إضافة محتوى", "Add content"), onClick: () => setCreating(true) }} />
        )}
        project={<ProjectChip id={c.project_id} />}
        account={account}
        campaignId={c.id}
        metaCreated={created}
        workflow={(running) => <StudioMetaWorkflow campaignId={c.id} linked account={account} running={running} />}
        projectId={c.project_id}
        ar={s.ar}
        contentCount={content.length}
        creativeOf={creativeOf}
        content={
          <div className="app-stack">
            {content.length ? (
              <FoldTable room="wide" labels={[s.text("المشروع", "Project"), s.text("الغرض", "Purpose"), s.text("المرحلة", "Stage"), s.text("المسؤول", "Owner"), s.text("الموعد", "Due")]}>
                <ContentTable items={content} />
              </FoldTable>
            ) : (
              <div className="campaign-empty"><EmptyLine
                message={`${s.text("المحتوى الذي تحتاجه الحملة", "The creative your campaign needs")}: ${s.text(
                  "أضف موجزاً للإعلان وأكمل مراحل الإنتاج والاعتماد.",
                  "Add an ad brief and complete production and approval.",
                )}`}
              />
              <MarketingButton tone="secondary" onClick={() => setCreating(true)}>{s.text("إضافة محتوى", "Add content")}</MarketingButton></div>
            )}
            <h3>{s.text("طلبات إنشاء الإعلانات", "Ad creation requests")}</h3>
            {jobs.filter((x) => x.kind === "meta_ad").length ? (
              <div className="app-grid cards">
                {jobs
                  .filter((x) => x.kind === "meta_ad")
                  .map((x) => (
                    <ExecutionCard key={x.id} execution={x} />
                  ))}
              </div>
            ) : (
              <p className="app-sidebar-note">
                {s.text(
                  "يُنشأ طلب مستقل لكل مادة مدفوعة بعد الاعتماد النهائي.",
                  "Each paid creative gets its own request after final approval.",
                )}
              </p>
            )}
          </div>
        }
        setup={
          <div className="campaign-columns">
            <div className="campaign-main">
              <StudioMetaCampaign campaignId={c.id} onCreated={(created, campaignId) => setMetaCreated({ campaignId, created })}
                note={s.text(
                  "نجاح الإنشاء لا يشغّل الحملة. يُشغَّل الإعلان من شاشة الإعلانات المدفوعة، ولمن يملك صلاحية التشغيل فقط.",
                  "Successful creation does not launch the campaign. Ads are turned on from the Paid ads screen, by someone who holds that permission.",
                )} />
              <StudioMetaWorkflow campaignId={c.id} account={account} waiting={!created} shown={ad} onShow={show} />
            </div>
            <div className="campaign-side">
              <section ref={device} className="campaign-card" aria-label={s.text("الإعلان", "The ad")}>
                <div className="campaign-card__head"><h3>{s.text("الإعلان", "The ad")}</h3></div>
                <AdDevice ar={s.ar} account={account} media={ad?.media} caption={ad?.caption} format={ad?.format} switchable
                  emptyText={ad
                    ? ad.planned
                      ? s.text("يظهر التصميم هنا عند الضغط على «عرض الملف المعتمد».", "The design shows here when you press “Review approved export”.")
                      : s.text("يظهر التصميم هنا بعد فحص الملفات.", "The design shows here after the files are checked.")
                    : s.text("لا محتوى معتمداً بعد.", "No approved content yet.")} />
              </section>
              <section className="campaign-card">
                <div className="campaign-card__head"><h3>{s.text("خطة الحملة في التطبيق", "The campaign's plan in the app")}</h3></div>
                <dl className="campaign-facts campaign-facts--plan">
                  <div>
                    <dt>{s.text("المشروع", "Project")}</dt>
                    <dd>
                      <ProjectChip id={c.project_id} />
                    </dd>
                  </div>
                  <div>
                    <dt>{s.text("الهدف", "Objective")}</dt>
                    <dd>{named(OBJECTIVES, c.objective, s.ar)}</dd>
                  </div>
                  <div>
                    <dt>{s.text("الميزانية اليومية المخططة", "Planned daily budget")}</dt>
                    <dd>
                      <bdi dir="ltr">{formats(s.ar, s.currency).money(settings?.daily_budget)}</bdi>
                    </dd>
                  </div>
                  <div>
                    <dt>{s.text("البداية", "Starts")}</dt>
                    <dd>{dateText(c.starts_on, s.ar)}</dd>
                  </div>
                  <div>
                    <dt>{s.text("النهاية", "Ends")}</dt>
                    <dd>{dateText(c.ends_on, s.ar)}</dd>
                  </div>
                  <div>
                    <dt>{s.text("الجمهور", "Audience")}</dt>
                    <dd>{c.audience || "—"}</dd>
                  </div>
                  <div>
                    <dt>{s.text("المواضع", "Placements")}</dt>
                    <dd>{settings?.placements?.length ? <PlacementNames keys={settings.placements} ar={s.ar} /> : "—"}</dd>
                  </div>
                  <div>
                    <dt>{s.text("وجهة الإعلان", "Destination")}</dt>
                    <dd>{named(DESTINATIONS, settings?.destination, s.ar)}</dd>
                  </div>
                </dl>
              </section>
            </div>
          </div>
        }
      />
      {creating && (
        <NewContent campaignId={c.id} onClose={() => setCreating(false)} />
      )}
    </>
  );
}
