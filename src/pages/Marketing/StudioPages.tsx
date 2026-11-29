import { MarketingFieldControl } from './StandardControls';
import { Tabs } from '@/components/ui/standard/Tabs';
import { marketingSafeError } from './MarketingFeedback';
import { MarketingSelect, MarketingTick } from './StandardControls';
import { MarketingButton } from './StandardControls';
import { MarketingPageTitle } from './StandardControls';
import { useState } from "react";
import { InstagramConnection } from './InstagramConnection';
import { StudioMetaConnection } from './StudioMetaConnection';
import { StudioMetaCampaign } from './StudioMetaCampaign';
import { StudioMetaWorkflow } from './StudioMetaWorkflow';
import { CampaignLive, type CampaignApis, type Creative } from './StudioCampaignView';
import { SocialNav } from "./social/SocialPage";
import { AdSettingsCard } from "./paidAds/AdSettingsCard";
import type { PaidAdsApi } from "@/lib/paidAds/client";
import { WriterSettingsCard } from "./studio/WriterSettingsCard";
import { DesignerSettingsCard } from "./studio/designer/DesignerSettingsCard";
import { useHas } from "@/lib/access/useAccess";
import WorkspacesSettings from "@/pages/Settings/Workspaces/WorkspacesSettings";
import { BatchPlanner } from "./BatchPlanner";
import { BatchList } from "./BatchList";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Plus,
  ExternalLink,
  CalendarRange,
  Layers,
} from "lucide-react";
import {
  approved,
  openTask,
  overdue,
  filterContent,
  stepsFor,
  type Content,
  type ContentFilters,
  type Preset,
  type Execution,
} from "@/lib/marketingOS/app";
import {
  useStudio,
  StudioEmpty,
  ProjectChip,
  Status,
  PlusButton,
  Money,
  dateText,
} from "./StudioWorkspace";
import { NewContent, PresetEditor } from "./StudioForms";

export function ExecutionCard({ execution }: { execution: Execution }) {
  const s = useStudio();
  const [error, setError] = useState("");
  const labels: Record<string, [string, string]> = {
    meta_structure: [
      "إنشاء الحملة في Meta",
      "Meta campaign creation",
    ],
    meta_ad: ["إنشاء الإعلان المعتمد", "Approved ad creation"],
    organic: ["النشر العضوي", "Organic publication"],
  };
  // A Meta row starts "blocked · meta_not_configured" at final approval and stays so until every ad of that content
  // exists in Meta (app_meta_workflow_service then marks it succeeded): it means approved and not all created in Meta
  // yet, whatever the connection. The card states only that; the old Recheck and Connections settings cannot create
  // it, so they are not offered for it.
  const metaKind = execution.kind === "meta_ad" || execution.kind === "meta_structure";
  const waitingForMeta = metaKind && execution.status === "blocked" && execution.reason === "meta_not_configured";
  const reasons: Record<string, [string, string]> = {
    meta_not_configured: [
      "معتمد، ولم تُنشأ كل إعلاناته في Meta بعد.",
      "Approved. Its ads are not all created in Meta yet.",
    ],
    account_not_connected: [
      "حساب النشر وخدمة النشر غير مربوطين.",
      "The destination account and publishing service are not connected.",
    ],
    creative_revision: [
      "أُلغي هذا الطلب بسبب مراجعة المحتوى.",
      "This request was cancelled for a creative revision.",
    ],
  };
  return (
    <div className="app-card">
      <div className="app-card-top">
        <strong>
          {s.text(...(labels[execution.kind] ?? ["تنفيذ", "Execution"]))}
        </strong>
        <Status
          tone={
            execution.status === "succeeded"
              ? "success"
              : !waitingForMeta && ["blocked", "failed"].includes(execution.status)
                ? "attention"
                : "neutral"
          }
        >
          {waitingForMeta
            ? s.text("بانتظار الإنشاء في Meta", "Waiting for Meta creation")
            : execution.status === "blocked"
            ? s.text("يحتاج إجراء", "Needs attention")
            : execution.status === "succeeded"
              ? execution.kind==='meta_ad'||execution.kind==='meta_structure'?s.text("أُنشئ · متوقف", "Created · paused"):s.text("تم الإنشاء", "Created")
              : execution.status === "cancelled"
                ? s.text("ملغى", "Cancelled")
                : execution.status}
        </Status>
      </div>
      <p className="app-sidebar-note">
        {s.text(
          ...(reasons[execution.reason ?? ""] ?? [
            execution.reason ?? "",
            execution.reason ?? "",
          ]),
        )}
      </p>
      {execution.external_id && (
        <p className="app-inline-code">{execution.external_id}</p>
      )}
      {execution.external_url && (
        <a
          className="app-project"
          href={execution.external_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {s.text("فتح النتيجة", "Open result")}
          <ExternalLink size={13} />
        </a>
      )}
      {["blocked", "failed"].includes(execution.status) && !waitingForMeta && (
        <div className="app-meta-row" style={{ marginTop: 13 }}>
          <Link className="app-btn" to={s.href("/m/settings")}>
            {s.text("إعدادات الربط", "Connections")}
          </Link>
          <MarketingButton
            className="app-btn"
            disabled={s.busy}
            onClick={async () => {
              try {
                await s.act("execution_retry", { id: execution.id });
                setError(
                  s.text(
                    "فُحص الطلب؛ لا يزال ينتظر ربط الحساب.",
                    "Request checked; it is still waiting for account configuration.",
                  ),
                );
              } catch (e) {
                setError(marketingSafeError(e, s.ar));
              }
            }}
           busy={Boolean(s.busy)}>
            {s.text("إعادة الفحص", "Recheck")}
          </MarketingButton>
        </div>
      )}
      {error && (
        <p className="app-sidebar-note" role="status" style={{ marginTop: 8 }}>
          {error}
        </p>
      )}
    </div>
  );
}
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
export function ContentTable({ items }: { items: Content[] }) {
  const s = useStudio();
  return (
    <div className="app-table-wrap">
      <table className="app-table">
        <thead>
          <tr>
            {[
              s.text("المحتوى", "Content"),
              s.text("المشروع", "Project"),
              s.text("الغرض", "Purpose"),
              s.text("المرحلة", "Stage"),
              s.text("المسؤول", "Owner"),
              s.text("الموعد", "Due"),
            ].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((c) => {
            const t = openTask(c, s.data.tasks);
            const step = stepsFor(c, s.data.versions).find(
              (x) => x.key === t?.step_key,
            );
            const ready = approved(c, s.data.tasks);
            return (
              <tr key={c.id}>
                <td className="app-title-cell">
                  <Link to={s.href(`/m/content/${c.id}`)}>{c.title}</Link>
                  <span className="app-muted">
                    {c.ref}
                    {c.row_id
                      ? ` · ${s.text("مجموعة منشورات", "Grouped posts")}`
                      : ""}
                  </span>
                  {t?.blocked && (
                    <div>
                      <Status tone="danger">
                        {t.blocked_reason || s.text("متوقف", "Blocked")}
                      </Status>
                    </div>
                  )}
                </td>
                <td>
                  <ProjectChip id={c.project_id} />
                </td>
                <td>
                  <Status tone={c.purpose === "paid" ? "harvest" : "purple"}>
                    {c.purpose === "both"
                      ? s.text("مدفوع + عضوي", "Paid + organic")
                      : c.purpose === "paid"
                        ? s.text("مدفوع", "Paid")
                        : s.text("عضوي", "Organic")}
                  </Status>
                </td>
                <td>
                  <Status
                    tone={ready ? "success" : t?.blocked ? "danger" : "purple"}
                  >
                    {ready
                      ? s.text("معتمد", "Approved")
                      : step
                        ? s.ar
                          ? step.label_ar
                          : step.label_en
                        : (t?.step_key ?? s.text("بلا مهمة", "No open task"))}
                  </Status>
                </td>
                <td>{s.personName(t?.assignee_user_id ?? null)}</td>
                <td>
                  <span
                    style={{
                      color: overdue(c, s.data.tasks) ? "#b96e60" : undefined,
                    }}
                  >
                    {dateText(t?.due_at ?? c.due_at, s.ar)}
                  </span>
                  {overdue(c, s.data.tasks) && (
                    <div>
                      <Status tone="attention">
                        {s.text("متأخر", "Overdue")}
                      </Status>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
export function ContentTasks() {
  const s = useStudio();
  const canPlan = useHas("marketing", "content.plan");
  const [planning, setPlanning] = useState(false);
  const [listing, setListing] = useState(false);
  const location = useLocation();
  const [mine, setMine] = useState(location.pathname === "/m/my-work");
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState<ContentFilters>({
    project: "",
    purpose: "",
    type: "",
    stage: "",
    owner: "",
    overdue: false,
    query: "",
  });
  const filters = { ...f, project: s.project };
  const items = filterContent(s.data, filters, mine, s.userId);
  const scoped = s.data.content.filter(
    (c) => !s.project || c.project_id === s.project,
  );
  const waiting = scoped.filter((c) => openTask(c, s.data.tasks)?.blocked);
  const own = scoped.filter(
    (c) => openTask(c, s.data.tasks)?.assignee_user_id === s.userId,
  );
  const stages = [
    ...new Map(
      [
        ...s.data.content.flatMap((c) => stepsFor(c, s.data.versions)),
        ...s.data.versions.flatMap((v) => v.definition.metadata?.steps ?? []),
      ].map((x) => [x.key, x]),
    ).values(),
  ];
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("المنشورات", "Posts")}</MarketingPageTitle>
          <p>
            {s.text(
              "المهمة هي المرحلة التالية على المحتوى. افتح العنصر لتكتب أو تراجع أو تنتج.",
              "A task is the next stage on a creative. Open an item to write, review or produce.",
            )}
          </p>
        </div>
        {canPlan && <div className="app-actions">
          <MarketingButton className="app-btn" onClick={() => setListing(true)}>
            <Layers size={15} />
            {s.text("الدفعات", "Batches")}
          </MarketingButton>
          <MarketingButton className="app-btn" onClick={() => setPlanning(true)}>
            <CalendarRange size={15} />
            {s.text("تخطيط دفعة", "Plan a batch")}
          </MarketingButton>
          <PlusButton onClick={() => setCreating(true)}>
            {s.text("محتوى جديد", "New content")}
          </PlusButton>
        </div>}
      </div>
      <SocialNav />
      <div className="app-kpis">
        {[
          [s.text("يتطلب عملي", "Needs my action"), own.length],
          [
            s.text("قيد الإنتاج", "In production"),
            scoped.filter((c) => openTask(c, s.data.tasks)).length,
          ],
          [
            s.text("متأخر", "Overdue"),
            scoped.filter((c) => overdue(c, s.data.tasks)).length,
          ],
          [
            s.text("معتمد للتنفيذ", "Approved for execution"),
            scoped.filter((c) => approved(c, s.data.tasks)).length,
          ],
        ].map(([label, value], i) => (
          <div className="app-kpi" key={i}>
            <label>{label}</label>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <Tabs label={s.text('عرض المحتوى', 'Content view')} selectedKey={mine ? 'mine' : 'all'} onChange={(key) => setMine(key === 'mine')} items={[{ key: 'mine', label: s.text('مهامي', 'My Work'), content: null }, { key: 'all', label: s.text('جميع المحتوى', 'All Content'), content: null }]} />
      <div className="app-filters">
        <MarketingFieldControl label={s.text("بحث المحتوى", "Search content")} child={<input
          aria-label={s.text("بحث المحتوى", "Search content")}
          value={f.query}
          placeholder={s.text("ابحث عن محتوى…", "Search content…")}
          onChange={(e) => setF({ ...f, query: e.target.value })}
        />} />
        <MarketingSelect label={s.text("الغرض", "Purpose")} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}><option value="">{s.text("جميع الأغراض", "All purposes")}</option><option value="paid">{s.text("مدفوع", "Paid")}</option><option value="organic">{s.text("عضوي", "Organic")}</option><option value="both">{s.text("كلاهما", "Both")}</option></MarketingSelect>
        <MarketingSelect label={s.text("نوع المحتوى", "Content type")} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="">{s.text("جميع الأنواع", "All types")}</option>{s.data.types.map((t) => (
            <option key={t.id} value={t.id}>
              {s.ar ? t.label_ar : t.label_en}
            </option>
          ))}</MarketingSelect>
        <MarketingSelect label={s.text("المرحلة", "Stage")} value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })}><option value="">{s.text("جميع المراحل", "All stages")}</option>{stages.map((t) => (
            <option key={t.key} value={t.key}>
              {s.ar ? t.label_ar : t.label_en}
            </option>
          ))}<option value="approved">{s.text("معتمد", "Approved")}</option></MarketingSelect>
        <MarketingSelect label={s.text("المسؤول", "Owner")} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}><option value="">{s.text("كل المسؤولين", "All owners")}</option><option value="unassigned">{s.text("غير مسند", "Unassigned")}</option>{s.data.people.map((p) => (
            <option key={p.id} value={p.id}>
              {s.personName(p.id)}
            </option>
          ))}</MarketingSelect>
        <div className="app-check">
          <MarketingTick label={<>{s.text("المتأخر فقط", "Overdue only")}</>} checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} />

        </div>
      </div>
      {waiting.length > 0 && (
        <div className="app-notice">
          <AlertCircle size={16} />
          {s.text(
            `${waiting.length} عناصر متوقفة. افتحها لعرض السبب وتغيير المسؤول أو إزالة العائق.`,
            `${waiting.length} items are blocked. Open them to see the reason, reassign or clear the blocker.`,
          )}
        </div>
      )}
      {items.length ? (
        <ContentTable items={items} />
      ) : (
        <StudioEmpty
          title={
            mine
              ? s.text(
                  "لا مهام مطلوبة منك الآن",
                  "No work needs your action right now",
                )
              : s.text("مساحة إنتاج المحتوى", "Your content production space")
          }
          description={
            mine
              ? s.text(
                  "ستظهر هنا المراحل المسندة إليك. استخدم جميع المحتوى لعرض العمل غير المسند وبقية الفريق.",
                  "Stages assigned to you appear here. All Content includes unassigned work and the rest of the team.",
                )
              : s.text(
                  "أنشئ محتوى مدفوعاً أو عضوياً، ثم انتقل من الموجز إلى الكتابة والإنتاج والاعتماد.",
                  "Create paid or organic content, then move from brief through writing, production and approval.",
                )
          }
          action={
            canPlan ? <PlusButton onClick={() => setCreating(true)}>
              {s.text("محتوى جديد", "New content")}
            </PlusButton> : undefined
          }
        />
      )}
      {s.data.standalone.some(
        (t) =>
          t.status === "open" &&
          (!mine || t.assignee_user_id === s.userId) &&
          (!s.project || t.project_id === s.project),
      ) && (
        <details className="app-card" style={{ marginTop: 18 }}>
          <summary>
            {s.text("مهام مساندة مستقلة", "Standalone support assignments")}
          </summary>
          {s.data.standalone
            .filter(
              (t) =>
                t.status === "open" &&
                (!mine || t.assignee_user_id === s.userId) &&
                (!s.project || t.project_id === s.project),
            )
            .map((t) => (
              <div className="app-comment" key={t.id}>
                <strong>{t.title}</strong>
                <p>{t.details}</p>
                <span className="app-muted">
                  {s.personName(t.assignee_user_id)} ·{" "}
                  {dateText(t.due_at, s.ar)}
                </span>
              </div>
            ))}
        </details>
      )}
      {creating && <NewContent onClose={() => setCreating(false)} />}
      {planning && <BatchPlanner onClose={() => setPlanning(false)} />}
      {listing && <BatchList onClose={() => setListing(false)} />}
    </>
  );
}
/**
 * The settings gear: each block opens with its own permission. The workspace's tabs
 * (members, roles, teams, workflows, capacity) and the connections stay where they
 * are: Roles decides who holds what, Technical owns the connections.
 */
export function MarketingStudioSettings({ adsApi }: { adsApi?: PaidAdsApi }) {
  const s = useStudio();
  const canConnect = useHas("technical", "connections.manage");
  const canSeeConnections = useHas("technical", "connections.view");
  const canAds = useHas("marketing", "campaigns.view");
  const canManageCampaigns = useHas("marketing", "campaigns.manage");
  const canAi = useHas("technical", "ai.manage");
  const canBrand = useHas("marketing", "studio.brand");
  const canConfigure = useHas("marketing", "workspace.settings.view");
  const [params, setParams] = useSearchParams();
  const views = [
    ...(canAds ? [["ads", s.text("الإعلانات المدفوعة", "Paid ads")]] : []),
    ...(canConfigure ? [["team", s.text("الفريق والأدوار", "Team and roles")]] : []),
    ...(canConnect || canSeeConnections ? [["connections", s.text("الربط", "Connections")]] : []),
    ...(canAi || canBrand ? [["writer", s.text("الكاتب", "The writer")]] : []),
    ...(canAi ? [["designer", s.text("المصمم", "The designer")]] : []),
  ] as [string, string][];
  const asked = params.get("tab");
  const view = views.some(([key]) => key === asked) ? asked : views[0]?.[0];
  const [editing, setEditing] = useState<Preset | null | undefined>(undefined);
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("إعدادات التسويق", "Marketing settings")}</MarketingPageTitle>
          <p>
            {s.text(
              "إعدادات الإعلانات والفريق والربط والكاتب، في مكان واحد.",
              "Paid ads, the team, connections and the writer, in one place.",
            )}
          </p>
        </div>
      </div>
      {views.length > 0 ? (
        <Tabs label={s.text('أقسام الإعدادات', 'Settings sections')} selectedKey={view ?? ''} onChange={(key) => setParams({ tab: key }, { replace: true })} items={views.map(([key, label]) => ({ key, label, content: null }))} />
      ) : (
        <StudioEmpty title={s.text("لا إعدادات لدورك", "No settings for your role")} description={s.text("يديرها مسؤولو المساحة.", "The workspace's admins manage these.")} />
      )}
      {view === "ads" && (
        <div className="app-stack">
          <AdSettingsCard api={adsApi} />
          <section className="app-card">
            <div className="app-section-head">
              <h3>{s.text("قوالب الحملات", "Campaign presets")}</h3>
              {canManageCampaigns && (
                <MarketingButton className="app-btn" onClick={() => setEditing(null)}>
                  <Plus size={14} />
                  {s.text("قالب جديد", "New preset")}
                </MarketingButton>
              )}
            </div>
            {s.data.presets.map((p) => (
              <div className="app-card-footer" key={p.id}>
                <span>{s.ar ? p.name_ar : p.name_en}</span>
                {canManageCampaigns && (
                  <MarketingButton className="app-btn" onClick={() => setEditing(p)}>
                    {s.text("تعديل", "Edit")}
                  </MarketingButton>
                )}
              </div>
            ))}
          </section>
        </div>
      )}
      {view === "team" && (
        <section className="app-card">
          <h3 className="app-panel-title">
            {s.text("الفريق والأدوار ومسار الإنتاج", "Team, roles & production workflow")}
          </h3>
          <WorkspacesSettings initialKind="marketing" />
        </section>
      )}
      {view === "connections" && (
        <div className="app-stack">
          {/* Connections belong to the Technical workspace. */}
          <InstagramConnection />
          <StudioMetaConnection />
          {s.data.accounts.length > 0 && (
            <section className="app-card">
              <h3>{s.text("حسابات الوجهات", "Destination accounts")}</h3>
              {s.data.accounts.map((a) => (
                <div className="app-comment" key={a.id}>
                  <strong>
                    {a.platform} · {a.handle}
                  </strong>
                  <p>
                    {a.is_connected
                      ? s.text("الحساب مربوط.", "Account connected.")
                      : s.text("غير مربوط", "Not connected")}
                  </p>
                </div>
              ))}
            </section>
          )}
          <section className="app-card">
            <h3>{s.text("الاعتماد والتنفيذ", "Approval & execution")}</h3>
            <p className="app-sidebar-note" style={{ marginTop: 12 }}>
              {s.text(
                "يُحفظ التعليق المؤكد والملفات عند الاعتماد. التعديل بعدها يفتح دورة مراجعة ويلغي الطلبات التي لم تُرسل. النشر والتشغيل لا يحدثان بمجرد الاعتماد.",
                "Approval snapshots the confirmed caption and files. Later edits open a revision and cancel unsent requests. Approval alone does not publish or activate campaigns.",
              )}
            </p>
          </section>
        </div>
      )}
      {view === "writer" && <WriterSettingsCard />}
      {view === "designer" && <DesignerSettingsCard />}
      {editing !== undefined && (
        <PresetEditor
          preset={editing ?? undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
