import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import type { Content } from '@/lib/marketingOS/app';
import { DragWork } from './CalendarDays';
import { fitCount, type Text } from './CalendarModel';

/** One chip with its date button, the space between two, and «Show all»; the same sizes as calendar.css. */
const ITEM = 232, GAP = 8, MORE = 112;

/** «No date yet»: one slim row. A work is dragged onto a day, or given a date with its button; «Show all» opens the list. */
export function CalendarTray({ works, phone, drag, canPlan, busy, text, chip, onDate, onAll, none }: {
  works: Content[]; phone: boolean; drag: boolean; canPlan: boolean; busy: boolean; text: Text;
  chip: (work: Content) => ReactNode; onDate: (work: Content) => void; onAll: () => void;
  /** Shown instead when the company has no works at all. */
  none?: ReactNode;
}) {
  const row = useRef<HTMLUListElement>(null);
  const [fit, setFit] = useState(0);
  const empty = works.length === 0;
  useLayoutEffect(() => {
    const list = row.current;
    if (!list) return;
    const measure = () => setFit(fitCount(list.clientWidth, ITEM, GAP, works.length, MORE));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [works.length, phone, empty]);

  const name = text('بلا موعد', 'No date yet');
  if (none) return <>{none}</>;
  if (empty) return <p className="cal-tray cal-tray--empty">{text('كل الأعمال لها موعد.', 'Everything has a date.')}</p>;
  if (phone) {
    const Next = text('ar', 'en') === 'ar' ? ChevronLeft : ChevronRight;
    return (
      <button type="button" className="cal-tray cal-tray--phone" onClick={onAll}>
        <CalendarPlus aria-hidden /><span>{name}</span><span className="cal-count">{works.length}</span><Next aria-hidden className="cal-tray-next" />
      </button>
    );
  }
  return (
    <section className="cal-tray" aria-labelledby="cal-undated">
      <h3 id="cal-undated">{name} <span className="cal-count">{works.length}</span></h3>
      <ul ref={row}>
        {works.slice(0, fit).map((work) => (
          <li key={work.id}>
            <DragWork id={work.id} on={drag && canPlan && !busy}>{chip(work)}</DragWork>
            {canPlan && <IconButton icon={<CalendarPlus />} disabled={busy} onClick={() => onDate(work)} title={text('اختر موعدًا', 'Choose a date')} label={text(`اختر موعد ${work.title}`, `Choose a date for ${work.title}`)} />}
          </li>
        ))}
        {fit < works.length && <li className="cal-tray-all"><Button tone="quiet" onClick={onAll}>{text('عرض الكل', 'Show all')}</Button></li>}
      </ul>
    </section>
  );
}
