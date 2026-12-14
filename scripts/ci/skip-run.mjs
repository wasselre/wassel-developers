#!/usr/bin/env node
/**
 * Whether GitHub's run of .github/workflows/ci.yml can skip its checks and screen checks because the work is already
 * done (coordinator, 7 Dec 2026, BW-2: GitHub's minutes against a budget of $100 a month). Job `choose` asks first;
 * `skip=true` skips the jobs static, build, preview and screens, and the run passes on the result it names. Job units
 * still runs every unit test on main when its check/ branch passed (that branch ran only the ones its diff reaches,
 * scripts/ci/unit-tests.mjs); `docs=true` skips it too:
 *   - a push to main of a commit whose own check/ branch already passed on GitHub (scripts/ship.mjs and
 *     scripts/fleet/release-test.mjs push main only after that run passed on exactly that commit): the same commit and
 *     the same diff against main, so the same checks with the same result. Only a passed run of ci.yml for a push of
 *     exactly this commit counts, as in scripts/ci/githubChecks.mjs;
 *   - a push to main of a commit with exactly the files of one that passed on its check/ branch, on a parent with
 *     exactly the same files too (sameFilesPassed: an amended message, the same change made again);
 *   - a push to main that changes only documentation no check reads (scripts/ci/docsOnly.mjs docsOnlyPath), onto a
 *     commit that itself passed on GitHub: `docs=true`, and `choose` still runs the guard that reads documentation
 *     (scripts/audit-isolation.mjs). Not a forced push, and not a push with no earlier commit to compare with;
 *   - the nightly run (schedule), when the last nightly run that ran every screen check and passed was on this same
 *     commit, or on one that differs from it only in such documentation, and is less than FULL_EVERY_DAYS old: main
 *     has not changed since. Once a week it runs all of them anyway, for screens whose result depends on the date.
 * Never on a check/ branch (a release tool waits for that run's full result), a pull request or a run started by hand.
 * A check/ branch whose name carries an earlier passed commit (sinceOf) still runs, comparing with that commit: output
 * `since`, read by github-screens.mjs and unit-tests.mjs (CI_SINCE).
 * Anything it cannot read (GitHub, git) runs everything: it never throws.
 *
 * It reads this repository's earlier runs with the workflow's own token, given `actions: read` on job `choose` only;
 * that is read-only on this repository's Actions, and nothing else is asked for.
 *
 *   GH_TOKEN=… GITHUB_REPOSITORY=owner/name CI_EVENT=push CI_REF=main CI_BEFORE=<sha> CI_AFTER=<sha> CI_FORCED=false \
 *     node scripts/ci/skip-run.mjs
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { notDocs, rawEntries } from './docsOnly.mjs';

export const WORKFLOW_PATH = '.github/workflows/ci.yml';
/** The nightly run checks every screen at least this often, changed or not. */
export const FULL_EVERY_DAYS = 7;
const SHA = /^[0-9a-f]{40}$/;
const CHECK_BRANCH = /^check\/(claude|codex)-[0-9a-f]{12}-[0-9a-z]+$/;
const short = (sha) => String(sha).slice(0, 12);
const ownWorkflow = (run) => String(run.path ?? '').split('@')[0] === WORKFLOW_PATH;

/** Why `to` differs from `from` in something other than documentation no check reads, or null when it does not. */
export function notOnlyDocs(git, from, to) {
  const tree = git('diff-tree', '-r', '--raw', '--no-renames', '-z', from, to);
  if (!tree.ok) return `git could not compare ${short(from)} with ${short(to)}`;
  try {
    const entries = rawEntries(tree.out);
    if (!entries.length) return null;
    return entries.map(notDocs).find(Boolean) ?? null;
  } catch (error) {
    return String(error.message).split('\n')[0];
  }
}

/** Whether a run ran the screen checks (jobs `screens I/N`) and every one of them passed. */
async function ranEveryScreen(api, run) {
  const { jobs = [] } = (await api(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`)) ?? {};
  const screens = jobs.filter((job) => /^screens \d+\/\d+$/.test(job.name));
  return screens.length > 0 && screens.every((job) => job.conclusion === 'success');
}

/**
 * A passed check/ run of another commit with exactly this commit's files (its tree), on a first parent with exactly
 * the files of this commit's first parent (owner, 14 Dec 2026: "Skip a SHA (or tree hash) that already passed"): an
 * amended message or the same change made again on the same files. The same files on the same base files give the
 * same diff, so the same screen checks and the same results. null when there is none or git cannot say.
 */
export async function sameFilesPassed({ sha, api, git }) {
  const tree = git('rev-parse', '--verify', '--quiet', `${sha}^{tree}`);
  const parentTree = git('rev-parse', '--verify', '--quiet', `${sha}^1^{tree}`);
  if (!tree.ok || !parentTree.ok || !SHA.test(tree.out.trim()) || !SHA.test(parentTree.out.trim())) return null;
  const answer = await api('actions/workflows/ci.yml/runs?event=push&status=success&per_page=100');
  for (const r of answer?.workflow_runs ?? []) {
    if (r.head_sha === sha || r.event !== 'push' || !ownWorkflow(r) || !CHECK_BRANCH.test(r.head_branch ?? '') || r.status !== 'completed'
      || r.conclusion !== 'success' || r.head_commit?.tree_id !== tree.out.trim()) continue;
    const commit = await api(`git/commits/${r.head_sha}`);
    const parent = commit?.parents?.[0]?.sha;
    if (!SHA.test(parent ?? '')) continue;
    if ((await api(`git/commits/${parent}`))?.tree?.sha === parentTree.out.trim()) return r;
  }
  return null;
}

/** The suffix a release tool gives a check/ branch that rechecks only what changed since an earlier passed commit. */
export const SINCE_SUFFIX = /s([0-9a-f]{40})$/;

/**
 * The commit a check/ branch's run compares with instead of where it meets main ({ since, why }, since null when it
 * compares with main as usual). ship names it in the branch (scripts/ci/githubChecks.mjs startGitHubChecks `since`):
 * the same work before it was rebased onto a newer main, whose checks passed. It counts only when GitHub's checks did
 * pass on exactly that commit, on a check/ branch; then only what changed since (what main gained, and anything the
 * rebase changed) needs checking again (owner, 14 Dec 2026). Never throws.
 */
export async function sinceOf({ event, ref, sha, api }) {
  const match = event === 'push' && CHECK_BRANCH.test(ref ?? '') ? SINCE_SUFFIX.exec(ref) : null;
  if (!match) return { since: null, why: '' };
  const since = match[1];
  if (since === sha) return { since: null, why: `${ref} names its own commit as the earlier one; comparing with main` };
  try {
    const answer = await api(`actions/workflows/ci.yml/runs?head_sha=${since}&event=push&status=success&per_page=50`);
    const passed = (answer?.workflow_runs ?? []).find((r) => r.head_sha === since && r.event === 'push' && ownWorkflow(r)
      && CHECK_BRANCH.test(r.head_branch ?? '') && r.status === 'completed' && r.conclusion === 'success');
    if (!passed) return { since: null, why: `${short(since)}, which ${ref} names, has no passed check/ run on GitHub; comparing with main` };
    return { since, why: `GitHub's checks passed on ${short(since)} (${passed.head_branch}: ${passed.html_url}), the same work before it was rebased: only what changed since is checked again` };
  } catch (error) {
    return { since: null, why: `could not read ${short(since)}'s runs (${String(error.message).split('\n')[0]}); comparing with main` };
  }
}

/**
 * { skip, docs, why }. `api(path)` reads GitHub (the parsed answer, or throws); `git(...args)` returns { ok, out }.
 */
export async function skipRun({ event, ref, sha, before, forced, api, git, now = Date.now() }) {
  const run = (why) => ({ skip: false, docs: false, why });
  try {
    if (!SHA.test(sha ?? '')) return run('the commit is not known');
    if (event === 'push' && ref === 'main') {
      const answer = await api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&status=success&per_page=50`);
      const passed = (answer?.workflow_runs ?? []).find((r) => r.head_sha === sha && r.event === 'push' && ownWorkflow(r)
        && CHECK_BRANCH.test(r.head_branch ?? '') && r.status === 'completed' && r.conclusion === 'success');
      if (passed) return { skip: true, docs: false, why: `GitHub's checks already passed on exactly ${short(sha)}, on ${passed.head_branch}: ${passed.html_url}` };
      const same = await sameFilesPassed({ sha, api, git });
      if (same) return { skip: true, docs: false, why: `GitHub's checks already passed on ${short(same.head_sha)} (${same.head_branch}), which has exactly the files of ${short(sha)}, on a parent with exactly the files of ${short(sha)}'s: ${same.html_url}` };
      if (String(forced) === 'true') return run('a forced push has no diff to trust');
      if (!SHA.test(before ?? '') || /^0+$/.test(before)) return run('the push has no earlier commit to compare with');
      const other = notOnlyDocs(git, before, sha);
      if (other) return run(`no passed check/ run on ${short(sha)}, and the push changes ${other}`);
      // Only documentation changed: the result is the earlier commit's, so it must have passed on GitHub itself (a
      // push run of ci.yml, on main or a check/ branch, on exactly that commit), or this run would hide its failure.
      const earlier = await api(`actions/workflows/ci.yml/runs?head_sha=${before}&event=push&status=success&per_page=50`);
      const base = (earlier?.workflow_runs ?? []).find((r) => r.head_sha === before && r.event === 'push' && ownWorkflow(r) && r.conclusion === 'success');
      if (!base) return run(`the push changes only documentation, but the commit before it (${short(before)}) has no passed run on GitHub to carry over`);
      return { skip: true, docs: true, why: `${short(before)}..${short(sha)} changes only documentation no check reads, and ${short(before)} passed on GitHub: ${base.html_url}` };
    }
    if (event === 'schedule') {
      const answer = await api('actions/workflows/ci.yml/runs?event=schedule&status=success&per_page=10');
      const runs = (answer?.workflow_runs ?? []).filter((r) => r.event === 'schedule' && ownWorkflow(r) && r.conclusion === 'success').sort((a, b) => b.id - a.id);
      for (const earlier of runs) {
        if (!(await ranEveryScreen(api, earlier))) continue;
        const days = (now - Date.parse(earlier.created_at)) / 86_400_000;
        if (!(days < FULL_EVERY_DAYS - 0.5)) return run(`the last full nightly pass (${earlier.html_url}) is ${Math.floor(days)} days old: every screen runs at least once a week`);
        if (earlier.head_sha === sha) return { skip: true, docs: false, why: `main has not changed since the last full nightly pass on ${short(sha)}: ${earlier.html_url}` };
        const other = notOnlyDocs(git, earlier.head_sha, sha);
        if (!other) return { skip: true, docs: false, why: `main changed only documentation no check reads since the last full nightly pass on ${short(earlier.head_sha)}: ${earlier.html_url}` };
        return run(`main changed since the last full nightly pass on ${short(earlier.head_sha)} (${other})`);
      }
      return run('no earlier nightly run passed every screen check');
    }
    return run(`a ${event || 'run'}${ref ? ` of ${ref}` : ''} always runs its checks`);
  } catch (error) {
    return run(`could not read earlier runs (${String(error.message).split('\n')[0]})`);
  }
}

async function main() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const token = process.env.GH_TOKEN ?? '';
  const slug = process.env.GITHUB_REPOSITORY ?? '';
  const api = async (path) => {
    const response = await fetch(`https://api.github.com/repos/${slug}/${path}`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' } });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path.split('?')[0]}`);
    return response.json();
  };
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
    return { ok: result.status === 0, out: result.stdout ?? '' };
  };
  const result = await skipRun({ event: process.env.CI_EVENT, ref: process.env.CI_REF, sha: process.env.CI_AFTER, before: process.env.CI_BEFORE, forced: process.env.CI_FORCED, api, git });
  const line = result.skip ? `Skipping the checks and screen checks: ${result.why}.` : `Running the checks: ${result.why}.`;
  console.log(line);
  const { since, why: sinceWhy } = await sinceOf({ event: process.env.CI_EVENT, ref: process.env.CI_REF, sha: process.env.CI_AFTER, api });
  if (sinceWhy) console.log(sinceWhy);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `skip=${result.skip}\ndocs=${result.docs}\nsince=${since ?? ''}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Work already done\n\n${line}\n${sinceWhy ? `\n${sinceWhy}.\n` : ''}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
