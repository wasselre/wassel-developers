import { useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { standardDirection, useStandardLanguage } from './language';
import { formatTime, normalizeTimeValue } from './dates';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { TimeChoices, type TimeSlots } from './TimeChoices';
import './tokens.css';

export interface TimePickerProps {
  label: string;
  date?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  step?: number;
  from: string;
  to: string;
  slots?: TimeSlots;
  now?: Date;
  allowPast?: boolean;
}

export function TimePicker({
  label,
  date = '',
  value,
  onChange,
  placeholder,
  disabled = false,
  step = 30,
  from,
  to,
  slots,
  now,
  allowPast = false,
}: TimePickerProps) {
  const language = useStandardLanguage();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const normalizedValue = normalizeTimeValue(value);

  return (
    <div ref={containerRef} className="standard-picker standard-time-picker" dir={standardDirection(language)}>
      <PickerTrigger
        label={label}
        value={normalizedValue ? formatTime(normalizedValue, language) : ''}
        placeholder={placeholder ?? (language === 'ar' ? 'اختر الوقت' : 'Choose a time')}
        open={open}
        onClick={() => setOpen((shown) => !shown)}
        icon={<Clock3 />}
        disabled={disabled}
      />
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={containerRef}>
        <TimeChoices
          date={date}
          value={normalizedValue}
          onSelect={(time) => {
            onChange(time);
            setOpen(false);
          }}
          step={step}
          from={from}
          to={to}
          slots={slots}
          now={now}
          allowPast={allowPast}
        />
      </PickerPanel>
    </div>
  );
}
