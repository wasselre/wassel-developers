/**
 * The placements a campaign allows, as keys of the placement catalogue
 * (app_placements, read with loadPlacements). Paid content may only use its
 * campaign's placements (mk_validate_placements), so the campaign form offers
 * the catalogue's own keys and names, never a hand-written list.
 */
import type { Placement } from './planning';

/** campaign_create prepares a Meta campaign, so the form offers Instagram and Facebook placements. */
export const CAMPAIGN_PLATFORMS: readonly string[] = ['instagram', 'facebook'];

/**
 * Keys the campaign form once sent that the catalogue never had, with the
 * catalogue key each meant. The database maps them too
 * (app_private.mk_placement_keys, migration 20261128160000).
 */
export const RETIRED_PLACEMENT_KEYS: Readonly<Record<string, string>> = { instagram_stories: 'instagram_story' };

/** Text keys only, each retired key as its catalogue key, repeats dropped, order kept. */
export function canonicalPlacements(keys: unknown): string[] {
  if (!Array.isArray(keys)) return [];
  const out: string[] = [];
  for (const key of keys) {
    if (typeof key !== 'string') continue;
    const canonical = RETIRED_PLACEMENT_KEYS[key] ?? key;
    if (!out.includes(canonical)) out.push(canonical);
  }
  return out;
}

/**
 * The ticks the campaign form shows, in catalogue order: the campaign
 * platforms' placements, plus any other catalogue placement already chosen so
 * nothing chosen is hidden.
 */
export function campaignPlacementOptions(catalog: readonly Placement[], chosen: readonly string[] = []): Placement[] {
  return catalog.filter((p) => CAMPAIGN_PLATFORMS.includes(p.platform) || chosen.includes(p.key))
    .sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key));
}

export const placementName = (p: Placement, ar: boolean) => (ar ? p.name_ar : p.name_en);

/** Instagram and Facebook reels take a video only. */
export const videoOnly = (p: Placement) => p.media.length > 0 && p.media.every((m) => m === 'video');

/** Tick or untick one placement, keeping the others in their order. */
export function togglePlacement(chosen: readonly string[], key: string, on: boolean): string[] {
  const rest = chosen.filter((k) => k !== key);
  return on ? [...rest, key] : rest;
}
