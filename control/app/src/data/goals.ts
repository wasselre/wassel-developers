// Development goals (docs/hq/goals.md). Every read and write is one operation of public.hq_dev_goals, which checks the
// operator and hq.dev.use; managing goals also needs hq.goals.manage. The app only hides what it would refuse.
import { call, type HqSource } from './hq';

export const GOALS_MANAGE = 'hq.goals.manage';

export type GoalStatus = 'on_track' | 'at_risk' | 'stuck' | 'paused' | 'ready_to_check' | 'done' | 'dropped';
/** What a person may set in an update or on the goal; done and dropped are the managers'. */
export const WORKING_STATUSES: GoalStatus[] = ['on_track', 'at_risk', 'stuck', 'paused', 'ready_to_check'];
export type AskWhere = 'whatsapp' | 'meeting' | 'call' | 'other';
export const ASK_WHERE: AskWhere[] = ['whatsapp', 'meeting', 'call', 'other'];
export type AskDecision = 'new_goal' | 'added' | 'later' | 'no';
/** Undo of later or no: the ask waits for a decision again. */
export type AskDecisionCall = AskDecision | 'reopen';

export type GoalPerson = { userId: string; email: string };
export type GoalLastUpdate = { id: string; day: string; at: string; happened: string; blocked: string; next: string; authorEmail: string | null; via: 'app' | 'connector' };

export type Goal = {
  id: string; title: string; endGoal: string; status: GoalStatus; workspace: string | null;
  ownerId: string | null; ownerEmail: string | null; helpers: GoalPerson[];
  startOn: string; targetOn: string | null; sort: number; daysLeft: number | null;
  late: boolean; quiet: boolean; now: boolean;
  checks: { done: number; total: number }; tickets: { done: number; total: number };
  lastUpdate: GoalLastUpdate | null; endGoalChanges: number; endGoalChanged: { at: string; byEmail: string | null } | null;
  doneAt: string | null; doneNote: string; createdAt: string; updatedAt: string; version: number;
  /** Proposed by Claude and not yet confirmed by a manager. */
  draft: boolean;
  /** How many times the target date has moved (each move is a line in the log). */
  targetMoves: number;
};

export type GoalUpdate = {
  id: string; goalId: string | null; goalTitle: string | null; kind: 'update' | 'event';
  authorId: string | null; authorEmail: string | null; via: 'app' | 'connector'; day: string;
  happened: string; blocked: string; next: string; statusFrom: GoalStatus | null; statusTo: GoalStatus | null;
  links: string[]; at: string; editedAt: string | null; canEdit: boolean;
};

export type GoalCheck = { id: string; title: string; sort: number; done: boolean; doneAt: string | null; doneByEmail: string | null };
export type GoalLink = {
  id: string; kind: 'ticket' | 'process' | 'url'; label: string; url: string | null; ticketId: string | null; processId: string | null;
  title: string; number: number | null; ticketStatus: string | null; workspace: string | null;
};
export type Ask = {
  id: string; title: string; askedBy: string; whereFrom: AskWhere; note: string; createdByEmail: string | null; via: 'app' | 'connector';
  createdAt: string; decision: AskDecision | null; goalId: string | null; goalTitle: string | null; decisionNote: string;
  decidedByEmail: string | null; decidedAt: string | null;
};

export type GoalDetail = Goal & {
  canManage: boolean; checkList: GoalCheck[]; links: GoalLink[];
  endGoalHistory: { oldText: string; newText: string; byEmail: string | null; at: string }[];
  log: GoalUpdate[]; asks: Ask[];
};

export type GoalList = {
  canManage: boolean; me: string; today: string; goals: Goal[]; openAsks: number; updatedToday: string[]; outsideToday: number;
};

export type GoalWeek = {
  since: string; today: string; workingDays: number;
  people: { userId: string; email: string | null; onGoals: number; outside: number; days: number; goals: number; updates: GoalUpdate[] }[];
};

/** One goals operation. */
export const goalsOp = <T>(source: HqSource, op: string, args: Record<string, unknown> = {}) =>
  call<T>(source, 'hq_dev_goals', { p_op: op, p_args: args });

export const loadGoals = (s: HqSource, filter: { status?: 'active' | 'finished' | 'all'; person?: string } = {}) => goalsOp<GoalList>(s, 'goals.list', filter);
export const loadGoal = (s: HqSource, id: string) => goalsOp<GoalDetail>(s, 'goal.get', { id });
export const saveGoal = (s: HqSource, values: Record<string, unknown>) => goalsOp<Goal>(s, 'goal.save', values);
export const confirmGoal = (s: HqSource, id: string) => goalsOp<Goal>(s, 'goal.confirm', { id });
export const setGoalStatus = (s: HqSource, id: string, status: GoalStatus, note?: string, version?: number) =>
  goalsOp<Goal>(s, 'goal.status', { id, status, ...(note ? { note } : {}), ...(version !== undefined ? { version } : {}) });
export const orderGoals = (s: HqSource, ids: string[]) => goalsOp<{ id: string; sort: number }[]>(s, 'goals.order', { ids });
export const deleteGoal = (s: HqSource, id: string) => goalsOp<unknown>(s, 'goal.delete', { id });
export const saveCheck = (s: HqSource, values: { id?: string; goalId?: string; title: string }) => goalsOp<GoalCheck>(s, 'check.save', values);
export const tickCheck = (s: HqSource, id: string, done: boolean) => goalsOp<GoalCheck>(s, 'check.tick', { id, done });
export const deleteCheck = (s: HqSource, id: string) => goalsOp<unknown>(s, 'check.delete', { id });
export const linkGoal = (s: HqSource, values: { goalId: string; kind: GoalLink['kind']; id?: string; number?: number; url?: string; label?: string }) => goalsOp<Goal>(s, 'goal.link', values);
export const unlinkGoal = (s: HqSource, id: string) => goalsOp<unknown>(s, 'goal.unlink', { id });
export const postUpdate = (s: HqSource, values: { goalId?: string; happened: string; blocked?: string; next?: string; status?: GoalStatus; links?: string[] }) => goalsOp<GoalUpdate>(s, 'update.post', values);
export const editUpdate = (s: HqSource, values: { id: string; happened?: string; blocked?: string; next?: string; links?: string[] }) => goalsOp<GoalUpdate>(s, 'update.edit', values);
export const loadWeek = (s: HqSource, since?: string) => goalsOp<GoalWeek>(s, 'goals.week', since ? { since } : {});
export const loadAsks = (s: HqSource, filter: 'open' | 'decided' | 'all' = 'open') => goalsOp<Ask[]>(s, 'asks.list', { filter });
export const saveAsk = (s: HqSource, values: { id?: string; title: string; askedBy?: string; whereFrom?: AskWhere; note?: string }) => goalsOp<Ask>(s, 'ask.save', values);
export const decideAsk = (s: HqSource, values: { id: string; decision: AskDecisionCall; goalId?: string; asCheck?: boolean; asTicket?: boolean; workspace?: string; endGoal?: string; title?: string; ownerId?: string; targetOn?: string; checks?: string[]; note?: string }) => goalsOp<Ask>(s, 'ask.decide', values);
export const deleteAsk = (s: HqSource, id: string) => goalsOp<unknown>(s, 'ask.delete', { id });
export const loadTeam = (s: HqSource) => goalsOp<GoalPerson[]>(s, 'goals.people');

/** Cards that need the owner first: stuck, waiting to be checked or late; then the owner's order. */
export function needsYou(goal: Goal, manager = false): boolean {
  return goal.status === 'stuck' || goal.status === 'ready_to_check' || goal.late || (manager && goal.draft);
}

/** A YYYY-MM-DD day plus some days, in UTC (days carry no time). */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The last day of the month a day falls in. */
export function endOfMonth(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 12)).toISOString().slice(0, 10);
}

/** The person part of an email, for a short name on a card ("saad" for saad@wassel.re). */
export function shortName(email: string | null | undefined): string {
  if (!email) return '';
  return email.split('@')[0] ?? email;
}
