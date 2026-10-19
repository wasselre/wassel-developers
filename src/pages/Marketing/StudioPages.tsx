import { useState } from "react";
import { InstagramConnection } from './InstagramConnection';
import { StudioMetaConnection } from './StudioMetaConnection';
import { StudioMetaCampaign } from './StudioMetaCampaign';
import { StudioMetaWorkflow } from './StudioMetaWorkflow';
import { StudioAdLeads } from './StudioAdLeads';
import { useHas } from "@/lib/access/useAccess";
import WorkspacesSettings from "@/pages/Settings/Workspaces/WorkspacesSettings";
import { BatchPlanner } from "./BatchPlanner";
import { BatchList } from "./BatchList";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Megaphone,
  SlidersHorizontal,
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
} from "@/lib/marketingOS/alkhoyool";
import {
  useStudio,
  StudioEmpty,
  ProjectChip,
  Status,
  PlusButton,
  Money,
  dateText,
} from "./StudioWorkspace";
import { NewCampaign, NewContent, PresetEditor } from "./StudioForms";

export function Campaigns() {
  const s = useStudio();
  const canManageCampaigns = useHas("marketing", "campaigns.manage");
  const [creating, setCreating] = useState(false);
  const [presets, setPresets] = useState(false);
  const [editing, setEditing] = useState<Preset | null | undefined>(undefined);
  const [query, setQuery] = useState("");
  const campaigns = s.data.campaigns.filter(
    (c) =>
      (!s.project || c.project_id === s.project) &&
      (!query ||
        `${c.name} ${c.ref}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase())),
  );
  return (
    <>
      <div className="alk-section-head">
        <div>
          <h2>{s.text("الحملات المدفوعة", "Paid campaigns")}</h2>
          <p>
            {s.text(
              "ابدأ بمشروع وقالب. تابع الإنتاج والإنشاء والتشغيل كلّاً على حدة.",
              "Start with a project and preset. Track production, creation and activation separately.",
            )}
          </p>
        </div>
        <div className="alk-actions">
          <button className="alk-btn" onClick={() => setPresets(!presets)}>
            <SlidersHorizontal size={15} />
            {s.text("القوالب", "Presets")}
          </button>
          {canManageCampaigns && <PlusButton onClick={() => setCreating(true)}>
            {s.text("حملة جديدة", "New campaign")}
          </PlusButton>}
        </div>
      </div>
      {presets && (
        <section className="alk-card" style={{ marginBottom: 18 }}>
          <div className="alk-section-head">
            <h3>{s.text("قوالب الحملات", "Campaign presets")}</h3>
            <button className="alk-btn" onClick={() => setEditing(null)}>
              <Plus size={14} />
              {s.text("قالب جديد", "New preset")}
            </button>
          </div>
          <div className="alk-grid cards">
            {s.data.presets.map((p) => (
              <button
                key={p.id}
                className="alk-card clickable"
                style={{ textAlign: "start" }}
                onClick={() => setEditing(p)}
              >
                <h3>{s.ar ? p.name_ar : p.name_en}</h3>
                <p className="alk-muted" style={{ marginTop: 9 }}>
                  {p.settings.objective} ·{" "}
                  <Money value={p.settings.daily_budget} />
                  {s.text(" / يوم", " / day")}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}
      {s.data.execution.some(
        (e) => e.kind === "meta_structure" && e.status === "blocked",
      ) && (
        <div className="alk-notice">
          <AlertCircle size={17} />
          <span>
            {s.text(
              "افتح الحملة لإنشائها في Meta بحالة متوقفة. حفظ الحملة محلياً لا يشغّل الإعلانات.",
              "Open a campaign to create it in Meta as paused. Saving a local campaign does not launch advertising.",
            )}{" "}
            <Link to={s.href("/m/settings")}>
              {s.text("إعدادات الربط", "Connection settings")}
            </Link>
          </span>
        </div>
      )}
      {s.data.campaigns.length > 0 && (
        <div className="alk-filters">
          <input
            aria-label={s.text("بحث عن حملة", "Search campaigns")}
            placeholder={s.text("ابحث عن حملة…", "Search campaigns…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}
      {campaigns.length ? (
        <div className="alk-grid cards">
          {campaigns.map((c) => {
            const items = s.data.content.filter((x) => x.campaign_id === c.id);
            const job = s.data.execution.find(
              (e) => e.kind === "meta_structure" && e.campaign_id === c.id,
            );
            const paid = s.data.paid.filter((e) => e.campaign_id === c.id);
            const isCreated =
              paid.some((p) => p.platform_campaign_id) || job?.external_id;
            return (
              <article className="alk-card clickable" key={c.id}>
                <div className="alk-card-top">
                  <span className="alk-ref">{c.ref}</span>
                  <Status
                    tone={job?.status === "blocked" ? "attention" : "purple"}
                  >
                    {paid.some((p) => p.status === "active")
                      ? s.text("يعمل", "Running")
                      : isCreated
                        ? s.text("أُنشئ · متوقف", "Created · paused")
                        : s.text("قيد الإعداد", "Planning")}
                  </Status>
                </div>
                <Link
                  className="alk-card-title"
                  to={s.href(`/m/campaigns/${c.id}`)}
                >
                  {c.name}
                </Link>
                <ProjectChip id={c.project_id} />
                <div className="alk-divider" />
                <dl className="alk-details">
                  <div>
                    <dt>{s.text("الميزانية اليومية", "Daily budget")}</dt>
                    <dd>
                      <Money
                        value={c.requirements.execution_settings?.daily_budget}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt>{s.text("المواد المعتمدة", "Approved creatives")}</dt>
                    <dd>
                      {items.filter((x) => approved(x, s.data.tasks)).length} /{" "}
                      {items.length}
                    </dd>
                  </div>
                </dl>
                <div className="alk-card-footer">
                  <span>
                    {dateText(c.starts_on, s.ar)} → {dateText(c.ends_on, s.ar)}
                  </span>
                  <Megaphone size={15} />
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <StudioEmpty
          icon="campaign"
          title={
            s.data.campaigns.length
              ? s.text("لا توجد حملات مطابقة", "No matching campaigns")
              : s.text(
                  "حملتك الأولى تبدأ هنا",
                  "Your first campaign starts here",
                )
          }
          description={s.text(
            "اختر مشروعاً وقالباً محفوظاً، راجع الميزانية والجمهور، ثم أنشئ الحملة. لا حاجة لخطة شهرية.",
            "Choose a project and saved preset, review the budget and audience, then create your campaign. No monthly plan needed.",
          )}
          action={
            <PlusButton onClick={() => setCreating(true)}>
              {s.text("إنشاء حملة", "Create campaign")}
            </PlusButton>
          }
        />
      )}
      {creating && <NewCampaign onClose={() => setCreating(false)} />}{" "}
      {editing !== undefined && (
        <PresetEditor
          preset={editing ?? undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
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
  const reasons: Record<string, [string, string]> = {
    meta_not_configured: [
      "حساب Meta غير مربوط. اربط حساب الشركة لبدء الإنشاء.",
      "Meta is not connected. Connect your company account to start creation.",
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
    <div className="alk-card">
      <div className="alk-card-top">
        <strong>
          {s.text(...(labels[execution.kind] ?? ["تنفيذ", "Execution"]))}
        </strong>
        <Status
          tone={
            execution.status === "succeeded"
              ? "success"
              : ["blocked", "failed"].includes(execution.status)
                ? "attention"
                : "neutral"
          }
        >
          {execution.status === "blocked"
            ? s.text("يحتاج إجراء", "Needs attention")
            : execution.status === "succeeded"
              ? execution.kind==='meta_ad'||execution.kind==='meta_structure'?s.text("أُنشئ · متوقف", "Created · paused"):s.text("تم الإنشاء", "Created")
              : execution.status === "cancelled"
                ? s.text("ملغى", "Cancelled")
                : execution.status}
        </Status>
      </div>
      <p className="alk-sidebar-note">
        {s.text(
          ...(reasons[execution.reason ?? ""] ?? [
            execution.reason ?? "",
            execution.reason ?? "",
          ]),
        )}
      </p>
      {execution.external_id && (
        <p className="alk-inline-code">{execution.external_id}</p>
      )}
      {execution.external_url && (
        <a
          className="alk-project"
          href={execution.external_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {s.text("فتح النتيجة", "Open result")}
          <ExternalLink size={13} />
        </a>
      )}
      {["blocked", "failed"].includes(execution.status) && (
        <div className="alk-meta-row" style={{ marginTop: 13 }}>
          <Link className="alk-btn" to={s.href("/m/settings")}>
            {s.text("إعدادات الربط", "Connections")}
          </Link>
          <button
            className="alk-btn"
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
                setError(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            {s.text("إعادة الفحص", "Recheck")}
          </button>
        </div>
      )}
      {error && (
        <p className="alk-sidebar-note" role="status" style={{ marginTop: 8 }}>
          {error}
        </p>
      )}
    </div>
  );
}
export function CampaignDetail() {
  const s = useStudio();
  const { campaignId } = useParams();
  const c = s.data.campaigns.find((x) => x.id === campaignId);
  const [tab, setTab] = useState("overview");
  const [creating, setCreating] = useState(false);
  if (!c)
    return (
      <StudioEmpty
        icon="campaign"
        title={s.text("الحملة غير متاحة", "Campaign unavailable")}
        description={s.text(
          "قد تكون مؤرشفة أو غير متاحة لهذا الحساب.",
          "It may be archived or unavailable to this account.",
        )}
      />
    );
  const content = s.data.content.filter((x) => x.campaign_id === c.id);
  const jobs = s.data.execution.filter((x) => x.campaign_id === c.id);
  const paid = s.data.paid.filter((x) => x.campaign_id === c.id);
  const settings = c.requirements.execution_settings;
  const structure = jobs.find((x) => x.kind === "meta_structure");
  const structureCreated = Boolean(
    structure?.external_id || paid.some((p) => p.platform_campaign_id),
  );
  const adCreated = jobs.some(
    (x) => x.kind === "meta_ad" && x.status === "succeeded" && x.external_id,
  );
  const running = paid.some((x) => x.status === "active");
  const spend = paid.length
    ? paid.reduce((n, p) => n + Number(p.spend ?? 0), 0)
    : null;
  const leads = paid.length
    ? paid.reduce((n, p) => n + Number(p.leads ?? 0), 0)
    : null;
  const attribution = s.data.attributions.filter((a) => a.campaign_id === c.id);
  return (
    <>
      <Link className="alk-back" to={s.href("/m/campaigns")}>
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}{" "}
        {s.text("جميع الحملات", "All campaigns")}
      </Link>
      <div className="alk-section-head">
        <div>
          <span className="alk-eyebrow">{c.ref}</span>
          <h2>{c.name}</h2>
          <div style={{ marginTop: 8 }}>
            <ProjectChip id={c.project_id} />
          </div>
        </div>
        <PlusButton onClick={() => setCreating(true)}>
          {s.text("إضافة محتوى", "Add content")}
        </PlusButton>
      </div>
      <div className="alk-stage-track">
        {[
          [
            structureCreated,
            s.text("١ · إنشاء الحملة في Meta", "1 · Campaign created in Meta"),
          ],
          [adCreated, s.text("٢ · إنشاء الإعلانات", "2 · Ads created")],
          [running, s.text("٣ · تشغيل الحملة", "3 · Campaign activated")],
        ].map(([done, label]) => (
          <div key={String(label)} className={done ? "done" : ""}>
            {done ? (
              <CheckCircle2
                size={17}
                style={{ display: "inline", marginInlineEnd: 7 }}
              />
            ) : (
              <Clock3
                size={17}
                style={{ display: "inline", marginInlineEnd: 7 }}
              />
            )}
            {label}
          </div>
        ))}
      </div>
      <div className="alk-switch" style={{ marginBottom: 20 }}>
        {[
          ["overview", "نظرة عامة", "Overview"],
          ["content", "المحتوى والإعلانات", "Content & Ads"],
          ["ad_leads", "عملاء الإعلانات", "Ad leads"],
          ["results", "النتائج", "Results"],
        ].map(([key, a, en]) => (
          <button
            key={key}
            className={tab === key ? "active" : ""}
            onClick={() => setTab(key!)}
          >
            {s.text(a!, en!)}
          </button>
        ))}
      </div>
      {tab === "overview" ? (
        <div className="alk-detail-grid">
          <div className="alk-card">
            <h3 className="alk-panel-title">
              {s.text("إعدادات الحملة", "Campaign settings")}
            </h3>
            <dl className="alk-details">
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
                <dt>{s.text("الميزانية اليومية", "Daily budget")}</dt>
                <dd>
                  <Money value={settings?.daily_budget} />
                </dd>
              </div>
              <div>
                <dt>{s.text("حالة السجل", "Local status")}</dt>
                <dd>{c.status}</dd>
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
              <div>
                <dt>{s.text("حالة Meta", "Meta status")}</dt>
                <dd>
                  {running
                    ? s.text("يعمل", "Running")
                    : structureCreated
                      ? s.text("أُنشئ · متوقف", "Created · paused")
                      : s.text("لم يُنشأ بعد", "Not created yet")}
                </dd>
              </div>
            </dl>
          </div>
          <div className="alk-stack">
            <StudioMetaCampaign campaignId={c.id} />
            <div className="alk-notice">
              {s.text(
                "نجاح الإنشاء لا يشغّل الحملة. تشغيل الإعلانات والإنفاق غير مفعّلين في التطبيق.",
                "Successful creation does not launch the campaign. Ad activation and spending remain disabled in the app.",
              )}
            </div>
          </div>
          <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
            <StudioMetaWorkflow campaignId={c.id} />
          </div>
        </div>
      ) : tab === "ad_leads" ? (
        <StudioAdLeads
          campaignId={c.id}
          projectId={c.project_id}
          since={new Date(Math.min(Date.parse(c.starts_on ?? c.created_at) || Date.now(), Date.now() - 86_400_000)).toISOString()}
        />
      ) : tab === "content" ? (
        <div className="alk-stack">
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
                <PlusButton onClick={() => setCreating(true)}>
                  {s.text("إضافة محتوى", "Add content")}
                </PlusButton>
              }
            />
          )}
          <h3>{s.text("طلبات إنشاء الإعلانات", "Ad creation requests")}</h3>
          {jobs.filter((x) => x.kind === "meta_ad").length ? (
            <div className="alk-grid cards">
              {jobs
                .filter((x) => x.kind === "meta_ad")
                .map((x) => (
                  <ExecutionCard key={x.id} execution={x} />
                ))}
            </div>
          ) : (
            <p className="alk-sidebar-note">
              {s.text(
                "يُنشأ طلب مستقل لكل مادة مدفوعة بعد الاعتماد النهائي.",
                "Each paid creative gets its own request after final approval.",
              )}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="alk-kpis">
            {[
              [s.text("الإنفاق", "Spend"), <Money key="spend" value={spend} />],
              [s.text("العملاء المحتملون", "Leads"), leads ?? "—"],
              [
                s.text("تكلفة العميل المحتمل", "Cost per lead"),
                <Money
                  key="cpl"
                  value={spend != null && leads ? spend / leads : null}
                />,
              ],
              [
                s.text("روابط إسناد المبيعات", "Sales attribution links"),
                attribution.length,
              ],
            ].map(([label, value], i) => (
              <div className="alk-kpi" key={i}>
                <label>{label}</label>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="alk-notice">
            {s.text(
              "تظهر النتائج بعد ربط Meta ومزامنة بياناته. روابط الإسناد لا تثبت إتمام عملية بيع؛ تظهر المبيعات المؤكدة عند ربط نتائج المبيعات الفعلية.",
              "Results appear after Meta is connected and synchronized. Attribution links do not prove completed sales; confirmed sales need linked sales outcomes.",
            )}
          </div>
          {attribution.length > 0 && (
            <div className="alk-table-wrap">
              <table className="alk-table">
                <thead>
                  <tr>
                    <th>{s.text("العميل", "Client")}</th>
                    <th>{s.text("التفاعل", "Touch")}</th>
                    <th>{s.text("التاريخ", "Date")}</th>
                  </tr>
                </thead>
                <tbody>
                  {attribution.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link to={`/model/clients/${a.client_record_id}`}>
                          {s.text("فتح سجل العميل", "Open client record")}
                        </Link>
                      </td>
                      <td>{a.touch_type}</td>
                      <td>{dateText(a.occurred_at, s.ar)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {creating && (
        <NewContent campaignId={c.id} onClose={() => setCreating(false)} />
      )}
    </>
  );
}
export function ContentTable({ items }: { items: Content[] }) {
  const s = useStudio();
  return (
    <div className="alk-table-wrap">
      <table className="alk-table">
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
                <td className="alk-title-cell">
                  <Link to={s.href(`/m/content/${c.id}`)}>{c.title}</Link>
                  <span className="alk-muted">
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
      <div className="alk-section-head">
        <div>
          <h2>{s.text("المحتوى والمهام", "Content & Tasks")}</h2>
          <p>
            {s.text(
              "المهمة هي المرحلة التالية على المحتوى. افتح العنصر لتكتب أو تراجع أو تنتج.",
              "A task is the next stage on a creative. Open an item to write, review or produce.",
            )}
          </p>
        </div>
        {canPlan && <div className="alk-actions">
          <button className="alk-btn" onClick={() => setListing(true)}>
            <Layers size={15} />
            {s.text("الدفعات", "Batches")}
          </button>
          <button className="alk-btn" onClick={() => setPlanning(true)}>
            <CalendarRange size={15} />
            {s.text("تخطيط دفعة", "Plan a batch")}
          </button>
          <PlusButton onClick={() => setCreating(true)}>
            {s.text("محتوى جديد", "New content")}
          </PlusButton>
        </div>}
      </div>
      <div className="alk-kpis">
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
          <div className="alk-kpi" key={i}>
            <label>{label}</label>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="alk-switch">
        <button className={mine ? "active" : ""} onClick={() => setMine(true)}>
          {s.text("مهامي", "My Work")}
        </button>
        <button
          className={!mine ? "active" : ""}
          onClick={() => setMine(false)}
        >
          {s.text("جميع المحتوى", "All Content")}
        </button>
      </div>
      <div className="alk-filters">
        <input
          aria-label={s.text("بحث المحتوى", "Search content")}
          value={f.query}
          placeholder={s.text("ابحث عن محتوى…", "Search content…")}
          onChange={(e) => setF({ ...f, query: e.target.value })}
        />
        <select
          aria-label={s.text("الغرض", "Purpose")}
          value={f.purpose}
          onChange={(e) => setF({ ...f, purpose: e.target.value })}
        >
          <option value="">{s.text("جميع الأغراض", "All purposes")}</option>
          <option value="paid">{s.text("مدفوع", "Paid")}</option>
          <option value="organic">{s.text("عضوي", "Organic")}</option>
          <option value="both">{s.text("كلاهما", "Both")}</option>
        </select>
        <select
          aria-label={s.text("نوع المحتوى", "Content type")}
          value={f.type}
          onChange={(e) => setF({ ...f, type: e.target.value })}
        >
          <option value="">{s.text("جميع الأنواع", "All types")}</option>
          {s.data.types.map((t) => (
            <option key={t.id} value={t.id}>
              {s.ar ? t.label_ar : t.label_en}
            </option>
          ))}
        </select>
        <select
          aria-label={s.text("المرحلة", "Stage")}
          value={f.stage}
          onChange={(e) => setF({ ...f, stage: e.target.value })}
        >
          <option value="">{s.text("جميع المراحل", "All stages")}</option>
          {stages.map((t) => (
            <option key={t.key} value={t.key}>
              {s.ar ? t.label_ar : t.label_en}
            </option>
          ))}
          <option value="approved">{s.text("معتمد", "Approved")}</option>
        </select>
        <select
          aria-label={s.text("المسؤول", "Owner")}
          value={f.owner}
          onChange={(e) => setF({ ...f, owner: e.target.value })}
        >
          <option value="">{s.text("كل المسؤولين", "All owners")}</option>
          <option value="unassigned">{s.text("غير مسند", "Unassigned")}</option>
          {s.data.people.map((p) => (
            <option key={p.id} value={p.id}>
              {s.personName(p.id)}
            </option>
          ))}
        </select>
        <label className="alk-check">
          <input
            type="checkbox"
            checked={f.overdue}
            onChange={(e) => setF({ ...f, overdue: e.target.checked })}
          />
          {s.text("المتأخر فقط", "Overdue only")}
        </label>
      </div>
      {waiting.length > 0 && (
        <div className="alk-notice">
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
        <details className="alk-card" style={{ marginTop: 18 }}>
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
              <div className="alk-comment" key={t.id}>
                <strong>{t.title}</strong>
                <p>{t.details}</p>
                <span className="alk-muted">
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
export function MarketingStudioSettings() {
  const s = useStudio();
  const canConnect = useHas("technical", "connections.manage");
  const canSettings = useHas("marketing", "workspace.settings.manage");
  const canMembers = useHas("marketing", "workspace.members.manage");
  const canConfigure = canSettings || canMembers;
  const [editing, setEditing] = useState<Preset | null | undefined>(undefined);
  return (
    <>
      <div className="alk-section-head">
        <div>
          <h2>{s.text("إعدادات التسويق", "Marketing settings")}</h2>
          <p>
            {s.text(
              "القوالب ومسارات الإنتاج وحالة الربط، في مكان واحد.",
              "Presets, production paths and connection status in one place.",
            )}
          </p>
        </div>
      </div>
      <div className="alk-detail-grid">
        <div className="alk-stack">
          <section className="alk-card">
            <div className="alk-section-head">
              <h3>{s.text("قوالب الحملات", "Campaign presets")}</h3>
              <button className="alk-btn" onClick={() => setEditing(null)}>
                <Plus size={14} />
                {s.text("قالب جديد", "New preset")}
              </button>
            </div>
            {s.data.presets.map((p) => (
              <div className="alk-card-footer" key={p.id}>
                <span>{s.ar ? p.name_ar : p.name_en}</span>
                <button className="alk-btn" onClick={() => setEditing(p)}>
                  {s.text("تعديل", "Edit")}
                </button>
              </div>
            ))}
          </section>
          <section className="alk-card">
            <h3 className="alk-panel-title">
              {s.text("الفريق والأدوار ومسار الإنتاج", "Team, roles & production workflow")}
            </h3>
            {canConfigure ? (
              <WorkspacesSettings initialKind="marketing" />
            ) : (
              <p className="alk-muted">
                {s.text(
                  "يدير مسؤولو مساحة التسويق الأعضاء والأدوار ومسار الإنتاج والطاقة اليومية.",
                  "Marketing workspace admins manage members, roles, the production workflow and daily capacity.",
                )}
              </p>
            )}
          </section>
        </div>
        <aside className="alk-stack">
          {/* Connections belong to the Technical workspace. */}
          {canConnect && <InstagramConnection />}
          {canConnect && <StudioMetaConnection />}
          <section className="alk-card">
            <h3 className="alk-panel-title">
              {s.text("حالة الربط", "Connections")}
            </h3>
            {[
              [
                s.text("مساعد الكتابة", "Writing assistant"),
                s.text(
                  "اقتراح التعليقات مع تأكيد الكاتب",
                  "Caption drafting with writer confirmation",
                ),
              ],
            ].map(([title, body]) => (
              <div className="alk-comment" key={title}>
                <div className="alk-card-top">
                  <strong>{title}</strong>
                  <Status tone="attention">
                    {s.text("غير مهيأ", "Not configured")}
                  </Status>
                </div>
                <p>{body}</p>
              </div>
            ))}
            <div className="alk-notice">
              {s.text(
                "يتطلب تشغيل الأتمتة بيانات حسابات الخيول ومراجعة صلاحيات الربط. لن تُستخدم حسابات الشركة المصدر.",
                "Automation requires Alkhoyool account details and reviewed connection permissions. Source company accounts are excluded.",
              )}
            </div>
          </section>
          {s.data.accounts.length > 0 && (
            <section className="alk-card">
              <h3>{s.text("حسابات الوجهات", "Destination accounts")}</h3>
              {s.data.accounts.map((a) => (
                <div className="alk-comment" key={a.id}>
                  <strong>
                    {a.platform} · {a.handle}
                  </strong>
                  <p>
                    {a.is_connected && s.instagram.ready
                      ? s.text(
                          "الحساب مربوط وخدمة النشر التلقائي جاهزة.",
                          "Account connected; automatic publishing is ready.",
                        )
                      : s.text("غير مربوط", "Not connected")}
                  </p>
                </div>
              ))}
            </section>
          )}
          <section className="alk-card">
            <h3>{s.text("الاعتماد والتنفيذ", "Approval & execution")}</h3>
            <p className="alk-sidebar-note" style={{ marginTop: 12 }}>
              {s.text(
                "يُحفظ التعليق المؤكد والملفات عند الاعتماد. التعديل بعدها يفتح دورة مراجعة ويلغي الطلبات التي لم تُرسل. النشر والتشغيل لا يحدثان بمجرد الاعتماد.",
                "Approval snapshots the confirmed caption and files. Later edits open a revision and cancel unsent requests. Approval alone does not publish or activate campaigns.",
              )}
            </p>
          </section>
        </aside>
      </div>
      {editing !== undefined && (
        <PresetEditor
          preset={editing ?? undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
