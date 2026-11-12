import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { approved, openTask } from "@/lib/marketingOS/app";
import { useWriterApi, useWriterLive, writerAttentionText, type ProfileRow, type WritingCard } from "@/lib/studioWriter/client";
import { cleanBrief, profilePiecesToLines, type BrandCta, type CardBrief, type CardDraft, type PostGoal } from "@/lib/studioWriter/core";
import { resolveBrand } from "@/lib/studioWriter/core";
import { ErrorNotice, ProjectChip, Status, StudioEmpty, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { StudioNav, useAct, useLoad } from "./common";
import { stepLabel } from "./WriterHome";

/**
 * One card, from its brief to approved words. The writing is a job: pressing Write
 * moves the card to 'writing' and this page follows the row until the words arrive.
 * The forms are keyed on the row's updated_at: an event from another card reloads
 * this page and must not reset what a person is typing.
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
      <StudioNav />
      <ErrorNotice error={card.error ?? profiles.error ?? brand.error} />
      {card.data === null && !card.error && <div className="app-loading" role="status">{s.text("جارٍ التحميل…", "Loading…")}</div>}
      {c && (
        <>
          <div className="app-section-head">
            <div>
              <Status tone={c.step === "approved" ? "success" : "attention"}>{stepLabel(c.step, s.text)}</Status>
              <div style={{ marginTop: 8 }}><ProjectChip id={c.project_id} /></div>
            </div>
          </div>
          {c.attention && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{writerAttentionText(c.attention, s.ar)}</span></div>}
          {c.step === "brief" && <BriefForm key={c.updated_at} card={c} profiles={profiles.data ?? []} goals={brand.data?.goals ?? []} ctas={brand.data?.ctas ?? []} onChange={() => void card.reload()} />}
          {c.step === "writing" && (
            <section className="app-card sec-working" role="status">
              <Sparkles size={22} className="app-spin" />
              <div>
                <strong>{s.text("يكتب الملف الآن", "The profile is writing now")}</strong>
                <p className="app-muted">{s.text("يمكنك مغادرة الصفحة؛ ستجد الكلمات هنا عند انتهائها.", "You can leave this page; the words will be here when they are done.")}</p>
              </div>
            </section>
          )}
          {(c.step === "words" || c.step === "approved") && c.draft && <WordsView key={c.updated_at} card={c} draft={c.draft} onChange={() => void card.reload()} />}
        </>
      )}
      {!c && card.error === null && card.data !== null && <StudioEmpty title={s.text("البطاقة غير متاحة", "Card unavailable")} description={s.text("قد تكون مؤرشفة.", "It may be archived.")} />}
    </>
  );
}

function BriefForm({ card, profiles, goals, ctas, onChange }: { card: WritingCard; profiles: ProfileRow[]; goals: PostGoal[]; ctas: BrandCta[]; onChange: () => void }) {
  const s = useStudio();
  const api = useWriterApi();
  const canMake = useHas("marketing", "studio.make");
  const { busy, run } = useAct();
  const [brief, setBrief] = useState<CardBrief>(() => cleanBrief(card.brief));
  const [purpose, setPurpose] = useState(card.purpose);
  const usable = profiles.filter((p) => p.status === "approved");
  const set = (patch: Partial<CardBrief>) => setBrief((b) => ({ ...b, ...patch }));
  const toggle = (key: string) => set({ goals: brief.goals.includes(key) ? brief.goals.filter((g) => g !== key) : [...brief.goals, key] });
  const write = () => run(async () => {
    await api.act("card_brief", { card_id: card.id, brief, purpose });
    await api.act("card_write", { card_id: card.id });
    onChange();
  });
  return (
    <section className="app-card">
      <h3 className="app-panel-title">{s.text("الموجز", "The brief")}</h3>
      <div className="app-fields">
        <Field full label={s.text("الأهداف (الأول يتقدم)", "Goals (the first leads)")}>
          <div className="sec-pills" role="group">
            {goals.map((g) => {
              const at = brief.goals.indexOf(g.key);
              return <button key={g.key} type="button" className={at >= 0 ? "on" : ""} aria-pressed={at >= 0} onClick={() => toggle(g.key)}>{s.ar ? g.label_ar : g.label_en}{at >= 0 ? <span>{at + 1}</span> : null}</button>;
            })}
          </div>
        </Field>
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
          <button className="app-btn" disabled={busy} onClick={() => void run(async () => { await api.act("card_brief", { card_id: card.id, brief, purpose }); onChange(); }, s.text("حُفظ الموجز.", "Brief saved."))}>{s.text("حفظ", "Save")}</button>
          <button className="app-btn primary" disabled={busy || !brief.goals.length || !brief.writing_profile_id} onClick={() => void write()}>{s.text("اكتب", "Write")}</button>
        </div>
      )}
    </section>
  );
}

function WordsView({ card, draft, onChange }: { card: WritingCard; draft: CardDraft; onChange: () => void }) {
  const s = useStudio();
  const api = useWriterApi();
  const nav = useNavigate();
  const canMake = useHas("marketing", "studio.make");
  const canApprove = useHas("marketing", "studio.approve");
  const { busy, run } = useAct();
  const [pieces, setPieces] = useState(draft.pieces);
  const [caption, setCaption] = useState(draft.caption);
  const [note, setNote] = useState("");
  const [content, setContent] = useState("");
  const editable = card.step === "words" && canMake;
  const dirty = caption !== draft.caption || JSON.stringify(pieces) !== JSON.stringify(draft.pieces);
  const lines = useMemo(() => profilePiecesToLines(draft.profile.pieces, pieces), [draft.profile.pieces, pieces]);
  const openContent = s.data.content.filter((c) => c.project_id === card.project_id && !approved(c, s.data.tasks) && openTask(c, s.data.tasks));
  const errors = draft.issues.filter((i) => i.severity === "error"), warnings = draft.issues.filter((i) => i.severity === "warning");
  return (
    <div className="sec-two">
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
                ? <textarea rows={Math.max(2, Array.isArray(v) ? v.length : 2)} readOnly={!editable} value={Array.isArray(v) ? v.join("\n") : String(v ?? "")} onChange={(e) => setPieces({ ...pieces, [p.key]: e.target.value.split("\n") })} />
                : <input readOnly={!editable} value={String(v ?? "")} onChange={(e) => setPieces({ ...pieces, [p.key]: e.target.value })} />}
            </Field>
          );
        })}
        <Field full label={s.text("الكابشن", "Caption")}>
          <textarea rows={7} readOnly={!editable} value={caption} onChange={(e) => setCaption(e.target.value)} />
        </Field>
        {editable && dirty && (
          <button className="app-btn" disabled={busy} onClick={() => void run(async () => { await api.act("card_words", { card_id: card.id, pieces, caption }); onChange(); }, s.text("حُفظ التعديل.", "Edit saved."))}>{s.text("حفظ التعديل", "Save the edit")}</button>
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
                <Field full label={s.text("ما الذي تريد تغييره؟", "What do you want changed?")}><textarea rows={2} value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} /></Field>
                <button className="app-btn" disabled={busy || !note.trim()} onClick={() => void run(async () => { await api.act("card_write", { card_id: card.id, rewrite_note: note }); setNote(""); onChange(); })}>{s.text("أعد الكتابة", "Write it again")}</button>
              </>
            )}
            {canApprove
              ? <button className="app-btn primary" disabled={busy || dirty} onClick={() => void run(async () => { await api.act("card_approve", { card_id: card.id }); onChange(); }, s.text("اعتُمدت الكلمات.", "Words approved."))}>{s.text("اعتماد الكلمات", "Approve the words")}</button>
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
                  <button className="app-btn primary" disabled={busy || !content} onClick={() => void run(async () => { await api.act("card_send", { card_id: card.id, content_id: content }); onChange(); nav(`/m/content/${content}`); })}>{s.text("أرسل الكلمات", "Send the words")}</button>
                </>
              ) : <p className="app-sidebar-note">{s.text("لا محتوى مفتوحاً لهذا المشروع.", "There is no open content for this project.")}</p>}
            {canApprove && <button className="app-btn" disabled={busy} onClick={() => void run(async () => { await api.act("card_reopen", { card_id: card.id }); onChange(); })}>{s.text("إعادة فتح", "Reopen")}</button>}
          </section>
        )}
      </aside>
    </div>
  );
}
