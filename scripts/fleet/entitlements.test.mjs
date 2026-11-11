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
  computeEditionChanges,
  editionFromArgs,
  entitlementSetSql,
  normalizePaidUntil,
  parseEntitlementArgs,
  planEditionApply,
  readEntitlementRows,
} from './lib/entitlements.mjs';
import {
  CHECKLIST_FORMAT,
  DEFAULT_KEYS,
  applyEditionDefaults,
  buildDefaultsDrift,
  defaultsEqual,
  readEditionDefaultValues,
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
const company = (slug, extra = {}) => ({ slug, ref: `fake-${slug}-1`, ...extra });
const registryOf = (companies) => ({ companies: Object.fromEntries(companies.map((entry) => [entry.slug, entry])) });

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

function driftRow(report, edition, key) {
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
      'apply-edition', '--slug', 'new-co', '--edition', 'marketers', '--new-company', '--reason', 'Onboarding',
    ])).toMatchObject({ edition: 'marketers', newCompany: true, replaceGrandfathered: true });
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
      ['show', '--slug', 'test', '--slug', 'test'],
      ['show', '--slug', 'test', 'extra'],
    ];
    for (const args of cases) expect(() => parseEntitlementArgs(args), args.join(' ')).toThrow();
  });

  it('requires a reason and guards every non-test company unless explicitly allowed', () => {
    expect(() => parseEntitlementArgs(['set', '--slug', 'test', '--module', 'hr', '--off', '--reason', ' '])).toThrow(/reason/);
    expect(() => parseEntitlementArgs(['show', '--slug', 'customer'])).toThrow(/--allow-company customer/);
    expect(() => parseEntitlementArgs(['show', '--slug', 'customer', '--allow-company', 'other'])).toThrow(/same --slug/);
    expect(() => editionFromArgs([])).toThrow(/developers\|marketers/);
    expect(() => editionFromArgs(['--edition'])).toThrow(/developers\|marketers/);
    expect(() => parseEntitlementArgs(['apply-edition', '--slug', 'test', '--edition'])).toThrow(/developers\|marketers/);
    expect(() => editionFromArgs(['--edition', 'other'])).toThrow(/developers\|marketers/);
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

  it('is idempotent, clears stale paid-until values, and rejects a mismatched catalogue', () => {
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
    expect(plan).toMatchObject({ reason: 'Review', changes: [], sql: '' });
    expect(calls).toHaveLength(1);
    const sql = entitlementSetSql({ module: 'hr', entitled: true, source: 'custom', paidUntil: null }, "Owner's exception");
    expect(sql).toContain("app_private.entitlement_set('hr', true, 'custom', NULL, 'Owner''s exception')");
    expect(sql).not.toContain('UPDATE ');
  });

  it('replaces a new company seed in one write, then leaves an applied edition unchanged', async () => {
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
    expect(output.join('\n')).toContain('module');
    expect(output.join('\n')).toContain('paid_until');
    expect(output.join('\n')).toContain('sales_developer');
  });

  it('prints a set dry-run without calling SQL and sends a real set once', async () => {
    const args = ['set', '--slug', 'test', '--module', 'hr', '--on', '--reason', 'Trial'];
    const output = [];
    await entitlementsMain([...args, '--dry-run'], {
      companies: () => [company('test')],
      runForCompany: () => async () => { throw new Error('Dry-run sent SQL'); },
      log: (line) => output.push(line),
    });
    expect(output.join('\n')).toContain("entitlement_set('hr', true, 'addon'");
    const calls = [];
    await entitlementsMain(args, {
      companies: () => [company('test')],
      runForCompany: () => async (sql) => { calls.push(sql); return []; },
      log: () => {},
    });
    expect(calls).toHaveLength(1);
  });

  it('diffs without writing and prints all planned edition calls on dry-run', async () => {
    const calls = [];
    const output = [];
    const options = {
      companies: () => [company('test')],
      runForCompany: () => async (sql) => { calls.push(sql); return entitlementRows('developers', 'grandfathered'); },
      log: (line) => output.push(line),
    };
    await expect(entitlementsMain(['diff', '--slug', 'test', '--edition', 'developers'], options)).rejects.toThrow(/--replace-grandfathered/);
    await entitlementsMain(['apply-edition', '--slug', 'test', '--edition', 'developers', '--replace-grandfathered', '--reason', 'Review', '--dry-run'], options);
    expect(calls).toHaveLength(2);
    expect(calls.every((sql) => sql.startsWith('SET LOCAL transaction_read_only = on;') || sql.startsWith('SELECT m.key'))).toBe(true);
    expect(output.join('\n')).toContain('26 planned calls');
  });

  it('allows onboarding for a non-test slug and applies defaults after entitlements', async () => {
    const calls = [];
    await entitlementsMain(['apply-edition', '--slug', 'new-co', '--edition', 'marketers', '--new-company', '--reason', 'Onboarding'], {
      companies: () => [company('new-co')],
      runForCompany: () => async (sql) => {
        calls.push(sql);
        if (sql.startsWith('SELECT m.key')) return entitlementRows('developers', 'grandfathered');
        if (sql.includes('to_regclass')) return [{ present: true }];
        if (sql.startsWith('INSERT INTO public.app_sales_policy')) return [{ id: true }];
        return [];
      },
      log: () => {},
    });
    expect(calls[1]).toContain('app_private.entitlement_set');
    expect(calls[2]).toContain('to_regclass');
    expect(calls[3]).toContain('INSERT INTO public.app_sales_policy');
    expect(calls[3]).toContain('viewing_booked');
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
  it('resolves developer stages by reference and validates every module list', () => {
    expect(editionsJson.editions.developers.defaults.salesStages).toEqual({ salesCatalog: 'config/sales-catalog.json' });
    const defaults = resolveEditionDefaults('developers');
    expect(defaults.salesStages).toEqual(salesCatalog.stages);
    expect(defaults.salesStages).not.toBe(salesCatalog.stages);
    expect(defaults.assistantPersona).toBe('developer-sales');
    expect(CHECKLIST_FORMAT).toContain('module-keys');
    expect(CHECKLIST_FORMAT).toContain('src/lib/setup');
    for (const edition of ['developers', 'marketers']) {
      const value = resolveEditionDefaults(edition);
      expect(value.menuOrder).toHaveLength(MODULES_CONFIG.modules.length);
      expect(new Set(value.menuOrder)).toEqual(new Set(MODULES_CONFIG.modules.map((module) => module.key)));
      expect(value.checklist.every((key) => MODULES_CONFIG.modules.some((module) => module.key === key))).toBe(true);
    }
    const invalid = structuredClone(EDITIONS_CONFIG);
    invalid.editions.developers.defaults.menuOrder[0] = 'unknown';
    expect(() => resolveEditionDefaults('developers', { editionsConfig: invalid })).toThrow(/unique module keys/);
  });

  it('defines the seven marketer stages in order with Arabic and English labels', () => {
    const stages = resolveEditionDefaults('marketers').salesStages;
    expect(stages.map((stage) => stage.value)).toEqual(['new_lead', 'contacted', 'viewing_booked', 'viewing_done', 'offer', 'won', 'lost']);
    expect(stages.map((stage) => stage.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const stage of stages) {
      expect(stage.label_en).toBeTruthy();
      expect(stage.label_ar).toBeTruthy();
      expect(stage).toHaveProperty('color');
      expect(stage).toHaveProperty('followup_types');
    }
    expect(resolveEditionDefaults('marketers').assistantPersona).toBe('marketer-sales');
  });

  it('inserts sales settings only when absent and skips unsupported settings', async () => {
    const fake = defaultsRunner();
    const result = await applyEditionDefaults({ runSql: fake.runSql, edition: 'marketers' });
    expect(result).toMatchObject({ applied: ['salesStages'], unchanged: [], planned: [], skipped: ['menuOrder', 'assistantPersona', 'checklist'] });
    expect(fake.statements).toHaveLength(2);
    expect(fake.statements[1]).toContain('WHERE NOT EXISTS');
    expect(fake.statements[1]).not.toContain('UPDATE ');
    expect(result.detail).toBe('marketers defaults: inserted salesStages; skipped menuOrder, assistantPersona, checklist.');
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

  it('executes the insert on PGlite without replacing a customized row', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
      await db.exec('CREATE TABLE public.app_sales_policy(id boolean PRIMARY KEY CHECK(id), config jsonb NOT NULL, catalog jsonb NOT NULL)');
      const planned = await applyEditionDefaults({ runSql: defaultsRunner().runSql, edition: 'marketers', dryRun: true });
      await db.exec(planned.statements[0]);
      const inserted = await db.query("SELECT catalog->'stages' AS stages FROM public.app_sales_policy WHERE id = true");
      expect(inserted.rows[0].stages).toEqual(resolveEditionDefaults('marketers').salesStages);
      await db.exec(`UPDATE public.app_sales_policy SET catalog = '{"stages":[{"value":"custom"}]}'::jsonb`);
      await db.exec(planned.statements[0]);
      const preserved = await db.query("SELECT catalog->'stages' AS stages FROM public.app_sales_policy WHERE id = true");
      expect(preserved.rows[0].stages).toEqual([{ value: 'custom' }]);
    } finally {
      await db.close();
    }
  });

  it('skips sales stages when the table is absent and returns all skipped reasons', async () => {
    const fake = defaultsRunner({ present: false });
    const result = await applyEditionDefaults({ runSql: fake.runSql, edition: 'developers' });
    expect(result.skipped).toEqual(DEFAULT_KEYS);
    expect(Object.keys(result.skippedReasons)).toEqual(DEFAULT_KEYS);
    expect(fake.statements).toHaveLength(1);
    expect(result.detail).toContain('no compatible settings rows');
  });

  it('reads only settings with a real row and treats a missing row as unavailable', async () => {
    const fake = defaultsRunner();
    const read = await readEditionDefaultValues({ runSql: fake.runSql, edition: 'developers' });
    expect(read.values).toEqual({ salesStages: salesCatalog.stages });
    expect(read.skipped).toEqual(['menuOrder', 'assistantPersona', 'checklist']);
    const missing = await readEditionDefaultValues({ runSql: defaultsRunner({ stages: null }).runSql, edition: 'developers' });
    expect(missing.values).toEqual({});
    expect(missing.skipped).toEqual(DEFAULT_KEYS);
  });
});

describe('edition-default drift', () => {
  it('works with one registered company and does not count unavailable settings as unchanged', () => {
    const registry = registryOf([company('test')]);
    const unchanged = buildDefaultsDrift({ registry, snapshots: [{ slug: 'test', values: { salesStages: salesCatalog.stages } }] });
    expect(unchanged.rows).toHaveLength(8);
    expect(driftRow(unchanged, 'developers', 'salesStages')).toMatchObject({ companies: 1, read: 1, changed: 0, percentage: 0, flagged: false });
    expect(driftRow(unchanged, 'developers', 'menuOrder')).toMatchObject({ companies: 1, read: 0, unavailable: 1, changed: 0 });
    expect(driftRow(unchanged, 'marketers', 'salesStages')).toMatchObject({ companies: 0, percentage: null, flagged: false });
    const missing = buildDefaultsDrift({ registry, snapshots: [{ slug: 'test', values: {} }] });
    expect(driftRow(missing, 'developers', 'salesStages')).toMatchObject({ read: 0, unavailable: 1, changed: 0, percentage: 0 });
  });

  it('flags only strictly more than half of an edition, including unread companies in the denominator', () => {
    const companies = ['one', 'two', 'three', 'four'].map((slug) => company(slug));
    const changed = [{ value: 'custom', label_en: 'Custom', label_ar: 'مخصص' }];
    const snapshots = companies.map((entry, index) => ({ slug: entry.slug, values: index < 2 ? { salesStages: changed } : {} }));
    const half = buildDefaultsDrift({ registry: registryOf(companies), snapshots });
    expect(driftRow(half, 'developers', 'salesStages')).toMatchObject({ companies: 4, read: 2, changed: 2, percentage: 50, flagged: false });
    snapshots[2].values.salesStages = changed;
    const most = buildDefaultsDrift({ registry: registryOf(companies), snapshots });
    expect(driftRow(most, 'developers', 'salesStages')).toMatchObject({ changed: 3, percentage: 75, flagged: true, changedCompanies: ['one', 'two', 'three'] });
    expect(formatDefaultsTable(most)).toContain('CHANGED BY MOST');
  });

  it('reports one error per company rather than one per default key', () => {
    const report = buildDefaultsDrift({ registry: registryOf([company('test')]), snapshots: [{ slug: 'test', error: 'Read failed' }] });
    expect(report.errors).toEqual([{ slug: 'test', edition: 'developers', error: 'Read failed' }]);
    for (const key of DEFAULT_KEYS) expect(driftRow(report, 'developers', key)).toMatchObject({ read: 0, unavailable: 0, errors: 1, changed: 0 });
  });

  it('ignores object key order but respects array order', () => {
    expect(defaultsEqual({ first: 1, second: { b: 2, a: 1 } }, { second: { a: 1, b: 2 }, first: 1 })).toBe(true);
    expect(defaultsEqual(['sales', 'marketing'], ['marketing', 'sales'])).toBe(false);
  });

  it('prints table and JSON reports using only read-only queries', async () => {
    const output = [];
    const table = await defaultsReportMain([], {
      companies: () => [company('test')],
      runForCompany: () => defaultsRunner().runSql,
      log: (line) => output.push(line),
    });
    expect(table).toBe(0);
    expect(output[0]).toContain('unavailable');
    expect(output[0]).toContain('flag');
    expect(formatDefaultsTable(buildDefaultsDrift({ registry: registryOf([]), snapshots: [] }))).toContain('developers');
    const jsonOutput = [];
    const json = await defaultsReportMain(['--json'], {
      companies: () => [company('test')],
      runForCompany: () => async (sql) => {
        expect(sql).toMatch(/^SET LOCAL transaction_read_only = on;/);
        if (sql.includes('to_regclass')) return [{ present: true }];
        return [{ stages: salesCatalog.stages }];
      },
      log: (line) => jsonOutput.push(line),
    });
    expect(json).toBe(0);
    expect(JSON.parse(jsonOutput.join('\n')).rows).toHaveLength(8);
  });

  it('returns status 1 for a read failure without hiding the successful report rows', async () => {
    const output = [];
    const status = await defaultsReportMain(['--json'], {
      companies: () => [company('test')],
      runForCompany: () => async () => { throw new Error('Read failed'); },
      log: (line) => output.push(line),
    });
    expect(status).toBe(1);
    const report = JSON.parse(output.join('\n'));
    expect(report.errors).toHaveLength(1);
    expect(report.rows).toHaveLength(8);
  });
});
