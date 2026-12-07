#!/usr/bin/env node
/**
 * The screen checks GitHub's CI runs (.github/workflows/ci.yml, job `rendered`). Owner, 7 Dec 2026: "Let's tell GitHub
 * to only do tests on screens that we have edited their code for." Running all 62 on every push and pull request cost
 * about 43,000 GitHub minutes in November.
 *
 * It makes the same choice as verify.mjs and the cloud ship checks (scripts/product/screen-map.mjs): shared code runs
 * them all; docs, tests, the build files and server code that no check loads run none. Only the diff is read here:
 *   - push to main: the files between the push's `before` and `after` commits. A forced push, a missing or all-zero
 *     `before`, or a `before` GitHub cannot give runs them all;
 *   - pull request: the checked-out commit is GitHub's test merge of the pull request into its base branch, so its
 *     first parent is the base branch as it is now. The diff against it is what the pull request changes there. Any
 *     other checkout runs them all;
 *   - the nightly run (schedule) and a run started by hand (workflow_dispatch): all of them, on purpose;
 *   - any other event, or a diff git cannot read: all of them.
 * A change to how GitHub chooses (CHOOSER) runs them all, so the push that changes it shows the whole job working.
 * The design-standard preview check (check-design-rendered.mjs) runs with all screen checks, or when the diff touches
 * what verify.mjs runs it for (RENDERED_INPUTS, kept the same as verify.mjs's list).
 *
 * Writes `screens` (all | some | none), `checks` (comma-separated, for `some`) and `rendered` (true | false) to
 * $GITHUB_OUTPUT, and the choice with its reason to the log and the job summary.
 *
 *   CI_EVENT=push CI_BEFORE=<sha> CI_AFTER=<sha> CI_FORCED=false node scripts/ci/github-screens.mjs
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * How GitHub chooses: a change to one of these runs every check on GitHub, as a change to the cloud's chooser
 * (scripts/ci/screens.mjs, SHARED in the screen map) runs every check in the cloud.
 */
export const CHOOSER = ['.github/workflows/ci.yml', 'scripts/ci/github-screens.mjs'];

/** What verify.mjs runs the design-standard preview check for (its `design rendered` task). */
export const RENDERED_INPUTS = ['src/components/ui/standard/', 'design-standard-preview.html', 'src/dev/designStandardPreview', 'scripts/product/check-design-rendered.mjs'];

const SHA = /^[0-9a-f]{40}$/;
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

const runGit = (root) => (...args) => {
  try {
    return { ok: true, out: execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }) };
  } catch (error) {
    return { ok: false, out: '', err: String(error.stderr || error.message).trim().split('\n')[0] };
  }
};

/**
 * The files the event changed: { files } or { files: null, why } when every check runs. Never throws.
 * `git` returns { ok, out }.
 */
export function changedFiles({ event, before, after, forced, git }) {
  if (event === 'schedule') return { files: null, why: 'the nightly run checks every screen' };
  if (event === 'workflow_dispatch') return { files: null, why: 'a run started by hand checks every screen' };
  const diff = (from, to) => {
    const result = git('diff', '--name-only', '--no-renames', from, to);
    return result.ok ? { files: lines(result.out) } : { files: null, why: `git could not compare ${from.slice(0, 12)} with ${to.slice(0, 12)}: ${result.err}` };
  };
  if (event === 'push') {
    if (String(forced) === 'true') return { files: null, why: 'a forced push has no diff to trust' };
    if (!SHA.test(after ?? '')) return { files: null, why: 'the pushed commit is not known' };
    if (!SHA.test(before ?? '') || /^0+$/.test(before)) return { files: null, why: 'the push has no earlier commit to compare with' };
    if (!git('cat-file', '-e', `${before}^{commit}`).ok) {
      // The checkout holds the pushed commit only; the one before it is fetched by its id.
      git('fetch', '--no-tags', '--depth=1', 'origin', before);
      if (!git('cat-file', '-e', `${before}^{commit}`).ok) return { files: null, why: `GitHub did not give the earlier commit ${before.slice(0, 12)}` };
    }
    return diff(before, after);
  }
  if (event === 'pull_request') {
    const parents = git('rev-list', '--parents', '-n', '1', 'HEAD');
    const ids = parents.ok ? parents.out.trim().split(/\s+/) : [];
    if (ids.length !== 3) return { files: null, why: 'the checkout is not GitHub\'s test merge of the pull request' };
    return diff(ids[1], ids[0]);
  }
  return { files: null, why: `the "${event || 'unknown'}" event has no diff to read` };
}

/**
 * The choice for GitHub: { screens: 'all' | 'some' | 'none', checks, rendered, reason }. `map` builds the screen map
 * (only when the diff may reach a screen); `allChecks` lists every check.
 */
export async function chooseForGitHub({ event, before, after, forced, git, map, allChecks }) {
  const { files, why } = changedFiles({ event, before, after, forced, git });
  const { chooseScreenChecks, mayReachScreens } = await import('../product/screen-map.mjs');
  const every = (reason) => ({ screens: 'all', checks: allChecks(), rendered: true, reason });
  if (!files) return every(why);
  const chooser = files.find((file) => CHOOSER.includes(file));
  if (chooser) return every(`${chooser} decides what GitHub checks`);
  const rendered = files.some((file) => RENDERED_INPUTS.some((input) => file === input || file.startsWith(input)));
  if (!mayReachScreens(files)) return { screens: 'none', checks: [], rendered, reason: files.length ? 'no changed file can reach a screen' : 'the diff is empty' };
  const choice = chooseScreenChecks(files, await map());
  if (choice.all) return every(choice.reason);
  return { screens: choice.checks.length ? 'some' : 'none', checks: choice.checks, rendered, reason: choice.reason };
}

/** The lines for $GITHUB_OUTPUT. */
export function outputLines({ screens, checks, rendered }) {
  return [`screens=${screens}`, `checks=${screens === 'some' ? checks.join(',') : ''}`, `rendered=${rendered}`];
}

/** One line saying what runs and why. */
export function describe({ screens, checks, rendered, reason }) {
  const what = screens === 'all' ? `all ${checks.length} screen checks` : screens === 'some' ? `${checks.length} screen check${checks.length === 1 ? '' : 's'}: ${checks.join(', ')}` : 'no screen checks';
  return `${what} (${reason}); design-standard preview check: ${rendered ? 'runs' : 'not reached'}.`;
}

async function main() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const { buildScreenMap } = await import('../product/screen-map.mjs');
  const choice = await chooseForGitHub({
    event: process.env.CI_EVENT,
    before: process.env.CI_BEFORE,
    after: process.env.CI_AFTER,
    forced: process.env.CI_FORCED,
    git: runGit(root),
    map: () => buildScreenMap(root),
    allChecks: () => readdirSync(join(root, 'scripts/product/rendered')).filter((name) => name.endsWith('.mjs')).sort(),
  });
  const line = describe(choice);
  console.log(`Screen checks for this ${process.env.CI_EVENT || 'run'}: ${line}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${outputLines(choice).join('\n')}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Screen checks\n\n${line}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
