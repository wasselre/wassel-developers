import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, FileWarning, Info, Plus, Send, StickyNote } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { formatDate } from '@/components/ui/standard/dates';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useHas } from '@/lib/access/useAccess';
import type { Content } from '@/lib/marketingOS/app';
import { ThumbSigner } from '../components/Thumb';
import { isImageAsset } from '../lib/assetUrls';
import { MarketingReadFeedback, useMarketingAction, useMarketingDraft, useMarketingRead } from '../MarketingFeedback';
import { useStudio } from '../StudioWorkspace';
import { type Note, type PlanResult } from './api';
import { CalendarBox, type CalendarBoxState, type NoteDraft } from './CalendarBox';
import { CalendarDays } from './CalendarDays';
import { calendarEntries, dayInRange, dayItems, entryState, KIND, lifecycle, MONTH_ITEMS, rangeTitle, shownWeeks, STALE, stepAnchor, undatedWorks, type CalendarEntry, type CalendarView } from './CalendarModel';
import { CalendarTray } from './CalendarTray';
import { useCanOpen, useWorkspace } from './context';
import { blocksRelease, counted, riyadhDay, riyadhInstant, WORDS } from './facts';
import { contentAsset, PostChip, type PostTone } from './PostChip';
import './calendar.css';

// A shape for every kind, so the calendar never relies on colour alone.
const ICON: Record<PostTone, JSX.Element> = { planned: <CalendarClock />, scheduled: <Send />, published: <CheckCircle2 />, attention: <AlertTriangle /> };
/** More works than one tray row ever shows on a wide screen, so the tray's pictures are asked for once. */
const TRAY_MOST = 6;
/** Narrower than this, seven columns cannot hold a name; the days are listed instead, as on a phone. */
const GRID_LEAST = 640;

/** /m/calendar: the plan. A date here sends nothing; the platform schedule is the Publishing page's. */
export function CalendarPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canOpen = useCanOpen();
  const canPlan = useHas('marketing', 'content.plan');
  const phone = useNarrowScreen();
  const navigate = useNavigate();
  const { data, text, ar, instagram } = s;
  const language = ar ? 'ar' : 'en';
  const today = riyadhDay(new Date().toISOString())!;
  const [view, setView] = useState<CalendarView>('month');
  const [anchor, setAnchor] = useState(today);
  const [box, setBox] = useState<CalendarBoxState | null>(null);
  const [noteForm, setNoteForm, clearNoteDraft] = useMarketingDraft<NoteDraft | null>('marketing-calendar-note', null, { ready: true, canEdit: canPlan, version: 'new-note', clean: (value) => {
    const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return typeof row.day === 'string' && typeof row.body === 'string' ? { day: row.day, body: row.body.slice(0, 500), project: typeof row.project === 'string' && s.data.projects.some((project) => project.id === row.project) ? row.project : '' } : null;
  } });
  const { busy, run, bind, feedback } = useMarketingAction();
  const undo = useOptionalUndo();
  const [message, setMessage] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Note | null>(null);

  const weeks = useMemo(() => shownWeeks(view, anchor), [view, anchor]);
  const from = weeks[0]?.[0] ?? today, to = weeks[weeks.length - 1]?.[6] ?? today;
  const notesRead = useMarketingRead(() => w.api.view<Note[]>('notes', { from, to }), [from, to]);
  const loadNotes = notesRead.reload;
  const notes = useMemo(() => (notesRead.data ?? []).filter((x) => !s.project || !x.project_id || x.project_id === s.project), [notesRead.data, s.project]);
  const entries = useMemo(() => calendarEntries(data, s.project, w.freshness), [data, s.project, w.freshness]);
  const undated = useMemo(() => undatedWorks(data, s.project), [data, s.project]);
  const nothing = !entries.length && !undated.length;
  const itemsOf = (day: string) => dayItems(day, entries, notes);

  // The standard's words and Latin digits (B6.1, B6.3): «الأحد 8 نوفمبر», «نوفمبر 2026».
  const dayName = (day: string) => formatDate(day, new Date(), language);
  const title = rangeTitle(view, anchor, language);

  /* ── what a person does here ─────────────────────────────────────────── */
  const open = (next: CalendarBoxState | null) => { setRemoved(null); setBox(next); };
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
  const afterNote = () => open(box?.kind === 'note' && box.back ? { kind: 'day', day: box.back } : null);
  const addNote = bind('add-calendar-note', async () => {
    if (!noteForm || !noteForm.body.trim() || !dayInRange(noteForm.day) || !canPlan) return;
    await w.api.act('note_add', { day: noteForm.day, body: noteForm.body.trim(), project_id: noteForm.project || null });
    clearNoteDraft(null); afterNote(); setMessage(text('حُفظت الملاحظة.', 'The note is saved.')); await loadNotes();
  }, undefined, busy || !canPlan || !noteForm?.body.trim() || !dayInRange(noteForm?.day ?? ''));
  const restoreNote = (note: Note) => run(async () => { await w.api.act('note_restore', { id: note.id }); setRemoved(null); await loadNotes(); });
  async function archiveNote(note: Note) {
    await run(async () => {
      await w.api.act('note_archive', { id: note.id }); setMessage(null);
      // The undo bar sits under an open pop-up, so a note removed inside the day box is brought back from there.
      if (box) setRemoved(note);
      else undo?.show({ message: text('حُذفت الملاحظة.', 'The note was removed.'), duration: 5000, undo: async () => { if (!await restoreNote(note)) throw new Error('note_restore_refused'); } });
      await loadNotes();
    });
  }
  /** A note being written keeps its words when the pop-up is closed; opened from a day, it takes that day. */
  const typed = noteForm?.body.trim() ? noteForm : null;
  const openNote = (day?: string, back?: string) => {
    setNoteForm(typed ? { ...typed, day: day ?? typed.day } : { day: day ?? today, body: '', project: s.project });
    setMessage(null); open({ kind: 'note', back });
  };
  const dropWork = (day: string, id: string) => {
    const planned = entries.find((x) => x.content.id === id && x.movable);
    if (!canPlan || busy || (!planned && !undated.some((x) => x.id === id)) || planned?.day === day) return;
    setMessage(null); open({ kind: 'day', day, offer: id });
  };
  const offered = box?.kind === 'day' && box.offer ? data.content.find((x) => x.id === box.offer) : undefined;

  // A saved date can take away the button that opened the pop-up; the result line then takes the focus, not the page's top.
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (box || !message) return;
    const timer = window.setTimeout(() => { if (document.activeElement === document.body) result.current?.focus({ preventScroll: true }); }, 30);
    return () => window.clearTimeout(timer);
  }, [box, message]);

  const panel = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const measure = () => setTight(node.clientWidth > 0 && node.clientWidth < GRID_LEAST);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const list = phone || tight;

  /* ── the chips, and one request for the pictures on screen ───────────── */
  const staleWords = (on: boolean) => on ? text(...STALE) : undefined;
  const link = (path: string) => canOpen(path) ? path : undefined;
  const entryChip = (entry: CalendarEntry, size: 'compact' | 'card') => (
    <PostChip size={size} title={entry.title} asset={entry.asset} platform={entry.platform} icon={ICON[entry.tone]} tone={entry.tone} state={entryState(entry, data, text)} flag={staleWords(entry.stale)} to={link(entry.to)} />
  );
  const workChip = (work: Content, size: 'compact' | 'card') => (
    <PostChip size={size} title={work.title} asset={contentAsset(data, work.id)} tone="planned" state={lifecycle(work, data, text)} flag={staleWords(blocksRelease(w.freshness[work.id]))} to={link(`/m/content/${work.id}`)} />
  );
  const pictures = useMemo(() => {
    const short = view === 'month' && !list, month = anchor.slice(0, 7);
    const days = weeks.flat().filter((day) => !list || view === 'week' || day.startsWith(month));
    const items = days.flatMap((day) => dayItems(day, entries, notes).slice(0, short && !(box?.kind === 'day' && box.day === day) ? MONTH_ITEMS : undefined));
    const works = box?.kind === 'dates' ? undated : phone ? [] : undated.slice(0, TRAY_MOST);
    return [...items.map((item) => item.kind === 'entry' ? item.entry.asset : null), ...[...works, ...(offered ? [offered] : [])].map((work) => contentAsset(data, work.id))]
      .filter((asset) => asset && isImageAsset(asset));
  }, [view, phone, list, anchor, weeks, entries, notes, undated, data, box, offered]);

  const lines = <>{feedback}<div role="status" aria-live="polite" className="cal-live">{message && <p ref={result} tabIndex={-1} className="cal-message">{message}</p>}</div></>;
  const Back = ar ? ChevronRight : ChevronLeft, Next = ar ? ChevronLeft : ChevronRight;
  const noteLabel = text('ملاحظة', 'Note');
  return (
    <ThumbSigner rows={pictures}>
      <div className="cal">
        <PageTop title={text('التقويم', 'Calendar')} phone={phone}
          help={{ topic: text('التقويم', 'Calendar'), content: <>
            <p>{text(
              'خطّط مواعيد التصاميم والمنشورات هنا. الموعد المخطط لا يرسل شيئًا؛ الإرسال إلى المنصة يتم من صفحة النشر بعد الاعتماد. تغيير الموعد ينقل مواعيد الخطوات المفتوحة المحسوبة منه.',
              'Plan when designs and posts should go out. A planned date sends nothing; handing a post to the platform happens on Publishing, after approval. Moving a date moves the open steps planned from it.')}</p>
            {canPlan && <p>{list
              ? text('افتح «بلا موعد» لتختار موعد عمل، أو اضغط على يوم لتغيّر موعد ما فيه. لا يُحفظ شيء قبل أن تضغط «حفظ».', 'Open “No date yet” to give a work its date, or press a day to change what is on it. Nothing is saved until you press Save.')
              : text('اسحب عملًا إلى يوم، أو اختر موعده من زر التاريخ، أو اضغط على رقم اليوم لتفتحه. لا يُحفظ شيء قبل أن تضغط «حفظ».', 'Drag a work onto a day, use its date button, or press a day’s number to open it. Nothing is saved until you press Save.')}</p>}
          </> }}
          views={<ViewSwitch id="calendar-view" panelId="calendar-panel" label={text('عرض التقويم', 'Calendar view')} value={view} onChange={(next) => setView(next as CalendarView)}
            items={[{ key: 'month', label: text('شهر', 'Month') }, { key: 'week', label: text('أسبوع', 'Week') }]} />}
          secondaryButton={canPlan && !phone ? { label: noteLabel, onClick: () => openNote() } : undefined} />

        <div className="cal-bar">
          <div className="cal-step">
            <IconButton icon={<Back />} onClick={() => setAnchor(stepAnchor(view, anchor, -1, today))} label={view === 'week' ? text('الأسبوع السابق', 'Previous week') : text('الشهر السابق', 'Previous month')} />
            <h2 aria-live="polite">{title}</h2>
            <IconButton icon={<Next />} onClick={() => setAnchor(stepAnchor(view, anchor, 1, today))} label={view === 'week' ? text('الأسبوع التالي', 'Next week') : text('الشهر التالي', 'Next month')} />
          </div>
          <Button tone="secondary" onClick={() => setAnchor(today)}>{text('اليوم', 'Today')}</Button>
          {!instagram.activated && <p className="cal-off" role="note"><Info aria-hidden /><span>{text('النشر التلقائي غير مفعّل لشركتك. التخطيط والمراجعة يعملان بدون أي حساب متصل.', 'Automatic posting is off for your company. Planning and review work without any connected account.')}</span></p>}
        </div>

        {(notesRead.error || notesRead.denied) && <MarketingReadFeedback reads={[notesRead]} />}
        {!box && lines}
        {typed && !box && canPlan && (
          <div className="cal-kept"><StickyNote aria-hidden /><span>{text('ملاحظة لم تُحفظ:', 'Unsaved note:')} <bdi>{typed.body}</bdi></span>
            <Button tone="quiet" onClick={() => openNote()}>{text('أكمل الملاحظة', 'Continue')}</Button></div>
        )}
        <CalendarTray works={undated} phone={phone} drag={!list} canPlan={canPlan} busy={busy} text={text} chip={(work) => workChip(work, 'compact')}
          onDate={(work) => { setMessage(null); open({ kind: 'dates', only: work.id }); }} onAll={() => { setMessage(null); open({ kind: 'dates' }); }}
          none={nothing ? <EmptyLine message={text('لا أعمال بعد. ما يُصنع في «الطلبات» يظهر هنا.', 'No works yet. What is made in Requests shows here.')} action={canOpen('/m/content') ? { label: text('افتح الطلبات', 'Open Requests'), onClick: () => navigate(s.href('/m/content')) } : undefined} /> : undefined} />

        <div ref={panel} id="calendar-panel" role="tabpanel" aria-labelledby={viewSwitchTabId('calendar-view', view)} aria-busy={notesRead.loading || undefined}>
          <CalendarDays view={view} weeks={weeks} month={anchor.slice(0, 7)} title={title} today={today} list={list} canPlan={canPlan} busy={busy} text={text} dayName={dayName} itemsOf={itemsOf} chip={entryChip}
            onDay={(day) => { setMessage(null); open({ kind: 'day', day }); }} onNote={(day) => openNote(day)} onRemoveNote={(note) => void archiveNote(note)} onDropWork={dropWork} />
        </div>
        <ul className="cal-legend" aria-label={text('دليل العلامات', 'Legend')}>
          {(Object.keys(KIND) as PostTone[]).map((tone) => <li key={tone} className={tone}><span aria-hidden="true">{ICON[tone]}</span>{text(...KIND[tone])}</li>)}
          <li className="stale"><FileWarning aria-hidden />{text(...STALE)}</li>
        </ul>

        {canPlan && phone && <PhoneBar label={noteLabel} onClick={() => openNote()} />}
        <CalendarBox box={box} onClose={() => open(null)} text={text} dayName={dayName} phone={phone} busy={busy} canPlan={canPlan} lines={lines} itemsOf={itemsOf} undated={undated} offered={offered}
          chip={(entry) => entryChip(entry, 'card')} workChip={(work) => workChip(work, 'card')} planDate={planDate}
          onRemoveNote={(note) => void archiveNote(note)} onRestoreNote={removed ? () => void restoreNote(removed) : undefined}
          note={noteForm} projects={data.projects} setNote={setNoteForm} onSaveNote={() => void addNote()} onCancelNote={() => { clearNoteDraft(null); afterNote(); }} onAddNote={(day) => openNote(day, day)} />
      </div>
    </ThumbSigner>
  );
}

/** P13.S9.2: the page's button stays in the app's fixed bottom bar; the undo bar and the page's end keep clear of it. */
function PhoneBar({ label, onClick }: { label: string; onClick: () => void }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--standard-frame-bottom', '72px');
    return () => { root.style.removeProperty('--standard-frame-bottom'); };
  }, []);
  return <><div aria-hidden="true" style={{ height: 72 }} />
    <div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button tone="secondary" icon={<Plus />} fullWidth onClick={onClick}>{label}</Button></div></div></>;
}
