/**
 * Settings pages carried over from Wassel's own CRM that this product does not run (owner's
 * Settings review, 2026-11-03). Each is closed for everyone, system owners included, so neither
 * its Settings card nor its address opens it. Its permissions stay in the catalogue and a role
 * that holds one keeps it, but Roles no longer offers them. The pages' code stays: bringing one
 * back is deleting its line here.
 */
const RETIRED = new Map<string, readonly string[]>([
  // Its review panel fails with a permission error, and its rename tool rewrites internal names
  // across the company, which the closed Model Builder no longer allows either.
  ['settings_translations', ['translations.manage']],
  // Its map does not load here, and the Project Finder it feeds is hidden. geo.manage stays
  // offered: it also decides who edits cities and districts.
  ['settings_geo_zones', []],
  // The page only says the tool has been retired.
  ['settings_content_intelligence', ['content_intelligence.view']],
]);

/** A retired page stays shut for everyone, system owners included. */
export function pageRetired(pageId: string): boolean {
  return RETIRED.has(pageId);
}

/**
 * Permissions whose feature was removed. They stay in the catalogue and a role that holds one keeps
 * it, but they open nothing, so Roles no longer offers them.
 */
const RETIRED_KEYS = new Set<string>([
  // Wassel does not approve its clients' ads (owner, 13 November 2026): the ad review queue is gone.
  'ads.review',
]);

/** A permission that opens only retired pages opens nothing, so Roles does not offer it. A role that holds one keeps it. */
export function keyRetired(key: string): boolean {
  return RETIRED_KEYS.has(key) || [...RETIRED.values()].some((keys) => keys.includes(key));
}
