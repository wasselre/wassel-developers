import { useLayoutEffect, useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from './Button';
import { DateChoices } from './DateChoices';
import {
  formatDate,
  formatDateTime,
  formatTime,
  fromDateValue,
  hijriLine,
  RIYADH_TIME_ZONE,
  toDateValue,
  normalizeDateTimeValue,
  normalizeDateValue,
  normalizeTimeValue,
  timesBetween,
} from './dates';
import { standardDirection, useStandardLanguage } from './language';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { TimeChoices, type TimeSlots } from './TimeChoices';
import './tokens.css';

/**
 * The day in fewer letters, for the time step's day line when the full day does not fit beside «تعديل التاريخ»
 * (DHI-UI-3): "Sun 15 Nov", then "15 Nov"; in Arabic «15 نوفمبر» (its weekday has no short form). The year only when
 * it is not this one.
 */
function shortDate(value: string, now: Date, language: 'ar' | 'en', weekday: boolean) {
  const otherYear = value.slice(0, 4) !== toDateValue(now).slice(0, 4);
  const text = new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB-u-ca-gregory-nu-latn', {
    timeZone: RIYADH_TIME_ZONE,
    weekday: language === 'ar' || !weekday ? undefined : 'short',
    day: 'numeric',
    month: language === 'ar' ? 'long' : 'short',
    year: otherYear ? 'numeric' : undefined,
  }).format(fromDateValue(value));
  return text.replace(/,/g, '');
}

/**
 * The time step's day line (P2.4, DG-UI-3, DHI-UI-3): the chosen day and time, in full for screen readers and as the
 * tooltip. On screen the time never shrinks and is never cut; when the full day does not fit beside it, the short day
 * shows instead, and only that part may be cut with «…» as a last resort. Measured, so it holds with any font.
 */
function TimeHeadSummary({ date, time, now, language, hijri }: { date: string; time: string; now: Date; language: 'ar' | 'en'; hijri?: string }) {
  const fullDate = formatDate(date, now, language);
  const timeText = time ? formatTime(time, language) : (language === 'ar' ? 'اختر الوقت' : 'Choose a time');
  const full = `${fullDate} · ${timeText}`;
  // The day's forms, longest first: the line shows the first that fits beside the time.
  const forms = [fullDate, shortDate(date, now, language, true), shortDate(date, now, language, false)];
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [level, setLevel] = useState(0);
  useLayoutEffect(() => {
    const summary = summaryRef.current;
    const measure = measureRef.current;
    if (!summary || !measure) return undefined;
    const fit = () => {
      const style = getComputedStyle(summary);
      // Everything is measured off screen, so what the line shows now never changes the choice (no flip-flop).
      const parts = [...measure.children] as HTMLElement[];
      const timeWidth = parts[parts.length - 1]!.offsetWidth;
      const room = summary.clientWidth - parseFloat(style.paddingInlineStart || '0') - parseFloat(style.paddingInlineEnd || '0') - timeWidth;
      const widths = parts.slice(0, -1).map((child) => child.offsetWidth);
      const first = widths.findIndex((width) => width <= room + 0.5);
      // Not even the shortest day fits beside the time: the day and the time take a line each (still within the
      // head's 64 px), so neither is cut.
      setLevel(first === -1 ? widths.length : first);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // A font arriving late or a narrower panel changes the widths.
    const observer = new ResizeObserver(fit);
    observer.observe(summary);
    for (const child of measure.children) observer.observe(child);
    return () => observer.disconnect();
  }, [full]);
  return (
    <p
      className="standard-picker__summary"
      title={full}
      data-short-date={level > 0 || undefined}
      data-two-lines={level >= forms.length || undefined}
      ref={summaryRef}
    >
      <span className="standard-visually-hidden">{full}</span>
      <bdi className="standard-picker__summary-value" aria-hidden="true">
        <span className="standard-picker__summary-date">{forms[Math.min(level, forms.length - 1)]}</span>
        <span className="standard-picker__summary-time">
          <span className="standard-picker__summary-separator">{'\u00a0· '}</span>{timeText}
        </span>
      </bdi>
      {/* Each form of the day, laid out off screen: which one fits beside the time. */}
      <span className="standard-picker__summary-measure" aria-hidden="true" ref={measureRef}>
        {forms.map((form, index) => <span key={index}>{form}</span>)}
        <span>{'\u00a0· '}{timeText}</span>
      </span>
      {hijri && <small>{hijri}</small>}
    </p>
  );
}

interface DateTimePickerBaseProps {
  label: string;
  placeholder?: string;
  disabled?: boolean;
  allowPast?: boolean;
  min?: string;
  max?: string;
  showHijri?: boolean;
  step?: number;
  from: string;
  to: string;
  slots?: TimeSlots;
  now?: Date;
  clearable?: boolean;
  optional?: boolean;
  confirmLabel?: string;
  /**
   * Once a day is picked, this time ("19:00" for visits) is chosen and scrolled into view, when that day offers it
   * free; otherwise nothing is chosen, as without it.
   */
  defaultTime?: string;
}

export type DateTimePickerProps = DateTimePickerBaseProps & (
  | {
    value: string;
    onChange: (value: string) => void;
    dateValue?: never;
    timeValue?: never;
  }
  | {
    dateValue: string;
    timeValue: string;
    onChange: (dateValue: string, timeValue: string) => void;
    value?: never;
  }
);

export function DateTimePicker(props: DateTimePickerProps) {
  const {
    label,
    placeholder,
    disabled = false,
    allowPast = false,
    min,
    max,
    showHijri = false,
    step = 30,
    from,
    to,
    slots,
    now,
    clearable = false,
    optional = false,
    confirmLabel,
    defaultTime,
  } = props;
  const language = useStandardLanguage();
  const singleValue = props.value !== undefined || props.dateValue === undefined;
  const combined = singleValue
    ? normalizeDateTimeValue(props.value)
    : {
      date: normalizeDateValue(props.dateValue, 'DateTimePicker dateValue'),
      time: normalizeTimeValue(props.timeValue, 'DateTimePicker timeValue'),
    };
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<'date' | 'time'>('date');
  const [draftDate, setDraftDate] = useState(combined.date);
  const [draftTime, setDraftTime] = useState(combined.time);
  const containerRef = useRef<HTMLDivElement>(null);
  const current = now ?? new Date();
  const preferredTime = normalizeTimeValue(defaultTime, 'DateTimePicker defaultTime');
  const ready = Boolean(draftDate && draftTime);
  const canClear = clearable || optional;
  const triggerValue = combined.date
    ? combined.time
      ? formatDateTime(combined.date, combined.time, current, language)
      : formatDate(combined.date, current, language)
    : '';

  const commit = (date: string, time: string) => {
    if (singleValue) {
      const onChange = props.onChange as (value: string) => void;
      onChange(date && time ? `${date}T${time}` : '');
    } else {
      const onChange = props.onChange as (dateValue: string, timeValue: string) => void;
      onChange(date, time);
    }
  };

  const clear = () => {
    setDraftDate('');
    setDraftTime('');
    setStage('date');
    commit('', '');
    setOpen(false);
  };

  const offeredTime = (time: string) => {
    if (typeof slots === 'function') return true;
    if (Array.isArray(slots)) return slots.some((slot) => slot.time === time);
    try {
      return timesBetween(from, to, step).includes(time);
    } catch {
      return false;
    }
  };

  const openPicker = () => {
    setDraftDate(combined.date);
    setDraftTime(combined.time);
    // A time that is not one of the picker's own times (a default "now" such as 9:12) would show nothing chosen:
    // the picker then opens on the date step instead (forms UI-5).
    setStage(combined.date && combined.time && offeredTime(combined.time) ? 'time' : 'date');
    setOpen(true);
  };

  return (
    <div ref={containerRef} className="standard-picker standard-date-time-picker" dir={standardDirection(language)}>
      <PickerTrigger
        label={label}
        value={triggerValue}
        placeholder={placeholder ?? (language === 'ar' ? 'اختر اليوم والوقت' : 'Choose a date and time')}
        open={open}
        onClick={() => { if (open) setOpen(false); else openPicker(); }}
        onClear={canClear ? clear : undefined}
        clearLabel={language === 'ar' ? 'مسح التاريخ والوقت' : 'Clear date and time'}
        icon={<CalendarClock />}
        disabled={disabled}
      />
      {showHijri && combined.date && (
        <p className="standard-picker__hijri">{language === 'ar' ? 'الموافق' : 'Hijri:'} {hijriLine(combined.date, language)}</p>
      )}
      <PickerPanel
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        containerRef={containerRef}
        primary={{
          label: confirmLabel ?? (language === 'ar' ? 'تأكيد الموعد' : 'Confirm appointment'),
          disabledReason: ready ? undefined : language === 'ar' ? 'اختر اليوم والوقت أولاً.' : 'Choose a date and time first.',
          onClick: () => {
            if (!ready) return;
            commit(draftDate, draftTime);
            setOpen(false);
          },
        }}
      >
        {stage === 'date' ? (
          <DateChoices
            value={draftDate}
            now={current}
            allowPast={allowPast}
            min={min}
            max={max}
            clearable={canClear}
            onSelect={(date) => {
              if (!date) {
                clear();
                return;
              }
              setDraftDate(date);
              // No time yet: TimeChoices chooses defaultTime once the day's times are shown and it is free there.
              setDraftTime('');
              setStage('time');
            }}
          />
        ) : (
          <div>
            {/* The day, the full value and «تعديل التاريخ» stay in view above the scrolling times (P2.4). */}
            <div className="standard-picker__time-head">
              <Button tone="quiet" className="standard-picker__back" onClick={() => setStage('date')}>
                {language === 'ar' ? 'تعديل التاريخ' : 'Change date'}
              </Button>
              <TimeHeadSummary
                date={draftDate}
                time={ready ? draftTime : ''}
                now={current}
                language={language}
                hijri={showHijri ? `${language === 'ar' ? 'الموافق' : 'Hijri:'} ${hijriLine(draftDate, language)}` : undefined}
              />
            </div>
            <TimeChoices
              date={draftDate}
              value={draftTime}
              onSelect={setDraftTime}
              onValueUnavailable={() => setDraftTime('')}
              step={step}
              from={from}
              to={to}
              slots={slots}
              now={current}
              allowPast={allowPast}
              revealValue={Boolean(preferredTime)}
              defaultValue={preferredTime || undefined}
            />
          </div>
        )}
      </PickerPanel>
    </div>
  );
}
