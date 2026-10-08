import { describe, expect, it } from 'vitest';
import { calendarWeeks, expandPlan, rangeDays, requiredSizes, type Placement } from './planning';

const p = (key: string, width: number, height: number, sort: number): Placement =>
  ({ key, platform: key.split('_')[0]!, name_en: key, name_ar: key, width, height, aspect: '', media: ['image'], sort });
const catalog = [p('instagram_feed', 1080, 1350, 1), p('instagram_story', 1080, 1920, 2), p('facebook_feed', 1080, 1350, 3), p('x_post', 1600, 900, 4)];

describe('requiredSizes', () => {
  it('needs one file per distinct size', () => {
    const sizes = requiredSizes(['instagram_feed', 'facebook_feed', 'instagram_story'], catalog);
    expect(sizes.map((s) => `${s.width}x${s.height}`)).toEqual(['1080x1350', '1080x1920']);
    expect(sizes[0]!.placements).toEqual(['instagram_feed', 'facebook_feed']);
  });
  it('needs nothing without placements', () => {
    expect(requiredSizes([], catalog)).toEqual([]);
  });
});

describe('expandPlan', () => {
  const plan = {
    starts_on: '2026-11-01', ends_on: '2026-11-14',
    week: { 0: [{ placements: ['instagram_feed'] }, { placements: ['x_post'] }], 1: [{ placements: ['instagram_story'] }] },
    overrides: { '2026-11-09': [] },
  };
  it('applies the weekly pattern across the range, with overrides winning', () => {
    const days = expandPlan(plan);
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({ day: '2026-11-01', weekday: 0 });
    expect(days.filter((d) => d.posts.length).map((d) => d.day)).toEqual(['2026-11-01', '2026-11-02', '2026-11-08']);
    expect(days.find((d) => d.day === '2026-11-09')).toMatchObject({ posts: [], overridden: true });
  });
  it('is empty for an inverted range', () => {
    expect(expandPlan({ ...plan, ends_on: '2026-10-01' })).toEqual([]);
  });
  it('lays days out in Sunday-first weeks', () => {
    const weeks = calendarWeeks(expandPlan({ ...plan, starts_on: '2026-11-03', ends_on: '2026-11-10' }));
    expect(weeks).toHaveLength(2);
    expect(weeks[0]!.slice(0, 2)).toEqual([null, null]);
    expect(weeks[1]![2]!.day).toBe('2026-11-10');
  });
  it('counts days inclusively', () => {
    expect(rangeDays('2026-11-01', '2026-11-14')).toBe(14);
  });
});
