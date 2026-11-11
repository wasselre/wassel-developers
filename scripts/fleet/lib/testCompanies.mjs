export const TEST_SLUG_FALLBACK = 'test';

function entries(registry) {
  return Object.values(registry?.companies ?? {});
}

/** Test-ring companies, or the legacy single test slug when no registry entry has a ring. */
export function testSlugs(registry) {
  const companies = entries(registry);
  if (!companies.some((company) => company.ring !== undefined && company.ring !== null)) return [TEST_SLUG_FALLBACK];
  return companies.filter((company) => company.ring === 'test').map((company) => company.slug);
}

export function testSlugsPresent(registry) {
  const present = new Set(entries(registry).map((company) => company.slug));
  return testSlugs(registry).filter((slug) => present.has(slug));
}

export function isTestSlug(slug, registry) {
  return testSlugs(registry).includes(slug);
}

export function branchFor(slug, registry) {
  return isTestSlug(slug, registry) ? 'main' : 'release';
}
