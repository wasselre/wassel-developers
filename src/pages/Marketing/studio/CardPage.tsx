import { useMarketingAction as useAct } from '../MarketingFeedback';
import { useMarketingDraft } from '../MarketingFeedback';
import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingButton, MarketingSaveBar } from '../StandardControls';
import { MarketingPageHead } from '../MarketingPageHead';
import { useEffect, useMemo, useState, useRef } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, Sparkles } from "lucide-react";
import { FailureBanner } from "@/components/ui/standard/FailureBanner";
import { StandardLink } from "@/components/ui/standard/Link";
import { SelectField } from "@/components/ui/standard/SelectField";
import { StepBar } from "@/components/ui/standard/StageBar";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { useHas } from "@/lib/access/useAccess";
import { approved, openTask } from "@/lib/marketingOS/app";
import { useWriterLive, writerAttentionText, type ProfileRow, type WritingCard } from "@/lib/studioWriter/client";
import { cleanBrief, profilePiecesToLines, type BrandCta, type CardBrief, type CardDraft, type PostGoal } from "@/lib/studioWriter/core";
import { resolveBrand } from "@/lib/studioWriter/core";
import { Status, StudioEmpty, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { useLoad } from "./common";
import { readUnsavedBrief, type UnsavedBrief } from "./NewCardSave";
import { StudioCard, StudioColumns, StudioFacts, useStudioAccount, type StudioAccount } from "./pieces";
import { typedDir } from "./typedDir";
import { BriefFields, BriefPhone, Said, WriterPhone } from "./writerBrief";
import "./writer.css";

/** Where a card is on its way: brief, writing, review, approved, sent. */
export const cardStage = (card: Pick<WritingCard, "step" | "content_id">): number =>
  (card.step === "approved" && card.content_id ? 4 : { brief: 0, writing: 1, words: 2, approved: 3 }[card.step]);

/**
 * One card, from its brief to approved words. The writing is a job: pressing Write
 * moves the card to 'writing' and this page follows the row until the words arrive.
 * Each editor stays mounted for its record so an intermediate acknowledgement cannot erase a pending action.
 * The scoped drafts still compare fresh server versions when the record changes.
 */
export function CardPage() {
  const s = useStudio();
  const api = useWriterApi();
  const { cardId = "" } = useParams();
  const location = useLocation();
  const nav = useNavigate();
  const card = useLoad(() => api.card(cardId), [cardId]);
  const profiles = useLoad(() => api.profiles());
  const brand = useLoad(async () => resolveBrand(await api.brand(), await api.company()));
  const account = useStudioAccount();
  useWriterLive(["mos_writing_cards", "mos_writing_jobs"], () => void card.reload());
  const unsaved = useMemo(() => readUnsavedBrief(location.state), [location.state]);
  const c = card.data;
  return (
    <div className="wr-page">
      <div className="wr-head">
        <Link className="app-back wr-back" to="/m/studio" aria-label={s.text("كل البطاقات", "All cards")} title={s.text("كل البطاقات", "All cards")}>
          {s.ar ? <ArrowRight size={20} aria-hidden="true" /> : <ArrowLeft size={20} aria-hidden="true" />}
        </Link>
        <div className="wr-head__top">
          <MarketingPageHead title={s.text("بطاقة كتابة", "Writing card")} views={c && (
            <div className="wr-stages">
              <StepBar label={s.text("مراحل البطاقة", "The card's stages")} current={cardStage(c)} steps={[
                s.text("الموجز", "Brief"), s.text("الكتابة", "Writing"), s.text("المراجعة", "Review"), s.text("معتمدة", "Approved"), s.text("أُرسلت", "Sent"),
              ]} />
            </div>
          )} />
        </div>
        {c && (
          <Link className="standard-button standard-button--secondary wr-project" to={`/model/all_projects/${c.project_id}`}>
            <span className="standard-button__content"><bdi>{s.projectName(c.project_id)}</bdi><ArrowUpRight size={20} aria-hidden="true" /></span>
          </Link>
        )}
      </div>
      <MarketingReadFeedback reads={[card, profiles, brand]} />
      {c && (
        <>
          {c.attention && <div className="wr-issue wr-issue--error" role="alert"><AlertCircle aria-hidden="true" /><span>{writerAttentionText(c.attention, s.ar)}</span></div>}
          {c.step === "brief" && <BriefForm key={c.id} card={c} account={account} profiles={profiles.data ?? []} ready={Boolean(profiles.data)} goals={brand.data?.goals ?? []} ctas={brand.data?.ctas ?? []}
            unsaved={unsaved} onUnsavedKept={() => nav(`${location.pathname}${location.search}`, { replace: true, state: null })} onChange={() => void card.reload()} />}
          {c.step === "writing" && <WritingView card={c} account={account} profiles={profiles.data ?? []} goals={brand.data?.goals ?? []} />}
          {(c.step === "words" || c.step === "approved") && c.draft && <WordsView key={c.id} card={c} draft={c.draft} account={account} onChange={() => void card.reload()} />}
        </>
      )}
      {!c && !card.loading && !card.error && !card.denied && <StudioEmpty title={s.text("البطاقة غير متاحة", "Card unavailable")} description={s.text("قد تكون مؤرشفة.", "It may be archived.")} />}
    </div>
  );
}

function BriefForm({ card, account, profiles, ready, goals, ctas, unsaved, onUnsavedKept, onChange }: {
  card: WritingCard; account: StudioAccount; profiles: ProfileRow[]; ready: boolean; goals: PostGoal[]; ctas: BrandCta[];
  /** What was typed in New card when its second save failed: it becomes this card's draft, once. */
  unsaved: UnsavedBrief | null; onUnsavedKept: () => void; onChange: () => void;
}) {
  const s = useStudio();
  const api = useWriterApi();
  const canMake = useHas("marketing", "studio.make");
  const { busy, bind, feedback, notice } = useAct();
  const [brief, setBrief, clearBrief] = useMarketingDraft<CardBrief>(`writing-card-brief:${card.id}`, cleanBrief(card.brief), { ready: true, canEdit: canMake, version: card.updated_at, clean: cleanBrief });
  const [purpose, setPurpose, clearPurpose] = useMarketingDraft(`writing-card-purpose:${card.id}`, card.purpose, { ready: true, canEdit: canMake, version: card.updated_at, clean: (value) => value === 'organic' ? 'organic' as const : 'paid' as const });
  const [notSaved, setNotSaved] = useState(false);
  const handed = useRef<UnsavedBrief | null>(null);
  useEffect(() => {
    if (!unsaved || !canMake || handed.current === unsaved) return;
    handed.current = unsaved;
    setBrief(cleanBrief(unsaved.brief, cleanBrief(card.brief))); setPurpose(unsaved.purpose); setNotSaved(true);
    onUnsavedKept();
  });
  const usable = profiles.filter((p) => p.status === "approved");
  const ids = usable.map((p) => p.id);
  const versions = useLoad(async () => (ids.length ? api.currentVersions(ids) : []), [ids.join()]);
  const set = (patch: Partial<CardBrief>) => setBrief((b) => ({ ...b, ...patch }));
  const acknowledgedBrief = useRef('');
  const save = bind("studio/CardPage.tsx:7486", async () => { await api.act("card_brief", { card_id: card.id, brief, purpose }); clearBrief(brief); clearPurpose(purpose); setNotSaved(false); acknowledgedBrief.current = JSON.stringify([brief, purpose]); onChange(); }, s.text("حُفظ الموجز.", "Brief saved."), Boolean(busy));
  const write = bind('write-card', async () => {
    const fingerprint = JSON.stringify([brief, purpose]);
    if (acknowledgedBrief.current !== fingerprint) {
      await api.act('card_brief', { card_id: card.id, brief, purpose });
      acknowledgedBrief.current = fingerprint; clearBrief(brief); clearPurpose(purpose); setNotSaved(false);
    }
    await api.act('card_write', { card_id: card.id }); onChange();
  }, undefined, busy || !canMake || !brief.goals.length || !brief.writing_profile_id);
  const missing = !brief.goals.length && !brief.writing_profile_id ? s.text("اختر هدفاً وملف كتابة أولاً.", "Choose a goal and a writing profile first.")
    : !brief.goals.length ? s.text("اختر هدفاً أولاً.", "Choose a goal first.") : !brief.writing_profile_id ? s.text("اختر ملف كتابة أولاً.", "Choose a writing profile first.") : undefined;

  return (
    <>
      <Said>{feedback ?? (notSaved && <FailureBanner attempt={1} onClose={() => setNotSaved(false)} onRetry={async () => { if (!await save()) throw new Error('brief_refused'); }}
        message={s.text("أُنشئت البطاقة، لكن موجزها لم يُحفظ. ما كتبته ما زال هنا.", "The card was made, but its brief was not saved. What you typed is still here.")} />)}{notice}</Said>
      {!canMake && <p className="wr-quiet">{s.text("يمكنك قراءة الموجز. يكمله من يملك صلاحية إعداد البطاقات.", "You can read this brief. Someone who can make cards completes it.")}</p>}
      <StudioColumns stickySide className={canMake ? undefined : "wr-locked"}
        main={<BriefFields brief={brief} purpose={purpose} set={set} setPurpose={setPurpose} goals={goals} ctas={ctas} profiles={usable} versions={versions.data ?? []} ready={ready} disabled={!canMake || busy} />}
        side={<BriefPhone account={account} brief={brief} purpose={purpose} profiles={usable} versions={versions.data} versionsFailed={Boolean(versions.error)} />} />
      {canMake && (
        <div className="wr-bar">
          <MarketingSaveBar>
            <MarketingButton className="app-btn primary" disabledReason={busy ? undefined : missing} onClick={() => void write()} busy={Boolean(busy)}>{s.text("اكتب", "Write")}</MarketingButton>
            <MarketingButton className="app-btn" disabled={busy} onClick={save} busy={Boolean(busy)}>{s.text("حفظ", "Save")}</MarketingButton>
          </MarketingSaveBar>
        </div>
      )}
    </>
  );
}

/** While the profile writes: what it writes from, and any words that are being replaced. */
function WritingView({ card, account, profiles, goals }: { card: WritingCard; account: StudioAccount; profiles: ProfileRow[]; goals: PostGoal[] }) {
  const s = useStudio();
  const profile = profiles.find((p) => p.id === card.brief.writing_profile_id);
  const goalNames = card.brief.goals.map((key) => goals.find((goal) => goal.key === key)).flatMap((goal) => (goal ? [s.ar ? goal.label_ar : goal.label_en] : []));
  const facts = [
    { label: s.text("النوع", "Kind"), value: card.purpose === "paid" ? s.text("إعلان مدفوع", "Paid ad") : s.text("منشور عضوي", "Organic post") },
    { label: s.text("الأهداف", "Goals"), value: goalNames.join(s.text("، ", ", ")) },
    { label: s.text("ملف الكتابة", "Writing profile"), value: profile && (s.ar ? profile.name_ar : profile.name_en) },
    { label: s.text("الدعوة إلى الإجراء", "Call to action"), value: card.brief.cta },
    { label: s.text("التركيز", "Focus"), value: card.brief.focus },
    { label: s.text("ملاحظة للكاتب", "A note for the writer"), value: card.brief.writer_note },
  ].filter((fact) => fact.value);
  return (
    <StudioColumns
      main={<>
        <section className="st-card" role="status">
          <div className="wr-working">
            <Sparkles className="app-spin" aria-hidden="true" />
            <div>
              <strong>{s.text("يكتب الملف الآن", "The profile is writing now")}</strong>
              <p className="wr-quiet">{s.text("يمكنك مغادرة الصفحة؛ ستجد الكلمات هنا عند انتهائها.", "You can leave this page; the words will be here when they are done.")}</p>
            </div>
          </div>
        </section>
        <StudioCard level={2} title={s.text("الموجز", "The brief")}><StudioFacts items={facts} /></StudioCard>
      </>}
      side={<WriterPhone account={account} purpose={card.purpose} cta={card.brief.cta} words={card.draft ?? {}} label={s.text("كيف سيظهر المنشور", "How the post will look")}
        note={card.draft ? s.text("هذه الكلمات السابقة، وتُستبدل عند انتهاء الكتابة.", "These are the earlier words. New ones replace them when the writing is done.") : s.text("تظهر الكلمات هنا عند انتهاء الكتابة.", "The words appear here when the writing is done.")} />} />
  );
}

function WordsView({ card, draft, account, onChange }: { card: WritingCard; draft: CardDraft; account: StudioAccount; onChange: () => void }) {
  const s = useStudio();
  const api = useWriterApi();
  const nav = useNavigate();
  const phone = useNarrowScreen();
  const canMake = useHas("marketing", "studio.make");
  const canApprove = useHas("marketing", "studio.approve");
  const { busy, bind, feedback, notice } = useAct();
  const editable = card.step === 'words' && canMake;
  const [pieces, setPieces, clearPieces] = useMarketingDraft(`writing-card-words:${card.id}`, draft.pieces, { ready: true, canEdit: editable, version: card.updated_at, clean: (value) => {
    const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return Object.fromEntries(draft.profile.pieces.map((piece) => { const v = row[piece.key]; return [piece.key, typeof v === 'string' ? v : Array.isArray(v) ? v.filter((line): line is string => typeof line === 'string') : draft.pieces[piece.key] ?? '']; }));
  } });
  const [caption, setCaption, clearCaption] = useMarketingDraft(`writing-card-caption:${card.id}`, draft.caption, { ready: true, canEdit: editable, version: card.updated_at, clean: (value) => typeof value === 'string' ? value : draft.caption });
  const [note, setNote, clearNote] = useMarketingDraft(`writing-card-rewrite:${card.id}`, '', { ready: true, canEdit: canMake, version: card.updated_at, clean: (value) => typeof value === 'string' ? value.slice(0, 600) : '' });
  const [content, setContent] = useState('');
  const [acknowledgedWords, setAcknowledgedWords] = useState<string | null>(null);
  const dirty = JSON.stringify([caption, pieces]) !== (acknowledgedWords ?? JSON.stringify([draft.caption, draft.pieces]));
  const lines = useMemo(() => profilePiecesToLines(draft.profile.pieces, pieces), [draft.profile.pieces, pieces]);
  const openContent = s.data.content.filter((c) => c.project_id === card.project_id && !approved(c, s.data.tasks) && openTask(c, s.data.tasks));
  const errors = draft.issues.filter((i) => i.severity === "error"), warnings = draft.issues.filter((i) => i.severity === "warning");
  const approve = bind("studio/CardPage.tsx:13344", async () => { await api.act("card_approve", { card_id: card.id }); onChange(); }, s.text("اعتُمدت الكلمات.", "Words approved."), Boolean(busy || dirty));
  const send = bind("studio/CardPage.tsx:14704", async () => { await api.act("card_send", { card_id: card.id, content_id: content }); onChange(); nav(`/m/content/${content}`); }, undefined, Boolean(busy || !content || !openContent.some((item) => item.id === content)));
  const canSend = card.step === "approved" && !card.content_id && openContent.length > 0 && canMake;
  // The page's one main button: in its card on a computer, in the bottom bar on a phone (P13.S9.2).
  const main = card.step === "words" && canApprove
    ? <MarketingButton className="app-btn primary" disabledReason={!busy && dirty ? s.text("احفظ التعديل أولاً.", "Save the edit first.") : undefined} onClick={approve} busy={Boolean(busy)}>{s.text("اعتماد الكلمات", "Approve the words")}</MarketingButton>
    : canSend
      ? <MarketingButton className="app-btn primary" disabledReason={!busy && !openContent.some((item) => item.id === content) ? s.text("اختر المحتوى أولاً.", "Choose the content first.") : undefined} onClick={send} busy={Boolean(busy)}>{s.text("أرسل الكلمات", "Send the words")}</MarketingButton>
      : null;
  return (
    // A message sits above the columns: inside the grid it would take a column and push the words across.
    <><Said>{feedback}{notice}</Said>
    <StudioColumns stickySide
      main={<>
        <StudioCard className={editable ? undefined : "wr-locked"} level={2} title={s.text("الكلمات", "The words")} tools={<span className="wr-quiet">{s.ar ? draft.profile.name_ar : draft.profile.name_en} · v{draft.profile.version}</span>}>
          {draft.profile.pieces.map((p) => {
            const label = s.ar ? p.label_ar || p.label_en : p.label_en;
            const v = pieces[p.key];
            return (
              <Field key={p.key} full label={label}>
                {p.count_max > 1
                  ? <textarea dir={typedDir(Array.isArray(v) ? v.join("\n") : String(v ?? ""))} rows={Math.max(2, Array.isArray(v) ? v.length : 2)} readOnly={!editable || busy} value={Array.isArray(v) ? v.join("\n") : String(v ?? "")} onChange={(e) => setPieces({ ...pieces, [p.key]: e.target.value.split("\n") })} />
                  : <input dir={typedDir(String(v ?? ""))} readOnly={!editable || busy} value={String(v ?? "")} onChange={(e) => setPieces({ ...pieces, [p.key]: e.target.value })} />}
              </Field>
            );
          })}
          <Field full label={s.text("الكابشن", "Caption")}>
            <textarea dir={typedDir(caption)} rows={5} readOnly={!editable || busy} value={caption} onChange={(e) => setCaption(e.target.value)} />
          </Field>
          {editable && dirty && (
            <div><MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/CardPage.tsx:10365", async () => { await api.act("card_words", { card_id: card.id, pieces, caption }); clearPieces(pieces); clearCaption(caption); setAcknowledgedWords(JSON.stringify([caption, pieces])); onChange(); }, s.text("حُفظ التعديل.", "Edit saved."), Boolean(busy))} busy={Boolean(busy)}>{s.text("حفظ التعديل", "Save the edit")}</MarketingButton></div>
          )}
          {draft.edited && <p className="wr-quiet">{s.text("عُدلت الكلمات بعد الكاتب؛ الفحص أدناه كان على النص الأصلي.", "The words were edited after the writer; the checks below ran on the original.")}</p>}
        </StudioCard>
        <div className="wr-two">
          <StudioCard level={2} title={s.text("الفحص", "The checks")}>
            {!draft.issues.length && <div><Status tone="success">{s.text("لا ملاحظات", "No issues found")}</Status></div>}
            {errors.map((i, k) => <div key={k} className="wr-issue wr-issue--error"><AlertCircle aria-hidden="true" /><span>{s.ar ? i.message_ar : i.message_en}</span></div>)}
            {warnings.map((i, k) => <div key={k} className="wr-issue"><span>{s.ar ? i.message_ar : i.message_en}</span></div>)}
            {(draft.gap || draft.gap_ar) && <div className="wr-issue"><span>{s.ar ? draft.gap_ar || draft.gap : draft.gap}</span></div>}
            <details className="wr-read">
              <summary>{s.text("ما اطّلع عليه الكاتب", "What the writer read")}<ChevronDown aria-hidden="true" /></summary>
              {draft.shown.length ? draft.shown.map((x) => <p key={x.id} dir="auto">{x.text}</p>) : <p className="wr-quiet">{s.text("لا أمثلة: هذا ملف جاهز بلا منشورات.", "No examples: this is a starter profile with no posts.")}</p>}
            </details>
          </StudioCard>
          {card.step === "words" && (
            <StudioCard level={2} title={s.text("القرار", "The decision")} foot={phone ? undefined : main}>
              {canMake && (
                <>
                  <Field full label={s.text("ما الذي تريد تغييره؟", "What do you want changed?")}><textarea dir={typedDir(note)} disabled={busy} rows={2} value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} /></Field>
                  <div><MarketingButton className="app-btn" disabledReason={!busy && !note.trim() ? s.text("اكتب ما تريد تغييره أولاً.", "Say what to change first.") : undefined} onClick={bind("studio/CardPage.tsx:12982", async () => { await api.act("card_write", { card_id: card.id, rewrite_note: note }); clearNote(''); onChange(); }, undefined, Boolean(busy || !note.trim()))} busy={Boolean(busy)}>{s.text("أعد الكتابة", "Write it again")}</MarketingButton></div>
                </>
              )}
              {!canApprove && <p className="wr-quiet">{s.text("يعتمدها من يملك صلاحية اعتماد الكتابة.", "Someone who can approve writing approves these.")}</p>}
            </StudioCard>
          )}
          {card.step === "approved" && (
            <StudioCard level={2} title={s.text("إلى المحتوى", "To production")} foot={<>
              {!phone && main}
              {canApprove && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/CardPage.tsx:15185", async () => { await api.act("card_reopen", { card_id: card.id }); onChange(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("إعادة فتح", "Reopen")}</MarketingButton>}
            </>}>
              {card.content_id
                ? <p><StandardLink tap to={`/m/content/${card.content_id}`}>{s.text("أُرسلت إلى المحتوى", "Sent to production")}</StandardLink></p>
                : canSend ? (
                  <SelectField label={s.text("المحتوى", "Content")} value={content} onChange={setContent} options={[
                    { value: "", label: s.text("اختر محتوى مفتوحاً", "Choose open content") }, ...openContent.map((c) => ({ value: c.id, label: `${c.ref} · ${c.title}` })),
                  ]} />
                ) : <p className="wr-quiet">{s.text("لا محتوى مفتوحاً لهذا المشروع.", "There is no open content for this project.")}</p>}
            </StudioCard>
          )}
        </div>
      </>}
      side={<WriterPhone account={account} purpose={card.purpose} cta={card.brief.cta} words={{ ...lines, caption }} label={s.text("معاينة النص", "Text preview")}
        note={s.text("هذه المعاينة تعرض الكلمات فقط، وليست التصميم النهائي.", "This preview shows the words only, not the finished design.")} />} />
    {phone && main && <MarketingSaveBar>{main}</MarketingSaveBar>}
    </>
  );
}
