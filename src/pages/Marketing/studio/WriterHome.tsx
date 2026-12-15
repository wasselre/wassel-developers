import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingPageHead } from '../MarketingPageHead';
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Info, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/standard/Button";
import { KeyFigure } from "@/components/ui/standard/KeyFigure";
import { captureTaskPageReturn, restoreTaskPageReturn, type TaskPageReturn } from "@/components/ui/standard/TaskPage";
import { useHas } from "@/lib/access/useAccess";
import { useWriterLive, writerAttentionText, type WritingCard } from "@/lib/studioWriter/client";
import { POST_GOALS, type CardStep } from "@/lib/studioWriter/core";
import { PlusButton, Status, StudioEmpty, dateText, useStudio } from "../StudioWorkspace";
import { CARDS, WriterViewSwitch, countText, useLoad } from "./common";
import { NewCard } from "./NewCard";
import { StudioCard, StudioGrid, StudioSetupLine, WordsArt, useStudioAccount, type StudioAccount } from "./pieces";
import { NoWords } from "./writerBrief";
import "./writer.css";
import { useMarketingClient } from '@/lib/marketingClients';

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

/** The one thing to do next on a card, for the person looking at it. */
export function writerNextStep(card: Pick<WritingCard, "step" | "content_id">, can: { make: boolean; approve: boolean }, text: (a: string, e: string) => string): string {
  if (card.step === "brief" && can.make) return text("أكمل الموجز", "Finish the brief");
  if (card.step === "writing") return text("تابع الكتابة", "Follow the writing");
  if (card.step === "words" && (can.make || can.approve)) return text("راجع الكلمات", "Review the words");
  if (card.step === "approved" && !card.content_id && can.make) return text("أرسلها إلى المحتوى", "Send to production");
  return text("افتح البطاقة", "Open the card");
}

/**
 * The writer's home: what is missing before it can write, and every card. A brief
 * picks an approved profile, and the profile writes the card; a person approves the
 * words. Nothing waits on a request: the list follows the rows through Realtime.
 */
export function WriterHome() {
  const s = useStudio();
  const api = useWriterApi();
  const canMake = useHas("marketing", "studio.make");
  const setup = useLoad(() => api.setup());
  const { clientId } = useMarketingClient();
  const cards = useLoad(() => api.cards(clientId), [clientId]);
  const account = useStudioAccount();
  useWriterLive(["mos_writing_cards"], () => void cards.reload());
  const [creating, setCreating] = useState(false);
  const cameFrom = useRef<TaskPageReturn | null>(null);
  const create = () => { cameFrom.current = captureTaskPageReturn(); setCreating(true); };
  // Closing New card puts the person back on the button, and the place, they opened it from.
  useEffect(() => { if (!creating && cameFrom.current) { restoreTaskPageReturn(cameFrom.current); cameFrom.current = null; } }, [creating]);
  // The status boxes filter at once; none on shows every card (P8.2, P13.S3.4).
  const [on, setOn] = useState<CardStep[]>([]);
  const view = useMemo(() => writerCardsView(cards.data, on, canMake), [cards.data, on, canMake]);
  const list = view.list;
  // With the last card gone the boxes are not drawn: forget the status, so they come back off with the next card.
  const noCards = cards.data?.length === 0;
  useEffect(() => { if (noCards) setOn((current) => (current.length ? [] : current)); }, [noCards]);
  const counts = (step: CardStep) => (cards.data ?? []).filter((c) => c.step === step).length;
  const total = cards.data?.length ?? 0;
  const steps = setup.data ? [
    { done: setup.data.brand_named, text: s.text("اكتب اسم الشركة وهويتها", "Set the company's name and brand"), to: "/m/studio/brand" },
    { done: setup.data.projects_with_facts > 0, text: s.text("أضف مشروعاً واحداً بمعلوماته", "Add one project with its facts"), to: "/model/all_projects" },
    { done: setup.data.approved_profiles > 0, text: s.text("اعتمد ملف كتابة واحداً", "Approve one writing profile"), to: "/m/studio/profiles" },
  ] : [];
  if (creating && canMake) return <NewCard account={account} defaultProfile={setup.data?.default_profile_id ?? null} onClose={() => setCreating(false)} />;
  return (
    <div className="wr-page">
      <MarketingPageHead title={s.text("الكاتب", "The writer")} views={<WriterViewSwitch />}
        help={<p>{s.text("اختر الهدف والملف، ويكتب الملف كلمات التصميم والكابشن من معلومات المشروع.", "Pick the goal and a profile, and the profile writes the design's words and the caption from the project's facts.")}</p>}
        // With no cards «بطاقة جديدة» is the empty state's one button, so the head leaves it out (P1.2).
        primary={canMake && !noCards ? { label: s.text("بطاقة جديدة", "New card"), onClick: create } : undefined} />
      <MarketingReadFeedback reads={[setup, cards]} />
      {setup.data && !setup.data.enabled && (
        <div className="app-notice" role="status"><Info size={17} aria-hidden="true" /><span>{s.text("الكاتب غير مفعّل لهذه الشركة بعد. يفعّله مسؤول الذكاء الاصطناعي من الإعدادات. يمكنك تجهيز الهوية والملفات الآن.", "The writer is not switched on for this company yet. An AI manager switches it on in Settings. You can prepare the brand and the profiles now.")}</span></div>
      )}
      <StudioSetupLine label={s.text("قبل أن يبدأ الكاتب", "Before the writer starts")} steps={steps} />
      {total > 0 && (
        <div className="standard-key-figures wr-figures" role="group" aria-label={s.text("حالة البطاقات", "The cards' status")}>
          {(["words", "writing", "brief", "approved"] as CardStep[]).map((k) => (
            <KeyFigure key={k} label={stepLabel(k, s.text)} value={counts(k)} selected={on.includes(k)} onSelect={() => setOn(on.includes(k) ? on.filter((x) => x !== k) : [...on, k])} />
          ))}
        </div>
      )}
      {view.filtering && (
        <div className="wr-count">
          <span role="status">{s.text(`${list.length ? countText(list.length, CARDS, true) : "0"} من ${total}`, `${list.length} of ${countText(total, CARDS, false)}`)}</span>
          <Button tone="quiet" onClick={() => setOn([])}>{s.text("مسح التصفية", "Clear the filter")}</Button>
        </div>
      )}
      {cards.data && !list.length && (view.filtering
        ? <p className="wr-line">{s.text("لا بطاقات بهذه الحالة.", "No cards with this status.")}</p>
        : <StudioEmpty title={s.text("لا بطاقات هنا", "No cards here")} description={s.text("البطاقة منشور واحد: مشروع وهدف وملف كتابة.", "A card is one post: a project, a goal and a writing profile.")}
          action={view.offerNew ? <PlusButton onClick={create}>{s.text("بطاقة جديدة", "New card")}</PlusButton> : undefined} />)}
      {list.length > 0 && <StudioGrid label={s.text("البطاقات", "Cards")}>{list.map((c) => <CardTile key={c.id} card={c} account={account} />)}</StudioGrid>}
    </div>
  );
}

function CardTile({ card: c, account }: { card: WritingCard; account: StudioAccount }) {
  const s = useStudio();
  const make = useHas("marketing", "studio.make"), approve = useHas("marketing", "studio.approve");
  const goal = POST_GOALS.find((g) => g.key === c.brief.goals?.[0]);
  const Forward = s.ar ? ChevronLeft : ChevronRight;
  return (
    <Link className="wr-card" to={`/m/studio/cards/${c.id}`}>
      <StudioCard title={s.projectName(c.project_id)} tools={<Status tone={STEP_TONE[c.step]}>{stepLabel(c.step, s.text)}</Status>}
        foot={<span className="wr-card__next">{c.step === "writing" && <Sparkles className="app-spin" aria-hidden="true" />}{writerNextStep(c, { make, approve }, s.text)}<Forward aria-hidden="true" /></span>}>
        <div className="wr-card__post">
          {c.draft ? <WordsArt format="1.91:1" headline={c.draft.headline} subline={c.draft.sub} lines={c.draft.benefits} color={account.color} /> : <NoWords />}
          {c.draft?.caption && <p className="wr-card__caption" dir="auto">{c.draft.caption}</p>}
        </div>
        <div className="wr-card__facts">
          <span>{c.purpose === "paid" ? s.text("إعلان", "Paid ad") : s.text("منشور", "Organic post")}</span>
          <span>{goal ? (s.ar ? goal.label_ar : goal.label_en) : s.text("بطاقة بلا هدف", "A card with no goal")}</span>
          <span>{dateText(c.updated_at, s.ar)}</span>
        </div>
        {c.attention && <p className="wr-warn">{writerAttentionText(c.attention, s.ar)}</p>}
      </StudioCard>
    </Link>
  );
}
