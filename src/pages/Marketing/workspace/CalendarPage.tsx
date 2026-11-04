import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, FileWarning, Plus, Send, StickyNote, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { openTask, publicationState, type Content } from '@/lib/marketingOS/app';
import { useStudio } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { explain, type Note, type PlanResult } from './api';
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

/** A date field that saves only when the person is done: on leaving the field, Enter, or Save. */
function PlanDateInput({ value, label, disabled, onCommit, ar }: { value: string; label: string; disabled: boolean; onCommit: (day: string) => Promise<void>; ar: boolean }) {
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setDraft(value); setInvalid(false); }, [value]);
  const commit = () => {
    if (!draft || draft === value) { setInvalid(false); return; }
    if (!dayInRange(draft)) { setInvalid(true); return; }
    setInvalid(false);
    void onCommit(draft);
  };
  return (
    <span className="mw-date">
      <input type="date" value={draft} aria-label={label} aria-invalid={invalid || undefined} disabled={disabled}
        onChange={(e) => { setDraft(e.target.value); setInvalid(false); }} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { setDraft(value); setInvalid(false); } }} />
      {draft && draft !== value && <button type="button" className="app-btn" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={commit}>{ar ? 'حفظ' : 'Save'}</button>}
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
  const [notes, setNotes] = useState<Note[]>([]);
  const [noteForm, setNoteForm] = useState<{ day: string; body: string; project: string } | null>(null);
  const [removed, setRemoved] = useState<Note | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const weeks = useMemo(() => monthWeeks(cursor.year, cursor.month), [cursor]);
  const from = weeks[0]?.[0] ?? today, to = weeks[weeks.length - 1]?.[6] ?? today;

  const loadNotes = useCallback(async () => {
    try { setNotes(await w.api.view<Note[]>('notes', { from, to })); }
    catch (e) { console.error('[marketing] calendar notes', e); setError(explain(e, ar)); }
  }, [w.api, from, to, ar]);
  useEffect(() => { void loadNotes(); }, [loadNotes]);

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
    setBusy(true); setError(null); setMessage(null);
    try {
      const r = await w.api.act<PlanResult>('plan_date', { content_id: content.id, target_publish_at: day ? riyadhInstant(day) : null });
      await s.reload();
      // Say what moved with the date, and what a person should look at.
      const parts = [day ? text(`خُطّط «${content.title}» ليوم ${dayName(day)}`, `“${content.title}” is planned for ${dayName(day)}`) : text(`أُزيل موعد «${content.title}»؛ مواعيد خطواته باقية.`, `“${content.title}” has no date now; its step deadlines stay as they were.`)];
      const num = (v: number) => new Intl.NumberFormat('ar-SA').format(v);
      if (r.moved_steps > 0) parts.push(text(`خطوات انتقل موعدها معه: ${num(r.moved_steps)}.`, `${counted(false, r.moved_steps, WORDS.step)} moved with it.`));
      if (r.kept_steps > 0) parts.push(text(`خطوات بقي موعدها لأن شخصًا حدّده بيده: ${num(r.kept_steps)}.`, `${counted(false, r.kept_steps, WORDS.step)} set by hand kept their deadline.`));
      if (r.past_steps > 0) parts.push(text(`خطوات صار موعدها قبل اليوم: ${num(r.past_steps)}. أخبر الفريق.`, `${counted(false, r.past_steps, WORDS.step)} now due before today: tell the team.`));
      setMessage(parts.join(' ')); setRemoved(null);
    } catch (e) { console.error('[marketing] plan date', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  async function addNote() {
    if (!noteForm || !noteForm.body.trim() || !dayInRange(noteForm.day)) return;
    setBusy(true); setError(null);
    try {
      await w.api.act('note_add', { day: noteForm.day, body: noteForm.body.trim(), project_id: noteForm.project || null });
      setNoteForm(null); setMessage(text('حُفظت الملاحظة.', 'The note is saved.')); setRemoved(null); await loadNotes();
    } catch (e) { console.error('[marketing] add note', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  async function archiveNote(note: Note) {
    setBusy(true); setError(null);
    try { await w.api.act('note_archive', { id: note.id }); setMessage(null); setRemoved(note); await loadNotes(); }
    catch (e) { console.error('[marketing] remove note', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  async function restoreNote() {
    if (!removed) return;
    setBusy(true);
    try { await w.api.act('note_restore', { id: removed.id }); setRemoved(null); await loadNotes(); }
    catch (e) { console.error('[marketing] restore note', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }

  const dayName = (day: string, style: 'long' | 'short' = 'long') => new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory' : 'en-GB',
    { weekday: style, day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const monthName = new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(cursor.year, cursor.month, 1)));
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
      {canPlan && <button className="mw-icon-btn" disabled={busy} onClick={() => void archiveNote(note)} aria-label={text(`احذف الملاحظة: ${note.body}`, `Remove the note: ${note.body}`)}><X size={14} /></button>}
    </div>
  );

  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <h1>{text('التقويم', 'Calendar')}</h1>
        <p className="app-muted">{text(
          'خطّط مواعيد التصاميم والمنشورات هنا. الموعد المخطط لا يرسل شيئًا؛ الإرسال إلى المنصة يتم من صفحة النشر بعد الاعتماد. تغيير الموعد ينقل مواعيد الخطوات المفتوحة المحسوبة منه.',
          'Plan when designs and posts should go out. A planned date sends nothing; handing a post to the platform happens on Publishing, after approval. Moving a date moves the open steps planned from it.')}</p>
      </div>
      {!instagram.activated && <p className="app-notice" role="note">{text('النشر التلقائي غير مفعّل لشركتك. التخطيط والمراجعة يعملان بدون أي حساب متصل.', 'Automatic posting is off for your company. Planning and review work without any connected account.')}</p>}
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      <div role="status" aria-live="polite" className="mw-live">
        {message && <p className="app-notice">{message}</p>}
        {removed && (
          <p className="app-notice">{text('حُذفت الملاحظة.', 'The note was removed.')}
            {' '}<button className="app-btn" disabled={busy} onClick={() => void restoreNote()}>{text('تراجع', 'Undo')}</button>
            <button className="mw-icon-btn" onClick={() => setRemoved(null)} aria-label={text('إخفاء', 'Dismiss')}><X size={14} /></button></p>
        )}
      </div>
      <div className="mw-cal-head">
        <button className="app-btn icon" onClick={() => step(-1)} aria-label={text('الشهر السابق', 'Previous month')}>{ar ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</button>
        <h2>{monthName}</h2>
        <button className="app-btn icon" onClick={() => step(1)} aria-label={text('الشهر التالي', 'Next month')}>{ar ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</button>
        <ul className="mw-legend" aria-label={text('دليل العلامات', 'Legend')}>
          {(Object.keys(KIND) as Kind[]).map((k) => <li key={k} className={`mw-entry ${k}`}>{ICON[k]} {text(KIND[k][0], KIND[k][1])}</li>)}
          <li className="mw-entry planned stale">{STALE_ICON} {text('تغيّرت الحقائق', 'Facts changed')}</li>
        </ul>
        {canPlan && <button className="app-btn" onClick={() => openNote(today)}><Plus size={14} aria-hidden /> {text('ملاحظة', 'Note')}</button>}
      </div>
      {canPlan && noteForm && (
        <div className="mw-note-panel" role="group" aria-label={text('ملاحظة جديدة', 'New note')}>
          <label className="app-field"><span>{text('اليوم', 'Day')}</span>
            <input type="date" value={noteForm.day} onChange={(e) => setNoteForm({ ...noteForm, day: e.target.value })} /></label>
          {data.projects.length > 0 && (
            <label className="app-field"><span>{text('المشروع', 'Project')}</span>
              <select value={noteForm.project} onChange={(e) => setNoteForm({ ...noteForm, project: e.target.value })}>
                <option value="">{text('كل المشاريع', 'All projects')}</option>
                {data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
              </select></label>
          )}
          <label className="app-field mw-note-body"><span>{text('الملاحظة', 'Note')}</span>
            <input autoFocus value={noteForm.body} maxLength={500} onChange={(e) => setNoteForm({ ...noteForm, body: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') void addNote(); if (e.key === 'Escape') setNoteForm(null); }} placeholder={text('مثال: يوم فتح المبيعات في الموقع', 'Example: sales open at the site')} /></label>
          <div className="mw-rule-actions">
            <button className="app-btn primary" disabled={busy || !noteForm.body.trim() || !dayInRange(noteForm.day)} onClick={() => void addNote()}>{text('حفظ', 'Save')}</button>
            <button className="app-btn" onClick={() => setNoteForm(null)}>{text('إلغاء', 'Cancel')}</button>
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
                      <span>{new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA').format(Number(day.slice(8, 10)))}</span>
                      {canPlan && <button className="mw-icon-btn" onClick={() => openNote(day)} aria-label={text(`أضف ملاحظة ليوم ${dayName(day)}`, `Add a note for ${dayName(day)}`)}><Plus size={14} /></button>}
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
                {canPlan && <PlanDateInput value="" ar={ar} label={text(`موعد ${c.title}`, `Date for ${c.title}`)} disabled={busy} onCommit={(day) => planDate(c, day)} />}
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
                    <PlanDateInput value={x.day} ar={ar} label={text(`موعد ${x.title}`, `Date for ${x.title}`)} disabled={busy} onCommit={(day) => planDate(x.content!, day)} />
                    <button className="mw-icon-btn" disabled={busy} onClick={() => void planDate(x.content!, null)} aria-label={text(`أزل موعد ${x.title}`, `Clear the date of ${x.title}`)}><X size={14} /></button>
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
