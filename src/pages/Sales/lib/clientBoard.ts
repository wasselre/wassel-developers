/**
 * The Clients board: the same clients as the My Clients list, as columns of
 * cards, grouped one of seven ways — what needs doing, stage, project, sales
 * rep, lead source, budget, lead age. Ported from Wassel's board (2026-10-12);
 * its interest, last-contact and visit groupings need a per-client summary
 * the database does not compute yet, so they are not here.
 *
 * Pure grouping — no React, no store — so it is testable. Every grouping keeps
 * every client: an empty / unrecognised value gets its own column, never a
 * silent drop. Two groupings are MULTI-membership on purpose — project and
 * source — because a client interested in three projects belongs on all three
 * projects' lists; their column totals can exceed the client count.
 *
 * Clients who are out of the sale (not qualified, lost, closed won, wants
 * rent) go to a FOLDED column in every grouping that does not already have a
 * column for them, so the working columns hold only clients in play.
 */
import type { SalesClient } from './salesClients';

export type BoardGrouping = 'action' | 'stage' | 'project' | 'rep' | 'source' | 'budget' | 'age';

/** Stages that end the sale or step off it. Stored values (Arabic). */
export const CLOSED_STAGES: ReadonlySet<string> = new Set(['غير مؤهل', 'خاسر', 'مغلق ناجح', 'يريد إيجار']);
export const SEARCHING_STAGE = 'طلب غير مجاب';
/** Stages that are not a step forward in the sale (the stage board folds them). */
export const OFF_PIPELINE_STAGES: ReadonlySet<string> = new Set(['غير مؤهل', 'خاسر', 'يريد إيجار', SEARCHING_STAGE]);

export const NO_STAGE_KEY = '__no_stage__';
export const UNKNOWN_STAGE_KEY = '__unknown_stage__';
const CLOSED_KEY = '__closed__';
const NONE_KEY = '__none__';

export interface BoardOption {
  value: string;
  label: string;
  /** Not a sales-process stage (a leftover schema option): its column shows only when someone is in it. */
  optional?: boolean;
}

export type ColumnTone = 'danger' | 'warning' | 'info' | 'success' | 'neutral';

export interface BoardColumn {
  key: string;
  label: string;
  /** Shown only after "show the rest" — out-of-the-sale / off-the-path clients. */
  folded: boolean;
  /** Accent for the header — e.g. «Late» is danger. */
  tone: ColumnTone;
  rows: SalesClient[];
  /** Clients still in play with an overdue follow-up. */
  late: number;
  /** Clients still in play with nothing scheduled. */
  noNextStep: number;
}

export interface BoardInput {
  /** Already filtered and sorted — order inside a column is kept. */
  rows: SalesClient[];
  /** The sales-process stages in lifecycle order, then any other `client_stage` option (optional). */
  stageOptions: BoardOption[];
  /** The `client_sources` options (labels for stored values). */
  sourceOptions: BoardOption[];
  /** The client's projects, main project first (id + display name). */
  projectsOf: (clientId: string) => { key: string; label: string }[];
  /** The client record's created_at (ISO). */
  createdAt: (clientId: string) => string | null;
  /** Raw `client_sources` values. */
  sourcesOf: (clientId: string) => string[];
  now: number;
  isAr: boolean;
}

// ---------------------------------------------------------------------------
// Per-client facts shared by several groupings
// ---------------------------------------------------------------------------

export function isClosedClient(sc: SalesClient): boolean {
  return sc.view.lifecycleHealth === 'closed' || (!!sc.view.stage && CLOSED_STAGES.has(sc.view.stage));
}

/** We are sourcing what the client asked for (the «طلب غير مجاب» stage). */
function isSearching(sc: SalesClient): boolean {
  return sc.view.lifecycleHealth === 'searching' || sc.view.stage === SEARCHING_STAGE;
}

/** True when the client is in play but nothing is scheduled for them. */
export function hasNoNextStep(sc: SalesClient): boolean {
  if (isClosedClient(sc) || isSearching(sc)) return false;
  const h = sc.view.lifecycleHealth;
  if (h === 'no_next_action') return true;
  // lifecycle_health is written by a trigger; fall back to the follow-ups we
  // can see when it is missing. An open follow-up with no date is not a step.
  if (h == null) return !sc.followup.next || sc.followup.next.bucket === 'none';
  return false;
}

export type ActionBucket = 'late' | 'today' | 'upcoming' | 'nothing' | 'searching' | 'closed';

/** Which «needs doing» column a client belongs to — first match wins. */
export function actionBucket(sc: SalesClient): ActionBucket {
  if (isClosedClient(sc)) return 'closed';
  if (isSearching(sc)) return 'searching';
  if (sc.followup.late) return 'late';
  const b = sc.followup.next?.bucket;
  if (b === 'today') return 'today';
  if (b === 'future') return 'upcoming';
  return 'nothing';
}

function startOfDay(now: number, daysAgo: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.getTime();
}

/** today | week (1–6 days ago) | month (7–29 days ago) | older | never. */
export function ageBucket(iso: string | null, now: number): 'today' | 'week' | 'month' | 'older' | 'never' {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'never';
  if (t >= startOfDay(now, 0)) return 'today';
  if (t >= startOfDay(now, 6)) return 'week';
  if (t >= startOfDay(now, 29)) return 'month';
  return 'older';
}

const MILLION = 1_000_000;
export type BudgetBand = 'lt1' | '1to2' | '2to3' | '3to5' | '5plus' | 'none';

/** Banded by the TOP of the range — what the client can stretch to. */
export function budgetBand(budget: { min: number | null; max: number | null } | null): BudgetBand {
  const top = budget?.max ?? budget?.min ?? null;
  if (top == null || !(top > 0)) return 'none';
  if (top < 1 * MILLION) return 'lt1';
  if (top < 2 * MILLION) return '1to2';
  if (top < 3 * MILLION) return '2to3';
  if (top < 5 * MILLION) return '3to5';
  return '5plus';
}

// ---------------------------------------------------------------------------
// Building columns
// ---------------------------------------------------------------------------

interface Spec {
  key: string;
  label: string;
  folded?: boolean;
  tone?: ColumnTone;
}

function finish(specs: Spec[], byKey: Map<string, SalesClient[]>, dropEmpty: Set<string>): BoardColumn[] {
  return specs
    .filter((s) => !dropEmpty.has(s.key) || (byKey.get(s.key)?.length ?? 0) > 0)
    .map((s) => {
      const rows = byKey.get(s.key) ?? [];
      let late = 0;
      let noNextStep = 0;
      for (const sc of rows) {
        if (sc.followup.late && !isClosedClient(sc)) late += 1;
        if (hasNoNextStep(sc)) noNextStep += 1;
      }
      return { key: s.key, label: s.label, folded: !!s.folded, tone: s.tone ?? 'neutral', rows, late, noNextStep };
    });
}

function push(byKey: Map<string, SalesClient[]>, key: string, sc: SalesClient): void {
  const list = byKey.get(key);
  if (list) list.push(sc);
  else byKey.set(key, [sc]);
}

/**
 * Bucket every row with `keyOf`; out-of-the-sale clients go to the folded
 * «Closed» column (unless `keepClosed`). `specs` fixes the column order.
 */
function bucketed(
  input: BoardInput,
  keyOf: (sc: SalesClient) => string,
  specs: Spec[],
  opts: { keepClosed?: boolean; dropEmpty?: string[] } = {},
): BoardColumn[] {
  const L = (ar: string, en: string) => (input.isAr ? ar : en);
  const byKey = new Map<string, SalesClient[]>();
  for (const sc of input.rows) {
    push(byKey, !opts.keepClosed && isClosedClient(sc) ? CLOSED_KEY : keyOf(sc), sc);
  }
  const all = opts.keepClosed ? specs : [...specs, { key: CLOSED_KEY, label: L('خارج البيع', 'Out of the sale'), folded: true, tone: 'neutral' as const }];
  return finish(all, byKey, new Set([...(opts.dropEmpty ?? []), CLOSED_KEY]));
}

/**
 * Multi-membership grouping (project, source): a client goes under every key
 * `keysOf` returns, or under `NONE_KEY`. Columns are sorted biggest first,
 * then by name; the «none» column and the folded «Closed» column go last.
 */
function multi(input: BoardInput, keysOf: (sc: SalesClient) => { key: string; label: string }[], noneLabel: string): BoardColumn[] {
  const L = (ar: string, en: string) => (input.isAr ? ar : en);
  const byKey = new Map<string, SalesClient[]>();
  const labels = new Map<string, string>();
  for (const sc of input.rows) {
    if (isClosedClient(sc)) {
      push(byKey, CLOSED_KEY, sc);
      continue;
    }
    const keys = keysOf(sc);
    if (!keys.length) {
      push(byKey, NONE_KEY, sc);
      continue;
    }
    for (const k of keys) {
      if (!labels.has(k.key)) labels.set(k.key, k.label);
      push(byKey, k.key, sc);
    }
  }
  const named: Spec[] = [...labels.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => (byKey.get(b.key)!.length - byKey.get(a.key)!.length) || a.label.localeCompare(b.label, input.isAr ? 'ar' : 'en'));
  return finish(
    [...named, { key: NONE_KEY, label: noneLabel }, { key: CLOSED_KEY, label: L('خارج البيع', 'Out of the sale'), folded: true }],
    byKey,
    new Set([NONE_KEY, CLOSED_KEY]),
  );
}

export function buildBoard(grouping: BoardGrouping, input: BoardInput): BoardColumn[] {
  const { isAr, now } = input;
  const L = (ar: string, en: string) => (isAr ? ar : en);

  switch (grouping) {
    case 'action':
      return bucketed(input, actionBucket, [
        { key: 'late', label: L('متأخر', 'Late'), tone: 'danger' },
        { key: 'today', label: L('اليوم', 'Today'), tone: 'warning' },
        { key: 'upcoming', label: L('قادم', 'Coming up'), tone: 'info' },
        { key: 'nothing', label: L('لا شيء مجدول', 'Nothing scheduled'), tone: 'warning' },
        { key: 'searching', label: L('نبحث له عن خيار', 'Searching for an option'), folded: true, tone: 'info' },
        { key: 'closed', label: L('خارج البيع', 'Out of the sale'), folded: true },
      ], { keepClosed: true });

    case 'stage': {
      const known = new Set(input.stageOptions.map((o) => o.value));
      const keyOf = (sc: SalesClient) => {
        const s = sc.view.stage;
        return !s ? NO_STAGE_KEY : known.has(s) ? s : UNKNOWN_STAGE_KEY;
      };
      const specs: Spec[] = [
        // «No stage» first: a brand-new lead nobody has classified yet.
        { key: NO_STAGE_KEY, label: L('بدون مرحلة', 'No stage'), tone: 'warning' },
        ...input.stageOptions.filter((o) => !OFF_PIPELINE_STAGES.has(o.value))
          .map((o) => ({ key: o.value, label: o.label, tone: o.value === 'مغلق ناجح' ? 'success' as const : 'neutral' as const })),
        ...input.stageOptions.filter((o) => OFF_PIPELINE_STAGES.has(o.value)).map((o) => ({ key: o.value, label: o.label, folded: true })),
        { key: UNKNOWN_STAGE_KEY, label: L('مرحلة غير معروفة', 'Unknown stage'), folded: true },
      ];
      const optional = input.stageOptions.filter((o) => o.optional).map((o) => o.value);
      return bucketed(input, keyOf, specs, { keepClosed: true, dropEmpty: [NO_STAGE_KEY, UNKNOWN_STAGE_KEY, ...optional] });
    }

    case 'project':
      return multi(input, (sc) => input.projectsOf(sc.view.id), L('لا يوجد مشروع بعد', 'No project yet'));

    case 'rep': {
      // Only reps with a client still in play get a column — a rep whose
      // clients are all closed would otherwise show an empty one.
      const names = new Map<string, string>();
      const counts = new Map<string, number>();
      for (const sc of input.rows) {
        const id = sc.view.ownerId;
        if (!id || isClosedClient(sc)) continue;
        // A name the store cannot resolve (inactive / removed user) says so.
        names.set(id, sc.view.ownerName ?? L('مستخدم غير معروف', 'Unknown user'));
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const reps = [...names.entries()]
        .sort((a, b) => (counts.get(b[0])! - counts.get(a[0])!) || a[1].localeCompare(b[1], isAr ? 'ar' : 'en'))
        .map(([key, label]) => ({ key, label }));
      return bucketed(input, (sc) => sc.view.ownerId ?? NONE_KEY, [
        ...reps,
        { key: NONE_KEY, label: L('بدون مسؤول', 'No rep'), tone: 'warning' },
      ], { dropEmpty: [NONE_KEY] });
    }

    case 'source': {
      const label = new Map(input.sourceOptions.map((o) => [o.value, o.label]));
      return multi(input, (sc) => [...new Set(input.sourcesOf(sc.view.id))].map((v) => ({ key: v, label: label.get(v) ?? v })),
        L('المصدر غير مسجل', 'Source not recorded'));
    }

    case 'budget':
      return bucketed(input, (sc) => budgetBand(sc.view.budget), [
        { key: 'lt1', label: L('أقل من مليون', 'Under 1M') },
        { key: '1to2', label: L('1–2 مليون', '1–2M') },
        { key: '2to3', label: L('2–3 مليون', '2–3M') },
        { key: '3to5', label: L('3–5 مليون', '3–5M') },
        { key: '5plus', label: L('5 مليون فأكثر', '5M+') },
        { key: 'none', label: L('الميزانية غير محددة', 'Budget not given'), tone: 'warning' },
      ]);

    case 'age':
      return bucketed(input, (sc) => {
        const b = ageBucket(input.createdAt(sc.view.id), now);
        return b === 'never' ? 'older' : b;
      }, [
        { key: 'today', label: L('أضيف اليوم', 'Added today'), tone: 'danger' },
        { key: 'week', label: L('هذا الأسبوع', 'This week'), tone: 'warning' },
        { key: 'month', label: L('هذا الشهر', 'This month'), tone: 'info' },
        { key: 'older', label: L('أقدم', 'Older') },
      ]);
  }
}
