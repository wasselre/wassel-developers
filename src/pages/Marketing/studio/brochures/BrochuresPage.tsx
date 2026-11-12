import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, FileText, Upload } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { uploadFile } from "@/lib/files/client";
import { brochureApi, type BrochureRow, type BrochureStatus, type ProfileStatus, type RunStatus, type SourceStatus } from "@/lib/studioBrochures/client";
import { useAiCostConfirm } from "@/components/AiCostConfirm";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { NOT_IN_PLAN } from "@/lib/aiPlanText";
import { ErrorNotice, Status, dateText, useStudio } from "../../StudioWorkspace";
import { StudioNav, useAct, useLoad } from "../common";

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

/** A choice drawn as buttons, never the browser's own select. */
function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="app-meta-row" role="radiogroup" aria-label={label}>
      <span className="app-muted">{label}</span>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={`app-btn ${value === v ? "primary" : ""}`} disabled={disabled} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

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
  const overview = useLoad(() => (canMake ? brochureApi.overview() : Promise.resolve(null)), [canMake]);
  const waiting = useLoad(() => (canRelease ? brochureApi.waiting() : Promise.resolve(null)), [canRelease]);
  const { busy, run: act } = useAct();
  const { confirmCost, costDialog } = useAiCostConfirm();
  const [project, setProject] = useState(s.project || "");
  const [filter, setFilter] = useState("");
  const [profile, setProfile] = useState<string>("standard");
  const [language, setLanguage] = useState<"ar" | "ar_en">("ar");
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [budget, setBudget] = useState("10");
  const [label, setLabel] = useState("");
  const [releasing, setReleasing] = useState<BrochureRow | null>(null);
  const reloadRef = useRef(() => { void overview.reload(); void waiting.reload(); });
  reloadRef.current = () => { void overview.reload(); void waiting.reload(); };
  useEffect(() => brochureApi.subscribe(() => reloadRef.current()), []);

  const o = overview.data;
  const latestRun = o?.runs[0] ?? null;
  const run = useLoad(() => (latestRun?.status === "types_ready" ? brochureApi.run(latestRun.id) : Promise.resolve(null)), [latestRun?.id, latestRun?.status]);
  const off = o ? !o.enabled || !o.switched_on : false;
  const notOffered = o?.in_plan === false;
  const offText = s.text("مصمم البروشورات غير مفعّل لهذه الشركة بعد.", "The brochure designer is not switched on for this company yet.");
  const blockedText = notOffered ? s.text(NOT_IN_PLAN.ar, NOT_IN_PLAN.en) : off ? offText : undefined;
  const projects = useMemo(() => s.data.projects.filter((p) => !filter.trim() || p.project_name.includes(filter.trim())).slice(0, 24), [s.data.projects, filter]);
  const profiles = (o?.profiles ?? []).filter((p) => p.status === "draft" || p.status === "approved");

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
    return (
      <div key={b.id} className="app-card">
        <div className="app-card-top">
          <h3 className="app-panel-title">{s.text(`بروشور ${s.projectName(b.project_id)} رقم ${b.brochure_no}`, `Brochure ${b.brochure_no} of ${s.projectName(b.project_id)}`)}</h3>
          <Status tone={b.released_at ? "success" : st.tone}>{b.released_at ? s.text("مُعتمد للإرسال", "Released to send") : s.ar ? st.ar : st.en}</Status>
        </div>
        <p className="app-sidebar-note">{dateText(b.finished_at ?? b.created_at, s.ar, true)}{b.is_sample ? ` · ${s.text("نموذج ملف", "Profile sample")}` : ""}</p>
        {cover && <img src={cover} alt={s.text("الغلاف", "The cover")} loading="lazy" style={{ maxWidth: 160, borderRadius: 12 }} />}
        {b.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{b.error}</span></div>}
        {b.issues.length > 0 && (
          <ul className="app-muted">
            {b.issues.map((i, k) => <li key={k}>{(ISSUE[i.kind] ?? [i.kind, i.kind])[s.ar ? 0 : 1]}{i.name_ar || i.name_en ? `: ${s.ar ? i.name_ar : i.name_en}` : ""}{i.note ? ` (${i.note})` : ""}</li>)}
          </ul>
        )}
        {b.blocked === "no_contact" && <div className="app-notice" role="status"><span>{s.text("لا يُرسل: أضف بيانات التواصل في ملف الشركة ثم اصنعه من جديد.", "Not sent: add the contact details in the company profile, then make it again.")}</span></div>}
        <div className="app-meta-row">
          {b.status === "ready" && <button type="button" className="app-btn" disabled={busy} onClick={() => openPdf(b, review)}><FileText size={15} />{s.text("افتح الملف", "Open the PDF")}</button>}
          {canMake && !review && (b.status === "queued" || b.status === "running") && (
            <button type="button" className="app-btn" disabled={busy} onClick={() => void act(async () => { await brochureApi.act("brochure_cancel", { brochure_id: b.id }); await overview.reload(); })}>{s.text("إلغاء", "Cancel")}</button>
          )}
          {canRelease && b.status === "ready" && !b.released_at && !b.blocked && (
            <button type="button" className="app-btn primary" disabled={busy} onClick={() => setReleasing(b)}>{s.text("اعتمد للإرسال", "Release to send")}</button>
          )}
          {canRelease && b.released_at && (
            <button type="button" className="app-btn" disabled={busy} onClick={() => void act(async () => { await brochureApi.act("brochure_unrelease", { brochure_id: b.id }); reloadRef.current(); }, s.text("أُوقف إرسال البروشور.", "The brochure is no longer sent."))}>{s.text("أوقف الإرسال", "Stop sending")}</button>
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
          <p>{s.text("بروشورات مطبوعة لمشاريع الشركة بهويتها، من معلومات المشروع الموثّقة وصوره. لا يُرسل بروشور حتى يعتمده من يملك صلاحية اعتماد البروشورات.", "Printed brochures for the company's projects in its own brand, from the project's verified facts and pictures. No brochure is sent until someone who may release brochures releases it.")}</p>
        </div>
      </div>
      <StudioNav />
      <ErrorNotice error={overview.error ?? waiting.error ?? run.error} />
      {blockedText && <div className="app-notice" role="status"><span>{blockedText}</span></div>}

      {canRelease && (waiting.data?.brochures.length ?? 0) > 0 && (
        <section aria-labelledby="br-waiting">
          <h2 id="br-waiting">{s.text("تنتظر الاعتماد", "Waiting to be released")}</h2>
          {waiting.data!.brochures.map((b) => brochureCard(b, true, waiting.data!.covers[b.pages[0]?.path ?? ""]))}
        </section>
      )}

      {canMake && o && (
        <>
          <section className="app-card" aria-labelledby="br-make">
            <h2 id="br-make" className="app-panel-title">{s.text("اصنع بروشورًا", "Make a brochure")}</h2>
            <label className="app-muted" htmlFor="br-filter">{s.text("المشروع", "The project")}</label>
            <input id="br-filter" className="app-input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={s.text("ابحث عن مشروع", "Find a project")} />
            <div className="app-meta-row" role="radiogroup" aria-label={s.text("المشروع", "The project")}>
              {projects.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={project === p.id} className={`app-btn ${project === p.id ? "primary" : ""}`} onClick={() => setProject(p.id)}>{p.project_name}</button>
              ))}
            </div>
            <Choice label={s.text("الملف", "The profile")} value={profile} onChange={setProfile}
              options={[["standard", s.text("البروشور القياسي", "The standard brochure")], ...profiles.map((p) => [p.id, s.ar ? p.name_ar : p.name_en] as [string, string])]} />
            <Choice label={s.text("اللغة", "Language")} value={language} onChange={setLanguage} options={[["ar", s.text("عربي", "Arabic")], ["ar_en", s.text("عربي وإنجليزي", "Arabic and English")]]} />
            <Choice label={s.text("الاتجاه", "Page shape")} value={orientation} onChange={setOrientation} options={[["portrait", s.text("طولي", "Portrait")], ["landscape", s.text("عرضي", "Landscape")]]} />
            <label className="app-muted" htmlFor="br-note">{s.text("ملاحظة للكاتب (اختيارية)", "A note for the writer (optional)")}</label>
            <textarea id="br-note" className="app-input" maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="app-btn primary" disabled={busy || !project || Boolean(blockedText)} title={blockedText}
              onClick={() => void (async () => {
                // One writing call, one numbers check and the project's pictures read once.
                if (!(await confirmCost({ feature: "brochure_design", units: 1, what: { ar: "صنع بروشور للمشروع المختار.", en: "Making a brochure for the chosen project." } }))) return;
                await act(async () => {
                  await brochureApi.act("brochure_make", { project_id: project, profile_id: profile === "standard" ? null : profile, language, orientation, note: note || null });
                  setNote("");
                  await overview.reload();
                }, s.text("بدأ صنع البروشور. يظهر هنا حين يكتمل.", "The brochure is being made. It shows here when it is done."));
              })()}>
              {s.text("اصنع البروشور", "Make the brochure")}
            </button>
          </section>

          <section aria-labelledby="br-list">
            <h2 id="br-list">{s.text("آخر البروشورات", "The latest brochures")}</h2>
            {o.brochures.length === 0 ? <p className="app-muted">{s.text("لا بروشورات بعد.", "No brochures yet.")}</p> : o.brochures.map((b) => brochureCard(b, false, o.covers[b.pages[0]?.path ?? ""]))}
          </section>

          <section className="app-card" aria-labelledby="br-library">
            <div className="app-card-top">
              <h2 id="br-library" className="app-panel-title">{s.text("مكتبة البروشورات", "The brochure library")}</h2>
              <span className="app-muted">{o.sources.length}</span>
            </div>
            <p className="app-sidebar-note">{s.text("بروشورات شركات أخرى يتعلم منها المصمم طريقة الكتابة والتصميم فقط، لا كلماتها ولا هويتها.", "Other companies' brochures the designer learns from: the way they are written and designed only, never their words or brand.")}</p>
            <div className="app-meta-row">
              <input className="app-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={s.text("اسم الشركة صاحبة البروشور (اختياري)", "The brochure's company (optional)")} aria-label={s.text("اسم الشركة", "Company name")} />
              <label className={`app-btn ${busy || blockedText ? "disabled" : ""}`}>
                <Upload size={15} />{s.text("ارفع ملفات PDF", "Upload PDFs")}
                <input type="file" accept="application/pdf" multiple hidden disabled={busy || Boolean(blockedText)} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
            <ul>
              {o.sources.map((x) => (
                <li key={x.id} className="app-meta-row">
                  <input type="checkbox" aria-label={s.text("اختر للقراءة", "Pick for reading")} disabled={x.status !== "ready"} checked={picked.includes(x.id)}
                    onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, x.id] : cur.filter((y) => y !== x.id)))} />
                  <span>{x.company_label || s.text("بلا اسم", "Unnamed")}{x.project_name ? ` · ${x.project_name}` : ""} · {s.text(`${x.pages} صفحة`, `${x.pages} pages`)}</span>
                  <Status tone={SOURCE_STATUS[x.status].tone}>{s.ar ? SOURCE_STATUS[x.status].ar : SOURCE_STATUS[x.status].en}</Status>
                  <button type="button" className="app-btn" disabled={busy} onClick={() => void act(async () => { await brochureApi.act("brochure_library_archive", { id: x.id }); await overview.reload(); })}>{s.text("إزالة", "Remove")}</button>
                </li>
              ))}
            </ul>
            <div className="app-meta-row">
              <label className="app-muted" htmlFor="br-budget">{s.text("ميزانية القراءة بالدولار", "The reading's budget in USD")}</label>
              <input id="br-budget" className="app-input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))} />
              <button type="button" className="app-btn primary" disabled={busy || picked.length < 2 || Boolean(blockedText)} title={blockedText}
                onClick={() => void (async () => {
                  // One reading call a page, a digest a brochure and two calls to find the types.
                  const pages = o.sources.filter((x) => picked.includes(x.id)).reduce((n, x) => n + Math.min(30, x.pages), 0);
                  if (!(await confirmCost({ feature: "brochure_design", units: pages + picked.length + 2, what: { ar: "قراءة البروشورات المختارة وإيجاد أنواعها.", en: "Reading the chosen brochures and finding their types." } }))) return;
                  await act(async () => { await brochureApi.act("brochure_run_start", { source_ids: picked, budget_usd: Number(budget) }); setPicked([]); await overview.reload(); }, s.text("بدأت القراءة.", "The reading started."));
                })()}>
                {s.text(`اقرأ البروشورات المختارة (${picked.length})`, `Read the ${picked.length} chosen brochures`)}
              </button>
            </div>
          </section>

          {latestRun && (
            <section className="app-card" aria-labelledby="br-run">
              <div className="app-card-top">
                <h2 id="br-run" className="app-panel-title">{s.text("آخر قراءة", "The latest reading")}</h2>
                <Status tone={RUN_STATUS[latestRun.status].tone}>{s.ar ? RUN_STATUS[latestRun.status].ar : RUN_STATUS[latestRun.status].en}</Status>
              </div>
              {latestRun.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{latestRun.error}</span></div>}
              {(latestRun.status === "queued" || latestRun.status === "reading") && (
                <button type="button" className="app-btn" disabled={busy} onClick={() => void act(async () => { await brochureApi.act("brochure_run_cancel", { run_id: latestRun.id }); await overview.reload(); })}>{s.text("إلغاء", "Cancel")}</button>
              )}
              {(run.data?.types ?? []).filter((t) => t.kind === "writing").map((t) => (
                <div key={t.id} className="app-meta-row">
                  <span><strong>{s.ar ? t.name_ar : t.name_en}</strong> <span className="app-muted">{s.ar ? t.definition_ar : t.definition_en}</span></span>
                  <button type="button" className="app-btn" disabled={busy || !project || Boolean(blockedText)} title={!project ? s.text("اختر مشروع العينة في «اصنع بروشورًا»", "Choose the sample's project under Make a brochure") : blockedText}
                    onClick={() => void (async () => {
                      if (!(await confirmCost({ feature: "brochure_design", units: 2, what: { ar: "إنشاء ملف بروشور من هذا النوع وصنع عينة له.", en: "Drafting a brochure profile of this type and making its sample." } }))) return;
                      await act(async () => { await brochureApi.act("brochure_profile_build", { run_id: latestRun.id, writing_type_id: t.id, project_id: project }); await overview.reload(); }, s.text("بدأ بناء الملف.", "The profile is being drafted."));
                    })()}>
                    {s.text("أنشئ ملفًا", "Draft a profile")}
                  </button>
                </div>
              ))}
            </section>
          )}

          <section aria-labelledby="br-profiles">
            <h2 id="br-profiles">{s.text("ملفات البروشورات", "Brochure profiles")}</h2>
            {o.profiles.length === 0 && <p className="app-muted">{s.text("لا ملفات بعد. البروشور القياسي متاح دائمًا.", "No profiles yet. The standard brochure is always there.")}</p>}
            {o.profiles.map((p) => (
              <div key={p.id} className="app-card">
                <div className="app-card-top">
                  <h3 className="app-panel-title">{s.ar ? p.name_ar : p.name_en}</h3>
                  <Status tone={PROFILE_STATUS[p.status].tone}>{s.ar ? PROFILE_STATUS[p.status].ar : PROFILE_STATUS[p.status].en}</Status>
                </div>
                {(p.summary_ar || p.summary_en) && <p className="app-sidebar-note">{s.ar ? p.summary_ar : p.summary_en}</p>}
                {p.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{p.error}</span></div>}
                <div className="app-meta-row">
                  {canRelease && p.status === "draft" && (
                    <button type="button" className="app-btn primary" disabled={busy} onClick={() => void act(async () => { await brochureApi.act("brochure_profile_approve", { profile_id: p.id }); await overview.reload(); }, s.text("اعتُمد الملف.", "The profile is approved."))}>{s.text("اعتمد الملف", "Approve the profile")}</button>
                  )}
                  <button type="button" className="app-btn" disabled={busy || p.status === "building"} onClick={() => void act(async () => { await brochureApi.act("brochure_profile_archive", { profile_id: p.id }); await overview.reload(); })}>{s.text("أرشف", "Archive")}</button>
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      {releasing && (
        <ConfirmModal
          open
          danger={false}
          title={s.text("اعتماد البروشور للإرسال", "Release the brochure to send")}
          message={s.text("بعد الاعتماد يمكن إرساله للعملاء ووضعه ضمن مواد المشروع. راجع صفحاته أولًا.", "Once released it can be sent to customers and put into the project's material. Review its pages first.")}
          confirmLabel={s.text("اعتمد", "Release")}
          cancelLabel={s.text("تراجع", "Back")}
          onClose={() => setReleasing(null)}
          onConfirm={() => {
            const b = releasing;
            setReleasing(null);
            void act(async () => { await brochureApi.act("brochure_release", { brochure_id: b.id }); reloadRef.current(); }, s.text("اعتُمد البروشور للإرسال.", "The brochure is released to send."));
          }}
        />
      )}
      {costDialog}
    </>
  );
}
