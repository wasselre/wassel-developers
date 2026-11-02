import { describe, expect, it } from 'vitest';
import { buildFacts, compareMigrations, switchesByFile, type HealthReport, type ReleaseFacts } from './report';

const report = (files: Array<[string, string]>, recorded: number | null = files.length): HealthReport => ({
  generated_at: '2026-11-03T08:00:00Z',
  migrations: { recorded, last_applied_at: null, files: files.map(([file, sha256]) => ({ file, sha256, applied_at: '2026-11-01T09:00:00Z' })) },
  last_release: null, switches: [], lines: [], channels: [], jobs: [], blocked: [],
});
const facts: ReleaseFacts = {
  migrations: [['a.sql', 'aaaaaaaaaaaaaaaa'], ['b.sql', 'bbbbbbbbbbbbbbbb'], ['c.sql', 'cccccccccccccccc']],
  accepted: [['testref', 'b.sql', 'ffffffffffffffff']],
  switches: { 'whatsapp.sendingEnabled': true, 'whatsapp.pairingEnabled': false, 'maqsam.enabled': false },
};

describe('the database record against this build', () => {
  it('counts matching files and lists what is missing, unknown or changed', () => {
    const result = compareMigrations(report([['a.sql', 'a'.repeat(64)], ['b.sql', 'f'.repeat(64)], ['z.sql', 'e'.repeat(64)]]), facts, 'testref');
    expect(result).toEqual({
      expected: 3, recorded: 3, matching: 1, missing: ['c.sql'], unknown: ['z.sql'], changed: [{ file: 'b.sql', reviewed: true }],
    });
  });

  it('marks a difference reviewed only for its own company and its exact applied hash', () => {
    expect(compareMigrations(report([['b.sql', 'f'.repeat(64)]]), facts, 'otherref').changed).toEqual([{ file: 'b.sql', reviewed: false }]);
    expect(compareMigrations(report([['b.sql', 'e'.repeat(64)]]), facts, 'testref').changed).toEqual([{ file: 'b.sql', reviewed: false }]);
  });

  it('keeps an unknown record unknown, never zero', () => {
    const result = compareMigrations(report([], null), facts, 'testref');
    expect(result.recorded).toBeNull();
    expect(result.missing).toEqual(['a.sql', 'b.sql', 'c.sql']);
  });
});

describe('the code switches', () => {
  it('group by config file, in order', () => {
    expect(switchesByFile(facts.switches)).toEqual([
      ['maqsam', [['enabled', false]]],
      ['whatsapp', [['pairingEnabled', false], ['sendingEnabled', true]]],
    ]);
  });

  it('come from this build: every migration file with a hash, and the code switches', () => {
    const built = buildFacts();
    expect(built.migrations.length).toBeGreaterThan(190);
    expect(built.migrations.every(([file, hash]) => /^\d{14}_[a-z0-9_]+\.sql$/.test(file) && /^[0-9a-f]{16}$/.test(hash))).toBe(true);
    expect(built.migrations.some(([file]) => file === '20261103200000_company_health.sql')).toBe(true);
    expect(typeof built.switches['isolation.workersEnabled']).toBe('boolean');
  });
});
