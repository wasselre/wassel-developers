import { useRef, useState, type KeyboardEvent } from 'react';
import { formatDateTime, formatTime, timesBetween } from './dates';

export interface TimeSlot {
  time: string;
  taken?: boolean;
}

export interface TimeChoicesProps {
  date: string;
  value: string;
  onSelect: (value: string) => void;
  step?: number;
  from?: string;
  to?: string;
  slots?: TimeSlot[];
  now?: Date;
}

export function TimeChoices({
  date,
  value,
  onSelect,
  step = 30,
  from = '09:00',
  to = '17:00',
  slots,
  now,
}: TimeChoicesProps) {
  const current = now ?? new Date();
  const times: TimeSlot[] = slots ?? timesBetween(from, to, step).map((time) => ({ time }));
  const firstAvailable = times.find((slot) => !slot.taken)?.time ?? '';
  const [activeTime, setActiveTime] = useState(value || firstAvailable);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const tabStop = times.some((slot) => slot.time === activeTime && !slot.taken) ? activeTime : firstAvailable;

  const focusTime = (time: string) => {
    setActiveTime(time);
    window.setTimeout(() => buttons.current.get(time)?.focus(), 0);
  };
  const keydown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = times.length - 1;
    else if (event.key === 'ArrowLeft') next = index + 1;
    else if (event.key === 'ArrowRight') next = index - 1;
    else if (event.key === 'ArrowDown') next = index + 4;
    else if (event.key === 'ArrowUp') next = index - 4;
    else return;
    event.preventDefault();
    const stepDirection = next < index ? -1 : 1;
    while (next >= 0 && next < times.length) {
      const slot = times[next];
      if (slot && !slot.taken) {
        focusTime(slot.time);
        return;
      }
      next += stepDirection;
    }
  };

  return (
    <div className="standard-time-choices" role="group" aria-label={`أوقات ${date}`}>
      {times.map((slot) => (
        <button
          key={slot.time}
          ref={(element) => { buttons.current.set(slot.time, element); }}
          type="button"
          className="standard-time-choices__time"
          aria-label={`${formatDateTime(date, slot.time, current)}${slot.taken ? '، محجوز' : ''}`}
          aria-pressed={value === slot.time}
          disabled={slot.taken}
          tabIndex={tabStop === slot.time ? 0 : -1}
          onFocus={() => setActiveTime(slot.time)}
          onKeyDown={(event) => keydown(event, times.indexOf(slot))}
          onClick={() => { if (!slot.taken) onSelect(slot.time); }}
        >
          <span className="standard-time-choices__value"><bdi>{formatTime(slot.time)}</bdi></span>
          {slot.taken && <span className="standard-time-choices__taken">محجوز</span>}
        </button>
      ))}
    </div>
  );
}
