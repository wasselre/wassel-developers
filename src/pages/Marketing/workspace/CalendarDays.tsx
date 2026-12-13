import { useState, type DragEvent, type ReactNode } from 'react';
import { Plus, StickyNote, X } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import type { Note } from './api';
import { MONTH_ITEMS, WORK_DRAG, type CalendarEntry, type CalendarView, type DayItem, type Text } from './CalendarModel';

const WEEKDAYS: [string, string][] = [['الأحد', 'Sun'], ['الاثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri'], ['السبت', 'Sat']];

/** A planned work that can be dragged onto a day. Dragging is a shortcut: its date button or its day does the same. */
export function DragWork({ id, on, children }: { id: string; on: boolean; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <div className="cal-drag" draggable onDragStart={(event) => { event.dataTransfer.setData(WORK_DRAG, id); event.dataTransfer.effectAllowed = 'move'; }}>{children}</div>
  );
}

/** A day's note with the button that removes it. */
export function NoteRow({ note, text, onRemove, disabled }: { note: Note; text: Text; onRemove?: () => void; disabled: boolean }) {
  return (
    <div className="cal-note">
      <StickyNote aria-hidden /><bdi>{note.body}</bdi>
      {onRemove && <IconButton icon={<X />} disabled={disabled} onClick={onRemove} label={text(`احذف الملاحظة: ${note.body}`, `Remove the note: ${note.body}`)} />}
    </div>
  );
}

export interface CalendarDaysProps {
  view: CalendarView;
  weeks: string[][];
  /** YYYY-MM of the month on screen; the days around it are quiet. */
  month: string;
  title: string;
  today: string;
  /** The days one under another: a phone, or a window too narrow for seven columns. */
  list: boolean;
  canPlan: boolean;
  busy: boolean;
  text: Text;
  dayName: (day: string) => string;
  itemsOf: (day: string) => DayItem[];
  chip: (entry: CalendarEntry, size: 'compact' | 'card') => ReactNode;
  onDay: (day: string) => void;
  onNote: (day: string) => void;
  onRemoveNote: (note: Note) => void;
  onDropWork: (day: string, contentId: string) => void;
}

/** The month or the week: a grid on a computer, a list of days where seven columns are too narrow to read. */
export function CalendarDays({ view, weeks, month, title, today, list, canPlan, busy, text, dayName, itemsOf, chip, onDay, onNote, onRemoveNote, onDropWork }: CalendarDaysProps) {
  const [over, setOver] = useState<string | null>(null);
  const weekday = (index: number) => text(...WEEKDAYS[index]!);
  const openLabel = (day: string, count: number) => text(`افتح ${dayName(day)} · العناصر: ${count}`, `Open ${dayName(day)} · ${count} ${count === 1 ? 'item' : 'items'}`);
  const add = (day: string) => canPlan && (
    <IconButton className="cal-add" icon={<Plus />} onClick={() => onNote(day)} label={text(`أضف ملاحظة ليوم ${dayName(day)}`, `Add a note for ${dayName(day)}`)} />
  );
  const full = (item: DayItem) => item.kind === 'note'
    ? <NoteRow key={item.key} note={item.note} text={text} disabled={busy} onRemove={canPlan ? () => onRemoveNote(item.note) : undefined} />
    : <DragWork key={item.key} id={item.entry.content.id} on={canPlan && !busy && !list && item.entry.movable}>{chip(item.entry, 'card')}</DragWork>;

  if (list) {
    const days = weeks.flat().filter((day) => view === 'week' || (day.startsWith(month) && itemsOf(day).length > 0));
    if (!days.length) return <EmptyLine message={text(`لا شيء في ${title}.`, `Nothing in ${title} yet.`)} action={canPlan ? { label: text('أضف ملاحظة', 'Add a note'), onClick: () => onNote(month === today.slice(0, 7) ? today : `${month}-01`) } : undefined} />;
    return (
      <ol className="cal-list" aria-label={title}>
        {days.map((day) => {
          const items = itemsOf(day);
          return (
            <li key={day} className={[day === today && 'today', !items.length && 'empty'].filter(Boolean).join(' ') || undefined}>
              <div className="cal-list-side">
                <button type="button" className="cal-list-day" onClick={() => onDay(day)} aria-current={day === today ? 'date' : undefined} aria-label={openLabel(day, items.length)}>
                  <span>{weekday(new Date(`${day}T00:00:00Z`).getUTCDay())}</span><strong>{Number(day.slice(8))}</strong>
                </button>
                {add(day)}
              </div>
              {items.length > 0 && <div className="cal-list-items">{items.map(full)}</div>}
            </li>
          );
        })}
      </ol>
    );
  }

  const drop = (day: string) => canPlan ? {
    onDragOver: (event: DragEvent) => { if (busy || !event.dataTransfer.types.includes(WORK_DRAG)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (over !== day) setOver(day); },
    onDragLeave: (event: DragEvent) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver((old) => old === day ? null : old); },
    onDrop: (event: DragEvent) => { const id = event.dataTransfer.getData(WORK_DRAG); setOver(null); if (!id) return; event.preventDefault(); onDropWork(day, id); },
  } : {};
  return (
    <div className={`cal-grid cal-grid--${view}`} role="table" aria-label={title}>
      <div className="cal-row cal-weekdays" role="row">{WEEKDAYS.map((name, index) => <div key={name[1]} role="columnheader">{weekday(index)}</div>)}</div>
      {weeks.map((week) => (
        <div className="cal-row" role="row" key={week[0]}>
          {week.map((day) => {
            const items = itemsOf(day), shown = view === 'month' ? items.slice(0, MONTH_ITEMS) : items, more = items.length - shown.length;
            const quiet = view === 'month' && !day.startsWith(month);
            return (
              <div key={day} role="cell" {...drop(day)} className={['cal-day', quiet && 'outside', day < today && 'past', day === today && 'today', over === day && 'over'].filter(Boolean).join(' ')}>
                <div className="cal-day-head">
                  <button type="button" className="cal-number" onClick={() => onDay(day)} aria-current={day === today ? 'date' : undefined} aria-label={openLabel(day, items.length)}><span>{Number(day.slice(8))}</span></button>
                  {add(day)}
                </div>
                {shown.map((item) => view === 'week' ? full(item) : item.kind === 'note' ? (
                  <button key={item.key} type="button" className="cal-note-line" title={item.note.body} onClick={() => onDay(day)}><StickyNote aria-hidden /><bdi>{item.note.body}</bdi></button>
                ) : (
                  <DragWork key={item.key} id={item.entry.content.id} on={canPlan && !busy && item.entry.movable}>{chip(item.entry, 'compact')}</DragWork>
                ))}
                {more > 0 && <button type="button" className="cal-more" onClick={() => onDay(day)} aria-label={text(`+${more} أخرى، افتح ${dayName(day)}`, `+${more} more, open ${dayName(day)}`)}><span><bdi dir="ltr">+{more}</bdi> {text('أخرى', 'more')}</span></button>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
