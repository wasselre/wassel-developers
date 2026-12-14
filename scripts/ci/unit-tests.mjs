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
 *   --shard   part I of N: the slowest files first (SECONDS below), each to the part with the least work so far, so
 *             the parts end about together; the parts together are each chosen file once and the same files always give
 *             the same parts.
 *   --workers Vitest's workers (default: one per core).
 *
 * The diff is read as scripts/ci/github-screens.mjs reads it for the screen checks (changedFiles: a check/ branch
 * against where it meets main, a pull request against its base, a push against the commit before it), from the CI_*
 * environment that job gets. Nothing is skipped inside a file, and no test's own limits change.
 *
 *   --retry   files that failed run once more (owner, 14 Dec 2026: "One automatic retry of a failed job only"); a file
 *             that then passes passes, and goes to the unreliable-checks log (scripts/ci/unreliable.mjs), which the
 *             weekly summary counts. A run with unhandled errors, or a file that fails again, fails.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordUnreliable, unreliableLine } from './unreliable.mjs';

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

/**
 * Seconds a test file took on GitHub's machines (four workers; runs 49225219191 and 49226802235, 14 Dec 2026), for the
 * files of 4 seconds or more; any other counts as UNKNOWN_SECONDS. They decide only which part a file runs in, never
 * whether it runs: the database tests took most of the time and, sorted by path, went to one part (297 s against 111 s).
 */
export const UNKNOWN_SECONDS = 1;
export const SECONDS = {
  'api/_lib/ads/googleTransparency.test.ts': 5,
  'api/_lib/appAgent/agentTickDatabase.test.ts': 7,
  'api/_lib/appAgent/assistantDatabase.test.ts': 13,
  'api/_lib/appAgent/automatedSends.test.ts': 7,
  'api/_lib/appAgent/closedVisitsReminderLine.test.ts': 8,
  'api/_lib/appAgent/memoryDatabase.test.ts': 11,
  'api/_lib/appAgent/optBack.test.ts': 12,
  'api/_lib/appAgent/optBackSize.test.ts': 8,
  'api/_lib/appAgent/projectExtrasDatabase.test.ts': 6,
  'api/_lib/appAgent/retiredClient.test.ts': 11,
  'api/_lib/appAgent/rulesDatabase.test.ts': 8,
  'api/_lib/appAgent/staffSendsDatabase.test.ts': 5,
  'api/_lib/appAgent/toolsDatabase.test.ts': 10,
  'api/_lib/appAgent/unitStatusOffersDatabase.test.ts': 5,
  'api/_lib/appAgent/voiceContextDatabase.test.ts': 7,
  'api/_lib/platformData/activationFoundation.database.test.ts': 10,
  'api/_lib/platformData/connectionPurge.database.test.ts': 4,
  'api/_lib/platformData/googleWasselPaysSafety.database.test.ts': 10,
  'api/_lib/platformData/platformDataDeletion.database.test.ts': 4,
  'api/_lib/whatsappCloud/automation.database.test.ts': 6,
  'api/_lib/whatsappCloud/broadcastSettleLate.database.test.ts': 8,
  'api/_lib/whatsappCloud/broadcastSpend.database.test.ts': 5,
  'api/_lib/whatsappCloud/lines.database.test.ts': 7,
  'api/_lib/whatsappCloud/retiredClient.database.test.ts': 9,
  'api/_lib/whatsappCloud/signup.database.test.ts': 6,
  'api/_lib/whatsappCloud/signupBlankDatabase.test.ts': 5,
  'api/_lib/whatsappCloud/stopEverywhere.database.test.ts': 7,
  'api/_lib/whatsappLineCaps.database.test.ts': 7,
  'api/_lib/whatsappLineDatabase.test.ts': 10,
  'api/_lib/whatsappLineOrderDatabase.test.ts': 10,
  'api/_lib/whatsappLineServiceFixes.database.test.ts': 7,
  'api/_lib/whatsappWalletPriceDatabase.test.ts': 6,
  'api/_lib/xAds/authorization.database.test.ts': 5,
  'control/test/control-database.test.mjs': 5,
  'control/test/hq-dev-fake.test.ts': 5,
  'control/test/hq-dev-flows-view.test.tsx': 13,
  'control/test/hq-dev-flows.test.mjs': 5,
  'control/test/hq-dev-space.test.mjs': 7,
  'control/test/hq-dev-view.test.tsx': 10,
  'control/test/hq-goals-view.test.tsx': 16,
  'control/test/hq-goals.test.mjs': 5,
  'control/test/hq-website-requests.test.mjs': 6,
  'control/test/monitor.test.mjs': 9,
  'control/test/onboarding.test.mjs': 5,
  'scripts/access-speed-database.test.mjs': 71,
  'scripts/ai-billing-database.test.mjs': 11,
  'scripts/appointment-project-required-database.test.mjs': 6,
  'scripts/audit-log-database.test.mjs': 4,
  'scripts/broker-campaigns-database.test.mjs': 16,
  'scripts/calling-database.test.mjs': 13,
  'scripts/calling-onboarding-database.test.mjs': 8,
  'scripts/ci/database-tests.test.mjs': 4,
  'scripts/ci/docsOnly.test.mjs': 9,
  'scripts/commission-timing-database.test.mjs': 20,
  'scripts/deal-money-database.test.mjs': 105,
  'scripts/file-access-database.test.mjs': 7,
  'scripts/finance-database.test.mjs': 23,
  'scripts/fleet/backup.test.mjs': 9,
  'scripts/fleet/control-copy.test.mjs': 38,
  'scripts/fleet/emit-sql.test.mjs': 20,
  'scripts/fleet/entitlements.test.mjs': 5,
  'scripts/fleet/fleet.test.mjs': 60,
  'scripts/fleet/waves.test.mjs': 6,
  'scripts/hr-database.test.mjs': 45,
  'scripts/jobs/database.test.mjs': 6,
  'scripts/legal-database.test.mjs': 35,
  'scripts/linked-create-client-project-database.test.mjs': 5,
  'scripts/linked-create-set-fields-database.test.mjs': 6,
  'scripts/marketing-material-add-database.test.mjs': 4,
  'scripts/pm-building-setup-database.test.mjs': 8,
  'scripts/pm-buildings-database.test.mjs': 7,
  'scripts/pm-collections-urgency-database.test.mjs': 9,
  'scripts/pm-contract-requests-database.test.mjs': 8,
  'scripts/pm-daily-money-database.test.mjs': 8,
  'scripts/pm-dashboard-database.test.mjs': 8,
  'scripts/pm-fixes-database.test.mjs': 16,
  'scripts/pm-lease-create-database.test.mjs': 7,
  'scripts/pm-lease-pages-database.test.mjs': 9,
  'scripts/pm-owner-money-database.test.mjs': 7,
  'scripts/pm-papers-paging-database.test.mjs': 42,
  'scripts/pm-places-database.test.mjs': 8,
  'scripts/pm-repairs-database.test.mjs': 10,
  'scripts/pm-unit-page-asking-rent-database.test.mjs': 5,
  'scripts/procurement-database.test.mjs': 24,
  'scripts/product/check-json-imports.test.mjs': 14,
  'scripts/product/check-services.test.mjs': 7,
  'scripts/product/screen-map.test.mjs': 49,
  'scripts/property-management-database.test.mjs': 69,
  'scripts/purchase-to-pay-database.test.mjs': 19,
  'scripts/role-scopes-database.test.mjs': 13,
  'scripts/sales-board-database.test.mjs': 8,
  'scripts/sales-catalog.test.mjs': 51,
  'scripts/shared-groundwork-database.test.mjs': 51,
  'scripts/wallet-database.test.mjs': 80,
  'scripts/website-database.test.mjs': 12,
  'src/lib/health/health.database.test.ts': 4,
  'src/lib/reader/core/__tests__/plateSplit.test.ts': 16,
  'src/pages/Marketing/social/SocialResults.test.tsx': 5,
  'worker/src/aiWorker/aiWorker.test.ts': 6,
};

/** Part I of N of these paths: the slowest first, each to the part with the least seconds so far (a tie: the first). */
export function shardPaths(paths, shard, seconds = SECONDS) {
  const cost = (path) => seconds[path] ?? UNKNOWN_SECONDS;
  const sorted = [...new Set(paths)].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : a > b ? 1 : 0));
  if (!shard) return sorted.sort();
  const load = Array(shard.count).fill(0);
  const parts = load.map(() => []);
  for (const path of sorted) {
    const part = load.indexOf(Math.min(...load));
    load[part] += cost(path);
    parts[part].push(path);
  }
  return parts[shard.index - 1].sort();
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
  return changedFiles({ event: process.env.CI_EVENT, ref: process.env.CI_REF, before: process.env.CI_BEFORE, after: process.env.CI_AFTER, forced: process.env.CI_FORCED, since: process.env.CI_SINCE, git });
}

/**
 * The retried files' results from Vitest's answer to the retry, which lists every file the session ran (each with its
 * latest result): one per retried file, or null when one of them is missing (the retry did not finish).
 */
export function retriedModules(modules, files, fileOf) {
  const latest = new Map();
  for (const module of modules) if (files.includes(fileOf(module))) latest.set(fileOf(module), module);
  return files.every((file) => latest.has(file)) ? files.map((file) => latest.get(file)) : null;
}

/** The first error of a failed test file, in one line, for the unreliable-checks log. */
function firstError(module) {
  try {
    for (const test of module.children.allTests('failed')) {
      const message = test.result()?.errors?.[0]?.message;
      if (message) return `${test.fullName}: ${message.split('\n')[0]}`;
    }
    const message = module.errors?.()?.[0]?.message;
    if (message) return message.split('\n')[0];
  } catch { /* the log is a report only */ }
  return 'failed';
}

async function main(args) {
  const retry = args.includes('--retry');
  let { mode, shard, workers } = parseArgs(args.filter((arg) => arg !== '--retry'));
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
    const exitBefore = process.exitCode;
    const { testModules, unhandledErrors } = await vitest.runTestSpecifications(mine, false);
    let failed = testModules.filter((module) => module.state() === 'failed').map((module) => relative(root, module.moduleId));
    if (retry && failed.length && !unhandledErrors.length && testModules.length === mine.length) {
      const first = new Map(testModules.filter((module) => module.state() === 'failed').map((module) => [relative(root, module.moduleId), firstError(module)]));
      const again = mine.filter((spec) => first.has(relative(root, spec.moduleId)));
      console.log(`Unit tests${part}: ${again.length} file${again.length === 1 ? '' : 's'} failed, so ${again.length === 1 ? 'it runs' : 'they run'} once more (--retry): ${[...first.keys()].join(', ')}`);
      const second = await vitest.runTestSpecifications(again, false);
      // Vitest answers with every file of the session; the retry's are those it ran again.
      const rerun = retriedModules(second.testModules, [...first.keys()], (module) => relative(root, module.moduleId));
      if (second.unhandledErrors.length || !rerun) {
        console.error(`FAIL unit tests${part}: the retry of the failed files did not finish cleanly${second.unhandledErrors.length ? ` (${second.unhandledErrors.length} unhandled errors)` : ''}.`);
        return 1;
      }
      const still = rerun.filter((module) => module.state() === 'failed').map((module) => relative(root, module.moduleId));
      const unreliable = [...first].filter(([file]) => !still.includes(file)).map(([file, error]) => unreliableLine('units', file, error));
      recordUnreliable(unreliable);
      if (unreliable.length) console.log(`Unreliable (failed, then passed on the one retry): ${unreliable.length}\n${unreliable.join('\n')}`);
      failed = still;
      // Vitest marked the first run's failures in the exit code; those files have now passed.
      if (!failed.length) process.exitCode = exitBefore;
    }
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
