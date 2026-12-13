import { MarketingButton } from './StandardControls';
import { MarketingPageTitle } from './StandardControls';
import { useState } from "react";
import { StudioMetaCampaign } from './StudioMetaCampaign';
import { StudioMetaWorkflow } from './StudioMetaWorkflow';
import { CampaignLive, type CampaignApis, type Creative } from './StudioCampaignView';
import { useHas } from "@/lib/access/useAccess";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useStudio, StudioEmpty, ProjectChip, PlusButton, Money, dateText } from "./StudioWorkspace";

import { ExecutionCard } from './StudioPages';
import { ContentTable } from './studio/requests/ContentTable';
import { NewContent } from './studio/requests/NewContent';

export function CampaignDetail({ campaignApi }: { campaignApi?: CampaignApis } = {}) {
  const s = useStudio();
  const canList = useHas("marketing", "campaigns.view");
  const { campaignId } = useParams();
  const c = s.data.campaigns.find((x) => x.id === campaignId);
  const [creating, setCreating] = useState(false);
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
        return asset ? [{ fileId: asset.file_id, kind: asset.kind, role }] : [];
      }));
    if (!images.length) return null;
    return { title: s.data.content.find((x) => x.id === contentId)?.title ?? "", images };
  };
  return (
    <>
      <Link className="app-back" to={s.href(canList ? "/m/campaigns" : "/m/content")}>
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}{" "}
        {canList ? s.text("جميع الحملات", "All campaigns") : s.text("المنشورات", "Posts")}
      </Link>
      <div className="app-section-head">
        <div>
          <span className="app-eyebrow">{c.ref}</span>
          <MarketingPageTitle>{c.name}</MarketingPageTitle>
          <div style={{ marginTop: 8 }}>
            <ProjectChip id={c.project_id} />
          </div>
        </div>
        <PlusButton onClick={() => setCreating(true)}>
          {s.text("إضافة محتوى", "Add content")}
        </PlusButton>
      </div>
      <CampaignLive apis={campaignApi}
        campaignId={c.id}
        metaCreated={metaCreated?.campaignId === c.id && metaCreated.created}
        workflow={<StudioMetaWorkflow campaignId={c.id} linked />}
        projectId={c.project_id}
        ar={s.ar}
        contentCount={content.length}
        creativeOf={creativeOf}
        content={
          <div className="app-stack">
            {content.length ? (
              <ContentTable items={content} />
            ) : (
              <StudioEmpty
                title={s.text(
                  "المحتوى الذي تحتاجه الحملة",
                  "The creative your campaign needs",
                )}
                description={s.text(
                  "أضف موجزاً للإعلان وأكمل مراحل الإنتاج والاعتماد.",
                  "Add an ad brief and complete production and approval.",
                )}
                action={
                  <MarketingButton onClick={() => setCreating(true)}>
                    {s.text("إضافة محتوى", "Add content")}
                  </MarketingButton>
                }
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
          <div className="app-detail-grid">
            <div className="app-card">
              <h3 className="app-panel-title">
                {s.text("خطة الحملة في التطبيق", "The campaign's plan in the app")}
              </h3>
              <dl className="app-details">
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
            </div>
            <div className="app-stack">
              <StudioMetaCampaign campaignId={c.id} onCreated={(created, campaignId) => setMetaCreated({ campaignId, created })} />
              <div className="app-notice">
                {s.text(
                  "نجاح الإنشاء لا يشغّل الحملة. يُشغَّل الإعلان من شاشة الإعلانات المدفوعة، ولمن يملك صلاحية التشغيل فقط.",
                  "Successful creation does not launch the campaign. Ads are turned on from the Paid ads screen, by someone who holds that permission.",
                )}
              </div>
            </div>
            <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
              <StudioMetaWorkflow campaignId={c.id} />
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
