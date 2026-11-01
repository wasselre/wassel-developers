/** Content planning: placements, required sizes and weekly batches. */
import { supabase } from '@/lib/supabase';
import { formatProblem, type Format } from './formats';

export interface Placement {
  key: string;
  platform: string;
  name_en: string;
  name_ar: string;
  width: number;
  height: number;
  aspect: string;
  media: string[];
  sort: number;
  /** Smallest accepted width; the file's ratio must be within `tolerance` of the aspect. */
  min_width?: number;
  tolerance?: number;
  /** The platform's own spec page these values come from. */
  source_url?: string | null;
  /** Formats this placement accepts; a post's format must fit all of its placements. */
  formats?: Format[];
  /** Whether the placement shows a caption (stories do not). */
  shows_caption?: boolean;
  /** Most slides a carousel may have here; null when it takes no carousel. */
  max_slides?: number | null;
}
/**
 * One file per shape. width×height is the recommended size; any file at least
 * `min_width` wide whose ratio is within `tolerance` of the aspect fits.
 * `media` is what one file can be to serve every placement of that shape.
 */
export interface RequiredSize {
  aspect: string; ratio: number; width: number; height: number;
  min_width: number; tolerance: number; placements: string[]; media: string[];
  /** How many files of this shape (a carousel's slides); one when absent. */
  count?: number;
}
/**
 * One planned post: where it goes, its format (one of those all its placements
 * accept) and, for a carousel, its slides. `brief` describes it; without one
 * the item gets the batch's brief. `content_type_key` is only in older plans.
 */
export interface PlannedPost { placements: string[]; format?: Format; slides?: number; time?: string; content_type_key?: string; brief?: string }
/** 0 = Sunday … 6 = Saturday. */
export type WeekPattern = Partial<Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', PlannedPost[]>>;
export interface BatchPlan {
  /** Chosen when the planner opens; sending the same plan again returns the batch it made. */
  id?: string;
  name: string;
  starts_on: string;
  ends_on: string;
  time: string;
  /** Older plans only: posts now carry their own format. */
  content_type_key?: string;
  purpose: 'organic' | 'paid' | 'both';
  project_id: string | null;
  campaign_id: string | null;
  brief: string;
  week: WeekPattern;
  /** A date with [] means nothing is posted that day. */
  overrides: Record<string, PlannedPost[]>;
}
export interface DemandRow {
  day: string;
  role_id: string;
  step_key: string;
  task_type_id: string | null;
  demand: number;
  planned: number;
  capacity: number | null;
  people: number;
  over: boolean;
}
export interface BatchPreview {
  total: number;
  items: Array<{ day: string; n: number; title: string; publish_at: string; placements: string[]; sizes: RequiredSize[]; starts_at: string | null; late: boolean }>;
  demand: DemandRow[];
  /** Step key → its name, for the capacity list. */
  step_labels?: Record<string, { en: string; ar: string }>;
}
/** A batch as listed for review and undo; counts come from its content items. */
export interface BatchSummary {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  project_id: string | null;
  campaign_id: string | null;
  created_by_user_id: string | null;
  created_at: string;
  undone_at: string | null;
  /** Items created, including any archived since. */
  items: number;
  /** Items still in the studio. */
  live: number;
}
export interface UndoResult { batch_id: string; removed: number; kept: Array<{ id: string; title: string }> }

export const PLATFORM_ORDER = ['instagram', 'facebook', 'tiktok', 'snapchat', 'youtube', 'linkedin', 'x'];

/** Numeric width/height of an aspect string ('4:5' → 0.8). */
export function aspectRatio(aspect: string): number {
  const [w, h] = aspect.split(':').map(Number);
  return w && h ? w / h : 1;
}

/** Distinct shapes for a set of placements — one file per shape (mirrors mk_required_sizes). */
export function requiredSizes(selected: string[], catalog: Placement[]): RequiredSize[] {
  const byShape = new Map<string, RequiredSize>();
  for (const p of catalog.filter((x) => selected.includes(x.key)).sort((a, b) => a.sort - b.sort)) {
    const ratio = aspectRatio(p.aspect);
    const id = ratio.toFixed(4);
    const entry = byShape.get(id) ?? { aspect: p.aspect, ratio, width: 0, height: 0, min_width: 0, tolerance: Infinity, placements: [], media: [...p.media] };
    entry.placements.push(p.key);
    entry.width = Math.max(entry.width, p.width);
    entry.height = Math.round(entry.width / ratio);
    entry.min_width = Math.max(entry.min_width, p.min_width ?? p.width);
    entry.tolerance = Math.min(entry.tolerance, p.tolerance ?? 0);
    entry.media = entry.media.filter((m) => p.media.includes(m));
    byShape.set(id, entry);
  }
  return [...byShape.values()].sort((a, b) => a.ratio - b.ratio);
}

/** Whether a file of these pixels serves a required shape (mirrors mk_fits). */
export function fits(width: number, height: number, size: Pick<RequiredSize, 'ratio' | 'tolerance' | 'min_width'>): boolean {
  return width >= size.min_width && height > 0 && Math.abs(width / height - size.ratio) / size.ratio <= size.tolerance + 1e-9;
}

/**
 * The plan as sent to the database: blank post briefs are dropped so the item
 * falls back to the batch brief (the database prefers any post brief, even '').
 */
export function cleanPlan(plan: BatchPlan): BatchPlan {
  const clean = (posts: PlannedPost[]) => posts.map(({ brief, ...post }) => (brief?.trim() ? { ...post, brief: brief.trim() } : post));
  return {
    ...plan,
    week: Object.fromEntries(Object.entries(plan.week).map(([d, posts]) => [d, clean(posts ?? [])])) as WeekPattern,
    overrides: Object.fromEntries(Object.entries(plan.overrides).map(([d, posts]) => [d, clean(posts)])),
  };
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const parseDay = (s: string) => new Date(`${s}T00:00:00Z`);

/** Every day in the range with the posts planned for it (override first, then the weekly pattern). */
export function expandPlan(plan: Pick<BatchPlan, 'starts_on' | 'ends_on' | 'week' | 'overrides'>): Array<{ day: string; weekday: number; posts: PlannedPost[]; overridden: boolean }> {
  if (!plan.starts_on || !plan.ends_on || plan.ends_on < plan.starts_on) return [];
  const out: Array<{ day: string; weekday: number; posts: PlannedPost[]; overridden: boolean }> = [];
  for (let d = parseDay(plan.starts_on); isoDay(d) <= plan.ends_on && out.length < 400; d = new Date(d.getTime() + 86_400_000)) {
    const day = isoDay(d);
    const weekday = d.getUTCDay();
    const overridden = Object.prototype.hasOwnProperty.call(plan.overrides, day);
    out.push({ day, weekday, posts: overridden ? plan.overrides[day]! : plan.week[String(weekday) as keyof WeekPattern] ?? [], overridden });
  }
  return out;
}

/** Days grouped into calendar weeks (Sunday first) with blanks before the first day. */
export function calendarWeeks(days: ReturnType<typeof expandPlan>): Array<Array<ReturnType<typeof expandPlan>[number] | null>> {
  const weeks: Array<Array<ReturnType<typeof expandPlan>[number] | null>> = [];
  let week: Array<ReturnType<typeof expandPlan>[number] | null> = days.length ? Array(days[0]!.weekday).fill(null) : [];
  for (const d of days) {
    week.push(d);
    if (week.length === 7) { weeks.push(week); week = []; }
  }
  if (week.length) weeks.push([...week, ...Array(7 - week.length).fill(null)]);
  return weeks;
}

export function rangeDays(starts: string, ends: string): number {
  if (!starts || !ends) return 0;
  return Math.round((parseDay(ends).getTime() - parseDay(starts).getTime()) / 86_400_000) + 1;
}

const clonePosts = (posts: PlannedPost[]) => posts.map((x) => ({ ...x, placements: [...x.placements] }));

/** Sunday–Thursday get a copy of one weekday's posts; Friday and Saturday keep theirs. */
export function copyToWorkdays(week: WeekPattern, from: number): WeekPattern {
  const posts = week[String(from) as keyof WeekPattern] ?? [];
  return { ...week, ...Object.fromEntries([0, 1, 2, 3, 4].map((d) => [String(d), clonePosts(posts)])) };
}

/** Drops placements a campaign does not allow from every post; `allowed` null or empty allows all. */
export function restrictPlan<P extends Pick<BatchPlan, 'week' | 'overrides'>>(plan: P, allowed: string[] | null | undefined): { plan: P; removed: number } {
  if (!allowed?.length) return { plan, removed: 0 };
  let removed = 0;
  const keep = (posts: PlannedPost[]) => posts.map((post) => {
    const placements = post.placements.filter((k) => allowed.includes(k));
    removed += post.placements.length - placements.length;
    return { ...post, placements };
  });
  const week = Object.fromEntries(Object.entries(plan.week).map(([d, posts]) => [d, keep(posts ?? [])])) as WeekPattern;
  const overrides = Object.fromEntries(Object.entries(plan.overrides).map(([d, posts]) => [d, keep(posts)]));
  return removed ? { plan: { ...plan, week, overrides }, removed } : { plan, removed: 0 };
}

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_BATCH_DAYS = 93;
export const MAX_BATCH_ITEMS = 300;

/**
 * Where a problem is: a weekday of the weekly pattern, or a date changed on
 * the calendar; `n` is the post's position that day, from 1.
 */
export interface PlanPlace { weekday?: number; day?: string; n: number }
/** A reason the plan cannot be previewed. Codes match the server's MARKETING:* errors. */
export interface PlanProblem { code: string; warning?: boolean; where?: PlanPlace; detail?: string }
export interface PlanContext {
  /** The chosen campaign, if any. */
  campaign: { project_id: string | null; placements: string[] | null } | null;
  catalog: Placement[];
}

/** The same checks the server runs before a preview or create, so the planner can point at the post before asking. */
export function planProblems(plan: BatchPlan, ctx: PlanContext): PlanProblem[] {
  const out: PlanProblem[] = [];
  if (!plan.name.trim()) out.push({ code: 'NAME_REQUIRED' });
  if (!TIME_PATTERN.test(plan.time)) out.push({ code: 'TIME_REQUIRED' });
  const rangeOk = !!plan.starts_on && !!plan.ends_on && plan.ends_on >= plan.starts_on;
  if (!rangeOk) out.push({ code: 'DATE_RANGE_REQUIRED' });
  else if (rangeDays(plan.starts_on, plan.ends_on) > MAX_BATCH_DAYS) out.push({ code: 'RANGE_TOO_LONG' });
  if (plan.purpose !== 'organic' && !ctx.campaign) out.push({ code: 'CAMPAIGN_REQUIRED' });
  if (ctx.campaign && (ctx.campaign.project_id ?? null) !== (plan.project_id || null)) out.push({ code: 'PROJECT_CAMPAIGN_MISMATCH' });
  if (!rangeOk || rangeDays(plan.starts_on, plan.ends_on) > MAX_BATCH_DAYS) return out;

  const days = expandPlan(plan);
  const total = days.reduce((n, d) => n + d.posts.length, 0);
  if (!total) out.push({ code: 'EMPTY_PLAN' });
  if (total > MAX_BATCH_ITEMS) out.push({ code: 'PLAN_TOO_LARGE', detail: String(total) });
  const allowed = ctx.campaign?.placements?.length ? ctx.campaign.placements : null;
  // A weekly post repeats on every matching date; report it once, by weekday.
  const seen = new Set<string>();
  for (const d of days) {
    d.posts.forEach((post, i) => {
      const key = d.overridden ? `day:${d.day}:${i}` : `week:${d.weekday}:${i}`;
      if (seen.has(key)) return;
      seen.add(key);
      const where: PlanPlace = d.overridden ? { day: d.day, n: i + 1 } : { weekday: d.weekday, n: i + 1 };
      if (!post.placements.length) out.push({ code: 'PLACEMENTS_REQUIRED', where });
      const outside = allowed ? post.placements.filter((k) => !allowed.includes(k)) : [];
      if (outside.length) out.push({ code: 'PLACEMENT_NOT_IN_CAMPAIGN', where, detail: outside.join(', ') });
      if (post.time !== undefined && !TIME_PATTERN.test(post.time)) out.push({ code: 'TIME_REQUIRED', where });
      const problem = post.placements.length ? formatProblem(post.placements, ctx.catalog, post.format, post.slides) : null;
      if (problem) out.push({ ...problem, where });
    });
  }
  return out;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
// The catalog changes only with a migration: one read per page load, retried after a failure.
let placementsLoad: Promise<Placement[]> | null = null;
export function loadPlacements(): Promise<Placement[]> {
  if (!supabase) return Promise.resolve([]);
  const client = supabase;
  placementsLoad ??= (async () => {
    const { data, error } = await client.from('app_placements').select('*').order('sort');
    if (error) throw new Error(error.message);
    return (data ?? []) as Placement[];
  })().catch((e) => { placementsLoad = null; throw e; });
  return placementsLoad;
}
export const previewBatch = (plan: BatchPlan) => rpc<BatchPreview>('app_marketing_batch', { p_action: 'preview', p_plan: cleanPlan(plan) });
export const createBatch = (plan: BatchPlan) => rpc<{ batch_id: string; content_ids: string[] }>('app_marketing_batch', { p_action: 'create', p_plan: cleanPlan(plan) });
export const createPlacedContent = (payload: Record<string, unknown>) =>
  rpc<{ id: string; required_sizes: RequiredSize[] }>('app_marketing_content_create', { p_payload: payload });
/** Archives the batch's untouched items; items with work on them are kept and listed. */
export const undoBatch = (batchId: string) => rpc<UndoResult>('app_marketing_batch_undo', { p_batch: batchId });

/** Every page of a query ordered by a total order (PostgREST answers at most 1,000 rows). */
async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return out;
  }
}

/** Batches, newest first, with how many items each made and how many are still in the studio. */
export async function loadBatches(): Promise<BatchSummary[]> {
  const client = supabase;
  if (!client) throw new Error('Supabase is not configured');
  const [batches, items] = await Promise.all([
    allPages<Omit<BatchSummary, 'items' | 'live'>>((from, to) => client.from('app_content_batches')
      .select('id,name,starts_on,ends_on,project_id,campaign_id,created_by_user_id,created_at,undone_at')
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    allPages<{ id: string; batch_id: string; archived_at: string | null }>((from, to) => client.from('mos_content')
      .select('id,batch_id,archived_at').not('batch_id', 'is', null).order('id').range(from, to)),
  ]);
  return batches.map((b) => {
    const mine = items.filter((i) => i.batch_id === b.id);
    return { ...b, items: mine.length, live: mine.filter((i) => !i.archived_at).length };
  });
}
