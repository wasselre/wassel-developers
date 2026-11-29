// Shared pieces of the goals pages: wording in both languages, status chips, the goal card, the day field, the
// done-with-undo notice and the daily-update line that its writer can correct the same day.
import { AlarmClock, BellOff, CheckCircle2, PencilLine, Target } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { addDays, editUpdate, endOfMonth, shortName, type AskWhere, type Goal, type GoalStatus, type GoalUpdate } from '../../../data/goals';
import type { HqSource } from '../../../data/hq';
import { formatDay, parseDay, useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Notice, TextField, card, dangerButton as baseDanger, successStyle, outlineButton as baseOutline, quietButton as baseQuiet, type Tone } from '../ui';

// A disabled secondary button must look disabled (P1.5): HQ's shared outline/quiet/danger styles have no disabled look
// yet, so the goals screens add one here instead of changing every HQ screen at once.
const off = 'disabled:opacity-50 disabled:border-dashed';
export const outlineButton = `${baseOutline} ${off}`;
export const quietButton = `${baseQuiet} ${off}`;
export const dangerButton = `${baseDanger} ${off}`;
import { formatDate, useRefusal, useT } from '../dev/devUi';

/** Keeps a quoted name in its own direction inside a sentence of the other language (A3): Unicode first-strong
 * isolate … pop directional isolate, so «واتساب عبر Meta API» reads right in English and «REVIEW» in Arabic. */
export const q = (text: string | null | undefined) => `\u2068${text ?? ""}\u2069`;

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
      {goal.draft && <Chip><PencilLine aria-hidden="true" size={14} />{T('مسودة من Claude', 'Draft by Claude')}</Chip>}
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

/** "Moved once / twice / 3 times" in both languages. */
export function useMoveWords() {
  const { language } = useHqText();
  const n = (v: number) => formatNumber(v, language);
  return {
    moves: (count: number) => (count === 1 ? 'مرة واحدة' : count === 2 ? 'مرتين' : count <= 10 ? `${n(count)} مرات` : `${n(count)} مرة`),
    movesEn: (count: number) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${n(count)} times`),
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
  const { moves, movesEn } = useMoveWords();
  return (
    <article className={`${card} flex min-w-0 flex-col gap-2 p-4 ${alert ? 'border-[#8E2F22]' : ''}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {position !== undefined && <span className="me-1 text-base font-bold text-brand-earth"><span className="sr-only">{T('الترتيب', 'Position')} </span>{n(position)}.</span>}
        <GoalFlags goal={goal} />
      </div>
      <h3 className="text-lg font-bold leading-7">
        <HqLink to={{ name: 'goal', id: goal.id }} navigate={navigate} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-earth"><bdi>{goal.title}</bdi></HqLink>
      </h3>
      <p dir="auto" className="line-clamp-3 text-start text-base leading-7 text-brand-earth">{goal.endGoal}</p>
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
        {goal.targetMoves > 0 && <> · {T(`تغيّر الموعد ${moves(goal.targetMoves)}`, `Target moved ${movesEn(goal.targetMoves)}`)}</>}
      </p>
      <div className="border-t border-brand-earth/10 pt-2 text-base leading-7">
        {goal.lastUpdate ? (
          <p><strong>{dayWords(goal.lastUpdate.day, today)}:</strong> <bdi>{goal.lastUpdate.happened}</bdi>
            {goal.lastUpdate.next && <> <span className="text-brand-earth">{T('التالي:', 'Next:')} <bdi>{goal.lastUpdate.next}</bdi></span></>}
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

/** What just happened, in the past tense (W3). An action that can be taken back shows the undo bar (P5.2): a dark bar
 * at the bottom with «تراجع» and a copper line running down the 5 seconds; then it goes. Without undo it is an
 * ordinary saved notice in place. */
export type Done = { text: string; undo?: () => Promise<void> } | null;
const UNDO_MS = 5000;
export function DoneNotice({ done, onClear }: { done: Done; onClear: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const clear = useRef(onClear);
  clear.current = onClear;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Keyboard focus (DUI2-2): it moves to «تراجع» when the bar appears, so it can be reached within the five seconds,
  // and back to this place in the page (not the top) when the bar goes while focus was on it.
  const bar = useRef<HTMLDivElement | null>(null);
  const undoButton = useRef<HTMLButtonElement | null>(null);
  const home = useRef<HTMLSpanElement | null>(null);
  const focusInside = () => !!bar.current && bar.current.contains(document.activeElement);
  // `wasInside` is read before «تراجع» turns busy: a disabled button loses focus to the page (DUI2-2b).
  const close = (wasInside = focusInside()) => {
    clear.current();
    if (wasInside) home.current?.focus();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    setError(''); setRunning(false);
    if (!done?.undo) return undefined;
    undoButton.current?.focus();
    const frame = setTimeout(() => setRunning(true), 20);
    timer.current = setTimeout(() => closeRef.current(), UNDO_MS);
    return () => { clearTimeout(frame); clearTimeout(timer.current); };
  }, [done]);
  const anchor = <span ref={home} tabIndex={-1} className="sr-only" />;
  if (!done) return anchor;
  if (!done.undo) {
    return <>{anchor}<div role="status" className="rounded-xl px-4 py-2 text-base leading-7" style={successStyle}>{done.text}</div></>;
  }
  const undo = async () => {
    const wasInside = focusInside();
    clearTimeout(timer.current); setBusy(true);
    try { await done.undo!(); close(wasInside); } catch (failure) {
      setError(refusal(failure));
      if (wasInside) setTimeout(() => undoButton.current?.focus(), 0);
    } finally { setBusy(false); }
  };
  return (
    <>{anchor}
    <div ref={bar} role="status" className="fixed inset-x-3 bottom-24 z-40 mx-auto max-w-xl overflow-hidden rounded-xl bg-brand-earth text-white shadow-lg sm:bottom-6">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-base leading-7">
        <span className="min-w-0">{done.text}</span>
        <div className="flex gap-1">
          <button type="button" className="inline-flex min-h-11 items-center rounded-xl px-3 font-bold text-white underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white sm:min-h-10"
            ref={undoButton} disabled={busy} aria-disabled={busy || undefined} onClick={undo}>
            <Busy busy={busy}>{T('تراجع', 'Undo')}</Busy>
          </button>
          {error && <button type="button" className="inline-flex min-h-11 items-center rounded-xl px-3 text-white focus-visible:outline-2 focus-visible:outline-white sm:min-h-10" onClick={() => close()}>{T('إغلاق', 'Close')}</button>}
        </div>
        {error && <p className="w-full rounded-lg bg-white px-3 py-1 text-sm" style={{ color: '#8E2F22' }}>{error}</p>}
      </div>
      {!error && <div aria-hidden="true" className="h-1 bg-brand-copper" style={{ width: running ? '0%' : '100%', transition: running ? `width ${UNDO_MS}ms linear` : 'none' }} />}
    </div>
    </>
  );
}

/** A daily-update line; its writer corrects it on its own day only. */
export function UpdateEntry({ source, entry, label, onChanged, showGoal, navigate, frozen }: {
  source: HqSource; entry: GoalUpdate; label: string; onChanged: () => void; showGoal?: boolean; navigate?: Navigate;
  /** The goal is finished: its updates are history and are not offered for correction. */
  frozen?: boolean;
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
          ? <HqLink to={{ name: 'goal', id: entry.goalId }} navigate={navigate} className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth"><bdi>{entry.goalTitle}</bdi></HqLink>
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
          <p dir="auto" className="whitespace-pre-line text-start">{entry.happened}</p>
          {entry.blocked && <p><strong>{T('يوقفه:', 'Blocked by:')}</strong> <bdi>{entry.blocked}</bdi></p>}
          {entry.next && <p className="text-brand-earth"><strong>{T('التالي:', 'Next:')}</strong> <bdi>{entry.next}</bdi></p>}
          {entry.links.length > 0 && (
            <ul className="mt-1 space-y-1">{entry.links.map((link) => (
              <li key={link}><a href={link} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 break-all text-sm font-bold text-brand-earth underline underline-offset-4"><bdi>{link}</bdi></a></li>
            ))}</ul>
          )}
          {entry.canEdit && !frozen && <button type="button" className={`${quietButton} -ms-4`} onClick={() => setEditing(true)}>{T('صحّح تحديثك (اليوم فقط)', 'Correct your update (today only)')}</button>}
        </>
      )}
    </li>
  );
}

/** A log line in words: daily updates as written; HQ's own events from their code. */
export function useEventWords() {
  const T = useT();
  const { language } = useHqText();
  return (entry: GoalUpdate) => {
    if (entry.kind === 'update') return entry.happened;
    const text = entry.happened;
    if (text === 'goal_created') return T('أُنشئ الهدف', 'Goal created');
    if (text === 'end_goal_changed') return T('تغيّر نص الهدف النهائي', 'The end goal was reworded');
    if (text === 'draft_confirmed') return T('أكّد المدير المسودة', 'A manager confirmed the draft');
    const traced = /^(target_moved|start_moved|owner_changed): (\S+) (\S+)$/.exec(text);
    if (traced) {
      const [, what, from, to] = traced;
      if (what === 'owner_changed') {
        const who = (v: string) => (v === 'none' ? T('لا أحد', 'no one') : shortName(v));
        return T(`تغيّر المسؤول من ${q(who(from!))} إلى ${q(who(to!))}`, `Responsible changed from ${q(who(from!))} to ${q(who(to!))}`);
      }
      const day = (v: string) => (v === 'none' ? T('بلا تاريخ', 'no date') : formatDay(v, language));
      // A first target date is a plan, not a slip (DBW2-1): it is said as set, and not counted as a move.
      if (what === 'target_moved' && from === 'none') return T(`حُدّد موعد الهدف: ${day(to!)}`, `Target set to ${day(to!)}`);
      return what === 'target_moved'
        ? T(`تغيّر موعد الهدف من ${day(from!)} إلى ${day(to!)}`, `Target moved from ${day(from!)} to ${day(to!)}`)
        : T(`تغيّر موعد البدء من ${day(from!)} إلى ${day(to!)}`, `Start moved from ${day(from!)} to ${day(to!)}`);
    }
    if (text.startsWith('check_done: ')) return T(`تمّت نقطة: ${q(text.slice(12))}`, `Check done: ${q(text.slice(12))}`);
    if (text.startsWith('check_undone: ')) return T(`أُعيد فتح نقطة: ${q(text.slice(14))}`, `Check reopened: ${q(text.slice(14))}`);
    if (text.startsWith('from_ask: ')) return T(`أُضيف من «الطلبات الجديدة»: ${q(text.slice(10))}`, `Added from New asks: ${q(text.slice(10))}`);
    const moved = entry.statusTo ? T(`الحالة: ${goalStatusWords[entry.statusTo][0]}`, `Status: ${goalStatusWords[entry.statusTo][1]}`) : '';
    if (text === 'status_changed') return moved;
    return moved ? `${moved}: ${q(text)}` : q(text);
  };
}

export { formatDate };
