// Shared pieces of the goals pages: wording in both languages, status chips, the goal card and the day picker.
import { AlarmClock, BellOff, CheckCircle2, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import { addDays, endOfMonth, shortName, type AskWhere, type Goal, type GoalStatus, type GoalUpdate } from '../../../data/goals';
import { formatDay, parseDay, useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Chip, TextField, card, type Tone } from '../ui';
import { useT } from '../dev/devUi';

export const goalStatusWords: Record<GoalStatus, [string, string]> = {
  on_track: ['يسير جيداً', 'On track'],
  at_risk: ['في خطر', 'At risk'],
  stuck: ['متوقف', 'Stuck'],
  paused: ['موقوف مؤقتاً', 'Paused'],
  ready_to_check: ['جاهز للتأكيد', 'Ready to check'],
  done: ['منجز', 'Done'],
  dropped: ['ملغى', 'Dropped'],
};

const statusTone: Record<GoalStatus, Tone> = {
  on_track: 'success', at_risk: 'neutral', stuck: 'danger', paused: 'neutral', ready_to_check: 'success', done: 'success', dropped: 'neutral',
};

export const whereWords: Record<AskWhere, [string, string]> = {
  whatsapp: ['واتساب', 'WhatsApp'],
  meeting: ['اجتماع', 'Meeting'],
  call: ['مكالمة', 'Call'],
  other: ['غير ذلك', 'Other'],
};

export function GoalStatusChip({ status }: { status: GoalStatus }) {
  const T = useT();
  return <Chip tone={statusTone[status]}>{T(...goalStatusWords[status])}</Chip>;
}

/** The flags HQ works out itself: now, late, quiet. */
export function GoalFlags({ goal }: { goal: Goal }) {
  const T = useT();
  return (
    <>
      {goal.now && <Chip><Target aria-hidden="true" size={14} />{T('الآن', 'Now')}</Chip>}
      <GoalStatusChip status={goal.status} />
      {goal.late && <Chip tone="danger"><AlarmClock aria-hidden="true" size={14} />{T('متأخر', 'Late')}</Chip>}
      {goal.quiet && <Chip><BellOff aria-hidden="true" size={14} />{T('هادئ', 'Quiet')}</Chip>}
    </>
  );
}

/** "16 days left", "2 days late", "due today", or nothing without a target. */
export function useDueWords() {
  const T = useT();
  const { language } = useHqText();
  return (goal: Pick<Goal, 'targetOn' | 'daysLeft' | 'status'>) => {
    if (!goal.targetOn || goal.daysLeft === null) return null;
    const date = formatDay(goal.targetOn, language);
    if (goal.status === 'done' || goal.status === 'dropped') return T(`الهدف ${date}`, `Target ${date}`);
    const n = formatNumber(Math.abs(goal.daysLeft), language);
    if (goal.daysLeft === 0) return T(`الهدف ${date} · اليوم`, `Target ${date} · today`);
    if (goal.daysLeft > 0) return T(`الهدف ${date} · بقي ${n} ${goal.daysLeft === 1 ? 'يوم' : 'يوماً'}`, `Target ${date} · ${n} ${goal.daysLeft === 1 ? 'day' : 'days'} left`);
    return T(`الهدف ${date} · متأخر ${n} ${goal.daysLeft === -1 ? 'يوم' : 'يوماً'}`, `Target ${date} · ${n} ${goal.daysLeft === -1 ? 'day' : 'days'} late`);
  };
}

/** How long ago a day was, in words: today, yesterday, or the date. */
export function useDayWords() {
  const T = useT();
  const { language } = useHqText();
  return (day: string, today: string) => {
    if (day === today) return T('اليوم', 'Today');
    if (day === addDays(today, -1)) return T('أمس', 'Yesterday');
    return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { weekday: 'long', timeZone: 'UTC' })
      .format(new Date(`${day}T12:00:00Z`)) + ' ' + formatDay(day, language);
  };
}

/** A progress bar of done-when checks. */
export function Meter({ done, total, label }: { done: number; total: number; label: string }) {
  const share = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-brand-earth/10">
      <div className="h-full rounded-full bg-brand-copper" style={{ width: `${share}%` }} />
    </div>
  );
}

/** One goal as a card: name, end goal, progress, who and when, the last update. */
export function GoalCard({ goal, today, navigate, actions, updatedToday }: {
  goal: Goal; today: string; navigate: Navigate; actions?: ReactNode; updatedToday?: boolean;
}) {
  const T = useT();
  const { language } = useHqText();
  const due = useDueWords();
  const dayWords = useDayWords();
  const n = (v: number) => formatNumber(v, language);
  const alert = goal.status === 'stuck' || goal.late;
  return (
    <article className={`${card} flex min-w-0 flex-col gap-2 p-4 ${alert ? 'border-[#8E2F22]' : ''}`}>
      <div className="flex flex-wrap gap-1.5"><GoalFlags goal={goal} /></div>
      <h3 className="text-lg font-bold leading-7">
        <HqLink to={{ name: 'goal', id: goal.id }} navigate={navigate} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-earth">{goal.title}</HqLink>
      </h3>
      <p className="line-clamp-3 text-base leading-7 text-brand-earth">{goal.endGoal}</p>
      {goal.checks.total > 0 && (
        <div className="space-y-1">
          <Meter done={goal.checks.done} total={goal.checks.total} label={T('نقاط «ينتهي عندما»', 'Done-when checks')} />
          <p className="text-sm text-brand-earth">{T(`${n(goal.checks.done)} من ${n(goal.checks.total)} نقاط`, `${n(goal.checks.done)} of ${n(goal.checks.total)} checks`)}
            {goal.tickets.total > 0 && <> · {T(`تذاكر: ${n(goal.tickets.done)} من ${n(goal.tickets.total)}`, `Tickets: ${n(goal.tickets.done)} of ${n(goal.tickets.total)}`)}</>}
          </p>
        </div>
      )}
      <p className="text-sm text-brand-earth">
        <bdi>{goal.ownerEmail ? shortName(goal.ownerEmail) : T('بلا مسؤول', 'No one responsible')}</bdi>
        {goal.helpers.length > 0 && <> + {goal.helpers.map((h) => <bdi key={h.userId}>{shortName(h.email)} </bdi>)}</>}
        {due(goal) && <> · {due(goal)}</>}
      </p>
      <div className="border-t border-brand-earth/10 pt-2 text-base leading-7">
        {goal.lastUpdate ? (
          <p><strong>{dayWords(goal.lastUpdate.day, today)}:</strong> {goal.lastUpdate.happened}
            {goal.lastUpdate.next && <> <span className="text-brand-earth">{T('التالي:', 'Next:')} {goal.lastUpdate.next}</span></>}
          </p>
        ) : <p className="text-brand-earth">{T('لا تحديث بعد.', 'No update yet.')}</p>}
        {updatedToday && <p className="mt-1 inline-flex items-center gap-1 text-sm font-bold" style={{ color: '#2F5634' }}><CheckCircle2 aria-hidden="true" size={16} />{T('كتبت تحديث اليوم', 'You wrote today’s update')}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
    </article>
  );
}

/** A day typed as YYYY-MM-DD, with quick picks instead of a browser date control (design rule P4). */
export function DayField({ id, label, value, onChange, today, allowPast, optional }: {
  id: string; label: string; value: string; onChange: (value: string) => void; today: string; allowPast?: boolean; optional?: boolean;
}) {
  const T = useT();
  const { language } = useHqText();
  const typed = value.trim();
  const valid = typed === '' ? Boolean(optional) : Boolean(parseDay(typed, allowPast ? '0000-01-01' : today));
  const picks: { label: string; day: string }[] = [
    { label: T('بعد أسبوعين', 'In two weeks'), day: addDays(today, 14) },
    { label: T('بعد شهر', 'In a month'), day: addDays(today, 30) },
    { label: T('نهاية الشهر', 'End of the month'), day: endOfMonth(today) },
  ];
  return (
    <div className="space-y-2">
      <TextField id={id} label={label} value={value} onChange={onChange} latinDigits dir="ltr" invalid={!valid}
        hint={valid && typed ? formatDay(typed, language) : T('اكتب اليوم بالشكل 2026-12-15', 'Type the day as 2026-12-15')} />
      <div className="flex flex-wrap gap-2">
        {picks.map((pick) => (
          <button key={pick.label} type="button" onClick={() => onChange(pick.day)} aria-pressed={value === pick.day}
            className={`min-h-11 rounded-xl border px-3 py-1 text-sm font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10 ${value === pick.day ? 'border-2 border-brand-copper bg-brand-sand' : 'border-brand-earth/30 bg-white'}`}>
            {pick.label}
          </button>
        ))}
        {optional && <button type="button" onClick={() => onChange('')} className="min-h-11 rounded-xl px-3 py-1 text-sm font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10">{T('بلا تاريخ', 'No date')}</button>}
      </div>
    </div>
  );
}

export function dayValid(value: string, today: string, options: { optional?: boolean; allowPast?: boolean } = {}): boolean {
  const typed = value.trim();
  if (!typed) return Boolean(options.optional);
  return Boolean(parseDay(typed, options.allowPast ? '0000-01-01' : today));
}

/** A log line in words: daily updates as written; HQ's own events from their code. */
export function useEventWords() {
  const T = useT();
  return (entry: GoalUpdate) => {
    if (entry.kind === 'update') return entry.happened;
    const text = entry.happened;
    if (text === 'goal_created') return T('أُنشئ الهدف.', 'Goal created.');
    if (text === 'end_goal_changed') return T('تغيّر نص الهدف النهائي.', 'The end goal was reworded.');
    if (text.startsWith('check_done: ')) return T(`تمّت نقطة: ${text.slice(12)}`, `Check done: ${text.slice(12)}`);
    if (text.startsWith('check_undone: ')) return T(`أُعيد فتح نقطة: ${text.slice(14)}`, `Check reopened: ${text.slice(14)}`);
    if (text.startsWith('from_ask: ')) return T(`أُضيف من «الطلبات الجديدة»: ${text.slice(10)}`, `Added from New asks: ${text.slice(10)}`);
    const moved = entry.statusTo ? T(`الحالة: ${goalStatusWords[entry.statusTo][0]}`, `Status: ${goalStatusWords[entry.statusTo][1]}`) : '';
    if (text === 'status_changed') return `${moved}.`;
    return moved ? `${moved}. ${text}` : text;
  };
}
