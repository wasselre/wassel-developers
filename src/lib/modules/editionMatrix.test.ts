import { describe, expect, it } from 'vitest';
import { MODULES, moduleByKey, moduleForPage, type ModuleKey } from './manifest';
import { entitlementSet, forEachEdition } from './editionMatrix';

// TODO: Run scripts/test-entitlements-database.mjs in this matrix when the entitlements database suite lands.
function pageOpen(pageId: string, entitled: ReadonlySet<ModuleKey>): boolean {
  const key = moduleForPage(pageId);
  if (!key) return false;
  return moduleByKey(key)?.alwaysOn === true || entitled.has(key);
}

forEachEdition((edition, entitled) => {
  describe(`edition matrix: ${edition}`, () => {
    it('includes core and technical', () => {
      expect(entitled.has('core')).toBe(true);
      expect(entitled.has('technical')).toBe(true);
      expect(entitled).toEqual(entitlementSet(edition));
    });

    it('opens every core and technical page from the manifest derivation', () => {
      const pages = MODULES.filter((module) => module.key === 'core' || module.key === 'technical')
        .flatMap((module) => module.pages);
      expect(pages.length).toBeGreaterThan(0);
      for (const page of pages) expect(pageOpen(page, entitled), `${edition}: ${page}`).toBe(true);
    });

    it('keeps add-ons and the other edition’s sales module out of the starting set', () => {
      expect(entitled.has('website')).toBe(false);
      expect(entitled.has('recovery')).toBe(false);
      expect(entitled.has(edition === 'developers' ? 'sales_marketer' : 'sales_developer')).toBe(false);
    });
  });
});
