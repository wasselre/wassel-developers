#!/usr/bin/env node
/**
 * The screen checks GitHub's CI runs (.github/workflows/ci.yml, jobs `choose`, `preview` and `screens`). Owner decision, 7 Dec 2026: only the
 * screens whose code a change edits, each changed file checked once, shared code on one representative screen (the
 * layout frame also on every workspace's representative, home and shell: owner's exception, 8 Dec 2026), a migration
 * on the screens whose tables and functions it touches; all of them once a day at 12:17 am Riyadh (the nightly
 * run), as an extra check that never holds a release. Running all 62 on every push and pull request cost about 43,000
 * GitHub minutes in November.
 *
 * It makes the same choice as verify.mjs (chooseScreenChecks, scripts/product/screen-map.mjs, which
 * says the whole rule); docs, tests, the build files and server code that no check loads run none. Only the diff is
 * read here:
 *   - push to main: the files between the push's `before` and `after` commits. A forced push, a missing or all-zero
 *     `before`, or a `before` GitHub cannot give runs them all;
 *   - push to a check/ branch (scripts/ci/githubChecks.mjs: ship and release-test, on a commit rebased onto main): the
 *     files between where the commit and main meet and the commit, as verify.mjs compares. No meeting point runs all.
 *     When ship names the same work's earlier passed commit (CI_SINCE, verified by skip-run.mjs sinceOf), the files
 *     between that commit and this one: what main gained since, and anything the rebase changed;
 *   - pull request: the checked-out commit is GitHub's test merge of the pull request into its base branch, so its
 *     first parent is the base branch as it is now. The diff against it is what the pull request changes there. Any
 *     other checkout runs them all;
 *   - the nightly run (schedule) and a run started by hand (workflow_dispatch): all of them, on purpose;
 *   - any other event, or a diff git cannot read: all of them.
 * The design-standard preview check (check-design-rendered.mjs) runs with all screen checks, or when the diff touches
 * what verify.mjs runs it for (RENDERED_INPUTS, kept the same as verify.mjs's list).
 *
 * Parts: about SHARD_SECONDS of work each, at most MAX_PARTS machines, so a release's run finishes in about 8 to 10
 * minutes (owner, 14 Dec 2026); the nightly run and a run
 * started by hand use NIGHTLY_SHARD_SECONDS (fewer machines, fewer minutes), unless the run started by hand asks for
 * ship-sized parts (CI_PARTS=ship, the workflow's `parts` input).
 *
 * Writes `screens` (all | some | none), `checks` (comma-separated, for `some`), `rendered` (true | false) and `shards`
 * (the jobs `screens` runs: GitHub's parts of the chosen checks, scripts/ci/screens.mjs githubShards, as JSON) to
 * $GITHUB_OUTPUT, and the choice with which file chose which check, and why, to the log and the job summary.
 *
 *   CI_EVENT=push CI_REF=main CI_BEFORE=<sha> CI_AFTER=<sha> CI_FORCED=false [CI_PARTS=ship] node scripts/ci/github-screens.mjs
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubShards, jobsFor, NIGHTLY_SHARD_SECONDS, SHARD_SECONDS } from './screens.mjs';

/** What verify.mjs runs the design-standard preview check for (its `design rendered` task). */
export const RENDERED_INPUTS = ['src/components/ui/standard/', 'design-standard-preview.html', 'src/dev/designStandardPreview', 'scripts/product/check-design-rendered.mjs', 'src/index.css', 'tailwind.config', 'postcss.config'];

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
export function changedFiles({ event, ref = '', before, after, forced, since = '', git }) {
  if (event === 'schedule') return { files: null, why: 'the nightly run checks every screen' };
  if (event === 'workflow_dispatch') return { files: null, why: 'a run started by hand checks every screen' };
  const diff = (from, to) => {
    const result = git('diff', '--name-only', '--no-renames', from, to);
    return result.ok ? { files: lines(result.out) } : { files: null, why: `git could not compare ${from.slice(0, 12)} with ${to.slice(0, 12)}: ${result.err}` };
  };
  if (event === 'push' && /^check\//.test(ref)) {
    if (!SHA.test(after ?? '')) return { files: null, why: 'the pushed commit is not known' };
    // The same work checked before it was rebased (CI_SINCE, verified by skip-run.mjs sinceOf): only what changed since.
    if (SHA.test(since ?? '') && since !== after) {
      if (!git('cat-file', '-e', `${since}^{commit}`).ok) git('fetch', '--no-tags', '--depth=1', '--filter=blob:none', 'origin', since);
      if (git('cat-file', '-e', `${since}^{commit}`).ok) return diff(since, after);
    }
    if (!git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main').ok) git('fetch', '--no-tags', '--filter=blob:none', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    const base = git('merge-base', 'refs/remotes/origin/main', after);
    if (!base.ok || !SHA.test(base.out.trim())) return { files: null, why: `the check branch ${ref} and main have no meeting point to compare with` };
    return diff(base.out.trim(), after);
  }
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
export async function chooseForGitHub({ event, ref, before, after, forced, since = '', git, map, allChecks, parts = '' }) {
  const { files, why } = changedFiles({ event, ref, before, after, forced, since, git });
  const { chooseScreenChecks, mayReachScreens } = await import('../product/screen-map.mjs');
  // The nightly run, and a run started by hand unless it asks for ship-sized parts, runs in fewer, longer parts.
  const seconds = (event === 'schedule' || event === 'workflow_dispatch') && parts !== 'ship' ? NIGHTLY_SHARD_SECONDS : SHARD_SECONDS;
  // A check the map runs in only some of its page groups (choice.parts) runs only those groups' parts.
  const withShards = (choice) => ({ ...choice, shards: githubShards(jobsFor(choice.checks, undefined, choice.parts), { seconds }) });
  const every = (reason) => withShards({ screens: 'all', checks: allChecks(), rendered: true, reason, why: [] });
  if (!files) return every(why);
  const rendered = files.some((file) => RENDERED_INPUTS.some((input) => file === input || file.startsWith(input)));
  if (!mayReachScreens(files)) return withShards({ screens: 'none', checks: [], rendered, reason: files.length ? 'no changed file can reach a screen' : 'the diff is empty', why: [] });
  const choice = chooseScreenChecks(files, await map());
  if (choice.all) return every(choice.reason);
  return withShards({ screens: choice.checks.length ? 'some' : 'none', checks: choice.checks, rendered, reason: choice.reason, why: choice.why ?? [], parts: choice.parts ?? {} });
}

/** The lines for $GITHUB_OUTPUT. */
export function outputLines({ screens, checks, rendered, shards = [] }) {
  return [`screens=${screens}`, `checks=${screens === 'some' ? checks.join(',') : ''}`, `rendered=${rendered}`, `shards=${JSON.stringify(screens === 'none' ? [] : shards)}`];
}

/** One line saying what runs and why. */
export function describe({ screens, checks, rendered, reason, shards = [] }) {
  const what = screens === 'all' ? `all ${checks.length} screen checks` : screens === 'some' ? `${checks.length} screen check${checks.length === 1 ? '' : 's'}: ${checks.join(', ')}` : 'no screen checks';
  const parts = screens === 'none' ? '' : `, in ${shards.length} part${shards.length === 1 ? '' : 's'} on GitHub's machines`;
  return `${what}${parts} (${reason}); design-standard preview check: ${rendered ? 'runs' : 'not reached'}.`;
}

async function main() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const { buildScreenMap } = await import('../product/screen-map.mjs');
  const choice = await chooseForGitHub({
    event: process.env.CI_EVENT,
    ref: process.env.CI_REF,
    before: process.env.CI_BEFORE,
    after: process.env.CI_AFTER,
    forced: process.env.CI_FORCED,
    since: process.env.CI_SINCE,
    parts: process.env.CI_PARTS,
    git: runGit(root),
    map: () => buildScreenMap(root),
    allChecks: () => readdirSync(join(root, 'scripts/product/rendered')).filter((name) => name.endsWith('.mjs')).sort(),
  });
  const line = describe(choice);
  console.log(`Screen checks for this ${process.env.CI_EVENT || 'run'}: ${line}`);
  for (const reason of choice.why) console.log(`  ${reason}`);
  for (const shard of choice.screens === 'none' ? [] : choice.shards) console.log(`  part ${shard.name}: ${shard.jobs.split('|').join(', ')}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${outputLines(choice).join('\n')}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Screen checks\n\n${line}\n${choice.why.map((reason) => `\n- ${reason}`).join('')}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
