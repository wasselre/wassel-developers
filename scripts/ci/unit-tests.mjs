#!/usr/bin/env node
/**
 * The unit tests (Vitest) for one of GitHub's parts (.github/workflows/ci.yml, job `units`; owner, 14 Dec 2026: a branch
 * check in 5 to 10 minutes). The whole suite on one machine took about 12 minutes (run 49183102685: 961 files, 698 s
 * with two workers), so it runs in parts on separate machines, each with a worker per core.
 *
 *   node scripts/ci/unit-tests.mjs --mode all|related [--shard I/N] [--workers N]
 *
 *   all       every test file: main, a run started by hand.
 *   related   a check/ branch or a pull request: the test files whose imports reach a file the change edits (Vitest's
 *             own import walk, as `vitest related`), plus every test file that reads files or starts processes while it
 *             runs (readsAtRunTime below), because an import walk cannot see what such a test reads: a migration, a
 *             document, a page's source. A changed file in FORCE_ALL (the package files, the Vite config, the test setup,
 *             migrations, config) runs every test, and so does a diff that cannot be read. Main runs everything after
 *             it, so what the walk misses is still caught there, the same day.
 *   --shard   part I of N: the chosen files sorted by path, every Nth from the Ith, so the parts together are each
 *             chosen file once and the same files always give the same parts.
 *   --workers Vitest's workers (default: one per core).
 *
 * The diff is read as scripts/ci/github-screens.mjs reads it for the screen checks (changedFiles: a check/ branch
 * against where it meets main, a pull request against its base, a push against the commit before it), from the CI_*
 * environment that job gets. Nothing is retried or skipped inside a file, and no test's own limits change.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Changed files that make every test run: Vitest's own triggers, plus data the tests read without importing it. */
export const FORCE_ALL = ['**/package.json', '**/package-lock.json', '**/{vitest,vite}.config.*', '**/tsconfig*.json',
  '**/supabase/migrations/**', '**/config/**', '**/scripts/vitest-database-time-limit.mjs'];

/** A test file that reads files or starts processes while it runs: always run on a branch. */
const AT_RUN_TIME = /\b(readFileSync|readFile|readdirSync|readdir|globSync|existsSync|statSync|lstatSync|opendirSync|execSync|execFileSync|spawnSync|spawn|execFile|fork)\s*\(|import\.meta\.glob|from ['"](node:)?child_process['"]|from ['"]fs-extra['"]/;
export function readsAtRunTime(source) {
  return AT_RUN_TIME.test(source);
}

/** --mode, --shard I/N, --workers: { mode, shard: { index, count } | null, workers }. */
export function parseArgs(args, cores = cpus().length) {
  const value = (name) => {
    const i = args.indexOf(name);
    if (i === -1) return undefined;
    if (i + 1 >= args.length) throw new Error(`${name} takes a value.`);
    return args[i + 1];
  };
  const mode = value('--mode') ?? 'all';
  if (!['all', 'related'].includes(mode)) throw new Error('--mode takes all or related.');
  const shardText = value('--shard');
  let shard = null;
  if (shardText !== undefined) {
    const match = String(shardText).match(/^(\d+)\/(\d+)$/);
    const index = Number(match?.[1]);
    const count = Number(match?.[2]);
    if (!match || count < 1 || index < 1 || index > count) throw new Error('--shard takes I/N, with I from 1 to N.');
    shard = { index, count };
  }
  const workers = Number(value('--workers') ?? Math.max(1, cores));
  if (!Number.isInteger(workers) || workers < 1) throw new Error('--workers takes a whole number from 1 up.');
  return { mode, shard, workers };
}

/** Part I of N of these paths: sorted, every Nth from the Ith. */
export function shardPaths(paths, shard) {
  const sorted = [...new Set(paths)].sort();
  return shard ? sorted.filter((_, i) => i % shard.count === shard.index - 1) : sorted;
}

/** The files the CI event changed, or null (with why) when everything runs. */
async function changedForEvent() {
  const { changedFiles } = await import('./github-screens.mjs');
  const git = (...args) => {
    try {
      return { ok: true, out: execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }) };
    } catch (error) {
      return { ok: false, out: '', err: String(error.stderr || error.message).trim().split('\n')[0] };
    }
  };
  return changedFiles({ event: process.env.CI_EVENT, ref: process.env.CI_REF, before: process.env.CI_BEFORE, after: process.env.CI_AFTER, forced: process.env.CI_FORCED, git });
}

async function main(args) {
  let { mode, shard, workers } = parseArgs(args);
  let changed = null;
  let why = '';
  if (mode === 'related') {
    const diff = await changedForEvent();
    if (!diff.files) { mode = 'all'; why = diff.why; } else changed = diff.files.map((file) => resolve(root, file));
  }
  const { createVitest } = await import('vitest/node');
  const { configDefaults } = await import('vitest/config');
  const vitest = await createVitest({
    watch: false,
    maxWorkers: workers,
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, ...FORCE_ALL],
    ...(changed ? { related: changed } : {}),
  });
  const part = shard ? ` (part ${shard.index} of ${shard.count})` : '';
  try {
    const every = await vitest.globTestSpecifications();
    let chosen = every;
    let line = `all ${every.length} test files${why ? ` (${why})` : ''}`;
    if (changed) {
      const related = await vitest.getRelevantTestSpecifications();
      if (related.length === every.length) {
        line = `all ${every.length} test files (the change edits a file every test depends on, or one in FORCE_ALL)`;
      } else {
        const readers = every.filter((spec) => readsAtRunTime(readFileSync(spec.moduleId, 'utf8')));
        const ids = new Set([...related, ...readers].map((spec) => spec.moduleId));
        chosen = every.filter((spec) => ids.has(spec.moduleId));
        line = `${chosen.length} of ${every.length} test files: ${related.length} whose imports reach the ${changed.length} changed file${changed.length === 1 ? '' : 's'}, and ${readers.length} that read files or start processes while they run`;
      }
    }
    const byPath = new Map(chosen.map((spec) => [relative(root, spec.moduleId), spec]));
    const mine = shardPaths([...byPath.keys()], shard).map((path) => byPath.get(path));
    console.log(`Unit tests${part}: ${mine.length} files with ${workers} workers, of ${line}.`);
    if (!mine.length) {
      console.log('No test files in this part.');
      return 0;
    }
    // The reporters and the coverage provider start as in `vitest run` (Vitest's own way to run a chosen list).
    await vitest.standalone();
    const { testModules, unhandledErrors } = await vitest.runTestSpecifications(mine, false);
    const failed = testModules.filter((module) => module.state() === 'failed').map((module) => relative(root, module.moduleId));
    if (failed.length || unhandledErrors.length || testModules.length !== mine.length) {
      console.error(`FAIL unit tests${part}: ${failed.length} of ${mine.length} files failed${unhandledErrors.length ? `, ${unhandledErrors.length} unhandled errors` : ''}${testModules.length !== mine.length ? `, ${mine.length - testModules.length} files did not run` : ''}${failed.length ? `: ${failed.join(', ')}` : ''}`);
      return 1;
    }
    return process.exitCode ? 1 : 0;
  } finally {
    await vitest.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => { console.error(error?.stack ?? String(error)); process.exit(1); });
}
