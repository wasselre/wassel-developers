import { useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { formatTime } from './dates';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { TimeChoices, type TimeSlot } from './TimeChoices';
import './tokens.css';

export interface TimePickerProps {
  label: string;
  date: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  step?: number;
  from?: string;
  to?: string;
  slots?: TimeSlot[];
  now?: Date;
}

export function TimePicker({
  label,
  date,
  value,
  onChange,
  placeholder = 'اختر الوقت',
  disabled = false,
  step = 30,
  from = '09:00',
  to = '17:00',
  slots,
  now,
}: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={containerRef} className="standard-picker standard-time-picker">
      <PickerTrigger
        label={label}
        value={value ? formatTime(value) : ''}
        placeholder={placeholder}
        open={open}
        onClick={() => setOpen((shown) => !shown)}
        icon={<Clock3 />}
        disabled={disabled}
      />
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={containerRef}>
        <TimeChoices
          date={date}
          value={value}
          onSelect={(time) => {
            onChange(time);
            setOpen(false);
          }}
          step={step}
          from={from}
          to={to}
          slots={slots}
          now={now}
        />
      </PickerPanel>
    </div>
  );
}
