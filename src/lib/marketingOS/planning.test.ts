import { describe, expect, it } from 'vitest';
import { calendarWeeks, cleanPlan, expandPlan, fits, rangeDays, requiredSizes, type BatchPlan, type Placement } from './planning';

const p = (key: string, width: number, height: number, aspect: string, sort: number, media = ['image', 'video'], min_width = 1080, tolerance = 0.01): Placement =>
  ({ key, platform: key.split('_')[0]!, name_en: key, name_ar: key, width, height, aspect, media, sort, min_width, tolerance });
const catalog = [p('instagram_feed', 1440, 1800, '4:5', 1), p('instagram_story', 1440, 2560, '9:16', 2), p('facebook_feed', 1440, 1800, '4:5', 3, undefined, 1080, 0.03),
  p('x_post', 1920, 1080, '16:9', 4, undefined, 1200), p('instagram_reels', 1440, 2560, '9:16', 5, ['video']), p('tiktok_feed', 1080, 1920, '9:16', 6, undefined, 720),
  p('linkedin_post', 1080, 1350, '4:5', 7, undefined, 720)];

describe('requiredSizes', () => {
  it('needs one file per distinct shape, with the strictest rule of the shape', () => {
    const sizes = requiredSizes(['instagram_feed', 'facebook_feed', 'instagram_story', 'linkedin_post'], catalog);
    expect(sizes.map((s) => s.aspect)).toEqual(['9:16', '4:5']);
    expect(sizes[1]).toMatchObject({ width: 1440, height: 1800, min_width: 1080, tolerance: 0.01, placements: ['instagram_feed', 'facebook_feed', 'linkedin_post'] });
  });
  it('recommends the largest size of a shape and requires its largest minimum', () => {
    const [vertical] = requiredSizes(['tiktok_feed', 'instagram_story'], catalog);
    expect(vertical).toMatchObject({ width: 1440, height: 2560, min_width: 1080 });
    expect(requiredSizes(['tiktok_feed'], catalog)[0]).toMatchObject({ width: 1080, height: 1920, min_width: 720 });
  });
  it('narrows a shared size to the media every placement accepts', () => {
    const [story] = requiredSizes(['instagram_story', 'instagram_reels'], catalog);
    expect(story).toMatchObject({ aspect: '9:16', media: ['video'], placements: ['instagram_story', 'instagram_reels'] });
    expect(requiredSizes(['instagram_story'], catalog)[0]!.media).toEqual(['image', 'video']);
  });
  it('needs nothing without placements', () => {
    expect(requiredSizes([], catalog)).toEqual([]);
  });
});

describe('fits', () => {
  const [feed, x] = [requiredSizes(['instagram_feed'], catalog)[0]!, requiredSizes(['x_post'], catalog)[0]!];
  it('accepts any size of the right shape that is wide enough', () => {
    expect(fits(1080, 1350, feed)).toBe(true);
    expect(fits(1440, 1800, feed)).toBe(true);
    expect(fits(1600, 900, x)).toBe(true);
    expect(fits(1920, 1080, x)).toBe(true);
  });
  it('refuses the wrong shape, too small a file, and ratios beyond tolerance', () => {
    expect(fits(1080, 1080, feed)).toBe(false);
    expect(fits(800, 1000, feed)).toBe(false);
    expect(fits(1080, 1380, feed)).toBe(false); // 2.2% off, Instagram allows 1%
    expect(fits(1080, 1360, feed)).toBe(true); // 0.7% off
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

describe('cleanPlan', () => {
  it('drops blank post briefs so items fall back to the batch brief', () => {
    const plan = {
      name: 'n', starts_on: '2026-11-01', ends_on: '2026-11-02', time: '10:00', content_type_key: 'post', purpose: 'organic',
      project_id: null, campaign_id: null, brief: 'Batch brief',
      week: { 0: [{ placements: ['x_post'], brief: '  ' }, { placements: ['x_post'], brief: ' Launch teaser ' }] },
      overrides: { '2026-11-02': [{ placements: ['x_post'], brief: '' }] },
    } satisfies BatchPlan;
    const out = cleanPlan(plan);
    expect(out.week[0]).toEqual([{ placements: ['x_post'] }, { placements: ['x_post'], brief: 'Launch teaser' }]);
    expect(out.overrides['2026-11-02']).toEqual([{ placements: ['x_post'] }]);
    expect(out.brief).toBe('Batch brief');
  });
});
