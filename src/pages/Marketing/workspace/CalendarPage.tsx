import { useMarketingAction, useMarketingRead, useMarketingDraft, MarketingReadFeedback } from '../MarketingFeedback';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { TextField } from '@/components/ui/standard/Field';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { MarketingSelect } from '../StandardControls';
import { MarketingButton } from '../StandardControls';
import { MarketingPageTitle } from '../StandardControls';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, FileWarning, Plus, Send, StickyNote, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { openTask, publicationState, type Content } from '@/lib/marketingOS/app';
import { formatDate, formatMonth } from '@/components/ui/standard/dates';
import { useStudio } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { type Note, type PlanResult } from './api';
import { useCanOpen, useWorkspace } from './context';
import { blocksRelease, counted, monthWeeks, riyadhDay, riyadhInstant, WORDS } from './facts';

type Kind = 'planned' | 'scheduled' | 'published' | 'attention';
interface Entry { key: string; day: string; kind: Kind; title: string; to: string; content?: Content; platform?: string; url?: string | null; stale: boolean }

const WEEKDAYS: [string, string][] = [['الأحد', 'Sun'], ['الاثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri'], ['السبت', 'Sat']];
const KIND: Record<Kind, [string, string]> = {
  planned: ['مخطط', 'Planned'], scheduled: ['مجدول لدى المنصة', 'Scheduled at the platform'],
  published: ['منشور', 'Posted'], attention: ['يحتاج انتباهًا', 'Needs attention'],
};
// A shape for every kind, so the calendar never relies on colour alone.
const ICON: Record<Kind, ReactNode> = {
  planned: <CalendarClock size={12} aria-hidden />, scheduled: <Send size={12} aria-hidden />,
  published: <CheckCircle2 size={12} aria-hidden />, attention: <AlertTriangle size={12} aria-hidden />,
};
const STALE_ICON = <FileWarning size={12} aria-hidden />;

/** A plan date is kept from a year ago to three years ahead (the database refuses the rest too). */
function dayInRange(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(`${day}T09:00:00+03:00`);
  return Number.isFinite(t) && t >= Date.now() - 365 * 86400_000 && t <= Date.now() + 3 * 365 * 86400_000;
}

/** A chosen date stays a draft until Save; dismissing a picker never writes a plan. */
function PlanDateInput({ value, label, recordId, disabled, onCommit, ar }: { value: string; label: string; recordId: string; disabled: boolean; onCommit: (day: string) => Promise<boolean>; ar: boolean }) {
  const [draft, setDraft, clearDraft] = useMarketingDraft(`marketing-plan-date:${recordId}`, value, { ready: true, canEdit: true, version: value || 'undated', clean: (next) => typeof next === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(next) ? next : value });
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setAcknowledged(null); setInvalid(false); }, [value]);
  const commit = async () => {
    if (!draft || draft === (acknowledged ?? value)) { setInvalid(false); return; }
    if (!dayInRange(draft)) { setInvalid(true); return; }
    setInvalid(false);
    if (await onCommit(draft)) { clearDraft(draft); setAcknowledged(draft); }
  };
  return (
    <span className="mw-date">
      <DatePicker value={draft} label={label} disabled={disabled} allowPast clearable={false}
        onChange={(next) => { setDraft(next); setInvalid(false); }} />
      {draft && draft !== (acknowledged ?? value) && <MarketingButton type="button" className="app-btn" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={commit}>{ar ? 'حفظ' : 'Save'}</MarketingButton>}
      {invalid && <span className="mw-date-error" role="alert">{ar ? 'اختر تاريخًا بين سنة مضت وثلاث سنوات قادمة.' : 'Choose a date from a year ago to three years ahead.'}</span>}
    </span>
  );
}

/** /m/calendar: the plan. A date here sends nothing; the platform schedule is the Publishing page's. */
export function CalendarPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canOpen = useCanOpen();
  const canPlan = useHas('marketing', 'content.plan');
  const { data, text, ar, instagram } = s;
  const today = riyadhDay(new Date().toISOString())!;
  const [cursor, setCursor] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 }));
  const [noteForm, setNoteForm, clearNoteDraft] = useMarketingDraft<{ day: string; body: string; project: string } | null>('marketing-calendar-note', null, { ready: true, canEdit: canPlan, version: 'new-note', clean: (value) => {
    const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return typeof row.day === 'string' && typeof row.body === 'string' ? { day: row.day, body: row.body.slice(0, 500), project: typeof row.project === 'string' && s.data.projects.some((project) => project.id === row.project) ? row.project : '' } : null;
  } });
  const { busy, run, bind, feedback } = useMarketingAction();
  const undo = useOptionalUndo();
  const [message, setMessage] = useState<string | null>(null);
  const weeks = useMemo(() => monthWeeks(cursor.year, cursor.month), [cursor]);
  const from = weeks[0]?.[0] ?? today, to = weeks[weeks.length - 1]?.[6] ?? today;

  const notesRead = useMarketingRead(() => w.api.view<Note[]>('notes', { from, to }), [from, to]);
  const notes = notesRead.data ?? [];
  const loadNotes = notesRead.reload;

  const inScope = (c?: Content) => Boolean(c) && (!s.project || c!.project_id === s.project);
  const noteInScope = (x: Note) => !s.project || !x.project_id || x.project_id === s.project;
  const entries = useMemo(() => {
    const out: Entry[] = [];
    const posted = new Set<string>();
    for (const p of data.publications) {
      if (p.status === 'cancelled') continue;
      const c = data.content.find((x) => x.id === p.content_id);
      if (!inScope(c)) continue;
      posted.add(p.content_id);
      const state = publicationState(p, data.execution.find((e) => e.publication_id === p.id));
      const day = riyadhDay(p.published_at ?? p.scheduled_at);
      if (!day) continue;
      const kind: Kind = state === 'published' ? 'published' : state === 'attention' ? 'attention' : state === 'draft' ? 'planned' : 'scheduled';
      out.push({ key: `p-${p.id}`, day, kind, title: c!.title, to: `/m/content/${c!.id}`, content: c, platform: p.platform, url: p.external_url, stale: kind !== 'published' && blocksRelease(w.freshness[c!.id]) });
    }
    for (const c of data.content) {
      if (!inScope(c) || posted.has(c.id) || !c.target_publish_at) continue;
      const day = riyadhDay(c.target_publish_at);
      if (day) out.push({ key: `c-${c.id}`, day, kind: 'planned', title: c.title, to: `/m/content/${c.id}`, content: c, stale: blocksRelease(w.freshness[c.id]) });
    }
    return out;
  }, [data, s.project, w.freshness]);
  const undated = data.content.filter((c) => inScope(c) && !c.target_publish_at && !data.publications.some((p) => p.content_id === c.id && p.status !== 'cancelled'));

  async function planDate(content: Content, day: string | null) {
    return run(async () => {
      setMessage(null);
      const r = await w.api.act<PlanResult>('plan_date', { content_id: content.id, target_publish_at: day ? riyadhInstant(day) : null });
      await s.reload();
      // Say what moved with the date, and what a person should look at.
      const parts = [day ? text(`خُطّط «${content.title}» ليوم ${dayName(day)}`, `“${content.title}” is planned for ${dayName(day)}`) : text(`أُزيل موعد «${content.title}»؛ مواعيد خطواته باقية.`, `“${content.title}” has no date now; its step deadlines stay as they were.`)];
      const num = (v: number) => String(v); // Latin digits (B6.1)
      if (r.moved_steps > 0) parts.push(text(`خطوات انتقل موعدها معه: ${num(r.moved_steps)}.`, `${counted(false, r.moved_steps, WORDS.step)} moved with it.`));
      if (r.kept_steps > 0) parts.push(text(`خطوات احتفظت بمواعيدها المستقلة: ${num(r.kept_steps)}.`, `${counted(false, r.kept_steps, WORDS.step)} kept their separate deadlines.`));
      if (r.past_steps > 0) parts.push(text(`خطوات صار موعدها قبل اليوم: ${num(r.past_steps)}. أخبر الفريق.`, `${counted(false, r.past_steps, WORDS.step)} now due before today: tell the team.`));
      setMessage(parts.join(' '));
    });
  }
  const addNote = bind('add-calendar-note', async () => {
    if (!noteForm || !noteForm.body.trim() || !dayInRange(noteForm.day) || !canPlan) return;
    await w.api.act('note_add', { day: noteForm.day, body: noteForm.body.trim(), project_id: noteForm.project || null });
    clearNoteDraft(null); setMessage(text('حُفظت الملاحظة.', 'The note is saved.')); await loadNotes();
  }, undefined, busy || !canPlan || !noteForm?.body.trim() || !dayInRange(noteForm?.day ?? ''));
  async function archiveNote(note: Note) {
    await run(async () => {
      await w.api.act('note_archive', { id: note.id }); setMessage(null);
      undo?.show({ message: text('حُذفت الملاحظة.', 'The note was removed.'), duration: 5000, undo: async () => {
        if (!await run(async () => { await w.api.act('note_restore', { id: note.id }); await loadNotes(); })) throw new Error('note_restore_refused');
      } });
      await loadNotes();
    });
  }

  // The standard's words and Latin digits (B6.1, B6.3): «الأحد 8 نوفمبر», «نوفمبر 2026».
  const dayName = (day: string) => formatDate(day, new Date(), ar ? 'ar' : 'en');
  const monthName = formatMonth(cursor.year, cursor.month, ar ? 'ar' : 'en');
  const step = (delta: number) => setCursor(({ year, month }) => { const d = new Date(Date.UTC(year, month + delta, 1)); return { year: d.getUTCFullYear(), month: d.getUTCMonth() }; });
  const lifecycle = (c?: Content) => !c ? null : openTask(c, data.tasks) ? text('قيد العمل', 'In progress')
    : c.data.app_approval ? (blocksRelease(w.freshness[c.id]) ? text('معتمد · تغيّرت الحقائق', 'Approved · facts changed') : text('معتمد', 'Approved')) : text('مسودة', 'Draft');
  const openNote = (day: string) => { setNoteForm({ day, body: '', project: s.project }); setMessage(null); };
  const entryLink = (x: Entry, meta: ReactNode) => {
    const body = <>
      <span className="mw-entry-title">{ICON[x.kind]} {x.title}</span>
      <span className="mw-entry-meta">{meta}</span>
      {x.stale && <span className="mw-entry-flag">{STALE_ICON} {text('تغيّرت الحقائق', 'Facts changed')}</span>}
    </>;
    return canOpen(x.to)
      ? <Link key={x.key} to={x.to} className={`mw-entry ${x.kind} ${x.stale ? 'stale' : ''}`}>{body}</Link>
      : <span key={x.key} className={`mw-entry ${x.kind} ${x.stale ? 'stale' : ''}`}>{body}</span>;
  };
  const noteRow = (note: Note) => (
    <div key={note.id} className="mw-note"><StickyNote size={12} aria-hidden /> <span>{note.body}</span>
      {canPlan && <MarketingButton className="mw-icon-btn" disabled={busy} onClick={() => void archiveNote(note)} aria-label={text(`احذف الملاحظة: ${note.body}`, `Remove the note: ${note.body}`)}><X size={14} /></MarketingButton>}
    </div>
  );

  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <MarketingPageTitle>{text('التقويم', 'Calendar')}</MarketingPageTitle>
        <p className="app-muted">{text(
          'خطّط مواعيد التصاميم والمنشورات هنا. الموعد المخطط لا يرسل شيئًا؛ الإرسال إلى المنصة يتم من صفحة النشر بعد الاعتماد. تغيير الموعد ينقل مواعيد الخطوات المفتوحة المحسوبة منه.',
          'Plan when designs and posts should go out. A planned date sends nothing; handing a post to the platform happens on Publishing, after approval. Moving a date moves the open steps planned from it.')}</p>
      </div>
      {!instagram.activated && <p className="app-notice" role="note">{text('النشر التلقائي غير مفعّل لشركتك. التخطيط والمراجعة يعملان بدون أي حساب متصل.', 'Automatic posting is off for your company. Planning and review work without any connected account.')}</p>}
      {feedback}<MarketingReadFeedback reads={[notesRead]} />
      <div role="status" aria-live="polite" className="mw-live">
        {message && <p className="app-notice">{message}</p>}

      </div>
      <div className="mw-cal-head">
        <MarketingButton className="app-btn icon" onClick={() => step(-1)} aria-label={text('الشهر السابق', 'Previous month')}>{ar ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</MarketingButton>
        <h2>{monthName}</h2>
        <MarketingButton className="app-btn icon" onClick={() => step(1)} aria-label={text('الشهر التالي', 'Next month')}>{ar ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</MarketingButton>
        <ul className="mw-legend" aria-label={text('دليل العلامات', 'Legend')}>
          {(Object.keys(KIND) as Kind[]).map((k) => <li key={k} className={`mw-entry ${k}`}>{ICON[k]} {text(KIND[k][0], KIND[k][1])}</li>)}
          <li className="mw-entry planned stale">{STALE_ICON} {text('تغيّرت الحقائق', 'Facts changed')}</li>
        </ul>
        {canPlan && <MarketingButton className="app-btn" onClick={() => openNote(today)}><Plus size={14} aria-hidden /> {text('ملاحظة', 'Note')}</MarketingButton>}
      </div>
      {canPlan && noteForm && (
        <div className="mw-note-panel" role="group" aria-label={text('ملاحظة جديدة', 'New note')}>
          <DatePicker label={text('اليوم', 'Day')} value={noteForm.day} disabled={busy} allowPast onChange={(day) => setNoteForm({ ...noteForm, day })} />
          {data.projects.length > 0 && (
            <div className="app-field">
              <MarketingSelect label={<><span>{text('المشروع', 'Project')}</span></>} value={noteForm.project} onChange={(e) => setNoteForm({ ...noteForm, project: e.target.value })}><option value="">{text('كل المشاريع', 'All projects')}</option>{data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}</MarketingSelect></div>
          )}
          <TextField label={text('الملاحظة', 'Note')} value={noteForm.body} disabled={busy} maxLength={500} onChange={(body) => setNoteForm({ ...noteForm, body })} placeholder={text('مثال: يوم فتح المبيعات في الموقع', 'Example: sales open at the site')} />
          <div className="mw-rule-actions">
            <MarketingButton className="app-btn primary" disabled={busy || !noteForm.body.trim() || !dayInRange(noteForm.day)} onClick={() => void addNote()} busy={Boolean(busy)}>{text('حفظ', 'Save')}</MarketingButton>
            <MarketingButton className="app-btn" disabled={busy} onClick={() => clearNoteDraft(null)}>{text('إلغاء', 'Cancel')}</MarketingButton>
          </div>
        </div>
      )}
      <div className="mw-cal-layout">
        <div className="mw-cal" role="table" aria-label={monthName}>
          <div className="mw-cal-row mw-cal-weekdays" role="row">{WEEKDAYS.map(([a, e]) => <div key={e} role="columnheader">{text(a, e)}</div>)}</div>
          {weeks.map((week) => (
            <div className="mw-cal-row" role="row" key={week[0]}>
              {week.map((day) => {
                const inMonth = Number(day.slice(5, 7)) - 1 === cursor.month;
                const dayEntries = entries.filter((x) => x.day === day);
                const dayNotes = notes.filter((x) => x.day === day && noteInScope(x));
                return (
                  <div key={day} role="cell" className={`mw-cal-day ${inMonth ? '' : 'outside'} ${day === today ? 'today' : ''}`}>
                    <div className="mw-cal-date">
                      <span>{Number(day.slice(8, 10))}</span>
                      {canPlan && <MarketingButton className="mw-icon-btn" onClick={() => openNote(day)} aria-label={text(`أضف ملاحظة ليوم ${dayName(day)}`, `Add a note for ${dayName(day)}`)}><Plus size={14} /></MarketingButton>}
                    </div>
                    {dayNotes.map(noteRow)}
                    {dayEntries.map((x) => entryLink(x, x.platform ? platformName(x.platform, ar) : lifecycle(x.content)))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {/* On a phone the grid is too narrow to read: the month again, day by day. */}
        <ol className="mw-agenda" aria-label={text('أيام الشهر', 'The month, day by day')}>
          {weeks.flat().filter((day) => Number(day.slice(5, 7)) - 1 === cursor.month)
            .filter((day) => entries.some((x) => x.day === day) || notes.some((x) => x.day === day && noteInScope(x)))
            .map((day) => (
              <li key={day}>
                <span className="mw-agenda-day">{dayName(day)}</span>
                {notes.filter((x) => x.day === day && noteInScope(x)).map(noteRow)}
                {entries.filter((x) => x.day === day).map((x) => entryLink(x, <>{text(KIND[x.kind][0], KIND[x.kind][1])}{x.platform ? ` · ${platformName(x.platform, ar)}` : ''}</>))}
              </li>
            ))}
        </ol>
        <aside className="mw-tray" aria-labelledby="mw-undated">
          <h3 id="mw-undated">{text('بلا موعد', 'No date yet')}</h3>
          {undated.length === 0 ? <p className="app-muted">{text('كل الأعمال لها موعد.', 'Everything has a date.')}</p> : (
            <ul>{undated.map((c) => (
              <li key={c.id}>
                {canOpen(`/m/content/${c.id}`) ? <Link to={`/m/content/${c.id}`}>{c.title}</Link> : <span>{c.title}</span>}
                <span className={`app-muted ${blocksRelease(w.freshness[c.id]) ? 'mw-stale-text' : ''}`}>{lifecycle(c)}</span>
                {canPlan && <PlanDateInput recordId={c.id} value="" ar={ar} label={text(`موعد ${c.title}`, `Date for ${c.title}`)} disabled={busy} onCommit={(day) => planDate(c, day)} />}
              </li>
            ))}</ul>
          )}
          {canPlan && entries.some((x) => x.kind === 'planned' && x.key.startsWith('c-')) && (
            <>
              <h3>{text('غيّر موعدًا مخططًا', 'Move a planned date')}</h3>
              <ul>{entries.filter((x) => x.kind === 'planned' && x.content && x.key.startsWith('c-')).map((x) => (
                <li key={x.key}>
                  <span>{x.title}</span>
                  <span className="mw-date-row">
                    <PlanDateInput recordId={x.content!.id} value={x.day} ar={ar} label={text(`موعد ${x.title}`, `Date for ${x.title}`)} disabled={busy} onCommit={(day) => planDate(x.content!, day)} />
                    <MarketingButton className="mw-icon-btn" disabled={busy} onClick={() => void planDate(x.content!, null)} aria-label={text(`أزل موعد ${x.title}`, `Clear the date of ${x.title}`)}><X size={14} /></MarketingButton>
                  </span>
                </li>
              ))}</ul>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
