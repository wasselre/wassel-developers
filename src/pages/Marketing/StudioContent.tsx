import { MarketingFieldControl } from './StandardControls';
import { marketingSafeError, MarketingReadFeedback, useMarketingApi, useMarketingRead } from './MarketingFeedback';
import { MarketingTick } from './StandardControls';
import { MarketingButton } from './StandardControls';
import { MarketingPageTitle } from './StandardControls';
import { useContext, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Upload,
  Sparkles,
  FileImage,
  MessageSquare,
  Send,
  AlertCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { uploadFile } from "@/lib/files/client";
import { privateFileUrl } from "@/lib/files/privateUrls";
import {
  openTask,
  approved,
  stepsFor,
  type Asset,
  type Content,
} from "@/lib/marketingOS/app";
import {
  useStudio,
  StudioEmpty,
  Status,
  ProjectChip,
  ErrorNotice,
  dateText,
} from "./StudioWorkspace";
import { Modal, Field, MarketingFormApiContext } from "./StudioForms";
import { ExecutionCard } from "./StudioPages";
import { SchedulePublication } from "./StudioPublishing";
import { ContentFilesPanel } from "./ContentFilesPanel";
import { FreshnessBanner } from "./workspace/FreshnessBanner";
import { useOptionalWorkspace } from "./workspace/context";
import { blocksRelease } from "./workspace/facts";
import { FORMAT_LABEL, needsCaption } from "@/lib/marketingOS/formats";
import { ContentCompliancePanel } from "./compliance/ContentCompliancePanel";

/** The platforms the compliance check knows (app_marketing_compliance_context). */
const COMPLIANCE_PLATFORMS = ["meta", "instagram", "facebook", "tiktok", "snapchat", "google_ads", "linkedin", "x"];
/** The content's own first platform; paid-only content runs at Meta. */
export function compliancePlatform(c: { organic_platforms?: string[] | null }): string {
  return (c.organic_platforms ?? []).find(p => COMPLIANCE_PLATFORMS.includes(p)) ?? "meta";
}

function CreativePreview({ asset }: { asset: Asset }) {
  const s = useStudio();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (asset.file_id && supabase)
      privateFileUrl(supabase, asset.file_id)
        .then((r) => {
          if (active) setUrl(r.url);
        })
        .catch((e) => {
          if (active) setError(marketingSafeError(e, s.ar));
        });
    return () => {
      active = false;
    };
  }, [asset.file_id]);
  return (
    <div className="app-stack">
      {url &&
        (asset.kind === "photo" ? (
          <img className="app-preview" src={url} alt={asset.title} />
        ) : asset.kind === "video" ? (
          <video
            className="app-preview"
            src={url}
            controls
            preload="metadata"
          />
        ) : null)}
      <div className="app-asset">
        <FileImage size={17} />
        <span>{asset.title}</span>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ marginInlineStart: "auto" }}
          >
            {s.text("فتح", "Open")}
          </a>
        )}
      </div>
      <ErrorNotice error={error || null} />
    </div>
  );
}
export function ContentDetail() {
  const s = useStudio();
  const { contentId } = useParams();
  const c = s.data.content.find((x) => x.id === contentId);
  return c ? (
    <ContentWorkingSurface key={c.id} content={c} />
  ) : (
    <><MarketingPageTitle>{s.text("المحتوى", "Content")}</MarketingPageTitle><StudioEmpty
      title={s.text("المحتوى غير متاح", "Content unavailable")}
      description={s.text(
        "قد يكون مؤرشفاً أو غير متاح لهذا الحساب.",
        "It may be archived or unavailable to this account.",
      )}
    /></>
  );
}
function ContentWorkingSurface({ content: c }: { content: Content }) {
  const s = useStudio();
  const workspace = useOptionalWorkspace();
  const task = openTask(c, s.data.tasks);
  const steps = stepsFor(c, s.data.versions);
  const step = steps.find((x) => x.key === task?.step_key);
  const type = s.data.types.find((t) => t.id === c.content_type_id);
  const video = type?.key === "video";
  // Placements that show no caption (stories) need none written or confirmed.
  const formApi = useMarketingApi(useContext(MarketingFormApiContext));
  const catalogRead = useMarketingRead(() => formApi.placements());
  const catalog = catalogRead.data ?? [];
  const noCaption = Boolean(c.placements?.length) && catalog.length > 0 && !needsCaption(c.placements ?? [], catalog);
  const formatText = c.format
    ? `${FORMAT_LABEL[c.format][s.ar ? 1 : 0]}${c.format === "carousel" && c.slides ? s.text(` · ${c.slides} شرائح`, ` · ${c.slides} slides`) : ""}`
    : null;
  const isApproved = approved(c, s.data.tasks);
  // Approved work whose project facts changed is not ready to go out (docs/marketing-workspace.md).
  const stale = blocksRelease(workspace?.freshness[c.id]);
  const finalApproval =
    task && steps[steps.length - 1]?.key === task.step_key && step?.is_approval;
  const writing = task?.step_key === "writing" || task?.step_key === "write";
  const brief = task?.step_key === "brief";
  const production = task?.step_key === "design";
  const [fields, setFields] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [review, setReview] = useState(false);
  const [revision, setRevision] = useState(false);
  const [note, setNote] = useState("");
  const [schedule, setSchedule] = useState(false);
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    setFields(
      Object.fromEntries(
        Object.entries(c.data).filter(([, v]) => typeof v === "string"),
      ) as Record<string, string>,
    );
    setConfirmed(
      Boolean(
        c.data.caption && c.data.caption === c.data.caption_confirmed_text,
      ),
    );
  }, [c.updated_at, c.data]);
  const activeLinks = s.data.links.filter(
    (l) => l.content_id === c.id && !l.superseded_at,
  );
  const assets = activeLinks
    .map((l) => ({
      ...s.data.assets.find((a) => a.id === l.asset_id),
      role: l.role,
    }))
    .filter((a): a is Asset & { role: string } => Boolean(a.id));
  const finalAssets = assets.filter((a) => a.role.startsWith("final"));
  const references = assets.filter(
    (a) => a.role === "reference" || a.role === "source",
  );
  const dirty =
    Object.entries(fields).some(
      ([key, value]) => value !== String(c.data[key] ?? ""),
    ) ||
    confirmed !==
      Boolean(
        c.data.caption && c.data.caption === c.data.caption_confirmed_text,
      );
  const writingFields = video
    ? [
        ["idea", "الفكرة", "Idea"],
        ["hook", "المقدمة الجاذبة", "Hook"],
        ["core_message", "الرسالة الأساسية", "Core message"],
        ["script", "السيناريو أو التعليق الصوتي", "Script / voice-over"],
        [
          "production_instructions",
          "تعليمات الإنتاج",
          "Production instructions",
        ],
      ]
    : [
        [
          "headlines",
          "النصوص على التصميم (بالترتيب)",
          "Text on design (in order)",
        ],
        ["design_brief", "تعليمات التصميم", "Design instructions"],
        ["visual_references", "المراجع البصرية", "Visual references"],
      ];
  const taskHistory = s.data.tasks
    .filter(
      (t) =>
        (t.subject_table === "mos_content" && t.subject_id === c.id) ||
        (t.subject_table === "mos_content_rows" && t.subject_id === c.row_id),
    )
    .sort((a, b) => a.opened_at.localeCompare(b.opened_at));
  async function run(action: string, payload: Record<string, unknown>) {
    setError(null);
    try {
      await s.act(action, payload);
      return true;
    } catch (e) {
      setError(marketingSafeError(e, s.ar));
      return false;
    }
  }
  async function save() {
    return run("content_save", {
      id: c.id,
      expected_updated_at: c.updated_at,
      data: fields,
      confirm_caption: confirmed,
    });
  }
  async function complete(result: string, reviewNote?: string) {
    if (!task) return;
    if (dirty) {
      setError(
        s.text(
          "احفظ التغييرات وأكد التعليق أولاً.",
          "Save your changes and confirm the caption first.",
        ),
      );
      return;
    }
    const ok = await run("task_complete", {
      task_id: task.id,
      event_id: crypto.randomUUID(),
      result,
      note: reviewNote,
    });
    if (ok) {
      setReview(false);
      setNote("");
    }
  }
  async function addFile(file: File, role: string) {
    setUploading(true);
    setError(null);
    try {
      const f = await uploadFile(file);
      await s.act("asset_attach", { id: c.id, file_id: f.id, role });
    } catch (e) {
      setError(marketingSafeError(e, s.ar));
    } finally {
      setUploading(false);
    }
  }
  return (
    <>
      <MarketingReadFeedback reads={[catalogRead]} />
      <Link className="app-back" to={s.href("/m/content")}>
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}{" "}
        {s.text("الطلبات", "Requests")}
      </Link>
      <div className="app-section-head">
        <div>
          <span className="app-eyebrow">
            {c.ref} · {formatText ?? (type ? (s.ar ? type.label_ar : type.label_en) : "")}
          </span>
          <MarketingPageTitle>{c.title}</MarketingPageTitle>
          <div className="app-meta-row" style={{ marginTop: 10 }}>
            <ProjectChip id={c.project_id} />
            <Status tone="purple">
              {c.purpose === "both"
                ? s.text("مدفوع وعضوي", "Paid & organic")
                : c.purpose === "paid"
                  ? s.text("مدفوع", "Paid")
                  : s.text("عضوي", "Organic")}
            </Status>
            {c.campaign_id && (
              <Link
                className="app-project"
                to={s.href(`/m/campaigns/${c.campaign_id}`)}
              >
                {s.data.campaigns.find((x) => x.id === c.campaign_id)?.name ??
                  s.text("الحملة", "Campaign")}
              </Link>
            )}
          </div>
        </div>
        <Status tone={isApproved ? (stale ? "attention" : "success") : "purple"}>
          {isApproved
            ? stale ? s.text("معتمد · تغيّرت حقائق المشروع", "Approved · project facts changed") : s.text("معتمد للتنفيذ", "Approved for execution")
            : step
              ? s.ar
                ? step.label_ar
                : step.label_en
              : s.text("بلا مهمة مفتوحة", "No open task")}
        </Status>
      </div>
      <div className="app-stage-track">
        {steps.map((st, i) => (
          <div
            key={st.key}
            className={
              st.key === task?.step_key
                ? "active"
                : isApproved ||
                    i < steps.findIndex((x) => x.key === task?.step_key)
                  ? "done"
                  : ""
            }
          >
            <span>{i + 1}</span>
            {s.ar ? st.label_ar : st.label_en}
          </div>
        ))}
      </div>
      {/* Whether the approved work still matches its project's facts (docs/marketing-workspace.md). */}
      <FreshnessBanner contentId={c.id} />
      {(finalApproval || isApproved) && (
        <ContentCompliancePanel
          content={c}
          platform={compliancePlatform(c)}
        />
      )}
      <ErrorNotice error={error} />
      {c.row_id && (
        <div className="app-notice">
          <AlertCircle size={17} />
          {s.text(
            "هذا المحتوى جزء من مجموعة محفوظة. إكمال المرحلة يراجع متطلبات جميع أعضاء المجموعة ويقدمها معاً.",
            "This creative belongs to an existing group. Completing its stage checks every member and advances the group together.",
          )}
          <span>
            {s.data.content
              .filter((x) => x.row_id === c.row_id)
              .map((x) => (
                <Link
                  key={x.id}
                  className="app-project"
                  to={s.href(`/m/content/${x.id}`)}
                  style={{ marginInlineStart: 8 }}
                >
                  {x.ref}
                </Link>
              ))}
          </span>
        </div>
      )}
      <div className="app-detail-grid">
        <div className="app-stack">
          <section className="app-card">
            <h3 className="app-panel-title">
              {s.text("الموجز والرسالة", "Brief & intended message")}
            </h3>
            {brief ? (
              <div className="app-fields">
                <Field full label={s.text("الموجز", "Brief")}>
                  <textarea
                    value={fields.brief ?? ""}
                    onChange={(e) =>
                      setFields({ ...fields, brief: e.target.value })
                    }
                  />
                </Field>
                <Field
                  full
                  label={s.text("الرسالة المقصودة", "Intended message")}
                >
                  <textarea
                    value={fields.message ?? ""}
                    onChange={(e) =>
                      setFields({ ...fields, message: e.target.value })
                    }
                  />
                </Field>
              </div>
            ) : (
              <div
                className="app-sidebar-note"
                style={{ whiteSpace: "pre-wrap" }}
              >
                <p>{String(c.data.brief ?? "—")}</p>
                {Boolean(c.data.message) && (
                  <p style={{ marginTop: 12 }}>{String(c.data.message)}</p>
                )}
              </div>
            )}
          </section>
          <ContentFilesPanel placements={c.placements ?? []} format={c.format ?? null} slides={c.slides ?? null} finalFileIds={finalAssets.flatMap((a) => (a.file_id ? [a.file_id] : []))} />
          {!brief && (
            <section className="app-card">
              <div className="app-section-head">
                <h3>
                  {writing
                    ? s.text("مساحة الكتابة", "Writing surface")
                    : s.text(
                        "الكتابة المعتمدة والمرجع",
                        "Writing & creative reference",
                      )}
                </h3>
                {writing && (
                  <MarketingButton
                    className="app-btn"
                    disabled
                    title={s.text(
                      "يتطلب ربط مساعد الذكاء الاصطناعي للشركة.",
                      "Requires the company AI assistant connection.",
                    )}
                  >
                    <Sparkles size={14} />
                    {s.text("مساعدة في التعليق", "Caption assistance")}
                  </MarketingButton>
                )}
              </div>
              <div className="app-fields">
                {writingFields.map(([key, a, en]) => (
                  <Field full key={key} label={s.text(a!, en!)}>
                    {writing ? (
                      <textarea
                        value={fields[key!] ?? ""}
                        onChange={(e) =>
                          setFields({ ...fields, [key!]: e.target.value })
                        }
                        rows={key === "script" ? 7 : 3}
                      />
                    ) : (
                      <div
                        className="app-sidebar-note"
                        style={{ whiteSpace: "pre-wrap" }}
                      >
                        {String(c.data[key!] ?? "—")}
                      </div>
                    )}
                  </Field>
                ))}
              </div>
              <div className="app-divider" />
              {noCaption ? (
                <p className="app-sidebar-note" style={{ margin: 0 }}>
                  {s.text("لا تعليق لهذا المحتوى: مواضعه (الستوري) لا تعرض نصاً.", "No caption for this content: its placements (stories) show no text.")}
                </p>
              ) : (
              <>
              <Field
                full
                label={s.text("التعليق للنشر", "Publication caption")}
              >
                {writing ? (
                  <textarea
                    value={fields.caption ?? ""}
                    onChange={(e) => {
                      setFields({ ...fields, caption: e.target.value });
                      setConfirmed(false);
                    }}
                    rows={4}
                  />
                ) : (
                  <div
                    className="app-sidebar-note"
                    style={{ whiteSpace: "pre-wrap" }}
                  >
                    {String(c.data.caption ?? "—")}
                  </div>
                )}
              </Field>
              <div style={{ marginTop: 13 }}>
                {writing ? (
                  <div className="app-check">
                    <MarketingTick label={<>{s.text(
                      "راجعت التعليق وأؤكد استخدام هذا النص.",
                      "I reviewed the caption and confirm this exact text.",
                    )}</>} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />

                  </div>
                ) : (
                  <Status tone={confirmed ? "success" : "attention"}>
                    {confirmed
                      ? s.text(
                          "التعليق مؤكد من الكاتب",
                          "Caption confirmed by writer",
                        )
                      : s.text("التعليق لم يُؤكد", "Caption not confirmed")}
                  </Status>
                )}
              </div>
              </>
              )}
            </section>
          )}
          {!brief && (
            <section className="app-card">
              <div className="app-section-head">
                <h3>{s.text("الملفات النهائية", "Finished creative")}</h3>
                <Status>
                  {finalAssets.length} {s.text("ملفات", "files")}
                </Status>
              </div>
              {finalAssets.length ? (
                <div
                  className="app-grid"
                  style={{
                    gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))",
                  }}
                >
                  {finalAssets.map((a) => (
                    <CreativePreview key={a.id} asset={a} />
                  ))}
                </div>
              ) : (
                <p className="app-sidebar-note">
                  {s.text(
                    "تُضاف ملفات التصميم أو الفيديو في مرحلة الإنتاج.",
                    "Add design or video files during Production.",
                  )}
                </p>
              )}
              {production && (
                <label className="app-upload" style={{ marginTop: 18 }}>
                  <Upload
                    size={22}
                    style={{ display: "inline", marginInlineEnd: 10 }}
                  />
                  {uploading
                    ? s.text("جارٍ الرفع…", "Uploading…")
                    : s.text(
                        "رفع ملف نهائي (صورة أو فيديو)",
                        "Upload finished creative (image or video)",
                      )}
                  <input
                    disabled={uploading || s.busy}
                    type="file"
                    accept={video ? "video/*" : "image/*,video/*"}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void addFile(f, "final");
                      e.target.value = "";
                    }}
                  />
                </label>
              )}
            </section>
          )}
          {task && (
            <section className="app-card">
              {finalApproval && (
                <div className="app-notice">
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>
                      {s.text(
                        "ما الذي سيُطلقه الاعتماد؟",
                        "What will approval trigger?",
                      )}
                    </strong>
                    <p>
                      {c.purpose === "organic"
                        ? s.text(
                            "تُحفظ الملفات والتعليق المؤكد، ويصبح المحتوى مؤهلاً للجدولة العضوية. اختر الحساب ووقت النشر بعد الاعتماد.",
                            "Files and the confirmed caption are snapshotted; the creative becomes eligible for organic scheduling. Choose the account and publishing time after approval.",
                          )
                        : c.purpose === "paid"
                          ? s.text(
                              "تُحفظ الملفات والتعليق المؤكد، ويُضاف طلب إنشاء الإعلان في حملة Meta المربوطة. يبقى التشغيل خطوة مستقلة.",
                              "Files and the confirmed caption are snapshotted; an ad-creation request is added for the linked Meta campaign. Activation remains a separate step.",
                            )
                          : s.text(
                              "يُضاف طلب للإعلان المدفوع وتصبح المادة مؤهلة للجدولة العضوية، باستخدام نفس الملفات المعتمدة. تُتابع كل وجهة بشكل مستقل.",
                              "A paid-ad request is added and organic scheduling becomes available using the same approved files. Each destination is tracked independently.",
                            )}
                    </p>
                    <p>
                      {s.text(
                        "التنفيذ الخارجي ينتظر ربط حسابات الشركة.",
                        "External execution is waiting for company account configuration.",
                      )}
                    </p>
                  </div>
                </div>
              )}
              {task.blocked && (
                <div className="app-notice danger">
                  <AlertCircle size={17} />
                  {task.blocked_reason ||
                    s.text("هذه المرحلة متوقفة.", "This stage is blocked.")}
                </div>
              )}
              <div className="app-meta-row">
                {(writing || brief) && (
                  <MarketingButton
                    className="app-btn"
                    disabled={s.busy || uploading || !dirty}
                    onClick={() => void save()}
                   busy={Boolean(s.busy)}>
                    {s.text("حفظ المسودة", "Save draft")}
                  </MarketingButton>
                )}
                <MarketingButton
                  className="app-btn primary"
                  disabled={s.busy || uploading || task.blocked || dirty}
                  onClick={() =>
                    void complete(step?.is_approval ? "approved" : "submitted")
                  }
                 busy={Boolean(s.busy)}>
                  <CheckCircle2 size={16} />
                  {step?.is_approval
                    ? finalApproval
                      ? s.text(
                          "اعتماد المحتوى النهائي",
                          "Approve final creative",
                        )
                      : s.text("اعتماد الكتابة", "Approve writing")
                    : s.text(
                        "إكمال وتسليم المرحلة التالية",
                        "Complete & hand off next stage",
                      )}
                </MarketingButton>
                {step?.is_approval && (
                  <MarketingButton
                    className="app-btn harvest"
                    disabled={s.busy}
                    onClick={() => {
                      setNote("");
                      setReview(true);
                    }}
                   busy={Boolean(s.busy)}>
                    {s.text("طلب تعديلات", "Request changes")}
                  </MarketingButton>
                )}
              </div>
              {dirty && (
                <p className="app-sidebar-note" style={{ marginTop: 10 }}>
                  {s.text(
                    "هناك تغييرات غير محفوظة. احفظها قبل تسليم المرحلة.",
                    "You have unsaved changes. Save before handing off this stage.",
                  )}
                </p>
              )}
            </section>
          )}
          {isApproved && (
            <section className="app-card">
              <h3 className="app-panel-title">
                {stale ? s.text("ينتظر التحقق من الحقائق", "Waiting for a facts check") : s.text("جاهز للتنفيذ", "Ready for execution")}
              </h3>
              {stale && (
                <p className="app-sidebar-note">
                  {s.text("لا يُجدول حتى يُؤكَّد أعلاه أنه ما زال صحيحًا، أو يُفتح له تعديل.", "It cannot be scheduled until someone confirms above that it still holds, or it is revised.")}
                </p>
              )}
              <div className="app-meta-row">
                {c.purpose !== "paid" && (
                  <MarketingButton
                    className={stale ? "app-btn" : "app-btn primary"}
                    disabled={stale}
                    onClick={() => setSchedule(true)}
                  >
                    {s.text("جدولة نشر عضوي", "Schedule organic publication")}
                  </MarketingButton>
                )}
                <MarketingButton
                  className="app-btn"
                  onClick={() => {
                    setNote("");
                    setRevision(true);
                  }}
                >
                  {s.text("فتح تعديل جديد", "Open a new revision")}
                </MarketingButton>
              </div>
              <p className="app-sidebar-note" style={{ marginTop: 12 }}>
                {s.text(
                  "تغيير التعليق أو التصميم يحتاج مراجعة واعتماداً جديداً. المنشورات المنشورة تحتفظ بنسختها السابقة.",
                  "Caption or creative changes need a new revision and approval. Published posts retain their previous version.",
                )}
              </p>
            </section>
          )}
          {s.data.execution
            .filter((e) => e.content_id === c.id)
            .map((e) => (
              <ExecutionCard key={e.id} execution={e} />
            ))}
        </div>
        <aside className="app-stack">
          {task && (
            <section className="app-card">
              <h3 className="app-panel-title">
                {s.text("المهمة الحالية", "Current task")}
              </h3>
              <Field label={s.text("المسؤول", "Owner")}>
                <select
                  value={task.assignee_user_id ?? ""}
                  disabled={s.busy}
                  onChange={(e) =>
                    void run("task_assign", {
                      id: task.id,
                      user_id: e.target.value,
                      blocked: task.blocked,
                      blocked_reason: task.blocked_reason,
                    })
                  }
                >
                  <option value="">{s.text("غير مسند", "Unassigned")}</option>
                  {s.data.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {s.personName(p.id)}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="app-sidebar-note" style={{ marginTop: 12 }}>
                {s.text("الموعد: ", "Due: ")}
                {dateText(task.due_at, s.ar, true)}
                <br />
                {s.text("الدورة: ", "Round: ")}
                {task.round}
              </p>
              <div className="app-divider" />
              <div className="app-check">
                <MarketingTick label={<>{s.text("العمل متوقف", "Work is blocked")}</>} disabled={s.busy} checked={task.blocked} onChange={(e) =>
                    void run("task_assign", {
                      id: task.id,
                      user_id: task.assignee_user_id,
                      blocked: e.target.checked,
                      blocked_reason: e.target.checked
                        ? s.text(
                            "يتطلب معالجة عائق",
                            "A blocker needs attention",
                          )
                        : null,
                    })
                  } />

              </div>
            </section>
          )}
          <section className="app-card">
            <h3 className="app-panel-title">
              {s.text("مراجع وملفات المشروع", "References & project files")}
            </h3>
            <ProjectChip id={c.project_id} />
            {references.map((a) => (
              <div className="app-comment" key={a.id}>
                <CreativePreview asset={a} />
              </div>
            ))}
            {(writing || brief) && (
              <label className="app-upload" style={{ marginTop: 14 }}>
                {s.text("إرفاق مرجع", "Attach reference")}
                <input
                  type="file"
                  disabled={uploading || s.busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void addFile(f, "reference");
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            <Link
              className="app-project"
              to="/m/library"
              style={{ marginTop: 16 }}
            >
              {s.text("فتح مكتبة الملفات", "Open file library")}
            </Link>
          </section>
          <section className="app-card">
            <h3 className="app-panel-title">
              <MessageSquare
                size={16}
                style={{ display: "inline", marginInlineEnd: 6 }}
              />
              {s.text("التعليقات", "Comments")}
            </h3>
            {s.data.comments
              .filter((x) => x.content_id === c.id)
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
              .map((x) => (
                <div key={x.id} className="app-comment">
                  <strong>{s.personName(x.author_user_id)}</strong>
                  <small>{dateText(x.created_at, s.ar)}</small>
                  <p>{x.body}</p>
                </div>
              ))}
            <MarketingFieldControl label={s.text("تعليق جديد", "New comment")} child={<textarea
              aria-label={s.text("تعليق جديد", "New comment")}
              placeholder={s.text(
                "أضف تعليقاً محدداً…",
                "Add a specific comment…",
              )}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
            />} />
            <MarketingButton
              className="app-btn"
              disabled={s.busy || !comment.trim()}
              style={{ marginTop: 9 }}
              onClick={async () => {
                if (
                  await run("comment_add", { content_id: c.id, body: comment })
                )
                  setComment("");
              }}
             busy={Boolean(s.busy)}>
              <Send size={14} />
              {s.text("إرسال", "Send")}
            </MarketingButton>
          </section>
          <details className="app-card">
            <summary>
              {s.text("سجل مراحل الإنتاج", "Production stage history")}
            </summary>
            {taskHistory.map((t) => (
              <div className="app-comment" key={t.id}>
                <strong>
                  {steps.find((st) => st.key === t.step_key)?.[
                    s.ar ? "label_ar" : "label_en"
                  ] ?? t.step_key}
                </strong>
                <p>
                  {t.status} · {s.text("دورة", "Round")} {t.round}
                </p>
                {t.note && <p>{t.note}</p>}
              </div>
            ))}
          </details>
        </aside>
      </div>
      {review && (
        <Modal
          title={s.text("طلب تعديلات محددة", "Request specific changes")}
          onClose={() => setReview(false)}
          footer={
            <button
              className="app-btn primary"
              disabled={s.busy || !note.trim()}
              onClick={() => void complete("changes_requested", note)}
            >
              {s.text("إعادة للمرحلة السابقة", "Return to previous stage")}
            </button>
          }
        >
          <p className="app-sidebar-note">
            {s.text(
              "ستُفتح مهمة جديدة للكاتب أو مسؤول الإنتاج مع ملاحظاتك.",
              "A new task opens for the writer or producer with your comments.",
            )}
          </p>
          <MarketingFieldControl label={s.text("التعديلات المطلوبة", "Required changes")} child={<textarea
            style={{ marginTop: 15 }}
            aria-label={s.text("التعديلات المطلوبة", "Required changes")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />} />
        </Modal>
      )}
      {revision && (
        <Modal
          title={s.text("تعديل المحتوى المعتمد", "Revise approved content")}
          onClose={() => setRevision(false)}
          footer={
            <button
              className="app-btn primary"
              disabled={s.busy || !note.trim()}
              onClick={async () => {
                if (await run("content_revise", { id: c.id, note }))
                  setRevision(false);
              }}
            >
              {s.text("فتح التعديل", "Open revision")}
            </button>
          }
        >
          <div className="app-notice">
            {s.text(
              "سيُلغى التنفيذ الذي لم يُرسل، وتعود المادة للكتابة ثم للاعتماد. لا تُعدّل المنشورات المنشورة.",
              "Unsubmitted execution is cancelled. The creative returns to writing and approval; published posts are not edited.",
            )}
          </div>
          <Field label={s.text("سبب التعديل", "Reason for revision")}>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </Modal>
      )}
      {schedule && (
        <SchedulePublication
          contentId={c.id}
          onClose={() => setSchedule(false)}
        />
      )}
    </>
  );
}
