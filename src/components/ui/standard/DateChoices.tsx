import { useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from './Button';
import {
  WEEKDAY_LETTERS,
  dateParts,
  formatDate,
  formatMonth,
  monthGrid,
  nextDays,
  quickPicks,
  toDateValue,
} from './dates';

export interface DateChoicesProps {
  value: string;
  onSelect: (value: string) => void;
  now?: Date;
  allowPast?: boolean;
  min?: string;
  max?: string;
}

function moveKey(key: string) {
  if (key === 'ArrowLeft' || key === 'ArrowDown') return 1;
  if (key === 'ArrowRight' || key === 'ArrowUp') return -1;
  return 0;
}

export function DateChoices({ value, onSelect, now, allowPast = false, min, max }: DateChoicesProps) {
  const current = now ?? new Date();
  const today = toDateValue(current);
  const initial = value || today;
  const initialParts = dateParts(initial);
  const [monthOpen, setMonthOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState({ year: initialParts.year, month: initialParts.month });
  const [activeDate, setActiveDate] = useState(initial);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const days = nextDays(current, 7);
  const grid = monthGrid(visibleMonth.year, visibleMonth.month);

  const selectable = (date: string) => (allowPast || date >= today)
    && (!min || date >= min)
    && (!max || date <= max);
  const choose = (date: string) => {
    if (selectable(date)) onSelect(date);
  };
  const focusDate = (date: string) => {
    setActiveDate(date);
    window.setTimeout(() => buttons.current.get(date)?.focus(), 0);
  };
  const buttonRef = (date: string) => (element: HTMLButtonElement | null) => {
    buttons.current.set(date, element);
  };

  const stripKeydown = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const index = days.indexOf(date);
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = days.length - 1;
    else {
      const direction = moveKey(event.key);
      if (!direction) return;
      next = index + direction;
    }
    event.preventDefault();
    const step = next < index ? -1 : 1;
    while (next >= 0 && next < days.length) {
      const candidate = days[next];
      if (candidate && selectable(candidate)) {
        focusDate(candidate);
        return;
      }
      next += step;
    }
  };

  const gridKeydown = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const index = grid.indexOf(date);
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = grid.length - 1;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      next = index + (event.key === 'ArrowDown' ? 7 : -7);
    } else if (event.key === 'ArrowLeft') next = index + 1;
    else if (event.key === 'ArrowRight') next = index - 1;
    else return;
    event.preventDefault();
    const step = next < index ? -1 : 1;
    while (next >= 0 && next < grid.length) {
      const candidate = grid[next];
      if (candidate && selectable(candidate)) {
        focusDate(candidate);
        return;
      }
      next += step;
    }
  };

  const showMonth = (year: number, month: number) => {
    const normalized = new Date(Date.UTC(year, month, 1));
    const next = { year: normalized.getUTCFullYear(), month: normalized.getUTCMonth() };
    setVisibleMonth(next);
    const cells = monthGrid(next.year, next.month);
    const first = cells.find((date) => date && selectable(date));
    if (first) setActiveDate(first);
  };
  const gridTabStop = grid.includes(activeDate) && selectable(activeDate)
    ? activeDate
    : grid.find((date) => date && selectable(date)) ?? '';
  const stripTabStop = days.includes(activeDate) && selectable(activeDate)
    ? activeDate
    : days.find(selectable) ?? '';

  return (
    <div className="standard-date-choices">
      <div className="standard-date-choices__quick" role="group" aria-label="اختيارات سريعة">
        {quickPicks(current).map((pick) => (
          <button
            key={pick.label}
            type="button"
            aria-label={`${pick.label}، ${formatDate(pick.value, current)}`}
            aria-pressed={value === pick.value}
            disabled={!selectable(pick.value)}
            onClick={() => choose(pick.value)}
          >
            {pick.label}
          </button>
        ))}
      </div>
      <div className="standard-date-choices__strip" role="group" aria-label="الأيام السبعة القادمة">
        {days.map((date, index) => {
          const { day } = dateParts(date);
          const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
          return (
            <button
              key={date}
              ref={buttonRef(date)}
              type="button"
              className="standard-date-choices__day"
              aria-label={formatDate(date, current)}
              aria-pressed={value === date}
              disabled={!selectable(date)}
              tabIndex={stripTabStop === date ? 0 : -1}
              onFocus={() => setActiveDate(date)}
              onKeyDown={(event) => stripKeydown(event, date)}
              onClick={() => choose(date)}
            >
              <span className="standard-date-choices__weekday">{WEEKDAY_LETTERS[weekday]}</span>
              <span className="standard-date-choices__number">{index === 0 ? 'اليوم' : day}</span>
            </button>
          );
        })}
      </div>
      {!monthOpen ? (
        <Button tone="quiet" onClick={() => setMonthOpen(true)}>تاريخ آخر</Button>
      ) : (
        <div className="standard-date-choices__month">
          <div className="standard-date-choices__month-header">
            <IconButton
              label="الشهر السابق"
              icon={<ChevronRight />}
              onClick={() => showMonth(visibleMonth.year, visibleMonth.month - 1)}
            />
            <h3>{formatMonth(visibleMonth.year, visibleMonth.month)}</h3>
            <IconButton
              label="الشهر التالي"
              icon={<ChevronLeft />}
              onClick={() => showMonth(visibleMonth.year, visibleMonth.month + 1)}
            />
          </div>
          <div className="standard-date-choices__weekdays" aria-hidden="true">
            {WEEKDAY_LETTERS.map((weekday, index) => <span key={`${weekday}:${index}`}>{weekday}</span>)}
          </div>
          <div className="standard-date-choices__grid" role="group" aria-label={formatMonth(visibleMonth.year, visibleMonth.month)}>
            {grid.map((date, index) => date ? (
              <button
                key={date}
                ref={buttonRef(date)}
                type="button"
                className="standard-date-choices__day"
                aria-label={formatDate(date, current)}
                aria-pressed={value === date}
                disabled={!selectable(date)}
                tabIndex={gridTabStop === date ? 0 : -1}
                onFocus={() => setActiveDate(date)}
                onKeyDown={(event) => gridKeydown(event, date)}
                onClick={() => choose(date)}
              >
                <span className="standard-date-choices__number">{dateParts(date).day}</span>
              </button>
            ) : <span key={`empty:${index}`} className="standard-date-choices__empty" aria-hidden="true" />)}
          </div>
        </div>
      )}
    </div>
  );
}
