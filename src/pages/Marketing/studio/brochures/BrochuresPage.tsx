import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, FileText, Inbox, Upload } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { uploadFile } from "@/lib/files/client";
import { brochureApi, type BrochureRow, type BrochureStatus, type ProfileStatus, type RunStatus, type SourceStatus } from "@/lib/studioBrochures/client";
import { useAiCostConfirm } from "@/components/AiCostConfirm";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { NOT_IN_PLAN } from "@/lib/aiPlanText";
import { ErrorNotice, Status, dateText, useStudio } from "../../StudioWorkspace";
import { useAct, useLoad } from "../common";
import { brochuresText, matchProjects, pagesText, reasonText, unlessOff } from "./reasons";

const BROCHURE_STATUS: Record<BrochureStatus, { ar: string; en: string; tone: string }> = {
  queued: { ar: "في الانتظار", en: "Queued", tone: "neutral" },
  running: { ar: "يُصنع الآن", en: "Being made", tone: "purple" },
  ready: { ar: "جاهز للمراجعة", en: "Ready for review", tone: "attention" },
  failed: { ar: "تعثّر", en: "Failed", tone: "danger" },
  cancelled: { ar: "أُلغي", en: "Cancelled", tone: "neutral" },
};
const SOURCE_STATUS: Record<SourceStatus, { ar: string; en: string; tone: string }> = {
  ingesting: { ar: "تُجهَّز صفحاته", en: "Preparing its pages", tone: "purple" },
  ready: { ar: "جاهز للقراءة", en: "Ready to read", tone: "success" },
  failed: { ar: "تعثّر", en: "Failed", tone: "danger" },
  archived: { ar: "مؤرشف", en: "Archived", tone: "neutral" },
};
const RUN_STATUS: Record<RunStatus, { ar: string; en: string; tone: string }> = {
  queued: { ar: "في الانتظار", en: "Queued", tone: "neutral" },
  reading: { ar: "تُقرأ الآن", en: "Being read", tone: "purple" },
  types_ready: { ar: "الأنواع جاهزة", en: "The types are ready", tone: "success" },
  failed: { ar: "تعثّرت القراءة", en: "The reading failed", tone: "danger" },
  cancelled: { ar: "أُلغيت", en: "Cancelled", tone: "neutral" },
};
const PROFILE_STATUS: Record<ProfileStatus, { ar: string; en: string; tone: string }> = {
  building: { ar: "يُبنى الآن", en: "Being drafted", tone: "purple" },
  draft: { ar: "ينتظر الاعتماد", en: "Waiting for approval", tone: "attention" },
  approved: { ar: "معتمد", en: "Approved", tone: "success" },
  archived: { ar: "مؤرشف", en: "Archived", tone: "neutral" },
  failed: { ar: "تعثّر", en: "Failed", tone: "danger" },
};
const ISSUE: Record<string, [string, string]> = {
  skipped: ["تُركت صفحة", "A page was left out"],
  unverified_number: ["حُذف رقم غير موثّق", "An unverified number was removed"],
  missing_page: ["صفحة لازمة لم تُكتب", "A required page was not written"],
  overflow: ["نص لا يتسع لصفحته", "Words do not fit their page"],
  no_contact: ["الغلاف الأخير بلا بيانات تواصل", "The back cover has no contact details"],
};

/** A choice drawn as chips (SPEC P4.1), never the browser's own select and never the main button's fill. */
function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="app-meta-row" role="radiogroup" aria-label={label}>
      <span className="app-muted">{label}</span>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className="app-chip" disabled={disabled} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

/** A control with its reason written under it while it cannot be used (SPEC W7). */
function WithReason({ reason, id, children }: { reason?: string; id: string; children: ReactNode }) {
  return (
    <span style={{ display: "inline-block" }}>
      {children}
      {reason && <span id={id} className="app-reason">{reason}</span>}
    </span>
  );
}

type Ask = { title: string; message: ReactNode; label: string; run: () => void };

/**
 * The brochure designer: printed project brochures in the company's own brand. A brochure is made from a
 * profile (or the standard one) and the project's verified facts and pictures; it stays internal until a
 * person holding «اعتماد البروشورات للإرسال» releases it. Profiles are learned from the company's library
 * of other brochures. Every AI job shows its likely cost first (docs/ai-billing.md).
 */
export function BrochuresPage() {
  const s = useStudio();
  const canMake = useHas("marketing", "studio.brochure_make");
  const canRelease = useHas("marketing", "studio.brochure_release");
  // ST-BW-7: a read refused because the designer is not switched on («brochures_off», 409) is not a failure to show in
  // red: the sand note below says it once.
  const [offRefused, setOffRefused] = useState(false);
  const quiet = <T,>(read: Promise<T>, instead: T) => unlessOff(read, instead, () => setOffRefused(true));
  const overview = useLoad(() => (canMake ? quiet(brochureApi.overview(), null) : Promise.resolve(null)), [canMake]);
  // Everyone who opens the page learns whether the designer is on and in the plan.
  const status = useLoad(() => (!canMake && canRelease ? quiet(brochureApi.status(), null) : Promise.resolve(null)), [canMake, canRelease]);
  const waiting = useLoad(() => (canRelease ? quiet(brochureApi.waiting(), { brochures: [], covers: {} }) : Promise.resolve(null)), [canRelease]);
  const { busy, run: act } = useAct();
  const { confirmCost, costDialog } = useAiCostConfirm();
  const [project, setProject] = useState(s.project || "");
  const [filter, setFilter] = useState("");
  const [profile, setProfile] = useState<string>("standard");
  const [language, setLanguage] = useState<"ar" | "ar_en">("ar");
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [budget, setBudget] = useState("50");
  const [label, setLabel] = useState("");
  const [releasing, setReleasing] = useState<BrochureRow | null>(null);
  const [released, setReleased] = useState<BrochureRow | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const makeRef = useRef<HTMLElement | null>(null);
  const reloadRef = useRef(() => { void overview.reload(); void waiting.reload(); });
  reloadRef.current = () => { void overview.reload(); void waiting.reload(); };
  useEffect(() => brochureApi.subscribe(() => reloadRef.current()), []);

  const o = overview.data;
  const sw = o ?? status.data;
  const latestRun = o?.runs[0] ?? null;
  const run = useLoad(() => (latestRun?.status === "types_ready" ? quiet(brochureApi.run(latestRun.id), null) : Promise.resolve(null)), [latestRun?.id, latestRun?.status]);
  const off = offRefused || (sw ? !sw.enabled || !sw.switched_on : false);
  const notOffered = sw?.in_plan === false;
  const offText = s.text("مصمم البروشورات غير مفعّل لهذه الشركة بعد.", "The brochure designer is not switched on for this company yet.");
  const blockedText = notOffered ? s.text(NOT_IN_PLAN.ar, NOT_IN_PLAN.en) : off ? offText : undefined;
  const noContactText = o && !o.has_contact
    ? s.text("أضف هاتف الشركة أو بريدها أو عنوانها في «ملف الشركة» أولًا؛ فالغلاف الأخير للبروشور يطبعها، ولا يُرسل بروشور بدونها.",
      "Add the company's phone, email or address in the Company profile first: a brochure's back cover prints them, and none is sent without them.")
    : undefined;
  const loading = !offRefused && ((canMake && !o && !overview.error) || (canRelease && !waiting.data && !waiting.error) || (!canMake && canRelease && !status.data && !status.error));
  const manyProjects = s.data.projects.length > 7;
  const projects = useMemo(() => matchProjects(s.data.projects, manyProjects ? filter : "", project, manyProjects ? 7 : 50), [s.data.projects, filter, project, manyProjects]);
  const profiles = (o?.profiles ?? []).filter((p) => p.status === "draft" || p.status === "approved");
  const name = (b: BrochureRow) => s.text(`بروشور ${s.projectName(b.project_id)} رقم ${b.brochure_no}`, `Brochure ${b.brochure_no} of ${s.projectName(b.project_id)}`);
  const titleOf = (b: BrochureRow) => (
    <>{s.text("بروشور ", "Brochure ")}{s.ar ? <>{s.projectName(b.project_id)} رقم <bdi>{b.brochure_no}</bdi></> : <><bdi>{b.brochure_no}</bdi> of {s.projectName(b.project_id)}</>}</>
  );

  const makeReason = blockedText ?? noContactText ?? (!project ? s.text("اختر مشروعًا أولًا.", "Choose a project first.") : undefined);
  const readReason = blockedText ?? (picked.length < 2 ? s.text("اختر بروشورين جاهزين على الأقل من المكتبة.", "Choose at least two ready brochures from the library.") : undefined);
  const draftReason = blockedText ?? noContactText ?? (!project ? s.text("اختر مشروع العينة في «اصنع بروشورًا».", "Choose the sample's project under Make a brochure.") : undefined);

  /** "Make again" with the brochure's own choices, at the form. */
  const makeAgain = (b: BrochureRow) => {
    setProject(b.project_id);
    setProfile(b.profile_id && profiles.some((p) => p.id === b.profile_id) ? b.profile_id : "standard");
    setLanguage(b.language);
    setOrientation(b.orientation);
    setNote(b.note ?? "");
    makeRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    makeRef.current?.focus();
  };

  const openPdf = (b: BrochureRow, review: boolean) => void act(async () => {
    const r = await brochureApi.brochure(b.id, review);
    if (!r.pdf_url) throw new Error(s.text("ملف البروشور غير متاح.", "The brochure's PDF is not available."));
    window.open(r.pdf_url, "_blank", "noopener");
  });
  const upload = (files: FileList | null) => {
    const list = [...(files ?? [])].filter((f) => f.type === "application/pdf");
    if (!list.length) return;
    void act(async () => {
      const ids: string[] = [];
      for (const f of list) ids.push((await uploadFile(f)).id);
      await brochureApi.act("brochure_library_add", { file_ids: ids, company_label: label || null });
      await overview.reload();
    }, s.text("أُضيفت البروشورات إلى المكتبة.", "The brochures were added to the library."));
  };

  const brochureCard = (b: BrochureRow, review: boolean, cover?: string) => {
    const st = BROCHURE_STATUS[b.status];
    const retrying = b.status === "queued" && b.stage === "retrying";
    return (
      <div key={b.id} className="app-card">
        <div className="app-card-top">
          <h3 className="app-panel-title">{titleOf(b)}</h3>
          <Status tone={b.released_at ? "success" : st.tone}>{b.released_at ? s.text("مُعتمد للإرسال", "Released to send") : retrying ? s.text("يُعاد المحاولة", "Trying again") : s.ar ? st.ar : st.en}</Status>
        </div>
        <p className="app-sidebar-note">{dateText(b.finished_at ?? b.created_at, s.ar, true)}{b.is_sample ? ` · ${s.text("نموذج ملف", "Profile sample")}` : ""}</p>
        {cover && <img src={cover} alt={s.text(`غلاف ${name(b)}`, `The cover of ${name(b)}`)} loading="lazy" style={{ maxWidth: 160, borderRadius: 12 }} />}
        {/* A job being retried shows no error; a give-up shows what to do, never the worker's words. */}
        {b.status === "failed" && <div className="app-notice danger" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{reasonText(b.error_kind, s.ar)}</span></div>}
        {b.issues.length > 0 && (
          <ul className="app-muted">
            {b.issues.map((i, k) => <li key={k}>{(ISSUE[i.kind] ?? [i.kind, i.kind])[s.ar ? 0 : 1]}{i.name_ar || i.name_en ? `: ${s.ar ? i.name_ar : i.name_en}` : ""}{i.note ? ` (${i.note})` : ""}</li>)}
          </ul>
        )}
        {b.blocked === "no_contact" && <div className="app-notice" role="status"><span>{s.text("لا يُرسل: أضف بيانات التواصل في ملف الشركة ثم اصنعه من جديد.", "Not sent: add the contact details in the company profile, then make it again.")}</span></div>}
        {b.blocked === "old_maker" && <div className="app-notice" role="status"><span>{s.text("صُنع بنسخة قديمة من المصمم، اصنعه من جديد", "Made by an older designer; make it again")}</span></div>}
        {b.released_at && <p className="app-sidebar-note"><Link to={`/model/all_projects/${b.project_id}`}>{s.text(`صار ضمن ملفات ${s.projectName(b.project_id)}`, `Now in ${s.projectName(b.project_id)}'s files`)}</Link></p>}
        <div className="app-meta-row">
          {b.status === "ready" && <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`افتح ملف ${name(b)}`, `Open the PDF of ${name(b)}`)} onClick={() => openPdf(b, review)}><FileText size={15} aria-hidden="true" />{s.text("افتح الملف", "Open the PDF")}</button>}
          {canMake && !review && (b.status === "queued" || b.status === "running") && (
            <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`ألغِ ${name(b)}`, `Cancel ${name(b)}`)} onClick={() => void act(async () => { await brochureApi.act("brochure_cancel", { brochure_id: b.id }); await overview.reload(); })}>{s.text("إلغاء", "Cancel")}</button>
          )}
          {canMake && (b.status === "failed" || b.blocked) && (
            <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`اصنع ${name(b)} من جديد`, `Make ${name(b)} again`)} onClick={() => makeAgain(b)}>{s.text("اصنعه من جديد", "Make it again")}</button>
          )}
          {canRelease && b.status === "ready" && !b.released_at && !b.blocked && (
            <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`اعتمد ${name(b)} للإرسال`, `Release ${name(b)} to send`)} onClick={() => setReleasing(b)}>{s.text("اعتمد للإرسال", "Release to send")}</button>
          )}
          {canRelease && b.released_at && (
            <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`أوقف إرسال ${name(b)}`, `Stop sending ${name(b)}`)}
              onClick={() => setAsk({
                title: s.text("إيقاف إرسال البروشور", "Stop sending the brochure"),
                message: s.text(`يعود ${name(b)} داخليًا فلا يُرسل للعملاء حتى يُعتمد من جديد.`, `${name(b)} goes back to internal only: it is not sent to customers until it is released again.`),
                label: s.text("أوقف الإرسال", "Stop sending"),
                run: () => void act(async () => { await brochureApi.act("brochure_unrelease", { brochure_id: b.id }); reloadRef.current(); }, s.text("أُوقف إرسال البروشور.", "The brochure is no longer sent.")),
              })}>{s.text("أوقف الإرسال", "Stop sending")}</button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="app-section-head">
        <div>
          <h1>{s.text("البروشورات", "Brochures")}</h1>
          <p>{s.text("بروشورات مطبوعة لمشاريع الشركة بهويتها، من معلومات المشروع الموثّقة وصوره. لا يُرسل بروشور حتى يعتمده من يملك صلاحية «اعتماد البروشورات للإرسال».", "Printed brochures for the company's projects in its own brand, from the project's verified facts and pictures. No brochure is sent until someone who may release brochures for sending releases it.")}</p>
        </div>
      </div>
      <ErrorNotice error={overview.error ?? status.error ?? waiting.error ?? run.error} />
      {blockedText && <div className="app-notice" role="status"><span>{blockedText}</span></div>}
      {!blockedText && noContactText && (
        <div className="app-notice" role="status"><span>{noContactText} <Link to="/settings/company">{s.text("افتح ملف الشركة", "Open the Company profile")}</Link></span></div>
      )}

      {loading && (
        <div aria-busy="true" aria-label={s.text("يُحمَّل", "Loading")}>
          <div className="app-skeleton line" style={{ width: "40%" }} />
          <div className="app-skeleton card" />
          <div className="app-skeleton card" />
        </div>
      )}

      {canRelease && waiting.data && (
        <section aria-labelledby="br-waiting">
          <h2 id="br-waiting">{s.text("تنتظر الاعتماد", "Waiting to be released")}</h2>
          {waiting.data.brochures.length === 0
            ? (!canMake || (o && o.brochures.length === 0)) && (
              <p className="app-muted"><Inbox size={20} aria-hidden="true" /> {s.text("لا بروشورات تنتظر الاعتماد الآن. يظهر هنا كل بروشور يُصنع حتى تعتمده.", "Nothing is waiting to be released. Every brochure that is made shows here until you release it.")}</p>
            )
            : waiting.data.brochures.map((b) => brochureCard(b, true, waiting.data!.covers[b.pages[0]?.path ?? ""]))}
        </section>
      )}

      {canMake && o && (
        <>
          <section className="app-card" aria-labelledby="br-make" ref={makeRef} tabIndex={-1}>
            <h2 id="br-make" className="app-panel-title">{s.text("اصنع بروشورًا", "Make a brochure")}</h2>
            {manyProjects && (
              <>
                <label className="app-muted" htmlFor="br-filter">{s.text("ابحث عن المشروع", "Find the project")}</label>
                <input id="br-filter" type="search" className="app-input" value={filter} onChange={(e) => setFilter(e.target.value)} />
              </>
            )}
            <div className="app-meta-row" role="radiogroup" aria-label={s.text("المشروع", "The project")}>
              {!manyProjects && <span className="app-muted">{s.text("المشروع", "The project")}</span>}
              {projects.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={project === p.id} className="app-chip" onClick={() => setProject(p.id)}>{p.project_name}</button>
              ))}
              {manyProjects && projects.length === 0 && <span className="app-muted">{s.text("لا مشروع بهذا الاسم.", "No project by that name.")}</span>}
            </div>
            <Choice label={s.text("الملف", "The profile")} value={profile} onChange={setProfile}
              options={[["standard", s.text("البروشور القياسي", "The standard brochure")], ...profiles.map((p) => [p.id, s.ar ? p.name_ar : p.name_en] as [string, string])]} />
            <Choice label={s.text("اللغة", "Language")} value={language} onChange={setLanguage} options={[["ar", s.text("عربي", "Arabic")], ["ar_en", s.text("عربي وإنجليزي", "Arabic and English")]]} />
            <Choice label={s.text("شكل الصفحة", "Page shape")} value={orientation} onChange={setOrientation} options={[["portrait", s.text("طولي", "Portrait")], ["landscape", s.text("عرضي", "Landscape")]]} />
            <label className="app-muted" htmlFor="br-note">{s.text("ملاحظة للكاتب (اختيارية)", "A note for the writer (optional)")}</label>
            <textarea id="br-note" className="app-input" maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} />
            <WithReason id="br-make-why" reason={makeReason}>
              <button type="button" className="app-btn primary" disabled={busy || Boolean(makeReason)} aria-describedby={makeReason ? "br-make-why" : undefined}
                onClick={() => void (async () => {
                  // One writing call, one numbers check and the project's pictures read once.
                  if (!(await confirmCost({ feature: "brochure_design", units: 1, what: { ar: `صنع بروشور لمشروع ${s.projectName(project)}.`, en: `Making a brochure for ${s.projectName(project)}.` } }))) return;
                  await act(async () => {
                    await brochureApi.act("brochure_make", { project_id: project, profile_id: profile === "standard" ? null : profile, language, orientation, note: note || null });
                    setNote("");
                    await overview.reload();
                  }, s.text("بدأ صنع البروشور. يظهر هنا حين يكتمل.", "The brochure is being made. It shows here when it is done."));
                })()}>
                {s.text("اصنع البروشور", "Make the brochure")}
              </button>
            </WithReason>
          </section>

          <section aria-labelledby="br-list">
            <h2 id="br-list">{s.text("آخر البروشورات", "The latest brochures")}</h2>
            {o.brochures.length === 0 ? <p className="app-muted">{s.text("لا بروشورات بعد. اختر مشروعًا في «اصنع بروشورًا» ليظهر هنا أول بروشور.", "No brochures yet. Choose a project under Make a brochure and the first one shows here.")}</p> : o.brochures.map((b) => brochureCard(b, false, o.covers[b.pages[0]?.path ?? ""]))}
          </section>

          <section className="app-card" aria-labelledby="br-library">
            <div className="app-card-top">
              <h2 id="br-library" className="app-panel-title">{s.text("مكتبة البروشورات", "The brochure library")}</h2>
              <span className="app-muted"><bdi>{o.sources.length}</bdi></span>
            </div>
            <p className="app-sidebar-note">{s.text("بروشورات شركات أخرى يتعلم منها المصمم طريقة الكتابة والتصميم فقط، لا كلماتها ولا هويتها.", "Other companies' brochures the designer learns from: the way they are written and designed only, never their words or brand.")}</p>
            <div className="app-meta-row">
              <label className="app-muted" htmlFor="br-label">{s.text("اسم الشركة صاحبة البروشور (اختياري)", "The brochure's company (optional)")}</label>
              <input id="br-label" className="app-input" value={label} onChange={(e) => setLabel(e.target.value)} />
              <input ref={fileRef} type="file" accept="application/pdf" multiple hidden tabIndex={-1} aria-hidden="true" aria-label={s.text("ارفع ملفات PDF", "Upload PDFs")} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
              <WithReason id="br-upload-why" reason={blockedText}>
                <button type="button" className="app-btn" disabled={busy || Boolean(blockedText)} aria-describedby={blockedText ? "br-upload-why" : undefined} onClick={() => fileRef.current?.click()}>
                  <Upload size={15} aria-hidden="true" />{s.text("ارفع ملفات PDF", "Upload PDFs")}
                </button>
              </WithReason>
            </div>
            {o.sources.length === 0 && <p className="app-muted">{s.text("المكتبة فارغة. ارفع بروشورين أو أكثر بصيغة PDF ليتعلم منها المصمم.", "The library is empty. Upload two or more brochure PDFs for the designer to learn from.")}</p>}
            <ul>
              {o.sources.map((x) => {
                const who = `${x.company_label || s.text("بلا اسم", "Unnamed")}${x.project_name ? ` · ${x.project_name}` : ""}`;
                return (
                  <li key={x.id} className="app-meta-row">
                    <input type="checkbox" id={`br-src-${x.id}`} disabled={x.status !== "ready"} checked={picked.includes(x.id)}
                      onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, x.id] : cur.filter((y) => y !== x.id)))} />
                    <label htmlFor={`br-src-${x.id}`}>{who} · {s.ar ? pagesText(x.pages, true) : <bdi>{pagesText(x.pages, false)}</bdi>}</label>
                    <Status tone={SOURCE_STATUS[x.status].tone}>{s.ar ? SOURCE_STATUS[x.status].ar : SOURCE_STATUS[x.status].en}</Status>
                    {x.status === "failed" && <span className="app-reason">{reasonText(x.error_kind, s.ar)}</span>}
                    <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`أزل ${who} من المكتبة`, `Remove ${who} from the library`)}
                      onClick={() => setAsk({
                        title: s.text("إزالة بروشور من المكتبة", "Remove a brochure from the library"),
                        message: s.text(`لن يتعلم المصمم من «${who}» بعد الآن. ملفه يبقى في الملفات، وما تعلّمته القراءات السابقة يبقى.`, `The designer will no longer learn from "${who}". Its file stays in Files, and what earlier readings learned stays.`),
                        label: s.text("أزل من المكتبة", "Remove from the library"),
                        run: () => void act(async () => { await brochureApi.act("brochure_library_archive", { id: x.id }); setPicked((cur) => cur.filter((y) => y !== x.id)); await overview.reload(); }),
                      })}>{s.text("إزالة", "Remove")}</button>
                  </li>
                );
              })}
            </ul>
            <div className="app-meta-row">
              <label className="app-muted" htmlFor="br-budget">{s.text("ميزانية القراءة بالريال", "The reading's budget in riyals")}</label>
              <input id="br-budget" className="app-input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))} aria-describedby="br-budget-max" />
              {o.budget_max_sar != null && <span id="br-budget-max" className="app-muted">{s.text("حتى ", "Up to ")}<bdi>{o.budget_max_sar.toLocaleString("en-US")}</bdi>{s.text(" ريال", " SAR")}</span>}
              <WithReason id="br-read-why" reason={readReason}>
                <button type="button" className="app-btn" disabled={busy || Boolean(readReason)} aria-describedby={readReason ? "br-read-why" : undefined}
                  onClick={() => void (async () => {
                    // One reading call a page, a digest a brochure and two calls to find the types.
                    const pages = o.sources.filter((x) => picked.includes(x.id)).reduce((n, x) => n + Math.min(30, x.pages), 0);
                    if (!(await confirmCost({ feature: "brochure_design", units: pages + picked.length + 2, what: { ar: "قراءة البروشورات المختارة وإيجاد أنواعها.", en: "Reading the chosen brochures and finding their types." } }))) return;
                    await act(async () => { await brochureApi.act("brochure_run_start", { source_ids: picked, budget_sar: Number(budget) }); setPicked([]); await overview.reload(); }, s.text("بدأت القراءة.", "The reading started."));
                  })()}>
                  {s.text("اقرأ ", "Read ")}<bdi>{brochuresText(picked.length, s.ar)}</bdi>
                </button>
              </WithReason>
            </div>
          </section>

          {latestRun && (
            <section className="app-card" aria-labelledby="br-run">
              <div className="app-card-top">
                <h2 id="br-run" className="app-panel-title">{s.text("آخر قراءة", "The latest reading")}</h2>
                <Status tone={RUN_STATUS[latestRun.status].tone}>{s.ar ? RUN_STATUS[latestRun.status].ar : RUN_STATUS[latestRun.status].en}</Status>
              </div>
              {latestRun.status === "failed" && <div className="app-notice danger" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{reasonText(latestRun.error_kind, s.ar)}</span></div>}
              {(latestRun.status === "queued" || latestRun.status === "reading") && (
                <button type="button" className="app-btn" disabled={busy} onClick={() => void act(async () => { await brochureApi.act("brochure_run_cancel", { run_id: latestRun.id }); await overview.reload(); })}>{s.text("ألغِ القراءة", "Cancel the reading")}</button>
              )}
              {(run.data?.types ?? []).filter((t) => t.kind === "writing").map((t) => (
                <div key={t.id} className="app-meta-row">
                  <span><strong>{s.ar ? t.name_ar : t.name_en}</strong> <span className="app-muted">{s.ar ? t.definition_ar : t.definition_en}</span></span>
                  <WithReason id={`br-draft-why-${t.id}`} reason={draftReason}>
                    <button type="button" className="app-btn" disabled={busy || Boolean(draftReason)} aria-describedby={draftReason ? `br-draft-why-${t.id}` : undefined}
                      aria-label={s.text(`أنشئ ملفًا من نوع ${t.name_ar}`, `Draft a profile of the type ${t.name_en}`)}
                      onClick={() => void (async () => {
                        if (!(await confirmCost({ feature: "brochure_design", units: 2, what: { ar: "إنشاء ملف بروشور من هذا النوع وصنع عينة له.", en: "Drafting a brochure profile of this type and making its sample." } }))) return;
                        await act(async () => { await brochureApi.act("brochure_profile_build", { run_id: latestRun.id, writing_type_id: t.id, project_id: project }); await overview.reload(); }, s.text("بدأ بناء الملف.", "The profile is being drafted."));
                      })()}>
                      {s.text("أنشئ ملفًا", "Draft a profile")}
                    </button>
                  </WithReason>
                </div>
              ))}
            </section>
          )}

          <section aria-labelledby="br-profiles">
            <h2 id="br-profiles">{s.text("ملفات البروشورات", "Brochure profiles")}</h2>
            {o.profiles.length === 0 && <p className="app-muted">{s.text("لا ملفات بعد. البروشور القياسي متاح دائمًا، وتُنشأ الملفات من قراءة المكتبة.", "No profiles yet. The standard brochure is always there; profiles come from reading the library.")}</p>}
            {o.profiles.map((p) => {
              const pname = s.ar ? p.name_ar : p.name_en;
              return (
                <div key={p.id} className="app-card">
                  <div className="app-card-top">
                    <h3 className="app-panel-title">{pname}</h3>
                    <Status tone={PROFILE_STATUS[p.status].tone}>{s.ar ? PROFILE_STATUS[p.status].ar : PROFILE_STATUS[p.status].en}</Status>
                  </div>
                  {(p.summary_ar || p.summary_en) && <p className="app-sidebar-note">{s.ar ? p.summary_ar : p.summary_en}</p>}
                  {(p.status === "failed" || (p.error_kind && p.status === "draft")) && <div className="app-notice danger" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{reasonText(p.error_kind, s.ar)}</span></div>}
                  <div className="app-meta-row">
                    {canRelease && p.status === "draft" && (
                      <button type="button" className="app-btn" disabled={busy} aria-label={s.text(`اعتمد ملف ${pname}`, `Approve the profile ${pname}`)} onClick={() => void act(async () => { await brochureApi.act("brochure_profile_approve", { profile_id: p.id }); await overview.reload(); }, s.text("اعتُمد الملف.", "The profile is approved."))}>{s.text("اعتمد الملف", "Approve the profile")}</button>
                    )}
                    <WithReason id={`br-arch-why-${p.id}`} reason={p.status === "building" ? s.text("يُؤرشف بعد أن يكتمل بناؤه.", "It can be archived once it is drafted.") : undefined}>
                      <button type="button" className="app-btn" disabled={busy || p.status === "building"} aria-label={s.text(`أرشف ملف ${pname}`, `Archive the profile ${pname}`)}
                        onClick={() => setAsk({
                          title: s.text("أرشفة ملف البروشور", "Archive the brochure profile"),
                          message: s.text(`لن يظهر «${pname}» بين الملفات عند صنع بروشور. البروشورات التي صُنعت به تبقى.`, `"${pname}" will no longer be offered when making a brochure. Brochures made with it stay.`),
                          label: s.text("أرشف", "Archive"),
                          run: () => void act(async () => { await brochureApi.act("brochure_profile_archive", { profile_id: p.id }); if (profile === p.id) setProfile("standard"); await overview.reload(); }),
                        })}>{s.text("أرشف", "Archive")}</button>
                    </WithReason>
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}

      {releasing && (
        <ConfirmModal
          open
          danger={false}
          title={s.text(`اعتماد ${name(releasing)} للإرسال`, `Release ${name(releasing)} to send`)}
          message={
            <>
              <p>{s.text(`بعد الاعتماد يمكن إرسال ${name(releasing)} للعملاء ووضعه ضمن ملفات ${s.projectName(releasing.project_id)}. راجع صفحاته أولًا.`, `Once released, ${name(releasing)} can be sent to customers and put into ${s.projectName(releasing.project_id)}'s files. Review its pages first.`)}</p>
              <button type="button" className="app-btn" disabled={busy} onClick={() => openPdf(releasing, true)}><FileText size={15} aria-hidden="true" />{s.text("افتح الملف", "Open the PDF")}</button>
            </>
          }
          confirmLabel={s.text("اعتمد للإرسال", "Release to send")}
          cancelLabel={s.text("رجوع", "Back")}
          onClose={() => setReleasing(null)}
          onConfirm={() => {
            const b = releasing;
            setReleasing(null);
            void act(async () => { await brochureApi.act("brochure_release", { brochure_id: b.id }); setReleased(b); reloadRef.current(); }, s.text("اعتُمد البروشور للإرسال.", "The brochure is released to send."));
          }}
        />
      )}
      {released && (
        <div className="app-notice" role="status">
          <span>{s.text(`اعتُمد ${name(released)}، وصار ضمن ملفات المشروع. `, `${name(released)} is released and now in the project's files. `)}<Link to={`/model/all_projects/${released.project_id}`}>{s.text("افتح ملفات المشروع", "Open the project's files")}</Link></span>
        </div>
      )}
      {ask && (
        <ConfirmModal
          open
          danger={false}
          title={ask.title}
          message={ask.message}
          confirmLabel={ask.label}
          cancelLabel={s.text("رجوع", "Back")}
          onClose={() => setAsk(null)}
          onConfirm={() => { const a = ask; setAsk(null); a.run(); }}
        />
      )}
      {costDialog}
    </>
  );
}
