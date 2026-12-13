#!/usr/bin/env node
/**
 * Runs every database test (scripts/test-*-database.mjs) that nothing else starts, one after another, for the nightly
 * run. On 13 Dec 2026 that was 50 of the 92: no unit test and no workflow named them, so four had gone out of date
 * without anyone seeing. They use an in-memory database and made-up data, and need no key and no network.
 *
 * A test counts as started when a unit test (*.test.mjs, *.test.ts, *.test.tsx) or a workflow names its file outside a
 * comment; so a new database test joins this run by itself, and leaves it when it gets its own unit test.
 * Every test runs even after one fails. The run fails when a test fails, or when there is nothing to run: a search
 * that finds nothing must not pass quietly. Each test runs at the same fixed moment (fixed-clock.mjs), so the result
 * does not depend on when GitHub starts the run.
 *
 *   node scripts/ci/database-tests.mjs          runs them
 *   node scripts/ci/database-tests.mjs --list   only names them
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATABASE_TEST = /^test-[a-z0-9-]+-database\.mjs$/;
/** Where the unit tests are (vite.config.ts) and where the workflows are. */
const STARTERS = [['scripts', /\.test\.mjs$/], ['server', /\.test\.(mjs|ts)$/], ['src', /\.test\.(ts|tsx)$/], ['api', /\.test\.(mjs|ts)$/], ['.github/workflows', /\.ya?ml$/]];
/** The slowest took 2 min 16 s on a PC. */
const ONE_TEST_MS = 10 * 60_000;

/** The text without its comment lines: a comment that names a test does not start it. */
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !/^\s*(\/\/|#)/.test(line)).join('\n');

/** The database tests none of the starters name, in name order. `starters`: the text of each unit test and workflow. */
export function notStarted(names, starters) {
  const texts = starters.map(withoutComments);
  // The name alone is not enough: test-pm-database.mjs ends other-test-pm-database.mjs.
  const named = (name) => texts.some((text) => new RegExp(`(^|[^\\w-])${name.replaceAll('.', '\\.')}(?![\\w-])`).test(text));
  return names.filter((name) => DATABASE_TEST.test(name) && !named(name)).sort();
}

/** Reads the repository at `root`: { all, list }, every database test and those nothing starts. */
export function find(root) {
  const under = (folder, pattern) => { try { return readdirSync(join(root, folder), { recursive: true }).map(String).filter((f) => pattern.test(f) && !f.includes('node_modules')).map((f) => join(root, folder, f)); } catch { return []; } };
  const all = readdirSync(join(root, 'scripts')).filter((name) => DATABASE_TEST.test(name)).sort();
  return { all, list: notStarted(all, STARTERS.flatMap(([folder, pattern]) => under(folder, pattern)).map((file) => readFileSync(file, 'utf8'))) };
}

/** Why a test failed, in one line for the issue: its own words, else its first error. */
export function reason(output) {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean);
  const line = lines.find((text) => text.includes('KNOWN FAULT')) ?? lines.find((text) => /^(FAIL|not ok)\b/.test(text)) ?? lines.find((text) => /Error\b.*:/.test(text)) ?? 'no reason printed';
  return line.replace(/^.*?(?=KNOWN FAULT)/, '').replace(/[`<>@]/g, '').slice(0, 400);
}

/**
 * Runs each test and returns { failed, lines }. `run(name)` returns { status, output }; `say` prints.
 * A test that fails prints its last lines; every failure is named again at the end.
 */
export function runAll(list, { run, say, now = Date.now }) {
  const failed = [];
  const why = {};
  for (const name of list) {
    const from = now(), { status, output } = run(name), took = `${((now() - from) / 1000).toFixed(1)} s`;
    if (status === 0) { say(`passed  ${name}  ${took}`); continue; }
    failed.push(name);
    why[name] = status === null ? 'stopped: it took too long or was ended' : reason(output);
    say(`FAILED  ${name}  ${took}  (${status === null ? 'stopped: it took too long or was ended' : `exit ${status}`})`);
    for (const line of output.split('\n').filter((l) => l.trim()).slice(-40)) say(`    ${line}`);
  }
  // New failures first, and counted: a fault already known keeps the issue open, and must not hide the next one.
  const known = failed.filter((name) => why[name].startsWith('KNOWN FAULT')), fresh = failed.filter((name) => !known.includes(name));
  const count = !known.length ? '' : fresh.length ? ` (${fresh.length} NEW, ${known.length} known)` : ' (known, nothing new)';
  const lines = !list.length ? ['No database test to run: the search found none, which is a fault in the search.']
    : failed.length ? [`${failed.length} of ${list.length} database tests failed${count}:`, ...[...fresh, ...known].map((name) => `- ${name}: ${why[name]}`)]
      : [`All ${list.length} database tests passed.`];
  for (const line of lines) say(line);
  return { failed, why, lines, ok: list.length > 0 && failed.length === 0 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url)), { all, list } = find(root);
  console.log(`${all.length} database tests; ${all.length - list.length} run with the unit tests or a workflow, ${list.length} run here.`);
  if (process.argv.includes('--list')) { console.log(list.join('\n')); process.exit(list.length ? 0 : 1); }
  const { lines, ok } = runAll(list, {
    say: (line) => console.log(line),
    run: (name) => { const r = spawnSync(process.execPath, ['--import', './scripts/ci/fixed-clock.mjs', join('scripts', name)], { cwd: root, encoding: 'utf8', timeout: ONE_TEST_MS, maxBuffer: 1 << 28 }); return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}` }; },
  });
  // One line for the issue (.github/workflows/database-nightly.yml, job report).
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `failed=${lines.join(' ').slice(0, 3000)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.exit(ok ? 0 : 1);
}
