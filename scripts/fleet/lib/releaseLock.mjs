/**
 * The shared release lock (docs/session-process.md, docs/deployment.md): one per company, a branch on GitHub named
 * db-release/<company>. Every computer that releases (Rayyan's Mac, Saad's PC) and the migration apply in Google Cloud
 * (cloudbuild/chain-test.yaml) see the same branch, so it works across machines where the old lock folder worked on one
 * computer only. `node scripts/session.mjs lock` and `unlock` stay the commands people use.
 *
 * - Taking it pushes a new commit to a branch that does not exist yet. A lock commit never descends from another
 *   person's lock commit, so while the branch exists Git refuses the push (not a fast-forward): only one holder.
 * - The holder keeps a token; the lock commit carries only its SHA-256. Moving the lock (to apply a release) and
 *   releasing it need the token.
 * - Every lock commit has a mode: `hold` (taken, nothing to do), `check` (run apply-chain's check on the release, write
 *   nothing) or `apply` (check, then apply the release's pending migrations). Moving the lock pushes a commit whose
 *   first parent is the current lock commit (a fast-forward, so only the holder's next step, never a second taker) and
 *   whose second parent and files are the release commit's. Every push starts trigger test-chain-apply, which does what
 *   the mode says with exactly that commit's migrations (scripts/fleet/cloud-chain.mjs).
 * - Releasing deletes the branch, after checking it is still this holder's lock. Nothing is ever force-pushed.
 *
 * The lock commit's message is one title line and a JSON body; nothing secret is in it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

export const LOCK_TITLE = 'Release lock';
export const MODES = ['hold', 'check', 'apply'];
export const COMPANIES = { test: { ref: 'rcuynkyurmclemfbccvj' } };

export const lockBranch = (company) => {
  if (!COMPANIES[company]) throw new Error(`No shared release lock for "${company}" (known: ${Object.keys(COMPANIES).join(', ')}).`);
  return `db-release/${company}`;
};
export const tokenHash = (token) => createHash('sha256').update(String(token)).digest('hex');

/** The commit message of a lock commit: one title line, then the facts as JSON. */
export function lockMessage(lock) {
  const title = `${LOCK_TITLE}: ${lock.company}${lock.mode && lock.mode !== 'hold' ? ` (${lock.mode} ${String(lock.release).slice(0, 12)})` : ''}`;
  return `${title}\n\n${JSON.stringify(lock, null, 2)}\n`;
}

/** The facts of a lock commit message, or null when it is not one. */
export function parseLockMessage(message) {
  const text = String(message ?? '');
  if (!text.startsWith(`${LOCK_TITLE}: `)) return null;
  const start = text.indexOf('{');
  if (start === -1) return null;
  try {
    const lock = JSON.parse(text.slice(start));
    return lock && typeof lock === 'object' && typeof lock.company === 'string' && typeof lock.tokenHash === 'string' && MODES.includes(lock.mode) ? lock : null;
  } catch {
    return null;
  }
}

function gitIn(cwd) {
  const run = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const attempt = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { run, attempt };
}

/** The lock as GitHub has it now: null when nobody holds it, else { sha, ...facts }. */
export function readLock(cwd, company) {
  const { run } = gitIn(cwd);
  const branch = lockBranch(company);
  const line = run('ls-remote', 'origin', `refs/heads/${branch}`);
  if (!line) return null;
  const sha = line.split(/\s+/)[0];
  run('fetch', '-q', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  const lock = parseLockMessage(run('log', '-1', '--format=%B', sha));
  return { sha, ...(lock ?? { company, unreadable: true }) };
}

/** One line for people: who holds the lock, since when, for what. */
export function describeLock(lock) {
  if (!lock) return 'nobody holds it';
  if (lock.unreadable) return `held (commit ${lock.sha.slice(0, 12)}, not a lock commit this tool wrote: inspect it on GitHub)`;
  const who = [lock.holder?.branch, lock.holder?.host].filter(Boolean).join(' on ');
  const doing = { check: 'checking', apply: 'applying' }[lock.mode];
  return `held by ${who || 'unknown'} since ${lock.takenAt ?? lock.at}${lock.note ? ` (${lock.note})` : ''}${doing ? `, ${doing} ${String(lock.release).slice(0, 12)}` : ''}; lock commit ${lock.sha.slice(0, 12)}`;
}

function holderOf(cwd, holder = {}) {
  const { attempt } = gitIn(cwd);
  const user = attempt('config', 'user.name').stdout?.trim() || undefined;
  return { host: hostname(), user, ...holder };
}

/** Pushes a lock commit; returns null when GitHub refused it (someone else holds the lock), else the commit. */
function push(cwd, commit, branch) {
  const { attempt } = gitIn(cwd);
  const result = attempt('push', '--no-progress', 'origin', `${commit}:refs/heads/${branch}`);
  if (result.status === 0) return commit;
  if (/rejected|non-fast-forward|fetch first|already exists|stale info/i.test(`${result.stderr}${result.stdout}`)) return null;
  throw new Error(`Could not reach GitHub to change the release lock:\n${(result.stderr || result.stdout).trim()}`);
}

/**
 * Takes the lock. Returns { token, sha }. Throws, naming the holder, when someone holds it. The lock commit carries
 * `base`'s files (normally main as GitHub has it), so the build it starts reads a known cloudbuild/chain-test.yaml.
 */
export function takeLock(cwd, { company, base = 'origin/main', note = '', holder = {}, now = () => new Date() }) {
  const { run } = gitIn(cwd);
  const branch = lockBranch(company);
  const token = randomUUID();
  if (base === 'origin/main') run('fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  const commitSha = run('rev-parse', `${base}^{commit}`);
  const at = now().toISOString();
  const lock = { company, ref: COMPANIES[company].ref, mode: 'hold', release: commitSha, holder: holderOf(cwd, holder), tokenHash: tokenHash(token), note, takenAt: at, at };
  const commit = run('commit-tree', `${commitSha}^{tree}`, '-p', commitSha, '-m', lockMessage(lock));
  if (!push(cwd, commit, branch)) throw new Error(`The release lock for ${company} is ${describeLock(readLock(cwd, company))}. Wait for it; never delete it without its holder.`);
  return { token, sha: commit };
}

function heldBy(cwd, company, token) {
  const lock = readLock(cwd, company);
  if (!lock) throw new Error(`Nobody holds the release lock for ${company}.`);
  if (lock.tokenHash !== tokenHash(token)) throw new Error(`The release lock for ${company} is ${describeLock(lock)}, and this token is not its holder's.`);
  return lock;
}

/** Checks that `token` holds the lock; returns the lock. */
export const assertHeld = (cwd, company, token) => heldBy(cwd, company, token);

/**
 * Moves the lock to check or apply `release`'s migrations (trigger test-chain-apply). Returns the new lock commit, whose
 * GitHub check reports the result.
 */
export function moveLock(cwd, { company, token, mode, release = 'HEAD', note, now = () => new Date() }) {
  if (mode !== 'check' && mode !== 'apply') throw new Error('Move the lock to check or apply.');
  const { run } = gitIn(cwd);
  const current = heldBy(cwd, company, token);
  const commitSha = run('rev-parse', `${release}^{commit}`);
  const lock = { ...current, mode, release: commitSha, note: note ?? current.note, at: now().toISOString(), takenAt: current.takenAt ?? current.at };
  delete lock.sha;
  delete lock.unreadable;
  const commit = run('commit-tree', `${commitSha}^{tree}`, '-p', current.sha, '-p', commitSha, '-m', lockMessage(lock));
  if (!push(cwd, commit, lockBranch(company))) throw new Error(`The release lock moved before this ${mode}: inspect it on GitHub before anything else.`);
  return commit;
}

/** Releases the lock. Throws unless `token` holds it. */
export function releaseLock(cwd, { company, token }) {
  const { attempt } = gitIn(cwd);
  const current = heldBy(cwd, company, token);
  const result = attempt('push', '--no-progress', 'origin', '--delete', `refs/heads/${lockBranch(company)}`);
  if (result.status !== 0) throw new Error(`Could not release the lock (commit ${current.sha.slice(0, 12)}):\n${(result.stderr || result.stdout).trim()}`);
}
