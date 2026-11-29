// Shared pieces of the goals pages: wording in both languages, status chips, the goal card, the day field, the
// done-with-undo notice and the daily-update line that its writer can correct the same day.
import { AlarmClock, BellOff, CheckCircle2, Target } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { addDays, editUpdate, endOfMonth, shortName, type AskWhere, type Goal, type GoalStatus, type GoalUpdate } from '../../../data/goals';
import type { HqSource } from '../../../data/hq';
import { formatDay, parseDay, useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Notice, TextField, card, outlineButton, quietButton, successStyle, type Tone } from '../ui';
import { formatDate, useRefusal, useT } from '../dev/devUi';

export const goalStatusWords: Record<GoalStatus, [string, string]> = {
  on_track: ['يسير جيداً', 'On track'],
  at_risk: ['في خطر', 'At risk'],
  stuck: ['عالق', 'Stuck'],
  paused: ['موقوف مؤقتاً', 'Paused'],
  ready_to_check: ['جاهز للتأكيد', 'Ready to check'],
  done: ['منجز', 'Done'],
  dropped: ['ملغى', 'Dropped'],
};

// Red and green keep their meaning (B1.6): green only for on track and done, red for stuck.
const statusTone: Record<GoalStatus, Tone> = {
  on_track: 'success', at_risk: 'neutral', stuck: 'danger', paused: 'neutral', ready_to_check: 'neutral', done: 'success', dropped: 'neutral',
};

export const whereWords: Record<AskWhere, [string, string]> = {
  whatsapp: ['واتساب', 'WhatsApp'],
  meeting: ['اجتماع', 'Meeting'],
  call: ['مكالمة', 'Call'],
  other: ['غير ذلك', 'Other'],
};

/** A number of days in words: Arabic counts change form with the number, and two days read «يومان» only as the
 * subject («بقي يومان»); after other words («متأخر يومين»، «في يومين») pass after = true. */
export function useDays() {
  const { language } = useHqText();
  return (count: number, after = false) => {
    const n = formatNumber(count, language);
    if (language === 'en') return `${n} ${count === 1 ? 'day' : 'days'}`;
    if (count === 1) return 'يوم واحد';
    if (count === 2) return after ? 'يومين' : 'يومان';
    if (count >= 3 && count <= 10) return `${n} أيام`;
    return `${n} يوماً`;
  };
}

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
      {goal.quiet && <Chip><BellOff aria-hidden="true" size={14} />{T('بلا تحديث منذ يومَي عمل', 'No update for 2 working days')}</Chip>}
    </>
  );
}

/** "16 days left", "2 days late", "due today", or nothing without a target. */
export function useDueWords() {
  const T = useT();
  const { language } = useHqText();
  const days = useDays();
  return (goal: Pick<Goal, 'targetOn' | 'daysLeft' | 'status'>) => {
    if (!goal.targetOn || goal.daysLeft === null) return null;
    const date = formatDay(goal.targetOn, language);
    if (goal.status === 'done' || goal.status === 'dropped') return T(`الهدف ${date}`, `Target ${date}`);
    if (goal.daysLeft === 0) return T(`الهدف ${date} · اليوم`, `Target ${date} · today`);
    if (goal.daysLeft > 0) return T(`الهدف ${date} · بقي ${days(goal.daysLeft)}`, `Target ${date} · ${days(goal.daysLeft)} left`);
    return T(`الهدف ${date} · متأخر ${days(-goal.daysLeft, true)}`, `Target ${date} · ${days(-goal.daysLeft)} late`);
  };
}

/** A day in words: today, yesterday, or the weekday and date. */
export function useDayWords() {
  const T = useT();
  const { language } = useHqText();
  return (day: string, today: string) => {
    if (day === today) return T('اليوم', 'Today');
    if (day === addDays(today, -1)) return T('أمس', 'Yesterday');
    const weekday = new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
    return `${weekday} ${formatDay(day, language)}`;
  };
}

/** A progress bar of done-when checks (earth on a quiet track; copper is kept for icons and rings, B1.4). */
export function Meter({ done, total, label }: { done: number; total: number; label: string }) {
  const share = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-brand-earth/10">
      <div className="h-full rounded-full bg-brand-earth" style={{ width: `${share}%` }} />
    </div>
  );
}

/** One goal as a card: its place in the order, name, end goal, progress, who and when, the last update. */
export function GoalCard({ goal, today, navigate, actions, updatedToday, position }: {
  goal: Goal; today: string; navigate: Navigate; actions?: ReactNode; updatedToday?: boolean; position?: number;
}) {
  const T = useT();
  const { language } = useHqText();
  const due = useDueWords();
  const dayWords = useDayWords();
  const n = (v: number) => formatNumber(v, language);
  const alert = goal.status === 'stuck' || goal.late;
  return (
    <article className={`${card} flex min-w-0 flex-col gap-2 p-4 ${alert ? 'border-[#8E2F22]' : ''}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {position !== undefined && <span className="me-1 text-base font-bold text-brand-earth"><span className="sr-only">{T('الترتيب', 'Position')} </span>{n(position)}.</span>}
        <GoalFlags goal={goal} />
      </div>
      <h3 className="text-lg font-bold leading-7">
        <HqLink to={{ name: 'goal', id: goal.id }} navigate={navigate} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-earth">{goal.title}</HqLink>
      </h3>
      <p className="line-clamp-3 text-base leading-7 text-brand-earth">{goal.endGoal}</p>
      {goal.endGoalChanged && (
        <p className="text-sm text-brand-earth">{T(`تغيّر الهدف النهائي ${formatDate(goal.endGoalChanged.at, language)} · `, `End goal changed ${formatDate(goal.endGoalChanged.at, language)} · `)}<bdi>{shortName(goal.endGoalChanged.byEmail)}</bdi></p>
      )}
      {goal.checks.total > 0 ? (
        <div className="space-y-1">
          <Meter done={goal.checks.done} total={goal.checks.total} label={T('نقاط «ينتهي عندما»', 'Done-when checks')} />
          <p className="text-sm text-brand-earth">{T(`${n(goal.checks.done)} من ${n(goal.checks.total)} نقاط`, `${n(goal.checks.done)} of ${n(goal.checks.total)} checks`)}</p>
        </div>
      ) : <p className="text-sm text-brand-earth">{T('لا نقاط «ينتهي عندما» بعد', 'No done-when checks yet')}</p>}
      {goal.tickets.total > 0 && <p className="text-sm text-brand-earth">{T(`تذاكر التطوير: ${n(goal.tickets.done)} من ${n(goal.tickets.total)} منجزة`, `Development tickets: ${n(goal.tickets.done)} of ${n(goal.tickets.total)} done`)}</p>}
      <p className="text-sm text-brand-earth">
        <bdi>{goal.ownerEmail ? shortName(goal.ownerEmail) : T('بلا مسؤول', 'No one responsible')}</bdi>
        {goal.helpers.length > 0 && <> + {goal.helpers.map((h, i) => <bdi key={h.userId}>{i > 0 ? '، ' : ''}{shortName(h.email)}</bdi>)}</>}
        {due(goal) && <> · {due(goal)}</>}
      </p>
      <div className="border-t border-brand-earth/10 pt-2 text-base leading-7">
        {goal.lastUpdate ? (
          <p><strong>{dayWords(goal.lastUpdate.day, today)}:</strong> {goal.lastUpdate.happened}
            {goal.lastUpdate.next && <> <span className="text-brand-earth">{T('التالي:', 'Next:')} {goal.lastUpdate.next}</span></>}
          </p>
        ) : <p className="text-brand-earth">{T('لا تحديث بعد.', 'No update yet.')}</p>}
        {updatedToday && <p className="mt-1"><Chip tone="success"><CheckCircle2 aria-hidden="true" size={14} />{T('كتبت تحديث اليوم', 'You wrote today’s update')}</Chip></p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
    </article>
  );
}

/** A day typed as YYYY-MM-DD, with quick picks instead of a browser date control (design rule P2). Shows an error
 * only once the person has left the box. */
export function DayField({ id, label, value, onChange, today, allowPast, optional, starting }: {
  id: string; label: string; value: string; onChange: (value: string) => void; today: string; allowPast?: boolean; optional?: boolean;
  /** Offer "today" (a start date) instead of later picks only. */
  starting?: boolean;
}) {
  const T = useT();
  const { language } = useHqText();
  const [left, setLeft] = useState(false);
  const typed = value.trim();
  const valid = dayValid(value, today, { optional, allowPast });
  const picks: { label: string; day: string }[] = starting
    ? [{ label: T('اليوم', 'Today'), day: today }, { label: T('غداً', 'Tomorrow'), day: addDays(today, 1) }, { label: T('بعد أسبوع', 'In a week'), day: addDays(today, 7) }]
    : [{ label: T('بعد أسبوع', 'In a week'), day: addDays(today, 7) }, { label: T('بعد أسبوعين', 'In two weeks'), day: addDays(today, 14) },
      { label: T('بعد شهر', 'In a month'), day: addDays(today, 30) }, { label: T('نهاية الشهر', 'End of the month'), day: endOfMonth(today) }];
  return (
    <div className="space-y-2" onBlur={() => setLeft(true)}>
      <TextField id={id} label={label} value={value} onChange={onChange} latinDigits dir="ltr" invalid={left && !valid}
        hint={valid && typed ? formatDay(typed, language) : left && !valid ? T('اكتب اليوم بالشكل 2026-12-15', 'Type the day as 2026-12-15') : T('مثال: 2026-12-15، أو اختر من الأزرار', 'For example 2026-12-15, or pick below')} />
      <div className="flex flex-wrap gap-2">
        {picks.map((pick) => (
          <button key={pick.label} type="button" onClick={() => onChange(pick.day)} aria-pressed={value === pick.day}
            className={`min-h-11 rounded-xl border px-3 py-1 text-sm font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10 ${value === pick.day ? 'border-2 border-brand-copper bg-brand-sand' : 'border-brand-earth/30 bg-white'}`}>
            {pick.label}
          </button>
        ))}
        {optional && <button type="button" onClick={() => onChange('')} aria-pressed={typed === ''} className="min-h-11 rounded-xl px-3 py-1 text-sm font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10">{T('بلا تاريخ', 'No date')}</button>}
      </div>
    </div>
  );
}

export function dayValid(value: string, today: string, options: { optional?: boolean; allowPast?: boolean } = {}): boolean {
  const typed = value.trim();
  if (!typed) return Boolean(options.optional);
  return Boolean(parseDay(typed, options.allowPast ? '0000-01-01' : today));
}

/** Why a button is not available yet (W7): shown under it while it is disabled. */
export function Why({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return <p className="text-sm leading-6 text-brand-earth">{reason}</p>;
}

/** What just happened, in the past tense, with Undo when it can be taken back (P5.2). */
export type Done = { text: string; undo?: () => Promise<void> } | null;
export function DoneNotice({ done, onClear }: { done: Done; onClear: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [done]);
  if (!done) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2 text-base leading-7" style={successStyle}>
      <span>{done.text}</span>
      {done.undo && (
        <button type="button" className={`${quietButton} border border-[#2F5634] bg-white`} disabled={busy} aria-disabled={busy || undefined}
          onClick={async () => { setBusy(true); try { await done.undo!(); onClear(); } catch (failure) { setError(refusal(failure)); } finally { setBusy(false); } }}>
          <Busy busy={busy}>{T('تراجع', 'Undo')}</Busy>
        </button>
      )}
      {error && <span className="w-full"><Notice tone="danger">{error}</Notice></span>}
    </div>
  );
}

/** A daily-update line; its writer corrects it on its own day only. */
export function UpdateEntry({ source, entry, label, onChanged, showGoal, navigate }: {
  source: HqSource; entry: GoalUpdate; label: string; onChanged: () => void; showGoal?: boolean; navigate?: Navigate;
}) {
  const T = useT();
  const refusal = useRefusal();
  const [editing, setEditing] = useState(false);
  const [happened, setHappened] = useState(entry.happened);
  const [blocked, setBlocked] = useState(entry.blocked);
  const [next, setNext] = useState(entry.next);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsNext = entry.goalId !== null;
  const reason = happened.trim().length < 3 ? T('اكتب ماذا حدث (3 أحرف على الأقل).', 'Write what happened (at least 3 characters).')
    : needsNext && next.trim().length < 3 ? T('اكتب الخطوة التالية (3 أحرف على الأقل).', 'Write the next step (at least 3 characters).') : null;
  const save = async () => {
    setBusy(true); setError('');
    try { await editUpdate(source, { id: entry.id, happened: happened.trim(), blocked: blocked.trim(), next: next.trim() }); setEditing(false); onChanged(); }
    catch (failure) { setError(refusal(failure)); } finally { setBusy(false); }
  };
  return (
    <li className="border-b border-brand-earth/10 py-3 text-base leading-7">
      <p className="flex flex-wrap items-center gap-x-1 text-sm font-bold text-brand-earth">
        {showGoal && (entry.goalId && navigate
          ? <HqLink to={{ name: 'goal', id: entry.goalId }} navigate={navigate} className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth">{entry.goalTitle}</HqLink>
          : showGoal && !entry.goalId ? <Chip>{T('خارج الأهداف', 'Outside the goals')}</Chip> : null)}
        {showGoal && ' · '}
        {label && <><span>{label}</span> · </>}<bdi>{shortName(entry.authorEmail)}</bdi>
        {entry.via === 'connector' && <> · {T('عبر Claude', 'via Claude')}</>}
        {entry.editedAt && <> · {T('صُحّح', 'corrected')}</>}
        {entry.statusTo && <> · {T(`الحالة: ${goalStatusWords[entry.statusTo][0]}`, `Status: ${goalStatusWords[entry.statusTo][1]}`)}</>}
      </p>
      {editing ? (
        <div className="mt-2 space-y-2">
          <TextField id={`edit-h-${entry.id}`} label={T('ماذا حدث', 'What happened')} value={happened} onChange={setHappened} multiline />
          <TextField id={`edit-b-${entry.id}`} label={T('ما الذي يوقفه (اختياري)', 'What is blocking it (optional)')} value={blocked} onChange={setBlocked} />
          <TextField id={`edit-n-${entry.id}`} label={needsNext ? T('الخطوة التالية', 'Next step') : T('الخطوة التالية (اختياري)', 'Next step (optional)')} value={next} onChange={setNext} />
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={outlineButton} disabled={busy || Boolean(reason)} onClick={save}><Busy busy={busy}>{T('حفظ التصحيح', 'Save the correction')}</Busy></button>
            <button type="button" className={quietButton} onClick={() => setEditing(false)}>{T('إلغاء', 'Cancel')}</button>
          </div>
          <Why reason={reason} />
        </div>
      ) : (
        <>
          <p className="whitespace-pre-line">{entry.happened}</p>
          {entry.blocked && <p><strong>{T('يوقفه:', 'Blocked by:')}</strong> {entry.blocked}</p>}
          {entry.next && <p className="text-brand-earth"><strong>{T('التالي:', 'Next:')}</strong> {entry.next}</p>}
          {entry.links.length > 0 && (
            <ul className="mt-1 space-y-1">{entry.links.map((link) => (
              <li key={link}><a href={link} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 break-all text-sm font-bold text-brand-earth underline underline-offset-4"><bdi>{link}</bdi></a></li>
            ))}</ul>
          )}
          {entry.canEdit && <button type="button" className={`${quietButton} -ms-4`} onClick={() => setEditing(true)}>{T('صحّح تحديثك (اليوم فقط)', 'Correct your update (today only)')}</button>}
        </>
      )}
    </li>
  );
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

export { formatDate };
