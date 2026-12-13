/** What the calendar shows and which days it shows it on: plain functions, no screen. Every day is a Riyadh day, YYYY-MM-DD. */
import { addDays, dateParts, dateValue, formatMonth } from '@/components/ui/standard/dates';
import { isPlatformKey, type PlatformKey } from '@/components/ui/standard/PlatformMark';
import type { ThumbAsset } from '../components/Thumb';
import { openTask, publicationState, type Content, type WorkspaceData } from '@/lib/marketingOS/app';
import type { Freshness, Note } from './api';
import { blocksRelease, monthWeeks, riyadhDay } from './facts';
import { contentAsset, type PostTone } from './PostChip';

export interface CalendarEntry {
  key: string;
  day: string;
  tone: PostTone;
  title: string;
  to: string;
  content: Content;
  platform?: PlatformKey;
  /** The address's own word for a platform the marks don't have. */
  platformWord?: string;
  asset: ThumbAsset | null;
  stale: boolean;
  /** A planned work, not handed to any platform: the only kind whose date is changed here. */
  movable: boolean;
}
export type DayItem = { kind: 'note'; key: string; note: Note } | { kind: 'entry'; key: string; entry: CalendarEntry };
export type Text = (ar: string, en: string) => string;

/** The type a dragged work carries, so a dropped link or file is never taken for one. */
export const WORK_DRAG = 'application/x-wassel-planned-work';

export const KIND: Record<PostTone, [string, string]> = {
  planned: ['مخطط', 'Planned'], scheduled: ['مجدول لدى المنصة', 'Scheduled at the platform'],
  published: ['منشور', 'Posted'], attention: ['يحتاج انتباهًا', 'Needs attention'],
};
export const STALE: [string, string] = ['تغيّرت الحقائق', 'Facts changed'];

/** A plan date is kept from a year ago to three years ahead (the database refuses the rest too). */
export function dayInRange(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(`${day}T09:00:00+03:00`);
  return Number.isFinite(t) && t >= Date.now() - 365 * 86400_000 && t <= Date.now() + 3 * 365 * 86400_000;
}

type Read = Pick<WorkspaceData, 'content' | 'publications' | 'execution' | 'assets' | 'links'>;
/** The one platform a planned work is for; several, or none, show no mark rather than one of them. */
const onlyPlatform = (c: Content) => {
  const platforms = [...new Set(c.organic_platforms ?? [])];
  return platforms.length === 1 && isPlatformKey(platforms[0]!) ? platforms[0] as PlatformKey : undefined;
};

/** Everything with a day: what was handed to a platform, then the works that only have a planned date. */
export function calendarEntries(data: Read, project: string, freshness: Record<string, Freshness>): CalendarEntry[] {
  const out: CalendarEntry[] = [];
  const posted = new Set<string>();
  for (const p of data.publications) {
    if (p.status === 'cancelled') continue;
    const c = data.content.find((x) => x.id === p.content_id);
    if (!c || (project && c.project_id !== project)) continue;
    posted.add(p.content_id);
    const state = publicationState(p, data.execution.find((e) => e.publication_id === p.id));
    const day = riyadhDay(p.published_at ?? p.scheduled_at);
    if (!day) continue;
    const tone: PostTone = state === 'published' ? 'published' : state === 'attention' ? 'attention' : state === 'draft' ? 'planned' : 'scheduled';
    out.push({
      key: `p-${p.id}`, day, tone, title: c.title, to: `/m/content/${c.id}`, content: c, asset: contentAsset(data, c.id), movable: false,
      ...(isPlatformKey(p.platform) ? { platform: p.platform } : { platformWord: p.platform }),
      stale: tone !== 'published' && blocksRelease(freshness[c.id]),
    });
  }
  for (const c of data.content) {
    if ((project && c.project_id !== project) || posted.has(c.id) || !c.target_publish_at) continue;
    const day = riyadhDay(c.target_publish_at);
    if (day) out.push({ key: `c-${c.id}`, day, tone: 'planned', title: c.title, to: `/m/content/${c.id}`, content: c, platform: onlyPlatform(c), asset: contentAsset(data, c.id), movable: true, stale: blocksRelease(freshness[c.id]) });
  }
  return out;
}

/** The works with no planned date and nothing at a platform. */
export function undatedWorks(data: Read, project: string): Content[] {
  return data.content.filter((c) => (!project || c.project_id === project) && !c.target_publish_at && !data.publications.some((p) => p.content_id === c.id && p.status !== 'cancelled'));
}

/** Where a work stands on our side: being made, approved, or a draft. */
export function lifecycle(c: Content, data: Pick<WorkspaceData, 'tasks'>, text: Text): string {
  return openTask(c, data.tasks) ? text('قيد العمل', 'In progress') : c.data.app_approval ? text('معتمد', 'Approved') : text('مسودة', 'Draft');
}
/** An entry's state in words: what it is, then where our work on it stands while it is only planned. */
export function entryState(entry: CalendarEntry, data: Pick<WorkspaceData, 'tasks'>, text: Text): string {
  const [ar, en] = KIND[entry.tone];
  return [text(ar, en), entry.movable ? lifecycle(entry.content, data, text) : entry.platformWord].filter(Boolean).join(' · ');
}

/**
 * A day's items in the order they need a person: what is in trouble, the day's notes, then the rest. The first two show
 * in a month cell, so trouble is never the part hidden behind «+2 more».
 */
export function dayItems(day: string, entries: CalendarEntry[], notes: Note[]): DayItem[] {
  const mine = entries.filter((x) => x.day === day);
  const trouble = (x: CalendarEntry) => x.tone === 'attention' || x.stale;
  const item = (entry: CalendarEntry): DayItem => ({ kind: 'entry', key: entry.key, entry });
  return [
    ...mine.filter(trouble).map(item),
    ...notes.filter((x) => x.day === day).map((note): DayItem => ({ kind: 'note', key: `n-${note.id}`, note })),
    ...mine.filter((x) => !trouble(x)).map(item),
  ];
}

/** A month cell shows two things, then «+2 more». */
export const MONTH_ITEMS = 2;

export type CalendarView = 'month' | 'week';
/** The Sunday-to-Saturday week a day is in (B6.5). */
export function weekOf(day: string): string[] {
  const start = addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}
/** The weeks on screen: a month's, with the days around it, or the one week. */
export function shownWeeks(view: CalendarView, anchor: string): string[][] {
  const { year, month } = dateParts(anchor);
  return view === 'week' ? [weekOf(anchor)] : monthWeeks(year, month);
}
/** The next or previous month or week. A month is opened at today when it holds today, so Week then shows this week. */
export function stepAnchor(view: CalendarView, anchor: string, delta: number, today: string): string {
  if (view === 'week') return addDays(anchor, delta * 7);
  const { year, month } = dateParts(anchor), to = new Date(Date.UTC(year, month + delta, 1));
  const first = dateValue(to.getUTCFullYear(), to.getUTCMonth(), 1);
  return first.slice(0, 7) === today.slice(0, 7) ? today : first;
}
/** «ديسمبر 2026», or the week: "13 – 19 December 2026", "27 December 2026 – 2 January 2027". */
export function rangeTitle(view: CalendarView, anchor: string, language: 'ar' | 'en'): string {
  if (view === 'month') { const { year, month } = dateParts(anchor); return formatMonth(year, month, language); }
  const days = weekOf(anchor), from = dateParts(days[0]!), to = dateParts(days[6]!);
  const last = `${to.day} ${formatMonth(to.year, to.month, language)}`;
  if (from.month === to.month) return `${from.day} – ${last}`;
  const name = formatMonth(from.year, from.month, language);
  return `${from.day} ${from.year === to.year ? name.replace(/\s\d{4}$/, '') : name} – ${last}`;
}

/** How many equal chips fit one row, keeping room for «Show all» when some don't. */
export function fitCount(room: number, item: number, gap: number, count: number, more: number): number {
  if (count * item + (count - 1) * gap <= room) return count;
  return Math.max(0, Math.min(count - 1, Math.floor((room - more) / (item + gap))));
}

/**
 * The page area's least width for seven columns: a month chip is then 114 px, which holds its picture, the «facts
 * changed» badge and the longest short state word. Narrower, the days are listed, as on a phone. It is the page area,
 * not the window, so folding the side menu counts.
 */
export const GRID_LEAST = 864;
export const tooNarrow = (width: number) => width > 0 && width < GRID_LEAST;
