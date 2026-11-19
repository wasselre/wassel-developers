import { useMarketingAction as useAct } from '../MarketingFeedback';
import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingPageTitle } from '../StandardControls';
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Circle, Info, Sparkles } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useWriterLive, writerAttentionText, type WritingCard } from "@/lib/studioWriter/client";
import { POST_GOALS, type CardStep } from "@/lib/studioWriter/core";
import { PlusButton, Status, StudioEmpty, dateText, useStudio } from "../StudioWorkspace";
import { Field, Modal } from "../StudioForms";
import { CARDS, StudioFilters, WriterViews, useLoad } from "./common";

const STEP_TONE: Record<CardStep, string> = { brief: "neutral", writing: "purple", words: "attention", approved: "success" };

/**
 * SP-BW-1: what the cards' list shows. A status filter counts only while there are cards to filter: with none at all
 * its chips are not drawn, so a status left on (from before the last card went) is ignored, and the empty state offers
 * «بطاقة جديدة» to someone who can make cards instead of waiting on a «مسح التصفية» that is not on the screen.
 */
export function writerCardsView(cards: readonly WritingCard[] | null | undefined, on: readonly CardStep[], canMake: boolean) {
  const all = cards ?? [];
  const filtering = all.length > 0 && on.length > 0;
  return {
    filtering,
    list: filtering ? all.filter((c) => on.includes(c.step)) : [...all],
    // The empty state's one button; while a filter is on «مسح التصفية» sits beside the count instead.
    offerNew: canMake && !filtering,
  };
}

export function stepLabel(step: CardStep, text: (a: string, e: string) => string): string {
  return { brief: text("موجز", "Brief"), writing: text("يُكتب الآن", "Being written"), words: text("تنتظر المراجعة", "Waiting for review"), approved: text("معتمدة", "Approved") }[step];
}

/**
 * The writer's home: what is missing before it can write, and every card. A brief
 * picks an approved profile, and the profile writes the card; a person approves the
 * words. Nothing waits on a request: the list follows the rows through Realtime.
 */
export function WriterHome() {
  const s = useStudio();
  const api = useWriterApi();
  const nav = useNavigate();
  const canMake = useHas("marketing", "studio.make");
  const setup = useLoad(() => api.setup());
  const cards = useLoad(() => api.cards());
  useWriterLive(["mos_writing_cards"], () => void cards.reload());
  const { busy, run , feedback, notice } = useAct();
  const [creating, setCreating] = useState(false);
  // The status chips filter at once; none on shows every card (P8.2).
  const [on, setOn] = useState<CardStep[]>([]);
  const view = useMemo(() => writerCardsView(cards.data, on, canMake), [cards.data, on, canMake]);
  const list = view.list;
  // With the last card gone the chips are not drawn: forget the status, so they come back off with the next card.
  const noCards = cards.data?.length === 0;
  useEffect(() => { if (noCards) setOn((current) => (current.length ? [] : current)); }, [noCards]);
  const counts = (step: CardStep) => (cards.data ?? []).filter((c) => c.step === step).length;
  const steps = setup.data ? [
    { done: setup.data.brand_named, ar: "اكتب اسم الشركة وهويتها", en: "Set the company's name and brand", to: "/m/studio/brand" },
    { done: setup.data.projects_with_facts > 0, ar: "أضف مشروعاً واحداً بمعلوماته", en: "Add one project with its facts", to: "/model/all_projects" },
    { done: setup.data.approved_profiles > 0, ar: "اعتمد ملف كتابة واحداً", en: "Approve one writing profile", to: "/m/studio/profiles" },
  ] : [];
  return (
    <>{feedback}{notice}
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("الكاتب", "The writer")}</MarketingPageTitle>
          <p>{s.text("اختر الهدف والملف، ويكتب الملف كلمات التصميم والكابشن من معلومات المشروع.", "Pick the goal and a profile, and the profile writes the design's words and the caption from the project's facts.")}</p>
        </div>
        {/* With no cards «بطاقة جديدة» is the empty state's one button, so the header leaves it out (P1.2). */}
        {canMake && !(cards.data && !cards.data.length) && <PlusButton onClick={() => setCreating(true)}>{s.text("بطاقة جديدة", "New card")}</PlusButton>}
      </div>
      <WriterViews />
      <MarketingReadFeedback reads={[setup, cards]} />
      {setup.data && !setup.data.enabled && (
        <div className="app-notice" role="status"><Info size={17} aria-hidden="true" /><span>{s.text("الكاتب غير مفعّل لهذه الشركة بعد. يفعّله مسؤول الذكاء الاصطناعي من الإعدادات. يمكنك تجهيز الهوية والملفات الآن.", "The writer is not switched on for this company yet. An AI manager switches it on in Settings. You can prepare the brand and the profiles now.")}</span></div>
      )}
      {steps.some((x) => !x.done) && (
        <section className="app-card sec-checklist" aria-label={s.text("قبل أن يبدأ الكاتب", "Before the writer starts")}>
          <h3 className="app-panel-title">{s.text("قبل أن يبدأ الكاتب", "Before the writer starts")}</h3>
          {steps.map((x) => (
            <Link key={x.to} to={x.to} className={x.done ? "done" : ""}>
              {x.done ? <CheckCircle2 size={17} /> : <Circle size={17} />}
              <span>{s.text(x.ar, x.en)}</span>
            </Link>
          ))}
        </section>
      )}
      {cards.data && cards.data.length > 0 && (
        <StudioFilters label={s.text("حالة البطاقات", "The cards' status")} on={on} onChange={setOn} noun={CARDS}
          filters={(["words", "writing", "brief", "approved"] as CardStep[]).map((k) => ({ key: k, label: stepLabel(k, s.text), count: counts(k) }))}
          shown={list.length} total={cards.data.length} />
      )}
      {cards.data && !list.length && (
        <StudioEmpty title={s.text("لا بطاقات هنا", "No cards here")} description={s.text("البطاقة منشور واحد: مشروع وهدف وملف كتابة.", "A card is one post: a project, a goal and a writing profile.")}
          action={view.offerNew ? <PlusButton onClick={() => setCreating(true)}>{s.text("بطاقة جديدة", "New card")}</PlusButton> : undefined} />
      )}
      <div className="app-grid cards">
        {list.map((c) => <CardTile key={c.id} card={c} />)}
      </div>
      {creating && (
        <NewCard busy={Boolean(busy)} onClose={() => setCreating(false)} onCreate={async (project, purpose) => {
          await run(async () => {
            const r = await api.act<{ card_id: string }>("card_create", { project_id: project, purpose });
            setCreating(false);
            nav(`/m/studio/cards/${r.card_id}`);
          });
        }} />
      )}
    </>
  );
}

function CardTile({ card: c }: { card: WritingCard }) {
  const s = useStudio();
  const goal = POST_GOALS.find((g) => g.key === c.brief.goals?.[0]);
  return (
    <Link className="app-card clickable" to={`/m/studio/cards/${c.id}`}>
      <div className="app-card-top">
        <Status tone={STEP_TONE[c.step]}>{stepLabel(c.step, s.text)}</Status>
        {c.step === "writing" && <Sparkles size={15} className="app-spin" />}
      </div>
      <strong className="app-card-title">{c.draft?.headline || (goal ? (s.ar ? goal.label_ar : goal.label_en) : s.text("بطاقة بلا هدف", "A card with no goal"))}</strong>
      <span className="app-muted">{s.projectName(c.project_id)}</span>
      {c.attention && <p className="pa-issue">{writerAttentionText(c.attention, s.ar)}</p>}
      <div className="app-card-footer">
        <span>{c.purpose === "paid" ? s.text("إعلان", "Paid ad") : s.text("منشور", "Organic post")}</span>
        <span>{dateText(c.updated_at, s.ar)}</span>
      </div>
    </Link>
  );
}

function NewCard({ busy, onClose, onCreate }: { busy: boolean; onClose: () => void; onCreate: (project: string, purpose: "paid" | "organic") => Promise<void> }) {
  const s = useStudio();
  const [project, setProject] = useState(s.project || s.data.projects[0]?.id || "");
  const [purpose, setPurpose] = useState<"paid" | "organic">("paid");
  return (
    <Modal busy={Boolean(busy)} title={s.text("بطاقة جديدة", "New card")} onClose={onClose} footer={<>
      <button className="app-btn" onClick={onClose}>{s.text("إلغاء", "Cancel")}</button>
      <button className="app-btn primary" disabled={busy || !project} onClick={() => void onCreate(project, purpose)}>{s.text("متابعة إلى الموجز", "Continue to the brief")}</button>
    </>}>
      <div className="app-fields">
        <Field full label={s.text("المشروع", "Project")}>
          <select value={project} onChange={(e) => setProject(e.target.value)}>
            {s.data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
          </select>
        </Field>
        <Field full label={s.text("النوع", "Kind")}>
          <select value={purpose} onChange={(e) => setPurpose(e.target.value as "paid" | "organic")}>
            <option value="paid">{s.text("إعلان مدفوع", "Paid ad")}</option>
            <option value="organic">{s.text("منشور عضوي", "Organic post")}</option>
          </select>
        </Field>
      </div>
      {!s.data.projects.length && <p className="app-muted">{s.text("أضف مشروعاً أولاً.", "Add a project first.")}</p>}
    </Modal>
  );
}
