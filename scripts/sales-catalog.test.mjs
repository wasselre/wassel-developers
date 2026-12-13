// The sales catalog has one meaning in four places: config.ts (the screens), config/sales-catalog.json (the starting
// setup), the migrations (what every company gets) and the defaults report that compares them. These checks fail when
// any of them falls behind, and run the two Sales database journeys that nothing else runs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSalesCatalog, catalogText, STORED_STAGE_COLORS } from './generate-sales-catalog.mjs';
import { unlistedCatalogMigrations, writesCatalog } from './lib/sales-catalog-chain.mjs';

describe('the sales catalog', () => {
  it('config/sales-catalog.json is what config.ts generates (node scripts/generate-sales-catalog.mjs)', async () => {
    expect(readFileSync('config/sales-catalog.json', 'utf8').replace(/\r\n/g, '\n')).toBe(catalogText(await buildSalesCatalog()));
  });

  it('keeps the stored colours for existing stages only', async () => {
    const stages = (await buildSalesCatalog()).stages.map((stage) => stage.value);
    for (const value of Object.keys(STORED_STAGE_COLORS)) expect(stages).toContain(value);
  });

  it('every later migration that writes the catalog is replayed by the Sales checks (scripts/lib/sales-catalog-chain.mjs)', () => {
    expect(unlistedCatalogMigrations()).toEqual([]);
  });

  it('knows every way a migration can write the catalog', () => {
    for (const sql of [
      'UPDATE public.app_sales_policy SET catalog = edited WHERE id;',
      'update app_sales_policy set config = c, catalog = edited where id;',
      'UPDATE public.app_sales_policy p SET catalog = jsonb_set(p.catalog, a, b) WHERE p.id;',
      'UPDATE app_sales_policy AS p\n  SET catalog = x.catalog FROM x;',
      'UPDATE ONLY public.app_sales_policy SET catalog = edited;',
      'INSERT INTO public.app_sales_policy (id, catalog) VALUES (true, c);',
    ]) expect(writesCatalog(sql), sql).toBe(true);
    for (const sql of [
      'UPDATE public.app_sales_policy SET config = c WHERE id;',
      'UPDATE public.app_sales_policy p SET config = c WHERE p.id;',
      'SELECT catalog FROM public.app_sales_policy WHERE id;',
      'INSERT INTO public.app_sales_policy_versions(catalog, saved_by, note) VALUES (c, NULL, n);',
    ]) expect(writesCatalog(sql), sql).toBe(false);
  });
});

const run = (script, done) => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 580_000 });
  expect(result.stdout + result.stderr).toMatch(done);
  expect(result.status).toBe(0);
};

describe('the Sales database journeys (PGlite, real migrations, synthetic data)', () => {
  it('the sales journey, and the migrations end at config/sales-catalog.json', () => {
    run('scripts/test-journey-database.mjs', /\d+ sales journey database checks passed/);
  }, 600_000);

  it('the monitoring board and reports', () => {
    run('scripts/test-level-zero-report-database.mjs', /\d+ Level Zero phase 5 checks passed/);
  }, 600_000);
});
