import { describe, expect, it } from 'vitest';
import { FORCE_ALL, parseArgs, readsAtRunTime, retriedModules, shardPaths } from './unit-tests.mjs';

describe('unit test parts', () => {
  it('reads the mode, the part and the workers, and refuses anything else', () => {
    expect(parseArgs([], 4)).toEqual({ mode: 'all', shard: null, workers: 4 });
    expect(parseArgs(['--mode', 'related', '--shard', '2/3', '--workers', '2'], 4)).toEqual({ mode: 'related', shard: { index: 2, count: 3 }, workers: 2 });
    for (const args of [['--mode', 'some'], ['--shard', '0/2'], ['--shard', '3/2'], ['--shard', '1-2'], ['--workers', '0'], ['--mode']]) expect(() => parseArgs(args, 4), args.join(' ')).toThrow();
  });

  it('gives every file to exactly one part, the same way each time', () => {
    const files = Array.from({ length: 23 }, (_, i) => `src/f${String(i).padStart(2, '0')}.test.ts`).reverse();
    const parts = [1, 2, 3].map((index) => shardPaths(files, { index, count: 3 }));
    expect(parts.flat().sort()).toEqual([...files].sort());
    expect(new Set(parts.flat()).size).toBe(files.length);
    expect(parts.map((part) => part.length)).toEqual([8, 8, 7]);
    expect(shardPaths([...files].reverse(), { index: 2, count: 3 })).toEqual(parts[1]);
    expect(shardPaths(files, null)).toEqual([...files].sort());
  });

  it('spreads the slow files, so the parts end about together', () => {
    const seconds = { 'db/a.test.mjs': 100, 'db/b.test.mjs': 80, 'db/c.test.mjs': 70 };
    const files = ['db/a.test.mjs', 'db/b.test.mjs', 'db/c.test.mjs', ...Array.from({ length: 60 }, (_, i) => `src/f${i}.test.ts`)];
    const parts = [1, 2].map((index) => shardPaths(files, { index, count: 2 }, seconds));
    expect(parts.flat().sort()).toEqual([...files].sort());
    const load = parts.map((part) => part.reduce((sum, path) => sum + (seconds[path] ?? 1), 0));
    expect(Math.abs(load[0] - load[1])).toBeLessThanOrEqual(1);
    expect(parts[0]).toContain('db/a.test.mjs');
    expect(parts[1]).toEqual(expect.arrayContaining(['db/b.test.mjs', 'db/c.test.mjs']));
  });

  it('always runs a test that reads files or starts processes, since an import walk cannot see what it reads', () => {
    for (const source of [
      "const sql = readFileSync(join(root, 'supabase/migrations', name), 'utf8');",
      'for (const name of readdirSync(dir)) {}',
      "import { execFileSync } from 'node:child_process';",
      'const run = spawnSync(process.execPath, [script]);',
      "const pages = import.meta.glob('../pages/**/*.tsx');",
      'if (existsSync(path)) {}',
      'await readFile(path)',
    ]) expect(readsAtRunTime(source), source).toBe(true);
    for (const source of ["import { money } from './money';\nexpect(money(1)).toBe('1');", 'const readFileName = 1;']) expect(readsAtRunTime(source), source).toBe(false);
  });

  it('runs every test when the change edits what the tests read without importing it', () => {
    for (const trigger of ['**/package.json', '**/package-lock.json', '**/supabase/migrations/**', '**/config/**', '**/tsconfig*.json']) expect(FORCE_ALL).toContain(trigger);
  });
});

describe('the one retry of failed test files', () => {
  const module = (file, state) => ({ file, state: () => state });
  const fileOf = (m) => m.file;

  it("takes the retried files' latest results out of every file the session ran", () => {
    // As Vitest answered on GitHub (run 49237639611): the 48 files that passed the first time, and the one run again.
    const session = [module('a.test.mjs', 'passed'), module('flaky.test.mjs', 'failed'), module('b.test.mjs', 'passed'), module('flaky.test.mjs', 'passed')];
    expect(retriedModules(session, ['flaky.test.mjs'], fileOf).map((m) => m.state())).toEqual(['passed']);
    expect(retriedModules([module('x.test.mjs', 'failed'), module('y.test.mjs', 'failed')], ['x.test.mjs', 'y.test.mjs'], fileOf).map((m) => m.state())).toEqual(['failed', 'failed']);
  });

  it('is null when a retried file is missing from the answer', () => {
    expect(retriedModules([module('a.test.mjs', 'passed')], ['flaky.test.mjs'], fileOf)).toBeNull();
    expect(retriedModules([module('x.test.mjs', 'passed')], ['x.test.mjs', 'y.test.mjs'], fileOf)).toBeNull();
  });
});
