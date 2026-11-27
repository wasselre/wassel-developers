import { describe, expect, it } from 'vitest';
import { buildStatements, context, main, parseArgs, seedFor, selectModules } from './seed-test.mjs';
import { isFictionPhone, isValidSaudiId, nationalId, phone, PHONE_CAPACITY, rng, tagFor } from './seed-test/fake.mjs';
import { guard, part, prelude } from './seed-test/sql.mjs';
import { MODULES } from './seed-test/modules.mjs';

const TEST_REGISTRY = { companies: { test: { slug: 'test', ref: 'fakeref0', ring: 'test' }, other: { slug: 'other', ref: 'fakeref1', ring: 'rest' } } };

describe('seed-test arguments', () => {
  it('requires a safe run id for anything but plan', () => {
    expect(() => parseArgs(['emit', '--out', 'x'])).toThrow(/run id/);
    expect(() => parseArgs(['emit', '--run', 'Bad-Id', '--out', 'x'])).toThrow(/run id/);
    expect(parseArgs(['plan']).command).toBe('plan');
  });
  it('needs a destination for emit, selftest, count and remove', () => {
    expect(() => parseArgs(['emit', '--run', 'a1'])).toThrow(/--out/);
    expect(() => parseArgs(['selftest', '--run', 'a1'])).toThrow(/--out/);
    expect(() => parseArgs(['remove', '--run', 'a1'])).toThrow(/--out <dir> or --apply/);
    expect(parseArgs(['remove', '--run', 'a1', '--apply']).apply).toBe(true);
  });
  it('rejects unknown options, volumes and modules', () => {
    expect(() => parseArgs(['plan', '--force'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['plan', '--volume', 'huge'])).toThrow(/--volume/);
    expect(() => selectModules(['nope'])).toThrow(/Unknown module/);
  });
});

describe('fake data never reaches a real person', () => {
  it('only produces fiction-reserved phone numbers, all distinct', () => {
    const all = new Set();
    for (let i = 0; i < PHONE_CAPACITY; i += 1) {
      const value = phone(i);
      expect(isFictionPhone(value)).toBe(true);
      all.add(value);
    }
    expect(all.size).toBe(PHONE_CAPACITY);
    expect(phone(PHONE_CAPACITY)).toBe(phone(0));
  });
  it('keeps every module in its own phone range', () => {
    const bases = MODULES.map((m) => m.phoneBase).sort((a, b) => a - b);
    expect(new Set(bases).size).toBe(MODULES.length);
    expect(bases.at(-1)).toBeLessThan(PHONE_CAPACITY);
  });
  it('never makes a valid Saudi national id', () => {
    const r = rng('ids');
    expect(isValidSaudiId('1000000008')).toBe(true);
    for (let i = 0; i < 5000; i += 1) {
      const id = nationalId(r, i % 2 === 0);
      expect(id).toMatch(/^[12]\d{9}$/);
      expect(isValidSaudiId(id)).toBe(false);
    }
  });
  it('is deterministic for the same seed', () => {
    const a = rng('run:x'); const b = rng('run:x');
    expect([a.next(), a.int(1, 9), a.pick(['p', 'q'])]).toEqual([b.next(), b.int(1, 9), b.pick(['p', 'q'])]);
  });
});

describe('every part proves it is on the TEST company first', () => {
  it('opens with the guard and acts as an account, then commits or rolls back', () => {
    const base = { slug: 'test', actorName: 'Review · System owner', label: 'x', body: 'SELECT 1;', tag: tagFor('a1'), anchor: '2026-11-26', seed: seedFor('a1', 'hr', 0) };
    const kept = part(base);
    expect(kept.indexOf(guard('test'))).toBeGreaterThan(kept.indexOf('BEGIN;'));
    expect(kept.indexOf(guard('test'))).toBeLessThan(kept.indexOf('SET LOCAL ROLE authenticated'));
    expect(kept).toMatch(/COMMIT;/);
    const dry = part({ ...base, dryRun: true });
    expect(dry).toMatch(/DRY RUN OK/);
    expect(dry).toMatch(/ROLLBACK;\s*$/);
    expect(dry).not.toMatch(/COMMIT;/);
  });
  it('creates only session-only helpers', () => {
    const sql = prelude({ tag: 'seed-a1', anchor: '2026-11-26', seed: '0.5' });
    const created = [...sql.matchAll(/CREATE (?:OR REPLACE )?(?:TEMP )?(?:TABLE|FUNCTION) (\S+)/g)].map((m) => m[1]);
    expect(created.length).toBeGreaterThan(5);
    for (const name of created) expect(name === 'seed_pool' || name.startsWith('pg_temp.')).toBe(true);
    expect(sql).not.toMatch(/^CREATE FUNCTION/m);
    expect(sql).toMatch(/seed_pool \(kind text, ar text, en text\) ON COMMIT DROP/);
  });
  it('refuses a bad tag, anchor or seed', () => {
    expect(() => prelude({ tag: "seed-a'1", anchor: '2026-11-26', seed: '0.5' })).toThrow();
    expect(() => prelude({ tag: 'seed-a1', anchor: 'today', seed: '0.5' })).toThrow();
    expect(() => prelude({ tag: 'seed-a1', anchor: '2026-11-26', seed: '1; DROP' })).toThrow();
  });
});

describe('statements', () => {
  const test = TEST_REGISTRY.companies.test;
  it('guards count and remove too, and removes in reverse order', () => {
    const removal = buildStatements(parseArgs(['remove', '--run', 'a1', '--out', 'x']), test);
    expect(removal.map((s) => s.name.replace(/^\d+-/, '').replace(/-remove$/, ''))).toEqual([...MODULES].reverse().map((m) => m.name));
    for (const { sql } of removal) expect(sql).toContain(guard('test'));
    for (const { sql } of buildStatements(parseArgs(['count', '--run', 'a1', '--out', 'x']), test)) expect(sql).toContain(guard('test'));
  });
  it('scales counts by volume', () => {
    const module = MODULES[0];
    expect(context(parseArgs(['emit', '--run', 'a1', '--out', 'x']), module).n(200)).toBe(200);
    expect(context(parseArgs(['emit', '--run', 'a1', '--out', 'x', '--volume', 'light']), module).n(200)).toBe(8);
    expect(context(parseArgs(['emit', '--run', 'a1', '--out', 'x', '--volume', 'light']), module).n(10)).toBe(3);
  });
  it('sends nothing without the provider-write switch', async () => {
    const sent = [];
    const before = process.env.FLEET_ALLOW_PROVIDER_WRITES;
    delete process.env.FLEET_ALLOW_PROVIDER_WRITES;
    try {
      await expect(main(['apply', '--run', 'a1'], { log: () => {}, run: async (...args) => { sent.push(args); return []; }, registry: TEST_REGISTRY }))
        .rejects.toThrow(/FLEET_ALLOW_PROVIDER_WRITES/);
    } finally {
      if (before !== undefined) process.env.FLEET_ALLOW_PROVIDER_WRITES = before;
    }
    expect(sent).toEqual([]);
  });
  it('targets only the registry test company', async () => {
    const sent = [];
    const before = process.env.FLEET_ALLOW_PROVIDER_WRITES;
    process.env.FLEET_ALLOW_PROVIDER_WRITES = '1';
    try {
      await main(['remove', '--run', 'a1', '--apply', '--only', 'hr'], { log: () => {}, run: async (ref, sql) => { sent.push(ref); return [{ ok: sql.length > 0 }]; }, registry: TEST_REGISTRY });
    } finally {
      if (before === undefined) delete process.env.FLEET_ALLOW_PROVIDER_WRITES; else process.env.FLEET_ALLOW_PROVIDER_WRITES = before;
    }
    expect(sent).toEqual(['fakeref0']);
  });
  it('never lets a shorter run id match the marker of a longer one', () => {
    // seed-t1 must not find rows of seed-t1126: every literal marker must end in a delimiter.
    for (const command of ['remove', 'count', 'emit']) {
      const statements = buildStatements(parseArgs([command, '--run', 't1', '--out', 'x']), test);
      for (const { name, sql } of statements) {
        expect(sql.replace(/set_config\('seed\.tag', 'seed-t1', true\)/g, ''), `${command} ${name}`).not.toMatch(/'seed-t1'(?!\s*\|\|)/);
        expect(sql, `${command} ${name}`).not.toMatch(/seed-t1%/);
      }
    }
  });
  it('keeps dry-running every part after a dry-run success report', async () => {
    const sent = [];
    const before = process.env.FLEET_ALLOW_PROVIDER_WRITES;
    process.env.FLEET_ALLOW_PROVIDER_WRITES = '1';
    try {
      await main(['apply', '--run', 'a1', '--dry-run', '--only', 'hr', '--volume', 'light'], { log: () => {}, registry: TEST_REGISTRY,
        run: async (ref, sql) => { sent.push(ref); throw new Error('POST …: 400 seed-test DRY RUN OK [hr]: {}'); } });
    } finally {
      if (before === undefined) delete process.env.FLEET_ALLOW_PROVIDER_WRITES; else process.env.FLEET_ALLOW_PROVIDER_WRITES = before;
    }
    expect(sent.length).toBeGreaterThan(1);
    await expect(main(['apply', '--run', 'a1', '--dry-run', '--only', 'hr'], { log: () => {}, registry: TEST_REGISTRY,
      run: async () => { throw new Error('POST …: 400 syntax error'); } })).rejects.toThrow(/syntax error|FLEET_ALLOW/);
  });
});
