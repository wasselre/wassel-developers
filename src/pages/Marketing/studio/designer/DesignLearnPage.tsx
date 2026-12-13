import { useMemo, useState, type ReactNode } from "react";
import { AlertCircle, Check, Trash2 } from "lucide-react";
import { useAiCostConfirm } from "@/components/AiCostConfirm";
import { Button, IconButton } from "@/components/ui/standard/Button";
import { ConfirmAction } from "@/components/ui/standard/ConfirmAction";
import { FileAdder } from "@/components/ui/standard/FileAdder";
import { SearchPicker } from "@/components/ui/standard/SearchPicker";
import { UserFacingError } from "@/components/ui/standard/UserFacingError";
import { useHas } from "@/lib/access/useAccess";
import { uploadFile } from "@/lib/files/client";
import { useDesignerLive, type DesignType, type RunStatus } from "@/lib/studioDesigner/client";
import { marketingSafeError, MarketingReadFeedback, useMarketingAction as useAct, useMarketingDesignerApi as useDesignerApi, useMarketingSignedUrls } from "../../MarketingFeedback";
import { MarketingButton, MarketingTick } from "../../StandardControls";
import { Status, dateText, useStudio } from "../../StudioWorkspace";
import { useLoad } from "../common";
import { StudioCard, StudioGrid } from "../pieces";
import { DesignerHead, SignedPicture, Messages } from "./common";

const STAGES: { key: string; ar: string; en: string }[] = [
  { key: "gather", ar: "جمع التصاميم", en: "Gathering the designs" },
  { key: "read", ar: "قراءة كل تصميم", en: "Reading every design" },
  { key: "group", ar: "إيجاد الأنواع", en: "Finding the types" },
  { key: "save", ar: "الحفظ", en: "Saving" },
];
/** Pictures shown before «show all». */
const FEW = 12;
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
  const stageAt = r?.status === "types_ready" ? STAGES.length : STAGES.findIndex((x) => x.key === r?.stage);
  const statusText: Record<RunStatus, string> = {
    queued: s.text("في الانتظار", "Queued"), reading: s.text("تُقرأ الآن", "Being read"), types_ready: s.text("الأنواع جاهزة", "The types are ready"),
    failed: s.text("تعثرت القراءة", "The reading failed"), cancelled: s.text("أُلغيت", "Cancelled"),
  };
  const upload = (files: File[]) => {
    const list = files.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (!list.length) return;
    void act(async () => {
      const ids: string[] = [];
      for (const f of list) ids.push((await uploadFile(f)).id);
      await api.act("design_examples_add", { file_ids: ids });
      await examples.reload();
    }, s.text("أُضيفت التصاميم.", "Designs added."));
  };
  // One main button per state (P1.2): the reading once there are three designs, then drafting the profiles.
  const enough = (examples.data?.length ?? 0) >= 3;
  const typesReady = r?.status === "types_ready";
  const [all, setAll] = useState(false);
  const pictures = (examples.data ?? []).slice(0, 60);
  const shown = all ? pictures : pictures.slice(0, FEW);
  const fileOf = (exampleId: string) => examples.data?.find((e) => e.id === exampleId)?.file_id;
  const title = s.text("تعلّم من تصاميمنا", "Learn from our designs");
  const readNow = async () => {
    // One reading call per design, and one to find the types.
    const n = (examples.data?.length ?? 0) + 1;
    if (!(await confirmCost({ feature: "image_design", units: n, what: { ar: "قراءة تصاميم الشركة وإيجاد أنواعها.", en: "Reading the company's designs and finding their types." } }))) return;
    await act(async () => { await api.act("design_run_start"); await run.reload(); }, s.text("بدأت القراءة.", "The reading started."));
  };
  const buildNow = async () => {
    if (!r) return;
    // Per profile: the draft, reading the project's pictures, and drawing and checking the samples.
    if (!(await confirmCost({ feature: "image_design", units: selected * 20, what: { ar: "إنشاء ملفات التصميم المحددة ورسم عيناتها.", en: "Drafting the ticked design profiles and drawing their samples." } }))) return;
    await act(async () => { await api.act("design_profiles_build", { run_id: r.id, project_id: project }); }, s.text("بدأ بناء الملفات. تجدها في «تنتظر موافقتك».", "The profiles are being drafted. Find them in Waiting for you."));
  };
  return (
    <><Messages>{feedback}{notice}</Messages>
      <ConfirmAction open={Boolean(removing)} onClose={() => setRemoving(null)} title={s.text('إزالة المثال', 'Remove example')} consequence={s.text('يُزال هذا المثال من التعلّم. لا يمكن استعادته من هنا.', 'This example is removed from learning. It cannot be restored here.')} actionLabel={s.text('إزالة المثال', 'Remove example')} onConfirm={async () => {
        const id = removing;
        if (!id || !canMake || !examples.data?.some((row) => row.id === id) || !await act(async () => { await api.act('design_example_delete', { id: id }); await examples.reload(); })) throw new UserFacingError(s.text('لم تكتمل الإزالة. بياناتك ما زالت هنا؛ أعد المحاولة.', 'Removal was not completed. Your data is still here; try again.'));
      }} />
      <DesignerHead back={{ to: "/m/studio/designer/profiles", label: s.text("كل ملفات التصميم", "All design profiles") }} title={title}
        help={s.text("أضف صور تصاميم الشركة السابقة، ثم اطلب القراءة. يجد الذكاء الاصطناعي أنواعها بنفسه، وتختار أنت ما يصبح ملفاً.", "Add images of the company's past designs, then ask for a reading. The AI finds their types itself, and you pick which become a profile.")} />
      <div className="dz-page">
        <MarketingReadFeedback reads={[examples, run, types, setup, ...(thumbs.error ? [thumbs] : [])]} />
        {off && <div className="dz-banner" role="status">{offText}</div>}
        <div className="dz-learn">
          <div className="dz-learn__grid">
            <LearnStep n={1} done={enough} title={s.text("أضف التصاميم", "Add designs")} tools={<span className="dz-quiet">{s.text("لديك", "You have")} <bdi>{examples.data?.length ?? "—"}</bdi></span>}>
              {canMake && <FileAdder label={s.text("ارفع صور تصاميم", "Upload design images")} accept="image/jpeg,image/png,image/webp" hint={s.text("صور JPG أو PNG أو WebP", "JPG, PNG or WebP images")} disabledReason={busy ? s.text("جارٍ التنفيذ…", "Working…") : undefined} onAdd={upload} />}
              {canMake && (
                <div className="dz-foot">
                  <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/designer/DesignLearnPage.tsx:5736", async () => { const n = await api.act<{ added: number }>("design_examples_import"); await examples.reload(); if (!n.added) throw new Error(s.text("لا ملفات نهائية جديدة في المحتوى.", "No new final files in content.")); }, s.text("أُضيفت ملفات المحتوى النهائية.", "Content's final files added."), Boolean(busy))} busy={Boolean(busy)}>
                    {s.text("من الملفات النهائية للمحتوى", "From content's final files")}
                  </MarketingButton>
                </div>
              )}
              {examples.data && !pictures.length && <p className="dz-quiet">{s.text("تظهر صور التصاميم هنا.", "The design images show here.")}</p>}
              {shown.length > 0 && (
                <div className="dz-examples">
                  {shown.map((e) => (
                    <div key={e.id}>
                      <SignedPicture url={thumbs.urls[`file:${e.file_id}`]} failed={Boolean(thumbs.error)} alt={e.note || s.text("تصميم", "A design")} />
                      {canMake && <IconButton label={s.text("إزالة", "Remove")} icon={<Trash2 />} disabled={Boolean(busy)} onClick={() => setRemoving(e.id)} />}
                    </div>
                  ))}
                </div>
              )}
              {pictures.length > shown.length && <div className="dz-foot"><Button tone="secondary" onClick={() => setAll(true)}>{s.text(`اعرض الكل (${pictures.length})`, `Show all (${pictures.length})`)}</Button></div>}
            </LearnStep>
            <LearnStep n={2} done={typesReady} title={s.text("اقرأها", "Read them")} tools={r && <Status tone={r.status === "failed" ? "danger" : r.status === "types_ready" ? "success" : "purple"}>{statusText[r.status]}</Status>}>
              <p className="dz-quiet">{s.text("يقرأ الذكاء الاصطناعي كل تصميم ويجد أنواعها. ترى التكلفة المتوقعة قبل أن تبدأ.", "The AI reads every design and finds their types. You see the likely cost before it starts.")}</p>
              {r && <p className="dz-quiet">{s.text("آخر قراءة", "The latest reading")}: {dateText(r.created_at, s.ar, true)}</p>}
              {r?.error && <div className="dz-alert" role="alert"><AlertCircle aria-hidden="true" /><span>{marketingSafeError(r.error, s.ar)}</span></div>}
              {(reading || typesReady) && (
                <ol className="dz-stages">
                  {STAGES.map((x, i) => (
                    <li key={x.key} data-state={i === stageAt ? "now" : i < stageAt ? "done" : undefined} aria-current={i === stageAt ? "step" : undefined}>
                      <span aria-hidden="true">{i < stageAt ? <Check /> : i + 1}</span>{s.ar ? x.ar : x.en}{x.key === "read" && r?.progress.examples ? <bdi> ({r.progress.read ?? 0}/{r.progress.examples})</bdi> : ""}
                    </li>
                  ))}
                </ol>
              )}
              {canMake && examples.data && !enough && (
                <p className="dz-note" id="dz-learn-need">{s.text(`ارفع 3 تصاميم على الأقل لتبدأ القراءة (لديك ${examples.data.length}).`, `Upload at least 3 designs to start the reading (you have ${examples.data.length}).`)}</p>
              )}
              {canMake && (
                <div className="dz-foot">
                  <MarketingButton className={`app-btn ${enough && !typesReady ? "primary" : ""}`} aria-describedby={examples.data && !enough ? "dz-learn-need" : undefined} disabled={busy || reading || off || !enough} title={off ? offText : undefined}
                    onClick={() => void readNow()} busy={Boolean(busy)}>
                    {s.text("اقرأ وابحث عن الأنواع", "Read and find the types")}
                  </MarketingButton>
                  {reading && r && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/designer/DesignLearnPage.tsx:9131", async () => { await api.act("design_run_cancel", { run_id: r.id }); await run.reload(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("إلغاء", "Cancel")}</MarketingButton>}
                </div>
              )}
            </LearnStep>
          </div>
        </div>
        <LearnStep n={3} done={false} title={s.text("اختر الأنواع التي تصبح ملفات", "Choose the types that become profiles")}>
          {!typesReady && <p className="dz-quiet">{s.text("تظهر الأنواع هنا بعد القراءة.", "The types show here after the reading.")}</p>}
          {typesReady && (
            <StudioGrid label={s.text("الأنواع", "The types")}>
              {(types.data ?? []).map((t) => {
                const samples = t.example_ids.map(fileOf).filter((x): x is string => Boolean(x)).slice(0, 3);
                const name = s.ar ? t.name_ar : t.name_en;
                return (
                  <div key={t.id} className="dz-type" data-on={t.selected || undefined}>
                    {samples.length > 0 && <div className="dz-type__pics">{samples.map((id) => <span key={id}><SignedPicture url={thumbs.urls[`file:${id}`]} failed={Boolean(thumbs.error)} alt="" /></span>)}</div>}
                    <strong>{name}</strong>
                    <p>{s.ar ? t.definition_ar : t.definition_en}</p>
                    <p className="dz-type__meta">{s.text(`التصاميم: ${t.examples}`, `${t.examples} designs`)} · {TAG[t.use_tag][s.ar ? 0 : 1]}</p>
                    <div className="dz-type__ticks">
                      <MarketingTick label={<>{s.text("اجعله ملفًا", "Make a profile")}<span className="standard-visually-hidden"> · {name}</span></>} disabled={!canMake || busy} checked={t.selected} onChange={(e) => void act(async () => { await api.act("design_type_update", { id: t.id, selected: e.target.checked }); await types.reload(); })} />
                      {canMake && <MarketingTick label={<>{s.text("للدمج", "To merge")}<span className="standard-visually-hidden"> · {name}</span></>} checked={merge.includes(t.id)} onChange={(e) => setMerge((cur) => (e.target.checked ? [...cur, t.id] : cur.filter((x) => x !== t.id)))} />}
                    </div>
                  </div>
                );
              })}
            </StudioGrid>
          )}
          {typesReady && canMake && r && (
            <div className="dz-build">
              <SearchPicker label={s.text("مشروع العينات", "Sample project")} placeholder={s.text("اختر مشروع العينات", "Choose the samples' project")} noRecent value={project} onChange={setProject}
                options={s.data.projects.map((p) => ({ value: p.id, label: p.project_name }))} />
              <Button tone="main" busy={Boolean(busy)} onClick={() => void buildNow()}
                disabledReason={off ? s.text("المصمم غير مفعّل.", "The designer is off.") : !selected ? s.text("اختر نوعًا واحدًا على الأقل.", "Choose at least one type.") : !project ? s.text("اختر مشروع العينات أولًا.", "Choose the samples' project first.") : undefined}>
                {s.text(`أنشئ الملفات (${selected})`, `Draft ${selected} ${selected === 1 ? "profile" : "profiles"}`)}
              </Button>
              <MarketingButton className="app-btn" disabled={busy} disabledReason={merge.length < 2 ? s.text("حدد نوعين أو أكثر للدمج.", "Tick two or more types to merge.") : undefined} onClick={bind("studio/designer/DesignLearnPage.tsx:10773", async () => { await api.act("design_type_merge", { ids: merge }); setMerge([]); await types.reload(); }, s.text("دُمجت الأنواع.", "Types merged."), Boolean(busy) || merge.length < 2)} busy={Boolean(busy)}>
                {merge.length < 2 ? s.text("ادمج الأنواع المحددة", "Merge the ticked types") : s.text(`ادمج الأنواع المحددة (${merge.length})`, `Merge the ${merge.length} types`)}
              </MarketingButton>
            </div>
          )}
        </LearnStep>
      </div>
      {costDialog}
    </>
  );
}

/** One numbered step: its number, its name and, once done, a tick in place of the number. */
function LearnStep({ n, done, title, tools, children }: { n: number; done: boolean; title: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <StudioCard level={2} title={<span className="dz-numbered" data-state={done ? "done" : undefined}><span className="dz-step__mark" aria-hidden="true">{done ? <Check /> : n}</span>{title}</span>} tools={tools}>{children}</StudioCard>
  );
}
