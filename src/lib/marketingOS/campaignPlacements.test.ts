import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { campaignPlacementOptions, canonicalPlacements, placementName, RETIRED_PLACEMENT_KEYS, togglePlacement, videoOnly } from './campaignPlacements';
import type { Placement } from './planning';

// The catalogue exactly as the migration chain seeds it (later migrations change sizes and formats, never keys).
function seededCatalog(): Placement[] {
  const sql = readFileSync('supabase/migrations/20261008140000_content_planning.sql', 'utf8');
  const insert = sql.slice(sql.indexOf('INSERT INTO public.app_placements'), sql.indexOf(';', sql.indexOf('INSERT INTO public.app_placements')));
  const rows = [...insert.matchAll(/\('([a-z_]+)','([a-z]+)','([^']+)','([^']+)',(\d+),(\d+),'([^']+)',ARRAY\[([^\]]+)\],(\d+)\)/g)];
  return rows.map(([, key, platform, name_en, name_ar, width, height, aspect, media, sort]) => ({
    key: key!, platform: platform!, name_en: name_en!, name_ar: name_ar!, width: Number(width), height: Number(height), aspect: aspect!,
    media: media!.split(',').map((m) => m.replace(/'/g, '').trim()), sort: Number(sort),
  }));
}

describe('campaign placements', () => {
  const catalog = seededCatalog();

  it('reads the seeded catalogue', () => {
    expect(catalog.map((p) => p.key)).toContain('instagram_story');
    expect(catalog.map((p) => p.key)).not.toContain('instagram_stories');
    expect(catalog).toHaveLength(11);
  });

  it('offers the catalogue keys of Instagram and Facebook, in catalogue order', () => {
    expect(campaignPlacementOptions(catalog).map((p) => p.key))
      .toEqual(['instagram_feed', 'instagram_story', 'instagram_reels', 'facebook_feed', 'facebook_story', 'facebook_reels']);
  });

  it('keeps an already chosen placement of another platform visible', () => {
    expect(campaignPlacementOptions(catalog, ['tiktok_feed']).map((p) => p.key)).toContain('tiktok_feed');
    expect(campaignPlacementOptions(catalog, ['tiktok_feed'])).toHaveLength(7);
  });

  it('names each placement from the catalogue in either language, never from its key', () => {
    const story = catalog.find((p) => p.key === 'instagram_story')!;
    expect(placementName(story, false)).toBe('Instagram story');
    expect(placementName(story, true)).toBe('ستوري إنستغرام');
    for (const p of campaignPlacementOptions(catalog)) {
      expect(placementName(p, false)).not.toContain('_');
      expect(placementName(p, true)).not.toContain('_');
    }
  });

  it('marks reels as video only, and stories and feeds as taking images', () => {
    const only = campaignPlacementOptions(catalog).filter(videoOnly).map((p) => p.key);
    expect(only).toEqual(['instagram_reels', 'facebook_reels']);
  });

  it('turns the retired key into the catalogue key, drops repeats and anything that is not text', () => {
    expect(RETIRED_PLACEMENT_KEYS.instagram_stories).toBe('instagram_story');
    expect(canonicalPlacements(['facebook_feed', 'instagram_stories', 'instagram_story', 7, null, 'facebook_feed']))
      .toEqual(['facebook_feed', 'instagram_story']);
    expect(canonicalPlacements('instagram_feed')).toEqual([]);
    expect(canonicalPlacements(undefined)).toEqual([]);
    for (const key of Object.values(RETIRED_PLACEMENT_KEYS)) expect(catalog.some((p) => p.key === key)).toBe(true);
  });

  it('ticks and unticks one placement without moving the others', () => {
    expect(togglePlacement(['instagram_feed'], 'instagram_story', true)).toEqual(['instagram_feed', 'instagram_story']);
    expect(togglePlacement(['instagram_feed', 'instagram_story'], 'instagram_story', true)).toEqual(['instagram_feed', 'instagram_story']);
    expect(togglePlacement(['instagram_feed', 'instagram_story', 'facebook_feed'], 'instagram_story', false)).toEqual(['instagram_feed', 'facebook_feed']);
  });
});
