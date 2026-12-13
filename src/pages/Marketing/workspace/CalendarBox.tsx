import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import type { Content, Project } from '@/lib/marketingOS/app';
import { MarketingSelect } from '../StandardControls';
import type { Note } from './api';
import { NoteRow } from './CalendarDays';
import { dayInRange, type CalendarEntry, type DayItem, type Text } from './CalendarModel';
import { CalendarPlanDate } from './CalendarPlanDate';
import { riyadhDay } from './facts';

/** The one pop-up of the calendar; moving from a day to its note form changes what is in it, never a second pop-up. */
export type CalendarBoxState =
  /** A day; with `offer`, a work was dropped on it and waits for Save. */
  | { kind: 'day'; day: string; offer?: string }
  /** The works with no date: one of them, or all. */
  | { kind: 'dates'; only?: string }
  /** The note form; `back` is the day it was opened from. */
  | { kind: 'note'; back?: string };
export interface NoteDraft { day: string; body: string; project: string }

export interface CalendarBoxProps {
  box: CalendarBoxState | null;
  onClose: () => void;
  text: Text;
  dayName: (day: string) => string;
  today: string;
  phone: boolean;
  busy: boolean;
  canPlan: boolean;
  /** The failure banner and the last result, shown here while the pop-up covers the page's own. */
  lines: ReactNode;
  itemsOf: (day: string) => DayItem[];
  undated: Content[];
  /** The work that was dropped on the open day. */
  offered: Content | undefined;
  chip: (entry: CalendarEntry) => ReactNode;
  workChip: (work: Content) => ReactNode;
  planDate: (work: Content, day: string | null) => Promise<boolean>;
  onRemoveNote: (note: Note) => void;
  /** A note was just removed from here; bring it back. */
  onRestoreNote?: () => void;
  note: NoteDraft | null;
  projects: Project[];
  setNote: (note: NoteDraft) => void;
  onSaveNote: () => void;
  onCancelNote: () => void;
  onAddNote: (day: string) => void;
}

const focusFirst = (input: HTMLInputElement | HTMLTextAreaElement | null) => { input?.setAttribute('data-overlay-initial-focus', ''); };

export function CalendarBox({ box, onClose, text, dayName, today, phone, busy, canPlan, lines, itemsOf, undated, offered, chip, workChip, planDate, onRemoveNote, onRestoreNote, note, projects, setNote, onSaveNote, onCancelNote, onAddNote }: CalendarBoxProps) {
  if (box?.kind === 'note') {
    if (!note) return null;
    const reason = !note.body.trim() ? text('اكتب الملاحظة أولاً.', 'Write the note first.')
      : !dayInRange(note.day) ? text('اختر تاريخًا بين سنة مضت وثلاث سنوات قادمة.', 'Choose a date from a year ago to three years ahead.') : undefined;
    return (
      <Overlay open onClose={onClose} title={text('ملاحظة جديدة', 'New note')}
        primary={{ label: text('حفظ', 'Save'), onClick: onSaveNote, busy, disabledReason: reason }}
        secondary={{ label: text('إلغاء', 'Cancel'), onClick: onCancelNote }}>
        <div className="cal-box">
          {lines}
          <TextField label={text('الملاحظة', 'Note')} value={note.body} disabled={busy} maxLength={500} autoFocus inputRef={focusFirst}
            onChange={(body) => setNote({ ...note, body })} placeholder={text('مثال: يوم فتح المبيعات في الموقع', 'For example: sales open at the site')} />
          <DatePicker label={text('اليوم', 'Day')} value={note.day} disabled={busy} allowPast onChange={(day) => setNote({ ...note, day })} />
          {projects.length > 0 && (
            <MarketingSelect label={text('المشروع', 'Project')} value={note.project} disabled={busy} onChange={(event) => setNote({ ...note, project: event.target.value })}>
              <option value="">{text('كل المشاريع', 'All projects')}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
            </MarketingSelect>
          )}
        </div>
      </Overlay>
    );
  }

  if (box?.kind === 'dates') {
    const works = box.only ? undated.filter((work) => work.id === box.only) : undated;
    return (
      <Overlay open onClose={onClose} size={box.only || phone ? 'default' : 'wide'} title={box.only ? text('اختر موعدًا', 'Choose a date') : text('بلا موعد', 'No date yet')}>
        <div className={`cal-box${box.only || phone ? '' : ' cal-box--all'}`}>
          {lines}
          {works.length === 0 && <EmptyLine message={text('كل الأعمال لها موعد.', 'Everything has a date.')} />}
          {works.map((work) => (
            <div key={work.id} className="cal-box-item">
              {workChip(work)}
              {canPlan && <CalendarPlanDate recordId={work.id} title={work.title} value="" text={text} disabled={busy} main={Boolean(box.only)} onCommit={(day) => planDate(work, day)} onSaved={box.only ? onClose : undefined} />}
            </div>
          ))}
        </div>
      </Overlay>
    );
  }

  if (!box) return null;
  const items = itemsOf(box.day).filter((item) => item.kind === 'note' || item.entry.content.id !== offered?.id);
  return (
    <Overlay open onClose={onClose} title={dayName(box.day)}>
      <div className="cal-box">
        {box.day === today && <p className="cal-box-today"><strong>{Number(today.slice(8))}</strong> {text('اليوم', 'Today')}</p>}
        {lines}
        {offered && (
          <div className="cal-box-item cal-box-item--offer">
            {workChip(offered)}
            <CalendarPlanDate key={offered.id} recordId={offered.id} title={offered.title} value={riyadhDay(offered.target_publish_at) ?? ''} offer={box.day} main text={text} disabled={busy}
              onCommit={(day) => planDate(offered, day)} onSaved={onClose} />
            <p className="cal-hint">{text('لا يتغير شيء قبل الحفظ.', 'Nothing changes until you save.')}</p>
          </div>
        )}
        {items.map((item) => item.kind === 'note'
          ? <NoteRow key={item.key} note={item.note} text={text} disabled={busy} onRemove={canPlan ? () => onRemoveNote(item.note) : undefined} />
          : (
            <div key={item.key} className="cal-box-item">
              {chip(item.entry)}
              {canPlan && item.entry.movable && <CalendarPlanDate recordId={item.entry.content.id} title={item.entry.title} value={item.entry.day} text={text} disabled={busy}
                onCommit={(day) => planDate(item.entry.content, day)} onClear={() => void planDate(item.entry.content, null)} />}
            </div>
          ))}
        {items.length === 0 && !offered && <p className="cal-hint">{text('لا شيء في هذا اليوم بعد.', 'Nothing on this day yet.')}</p>}
        {onRestoreNote && <EmptyLine message={text('حُذفت الملاحظة.', 'The note was removed.')} action={{ label: text('تراجع', 'Undo'), onClick: onRestoreNote }} />}
        {canPlan && <div><Button tone="secondary" icon={<Plus />} disabled={busy} onClick={() => onAddNote(box.day)}>{text('أضف ملاحظة', 'Add a note')}</Button></div>}
      </div>
    </Overlay>
  );
}
