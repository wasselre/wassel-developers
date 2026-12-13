import { describe, expect, it, vi } from 'vitest';
import type { Content, Publication, WorkspaceData } from '@/lib/marketingOS/app';
import type { Freshness, Note } from './api';
import { calendarEntries, dayInRange, dayItems, entryState, fitCount, rangeTitle, shownWeeks, stepAnchor, tooNarrow, undatedWorks, weekOf } from './CalendarModel';

vi.mock('@/lib/supabase', () => ({ supabase: null }));

const work = (id: string, extra: Partial<Content> = {}): Content => ({
  id, ref: id, title: id, content_type_id: 't', project_id: 'A', campaign_id: null, purpose: 'organic', workflow_version_id: 'v', row_id: null, due_at: null,
  target_publish_at: null, organic_platforms: ['instagram'], data: {}, updated_at: '', created_at: '', ...extra,
});
const post = (id: string, content_id: string, extra: Partial<Publication> = {}): Publication => ({
  id, content_id, platform: 'instagram', account_id: null, status: 'published', scheduled_at: '2026-12-10T22:30:00Z', published_at: null, external_url: null,
  hold_reason: null, hold_detail: null, bundle_status: null, bundle_error: null, ...extra,
});
const read = (content: Content[], publications: Publication[] = []) => ({ content, publications, execution: [], assets: [], links: [], tasks: [] }) as unknown as WorkspaceData;
const stale = { state: 'stale' } as Freshness;
const note = (id: string, day: string): Note => ({ id, day, project_id: null, body: id, created_by: null, created_at: '' });
const en = (_: string, words: string) => words;

describe('what has a day on the calendar', () => {
  const data = read(
    [work('posted', { target_publish_at: '2026-12-01T06:00:00Z' }), work('planned', { target_publish_at: '2026-12-15T06:00:00Z' }), work('none'), work('back'), work('other', { project_id: 'B', target_publish_at: '2026-12-15T06:00:00Z' })],
    [post('1', 'posted'), post('2', 'back', { status: 'cancelled' })],
  );
  it('puts a post on its Riyadh day, and lets only a planned work move', () => {
    const entries = calendarEntries(data, 'A', {});
    expect(entries.map((x) => [x.key, x.day, x.tone, x.movable])).toEqual([['p-1', '2026-12-11', 'published', false], ['c-planned', '2026-12-15', 'planned', true]]);
    expect(entries[0]).toMatchObject({ to: '/m/content/posted', platform: 'instagram' });
  });
  it('keeps to the chosen project, and shows every project without one', () => {
    expect(calendarEntries(data, '', {}).map((x) => x.key)).toContain('c-other');
    expect(undatedWorks(data, 'B')).toEqual([]);
  });
  it('lists a work with no date, also after its post was cancelled', () => {
    expect(undatedWorks(data, 'A').map((c) => c.id)).toEqual(['none', 'back']);
  });
  it('says the state in words, and marks changed facts until the post is out', () => {
    const entries = calendarEntries(data, 'A', { posted: stale, planned: stale });
    expect(entries.map((x) => [entryState(x, data, en), x.stale])).toEqual([['Posted', false], ['Planned · Draft', true]]);
  });
  it('shows a platform mark only when there is one answer', () => {
    const at = '2026-12-15T06:00:00Z';
    const [two, unknown] = [calendarEntries(read([work('w', { target_publish_at: at, organic_platforms: ['instagram', 'x'] })]), '', {}), calendarEntries(read([work('w')], [post('1', 'w', { platform: 'threads' })]), '', {})];
    expect(two[0]!.platform).toBeUndefined();
    expect(entryState(unknown[0]!, read([]), en)).toBe('Posted · threads');
  });
});

it('shows what is in trouble first, then the notes, then the rest', () => {
  const at = '2026-12-15T06:00:00Z';
  const entries = calendarEntries(read([work('calm', { target_publish_at: at }), work('changed', { target_publish_at: at })]), '', { changed: stale });
  expect(dayItems('2026-12-15', entries, [note('n', '2026-12-15'), note('later', '2026-12-16')]).map((x) => x.key)).toEqual(['c-changed', 'n-n', 'c-calm']);
});

describe('the days on screen', () => {
  it('starts a week on Sunday', () => {
    expect(weekOf('2026-12-15')).toEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
    expect(weekOf('2026-12-13')[0]).toBe('2026-12-13');
    expect(shownWeeks('week', '2026-12-31')).toHaveLength(1);
    expect(shownWeeks('month', '2026-12-31')[0]![0]).toBe('2026-11-29');
  });
  it('steps by month or week, and opens this month at today', () => {
    expect(stepAnchor('month', '2026-12-13', 1, '2026-12-13')).toBe('2027-01-01');
    expect(stepAnchor('month', '2027-01-01', -1, '2026-12-13')).toBe('2026-12-13');
    expect(stepAnchor('week', '2026-12-31', 1, '2026-12-13')).toBe('2027-01-07');
  });
  it('names a month or a week in Latin digits', () => {
    expect(rangeTitle('month', '2026-12-13', 'ar')).toBe('ديسمبر 2026');
    expect(rangeTitle('week', '2026-12-15', 'en')).toBe('13 – 19 December 2026');
    expect(rangeTitle('week', '2026-12-01', 'en')).toBe('29 November – 5 December 2026');
    expect(rangeTitle('week', '2026-12-31', 'en')).toBe('27 December 2026 – 2 January 2027');
    expect(rangeTitle('week', '2026-12-15', 'ar')).toBe('13 – 19 ديسمبر 2026');
  });
  it('keeps a plan date between a year ago and three years ahead', () => {
    const at = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
    expect([at(0), at(-360), at(1090)].every(dayInRange)).toBe(true);
    expect([at(-370), at(1100), '', '2026-13-40'].some(dayInRange)).toBe(false);
  });
});

it('fits whole chips on one row, with room for Show all when some are left', () => {
  expect(fitCount(1000, 240, 8, 4, 100)).toBe(4);
  expect(fitCount(1000, 240, 8, 5, 100)).toBe(3);
  expect(fitCount(200, 240, 8, 3, 100)).toBe(0);
  expect(fitCount(500, 240, 8, 0, 100)).toBe(0);
});

it('lists the days on a tablet, with the side menu open or folded, and keeps seven columns on a computer', () => {
  // The app's side menu is 280 px open and 72 px folded, and the page keeps 32 px on each side (index.css, appFrame.ts).
  const area = (window: number, menu: number) => window - menu - 64;
  expect([area(820, 280), area(820, 72), area(1207, 280), area(999, 72)].every(tooNarrow)).toBe(true);
  expect([area(1366, 280), area(1280, 280), area(1208, 280), area(1000, 72), 0].some(tooNarrow)).toBe(false);
});
