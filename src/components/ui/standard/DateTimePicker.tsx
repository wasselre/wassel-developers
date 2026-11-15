import { useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from './Button';
import { DateChoices } from './DateChoices';
import {
  formatDate,
  formatDateTime,
  hijriLine,
  normalizeDateTimeValue,
  normalizeDateValue,
  normalizeTimeValue,
  timesBetween,
} from './dates';
import { standardDirection, useStandardLanguage } from './language';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { TimeChoices, type TimeSlots } from './TimeChoices';
import './tokens.css';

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
  const timeHeadValue = draftDate
    ? ready
      ? formatDateTime(draftDate, draftTime, current, language)
      : `${formatDate(draftDate, current, language)} · ${language === 'ar' ? 'اختر الوقت' : 'Choose a time'}`
    : '';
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
              <p className="standard-picker__summary" title={timeHeadValue}>
                <bdi>{timeHeadValue}</bdi>
                {showHijri && <small>{language === 'ar' ? 'الموافق' : 'Hijri:'} {hijriLine(draftDate, language)}</small>}
              </p>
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
