import { useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from './Button';
import { DateChoices } from './DateChoices';
import { formatDate, formatDateTime, hijriLine } from './dates';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { TimeChoices, type TimeSlot } from './TimeChoices';
import './tokens.css';

export interface DateTimePickerProps {
  label: string;
  dateValue: string;
  timeValue: string;
  onChange: (dateValue: string, timeValue: string) => void;
  placeholder?: string;
  disabled?: boolean;
  allowPast?: boolean;
  min?: string;
  max?: string;
  showHijri?: boolean;
  step?: number;
  from?: string;
  to?: string;
  slots?: TimeSlot[];
  now?: Date;
}

export function DateTimePicker({
  label,
  dateValue,
  timeValue,
  onChange,
  placeholder = 'اختر اليوم والوقت',
  disabled = false,
  allowPast = false,
  min,
  max,
  showHijri = false,
  step = 30,
  from = '09:00',
  to = '17:00',
  slots,
  now,
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<'date' | 'time'>('date');
  const [draftDate, setDraftDate] = useState(dateValue);
  const [draftTime, setDraftTime] = useState(timeValue);
  const containerRef = useRef<HTMLDivElement>(null);
  const current = now ?? new Date();
  const ready = Boolean(draftDate && draftTime);
  const triggerValue = dateValue
    ? timeValue ? formatDateTime(dateValue, timeValue, current) : formatDate(dateValue, current)
    : '';

  const openPicker = () => {
    setDraftDate(dateValue);
    setDraftTime(timeValue);
    setStage(dateValue && timeValue ? 'time' : 'date');
    setOpen(true);
  };

  return (
    <div ref={containerRef} className="standard-picker standard-date-time-picker">
      <PickerTrigger
        label={label}
        value={triggerValue}
        placeholder={placeholder}
        open={open}
        onClick={() => { if (open) setOpen(false); else openPicker(); }}
        icon={<CalendarClock />}
        disabled={disabled}
      />
      {showHijri && dateValue && <p className="standard-picker__hijri">الموافق {hijriLine(dateValue)}</p>}
      <PickerPanel
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        containerRef={containerRef}
        primary={{
          label: 'تأكيد الموعد',
          disabledReason: ready ? undefined : 'اختر اليوم والوقت أولاً.',
          onClick: () => {
            if (!ready) return;
            onChange(draftDate, draftTime);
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
            onSelect={(date) => {
              setDraftDate(date);
              if (slots?.find((slot) => slot.time === draftTime)?.taken) setDraftTime('');
              setStage('time');
            }}
          />
        ) : (
          <div>
            <Button tone="quiet" className="standard-picker__back" onClick={() => setStage('date')}>
              تعديل التاريخ
            </Button>
            <p className="standard-picker__summary">
              <bdi>{ready ? formatDateTime(draftDate, draftTime, current) : `${formatDate(draftDate, current)} · اختر الوقت`}</bdi>
              {showHijri && <small>الموافق {hijriLine(draftDate)}</small>}
            </p>
            <TimeChoices
              date={draftDate}
              value={draftTime}
              onSelect={setDraftTime}
              step={step}
              from={from}
              to={to}
              slots={slots}
              now={current}
            />
          </div>
        )}
      </PickerPanel>
    </div>
  );
}
