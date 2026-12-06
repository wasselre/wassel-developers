import { useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from './Button';
import { standardDirection, useStandardLanguage } from './language';
import {
  WEEKDAY_LETTERS,
  WEEKDAY_SHORT_ENGLISH,
  dateParts,
  formatDate,
  formatMonth,
  monthGrid,
  nextDays,
  normalizeDateValue,
  pastDays,
  pastMode,
  pastQuickPicks,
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
  clearable?: boolean;
  /**
   * Past mode, for a date that has happened (a payment, a report range): quick choices today, yesterday, two days
   * ago and a week ago, and the past seven days, all choosable. On by itself when max is today or earlier, unless
   * past={false} is passed.
   */
  past?: boolean;
}

function moveKey(key: string) {
  if (key === 'ArrowLeft' || key === 'ArrowDown') return 1;
  if (key === 'ArrowRight' || key === 'ArrowUp') return -1;
  return 0;
}

export function DateChoices({ value, onSelect, now, allowPast = false, min, max, clearable = false, past }: DateChoicesProps) {
  const language = useStandardLanguage();
  const current = now ?? new Date();
  const today = toDateValue(current);
  const normalizedValue = normalizeDateValue(value, 'DateChoices value');
  const minimum = normalizeDateValue(min, 'DatePicker min') || undefined;
  const maximum = normalizeDateValue(max, 'DatePicker max') || undefined;
  const backwards = pastMode(current, past, maximum);
  const pastAllowed = allowPast || backwards;
  const initial = normalizedValue || today;
  const initialParts = dateParts(initial);
  const [monthOpen, setMonthOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState({ year: initialParts.year, month: initialParts.month });
  const [activeDate, setActiveDate] = useState(initial);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const days = backwards ? pastDays(current, 7) : nextDays(current, 7);
  const grid = monthGrid(visibleMonth.year, visibleMonth.month);
  const weekdays = language === 'ar' ? WEEKDAY_LETTERS : WEEKDAY_SHORT_ENGLISH;
  const PreviousIcon = language === 'ar' ? ChevronRight : ChevronLeft;
  const NextIcon = language === 'ar' ? ChevronLeft : ChevronRight;

  const selectable = (date: string) => (pastAllowed || date >= today)
    && (!minimum || date >= minimum)
    && (!maximum || date <= maximum);
  const choose = (date: string) => {
    if (!date && clearable) onSelect('');
    else if (selectable(date)) onSelect(date);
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
    <div className="standard-date-choices" dir={standardDirection(language)}>
      <div className="standard-date-choices__quick" role="group" aria-label={language === 'ar' ? 'اختيارات سريعة' : 'Quick choices'}>
        {clearable && (
          <button type="button" aria-pressed={!normalizedValue} onClick={() => choose('')}>
            {language === 'ar' ? 'بدون تاريخ' : 'No date'}
          </button>
        )}
        {(backwards ? pastQuickPicks(current, language) : quickPicks(current, language)).map((pick) => (
          <button
            key={pick.label}
            type="button"
            aria-label={`${pick.label}، ${formatDate(pick.value, current, language)}`}
            aria-pressed={normalizedValue === pick.value}
            disabled={!selectable(pick.value)}
            onClick={() => choose(pick.value)}
          >
            {pick.label}
          </button>
        ))}
      </div>
      <div className="standard-date-choices__strip" role="group" aria-label={backwards
        ? (language === 'ar' ? 'الأيام السبعة الماضية' : 'Past seven days')
        : (language === 'ar' ? 'الأيام السبعة القادمة' : 'Next seven days')}>
        {days.map((date, index) => {
          const { day } = dateParts(date);
          const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
          return (
            <button
              key={date}
              ref={buttonRef(date)}
              type="button"
              className="standard-date-choices__day"
              aria-label={formatDate(date, current, language)}
              aria-pressed={normalizedValue === date}
              disabled={!selectable(date)}
              tabIndex={stripTabStop === date ? 0 : -1}
              data-picker-initial-focus={!monthOpen && stripTabStop === date ? true : undefined}
              onFocus={() => setActiveDate(date)}
              onKeyDown={(event) => stripKeydown(event, date)}
              onClick={() => choose(date)}
            >
              <span className="standard-date-choices__weekday">{weekdays[weekday]}</span>
              <span className="standard-date-choices__number" data-word={index === 0 || undefined}>{index === 0 ? (language === 'ar' ? 'اليوم' : 'Today') : day}</span>
            </button>
          );
        })}
      </div>
      {!monthOpen ? (
        <Button tone="quiet" onClick={() => setMonthOpen(true)}>{language === 'ar' ? 'تاريخ آخر' : 'Another date'}</Button>
      ) : (
        <div className="standard-date-choices__month">
          <div className="standard-date-choices__month-header">
            <IconButton
              label={language === 'ar' ? 'الشهر السابق' : 'Previous month'}
              icon={<PreviousIcon />}
              onClick={() => showMonth(visibleMonth.year, visibleMonth.month - 1)}
            />
            <h3>{formatMonth(visibleMonth.year, visibleMonth.month, language)}</h3>
            <IconButton
              label={language === 'ar' ? 'الشهر التالي' : 'Next month'}
              icon={<NextIcon />}
              onClick={() => showMonth(visibleMonth.year, visibleMonth.month + 1)}
            />
          </div>
          <div className="standard-date-choices__weekdays" aria-hidden="true">
            {weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}
          </div>
          <div className="standard-date-choices__grid" role="group" aria-label={formatMonth(visibleMonth.year, visibleMonth.month, language)}>
            {grid.map((date, index) => date ? (
              <button
                key={date}
                ref={buttonRef(date)}
                type="button"
                className="standard-date-choices__day"
                aria-label={formatDate(date, current, language)}
                aria-pressed={normalizedValue === date}
                disabled={!selectable(date)}
                tabIndex={gridTabStop === date ? 0 : -1}
                data-picker-initial-focus={monthOpen && gridTabStop === date ? true : undefined}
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
