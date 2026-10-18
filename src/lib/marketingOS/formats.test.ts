import { describe, expect, it } from 'vitest';
import { allowedFormats, fitsPlacement, formatProblem, maxSlides, needsCaption, normalizeSpec, requiredFiles, resolveFormat } from './formats';
import type { Placement } from './planning';

const p = (key: string, aspect: string, formats: Placement['formats'], shows_caption = true, max_slides: number | null = null, min_width = 1080): Placement => ({
  key, platform: key.split('_')[0]!, name_en: key, name_ar: key, width: 1440, height: 1800, aspect, sort: 0, min_width, tolerance: 0.01,
  media: formats!.includes('video') && formats!.length === 1 ? ['video'] : ['image', 'video'], formats, shows_caption, max_slides,
});
const catalog = [
  p('instagram_feed', '4:5', ['image', 'carousel', 'video'], true, 10),
  p('instagram_story', '9:16', ['image', 'video'], false),
  p('instagram_reels', '9:16', ['video']),
  p('snapchat_story', '9:16', ['image', 'video'], false, null, 720),
  p('x_post', '16:9', ['image', 'carousel', 'video'], true, 4, 1200),
];

describe('allowedFormats', () => {
  it('keeps only the formats every placement accepts', () => {
    expect(allowedFormats(['instagram_feed'], catalog)).toEqual(['image', 'carousel', 'video']);
    expect(allowedFormats(['instagram_feed', 'instagram_story'], catalog)).toEqual(['image', 'video']);
    expect(allowedFormats(['instagram_feed', 'instagram_reels'], catalog)).toEqual(['video']);
    expect(allowedFormats([], catalog)).toEqual([]);
  });
});

describe('resolveFormat and normalizeSpec', () => {
  it('sets the only format, keeps a valid choice and replaces an invalid one', () => {
    expect(resolveFormat(['instagram_reels'], catalog)).toBe('video');
    expect(resolveFormat(['instagram_feed'], catalog, 'carousel')).toBe('carousel');
    expect(resolveFormat(['instagram_feed', 'instagram_story'], catalog, 'carousel')).toBe('image');
  });
  it('gives a carousel slides within the tightest limit and drops them otherwise', () => {
    expect(normalizeSpec({ placements: ['instagram_feed'], format: 'carousel' }, catalog)).toEqual({ placements: ['instagram_feed'], format: 'carousel', slides: 3 });
    expect(normalizeSpec({ placements: ['instagram_feed', 'x_post'], format: 'carousel', slides: 8 }, catalog).slides).toBe(4);
    expect(normalizeSpec({ placements: ['instagram_feed', 'instagram_reels'], format: 'carousel', slides: 3 }, catalog)).toEqual({ placements: ['instagram_feed', 'instagram_reels'], format: 'video' });
    expect(maxSlides(['instagram_feed', 'x_post'], catalog)).toBe(4);
  });
});

describe('formatProblem', () => {
  it('names what the database would refuse', () => {
    expect(formatProblem(['instagram_feed', 'instagram_reels'], catalog, 'image')).toEqual({ code: 'FORMAT_NOT_ALLOWED', detail: 'image (video)' });
    expect(formatProblem(['instagram_feed'], catalog, 'carousel', 11)).toEqual({ code: 'SLIDES_REQUIRED', detail: '2-10' });
    expect(formatProblem(['instagram_feed'], catalog, undefined)).toEqual({ code: 'FORMAT_REQUIRED', detail: 'image/carousel/video' });
    expect(formatProblem(['instagram_feed'], catalog, 'carousel', 5)).toBeNull();
  });
});

describe('needsCaption', () => {
  it('needs a caption when any placement shows one', () => {
    expect(needsCaption(['instagram_story', 'snapchat_story'], catalog)).toBe(false);
    expect(needsCaption(['instagram_story', 'instagram_feed'], catalog)).toBe(true);
    expect(needsCaption([], catalog)).toBe(true);
  });
});

describe('requiredFiles', () => {
  it('asks for the format media, and the slide count per shape for a carousel', () => {
    const files = requiredFiles(['instagram_feed', 'x_post'], catalog, 'carousel', 3);
    expect(files.map((f) => [f.aspect, f.media, f.count])).toEqual([['4:5', ['image'], 3], ['16:9', ['image'], 3]]);
    expect(requiredFiles(['instagram_story'], catalog, 'video')[0]).toMatchObject({ media: ['video'], count: 1 });
  });
  it('matches a file to a placement shape', () => {
    expect(fitsPlacement(1080, 1920, catalog[1]!)).toBe(true);
    expect(fitsPlacement(1080, 1350, catalog[1]!)).toBe(false);
  });
});
