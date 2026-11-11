import { useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { DateChoices } from './DateChoices';
import { formatDate, hijriLine } from './dates';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import './tokens.css';

export interface DatePickerProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  allowPast?: boolean;
  min?: string;
  max?: string;
  showHijri?: boolean;
  now?: Date;
}

export function DatePicker({
  label,
  value,
  onChange,
  placeholder = 'اختر التاريخ',
  disabled = false,
  allowPast = false,
  min,
  max,
  showHijri = false,
  now,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const current = now ?? new Date();

  return (
    <div ref={containerRef} className="standard-picker standard-date-picker">
      <PickerTrigger
        label={label}
        value={value ? formatDate(value, current) : ''}
        placeholder={placeholder}
        open={open}
        onClick={() => setOpen((shown) => !shown)}
        icon={<CalendarDays />}
        disabled={disabled}
      />
      {showHijri && value && <p className="standard-picker__hijri">الموافق {hijriLine(value)}</p>}
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={containerRef}>
        <DateChoices
          value={value}
          now={current}
          allowPast={allowPast}
          min={min}
          max={max}
          onSelect={(date) => {
            onChange(date);
            setOpen(false);
          }}
        />
      </PickerPanel>
    </div>
  );
}
