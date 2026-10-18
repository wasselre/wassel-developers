import { describe, expect, it } from 'vitest';
import { calendarWeeks, cleanPlan, copyToWorkdays, expandPlan, fits, planProblems, rangeDays, requiredSizes, restrictPlan, type BatchPlan, type Placement } from './planning';

const p = (key: string, width: number, height: number, aspect: string, sort: number, media = ['image', 'video'], min_width = 1080, tolerance = 0.01): Placement =>
  ({ key, platform: key.split('_')[0]!, name_en: key, name_ar: key, width, height, aspect, media, sort, min_width, tolerance,
    // As seeded: Reels take video only, stories take no carousel and show no caption.
    formats: key.endsWith('_reels') ? ['video'] : key.endsWith('_story') ? ['image', 'video'] : ['image', 'carousel', 'video'],
    shows_caption: !key.endsWith('_story'), max_slides: key.endsWith('_reels') || key.endsWith('_story') ? null : key === 'x_post' ? 4 : 10 });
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

describe('copyToWorkdays', () => {
  it('copies one weekday to Sunday–Thursday and leaves Friday and Saturday alone', () => {
    const week = { 1: [{ placements: ['instagram_feed'], time: '09:00' }], 5: [{ placements: ['x_post'] }], 6: [{ placements: ['instagram_story'] }] };
    const out = copyToWorkdays(week, 1);
    expect([0, 1, 2, 3, 4].map((d) => out[String(d) as '0']![0]!.placements)).toEqual(Array(5).fill(['instagram_feed']));
    expect(out[5]).toEqual([{ placements: ['x_post'] }]);
    expect(out[6]).toEqual([{ placements: ['instagram_story'] }]);
    out[0]![0]!.placements.push('x_post');
    expect(out[2]![0]!.placements).toEqual(['instagram_feed']);
    expect(week[1][0]!.placements).toEqual(['instagram_feed']);
  });
});

describe('restrictPlan', () => {
  const plan = { week: { 0: [{ placements: ['instagram_feed', 'instagram_story'] }] }, overrides: { '2026-11-03': [{ placements: ['instagram_story', 'facebook_feed'] }] } };
  it('drops placements the campaign does not allow, everywhere, and counts them', () => {
    const { plan: out, removed } = restrictPlan(plan, ['instagram_feed', 'facebook_feed']);
    expect(removed).toBe(2);
    expect(out.week[0]![0]!.placements).toEqual(['instagram_feed']);
    expect(out.overrides['2026-11-03']![0]!.placements).toEqual(['facebook_feed']);
  });
  it('allows everything without a campaign list', () => {
    expect(restrictPlan(plan, null)).toEqual({ plan, removed: 0 });
    expect(restrictPlan(plan, [])).toEqual({ plan, removed: 0 });
  });
});

describe('planProblems', () => {
  const base: BatchPlan = {
    name: 'November', starts_on: '2026-11-01', ends_on: '2026-11-14', time: '10:00', purpose: 'organic',
    project_id: 'p1', campaign_id: null, brief: '', week: { 0: [{ placements: ['instagram_feed'], format: 'image' }] }, overrides: {},
  };
  const ctx = { campaign: null, catalog };
  const codes = (plan: BatchPlan, c = ctx) => planProblems(plan, c).map((p) => p.code);
  it('accepts a complete organic plan', () => {
    expect(planProblems(base, ctx)).toEqual([]);
  });
  it('needs a name, a valid time and a range of three months at most', () => {
    expect(codes({ ...base, name: ' ', time: '' })).toEqual(['NAME_REQUIRED', 'TIME_REQUIRED']);
    expect(codes({ ...base, ends_on: '2026-10-01' })).toEqual(['DATE_RANGE_REQUIRED']);
    expect(codes({ ...base, ends_on: '2027-03-01' })).toEqual(['RANGE_TOO_LONG']);
    expect(codes({ ...base, week: {} })).toEqual(['EMPTY_PLAN']);
  });
  it('needs a campaign of the same project for paid posts', () => {
    expect(codes({ ...base, purpose: 'paid' })).toEqual(['CAMPAIGN_REQUIRED']);
    const campaign = { project_id: 'p2', placements: ['instagram_feed'] };
    expect(codes({ ...base, purpose: 'both', campaign_id: 'c1' }, { ...ctx, campaign })).toEqual(['PROJECT_CAMPAIGN_MISMATCH']);
    expect(codes({ ...base, purpose: 'both', campaign_id: 'c1', project_id: 'p2' }, { ...ctx, campaign })).toEqual([]);
  });
  it('points at the weekly post once, and at a changed date by its date', () => {
    const campaign = { project_id: 'p1', placements: ['instagram_feed'] };
    const plan = { ...base, purpose: 'paid' as const, campaign_id: 'c1',
      week: { 0: [{ placements: ['instagram_feed'], format: 'image' as const }, { placements: ['instagram_story'], format: 'image' as const }] }, overrides: { '2026-11-03': [{ placements: [] }] } };
    expect(planProblems(plan, { ...ctx, campaign })).toEqual([
      { code: 'PLACEMENT_NOT_IN_CAMPAIGN', where: { weekday: 0, n: 2 }, detail: 'instagram_story' },
      { code: 'PLACEMENTS_REQUIRED', where: { day: '2026-11-03', n: 1 } },
    ]);
  });
  it('checks each post format against its placements', () => {
    const reel = { ...base, week: { 2: [{ placements: ['instagram_reels'], format: 'image' as const }, { placements: ['instagram_reels'], format: 'video' as const }] } };
    expect(planProblems(reel, ctx)).toEqual([{ code: 'FORMAT_NOT_ALLOWED', detail: 'image (video)', where: { weekday: 2, n: 1 } }]);
    const carousel = { ...base, week: { 0: [{ placements: ['instagram_feed', 'x_post'], format: 'carousel' as const, slides: 6 }] } };
    expect(planProblems(carousel, ctx)).toEqual([{ code: 'SLIDES_REQUIRED', detail: '2-4', where: { weekday: 0, n: 1 } }]);
    expect(codes({ ...base, week: { 0: [{ placements: ['instagram_feed'], time: '25:00' }] } })).toEqual(['TIME_REQUIRED', 'FORMAT_REQUIRED']);
  });
});
