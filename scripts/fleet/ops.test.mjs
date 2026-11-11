/**
 * Registry, Vault and control release stores with synthetic files and injected fakes only.
 * No test reads a real fleet secrets folder or contacts a provider.
 */
import { PGlite } from '@electric-sql/pglite';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importCompanies, rebuildReleases } from './import-registry.mjs';
import { controlRecords } from './lib/release.mjs';
import { activeCompanies, controlRunner, literal, readRegistry, registrySource, releasable, setCompanyStatus, testSlugs, upsertCompany } from './lib/registry.mjs';
import { readCompanySecrets, readCompanySecretsAsync, writeCompanySecrets, writeCompanySecretsAsync } from './lib/secrets.mjs';

const dirs = [];
const originalCwd = process.cwd();
afterEach(() => {
  process.chdir(originalCwd);
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function temporary() {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-ops-'));
  dirs.push(dir);
  return dir;
}

const ref = 'fakeabcdefghijklmnop1';
const companies = {
  test: { slug: 'test', ref, origin: 'https://test.example.invalid' },
  'test-mkt': { slug: 'test-mkt', ref, origin: 'https://test-mkt.example.invalid', ring: 'test' },
  suspended: { slug: 'suspended', ref, origin: 'https://suspended.example.invalid', status: 'suspended' },
  offboarding: { slug: 'offboarding', ref, origin: 'https://offboarding.example.invalid', status: 'offboarding' },
  removed: { slug: 'removed', ref, origin: 'https://removed.example.invalid', status: 'removed' },
};

function registryFile(value = companies) {
  const file = join(temporary(), 'registry.json');
  writeFileSync(file, `${JSON.stringify({ companies: value }, null, 2)}\n`);
  return file;
}

function sqlArguments(sql) {
  return [...sql.matchAll(/(\$fleet_[a-f0-9]{16}\$)([\s\S]*?)\1/g)].map((match) => match[2]);
}

describe('registry sources', () => {
  it('selects control only explicitly, never merely from its ref', () => {
    expect(registrySource({})).toBe('file');
    expect(registrySource({ FLEET_REGISTRY: 'control' })).toBe('control');
    expect(registrySource({ FLEET_CONTROL_REF: ref })).toBe('file');
    expect(registrySource({ FLEET_CONTROL_REF: ref, FLEET_REGISTRY: 'file' })).toBe('file');
    expect(registrySource({ FLEET_CONTROL_REF: ref, FLEET_REGISTRY: 'control' })).toBe('control');
  });

  it('refuses to use any file-registry company ref as the control project', () => {
    const file = registryFile();
    expect(() => controlRunner({ env: { FLEET_CONTROL_REF: ref }, file }))
      .toThrow(/must not be a company ref/);
    const runner = controlRunner({ env: { FLEET_CONTROL_REF: 'fakeqrstuvwxyzabcdef2' }, file });
    expect(typeof runner).toBe('function');
  });

  it('returns the same order and defaults from file and control, including every test ring slug', async () => {
    const file = registryFile();
    const fromFile = await readRegistry({ source: 'file', file });
    const fromControl = await readRegistry({
      source: 'control', file, run: async () => [{ registry: { companies } }],
    });
    expect(Object.keys(fromControl.companies)).toEqual(Object.keys(fromFile.companies));
    expect(fromControl).toEqual(fromFile);
    expect(fromFile.companies.test).toMatchObject({ ring: 'test', status: 'active', edition: 'developers' });
    expect(fromFile.companies.suspended.ring).toBe('rest');
    expect(testSlugs(fromFile)).toEqual(['test', 'test-mkt']);
    expect(testSlugs({ companies: { other: { slug: 'other' } } })).toEqual([]);
    expect(releasable(fromFile).map((company) => company.slug)).toEqual(['test', 'test-mkt', 'suspended']);
    expect(activeCompanies(fromFile).map((company) => company.slug)).not.toContain('offboarding');
  });

  it('falls back to the file with a warning, or propagates when fallback is off', async () => {
    const file = registryFile();
    const log = [];
    const run = async () => { throw new Error('synthetic offline'); };
    const registry = await readRegistry({ source: 'control', run, file, log: (line) => log.push(line) });
    expect(Object.keys(registry.companies)).toEqual(Object.keys(companies));
    expect(log.join('\n')).toMatch(/WARNING:.*synthetic offline.*registry\.json.*only for status or dry-run/);
    await expect(readRegistry({ source: 'control', run, file, allowFileFallback: false })).rejects.toThrow('synthetic offline');
  });

  it('sorts file upserts, changes status and writes two-space JSON with a trailing newline', async () => {
    const file = registryFile({ zebra: { slug: 'zebra', ref, origin: 'https://zebra.example.invalid' } });
    await upsertCompany({ slug: 'alpha', ref, origin: 'https://alpha.example.invalid' }, { source: 'file', file });
    await setCompanyStatus('zebra', 'suspended', { source: 'file', file });
    const text = readFileSync(file, 'utf8');
    expect(Object.keys(JSON.parse(text).companies)).toEqual(['alpha', 'zebra']);
    expect(JSON.parse(text).companies.zebra.status).toBe('suspended');
    expect(text).toMatch(/\n {2}"companies"/);
    expect(text.endsWith('\n')).toBe(true);
  });

  it('keeps other top-level keys byte-for-byte through upserts and status changes', async () => {
    const file = join(temporary(), 'registry.json');
    const expected = {
      companies: { test: { slug: 'test', ref, origin: 'https://test.example.invalid' } },
      onboarding: { test: { steps: [{ id: 'workspace', done: true }, { id: 'connect', done: false }] } },
      other: 1,
    };
    writeFileSync(file, `${JSON.stringify(expected, null, 2)}\n`);

    await upsertCompany({ slug: 'alpha', ref, origin: 'https://alpha.example.invalid' }, { source: 'file', file });
    expected.companies = {
      alpha: { slug: 'alpha', ref, origin: 'https://alpha.example.invalid', ring: 'rest', status: 'active', edition: 'developers' },
      test: { slug: 'test', ref, origin: 'https://test.example.invalid', ring: 'test', status: 'active', edition: 'developers' },
    };
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(expected, null, 2)}\n`);

    await setCompanyStatus('test', 'suspended', { source: 'file', file });
    expected.companies.test.status = 'suspended';
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(expected, null, 2)}\n`);
  });

  it('keeps unknown company fields when other fields are upserted', async () => {
    const file = registryFile({
      test: { slug: 'test', ref, origin: 'https://test.example.invalid', unknown: { keep: ['this'] } },
    });
    await upsertCompany({ slug: 'test', origin: 'https://changed.example.invalid' }, { source: 'file', file });
    expect(JSON.parse(readFileSync(file, 'utf8')).companies.test).toMatchObject({
      ref,
      origin: 'https://changed.example.invalid',
      unknown: { keep: ['this'] },
    });
  });
});

describe('safe control values', () => {
  it('quotes quotes, dollar signs and backslashes as the same SQL value', async () => {
    const value = 'single \' double " $fleet_fake$ $tag$ C:\\fleet\\new\\';
    const db = new PGlite();
    try {
      const { rows } = await db.query(`SELECT ${literal(value)} AS value`);
      expect(rows[0].value).toBe(value);
    } finally { await db.close(); }
  });

  it('stores release records through a small injected control caller', async () => {
    const saved = new Map();
    const records = controlRecords({ call: async (fn, record) => {
      if (fn === 'release_save') { saved.set(record.id, structuredClone(record)); return null; }
      if (fn === 'release_latest') return [...saved.values()].sort((a, b) => a.id.localeCompare(b.id)).at(-1) ?? null;
      throw new Error(`unexpected ${fn}`);
    } });
    expect(await records.latest()).toBeNull();
    await records.save({ id: '20261101-one', stage: 'paused' });
    await records.save({ id: '20261102-two', stage: 'released' });
    expect(await records.latest()).toEqual({ id: '20261102-two', stage: 'released' });
  });

  it('adds closed to the control release stage check with a forward migration', async () => {
    const db = new PGlite();
    try {
      await db.exec("CREATE TABLE public.fleet_releases(stage text NOT NULL CHECK (stage IN ('released', 'stopped')));");
      await db.exec(readFileSync('control/supabase/migrations/20261112000310_control_release_closed.sql', 'utf8'));
      await db.query('INSERT INTO public.fleet_releases(stage) VALUES ($1)', ['closed']);
      expect((await db.query('SELECT stage FROM public.fleet_releases')).rows).toEqual([{ stage: 'closed' }]);
      await expect(db.query('INSERT INTO public.fleet_releases(stage) VALUES ($1)', ['unknown'])).rejects.toThrow();
    } finally { await db.close(); }
  });
});

describe('control Vault secrets', () => {
  it('keeps the sync API file-only and names the async replacements in control mode', () => {
    expect(() => readCompanySecrets('acme', { source: 'control' })).toThrow(/use readCompanySecretsAsync \/ writeCompanySecretsAsync/);
    expect(() => writeCompanySecrets('acme', {}, { source: 'control' })).toThrow(/use readCompanySecretsAsync \/ writeCompanySecretsAsync/);
  });

  it('writes no file, awaits the merge and drops every Supabase-fetchable key', async () => {
    const cwd = temporary();
    process.chdir(cwd);
    const values = new Map([['company/acme', JSON.stringify({ existing: 'kept', anonKey: 'synthetic-old' })]]);
    const run = async (sql) => {
      const args = sqlArguments(sql);
      if (sql.includes('control_private.secret_get')) return [{ value: values.get(args[0]) ?? null }];
      if (sql.includes('control_private.secret_set')) { values.set(args[0], args[1]); return []; }
      throw new Error('unexpected SQL');
    };
    await writeCompanySecretsAsync('acme', {
      anonKey: 'synthetic-anon', serviceRoleKey: 'synthetic-service', publishableKey: 'synthetic-publishable', secretKey: 'synthetic-secret',
      dbPassword: 'synthetic-password', customValue: 'synthetic-custom',
    }, { source: 'control', run });
    const stored = JSON.parse(values.get('company/acme'));
    expect(stored).toEqual({ existing: 'kept', dbPassword: 'synthetic-password', customValue: 'synthetic-custom' });
    expect(await readCompanySecretsAsync('acme', { source: 'control', run })).toEqual(stored);
    expect(existsSync(join(cwd, '.fleet'))).toBe(false);
  });

  it('redacts every value fragment from a secret_set failure', async () => {
    const fragment = 'synthetic-value-that-must-not-leak';
    const run = async (sql) => {
      if (sql.includes('control_private.secret_get')) return [{ value: null }];
      if (sql.includes('control_private.secret_set')) throw new Error(`synthetic provider failed near ${fragment}`);
      throw new Error('unexpected SQL');
    };
    const failure = await writeCompanySecretsAsync('acme', { customValue: fragment }, { source: 'control', run }).catch((error) => error);
    expect(failure.message).toMatch(/provider detail redacted/);
    expect(failure.message).not.toContain(fragment);
  });
});

describe('registry and release imports', () => {
  it('dry-run changes nothing and rebuilds merged released records from read-only ledgers', async () => {
    const registry = { companies: {
      test: { slug: 'test', ref },
      suspended: { slug: 'suspended', ref },
    } };
    const writes = [];
    const log = [];
    await importCompanies({ registry, upsert: async (company) => writes.push(company), log: (line) => log.push(line) });
    expect(writes).toEqual([]);
    expect(log).toHaveLength(2);

    const queries = [];
    const runFor = (company) => async (sql) => {
      queries.push({ slug: company.slug, sql });
      if (sql.includes('FROM fleet.releases')) return [{
        id: 'release-one', sha: 'a'.repeat(40), startedAt: '2026-11-01T00:00:00Z', finishedAt: '2026-11-01T00:01:00Z',
        result: 'applied', files: ['one.sql'], schemaDigest: 'digest-one', detail: { counts: { tables: 1 } },
      }];
      if (sql.includes('FROM fleet.applied')) return [{ file: 'one.sql', releaseId: 'release-one', appliedAt: '2026-11-01T00:01:00Z' }];
      throw new Error('unexpected SQL');
    };
    const records = await rebuildReleases({ registry, runFor, save: async (record) => writes.push(record), log: (line) => log.push(line) });
    expect(writes).toEqual([]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: 'release-one', stage: 'released', source: 'rebuilt' });
    expect(Object.keys(records[0].companies)).toEqual(['test', 'suspended']);
    expect(records[0].companies.test.migrated.appliedNow).toEqual(['one.sql']);
    expect(queries).toHaveLength(4);
    for (const { sql } of queries) expect(sql).toMatch(/^SET LOCAL transaction_read_only = on;\nSELECT/);
    expect(log.filter((line) => line.startsWith('Would save'))).toHaveLength(1);
  });
});
