import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { FailureBanner } from './FailureBanner';
import { standardDirection, useStandardLanguage } from './language';
import { userFacingMessage } from './UserFacingError';
import {
  formatDate,
  formatDateTime,
  formatTime,
  normalizeDateValue,
  normalizeTimeValue,
  timesBetween,
  toDateValue,
  toTimeValue,
} from './dates';

export interface TimeSlot {
  time: string;
  taken?: boolean;
}

export type TimeSlots = TimeSlot[] | ((date: string) => TimeSlot[] | Promise<TimeSlot[]>);

export interface TimeChoicesProps {
  date?: string;
  value: string;
  onSelect: (value: string) => void;
  step?: number;
  from: string;
  to: string;
  slots?: TimeSlots;
  now?: Date;
  allowPast?: boolean;
  onValueUnavailable?: () => void;
  /** Scrolls the chosen time into view once the times are shown (DateTimePicker's defaultTime). */
  revealValue?: boolean;
  /**
   * Chosen through onSelect once this day's times are shown (loaded, not failed) and it is among the free ones,
   * when nothing is chosen yet: never a time nobody saw offered (BW2-1). Once per date.
   */
  defaultValue?: string;
}

function minutes(value: string) {
  const [hour, minute] = value.split(':').map(Number);
  return hour! * 60 + minute!;
}

export function TimeChoices({
  date = '',
  value,
  onSelect,
  step = 30,
  from,
  to,
  slots,
  now,
  allowPast = false,
  onValueUnavailable,
  revealValue = false,
  defaultValue,
}: TimeChoicesProps) {
  const language = useStandardLanguage();
  const current = now ?? new Date();
  const normalizedDate = normalizeDateValue(date, 'TimePicker date');
  const normalizedValue = normalizeTimeValue(value);
  const remote = typeof slots === 'function';
  const [request, setRequest] = useState(0);
  const [remoteState, setRemoteState] = useState<{ loading: boolean; slots: TimeSlot[]; failure: { attempt: number; message: string } | null }>({
    loading: remote,
    slots: [],
    failure: null,
  });
  const failureCount = useRef(0);
  // The latest slots function, so a screen passing an inline function does not reload on every render:
  // times load once per date, language and retry.
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const currentMinutes = minutes(toTimeValue(current));
  const today = toDateValue(current);

  useEffect(() => {
    const load = slotsRef.current;
    if (!remote || typeof load !== 'function') return;
    if (!normalizedDate) {
      if (import.meta.env.DEV) console.error('TimeChoices: a slots function needs a valid date.');
      setRemoteState({ loading: false, slots: [], failure: null });
      return;
    }
    let live = true;
    setRemoteState({ loading: true, slots: [], failure: null });
    Promise.resolve()
      .then(() => load(normalizedDate))
      .then((loaded) => {
        if (!Array.isArray(loaded)) throw new Error('Time slots must be an array.');
        return loaded;
      })
      .then((loaded) => {
        if (!live) return;
        setRemoteState({ loading: false, slots: loaded, failure: null });
      })
      .catch((reason) => {
        if (!live) return;
        setRemoteState({
          loading: false,
          slots: [],
          failure: {
            attempt: ++failureCount.current,
            message: userFacingMessage(reason, language === 'ar'
              ? 'تعذر تحميل الأوقات. بياناتك ما زالت هنا.'
              : 'Could not load the times. Your data is still here.'),
          },
        });
      });
    return () => { live = false; };
  }, [language, normalizedDate, remote, request]);

  const source = remote
    ? remoteState.slots
    : slots ?? timesBetween(from, to, step).map((time) => ({ time }));
  const times: TimeSlot[] = source.flatMap((slot): TimeSlot[] => {
    const time = normalizeTimeValue(slot.time, 'Time slot');
    return time ? [{ ...slot, time }] : [];
  });
  const expired = (time: string) => !allowPast && normalizedDate === today && minutes(time) <= currentMinutes;
  const available = (slot: TimeSlot) => !slot.taken && !expired(slot.time);
  const firstAvailable = times.find(available)?.time ?? '';
  const [activeTime, setActiveTime] = useState(normalizedValue || firstAvailable);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const tabStop = times.some((slot) => slot.time === activeTime && available(slot)) ? activeTime : firstAvailable;

  useEffect(() => {
    if (!normalizedValue || !onValueUnavailable || remoteState.loading || remoteState.failure) return;
    const selected = times.find((slot) => slot.time === normalizedValue);
    if (!selected || !available(selected)) onValueUnavailable();
  });

  const showing = !(remote && (remoteState.loading || remoteState.failure));
  const preferred = normalizeTimeValue(defaultValue, 'TimeChoices defaultValue');
  const defaultedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!preferred || !showing || defaultedFor.current === normalizedDate) return;
    defaultedFor.current = normalizedDate;
    if (normalizedValue) return;
    const slot = times.find((candidate) => candidate.time === preferred);
    if (slot && available(slot)) onSelect(preferred);
  });
  const revealSlot = times.find((slot) => slot.time === normalizedValue);
  const revealTarget = revealValue && showing && revealSlot && available(revealSlot) ? normalizedValue : '';
  useEffect(() => {
    const button = revealTarget ? buttons.current.get(revealTarget) : null;
    if (!button) return;
    // Now, and once more on the next frame in case the panel was still taking its height; 'nearest' does nothing
    // once the time is visible. PickerPanel keeps the scroll position when it repositions.
    const reveal = () => button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    reveal();
    if (typeof window.requestAnimationFrame !== 'function') return;
    const frame = window.requestAnimationFrame(reveal);
    return () => window.cancelAnimationFrame(frame);
  }, [normalizedDate, revealTarget]);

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
      if (slot && available(slot)) {
        focusTime(slot.time);
        return;
      }
      next += stepDirection;
    }
  };

  const loading = remote && remoteState.loading;
  const failure = remote ? remoteState.failure : null;
  const noFreeTimes = !loading && !failure && !times.some(available);
  const groupLabel = normalizedDate
    ? `${language === 'ar' ? 'أوقات' : 'Times for'} ${formatDate(normalizedDate, current, language)}`
    : language === 'ar' ? 'الأوقات المتاحة' : 'Available times';

  return (
    <div className="standard-time-choices-wrap" dir={standardDirection(language)}>
      {loading && <p className="standard-time-choices__status" role="status">{language === 'ar' ? 'جارٍ تحميل الأوقات…' : 'Loading times…'}</p>}
      {failure && (
        <FailureBanner
          message={failure.message}
          attempt={failure.attempt}
          onRetry={() => setRequest((currentRequest) => currentRequest + 1)}
          onClose={() => setRemoteState({ loading: false, slots: [], failure: null })}
        />
      )}
      {noFreeTimes && (
        <p className="standard-time-choices__status" role="status">
          {language === 'ar' ? 'لا توجد أوقات متاحة لهذا اليوم. اختر يوماً آخر.' : 'No free times for this day. Choose another day.'}
        </p>
      )}
      {!loading && !failure && (
        <div className="standard-time-choices" role="group" aria-label={groupLabel}>
          {times.map((slot) => {
            const isExpired = expired(slot.time);
            const disabled = !available(slot);
            const reason = isExpired
              ? language === 'ar' ? 'انتهى' : 'Passed'
              : slot.taken ? language === 'ar' ? 'محجوز' : 'Taken' : '';
            const timeLabel = normalizedDate
              ? formatDateTime(normalizedDate, slot.time, current, language)
              : formatTime(slot.time, language);
            return (
              <button
                key={slot.time}
                ref={(element) => { buttons.current.set(slot.time, element); }}
                type="button"
                className="standard-time-choices__time"
                aria-label={`${timeLabel}${reason ? `${language === 'ar' ? '، ' : ', '}${reason}` : ''}`}
                aria-pressed={normalizedValue === slot.time}
                disabled={disabled}
                tabIndex={tabStop === slot.time ? 0 : -1}
                data-picker-initial-focus={tabStop === slot.time ? true : undefined}
                data-expired={isExpired || undefined}
                onFocus={() => setActiveTime(slot.time)}
                onKeyDown={(event) => keydown(event, times.indexOf(slot))}
                onClick={() => { if (available(slot)) onSelect(slot.time); }}
              >
                <span className="standard-time-choices__value"><bdi>{formatTime(slot.time, language)}</bdi></span>
                {reason && <span className="standard-time-choices__taken">{reason}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
