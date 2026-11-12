import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Trash2 } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useWriterApi, useWriterLive, writerAttentionText, type FoundType, type RunStatus } from "@/lib/studioWriter/client";
import { splitPastedPosts } from "@/lib/studioWriter/core";
import { ErrorNotice, Status, dateText, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { StudioNav, useAct, useLoad } from "./common";
import { useAiCostConfirm } from "@/components/AiCostConfirm";
import { studioWriter } from "../../../../config/runtimeBindings.js";

type ArCase = "nom" | "acc" | "gen";
/** A count of posts or profiles in Arabic's number forms (1, 2, 3 to 10, 11 to 99, hundreds), or in English. */
function countOf(n: number, ar: boolean, c: ArCase, noun: "post" | "profile"): string {
  if (!ar) return `${n} ${noun}${n === 1 ? "" : "s"}`;
  const w = noun === "post"
    ? { one: c === "acc" ? "منشوراً واحداً" : "منشور واحد", two: c === "nom" ? "منشوران" : "منشورين", few: "منشورات", many: "منشوراً", hundred: "منشور" }
    : { one: c === "acc" ? "ملفاً واحداً" : "ملف واحد", two: c === "nom" ? "ملفان" : "ملفين", few: "ملفات", many: "ملفاً", hundred: "ملف" };
  if (n === 1) return w.one;
  if (n === 2) return w.two;
  const tail = n % 100;
  if (tail >= 3 && tail <= 10) return `${n} ${w.few}`;
  if (tail >= 11) return `${n} ${w.many}`;
  return `${n} ${w.hundred}`;
}

const STAGES: { key: string; ar: string; en: string }[] = [
  { key: "gather", ar: "جمع المنشورات", en: "Gathering the posts" },
  { key: "describe", ar: "وصف كل منشور", en: "Describing every post" },
  { key: "group", ar: "إيجاد الأنواع", en: "Finding the types" },
  { key: "save", ar: "الحفظ", en: "Saving" },
];
const TAG: Record<FoundType["use_tag"], [string, string, string]> = {
  usable: ["من معلومات المشروع", "From project facts", "success"],
  needs_offer: ["يحتاج عرضاً", "Needs an offer", "attention"],
  company_news: ["أخبار الشركة", "Company news", "neutral"],
  other: ["أخرى", "Other", "neutral"],
};

/**
 * Learning from the company's own words: its past posts or examples pasted here.
 * The AI finds the post types itself; a person picks which get a profile, and each
 * profile is drafted with three checked samples. Nothing here reads competitors.
 */
export function LearnPage() {
  const s = useStudio();
  const api = useWriterApi();
  const canMake = useHas("marketing", "studio.make");
  const posts = useLoad(() => api.posts());
  const run = useLoad(() => api.latestRun());
  // The writer reads only once it is started for this deployment and the company switched it on; until
  // then the page neither estimates nor starts a reading.
  const setup = useLoad(() => api.setup());
  const deploymentOn = studioWriter.activation.enabled;
  const writerReady = deploymentOn && setup.data?.enabled === true;
  const types = useLoad(async () => {
    const r = await api.latestRun();
    return r?.status === "types_ready" ? api.types(r.id) : [];
  });
  useWriterLive(["mos_writing_learn_runs", "mos_writing_jobs"], () => { void run.reload(); void types.reload(); });
  const { busy, run: act } = useAct();
  // Reading every post is a big AI job: its likely cost is shown first (docs/ai-billing.md).
  const { confirmCost, costDialog } = useAiCostConfirm();
  const startReading = async () => {
    const n = posts.data?.length ?? 0;
    const go = await confirmCost({ feature: "studio_writer", units: n + 1,
      what: { ar: n === 1 ? "قراءة منشور واحد وإيجاد نوعه: عملية للمنشور، وأخرى لإيجاد النوع" : `قراءة ${countOf(n, true, "gen", "post")} وإيجاد أنواعها: عملية لكل منشور، وواحدة لإيجاد الأنواع`, en: `Reading ${countOf(n, false, "gen", "post")} and finding ${n === 1 ? "its type" : "their types"}: one AI action per post, and one to find the types` } });
    if (go) await act(async () => { await api.act("run_start"); await run.reload(); }, s.text("بدأت القراءة.", "The reading started."));
  };
  const [text, setText] = useState("");
  const [project, setProject] = useState(s.project || "");
  const r = run.data;
  const reading = r?.status === "queued" || r?.status === "reading";
  const pasted = useMemo(() => splitPastedPosts(text), [text]);
  const selected = (types.data ?? []).filter((t) => t.selected).length;
  const stageAt = STAGES.findIndex((x) => x.key === r?.stage);
  const statusText: Record<RunStatus, string> = {
    queued: s.text("في الانتظار", "Queued"), reading: s.text("تُقرأ الآن", "Being read"), types_ready: s.text("الأنواع جاهزة", "The types are ready"),
    failed: s.text("تعثرت القراءة", "The reading failed"), cancelled: s.text("أُلغيت", "Cancelled"),
  };
  return (
    <>
      <Link className="app-back" to="/m/studio/profiles">
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {s.text("كل الملفات", "All profiles")}
      </Link>
      <div className="app-section-head">
        <div>
          <h2>{s.text("تعلّم من منشوراتنا", "Learn from our posts")}</h2>
          <p>{s.text("أضف منشورات الشركة السابقة، ثم اطلب القراءة. يجد الذكاء الاصطناعي أنواعها بنفسه، وتختار أنت ما يصبح ملفاً.", "Add the company's past posts, then ask for a reading. The AI finds their types itself, and you pick which become a profile.")}</p>
        </div>
      </div>
      <StudioNav />
      <ErrorNotice error={posts.error ?? run.error ?? types.error ?? setup.error} />
      <div className="sec-two">
        <section className="app-card">
          <h3 className="app-panel-title">{s.text("الصق منشورات", "Paste posts")}</h3>
          <p className="app-sidebar-note">{s.text("الصق نص كل منشور، وافصل بينها بسطر فيه ثلاث شرطات (---).", "Paste each post's text, with a line of three dashes (---) between them.")}</p>
          <Field full label={s.text("النص", "The text")}><textarea rows={9} value={text} disabled={!canMake} onChange={(e) => setText(e.target.value)} /></Field>
          <div className="app-meta-row">
            <button className="app-btn primary" disabled={busy || !canMake || !pasted.length} onClick={() => void act(async () => { await api.act("posts_add", { text, source: "pasted" }); setText(""); await posts.reload(); }, s.text("أُضيفت المنشورات.", "Posts added."))}>
              {pasted.length ? s.text(`أضف ${countOf(pasted.length, true, "acc", "post")}`, `Add ${countOf(pasted.length, false, "acc", "post")}`) : s.text("أضف المنشورات", "Add the posts")}
            </button>
            <button className="app-btn" disabled={busy || !canMake} onClick={() => void act(async () => { const n = await api.act<{ added: number }>("posts_import"); await posts.reload(); if (!n.added) throw new Error(s.text("لا محتوى معتمد جديد في التطبيق.", "No new approved content in the app.")); }, s.text("أُضيف المحتوى المعتمد.", "Approved content added."))}>
              {s.text("من المحتوى المعتمد في التطبيق", "From approved content in the app")}
            </button>
          </div>
        </section>
        <section className="app-card">
          <div className="app-card-top">
            <h3 className="app-panel-title">{s.text("المنشورات", "The posts")}</h3>
            <span className="app-muted">{posts.data?.length ?? "—"}</span>
          </div>
          <div className="sec-posts">
            {(posts.data ?? []).slice(0, 40).map((p) => (
              <div key={p.id}>
                <p>{p.slides[0] ?? p.caption}</p>
                {canMake && <button className="app-btn icon" aria-label={s.text("إزالة", "Remove")} disabled={busy} onClick={() => void act(async () => { await api.act("post_delete", { post_id: p.id }); await posts.reload(); })}><Trash2 size={14} /></button>}
              </div>
            ))}
          </div>
          {costDialog}
          {canMake && setup.data && !writerReady && (deploymentOn
            ? <div className="app-notice">
                {s.text("الكاتب غير مفعّل لهذه الشركة، فلا تبدأ القراءة. يفعّله مسؤول الذكاء الاصطناعي من إعدادات الكاتب.", "The writer is switched off for this company, so no reading starts. An AI manager switches it on in the writer's settings.")}{" "}
                <Link to={s.href("/m/settings?tab=writer")}>{s.text("إعدادات الكاتب", "The writer's settings")}</Link>
              </div>
            : <div className="app-notice">{s.text("لم يُشغَّل الكاتب لهذه الشركة بعد، فلا تبدأ القراءة. يمكنك إضافة المنشورات الآن.", "The writer has not been started for this company yet, so no reading starts. You can add the posts now.")}</div>)}
          {canMake && (
            <button className="app-btn primary" disabled={busy || reading || !writerReady || !posts.data?.length} onClick={() => void startReading()}>
              {s.text("اقرأ وابحث عن الأنواع", "Read and find the types")}
            </button>
          )}
        </section>
      </div>
      {r && (
        <section className="app-card">
          <div className="app-card-top">
            <h3 className="app-panel-title">{s.text("آخر قراءة", "The latest reading")}</h3>
            <Status tone={r.status === "failed" ? "danger" : r.status === "types_ready" ? "success" : "purple"}>{statusText[r.status]}</Status>
          </div>
          <p className="app-sidebar-note">{dateText(r.created_at, s.ar, true)}</p>
          {r.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{writerAttentionText(r.error, s.ar)}</span></div>}
          {reading && (
            <ol className="sec-stages">
              {STAGES.map((x, i) => <li key={x.key} className={i === stageAt ? "on" : i < stageAt ? "done" : ""}>{s.ar ? x.ar : x.en}{x.key === "describe" && r.progress.posts ? ` (${r.progress.described ?? 0}/${r.progress.posts})` : ""}</li>)}
            </ol>
          )}
          {reading && canMake && <button className="app-btn" disabled={busy} onClick={() => void act(async () => { await api.act("run_cancel", { run_id: r.id }); await run.reload(); })}>{s.text("إلغاء", "Cancel")}</button>}
          {r.status === "types_ready" && (
            <>
              <div className="sec-types">
                {(types.data ?? []).map((t) => (
                  <label key={t.id} className={`sec-type ${t.selected ? "on" : ""}`}>
                    <input type="checkbox" disabled={!canMake || busy} checked={t.selected} onChange={(e) => void act(async () => { await api.act("type_update", { type_id: t.id, selected: e.target.checked }); await types.reload(); })} />
                    <span>
                      <strong>{s.ar ? t.name_ar : t.name_en}</strong>
                      <span className="app-muted">{s.ar ? t.definition_ar : t.definition_en}</span>
                      <span className="sec-chips"><span>{s.text(countOf(t.posts, true, "nom", "post"), countOf(t.posts, false, "nom", "post"))}</span><span>{TAG[t.use_tag][s.ar ? 0 : 1]}</span></span>
                    </span>
                  </label>
                ))}
              </div>
              {canMake && (
                <div className="app-meta-row">
                  <select aria-label={s.text("مشروع العينات", "Sample project")} value={project} onChange={(e) => setProject(e.target.value)}>
                    <option value="">{s.text("اختر مشروع العينات", "Choose the samples' project")}</option>
                    {s.data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
                  </select>
                  <button className="app-btn primary" disabled={busy || !selected || !project} onClick={() => void act(async () => { await api.act("profiles_build", { run_id: r.id, project_id: project }); }, s.text("بدأ بناء الملفات. تجدها في «تنتظر موافقتك».", "The profiles are being drafted. Find them in Waiting for you."))}>
                    {selected ? s.text(`ابنِ ${countOf(selected, true, "acc", "profile")}`, `Draft ${countOf(selected, false, "acc", "profile")}`) : s.text("ابنِ الملفات", "Draft the profiles")}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
