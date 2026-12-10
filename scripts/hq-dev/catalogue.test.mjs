// The HQ screen catalogue matches the access check's page list.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildCatalogue, parseCustomPages } from './catalogue.mjs';
import { parsePageGrants } from '../product/check-access.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

describe('HQ screen catalogue', () => {
  it('lists every PAGE_GRANTS page and tab once, with a workspace the development space knows', () => {
    const catalogue = buildCatalogue(root);
    const grants = parsePageGrants(readFileSync(`${root}src/lib/access/pages.ts`, 'utf8'));
    for (const key of grants.keys()) expect(catalogue.some((screen) => screen.key === key), key).toBe(true);
    expect(new Set(catalogue.map((screen) => screen.key)).size).toBe(catalogue.length);
    for (const screen of catalogue) {
      expect(screen.key).toMatch(/^[a-z][a-z0-9_]{0,79}$/);
      expect(['page', 'tab']).toContain(screen.kind);
      if (screen.route) expect(screen.route).toMatch(/^\/[^:*]*$/);
    }
    const pm = catalogue.find((screen) => screen.key === 'pm_agreements');
    expect(pm).toMatchObject({ workspace: 'property', route: '/property-management/agreements' });
  });

  it('reads custom page rows with their names', () => {
    const rows = parseCustomPages(`[\n  {\n    id: 'demo_page',\n    route: '/demo',\n    label_ar: 'تجربة',\n    label_en: "Demo's page",\n    hidden_from_sidebar: true,\n  },\n]`);
    expect(rows.get('demo_page')).toEqual({ route: '/demo', labelAr: 'تجربة', labelEn: "Demo's page", hidden: true });
  });
});
