import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useMarketingAction as useAct } from '../MarketingFeedback';
import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingTick } from '../StandardControls';
import { MarketingButton } from '../StandardControls';
import { MarketingPageHead } from '../MarketingPageHead';
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Check, Trash2 } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useWriterLive, writerAttentionText, type FoundType, type RunStatus } from "@/lib/studioWriter/client";
import { splitPastedPosts } from "@/lib/studioWriter/core";
import { Status, dateText, useStudio } from "../StudioWorkspace";
import { IconButton } from "@/components/ui/standard/Button";
import { SearchPicker } from "@/components/ui/standard/SearchPicker";
import { TextField } from "@/components/ui/standard/Field";
import { StudioCard, StudioColumns } from "./pieces";
import "./profiles.css";
import { useLoad } from "./common";
import { typedDir } from "./typedDir";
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
  const { busy, run: act , bind, feedback, notice } = useAct();
  const [removing, setRemoving] = useState<string | null>(null);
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
  const count = posts.data?.length ?? 0;
  const projects = s.data.projects.map((p) => ({ value: p.id, label: p.project_name }));
  const stepTitle = (n: number, done: boolean, words: string) => <span className="wp-step" data-done={done || undefined}><span className="wp-mark" aria-hidden="true">{done ? <Check /> : n}</span>{words}</span>;
  return (
    <>
      {/* Always there, so a message never lands as a loose chip before the columns (see .wp-said). */}
      <div className="wp-said">{feedback}{notice}</div>
      <ConfirmAction open={Boolean(removing)} onClose={() => setRemoving(null)} title={s.text('إزالة المنشور', 'Remove post')} consequence={s.text('يُزال هذا المنشور من أمثلة التعلّم. لا يمكن استعادته من هنا.', 'This post is removed from learning examples. It cannot be restored here.')} actionLabel={s.text('إزالة المنشور', 'Remove post')} onConfirm={async () => {
        const id = removing;
        if (!id || !canMake || !posts.data?.some((row) => row.id === id) || !await act(async () => { await api.act('post_delete', { post_id: id }); await posts.reload(); })) throw new UserFacingError(s.text('لم تكتمل الإزالة. بياناتك ما زالت هنا؛ أعد المحاولة.', 'Removal was not completed. Your data is still here; try again.'));
      }} />
      <div className="wp-top">
        <MarketingPageHead back={(
          <Link className="app-back wp-back" to="/m/studio/profiles" aria-label={s.text("كل الملفات", "All profiles")} title={s.text("كل الملفات", "All profiles")}>
            {s.ar ? <ArrowRight size={20} aria-hidden="true" /> : <ArrowLeft size={20} aria-hidden="true" />}
          </Link>
        )} title={s.text("تعلّم من منشوراتنا", "Learn from our posts")}
          help={s.text("أضف منشورات الشركة السابقة، ثم اطلب القراءة. يجد الذكاء الاصطناعي أنواعها بنفسه، وتختار أنت ما يصبح ملفاً.", "Add the company's past posts, then ask for a reading. The AI finds their types itself, and you pick which become a profile.")} />
      </div>
      <MarketingReadFeedback reads={[posts, run, setup, types]} />
      {costDialog}
      <div className="wp-page">
        <StudioColumns className="wp-cols" main={(
          <StudioCard title={stepTitle(1, count > 0, s.text("أضف المنشورات", "Add posts"))}>
            <div className="wp-pair">
              <div className="wp-add">
                <TextField label={s.text("الصق منشورات", "Paste posts")} textarea rows={7} dir={typedDir(text)} value={text} disabled={!canMake || busy} onChange={setText}
                  hint={<>{s.text("الصق نص كل منشور، وافصل بينها بسطر فيه ثلاث شرطات", "Paste each post's text, with a line of three dashes")} <bdi className="wp-nowrap">(---)</bdi>{s.text(".", " between them.")}</>} />
                <div className="wp-buttons">
                  <MarketingButton className="app-btn" disabled={busy || !canMake || !pasted.length} onClick={bind("studio/LearnPage.tsx:6321", async () => { await api.act("posts_add", { text, source: "pasted" }); setText(""); await posts.reload(); }, s.text("أُضيفت المنشورات.", "Posts added."), Boolean(busy || !canMake || !pasted.length))} busy={Boolean(busy)}>
                    {pasted.length ? s.text(`أضف ${countOf(pasted.length, true, "acc", "post")}`, `Add ${countOf(pasted.length, false, "acc", "post")}`) : s.text("أضف المنشورات", "Add the posts")}
                  </MarketingButton>
                  <MarketingButton className="app-btn" disabled={busy || !canMake} onClick={bind("studio/LearnPage.tsx:6820", async () => { const n = await api.act<{ added: number }>("posts_import"); await posts.reload(); if (!n.added) throw new Error(s.text("لا محتوى معتمد جديد في التطبيق.", "No new approved content in the app.")); }, s.text("أُضيف المحتوى المعتمد.", "Approved content added."), Boolean(busy || !canMake))} busy={Boolean(busy)}>
                    {s.text("من المحتوى المعتمد في التطبيق", "From approved content in the app")}
                  </MarketingButton>
                </div>
              </div>
              <div className="wp-posts">
                <h4 className="wp-posts__title">{s.text("المنشورات المضافة", "Posts added")} <bdi>{posts.data?.length ?? "—"}</bdi></h4>
                {count > 0 ? (
                  <ul className="wp-posts__list">
                    {(posts.data ?? []).slice(0, 40).map((p) => (
                      <li key={p.id}>
                        <p dir="auto">{p.slides[0] ?? p.caption}</p>
                        {canMake && <IconButton label={s.text("إزالة", "Remove")} icon={<Trash2 />} disabled={busy} onClick={() => setRemoving(p.id)} />}
                      </li>
                    ))}
                  </ul>
                ) : posts.data && <p className="wp-line">{s.text("لا منشورات بعد. الصقها هنا أو خذها من المحتوى المعتمد.", "No posts yet. Paste them here, or take them from the approved content.")}</p>}
                {count > 40 && <p className="wp-line">{s.text("تظهر هنا أول 40، والقراءة تشمل الكل.", "The first 40 show here; the reading covers them all.")}</p>}
              </div>
            </div>
          </StudioCard>
        )} side={(
          <StudioCard className="wp-side" title={stepTitle(2, r?.status === "types_ready", s.text("اقرأها", "Read them"))}
            tools={r && <Status tone={r.status === "failed" ? "danger" : r.status === "types_ready" ? "success" : "purple"}>{statusText[r.status]}</Status>}
            foot={(
              <>
                {canMake && (
                  <MarketingButton fullWidth className={r?.status === "types_ready" ? "app-btn" : "app-btn primary"} disabled={busy || reading || !writerReady || !posts.data?.length}
                    disabledReason={reading ? s.text("تُقرأ المنشورات الآن.", "The posts are being read.") : writerReady && posts.data && !count ? s.text("أضف منشوراً واحداً على الأقل.", "Add at least one post first.") : undefined}
                    onClick={() => void startReading()} busy={Boolean(busy)}>
                    {s.text("اقرأ وابحث عن الأنواع", "Read and find the types")}
                  </MarketingButton>
                )}
                {r && reading && canMake && <MarketingButton fullWidth className="app-btn" disabled={busy} onClick={bind("studio/LearnPage.tsx:10225", async () => { await api.act("run_cancel", { run_id: r.id }); await run.reload(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("إلغاء", "Cancel")}</MarketingButton>}
              </>
            )}>
            <p className="wp-line">{r ? s.text(`آخر قراءة: ${dateText(r.created_at, true, true)}`, `The latest reading: ${dateText(r.created_at, false, true)}`) : s.text("لم تُقرأ المنشورات بعد.", "The posts have not been read yet.")}</p>
            {r?.error && <p className="wp-note wp-note--danger" role="alert"><AlertCircle aria-hidden="true" /><span>{writerAttentionText(r.error, s.ar)}</span></p>}
            <ol className="wp-stages" aria-label={s.text("مراحل القراءة", "The reading's stages")}>
              {STAGES.map((x, i) => {
                const done = r?.status === "types_ready" || (reading && i < stageAt), now = reading && i === stageAt;
                return (
                  <li key={x.key} data-state={now ? "now" : done ? "done" : undefined} aria-current={now ? "step" : undefined}>
                    <span className="wp-mark" aria-hidden="true">{done ? <Check /> : i + 1}</span>
                    <span>{s.ar ? x.ar : x.en}{reading && x.key === "describe" && r?.progress.posts ? <> <bdi>({r.progress.described ?? 0}/{r.progress.posts})</bdi></> : ""}</span>
                  </li>
                );
              })}
            </ol>
            {canMake && setup.data && !writerReady && (deploymentOn
              ? <p className="wp-note"><span>
                  {s.text("الكاتب غير مفعّل لهذه الشركة، فلا تبدأ القراءة. يفعّله مسؤول الذكاء الاصطناعي من إعدادات الكاتب.", "The writer is switched off for this company, so no reading starts. An AI manager switches it on in the writer's settings.")}{" "}
                  <Link to={s.href("/m/settings?tab=writer")}>{s.text("إعدادات الكاتب", "The writer's settings")}</Link>
                </span></p>
              : <p className="wp-note">{s.text("لم يُشغَّل الكاتب لهذه الشركة بعد، فلا تبدأ القراءة. يمكنك إضافة المنشورات الآن.", "The writer has not been started for this company yet, so no reading starts. You can add the posts now.")}</p>)}
          </StudioCard>
        )} />
        <StudioCard title={stepTitle(3, false, s.text("اختر الأنواع", "Choose the types"))}>
          {r?.status === "types_ready" ? (
            <>
              <div className="wp-types">
                {(types.data ?? []).map((t) => (
                  <div key={t.id} className="wp-type" data-on={t.selected || undefined}>
                    <MarketingTick label={(
                      <span className="wp-type__text">
                        <strong>{s.ar ? t.name_ar : t.name_en}</strong>
                        <span>{s.ar ? t.definition_ar : t.definition_en}</span>
                        <span className="wp-type__facts"><bdi>{s.text(countOf(t.posts, true, "nom", "post"), countOf(t.posts, false, "nom", "post"))}</bdi> · {TAG[t.use_tag][s.ar ? 0 : 1]}</span>
                      </span>
                    )} disabled={!canMake || busy} checked={t.selected} onChange={(e) => void act(async () => { await api.act("type_update", { type_id: t.id, selected: e.target.checked }); await types.reload(); })} />
                  </div>
                ))}
              </div>
              {canMake && (
                <div className="wp-build">
                  <SearchPicker label={s.text("مشروع العينات", "Sample project")} value={project} noRecent options={projects} placeholder={s.text("اختر مشروع العينات", "Choose the samples' project")}
                    valueLabel={projects.find((p) => p.value === project)?.label} onChange={(next) => setProject(next)} />
                  <MarketingButton className="app-btn primary" disabled={busy || !selected || !project} disabledReason={!selected ? s.text("اختر نوعاً واحداً على الأقل.", "Choose at least one type.") : !project ? s.text("اختر مشروع العينات أولاً.", "Choose the samples' project first.") : undefined}
                    onClick={bind("studio/LearnPage.tsx:11889", async () => { await api.act("profiles_build", { run_id: r.id, project_id: project }); }, s.text("بدأ بناء الملفات. تجدها في «تنتظر موافقتك».", "The profiles are being drafted. Find them in Waiting for you."), Boolean(busy || !selected || !project))} busy={Boolean(busy)}>
                    {selected ? s.text(`ابنِ ${countOf(selected, true, "acc", "profile")}`, `Draft ${countOf(selected, false, "acc", "profile")}`) : s.text("ابنِ الملفات", "Draft the profiles")}
                  </MarketingButton>
                </div>
              )}
            </>
          ) : <p className="wp-line">{s.text("تظهر أنواع منشوراتكم هنا بعد القراءة، وتختار ما يصبح ملفاً.", "Your post types show here after a reading, and you pick which become a profile.")}</p>}
        </StudioCard>
      </div>
    </>
  );
}
