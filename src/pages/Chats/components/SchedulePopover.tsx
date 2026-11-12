import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Num } from '@/components/ui/standard/Num';
import { addDays, toDateValue, toTimeValue } from '@/components/ui/standard/dates';
import { standardDirection, type StandardLanguage } from '@/components/ui/standard/language';
import { clockTime, whenText } from './chatFormat';
import './chats.css';

/**
 * Shared "schedule send" pop-up — quick presets (in 1 hour / tonight 8 PM /
 * tomorrow 10 AM / tomorrow 8 PM) + a custom date and time. Confirms with a
 * future ISO datetime (`deliverAt`) that the delivery queue honors.
 *
 * Used by every send surface: the open-chat Composer, StartChatModal (new
 * conversations — incl. the Project Finder / Client Options / advertiser
 * flows), SendUnitsPdfModal and SendDocumentModal.
 *
 * Design standard: the standard pop-up (P3.5: a sheet on a phone, a centred card on a computer), replacing the
 * pop-up it is opened from when that is a standard one (P3.6); the standard date and time picker instead of the
 * browser's box (P2.1); every time in Riyadh time with Latin digits (C4, B6.1). `align` is kept for the callers
 * and no longer needed.
 */

/** Format a deliverAt for messages and the scheduled strip — «اليوم 8:00 م», «غداً 10:00 ص», else the full date. */
export function formatScheduleTime(iso: string, isAr: boolean): string {
  const language: StandardLanguage = isAr ? 'ar' : 'en';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = toDateValue(date);
  const today = toDateValue(new Date());
  const time = clockTime(iso, language);
  if (day === today) return isAr ? `اليوم ${time}` : `today at ${time}`;
  if (day === addDays(today, 1)) return isAr ? `غدًا ${time}` : `tomorrow at ${time}`;
  return whenText(iso, language);
}

/** A Riyadh wall time «YYYY-MM-DDTHH:mm» as the moment it names. */
function riyadhMoment(value: string): Date {
  return new Date(`${value}:00+03:00`);
}

/** One hour from now on the picker's quarter-hour steps, as a Riyadh wall time. */
function defaultCustom(now: Date): string {
  const quarter = 15 * 60 * 1000;
  const next = new Date(Math.ceil((now.getTime() + 60 * 60 * 1000) / quarter) * quarter);
  return `${toDateValue(next)}T${toTimeValue(next)}`;
}

export default function SchedulePopover({
  isAr,
  onClose,
  onConfirm,
}: {
  isAr: boolean;
  onClose: () => void;
  onConfirm: (iso: string) => void;
  /** Kept for the callers; the pop-up is no longer anchored to its button. */
  align?: 'start' | 'end';
}) {
  const language: StandardLanguage = isAr ? 'ar' : 'en';
  const [customValue, setCustomValue] = useState(() => defaultCustom(new Date()));

  const presets = useMemo(() => {
    const now = new Date();
    const today = toDateValue(now);
    const tomorrow = addDays(today, 1);
    const list: Array<{ key: string; label: string; date: Date }> = [];
    list.push({ key: '1h', label: isAr ? 'بعد ساعة' : 'In 1 hour', date: new Date(now.getTime() + 60 * 60 * 1000) });
    const tonight = riyadhMoment(`${today}T20:00`);
    if (tonight.getTime() > now.getTime() + 5 * 60 * 1000) {
      list.push({ key: 'tonight', label: isAr ? 'مساء اليوم 8:00' : 'Tonight 8:00 PM', date: tonight });
    }
    list.push({ key: 'tm-am', label: isAr ? 'غدًا صباحًا 10:00' : 'Tomorrow 10:00 AM', date: riyadhMoment(`${tomorrow}T10:00`) });
    list.push({ key: 'tm-pm', label: isAr ? 'غدًا مساءً 8:00' : 'Tomorrow 8:00 PM', date: riyadhMoment(`${tomorrow}T20:00`) });
    return list;
  }, [isAr]);

  const customDate = customValue ? riyadhMoment(customValue) : null;
  const customValid = !!customDate && !Number.isNaN(customDate.getTime()) && customDate.getTime() > Date.now() + 60 * 1000;

  return (
    <Overlay
      open
      replace
      onClose={onClose}
      title={isAr ? 'جدولة الإرسال' : 'Schedule send'}
      primary={{
        label: isAr ? 'جدولة' : 'Schedule',
        disabledReason: customValid ? undefined : (isAr ? 'اختر وقتًا في المستقبل' : 'Pick a time in the future'),
        onClick: () => { if (customValid && customDate) onConfirm(customDate.toISOString()); },
      }}
      secondary={{ label: isAr ? 'إلغاء' : 'Cancel', onClick: onClose }}
    >
      <div className="chats-form" dir={standardDirection(language)}>
        <ul className="chats-presets" aria-label={isAr ? 'أوقات سريعة' : 'Quick times'}>
          {presets.map((p) => (
            <li key={p.key}>
              <Button tone="secondary" fullWidth onClick={() => onConfirm(p.date.toISOString())}>
                <span className="chats-presets__row">
                  <span>{p.label}</span>
                  <Num className="chats-presets__time">{formatScheduleTime(p.date.toISOString(), isAr)}</Num>
                </span>
              </Button>
            </li>
          ))}
        </ul>
        <DateTimePicker
          label={isAr ? 'أو اختر وقتًا محددًا' : 'Or pick a specific time'}
          value={customValue}
          onChange={setCustomValue}
          from="00:00"
          to="23:45"
          step={15}
          confirmLabel={isAr ? 'تأكيد الوقت' : 'Confirm time'}
        />
      </div>
    </Overlay>
  );
}
