import { useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { DateChoices } from './DateChoices';
import { formatDate, hijriLine, normalizeDateValue } from './dates';
import { standardDirection, useStandardLanguage } from './language';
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
  clearable?: boolean;
  optional?: boolean;
  /** Past mode (DateChoices): yesterday and the past week instead of tomorrow and the next week; on when max <= today unless past={false}. */
  past?: boolean;
}

export function DatePicker({
  label,
  value,
  onChange,
  placeholder,
  disabled = false,
  allowPast = false,
  min,
  max,
  showHijri = false,
  now,
  clearable = false,
  optional = false,
  past,
}: DatePickerProps) {
  const language = useStandardLanguage();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const current = now ?? new Date();
  const normalizedValue = normalizeDateValue(value);
  const canClear = clearable || optional;

  return (
    <div ref={containerRef} className="standard-picker standard-date-picker" dir={standardDirection(language)}>
      <PickerTrigger
        label={label}
        value={normalizedValue ? formatDate(normalizedValue, current, language) : ''}
        placeholder={placeholder ?? (language === 'ar' ? 'اختر التاريخ' : 'Choose a date')}
        open={open}
        onClick={() => setOpen((shown) => !shown)}
        onClear={canClear ? () => {
          onChange('');
          setOpen(false);
        } : undefined}
        clearLabel={language === 'ar' ? 'مسح التاريخ' : 'Clear date'}
        icon={<CalendarDays />}
        disabled={disabled}
      />
      {showHijri && normalizedValue && (
        <p className="standard-picker__hijri">{language === 'ar' ? 'الموافق' : 'Hijri:'} {hijriLine(normalizedValue, language)}</p>
      )}
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={containerRef}>
        <DateChoices
          value={normalizedValue}
          now={current}
          allowPast={allowPast}
          min={min}
          max={max}
          clearable={canClear}
          past={past}
          onSelect={(date) => {
            onChange(date);
            setOpen(false);
          }}
        />
      </PickerPanel>
    </div>
  );
}
