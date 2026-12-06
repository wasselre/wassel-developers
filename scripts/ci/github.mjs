/**
 * Reads the results Google Cloud reports on GitHub commits (docs/deployment.md): the full checks of a commit (triggers
 * wassel-developers-checks and wassel-developers-screens, on fullcheck/ branches), the checks of a ship's diff
 * (wassel-developers-ship-checks and wassel-developers-ship-screens, on ship/ branches) and a migration check or apply
 * on a release lock commit (trigger test-chain-apply). scripts/ship.mjs and scripts/fleet/release-test.mjs wait here for the result on one exact commit
 * and accept nothing else: a result on another commit, even one with the same files, never counts.
 *
 * GitHub access, first found: GH_TOKEN or GITHUB_TOKEN, `gh auth token`, then git's own credential for github.com
 * (as `git push` uses). The token is sent to api.github.com only and never printed.
 */
import { execFileSync, spawnSync } from 'node:child_process';

export const CHECKS = 'wassel-developers-checks (wassel-ksa-shared)';
export const SCREENS = 'wassel-developers-screens (wassel-ksa-shared)';
// The full checks of a commit: verify.mjs --full with screen checks part 1, and screen checks part 2, on two machines.
export const FULL_CHECKS = [CHECKS, SCREENS];
export const SHIP_CHECKS = 'wassel-developers-ship-checks (wassel-ksa-shared)';
export const SHIP_SCREENS = 'wassel-developers-ship-screens (wassel-ksa-shared)';
// The checks of a ship: what verify.mjs runs for the diff against main, the screen checks only when the diff reaches
// them. Their own names, so a ship's result never counts as a full one.
export const DIFF_CHECKS = [SHIP_CHECKS, SHIP_SCREENS];
export const CHAIN_TEST = 'test-chain-apply (wassel-ksa-shared)';
// The GitHub app Cloud Build reports through. A run with the right name from anything else (a GitHub Actions job
// named the same) never counts.
export const CLOUD_BUILD_APP = 'google-cloud-build';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** owner/name of the origin remote on GitHub. */
export function repoSlug(cwd) {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' }).trim();
  const match = url.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
  if (!match) throw new Error(`origin is not a GitHub repository: ${url}`);
  return `${match[1]}/${match[2]}`;
}

/** A GitHub token from the environment, the gh CLI or git's credential store; never printed. */
export function githubToken(cwd, env = process.env, spawn = spawnSync) {
  const fromEnv = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const gh = spawn('gh', ['auth', 'token'], { cwd, encoding: 'utf8' });
  if (gh.status === 0 && gh.stdout?.trim()) return gh.stdout.trim();
  const credential = spawn('git', ['credential', 'fill'], {
    cwd, encoding: 'utf8', input: 'protocol=https\nhost=github.com\n\n', env: { ...env, GIT_TERMINAL_PROMPT: '0' },
  });
  const password = credential.status === 0 ? credential.stdout.match(/^password=(.+)$/m)?.[1]?.trim() : '';
  if (password) return password;
  throw new Error('No GitHub access to read check results: sign in with `gh auth login`, or set GH_TOKEN.');
}

/**
 * The newest run of check `name` that Cloud Build reported on exactly commit `sha`, or null when there is none yet,
 * including when GitHub does not have the commit yet (a ship's freshly rebased commit, before its check branch is
 * pushed: GitHub answers 422 "No commit found"). `newerThan` (a run id) ignores that run and older ones: a check started
 * again on the same commit.
 */
export async function latestRun({ slug, sha, name, token, fetchFn = fetch, newerThan = null }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`A full commit SHA is needed, not "${sha}".`);
  const url = `https://api.github.com/repos/${slug}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}&filter=all&per_page=100`;
  const response = await fetchFn(url, {
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (response.status === 422) {
    const { message = '' } = await response.json().catch(() => ({}));
    if (/no commit found/i.test(message)) return null;
  }
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for the checks of ${sha.slice(0, 12)}.`);
  const { check_runs: runs = [] } = await response.json();
  const own = runs.filter((run) => run.name === name && run.head_sha === sha && run.app?.slug === CLOUD_BUILD_APP
    && (newerThan == null || run.id > newerThan));
  own.sort((a, b) => String(b.started_at ?? '').localeCompare(String(a.started_at ?? '')) || b.id - a.id);
  return own[0] ?? null;
}

/** The last lines of a run's report (Cloud Build puts the build log there), for a failure message. */
export function reportTail(run, lines = 60) {
  const text = [run?.output?.summary, run?.output?.text].filter(Boolean).join('\n').trim();
  if (!text) return '';
  return text.split('\n').slice(-lines).join('\n');
}

/** waitForCheck's error when no result came in time; `run` is the unfinished run, or null when none started. */
export class CheckTimeout extends Error {
  constructor(message, run) { super(message); this.run = run; }
}

/**
 * Waits for check `name` on commit `sha` to finish. Returns { ok, run }. Throws CheckTimeout when no run appears within
 * `appearMinutes` (the trigger did not start) or none finishes within `minutes`.
 */
export async function waitForCheck({
  cwd, sha, name, minutes = 50, appearMinutes = 5, pollSeconds = 15, log = console.log, newerThan = null,
  token = githubToken(cwd), slug = repoSlug(cwd), fetchFn = fetch, now = Date.now, wait = sleep,
}) {
  const started = now();
  let lastLog = 0;
  let seen = null;
  for (;;) {
    let run = null;
    try {
      run = await latestRun({ slug, sha, name, token, fetchFn, newerThan });
    } catch (error) {
      if (/A full commit SHA/.test(error.message)) throw error;
      log(`(GitHub not answering: ${error.message}; trying again)`);
    }
    if (run) {
      if (!seen) log(`${name} started on ${sha.slice(0, 12)}: ${run.details_url}`);
      seen = run;
      if (run.status === 'completed') return { ok: run.conclusion === 'success', run };
    }
    const elapsed = (now() - started) / 60_000;
    if (!seen && elapsed > appearMinutes) {
      throw new CheckTimeout(`No "${name}" result appeared on ${sha.slice(0, 12)} within ${appearMinutes} min: the push did not start the Google Cloud build, or Google Cloud has not picked it up yet (check the branch name and the trigger).`, null);
    }
    if (elapsed > minutes) throw new CheckTimeout(`"${name}" on ${sha.slice(0, 12)} did not finish within ${minutes} min: ${seen?.details_url ?? 'no run'}`, seen);
    if (now() - lastLog > 60_000) {
      lastLog = now();
      log(`Waiting for ${name} on ${sha.slice(0, 12)} (${elapsed.toFixed(0)} min${seen ? `, ${seen.status}` : ', not started yet'})...`);
    }
    await wait(pollSeconds * 1000);
  }
}
