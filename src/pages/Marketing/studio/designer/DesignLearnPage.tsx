import { marketingSafeError } from '../../MarketingFeedback';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useMarketingAction as useAct } from '../../MarketingFeedback';
import { useMarketingSignedUrls } from '../../MarketingFeedback';
import { useMarketingDesignerApi as useDesignerApi, MarketingReadFeedback } from '../../MarketingFeedback';
import { MarketingTick, MarketingSelect } from '../../StandardControls';
import { MarketingButton } from '../../StandardControls';
import { MarketingPageTitle } from '../../StandardControls';
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Trash2, Upload } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { uploadFile } from "@/lib/files/client";
import { useDesignerLive, type DesignType, type RunStatus } from "@/lib/studioDesigner/client";
import { Status, dateText, useStudio } from "../../StudioWorkspace";
import { useAiCostConfirm } from "@/components/AiCostConfirm";
import { useLoad } from "../common";

const STAGES: { key: string; ar: string; en: string }[] = [
  { key: "gather", ar: "جمع التصاميم", en: "Gathering the designs" },
  { key: "read", ar: "قراءة كل تصميم", en: "Reading every design" },
  { key: "group", ar: "إيجاد الأنواع", en: "Finding the types" },
  { key: "save", ar: "الحفظ", en: "Saving" },
];
const TAG: Record<DesignType["use_tag"], [string, string]> = {
  drawable: ["يُرسم من صور المشروع", "Drawn from project pictures"],
  needs_offer: ["يحتاج عرضاً", "Needs an offer"],
  company_news: ["أخبار الشركة", "Company news"],
  other: ["أخرى", "Other"],
};

/**
 * Learning from the company's own designs: images of its past posts, uploaded here
 * or taken from its approved content. The AI reads every one and finds the design
 * types itself; a person ticks which become a profile, and each is drafted with
 * samples drawn on a project's pictures. Nothing here reads competitors.
 */
export function DesignLearnPage() {
  const s = useStudio();
  const api = useDesignerApi();
  const canMake = useHas("marketing", "designer.make");
  const examples = useLoad(() => api.examples());
  const run = useLoad(() => api.latestRun());
  const types = useLoad(async () => {
    const r = await api.latestRun();
    return r?.status === "types_ready" ? api.types(r.id) : [];
  });
  const setup = useLoad(() => api.setup());
  useDesignerLive(["mos_design_learn_runs"], () => { void run.reload(); void types.reload(); });
  const { busy, run: act , bind, feedback, notice } = useAct();
  const [removing, setRemoving] = useState<string | null>(null);
  // Before a big AI job the person sees what it is likely to cost in riyals (docs/ai-billing.md).
  const { confirmCost, costDialog } = useAiCostConfirm();
  const off = setup.data?.enabled === false;
  const offText = s.text("المصمم غير مفعّل لهذه الشركة بعد. يفعّله مسؤول الذكاء الاصطناعي من الإعدادات.", "The designer is not switched on for this company yet. An AI manager switches it on in Settings.");
  const [project, setProject] = useState(s.project || "");
  const [merge, setMerge] = useState<string[]>([]);
  const thumbs = useMarketingSignedUrls([], useMemo(() => (examples.data ?? []).slice(0, 60).map((e) => e.file_id), [examples.data]));
  const r = run.data;
  const reading = r?.status === "queued" || r?.status === "reading";
  const selected = (types.data ?? []).filter((t) => t.selected).length;
  const stageAt = STAGES.findIndex((x) => x.key === r?.stage);
  const statusText: Record<RunStatus, string> = {
    queued: s.text("في الانتظار", "Queued"), reading: s.text("تُقرأ الآن", "Being read"), types_ready: s.text("الأنواع جاهزة", "The types are ready"),
    failed: s.text("تعثرت القراءة", "The reading failed"), cancelled: s.text("أُلغيت", "Cancelled"),
  };
  const upload = (files: FileList | null) => {
    const list = [...(files ?? [])].filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (!list.length) return;
    void act(async () => {
      const ids: string[] = [];
      for (const f of list) ids.push((await uploadFile(f)).id);
      await api.act("design_examples_add", { file_ids: ids });
      await examples.reload();
    }, s.text("أُضيفت التصاميم.", "Designs added."));
  };
  // One main button per state (P1.2): uploading until there are three designs, then the reading, then drafting the profiles.
  const enough = (examples.data?.length ?? 0) >= 3;
  const typesReady = r?.status === "types_ready";
  return (
    <>{feedback}{notice}
      <ConfirmAction open={Boolean(removing)} onClose={() => setRemoving(null)} title={s.text('إزالة المثال', 'Remove example')} consequence={s.text('يُزال هذا المثال من التعلّم. لا يمكن استعادته من هنا.', 'This example is removed from learning. It cannot be restored here.')} actionLabel={s.text('إزالة المثال', 'Remove example')} onConfirm={async () => {
        const id = removing;
        if (!id || !canMake || !examples.data?.some((row) => row.id === id) || !await act(async () => { await api.act('design_example_delete', { id: id }); await examples.reload(); })) throw new UserFacingError(s.text('لم تكتمل الإزالة. بياناتك ما زالت هنا؛ أعد المحاولة.', 'Removal was not completed. Your data is still here; try again.'));
      }} />
      <Link className="app-back" to="/m/studio/designer/profiles">
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {s.text("كل ملفات التصميم", "All design profiles")}
      </Link>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("تعلّم من تصاميمنا", "Learn from our designs")}</MarketingPageTitle>
          <p>{s.text("أضف صور تصاميم الشركة السابقة، ثم اطلب القراءة. يجد الذكاء الاصطناعي أنواعها بنفسه، وتختار أنت ما يصبح ملفاً.", "Add images of the company's past designs, then ask for a reading. The AI finds their types itself, and you pick which become a profile.")}</p>
        </div>
      </div>
      <MarketingReadFeedback reads={[examples, run, types, setup, thumbs]} />
      {off && <div className="app-notice" role="status"><span>{offText}</span></div>}
      <section className="app-card">
        <div className="app-card-top">
          <h3 className="app-panel-title">{s.text("تصاميم الشركة", "The company's designs")}</h3>
          <span className="app-muted">{examples.data?.length ?? "—"}</span>
        </div>
        {canMake && (
          <div className="app-meta-row">
            <label className={`app-btn ${enough ? "" : "primary"} ${busy ? "disabled" : ""}`}>
              <Upload size={15} />{s.text("ارفع صور تصاميم", "Upload design images")}
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={busy} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
            </label>
            <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/designer/DesignLearnPage.tsx:5736", async () => { const n = await api.act<{ added: number }>("design_examples_import"); await examples.reload(); if (!n.added) throw new Error(s.text("لا ملفات نهائية جديدة في المحتوى.", "No new final files in content.")); }, s.text("أُضيفت ملفات المحتوى النهائية.", "Content's final files added."), Boolean(busy))} busy={Boolean(busy)}>
              {s.text("من الملفات النهائية للمحتوى", "From content's final files")}
            </MarketingButton>
          </div>
        )}
        <div className="dz-examples">
          {(examples.data ?? []).slice(0, 60).map((e) => (
            <div key={e.id}>
              {thumbs.urls[`file:${e.file_id}`] ? <img src={thumbs.urls[`file:${e.file_id}`]} alt={e.note || s.text("تصميم", "A design")} loading="lazy" /> : <span className="app-muted">…</span>}
              {canMake && <MarketingButton className="app-btn icon" aria-label={s.text("إزالة", "Remove")} disabled={busy} onClick={() => setRemoving(e.id)} busy={Boolean(busy)}><Trash2 size={14} /></MarketingButton>}
            </div>
          ))}
        </div>
        {canMake && examples.data && !enough && (
          <p className="app-sidebar-note" id="dz-learn-need">{s.text(`ارفع 3 تصاميم على الأقل لتبدأ القراءة (لديك ${examples.data.length}).`, `Upload at least 3 designs to start the reading (you have ${examples.data.length}).`)}</p>
        )}
        {canMake && (
          <MarketingButton className={`app-btn ${enough && !typesReady ? "primary" : ""}`} aria-describedby={examples.data && !enough ? "dz-learn-need" : undefined} disabled={busy || reading || off || !enough} title={off ? offText : undefined}
            onClick={() => void (async () => {
              // One reading call per design, and one to find the types.
              const n = (examples.data?.length ?? 0) + 1;
              if (!(await confirmCost({ feature: "image_design", units: n, what: { ar: "قراءة تصاميم الشركة وإيجاد أنواعها.", en: "Reading the company's designs and finding their types." } }))) return;
              await act(async () => { await api.act("design_run_start"); await run.reload(); }, s.text("بدأت القراءة.", "The reading started."));
            })()} busy={Boolean(busy)}>
            {s.text("اقرأ وابحث عن الأنواع", "Read and find the types")}
          </MarketingButton>
        )}
      </section>
      {r && (
        <section className="app-card">
          <div className="app-card-top">
            <h3 className="app-panel-title">{s.text("آخر قراءة", "The latest reading")}</h3>
            <Status tone={r.status === "failed" ? "danger" : r.status === "types_ready" ? "success" : "purple"}>{statusText[r.status]}</Status>
          </div>
          <p className="app-sidebar-note">{dateText(r.created_at, s.ar, true)}</p>
          {r.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{marketingSafeError(r.error, s.ar)}</span></div>}
          {reading && (
            <ol className="sec-stages">
              {STAGES.map((x, i) => <li key={x.key} className={i === stageAt ? "on" : i < stageAt ? "done" : ""}>{s.ar ? x.ar : x.en}{x.key === "read" && r.progress.examples ? ` (${r.progress.read ?? 0}/${r.progress.examples})` : ""}</li>)}
            </ol>
          )}
          {reading && canMake && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/designer/DesignLearnPage.tsx:9131", async () => { await api.act("design_run_cancel", { run_id: r.id }); await run.reload(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("إلغاء", "Cancel")}</MarketingButton>}
          {r.status === "types_ready" && (
            <>
              <div className="sec-types">
                {(types.data ?? []).map((t) => (
                  <div key={t.id} className={`sec-type ${t.selected ? "on" : ""}`}>
                    <MarketingTick label={s.text("حدد", "Tick")} disabled={!canMake || busy} checked={t.selected} onChange={(e) => void act(async () => { await api.act("design_type_update", { id: t.id, selected: e.target.checked }); await types.reload(); })} />
                    <span>
                      <strong>{s.ar ? t.name_ar : t.name_en}</strong>
                      <span className="app-muted">{s.ar ? t.definition_ar : t.definition_en}</span>
                      <span className="sec-chips"><span>{s.text(`التصاميم: ${t.examples}`, `${t.examples} designs`)}</span><span>{TAG[t.use_tag][s.ar ? 0 : 1]}</span></span>
                    </span>
                    {canMake && (
                      <div className="dz-merge"><MarketingTick label={<>{s.text("للدمج", "To merge")}</>} checked={merge.includes(t.id)} onChange={(e) => setMerge((cur) => (e.target.checked ? [...cur, t.id] : cur.filter((x) => x !== t.id)))} /></div>
                    )}
                  </div>
                ))}
              </div>
              {canMake && (
                <div className="app-meta-row">
                  {merge.length >= 2 && (
                    <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/designer/DesignLearnPage.tsx:10773", async () => { await api.act("design_type_merge", { ids: merge }); setMerge([]); await types.reload(); }, s.text("دُمجت الأنواع.", "Types merged."), Boolean(busy))} busy={Boolean(busy)}>
                      {s.text(`ادمج الأنواع المحددة (${merge.length})`, `Merge the ${merge.length} types`)}
                    </MarketingButton>
                  )}
                  <MarketingSelect label={s.text("مشروع العينات", "Sample project")} value={project} onChange={(e) => setProject(e.target.value)}><option value="">{s.text("اختر مشروع العينات", "Choose the samples' project")}</option>{s.data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}</MarketingSelect>
                  <MarketingButton className="app-btn primary" disabled={busy || !selected || !project || off} title={off ? offText : undefined}
                    onClick={() => void (async () => {
                      // Per profile: the draft, reading the project's pictures, and drawing and checking the samples.
                      if (!(await confirmCost({ feature: "image_design", units: selected * 20, what: { ar: "إنشاء ملفات التصميم المحددة ورسم عيناتها.", en: "Drafting the ticked design profiles and drawing their samples." } }))) return;
                      await act(async () => { await api.act("design_profiles_build", { run_id: r.id, project_id: project }); }, s.text("بدأ بناء الملفات. تجدها في «تنتظر موافقتك».", "The profiles are being drafted. Find them in Waiting for you."));
                    })()} busy={Boolean(busy)}>
                    {s.text(`أنشئ الملفات (${selected})`, `Draft ${selected} profiles`)}
                  </MarketingButton>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {costDialog}
    </>
  );
}
