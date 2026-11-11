import { EDITIONS, MODULES, editionModules, type EditionKey, type ModuleKey } from './manifest';

function testEdition(): EditionKey {
  const requested = typeof process === 'undefined' ? undefined : process.env.APP_TEST_EDITION;
  const edition = requested || 'developers';
  if (!(edition in EDITIONS)) throw new Error(`Unknown APP_TEST_EDITION: ${edition}`);
  return edition as EditionKey;
}

export function entitlementSet(edition: EditionKey): Set<ModuleKey> {
  const entitled = new Set(editionModules(edition));
  for (const module of MODULES) if (module.alwaysOn) entitled.add(module.key);
  return entitled;
}

export function forEachEdition(fn: (edition: EditionKey, entitled: ReadonlySet<ModuleKey>) => void): void {
  const edition = testEdition();
  fn(edition, entitlementSet(edition));
}
