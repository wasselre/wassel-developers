import { useContext, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Send, Sparkles, Upload, Users } from "lucide-react";
import { Switch } from "@/components/ui/standard/Field";
import { FileInputLabel } from "@/components/ui/standard/FileAdder";
import { StandardLink } from "@/components/ui/standard/Link";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { SearchPicker } from "@/components/ui/standard/SearchPicker";
import { uploadFile } from "@/lib/files/client";
import {
  openTask,
  approved,
  stepsFor,
  type Asset,
  type Content,
} from "@/lib/marketingOS/app";
import { FORMAT_LABEL, needsCaption } from "@/lib/marketingOS/formats";
import { ContentCompliancePanel } from "./compliance/ContentCompliancePanel";
import { ContentFilesPanel } from "./ContentFilesPanel";
import { marketingSafeError, MarketingReadFeedback, useMarketingApi, useMarketingRead } from "./MarketingFeedback";
import { MarketingPageHead } from "./MarketingPageHead";
import { MarketingButton, MarketingFieldControl, MarketingTick } from "./StandardControls";
import { Modal, Field, MarketingFormApiContext } from "./StudioForms";
import { ExecutionCard } from "./StudioPages";
import { SchedulePublication } from "./StudioPublishing";
import { useStudio, StudioEmpty, Status, ErrorNotice, dateText } from "./StudioWorkspace";
import { countText, type CountNoun } from "./studio/common";
import { StudioCard, StudioColumns } from "./studio/pieces";
import { RequestFile } from "./studio/requestPage/RequestFile";
import { RequestFold, RequestText } from "./studio/requestPage/RequestFold";
import { RequestPreview } from "./studio/requestPage/RequestPreview";
import { RequestStages } from "./studio/requestPage/RequestStages";
import { typedDir } from "./studio/typedDir";
import "./studio/requestPage/requestPage.css";
import { FreshnessBanner } from "./workspace/FreshnessBanner";
import { useOptionalWorkspace } from "./workspace/context";
import { blocksRelease } from "./workspace/facts";

/** The platforms the compliance check knows (app_marketing_compliance_context). */
const COMPLIANCE_PLATFORMS = ["meta", "instagram", "facebook", "tiktok", "snapchat", "google_ads", "linkedin", "x"];
/** The content's own first platform; paid-only content runs at Meta. */
export function compliancePlatform(c: { organic_platforms?: string[] | null }): string {
  return (c.organic_platforms ?? []).find(p => COMPLIANCE_PLATFORMS.includes(p)) ?? "meta";
}

/** The way back to the list, at the start of the head's row (P13.F4). */
function BackToRequests() {
  const s = useStudio();
  const label = s.text("الطلبات", "Requests");
  return (
    <Link className="app-back rp-back" to={s.href("/m/content")} aria-label={label} title={label}>
      {s.ar ? <ArrowRight size={20} aria-hidden="true" /> : <ArrowLeft size={20} aria-hidden="true" />}
    </Link>
  );
}
export function ContentDetail() {
  const s = useStudio();
  const { contentId } = useParams();
  const c = s.data.content.find((x) => x.id === contentId);
  return c ? (
    <ContentWorkingSurface key={c.id} content={c} />
  ) : (
    <div className="rp-page"><div className="rp-head"><MarketingPageHead back={<BackToRequests />} title={s.text("المحتوى", "Content")} /></div><StudioEmpty
      title={s.text("المحتوى غير متاح", "Content unavailable")}
      description={s.text(
        "قد يكون مؤرشفاً أو غير متاح لهذا الحساب.",
        "It may be archived or unavailable to this account.",
      )}
      action={<Link className="standard-button standard-button--secondary" to={s.href("/m/content")}>{s.text("العودة إلى الطلبات", "Back to Requests")}</Link>}
    /></div>
  );
}
/** A name or a written reason inside another sentence keeps its own direction. */
const ownDirection = (text: string) => `\u2068${text}\u2069`;
const FILES: CountNoun = { one: "ملف واحد", two: "ملفان", plural: "ملفات", none: "لا ملفات", en: ["file", "files"] };
function ContentWorkingSurface({ content: c }: { content: Content }) {
  const s = useStudio();
  const phone = useNarrowScreen();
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
  const writingFields: Array<[key: string, ar: string, en: string]> = video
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
  const text = (key: string) => String(c.data[key] ?? "").trim();
  const status = isApproved
    ? stale ? s.text("معتمد · تغيّرت حقائق المشروع", "Approved · project facts changed") : s.text("معتمد للتنفيذ", "Approved for execution")
    : step
      ? s.ar ? step.label_ar : step.label_en
      : s.text("بلا مهمة مفتوحة", "No open task");
  const at = steps.findIndex((x) => x.key === task?.step_key);
  const stages = steps.map((st, i) => ({
    key: st.key,
    label: s.ar ? st.label_ar : st.label_en,
    state: st.key === task?.step_key ? "open" as const : isApproved || i < at ? "done" as const : "later" as const,
  }));

  // The stage's own action. On a phone it sits in the fixed bar (P13.S9.2), otherwise in the stages strip; never in both.
  // An approval is named after the work it checks: the last stage before it that is not itself an approval.
  const approvesDesign = steps.slice(0, Math.max(at, 0)).filter((x) => !x.is_approval).pop()?.key === "design";
  const completeLabel = step?.is_approval
    ? finalApproval
      ? s.text("اعتماد المحتوى النهائي", "Approve final creative")
      : approvesDesign
        ? s.text("اعتماد التصميم", "Approve design")
        : s.text("اعتماد الكتابة", "Approve writing")
    : s.text("إكمال وتسليم المرحلة التالية", "Complete & hand off next stage");
  const completeStage = () => void complete(step?.is_approval ? "approved" : "submitted");
  const blockedText = task?.blocked ? task.blocked_reason || s.text("هذه المرحلة متوقفة.", "This stage is blocked.") : null;
  const unsavedText = dirty
    ? s.text("هناك تغييرات غير محفوظة. احفظها قبل تسليم المرحلة.", "You have unsaved changes. Save before handing off this stage.")
    : null;
  const staleText = s.text("لا يُجدول حتى يُؤكَّد أعلاه أنه ما زال صحيحًا، أو يُفتح له تعديل.", "It cannot be scheduled until someone confirms above that it still holds, or it is revised.");
  const waitsFor = blockedText ?? unsavedText ?? (uploading ? s.text("جارٍ الرفع…", "Uploading…") : null);
  const scheduleLabel = s.text("جدولة نشر عضوي", "Schedule organic publication");
  const afterApproval = s.text("يُتاح بعد اعتماد المحتوى.", "Available once the content is approved.");
  const mainAction = task
    ? { label: completeLabel, onClick: completeStage, busy: Boolean(s.busy), disabledReason: waitsFor ?? undefined }
    : isApproved && c.purpose !== "paid"
      ? { label: scheduleLabel, onClick: () => setSchedule(true), disabledReason: stale ? staleText : undefined }
      : undefined;
  const menu = [
    ...(c.purpose !== "paid" && !isApproved ? [{ key: "schedule", label: scheduleLabel, onClick: () => setSchedule(true), disabledReason: afterApproval }] : []),
    {
      key: "revise",
      label: s.text("فتح تعديل جديد", "Open a new revision"),
      onClick: () => {
        setNote("");
        setRevision(true);
      },
      disabledReason: isApproved ? undefined : afterApproval,
    },
  ];
  const reasonId = `rp-reason-${c.id}`;
  // On a phone the bar says the first of these beside its button; the strip says the rest.
  const reasons = [
    ...(blockedText ? [{ text: blockedText, danger: true }] : []),
    ...(unsavedText ? [{ text: unsavedText }] : []),
    ...(isApproved && stale ? [{ text: staleText }] : []),
  ].slice(phone ? 1 : 0);
  const stageButtons = task ? (
    <>
      {!phone && (
        <MarketingButton
          className="app-btn primary"
          disabled={s.busy || uploading || task.blocked || dirty}
          aria-describedby={reasons.length ? reasonId : undefined}
          onClick={completeStage}
          busy={Boolean(s.busy)}
        >
          <CheckCircle2 size={16} />
          {completeLabel}
        </MarketingButton>
      )}
      {step?.is_approval && (
        <MarketingButton
          className="app-btn harvest"
          disabled={s.busy}
          onClick={() => {
            setNote("");
            setReview(true);
          }}
          busy={Boolean(s.busy)}
        >
          {s.text("طلب تعديلات", "Request changes")}
        </MarketingButton>
      )}
    </>
  ) : isApproved && c.purpose !== "paid" && !phone ? (
    <MarketingButton
      className={stale ? "app-btn" : "app-btn primary"}
      disabled={stale}
      aria-describedby={reasons.length ? reasonId : undefined}
      onClick={() => setSchedule(true)}
    >
      {scheduleLabel}
    </MarketingButton>
  ) : null;
  const saveDraft = (writing || brief) && (
    <MarketingButton
      className="app-btn"
      disabled={s.busy || uploading || !dirty}
      disabledReason={dirty ? undefined : s.text("لا تغييرات للحفظ.", "No changes to save.")}
      onClick={() => void save()}
      busy={Boolean(s.busy)}
    >
      {s.text("حفظ المسودة", "Save draft")}
    </MarketingButton>
  );
  const area = (key: string, label: string, rows: number) => (
    <MarketingFieldControl
      key={key}
      label={label}
      child={
        <textarea
          dir={typedDir(fields[key])}
          value={fields[key] ?? ""}
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
          rows={rows}
        />
      }
    />
  );

  /* ── the request's parts, each once; the open stage decides which comes first and which is folded ── */
  const briefTitle = s.text("الموجز والرسالة", "Brief & intended message");
  const briefForm = (
    <StudioCard level={2} title={briefTitle} foot={saveDraft}>
      <div className="rp-fields">
        {area("brief", s.text("الموجز", "Brief"), 6)}
        {area("message", s.text("الرسالة المقصودة", "Intended message"), 6)}
      </div>
    </StudioCard>
  );
  const hasBrief = Boolean(text("brief") || text("message"));
  const briefFold = (
    <RequestFold title={briefTitle} start={text("brief") || text("message")} empty={hasBrief ? undefined : s.text("لا موجز مكتوب", "No brief written")}>
      <dl className="rp-texts">
        {text("brief") && <RequestText label={s.text("الموجز", "Brief")} text={text("brief")} />}
        {text("message") && <RequestText label={s.text("الرسالة المقصودة", "Intended message")} text={text("message")} />}
      </dl>
    </RequestFold>
  );

  const captionLabel = s.text("التعليق للنشر", "Publication caption");
  const noCaptionText = s.text("لا تعليق لهذا المحتوى: مواضعه (الستوري) لا تعرض نصاً.", "No caption for this content: its placements (stories) show no text.");
  const captionField = noCaption ? (
    <p className="rp-quiet rp-fields__full">{noCaptionText}</p>
  ) : (
    <div className={`rp-caption${video ? " rp-fields__full" : ""}`}>
      <MarketingFieldControl
        label={captionLabel}
        child={
          <textarea
            dir={typedDir(fields.caption)}
            value={fields.caption ?? ""}
            onChange={(e) => {
              setFields({ ...fields, caption: e.target.value });
              setConfirmed(false);
            }}
            rows={4}
          />
        }
      />
      <MarketingTick
        label={s.text("راجعت التعليق وأؤكد استخدام هذا النص.", "I reviewed the caption and confirm this exact text.")}
        checked={confirmed}
        onChange={(e) => setConfirmed(e.target.checked)}
      />
    </div>
  );
  const writingForm = (
    <StudioCard
      level={2}
      title={s.text("مساحة الكتابة", "Writing surface")}
      foot={saveDraft}
      tools={
<div className="rp-ask">
        <MarketingButton
          className="app-btn"
          disabledReason={s.text("يتطلب ربط مساعد الذكاء الاصطناعي للشركة.", "Requires the company AI assistant connection.")}
        >
          <Sparkles size={14} />
          {s.text("مساعدة في التعليق", "Caption assistance")}
        </MarketingButton>
        </div>
      }
    >
      <div className={`rp-fields${video ? " rp-fields--video" : ""}`}>
        {writingFields.map(([key, a, en]) => (
          <div key={key} className={key === "script" ? "rp-fields__tall" : undefined}>{area(key, s.text(a, en), key === "script" ? 9 : 3)}</div>
        ))}
        {captionField}
      </div>
    </StudioCard>
  );
  const writingTitle = s.text("الكتابة المعتمدة والمرجع", "Writing & creative reference");
  const written = writingFields.filter(([key]) => text(key));
  const missing = [
    ...writingFields.filter(([key]) => !text(key)).map(([, a, en]) => s.text(a, en)),
    ...(!noCaption && !text("caption") ? [captionLabel] : []),
  ];
  const hasWriting = written.length > 0 || Boolean(text("caption"));
  const captionState = !noCaption && (
    <span className="rp-fold__state"><Status tone={confirmed ? "success" : "attention"}>
      {confirmed
        ? s.text("التعليق مؤكد من الكاتب", "Caption confirmed by writer")
        : s.text("التعليق لم يُؤكد", "Caption not confirmed")}
    </Status></span>
  );
  const writingTexts = (
    <>
      <dl className="rp-texts">
        {written.map(([key, a, en]) => <RequestText key={key} label={s.text(a, en)} text={text(key)} />)}
        {!noCaption && text("caption") && <RequestText label={captionLabel} text={text("caption")} />}
      </dl>
      {missing.length > 0 && <p className="rp-quiet">{s.text("لم يُكتب بعد: ", "Not written: ")}{missing.join(s.text("، ", ", "))}</p>}
      {noCaption && <p className="rp-quiet">{noCaptionText}</p>}
    </>
  );
  const writingRead = hasWriting
    ? <StudioCard level={2} title={writingTitle} tools={captionState}>{writingTexts}</StudioCard>
    : null;
  const writingFold = (
    <RequestFold
      title={writingTitle}
      start={written[0] ? text(written[0][0]) : text("caption")}
      tools={captionState}
      empty={hasWriting ? undefined : noCaption ? `${s.text("لا نصوص مكتوبة", "Nothing written")} · ${noCaptionText}` : s.text("لا نصوص مكتوبة", "Nothing written")}
    >
      {writingTexts}
    </RequestFold>
  );

  const filesTitle = s.text("الملفات النهائية", "Finished creative");
  const filesCount = <Status>{countText(finalAssets.length, FILES, s.ar)}</Status>;
  const finishedFiles = finalAssets.length || production ? (
    <StudioCard
      level={2}
      title={filesTitle}
      tools={filesCount}
      foot={production && (
        <FileInputLabel
          className={"standard-button standard-button--secondary standard-file-button rp-upload"}
          disabled={uploading || Boolean(s.busy)}
          accept={video ? "video/*" : "image/*,video/*"}
          onAdd={([f]) => {
            if (f) void addFile(f, "final");
          }}
        >
          <Upload aria-hidden="true" />
          {uploading
            ? s.text("جارٍ الرفع…", "Uploading…")
            : s.text("رفع ملف نهائي (صورة أو فيديو)", "Upload finished creative (image or video)")}
        </FileInputLabel>
      )}
    >
      {finalAssets.length ? (
        <div className="rp-files">{finalAssets.map((a) => <RequestFile key={a.id} asset={a} />)}</div>
      ) : (
        <p className="rp-quiet">{s.text("لا ملفات بعد. أضف ملفات التصميم أو الفيديو هنا.", "No files yet. Add the design or video files here.")}</p>
      )}
    </StudioCard>
  ) : null;
  const filesLine = finishedFiles ? null : (
    <RequestFold title={filesTitle} empty={s.text("تُضاف ملفات التصميم أو الفيديو في مرحلة الإنتاج.", "Add design or video files during Production.")} tools={filesCount} />
  );

  const projectName = c.project_id ? s.projectName(c.project_id) : s.text("بلا مشروع", "No project");
  const comments = s.data.comments
    .filter((x) => x.content_id === c.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const filesNeeded = (
    <ContentFilesPanel placements={c.placements ?? []} format={c.format ?? null} slides={c.slides ?? null} finalFileIds={finalAssets.flatMap((a) => (a.file_id ? [a.file_id] : []))} />
  );
  const referenceCard = (
    <StudioCard title={s.text("مراجع وملفات المشروع", "References & project files")}>
      {references.length > 0 && (
        <div className="rp-files">{references.map((a) => <RequestFile key={a.id} asset={a} />)}</div>
      )}
      <div className="rp-links">
        {(writing || brief) && (
          <FileInputLabel
            className="standard-button standard-button--secondary standard-file-button rp-upload"
            disabled={uploading || Boolean(s.busy)}
            onAdd={([f]) => {
              if (f) void addFile(f, "reference");
            }}
          >
            <Upload aria-hidden="true" />
            {s.text("إرفاق مرجع", "Attach reference")}
          </FileInputLabel>
        )}
        {c.project_id && <Link className="standard-button standard-button--secondary" to={`/model/all_projects/${c.project_id}`}>{s.text("فتح المشروع", "Open the project")}</Link>}
        <Link className="standard-button standard-button--secondary" to="/m/library">{s.text("فتح مكتبة الملفات", "Open file library")}</Link>
        {c.campaign_id && (
          <StandardLink tap to={s.href(`/m/campaigns/${c.campaign_id}`)}>
            {s.data.campaigns.find((x) => x.id === c.campaign_id)?.name ?? s.text("الحملة", "Campaign")}
          </StandardLink>
        )}
      </div>
    </StudioCard>
  );
  const last = comments[comments.length - 1];
  const commentsFold = (
    <RequestFold
      title={s.text("التعليقات", "Comments")}
      start={last ? `${s.personName(last.author_user_id)}: ${last.body}` : s.text("أضف تعليقاً محدداً…", "Add a specific comment…")}
      tools={comments.length > 0 && <Status>{comments.length}</Status>}
    >
      {comments.length > 0 && (
        <ul className="rp-comments">
          {comments.map((x) => (
            <li key={x.id}>
              <strong>{s.personName(x.author_user_id)}</strong> <small>{dateText(x.created_at, s.ar)}</small>
              <p dir="auto">{x.body}</p>
            </li>
          ))}
        </ul>
      )}
      <MarketingFieldControl
        label={s.text("تعليق جديد", "New comment")}
        child={
          <textarea
            dir={typedDir(comment)}
            placeholder={s.text("أضف تعليقاً محدداً…", "Add a specific comment…")}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
          />
        }
      />
      <div>
        <MarketingButton
          className="app-btn"
          disabled={s.busy || !comment.trim()}
          onClick={async () => {
            if (
              await run("comment_add", { content_id: c.id, body: comment })
            )
              setComment("");
          }}
          busy={Boolean(s.busy)}
        >
          <Send size={14} />
          {s.text("إرسال", "Send")}
        </MarketingButton>
      </div>
    </RequestFold>
  );
  const historyFold = (
    <RequestFold
      title={s.text("سجل مراحل الإنتاج", "Production stage history")}
      empty={taskHistory.length ? undefined : s.text("لا مراحل مسجلة", "No stages recorded")}
    >
      <ul className="rp-comments">
        {taskHistory.map((t) => (
          <li key={t.id}>
            <strong>
              {steps.find((st) => st.key === t.step_key)?.[
                s.ar ? "label_ar" : "label_en"
              ] ?? t.step_key}
            </strong>{" "}
            <small>{t.status} · {s.text("دورة", "Round")} {t.round}</small>
            {t.note && <p dir="auto">{t.note}</p>}
          </li>
        ))}
      </ul>
    </RequestFold>
  );
  const main = (
    <>
      {(finalApproval || isApproved) && (
        <div className="rp-check">
          <ContentCompliancePanel
            content={c}
            platform={compliancePlatform(c)}
          />
        </div>
      )}
      {brief && briefForm}
      {writing && writingForm}
      {task?.step_key === "writing_review" && writingRead}
      {!brief && finishedFiles}
      {s.data.execution
        .filter((e) => e.content_id === c.id)
        .map((e) => (
          <ExecutionCard key={e.id} execution={e} />
        ))}
      <div className="rp-pair">{filesNeeded}{referenceCard}</div>
      <div className="rp-folds">
        {!brief && filesLine}
        {!brief && !writing && !(task?.step_key === "writing_review" && writingRead) && writingFold}
        {!brief && briefFold}
        {commentsFold}
        {historyFold}
      </div>
    </>
  );
  const side = <RequestPreview content={c} catalog={catalog} finals={finalAssets} fields={fields} video={video} noCaption={noCaption} folded={phone} />;
  // The open task: who has it, when it is due, which round it is, and whether it is held.
  const ownerId = `rp-owner-${c.id}`;
  const taskRow = task && (
    <>
      <div className="rp-task__owner">
        <span id={ownerId} className="rp-task__label">{s.text("المسؤول", "Owner")}</span>
        <SearchPicker
          label={s.text("المسؤول", "Owner")}
          labelledBy={ownerId}
          noRecent
          disabled={Boolean(s.busy)}
          value={task.assignee_user_id ?? ""}
          options={[{ value: "", label: s.text("غير مسند", "Unassigned") }, ...s.data.people.map((p) => ({ value: p.id, label: s.personName(p.id) }))]}
          onChange={(next) => {
            if (next !== (task.assignee_user_id ?? ""))
              void run("task_assign", {
                id: task.id,
                user_id: next,
                blocked: task.blocked,
                blocked_reason: task.blocked_reason,
              });
          }}
        />
      </div>
      <dl className="rp-task__facts">
        <div><dt className="rp-task__label">{s.text("الموعد", "Due")}</dt><dd>{dateText(task.due_at, s.ar, true)}</dd></div>
        <div><dt className="rp-task__label">{s.text("الدورة", "Round")}</dt><dd>{task.round}</dd></div>
      </dl>
      <Switch
        label={s.text("العمل متوقف", "Work is blocked")}
        description={task.blocked && task.blocked_reason ? ownDirection(task.blocked_reason) : s.text("يوقف تسليم المرحلة.", "Holds the hand-off.")}
        disabled={Boolean(s.busy)}
        checked={task.blocked}
        onChange={(next) =>
          void run("task_assign", {
            id: task.id,
            user_id: task.assignee_user_id,
            blocked: next,
            blocked_reason: next
              ? s.text("يتطلب معالجة عائق", "A blocker needs attention")
              : null,
          })
        }
      />
    </>
  );
  return (
    <div className="rp-page">
      {/* What the page has to say sits in blocks that are always there, never loose between its parts. */}
      <div className="rp-head">
        <div className="rp-says rp-says--first"><MarketingReadFeedback reads={[catalogRead]} /></div>
        <MarketingPageHead back={<BackToRequests />}
          title={c.title}
          kind={`${c.ref} · ${formatText ?? (type ? (s.ar ? type.label_ar : type.label_en) : "")}${phone ? ` · ${ownDirection(projectName)}` : ""}`}
          tags={[
            // The strip below names the open stage; here only what it does not say.
            ...(step && !isApproved ? [] : [{ key: "stage", label: status, tone: isApproved && !stale ? "success" as const : "sand" as const }]),
            { key: "purpose", tone: "quiet", label: c.purpose === "both" ? s.text("مدفوع وعضوي", "Paid & organic") : c.purpose === "paid" ? s.text("مدفوع", "Paid") : s.text("عضوي", "Organic") },
            // On a phone the head keeps one tag, so the project stands in the line above instead.
            ...(phone ? [] : [{ key: "project", tone: "quiet" as const, label: projectName }]),
          ]}
          primary={phone ? mainAction : undefined}
          menu={menu}
        />
        <div className="rp-says">
          <ErrorNotice error={error} />
          {/* Whether the approved work still matches its project's facts (docs/marketing-workspace.md). */}
          <FreshnessBanner contentId={c.id} />
        </div>
      </div>
      {c.row_id && (
        <div className="rp-note">
          <Users aria-hidden="true" />
          <p>
            {s.text(
              "هذا المحتوى جزء من مجموعة محفوظة. إكمال المرحلة يراجع متطلبات جميع أعضاء المجموعة ويقدمها معاً.",
              "This creative belongs to an existing group. Completing its stage checks every member and advances the group together.",
            )}
          </p>
          <div className="rp-links">
            {s.data.content
              .filter((x) => x.row_id === c.row_id)
              .map((x) => (
                <StandardLink key={x.id} tap to={s.href(`/m/content/${x.id}`)} aria-current={x.id === c.id ? "page" : undefined}>{x.ref}</StandardLink>
              ))}
          </div>
        </div>
      )}
      <RequestStages stages={stages} actions={stageButtons} reasonId={reasonId} reasons={reasons} task={taskRow}>
        {finalApproval && (
          <div className="rp-trigger">
            <AlertCircle aria-hidden="true" />
            <div>
              <strong>{s.text("ما الذي سيُطلقه الاعتماد؟", "What will approval trigger?")}</strong>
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
                      )}{" "}
                {s.text(
                  "التنفيذ الخارجي ينتظر ربط حسابات الشركة.",
                  "External execution is waiting for company account configuration.",
                )}
              </p>
            </div>
          </div>
        )}
        {isApproved && (
          <p className="rp-stages__note">
            <strong>{stale ? s.text("ينتظر التحقق من الحقائق", "Waiting for a facts check") : s.text("جاهز للتنفيذ", "Ready for execution")}</strong>{" "}
            {s.text(
              "تغيير التعليق أو التصميم يحتاج مراجعة واعتماداً جديداً. المنشورات المنشورة تحتفظ بنسختها السابقة.",
              "Caption or creative changes need a new revision and approval. Published posts retain their previous version.",
            )}
          </p>
        )}
      </RequestStages>
      <StudioColumns main={main} side={side} />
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
            dir={typedDir(note)}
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
            <textarea dir={typedDir(note)} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </Modal>
      )}
      {schedule && (
        <SchedulePublication
          contentId={c.id}
          onClose={() => setSchedule(false)}
        />
      )}
    </div>
  );
}
