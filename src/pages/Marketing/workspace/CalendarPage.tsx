import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, StickyNote, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { openTask, publicationState, type Content } from '@/lib/marketingOS/app';
import { useStudio } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { explain, type Note } from './api';
import { useWorkspace } from './context';
import { blocksRelease, monthWeeks, riyadhDay, riyadhInstant } from './facts';

type Kind = 'planned' | 'scheduled' | 'published' | 'attention';
interface Entry { key: string; day: string; kind: Kind; title: string; to: string; content?: Content; platform?: string; url?: string | null; stale: boolean }

const WEEKDAYS: [string, string][] = [['الأحد', 'Sun'], ['الاثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri'], ['السبت', 'Sat']];
const KIND: Record<Kind, [string, string]> = {
  planned: ['مخطط', 'Planned'], scheduled: ['مجدول لدى المنصة', 'Scheduled at the platform'],
  published: ['منشور', 'Posted'], attention: ['يحتاج انتباهًا', 'Needs attention'],
};

/** /m/calendar: the plan. A date here sends nothing; the platform schedule is the Publishing page's. */
export function CalendarPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canPlan = useHas('marketing', 'content.plan');
  const { data, text, ar, instagram } = s;
  const today = riyadhDay(new Date().toISOString())!;
  const [cursor, setCursor] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 }));
  const [notes, setNotes] = useState<Note[]>([]);
  const [noteDay, setNoteDay] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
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
      out.push({ key: `p-${p.id}`, day, kind, title: c!.title, to: `/m/content/${c!.id}`, content: c, platform: p.platform, url: p.external_url, stale: blocksRelease(w.freshness[c!.id]) });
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
    setBusy(true); setError(null);
    try { await w.api.act('plan_date', { content_id: content.id, target_publish_at: day ? riyadhInstant(day) : null }); await s.reload(); }
    catch (e) { console.error('[marketing] plan date', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  async function addNote() {
    if (!noteDay || !noteText.trim()) return;
    setBusy(true); setError(null);
    try { await w.api.act('note_add', { day: noteDay, body: noteText.trim(), project_id: s.project || null }); setNoteDay(null); setNoteText(''); await loadNotes(); }
    catch (e) { console.error('[marketing] add note', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  async function archiveNote(id: string) {
    setBusy(true);
    try { await w.api.act('note_archive', { id }); await loadNotes(); }
    catch (e) { console.error('[marketing] remove note', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }

  const monthName = new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(cursor.year, cursor.month, 1)));
  const step = (delta: number) => setCursor(({ year, month }) => { const d = new Date(Date.UTC(year, month + delta, 1)); return { year: d.getUTCFullYear(), month: d.getUTCMonth() }; });
  const lifecycle = (c?: Content) => !c ? null : openTask(c, data.tasks) ? text('قيد العمل', 'In progress') : c.data.app_approval ? text('معتمد', 'Approved') : text('مسودة', 'Draft');

  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <h1>{text('التقويم', 'Calendar')}</h1>
        <p className="app-muted">{text(
          'خطّط مواعيد التصاميم والمنشورات هنا. الموعد المخطط لا يرسل شيئًا؛ الإرسال إلى المنصة يتم من صفحة النشر بعد الاعتماد.',
          'Plan when designs and posts should go out. A planned date sends nothing; handing a post to the platform happens on Publishing, after approval.')}</p>
      </div>
      {!instagram.activated && <p className="app-notice" role="note">{text('النشر التلقائي غير مفعّل لشركتك. التخطيط والمراجعة يعملان بدون أي حساب متصل.', 'Automatic posting is off for your company. Planning and review work without any connected account.')}</p>}
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      <div className="mw-cal-head">
        <button className="app-btn icon" onClick={() => step(-1)} aria-label={text('الشهر السابق', 'Previous month')}>{ar ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</button>
        <h2>{monthName}</h2>
        <button className="app-btn icon" onClick={() => step(1)} aria-label={text('الشهر التالي', 'Next month')}>{ar ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</button>
        <ul className="mw-legend" aria-label={text('دليل الألوان', 'Legend')}>
          {(Object.keys(KIND) as Kind[]).map((k) => <li key={k} className={`mw-entry ${k}`}>{text(KIND[k][0], KIND[k][1])}</li>)}
        </ul>
      </div>
      <div className="mw-cal-layout">
        <div className="mw-cal" role="grid" aria-label={monthName}>
          <div className="mw-cal-row mw-cal-weekdays" role="row">{WEEKDAYS.map(([a, e]) => <div key={e} role="columnheader">{text(a, e)}</div>)}</div>
          {weeks.map((week) => (
            <div className="mw-cal-row" role="row" key={week[0]}>
              {week.map((day) => {
                const inMonth = Number(day.slice(5, 7)) - 1 === cursor.month;
                const dayEntries = entries.filter((x) => x.day === day);
                const dayNotes = notes.filter((x) => x.day === day && (!s.project || !x.project_id || x.project_id === s.project));
                return (
                  <div key={day} role="gridcell" className={`mw-cal-day ${inMonth ? '' : 'outside'} ${day === today ? 'today' : ''}`}>
                    <div className="mw-cal-date">
                      <span>{new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA').format(Number(day.slice(8, 10)))}</span>
                      {canPlan && <button className="mw-icon-btn" onClick={() => { setNoteDay(day); setNoteText(''); }} aria-label={text('أضف ملاحظة', 'Add a note')}><Plus size={13} /></button>}
                    </div>
                    {dayNotes.map((note) => (
                      <div key={note.id} className="mw-note" title={note.body}><StickyNote size={12} aria-hidden /> <span>{note.body}</span>
                        {canPlan && <button className="mw-icon-btn" onClick={() => void archiveNote(note.id)} aria-label={text('احذف الملاحظة', 'Remove the note')}><X size={12} /></button>}
                      </div>
                    ))}
                    {dayEntries.map((x) => (
                      <Link key={x.key} to={x.to} className={`mw-entry ${x.kind} ${x.stale ? 'stale' : ''}`} title={`${text(KIND[x.kind][0], KIND[x.kind][1])}${x.platform ? ` · ${platformName(x.platform, ar)}` : ''}`}>
                        <span className="mw-entry-title">{x.title}</span>
                        <span className="mw-entry-meta">{x.platform ? platformName(x.platform, ar) : lifecycle(x.content)}{x.stale ? ` · ${text('تغيّرت الحقائق', 'Facts changed')}` : ''}</span>
                      </Link>
                    ))}
                    {noteDay === day && (
                      <div className="mw-note-form">
                        <input autoFocus value={noteText} maxLength={500} onChange={(e) => setNoteText(e.target.value)} aria-label={text('نص الملاحظة', 'Note')}
                          onKeyDown={(e) => { if (e.key === 'Enter') void addNote(); if (e.key === 'Escape') setNoteDay(null); }} placeholder={text('ملاحظة لهذا اليوم', 'A note for this day')} />
                        <button className="app-btn" disabled={busy || !noteText.trim()} onClick={() => void addNote()}>{text('حفظ', 'Save')}</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {/* On a phone the grid is too narrow to read: the month again, day by day. */}
        <ol className="mw-agenda" aria-label={text('أيام الشهر', 'The month, day by day')}>
          {weeks.flat().filter((day) => Number(day.slice(5, 7)) - 1 === cursor.month)
            .filter((day) => entries.some((x) => x.day === day) || notes.some((x) => x.day === day))
            .map((day) => (
              <li key={day}>
                <span className="mw-agenda-day">{new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))}</span>
                {notes.filter((x) => x.day === day).map((note) => <span key={note.id} className="mw-note"><StickyNote size={12} aria-hidden /> {note.body}</span>)}
                {entries.filter((x) => x.day === day).map((x) => (
                  <Link key={x.key} to={x.to} className={`mw-entry ${x.kind} ${x.stale ? 'stale' : ''}`}>
                    <span className="mw-entry-title">{x.title}</span>
                    <span className="mw-entry-meta">{text(KIND[x.kind][0], KIND[x.kind][1])}{x.platform ? ` · ${platformName(x.platform, ar)}` : ''}{x.stale ? ` · ${text('تغيّرت الحقائق', 'Facts changed')}` : ''}</span>
                  </Link>
                ))}
              </li>
            ))}
        </ol>
        <aside className="mw-tray" aria-labelledby="mw-undated">
          <h3 id="mw-undated">{text('بلا موعد', 'No date yet')}</h3>
          {undated.length === 0 ? <p className="app-muted">{text('كل الأعمال لها موعد.', 'Everything has a date.')}</p> : (
            <ul>{undated.map((c) => (
              <li key={c.id}>
                <Link to={`/m/content/${c.id}`}>{c.title}</Link>
                <span className="app-muted">{lifecycle(c)}</span>
                {canPlan && <input type="date" aria-label={text(`موعد ${c.title}`, `Date for ${c.title}`)} disabled={busy} onChange={(e) => e.target.value && void planDate(c, e.target.value)} />}
              </li>
            ))}</ul>
          )}
          {canPlan && entries.some((x) => x.kind === 'planned' && x.content) && (
            <>
              <h3>{text('غيّر موعدًا مخططًا', 'Move a planned date')}</h3>
              <ul>{entries.filter((x) => x.kind === 'planned' && x.content && x.key.startsWith('c-')).map((x) => (
                <li key={x.key}>
                  <span>{x.title}</span>
                  <input type="date" value={x.day} aria-label={text(`موعد ${x.title}`, `Date for ${x.title}`)} disabled={busy} onChange={(e) => void planDate(x.content!, e.target.value || null)} />
                  <button className="mw-icon-btn" disabled={busy} onClick={() => void planDate(x.content!, null)} aria-label={text('أزل الموعد', 'Clear the date')}><X size={13} /></button>
                </li>
              ))}</ul>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
