/** Content planning: placements, required sizes and weekly batches. */
import { supabase } from '@/lib/supabase';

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
}
/**
 * One file per shape. width×height is the recommended size; any file at least
 * `min_width` wide whose ratio is within `tolerance` of the aspect fits.
 * `media` is what one file can be to serve every placement of that shape.
 */
export interface RequiredSize {
  aspect: string; ratio: number; width: number; height: number;
  min_width: number; tolerance: number; placements: string[]; media: string[];
}
/** `brief` describes this post; without one the item gets the batch's default brief. */
export interface PlannedPost { placements: string[]; time?: string; content_type_key?: string; brief?: string }
/** 0 = Sunday … 6 = Saturday. */
export type WeekPattern = Partial<Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', PlannedPost[]>>;
export interface BatchPlan {
  name: string;
  starts_on: string;
  ends_on: string;
  time: string;
  content_type_key: string;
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
}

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

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export async function loadPlacements(): Promise<Placement[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('alk_placements').select('*').order('sort');
  if (error) throw new Error(error.message);
  return (data ?? []) as Placement[];
}
export const previewBatch = (plan: BatchPlan) => rpc<BatchPreview>('alk_marketing_batch', { p_action: 'preview', p_plan: cleanPlan(plan) });
export const createBatch = (plan: BatchPlan) => rpc<{ batch_id: string; content_ids: string[] }>('alk_marketing_batch', { p_action: 'create', p_plan: cleanPlan(plan) });
export const createPlacedContent = (payload: Record<string, unknown>) =>
  rpc<{ id: string; required_sizes: RequiredSize[] }>('alk_marketing_content_create', { p_payload: payload });
