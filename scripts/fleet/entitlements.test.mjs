import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { main as entitlementsMain } from './entitlements.mjs';
import { formatDefaultsTable, main as defaultsReportMain } from './defaults-report.mjs';
import {
  EDITIONS_CONFIG,
  MODULES_CONFIG,
  applyEditionDefaults as onboardingEditionDefaults,
  applyEditionToCompany,
  applyEditionToNewCompany,
  computeEditionChanges,
  computeEditionPlan,
  editionFromArgs,
  entitlementSetSql,
  formatEditionDiff,
  grantAddonPlan,
  normalizePaidUntil,
  parseEntitlementArgs,
  planEditionApply,
  readEntitlementRows,
} from './lib/entitlements.mjs';
import {
  DEFAULT_KEYS,
  applyEditionDefaults,
  buildDefaultsDrift,
  defaultsEqual,
  readEditionDefaultValues,
  resolveEditionCatalog,
  resolveEditionDefaults,
} from './lib/editionDefaults.mjs';
import {
  TEST_SLUG_FALLBACK,
  branchFor,
  isTestSlug,
  testSlugs,
  testSlugsPresent,
} from './lib/testCompanies.mjs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const salesCatalog = readJson('../../config/sales-catalog.json');
const editionsJson = readJson('../../config/editions.json');
const nonTestSlug = Object.values(readJson('../../fleet/companies.json').companies ?? {}).find((entry) => entry.slug !== TEST_SLUG_FALLBACK)?.slug ?? 'customer';
const company = (slug, extra = {}) => ({ slug, ref: `fake-${slug}-1`, ...extra });
const registryOf = (companies) => ({ companies: Object.fromEntries(companies.map((entry) => [entry.slug, entry])) });
const withoutReadOnly = (sql) => sql.replace(/^SET LOCAL transaction_read_only = on;\n/, '');

function entitlementRows(edition = 'developers', source = 'edition') {
  const included = new Set(EDITIONS_CONFIG.editions[edition].modules);
  return MODULES_CONFIG.modules.map((module) => ({
    key: module.key,
    always_on: module.alwaysOn,
    entitled: included.has(module.key),
    source,
    paid_until: null,
    on: included.has(module.key),
  }));
}

function defaultsRunner({ present = true, inserted = [{ id: true }], stages = salesCatalog.stages } = {}) {
  const statements = [];
  const runSql = async (sql) => {
    statements.push(sql);
    if (sql.includes("to_regclass('public.app_sales_policy')")) return [{ present }];
    if (sql.startsWith('INSERT INTO public.app_sales_policy')) return inserted;
    if (sql.includes("SELECT catalog->'stages'")) return stages === null ? [] : [{ stages }];
    throw new Error(`Unexpected fake SQL: ${sql}`);
  };
  return { statements, runSql };
}

function companyRunner({
  rows = entitlementRows('developers', 'grandfathered'),
  edition = null,
  editionTable = true,
  setterPresent = true,
  salesPresent = true,
  inserted = [{ id: true }],
} = {}) {
  const calls = [];
  const runSql = async (sql) => {
    calls.push(sql);
    const statement = withoutReadOnly(sql);
    if (statement.startsWith('SELECT m.key')) return rows;
    if (statement.includes("to_regclass('public.app_company_edition')")) return [{ present: editionTable }];
    if (statement.startsWith('SELECT edition FROM public.app_company_edition')) return edition ? [{ edition }] : [];
    if (statement.includes("to_regprocedure('app_private.edition_set(text,text)')")) return [{ present: setterPresent }];
    if (statement.includes("to_regclass('public.app_sales_policy')")) return [{ present: salesPresent }];
    if (statement.startsWith('INSERT INTO public.app_sales_policy')) return inserted;
    if (statement.includes('app_private.entitlement_set') || statement.includes('app_private.edition_set')) return [];
    throw new Error(`Unexpected fake SQL: ${statement}`);
  };
  return { calls, runSql };
}

function driftRow(report, edition, key = 'salesStages') {
  return report.rows.find((row) => row.edition === edition && row.key === key);
}

describe('entitlement arguments and validation', () => {
  it('parses show, set, and edition options, including a paid-until timestamp', () => {
    expect(parseEntitlementArgs(['show', '--slug', 'test'])).toMatchObject({ command: 'show', slug: 'test' });
    expect(parseEntitlementArgs([
      'set', '--slug', 'test', '--module', 'hr', '--on', '--source', 'trial',
      '--paid-until', '2027-01-01T00:00:00Z', '--reason', 'One month trial',
    ])).toMatchObject({ module: 'hr', entitled: true, source: 'trial', paidUntil: '2027-01-01T00:00:00.000Z' });
    expect(parseEntitlementArgs(['set', '--slug', 'test', '--module', 'hr', '--off', '--reason', 'Not sold']).source).toBe('addon');
    expect(parseEntitlementArgs([
      'apply-edition', '--slug', 'new-co', '--allow-company', 'new-co', '--edition', 'marketers', '--new-company', '--reason', 'Onboarding',
    ])).toMatchObject({ edition: 'marketers', newCompany: true, replaceGrandfathered: true });
    expect(parseEntitlementArgs([
      'apply-edition', '--slug', 'test', '--edition', 'marketers', '--change-edition', '--drop-addons', '--reason', 'Change',
    ])).toMatchObject({ changeEdition: true, dropAddons: true });
    expect(parseEntitlementArgs(['show', '--slug', 'other', '--allow-company', 'other']).slug).toBe('other');
  });

  it('rejects unknown modules, editions, sources, dates, and conflicting flags', () => {
    const cases = [
      ['set', '--slug', 'test', '--module', 'unknown', '--on', '--reason', 'Bad module'],
      ['set', '--slug', 'test', '--module', 'hr', '--on', '--off', '--reason', 'Both'],
      ['set', '--slug', 'test', '--module', 'hr', '--reason', 'Neither'],
      ['set', '--slug', 'test', '--module', 'hr', '--on', '--source', 'grandfathered', '--reason', 'Bad source'],
      ['set', '--slug', 'test', '--module', 'hr', '--on', '--paid-until', 'tomorrow', '--reason', 'Bad date'],
      ['set', '--slug', 'test', '--module', 'hr', '--on', '--paid-until', '2026-02-30', '--reason', 'Bad date'],
      ['apply-edition', '--slug', 'test', '--edition', 'ultimate', '--reason', 'Bad edition'],
      ['apply-edition', '--slug', 'test', '--reason', 'Edition missing'],
      ['diff', '--slug', 'test', '--edition', 'developers', '--dry-run'],
      ['diff', '--slug', 'test', '--edition', 'developers', '--replace-grandfathered'],
      ['apply-edition', '--slug', 'test', '--edition', 'marketers', '--new-company', '--change-edition', '--reason', 'Conflict'],
      ['show', '--slug', 'test', '--slug', 'test'],
      ['show', '--slug', 'test', 'extra'],
    ];
    for (const args of cases) expect(() => parseEntitlementArgs(args), args.join(' ')).toThrow();
  });

  it('requires a reason and always guards non-test companies, including onboarding', () => {
    expect(() => parseEntitlementArgs(['set', '--slug', 'test', '--module', 'hr', '--off', '--reason', ' '])).toThrow(/reason/);
    expect(() => parseEntitlementArgs(['show', '--slug', 'customer'])).toThrow(/--allow-company customer/);
    expect(() => parseEntitlementArgs(['show', '--slug', 'customer', '--allow-company', 'other'])).toThrow(/same --slug/);
    expect(() => parseEntitlementArgs([
      'apply-edition', '--slug', nonTestSlug, '--edition', 'developers', '--new-company', '--reason', 'Onboarding',
    ])).toThrow(new RegExp(`--allow-company ${nonTestSlug}`));
    expect(() => editionFromArgs([])).toThrow(/developers\|marketers/);
    expect(() => editionFromArgs(['--edition'])).toThrow(/developers\|marketers/);
    expect(editionFromArgs(['--edition', 'marketers'])).toBe('marketers');
  });

  it('normalizes valid ISO values and protects always-on modules before SQL is sent', () => {
    expect(normalizePaidUntil(null)).toBeNull();
    expect(normalizePaidUntil('2026-12-01')).toBe('2026-12-01T00:00:00.000Z');
    expect(() => entitlementSetSql({ module: 'core', entitled: false, source: 'edition', paidUntil: null }, 'Invalid')).toThrow(/always on/);
    expect(() => entitlementSetSql({ module: 'hr', source: 'edition', paidUntil: null }, 'Missing flag')).toThrow(/--on or --off/);
    expect(() => normalizePaidUntil('2026-99-99')).toThrow(/ISO/);
  });
});

describe('edition entitlement planning and application', () => {
  it('turns exactly the edition modules on and every other module off', () => {
    for (const edition of ['developers', 'marketers']) {
      const changes = computeEditionChanges({ rows: entitlementRows(edition, 'grandfathered'), edition, replaceGrandfathered: true });
      expect(changes).toHaveLength(MODULES_CONFIG.modules.length);
      expect(new Set(changes.filter((change) => change.entitled).map((change) => change.module))).toEqual(new Set(EDITIONS_CONFIG.editions[edition].modules));
      expect(changes.every((change) => change.source === 'edition' && change.paidUntil === null)).toBe(true);
    }
  });

  it('refuses grandfathered rows by default and allows an explicit replacement', () => {
    const rows = entitlementRows('developers', 'grandfathered');
    expect(() => computeEditionChanges({ rows, edition: 'developers' })).toThrow(/--replace-grandfathered/);
    expect(computeEditionChanges({ rows, edition: 'developers', replaceGrandfathered: true })).toHaveLength(26);
  });

  it('keeps paid add-ons, trials and custom rows unless drop-addons is explicit', async () => {
    const rows = entitlementRows('developers');
    Object.assign(rows.find((row) => row.key === 'hr'), {
      entitled: true, source: 'addon', paid_until: '2026-12-11T00:00:00Z', on: true,
    });
    Object.assign(rows.find((row) => row.key === 'website'), { source: 'trial', paid_until: '2027-01-01T00:00:00Z' });
    Object.assign(rows.find((row) => row.key === 'calling'), { source: 'custom' });
    const plan = computeEditionPlan({ rows, edition: 'developers' });
    expect(plan.kept.map((row) => row.module)).toEqual(['website', 'hr', 'calling']);
    expect(plan.kept.find((row) => row.module === 'hr')).toMatchObject({ entitled: true, source: 'addon', paidUntil: '2026-12-11T00:00:00.000Z' });
    expect(plan.changes.some((change) => ['hr', 'website', 'calling'].includes(change.module))).toBe(false);
    expect(formatEditionDiff(plan)).toContain('kept');
    expect(formatEditionDiff(plan)).toContain('2026-12-11T00:00:00.000Z');
    const dropped = computeEditionPlan({ rows, edition: 'developers', dropAddons: true });
    expect(dropped.kept).toEqual([]);
    expect(dropped.changes.find((change) => change.module === 'hr')).toMatchObject({ entitled: false, source: 'edition', paidUntil: null });
    const writes = [];
    await applyEditionToCompany({
      runSql: async (sql) => { if (sql.startsWith('SELECT m.key')) return rows; writes.push(sql); return []; },
      edition: 'developers', reason: 'Reapply without cancelling purchases',
    });
    expect(writes.join('\n')).not.toContain("entitlement_set('hr'");
  });

  it('is idempotent, clears stale edition paid-until values, and rejects a mismatched catalogue', () => {
    const rows = entitlementRows();
    expect(computeEditionChanges({ rows, edition: 'developers' })).toEqual([]);
    rows.find((row) => row.key === 'hr').paid_until = '2027-01-01T00:00:00Z';
    const [change] = computeEditionChanges({ rows, edition: 'developers' });
    expect(change).toMatchObject({ module: 'hr', entitled: false, paidUntil: null, current: { paidUntil: '2027-01-01T00:00:00.000Z' } });
    expect(() => computeEditionChanges({ rows: rows.slice(1), edition: 'developers' })).toThrow(/catalogue differs/);
    expect(() => computeEditionChanges({ rows: [...rows, rows[0]], edition: 'developers' })).toThrow(/catalogue differs/);
  });

  it('checks the edition still includes every always-on module', () => {
    const editionsConfig = structuredClone(EDITIONS_CONFIG);
    editionsConfig.editions.developers.modules = editionsConfig.editions.developers.modules.filter((key) => key !== 'core');
    expect(() => computeEditionChanges({ rows: entitlementRows(), edition: 'developers', editionsConfig })).toThrow(/core is always on/);
  });

  it('makes dry-run read-only and escapes every SQL string value', async () => {
    const calls = [];
    const plan = await planEditionApply({
      runSql: async (sql) => { calls.push(sql); return entitlementRows(); },
      edition: 'developers', reason: ' Review ', dryRun: true,
    });
    expect(plan).toMatchObject({ reason: 'Review', changes: [], kept: [], sql: '' });
    expect(calls).toHaveLength(1);
    const sql = entitlementSetSql({ module: 'hr', entitled: true, source: 'custom', paidUntil: null }, "Owner's exception");
    expect(sql).toContain("app_private.entitlement_set('hr', true, 'custom', NULL, 'Owner''s exception')");
    expect(sql).not.toContain('UPDATE ');
  });

  it('keeps the compatibility application idempotent without new-company strictness', async () => {
    let rows = entitlementRows('developers', 'grandfathered');
    const calls = [];
    const runSql = async (sql) => {
      calls.push(sql);
      if (sql.startsWith('SELECT m.key')) return rows;
      rows = entitlementRows('developers');
      return [];
    };
    expect(await applyEditionToCompany({ runSql, edition: 'developers', reason: 'New company' })).toMatch(/Applied developers edition: 26/);
    expect(calls).toHaveLength(2);
    expect(calls[1].match(/app_private\.entitlement_set\(/g)).toHaveLength(26);
    expect(await applyEditionToCompany({ runSql, edition: 'developers', reason: 'New company' })).toMatch(/no entitlement changes/);
    expect(calls).toHaveLength(3);
  });
});

describe('add-on grants', () => {
  it('plans every operations pack module with the period end and order reference', () => {
    expect(editionsJson.packs).toEqual({ operations: ['procurement', 'finance', 'legal'] });
    const calls = grantAddonPlan({ pack: 'operations', paidUntil: '2026-12-11', reference: "Order O'47" });
    expect(calls).toHaveLength(3);
    for (const [index, module] of ['procurement', 'finance', 'legal'].entries()) {
      expect(calls[index]).toContain(`entitlement_set('${module}', true, 'addon', '2026-12-11T00:00:00.000Z'::timestamptz`);
      expect(calls[index]).toContain("Add-on order: Order O''47");
      expect(calls[index]).toContain('paid_until IS NULL OR paid_until >=');
    }
    expect(grantAddonPlan({ module: 'hr', paidUntil: '2026-12-11', reference: 'HR-1' })).toHaveLength(1);
    expect(() => grantAddonPlan({ module: 'hr', pack: 'operations', paidUntil: '2026-12-11', reference: 'Bad' })).toThrow(/exactly one/);
    expect(() => grantAddonPlan({ pack: 'unknown', paidUntil: '2026-12-11', reference: 'Bad' })).toThrow(/Unknown add-on pack/);
    expect(() => grantAddonPlan({ module: 'hr', paidUntil: '2026-12-11', reference: ' ' })).toThrow(/reference/);
    expect(() => grantAddonPlan({ module: 'hr', reference: 'Missing period' })).toThrow(/period end/);
  });

  it('renews only forward on PGlite and never shortens an existing paid period', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE SCHEMA app_private;
        CREATE TABLE public.app_entitlements(module text PRIMARY KEY, entitled boolean NOT NULL, source text NOT NULL, paid_until timestamptz, note text NOT NULL);
        CREATE FUNCTION app_private.entitlement_set(text, boolean, text, timestamptz, text) RETURNS void LANGUAGE sql AS $$
          INSERT INTO public.app_entitlements VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (module) DO UPDATE SET entitled = EXCLUDED.entitled, source = EXCLUDED.source,
            paid_until = EXCLUDED.paid_until, note = EXCLUDED.note
        $$;
      `);
      const [initial] = grantAddonPlan({ module: 'hr', paidUntil: '2026-12-11', reference: 'Initial' });
      const [older] = grantAddonPlan({ module: 'hr', paidUntil: '2026-12-10', reference: 'Older renewal' });
      const [newer] = grantAddonPlan({ module: 'hr', paidUntil: '2026-12-12', reference: 'Later renewal' });
      await db.exec(initial);
      await db.exec(older);
      let rows = await db.query("SELECT paid_until, note FROM public.app_entitlements WHERE module = 'hr'");
      expect(rows.rows[0].paid_until.toISOString()).toBe('2026-12-11T00:00:00.000Z');
      expect(rows.rows[0].note).toContain('Initial');
      await db.exec(newer);
      rows = await db.query("SELECT paid_until, note FROM public.app_entitlements WHERE module = 'hr'");
      expect(rows.rows[0].paid_until.toISOString()).toBe('2026-12-12T00:00:00.000Z');
      expect(rows.rows[0].note).toContain('Later renewal');
    } finally {
      await db.close();
    }
  });
});

describe('new-company onboarding', () => {
  it('applies entitlements, the full sales catalogue and edition metadata in one entry point', async () => {
    const fake = companyRunner();
    const detail = await applyEditionToNewCompany({ runSql: fake.runSql, edition: 'marketers', reason: 'Onboarding' });
    const entitlementWrite = fake.calls.findIndex((sql) => sql.includes('app_private.entitlement_set'));
    const salesInsert = fake.calls.findIndex((sql) => sql.startsWith('INSERT INTO public.app_sales_policy'));
    const editionWrite = fake.calls.findIndex((sql) => sql.startsWith('SELECT app_private.edition_set'));
    expect(entitlementWrite).toBeGreaterThan(-1);
    expect(salesInsert).toBeGreaterThan(entitlementWrite);
    expect(editionWrite).toBeGreaterThan(salesInsert);
    expect(fake.calls[salesInsert]).toContain('موعد زيارة');
    expect(fake.calls[salesInsert]).toContain('Viewing booked');
    expect(fake.calls[salesInsert]).toContain('followup_types');
    expect(fake.calls[editionWrite]).toContain("edition_set('marketers', 'Onboarding')");
    expect(detail).toContain('Recorded company edition marketers');
  });

  it('refuses non-grandfathered rows, an existing database edition, or a registry edition', async () => {
    const nonNew = companyRunner({ rows: entitlementRows('developers') });
    await expect(applyEditionToNewCompany({ runSql: nonNew.runSql, edition: 'developers', reason: 'Onboarding' })).rejects.toThrow(/every entitlement row to be grandfathered/);
    expect(nonNew.calls).toHaveLength(1);
    const existing = companyRunner({ edition: 'developers' });
    await expect(applyEditionToNewCompany({ runSql: existing.runSql, edition: 'developers', reason: 'Onboarding' })).rejects.toThrow(/app_company_edition to have no row/);
    expect(existing.calls.some((sql) => sql.includes('entitlement_set('))).toBe(false);
    const registry = companyRunner();
    await expect(applyEditionToNewCompany({ runSql: registry.runSql, edition: 'developers', reason: 'Onboarding', registryEntry: company('new-co', { edition: 'developers' }) })).rejects.toThrow(/no edition in the registry/);
    expect(registry.calls).toHaveLength(0);
  });

  it('allows an absent edition table and keeps dry-run probes free of writes', async () => {
    const fake = companyRunner({ editionTable: false });
    let planned;
    const detail = await applyEditionToNewCompany({
      runSql: fake.runSql, edition: 'developers', reason: 'Onboarding', dryRun: true,
      onPlan: (plan) => { planned = plan; },
    });
    expect(fake.calls.every((sql) => withoutReadOnly(sql).startsWith('SELECT'))).toBe(true);
    expect(fake.calls.some((sql) => sql.includes('app_private.entitlement_set('))).toBe(false);
    expect(planned.statements.some((sql) => sql.startsWith('INSERT INTO public.app_sales_policy'))).toBe(true);
    expect(planned.statements.some((sql) => sql.includes('app_private.edition_set'))).toBe(true);
    expect(detail).toContain('Would record company edition developers');
  });
});

describe('entitlement CLI with fake company SQL', () => {
  it('shows the requested table through a read-only transaction', async () => {
    const calls = [];
    const output = [];
    await entitlementsMain(['show', '--slug', 'test'], {
      companies: () => [company('test')],
      runForCompany: () => async (sql) => { calls.push(sql); return entitlementRows(); },
      log: (line) => output.push(line),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^SET LOCAL transaction_read_only = on;/);
    expect(output.join('\n')).toContain('paid_until');
    expect(output.join('\n')).toContain('sales_developer');
  });

  it('prints current to new value on set dry-run with one read and no writes', async () => {
    const args = ['set', '--slug', 'test', '--module', 'hr', '--on', '--reason', 'Trial'];
    const output = [];
    const calls = [];
    await entitlementsMain([...args, '--dry-run'], {
      companies: () => [company('test')],
      runForCompany: () => async (sql) => { calls.push(sql); return entitlementRows(); },
      log: (line) => output.push(line),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^SET LOCAL transaction_read_only = on;/);
    expect(output.join('\n')).toContain('hr off / edition / — → on / addon / —');
    expect(output.join('\n')).toContain("entitlement_set('hr', true, 'addon'");
    await entitlementsMain(args, {
      companies: () => [company('test')],
      runForCompany: () => async (sql) => { calls.push(sql); return []; },
      log: () => {},
    });
    expect(calls).toHaveLength(2);
    expect(withoutReadOnly(calls[1])).toContain('entitlement_set');
  });

  it('diffs grandfathered rows without replacement authorization and never writes', async () => {
    const fake = companyRunner();
    const output = [];
    await entitlementsMain(['diff', '--slug', 'test', '--edition', 'developers'], {
      companies: () => [company('test')], runForCompany: () => fake.runSql, log: (line) => output.push(line),
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatch(/^SET LOCAL transaction_read_only = on;/);
    expect(output.join('\n')).toContain('grandfathered');
    expect(output.join('\n')).toContain('26 entitlement changes');
  });

  it('lists kept add-ons in diff and apply dry-run output', async () => {
    const rows = entitlementRows('developers');
    Object.assign(rows.find((row) => row.key === 'hr'), { source: 'addon', entitled: true, paid_until: '2026-12-11' });
    const output = [];
    const fake = companyRunner({ rows });
    const options = { companies: () => [company('test')], runForCompany: () => fake.runSql, log: (line) => output.push(line) };
    await entitlementsMain(['diff', '--slug', 'test', '--edition', 'developers'], options);
    await entitlementsMain(['apply-edition', '--slug', 'test', '--edition', 'developers', '--dry-run', '--reason', 'Review'], options);
    expect(output.join('\n')).toContain('hr');
    expect(output.join('\n')).toContain('kept');
    expect(output.join('\n')).toContain('2026-12-11');
    expect(fake.calls.every((sql) => !sql.includes('app_private.entitlement_set('))).toBe(true);
  });

  it('refuses non-test onboarding without allow-company before reading the registry', async () => {
    let lookups = 0;
    await expect(entitlementsMain(['apply-edition', '--slug', nonTestSlug, '--edition', 'developers', '--new-company', '--reason', 'Onboarding'], {
      companies: () => { lookups += 1; return [company(nonTestSlug)]; },
      runForCompany: () => async () => { throw new Error('Must not connect'); }, log: () => {},
    })).rejects.toThrow(new RegExp(`--allow-company ${nonTestSlug}`));
    expect(lookups).toBe(0);
  });

  it('refuses an allowed non-test onboarding when its rows are not new', async () => {
    const fake = companyRunner({ rows: entitlementRows('developers') });
    await expect(entitlementsMain(['apply-edition', '--slug', nonTestSlug, '--allow-company', nonTestSlug, '--edition', 'developers', '--new-company', '--reason', 'Onboarding'], {
      companies: () => [company(nonTestSlug)], runForCompany: () => fake.runSql, log: () => {},
    })).rejects.toThrow(/every entitlement row to be grandfathered/);
    expect(fake.calls.some((sql) => sql.includes('app_private.entitlement_set('))).toBe(false);
  });

  it('allows an explicitly allowed genuinely new company through the unified path', async () => {
    const fake = companyRunner();
    const output = [];
    await entitlementsMain(['apply-edition', '--slug', 'new-co', '--allow-company', 'new-co', '--edition', 'marketers', '--new-company', '--reason', 'Onboarding'], {
      companies: () => [company('new-co')], runForCompany: () => fake.runSql, log: (line) => output.push(line),
    });
    expect(fake.calls.some((sql) => sql.includes('app_private.entitlement_set('))).toBe(true);
    expect(fake.calls.some((sql) => sql.startsWith('INSERT INTO public.app_sales_policy'))).toBe(true);
    expect(fake.calls.some((sql) => sql.includes("edition_set('marketers'"))).toBe(true);
    expect(output.join('\n')).toContain('Recorded company edition marketers');
  });

  it('refuses a different registry or database edition unless change-edition is given', async () => {
    for (const entry of [company('test', { edition: 'developers' }), company('test')]) {
      const fake = companyRunner({ rows: entitlementRows('marketers'), edition: 'developers' });
      await expect(entitlementsMain(['apply-edition', '--slug', 'test', '--edition', 'marketers', '--reason', 'Change'], {
        companies: () => [entry], runForCompany: () => fake.runSql, log: () => {},
      })).rejects.toThrow(/--change-edition/);
      expect(fake.calls.some((sql) => sql.includes('app_private.entitlement_set('))).toBe(false);
    }
    const changed = companyRunner({ rows: entitlementRows('marketers'), edition: 'developers' });
    await entitlementsMain(['apply-edition', '--slug', 'test', '--edition', 'marketers', '--change-edition', '--reason', 'Approved change'], {
      companies: () => [company('test', { edition: 'developers' })], runForCompany: () => changed.runSql, log: () => {},
    });
    expect(changed.calls.some((sql) => sql.includes("edition_set('marketers', 'Approved change')"))).toBe(true);
  });

  it('exits 1 on a CLI failure before any database lookup', () => {
    const result = spawnSync(process.execPath, ['scripts/fleet/entitlements.mjs', 'set', '--slug', 'test'], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--reason');
  });
});

describe('test company registry selection', () => {
  it('preserves the legacy test slug when no entry has a ring', () => {
    const registry = registryOf([company('test'), company('other')]);
    expect(TEST_SLUG_FALLBACK).toBe('test');
    expect(testSlugs(registry)).toEqual(['test']);
    expect(testSlugsPresent(registry)).toEqual(['test']);
    expect(testSlugsPresent(registryOf([company('test')]))).toEqual(['test']);
    expect(testSlugsPresent(registryOf([company('other')]))).toEqual([]);
    expect(branchFor('test', registry)).toBe('main');
    expect(branchFor('other', registry)).toBe('release');
  });

  it('uses every test-ring company and never creates a fallback when rings exist', () => {
    const registry = registryOf([
      company('test', { ring: 'test' }),
      company('test-mkt', { ring: 'test', edition: 'marketers' }),
      company('early', { ring: 'early' }),
      company('customer', { ring: 'rest' }),
    ]);
    expect(testSlugs(registry)).toEqual(['test', 'test-mkt']);
    expect(testSlugsPresent(registry)).toEqual(['test', 'test-mkt']);
    expect(isTestSlug('test-mkt', registry)).toBe(true);
    expect(branchFor('test-mkt', registry)).toBe('main');
    expect(branchFor('early', registry)).toBe('release');
    expect(testSlugs(registryOf([company('early', { ring: 'early' })]))).toEqual([]);
  });
});

describe('edition defaults', () => {
  it('contains only salesStages and resolves Developers from the entire source catalogue', () => {
    expect(DEFAULT_KEYS).toEqual(['salesStages']);
    for (const edition of ['developers', 'marketers']) {
      expect(Object.keys(editionsJson.editions[edition].defaults)).toEqual(['salesStages']);
    }
    expect(editionsJson.editions.developers.defaults.salesStages).toEqual({ salesCatalog: 'config/sales-catalog.json' });
    expect(resolveEditionDefaults('developers').salesStages).toEqual(salesCatalog.stages);
    expect(resolveEditionCatalog('developers')).toEqual(salesCatalog);
    expect(resolveEditionCatalog('developers')).not.toBe(salesCatalog);
  });

  it('overrides marketer labels and order while preserving every value and catalogue section', () => {
    const resolved = resolveEditionCatalog('marketers');
    expect(resolved.stages.slice(0, 7).map((stage) => stage.value)).toEqual(['جديد', 'مهتم', 'موعد زيارة', 'زيارة', 'طلب حجز', 'مغلق ناجح', 'خاسر']);
    expect(resolved.stages.slice(0, 7).map((stage) => stage.label_en)).toEqual(['New lead', 'Contacted', 'Viewing booked', 'Viewing done', 'Offer', 'Won', 'Lost']);
    expect(new Set(resolved.stages.map((stage) => stage.value))).toEqual(new Set(salesCatalog.stages.map((stage) => stage.value)));
    expect(resolved.followup_types).toEqual(salesCatalog.followup_types);
    expect(resolved.followup_types.length).toBeGreaterThan(0);
    for (const section of ['milestones', 'sequences', 'appointment', 'reservation', 'financing']) {
      expect(resolved[section]).toEqual(salesCatalog[section]);
    }
    for (const source of salesCatalog.stages) {
      const stage = resolved.stages.find((entry) => entry.value === source.value);
      expect(stage.followup_types).toEqual(source.followup_types);
      expect(stage.color).toBe(source.color);
    }
    const closedValues = salesCatalog.stages.filter((stage) => !(stage.followup_types?.length) && !stage.is_suspended).map((stage) => stage.value);
    for (const value of closedValues) expect(resolved.stages.some((stage) => stage.value === value)).toBe(true);
    for (const value of ['غير مؤهل', 'خاسر', 'يريد إيجار']) {
      expect(resolved.stages.find((stage) => stage.value === value).is_suspended).not.toBe(true);
    }
    for (const value of ['حجز', 'تمويل', 'الإفراغ']) {
      expect(resolved.stages.find((stage) => stage.value === value).is_suspended).toBe(true);
    }
    expect(resolved.stages.some((stage) => stage.value === 'طلب غير مجاب')).toBe(true);
  });

  it('rejects attempts to override stage values or follow-up types', () => {
    const invalid = structuredClone(EDITIONS_CONFIG);
    invalid.editions.marketers.defaults.salesStages.overrides['جديد'].value = 'new_lead';
    expect(() => resolveEditionCatalog('marketers', { editionsConfig: invalid })).toThrow(/only labels, order and is_suspended/);
    const invalidFollowups = structuredClone(EDITIONS_CONFIG);
    invalidFollowups.editions.marketers.defaults.salesStages.overrides['جديد'].followup_types = [];
    expect(() => resolveEditionCatalog('marketers', { editionsConfig: invalidFollowups })).toThrow(/only labels, order and is_suspended/);
  });

  it('inserts sales settings only when absent and skips nothing else', async () => {
    const fake = defaultsRunner();
    const result = await applyEditionDefaults({ runSql: fake.runSql, edition: 'marketers' });
    expect(result).toMatchObject({ applied: ['salesStages'], unchanged: [], planned: [], skipped: [] });
    expect(fake.statements).toHaveLength(2);
    expect(fake.statements[1]).toContain('WHERE NOT EXISTS');
    expect(fake.statements[1]).not.toContain('UPDATE ');
    expect(result.detail).toBe('marketers defaults: inserted salesStages; skipped none.');
    expect(onboardingEditionDefaults).toBe(applyEditionDefaults);
  });

  it('does not write during dry-run and never updates an existing company row', async () => {
    const dry = defaultsRunner();
    const planned = await applyEditionDefaults({ runSql: dry.runSql, edition: 'developers', dryRun: true });
    expect(planned).toMatchObject({ applied: [], planned: ['salesStages'] });
    expect(dry.statements).toHaveLength(1);
    expect(planned.statements[0]).toContain('INSERT INTO public.app_sales_policy');
    const existing = defaultsRunner({ inserted: [] });
    const unchanged = await applyEditionDefaults({ runSql: existing.runSql, edition: 'developers' });
    expect(unchanged).toMatchObject({ applied: [], unchanged: ['salesStages'] });
    expect(existing.statements.join('\n')).not.toContain('UPDATE ');
  });

  it('inserts the complete catalogue on PGlite without replacing a customized row', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
      await db.exec('CREATE TABLE public.app_sales_policy(id boolean PRIMARY KEY CHECK(id), config jsonb NOT NULL, catalog jsonb NOT NULL)');
      const planned = await applyEditionDefaults({ runSql: defaultsRunner().runSql, edition: 'marketers', dryRun: true });
      await db.exec(planned.statements[0]);
      const inserted = await db.query('SELECT catalog FROM public.app_sales_policy WHERE id = true');
      expect(inserted.rows[0].catalog).toEqual(resolveEditionCatalog('marketers'));
      await db.exec(`UPDATE public.app_sales_policy SET catalog = '{"stages":[{"value":"custom"}]}'::jsonb`);
      await db.exec(planned.statements[0]);
      const preserved = await db.query("SELECT catalog->'stages' AS stages FROM public.app_sales_policy WHERE id = true");
      expect(preserved.rows[0].stages).toEqual([{ value: 'custom' }]);
    } finally {
      await db.close();
    }
  });

  it('skips sales stages when the table is absent and returns the reason', async () => {
    const fake = defaultsRunner({ present: false });
    const result = await applyEditionDefaults({ runSql: fake.runSql, edition: 'developers' });
    expect(result.skipped).toEqual(DEFAULT_KEYS);
    expect(Object.keys(result.skippedReasons)).toEqual(DEFAULT_KEYS);
    expect(fake.statements).toHaveLength(1);
    expect(result.detail).toContain('no compatible settings rows');
  });

  it('reads the settings row and treats a missing row as unavailable', async () => {
    const read = await readEditionDefaultValues({ runSql: defaultsRunner().runSql });
    expect(read.values).toEqual({ salesStages: salesCatalog.stages });
    expect(read.skipped).toEqual([]);
    const missing = await readEditionDefaultValues({ runSql: defaultsRunner({ stages: null }).runSql });
    expect(missing.values).toEqual({});
    expect(missing.skipped).toEqual(DEFAULT_KEYS);
  });
});

describe('edition-default drift', () => {
  it('works with one known company and reports an unknown edition instead of assuming Developers', () => {
    const known = buildDefaultsDrift({
      registry: registryOf([company('test', { edition: 'developers' })]),
      snapshots: [{ slug: 'test', values: { salesStages: salesCatalog.stages } }],
    });
    expect(known.rows).toHaveLength(2);
    expect(driftRow(known, 'developers')).toMatchObject({ companies: 1, read: 1, changed: 0, percentage: 0, flagged: false });
    expect(driftRow(known, 'marketers')).toMatchObject({ companies: 0, percentage: null, flagged: false });
    const unknown = buildDefaultsDrift({
      registry: registryOf([company('test')]),
      snapshots: [{ slug: 'test', values: { salesStages: salesCatalog.stages } }],
    });
    expect(unknown.rows).toHaveLength(3);
    expect(driftRow(unknown, 'developers')).toMatchObject({ companies: 0 });
    expect(driftRow(unknown, 'unknown')).toMatchObject({ companies: 1, read: 1, changed: null, percentage: null, flagged: false });
    const missing = buildDefaultsDrift({ registry: registryOf([company('test', { edition: 'developers' })]), snapshots: [{ slug: 'test', values: {} }] });
    expect(driftRow(missing, 'developers')).toMatchObject({ read: 0, unavailable: 1, changed: 0, percentage: 0 });
  });

  it('uses a database snapshot edition ahead of the registry edition', () => {
    const report = buildDefaultsDrift({
      registry: registryOf([company('test', { edition: 'developers' })]),
      snapshots: [{ slug: 'test', edition: 'marketers', values: resolveEditionDefaults('marketers') }],
    });
    expect(driftRow(report, 'developers')).toMatchObject({ companies: 0 });
    expect(driftRow(report, 'marketers')).toMatchObject({ companies: 1, read: 1, changed: 0 });
  });

  it('flags only strictly more than half of an edition, including unread companies in the denominator', () => {
    const companies = ['one', 'two', 'three', 'four'].map((slug) => company(slug, { edition: 'developers' }));
    const changed = [{ value: 'custom', label_en: 'Custom', label_ar: 'مخصص' }];
    const snapshots = companies.map((entry, index) => ({ slug: entry.slug, values: index < 2 ? { salesStages: changed } : {} }));
    const half = buildDefaultsDrift({ registry: registryOf(companies), snapshots });
    expect(driftRow(half, 'developers')).toMatchObject({ companies: 4, read: 2, changed: 2, percentage: 50, flagged: false });
    snapshots[2].values.salesStages = changed;
    const most = buildDefaultsDrift({ registry: registryOf(companies), snapshots });
    expect(driftRow(most, 'developers')).toMatchObject({ changed: 3, percentage: 75, flagged: true, changedCompanies: ['one', 'two', 'three'] });
    expect(formatDefaultsTable(most)).toContain('CHANGED BY MOST');
  });

  it('reports one error per company rather than one per default key', () => {
    const report = buildDefaultsDrift({
      registry: registryOf([company('test', { edition: 'developers' })]),
      snapshots: [{ slug: 'test', error: 'Read failed' }],
    });
    expect(report.errors).toEqual([{ slug: 'test', edition: 'developers', error: 'Read failed' }]);
    expect(driftRow(report, 'developers')).toMatchObject({ read: 0, unavailable: 0, errors: 1, changed: 0 });
  });

  it('ignores object key order but respects array order', () => {
    expect(defaultsEqual({ first: 1, second: { b: 2, a: 1 } }, { second: { a: 1, b: 2 }, first: 1 })).toBe(true);
    expect(defaultsEqual(['sales', 'marketing'], ['marketing', 'sales'])).toBe(false);
  });

  it('prints table and JSON using only read-only queries and the database edition', async () => {
    const reportRunner = (edition = 'developers') => async (sql) => {
      expect(sql).toMatch(/^SET LOCAL transaction_read_only = on;/);
      if (sql.includes("to_regclass('public.app_company_edition')")) return [{ present: true }];
      if (sql.includes('SELECT edition FROM public.app_company_edition')) return edition ? [{ edition }] : [];
      if (sql.includes("to_regclass('public.app_sales_policy')")) return [{ present: true }];
      if (sql.includes("SELECT catalog->'stages'")) return [{ stages: salesCatalog.stages }];
      throw new Error(`Unexpected report SQL: ${sql}`);
    };
    const output = [];
    const table = await defaultsReportMain([], {
      companies: () => [company('test', { edition: 'marketers' })],
      runForCompany: () => reportRunner('developers'),
      log: (line) => output.push(line),
    });
    expect(table).toBe(0);
    expect(output[0]).toContain('developers');
    expect(formatDefaultsTable(buildDefaultsDrift({ registry: registryOf([]), snapshots: [] }))).toContain('developers');
    const jsonOutput = [];
    const json = await defaultsReportMain(['--json'], {
      companies: () => [company('test')], runForCompany: () => reportRunner(null), log: (line) => jsonOutput.push(line),
    });
    expect(json).toBe(0);
    const report = JSON.parse(jsonOutput.join('\n'));
    expect(report.rows).toHaveLength(3);
    expect(driftRow(report, 'unknown')).toMatchObject({ companies: 1, read: 1 });
  });

  it('returns status 1 for a read failure without hiding the successful report rows', async () => {
    const output = [];
    const status = await defaultsReportMain(['--json'], {
      companies: () => [company('test', { edition: 'developers' })],
      runForCompany: () => async () => { throw new Error('Read failed'); },
      log: (line) => output.push(line),
    });
    expect(status).toBe(1);
    const report = JSON.parse(output.join('\n'));
    expect(report.errors).toHaveLength(1);
    expect(report.rows).toHaveLength(2);
  });
});
