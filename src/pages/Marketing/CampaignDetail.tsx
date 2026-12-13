import { MarketingButton } from './StandardControls';
import { MarketingPageTitle } from './StandardControls';
import { useRef, useState } from "react";
import { StudioMetaCampaign } from './StudioMetaCampaign';
import { StudioMetaWorkflow, type ShownAd } from './StudioMetaWorkflow';
import { AdDevice, approvalOf, CampaignLive, type CampaignApis, type Creative } from './StudioCampaignView';
import { approved } from '@/lib/marketingOS/app';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { useHas } from "@/lib/access/useAccess";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import { useStudio, StudioEmpty, ProjectChip, Money, dateText } from "./StudioWorkspace";
import "./campaignPage.css";

import { ExecutionCard } from './StudioPages';
import { ContentTable } from './studio/requests/ContentTable';
import { NewContent } from './studio/requests/NewContent';

export function CampaignDetail({ campaignApi }: { campaignApi?: CampaignApis } = {}) {
  const s = useStudio();
  const canList = useHas("marketing", "campaigns.view");
  const { campaignId } = useParams();
  const c = s.data.campaigns.find((x) => x.id === campaignId);
  const [creating, setCreating] = useState(false);
  // The ad beside the steps: the first approved one, until the person ticks or opens another.
  const [shownAd, setShownAd] = useState<{ campaignId: string; ad: ShownAd } | null>(null);
  const device = useRef<HTMLElement>(null);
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
    if (next.media) device.current?.scrollIntoView?.({ block: "nearest" });
  };
  const created = metaCreated?.campaignId === c.id && metaCreated.created;
  return (
    <>
      <Link className="app-back" to={s.href(canList ? "/m/campaigns" : "/m/content")}>
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}{" "}
        {canList ? s.text("جميع الحملات", "All campaigns") : s.text("المنشورات", "Posts")}
      </Link>
      <CampaignLive apis={campaignApi}
        head={(status) => (
          <div className="campaign-head">
            <div className="campaign-head__title">
              <span className="app-eyebrow"><bdi>{c.ref}</bdi></span>
              <MarketingPageTitle>{c.name}</MarketingPageTitle>
              {/* Before Meta the plan beside the steps already names the project (P13.S2.1). */}
              {status ?? <ProjectChip id={c.project_id} />}
            </div>
            <MarketingButton tone="secondary" onClick={() => setCreating(true)}>
              <Plus size={17} />
              {s.text("إضافة محتوى", "Add content")}
            </MarketingButton>
          </div>
        )}
        account={account}
        campaignId={c.id}
        metaCreated={created}
        workflow={<StudioMetaWorkflow campaignId={c.id} linked account={account} />}
        projectId={c.project_id}
        ar={s.ar}
        contentCount={content.length}
        creativeOf={creativeOf}
        content={
          <div className="app-stack">
            {content.length ? (
              <ContentTable items={content} />
            ) : (
              <EmptyLine
                message={`${s.text("المحتوى الذي تحتاجه الحملة", "The creative your campaign needs")}: ${s.text(
                  "أضف موجزاً للإعلان وأكمل مراحل الإنتاج والاعتماد.",
                  "Add an ad brief and complete production and approval.",
                )}`}
                action={{ label: s.text("إضافة محتوى", "Add content"), onClick: () => setCreating(true) }}
              />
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
                    ? s.text("يظهر التصميم هنا عند الضغط على «عرض الملف المعتمد».", "The design shows here when you press «Review approved export».")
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
                    <dd>{c.objective}</dd>
                  </div>
                  <div>
                    <dt>{s.text("الميزانية اليومية المخططة", "Planned daily budget")}</dt>
                    <dd>
                      <Money value={settings?.daily_budget} />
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
                    <dd>{settings?.placements?.join(" · ") || "—"}</dd>
                  </div>
                  <div>
                    <dt>{s.text("وجهة الإعلان", "Destination")}</dt>
                    <dd>{settings?.destination || "—"}</dd>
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
