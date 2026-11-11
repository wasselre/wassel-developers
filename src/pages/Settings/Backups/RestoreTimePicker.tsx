// A native-picker-free restore time choice with quick picks, seven selectable Riyadh dates,
// common times and steppers. Day changes keep the chosen time when valid or visibly select
// that day's nearest allowed minute; out-of-range time buttons stay disabled.

import { ArrowDown, ArrowUp, Clock3 } from 'lucide-react';

const OFFSET = 3 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const COMMON_TIMES = ['00:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'];
const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface DateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

const pad = (value: number) => String(value).padStart(2, '0');

function partsAt(value: string | Date): DateParts {
  const shifted = new Date(new Date(value).getTime() + OFFSET);
  return {
    year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(), hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes(),
  };
}

function atMinute(parts: DateParts): number {
  return Date.UTC(parts.year, parts.month, parts.day, parts.hour, parts.minute) - OFFSET;
}

export function restoreBounds(now: Date): { earliest: number; latest: number } {
  const currentMinute = Math.floor(now.getTime() / MINUTE) * MINUTE;
  return {
    earliest: Math.ceil((now.getTime() - 7 * DAY) / MINUTE) * MINUTE,
    latest: currentMinute - MINUTE,
  };
}

export function formatRestoreDate(value: string, now: Date, isAr: boolean): string {
  const parts = partsAt(value);
  const currentYear = partsAt(now).year;
  const weekday = (isAr ? WEEKDAYS_AR : WEEKDAYS_EN)[parts.weekday]!;
  const month = (isAr ? MONTHS_AR : MONTHS_EN)[parts.month]!;
  const year = parts.year === currentYear ? '' : ` ${parts.year}`;
  const hour = parts.hour % 12 || 12;
  const period = isAr ? (parts.hour < 12 ? 'ص' : 'م') : (parts.hour < 12 ? 'AM' : 'PM');
  return `${weekday} ${parts.day} ${month}${year} · ${hour}:${pad(parts.minute)} ${period}`;
}

export default function RestoreTimePicker({ value, onChange, now, isAr, disabled }: {
  value: string;
  onChange(value: string): void;
  now: Date;
  isAr: boolean;
  disabled: boolean;
}) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const bounds = restoreBounds(now);
  const selected = partsAt(value);
  const selectedTimestamp = atMinute(selected);
  const selectedDay = Date.UTC(selected.year, selected.month, selected.day);
  const today = partsAt(now);
  const todayStart = Date.UTC(today.year, today.month, today.day);
  const days = Array.from({ length: 8 }, (_, index) => {
    const start = todayStart - index * DAY;
    const parts = partsAt(new Date(start - OFFSET));
    return { start, parts, key: `${parts.year}-${pad(parts.month + 1)}-${pad(parts.day)}` };
  }).filter(({ start }) => {
    const dayStart = start - OFFSET;
    const dayEnd = dayStart + DAY - MINUTE;
    return dayStart <= bounds.latest && dayEnd >= bounds.earliest;
  }).slice(0, 7);
  const quickChoices = [
    { en: 'One hour ago', ar: 'قبل ساعة', value: now.getTime() - 60 * MINUTE },
    { en: 'Three hours ago', ar: 'قبل ثلاث ساعات', value: now.getTime() - 3 * 60 * MINUTE },
    { en: 'This time yesterday', ar: 'هذا الوقت أمس', value: now.getTime() - DAY },
  ].map((choice) => ({ ...choice, value: Math.floor(choice.value / MINUTE) * MINUTE }));
  const inRange = (candidate: number) => candidate >= bounds.earliest && candidate <= bounds.latest;
  const change = (candidate: number) => {
    if (inRange(candidate)) onChange(new Date(candidate).toISOString());
  };
  const changeDay = (start: number) => {
    const dayStart = start - OFFSET;
    const dayEnd = dayStart + DAY - MINUTE;
    const candidate = dayStart + selected.hour * 60 * MINUTE + selected.minute * MINUTE;
    const nearest = Math.min(dayEnd, bounds.latest, Math.max(dayStart, bounds.earliest, candidate));
    change(nearest);
  };
  const commonTimestamp = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return selectedDay + hour! * 60 * MINUTE + minute! * MINUTE - OFFSET;
  };
  const outsideReason = t('Outside the selectable restore range', 'خارج نطاق الاستعادة المتاح');

  return <div className="grid gap-4">
    <div>
      <h3 className="text-base font-bold text-[#302820]">{t('Quick choices', 'اختيارات سريعة')}</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {quickChoices.map((choice) => {
          const active = selectedTimestamp === choice.value;
          return <button
            key={choice.en} type="button" aria-pressed={active} disabled={disabled || !inRange(choice.value)} onClick={() => change(choice.value)}
            className={`min-h-[44px] rounded-full border px-4 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#B8734F] disabled:opacity-40 ${active ? 'border-[#B8734F] bg-[#E8D9C0] text-[#302820]' : 'border-[#6B4226]/30 bg-white text-[#6B4226]'}`}
          >{isAr ? choice.ar : choice.en}</button>;
        })}
      </div>
    </div>

    <div>
      <h3 className="text-base font-bold text-[#302820]">{days.length === 7 ? (isAr ? <>آخر <bdi>7</bdi> أيام</> : 'Last 7 days') : t('Restore day', 'يوم الاستعادة')}</h3>
      <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7" role="group" aria-label={t('Restore day', 'يوم الاستعادة')}>
        {days.map(({ start, parts, key }) => {
          const active = start === selectedDay;
          const dayName = (isAr ? WEEKDAYS_AR : WEEKDAYS_EN)[parts.weekday]!;
          return <button
            key={key} type="button" aria-pressed={active} disabled={disabled} onClick={() => changeDay(start)}
            className={`min-h-[56px] rounded-xl border px-1 py-1 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#B8734F] disabled:opacity-40 ${active ? 'border-[#B8734F] bg-[#E8D9C0] text-[#302820]' : 'border-[#6B4226]/20 bg-white text-[#6B4226]'}`}
          ><span className="block">{dayName}</span><bdi className="block text-base">{parts.day} {isAr ? MONTHS_AR[parts.month] : MONTHS_EN[parts.month]!.slice(0, 3)}</bdi></button>;
        })}
      </div>
    </div>

    <div>
      <h3 className="text-base font-bold text-[#302820]">{t('Time', 'الوقت')}</h3>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('Common restore times', 'أوقات استعادة شائعة')}>
        {COMMON_TIMES.map((time) => {
          const candidate = commonTimestamp(time);
          const outside = !inRange(candidate);
          const active = selectedTimestamp === candidate;
          return <button
            key={time} type="button" aria-pressed={active} aria-describedby="restore-time-range" title={outside ? outsideReason : undefined}
            disabled={disabled || outside} onClick={() => change(candidate)}
            className={`min-h-[44px] min-w-[64px] rounded-xl border px-3 text-base font-bold focus:outline-none focus:ring-2 focus:ring-[#B8734F] disabled:opacity-40 ${active ? 'border-[#B8734F] bg-[#E8D9C0] text-[#302820]' : 'border-[#6B4226]/20 bg-white text-[#6B4226]'}`}
          ><bdi>{time}</bdi></button>;
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {([
          { unit: 'hour', labelEn: 'Hour', labelAr: 'الساعة', amount: 60 * MINUTE, display: pad(selected.hour) },
          { unit: 'minute', labelEn: 'Minute', labelAr: 'الدقيقة', amount: MINUTE, display: pad(selected.minute) },
        ]).map((control) => {
          const previous = selectedTimestamp - control.amount;
          const next = selectedTimestamp + control.amount;
          const previousOutside = !inRange(previous);
          const nextOutside = !inRange(next);
          return <div key={control.unit} className="grid grid-cols-[44px_1fr_44px] items-center gap-1 rounded-xl border border-[#6B4226]/20 bg-white p-1">
            <button type="button" aria-label={t(`Decrease ${control.unit}`, `إنقاص ${control.labelAr}`)} aria-describedby="restore-time-range" title={previousOutside ? outsideReason : undefined} disabled={disabled || previousOutside} onClick={() => change(previous)} className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#6B4226] focus:outline-none focus:ring-2 focus:ring-[#B8734F] disabled:opacity-40"><ArrowDown size={20} aria-hidden="true" /></button>
            <span className="text-center text-sm font-bold text-[#302820]"><span className="block">{isAr ? control.labelAr : control.labelEn}</span><bdi className="text-base">{control.display}</bdi></span>
            <button type="button" aria-label={t(`Increase ${control.unit}`, `زيادة ${control.labelAr}`)} aria-describedby="restore-time-range" title={nextOutside ? outsideReason : undefined} disabled={disabled || nextOutside} onClick={() => change(next)} className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#6B4226] focus:outline-none focus:ring-2 focus:ring-[#B8734F] disabled:opacity-40"><ArrowUp size={20} aria-hidden="true" /></button>
          </div>;
        })}
      </div>
      <p id="restore-time-range" className="mt-2 text-base text-[#6B4226]">{t('Times outside the last 7 days or within the current minute are disabled.', 'الأوقات خارج آخر سبعة أيام أو خلال الدقيقة الحالية معطّلة.')}</p>
    </div>

    <div className="flex items-start gap-2 rounded-xl bg-[#E8D9C0] p-3 text-base font-bold text-[#302820]">
      <Clock3 className="mt-1 shrink-0 text-[#B8734F]" size={20} aria-hidden="true" />
      <span>{t('Restore to this minute:', 'الاستعادة إلى هذه الدقيقة:')} <bdi>{formatRestoreDate(value, now, isAr)}</bdi></span>
    </div>
  </div>;
}
