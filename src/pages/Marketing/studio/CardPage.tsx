import { useMarketingAction as useAct } from '../MarketingFeedback';
import { useMarketingDraft } from '../MarketingFeedback';
import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingButton } from '../StandardControls';
import { MarketingPageTitle } from '../StandardControls';
import { useMemo, useState, useRef } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { approved, openTask } from "@/lib/marketingOS/app";
import { useWriterLive, writerAttentionText, type ProfileRow, type WritingCard } from "@/lib/studioWriter/client";
import { cleanBrief, profilePiecesToLines, type BrandCta, type CardBrief, type CardDraft, type PostGoal } from "@/lib/studioWriter/core";
import { resolveBrand } from "@/lib/studioWriter/core";
import { ProjectChip, Status, StudioEmpty, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { useLoad } from "./common";
import { stepLabel } from "./WriterHome";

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
  const card = useLoad(() => api.card(cardId), [cardId]);
  const profiles = useLoad(() => api.profiles());
  const brand = useLoad(async () => resolveBrand(await api.brand(), await api.company()));
  useWriterLive(["mos_writing_cards", "mos_writing_jobs"], () => void card.reload());
  const c = card.data;
  return (
    <>
      <Link className="app-back" to="/m/studio">
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {s.text("كل البطاقات", "All cards")}
      </Link>
      {!c && <MarketingPageTitle>{s.text("بطاقة كتابة", "Writing card")}</MarketingPageTitle>}
      <MarketingReadFeedback reads={[card, profiles, brand]} />
      {c && (
        <>
          <div className="app-section-head">
            <MarketingPageTitle>{s.text("بطاقة كتابة", "Writing card")}</MarketingPageTitle>
            <div>
              <Status tone={c.step === "approved" ? "success" : "attention"}>{stepLabel(c.step, s.text)}</Status>
              <div style={{ marginTop: 8 }}><ProjectChip id={c.project_id} /></div>
            </div>
          </div>
          {c.attention && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{writerAttentionText(c.attention, s.ar)}</span></div>}
          {c.step === "brief" && <BriefForm key={c.id} card={c} profiles={profiles.data ?? []} goals={brand.data?.goals ?? []} ctas={brand.data?.ctas ?? []} onChange={() => void card.reload()} />}
          {c.step === "writing" && (
            <section className="app-card sec-working" role="status">
              <Sparkles size={22} className="app-spin" />
              <div>
                <strong>{s.text("يكتب الملف الآن", "The profile is writing now")}</strong>
                <p className="app-muted">{s.text("يمكنك مغادرة الصفحة؛ ستجد الكلمات هنا عند انتهائها.", "You can leave this page; the words will be here when they are done.")}</p>
              </div>
            </section>
          )}
          {(c.step === "words" || c.step === "approved") && c.draft && <WordsView key={c.id} card={c} draft={c.draft} onChange={() => void card.reload()} />}
        </>
      )}
      {!c && !card.loading && !card.error && !card.denied && <StudioEmpty title={s.text("البطاقة غير متاحة", "Card unavailable")} description={s.text("قد تكون مؤرشفة.", "It may be archived.")} />}
    </>
  );
}

function BriefForm({ card, profiles, goals, ctas, onChange }: { card: WritingCard; profiles: ProfileRow[]; goals: PostGoal[]; ctas: BrandCta[]; onChange: () => void }) {
  const s = useStudio();
  const api = useWriterApi();
  const canMake = useHas("marketing", "studio.make");
  const { busy, bind, feedback, notice } = useAct();
  const [brief, setBrief, clearBrief] = useMarketingDraft<CardBrief>(`writing-card-brief:${card.id}`, cleanBrief(card.brief), { ready: true, canEdit: canMake, version: card.updated_at, clean: cleanBrief });
  const [purpose, setPurpose, clearPurpose] = useMarketingDraft(`writing-card-purpose:${card.id}`, card.purpose, { ready: true, canEdit: canMake, version: card.updated_at, clean: (value) => value === 'organic' ? 'organic' as const : 'paid' as const });
  const usable = profiles.filter((p) => p.status === "approved");
  const set = (patch: Partial<CardBrief>) => setBrief((b) => ({ ...b, ...patch }));
  const acknowledgedBrief = useRef('');
  const write = bind('write-card', async () => {
    const fingerprint = JSON.stringify([brief, purpose]);
    if (acknowledgedBrief.current !== fingerprint) {
      await api.act('card_brief', { card_id: card.id, brief, purpose });
      acknowledgedBrief.current = fingerprint; clearBrief(brief); clearPurpose(purpose);
    }
    await api.act('card_write', { card_id: card.id }); onChange();
  }, undefined, busy || !canMake || !brief.goals.length || !brief.writing_profile_id);

  return (
    <section className="app-card">{feedback}{notice}
      <h3 className="app-panel-title">{s.text("الموجز", "The brief")}</h3>
      <fieldset className="marketing-form-fields" disabled={!canMake || busy}>
      <div className="app-fields">
        <div className="marketing-standard-field full"><MultiSelectField label={s.text('الأهداف (الأول يتقدم)', 'Goals (the first leads)')} value={brief.goals} options={goals.map((goal) => ({ value: goal.key, label: s.ar ? goal.label_ar : goal.label_en }))} onChange={(selected) => set({ goals: selected as CardBrief['goals'] })} /></div>
        <Field full label={s.text("ملف الكتابة", "Writing profile")}>
          <select value={brief.writing_profile_id ?? ""} onChange={(e) => set({ writing_profile_id: e.target.value || null })}>
            <option value="">{s.text("اختر ملفاً معتمداً", "Choose an approved profile")}</option>
            {usable.map((p) => <option key={p.id} value={p.id}>{p.profile_no} · {s.ar ? p.name_ar : p.name_en}</option>)}
          </select>
        </Field>
        <Field label={s.text("النوع", "Kind")}>
          <select value={purpose} onChange={(e) => setPurpose(e.target.value as "paid" | "organic")}>
            <option value="paid">{s.text("إعلان مدفوع", "Paid ad")}</option>
            <option value="organic">{s.text("منشور عضوي", "Organic post")}</option>
          </select>
        </Field>
        <Field label={s.text("الدعوة إلى الإجراء", "Call to action")}>
          <select value={brief.cta ?? ""} onChange={(e) => set({ cta: e.target.value || null })}>
            <option value="">{s.text("بلا دعوة", "None")}</option>
            {brief.cta && !ctas.some((c) => (c.ar || c.en) === brief.cta) && <option value={brief.cta}>{brief.cta}</option>}
            {ctas.map((c) => <option key={c.ar || c.en} value={c.ar || c.en}>{s.ar ? c.ar || c.en : c.en || c.ar}</option>)}
          </select>
        </Field>
        <Field full label={s.text("التركيز (اختياري)", "Focus (optional)")}>
          <input value={brief.focus ?? ""} maxLength={600} onChange={(e) => set({ focus: e.target.value || null })} />
        </Field>
        <Field full label={s.text("ملاحظة للكاتب (اختياري)", "A note for the writer (optional)")}>
          <textarea rows={2} value={brief.writer_note ?? ""} maxLength={600} onChange={(e) => set({ writer_note: e.target.value || null })} />
        </Field>
      </div>
      {!usable.length && <p className="app-muted">{s.text("لا يوجد ملف معتمد بعد. اعتمد ملفاً من «ملفات الكتابة».", "There is no approved profile yet. Approve one in Writing profiles.")}</p>}
      {canMake && (
        <div className="app-meta-row">
          <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/CardPage.tsx:7486", async () => { await api.act("card_brief", { card_id: card.id, brief, purpose }); clearBrief(brief); clearPurpose(purpose); acknowledgedBrief.current = JSON.stringify([brief, purpose]); onChange(); }, s.text("حُفظ الموجز.", "Brief saved."), Boolean(busy))} busy={Boolean(busy)}>{s.text("حفظ", "Save")}</MarketingButton>
          <MarketingButton className="app-btn primary" disabled={busy || !brief.goals.length || !brief.writing_profile_id} onClick={() => void write()} busy={Boolean(busy)}>{s.text("اكتب", "Write")}</MarketingButton>
        </div>
      )}
      </fieldset>
    </section>
  );
}

function WordsView({ card, draft, onChange }: { card: WritingCard; draft: CardDraft; onChange: () => void }) {
  const s = useStudio();
  const api = useWriterApi();
  const nav = useNavigate();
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
  return (
    <div className="sec-two">{feedback}{notice}
      <section className="app-card">
        <div className="app-card-top">
          <h3 className="app-panel-title">{s.text("الكلمات", "The words")}</h3>
          <span className="app-muted">{s.ar ? draft.profile.name_ar : draft.profile.name_en} · v{draft.profile.version}</span>
        </div>
        {draft.profile.pieces.map((p) => {
          const label = s.ar ? p.label_ar || p.label_en : p.label_en;
          const v = pieces[p.key];
          return (
            <Field key={p.key} full label={label}>
              {p.count_max > 1
                ? <textarea rows={Math.max(2, Array.isArray(v) ? v.length : 2)} readOnly={!editable || busy} value={Array.isArray(v) ? v.join("\n") : String(v ?? "")} onChange={(e) => setPieces({ ...pieces, [p.key]: e.target.value.split("\n") })} />
                : <input readOnly={!editable || busy} value={String(v ?? "")} onChange={(e) => setPieces({ ...pieces, [p.key]: e.target.value })} />}
            </Field>
          );
        })}
        <Field full label={s.text("الكابشن", "Caption")}>
          <textarea rows={7} readOnly={!editable || busy} value={caption} onChange={(e) => setCaption(e.target.value)} />
        </Field>
        {editable && dirty && (
          <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/CardPage.tsx:10365", async () => { await api.act("card_words", { card_id: card.id, pieces, caption }); clearPieces(pieces); clearCaption(caption); setAcknowledgedWords(JSON.stringify([caption, pieces])); onChange(); }, s.text("حُفظ التعديل.", "Edit saved."), Boolean(busy))} busy={Boolean(busy)}>{s.text("حفظ التعديل", "Save the edit")}</MarketingButton>
        )}
        {draft.edited && <p className="app-sidebar-note">{s.text("عُدلت الكلمات بعد الكاتب؛ الفحص أدناه كان على النص الأصلي.", "The words were edited after the writer; the checks below ran on the original.")}</p>}
      </section>
      <aside className="app-stack">
        <section className="sec-preview" aria-label={s.text("معاينة النص", "Text preview")}>
          <div className="sec-preview-art">
            <strong>{lines.headline || s.text("بلا كلمات على التصميم", "No words on the design")}</strong>
            {lines.sub && <span>{lines.sub}</span>}
            {lines.benefits.length > 0 && <ul>{lines.benefits.map((b, i) => <li key={i}>{b}</li>)}</ul>}
          </div>
          <p>{s.text("معاينة للنص فقط: المصمم لم يُبنَ بعد.", "A preview of the text only: the designer is not built yet.")}</p>
        </section>
        <section className="app-card">
          <h3 className="app-panel-title">{s.text("الفحص", "The checks")}</h3>
          {!draft.issues.length && <Status tone="success">{s.text("لا ملاحظات", "No issues found")}</Status>}
          {errors.map((i, k) => <div key={k} className="app-notice danger"><AlertCircle size={16} /><span>{s.ar ? i.message_ar : i.message_en}</span></div>)}
          {warnings.map((i, k) => <div key={k} className="app-notice"><span>{s.ar ? i.message_ar : i.message_en}</span></div>)}
          {(draft.gap || draft.gap_ar) && <div className="app-notice"><span>{s.ar ? draft.gap_ar || draft.gap : draft.gap}</span></div>}
          <details>
            <summary>{s.text("ما اطّلع عليه الكاتب", "What the writer read")}</summary>
            {draft.shown.length ? draft.shown.map((x) => <p key={x.id} className="sec-example">{x.text}</p>) : <p className="app-muted">{s.text("لا أمثلة: هذا ملف جاهز بلا منشورات.", "No examples: this is a starter profile with no posts.")}</p>}
          </details>
        </section>
        {card.step === "words" && (
          <section className="app-card">
            <h3 className="app-panel-title">{s.text("القرار", "The decision")}</h3>
            {canMake && (
              <>
                <Field full label={s.text("ما الذي تريد تغييره؟", "What do you want changed?")}><textarea disabled={busy} rows={2} value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} /></Field>
                <MarketingButton className="app-btn" disabled={busy || !note.trim()} onClick={bind("studio/CardPage.tsx:12982", async () => { await api.act("card_write", { card_id: card.id, rewrite_note: note }); clearNote(''); onChange(); }, undefined, Boolean(busy || !note.trim()))} busy={Boolean(busy)}>{s.text("أعد الكتابة", "Write it again")}</MarketingButton>
              </>
            )}
            {canApprove
              ? <MarketingButton className="app-btn primary" disabled={busy || dirty} onClick={bind("studio/CardPage.tsx:13344", async () => { await api.act("card_approve", { card_id: card.id }); onChange(); }, s.text("اعتُمدت الكلمات.", "Words approved."), Boolean(busy || dirty))} busy={Boolean(busy)}>{s.text("اعتماد الكلمات", "Approve the words")}</MarketingButton>
              : <p className="app-sidebar-note">{s.text("يعتمدها من يملك صلاحية اعتماد الكتابة.", "Someone who can approve writing approves these.")}</p>}
          </section>
        )}
        {card.step === "approved" && (
          <section className="app-card">
            <h3 className="app-panel-title">{s.text("إلى المحتوى", "To production")}</h3>
            {card.content_id
              ? <Link className="app-project" to={`/m/content/${card.content_id}`}>{s.text("أُرسلت إلى المحتوى", "Sent to production")}</Link>
              : openContent.length > 0 && canMake ? (
                <>
                  <Field full label={s.text("المحتوى", "Content")}>
                    <select value={content} onChange={(e) => setContent(e.target.value)}>
                      <option value="">{s.text("اختر محتوى مفتوحاً", "Choose open content")}</option>
                      {openContent.map((c) => <option key={c.id} value={c.id}>{c.ref} · {c.title}</option>)}
                    </select>
                  </Field>
                  <MarketingButton className="app-btn primary" disabled={busy || !content || !openContent.some((item) => item.id === content)} onClick={bind("studio/CardPage.tsx:14704", async () => { await api.act("card_send", { card_id: card.id, content_id: content }); onChange(); nav(`/m/content/${content}`); }, undefined, Boolean(busy || !content || !openContent.some((item) => item.id === content)))} busy={Boolean(busy)}>{s.text("أرسل الكلمات", "Send the words")}</MarketingButton>
                </>
              ) : <p className="app-sidebar-note">{s.text("لا محتوى مفتوحاً لهذا المشروع.", "There is no open content for this project.")}</p>}
            {canApprove && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/CardPage.tsx:15185", async () => { await api.act("card_reopen", { card_id: card.id }); onChange(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("إعادة فتح", "Reopen")}</MarketingButton>}
          </section>
        )}
      </aside>
    </div>
  );
}
